import {
  collection,
  doc,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';

export interface RiderLiveLocation {
  participantId: string;
  riderId?: string;
  riderName: string;
  phone?: string;
  hubId: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  speedKmh?: number | null;
  heading?: number | null;
  batteryLevel?: number | null; // 0..100
  isCharging?: boolean | null;
  sharingEnabled: boolean;
  updatedAt: number;
  lastOnlineAt?: number;
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

const CONSENT_KEY_PREFIX = 'cp_rider_loc_consent_';

function consentStorageKey(hubId: string, participantId: string): string {
  return `${CONSENT_KEY_PREFIX}${hubId}_${participantId}`;
}

export function isLocationSharingConsentEnabled(
  hubId: string,
  participantId: string
): boolean {
  if (!hubId || !participantId || typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(consentStorageKey(hubId, participantId)) === '1';
  } catch {
    return false;
  }
}

export function setLocationSharingConsentEnabled(
  hubId: string,
  participantId: string,
  enabled: boolean
): void {
  if (!hubId || !participantId || typeof window === 'undefined') return;
  try {
    const key = consentStorageKey(hubId, participantId);
    if (enabled) {
      localStorage.setItem(key, '1');
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Safely reads battery percentage & charging status on Android WebView / Chrome.
 */
export async function readDeviceBattery(): Promise<{
  batteryLevel: number | null;
  isCharging: boolean | null;
}> {
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof nav?.getBattery !== 'function') {
      return { batteryLevel: null, isCharging: null };
    }
    const bm = await nav.getBattery();
    if (!bm || typeof bm.level !== 'number' || !Number.isFinite(bm.level)) {
      return { batteryLevel: null, isCharging: null };
    }
    const pct = Math.max(0, Math.min(100, Math.round(bm.level * 100)));
    return {
      batteryLevel: pct,
      isCharging: typeof bm.charging === 'boolean' ? bm.charging : null,
    };
  } catch {
    return { batteryLevel: null, isCharging: null };
  }
}

/**
 * Writes the rider's live GPS location + battery % into hubs/{hubId}/kabi_locations/{participantId}.
 */
export async function pushRiderLocationUpdate(params: {
  hubId: string;
  participantId: string;
  riderId?: string;
  riderName: string;
  phone?: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  speedKmh?: number | null;
  heading?: number | null;
  batteryLevel?: number | null;
  isCharging?: boolean | null;
}): Promise<void> {
  const {
    hubId,
    participantId,
    riderId,
    riderName,
    phone,
    lat,
    lng,
    accuracy,
    speedKmh,
    heading,
    batteryLevel,
    isCharging,
  } = params;
  if (!hubId || !participantId || !db) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const now = Date.now();
  const payload: RiderLiveLocation = {
    participantId,
    riderId: riderId || '',
    riderName: (riderName || 'राइडर').trim().slice(0, 100),
    phone: (phone || '').replace(/\D/g, '').slice(-10),
    hubId,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? Math.round(accuracy) : null,
    speedKmh:
      typeof speedKmh === 'number' && Number.isFinite(speedKmh) && speedKmh >= 0
        ? Math.round(speedKmh)
        : null,
    heading:
      typeof heading === 'number' && Number.isFinite(heading) ? Math.round(heading) : null,
    batteryLevel:
      typeof batteryLevel === 'number' && Number.isFinite(batteryLevel)
        ? Math.max(0, Math.min(100, Math.round(batteryLevel)))
        : null,
    isCharging: typeof isCharging === 'boolean' ? isCharging : null,
    sharingEnabled: true,
    updatedAt: now,
    lastOnlineAt: now,
  };

  try {
    await setDoc(doc(db, `hubs/${hubId}/kabi_locations/${participantId}`), payload, {
      merge: true,
    });
  } catch (err) {
    console.warn('Rider location update failed:', err);
  }
}

/**
 * Cleanly marks location sharing as turned OFF when rider revokes consent.
 */
export async function stopRiderLocationSharing(
  hubId: string,
  participantId: string
): Promise<void> {
  if (!hubId || !participantId || !db) return;
  try {
    await setDoc(
      doc(db, `hubs/${hubId}/kabi_locations/${participantId}`),
      {
        participantId,
        hubId,
        sharingEnabled: false,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  } catch {
    // ignore
  }
}

/**
 * Real-time subscription for Admin App to view all riders' live location + battery %.
 */
export function subscribeToHubRiderLocations(
  hubId: string,
  onUpdate: (locations: RiderLiveLocation[]) => void
): () => void {
  if (!hubId || !db) {
    onUpdate([]);
    return () => {};
  }
  const colRef = collection(db, `hubs/${hubId}/kabi_locations`);
  return onSnapshot(
    colRef,
    (snap) => {
      const list: RiderLiveLocation[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Partial<RiderLiveLocation>;
        if (
          d &&
          typeof d.lat === 'number' &&
          Number.isFinite(d.lat) &&
          typeof d.lng === 'number' &&
          Number.isFinite(d.lng)
        ) {
          list.push({
            participantId: docSnap.id,
            riderId: d.riderId || '',
            riderName: d.riderName || 'राइडर',
            phone: d.phone || '',
            hubId: d.hubId || hubId,
            lat: d.lat,
            lng: d.lng,
            accuracy: typeof d.accuracy === 'number' ? d.accuracy : null,
            speedKmh: typeof d.speedKmh === 'number' ? d.speedKmh : null,
            heading: typeof d.heading === 'number' ? d.heading : null,
            batteryLevel: typeof d.batteryLevel === 'number' ? d.batteryLevel : null,
            isCharging: typeof d.isCharging === 'boolean' ? d.isCharging : null,
            sharingEnabled: Boolean(d.sharingEnabled),
            updatedAt: Number(d.updatedAt || 0),
            lastOnlineAt: Number(d.lastOnlineAt || d.updatedAt || 0),
          });
        }
      });
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(list);
    },
    (err) => {
      console.warn('Live location subscription error:', err);
    }
  );
}

export function isLocationFreshLive(loc: RiderLiveLocation, now = Date.now()): boolean {
  if (!loc.sharingEnabled) return false;
  return now - (loc.updatedAt || 0) < 3 * 60 * 1000; // <= 3 minutes
}

export function formatLastLocationTime(ts?: number): string {
  if (!ts) return 'अज्ञात';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'अभी लाइव';
  if (diffSec < 3600) {
    return `${Math.max(1, Math.floor(diffSec / 60))} मि. पहले`;
  }
  if (diffSec < 86400) {
    return `${Math.floor(diffSec / 3600)} घं. पहले`;
  }
  try {
    return new Date(ts).toLocaleDateString('hi-IN', {
      day: '2-digit',
      month: 'short',
    });
  } catch {
    return 'पुराना';
  }
}

export function getBatteryVisualTone(level?: number | null): {
  bg: string;
  text: string;
  border: string;
  pinColor: string;
} {
  if (typeof level !== 'number') {
    return {
      bg: 'bg-slate-100',
      text: 'text-slate-600',
      border: 'border-slate-300',
      pinColor: '#64748b',
    };
  }
  if (level <= 20) {
    return {
      bg: 'bg-rose-50',
      text: 'text-rose-700',
      border: 'border-rose-300',
      pinColor: '#e11d48',
    };
  }
  if (level <= 45) {
    return {
      bg: 'bg-amber-50',
      text: 'text-amber-800',
      border: 'border-amber-300',
      pinColor: '#d97706',
    };
  }
  return {
    bg: 'bg-emerald-50',
    text: 'text-emerald-800',
    border: 'border-emerald-300',
    pinColor: '#059669',
  };
}
