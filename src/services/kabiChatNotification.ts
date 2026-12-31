import { registerPlugin } from '@capacitor/core';
import { isNativeAndroid } from './nativeSms';
import firebaseConfig from '../../firebase-applet-config.json';
import { UNIFIED_FIRESTORE_DATABASE_ID } from '../firebase';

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

/**
 * Plays a loud, unmistakable multi-pulse ringtone (much louder and longer than a regular SMS ping)
 * through a DynamicsCompressorNode for clear loudness without clipping, plus strong vibration.
 */
export function playKabiSmsReceiveTone(options?: {
  forceLoud?: boolean;
  bypassMute?: boolean;
}): void {
  if (!options?.bypassMute && isKabiAlertMuted()) {
    return;
  }

  const useLoud = options?.forceLoud ?? isKabiLoudRingtoneEnabled();

  try {
    const ctx = getAudioContext();
    if (ctx) {
      const now = ctx.currentTime;

      // Compressor + master gain makes ringtone clearly louder than standard SMS pings without distortion
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, now);
      compressor.knee.setValueAtTime(12, now);
      compressor.ratio.setValueAtTime(6, now);
      compressor.attack.setValueAtTime(0.003, now);
      compressor.release.setValueAtTime(0.14, now);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(useLoud ? 0.95 : 0.45, now);

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      const playRichTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const harmonic = ctx.createOscillator();
        const third = ctx.createOscillator();
        const gain = ctx.createGain();
        const harmGain = ctx.createGain();
        const thirdGain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        harmonic.type = 'sine';
        harmonic.frequency.setValueAtTime(freq * 1.5, now + startOffset);

        third.type = 'sine';
        third.frequency.setValueAtTime(freq * 2, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
        gain.gain.setValueAtTime(peakGain * 0.85, now + startOffset + duration * 0.6);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

        harmGain.gain.setValueAtTime(0.0001, now + startOffset);
        harmGain.gain.exponentialRampToValueAtTime(peakGain * 0.35, now + startOffset + 0.012);
        harmGain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration * 0.8);

        thirdGain.gain.setValueAtTime(0.0001, now + startOffset);
        thirdGain.gain.exponentialRampToValueAtTime(peakGain * 0.25, now + startOffset + 0.012);
        thirdGain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration * 0.65);

        osc.connect(gain);
        harmonic.connect(harmGain);
        third.connect(thirdGain);
        gain.connect(compressor);
        harmGain.connect(compressor);
        thirdGain.connect(compressor);

        osc.start(now + startOffset);
        harmonic.start(now + startOffset);
        third.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.03);
        harmonic.stop(now + startOffset + duration + 0.03);
        third.stop(now + startOffset + duration + 0.03);
      };

      // 3-pulse loud ringtone (~2.4 seconds total) — unmistakable in noisy hub environments!
      const pulses = useLoud ? [0, 0.78, 1.56] : [0, 0.78];
      for (const offset of pulses) {
        playRichTone(880, offset, 0.22, 0.65);         // A5
        playRichTone(1174.66, offset + 0.14, 0.24, 0.7); // D6
        playRichTone(1396.91, offset + 0.28, 0.34, 0.68); // F6 bright ring
      }
    }
  } catch {
    // Ignore audio context block on locked browsers
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(useLoud ? [450, 120, 450, 120, 600] : [220, 100, 220]);
    }
  } catch {
    // Vibration not available
  }
}

/**
 * Plays a loud test ringtone (bypassing mute) so rider/admin can verify volume immediately.
 */
export async function testKabiLoudRingtone(): Promise<void> {
  playKabiSmsReceiveTone({ forceLoud: true, bypassMute: true });
  if (isNativeAndroid()) {
    try {
      await KabiChatNotification.testLoudRingtone?.();
    } catch {
      // Graceful no-op on older APKs without this method
    }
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

  if (playAudioTone && !muted) {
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
