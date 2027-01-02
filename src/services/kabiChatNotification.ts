import { registerPlugin } from '@capacitor/core';
import { isNativeAndroid } from './nativeSms';
import firebaseConfig from '../../firebase-applet-config.json';
import { UNIFIED_FIRESTORE_DATABASE_ID } from '../firebase';

export interface AudioHealthStatus {
  isAdminApp: boolean;
  ringerMode: 'normal' | 'vibrate' | 'silent';
  dndActive: boolean;
  dndTotalSilence: boolean;
  alarmVolume: number;
  alarmMaxVolume: number;
  ringVolume: number;
  ringMaxVolume: number;
  musicVolume: number;
  musicMaxVolume: number;
  notificationVolume: number;
  notificationMaxVolume: number;
  allVolumesZero: boolean;
  alertMuted: boolean;
  canPlayLoudly: boolean;
}

interface KabiChatNotificationNative {
  checkNotificationPermission(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  showMessageNotification(options: {
    senderName: string;
    messageText: string;
    chatId?: string;
    totalUnread: number;
    silent?: boolean;
  }): Promise<{ success: boolean }>;
  clearNotifications(): Promise<{ success: boolean }>;
  configureBackgroundSync(options: {
    hubId: string;
    participantId: string;
    projectId: string;
    databaseId: string;
    apiKey: string;
    alertMuted?: boolean;
  }): Promise<{ scheduled: boolean }>;
  clearBackgroundSync(): Promise<{ cleared: boolean }>;
  setAlertMuted?(options: { muted: boolean }): Promise<{ muted: boolean }>;
  testLoudRingtone?(): Promise<{ played: boolean }>;
  getAudioHealth?(): Promise<AudioHealthStatus>;
  getFcmToken?(): Promise<{ token: string; configured: boolean }>;
  addListener?(
    eventName: 'fcmTokenRefresh',
    listenerFunc: (data: { token: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const KabiChatNotification = registerPlugin<KabiChatNotificationNative>('KabiChatNotification');
export const KabiChatNotificationNativeBridge = KabiChatNotification;

const ALERT_MUTED_KEY = 'cp_kabi_alert_muted';
const LOUD_MODE_KEY = 'cp_kabi_loud_mode';

export function isKabiAlertMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(ALERT_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setKabiAlertMuted(muted: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(ALERT_MUTED_KEY, muted ? 'true' : 'false');
    } catch {}
  }
  if (isNativeAndroid()) {
    KabiChatNotification.setAlertMuted?.({ muted }).catch(() => {});
  }
}

export function isKabiLoudRingtoneEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = localStorage.getItem(LOUD_MODE_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setKabiLoudRingtoneEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOUD_MODE_KEY, enabled ? 'true' : 'false');
  } catch {}
}

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let baseDocumentTitle: string | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function initKabiAudioUnlock(): void {
  if (typeof window === 'undefined' || audioUnlocked) return;
  const unlock = () => {
    audioUnlocked = true;
    getAudioContext();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('touchstart', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

let sharedAlertAudio: HTMLAudioElement | null = null;
const CUSTOM_ALERT_AUDIO_URL = '/sounds/kabitech_loud_alert.wav';
const LOUD_VIBRATE_PATTERN = [520, 140, 520, 140, 520, 140, 520, 140, 750];

/**
 * Plays our exact mastered 4.65s loud custom SMS alert audio (/sounds/kabitech_loud_alert.wav)
 * with synced ~4.4s vibration on Web/Desktop. On native Android, native channel v3 + MediaPlayer
 * handles playback to prevent any double sound or calling-ringtone mixing.
 */
export function playKabiSmsReceiveTone(options?: {
  forceLoud?: boolean;
  bypassMute?: boolean;
}): void {
  if (!options?.bypassMute && isKabiAlertMuted()) {
    return;
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(LOUD_VIBRATE_PATTERN);
    }
  } catch {
    // Vibration not available
  }

  if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
    try {
      if (sharedAlertAudio) {
        sharedAlertAudio.pause();
        sharedAlertAudio.currentTime = 0;
      } else {
        sharedAlertAudio = new Audio(CUSTOM_ALERT_AUDIO_URL);
        sharedAlertAudio.preload = 'auto';
      }
      sharedAlertAudio.volume = 1.0;
      const playPromise = sharedAlertAudio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          playFallbackWebSynthTone();
        });
      }
      return;
    } catch {
      // Fall through to Web Audio fallback
    }
  }

  playFallbackWebSynthTone();
}

function playFallbackWebSynthTone(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, now);
    compressor.ratio.setValueAtTime(6, now);
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.95, now);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    const playNote = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.75, now + start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(gain);
      gain.connect(compressor);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    };

    for (const s of [0, 1.12, 2.24, 3.36]) {
      playNote(783.99, s, 0.28);
      playNote(1046.5, s + 0.13, 0.30);
      playNote(1318.51, s + 0.26, 0.34);
      playNote(1567.98, s + 0.41, 0.48);
    }
  } catch {
    // Ignore blocked audio contexts
  }
}

/**
 * Plays our exact loud 4.65s custom ringtone + strong vibration (bypassing mute)
 * so rider/admin can verify the exact real alert immediately with zero double sound.
 */
export async function testKabiLoudRingtone(): Promise<void> {
  if (isNativeAndroid()) {
    try {
      await KabiChatNotification.testLoudRingtone?.();
      return;
    } catch {
      // Fallback only if older APK lacks native plugin method
    }
  }
  playKabiSmsReceiveTone({ forceLoud: true, bypassMute: true });
}

/**
 * Reads phone audio volume & DND state (Android only, read-only).
 * Returns null on Web or older APKs that don't expose getAudioHealth().
 */
export async function getKabiAudioHealth(): Promise<AudioHealthStatus | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await KabiChatNotification.getAudioHealth?.();
    if (!res || typeof res.canPlayLoudly !== 'boolean') return null;
    return res;
  } catch {
    return null;
  }
}

/**
 * Plays a soft subtle pop tone when sending a message.
 */
export function playKabiSmsSendTone(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  } catch {
    // Ignore
  }
}

export async function requestKabiNotificationPermission(): Promise<boolean> {
  if (isNativeAndroid()) {
    try {
      const check = await KabiChatNotification.checkNotificationPermission();
      if (check?.granted) return true;
      const res = await KabiChatNotification.requestNotificationPermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') return true;
      if (Notification.permission === 'denied') return false;
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch {
      return false;
    }
  }
  return false;
}

export async function configureNativeBackgroundChatSync(hubId: string, participantId: string): Promise<void> {
  if (!isNativeAndroid() || !hubId || !participantId) return;
  try {
    await KabiChatNotification.configureBackgroundSync({
      hubId,
      participantId,
      projectId: firebaseConfig.projectId || '',
      databaseId: UNIFIED_FIRESTORE_DATABASE_ID,
      apiKey: firebaseConfig.apiKey || '',
      alertMuted: isKabiAlertMuted(),
    });
  } catch {
    // Graceful no-op on older APKs without this plugin
  }
}

export async function clearNativeBackgroundChatSync(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await KabiChatNotification.clearBackgroundSync();
  } catch {
    // Ignore
  }
}

export async function syncAppUnreadBadge(totalUnread: number): Promise<void> {
  const safeCount = Math.max(0, Math.floor(totalUnread));

  // 1. Update browser tab title badge cleanly
  if (typeof document !== 'undefined') {
    if (baseDocumentTitle === null) {
      baseDocumentTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
    }
    if (safeCount > 0) {
      const label = safeCount > 99 ? '99+' : String(safeCount);
      document.title = `(${label}) ${baseDocumentTitle}`;
    } else if (baseDocumentTitle) {
      document.title = baseDocumentTitle;
    }
  }

  // 2. Update PWA / Desktop OS App Icon Badge if supported
  if (typeof navigator !== 'undefined') {
    const navAny = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      if (safeCount > 0 && typeof navAny.setAppBadge === 'function') {
        await navAny.setAppBadge(safeCount);
      } else if (safeCount === 0 && typeof navAny.clearAppBadge === 'function') {
        await navAny.clearAppBadge();
      }
    } catch {
      // Unsupported browser badge API
    }
  }

  // 3. Clear native Android system notifications & badge when everything is read
  if (safeCount === 0 && isNativeAndroid()) {
    try {
      await KabiChatNotification.clearNotifications();
    } catch {
      // Ignore
    }
  }
}

export async function triggerIncomingKabiNotification(params: {
  senderName: string;
  messageText: string;
  chatId?: string;
  totalUnread: number;
  playAudioTone: boolean;
  showSystemBanner: boolean;
}): Promise<void> {
  const { senderName, messageText, chatId, totalUnread, playAudioTone, showSystemBanner } = params;

  const muted = isKabiAlertMuted();
  const useNativeAlertAudio = isNativeAndroid() && showSystemBanner;

  // On native Android with system banner, let native channel v3 + R.raw.kabitech_loud_alert
  // play the SINGLE loud 4.65s custom sound & strong vibration (zero double-sound mixing!).
  if (playAudioTone && !muted && !useNativeAlertAudio) {
    playKabiSmsReceiveTone();
  }

  await syncAppUnreadBadge(totalUnread);

  if (!showSystemBanner) return;

  if (isNativeAndroid()) {
    try {
      await KabiChatNotification.showMessageNotification({
        senderName,
        messageText,
        chatId: chatId || '',
        totalUnread: Math.max(1, totalUnread),
        silent: muted,
      });
      return;
    } catch {
      if (playAudioTone && !muted) {
        playKabiSmsReceiveTone();
      }
      // Fall through to web notification fallback
    }
  }

  // Web Notification API when page is hidden or user granted permission
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      if (document.hidden) {
        new Notification(`${senderName} • KabiTech Solution SMS`, {
          body: messageText,
          tag: `kabi_chat_${chatId || 'general'}`,
          silent: false,
        });
      }
    } catch {
      // Ignore browser notification restrictions
    }
  }
}
