import { Capacitor, registerPlugin } from '@capacitor/core';
import { KabiAutoSmsCategory, mirrorSmsToKabiTechChat } from './kabiSmsBridge';

export interface BackgroundSmsPlugin {
  sendSms(options: { phoneNumber: string; message: string; actionId?: string }): Promise<{
    success: boolean;
    message?: string;
  }>;
  checkSmsPermissions(): Promise<{ hasPermission: boolean }>;
  requestSmsPermissions(): Promise<{ granted: boolean }>;
  checkContactsPermission?(): Promise<{ hasPermission: boolean }>;
  requestContactsPermission?(): Promise<{ granted: boolean }>;
  checkAllPermissions?(): Promise<{
    smsGranted: boolean;
    phoneGranted: boolean;
    contactsGranted: boolean;
    allGranted: boolean;
  }>;
  requestAllPermissions?(): Promise<{
    granted: boolean;
    smsGranted: boolean;
    contactsGranted: boolean;
  }>;
  openAppSettings?(): Promise<{ success: boolean }>;
}

export const BackgroundSms = registerPlugin<BackgroundSmsPlugin>('BackgroundSms');

/**
 * Checks whether the app is currently running inside a native Android APK container.
 */
export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * General check for any native mobile container.
 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Seamlessly requests runtime SEND_SMS and READ_PHONE_STATE permissions when running inside native Android APK.
 */
export async function ensureSmsPermissions(): Promise<boolean> {
  if (!isNativeAndroid()) return true;
  try {
    const status = await BackgroundSms.checkSmsPermissions();
    if (status && status.hasPermission) {
      return true;
    }
    const req = await BackgroundSms.requestSmsPermissions();
    return Boolean(req && req.granted);
  } catch (err) {
    console.warn('Error checking/requesting SMS permissions:', err);
    return false;
  }
}

/**
 * Opens Android Application Details Settings screen directly so user can grant permissions with 1 tap.
 */
export async function openNativeAppSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    if (BackgroundSms.openAppSettings) {
      const res = await BackgroundSms.openAppSettings();
      return Boolean(res?.success);
    }
    return false;
  } catch (err) {
    console.warn('Error opening native app settings:', err);
    return false;
  }
}

// In-memory deduplication & in-flight locks to prevent double SMS dispatch across overlapping hooks or slow network
const recentSmsDispatches = new Map<string, number>();
const recentNativeActionIds = new Map<string, number>();
const inFlightNativeKeys = new Set<string>();

/**
 * Automatically requests SMS and Contacts permissions on startup.
 * Checks whether permissions are already granted on device. If not, prompts directly.
 */
export async function autoRequestStartupPermissions(): Promise<{
  smsGranted: boolean;
  contactsGranted: boolean;
  allGranted: boolean;
}> {
  if (!isNativeAndroid()) {
    return { smsGranted: true, contactsGranted: true, allGranted: true };
  }

  try {
    // 1. Check current runtime status from device
    if (BackgroundSms.checkAllPermissions) {
      const current = await BackgroundSms.checkAllPermissions();
      if (current && (current.allGranted || current.smsGranted)) {
        return {
          smsGranted: Boolean(current.smsGranted),
          contactsGranted: Boolean(current.contactsGranted),
          allGranted: Boolean(current.allGranted),
        };
      }
    } else {
      const smsCheck = await BackgroundSms.checkSmsPermissions();
      if (smsCheck && smsCheck.hasPermission) {
        return { smsGranted: true, contactsGranted: true, allGranted: true };
      }
    }

    // 2. Trigger native runtime permission prompt directly (no manual navigation required)
    if (BackgroundSms.requestAllPermissions) {
      const res = await BackgroundSms.requestAllPermissions();
      return {
        smsGranted: Boolean(res?.smsGranted),
        contactsGranted: Boolean(res?.contactsGranted),
        allGranted: Boolean(res?.granted),
      };
    } else {
      const smsReq = await BackgroundSms.requestSmsPermissions();
      return {
        smsGranted: Boolean(smsReq?.granted),
        contactsGranted: false,
        allGranted: Boolean(smsReq?.granted),
      };
    }
  } catch (err) {
    console.warn('Startup permissions auto-request notice:', err);
    return { smsGranted: false, contactsGranted: false, allGranted: false };
  }
}

export interface SendNativeSmsResult {
  success: boolean;
  isNative: boolean;
  deduplicated?: boolean;
  message?: string;
  error?: string;
}

/**
 * Dispatches an SMS directly via the device's native SIM card in the background (Hisab Kitab style).
 * Automatically requests runtime permission and records into system sent messages.
 * Includes in-flight mutex + 60s content deduplication + 120s actionId deduplication.
 */
export interface NativeSmsMirrorMeta {
  hubId?: string;
  riderName?: string;
  category?: KabiAutoSmsCategory;
  skipMirror?: boolean;
}

export async function sendNativeBackgroundSms(
  phoneNumber: string,
  message: string,
  actionId?: string,
  mirrorMeta?: NativeSmsMirrorMeta
): Promise<SendNativeSmsResult> {
  const cleanPhone = (phoneNumber || '').trim().replace(/\D/g, '').slice(-10);
  if (!cleanPhone || cleanPhone.length < 10) {
    return {
      success: false,
      isNative: isNativeAndroid(),
      error: 'अमान्य फोन नंबर (Invalid 10-digit phone number)',
    };
  }

  const targetNumber = `+91${cleanPhone}`;
  const trimmedMsg = (message || '').trim();
  const dedupKey = `${cleanPhone}:::${trimmedMsg}`;
  const cleanActionKey = actionId ? `act:::${actionId}` : '';
  const now = Date.now();

  // 1. Check in-flight lock: by actionId when provided (allows 2 distinct entries), otherwise by message
  if (cleanActionKey ? inFlightNativeKeys.has(cleanActionKey) : inFlightNativeKeys.has(dedupKey)) {
    return {
      success: true,
      isNative: isNativeAndroid(),
      deduplicated: true,
      message: '✅ सिम से SMS पहले ही भेजा जा रहा है।',
    };
  }

  // 2. Check 120s actionId lock (guards against differing totals/texts or duplicate triggers for the same ledger entry)
  if (cleanActionKey) {
    const lastActionTime = recentNativeActionIds.get(cleanActionKey);
    if (lastActionTime && now - lastActionTime < 120000) {
      return {
        success: true,
        isNative: isNativeAndroid(),
        deduplicated: true,
        message: '✅ इस एंट्री का SMS पहले ही भेजा जा चुका है।',
      };
    }
  } else {
    // 3. Fallback 3s exact-message lock only when caller has no actionId
    const lastTime = recentSmsDispatches.get(dedupKey);
    if (lastTime && now - lastTime < 3000) {
      return {
        success: true,
        isNative: isNativeAndroid(),
        deduplicated: true,
        message: '✅ सिम से SMS पहले ही भेजा जा चुका है।',
      };
    }
  }

  if (cleanActionKey) {
    inFlightNativeKeys.add(cleanActionKey);
    recentNativeActionIds.set(cleanActionKey, now);
  } else {
    inFlightNativeKeys.add(dedupKey);
    recentSmsDispatches.set(dedupKey, now);
  }

  // Periodic cleanup of deduplication maps
  if (recentSmsDispatches.size > 60) {
    for (const [k, t] of recentSmsDispatches.entries()) {
      if (now - t > 30000) recentSmsDispatches.delete(k);
    }
  }
  if (recentNativeActionIds.size > 60) {
    for (const [k, t] of recentNativeActionIds.entries()) {
      if (now - t > 180000) recentNativeActionIds.delete(k);
    }
  }

  if (isNativeAndroid()) {
    try {
      // 1. Ensure runtime SEND_SMS permission
      const hasPermission = await ensureSmsPermissions();
      if (!hasPermission) {
        if (cleanActionKey) recentNativeActionIds.delete(cleanActionKey);
        else recentSmsDispatches.delete(dedupKey);
        return {
          success: false,
          isNative: true,
          error: 'SMS अनुमति अस्वीकृत (SMS permission denied in Android Settings)',
        };
      }

      // 2. Dispatch directly via native SIM SmsManager
      const res = await BackgroundSms.sendSms({
        phoneNumber: targetNumber,
        message: trimmedMsg,
        ...(actionId ? { actionId } : {}),
      });

      if (res && res.success) {
        if (!mirrorMeta?.skipMirror) {
          void mirrorSmsToKabiTechChat({
            hubId: mirrorMeta?.hubId,
            riderPhone: cleanPhone,
            riderName: mirrorMeta?.riderName,
            message: trimmedMsg,
            category: mirrorMeta?.category || 'general',
            actionId,
            simOk: true,
          });
        }
        return {
          success: true,
          isNative: true,
          message: '✅ सिम से SMS सफलतापूर्वक भेजा गया।',
        };
      } else {
        // Still deliver to KabiTech SMS even if SIM failed (never drop rider notification!)
        if (!mirrorMeta?.skipMirror) {
          void mirrorSmsToKabiTechChat({
            hubId: mirrorMeta?.hubId,
            riderPhone: cleanPhone,
            riderName: mirrorMeta?.riderName,
            message: trimmedMsg,
            category: mirrorMeta?.category || 'general',
            actionId,
            simOk: false,
          });
        }
        if (cleanActionKey) recentNativeActionIds.delete(cleanActionKey);
        else recentSmsDispatches.delete(dedupKey);
        return {
          success: false,
          isNative: true,
          error: res?.message || 'सिम से SMS नहीं भेजा जा सका',
        };
      }
    } catch (pluginErr: any) {
      if (cleanActionKey) recentNativeActionIds.delete(cleanActionKey);
      else recentSmsDispatches.delete(dedupKey);
      console.error('Native SIM SMS dispatch error:', pluginErr);
      return {
        success: false,
        isNative: true,
        error: pluginErr?.message || 'सिम से SMS नहीं भेजा जा सका',
      };
    } finally {
      inFlightNativeKeys.delete(dedupKey);
      if (cleanActionKey) inFlightNativeKeys.delete(cleanActionKey);
    }
  }

  inFlightNativeKeys.delete(dedupKey);
  if (cleanActionKey) inFlightNativeKeys.delete(cleanActionKey);

  // Web Browser / Desktop standard fallback (no popup/window.open in automated background)
  // Also deliver to KabiTech SMS so rider gets instant alert & loud ringtone!
  if (!mirrorMeta?.skipMirror) {
    void mirrorSmsToKabiTechChat({
      hubId: mirrorMeta?.hubId,
      riderPhone: cleanPhone,
      riderName: mirrorMeta?.riderName,
      message: trimmedMsg,
      category: mirrorMeta?.category || 'general',
      actionId,
      simOk: false,
    });
  }
  return {
    success: true,
    isNative: false,
    message: 'Web environment: background SMS simulated',
  };
}

/**
 * Standard WhatsApp share link
 */
export function getWhatsAppShareUrl(phoneNumber: string, message: string): string {
  const cleanPhone = (phoneNumber || '').trim().replace(/\D/g, '').slice(-10);
  return `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`;
}
