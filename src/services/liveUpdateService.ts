/**
 * Super-Powered In-App Live Cloud Sync & Self-Hosted OTA Engine
 *
 * - On Web / PWA: Uses Service Worker skipWaiting + reload for seamless updates.
 * - On Native Android APKs (Admin & COD Rider): Uses @capgo/capacitor-updater to
 *   download self-hosted ZIP bundles from GitHub Releases and swap web assets
 *   in-app WITHOUT requiring users to re-download or reinstall APKs.
 * - Zero startup slowdown: Always boots from local assets first, calls
 *   notifyAppReady() immediately to prevent rollback, and checks for updates
 *   in the background after initial render.
 *
 * STRICT RULES:
 * 1. The update banner ONLY shows if a genuine NEW build exists on the cloud.
 * 2. If user clicks (X), it dismisses ONLY FOR TODAY (that date).
 *    On the NEXT DAY, if still not updated, the banner appears again as a daily reminder!
 * 3. Once user clicks Apply and the update is applied, it is marked as applied
 *    and NEVER shows again for that version.
 */

import { Capacitor } from '@capacitor/core';
import { doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { APP_VERSION } from '../utils/version';
import { getTodayDateString } from '../utils/formatters';
import { isRiderBuild } from '../utils/shareLink';
import {
  safeLocalStorageSet,
  isFirestoreInternalAssertionOrQuotaError,
  handleProtectedFirestoreFailure,
} from './appStorageAndFirebaseShield';

export const CURRENT_LOCAL_BUILD_TIME = 1798889305525;
export const CURRENT_LOCAL_VERSION = APP_VERSION;

const GITHUB_RELEASES_BASE = 'https://github.com/pawankabi/courier-rider-payout/releases/latest/download';
const DEFAULT_UPDATE_MANIFEST_URL = `${GITHUB_RELEASES_BASE}/update-manifest.json`;
const DEFAULT_ADMIN_BUNDLE_URL = `${GITHUB_RELEASES_BASE}/admin-bundle.zip`;
const DEFAULT_RIDER_BUNDLE_URL = `${GITHUB_RELEASES_BASE}/rider-bundle.zip`;

const OTA_APPLIED_VERSION_KEY = 'cp_ota_applied_version';
const OTA_LAST_CHECK_KEY = 'cp_ota_last_check_ts';

type UpdateListener = (
  available: boolean,
  details?: { version?: string; releaseNotes?: string; isNativeOta?: boolean }
) => void;

type ApplyProgressListener = (status: {
  applying: boolean;
  phase?: 'downloading' | 'applying' | 'done' | 'error';
  message?: string;
}) => void;

export interface CloudVersionManifest {
  version: string;
  versionCode?: number;
  buildTime: number;
  buildDate: string;
  releaseNotes?: string;
  adminBundleUrl?: string;
  riderBundleUrl?: string;
}

function parseSemver(v: string): number[] {
  return (v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
}

function isVersionHigher(v1: string, v2: string): boolean {
  const p1 = parseSemver(v1);
  const p2 = parseSemver(v2);
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const num1 = p1[i] || 0;
    const num2 = p2[i] || 0;
    if (num1 > num2) return true;
    if (num1 < num2) return false;
  }
  return false;
}

function isNativeAndroidRuntime(): boolean {
  try {
    return Boolean(Capacitor.isNativePlatform && Capacitor.isNativePlatform());
  } catch {
    return false;
  }
}

async function getNativeUpdaterPlugin(): Promise<any | null> {
  if (!isNativeAndroidRuntime()) return null;
  try {
    if (!Capacitor.isPluginAvailable('CapacitorUpdater')) {
      return null;
    }
    const mod = await import('@capgo/capacitor-updater');
    return mod?.CapacitorUpdater || null;
  } catch {
    return null;
  }
}

class LiveUpdateService {
  private updateAvailable = false;
  private latestManifest: CloudVersionManifest | null = null;
  private listeners: Set<UpdateListener> = new Set();
  private progressListeners: Set<ApplyProgressListener> = new Set();
  private swRegistration: ServiceWorkerRegistration | null = null;
  private isChecking = false;
  private isApplying = false;
  private lastCheckTime = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      // Immediately tell native updater the current bundle booted cleanly (prevents false rollback)
      if (isNativeAndroidRuntime()) {
        void this.notifyNativeAppReady();
      }

      if ('serviceWorker' in navigator) {
        this.initServiceWorkerListener();
      }

      // Direct Firebase Firestore Realtime Update Listener (Works 100% on native Android APKs)
      try {
        onSnapshot(
          doc(db, 'app_updates', 'latest'),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data();
              if (data && typeof data.buildTime === 'number') {
                this.handleManifestDiscovered(data as CloudVersionManifest);
              }
            }
          },
          (err) => {
            if (isFirestoreInternalAssertionOrQuotaError(err)) {
              handleProtectedFirestoreFailure(err);
            }
          }
        );
      } catch {}

      // Background auto-check after 3.5 seconds so startup & rider entry remain instant
      setTimeout(() => {
        this.checkForUpdate().catch(() => {});
      }, 3500);
    }
  }

  private async notifyNativeAppReady(): Promise<void> {
    try {
      const updater = await getNativeUpdaterPlugin();
      if (updater && typeof updater.notifyAppReady === 'function') {
        await updater.notifyAppReady();
      }
    } catch {
      // Never block boot if updater plugin isn't present in an older APK
    }
  }

  private emitProgress(status: {
    applying: boolean;
    phase?: 'downloading' | 'applying' | 'done' | 'error';
    message?: string;
  }) {
    this.progressListeners.forEach((cb) => {
      try {
        cb(status);
      } catch {}
    });
  }

  public subscribeProgress(listener: ApplyProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private initServiceWorkerListener() {
    window.addEventListener('load', async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) {
          this.setRegistration(registration);
        }
      } catch (err) {
        console.warn('LiveUpdateService init notice:', err);
      }
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // New service worker activated: reload smoothly
      if (!isNativeAndroidRuntime()) {
        window.location.reload();
      }
    });
  }

  public setRegistration(reg: ServiceWorkerRegistration) {
    this.swRegistration = reg;

    if (reg.waiting) {
      this.notifyUpdateAvailable();
    }

    reg.addEventListener('updatefound', () => {
      const installingWorker = reg.installing;
      if (!installingWorker) return;

      installingWorker.addEventListener('statechange', () => {
        if (installingWorker.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            this.notifyUpdateAvailable();
          }
        }
      });
    });
  }

  private getEffectiveLocalVersion(): string {
    try {
      if (isNativeAndroidRuntime()) {
        const otaApplied = localStorage.getItem(OTA_APPLIED_VERSION_KEY);
        if (otaApplied && isVersionHigher(otaApplied, CURRENT_LOCAL_VERSION)) {
          return otaApplied;
        }
      }
    } catch {}
    return CURRENT_LOCAL_VERSION;
  }

  public handleManifestDiscovered(manifest: CloudVersionManifest, force = false) {
    if (typeof window === 'undefined') return;

    const todayDate = getTodayDateString();
    const dismissedDate = localStorage.getItem('cp_dismissed_update_date');
    const appliedVersion = localStorage.getItem('cp_applied_version');
    const otaAppliedVersion = localStorage.getItem(OTA_APPLIED_VERSION_KEY);

    // 1. If this exact version was already applied on this device, do not show banner
    if (appliedVersion === manifest.version || otaAppliedVersion === manifest.version) {
      this.clearUpdateAvailable();
      return;
    }

    const effectiveLocalVersion = this.getEffectiveLocalVersion();
    const isNewer =
      isVersionHigher(manifest.version, effectiveLocalVersion) ||
      (!isVersionHigher(effectiveLocalVersion, manifest.version) &&
        manifest.buildTime > CURRENT_LOCAL_BUILD_TIME);

    if (isNewer) {
      if (!force && dismissedDate === todayDate) {
        this.clearUpdateAvailable();
        return;
      }

      this.notifyUpdateAvailable(manifest);
    } else {
      this.clearUpdateAvailable();
    }
  }

  private notifyUpdateAvailable(manifest?: CloudVersionManifest) {
    this.updateAvailable = true;
    if (manifest) {
      this.latestManifest = manifest;
    }
    const isNativeOta = isNativeAndroidRuntime() && Capacitor.isPluginAvailable('CapacitorUpdater');
    this.listeners.forEach((listener) =>
      listener(true, {
        version: manifest?.version || this.latestManifest?.version || 'Latest',
        releaseNotes: manifest?.releaseNotes || this.latestManifest?.releaseNotes,
        isNativeOta,
      })
    );
  }

  public clearUpdateAvailable() {
    this.updateAvailable = false;
    this.listeners.forEach((listener) => listener(false));
  }

  public subscribe(listener: UpdateListener): () => void {
    this.listeners.add(listener);
    listener(this.updateAvailable, {
      version: this.latestManifest?.version,
      releaseNotes: this.latestManifest?.releaseNotes,
      isNativeOta: isNativeAndroidRuntime() && Capacitor.isPluginAvailable('CapacitorUpdater'),
    });
    return () => this.listeners.delete(listener);
  }

  public isUpdateAvailable(): boolean {
    return this.updateAvailable;
  }

  public getLatestManifest(): CloudVersionManifest | null {
    return this.latestManifest;
  }

  public dismissUpdate() {
    this.updateAvailable = false;
    this.clearUpdateAvailable();
    try {
      const todayDate = getTodayDateString();
      safeLocalStorageSet('cp_dismissed_update_date', todayDate);
    } catch {}
  }

  private async fetchGithubReleaseManifest(now: number): Promise<CloudVersionManifest | null> {
    try {
      const res = await fetch(`${DEFAULT_UPDATE_MANIFEST_URL}?_t=${now}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && typeof data.version === 'string' && typeof data.buildTime === 'number') {
        return data as CloudVersionManifest;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Non-blocking OTA Cloud Update Check:
   * 1. On native Android: Checks Firestore app_updates/latest AND GitHub Releases update-manifest.json
   *    (prefers whichever has a newer version / includes bundle ZIP URLs).
   * 2. On Web/PWA: Checks Firestore app_updates/latest and falls back to /version.json.
   */
  public async checkForUpdate(force = false): Promise<boolean> {
    const now = Date.now();
    if (!force && this.isChecking) return this.updateAvailable;
    if (!force && now - this.lastCheckTime < 8000) return this.updateAvailable;

    this.isChecking = true;
    this.lastCheckTime = now;
    try {
      safeLocalStorageSet(OTA_LAST_CHECK_KEY, String(now));
    } catch {}

    try {
      let cloudManifest: CloudVersionManifest | null = null;

      // Probe A: Direct Firebase Firestore (Fastest realtime metadata)
      try {
        const snap = await getDoc(doc(db, 'app_updates', 'latest'));
        if (snap.exists()) {
          const data = snap.data();
          if (data && typeof data.buildTime === 'number') {
            cloudManifest = data as CloudVersionManifest;
          }
        }
      } catch {}

      // Probe B: On native Android APKs, also check GitHub Releases update-manifest.json
      // to pick up live ZIP bundle URLs published automatically by GitHub Actions.
      if (isNativeAndroidRuntime()) {
        const ghManifest = await this.fetchGithubReleaseManifest(now);
        if (ghManifest) {
          if (
            !cloudManifest ||
            isVersionHigher(ghManifest.version, cloudManifest.version) ||
            (!isVersionHigher(cloudManifest.version, ghManifest.version) &&
              Boolean(ghManifest.adminBundleUrl || ghManifest.riderBundleUrl))
          ) {
            cloudManifest = {
              ...(cloudManifest || {}),
              ...ghManifest,
            };
          }
        }
      } else if (!cloudManifest) {
        // Probe C: Web / PWA local version.json fallback
        try {
          const res = await fetch(`/version.json?_t=${now}`, {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(4000),
          });
          if (res.ok) {
            const data = await res.json();
            if (data && typeof data.buildTime === 'number') {
              cloudManifest = data as CloudVersionManifest;
            }
          }
        } catch {}
      }

      if (cloudManifest) {
        this.handleManifestDiscovered(cloudManifest, force);
        return this.updateAvailable;
      } else {
        this.clearUpdateAvailable();
        return false;
      }
    } catch (err) {
      console.warn('Check live cloud update notice:', err);
      return false;
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Resolves the correct self-hosted OTA bundle ZIP URL for the current app flavor.
   */
  private resolveNativeBundleUrl(manifest: CloudVersionManifest | null): string {
    if (isRiderBuild()) {
      return manifest?.riderBundleUrl || DEFAULT_RIDER_BUNDLE_URL;
    }
    return manifest?.adminBundleUrl || DEFAULT_ADMIN_BUNDLE_URL;
  }

  /**
   * Applies update immediately:
   * - On Native Android APKs with @capgo/capacitor-updater:
   *   Downloads the flavor-specific ZIP bundle from GitHub Releases and swaps it live in-app.
   *   If offline / bundle missing / older APK without plugin, falls back gracefully to in-app reload.
   * - On Web / PWA:
   *   Triggers Service Worker SKIP_WAITING & reloads smoothly.
   */
  public async applyUpdate(): Promise<void> {
    if (this.isApplying) return;
    this.isApplying = true;

    const manifest = this.latestManifest;
    const targetBuildTime = manifest ? manifest.buildTime : CURRENT_LOCAL_BUILD_TIME;
    const targetVersion = manifest ? manifest.version : CURRENT_LOCAL_VERSION;

    // Immediately hide banner so UI responds instantaneously
    this.clearUpdateAvailable();

    try {
      // Native Android OTA ZIP Bundle Swap
      if (isNativeAndroidRuntime()) {
        const updater = await getNativeUpdaterPlugin();
        if (updater && typeof updater.download === 'function' && typeof updater.set === 'function') {
          const bundleUrl = this.resolveNativeBundleUrl(manifest);
          const bundleVersion = targetVersion.replace(/^v/i, '').trim();

          try {
            this.emitProgress({
              applying: true,
              phase: 'downloading',
              message: `लाइव अपडेट v${bundleVersion} डाउनलोड हो रहा है...`,
            });

            const bundle = await updater.download({
              url: bundleUrl,
              version: bundleVersion,
            });

            if (bundle && bundle.id) {
              this.emitProgress({
                applying: true,
                phase: 'applying',
                message: `लाइव अपडेट v${bundleVersion} लागू हो रहा है...`,
              });

              safeLocalStorageSet('cp_active_build_time', String(targetBuildTime));
              safeLocalStorageSet('cp_active_version', targetVersion);
              safeLocalStorageSet('cp_applied_version', targetVersion);
              safeLocalStorageSet(OTA_APPLIED_VERSION_KEY, targetVersion);
              localStorage.removeItem('cp_dismissed_update_date');
              safeLocalStorageSet('cp_streamed_live', 'true');

              await updater.set(bundle);
              this.emitProgress({ applying: false, phase: 'done' });
              return;
            }
          } catch (otaErr) {
            console.warn('Native OTA bundle download/apply fallback:', otaErr);
            this.emitProgress({
              applying: false,
              phase: 'error',
              message: 'नया लाइव बंडल अभी उपलब्ध नहीं है, कृपया थोड़ा बाद में प्रयास करें।',
            });
            // Do not falsely mark as applied if native download failed
            this.isApplying = false;
            return;
          }
        }
      }

      // Web / PWA or legacy APK without native updater plugin
      try {
        safeLocalStorageSet('cp_active_build_time', String(targetBuildTime));
        safeLocalStorageSet('cp_active_version', targetVersion);
        safeLocalStorageSet('cp_applied_version', targetVersion);
        localStorage.removeItem('cp_dismissed_update_date');
        safeLocalStorageSet('cp_streamed_live', 'true');
      } catch {}

      if (this.swRegistration && this.swRegistration.waiting) {
        this.swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      }

      setTimeout(() => {
        window.location.reload();
      }, 250);
    } finally {
      this.isApplying = false;
    }
  }
}

/**
 * Ensures the latest build manifest is synced to Firestore ONLY if local code is newer than cloud
 * (prevents older APK/cached versions from downgrading newer cloud release metadata).
 */
export async function syncLatestManifestToFirestore(): Promise<void> {
  try {
    const latestRef = doc(db, 'app_updates', 'latest');
    const existingSnap = await getDoc(latestRef);
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as Partial<CloudVersionManifest> | undefined;
      const cloudVersion = String(existing?.version || '');
      const cloudBuildTime = typeof existing?.buildTime === 'number' ? existing.buildTime : 0;
      const localIsNewer =
        isVersionHigher(APP_VERSION, cloudVersion) ||
        (!isVersionHigher(cloudVersion, APP_VERSION) && CURRENT_LOCAL_BUILD_TIME > cloudBuildTime);
      if (!localIsNewer) {
        return;
      }
    }

    const updateData = {
      version: APP_VERSION,
      buildTime: CURRENT_LOCAL_BUILD_TIME,
      buildDate: getTodayDateString(),
      releaseNotes: `v${APP_VERSION} - Fast Parallel COD Sync, Offline Retry Queue & Self-Hosted Live OTA Updates`,
      adminBundleUrl: DEFAULT_ADMIN_BUNDLE_URL,
      riderBundleUrl: DEFAULT_RIDER_BUNDLE_URL,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(latestRef, updateData, { merge: true });
  } catch {}
}

export const liveUpdateService = new LiveUpdateService();
