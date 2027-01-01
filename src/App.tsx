import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  PackagePlus, 
  Users, 
  BarChart3, 
  Receipt, 
  Bike, 
  ShieldCheck, 
  RefreshCw, 
  Info,
  Calendar,
  Layers,
  ChevronRight,
  TrendingUp,
  Download,
  Upload,
  CloudDownload,
  Cloud,
  CloudOff,
  CheckCircle2,
  Shield,
  ShieldAlert,
  X,
  Eye,
  Share2,
  Sparkles,
  CreditCard,
  Scale,
  Gift,
  IndianRupee,
  Wrench,
  LockOpen,
  MapPin
} from 'lucide-react';
import { AdminToolsDrawer } from './components/AdminToolsDrawer';
import { PdfUnlockModal } from './components/PdfUnlockModal';
import { copyAppShareLink, SHARE_SUCCESS_MESSAGE, getRiderStatementUrl } from './utils/shareLink';
import { User, onAuthStateChanged } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { 
  cleanForFirestore, 
  syncUserProfile, 
  subscribeToUserData, 
  subscribeToCurrentUserDoc,
  subscribeToDefaultSubscriptionConfig,
  migrateLocalStorageToFirestore,
  saveRiderToFirestore, 
  deleteRiderFromFirestore,
  updateRidersOrderInFirestore,
  saveDeliveryToFirestore, 
  deleteDeliveryFromFirestore,
  batchUpdateDeliveriesAndSettlement,
  batchImportBackupToFirestore,
  isSuperAdmin,
  SUPER_ADMIN_EMAIL,
  normalizeUserPermissions,
  normalizeUserSubscription,
  isEntityOwnedByUser,
  syncPublicRiderStatement,
  writeAdvanceEntryToFirestore,
  writeIncentiveEntryToFirestore,
  deleteAdvanceFromFirestore,
  deleteIncentiveFromFirestore,
  resetRiderAccountInFirestore,
  syncSettledAdvancesAndIncentivesToFirestore,
  permanentlyDeleteDeliveryFromFirestore,
  permanentlyDeleteRiderFromFirestore,
  permanentlyDeleteAdvanceFromFirestore,
  permanentlyDeleteIncentiveFromFirestore,
  emptyAllTrashInFirestore,
  recoverRiderLedgerHistoryFromFirestore
} from './services/firestoreSync';
import { 
  formatIncentiveSmsText, 
  dispatchAutomatedSms 
} from './services/smsService';
import { safeLocalStorageSet } from './services/appStorageAndFirebaseShield';
import { cleanupDeletedRiderInCodSystem } from './services/codService';
import { 
  Rider, 
  DeliveryEntry, 
  SettlementRecord, 
  TabType,
  UserPermissions,
  UserRateConfig,
  AppUser,
  DEFAULT_USER_PERMISSIONS,
  DEFAULT_USER_RATE_CONFIG,
  UserSubscription,
  DEFAULT_USER_SUBSCRIPTION,
  checkSubscriptionLock,
  RiderAdvanceEntry,
  RiderIncentiveEntry,
  PublicRiderStatement,
  HubAutoBackupSnapshot
} from './types';
import { RiderLedgerStatement } from './components/RiderLedgerStatement';
import { StatementErrorBoundary } from './components/StatementErrorBoundary';
import { DownloadedPdfOverlay } from './components/DownloadedPdfOverlay';
import { 
  getCachedAuthUserId,
  loadRidersFromStorage, 
  saveRidersToStorage, 
  loadDeliveriesFromStorage, 
  saveDeliveriesToStorage,
  loadSettlementsFromStorage,
  saveSettlementsToStorage,
  saveSettingsToStorage,
  loadSettingsFromStorage,
  hasUserCachedData,
  purgeLegacyMockStorage,
  loadQuickStatsSummary,
  saveQuickStatsSummary,
  loadAtomicWorkspaceSnapshotFromIDB,
  saveAtomicWorkspaceSnapshotToIDB
} from './utils/storage';
import {
  reportCurrentUserStorageFootprintOncePerDay,
  runSafeFirebaseRollingRetentionCheck,
} from './services/firebaseStorageManager';
import {
  calculateActiveAdvanceTotal,
  calculateActiveIncentiveTotal,
  reindexAndSanitizeRiderBalances
} from './utils/payoutCalculations';
import {
  executeSettlementAdvances,
  calculateRiderFinancialState,
  calculateMasterSettlement
} from './utils/masterAccountingEngine';
import {
  DailyEntrySkeleton,
  RidersTabSkeleton,
  AnalyticsReportsSkeleton,
  SettlementTabSkeleton,
} from './components/SkeletonLoaders';
import { downloadJsonBackup, downloadExcelMasterBackup, parseBackupFile } from './utils/backup';
import { exportAllCodDataForBackup, importAllCodDataFromBackup } from './services/codService';
import { initKeepAlive } from './utils/keepAlive';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { DailyEntryTab } from './components/DailyEntryTab';
import { RidersTab } from './components/RidersTab';
import { AdvancesTab } from './components/AdvancesTab';
import { IncentivesTab } from './components/IncentivesTab';
import { AnalyticsReportsTab } from './components/AnalyticsReportsTab';
import { SettlementTab } from './components/SettlementTab';
import { AdminDashboardTab } from './components/AdminDashboardTab';
import { DeactivatedScreen } from './components/DeactivatedScreen';
import { PendingApprovalScreen } from './components/PendingApprovalScreen';
import { UserAccountMenu } from './components/UserAccountMenu';
import { AuthModal } from './components/AuthModal';
import { SyncOldAppModal } from './components/SyncOldAppModal';
import { SyncExtractedData } from './services/oldAppSync';
import { getTodayDateString, formatDateDisplay, formatINR } from './utils/formatters';
import { FestivalBannerCard } from './components/FestivalBannerCard';
import { FestivalGreetingsModal } from './components/FestivalGreetingsModal';
import { SubscriptionAlertBanner } from './components/SubscriptionAlertBanner';
import { UserPaymentModal } from './components/UserPaymentModal';
import { PaywallLockScreen } from './components/PaywallLockScreen';
import { LegalPoliciesModal, PolicyTab } from './components/LegalPoliciesModal';
import { PublicComplianceFooter } from './components/PublicComplianceFooter';
import { App as CapacitorApp } from '@capacitor/app';
import { activateUserPlanImmediately, reconcilePendingCheckoutOnResume } from './services/razorpayCheckout';
import { AppLockScreen } from './components/AppLockScreen';
import { 
  isAppLockEnabled, 
  recordUserActivity, 
  recordAppBackground, 
  recordAppUnlock, 
  shouldTriggerAppLock 
} from './services/biometricService';
import { isNativeAndroid, autoRequestStartupPermissions, openNativeAppSettings } from './services/nativeSms';
import { VerifiedBadge } from './components/VerifiedBadge';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { CodStandaloneApp } from './components/CodStandaloneApp';
import { CodCompanionApp } from './components/CodCompanionApp';
import { KabiTechSmsApp } from './components/kabiSms/KabiTechSmsApp';
import { KabiSmsLauncherButton, KabiSmsIncomingBanner } from './components/kabiSms/KabiSmsLauncherButton';
import { useKabiChatNotifications } from './hooks/useKabiChatNotifications';
import {
  ADMIN_PARTICIPANT_ID,
  MASTER_ADMIN_NAME,
  KabiParticipant,
  getRiderChatParticipantId,
} from './services/kabiChatService';
import { RiderLiveMapModal } from './components/RiderLiveMapModal';
import { ShareAppModal } from './components/ShareAppModal';
import { isRiderBuild } from './utils/shareLink';
import { liveUpdateService, syncLatestManifestToFirestore } from './services/liveUpdateService';
import { SafetyShieldModal } from './components/SafetyShieldModal';
import { auditAndHealAllRiderLedgers, takeSafetySnapshot, initAutonomousSafetySentinel } from './services/safetyShield';
import { TrashRecoveryModal } from './components/TrashRecoveryModal';
import { CloudBackupsModal } from './components/CloudBackupsModal';
import { HubProfitLossModal } from './components/HubProfitLossModal';
import { RiderAttendanceModal } from './components/RiderAttendanceModal';
import { loadAllHubAttendance, loadAllHubExpenses } from './services/hubOperationsService';
import { SecurityPinModal } from './components/SecurityPinModal';
import { ChangeSecurityPinModal } from './components/ChangeSecurityPinModal';
import { createAutoCloudBackup } from './services/autoBackupService';
import { 
  restoreRiderInFirestore, 
  restoreDeliveryInFirestore, 
  restoreAdvanceInFirestore, 
  restoreIncentiveInFirestore 
} from './services/firestoreSync';

/**
 * Route Resolver for COD Entry (हिसाब किताब) Standalone Companion Mobile Web App:
 * Strictly matches 'cod-entry' (NEVER generic 'rider' keyword).
 */
function parseCodCompanionRoute(): boolean {
  if (typeof window === 'undefined') return false;

  // 1. Direct Build-Time Target Check
  const appTarget = (import.meta.env.VITE_APP_TARGET || '').trim().toLowerCase();
  if (appTarget === 'admin') {
    return false;
  }
  if (appTarget === 'cod_companion' || appTarget === 'companion') {
    return true;
  }

  const hash = window.location.hash || '';
  const pathname = window.location.pathname || '';
  const search = window.location.search || '';

  // 2. Strict cod-entry check ONLY (Do NOT check generic 'rider' keyword)
  const isCodRoute = 
    hash.includes('cod-entry') || 
    pathname.includes('/cod-entry') || 
    search.includes('app=cod-entry') || 
    search.includes('cod=entry');

  return isCodRoute;
}

/**
 * Robust Route Resolver for Public Read-Only Rider Statement / Ledger:
 * Supports:
 * - /statement/:riderId or /ledger/:riderId
 * - #statement/:riderId or #/statement/:riderId or #statement=:riderId
 * - ?statement=:riderId or ?rider=:riderId or ?riderId=:riderId or ?ledger=:riderId
 */
function parseRiderStatementRoute(): string | null {
  if (typeof window === 'undefined') return null;

  const hash = window.location.hash || '';
  const pathname = window.location.pathname || '';
  const search = window.location.search || '';

  // 1. Search Query Parameters: ?statement=... or ?rider=... or ?riderId=... or ?ledger=...
  const params = new URLSearchParams(search);
  const query = 
    params.get('statement') || 
    params.get('rider') || 
    params.get('riderId') || 
    params.get('ledger') || 
    params.get('riderStatement');
  if (query && query !== ':riderId') {
    return decodeURIComponent(query).trim() || null;
  }

  // 1b. Check query parameters embedded in hash: #/statement?riderId=...
  if (hash.includes('?')) {
    try {
      const hashQuery = hash.split('?')[1];
      const hashParams = new URLSearchParams(hashQuery);
      const hashVal = 
        hashParams.get('statement') || 
        hashParams.get('rider') || 
        hashParams.get('riderId') || 
        hashParams.get('ledger') || 
        hashParams.get('riderStatement');
      if (hashVal && hashVal !== ':riderId') {
        return decodeURIComponent(hashVal).trim() || null;
      }
    } catch {}
  }

  // 2. Hash routing: #/statement/rider/:riderId or #/statement/:riderId or #statement/:riderId or #statement=:riderId or #/ledger/:riderId
  if (hash.includes('statement') || hash.includes('ledger')) {
    const matchRider = hash.match(/(?:statement|ledger)\/rider\/([^\/?#]+)/i);
    if (matchRider && matchRider[1]) {
      const val = decodeURIComponent(matchRider[1]).replace(/\/+$/, '').trim();
      if (val && val !== ':riderId' && val !== ':id') return val;
    }
    const match = hash.match(/(?:statement|ledger)[\/=]([^\/?#]+)/i);
    if (match && match[1] && match[1].toLowerCase() !== 'rider') {
      const val = decodeURIComponent(match[1]).replace(/\/+$/, '').trim();
      if (val && val !== ':riderId' && val !== ':id') return val;
    }
    const parts = hash.split(/(?:statement|ledger)[\/=]/i);
    if (parts.length > 1 && parts[1]) {
      const cleanedPart = parts[1].replace(/^rider\//i, '');
      const raw = cleanedPart.split(/[?#&]/)[0];
      if (raw) {
        const val = decodeURIComponent(raw).replace(/\/+$/, '').trim();
        if (val && val !== ':riderId' && val !== ':id' && val.toLowerCase() !== 'rider') return val;
      }
    }
  }

  // 3. Pathname routing: /statement/rider/:riderId or /statement/:riderId or /ledger/:riderId
  if (pathname.includes('/statement') || pathname.includes('/ledger')) {
    const matchRider = pathname.match(/\/(?:statement|ledger)\/rider\/([^\/?#]+)/i);
    if (matchRider && matchRider[1]) {
      const val = decodeURIComponent(matchRider[1]).replace(/\/+$/, '').trim();
      if (val && val !== ':riderId' && val !== ':id') return val;
    }
    const match = pathname.match(/\/(?:statement|ledger)\/([^\/?#]+)/i);
    if (match && match[1] && match[1].toLowerCase() !== 'rider') {
      const val = decodeURIComponent(match[1]).replace(/\/+$/, '').trim();
      if (val && val !== ':riderId' && val !== ':id') return val;
    }
  }

  return null;
}

function MainCourierApp() {
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    try {
      const saved = localStorage.getItem('cp_active_tab');
      if (saved && ['entry', 'riders', 'reports', 'settlement', 'festivals', 'admin'].includes(saved)) {
        return saved as TabType;
      }
    } catch {}
    return 'entry';
  });

  // Device Security / Biometric App Lock state:
  // Strictly follows the 15-Minute Rule and Native Android APK requirement:
  // - NEVER locks on web browsers (fingerprint is only supported on Android APK).
  // - NEVER locks while user is actively working inside the app.
  // - ONLY locks if inside native Android APK AND phone screen off / idle for >= 15 minutes.
  const [isAppLocked, setIsAppLocked] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (!isNativeAndroid()) return false;
    try {
      if (!isAppLockEnabled()) return false;
      return shouldTriggerAppLock();
    } catch {
      return false;
    }
  });

  // 1. User Activity Listener:
  // Catches all touches, clicks, typing, scrolling to ensure active work NEVER gets locked
  useEffect(() => {
    if (!isNativeAndroid()) return;

    const handleActivity = () => {
      recordUserActivity();
    };

    const activityEvents = ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'scroll', 'click'];
    activityEvents.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));

    return () => {
      activityEvents.forEach((ev) => window.removeEventListener(ev, handleActivity));
    };
  }, []);

  // 2. Phone Screen Off / Background / Resume Lifecycle (Native Android only):
  // When screen turns off or user switches apps -> record timestamp.
  // When user returns:
  // - If away for >= 15 minutes -> prompt for Fingerprint/PIN.
  // - If away for < 15 minutes -> continue smoothly without locking.
  useEffect(() => {
    if (!isNativeAndroid()) return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        recordAppBackground();
      } else if (document.visibilityState === 'visible') {
        if (isNativeAndroid() && isAppLockEnabled() && !isAppLocked) {
          if (shouldTriggerAppLock()) {
            setIsAppLocked(true);
          } else {
            recordUserActivity(true);
          }
        }
      }
    };

    let capAppStateSub: any = null;
    try {
      capAppStateSub = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          recordAppBackground();
        } else {
          if (isNativeAndroid() && isAppLockEnabled() && !isAppLocked) {
            if (shouldTriggerAppLock()) {
              setIsAppLocked(true);
            } else {
              recordUserActivity(true);
            }
          }
        }
      });
    } catch {}

    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', recordAppBackground);

    const handleLockChanged = (e: Event) => {
      const customEvent = e as CustomEvent<{ enabled: boolean }>;
      if (customEvent.detail) {
        if (!customEvent.detail.enabled) {
          setIsAppLocked(false);
        } else {
          recordUserActivity(true);
        }
      }
    };
    window.addEventListener('courier-payout:app-lock-changed', handleLockChanged);

    return () => {
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', recordAppBackground);
      window.removeEventListener('courier-payout:app-lock-changed', handleLockChanged);
      if (capAppStateSub && typeof capAppStateSub.then === 'function') {
        capAppStateSub.then((h: any) => h?.remove?.()).catch(() => {});
      } else if (capAppStateSub?.remove) {
        capAppStateSub.remove();
      }
    };
  }, [isAppLocked]);

  const [showPermissionPromptModal, setShowPermissionPromptModal] = useState(false);

  // Seamless Onboarding: Auto-request SMS & Contacts permissions on startup (Native Android)
  useEffect(() => {
    if (isNativeAndroid()) {
      autoRequestStartupPermissions()
        .then((res) => {
          if (!res.smsGranted) {
            setShowPermissionPromptModal(true);
          }
        })
        .catch((err) => {
          console.warn('Auto startup permissions notice:', err);
        });
    }
  }, []);

  // Persist activeTab across refreshes, app switching, and lock/unlock
  useEffect(() => {
    safeLocalStorageSet('cp_active_tab', activeTab);
  }, [activeTab]);

  // Session Stability: Keep active tab in localStorage so screen lock or incoming phone calls do not force a hard reload
  useEffect(() => {
    const handleRestoreTab = () => {
      try {
        const saved = localStorage.getItem('cp_active_tab');
        if (saved && ['entry', 'riders', 'reports', 'settlement', 'festivals', 'admin'].includes(saved)) {
          setActiveTab((prev) => (prev === saved ? prev : (saved as TabType)));
        }
      } catch {}
    };
    window.addEventListener('visibilitychange', handleRestoreTab);
    window.addEventListener('pageshow', handleRestoreTab);
    return () => {
      window.removeEventListener('visibilitychange', handleRestoreTab);
      window.removeEventListener('pageshow', handleRestoreTab);
    };
  }, []);

  const [viewingLedgerRiderId, setViewingLedgerRiderId] = useState<string | null>(null);

  const handleViewLedger = (riderId: string) => {
    setViewingLedgerRiderId(riderId);
  };
  
  // Safe Atomic Cold-Start Initialization:
  // For authenticated cloud sessions, wait ~10ms for the Atomic IndexedDB Snapshot (200MB Android / 20MB Web)
  // while QuickStatsSummary renders exact verified totals at 0ms — preventing 5MB localStorage mismatch flashes (e.g. ₹60,000 advance spike).
  const initialCachedUidRef = useRef<string | null>(getCachedAuthUserId());
  const isConsistentLocalCache = (
    cachedRiders: Rider[],
    cachedDeliveries: DeliveryEntry[],
    cachedSettlements: SettlementRecord[]
  ): boolean => {
    if (cachedRiders.length === 0) return true;
    if (cachedDeliveries.length === 0) return false;
    if (cachedSettlements.length === 0) {
      const hasAnySettledRecord = cachedRiders.some(
        (r) =>
          (r.advances || []).some(
            (a) => a && (a.status === 'Settled' || a.status === 'ADJUSTED' || Boolean((a as any).settlementId))
          ) ||
          (r.incentives || []).some(
            (i) => i && (i.status === 'Settled' || i.status === 'ADJUSTED' || Boolean((i as any).settlementId))
          )
      );
      if (hasAnySettledRecord) return false;
    }
    return true;
  };

  const [settlements, setSettlements] = useState<SettlementRecord[]>(() => {
    if (initialCachedUidRef.current) return [];
    const rawRiders = loadRidersFromStorage();
    const rawDeliveries = loadDeliveriesFromStorage();
    const rawSettlements = loadSettlementsFromStorage();
    return isConsistentLocalCache(rawRiders, rawDeliveries, rawSettlements) ? rawSettlements : [];
  });
  const [riders, setRiders] = useState<Rider[]>(() => {
    purgeLegacyMockStorage();
    if (initialCachedUidRef.current) return [];
    const rawRiders = loadRidersFromStorage();
    const rawDeliveries = loadDeliveriesFromStorage();
    const rawSettlements = loadSettlementsFromStorage();
    if (!isConsistentLocalCache(rawRiders, rawDeliveries, rawSettlements)) return [];
    return reindexAndSanitizeRiderBalances(rawRiders, rawSettlements).updatedRiders;
  });
  const [entries, setEntries] = useState<DeliveryEntry[]>(() => {
    if (initialCachedUidRef.current) return [];
    const rawRiders = loadRidersFromStorage();
    const rawDeliveries = loadDeliveriesFromStorage();
    const rawSettlements = loadSettlementsFromStorage();
    return isConsistentLocalCache(rawRiders, rawDeliveries, rawSettlements) ? rawDeliveries : [];
  });
  const [isDataLoading, setIsDataLoading] = useState<boolean>(() => {
    if (initialCachedUidRef.current) return true;
    return !hasUserCachedData();
  });
  const [isInitialized, setIsInitialized] = useState(true);

  // Authentication & Cloud Sync state
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isDeactivated, setIsDeactivated] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [inspectedUser, setInspectedUser] = useState<AppUser | null>(null);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'offline' | 'local'>('local');
  const [isAllCollectionsSynced, setIsAllCollectionsSynced] = useState<boolean>(false);
  const [isServerCollectionsSynced, setIsServerCollectionsSynced] = useState<boolean>(false);
  const atomicIdbLoadedRef = useRef<string | null>(null);
  const serverSyncedForUidRef = useRef<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'signup'>('signin');
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);
  const [connectionBanner, setConnectionBanner] = useState<{ text: string; type: 'connecting' | 'connected' | 'offline' } | null>(null);
  const [isFestivalModalOpen, setIsFestivalModalOpen] = useState(false);
  const [isLegalPoliciesModalOpen, setIsLegalPoliciesModalOpen] = useState(false);
  const [isCodStandaloneOpen, setIsCodStandaloneOpen] = useState(false);
  const [isCodCompanionOpen, setIsCodCompanionOpen] = useState(false);
  const [isKabiSmsOpen, setIsKabiSmsOpen] = useState(false);
  const [isLiveMapOpen, setIsLiveMapOpen] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [kabiSmsInitialChatId, setKabiSmsInitialChatId] = useState<string | null>(null);
  const [kabiSmsActiveChatId, setKabiSmsActiveChatId] = useState<string | null>(null);
  const [isShareAppModalOpen, setIsShareAppModalOpen] = useState(false);
  const [isSafetyShieldModalOpen, setIsSafetyShieldModalOpen] = useState(false);
  const [isAdminToolsDrawerOpen, setIsAdminToolsDrawerOpen] = useState(false);
  const [legalPoliciesInitialTab, setLegalPoliciesInitialTab] = useState<PolicyTab>('about');
  const [isTrashRecoveryOpen, setIsTrashRecoveryOpen] = useState(false);
  const [isCloudBackupsOpen, setIsCloudBackupsOpen] = useState(false);
  const [isProfitLossOpen, setIsProfitLossOpen] = useState(false);
  const [isAttendanceOpen, setIsAttendanceOpen] = useState(false);
  const [isPdfUnlockOpen, setIsPdfUnlockOpen] = useState(false);
  const [isSecurityPinOpen, setIsSecurityPinOpen] = useState(false);
  const [securityPinAction, setSecurityPinAction] = useState<(() => void) | null>(null);
  const [securityPinDescription, setSecurityPinDescription] = useState<string>('');
  const securityPinCancelRef = useRef<(() => void) | null>(null);

  // Autonomous Background Safety Sentinel:
  // 100% Background and Automatic (Zero user clicks, zero audits, zero refreshes needed).
  // Continuously monitors, self-heals, and synchronizes math parity across all devices.
  const ridersRef = useRef(riders);
  ridersRef.current = riders;
  const settlementsRef = useRef(settlements);
  settlementsRef.current = settlements;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  /*useEffect(() => {
    const cleanup = initAutonomousSafetySentinel(
      () => ridersRef.current,
      () => settlementsRef.current,
      () => entriesRef.current,
      (repaired) => {
        setRiders(repaired);
      }
    );
    return cleanup;
  }, []);*/

  // Synchronize riders state immediately when COD sub-app or modal adds shortage/surplus advance/incentive
  useEffect(() => {
    const handleRidersUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string; rider?: Rider }>).detail;
      if (!detail?.rider) return;
      setRiders((prev) => {
        const exists = prev.some((r) => r.id === detail.rider!.id);
        return exists
          ? prev.map((r) => (r.id === detail.rider!.id ? detail.rider! : r))
          : [...prev, detail.rider!];
      });
    };
    window.addEventListener('courier-payout:riders-updated', handleRidersUpdated);
    return () => window.removeEventListener('courier-payout:riders-updated', handleRidersUpdated);
  }, []);

  const handleOpenLegalPolicies = (tab: PolicyTab = 'about') => {
    setLegalPoliciesInitialTab(tab);
    setIsLegalPoliciesModalOpen(true);
  };

  // Master Security PIN Protection Engine for High-Impact Financial Operations
  const executeWithPinResult = (action: () => void | Promise<void>, description: string): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (result: boolean) => {
        if (settled) return;
        settled = true;
        securityPinCancelRef.current = null;
        resolve(result);
      };
      securityPinCancelRef.current = () => done(false);
      setSecurityPinDescription(description);
      setSecurityPinAction(() => async () => {
        try {
          await Promise.resolve(action());
          done(true);
        } catch (err) {
          console.error('PIN-protected action error:', err);
          done(false);
        }
      });
      setIsSecurityPinOpen(true);
    });
  };

  const executeWithPinVerification = async (action: () => void | Promise<void>, description: string): Promise<void> => {
    await executeWithPinResult(action, description);
  };

  const [isChangePinModalOpen, setIsChangePinModalOpen] = useState(false);

  const handleSaveSecurityPin = async (newPin: string) => {
    const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const updated: UserRateConfig = {
      ...userRateConfig,
      masterSecurityPin: newPin,
    };
    setUserRateConfig(updated);
    saveSettingsToStorage(updated, targetUserId);
    saveSettingsToStorage(updated);

    if (targetUserId && targetUserId !== 'guest' && db) {
      try {
        const userRef = doc(db, 'users', targetUserId);
        await setDoc(userRef, { rateConfig: cleanForFirestore(updated) }, { merge: true });
      } catch (err) {
        console.warn('Error saving new security pin to Firestore:', err);
      }
    }

    setToastMessage({
      text: `मास्टर सुरक्षा पिन सफलतापूर्वक बदल दिया गया! (नया पिन: ${newPin})`,
      type: 'success',
    });
  };

  // User Permissions & Dynamic Rate Config (Admin Overrides)
  const [userPermissions, setUserPermissions] = useState<UserPermissions>(DEFAULT_USER_PERMISSIONS);
  const [userRateConfig, setUserRateConfig] = useState<UserRateConfig>(DEFAULT_USER_RATE_CONFIG);
  const [userSubscription, setUserSubscription] = useState<UserSubscription>(DEFAULT_USER_SUBSCRIPTION);
  const [isUserPaymentModalOpen, setIsUserPaymentModalOpen] = useState(false);
  const [paymentModalReason, setPaymentModalReason] = useState<string | undefined>(undefined);
  const [masterQrCodeUrl, setMasterQrCodeUrl] = useState<string>('');
  const [hasAutoOpenedPaymentModal, setHasAutoOpenedPaymentModal] = useState<string | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  const openSubscriptionModal = (reason?: string) => {
    setPaymentModalReason(reason);
    setIsUserPaymentModalOpen(true);
  };

  // Super-Powered In-App Live Cloud Sync State & Subscription
  const [isLiveUpdateAvailable, setIsLiveUpdateAvailable] = useState<boolean>(() => liveUpdateService.isUpdateAvailable());
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

  useEffect(() => {
    syncLatestManifestToFirestore().catch(() => {});
    const unsubscribe = liveUpdateService.subscribe((available) => {
      setIsLiveUpdateAvailable(available);
    });
    const unsubscribeProgress = liveUpdateService.subscribeProgress((status) => {
      if (status.message) {
        setToastMessage({
          text: status.message,
          type: status.phase === 'error' ? 'error' : 'info',
        });
      }
    });
    return () => {
      unsubscribe();
      unsubscribeProgress();
    };
  }, []);

  const handleManualCheckLiveUpdate = async () => {
    setIsCheckingUpdate(true);
    try {
      const hasUpdate = await liveUpdateService.checkForUpdate(true);
      if (hasUpdate) {
        setToastMessage({
          text: '🚀 नया अपडेट डिटेक्ट हुआ! 1-क्लिक में नए फीचर्स लागू हो रहे हैं...',
          type: 'success',
        });
        setTimeout(() => {
          liveUpdateService.applyUpdate();
        }, 600);
      } else {
        setToastMessage({
          text: '✅ आपका ऐप पहले से ही नवीनतम (Latest) वर्जन पर चल रहा है!',
          type: 'info',
        });
      }
    } catch {
      setToastMessage({
        text: '✅ ऐप नवीनतम वर्जन से सिंक है।',
        type: 'info',
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  // Real-time in-app statement compilation for instant 0ms Hisab Kitab view
  const inAppLedgerInitialStatement = useMemo<PublicRiderStatement | null>(() => {
    if (!viewingLedgerRiderId) return null;
    const r = riders.find((x) => x.id === viewingLedgerRiderId);
    if (!r) return null;

    const riderSettlements = settlements.filter((s) => !s.isDeleted && s.riderId === r.id);
    const sanitized = reindexAndSanitizeRiderBalances([r], riderSettlements).updatedRiders[0] || r;

    const riderDeliveries = entries.filter((e) => !e.isDeleted && e.riderId === r.id);
    const unpaidDels = riderDeliveries.filter((e) => e.status === 'Unpaid');
    const paidDels = riderDeliveries
      .filter((e) => e.status === 'Paid')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 100);

    return {
      riderId: sanitized.id,
      riderName: sanitized.name,
      riderPhone: sanitized.phone,
      vehicleType: sanitized.vehicleType,
      hubName: userRateConfig.hubSignature || '(कोरियर हब)',
      hubSignature: userRateConfig.hubSignature || '',
      totalAdvance: typeof sanitized.totalAdvance === 'number' ? sanitized.totalAdvance : 0,
      advances: sanitized.advances || [],
      totalIncentive: typeof sanitized.totalIncentive === 'number' ? sanitized.totalIncentive : 0,
      incentives: sanitized.incentives || [],
      salaries: riderSettlements
        .map((s) => ({
          id: s.id,
          startDate: s.startDate,
          endDate: s.endDate,
          totalParcels: s.totalParcels,
          baseAmount: s.baseAmount,
          incentiveAmount: s.incentiveAmount,
          grossTotal: s.grossTotal,
          advanceAmount: s.advanceAmount || 0,
          advanceDate: s.advanceDate,
          advanceReason: s.advanceReason,
          netTotal: s.netTotal,
          paidAt: s.paidAt,
          status: s.status || 'PAID',
          settledAdvanceIds: s.settledAdvanceIds,
          settledIncentiveIds: s.settledIncentiveIds,
        })),
      recentDeliveries: [...unpaidDels, ...paidDels].map((e) => ({
        id: e.id,
        date: e.date,
        parcels: e.parcels,
        totalEarnings: e.totalEarnings,
        status: e.status,
        settlementId: e.settlementId,
      })),
      updatedAt: new Date().toISOString(),
    };
  }, [viewingLedgerRiderId, riders, settlements, entries, userRateConfig]);

  // Subscribe to system default subscription config to obtain Master Admin's UPI QR Code
  useEffect(() => {
    const unsubscribe = subscribeToDefaultSubscriptionConfig((config) => {
      if (config.qrCodeUrl) {
        setMasterQrCodeUrl(config.qrCodeUrl);
      }
    });
    return () => unsubscribe();
  }, []);

  // Reset auto-popup tracker when user logs out
  useEffect(() => {
    if (!currentUser) {
      setHasAutoOpenedPaymentModal(null);
    }
  }, [currentUser]);

  // User Profile from Firestore all_users collection
  const [userProfile, setUserProfile] = useState<{
    status: 'pending' | 'active' | 'approved' | 'deactivated' | 'blocked' | 'rejected' | string;
    validUntil?: string;
    displayName?: string;
    name?: string;
    isPro?: boolean;
    isSubscribed?: boolean;
    subscription?: any;
    subscriptionStatus?: string;
    codCompanies?: string[];
  } | null>(null);

  const [userCodCompanies, setUserCodCompanies] = useState<string[]>(['Valmo', 'Xpressbees']);

  // Automatic Expiry Cut-Off ticker: ticks every 5 seconds to ensure instant automatic cut-off
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // Strict Master Admin Verification (Requirement 1)
  const isSuperAdminUser = Boolean(
    currentUser?.email && currentUser.email.trim().toLowerCase() === 'pawankabiseraikella@gmail.com'
  );
  const isAdmin = isSuperAdminUser;

  // Strict Validity Calculation & Hard Paywall Gate (Requirement 1):
  const now = currentTime;
  const expiryTime = userProfile?.validUntil
    ? new Date(userProfile.validUntil).getTime()
    : (userProfile as any)?.planExpiresAt
    ? new Date((userProfile as any).planExpiresAt).getTime()
    : userSubscription?.validUntil
    ? new Date(userSubscription.validUntil).getTime()
    : (typeof window !== 'undefined' && localStorage.getItem('cp_plan_expires_at')
    ? new Date(localStorage.getItem('cp_plan_expires_at')!).getTime()
    : 0);

  // Comprehensive check for active subscription across all possible user/hub state objects:
  const isSubscribedHub = Boolean(
    isSuperAdminUser ||
    userProfile?.isSubscribed ||
    userProfile?.subscription?.isActive ||
    userProfile?.subscriptionStatus === 'active' ||
    userProfile?.status === 'active' ||
    userProfile?.status === 'approved' ||
    userProfile?.isPro === true ||
    userSubscription?.isPro === true ||
    (userSubscription?.paymentStatus as string) === 'active' ||
    (userSubscription?.paymentStatus as string) === 'trial' ||
    (userSubscription?.planType === 'paid' &&
      (userSubscription?.paymentStatus as string) === 'active' &&
      (!userSubscription.validUntil || new Date(userSubscription.validUntil).getTime() > now)) ||
    (typeof window !== 'undefined' && (
      localStorage.getItem('cp_subscribed') === 'true' ||
      localStorage.getItem('isPro') === 'true' ||
      localStorage.getItem('subscriptionStatus') === 'active' ||
      localStorage.getItem('cp_current_is_pro') === 'true' ||
      (currentUser && localStorage.getItem(`cp_is_pro_${currentUser.uid}`) === 'true') ||
      (currentUser && localStorage.getItem(`cp_subscribed_${currentUser.uid}`) === 'true')
    ))
  );

  const isProUser = isSubscribedHub;
  const isVerifiedHub = isSubscribedHub;

  // Persist confirmed subscription in localStorage for instant 0.0s cold-start display on Native Android
  useEffect(() => {
    if (isSubscribedHub) {
      try {
        safeLocalStorageSet('cp_subscribed', 'true', currentUser?.uid);
        safeLocalStorageSet('isPro', 'true', currentUser?.uid);
        safeLocalStorageSet('subscriptionStatus', 'active', currentUser?.uid);
        safeLocalStorageSet('cp_current_is_pro', 'true', currentUser?.uid);
        if (currentUser?.uid) {
          safeLocalStorageSet(`cp_subscribed_${currentUser.uid}`, 'true', currentUser.uid);
          safeLocalStorageSet(`cp_is_pro_${currentUser.uid}`, 'true', currentUser.uid);
        }
      } catch (e) {
        console.warn('Storage sync error', e);
      }
    }
  }, [isSubscribedHub, currentUser?.uid]);

  const isExpired = isProUser ? (expiryTime > 0 && now > expiryTime) : (!expiryTime || now > expiryTime);
  const isPendingApproval = isProUser ? false : (userProfile ? (userProfile.status !== 'approved' && userProfile.status !== 'active') : true);

  // 3-Day Expiry Warning Banner Calculation (Requirement 2):
  // const daysLeft = Math.ceil((expiryTime - now) / (1000 * 60 * 60 * 24));
  const daysLeft = expiryTime > now ? Math.ceil((expiryTime - now) / (1000 * 60 * 60 * 24)) : 0;

  // Strict Subscription Lock Check: Only blocks paid users who have expired or need verification
  const subscriptionLock = useMemo(() => {
    return checkSubscriptionLock(userSubscription, isSuperAdminUser);
  }, [userSubscription, isSuperAdminUser]);

  const isPaywallLocked = Boolean(
    currentUser &&
    !isSuperAdminUser &&
    !isProUser &&
    userSubscription?.planType === 'paid' &&
    subscriptionLock.isLocked
  );

  // Automatic Popup on Login for Expiring Soon warnings (if not locked)
  useEffect(() => {
    if (!currentUser || isSuperAdminUser || !userSubscription) return;
    if (userSubscription.planType === 'paid' && (userSubscription.paymentStatus === 'expiring_soon' || (daysLeft <= 3 && daysLeft > 0))) {
      if (hasAutoOpenedPaymentModal !== currentUser.uid) {
        setIsUserPaymentModalOpen(true);
        setHasAutoOpenedPaymentModal(currentUser.uid);
      }
    }
  }, [currentUser?.uid, userSubscription?.paymentStatus, userSubscription?.planType, isSuperAdminUser, hasAutoOpenedPaymentModal, daysLeft]);

  // Derived capability flags
  const canAccessDailyEntry = isSuperAdminUser || Boolean(userPermissions.dailyEntry ?? userPermissions.canAccessDailyEntry);
  const canAccessRiders = isSuperAdminUser || Boolean(userPermissions.riders ?? userPermissions.canAccessRiders);
  const canAccessReports = isSuperAdminUser || Boolean(userPermissions.reports ?? userPermissions.canAccessReports);
  const canAccessIncentives = isSuperAdminUser || Boolean(userPermissions.incentives ?? userPermissions.canAccessIncentives);
  const canAccessFestivalGreetings = isSuperAdminUser || Boolean(userPermissions.festivalGreetings ?? userPermissions.canAccessFestivalGreetings);
  const canExportData = isSuperAdminUser || Boolean(userPermissions.canExportData);
  const isCodAccessEnabled = isSuperAdminUser || Boolean(
    userPermissions.isCodAccessEnabled ??
    userPermissions.hasCodPermission ??
    userPermissions.codCompanionAccess
  );
  const hasCodPermission = isCodAccessEnabled;
  const canAccessCodCompanion = isCodAccessEnabled;
  const canShowCodShareLink = isSuperAdminUser || Boolean(userPermissions.codShareLinkVisibility);

  // Derived active hub name (Strictly defaults to '(कोरियर हब)' until custom hub name is entered by Master Admin)
  const activeHubName = useMemo(() => {
    const raw =
      (currentUser as any)?.hubName ||
      userRateConfig?.hubSignature ||
      (userProfile as any)?.hubSignature ||
      (userProfile as any)?.displayName ||
      inspectedUser?.hubSignature ||
      currentUser?.displayName ||
      '';
    const trimmed = (raw || '').trim();
    if (!isSuperAdminUser) {
      if (
        !trimmed ||
        trimmed === 'सरायकेला कूरियर हब' ||
        trimmed === 'सरायकेला कूरियर डिलीवरी हब' ||
        trimmed === 'कूरियर हब' ||
        trimmed === 'कूरियर डिलीवरी हब' ||
        trimmed === 'Rider Hub'
      ) {
        return '(कोरियर हब)';
      }
      return trimmed;
    }
    return trimmed.length > 0 ? trimmed : '(कोरियर हब)';
  }, [currentUser, userRateConfig?.hubSignature, userProfile, inspectedUser?.hubSignature, isSuperAdminUser]);

  // Auto-redirect if current tab becomes restricted or if non-superadmin tries to access admin
  useEffect(() => {
    if (!isSuperAdminUser && activeTab === 'admin') {
      setActiveTab('entry');
      return;
    }

    if (isSuperAdminUser) return;
    if (activeTab === 'entry' && !canAccessDailyEntry) {
      if (canAccessRiders) setActiveTab('riders');
      else if (canAccessReports) setActiveTab('reports');
    } else if ((activeTab === 'riders' || activeTab === 'advance' || activeTab === 'incentive') && !canAccessRiders) {
      if (canAccessDailyEntry) setActiveTab('entry');
      else if (canAccessReports) setActiveTab('reports');
    } else if ((activeTab === 'reports' || activeTab === 'settlement') && !canAccessReports) {
      if (canAccessDailyEntry) setActiveTab('entry');
      else if (canAccessRiders) setActiveTab('riders');
    } else if (activeTab === 'festivals' && !canAccessFestivalGreetings) {
      if (canAccessDailyEntry) setActiveTab('entry');
      else if (canAccessRiders) setActiveTab('riders');
      else if (canAccessReports) setActiveTab('reports');
    }
  }, [activeTab, canAccessDailyEntry, canAccessRiders, canAccessReports, canAccessFestivalGreetings, isSuperAdminUser]);

  // KeepAlive initialization for cold start resilience and background recovery
  useEffect(() => {
    const cleanup = initKeepAlive({
      auth,
      onStateChange: (state) => {
        if (state === 'connecting') {
          setSyncStatus('syncing');
          setConnectionBanner({ text: 'Connecting to live server...', type: 'connecting' });
        } else if (state === 'connected') {
          setSyncStatus('synced');
          setConnectionBanner({ text: 'Connected to live server', type: 'connected' });
          setTimeout(() => {
            setConnectionBanner((prev) => (prev?.type === 'connected' ? null : prev));
          }, 2500);
        } else if (state === 'offline') {
          setSyncStatus('offline');
          setConnectionBanner({ text: 'Operating in local offline cache', type: 'offline' });
        }
      },
      onWakeup: () => {
        // Safe background reconnection: do not wipe or overwrite active in-memory state or open modals
      },
    });

    return () => cleanup();
  }, [currentUser]);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      setToastMessage(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Force-refresh counter for instantly re-mounting/populating components on backup restore
  const [restoreRefreshKey, setRestoreRefreshKey] = useState(0);

  // Download Master Hub Backup handler (Payout ledger + daily COD sheets + attendance + hub expenses + audit logs)
  const handleDownloadBackup = async () => {
    const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    let codExportData = { sheets: [] as any[], auditLogs: [] as any[] };
    let attendanceRecords: any[] = [];
    let hubExpenses: any[] = [];
    try {
      const [codRes, attRes, expRes] = await Promise.all([
        exportAllCodDataForBackup(targetUserId).catch(() => ({ sheets: [], auditLogs: [] })),
        loadAllHubAttendance(targetUserId).catch(() => []),
        loadAllHubExpenses(targetUserId).catch(() => []),
      ]);
      codExportData = codRes;
      attendanceRecords = attRes;
      hubExpenses = expRes;
    } catch (err) {
      console.warn('Master backup auxiliary export note:', err);
    }

    try {
      await downloadJsonBackup({
        userEmail: currentUser?.email,
        riders,
        entries,
        settlements,
        settings: userRateConfig,
        codSheets: codExportData.sheets,
        codAuditLogs: codExportData.auditLogs,
        attendanceRecords,
        hubExpenses,
      });

      const codNotice =
        codExportData.sheets.length > 0
          ? `, ${codExportData.sheets.length} दैनिक COD शीट्स`
          : '';
      const opsNotice =
        attendanceRecords.length > 0 || hubExpenses.length > 0
          ? `, ${attendanceRecords.length} हाजिरी व ${hubExpenses.length} हब खर्च`
          : '';
      setToastMessage({
        text: `मास्टर बैकअप डाउनलोड हुआ: ${entries.length} डिलीवरी, ${riders.length} राइडर्स, ${settlements.length} सेटलमेंट्स${codNotice}${opsNotice} आपके डिवाइस में सुरक्षित सेव हो गए।`,
        type: 'success',
      });
    } catch (err: any) {
      console.error('JSON backup export failed:', err);
      setToastMessage({
        text: err?.message || 'मास्टर बैकअप डाउनलोड करने में समस्या आई। कृपया डिवाइस स्टोरेज या शेयर अनुमति जांचें।',
        type: 'error',
      });
    }
  };

  const handleDownloadExcelMasterBackup = async () => {
    const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    let codExportData = { sheets: [] as any[], auditLogs: [] as any[] };
    let attendanceRecords: any[] = [];
    let hubExpenses: any[] = [];
    try {
      const [codRes, attRes, expRes] = await Promise.all([
        exportAllCodDataForBackup(targetUserId).catch(() => ({ sheets: [], auditLogs: [] })),
        loadAllHubAttendance(targetUserId).catch(() => []),
        loadAllHubExpenses(targetUserId).catch(() => []),
      ]);
      codExportData = codRes;
      attendanceRecords = attRes;
      hubExpenses = expRes;
    } catch (err) {
      console.warn('Master Excel backup auxiliary export note:', err);
    }

    try {
      await downloadExcelMasterBackup({
        userEmail: currentUser?.email,
        riders,
        entries,
        settlements,
        settings: userRateConfig,
        codSheets: codExportData.sheets,
        codAuditLogs: codExportData.auditLogs,
        attendanceRecords,
        hubExpenses,
      });

      setToastMessage({
        text: `मास्टर एक्सेल (CSV) बैकअप डाउनलोड हुआ: ऑडिट ट्रेल, हाजिरी, हब खर्च व सभी लेजर रिकॉर्ड्स सुरक्षित सेव हो गए।`,
        type: 'success',
      });
    } catch (err: any) {
      console.error('Excel backup export failed:', err);
      setToastMessage({
        text: err?.message || 'मास्टर एक्सेल (CSV) बैकअप डाउनलोड करने में समस्या आई। कृपया पुनः प्रयास करें।',
        type: 'error',
      });
    }
  };

  // Direct Restore Backup handler (file picker -> load riders & entries -> sync to Firestore & local storage)
  const restoreFileInputRef = React.useRef<HTMLInputElement>(null);
  const [isRestoringBackup, setIsRestoringBackup] = useState(false);
  const [isSyncOldAppModalOpen, setIsSyncOldAppModalOpen] = useState(false);

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input so same file can be re-selected if needed
    e.target.value = '';

    setIsRestoringBackup(true);
    try {
      const parsed = await parseBackupFile(file);
      const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
      const targetUserEmail = inspectedUser ? inspectedUser.email : (currentUser?.email || null);

      // Explicitly stamp all imported entities with active workspace ownership
      const stampedRiders = parsed.riders.map((r, i) => ({
        ...r,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
        order: typeof r.order === 'number' ? r.order : i,
      }));

      const stampedEntries = parsed.entries.map((entry) => ({
        ...entry,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
      }));

      const stampedSettlements = parsed.settlements.map((s) => ({
        ...s,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
      }));

      const importedSettings = parsed.settings;

      // 1. Immediately parse riders, entries, and settings directly into localStorage
      saveRidersToStorage(stampedRiders, targetUserId);
      saveDeliveriesToStorage(stampedEntries, targetUserId);
      saveSettlementsToStorage(stampedSettlements, targetUserId);

      // Also ensure generic key is updated for offline access
      saveRidersToStorage(stampedRiders);
      saveDeliveriesToStorage(stampedEntries);
      saveSettlementsToStorage(stampedSettlements);

      if (importedSettings) {
        saveSettingsToStorage(importedSettings, targetUserId);
        saveSettingsToStorage(importedSettings);
      }

      // Clear any prior temporary draft so the Daily Entry dropdown immediately picks up the new restored rider
      try {
        localStorage.removeItem('courier_daily_entry_draft_v1');
      } catch {}

      // 2. Immediately update current React state & force-refresh so Riders tab and Daily Entry dropdown immediately populate
      setRiders([...stampedRiders]);
      setEntries([...stampedEntries]);
      setSettlements([...stampedSettlements]);
      if (importedSettings) {
        setUserRateConfig((prev) => ({ ...prev, ...importedSettings }));
      }

      // Trigger re-mount/re-evaluation key
      setRestoreRefreshKey((prev) => prev + 1);

      // 3. If authenticated, directly import all riders, entries, and settlements into Firestore database in background
      let dbNotice = '';
      if (targetUserId && targetUserId !== 'guest') {
        setSyncStatus('syncing');
        await batchImportBackupToFirestore(
          targetUserId,
          stampedRiders,
          stampedEntries,
          stampedSettlements,
          importedSettings,
          targetUserEmail
        );
        setSyncStatus('synced');
        dbNotice = ' & synced to cloud database';
      }

      // 4. Restore any COD sheets and audit logs present in backup
      let codRestoreNotice = '';
      if (Array.isArray(parsed.codSheets) && parsed.codSheets.length > 0) {
        try {
          const restoredSheets = await importAllCodDataFromBackup(
            targetUserId,
            parsed.codSheets,
            parsed.codAuditLogs
          );
          if (restoredSheets > 0) {
            codRestoreNotice = `, और ${restoredSheets} दैनिक COD शीट्स`;
          }
        } catch (codErr) {
          console.warn('COD restore notice:', codErr);
        }
      }

      // 5. Show success toast with exact count of restored riders
      const entriesNotice = stampedEntries.length > 0 ? `, ${stampedEntries.length} entries` : '';
      const settlementsNotice = stampedSettlements.length > 0 ? `, and ${stampedSettlements.length} settlements` : '';
      setToastMessage({
        text: `Successfully restored ${stampedRiders.length} riders${entriesNotice}${settlementsNotice}${codRestoreNotice}${dbNotice}!`,
        type: 'success',
      });
    } catch (err: any) {
      console.warn('Backup restore info:', err);
      setToastMessage({
        text: err?.message || 'Failed to restore backup file. Please select a valid Courier Rider Payout JSON backup file.',
        type: 'error',
      });
    } finally {
      setIsRestoringBackup(false);
    }
  };

  // Direct 1-Click Restore of an Automated Cloud Snapshot - Protected by Master PIN
  const handleRestoreCloudSnapshot = async (snapshot: HubAutoBackupSnapshot): Promise<void> => {
    return executeWithPinVerification(async () => {
      const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
      const targetUserEmail = inspectedUser ? inspectedUser.email : (currentUser?.email || null);

      const stampedRiders = (snapshot.riders || []).map((r, i) => ({
        ...r,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
        order: typeof r.order === 'number' ? r.order : i,
      }));

      const stampedEntries = (snapshot.deliveries || []).map((entry) => ({
        ...entry,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
      }));

      const stampedSettlements = (snapshot.settlements || []).map((s) => ({
        ...s,
        createdBy: targetUserId,
        createdByEmail: targetUserEmail || '',
        workspaceId: targetUserId,
        userId: targetUserId,
      }));

      const importedSettings = snapshot.settings;

      saveRidersToStorage(stampedRiders, targetUserId);
      saveDeliveriesToStorage(stampedEntries, targetUserId);
      saveSettlementsToStorage(stampedSettlements, targetUserId);

      saveRidersToStorage(stampedRiders);
      saveDeliveriesToStorage(stampedEntries);
      saveSettlementsToStorage(stampedSettlements);

      if (importedSettings) {
        saveSettingsToStorage(importedSettings, targetUserId);
        saveSettingsToStorage(importedSettings);
      }

      try {
        localStorage.removeItem('courier_daily_entry_draft_v1');
      } catch {}

      setRiders([...stampedRiders]);
      setEntries([...stampedEntries]);
      setSettlements([...stampedSettlements]);
      if (importedSettings) {
        setUserRateConfig((prev) => ({ ...prev, ...importedSettings }));
      }

      setRestoreRefreshKey((prev) => prev + 1);

      if (targetUserId && targetUserId !== 'guest') {
        setSyncStatus('syncing');
        await batchImportBackupToFirestore(
          targetUserId,
          stampedRiders,
          stampedEntries,
          stampedSettlements,
          importedSettings,
          targetUserEmail
        );
        setSyncStatus('synced');
      }

      if (Array.isArray(snapshot.codSheets) && snapshot.codSheets.length > 0) {
        try {
          await importAllCodDataFromBackup(
            targetUserId,
            snapshot.codSheets,
            []
          );
        } catch (codErr) {
          console.warn('COD restore notice:', codErr);
        }
      }

      setToastMessage({
        text: `क्लाउड स्नैपशॉट (${formatDateDisplay(snapshot.date)}) सफलतापूर्वक रीस्टोर हो गया! ${stampedRiders.length} राइडर्स एवं ${stampedEntries.length} डिलीवरी रिकॉर्ड्स अपडेट हो गए।`,
        type: 'success',
      });
    }, `क्लाउड स्नैपशॉट (${formatDateDisplay(snapshot.date)}) से डेटा रीस्टोर करने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:`);
  };

  // Automated background daily cloud backup
  useEffect(() => {
    const effectiveHubId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    if (effectiveHubId && effectiveHubId !== 'guest' && riders.length > 0) {
      createAutoCloudBackup(effectiveHubId, riders, entries, settlements, userRateConfig).catch((e) => {
        console.warn('Auto cloud backup background notice:', e);
      });
    }
  }, [inspectedUser, currentUser, riders.length, entries.length, settlements.length]);


  /**
   * Sync from Old App URL Handler:
   * Takes extracted 13+ riders, delivery entries, and settlements, stamps them with current workspace
   * ownership, updates React state, saves locally, and syncs atomically to Firestore.
   */
  const handleConfirmSyncOldApp = async (data: SyncExtractedData) => {
    const targetUserId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const targetUserEmail = inspectedUser ? inspectedUser.email : (currentUser?.email || null);

    // 1. Stamp all extracted entities with active workspace ownership
    const stampedRiders = data.riders.map((r, i) => ({
      ...r,
      createdBy: targetUserId,
      createdByEmail: targetUserEmail || '',
      workspaceId: targetUserId,
      userId: targetUserId,
      order: typeof r.order === 'number' ? r.order : i,
    }));

    const stampedEntries = data.entries.map((entry) => ({
      ...entry,
      createdBy: targetUserId,
      createdByEmail: targetUserEmail || '',
      workspaceId: targetUserId,
      userId: targetUserId,
    }));

    const stampedSettlements = data.settlements.map((s) => ({
      ...s,
      createdBy: targetUserId,
      createdByEmail: targetUserEmail || '',
      workspaceId: targetUserId,
      userId: targetUserId,
    }));

    // 2. Persist locally to storage immediately (both scoped and fallback)
    saveRidersToStorage(stampedRiders, targetUserId);
    saveDeliveriesToStorage(stampedEntries, targetUserId);
    saveSettlementsToStorage(stampedSettlements, targetUserId);

    saveRidersToStorage(stampedRiders);
    saveDeliveriesToStorage(stampedEntries);
    saveSettlementsToStorage(stampedSettlements);

    if (data.settings) {
      saveSettingsToStorage(data.settings, targetUserId);
      saveSettingsToStorage(data.settings);
    }

    try {
      localStorage.removeItem('courier_daily_entry_draft_v1');
    } catch {}

    // 3. Immediately update React state & trigger immediate view re-render
    setRiders([...stampedRiders]);
    setEntries([...stampedEntries]);
    setSettlements([...stampedSettlements]);
    if (data.settings) {
      setUserRateConfig((prev) => ({ ...prev, ...data.settings }));
    }

    // Force re-mount of Daily Entry dropdown & tables
    setRestoreRefreshKey((prev) => prev + 1);

    // 4. If authenticated, permanently save to Firestore database
    let cloudNotice = '';
    if (targetUserId && targetUserId !== 'guest') {
      setSyncStatus('syncing');
      await batchImportBackupToFirestore(
        targetUserId,
        stampedRiders,
        stampedEntries,
        stampedSettlements,
        data.settings,
        targetUserEmail
      );
      setSyncStatus('synced');
      cloudNotice = ' & permanently saved to database';
    }

    setToastMessage({
      text: `Successfully imported ${stampedRiders.length} riders and ${stampedEntries.length} delivery history logs${cloudNotice}!`,
      type: 'success',
    });
  };

  const lastAuthUidRef = useRef<string | null | undefined>(undefined);

  // Initialize data and listen to Firebase Auth & Firestore changes
  useEffect(() => {
    let unsubscribeFirestore: (() => void) | null = null;
    let unsubscribeUserDoc: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      const newUid = user ? user.uid : null;

      // Prevent full app unmounting or state resets when auth callback fires for the SAME user
      // (e.g. phone lock/unlock, network reconnect, background tab resume, or token refresh)
      if (lastAuthUidRef.current !== undefined && lastAuthUidRef.current === newUid) {
        setCurrentUser(user);
        return;
      }

      lastAuthUidRef.current = newUid;
      setCurrentUser(user);

      if (unsubscribeFirestore) {
        unsubscribeFirestore();
        unsubscribeFirestore = null;
      }
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
        unsubscribeUserDoc = null;
      }

      if (user) {
        setSyncStatus('syncing');
        setIsAllCollectionsSynced(false);
        setIsServerCollectionsSynced(false);
        serverSyncedForUidRef.current = null;
        atomicIdbLoadedRef.current = null;
        setIsInitialized(true);

        // 1. Atomic IndexedDB Snapshot Hydration (~10ms, 200MB Android / 20MB Web rolling budget):
        // Loads Riders + Deliveries + Settlements together in ONE atomic batch so offline & startup
        // figures are 100% consistent without 5MB localStorage truncation or ₹60,000 advance spikes.
        loadAtomicWorkspaceSnapshotFromIDB(user.uid)
          .then((atomicSnap) => {
            if (lastAuthUidRef.current !== user.uid || serverSyncedForUidRef.current === user.uid) {
              return;
            }
            if (atomicSnap && (atomicSnap.riders.length > 0 || atomicSnap.deliveries.length > 0)) {
              const idbRiders = atomicSnap.riders.filter((r) => isEntityOwnedByUser(r, user.uid, user.email));
              const allowedIds = new Set(idbRiders.map((r) => r.id));
              const idbDeliveries = atomicSnap.deliveries.filter((d) => {
                if (d.isDeleted) return isEntityOwnedByUser(d, user.uid, user.email);
                if (d.riderId && !allowedIds.has(d.riderId)) return false;
                return isEntityOwnedByUser(d, user.uid, user.email);
              });
              const idbSettlements = atomicSnap.settlements.filter((s) => {
                if (s.isDeleted) return isEntityOwnedByUser(s, user.uid, user.email);
                if (s.riderId && !allowedIds.has(s.riderId)) return false;
                return isEntityOwnedByUser(s, user.uid, user.email);
              });
              const sanitizedRiders = reindexAndSanitizeRiderBalances(idbRiders, idbSettlements).updatedRiders;
              atomicIdbLoadedRef.current = user.uid;
              setSettlements(idbSettlements);
              setRiders(sanitizedRiders);
              setEntries(idbDeliveries);
              setIsDataLoading(false);
              return;
            }

            // First-upgrade fallback: only use localStorage if Riders + Deliveries + Settlements are consistent
            const rawCachedRiders = loadRidersFromStorage(user.uid);
            const cachedRiders = rawCachedRiders.filter((r) => isEntityOwnedByUser(r, user.uid, user.email));
            const allowedRiderIds = new Set(cachedRiders.map((r) => r.id));
            const rawCachedDeliveries = loadDeliveriesFromStorage(cachedRiders, user.uid);
            const cachedDeliveries = rawCachedDeliveries.filter((d) => {
              if (d.riderId && !allowedRiderIds.has(d.riderId)) return false;
              return isEntityOwnedByUser(d, user.uid, user.email);
            });
            const rawCachedSettlements = loadSettlementsFromStorage(user.uid);
            const cachedSettlements = rawCachedSettlements.filter((s) => {
              if (s.riderId && !allowedRiderIds.has(s.riderId)) return false;
              return isEntityOwnedByUser(s, user.uid, user.email);
            });

            if (
              (cachedRiders.length > 0 || cachedDeliveries.length > 0) &&
              isConsistentLocalCache(cachedRiders, cachedDeliveries, cachedSettlements)
            ) {
              const sanitized = reindexAndSanitizeRiderBalances(cachedRiders, cachedSettlements).updatedRiders;
              setSettlements(cachedSettlements);
              setRiders(sanitized);
              setEntries(cachedDeliveries);
              setIsDataLoading(false);
            }
          })
          .catch((idbErr) => {
            console.warn('Atomic IndexedDB snapshot load notice:', idbErr);
          });

        // 2. Real-time subscription to user document in all_users (immediate status, rateConfig, and permissions)
        unsubscribeUserDoc = subscribeToCurrentUserDoc(user.uid, user.email, (docData) => {
          const isDocPro = Boolean(
            (docData as any).isPro === true ||
            (docData as any).isSubscribed === true ||
            docData.subscription?.isPro === true ||
            (docData.subscription as any)?.isActive === true ||
            docData.subscription?.paymentStatus === 'active' ||
            docData.status === 'active' ||
            docData.status === 'approved'
          );

          setUserProfile({
            status: docData.status,
            validUntil: docData.validUntil,
            displayName: user.displayName || undefined,
            name: user.displayName || undefined,
            isPro: isDocPro,
            isSubscribed: isDocPro,
            subscription: docData.subscription,
            subscriptionStatus: docData.subscription?.paymentStatus || (isDocPro ? 'active' : undefined),
            codCompanies: docData.codCompanies,
          });

          if (docData.codCompanies && Array.isArray(docData.codCompanies) && docData.codCompanies.length > 0) {
            setUserCodCompanies(docData.codCompanies);
          }

          if (isDocPro) {
            safeLocalStorageSet('cp_subscribed', 'true', user.uid);
            safeLocalStorageSet(`cp_subscribed_${user.uid}`, 'true', user.uid);
            safeLocalStorageSet('isPro', 'true', user.uid);
            safeLocalStorageSet(`cp_is_pro_${user.uid}`, 'true', user.uid);
          }

          if (docData.isPending) {
            setIsPending(true);
            setIsDeactivated(false);
          } else if (docData.isBlocked) {
            setIsPending(false);
            setIsDeactivated(true);
          } else {
            setIsPending(false);
            setIsDeactivated(false);
          }

          if (docData.permissions) {
            setUserPermissions(normalizeUserPermissions(docData.permissions));
          }
          if (docData.rateConfig) {
            setUserRateConfig({ ...DEFAULT_USER_RATE_CONFIG, ...docData.rateConfig });
          }
          if (docData.subscription) {
            setUserSubscription(normalizeUserSubscription(docData.subscription));
          }
        });

        // 3. Sync user profile with Firestore in background & check status
        syncUserProfile(user).then((profileResult) => {
          const isProfilePro = Boolean(
            profileResult.isPro === true ||
            profileResult.subscription?.isPro === true ||
            (profileResult.subscription as any)?.isActive === true ||
            profileResult.subscription?.paymentStatus === 'active' ||
            profileResult.status === 'active' ||
            profileResult.status === 'approved'
          );

          setUserProfile({
            status: profileResult.status,
            validUntil: profileResult.validUntil,
            displayName: user.displayName || undefined,
            name: user.displayName || undefined,
            isPro: isProfilePro,
            isSubscribed: isProfilePro,
            subscription: profileResult.subscription,
            subscriptionStatus: profileResult.subscription?.paymentStatus || (isProfilePro ? 'active' : undefined),
            codCompanies: profileResult.codCompanies,
          });

          if (profileResult.codCompanies && Array.isArray(profileResult.codCompanies) && profileResult.codCompanies.length > 0) {
            setUserCodCompanies(profileResult.codCompanies);
          }

          if (profileResult.appLockEnabled === true) {
            try {
              safeLocalStorageSet('cp_app_lock_enabled', 'true', user.uid);
              window.dispatchEvent(
                new CustomEvent('courier-payout:app-lock-changed', {
                  detail: { enabled: true },
                })
              );
            } catch {}
          }

          if (isProfilePro) {
            safeLocalStorageSet('cp_subscribed', 'true', user.uid);
            safeLocalStorageSet(`cp_subscribed_${user.uid}`, 'true', user.uid);
            safeLocalStorageSet('isPro', 'true', user.uid);
            safeLocalStorageSet(`cp_is_pro_${user.uid}`, 'true', user.uid);
          }

          if (profileResult.subscription) {
            setUserSubscription(normalizeUserSubscription(profileResult.subscription));
          }
          if (profileResult.isPending) {
            setIsPending(true);
            setIsDeactivated(false);
          } else if (profileResult.isDeactivated || profileResult.isBlocked) {
            setIsPending(false);
            setIsDeactivated(true);
            setSyncStatus('offline');
          } else {
            setIsPending(false);
            setIsDeactivated(false);
          }

          // 4. Pro vs Freemium Gate:
          // Free tier users store riders & parcels locally only (NO Firebase cloud sync for free tier).
          // Pro users unlock full Firebase cloud synchronization and multi-device backup.
          const isCurrentPro = Boolean(
            profileResult.isPro === true ||
            profileResult.subscription?.isPro === true ||
            (profileResult.subscription?.planType === 'paid' && profileResult.subscription?.paymentStatus === 'active') ||
            (typeof window !== 'undefined' && (localStorage.getItem('cp_current_is_pro') === 'true' || localStorage.getItem(`cp_is_pro_${user.uid}`) === 'true'))
          );

          if (ridersRef.current.length > 0 || entriesRef.current.length > 0) {
            setIsDataLoading(false);
          } else {
            setIsDataLoading(true);
          }

          // Universal Zero-Loss Cloud Sync & Auto-Restoration:
          // Every authenticated user automatically connects to Firestore.
          // If the app was deleted and re-installed, this immediately pulls all historical records down into phone storage!
          migrateLocalStorageToFirestore(user.uid).catch((migErr) => {
            console.error('Migration error:', migErr);
          });

          unsubscribeFirestore = subscribeToUserData(
            user.uid,
            {
              onRiders: (newRiders) => {
                const userRiders = newRiders.filter((r) => isEntityOwnedByUser(r, user.uid, user.email));
                setRiders(userRiders);
                saveRidersToStorage(userRiders, user.uid);
                setSyncStatus('synced');
                setIsDataLoading(false);
              },
              onDeliveries: (newDeliveries) => {
                const userDeliveries = newDeliveries.filter((d) => isEntityOwnedByUser(d, user.uid, user.email));
                setEntries(userDeliveries);
                saveDeliveriesToStorage(userDeliveries, user.uid);
                setSyncStatus('synced');
                setIsDataLoading(false);
              },
              onSettlements: (newSettlements) => {
                const userSettlements = newSettlements.filter((s) => isEntityOwnedByUser(s, user.uid, user.email));
                setSettlements(userSettlements);
                saveSettlementsToStorage(userSettlements, user.uid);
                setSyncStatus('synced');
                setIsDataLoading(false);
              },
              onAllCollectionsSynced: (fromServer) => {
                setIsAllCollectionsSynced(true);
                if (fromServer) {
                  serverSyncedForUidRef.current = user.uid;
                  setIsServerCollectionsSynced(true);
                  setSyncStatus('synced');
                } else {
                  setSyncStatus(
                    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced'
                  );
                }
                setIsDataLoading(false);
              },
              shouldSuppressOfflineCache: () => atomicIdbLoadedRef.current === user.uid,
              onError: (err) => {
                console.error('Firestore sync error:', err);
                setSyncStatus('offline');
                setIsDataLoading(false);
              },
            },
            user.email
          );
        }).catch((err) => {
          console.error('Error in syncUserProfile background task:', err);
          setIsDataLoading(false);
        });
      } else {
        // Logged out / Local mode
        setUserProfile(null);
        setIsDeactivated(false);
        setIsPending(false);
        setInspectedUser(null);
        setUserPermissions(DEFAULT_USER_PERMISSIONS);
        setUserRateConfig(DEFAULT_USER_RATE_CONFIG);
        setActiveTab((prev) => (prev === 'admin' ? 'entry' : prev));
        setSyncStatus('local');
        setIsAllCollectionsSynced(true);
        setIsServerCollectionsSynced(false);
        serverSyncedForUidRef.current = null;
        atomicIdbLoadedRef.current = null;

        loadAtomicWorkspaceSnapshotFromIDB('guest')
          .then((guestSnap) => {
            if (lastAuthUidRef.current !== null) return;
            if (guestSnap && (guestSnap.riders.length > 0 || guestSnap.deliveries.length > 0)) {
              const sanitized = reindexAndSanitizeRiderBalances(guestSnap.riders, guestSnap.settlements).updatedRiders;
              atomicIdbLoadedRef.current = 'guest';
              setSettlements(guestSnap.settlements);
              setRiders(sanitized);
              setEntries(guestSnap.deliveries);
              setIsDataLoading(false);
              return;
            }
            const loadedRiders = loadRidersFromStorage();
            const loadedDeliveries = loadDeliveriesFromStorage();
            const loadedSettlements = loadSettlementsFromStorage();
            atomicIdbLoadedRef.current = 'guest';
            setSettlements(loadedSettlements);
            setRiders(reindexAndSanitizeRiderBalances(loadedRiders, loadedSettlements).updatedRiders);
            setEntries(loadedDeliveries);
            setIsDataLoading(false);
          })
          .catch(() => {
            const loadedRiders = loadRidersFromStorage();
            const loadedDeliveries = loadDeliveriesFromStorage();
            const loadedSettlements = loadSettlementsFromStorage();
            atomicIdbLoadedRef.current = 'guest';
            setSettlements(loadedSettlements);
            setRiders(loadedRiders);
            setEntries(loadedDeliveries);
            setIsDataLoading(false);
          });
      }
      setIsInitialized(true);
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeFirestore) {
        unsubscribeFirestore();
      }
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
      }
    };
  }, []);

  // RULE 4: AUTOMATIC RECALCULATION & CACHE INVALIDATION FOR ALL RIDERS
  // Run a global ledger re-index so every rider's ledger sheet immediately recalculates correctly.
  // Any rider whose previous settlements are PAID will immediately flip from red "लेना बाकी" to green/neutral "हिसाब चुकता: ₹0".
  useEffect(() => {
    const isCloudSession = Boolean(currentUser || inspectedUser);
    if (isCloudSession && !isAllCollectionsSynced && !atomicIdbLoadedRef.current) return;
    if (riders.length > 0) {
      const { updatedRiders, hasChanges } = reindexAndSanitizeRiderBalances(riders, settlements);
      if (hasChanges) {
        setRiders(updatedRiders);
        const targetUid = inspectedUser?.uid || currentUser?.uid;
        saveRidersToStorage(updatedRiders, targetUid);
      }
    }
  }, [settlements, riders.length, isAllCollectionsSynced, currentUser, inspectedUser]);

  // RULE 5: 30-DAY AUTOMATIC TRASH BIN PURGE (Storage Optimization for Firebase & Device)
  // Runs after cloud hydration completes (`syncStatus === 'synced'`) so expired cloud trash records are also auto-purged.
  const trashAutoPurgeDoneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isInitialized || isDataLoading) return;
    const effectiveUid = inspectedUser ? inspectedUser.uid : currentUser?.uid;
    const isCloudWorkspace = Boolean(effectiveUid);
    if (isCloudWorkspace && syncStatus !== 'synced') return;

    const sessionScopeKey = effectiveUid || 'guest';
    if (trashAutoPurgeDoneRef.current === sessionScopeKey) return;
    if (riders.length === 0 && entries.length === 0) return;

    trashAutoPurgeDoneRef.current = sessionScopeKey;

    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const isExpired = (deletedAt?: string) => {
      if (!deletedAt) return false;
      const ts = new Date(deletedAt).getTime();
      return !isNaN(ts) && nowMs - ts >= THIRTY_DAYS_MS;
    };

    const expiredEntryIds = entries
      .filter((e) => e.isDeleted && isExpired(e.deletedAt))
      .map((e) => e.id);
    const expiredRiderIds = riders
      .filter((r) => r.isDeleted && isExpired(r.deletedAt))
      .map((r) => r.id);

    const expiredAdvances: Array<{ advanceId: string }> = [];
    const expiredIncentives: Array<{ incentiveId: string }> = [];
    const ridersWithPrunedAdvances: Rider[] = [];

    const nextRiders = riders
      .filter((r) => !expiredRiderIds.includes(r.id))
      .map((r) => {
        const advs = r.advances || [];
        const incs = r.incentives || [];
        let changed = false;
        const keptAdvs = advs.filter((adv) => {
          const isTrashed = Boolean(adv.isDeleted || adv.status === 'DELETED' || adv.status === 'RESET_ARCHIVED');
          if (isTrashed && isExpired(adv.deletedAt)) {
            expiredAdvances.push({ advanceId: adv.id });
            changed = true;
            return false;
          }
          return true;
        });
        const keptIncs = incs.filter((inc) => {
          const isTrashed = Boolean(inc.isDeleted || inc.status === 'DELETED' || inc.status === 'RESET_ARCHIVED');
          if (isTrashed && isExpired(inc.deletedAt)) {
            expiredIncentives.push({ incentiveId: inc.id });
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          const updatedR = { ...r, advances: keptAdvs, incentives: keptIncs };
          ridersWithPrunedAdvances.push(updatedR);
          return updatedR;
        }
        return r;
      });

    if (
      expiredEntryIds.length === 0 &&
      expiredRiderIds.length === 0 &&
      expiredAdvances.length === 0 &&
      expiredIncentives.length === 0
    ) {
      return;
    }

    if (expiredEntryIds.length > 0) {
      const nextEntries = entries.filter((e) => !expiredEntryIds.includes(e.id));
      updateEntries(nextEntries);
    }
    if (expiredRiderIds.length > 0 || ridersWithPrunedAdvances.length > 0) {
      updateRiders(nextRiders);
    }

    const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    emptyAllTrashInFirestore(
      effectiveUid || '',
      expiredEntryIds,
      expiredRiderIds,
      expiredAdvances,
      ridersWithPrunedAdvances,
      ownerEmail,
      expiredIncentives
    ).catch((err) => {
      console.warn('30-day trash auto-purge background notice:', err);
    });
  }, [isInitialized, isDataLoading, syncStatus, inspectedUser, currentUser, riders, entries]);

  // RULE 6: AUTOMATIC & MANUAL LEDGER HISTORY RECOVERY (Advances, Cash Recoveries, Incentives & Settlements)
  // Safely recovers historical settled entries across legacy/root/statement collections into riders' ledgers
  // while keeping current active balances (`totalAdvance`, `totalIncentive`) untouched.
  const ledgerHistoryRecoveryDoneRef = useRef<string | null>(null);
  const handleRecoverRiderLedgerHistory = async () => {
    const effectiveUid = inspectedUser ? inspectedUser.uid : currentUser?.uid;
    if (!effectiveUid || ridersRef.current.length === 0) return;
    const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const res = await recoverRiderLedgerHistoryFromFirestore(
      effectiveUid,
      ridersRef.current,
      settlementsRef.current,
      ownerEmail,
      entriesRef.current,
      userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
      userRateConfig.hubSignature
    );
    if (res.hasChanges) {
      setRiders(res.recoveredRiders);
      saveRidersToStorage(res.recoveredRiders, effectiveUid);
      if (res.recoveredSettlementCount > 0) {
        setSettlements(res.recoveredSettlements);
        saveSettlementsToStorage(res.recoveredSettlements, effectiveUid);
      }
    }
  };

  useEffect(() => {
    if (!isInitialized || isDataLoading || syncStatus !== 'synced' || !isServerCollectionsSynced) return;
    const effectiveUid = inspectedUser ? inspectedUser.uid : currentUser?.uid;
    if (!effectiveUid || riders.length === 0) return;
    if (ledgerHistoryRecoveryDoneRef.current === effectiveUid) return;

    ledgerHistoryRecoveryDoneRef.current = effectiveUid;
    handleRecoverRiderLedgerHistory().catch((err) => {
      console.warn('Ledger history background recovery notice:', err);
    });
  }, [isInitialized, isDataLoading, syncStatus, isServerCollectionsSynced, inspectedUser, currentUser, riders.length]);

  // RULE 7: SMART FIREBASE 1 GB STORAGE MONITOR & SAFE 2-YEAR ROLLING RETENTION (1x / 24h)
  // - Reports workspace storage footprint to all_users/{uid} (max once/12h) for Admin leaderboard.
  // - ONLY prunes >2-year-old PAID deliveries if Admin's global Firebase usage crosses threshold (>=85% of 1 GB).
  // - If Firebase space is available (<85%), keeps >2-year-old data 100% untouched!
  const fbStorageCheckDoneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isInitialized || isDataLoading || syncStatus !== 'synced' || !isServerCollectionsSynced) return;
    if (inspectedUser || !currentUser?.uid) return;
    if (fbStorageCheckDoneRef.current === currentUser.uid) return;
    if (riders.length === 0 && entries.length === 0) return;

    fbStorageCheckDoneRef.current = currentUser.uid;
    const uid = currentUser.uid;
    const email = currentUser.email || '';
    const displayName = currentUser.displayName || email || 'Hub User';

    reportCurrentUserStorageFootprintOncePerDay(uid, email, displayName, riders, entries, settlements).catch(() => {});
    runSafeFirebaseRollingRetentionCheck(uid, entries).catch(() => {});
  }, [isInitialized, isDataLoading, syncStatus, isServerCollectionsSynced, inspectedUser, currentUser, riders.length, entries.length]);

  // Listen for global plan activation (Razorpay payment / restore) for instant, seamless state transition
  useEffect(() => {
    const handlePlanActivated = (e: Event) => {
      const customEvent = e as CustomEvent<{
        userId?: string;
        plan?: any;
        subscription?: UserSubscription;
        validUntil?: string;
        planExpiresAt?: string;
        isExtended?: boolean;
      }>;
      const detail = customEvent.detail;
      if (detail) {
        if (detail.subscription) {
          setUserSubscription(detail.subscription);
        }
        const effectiveExpiry = detail.validUntil || detail.planExpiresAt;
        if (effectiveExpiry) {
          setUserProfile((prev) => ({
            ...(prev || {}),
            status: 'approved',
            validUntil: effectiveExpiry,
            planExpiresAt: effectiveExpiry,
            isPro: true,
          }));
        }
        setIsPending(false);
        setIsDeactivated(false);
        setActiveTab('entry');
      }
    };

    window.addEventListener('courier-payout:plan-activated', handlePlanActivated);
    return () => {
      window.removeEventListener('courier-payout:plan-activated', handlePlanActivated);
    };
  }, []);

  // 2. Capacitor Native & Web App Resume Listener (reconciles pending checkout when returning from UPI app)
  useEffect(() => {
    let appStateHandle: any = null;

    const handleResume = async () => {
      const pendingRaw = localStorage.getItem('cp_pending_checkout');
      if (pendingRaw) {
        console.log('App resumed from external UPI app / background. Reconciling pending checkout...');
        const result = await reconcilePendingCheckoutOnResume(currentUser?.uid, currentUser?.email);
        if (result.reconciled) {
          if (result.subscription) {
            setUserSubscription(result.subscription);
          }
          if (result.validUntil) {
            setUserProfile((prev) => ({
              ...(prev || {}),
              status: 'approved',
              validUntil: result.validUntil,
              planExpiresAt: result.validUntil,
              isPro: true,
            }));
          }
          setIsPending(false);
          setIsDeactivated(false);
          setActiveTab('entry');
        }
      }
    };

    // Capacitor Native appStateChange listener
    try {
      CapacitorApp.addListener('appStateChange', (state) => {
        if (state.isActive) {
          handleResume();
        }
      }).then((handle) => {
        appStateHandle = handle;
      }).catch((e) => {
        console.warn('Capacitor App listener notice:', e);
      });
    } catch (e) {
      console.warn('CapacitorApp not available in current context:', e);
    }

    // Web visibility & pageshow fallback (for mobile Chrome/Safari returning from UPI intent)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResume();
      }
    };
    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handleResume);

    return () => {
      if (appStateHandle && typeof appStateHandle.remove === 'function') {
        appStateHandle.remove();
      }
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handleResume);
    };
  }, [currentUser]);

  // Target user id: regular user's UID or the inspected user's UID when Super Admin is in inspection mode
  const targetUid = inspectedUser ? inspectedUser.uid : currentUser?.uid;

  // Save changes locally (user-scoped)
  const updateRiders = (newRiders: Rider[]) => {
    setRiders(newRiders);
    saveRidersToStorage(newRiders, targetUid);
  };

  const updateEntries = (newEntries: DeliveryEntry[]) => {
    setEntries(newEntries);
    saveDeliveriesToStorage(newEntries, targetUid);
  };

  const syncRiderPublicLedgerInBackground = (riderId?: string, nextEntries: DeliveryEntry[] = entries) => {
    if (!riderId) return;
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;
    syncPublicRiderStatement(
      targetRider,
      targetRider.advances || [],
      settlements,
      nextEntries,
      userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
      userRateConfig.hubSignature
    ).catch(() => {});
  };

  // Add Delivery Entry
  const handleAddEntry = async (entryData: Omit<DeliveryEntry, 'id' | 'createdAt'>) => {
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const newEntry: DeliveryEntry = {
      ...entryData,
      id: `del_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: new Date().toISOString(),
      createdBy: currentOwnerId,
      createdByEmail: currentOwnerEmail,
      workspaceId: currentOwnerId,
      userId: currentOwnerId,
    };
    const updated = [newEntry, ...entries];
    updateEntries(updated);
    syncRiderPublicLedgerInBackground(newEntry.riderId, updated);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await saveDeliveryToFirestore(targetUid, newEntry, currentOwnerEmail);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error saving delivery to Firestore', err);
      }
    } else {
      setSyncStatus('local');
    }
  };

  // Update Delivery Entry with Immutable Audit Trail
  const handleUpdateEntry = async (updatedEntry: DeliveryEntry) => {
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const existingEntry = entries.find((e) => e.id === updatedEntry.id);
    
    // Log previous & updated values into audit trail
    const auditRecord = {
      editedAt: new Date().toISOString(),
      previousParcels: existingEntry ? existingEntry.parcels : undefined,
      updatedParcels: updatedEntry.parcels,
      previousEarnings: existingEntry ? existingEntry.totalEarnings : undefined,
      updatedEarnings: updatedEntry.totalEarnings,
      editedBy: currentOwnerEmail || currentOwnerId,
      note: 'Modified via Delivery Entry form',
    };

    const entryWithOwnership: DeliveryEntry = {
      ...updatedEntry,
      createdBy: updatedEntry.createdBy || currentOwnerId,
      createdByEmail: updatedEntry.createdByEmail || currentOwnerEmail,
      workspaceId: updatedEntry.workspaceId || currentOwnerId,
      userId: updatedEntry.userId || currentOwnerId,
      auditTrail: [
        ...(existingEntry?.auditTrail || []),
        auditRecord,
      ],
    };
    const updated = entries.map((e) => (e.id === updatedEntry.id ? entryWithOwnership : e));
    updateEntries(updated);
    syncRiderPublicLedgerInBackground(entryWithOwnership.riderId, updated);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await saveDeliveryToFirestore(targetUid, entryWithOwnership, currentOwnerEmail);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error updating delivery to Firestore', err);
      }
    } else {
      setSyncStatus('local');
    }
  };

  // Soft-Delete Delivery Entry (Zero Data Loss) - Protected by Master PIN
  const handleDeleteEntry = async (id: string): Promise<void> => {
    return executeWithPinVerification(async () => {
      const targetEntry = entries.find((e) => e.id === id);
      const updated = entries.map((e) => (e.id === id ? { ...e, isDeleted: true, deletedAt: new Date().toISOString() } : e));
      updateEntries(updated);
      syncRiderPublicLedgerInBackground(targetEntry?.riderId, updated);

      if (targetUid) {
        setSyncStatus('syncing');
        try {
          await deleteDeliveryFromFirestore(targetUid, id);
          setSyncStatus('synced');
        } catch (err) {
          console.error('Error soft-deleting delivery from Firestore', err);
        }
      } else {
        setSyncStatus('local');
      }
      setToastMessage({
        text: 'डिलीवरी सुरक्षित रीसायकल बिन में स्थानांतरित कर दी गई। आवश्यकता पड़ने पर आप इसे 1-क्लिक में रीस्टोर कर सकते हैं।',
        type: 'info',
      });
    }, 'डिलीवरी रिकॉर्ड को रीसायकल बिन (कचरा पेटी) में स्थानांतरित करने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
  };

  // Restore Delivery Entry from Trash
  const handleRestoreEntry = async (id: string) => {
    const targetEntry = entries.find((e) => e.id === id);
    const updated = entries.map((e) => (e.id === id ? { ...e, isDeleted: false, deletedAt: undefined } : e));
    updateEntries(updated);
    syncRiderPublicLedgerInBackground(targetEntry?.riderId, updated);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await restoreDeliveryInFirestore(targetUid, id);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error restoring delivery in Firestore', err);
      }
    }
    setToastMessage({
      text: 'डिलीवरी एंट्री सफलतापूर्वक लेजर में बहाल हो गई!',
      type: 'success',
    });
  };

  // Add Rider
  const handleAddRider = async (riderData: Omit<Rider, 'id' | 'joinedDate'>) => {
    const nextOrder = riders.length > 0 
      ? Math.max(...riders.map((r, idx) => (typeof r.order === 'number' ? r.order : idx))) + 1 
      : 0;
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const newRider: Rider = {
      ...riderData,
      id: `rider_${Date.now()}`,
      joinedDate: getTodayDateString(),
      order: nextOrder,
      createdBy: currentOwnerId,
      createdByEmail: currentOwnerEmail,
      workspaceId: currentOwnerId,
      userId: currentOwnerId,
    };
    const updated = [...riders, newRider];
    updateRiders(updated);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await saveRiderToFirestore(targetUid, newRider, currentOwnerEmail);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error saving rider to Firestore', err);
      }
    } else {
      setSyncStatus('local');
    }
  };

  // Reorder Riders
  const handleReorderRiders = async (reorderedRiders: Rider[]) => {
    const indexedRiders = reorderedRiders.map((r, index) => ({
      ...r,
      order: index,
    }));
    updateRiders(indexedRiders);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await updateRidersOrderInFirestore(targetUid, indexedRiders);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error saving reordered riders to Firestore', err);
      }
    } else {
      setSyncStatus('local');
    }
  };

  // Update Rider
  const handleUpdateRider = async (updatedRider: Rider) => {
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const riderWithOwnership: Rider = {
      ...updatedRider,
      createdBy: updatedRider.createdBy || currentOwnerId,
      createdByEmail: updatedRider.createdByEmail || currentOwnerEmail,
      workspaceId: updatedRider.workspaceId || currentOwnerId,
      userId: updatedRider.userId || currentOwnerId,
    };
    const updated = riders.map((r) => (r.id === updatedRider.id ? riderWithOwnership : r));
    updateRiders(updated);

    // Also update rider name in entries
    const updatedEntries = entries.map((e) =>
      e.riderId === updatedRider.id
        ? { ...e, riderName: updatedRider.name, riderPhone: updatedRider.phone }
        : e
    );
    updateEntries(updatedEntries);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await saveRiderToFirestore(targetUid, riderWithOwnership, currentOwnerEmail);
        const affectedEntries = updatedEntries.filter((e) => e.riderId === updatedRider.id);
        if (affectedEntries.length > 0) {
          await batchUpdateDeliveriesAndSettlement(targetUid, affectedEntries, undefined, currentOwnerEmail);
        }
      if (riderWithOwnership.active === false || riderWithOwnership.status === 'inactive' || riderWithOwnership.isDeleted) {
        cleanupDeletedRiderInCodSystem(targetUid || 'guest', riderWithOwnership.id, riderWithOwnership.phone, { permanent: false, riderName: riderWithOwnership.name }).catch(() => {});
      }
      setSyncStatus('synced');
      } catch (err) {
        console.error('Error updating rider in Firestore', err);
      }
    } else {
      if (riderWithOwnership.active === false || riderWithOwnership.status === 'inactive' || riderWithOwnership.isDeleted) {
        cleanupDeletedRiderInCodSystem('guest', riderWithOwnership.id, riderWithOwnership.phone, { permanent: false, riderName: riderWithOwnership.name }).catch(() => {});
      }
      setSyncStatus('local');
    }
  };

  // Soft-Delete Rider (Zero Data Loss) - Protected by Master PIN
  const handleDeleteRider = async (id: string): Promise<void> => {
    return executeWithPinVerification(async () => {
      const deletedRider = riders.find((r) => r.id === id);
      const updated = riders.map((r) =>
        r.id === id ? { ...r, isDeleted: true, deletedAt: new Date().toISOString(), active: false, status: 'inactive' as const } : r
      );
      updateRiders(updated);

      if (targetUid) {
        setSyncStatus('syncing');
        try {
          await deleteRiderFromFirestore(targetUid, id);
          setSyncStatus('synced');
        } catch (err) {
          console.error('Error soft-deleting rider from Firestore', err);
        }
      } else {
        cleanupDeletedRiderInCodSystem('guest', id, deletedRider?.phone, { permanent: false, riderName: deletedRider?.name }).catch(() => {});
        setSyncStatus('local');
      }
      setToastMessage({
        text: 'राइडर सुरक्षित रीसायकल बिन में स्थानांतरित कर दिया गया। कभी भी 1-क्लिक में पुनः सक्रिय किया जा सकता है।',
        type: 'info',
      });
    }, 'राइडर को हटाने/रीसायकल बिन में स्थानांतरित करने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
  };

  // Restore Rider from Trash
  const handleRestoreRider = async (id: string) => {
    const updated = riders.map((r) =>
      r.id === id ? { ...r, isDeleted: false, deletedAt: undefined, active: true, status: 'active' as const } : r
    );
    updateRiders(updated);

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await restoreRiderInFirestore(targetUid, id);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error restoring rider in Firestore', err);
      }
    }
    setToastMessage({
      text: 'राइडर सफलतापूर्वक बहाल व सक्रिय हो गया!',
      type: 'success',
    });
  };

  // Restore Advance from Trash
  const handleRestoreAdvance = async (riderId: string, advanceId: string) => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;

    const nowIso = new Date().toISOString();
    let restoredAmt = 0;
    const updatedAdvances = (targetRider.advances || []).map((adv) => {
      if (adv.id === advanceId) {
        restoredAmt = Number(adv.amount) || 0;
        return { ...adv, isDeleted: false, deletedAt: undefined, status: 'UNPAID', restoredAt: nowIso, updatedAt: nowIso };
      }
      return adv;
    });

    const updatedRider: Rider = {
      ...targetRider,
      advances: updatedAdvances,
      totalAdvance: (Number(targetRider.totalAdvance) || 0) + restoredAmt,
    };

    const updatedRiders = riders.map((r) => (r.id === riderId ? updatedRider : r));
    updateRiders(updatedRiders);

    if (targetUid) {
      try {
        await restoreAdvanceInFirestore(targetUid, advanceId);
        await saveRiderToFirestore(targetUid, updatedRider);
      } catch (err) {
        console.error('Error restoring advance in Firestore', err);
      }
    }
    setToastMessage({
      text: 'अग्रिम भुगतान (Advance) सफलतापूर्वक बहाल हो गया!',
      type: 'success',
    });
  };

  // Restore Incentive from Trash
  const handleRestoreIncentive = async (riderId: string, incentiveId: string) => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;

    const nowIso = new Date().toISOString();
    const updatedIncentives = (targetRider.incentives || []).map((inc) =>
      inc.id === incentiveId
        ? { ...inc, isDeleted: false, deletedAt: undefined, status: 'UNPAID', restoredAt: nowIso, updatedAt: nowIso }
        : inc
    );
    const finState = calculateRiderFinancialState(
      targetRider.advances,
      updatedIncentives,
      settlements,
      targetRider.id
    );
    const updatedRider: Rider = {
      ...targetRider,
      incentives: updatedIncentives,
      totalAdvance: finState.netAdvance,
      totalIncentive: finState.netIncentive,
    };

    const updatedRiders = riders.map((r) => (r.id === riderId ? updatedRider : r));
    updateRiders(updatedRiders);

    const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    if (targetUid) {
      try {
        await Promise.allSettled([
          restoreIncentiveInFirestore(targetUid, incentiveId),
          saveRiderToFirestore(targetUid, updatedRider, ownerEmail),
          syncPublicRiderStatement(
            updatedRider,
            updatedRider.advances || [],
            settlements,
            entries,
            userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
            userRateConfig.hubSignature
          ),
        ]);
      } catch (err) {
        console.error('Error restoring incentive in Firestore', err);
      }
    }
    setToastMessage({
      text: 'इंसेंटिव एंट्री सफलतापूर्वक लेजर में बहाल हो गई!',
      type: 'success',
    });
  };

  // Permanent Delete Single Entry from Trash Bin (frees device & Firestore storage immediately)
  const handlePermanentDeleteEntry = async (entryId: string) => {
    const nextEntries = entries.filter((e) => e.id !== entryId);
    updateEntries(nextEntries);
    if (targetUid) {
      try {
        await permanentlyDeleteDeliveryFromFirestore(targetUid, entryId);
      } catch (err: any) {
        console.warn('Permanent delete delivery notice:', err);
        setToastMessage({
          text: 'एंट्री स्थानीय स्तर पर हटी, लेकिन क्लाउड (Firebase) में हटाने में समस्या आई। इंटरनेट चालू कर पुनः प्रयास करें।',
          type: 'error',
        });
        throw err;
      }
    }
  };

  // Permanent Delete Single Rider from Trash Bin
  const handlePermanentDeleteRider = async (riderId: string) => {
    const removedRider = riders.find((r) => r.id === riderId);
    const nextRiders = riders.filter((r) => r.id !== riderId);
    updateRiders(nextRiders);
    if (targetUid) {
      try {
        await permanentlyDeleteRiderFromFirestore(targetUid, riderId);
      } catch (err: any) {
        console.warn('Permanent delete rider notice:', err);
        setToastMessage({
          text: 'राइडर क्लाउड (Firebase) से पूरी तरह नहीं हट सका। कृपया इंटरनेट जांचकर पुनः प्रयास करें।',
          type: 'error',
        });
        throw err;
      }
    } else {
      cleanupDeletedRiderInCodSystem('guest', riderId, removedRider?.phone, { permanent: true, riderName: removedRider?.name }).catch(() => {});
    }
  };

  // Permanent Delete Single Advance from Trash Bin
  const handlePermanentDeleteAdvance = async (riderId: string, advanceId: string) => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;
    const prunedAdvances = (targetRider.advances || []).filter((a) => a.id !== advanceId);
    const updatedRider: Rider = { ...targetRider, advances: prunedAdvances };
    const nextRiders = riders.map((r) => (r.id === riderId ? updatedRider : r));
    updateRiders(nextRiders);
    if (targetUid) {
      const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
      try {
        await permanentlyDeleteAdvanceFromFirestore(targetUid, updatedRider, advanceId, ownerEmail);
      } catch (err: any) {
        console.warn('Permanent delete advance notice:', err);
        setToastMessage({
          text: 'एडवांस रिकॉर्ड क्लाउड (Firebase) से हटाने में समस्या आई। कृपया पुनः प्रयास करें।',
          type: 'error',
        });
        throw err;
      }
    }
  };

  // Permanent Delete Single Incentive from Trash Bin
  const handlePermanentDeleteIncentive = async (riderId: string, incentiveId: string) => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;
    const prunedIncentives = (targetRider.incentives || []).filter((i) => i.id !== incentiveId);
    const updatedRider: Rider = { ...targetRider, incentives: prunedIncentives };
    const nextRiders = riders.map((r) => (r.id === riderId ? updatedRider : r));
    updateRiders(nextRiders);
    if (targetUid) {
      const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
      try {
        await permanentlyDeleteIncentiveFromFirestore(targetUid, updatedRider, incentiveId, ownerEmail);
      } catch (err: any) {
        console.warn('Permanent delete incentive notice:', err);
        setToastMessage({
          text: 'इंसेंटिव रिकॉर्ड क्लाउड (Firebase) से हटाने में समस्या आई। कृपया पुनः प्रयास करें।',
          type: 'error',
        });
        throw err;
      }
    }
  };

  // Empty Entire Trash Bin Immediately (Purge all trashed deliveries, riders, advances, and incentives)
  const handleEmptyTrash = async () => {
    const trashedEntryIds = entries.filter((e) => Boolean(e.isDeleted)).map((e) => e.id);
    const trashedRiderIds = riders.filter((r) => Boolean(r.isDeleted)).map((r) => r.id);
    const trashedAdvances: Array<{ advanceId: string }> = [];
    const trashedIncentives: Array<{ incentiveId: string }> = [];
    const ridersWithPrunedAdvances: Rider[] = [];

    // Collect deleted advances & incentives from ALL riders (including deleted riders!) BEFORE filtering deleted riders out
    riders.forEach((r) => {
      (r.advances || []).forEach((adv) => {
        if (
          r.isDeleted ||
          adv.isDeleted ||
          adv.status === 'DELETED' ||
          adv.status === 'RESET_ARCHIVED'
        ) {
          trashedAdvances.push({ advanceId: adv.id });
        }
      });
      (r.incentives || []).forEach((inc) => {
        if (
          r.isDeleted ||
          inc.isDeleted ||
          inc.status === 'DELETED' ||
          inc.status === 'RESET_ARCHIVED'
        ) {
          trashedIncentives.push({ incentiveId: inc.id });
        }
      });
    });

    const nextRiders = riders
      .filter((r) => !r.isDeleted)
      .map((r) => {
        const advs = r.advances || [];
        const incs = r.incentives || [];
        let changed = false;
        const keptAdvs = advs.filter((adv) => {
          if (adv.isDeleted || adv.status === 'DELETED' || adv.status === 'RESET_ARCHIVED') {
            changed = true;
            return false;
          }
          return true;
        });
        const keptIncs = incs.filter((inc) => {
          if (inc.isDeleted || inc.status === 'DELETED' || inc.status === 'RESET_ARCHIVED') {
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          const updatedR = { ...r, advances: keptAdvs, incentives: keptIncs };
          ridersWithPrunedAdvances.push(updatedR);
          return updatedR;
        }
        return r;
      });

    if (trashedEntryIds.length > 0) {
      updateEntries(entries.filter((e) => !e.isDeleted));
    }
    if (trashedRiderIds.length > 0 || ridersWithPrunedAdvances.length > 0) {
      updateRiders(nextRiders);
    }

    if (targetUid) {
      const ownerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
      try {
        await emptyAllTrashInFirestore(
          targetUid,
          trashedEntryIds,
          trashedRiderIds,
          trashedAdvances,
          ridersWithPrunedAdvances,
          ownerEmail,
          trashedIncentives
        );
      } catch (err: any) {
        console.warn('Empty trash Firestore notice:', err);
        setToastMessage({
          text: 'फोन से कचरा पेटी साफ हुई, लेकिन Firebase क्लाउड सिंक अधूरा रहा। कृपया इंटरनेट चालू रखकर पुनः प्रयास करें।',
          type: 'error',
        });
        throw err;
      }
    } else if (trashedRiderIds.length > 0) {
      for (const trashedId of trashedRiderIds) {
        const trashedRider = riders.find((r) => r.id === trashedId);
        cleanupDeletedRiderInCodSystem('guest', trashedId, trashedRider?.phone, { permanent: true, riderName: trashedRider?.name }).catch(() => {});
      }
    }
    setToastMessage({
      text: 'कचरा पेटी फोन और Firebase दोनों जगह से पूरी तरह साफ कर दी गई!',
      type: 'success',
    });
  };

  // Mark all entries as Paid with optional advance deduction, payment mode, and UTR
  const handleMarkEntriesPaid = async (
    entryIds: string[],
    advanceAmount: number = 0,
    advanceDate?: string,
    settlementDetails?: {
      riderId: string;
      riderName: string;
      riderPhone: string;
      startDate: string;
      endDate: string;
      totalParcels: number;
      baseAmount: number;
      incentiveAmount: number;
      grossTotal: number;
      bonusIncentiveAmount?: number;
      advanceReason?: string;
      paymentMode?: 'CASH' | 'UPI' | 'BANK';
      paymentUtr?: string;
    }
  ) => {
    const nowIso = new Date().toISOString();
    const settlementId = `settle_${Date.now()}`;
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');

    const changedEntries: DeliveryEntry[] = [];
    const updated = entries.map((e) => {
      if (entryIds.includes(e.id)) {
        const changed: DeliveryEntry = {
          ...e,
          status: 'Paid' as const,
          paidAt: nowIso,
          advanceAmount: advanceAmount,
          advanceDate: advanceDate || undefined,
          settlementId: settlementId,
          createdBy: e.createdBy || currentOwnerId,
          createdByEmail: e.createdByEmail || currentOwnerEmail,
          workspaceId: e.workspaceId || currentOwnerId,
          userId: e.userId || currentOwnerId,
        };
        changedEntries.push(changed);
        return changed;
      }
      return e;
    });
    updateEntries(updated);

    let newSettlement: SettlementRecord | undefined;
    if (settlementDetails) {
      newSettlement = {
        id: settlementId,
        riderId: settlementDetails.riderId,
        riderName: settlementDetails.riderName,
        riderPhone: settlementDetails.riderPhone,
        startDate: settlementDetails.startDate,
        endDate: settlementDetails.endDate,
        entryIds,
        totalParcels: settlementDetails.totalParcels,
        baseAmount: settlementDetails.baseAmount,
        incentiveAmount: settlementDetails.incentiveAmount,
        grossTotal: settlementDetails.grossTotal,
        bonusIncentiveAmount: settlementDetails.bonusIncentiveAmount,
        advanceAmount: advanceAmount,
        advanceDate: advanceDate || undefined,
        advanceReason: (settlementDetails as any).advanceReason || undefined,
        paymentMode: settlementDetails.paymentMode,
        paymentUtr: settlementDetails.paymentUtr?.trim() || undefined,
        netTotal: settlementDetails.grossTotal - advanceAmount,
        paidAt: nowIso,
        status: 'PAID',
        createdBy: currentOwnerId,
        createdByEmail: currentOwnerEmail,
        workspaceId: currentOwnerId,
        userId: currentOwnerId,
        openingBalance: (settlementDetails as any).openingBalance,
        openingBalanceType: (settlementDetails as any).openingBalanceType,
      };

      const updatedSettlements = [newSettlement, ...settlements];
      setSettlements(updatedSettlements);
      saveSettlementsToStorage(updatedSettlements, targetUid);

      // Auto-deduct advance cleanly without ever wiping out un-deducted or partial advances
      const targetRider = riders.find((r) => r.id === settlementDetails.riderId);
      if (targetRider) {
        let updatedRider: Rider = { ...targetRider };
        const preFin = calculateRiderFinancialState(
          targetRider.advances,
          targetRider.incentives,
          settlements,
          targetRider.id
        );

        // 1. Advance settlement: preserves ALL advances when advanceAmount === 0,
        // and creates EXACTLY ONE clean residual adv_rem_* entry when partial or deficit.
        const { updatedAdvances } = executeSettlementAdvances(
          targetRider.advances || [],
          settlementId,
          settlementDetails.grossTotal,
          advanceAmount,
          targetRider.id,
          settlementDetails.endDate || getTodayDateString(),
          settlementDetails.startDate || '',
          preFin.netAdvance,
          (settlementDetails as any).advanceReason
        );

        // 2. Incentive settlement:
        // Only settle active incentives if either advance was settled (offsetting) OR netIncentive > 0 (paid in grossTotal).
        // If advanceAmount === 0 AND netIncentive === 0 (incentives were offsetting active advance), keep them untouched so netAdvance stays exact!
        const shouldSettleActiveIncentives = advanceAmount > 0 || preFin.netIncentive > 0;
        const updatedIncentives = (targetRider.incentives || []).map((inc) => {
          if (!shouldSettleActiveIncentives) return inc;
          const incAmt = Number(inc.amount) || 0;
          if (incAmt <= 0) return inc;
          if (!inc.isSettled && !inc.isPaid && (inc as any).status !== 'PAID' && !inc.settlementId) {
            return {
              ...inc,
              isSettled: true,
              isPaid: true,
              status: 'PAID',
              settledInPayoutId: settlementId,
              settledPayoutId: settlementId,
              settlementId: settlementId,
            };
          }
          return inc;
        });

        newSettlement.settledIncentiveIds = updatedIncentives
          .filter((i) => i.settledPayoutId === settlementId && i.isSettled)
          .map((i) => i.id);
        newSettlement.settledAdvanceIds = updatedAdvances
          .filter((a) => a.settledPayoutId === settlementId && a.isSettled)
          .map((a) => a.id);

        const postFin = calculateRiderFinancialState(
          updatedAdvances,
          updatedIncentives,
          updatedSettlements,
          targetRider.id
        );
        updatedRider.advances = updatedAdvances;
        updatedRider.totalAdvance = postFin.netAdvance;
        updatedRider.incentives = updatedIncentives;
        updatedRider.totalIncentive = postFin.netIncentive;

        saveSettlementsToStorage(updatedSettlements, targetUid);

        const updatedRiders = riders.map((r) => (r.id === targetRider.id ? updatedRider : r));
        setRiders(updatedRiders);
        saveRidersToStorage(updatedRiders, targetUid);
        if (targetUid) {
          saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail).catch(() => {});
          const touchedAdvances = updatedAdvances.filter(
            (a) =>
              a.settlementId === settlementId ||
              a.settledPayoutId === settlementId ||
              (a.id || '').includes(settlementId)
          );
          const touchedIncentives = updatedIncentives.filter(
            (i) => i.settlementId === settlementId || i.settledPayoutId === settlementId
          );
          if (touchedAdvances.length > 0 || touchedIncentives.length > 0) {
            syncSettledAdvancesAndIncentivesToFirestore(targetUid, touchedAdvances, touchedIncentives, {
              riderId: targetRider.id,
              riderName: targetRider.name,
              riderPhone: targetRider.phone,
              createdBy: currentOwnerEmail || currentOwnerId,
            }).catch(() => {});
          }
        }

        // Sync public statement ledger for this rider
        syncPublicRiderStatement(
          updatedRider,
          updatedRider.advances || [],
          updatedSettlements,
          updated,
          userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
          userRateConfig.hubSignature
        ).catch(() => {});
      } else {
        // Fallback sync if rider not in local list
        const currentRider = riders.find((r) => r.id === settlementDetails.riderId);
        if (currentRider) {
          syncPublicRiderStatement(
            currentRider,
            currentRider.advances || [],
            updatedSettlements,
            updated,
            userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
            userRateConfig.hubSignature
          ).catch(() => {});
        }
      }
    }

    if (targetUid) {
      setSyncStatus('syncing');
      try {
        await batchUpdateDeliveriesAndSettlement(targetUid, changedEntries, newSettlement, currentOwnerEmail);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error batch updating deliveries in Firestore', err);
      }
    } else {
      setSyncStatus('local');
    }
  };

  // PIN-Protected Settlement Undo / Reverse (Zero audit loss, 100% Hisab-Kitab restoration)
  const handleUndoSettlement = (settlement: SettlementRecord) => {
    return executeWithPinVerification(async () => {
      if (!settlement || settlement.status === 'CANCELLED') return;
      const nowIso = new Date().toISOString();
      const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
      const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
      const sId = settlement.id;
      const entryIdSet = new Set(settlement.entryIds || []);

      // 1. Revert linked delivery entries back to Unpaid
      const revertedEntries: DeliveryEntry[] = [];
      const updatedEntries = entries.map((e) => {
        if (entryIdSet.has(e.id) || e.settlementId === sId) {
          const reverted: DeliveryEntry = {
            ...e,
            status: 'Unpaid' as const,
            paidAt: undefined,
            settlementId: undefined,
            advanceAmount: undefined,
            advanceDate: undefined,
          };
          revertedEntries.push(reverted);
          return reverted;
        }
        return e;
      });
      updateEntries(updatedEntries);

      // 2. Mark settlement CANCELLED (keeps immutable audit trail & satisfies Firestore no-delete rule)
      const cancelledSettlement: SettlementRecord = {
        ...settlement,
        status: 'CANCELLED',
        cancelledAt: nowIso,
        cancelledBy: currentOwnerEmail || currentOwnerId,
      };
      const updatedSettlements = settlements.map((s) => (s.id === sId ? cancelledSettlement : s));
      setSettlements(updatedSettlements);
      saveSettlementsToStorage(updatedSettlements, targetUid);

      // 3. Revert rider's settled advances & incentives + remove synthetic settlement advances
      const targetRider = riders.find((r) => r.id === settlement.riderId);
      if (targetRider) {
        const settledAdvSet = new Set((settlement.settledAdvanceIds || []).map((id) => String(id).trim()));
        const settledIncSet = new Set((settlement.settledIncentiveIds || []).map((id) => String(id).trim()));
        const syntheticIds = new Set([`adv_rem_${sId}`, `adv_deficit_${sId}`, `adv_spot_${sId}`, `${sId}_rem`]);

        const firestoreDeletedSyntheticAdvs: RiderAdvanceEntry[] = [];
        const revertedAdvances: RiderAdvanceEntry[] = [];
        const touchedAdvancesForFs: RiderAdvanceEntry[] = [];

        (targetRider.advances || []).forEach((adv) => {
          const aId = String(adv.id || '').trim();
          if (syntheticIds.has(aId)) {
            const softDel: RiderAdvanceEntry = {
              ...adv,
              isDeleted: true,
              status: 'DELETED',
              deletedAt: nowIso,
              deletedBy: currentOwnerEmail || currentOwnerId,
              deleteReason: 'सेटलमेंट रद्द (Undo Settlement)',
            };
            firestoreDeletedSyntheticAdvs.push(softDel);
            return; // remove from active rider array
          }
          if (settledAdvSet.has(aId) || adv.settlementId === sId || adv.settledPayoutId === sId) {
            const restored: RiderAdvanceEntry = {
              ...adv,
              isSettled: false,
              isDeducted: false,
              status: 'UNPAID',
              settlementId: undefined,
              settledPayoutId: undefined,
              updatedAt: nowIso,
            };
            revertedAdvances.push(restored);
            touchedAdvancesForFs.push(restored);
          } else {
            revertedAdvances.push(adv);
          }
        });

        const touchedIncentivesForFs: RiderIncentiveEntry[] = [];
        const revertedIncentives = (targetRider.incentives || []).map((inc) => {
          const iId = String(inc.id || '').trim();
          if (
            settledIncSet.has(iId) ||
            inc.settlementId === sId ||
            inc.settledPayoutId === sId ||
            inc.settledInPayoutId === sId
          ) {
            const restoredInc: RiderIncentiveEntry = {
              ...inc,
              isSettled: false,
              isPaid: false,
              status: 'UNPAID',
              settlementId: undefined,
              settledPayoutId: undefined,
              settledInPayoutId: undefined,
            };
            touchedIncentivesForFs.push(restoredInc);
            return restoredInc;
          }
          return inc;
        });

        const restoredFin = calculateRiderFinancialState(
          revertedAdvances,
          revertedIncentives,
          updatedSettlements,
          targetRider.id
        );

        const updatedRider: Rider = {
          ...targetRider,
          advances: revertedAdvances,
          totalAdvance: restoredFin.netAdvance,
          incentives: revertedIncentives,
          totalIncentive: restoredFin.netIncentive,
        };

        const updatedRiders = riders.map((r) => (r.id === targetRider.id ? updatedRider : r));
        setRiders(updatedRiders);
        saveRidersToStorage(updatedRiders, targetUid);

        if (targetUid) {
          saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail).catch(() => {});
          const allAdvSync = [...touchedAdvancesForFs, ...firestoreDeletedSyntheticAdvs];
          if (allAdvSync.length > 0 || touchedIncentivesForFs.length > 0) {
            syncSettledAdvancesAndIncentivesToFirestore(targetUid, allAdvSync, touchedIncentivesForFs, {
              riderId: targetRider.id,
              riderName: targetRider.name,
              riderPhone: targetRider.phone,
              createdBy: currentOwnerEmail || currentOwnerId,
            }).catch(() => {});
          }
        }

        syncPublicRiderStatement(
          updatedRider,
          updatedRider.advances || [],
          updatedSettlements,
          updatedEntries,
          userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
          userRateConfig.hubSignature
        ).catch(() => {});
      }

      if (targetUid) {
        setSyncStatus('syncing');
        try {
          await batchUpdateDeliveriesAndSettlement(targetUid, revertedEntries, cancelledSettlement, currentOwnerEmail);
          setSyncStatus('synced');
        } catch (err) {
          console.error('Error undoing settlement in Firestore', err);
        }
      }
    }, `सेटलमेंट रद्द करें (${settlement.riderName}: ${formatDateDisplay(settlement.startDate)} - ${formatDateDisplay(settlement.endDate)})`);
  };

  // Save Rider Advance Entry and sync public ledger sheet
  const handleSaveRiderAdvance = async (updatedRider: Rider, newAdvance?: RiderAdvanceEntry) => {
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');

    setRiders((prev) => {
      const next = prev.map((r) => (r.id === updatedRider.id ? updatedRider : r));
      saveRidersToStorage(next, targetUid);
      return next;
    });

    // Run Firestore persistence and public ledger sync in parallel so entry confirmation & SMS never stall
    const firestoreTasks: Promise<unknown>[] = [];
    if (newAdvance) {
      firestoreTasks.push(
        writeAdvanceEntryToFirestore(targetUid || '', {
          id: newAdvance.id,
          riderId: updatedRider.id,
          riderName: updatedRider.name,
          riderPhone: updatedRider.phone,
          amount: newAdvance.amount,
          date: newAdvance.date || getTodayDateString(),
          reason: newAdvance.reason || 'सामान्य एडवांस',
          runningBalance: newAdvance.runningBalance,
        }).catch((err) => console.warn('Error saving advance document to Firestore:', err))
      );
    }

    if (targetUid) {
      firestoreTasks.push(
        saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail).catch((err) =>
          console.warn('Error saving rider advance to Firestore:', err)
        )
      );
    } else {
      setSyncStatus('local');
    }

    firestoreTasks.push(
      syncPublicRiderStatement(
        updatedRider,
        updatedRider.advances || [],
        settlements,
        entries,
        userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
        userRateConfig.hubSignature
      ).catch((err) => console.warn('Error syncing public statement:', err))
    );

    await Promise.allSettled(firestoreTasks);

    const amt = newAdvance?.amount !== undefined ? `₹${newAdvance.amount} का ` : '';
    setToastMessage({
      text: `${amt}एडवांस सुरक्षित किया गया एवं SMS डिस्पैच सक्रिय!`,
      type: 'success',
    });
  };

  // Instant soft-delete rider advance (0s UI removal + parallel background Firestore sync)
  const performDeleteRiderAdvance = (updatedRider: Rider, advanceId: string): void => {
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const cleanId = advanceId.replace(/^adv-/, '');
    const targetPhone = String(updatedRider.phone || '').replace(/\D/g, '').slice(-10);
    const nowIso = new Date().toISOString();
    const extraUpdatedRiders: Rider[] = [];
    if (targetPhone) {
      riders.forEach((r) => {
        if (r.id === updatedRider.id) return;
        const rPhone = String(r.phone || '').replace(/\D/g, '').slice(-10);
        if (rPhone !== targetPhone || !Array.isArray(r.advances)) return;
        const hasMatch = r.advances.some((a) => a && (a.id === cleanId || a.id === advanceId || `adv-${a.id}` === advanceId));
        if (!hasMatch) return;
        const softDeleted = r.advances.map((a) =>
          a && (a.id === cleanId || a.id === advanceId || `adv-${a.id}` === advanceId)
            ? { ...a, isDeleted: true, deletedAt: nowIso, status: 'DELETED' }
            : a
        );
        const finState = calculateRiderFinancialState(softDeleted, r.incentives, settlements, r.id);
        extraUpdatedRiders.push({
          ...r,
          advances: softDeleted,
          totalAdvance: finState.netAdvance,
          totalIncentive: finState.netIncentive,
        });
      });
    }
    const extraById = new Map(extraUpdatedRiders.map((r) => [r.id, r]));

    setRiders((prev) => {
      const next = prev.map((r) => {
        if (r.id === updatedRider.id) return updatedRider;
        return extraById.get(r.id) || r;
      });
      saveRidersToStorage(next, targetUid);
      return next;
    });

    setToastMessage({
      text: `एडवांस सुरक्षित रीसायकल बिन में स्थानांतरित कर दिया गया।`,
      type: 'info',
    });

    if (targetUid) {
      setSyncStatus('syncing');
      const tasks: Promise<unknown>[] = [
        deleteAdvanceFromFirestore(targetUid, cleanId),
        saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail),
        ...extraUpdatedRiders.map((dup) => saveRiderToFirestore(targetUid, dup, currentOwnerEmail)),
        syncPublicRiderStatement(
          updatedRider,
          updatedRider.advances || [],
          settlements,
          entries,
          userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
          userRateConfig.hubSignature
        ),
      ];
      Promise.allSettled(tasks).then((results) => {
        const anyFailed = results.some((r) => r.status === 'rejected');
        if (anyFailed) {
          console.warn('Background advance delete sync notice:', results);
        }
        setSyncStatus('synced');
      });
    } else {
      setSyncStatus('local');
    }
  };

  // Delete Rider Advance Entry - Protected by Master PIN
  const handleDeleteRiderAdvance = (updatedRider: Rider, advanceId: string): Promise<boolean> => {
    return executeWithPinResult(() => {
      performDeleteRiderAdvance(updatedRider, advanceId);
    }, 'राइडर का एडवांस हटाने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
  };

  // Save Rider Incentive / Bonus Entry, dispatch background SMS, and sync public statement
  const handleSaveRiderIncentive = async (
    riderId: string,
    incentiveData: { id?: string; amount: number; reason: string; date: string }
  ) => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;

    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');

    const existingList = targetRider.incentives || [];
    const isEditing = Boolean(incentiveData.id && existingList.some((i) => i.id === incentiveData.id));

    let updatedIncentives: RiderIncentiveEntry[];
    let incId: string;

    if (isEditing && incentiveData.id) {
      incId = incentiveData.id;
      updatedIncentives = existingList.map((inc) => {
        if (inc.id === incentiveData.id) {
          return {
            ...inc,
            amount: incentiveData.amount,
            reason: incentiveData.reason,
            date: incentiveData.date,
          };
        }
        return inc;
      });
    } else {
      incId = incentiveData.id || `inc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const newIncEntry: RiderIncentiveEntry = {
        id: incId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: incentiveData.amount,
        date: incentiveData.date,
        reason: incentiveData.reason,
        source: 'manual',
        createdAt: new Date().toISOString(),
        createdBy: currentOwnerEmail || currentOwnerId,
      };
      updatedIncentives = [newIncEntry, ...existingList];
    }

    const finState = calculateRiderFinancialState(
      targetRider.advances,
      updatedIncentives,
      settlements,
      targetRider.id
    );
    const newTotal = finState.netIncentive;

    const updatedRider: Rider = {
      ...targetRider,
      totalAdvance: finState.netAdvance,
      totalIncentive: newTotal,
      incentives: updatedIncentives,
    };

    setRiders((prev) => {
      const next = prev.map((r) => (r.id === updatedRider.id ? updatedRider : r));
      saveRidersToStorage(next, targetUid);
      return next;
    });

    // Dispatch background SMS immediately on entry (zero Firestore wait)
    if (!isEditing) {
      const statementUrl = getRiderStatementUrl(targetRider.id);
      const smsText = formatIncentiveSmsText({
        riderName: targetRider.name,
        amount: incentiveData.amount,
        reason: incentiveData.reason,
        totalIncentive: newTotal,
        statementUrl,
      });

      dispatchAutomatedSms({
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: incentiveData.amount,
        message: smsText,
        type: 'general',
        statementUrl,
        actionId: `inc_${incId}`,
        hubId: targetUid && targetUid !== 'guest' ? targetUid : undefined,
        smsCategory: 'incentive',
      }).catch((e) => console.warn('Incentive background SMS notice:', e));
    }

    // Run Firestore persistence & public statement sync concurrently in the background
    const incentiveSyncTasks: Promise<unknown>[] = [
      writeIncentiveEntryToFirestore(targetUid || '', {
        id: incId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: incentiveData.amount,
        date: incentiveData.date,
        reason: incentiveData.reason,
        source: 'manual',
        createdBy: currentOwnerEmail,
      }).catch((err) => console.warn('Error saving incentive to Firestore:', err)),
      syncPublicRiderStatement(
        updatedRider,
        updatedRider.advances || [],
        settlements,
        entries,
        userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
        userRateConfig.hubSignature
      ).catch((err) => console.warn('Error syncing statement for incentive:', err)),
    ];

    if (targetUid) {
      incentiveSyncTasks.push(
        saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail).catch((err) =>
          console.warn('Error updating rider incentive in Firestore:', err)
        )
      );
    }

    await Promise.allSettled(incentiveSyncTasks);

    setToastMessage({
      text: isEditing
        ? `✅ ₹${incentiveData.amount} का इंसेंटिव/बोनस सफलतापूर्वक अपडेट किया गया!`
        : `🎉 ₹${incentiveData.amount} का इंसेंटिव सुरक्षित हुआ एवं SMS भेजा गया!`,
      type: 'success',
    });
  };

  // Instant soft-delete rider incentive (0s UI removal + Recycle Bin backup + parallel background Firestore sync)
  const performDeleteRiderIncentive = (riderId: string, incentiveId: string): void => {
    const targetRider = riders.find((r) => r.id === riderId);
    if (!targetRider) return;

    const cleanId = incentiveId.replace(/^inc-/, '');
    const nowIso = new Date().toISOString();
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const targetPhone = String(targetRider.phone || '').replace(/\D/g, '').slice(-10);

    const softDeletedIncentives = (targetRider.incentives || []).map((i) =>
      i.id === cleanId || i.id === incentiveId || `inc-${i.id}` === incentiveId
        ? { ...i, isDeleted: true, deletedAt: nowIso, status: 'DELETED' }
        : i
    );
    const finState = calculateRiderFinancialState(
      targetRider.advances,
      softDeletedIncentives,
      settlements,
      targetRider.id
    );
    const updatedRider: Rider = {
      ...targetRider,
      totalAdvance: finState.netAdvance,
      totalIncentive: finState.netIncentive,
      incentives: softDeletedIncentives,
    };

    const extraUpdatedRiders: Rider[] = [];
    if (targetPhone) {
      riders.forEach((r) => {
        if (r.id === updatedRider.id) return;
        const rPhone = String(r.phone || '').replace(/\D/g, '').slice(-10);
        if (rPhone !== targetPhone || !Array.isArray(r.incentives)) return;
        const hasMatch = r.incentives.some((i) => i && (i.id === cleanId || i.id === incentiveId || `inc-${i.id}` === incentiveId));
        if (!hasMatch) return;
        const softDeleted = r.incentives.map((i) =>
          i && (i.id === cleanId || i.id === incentiveId || `inc-${i.id}` === incentiveId)
            ? { ...i, isDeleted: true, deletedAt: nowIso, status: 'DELETED' }
            : i
        );
        const dupFin = calculateRiderFinancialState(r.advances, softDeleted, settlements, r.id);
        extraUpdatedRiders.push({
          ...r,
          incentives: softDeleted,
          totalAdvance: dupFin.netAdvance,
          totalIncentive: dupFin.netIncentive,
        });
      });
    }
    const extraById = new Map(extraUpdatedRiders.map((r) => [r.id, r]));

    setRiders((prev) => {
      const next = prev.map((r) => {
        if (r.id === updatedRider.id) return updatedRider;
        return extraById.get(r.id) || r;
      });
      saveRidersToStorage(next, targetUid);
      return next;
    });

    setToastMessage({
      text: 'इंसेंटिव सुरक्षित रीसायकल बिन में स्थानांतरित कर दिया गया।',
      type: 'info',
    });

    if (targetUid) {
      setSyncStatus('syncing');
      const tasks: Promise<unknown>[] = [
        deleteIncentiveFromFirestore(targetUid, cleanId),
        saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail),
        ...extraUpdatedRiders.map((dup) => saveRiderToFirestore(targetUid, dup, currentOwnerEmail)),
        syncPublicRiderStatement(
          updatedRider,
          updatedRider.advances || [],
          settlements,
          entries,
          userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
          userRateConfig.hubSignature
        ),
      ];
      Promise.allSettled(tasks).then((results) => {
        const anyFailed = results.some((r) => r.status === 'rejected');
        if (anyFailed) {
          console.warn('Background incentive delete sync notice:', results);
        }
        setSyncStatus('synced');
      });
    } else {
      setSyncStatus('local');
    }
  };

  // Delete Rider Incentive Entry - Protected by Master PIN (Soft-delete to Recycle Bin)
  const handleDeleteRiderIncentive = (riderId: string, incentiveId: string): Promise<boolean> => {
    return executeWithPinResult(() => {
      performDeleteRiderIncentive(riderId, incentiveId);
    }, 'राइडर का इंसेंटिव हटाने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
  };

  // Reset Rider Account (Clear all advances, incentives, and set balance to ₹0) - Protected by Master PIN
  const handleResetRiderAccount = async (riderId: string): Promise<void> => {
    return executeWithPinVerification(async () => {
      const targetRider = riders.find((r) => r.id === riderId);
      if (!targetRider) return;

      const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
      const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');

      // Reset rider in local state
      const updatedRider: Rider = {
        ...targetRider,
        totalAdvance: 0,
        totalIncentive: 0,
        advances: [],
        incentives: [],
      };

      const updatedRiders = riders.map((r) => (r.id === updatedRider.id ? updatedRider : r));
      setRiders(updatedRiders);
      saveRidersToStorage(updatedRiders, targetUid);

      // Flush corrupt local storage snapshots so fresh server data takes immediate effect
      try {
        localStorage.removeItem(`cp_stmt_${riderId}`);
        sessionStorage.removeItem(`cp_stmt_${riderId}`);
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && (k.includes(riderId) || k.includes('statement') || k.includes('ledger'))) {
            localStorage.removeItem(k);
          }
        }
      } catch {}

      // Delete docs and reset in Firestore
      try {
        await resetRiderAccountInFirestore(targetUid || '', riderId);
        if (targetUid) {
          await saveRiderToFirestore(targetUid, updatedRider, currentOwnerEmail);
        }
      } catch (err) {
        console.warn('Error resetting rider account in Firestore:', err);
      }

      try {
        await syncPublicRiderStatement(
          updatedRider,
          [],
          settlements,
          entries,
          userRateConfig.hubSignature || 'कूरियर डिलीवरी हब',
          userRateConfig.hubSignature,
          { isAccountReset: true }
        );
      } catch (err) {
        console.warn('Error syncing reset statement:', err);
      }

      setToastMessage({
        text: `${targetRider.name} का खाता सफलतापूर्वक रीसेट (₹0) कर दिया गया!`,
        type: 'success',
      });
    }, 'राइडर का पूरा खाता और बैलेंस रीसेट (₹0) करने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
  };

  // Toggle single entry status
  const handleToggleEntryStatus = async (entryId: string) => {
    const currentOwnerId = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    let toggledEntry: DeliveryEntry | null = null;
    const updated = entries.map((e) => {
      if (e.id === entryId) {
        const nextStatus = e.status === 'Paid' ? ('Unpaid' as const) : ('Paid' as const);
        toggledEntry = {
          ...e,
          status: nextStatus,
          paidAt: nextStatus === 'Paid' ? new Date().toISOString() : undefined,
          createdBy: e.createdBy || currentOwnerId,
          createdByEmail: e.createdByEmail || currentOwnerEmail,
          workspaceId: e.workspaceId || currentOwnerId,
          userId: e.userId || currentOwnerId,
        };
        return toggledEntry;
      }
      return e;
    });
    updateEntries(updated);
    if (toggledEntry) {
      syncRiderPublicLedgerInBackground((toggledEntry as DeliveryEntry).riderId, updated);
    }

    if (targetUid && toggledEntry) {
      setSyncStatus('syncing');
      try {
        await saveDeliveryToFirestore(targetUid, toggledEntry, currentOwnerEmail);
        setSyncStatus('synced');
      } catch (err) {
        console.error('Error toggling entry in Firestore', err);
      }
    }
  };

  // Listen to inspected user's data if active in admin inspection mode
  useEffect(() => {
    if (!inspectedUser) return;
    setSyncStatus('syncing');
    setIsAllCollectionsSynced(false);
    setIsServerCollectionsSynced(false);
    const unsubscribe = subscribeToUserData(
      inspectedUser.uid,
      {
        onRiders: (newRiders) => {
          const inspectedRiders = newRiders.filter((r) => isEntityOwnedByUser(r, inspectedUser.uid, inspectedUser.email));
          setRiders(inspectedRiders);
          setSyncStatus('synced');
        },
        onDeliveries: (newDeliveries) => {
          const inspectedDeliveries = newDeliveries.filter((d) => isEntityOwnedByUser(d, inspectedUser.uid, inspectedUser.email));
          setEntries(inspectedDeliveries);
          setSyncStatus('synced');
        },
        onSettlements: (newSettlements) => {
          const inspectedSettlements = newSettlements.filter((s) => isEntityOwnedByUser(s, inspectedUser.uid, inspectedUser.email));
          setSettlements(inspectedSettlements);
          setSyncStatus('synced');
        },
        onAllCollectionsSynced: (fromServer) => {
          setIsAllCollectionsSynced(true);
          if (fromServer) {
            setIsServerCollectionsSynced(true);
            setSyncStatus('synced');
          } else {
            setSyncStatus(
              typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced'
            );
          }
        },
        onError: (err) => {
          console.error('Inspected user sync error:', err);
          setSyncStatus('offline');
        },
      },
      inspectedUser.email
    );

    return () => unsubscribe();
  }, [inspectedUser]);

  // Strict Multi-Tenant Isolation for Main Dashboard & Operational Tabs:
  // On the main "Daily Entry" dropdown, "Riders" tab, "Reports" and "Settlement",
  // ONLY display data that belongs to the currently authenticated user (or currently inspected user in Admin mode).
  // Immediately hides and purges any riders or entries created by other external Gmail accounts!
  const dashboardRiders = useMemo(() => {
    if (!currentUser && !inspectedUser) {
      return riders.filter((r) => !r.isDeleted);
    }

    const currentOwnerId = inspectedUser ? inspectedUser.uid : currentUser!.uid;
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');

    return riders.filter((rider) => !rider.isDeleted && isEntityOwnedByUser(rider, currentOwnerId, currentOwnerEmail));
  }, [riders, currentUser, inspectedUser]);

  // Ensure entries on the main dashboard only belong to visible dashboard riders and user ownership
  const dashboardEntries = useMemo(() => {
    if (!currentUser && !inspectedUser) {
      return entries.filter((e) => !e.isDeleted);
    }
    const currentOwnerId = inspectedUser ? inspectedUser.uid : currentUser!.uid;
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const allowedRiderIds = new Set(dashboardRiders.map((r) => r.id));

    return entries.filter((e) => {
      if (e.isDeleted) return false;
      if (e.riderId && !allowedRiderIds.has(e.riderId)) {
        return false;
      }
      return isEntityOwnedByUser(e, currentOwnerId, currentOwnerEmail);
    });
  }, [entries, dashboardRiders, currentUser, inspectedUser]);

  // Ensure settlements on the main dashboard only belong to visible dashboard riders and user ownership
  const dashboardSettlements = useMemo(() => {
    if (!currentUser && !inspectedUser) {
      return settlements.filter((s) => !s.isDeleted);
    }
    const currentOwnerId = inspectedUser ? inspectedUser.uid : currentUser!.uid;
    const currentOwnerEmail = inspectedUser ? (inspectedUser.email || '') : (currentUser?.email || '');
    const allowedRiderIds = new Set(dashboardRiders.map((r) => r.id));

    return settlements.filter((s) => {
      if (s.isDeleted) return false;
      if (s.riderId && !allowedRiderIds.has(s.riderId)) {
        return false;
      }
      return isEntityOwnedByUser(s, currentOwnerId, currentOwnerEmail);
    });
  }, [settlements, dashboardRiders, currentUser, inspectedUser]);

  // Total count of deleted items in Recycle Bin (Zero Data Loss)
  const totalTrashCount = useMemo(() => {
    const delEnt = entries.filter((e) => Boolean(e.isDeleted)).length;
    const delRid = riders.filter((r) => Boolean(r.isDeleted)).length;
    let delAdv = 0;
    let delInc = 0;
    riders.forEach((r) => {
      (r.advances || []).forEach((a) => {
        if (a.isDeleted || a.status === 'DELETED' || a.status === 'RESET_ARCHIVED') delAdv++;
      });
      (r.incentives || []).forEach((i) => {
        if (i.isDeleted || i.status === 'DELETED' || i.status === 'RESET_ARCHIVED') delInc++;
      });
    });
    return delEnt + delRid + delAdv + delInc;
  }, [entries, riders]);

  // KabiTech Solution SMS — Admin Identity, Hub Riders Directory & Always-On Notification Hook
  const kabiHubId = (targetUid || '').trim();
  const kabiAdminDisplayName = isSuperAdminUser
    ? MASTER_ADMIN_NAME
    : (currentUser?.displayName || activeHubName || 'हब एडमिन').trim();

  useEffect(() => {
    try {
      if (kabiHubId && kabiHubId !== 'guest' && kabiHubId !== 'super_admin_hub') {
        localStorage.setItem('cp_active_admin_hub_id', kabiHubId);
        sessionStorage.setItem('cp_active_admin_hub_id', kabiHubId);
      } else {
        localStorage.removeItem('cp_active_admin_hub_id');
        sessionStorage.removeItem('cp_active_admin_hub_id');
      }
      // Persist sender identity so Auto SMS (kabiSmsBridge) uses Pawan Kabi + blue tick ONLY for Master Admin
      localStorage.setItem('cp_admin_sender_name', kabiAdminDisplayName);
      sessionStorage.setItem('cp_admin_sender_name', kabiAdminDisplayName);
      localStorage.setItem('cp_admin_sender_verified', isSuperAdminUser ? '1' : '0');
      sessionStorage.setItem('cp_admin_sender_verified', isSuperAdminUser ? '1' : '0');
    } catch {}
  }, [kabiHubId, kabiAdminDisplayName, isSuperAdminUser]);

  // Listen for Google Maps quota exceeded event
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const kabiAdminMe = useMemo<KabiParticipant | null>(() => {
    if (!kabiHubId || kabiHubId === 'guest') return null;
    return {
      id: ADMIN_PARTICIPANT_ID,
      name: kabiAdminDisplayName,
      phone: '',
      role: 'admin',
      isVerified: isSuperAdminUser,
    };
  }, [kabiHubId, kabiAdminDisplayName, isSuperAdminUser]);

  const kabiHubContacts = useMemo<KabiParticipant[]>(() => {
    const seen = new Set<string>();
    const list: KabiParticipant[] = [];
    for (const r of dashboardRiders || []) {
      if (!r || r.isDeleted) continue;
      const pid = getRiderChatParticipantId(r.phone, r.id);
      if (seen.has(pid)) continue;
      seen.add(pid);
      list.push({
        id: pid,
        name: (r.name || 'राइडर').trim(),
        phone: (r.phone || '').replace(/\D/g, '').slice(-10),
        role: 'rider',
        riderDocId: r.id,
      });
    }
    return list;
  }, [dashboardRiders]);

  const {
    hubChats: kabiHubChats,
    totalUnreadCount: kabiTotalUnread,
    incomingBanner: kabiIncomingBanner,
    dismissIncomingBanner: dismissKabiIncomingBanner,
  } = useKabiChatNotifications({
    hubId: kabiHubId === 'guest' ? '' : kabiHubId,
    me: kabiAdminMe,
    isKabiAppOpen: isKabiSmsOpen,
    activeChatId: kabiSmsActiveChatId,
  });

  // Live master fleet advances aggregated from dashboard riders - EXACT data source powering Advances Tab
  const advances = useMemo(() => {
    const list: RiderAdvanceEntry[] = [];
    (dashboardRiders || []).forEach((r) => {
      if (Array.isArray(r.advances) && r.advances.length > 0) {
        r.advances.forEach((adv) => {
          if (adv && !adv.isDeleted && (adv as any).status !== 'DELETED' && (adv as any).status !== 'RESET_ARCHIVED') {
            list.push({
              ...adv,
              riderId: adv.riderId || r.id,
              riderPhone: (adv as any).riderPhone || r.phone,
            });
          }
        });
      }
    });
    return list;
  }, [dashboardRiders]);

  const dashboardAdvances = advances;

  // 0.0s Instant Cold-Start Cache: Load last known financial totals immediately
  const initialCachedStats = useMemo(() => loadQuickStatsSummary(targetUid), [targetUid]);

  // Today stats for quick header badge
  const todayDate = getTodayDateString();
  const todayEntries = dashboardEntries.filter((e) => e.date === todayDate);
  const calculatedTodayParcels = todayEntries.reduce((sum, e) => sum + (e.parcels || 0), 0);
  const calculatedTodayEarnings = todayEntries.reduce((sum, e) => sum + (e.totalEarnings || 0), 0);
  const calculatedUnpaidCount = dashboardEntries.filter((e) => e.status === 'Unpaid').length;
  const calculatedTotalUnpaidAmount = useMemo(() => {
    return dashboardEntries
      .filter((e) => e.status === 'Unpaid')
      .reduce((sum, e) => sum + (e.totalEarnings || 0), 0);
  }, [dashboardEntries]);
  const calculatedTotalUnpaidParcels = useMemo(() => {
    return dashboardEntries
      .filter((e) => e.status === 'Unpaid')
      .reduce((sum, e) => sum + (Number(e.parcels) || 0), 0);
  }, [dashboardEntries]);
  const calculatedTotalAdvanceAmount = useMemo(() => {
    return dashboardRiders.reduce((sum, r) => {
      const adv = calculateActiveAdvanceTotal(r.advances, dashboardSettlements, r.id);
      const inc = calculateActiveIncentiveTotal(r.incentives, dashboardSettlements, r.id);
      return sum + Math.max(0, adv - inc);
    }, 0);
  }, [dashboardRiders, dashboardSettlements]);

  // Instant fallback: If dashboard data is still hydrating on launch, render last confirmed figures in 0ms!
  const totalUnpaidAmount = (dashboardEntries.length > 0)
    ? calculatedTotalUnpaidAmount 
    : (initialCachedStats?.totalUnpaidAmount || 0);
  const totalAdvanceAmount = (dashboardRiders.length > 0)
    ? calculatedTotalAdvanceAmount 
    : (initialCachedStats?.totalAdvanceAmount || 0);
  const todayParcels = (dashboardEntries.length > 0)
    ? calculatedTodayParcels 
    : (initialCachedStats?.todayParcels || 0);
  const todayEarnings = (dashboardEntries.length > 0)
    ? calculatedTodayEarnings 
    : (initialCachedStats?.todayEarnings || 0);
  const unpaidCount = (dashboardEntries.length > 0)
    ? calculatedUnpaidCount 
    : (initialCachedStats?.unpaidCount || 0);

  // Persist quick stats ONLY when cloud collections are server-verified or offline edits occur on a verified Atomic IDB snapshot
  useEffect(() => {
    const isCloudSession = Boolean(currentUser || inspectedUser);
    const isTrustworthyState =
      !isCloudSession ||
      isServerCollectionsSynced ||
      (Boolean(targetUid) && atomicIdbLoadedRef.current === targetUid && isAllCollectionsSynced);
    if (!isTrustworthyState) return;
    if (dashboardEntries.length > 0) {
      saveQuickStatsSummary({
        totalUnpaidAmount: calculatedTotalUnpaidAmount,
        totalUnpaidParcels: calculatedTotalUnpaidParcels,
        totalAdvanceAmount: calculatedTotalAdvanceAmount,
        todayEarnings: calculatedTodayEarnings,
        todayParcels: calculatedTodayParcels,
        unpaidCount: calculatedUnpaidCount,
        verifiedFromServer: !isCloudSession || isServerCollectionsSynced,
        lastUpdated: Date.now(),
      }, targetUid);
    }
  }, [
    calculatedTotalUnpaidAmount,
    calculatedTotalUnpaidParcels,
    calculatedTotalAdvanceAmount,
    calculatedTodayEarnings,
    calculatedTodayParcels,
    calculatedUnpaidCount,
    targetUid,
    dashboardEntries.length,
    isAllCollectionsSynced,
    isServerCollectionsSynced,
    currentUser,
    inspectedUser,
  ]);

  // Persist complete Atomic Workspace Snapshot to IndexedDB (200 MB Android APK / 20 MB Web App rolling cap)
  // Guarantees 100% accurate offline calculations and instant startup without 5MB localStorage truncation.
  useEffect(() => {
    if (inspectedUser) return;
    const isCloudSession = Boolean(currentUser);
    const activeUid = currentUser?.uid || 'guest';
    const isTrustworthySnapshot = isCloudSession
      ? isServerCollectionsSynced || (atomicIdbLoadedRef.current === activeUid && isAllCollectionsSynced)
      : isInitialized && !isDataLoading;
    if (!isTrustworthySnapshot) return;
    if (riders.length === 0 && entries.length === 0) return;

    const timer = setTimeout(() => {
      saveAtomicWorkspaceSnapshotToIDB(activeUid, {
        riders,
        deliveries: entries,
        settlements,
        totalUnpaidAmount: calculatedTotalUnpaidAmount,
        totalUnpaidParcels: calculatedTotalUnpaidParcels,
        totalAdvanceAmount: calculatedTotalAdvanceAmount,
        verifiedFromServer: !isCloudSession || isServerCollectionsSynced,
      });
    }, 350);

    return () => clearTimeout(timer);
  }, [
    riders,
    entries,
    settlements,
    calculatedTotalUnpaidAmount,
    calculatedTotalUnpaidParcels,
    calculatedTotalAdvanceAmount,
    currentUser,
    inspectedUser,
    isInitialized,
    isDataLoading,
    isAllCollectionsSynced,
    isServerCollectionsSynced,
  ]);

  if (!isInitialized) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-slate-400">
        <div className="flex items-center gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-blue-500" />
          <span>Loading Courier Manager...</span>
        </div>
      </div>
    );
  }

  // DEVICE SECURITY / BIOMETRIC APP LOCK GATE:
  // Handled as a fixed modal overlay inside main returns so unlocking never unmounts active views or resets dates/forms.

  // ENFORCE HARD PAYWALL GATE IN App.tsx (DO NOT ALLOW ACCESS TO DASHBOARD IF EXPIRED OR PENDING):
  // IF USER IS NOT SUPER ADMIN AND (isPendingApproval OR isExpired):
  // - DO NOT render Dashboard, Daily Delivery Entry, Riders, Reports, or Navigation Bar.
  // - RENDER ONLY the standalone <PaywallLockScreen />.
  if (currentUser && !isSuperAdminUser && (isPendingApproval || isExpired || isDeactivated || isPaywallLocked)) {
    return (
      <PaywallLockScreen
        currentUser={currentUser}
        userProfile={userProfile}
        userSubscription={userSubscription}
        masterQrCodeUrl={masterQrCodeUrl}
        onSignOut={() => auth.signOut()}
        onRefreshStatus={async () => {
          if (currentUser) {
            const res = await syncUserProfile(currentUser);
            const isNowPro = Boolean(res.isPro || res.subscription?.isPro || localStorage.getItem('isPro') === 'true');
            setUserProfile({
              status: isNowPro ? 'approved' : res.status,
              validUntil: res.validUntil,
              displayName: currentUser.displayName || undefined,
              name: currentUser.displayName || undefined,
              isPro: isNowPro,
            });
            if (res.subscription) {
              setUserSubscription(res.subscription);
            }
            if (isNowPro) {
              setIsPending(false);
              setIsDeactivated(false);
              setActiveTab('entry');
            }
          }
        }}
        onSubscriptionUpdated={(updated) => {
          setUserSubscription(updated);
          setUserProfile((prev) => ({
            ...(prev || {}),
            status: 'approved',
            validUntil: updated.validUntil,
            planExpiresAt: updated.validUntil,
            isPro: true,
            displayName: currentUser?.displayName || prev?.displayName,
            name: currentUser?.displayName || prev?.name,
          }));
          setIsPending(false);
          setIsDeactivated(false);
          setActiveTab('entry');
        }}
      />
    );
  }

  // Dedicated Viewport Mode: COD हिसाब-किताब Standalone Full-Screen Sub-App Takeover
  if (isCodStandaloneOpen && isCodAccessEnabled) {
    return (
      <CodStandaloneApp
        onExit={() => {
          setIsCodStandaloneOpen(false);
          try {
            const uid = inspectedUser ? inspectedUser.uid : (currentUser?.uid || 'guest');
            const latest = loadRidersFromStorage(uid);
            if (Array.isArray(latest) && latest.length > 0) {
              setRiders(latest);
            }
          } catch {}
        }}
        riders={dashboardRiders}
        userId={targetUid || 'guest'}
        isSuperAdmin={isSuperAdminUser}
        hubName={activeHubName}
      />
    );
  }

  // In-App Rider Entry Sub-App View: साथी ऐप (CodCompanionApp) with back button
  if (isCodCompanionOpen && isCodAccessEnabled) {
    return (
      <>
        <CodCompanionApp
          onBackToMainApp={() => setIsCodCompanionOpen(false)}
        />
        {isAppLocked && isNativeAndroid() && (
          <AppLockScreen
            currentUserEmail={currentUser?.email || undefined}
            onUnlock={() => {
              recordAppUnlock();
              setIsAppLocked(false);
            }}
            onSignOut={() => {
              try {
                sessionStorage.removeItem('cp_unlocked_this_session');
              } catch {}
              setIsAppLocked(false);
              auth.signOut();
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100 flex flex-col font-sans w-full overflow-x-hidden">
      {/* 0-SECOND & TIMEOUT DEVICE SECURITY / BIOMETRIC APP LOCK OVERLAY */}
      {/* Kept mounted as an overlay so unlocking NEVER unmounts the app tree, forms, modals, or dates */}
      {isAppLocked && isNativeAndroid() && (
        <AppLockScreen
          currentUserEmail={currentUser?.email || undefined}
          onUnlock={() => {
            recordAppUnlock();
            setIsAppLocked(false);
          }}
          onSignOut={() => {
            try {
              sessionStorage.removeItem('cp_unlocked_this_session');
            } catch {}
            setIsAppLocked(false);
            auth.signOut();
          }}
        />
      )}
      {/* Dedicated Full-Screen Standalone App Overlay: KabiTech Solution SMS (never unmounts main dashboard state) */}
      {isKabiSmsOpen && kabiHubId && kabiHubId !== 'guest' && kabiAdminMe && (
        <KabiTechSmsApp
          hubId={kabiHubId}
          hubName={activeHubName}
          me={kabiAdminMe}
          isHubAdmin={true}
          isMasterAdmin={isSuperAdminUser}
          hubContacts={kabiHubContacts}
          hubChats={kabiHubChats}
          initialChatId={kabiSmsInitialChatId}
          onActiveChatChange={setKabiSmsActiveChatId}
          onExit={() => {
            setIsKabiSmsOpen(false);
            setKabiSmsInitialChatId(null);
            setKabiSmsActiveChatId(null);
          }}
        />
      )}
      {/* Live Rider Location & Battery % Map (Google Maps Platform) */}
      {isLiveMapOpen && kabiHubId && kabiHubId !== 'guest' && (
        <RiderLiveMapModal
          open={isLiveMapOpen}
          hubId={kabiHubId}
          hubName={activeHubName}
          onClose={() => setIsLiveMapOpen(false)}
          onMessageRider={(_phone, participantId) => {
            setIsLiveMapOpen(false);
            if (participantId) {
              const directId = [ADMIN_PARTICIPANT_ID, participantId].sort().join('__');
              setKabiSmsInitialChatId(`dm__${directId}`);
            }
            setIsKabiSmsOpen(true);
          }}
        />
      )}
      {/* Google Maps Quota Notice (only when quota exceeded) */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2 text-xs text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-2">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            className="p-0.5 rounded hover:bg-amber-200/70 cursor-pointer"
            aria-label="बंद करें"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Floating Real-Time KabiTech Solution SMS Incoming Notification Banner */}
      <KabiSmsIncomingBanner
        banner={kabiIncomingBanner}
        onOpenChat={(chatId) => {
          dismissKabiIncomingBanner();
          setKabiSmsInitialChatId(chatId);
          setIsKabiSmsOpen(true);
        }}
        onDismiss={dismissKabiIncomingBanner}
      />
      {/* Admin Inspection Banner */}
      {inspectedUser && (
        <div 
          id="admin-inspection-banner" 
          className="bg-indigo-950 border-b border-indigo-700/80 px-4 py-2 flex items-center justify-between text-xs text-indigo-100 z-50 sticky top-0 shadow-lg"
        >
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-indigo-400 animate-pulse" />
            <span>
              <strong>Master Admin Inspection:</strong> Viewing workspace of <strong>{inspectedUser.displayName || inspectedUser.name || inspectedUser.email}</strong> ({inspectedUser.email})
            </span>
          </div>
          <button
            id="exit-inspection-btn"
            type="button"
            onClick={() => {
              setInspectedUser(null);
              if (currentUser) {
                const cachedR = loadRidersFromStorage(currentUser.uid);
                setRiders(cachedR);
                setEntries(loadDeliveriesFromStorage(cachedR, currentUser.uid));
                setSettlements(loadSettlementsFromStorage(currentUser.uid));
              }
            }}
            className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow transition active:scale-95 flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit Inspection</span>
          </button>
        </div>
      )}

      {/* Super-Powered Live Update Floating Banner - Restricted strictly to Master Admin */}
      {isLiveUpdateAvailable && (
        <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white px-4 py-2.5 text-xs font-semibold flex items-center justify-between shadow-xl sticky top-0 z-50 border-b border-emerald-400/40 animate-pulse">
          <div className="flex items-center gap-2.5">
            <span className="text-base">🚀</span>
            <div>
              <span className="font-extrabold tracking-wide">नया ऐप अपडेट उपलब्ध है!</span>
              <span className="hidden sm:inline text-emerald-100 ml-1.5">नवीनतम फीचर्स तुरंत सक्रिय करने के लिए क्लिक करें:</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsLiveUpdateAvailable(false);
                liveUpdateService.applyUpdate();
              }}
              className="px-3 py-1 bg-white hover:bg-emerald-50 text-slate-950 rounded-lg font-black text-xs shadow transition active:scale-95 cursor-pointer flex items-center gap-1"
            >
              <span>⚡ 1-क्लिक अपडेट (Apply)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                liveUpdateService.dismissUpdate();
                setIsLiveUpdateAvailable(false);
              }}
              className="p-1 text-emerald-200 hover:text-white rounded-md transition cursor-pointer"
              title="बाद में याद दिलाएं"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Subscription Alert & Renewal Banner - 3-day Expiry Alert */}
      <SubscriptionAlertBanner
        userSubscription={userSubscription}
        validUntil={userProfile?.validUntil || userSubscription?.validUntil}
        userId={currentUser?.uid}
        userEmail={currentUser?.email}
        isSuperAdmin={isSuperAdminUser}
        onOpenPayModal={() => setIsUserPaymentModalOpen(true)}
      />

      {/* Top Application Header with Native Mobile Status Bar & Safe Area Padding */}
      <header
        className="sticky top-0 z-40 bg-[#0f172a]/95 border-b border-slate-800 shadow-md backdrop-blur-md"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0.75rem))' }}
      >
        {/* Hidden File Input for JSON Backup Restore (Accessible by both mobile & desktop restore buttons) */}
        <input
          type="file"
          id="header-restore-file-input"
          ref={restoreFileInputRef}
          onChange={handleRestoreBackupFile}
          accept=".json,application/json"
          className="hidden"
        />

        {/* Primary Header Row: Clean, Ultra-Prominent Brand & Fast Access (Zero Mobile Overflow) */}
        <div className="max-w-6xl mx-auto px-2.5 sm:px-4 py-2 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          {/* Brand Logo & Name: Flexible on narrow phones so right controls are NEVER clipped */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-500 p-0.5 shadow-lg shadow-blue-900/30 flex items-center justify-center shrink-0">
              <img src="/admin-logo.svg" alt="Courier App Logo" className="w-7 h-7 sm:w-9 sm:h-9 rounded-[10px] object-contain" />
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                <span className="font-black text-sm sm:text-xl text-white tracking-tight leading-tight truncate">
                  Courier Payout Pro
                </span>
                <span className="px-1.5 py-0.2 rounded text-[9px] sm:text-[10px] font-extrabold bg-gradient-to-r from-blue-600 to-cyan-500 text-white tracking-wider shrink-0">
                  PRO
                </span>
              </div>
              <span className="text-[10px] sm:text-[11px] text-slate-400 font-medium leading-tight truncate">
                स्मार्ट डिलीवरी एवं पे-आउट लेजर
              </span>
            </div>
          </div>

          {/* Right Header Controls: Compact & 100% Visible on all phones */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* 3D KabiTech Solution SMS Standalone Launcher with Live Unread Count Badge */}
            {kabiAdminMe && (
              <KabiSmsLauncherButton
                unreadCount={kabiTotalUnread}
                variant="header-dark"
                onClick={() => {
                  dismissKabiIncomingBanner();
                  setKabiSmsInitialChatId(null);
                  setIsKabiSmsOpen(true);
                }}
              />
            )}

            {/* Slide-out Admin Tools Drawer Button (Exclusive to Master Admin / Owner) */}
            {isSuperAdminUser && (
              <button
                id="header-admin-tools-drawer-btn"
                type="button"
                onClick={() => setIsAdminToolsDrawerOpen(true)}
                className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl bg-indigo-600/15 hover:bg-indigo-600/25 text-indigo-300 hover:text-white border border-indigo-500/30 text-xs font-bold transition active:scale-95 cursor-pointer shadow-sm shrink-0"
                title="त्वरित एडमिन टूल्स (Quick Tools)"
              >
                <Wrench className="w-3.5 h-3.5 text-indigo-400" />
                <span className="hidden sm:inline">टूल्स</span>
              </button>
            )}

            {/* User Account & Cloud Sync Menu */}
            <UserAccountMenu
              user={currentUser}
              syncStatus={syncStatus}
              isProUser={isProUser}
              isVerifiedHub={isVerifiedHub}
              hubName={activeHubName}
              onOpenAuth={(mode) => {
                setAuthModalMode(mode || 'signin');
                setIsAuthModalOpen(true);
              }}
              onDownloadBackup={isAdmin ? handleDownloadBackup : undefined}
              onOpenSyncOldApp={isAdmin ? () => setIsSyncOldAppModalOpen(true) : undefined}
              onOpenSubscription={!isSuperAdminUser ? () => openSubscriptionModal('manual') : undefined}
              onEnableCloudBackup={() => openSubscriptionModal('cloud_backup')}
              onOpenLegalPolicies={() => handleOpenLegalPolicies('about')}
              onOpenProfileSettings={() => setIsProfileModalOpen(true)}
              onOpenChangeSecurityPin={() => setIsChangePinModalOpen(true)}
            />
          </div>
        </div>

        {/* Dedicated Hub Context Strip (Clear Hub Identity without cluttering Header) */}
        <div className="border-t border-slate-800/80 bg-slate-900/70 px-2.5 sm:px-4 py-1.5 backdrop-blur-sm">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
              <span className="font-bold text-white truncate">{activeHubName}</span>
              {isSubscribedHub && <VerifiedBadge size={13} className="shrink-0" />}
              <span className="text-slate-600 hidden sm:inline">•</span>
              <span className="text-slate-400 hidden sm:inline">₹{userRateConfig?.defaultBaseRate ?? 13} बेस रेट</span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 text-slate-400 text-[11px] flex-wrap min-w-0">
              <span className="hidden sm:inline">{dashboardRiders.length} राइडर्स</span>
              <span className="text-slate-600 hidden sm:inline">•</span>

              {/* Quick Operation Actions */}
              {kabiAdminMe && (
                <KabiSmsLauncherButton
                  unreadCount={kabiTotalUnread}
                  variant="strip-dark"
                  onClick={() => {
                    dismissKabiIncomingBanner();
                    setKabiSmsInitialChatId(null);
                    setIsKabiSmsOpen(true);
                  }}
                />
              )}

              {/* Live Rider Location & Battery % Map Launcher */}
              {kabiHubId && kabiHubId !== 'guest' && (
                <button
                  id="header-live-rider-map-btn"
                  type="button"
                  onClick={() => setIsLiveMapOpen(true)}
                  className="px-2 py-0.5 rounded-lg bg-sky-600/25 hover:bg-sky-500/35 text-sky-200 border border-sky-400/50 hover:border-sky-300 flex items-center gap-1 font-bold transition active:scale-95 cursor-pointer text-[11px] shadow-sm whitespace-nowrap"
                  title="सभी राइडर्स की लाइव लोकेशन और बैटरी % देखें"
                >
                  <MapPin className="w-3 h-3 text-sky-300 shrink-0" />
                  <span>लाइव मैप</span>
                </button>
              )}

              {/* Master Admin Exclusive: Instant 100% Lossless PDF Password Remover */}
              {isSuperAdminUser && (
                <button
                  id="header-pdf-unlock-btn"
                  type="button"
                  onClick={() => setIsPdfUnlockOpen(true)}
                  className="px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/50 hover:border-amber-400 flex items-center gap-1 font-bold transition active:scale-95 cursor-pointer text-[11px] shadow-sm"
                  title="PDF पासवर्ड हटाएँ (100% असली क्वालिटी • केवल एडमिन)"
                >
                  <LockOpen className="w-3 h-3 text-amber-300 shrink-0" />
                  <span>PDF अनलॉक</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsAttendanceOpen(true)}
                className="px-2 py-0.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700/80 hover:border-slate-500 flex items-center gap-1 font-semibold transition active:scale-95 cursor-pointer text-[11px]"
                title="दैनिक राइडर हाजिरी व बैग नंबर आवंटन"
              >
                <span>📋</span>
                <span>हाजिरी</span>
              </button>

              <button
                type="button"
                onClick={() => setIsProfitLossOpen(true)}
                className="px-2 py-0.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-300 border border-emerald-800/60 hover:border-emerald-600 flex items-center gap-1 font-semibold transition active:scale-95 cursor-pointer text-[11px]"
                title="दैनिक हब लाभ-हानि एवं खर्च हिसाब"
              >
                <span>📈</span>
                <span>P&L</span>
              </button>

              <button
                type="button"
                onClick={() => setIsCloudBackupsOpen(true)}
                className="px-2 py-0.5 rounded-lg bg-blue-950/70 hover:bg-blue-900/80 text-blue-300 border border-blue-800/60 hover:border-blue-600 flex items-center gap-1 font-semibold transition active:scale-95 cursor-pointer text-[11px]"
                title="स्वचालित क्लाउड बैकअप स्नैपशॉट्स"
              >
                <span>☁️</span>
                <span className="hidden sm:inline">बैकअप</span>
              </button>

              <button
                type="button"
                onClick={() => setIsTrashRecoveryOpen(true)}
                className={`px-2 py-0.5 rounded-lg border flex items-center gap-1 font-semibold transition active:scale-95 cursor-pointer text-[11px] ${
                  totalTrashCount > 0
                    ? 'bg-rose-950/80 border-rose-600/70 text-rose-300 hover:bg-rose-900'
                    : 'bg-slate-800/70 border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
                title="रीसायकल बिन एवं डाटा रिकवरी (0% डाटा हानि)"
              >
                <span>🗑️</span>
                <span>कचरा पेटी</span>
                {totalTrashCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-[10px] font-black text-white leading-none">
                    {totalTrashCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Live Server Connection Banner (instant PWA cold-start feedback) */}
        {connectionBanner && (
          <div
            id="live-connection-banner"
            className={`px-4 py-1.5 text-xs font-medium flex items-center justify-center gap-2 transition-all border-b ${
              connectionBanner.type === 'connecting'
                ? 'bg-blue-950/80 border-blue-800 text-blue-200'
                : connectionBanner.type === 'connected'
                ? 'bg-emerald-950/80 border-emerald-800 text-emerald-200'
                : 'bg-amber-950/80 border-amber-800 text-amber-200'
            }`}
          >
            {connectionBanner.type === 'connecting' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-400" />
            ) : connectionBanner.type === 'connected' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <CloudOff className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>{connectionBanner.text}</span>
          </div>
        )}

        {/* Global Toast Notification for Sync and Backup */}
        {toastMessage && (
          <div className="bg-slate-850 border-t border-emerald-500/30 px-4 py-2 text-xs flex items-center justify-between gap-2 shadow-lg">
            <div className="max-w-6xl mx-auto w-full flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-emerald-300 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{toastMessage.text}</span>
              </div>
              <button
                onClick={() => setToastMessage(null)}
                className="text-slate-400 hover:text-white p-0.5 rounded transition shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Cloud Sync prompt banner for logged-out / guest users */}
        {!currentUser && (
          <div className="bg-gradient-to-r from-blue-950/60 via-slate-900 to-indigo-950/50 border-t border-slate-800/80 px-4 py-2">
            <div className="max-w-6xl mx-auto flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-300">
                <Cloud className="w-4 h-4 text-blue-400 shrink-0" />
                <span className="text-[11px] sm:text-xs">
                  <strong className="text-white">Cloud Firestore:</strong> Sign in with Google or Email to auto-sync riders and payout records across all your phones and computers.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    setAuthModalMode('signin');
                    setIsAuthModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow transition active:scale-95"
                >
                  Sign In
                </button>
                <button
                  onClick={() => {
                    setAuthModalMode('signup');
                    setIsAuthModalOpen(true);
                  }}
                  className="hidden sm:inline px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-750 transition"
                >
                  Create Account
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Paid Subscription Renewal Banner, Alerts, and Expiry Lock */}
        {currentUser && (
          <SubscriptionAlertBanner
            userSubscription={userSubscription || undefined}
            userId={currentUser.uid}
            userEmail={currentUser.email}
            masterQrCodeUrl={masterQrCodeUrl}
            isSuperAdmin={isSuperAdminUser}
            onSubscriptionUpdated={(updated) => setUserSubscription(updated)}
            onOpenPayModal={() => setIsUserPaymentModalOpen(true)}
          />
        )}

        {/* Desktop / Tablet Navigation Tabs */}
        <div className="hidden sm:block border-t border-indigo-900/40 bg-indigo-950/30 backdrop-blur-md">
          <div className="max-w-6xl mx-auto px-4 flex space-x-1">
            {canAccessDailyEntry && (
              <button
                id="desktop-tab-entry"
                onClick={() => setActiveTab('entry')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'entry'
                    ? 'border-cyan-500 text-cyan-400 bg-cyan-500/10'
                    : 'border-transparent text-slate-400 hover:text-cyan-300'
                }`}
              >
                <PackagePlus className="w-4 h-4" />
                <span>Daily Delivery Entry</span>
              </button>
            )}

            {canAccessRiders && (
              <button
                id="desktop-tab-riders"
                onClick={() => setActiveTab('riders')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'riders'
                    ? 'border-indigo-500 text-indigo-400 bg-indigo-500/10'
                    : 'border-transparent text-slate-400 hover:text-indigo-300'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>Riders Directory ({dashboardRiders.length})</span>
              </button>
            )}

            {canAccessReports && (
              <button
                id="desktop-tab-reports"
                onClick={() => setActiveTab('reports')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'reports'
                    ? 'border-purple-500 text-purple-400 bg-purple-500/10'
                    : 'border-transparent text-slate-400 hover:text-purple-300'
                }`}
              >
                <BarChart3 className="w-4 h-4" />
                <span>Analytics & PDF Reports</span>
              </button>
            )}

            {canAccessReports && (
              <button
                id="desktop-tab-settlement"
                onClick={() => setActiveTab('settlement')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition relative ${
                  activeTab === 'settlement'
                    ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10'
                    : 'border-transparent text-slate-400 hover:text-emerald-300'
                }`}
              >
                <Receipt className="w-4 h-4" />
                <span>15-Day Settlement & WhatsApp Slip</span>
                {unpaidCount > 0 && (
                  <span className="ml-1 text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {unpaidCount}
                  </span>
                )}
              </button>
            )}

            {/* Festival Greetings Tab - Strictly Gated by Master Admin permission */}
            {canAccessFestivalGreetings && (
              <button
                id="desktop-tab-festivals"
                onClick={() => setActiveTab('festivals')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'festivals'
                    ? 'border-amber-500 text-amber-400 bg-amber-500/10'
                    : 'border-transparent text-slate-400 hover:text-amber-300'
                }`}
              >
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Festival Greetings</span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  त्योहार
                </span>
              </button>
            )}

            {/* Direct साथी ऐप (Rider Entry) Tab Button - Restricted strictly to Master Admin */}
            {isSuperAdminUser && (
              <button
                id="desktop-tab-companion"
                type="button"
                onClick={() => setIsCodCompanionOpen(true)}
                className="py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 border-transparent text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 transition cursor-pointer"
                title="📲 साथी ऐप (Rider Entry Companion)"
              >
                <Bike className="w-4 h-4 text-emerald-400" />
                <span>📲 साथी ऐप</span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Rider
                </span>
              </button>
            )}

            {/* Master Admin Dashboard Tab - Visible ONLY to Super Admin */}
            {isSuperAdminUser && (
              <button
                id="desktop-tab-admin"
                onClick={() => setActiveTab('admin')}
                className={`py-3 px-4 text-xs font-bold flex items-center gap-2 border-b-2 transition ml-auto ${
                  activeTab === 'admin'
                    ? 'border-rose-500 text-rose-400 bg-rose-500/10'
                    : 'border-transparent text-rose-400/80 hover:text-rose-300 hover:bg-rose-500/5'
                }`}
              >
                <Shield className="w-4 h-4 text-rose-400" />
                <span>Admin Dashboard</span>
                <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 tracking-wider">
                  MASTER
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 py-5 pb-24 sm:pb-12">
        {/* Hub Name Headline (Prominent & Multi-Color Gradient) */}
        <div className="mb-6 pb-4 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight bg-gradient-to-r from-blue-400 via-indigo-300 to-amber-300 bg-clip-text text-transparent drop-shadow">
                {activeHubName}
              </h2>
              {isSubscribedHub && (
                <VerifiedBadge className="inline-block flex-shrink-0" size={22} />
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-400 font-medium mt-1 flex items-center gap-1.5 flex-wrap">
              <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block shadow-sm shadow-emerald-400 animate-pulse"></span>
              <span>Authorized Dispatch & Payout Center</span>
              {isVerifiedHub && (
                <span className="ml-1 px-2 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[10px] font-bold">
                  Official Verified
                </span>
              )}
            </p>
          </div>
        </div>

        {isDataLoading ? (
          activeTab === 'entry' ? (
            <DailyEntrySkeleton />
          ) : activeTab === 'riders' ? (
            <RidersTabSkeleton />
          ) : activeTab === 'reports' ? (
            <AnalyticsReportsSkeleton />
          ) : activeTab === 'settlement' ? (
            <SettlementTabSkeleton />
          ) : (
            <DailyEntrySkeleton />
          )
        ) : (
          <>
            {activeTab === 'entry' && canAccessDailyEntry && (
              <DailyEntryTab
                key={`daily-entry-tab-${restoreRefreshKey}`}
                riders={dashboardRiders}
                entries={dashboardEntries}
                onAddEntry={handleAddEntry}
                onUpdateEntry={handleUpdateEntry}
                onDeleteEntry={handleDeleteEntry}
                onNavigateToRiders={() => setActiveTab('riders')}
                userRateConfig={userRateConfig}
                canAccessIncentives={canAccessIncentives}
                canAccessFestivalGreetings={canAccessFestivalGreetings}
              />
            )}

            {activeTab === 'riders' && canAccessRiders && (
              <RidersTab
                key={`riders-tab-${restoreRefreshKey}`}
                riders={dashboardRiders}
                entries={dashboardEntries}
                settlements={dashboardSettlements}
                onAddRider={handleAddRider}
                onUpdateRider={handleUpdateRider}
                onDeleteRider={handleDeleteRider}
                onReorderRiders={handleReorderRiders}
                onMarkEntriesPaid={handleMarkEntriesPaid}
                onToggleEntryStatus={handleToggleEntryStatus}
                onSaveAdvance={handleSaveRiderAdvance}
                onDeleteAdvance={handleDeleteRiderAdvance}
                onSaveIncentive={handleSaveRiderIncentive}
                onDeleteIncentive={handleDeleteRiderIncentive}
                onResetRiderAccount={handleResetRiderAccount}
                onViewLedger={handleViewLedger}
                canAccessFestivalGreetings={canAccessFestivalGreetings}
                hubSignature={userRateConfig?.hubSignature}
                isProUser={isProUser}
                onOpenSubscriptionModal={openSubscriptionModal}
                isSuperAdmin={isSuperAdminUser}
                userId={targetUid}
                hubName={activeHubName}
                onOpenCodPortal={() => setIsCodStandaloneOpen(true)}
                onOpenCodCompanion={() => setIsCodCompanionOpen(true)}
                canAccessCodCompanion={isCodAccessEnabled}
                isCodAccessEnabled={isCodAccessEnabled}
                hasCodPermission={hasCodPermission}
                canShowCodShareLink={canShowCodShareLink}
                codCompanies={userCodCompanies}
              />
            )}

            {activeTab === 'advance' && (
              <AdvancesTab
                key={`advances-tab-${restoreRefreshKey}`}
                riders={dashboardRiders}
                settlements={dashboardSettlements}
                onSaveAdvance={handleSaveRiderAdvance}
                onDeleteAdvance={handleDeleteRiderAdvance}
                onViewLedger={handleViewLedger}
                hubName={activeHubName}
                userId={targetUid}
              />
            )}

            {activeTab === 'incentive' && (
              <IncentivesTab
                key={`incentives-tab-${restoreRefreshKey}`}
                riders={dashboardRiders}
                onSaveIncentive={handleSaveRiderIncentive}
                onDeleteIncentive={handleDeleteRiderIncentive}
                onViewLedger={handleViewLedger}
                hubName={activeHubName}
                userId={targetUid}
              />
            )}

            {activeTab === 'reports' && canAccessReports && (
              <AnalyticsReportsTab
                riders={dashboardRiders}
                entries={dashboardEntries}
                onDownloadBackup={isAdmin ? handleDownloadBackup : undefined}
                onDownloadExcelBackup={isAdmin ? handleDownloadExcelMasterBackup : undefined}
                userRateConfig={userRateConfig}
                hubName={activeHubName}
                isVerifiedHub={isVerifiedHub}
              />
            )}

            {activeTab === 'settlement' && canAccessReports && (
              <SettlementTab
                riders={dashboardRiders}
                entries={dashboardEntries}
                settlements={dashboardSettlements}
                advances={advances}
                hubName={activeHubName}
                isVerifiedHub={isVerifiedHub}
                userRateConfig={userRateConfig}
                onMarkEntriesPaid={handleMarkEntriesPaid}
                onUndoSettlement={handleUndoSettlement}
                onUpdateRider={handleUpdateRider}
                onToggleEntryStatus={handleToggleEntryStatus}
                onNavigateToRiders={() => setActiveTab('riders')}
                onViewLedger={handleViewLedger}
              />
            )}

            {activeTab === 'festivals' && canAccessFestivalGreetings && (
              <div className="space-y-6">
                <FestivalBannerCard riders={dashboardRiders} hubSignature={userRateConfig?.hubSignature} />
                <div className="bg-slate-850 border border-slate-755 rounded-2xl p-6 shadow-xl text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center mx-auto text-2xl">
                    🪔
                  </div>
                  <h2 className="text-lg sm:text-xl font-black text-white">राष्ट्रीय व लोक पर्व शुभकामना केंद्र</h2>
                  <p className="text-xs sm:text-sm text-slate-300 max-w-xl mx-auto">
                    सभी पारंपरिक लोक पर्वों तथा राष्ट्रीय उत्सवों पर अपने कर्मठ कूरियर राइडर्स को एक क्लिक में व्यक्तिगत WhatsApp एवं SMS संदेश भेजें।
                  </p>
                  <div className="pt-2">
                    <button
                      type="button"
                      id="open-full-festival-modal-btn"
                      onClick={() => setIsFestivalModalOpen(true)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg active:scale-95 transition"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>सभी त्योहार व राइडर सूची खोलें (Send WhatsApp Greetings)</span>
                    </button>
                  </div>
                </div>
                {isFestivalModalOpen && (
                  <FestivalGreetingsModal
                    isOpen={isFestivalModalOpen}
                    onClose={() => setIsFestivalModalOpen(false)}
                    riders={dashboardRiders}
                    hubSignature={userRateConfig?.hubSignature}
                  />
                )}
              </div>
            )}

            {activeTab === 'admin' && isSuperAdminUser && (
              <AdminDashboardTab 
                currentAdminEmail={currentUser?.email} 
                onInspectUser={(userToInspect) => {
                  setInspectedUser(userToInspect);
                  setActiveTab('entry');
                  setToastMessage({
                    text: `Switched to workspace for ${userToInspect.displayName || userToInspect.name || userToInspect.email}.`,
                    type: 'info'
                  });
                }}
                inspectedUserId={inspectedUser?.uid}
                onOpenSyncOldApp={() => setIsSyncOldAppModalOpen(true)}
                hubName={activeHubName}
              />
            )}
          </>
        )}
      </main>

      {/* Fixed Public Compliance Footer across all views (Accessible on main page without login) */}
      <PublicComplianceFooter
        onOpenPolicy={handleOpenLegalPolicies}
        platformName="Courier Rider Payout"
        merchantName="Pawan Kabi"
        supportPhone="+91 9110913070"
        supportEmail="pawankabiseraikella@gmail.com"
        supportAddress="Saraikela, Jharkhand, India"
        operatingHours="Mon - Sat, 10:00 AM - 07:00 PM IST"
      />

      {/* Mobile-First App Bottom Navigation Bar - Permanent Vibrant Colors */}
      <nav
        id="mobile-bottom-nav"
        className="sm:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0b0f19]/95 backdrop-blur-2xl border-t border-slate-800 px-1.5 pt-1.5 pb-[max(env(safe-area-inset-bottom),10px)] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-1 max-w-lg mx-auto">
          {/* 1. Daily Entry: Always Sky Blue / Cyan */}
          {canAccessDailyEntry && (
            <button
              id="mobile-nav-entry"
              onClick={() => setActiveTab('entry')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 text-cyan-400 ${
                activeTab === 'entry'
                  ? 'bg-cyan-500/20 border border-cyan-400/50 shadow-md shadow-cyan-500/25 ring-1 ring-cyan-400/40 font-black'
                  : 'border border-transparent hover:bg-cyan-500/10 font-semibold'
              }`}
            >
              <PackagePlus className={`w-5 h-5 mb-0.5 text-cyan-400 transition-transform ${activeTab === 'entry' ? 'scale-110 drop-shadow-[0_0_8px_rgba(34,211,238,0.7)]' : 'drop-shadow-[0_0_3px_rgba(34,211,238,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-cyan-400 ${activeTab === 'entry' ? 'font-black' : 'font-semibold'}`}>Daily Entry</span>
            </button>
          )}

          {/* 2. Riders: Always Electric Blue / Indigo */}
          {canAccessRiders && (
            <button
              id="mobile-nav-riders"
              onClick={() => setActiveTab('riders')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 text-indigo-400 ${
                activeTab === 'riders'
                  ? 'bg-indigo-500/20 border border-indigo-400/50 shadow-md shadow-indigo-500/25 ring-1 ring-indigo-400/40 font-black'
                  : 'border border-transparent hover:bg-indigo-500/10 font-semibold'
              }`}
            >
              <Users className={`w-5 h-5 mb-0.5 text-indigo-400 transition-transform ${activeTab === 'riders' ? 'scale-110 drop-shadow-[0_0_8px_rgba(129,140,248,0.7)]' : 'drop-shadow-[0_0_3px_rgba(129,140,248,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-indigo-400 ${activeTab === 'riders' ? 'font-black' : 'font-semibold'}`}>Riders</span>
            </button>
          )}

          {/* 3. Reports: Always Purple / Violet */}
          {canAccessReports && (
            <button
              id="mobile-nav-reports"
              onClick={() => setActiveTab('reports')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 text-purple-400 ${
                activeTab === 'reports'
                  ? 'bg-purple-500/20 border border-purple-400/50 shadow-md shadow-purple-500/25 ring-1 ring-purple-400/40 font-black'
                  : 'border border-transparent hover:bg-purple-500/10 font-semibold'
              }`}
            >
              <BarChart3 className={`w-5 h-5 mb-0.5 text-purple-400 transition-transform ${activeTab === 'reports' ? 'scale-110 drop-shadow-[0_0_8px_rgba(192,132,252,0.7)]' : 'drop-shadow-[0_0_3px_rgba(192,132,252,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-purple-400 ${activeTab === 'reports' ? 'font-black' : 'font-semibold'}`}>Reports</span>
            </button>
          )}

          {/* 4. Settlement: Always Emerald Green with bright golden alert dot */}
          {canAccessReports && (
            <button
              id="mobile-nav-settlement"
              onClick={() => setActiveTab('settlement')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 relative text-emerald-400 ${
                activeTab === 'settlement'
                  ? 'bg-emerald-500/20 border border-emerald-400/50 shadow-md shadow-emerald-500/25 ring-1 ring-emerald-400/40 font-black'
                  : 'border border-transparent hover:bg-emerald-500/10 font-semibold'
              }`}
            >
              <Receipt className={`w-5 h-5 mb-0.5 text-emerald-400 transition-transform ${activeTab === 'settlement' ? 'scale-110 drop-shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'drop-shadow-[0_0_3px_rgba(52,211,153,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-emerald-400 ${activeTab === 'settlement' ? 'font-black' : 'font-semibold'}`}>Settlement</span>
              {unpaidCount > 0 && (
                <span className="absolute top-1 right-2 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950 shadow-md shadow-amber-400 animate-pulse" />
              )}
            </button>
          )}

          {/* 5. त्योहार: Always Warm Golden / Amber */}
          {canAccessFestivalGreetings && (
            <button
              id="mobile-nav-festivals"
              onClick={() => setActiveTab('festivals')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 text-amber-400 ${
                activeTab === 'festivals'
                  ? 'bg-amber-500/20 border border-amber-400/50 shadow-md shadow-amber-500/25 ring-1 ring-amber-400/40 font-black'
                  : 'border border-transparent hover:bg-amber-500/10 font-semibold'
              }`}
            >
              <Sparkles className={`w-5 h-5 mb-0.5 text-amber-400 transition-transform ${activeTab === 'festivals' ? 'scale-110 drop-shadow-[0_0_8px_rgba(251,191,36,0.7)]' : 'drop-shadow-[0_0_3px_rgba(251,191,36,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-amber-400 ${activeTab === 'festivals' ? 'font-black' : 'font-semibold'}`}>त्योहार</span>
            </button>
          )}

          {/* 6. Admin: Always Rose Gold / Crimson */}
          {isSuperAdminUser && (
            <button
              id="mobile-nav-admin"
              onClick={() => setActiveTab('admin')}
              className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-200 text-rose-400 ${
                activeTab === 'admin'
                  ? 'bg-rose-500/20 border border-rose-400/50 shadow-md shadow-rose-500/25 ring-1 ring-rose-400/40 font-black'
                  : 'border border-transparent hover:bg-rose-500/10 font-semibold'
              }`}
            >
              <Shield className={`w-5 h-5 mb-0.5 text-rose-400 transition-transform ${activeTab === 'admin' ? 'scale-110 drop-shadow-[0_0_8px_rgba(251,113,133,0.7)]' : 'drop-shadow-[0_0_3px_rgba(251,113,133,0.3)]'}`} />
              <span className={`text-[10px] leading-tight text-rose-400 ${activeTab === 'admin' ? 'font-black' : 'font-semibold'}`}>Admin</span>
            </button>
          )}
        </div>
      </nav>

      {/* Slide-out Admin Tools Drawer (Exclusive to Master Admin / Owner) */}
      <AdminToolsDrawer
        isOpen={isAdminToolsDrawerOpen}
        onClose={() => setIsAdminToolsDrawerOpen(false)}
        onDownloadBackup={handleDownloadBackup}
        onRestoreBackup={() => restoreFileInputRef.current?.click()}
        onOpenSyncOldApp={() => setIsSyncOldAppModalOpen(true)}
        onOpenSafetyShield={() => setIsSafetyShieldModalOpen(true)}
        onOpenLegalPolicies={() => handleOpenLegalPolicies('about')}
        onOpenShareLinks={() => setIsShareAppModalOpen(true)}
        onCheckLiveUpdate={handleManualCheckLiveUpdate}
        isCheckingUpdate={isCheckingUpdate}
        activeHubName={activeHubName}
        onOpenTrashRecovery={() => setIsTrashRecoveryOpen(true)}
        onOpenCloudBackups={() => setIsCloudBackupsOpen(true)}
        onOpenProfitLoss={() => setIsProfitLossOpen(true)}
        onOpenAttendance={() => setIsAttendanceOpen(true)}
        onOpenChangeSecurityPin={() => setIsChangePinModalOpen(true)}
        onOpenPdfUnlock={() => setIsPdfUnlockOpen(true)}
      />

      {/* Master Admin Exclusive: 100% Lossless Instant PDF Password Remover Modal */}
      {isSuperAdminUser && (
        <PdfUnlockModal
          isOpen={isPdfUnlockOpen}
          isSuperAdmin={isSuperAdminUser}
          onClose={() => setIsPdfUnlockOpen(false)}
        />
      )}

      {/* Zero Data Loss - Recycle Bin & 30-Day Auto-Purge Recovery Modal */}
      <TrashRecoveryModal
        isOpen={isTrashRecoveryOpen}
        onClose={() => setIsTrashRecoveryOpen(false)}
        riders={riders}
        entries={entries}
        onRestoreRider={handleRestoreRider}
        onRestoreEntry={handleRestoreEntry}
        onRestoreAdvance={handleRestoreAdvance}
        onRestoreIncentive={handleRestoreIncentive}
        onPermanentDeleteEntry={handlePermanentDeleteEntry}
        onPermanentDeleteRider={handlePermanentDeleteRider}
        onPermanentDeleteAdvance={handlePermanentDeleteAdvance}
        onPermanentDeleteIncentive={handlePermanentDeleteIncentive}
        onEmptyTrash={handleEmptyTrash}
      />

      {/* Automated Daily Cloud Snapshots Modal */}
      <CloudBackupsModal
        isOpen={isCloudBackupsOpen}
        onClose={() => setIsCloudBackupsOpen(false)}
        hubId={targetUid || 'guest'}
        riders={riders}
        entries={entries}
        settlements={settlements}
        settings={userRateConfig}
        onRestoreSnapshot={handleRestoreCloudSnapshot}
      />

      {/* Hub Net Profit & Loss Ledger Modal */}
      <HubProfitLossModal
        isOpen={isProfitLossOpen}
        onClose={() => setIsProfitLossOpen(false)}
        hubId={targetUid || 'guest'}
        entries={entries}
        defaultCompanyRate={userRateConfig.companyRatePerParcel || 18}
      />

      {/* Rider Daily Attendance & Bag Allocation Modal */}
      <RiderAttendanceModal
        isOpen={isAttendanceOpen}
        onClose={() => setIsAttendanceOpen(false)}
        hubId={targetUid || 'guest'}
        riders={riders}
      />

      {/* Master Security PIN Modal */}
      <SecurityPinModal
        isOpen={isSecurityPinOpen}
        onClose={() => {
          setIsSecurityPinOpen(false);
          setSecurityPinAction(null);
          if (securityPinCancelRef.current) {
            securityPinCancelRef.current();
          }
        }}
        onSuccess={() => {
          setIsSecurityPinOpen(false);
          const pendingAction = securityPinAction;
          setSecurityPinAction(null);
          if (pendingAction) {
            pendingAction();
          } else if (securityPinCancelRef.current) {
            securityPinCancelRef.current();
          }
        }}
        description={securityPinDescription}
        configuredPin={userRateConfig.masterSecurityPin || '8409'}
      />

      {/* Change Master Security PIN Modal */}
      <ChangeSecurityPinModal
        isOpen={isChangePinModalOpen}
        onClose={() => setIsChangePinModalOpen(false)}
        currentPin={userRateConfig.masterSecurityPin || '8409'}
        onSavePin={handleSaveSecurityPin}
      />

      {/* Firebase Authentication Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        initialMode={authModalMode}
      />

      {/* Sync from Old App URL Modal - Strictly for Master Admin */}
      {isAdmin && isSyncOldAppModalOpen && (
        <SyncOldAppModal
          isOpen={isSyncOldAppModalOpen}
          onClose={() => setIsSyncOldAppModalOpen(false)}
          onImportComplete={handleConfirmSyncOldApp}
          currentOwnerEmail={inspectedUser ? inspectedUser.email : (currentUser?.email || null)}
        />
      )}

      {/* Share App Link & Dynamic Portal Modal */}
      <ShareAppModal
        isOpen={isShareAppModalOpen}
        onClose={() => setIsShareAppModalOpen(false)}
        onToast={(text, type) => setToastMessage({ text, type: type || 'success' })}
      />

      {/* Regular User Subscription / Payment Slip Modal */}
      {!isSuperAdminUser && (
        <UserPaymentModal
          isOpen={isUserPaymentModalOpen}
          onClose={() => setIsUserPaymentModalOpen(false)}
          userSubscription={userSubscription}
          userId={currentUser?.uid || 'local_user'}
          userEmail={currentUser?.email || null}
          userName={currentUser?.displayName || userProfile?.name || 'Hub Manager'}
          userPhone={currentUser?.phoneNumber || ''}
          masterQrCodeUrl={masterQrCodeUrl}
          isSuperAdmin={isSuperAdminUser}
          reason={paymentModalReason}
          onSubscriptionUpdated={(updated) => {
            setUserSubscription(updated);
            if (updated.paymentStatus === 'active') {
              setIsPending(false);
              setIsDeactivated(false);
              safeLocalStorageSet('cp_current_is_pro', 'true', currentUser?.uid);
              if (currentUser) {
                setSyncStatus('syncing');
                migrateLocalStorageToFirestore(currentUser.uid)
                  .then(() => setSyncStatus('synced'))
                  .catch(console.error);
              }
            }
          }}
          onSuccessToast={(msg) => setToastMessage({ text: msg, type: 'success' })}
        />
      )}

      {/* Universal Legal & Compliance Policies Modal (PayU, Google Play & Regulatory compliance) */}
      <LegalPoliciesModal
        isOpen={isLegalPoliciesModalOpen}
        onClose={() => setIsLegalPoliciesModalOpen(false)}
        initialTab={legalPoliciesInitialTab}
        platformName="Courier Rider Payout"
        merchantName="Pawan Kabi"
        supportEmail="pawankabiseraikella@gmail.com"
        supportPhone="+91 9110913070"
        supportAddress="Saraikela, Jharkhand, India"
        operatingHours="Mon - Sat, 10:00 AM - 07:00 PM IST"
      />

      {/* Profile & Security Settings Modal */}
      <ProfileSettingsModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        user={currentUser}
        onOpenSubscription={() => openSubscriptionModal('manual')}
        hubName={activeHubName}
        isVerifiedHub={isVerifiedHub}
        onOpenChangeSecurityPin={() => setIsChangePinModalOpen(true)}
      />

      {/* In-App Hisab Kitab Statement / Ledger Screen Overlay with sticky top Close/Back button */}
      {viewingLedgerRiderId && (
        <div
          className="safe-fullscreen-root fixed inset-0 z-[60] overflow-y-auto bg-slate-950 animate-in fade-in print:static print:overflow-visible print:bg-white print:p-0 print:m-0 print:h-auto print:w-auto"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))' }}
        >
          <RiderLedgerStatement
            riderId={viewingLedgerRiderId}
            initialStatement={inAppLedgerInitialStatement}
            settlements={dashboardSettlements}
            advances={advances}
            externalAdvances={advances}
            onBackToApp={() => setViewingLedgerRiderId(null)}
            userId={targetUid}
            isAdmin={true}
            onEditAdvance={async (advId, updatedData) => {
              const rider = riders.find((r) => r.id === viewingLedgerRiderId);
              if (!rider) return;

              const cleanId = advId.replace(/^adv-/, '');
              const sourceList = rider.advances && rider.advances.length > 0
                ? [...rider.advances]
                : (inAppLedgerInitialStatement?.advances ? [...inAppLedgerInitialStatement.advances] : []);

              const matchIndex = sourceList.findIndex(
                (a) => a.id === cleanId || a.id === advId || `adv-${a.id}` === advId
              );

              let updatedAdv: RiderAdvanceEntry;
              let updatedAdvances: RiderAdvanceEntry[];

              if (matchIndex !== -1) {
                const existing = sourceList[matchIndex];
                updatedAdv = {
                  ...existing,
                  amount: updatedData.amount,
                  reason: updatedData.reason || existing.reason || 'सामान्य एडवांस',
                  date: updatedData.date || existing.date || getTodayDateString(),
                  updatedAt: new Date().toISOString(),
                };
                updatedAdvances = sourceList.map((a, idx) => (idx === matchIndex ? updatedAdv : a));
              } else {
                // If editing a synthetic or prior advance without existing individual doc
                const newId = cleanId && cleanId !== 'prior-settled-advance'
                  ? cleanId
                  : `adv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
                updatedAdv = {
                  id: newId,
                  riderId: rider.id,
                  amount: updatedData.amount,
                  reason: updatedData.reason || 'ओपनिंग एडवांस',
                  date: updatedData.date || getTodayDateString(),
                  runningBalance: updatedData.amount,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };
                updatedAdvances = [updatedAdv, ...sourceList];
              }

              const activeAdv = calculateActiveAdvanceTotal(updatedAdvances, settlements, rider.id);
              const activeInc = calculateActiveIncentiveTotal(rider.incentives, settlements, rider.id);
              const total = Math.max(0, activeAdv - activeInc);
              const updatedRider: Rider = { ...rider, totalAdvance: total, advances: updatedAdvances };
              await handleSaveRiderAdvance(updatedRider, updatedAdv);
            }}
            onDeleteAdvance={async (advId) => {
              const rider = riders.find((r) => r.id === viewingLedgerRiderId);
              if (!rider) return false;

              const cleanId = advId.replace(/^adv-/, '');
              const sourceList = rider.advances && rider.advances.length > 0
                ? rider.advances
                : (inAppLedgerInitialStatement?.advances || []);

              const nowIso = new Date().toISOString();
              const softDeletedList = sourceList.map((a) =>
                a.id === cleanId || a.id === advId || `adv-${a.id}` === advId
                  ? { ...a, isDeleted: true, deletedAt: nowIso, status: 'DELETED' }
                  : a
              );
              const activeAdv = cleanId === 'prior-settled-advance'
                ? 0
                : calculateActiveAdvanceTotal(softDeletedList, settlements, rider.id);
              const activeInc = calculateActiveIncentiveTotal(rider.incentives, settlements, rider.id);
              const total = Math.max(0, activeAdv - activeInc);
              const updated: Rider = { ...rider, totalAdvance: total, advances: softDeletedList };
              return executeWithPinResult(() => {
                performDeleteRiderAdvance(updated, cleanId);
              }, 'राइडर का एडवांस हटाने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
            }}
            onDeleteIncentive={async (incId) => {
              const cleanId = incId.replace(/^inc-/, '');
              return executeWithPinResult(() => {
                performDeleteRiderIncentive(viewingLedgerRiderId, cleanId);
              }, 'राइडर का इंसेंटिव हटाने के लिए 4-अंकों का मास्टर सुरक्षा पिन दर्ज करें:');
            }}
            onEditIncentive={async (incId, updatedData) => {
              const cleanId = incId.replace(/^inc-/, '');
              await handleSaveRiderIncentive(viewingLedgerRiderId, {
                id: cleanId,
                amount: updatedData.amount,
                reason: updatedData.reason,
                date: updatedData.date,
              });
            }}
            onResetAccount={async () => {
              await handleResetRiderAccount(viewingLedgerRiderId);
            }}
            onRecoverLedger={handleRecoverRiderLedgerHistory}
          />
        </div>
      )}

      {/* App-Wide Safety Shield & Financial Lock Audit Modal */}
      <SafetyShieldModal
        isOpen={isSafetyShieldModalOpen}
        onClose={() => setIsSafetyShieldModalOpen(false)}
        riders={riders}
        settlements={settlements}
        deliveries={entries}
        onRidersUpdated={(updated) => setRiders(updated)}
      />

      {/* Native Android Permission Prompt / Denied Guidance Modal */}
      {showPermissionPromptModal && (
        <div 
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setShowPermissionPromptModal(false)}
        >
          <div 
            className="w-full max-w-md bg-slate-900 border border-amber-500/40 rounded-2xl p-5 shadow-2xl space-y-4 text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center text-xl shrink-0">
                📲
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-base text-white">
                  SMS एवं कॉन्टैक्ट्स अनुमति आवश्यक है
                </h3>
                <p className="text-xs text-amber-300 font-semibold mt-0.5">
                  Permissions Required for Rider Billing & SMS Alerts
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              राइडर्स को दैनिक डिलीवरी पेआउट, एडवांस कटौती और इंसेंटिव के स्वचालित बैकग्राउंड SMS भेजने तथा फोनबुक से नए राइडर इंपोर्ट करने के लिए ऐप को <strong className="text-white">SMS</strong> और <strong className="text-white">Contacts</strong> की अनुमति चाहिए।
            </p>

            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px] text-slate-400 space-y-1.5">
              <div className="flex items-center gap-2 text-slate-200">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
                <span>स्वचालित बैकग्राउंड SMS (पे-आउट व एडवांस स्लिप)</span>
              </div>
              <div className="flex items-center gap-2 text-slate-200">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
                <span>फोनबुक से 1-क्लिक राइडर इंपोर्ट</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  await openNativeAppSettings();
                  setShowPermissionPromptModal(false);
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/20 transition active:scale-95 cursor-pointer flex items-center justify-center gap-2"
              >
                <span>⚙️ ऐप सेटिंग्स खोलें (Open Settings)</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await autoRequestStartupPermissions();
                  if (res.smsGranted) {
                    setShowPermissionPromptModal(false);
                  }
                }}
                className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 transition cursor-pointer"
              >
                दोबारा पूछें (Retry)
              </button>
            </div>
            <div className="text-center">
              <button
                type="button"
                onClick={() => setShowPermissionPromptModal(false)}
                className="text-[11px] text-slate-500 hover:text-slate-400 cursor-pointer"
              >
                बाद में (Skip for now)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Immediate Route Interception in App.tsx (Top-Level Check):
 * At the very top of App.tsx (before rendering any Header, Auth check, Daily Entry screen, or Navigation bars):
 * Check the current URL pathname and hash:
 * const hash = window.location.hash;
 * const path = window.location.pathname;
 * const isStatementRoute = hash.includes('/statement/') || path.includes('/statement/');
 * If isStatementRoute is true:
 * Extract the riderId parameter from the URL.
 * RETURN ONLY <PublicRiderLedger riderId={riderId}/>.
 * Do NOT render the main layout, do NOT render the Header (Courier Payout Pro), do NOT show Sign In / Sync, and do NOT show Daily Delivery Entry.
 */
export default function App() {
  const [, setUrlTick] = useState<number>(0);

  useEffect(() => {
    const handleUrlChange = () => {
      setUrlTick((t) => t + 1);
    };
    window.addEventListener('hashchange', handleUrlChange);
    window.addEventListener('popstate', handleUrlChange);
    return () => {
      window.removeEventListener('hashchange', handleUrlChange);
      window.removeEventListener('popstate', handleUrlChange);
    };
  }, []);

  const hash = typeof window !== 'undefined' ? (window.location.hash || '') : '';
  const search = typeof window !== 'undefined' ? (window.location.search || '') : '';
  const pathname = typeof window !== 'undefined' ? (window.location.pathname || '') : '';
  const href = typeof window !== 'undefined' ? (window.location.href || '') : '';

  // 1. If it's an SMS Statement Link (Rider Ledger):
  if (
    hash.includes('statement') || 
    search.includes('statement') || 
    search.includes('rider=') || 
    search.includes('riderId=') || 
    hash.includes('ledger') || 
    pathname.includes('/statement') || 
    pathname.includes('/ledger')
  ) {
    const riderId = parseRiderStatementRoute() || '';

    return (
      <>
        <div className="min-h-screen bg-slate-950 text-white">
          <StatementErrorBoundary>
            <RiderLedgerStatement riderId={riderId} settlements={loadSettlementsFromStorage()} isAdmin={false} />
          </StatementErrorBoundary>
        </div>
        <DownloadedPdfOverlay />
      </>
    );
  }

  // 2. Rider App / Flavor Separation:
  // If running in Rider App build (VITE_APP_TARGET=cod_companion/rider or rider flavor)
  // or explicitly navigating to companion rider portal:
  const isRiderFlavor = isRiderBuild();
  const isCompanionRequested = 
    hash === '#cod-entry' || 
    hash.startsWith('#cod-entry') || 
    hash.includes('rider') || 
    search.includes('app=cod-entry') || 
    search.includes('app=rider') ||
    pathname.includes('/cod-entry') ||
    pathname.includes('/rider');

  if (isRiderFlavor || isCompanionRequested) {
    return (
      <>
        <CodCompanionApp 
          onBackToMainApp={isRiderFlavor ? undefined : () => {
            try {
              window.location.hash = '';
              const url = new URL(window.location.href);
              url.searchParams.delete('app');
              url.searchParams.delete('cod');
              window.history.pushState({}, '', url.pathname.includes('/cod') ? '/' : url.toString());
            } catch {}
            setUrlTick((t) => t + 1);
          }}
        />
        <DownloadedPdfOverlay />
      </>
    );
  }

  // 3. Otherwise, render normal Admin App / Dashboard
  return (
    <>
      <MainCourierApp />
      <DownloadedPdfOverlay />
    </>
  );
}

