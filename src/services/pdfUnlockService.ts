import { Capacitor } from '@capacitor/core';
import { exportFileNativelyOrWeb } from '../utils/fileExporter';
import { notifyPdfDownloaded } from './nativeDownload';

export type PdfLockStatus = 'password_required' | 'owner_locked_only' | 'already_unlocked';

export interface PdfInspectResult {
  status: PdfLockStatus;
}

export interface PdfUnlockResult {
  bytes: Uint8Array;
  filename: string;
  sizeBytes: number;
  durationMs: number;
  hadMinorWarnings: boolean;
}

interface PendingJob {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
}

let workerInstance: Worker | null = null;
let jobCounter = 0;
const pendingJobs = new Map<number, PendingJob>();

function getWorker(): Worker {
  if (workerInstance) return workerInstance;
  const worker = new Worker('/wasm/pdf-unlock-worker.js');
  worker.onmessage = (event: MessageEvent) => {
    const data = event.data || {};
    const job = pendingJobs.get(data.id);
    if (!job) return;
    pendingJobs.delete(data.id);
    if (data.ok) {
      job.resolve(data);
    } else {
      const err: any = new Error(data.error || 'PDF अनलॉक करने में त्रुटि हुई।');
      err.code = data.code || 'UNKNOWN';
      err.details = data.details;
      job.reject(err);
    }
  };
  worker.onerror = (err) => {
    // Reject all in-flight jobs and reset worker so next attempt recovers cleanly
    const error = new Error(err?.message || 'PDF इंजन में अप्रत्याशित त्रुटि आई।');
    pendingJobs.forEach((job) => job.reject(error));
    pendingJobs.clear();
    try {
      worker.terminate();
    } catch {}
    workerInstance = null;
  };
  workerInstance = worker;
  return worker;
}

function runWorkerJob(
  payload: Record<string, any>,
  transferables: Transferable[] = []
): Promise<any> {
  return new Promise((resolve, reject) => {
    const worker = getWorker();
    const id = ++jobCounter;
    pendingJobs.set(id, { resolve, reject });
    worker.postMessage({ ...payload, id }, transferables);
  });
}

/**
 * Pre-warms the QPDF WASM binary in background cache when modal opens
 * so the actual unlock takes only a few milliseconds.
 */
export function warmupPdfUnlockEngine(): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
  runWorkerJob({ action: 'warmup' }).catch(() => {});
}

/**
 * Inspects whether a PDF file requires a user password, has owner restrictions only,
 * or is already completely unlocked.
 */
export async function inspectPdfEncryption(fileBytes: Uint8Array): Promise<PdfInspectResult> {
  // Clone so caller retains original bytes for unlock retries
  const copy = new Uint8Array(fileBytes.byteLength);
  copy.set(fileBytes);
  const res = await runWorkerJob({ action: 'inspect', buffer: copy.buffer }, [copy.buffer]);
  return { status: res.status as PdfLockStatus };
}

/**
 * Removes password encryption from a PDF losslessly (0% quality loss) using QPDF WASM.
 * Original text vectors, fonts, HD images, annotations, and page dimensions stay 100% intact.
 */
export async function unlockPdfLossless(
  fileBytes: Uint8Array,
  originalFilename: string,
  password: string
): Promise<PdfUnlockResult> {
  const copy = new Uint8Array(fileBytes.byteLength);
  copy.set(fileBytes);

  const res = await runWorkerJob(
    {
      action: 'unlock',
      buffer: copy.buffer,
      password,
    },
    [copy.buffer]
  );

  const unlockedBytes = new Uint8Array(res.buffer as ArrayBuffer);
  const baseName = (originalFilename || 'document.pdf').replace(/\.pdf$/i, '').trim() || 'document';
  const cleanOutputName = `${baseName}_unlocked.pdf`;

  return {
    bytes: unlockedBytes,
    filename: cleanOutputName,
    sizeBytes: res.sizeBytes || unlockedBytes.byteLength,
    durationMs: res.durationMs || 1,
    hadMinorWarnings: Boolean(res.hadMinorWarnings),
  };
}

/**
 * Stack-safe Uint8Array -> Base64 encoder for Android Capacitor native MediaStore export.
 */
function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000; // 32 KB chunks avoid call-stack overflow on large HD PDFs
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    chunks.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  return btoa(chunks.join(''));
}

/**
 * Downloads the unlocked PDF immediately across BOTH Android Capacitor APK and Web Browser.
 * - Android APK: Saves directly to public Downloads/ (File Manager visible) + shows Open/Share bar.
 * - Web Browser: Instant Blob download (zero base64 memory overhead) + in-app open notification.
 */
export async function downloadUnlockedPdf(bytes: Uint8Array, filename: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const base64Data = uint8ArrayToBase64(bytes);
    await exportFileNativelyOrWeb({
      filename,
      content: base64Data,
      mimeType: 'application/pdf',
      encoding: 'base64',
      title: filename,
      text: `Unlocked PDF (100% Original Quality): ${filename}`,
      dialogTitle: 'अनलॉक PDF सेव या शेयर करें',
    });
    return;
  }

  // Direct zero-overhead Web Browser download
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes.buffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = blobUrl;
  link.rel = 'noopener';
  link.style.display = 'none';
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  notifyPdfDownloaded({
    id: `${Date.now()}-${filename}`,
    filename,
    title: filename,
    text: `Unlocked PDF (100% Original Quality): ${filename}`,
    mimeType: 'application/pdf',
    blobUrl,
    savedInDownloads: true,
    locationLabel: filename,
    isNative: false,
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
