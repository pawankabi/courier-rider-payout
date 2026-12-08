import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Upload,
  Lock,
  LockOpen,
  Eye,
  EyeOff,
  Download,
  FileText,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import {
  downloadUnlockedPdf,
  formatFileSize,
  inspectPdfEncryption,
  PdfLockStatus,
  PdfUnlockResult,
  unlockPdfLossless,
  warmupPdfUnlockEngine,
} from '../services/pdfUnlockService';

interface PdfUnlockModalProps {
  isOpen: boolean;
  isSuperAdmin: boolean;
  onClose: () => void;
}

export const PdfUnlockModal: React.FC<PdfUnlockModalProps> = ({
  isOpen,
  isSuperAdmin,
  onClose,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
  const [lockStatus, setLockStatus] = useState<PdfLockStatus | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [unlockedResult, setUnlockedResult] = useState<PdfUnlockResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  // Pre-warm QPDF WASM cache as soon as Master Admin opens the modal
  useEffect(() => {
    if (isOpen && isSuperAdmin) {
      warmupPdfUnlockEngine();
    }
  }, [isOpen, isSuperAdmin]);

  // Handle Android hardware back button cleanly
  useEffect(() => {
    if (!isOpen || !isSuperAdmin || !Capacitor.isNativePlatform()) return;
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    let active = true;

    CapacitorApp.addListener('backButton', () => {
      if (active) {
        onClose();
      }
    }).then((handle) => {
      if (active) {
        listenerHandle = handle;
      } else {
        handle.remove().catch(() => {});
      }
    });

    return () => {
      active = false;
      listenerHandle?.remove().catch(() => {});
    };
  }, [isOpen, isSuperAdmin, onClose]);

  // Strict Master Admin Access Guard: NEVER render for any non-owner user
  if (!isOpen || !isSuperAdmin) return null;

  const resetAll = () => {
    setSelectedFile(null);
    setFileBytes(null);
    setLockStatus(null);
    setIsInspecting(false);
    setPassword('');
    setShowPassword(false);
    setIsUnlocking(false);
    setErrorMessage(null);
    setUnlockedResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;

    const isPdfFile =
      file.type === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf') ||
      file.type === '';

    if (!isPdfFile) {
      setErrorMessage('कृपया केवल PDF (.pdf) फ़ाइल ही चुनें।');
      return;
    }

    setErrorMessage(null);
    setUnlockedResult(null);
    setPassword('');
    setSelectedFile(file);
    setLockStatus(null);
    setIsInspecting(true);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      setFileBytes(bytes);

      const inspected = await inspectPdfEncryption(bytes);
      setLockStatus(inspected.status);

      if (inspected.status === 'password_required') {
        setTimeout(() => {
          passwordInputRef.current?.focus();
        }, 60);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'PDF फ़ाइल पढ़ने में त्रुटि आई। कृपया सही PDF चुनें।');
      setFileBytes(null);
      setSelectedFile(null);
    } finally {
      setIsInspecting(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    handleFilePicked(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    handleFilePicked(file);
  };

  const handleUnlockAndDownload = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!fileBytes || !selectedFile || isUnlocking) return;

    if (lockStatus === 'password_required' && password.length === 0) {
      setErrorMessage('कृपया पहले इस PDF का पासवर्ड दर्ज करें।');
      passwordInputRef.current?.focus();
      return;
    }

    setErrorMessage(null);
    setIsUnlocking(true);

    try {
      const result = await unlockPdfLossless(fileBytes, selectedFile.name, password);
      setUnlockedResult(result);
      // Immediately trigger native Android Downloads or Web download
      await downloadUnlockedPdf(result.bytes, result.filename);
    } catch (err: any) {
      setErrorMessage(err?.message || 'PDF अनलॉक नहीं हो सकी। कृपया पासवर्ड जांचें।');
      setTimeout(() => {
        passwordInputRef.current?.focus();
        passwordInputRef.current?.select();
      }, 50);
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRedownload = async () => {
    if (!unlockedResult) return;
    try {
      await downloadUnlockedPdf(unlockedResult.bytes, unlockedResult.filename);
    } catch (err: any) {
      setErrorMessage(err?.message || 'दोबारा डाउनलोड करने में समस्या आई।');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="PDF पासवर्ड हटाएँ"
    >
      {/* Backdrop click to close */}
      <div className="fixed inset-0" onClick={onClose} />

      <div className="relative z-10 w-full max-w-md bg-[#0f172a] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-amber-600/20 via-slate-900 to-emerald-600/20 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-emerald-500 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/20 shrink-0">
              <LockOpen className="w-5 h-5 stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-sm sm:text-base font-black text-white tracking-tight truncate">
                  PDF पासवर्ड हटाएँ
                </h2>
                <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[9px] font-black uppercase tracking-wider shrink-0">
                  Admin Only
                </span>
              </div>
              <p className="text-[11px] text-emerald-300/90 font-semibold truncate">
                100% असली क्वालिटी • तुरंत डाउनलोड (0% लॉस)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer shrink-0"
            title="बंद करें"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleInputChange}
            className="hidden"
          />

          {/* Step 1: File Upload / Selected File Card */}
          {!selectedFile ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-emerald-400 bg-emerald-500/10 scale-[1.01]'
                  : 'border-slate-700 hover:border-amber-400/70 bg-slate-900/70 hover:bg-slate-900'
              }`}
            >
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Upload className="w-7 h-7" />
              </div>
              <p className="text-sm font-extrabold text-white mb-1">
                पासवर्ड वाली PDF फाइल चुनें
              </p>
              <p className="text-xs text-slate-400 mb-3">
                टैप करके मोबाइल/कंप्यूटर से PDF अपलोड करें या यहाँ छोड़ें
              </p>
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md transition">
                <FileText className="w-3.5 h-3.5" />
                <span>PDF फ़ाइल चुनें</span>
              </span>
            </div>
          ) : (
            <div className="rounded-xl bg-slate-900/90 border border-slate-700/80 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-white truncate" title={selectedFile.name}>
                      {selectedFile.name}
                    </p>
                    <p className="text-[11px] text-slate-400 font-medium">
                      साइज: {formatFileSize(selectedFile.size)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={resetAll}
                  disabled={isUnlocking}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-bold transition cursor-pointer shrink-0 disabled:opacity-50"
                >
                  बदलें
                </button>
              </div>

              {/* Auto-Detected Lock Status */}
              {isInspecting ? (
                <div className="flex items-center gap-2 text-xs text-sky-300 bg-sky-950/60 border border-sky-800/60 rounded-lg px-3 py-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>PDF की जांच हो रही है...</span>
                </div>
              ) : lockStatus === 'password_required' ? (
                <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-950/50 border border-amber-700/50 rounded-lg px-3 py-2 font-semibold">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>यह PDF पासवर्ड से लॉक है — नीचे पासवर्ड डालें</span>
                </div>
              ) : lockStatus === 'owner_locked_only' ? (
                <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-700/50 rounded-lg px-3 py-2 font-semibold">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>इसमें केवल प्रिंट/कॉपी लॉक है — बिना पासवर्ड के 1 क्लिक में अनलॉक होगा!</span>
                </div>
              ) : lockStatus === 'already_unlocked' ? (
                <div className="flex items-center gap-2 text-xs text-sky-300 bg-sky-950/50 border border-sky-700/50 rounded-lg px-3 py-2 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>इस PDF में कोई पासवर्ड नहीं लगा है (आप फिर भी साफ़ कॉपी डाउनलोड कर सकते हैं)</span>
                </div>
              ) : null}
            </div>
          )}

          {/* Step 2: Password Input + Instant Unlock Form */}
          {selectedFile && !isInspecting && !unlockedResult && (
            <form onSubmit={handleUnlockAndDownload} className="space-y-3.5">
              {lockStatus === 'password_required' && (
                <div>
                  <label
                    htmlFor="pdf-unlock-password-input"
                    className="block text-xs font-bold text-slate-200 mb-1.5"
                  >
                    PDF का पासवर्ड दर्ज करें
                  </label>
                  <div className="relative">
                    <input
                      ref={passwordInputRef}
                      id="pdf-unlock-password-input"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="यहाँ PDF का पासवर्ड लिखें..."
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      disabled={isUnlocking}
                      className="w-full pl-3.5 pr-11 py-3 rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/25 text-white text-sm font-semibold placeholder:text-slate-500 outline-none transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                      title={showPassword ? 'पासवर्ड छिपाएँ' : 'पासवर्ड देखें'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    बैंक स्टेटमेंट, आधार, पैन, बिल या किसी भी लॉक्ड PDF (AES-256 / AES-128 / RC4) का सपोर्ट
                  </p>
                </div>
              )}

              {/* Primary Instant Unlock & Download Button */}
              <button
                type="submit"
                disabled={isUnlocking || !fileBytes}
                className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-sm shadow-lg shadow-emerald-900/40 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isUnlocking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>अनलॉक हो रहा है...</span>
                  </>
                ) : (
                  <>
                    <LockOpen className="w-4 h-4 stroke-[2.5]" />
                    <span>पासवर्ड हटाएँ और तुरंत डाउनलोड करें</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* Error Banner */}
          {errorMessage && (
            <div className="rounded-xl bg-rose-950/70 border border-rose-600/60 p-3 flex items-start gap-2.5 text-rose-200 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Success Result Card */}
          {unlockedResult && (
            <div className="rounded-2xl bg-emerald-950/50 border border-emerald-500/50 p-4 space-y-3 animate-in fade-in duration-150">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-black text-emerald-300">
                    पासवर्ड सफलतापूर्वक हट गया!
                  </h3>
                  <p className="text-xs text-slate-200 font-semibold truncate mt-0.5" title={unlockedResult.filename}>
                    {unlockedResult.filename}
                  </p>
                  <div className="flex items-center gap-2 flex-wrap mt-1.5 text-[11px] text-emerald-200/80 font-medium">
                    <span>⚡ {(unlockedResult.durationMs / 1000).toFixed(2)} सेकंड</span>
                    <span>•</span>
                    <span>📄 {formatFileSize(unlockedResult.sizeBytes)}</span>
                    <span>•</span>
                    <span>✨ 100% मूल क्वालिटी</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleRedownload}
                  className="py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>फिर डाउनलोड करें</span>
                </button>
                <button
                  type="button"
                  onClick={resetAll}
                  className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>नई PDF चुनें</span>
                </button>
              </div>
            </div>
          )}

          {/* Privacy & Lossless Guarantee Footer */}
          <div className="rounded-xl bg-slate-900/70 border border-slate-800 px-3 py-2.5 flex items-center gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <strong className="text-slate-200">100% ऑफ़लाइन और सुरक्षित:</strong> आपकी PDF सीधे आपके डिवाइस में ही अनलॉक होती है — क्वालिटी 0% घटती है।
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
