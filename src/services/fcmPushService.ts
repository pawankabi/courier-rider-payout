/**
 * Firebase Cloud Messaging (FCM) Instant Push Service
 *
 * - Stores each participant's Android FCM device token in:
 *     hubs/{hubId}/kabi_push_tokens/{participantId}
 *   (Strictly multi-tenant hub-isolated, stores NO PII / phone / secrets.)
 * - Caches recipient tokens in memory for 30s to keep Firestore reads minimal.
 * - Fires high-priority FCM HTTP v1 push via /api/send-fcm (Vercel Serverless Function,
 *   no Blaze plan required) in non-blocking mode so chat & SIM SMS are NEVER slowed down.
 * - Gracefully becomes a no-op until google-services.json + FIREBASE_SERVICE_ACCOUNT_JSON
 *   are configured; existing 15-min JobScheduler fallback continues seamlessly meanwhile.
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { isNativeAndroid } from './nativeSms';
import { KabiChatNotificationNativeBridge } from './kabiChatNotification';

const PUSH_API_URL = isNativeAndroid()
  ? 'https://courier-rider-payout.vercel.app/api/send-fcm'
  : '/api/send-fcm';

const TOKEN_CACHE_TTL_MS = 30_000;
const EMPTY_TOKEN_CACHE_TTL_MS = 3_000;
const MAX_TOKENS_PER_PARTICIPANT = 5;

interface CachedTokens {
  tokens: string[];
  fetchedAt: number;
}

const recipientTokenCache = new Map<string, CachedTokens>();

function getAppFlavor(): 'rider' | 'admin' {
  try {
    return import.meta.env.VITE_APP_TARGET === 'cod_companion' ? 'rider' : 'admin';
  } catch {
    return 'admin';
  }
}

/**
 * Fetches this Android device's FCM token (if google-services.json is configured)
 * and persists it into hubs/{hubId}/kabi_push_tokens/{participantId}.
 * Returns true if a real FCM token is registered (so background polling can be paused to save reads).
 */
export async function registerKabiFcmPushToken(params: {
  hubId: string;
  participantId: string;
  name: string;
  role: 'admin' | 'rider' | 'staff';
  explicitToken?: string;
}): Promise<{ registered: boolean; token?: string }> {
  const { hubId, participantId, name, role, explicitToken } = params;
  if (!hubId || !participantId || !db) return { registered: false };
  if (!isNativeAndroid() && !explicitToken) return { registered: false };

  try {
    let token = (explicitToken || '').trim();
    if (!token) {
      const res = await KabiChatNotificationNativeBridge.getFcmToken?.();
      if (!res || !res.configured || !res.token) {
        return { registered: false };
      }
      token = res.token.trim();
    }
    if (!token) return { registered: false };

    const path = `hubs/${hubId}/kabi_push_tokens/${participantId}`;
    const ref = doc(db, path);
    let existingTokens: string[] = [];
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        if (Array.isArray(d?.tokens)) {
          existingTokens = d.tokens.filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 10);
        }
      }
    } catch {
      // Proceed to merge write
    }

    const deduped = [token, ...existingTokens.filter((t) => t !== token)].slice(
      0,
      MAX_TOKENS_PER_PARTICIPANT
    );

    await setDoc(
      ref,
      {
        hubId,
        participantId,
        name: (name || '').slice(0, 100),
        role,
        token,
        tokens: deduped,
        platform: 'android',
        appFlavor: getAppFlavor(),
        updatedAt: Date.now(),
      },
      { merge: true }
    );

    recipientTokenCache.set(`${hubId}:::${participantId}`, {
      tokens: deduped,
      fetchedAt: Date.now(),
    });

    return { registered: true, token };
  } catch (err) {
    console.warn('FCM token registration skipped:', err);
    return { registered: false };
  }
}

/**
 * Removes this device's FCM token from Firestore on logout so logged-out users
 * never receive someone else's notifications.
 */
export async function unregisterKabiFcmPushToken(
  hubId: string,
  participantId: string
): Promise<void> {
  if (!hubId || !participantId || !db || !isNativeAndroid()) return;
  try {
    const res = await KabiChatNotificationNativeBridge.getFcmToken?.();
    const myToken = res?.token?.trim();
    if (!myToken) return;

    const path = `hubs/${hubId}/kabi_push_tokens/${participantId}`;
    const ref = doc(db, path);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;

    const d = snap.data();
    const currentTokens: string[] = Array.isArray(d?.tokens)
      ? d.tokens.filter((t: unknown): t is string => typeof t === 'string' && t !== myToken)
      : [];

    await setDoc(
      ref,
      {
        tokens: currentTokens,
        token: currentTokens[0] || '',
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    recipientTokenCache.delete(`${hubId}:::${participantId}`);
  } catch {
    // Non-fatal
  }
}

async function fetchParticipantTokens(hubId: string, participantId: string): Promise<string[]> {
  if (!hubId || !participantId || !db) return [];
  const cacheKey = `${hubId}:::${participantId}`;
  const now = Date.now();
  const cached = recipientTokenCache.get(cacheKey);
  if (cached) {
    const ttl = cached.tokens.length > 0 ? TOKEN_CACHE_TTL_MS : EMPTY_TOKEN_CACHE_TTL_MS;
    if (now - cached.fetchedAt < ttl) {
      return cached.tokens;
    }
  }

  try {
    const snap = await getDoc(doc(db, `hubs/${hubId}/kabi_push_tokens/${participantId}`));
    if (!snap.exists()) {
      recipientTokenCache.set(cacheKey, { tokens: [], fetchedAt: now });
      return [];
    }
    const data = snap.data();
    const list: string[] = Array.isArray(data?.tokens)
      ? data.tokens.filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 10)
      : typeof data?.token === 'string' && data.token.trim().length > 10
      ? [data.token.trim()]
      : [];
    recipientTokenCache.set(cacheKey, { tokens: list, fetchedAt: now });
    return list;
  } catch {
    return [];
  }
}

/**
 * Triggers an instant high-priority FCM push alert (wakes killed/locked Android phones in ~1s
 * with the loud kabitech_sms_alerts_v2 ringtone!). Completely non-blocking & fail-safe.
 */
export async function sendInstantKabiPushAlert(params: {
  hubId: string;
  recipientIds: string[];
  senderId: string;
  senderName: string;
  messageText: string;
  chatId: string;
  category?: string;
  mutedBy?: Record<string, boolean>;
}): Promise<void> {
  const { hubId, recipientIds, senderId, senderName, messageText, chatId, category, mutedBy } =
    params;
  if (!hubId || !recipientIds?.length) return;

  try {
    const activeTargets = Array.from(
      new Set(
        recipientIds.filter((pid) => pid && pid !== senderId && !mutedBy?.[pid])
      )
    ).slice(0, 40);

    if (activeTargets.length === 0) return;

    const tokenLists = await Promise.all(
      activeTargets.map((pid) => fetchParticipantTokens(hubId, pid))
    );
    const allTokens = Array.from(new Set(tokenLists.flat())).slice(0, 50);
    if (allTokens.length === 0) return;

    await fetch(PUSH_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tokens: allTokens,
        senderName: (senderName || 'KabiTech Solution SMS').slice(0, 100),
        messageText: (messageText || 'नया मैसेज आया है').slice(0, 400),
        chatId: chatId || '',
        category: category || 'chat',
        totalUnread: 1,
      }),
    }).catch(() => {
      // Network/config unavailable — local listener & fallback sync remain unaffected
    });
  } catch {
    // Never disrupt chat or SIM SMS flow
  }
}
