import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isLocationSharingConsentEnabled,
  pushRiderLocationUpdate,
  readDeviceBattery,
  setLocationSharingConsentEnabled,
  stopRiderLocationSharing,
} from '../services/riderLocationService';

interface UseRiderLocationSharingParams {
  enabledForUser: boolean;
  hubId: string;
  participantId: string;
  riderId?: string;
  riderName: string;
  phone?: string;
}

export interface RiderLocationSharingState {
  isSharing: boolean;
  isBusy: boolean;
  batteryLevel: number | null;
  isCharging: boolean | null;
  lastUpdatedAt: number | null;
  lastError: string | null;
  toggleSharing: () => void;
  sendNow: () => void;
}

export function useRiderLocationSharing({
  enabledForUser,
  hubId,
  participantId,
  riderId,
  riderName,
  phone,
}: UseRiderLocationSharingParams): RiderLocationSharingState {
  const [isSharing, setIsSharing] = useState<boolean>(() =>
    enabledForUser ? isLocationSharingConsentEnabled(hubId, participantId) : false
  );
  const [isBusy, setIsBusy] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState<boolean | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{
    lat: number;
    lng: number;
    accuracy: number | null;
    speedKmh: number | null;
    heading: number | null;
  } | null>(null);
  const lastPushAtRef = useRef<number>(0);

  // Sync consent state whenever rider/hub identity changes
  useEffect(() => {
    if (!enabledForUser || !hubId || !participantId) {
      setIsSharing(false);
      return;
    }
    setIsSharing(isLocationSharingConsentEnabled(hubId, participantId));
  }, [enabledForUser, hubId, participantId]);

  const flushLocation = useCallback(
    async (
      coords: {
        lat: number;
        lng: number;
        accuracy: number | null;
        speedKmh: number | null;
        heading: number | null;
      },
      force = false
    ) => {
      if (!enabledForUser || !hubId || !participantId) return;
      const now = Date.now();
      if (!force && now - lastPushAtRef.current < 45_000) {
        return;
      }
      lastPushAtRef.current = now;
      lastCoordsRef.current = coords;

      const bat = await readDeviceBattery();
      setBatteryLevel(bat.batteryLevel);
      setIsCharging(bat.isCharging);

      await pushRiderLocationUpdate({
        hubId,
        participantId,
        riderId,
        riderName,
        phone,
        lat: coords.lat,
        lng: coords.lng,
        accuracy: coords.accuracy,
        speedKmh: coords.speedKmh,
        heading: coords.heading,
        batteryLevel: bat.batteryLevel,
        isCharging: bat.isCharging,
      });
      setLastUpdatedAt(Date.now());
      setLastError(null);
    },
    [enabledForUser, hubId, participantId, riderId, riderName, phone]
  );

  const requestSingleFix = useCallback(
    (force = true) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setLastError('इस डिवाइस में GPS लोकेशन सपोर्ट नहीं है');
        return;
      }
      setIsBusy(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setIsBusy(false);
          const speedKmh =
            typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0
              ? pos.coords.speed * 3.6
              : null;
          void flushLocation(
            {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy ?? null,
              speedKmh,
              heading: pos.coords.heading ?? null,
            },
            force
          );
        },
        (err) => {
          setIsBusy(false);
          if (err.code === 1) {
            setLastError('लोकेशन परमिशन बंद है — फोन Settings में Location Allow करें');
          } else if (err.code === 2) {
            setLastError('GPS बंद है — कृपया मोबाइल का Location (GPS) चालू करें');
          } else {
            setLastError('लोकेशन मिलने में समय लग रहा है...');
          }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 }
      );
    },
    [flushLocation]
  );

  // Start / stop live watcher based on rider's explicit consent
  useEffect(() => {
    if (!enabledForUser || !hubId || !participantId || !isSharing) {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    // Immediate battery preview & first GPS fix
    void readDeviceBattery().then((bat) => {
      setBatteryLevel(bat.batteryLevel);
      setIsCharging(bat.isCharging);
    });
    requestSingleFix(true);

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const speedKmh =
            typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0
              ? pos.coords.speed * 3.6
              : null;
          void flushLocation(
            {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy ?? null,
              speedKmh,
              heading: pos.coords.heading ?? null,
            },
            false
          );
        },
        (err) => {
          if (err.code === 1) {
            setLastError('लोकेशन परमिशन बंद है — Settings में Allow करें');
          }
        },
        { enableHighAccuracy: true, maximumAge: 25000, timeout: 20000 }
      );
    }

    // Light heartbeat every 3 minutes (skips while hidden to conserve Firebase writes & battery!)
    const heartbeat = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (lastCoordsRef.current) {
        void flushLocation(lastCoordsRef.current, true);
      } else {
        requestSingleFix(true);
      }
    }, 180_000);

    // Immediately push fresh coordinates as soon as internet reconnects or app returns to foreground
    const handleOnline = () => {
      requestSingleFix(true);
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        requestSingleFix(false);
      }
    };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      window.clearInterval(heartbeat);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabledForUser, hubId, participantId, isSharing, flushLocation, requestSingleFix]);

  const toggleSharing = useCallback(() => {
    if (!enabledForUser || !hubId || !participantId) return;
    setIsSharing((prev) => {
      const next = !prev;
      setLocationSharingConsentEnabled(hubId, participantId, next);
      if (!next) {
        setLastError(null);
        void stopRiderLocationSharing(hubId, participantId);
      }
      return next;
    });
  }, [enabledForUser, hubId, participantId]);

  const sendNow = useCallback(() => {
    if (!isSharing) return;
    requestSingleFix(true);
  }, [isSharing, requestSingleFix]);

  return {
    isSharing,
    isBusy,
    batteryLevel,
    isCharging,
    lastUpdatedAt,
    lastError,
    toggleSharing,
    sendNow,
  };
}
