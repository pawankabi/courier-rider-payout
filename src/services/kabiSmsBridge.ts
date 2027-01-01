/**
 * Non-Blocking Bridge: Mirrors Automated Mobile SIM SMS into KabiTech Solution SMS (1-on-1 Chat)
 *
 * Guarantees:
 * - Mobile SIM background SMS is NEVER delayed, blocked, or disabled.
 * - Strict deduplication by actionId (120s) or phone+message (10s) so SettlementTab / double-triggers
 *   never send duplicate KabiTech messages.
 * - Automatic hub-scoped offline retry queue (persisted in protected localStorage key).
 * - Delivery status log tracking SIM ✓ | KabiTech ✓ / ⏳ for Admin visibility.
 */

import {
  ADMIN_PARTICIPANT_ID,
  getOrCreateDirectChat,
  getRiderChatParticipantId,
  sendChatMessage,
} from './kabiChatService';
import { auth } from '../firebase';

export type KabiAutoSmsCategory =
  | 'advance'
  | 'incentive'
  | 'salary'
  | 'cod_alert'
  | 'festival'
  | 'bulk'
  | 'general';

export interface MirrorSmsPayload {
  hubId?: string;
  riderPhone: string;
  riderName?: string;
  message: string;
  category?: KabiAutoSmsCategory;
  actionId?: string;
  simOk?: boolean;
  fromRetryQueue?: boolean;
}

export interface QueuedKabiAutoSms {
  id: string;
  hubId: string;
  riderPhone: string;
  riderName: string;
  message: string;
  category: KabiAutoSmsCategory;
  actionId?: string;
  simOk: boolean;
  createdAt: number;
  attempts: number;
}

export interface SmsDeliveryStatusRecord {
  id: string;
  riderPhone: string;
  riderName: string;
  category: KabiAutoSmsCategory;
  simOk: boolean;
  kabiOk: boolean;
  kabiPending: boolean;
  messagePreview: string;
  timestamp: number;
}

const QUEUE_KEY = 'cp_kabi_auto_sms_queue_v1';
const LOG_KEY = 'cp_sms_delivery_log_v1';
const MAX_LOG_ITEMS = 40;
const MAX_QUEUE_ITEMS = 60;

// In-memory deduplication guards (shared across smsService & nativeSms!)
const recentMirrorActionIds = new Map<string, number>();
const recentMirrorContentKeys = new Map<string, number>();
const inFlightMirrorKeys = new Set<string>();
const statusListeners = new Set<(records: SmsDeliveryStatusRecord[]) => void>();

let isFlushingQueue = false;
let autoRetryInitialized = false;

function clean10Digits(phone: string): string {
  return (phone || '').replace(/\D/g, '').slice(-10);
}

/**
 * Safely resolve the currently active Hub ID across Admin App and Rider/Staff Companion App.
 */
export function resolveActiveSmsHubId(explicitHubId?: string): string {
  if (explicitHubId && explicitHubId.trim() && explicitHubId.trim() !== 'guest') {
    return explicitHubId.trim();
  }
  if (typeof window === 'undefined') return '';
  try {
    const resolved = (
      localStorage.getItem('cp_active_admin_hub_id') ||
      sessionStorage.getItem('cp_active_admin_hub_id') ||
      localStorage.getItem('active_hub_id') ||
      sessionStorage.getItem('active_hub_id') ||
      localStorage.getItem('active_companion_hub_id') ||
      sessionStorage.getItem('active_companion_hub_id') ||
      localStorage.getItem('cp_authenticated_hub_id') ||
      sessionStorage.getItem('cp_authenticated_hub_id') ||
      auth?.currentUser?.uid ||
      localStorage.getItem('cp_last_auth_uid') ||
      ''
    ).trim();
    return resolved === 'guest' ? '' : resolved;
  } catch {
    return '';
  }
}

function readQueue(): QueuedKabiAutoSms[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(items: QueuedKabiAutoSms[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (items.length === 0) {
      localStorage.removeItem(QUEUE_KEY);
    } else {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-MAX_QUEUE_ITEMS)));
    }
  } catch {
    // Ignore storage quota errors — never break SIM SMS
  }
}

export function getRecentSmsDeliveryLog(): SmsDeliveryStatusRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function notifyStatusListeners(records: SmsDeliveryStatusRecord[]): void {
  statusListeners.forEach((cb) => {
    try {
      cb(records);
    } catch {
      // Ignore listener errors
    }
  });
}

export function recordSmsDeliveryStatus(record: SmsDeliveryStatusRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getRecentSmsDeliveryLog();
    const idx = existing.findIndex((r) => r.id === record.id);
    let next: SmsDeliveryStatusRecord[];
    if (idx >= 0) {
      const merged: SmsDeliveryStatusRecord = {
        ...existing[idx],
        simOk: existing[idx].simOk || record.simOk,
        kabiOk: existing[idx].kabiOk || record.kabiOk,
        kabiPending: record.kabiOk ? false : record.kabiPending,
        timestamp: Math.max(existing[idx].timestamp, record.timestamp),
      };
      next = [merged, ...existing.filter((_, i) => i !== idx)];
    } else {
      next = [record, ...existing];
    }
    const trimmed = next.slice(0, MAX_LOG_ITEMS);
    localStorage.setItem(LOG_KEY, JSON.stringify(trimmed));
    notifyStatusListeners(trimmed);
  } catch {
    // Non-fatal
  }
}

export function subscribeSmsDeliveryLog(
  listener: (records: SmsDeliveryStatusRecord[]) => void
): () => void {
  statusListeners.add(listener);
  listener(getRecentSmsDeliveryLog());
  return () => {
    statusListeners.delete(listener);
  };
}

function enqueueRetryItem(item: QueuedKabiAutoSms): void {
  const queue = readQueue();
  const dedupIdx = queue.findIndex((q) => q.id === item.id);
  if (dedupIdx >= 0) {
    queue[dedupIdx] = { ...queue[dedupIdx], ...item, attempts: queue[dedupIdx].attempts + 1 };
  } else {
    queue.push(item);
  }
  writeQueue(queue);
}

function removeFromRetryQueue(id: string): void {
  const queue = readQueue();
  const next = queue.filter((q) => q.id !== id);
  if (next.length !== queue.length) {
    writeQueue(next);
  }
}

function makeMirrorRecordId(cleanPhone: string, trimmedMsg: string, actionId?: string): string {
  if (actionId && actionId.trim()) return `act_${actionId.trim()}`;
  const snippet = trimmedMsg.slice(0, 48).replace(/\s+/g, '_');
  return `msg_${cleanPhone}_${snippet}`;
}

export function getAutoSmsCategoryMeta(category?: KabiAutoSmsCategory): {
  label: string;
  badgeClass: string;
  accentClass: string;
} {
  switch (category) {
    case 'advance':
      return {
        label: '💸 ऑटो एडवांस अलर्ट',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
        accentClass: 'border-l-4 border-l-rose-500',
      };
    case 'incentive':
      return {
        label: '🎁 ऑटो इंसेंटिव अलर्ट',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        accentClass: 'border-l-4 border-l-emerald-500',
      };
    case 'salary':
      return {
        label: '💰 वेतन / पेआउट अलर्ट',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300',
        accentClass: 'border-l-4 border-l-indigo-500',
      };
    case 'cod_alert':
      return {
        label: '📊 COD हिसाब अलर्ट',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
        accentClass: 'border-l-4 border-l-amber-500',
      };
    case 'festival':
      return {
        label: '🎉 त्योहार शुभकामना',
        badgeClass: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300',
        accentClass: 'border-l-4 border-l-fuchsia-500',
      };
    case 'bulk':
      return {
        label: '📣 बल्क हिसाब अलर्ट',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300',
        accentClass: 'border-l-4 border-l-sky-500',
      };
    default:
      return {
        label: '🔔 ऑटो हिसाब अलर्ट',
        badgeClass: 'bg-teal-100 text-teal-800 border-teal-300',
        accentClass: 'border-l-4 border-l-teal-500',
      };
  }
}

/**
 * Safely mirrors an automated SMS message into the rider's 1-on-1 KabiTech Solution SMS chat
 * with the Hub Admin ('admin'). ALWAYS triggers unread count increment + loud ringtone + notification
 * on the rider's device without blocking or affecting mobile SIM background SMS.
 */
export async function mirrorSmsToKabiTechChat(payload: MirrorSmsPayload): Promise<boolean> {
  initKabiAutoSmsRetryListener();

  const cleanPhone = clean10Digits(payload.riderPhone);
  const trimmedMsg = (payload.message || '').trim();
  if (!cleanPhone || cleanPhone.length < 10 || !trimmedMsg) {
    return false;
  }

  const hubId = resolveActiveSmsHubId(payload.hubId);
  if (!hubId) {
    return false;
  }

  const category: KabiAutoSmsCategory = payload.category || 'general';
  const recordId = makeMirrorRecordId(cleanPhone, trimmedMsg, payload.actionId);
  const riderName = (payload.riderName || '').trim() || `राइडर (${cleanPhone})`;
  const simOk = Boolean(payload.simOk);

  // Deduplication guards (skipped when explicitly flushing from retry queue)
  const now = Date.now();
  const actionKey = payload.actionId ? `act:::${payload.actionId.trim()}` : '';
  const contentKey = `${cleanPhone}:::${trimmedMsg}`;

  if (!payload.fromRetryQueue) {
    if (inFlightMirrorKeys.has(actionKey || contentKey)) {
      return true;
    }
    if (actionKey) {
      const prevAct = recentMirrorActionIds.get(actionKey);
      if (prevAct && now - prevAct < 120000) {
        if (simOk) {
          recordSmsDeliveryStatus({
            id: recordId,
            riderPhone: cleanPhone,
            riderName,
            category,
            simOk: true,
            kabiOk: true,
            kabiPending: false,
            messagePreview: trimmedMsg.slice(0, 90),
            timestamp: now,
          });
        }
        return true;
      }
      recentMirrorActionIds.set(actionKey, now);
    } else {
      const prevContent = recentMirrorContentKeys.get(contentKey);
      if (prevContent && now - prevContent < 10000) {
        if (simOk) {
          recordSmsDeliveryStatus({
            id: recordId,
            riderPhone: cleanPhone,
            riderName,
            category,
            simOk: true,
            kabiOk: true,
            kabiPending: false,
            messagePreview: trimmedMsg.slice(0, 90),
            timestamp: now,
          });
        }
        return true;
      }
      recentMirrorContentKeys.set(contentKey, now);
    }
  }

  inFlightMirrorKeys.add(actionKey || contentKey);

  // Periodic cleanup
  if (recentMirrorActionIds.size > 100) {
    for (const [k, t] of recentMirrorActionIds.entries()) {
      if (now - t > 180000) recentMirrorActionIds.delete(k);
    }
  }
  if (recentMirrorContentKeys.size > 100) {
    for (const [k, t] of recentMirrorContentKeys.entries()) {
      if (now - t > 30000) recentMirrorContentKeys.delete(k);
    }
  }

  try {
    // Always send as ADMIN_PARTICIPANT_ID so rider gets unread badge + loud alert ringtone!
    let adminSenderName = 'हब एडमिन';
    let adminSenderVerified = false;
    try {
      const savedName = (
        localStorage.getItem('cp_admin_sender_name') ||
        sessionStorage.getItem('cp_admin_sender_name') ||
        ''
      ).trim();
      const savedVerified = (
        localStorage.getItem('cp_admin_sender_verified') ||
        sessionStorage.getItem('cp_admin_sender_verified') ||
        ''
      ).trim();
      if (savedName) adminSenderName = savedName;
      adminSenderVerified = savedVerified === '1';
    } catch {}

    const sender = {
      id: ADMIN_PARTICIPANT_ID,
      name: adminSenderName,
      role: 'admin' as const,
      isVerified: adminSenderVerified,
    };
    const recipient = {
      id: getRiderChatParticipantId(cleanPhone),
      name: riderName,
      phone: cleanPhone,
      role: 'rider' as const,
    };

    const chat = await getOrCreateDirectChat(hubId, sender, recipient);
    await sendChatMessage({
      hubId,
      chat,
      sender,
      text: trimmedMsg,
      type: 'text',
      isAutoSms: true,
      autoSmsCategory: category,
    });

    removeFromRetryQueue(recordId);
    recordSmsDeliveryStatus({
      id: recordId,
      riderPhone: cleanPhone,
      riderName,
      category,
      simOk,
      kabiOk: true,
      kabiPending: false,
      messagePreview: trimmedMsg.slice(0, 90),
      timestamp: Date.now(),
    });
    return true;
  } catch (err) {
    console.warn('KabiTech auto-SMS mirror deferred to retry queue:', err);
    enqueueRetryItem({
      id: recordId,
      hubId,
      riderPhone: cleanPhone,
      riderName,
      message: trimmedMsg,
      category,
      actionId: payload.actionId,
      simOk,
      createdAt: payload.fromRetryQueue ? Date.now() : now,
      attempts: 1,
    });
    recordSmsDeliveryStatus({
      id: recordId,
      riderPhone: cleanPhone,
      riderName,
      category,
      simOk,
      kabiOk: false,
      kabiPending: true,
      messagePreview: trimmedMsg.slice(0, 90),
      timestamp: Date.now(),
    });
    return false;
  } finally {
    inFlightMirrorKeys.delete(actionKey || contentKey);
  }
}

/**
 * Flush any KabiTech auto-SMS messages that were queued while offline.
 */
export async function flushPendingKabiAutoSmsQueue(): Promise<number> {
  if (isFlushingQueue || typeof window === 'undefined') return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;

  const queue = readQueue();
  if (queue.length === 0) return 0;

  isFlushingQueue = true;
  let flushed = 0;
  try {
    for (const item of queue) {
      if (item.attempts > 12) {
        removeFromRetryQueue(item.id);
        continue;
      }
      const ok = await mirrorSmsToKabiTechChat({
        hubId: item.hubId,
        riderPhone: item.riderPhone,
        riderName: item.riderName,
        message: item.message,
        category: item.category,
        actionId: item.actionId,
        simOk: item.simOk,
        fromRetryQueue: true,
      });
      if (ok) flushed++;
    }
  } finally {
    isFlushingQueue = false;
  }
  return flushed;
}

/**
 * Auto-initializes offline retry listeners once per app session.
 */
export function initKabiAutoSmsRetryListener(): void {
  if (autoRetryInitialized || typeof window === 'undefined') return;
  autoRetryInitialized = true;

  const tryFlush = () => {
    void flushPendingKabiAutoSmsQueue();
  };

  window.addEventListener('online', tryFlush);
  window.addEventListener('focus', tryFlush);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tryFlush();
  });

  // Light retry check every 20s ONLY when queue is non-empty
  window.setInterval(() => {
    if (readQueue().length > 0) {
      tryFlush();
    }
  }, 20000);

  // One immediate check on boot
  window.setTimeout(tryFlush, 3000);
}
