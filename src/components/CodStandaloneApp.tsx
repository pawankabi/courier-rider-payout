import React, { useState, useEffect, useMemo, useRef } from 'react';
import { openExternalLinkSafely } from '../utils/openExternalLink';
import { 
  ArrowLeft, 
  Table, 
  Lock, 
  Unlock, 
  ShieldCheck, 
  Users, 
  UserPlus,
  FileSpreadsheet, 
  Download, 
  Check, 
  AlertCircle, 
  Search, 
  Calendar, 
  Save, 
  Key, 
  Eye, 
  EyeOff, 
  RotateCcw, 
  CheckCircle2, 
  Clock, 
  ArrowRight, 
  Filter, 
  Sparkles, 
  IndianRupee, 
  Settings2, 
  Edit3, 
  AlertTriangle, 
  ChevronRight,
  LogOut,
  Smartphone,
  Sliders,
  Building,
  HelpCircle,
  X,
  Plus,
  Bike,
  ArrowRightCircle,
  Gift,
  Banknote,
  Trash2
} from 'lucide-react';
import { HisabKitabLabel } from './HisabKitabLabel';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { 
  Rider, 
  CodDailyEntry, 
  CodStaffUser, 
  CodAuditLog, 
  CodSettings, 
  CodStaffRole,
  RiderAdvanceEntry,
  RiderIncentiveEntry,
  CashDenomination,
  CashWithdrawalRecord
} from '../types';
import { CashDenominationModal } from './cod/CashDenominationModal';
import { DailyConsolidatedDenominationSummary } from './cod/DailyConsolidatedDenominationSummary';
import { 
  loadCodSettings, 
  saveCodSettings, 
  loadCodStaffUsers, 
  saveCodStaffUsers, 
  createNewStaffUser,
  loadCodDailyEntries, 
  saveCodDailyEntries, 
  loadCodAuditLogs, 
  recordCodAuditLog, 
  exportCodGridToCSV,
  subscribeToDailyCodSheet,
  fetchCodRiders,
  mergeCodEntriesNonDestructively,
  getCachedDailyCodSheetSync,
  buildDeterministicShortageAdvId,
  buildDeterministicSurplusIncId,
  enqueuePendingCodLedgerTransfer,
  getPendingCodLedgerTransfers,
  removePendingCodLedgerTransfer,
  withTransientAckTimeout,
  PendingCodLedgerTransfer,
  hasRealRecordedCodData,
  hasNonZeroCodFinancialData,
  isRiderEligibleForCod,
  removeEntryAndRiderFromCodSystem,
  deleteCodStaffMember,
  cleanupDeletedRiderInCodSystem
} from '../services/codService';
import { 
  isEntityOwnedByUser, 
  SUPER_ADMIN_EMAIL,
  writeAdvanceEntryToFirestore, 
  writeIncentiveEntryToFirestore, 
  saveRiderToFirestore, 
  syncPublicRiderStatement,
  isTransientNetworkError,
  formatProtectedLedgerError
} from '../services/firestoreSync';
import { 
  formatAdvanceSmsText, 
  formatIncentiveSmsText, 
  dispatchAutomatedSms 
} from '../services/smsService';
import { CodShortageModal } from './CodShortageModal';
import { purgeLegacyMockStorage, loadRidersFromStorage, saveRidersToStorage } from '../utils/storage';
import { getRiderAppUrl, getRiderStatementUrl } from '../utils/shareLink';
import { 
  formatINR, 
  formatDateDisplay, 
  getTodayDateString, 
  getDaysAgoDateString,
  isValidIndianPhone,
  cleanPhoneNumber
} from '../utils/formatters';

interface Props {
  onExit: () => void;
  riders: Rider[];
  userId: string;
  isSuperAdmin: boolean;
  hubName?: string;
}

export const CodStandaloneApp: React.FC<Props> = ({
  onExit,
  riders,
  userId,
  isSuperAdmin,
  hubName = 'कूरियर हब',
}) => {
  // Dedicated Bottom Navigation Tabs: 'grid' | 'access_control' | 'audit_logs' | 'settings'
  const [activeTab, setActiveTab] = useState<'grid' | 'access_control' | 'audit_logs' | 'settings'>('grid');

  // Purge any legacy cached keys in localStorage/sessionStorage related to mock riders on app init
  useEffect(() => {
    purgeLegacyMockStorage();
  }, []);

  // Sanitized riders array (all real riders belong exclusively to the signed-in hub)
  const cleanRiders = useMemo(() => {
    if (!riders || !Array.isArray(riders)) return [];
    return riders;
  }, [riders]);

  // Strict Multi-Tenant Rider Isolation & Strict Active Status Filter:
  // Inactive riders must NOT appear anywhere in the COD daily entry, selection pickers,
  // daily collection tables, or settlement sheets unless Admin marks them active.
  const activeTenantRiders = useMemo(() => {
    if (!cleanRiders || !Array.isArray(cleanRiders)) return [];
    const cleanUid = (userId || '').trim();
    return cleanRiders.filter((r) => {
      // 1. Strict Active & Non-Deleted Status Check
      if (!isRiderEligibleForCod(r)) return false;

      // 2. Hub / Workspace Ownership Check
      if (!cleanUid || cleanUid === 'guest') {
        return !r.createdBy || r.createdBy === 'guest' || r.workspaceId === 'guest';
      }
      const owner = (r.workspaceId || r.userId || r.hubId || r.ownerUid || r.createdBy || '').trim();
      if (owner) {
        return owner === cleanUid;
      }
      return isEntityOwnedByUser(r, cleanUid, isSuperAdmin ? SUPER_ADMIN_EMAIL : undefined);
    });
  }, [cleanRiders, userId, isSuperAdmin]);

  const filterCachedEntriesForActiveRiders = (entries: CodDailyEntry[], activeRidersList: Rider[]): CodDailyEntry[] => {
    const activeIds = new Set(activeRidersList.map((r) => r.id));
    const activePhones = new Set(
      activeRidersList.map((r) => (r.phone || '').replace(/\D/g, '').slice(-10)).filter(Boolean)
    );
    return entries.filter((e) => {
      if (!e || e.isDeleted || (e as any).status === 'deleted') return false;
      const cleanPhone = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
      const isActive = Boolean((e.riderId && activeIds.has(e.riderId)) || (cleanPhone && activePhones.has(cleanPhone)));
      return isActive || hasNonZeroCodFinancialData(e);
    });
  };

  // Selected Date for COD Grid (defaults to Today)
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString());

  // Unified 0-second Date Switcher with instant phone memory cache retrieval
  const handleDateChange = (newDate: string) => {
    if (!newDate) return;
    const cleanDate = newDate.trim();
    if (cleanDate === selectedDate) return;
    setSelectedDate(cleanDate);
    // Instant 0.0s retrieval from phone memory:
    const syncCached = getCachedDailyCodSheetSync(cleanDate, userId);
    setSheetWithdrawals(syncCached?.cashWithdrawals);
    if (syncCached && syncCached.entries && syncCached.entries.length > 0) {
      setGridEntries(filterCachedEntriesForActiveRiders(syncCached.entries, activeTenantRidersRef.current));
    } else {
      setGridEntries([]);
    }
  };

  // Settings state (Company names, feature flag, lock rules)
  const [settings, setSettings] = useState<CodSettings>({
    isEnabled: false,
    company1Name: 'Valmo COD',
    company2Name: 'Xpressbees COD',
    defaultLockTime: '23:00',
    updatedAt: new Date().toISOString(),
  });

  // Staff & Rider PIN Users
  const [staffUsers, setStaffUsers] = useState<CodStaffUser[]>([]);

  // Daily Grid Entries & Cloud-Synced Vault Withdrawals
  const [gridEntries, setGridEntries] = useState<CodDailyEntry[]>([]);
  const [sheetWithdrawals, setSheetWithdrawals] = useState<CashWithdrawalRecord[] | undefined>(undefined);

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<CodAuditLog[]>([]);

  // Loading & Sync states
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const syncingKeysRef = useRef<Set<string>>(new Set());
  const isFlushingRef = useRef<boolean>(false);
  const [pendingTransfers, setPendingTransfers] = useState<PendingCodLedgerTransfer[]>(() =>
    getPendingCodLedgerTransfers(userId)
  );
  const [inFlightTransferKeys, setInFlightTransferKeys] = useState<Record<string, boolean>>({});
  const sessionRidersRef = useRef<Record<string, Rider>>({});
  const activeTenantRidersRef = useRef<Rider[]>(activeTenantRiders);
  activeTenantRidersRef.current = activeTenantRiders;

  const markTransferInFlight = (flightKey: string, active: boolean) => {
    setInFlightTransferKeys((prev) => {
      if (active) {
        if (prev[flightKey]) return prev;
        return { ...prev, [flightKey]: true };
      }
      if (!prev[flightKey]) return prev;
      const next = { ...prev };
      delete next[flightKey];
      return next;
    });
  };

  const isTransferInQueueOrFlight = (
    row: CodDailyEntry,
    field: string,
    kind: 'advance' | 'incentive',
    dateStr = selectedDate
  ): boolean => {
    const cleanPhone = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
    const flightKey = `${dateStr}_${row.riderId}_${field}_${kind}`;
    if (inFlightTransferKeys[flightKey]) return true;
    const matchedRider = resolveTargetRider(row.riderId, row.riderPhone);
    const effectiveId = matchedRider?.id || row.riderId;
    if (inFlightTransferKeys[`${dateStr}_${effectiveId}_${field}_${kind}`]) return true;
    return pendingTransfers.some((t) => {
      if (t.date !== dateStr || t.field !== field || t.kind !== kind) return false;
      if (t.riderId === row.riderId || t.riderId === effectiveId) return true;
      const tPhone = (t.riderPhone || '').replace(/\D/g, '').slice(-10);
      return Boolean(cleanPhone && tPhone && cleanPhone === tPhone);
    });
  };

  const resolveTargetRider = (riderId: string, riderPhone?: string): Rider | undefined => {
    if (sessionRidersRef.current[riderId]) return sessionRidersRef.current[riderId];
    const cleanPhone = (riderPhone || '').replace(/\D/g, '').slice(-10);
    const fromActive = activeTenantRiders.find(
      (r) => r.id === riderId || (cleanPhone && (r.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)
    );
    if (fromActive) return fromActive;
    const stored = loadRidersFromStorage(userId).filter(isRiderEligibleForCod);
    return stored.find(
      (r) => r.id === riderId || (cleanPhone && (r.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)
    );
  };

  const persistUpdatedRiderLocalOnly = (updatedRider: Rider) => {
    sessionRidersRef.current[updatedRider.id] = updatedRider;
    try {
      const currentList = loadRidersFromStorage(userId);
      const exists = currentList.some((r) => r.id === updatedRider.id);
      const nextList = exists
        ? currentList.map((r) => (r.id === updatedRider.id ? updatedRider : r))
        : [...currentList, updatedRider];
      saveRidersToStorage(nextList, userId);
      window.dispatchEvent(new CustomEvent('courier-payout:riders-updated', { detail: { userId, rider: updatedRider } }));
    } catch {}
  };

  const persistUpdatedRiderResilient = async (updatedRider: Rider) => {
    persistUpdatedRiderLocalOnly(updatedRider);
    if (userId && userId !== 'guest') {
      try {
        await saveRiderToFirestore(userId, updatedRider);
      } catch (e) {
        console.warn('Non-fatal rider profile Firestore sync notice:', e);
      }
      try {
        await syncPublicRiderStatement(updatedRider, updatedRider.advances || []);
      } catch (e) {
        console.warn('Notice syncing public statement:', e);
      }
    }
  };

  // Active Session / Persona (Default is Hub Incharge / Owner for Super Admin / Hub Manager)
  const [activeUser, setActiveUser] = useState<{
    id: string;
    name: string;
    role: CodStaffRole | 'owner';
    riderId?: string;
  }>({
    id: 'owner',
    name: 'Hub Incharge (Owner)',
    role: 'hub_incharge',
  });

  // 1. View-First Grid State: Editing Row ID
  const [editingRiderId, setEditingRiderId] = useState<string | null>(null);
  const [editRowForm, setEditRowForm] = useState<{
    company1Amount: number;
    company2Amount: number;
    cashDeposit: number;
    onlineDeposit: number;
    cashDenomination?: CashDenomination | null;
    notes: string;
  } | null>(null);
  const [denomModalRider, setDenomModalRider] = useState<{ rider: CodDailyEntry; denom: CashDenomination | null } | null>(null);
  const [auditDenomRider, setAuditDenomRider] = useState<CodDailyEntry | null>(null);

  // 3. Automated Date Lock & Historical Read-Only Safeguard
  const [ownerTemporaryUnlock, setOwnerTemporaryUnlock] = useState<boolean>(false);

  // 4. Add Staff Modal State
  const [isAddStaffModalOpen, setIsAddStaffModalOpen] = useState<boolean>(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<'supervisor' | 'team_leader' | 'hub_incharge'>('supervisor');
  const [newStaffPin, setNewStaffPin] = useState('');
  const [newStaffCanVerifyCod, setNewStaffCanVerifyCod] = useState(true);
  const [newStaffCanVerifyCash, setNewStaffCanVerifyCash] = useState(true);
  const [newStaffCanVerifyOnline, setNewStaffCanVerifyOnline] = useState(true);
  const [newStaffCanEditEntries, setNewStaffCanEditEntries] = useState(false);
  const [newStaffError, setNewStaffError] = useState('');

  // Shortage Marking Modal State
  const [shortageModal, setShortageModal] = useState<{
    isOpen: boolean;
    riderId: string;
    riderName: string;
    field: 'company1' | 'company2' | 'cash' | 'online';
    fieldLabel: string;
    reportedAmount: number;
    actualReceived: number;
    shortageAmount: number;
    notes: string;
  } | null>(null);

  // PIN Login / Persona Switcher Modal
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [inputPin, setInputPin] = useState('');
  const [pinError, setPinError] = useState('');

  // Settings form temp state
  const [tempCompany1, setTempCompany1] = useState('');
  const [tempCompany2, setTempCompany2] = useState('');
  const [tempLockTime, setTempLockTime] = useState('23:00');
  const [tempHubUpiId, setTempHubUpiId] = useState('');

  // Grid search & filter
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'balanced' | 'submitted' | 'verified'>('all');

  // PIN visibility toggle in Access Control
  const [revealedPins, setRevealedPins] = useState<Record<string, boolean>>({});

  // In-app delete confirmation modal state for unlisted COD rows & Staff/Rider PINs
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<
    | { kind: 'cod_row'; row: CodDailyEntry; isUnlisted: boolean }
    | { kind: 'staff'; staff: CodStaffUser }
    | null
  >(null);
  const [isRemovingTarget, setIsRemovingTarget] = useState<boolean>(false);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleConfirmDeleteTarget = async () => {
    if (!confirmDeleteTarget || isRemovingTarget) return;
    setIsRemovingTarget(true);
    try {
      if (confirmDeleteTarget.kind === 'cod_row') {
        const { row, isUnlisted } = confirmDeleteTarget;
        await removeEntryAndRiderFromCodSystem(userId, row, selectedDate, {
          purgeRiderRecordAlso: isUnlisted,
        });
        setGridEntries((prev) =>
          prev.filter((e) => {
            if (e.riderId === row.riderId) return false;
            const ep = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
            const rp = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
            return !(rp && ep && rp === ep);
          })
        );
        if (isUnlisted) {
          const rp = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
          setStaffUsers((prev) =>
            prev.filter((s) => {
              if (s.riderId === row.riderId || s.id === row.riderId) return false;
              const sp = (s.phone || '').replace(/\D/g, '').slice(-10);
              return !(rp && sp && rp === sp);
            })
          );
        }
        showToast(
          isUnlisted
            ? `🗑️ "${row.riderName}" की एंट्री और पुराना रिकॉर्ड सिस्टम से हमेशा के लिए हटा दिया गया!`
            : `🗑️ "${row.riderName}" की ${formatDateDisplay(selectedDate)} की एंट्री शीट से हटा दी गई!`,
          'success'
        );
      } else {
        const { staff } = confirmDeleteTarget;
        await deleteCodStaffMember(userId, staff);
        if (staff.role === 'rider') {
          const cleanPhone = (staff.phone || '').replace(/\D/g, '').slice(-10);
          await cleanupDeletedRiderInCodSystem(userId, staff.riderId || staff.id, cleanPhone, { permanent: false, riderName: staff.name });
        }
        setStaffUsers((prev) => prev.filter((s) => s.id !== staff.id));
        showToast(`🗑️ "${staff.name}" का PIN और एक्सेस रिकॉर्ड हटा दिया गया!`, 'success');
      }
      setConfirmDeleteTarget(null);
    } catch (err) {
      console.error('Delete target error:', err);
      showToast('हटाने में त्रुटि हुई, कृपया पुनः प्रयास करें।', 'error');
    } finally {
      setIsRemovingTarget(false);
    }
  };

  // 1. Initial Load of Settings, Staff, and Active Date Grid (does NOT re-run on rider ledger updates)
  useEffect(() => {
    let mounted = true;
    const initialize = async () => {
      setIsLoading(true);
      try {
        const ridersSnapshot = activeTenantRidersRef.current;
        const [loadedSettings, loadedStaff, loadedLogs] = await Promise.all([
          loadCodSettings(userId),
          loadCodStaffUsers(userId, ridersSnapshot),
          loadCodAuditLogs(userId),
        ]);

        if (mounted) {
          setSettings(loadedSettings);
          setTempCompany1(loadedSettings.company1Name);
          setTempCompany2(loadedSettings.company2Name);
          setTempLockTime(loadedSettings.defaultLockTime || '23:00');
          setTempHubUpiId(loadedSettings.hubUpiId || '');
          setStaffUsers(loadedStaff);
          setAuditLogs(loadedLogs);
        }

        // Load Grid for Selected Date strictly with active tenant riders
        const entries = await loadCodDailyEntries(userId, selectedDate, activeTenantRidersRef.current);
        if (mounted) {
          setGridEntries(entries);
        }
      } catch (err) {
        console.error('Error initializing COD module:', err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    initialize();
    return () => {
      mounted = false;
    };
  }, [userId]);

  // Smooth non-destructive reconciliation when tenant riders metadata changes without interrupting listeners
  useEffect(() => {
    if (!activeTenantRiders || activeTenantRiders.length === 0) return;
    setGridEntries((prev) => {
      if (!prev || prev.length === 0) return prev;
      const byId = new Map(activeTenantRiders.map((r) => [r.id, r]));
      const byPhone = new Map<string, Rider>();
      activeTenantRiders.forEach((r) => {
        const cp = (r.phone || '').replace(/\D/g, '').slice(-10);
        if (cp) byPhone.set(cp, r);
      });
      let changed = false;
      const kept = prev.filter((e) => {
        if (!e || e.isDeleted || (e as any).status === 'deleted') {
          changed = true;
          return false;
        }
        const ep = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
        const isActive = Boolean((e.riderId && byId.has(e.riderId)) || (ep && byPhone.has(ep)));
        if (isActive || hasNonZeroCodFinancialData(e)) return true;
        changed = true;
        return false;
      });

      const presentIds = new Set(kept.map((e) => e.riderId));
      const presentPhones = new Set(
        kept.map((e) => (e.riderPhone || '').replace(/\D/g, '').slice(-10)).filter(Boolean)
      );
      const updated = kept.map((e) => {
        const ep = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
        const matched = byId.get(e.riderId) || (ep ? byPhone.get(ep) : undefined);
        if (matched && (e.riderName !== matched.name || e.riderPhone !== matched.phone)) {
          changed = true;
          return { ...e, riderName: matched.name, riderPhone: matched.phone };
        }
        return e;
      });
      activeTenantRiders.forEach((r) => {
        const rp = (r.phone || '').replace(/\D/g, '').slice(-10);
        if (!presentIds.has(r.id) && (!rp || !presentPhones.has(rp))) {
          changed = true;
          updated.push({
            id: `cod_${selectedDate}_${r.id}`,
            date: selectedDate,
            riderId: r.id,
            riderName: r.name,
            riderPhone: r.phone,
            company1Amount: 0,
            company2Amount: 0,
            totalCod: 0,
            cashDeposit: 0,
            onlineDeposit: 0,
            totalDeposit: 0,
            balance: 0,
            status: 'draft',
            updatedAt: new Date().toISOString(),
          });
        }
      });
      return changed ? updated : prev;
    });
  }, [activeTenantRiders, selectedDate]);

  // Keep Staff & Rider PINs list reactive with latest activeTenantRiders (handles async hydration & rider deletions)
  useEffect(() => {
    let cancelled = false;
    loadCodStaffUsers(userId, activeTenantRiders)
      .then((syncedStaff) => {
        if (!cancelled) setStaffUsers(syncedStaff);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTenantRiders, userId]);

  // Reactive sync with background pending transfer queue across components/tabs
  useEffect(() => {
    const refreshPending = () => {
      setPendingTransfers(getPendingCodLedgerTransfers(userId));
    };
    refreshPending();
    window.addEventListener('courier-payout:cod-queue-changed', refreshPending as EventListener);
    return () => window.removeEventListener('courier-payout:cod-queue-changed', refreshPending as EventListener);
  }, [userId]);

  // Auto-flush queued Shortage/Surplus transfers on mount, date change, reconnect, focus, and 10s heartbeat
  useEffect(() => {
    const flushPendingQueue = async () => {
      if (isFlushingRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const pending = getPendingCodLedgerTransfers(userId);
      if (pending.length === 0) return;

      isFlushingRef.current = true;
      try {
        for (const item of pending) {
          try {
            if (item.kind === 'advance') {
              await withTransientAckTimeout(
                writeAdvanceEntryToFirestore(userId, {
                  id: item.deterministicId,
                  riderId: item.riderId,
                  riderName: item.riderName,
                  riderPhone: item.riderPhone,
                  amount: item.amount,
                  remainingAmount: item.amount,
                  date: item.date,
                  reason: item.reason,
                  isSettled: false,
                  status: 'PENDING',
                }),
                7000
              );
            } else {
              await withTransientAckTimeout(
                writeIncentiveEntryToFirestore(userId, {
                  id: item.deterministicId,
                  riderId: item.riderId,
                  riderName: item.riderName,
                  riderPhone: item.riderPhone,
                  amount: item.amount,
                  date: item.date,
                  reason: item.reason,
                  source: 'surplus',
                  createdBy: item.createdBy,
                }),
                7000
              );
            }

            // Mark sync lock ONLY AFTER Firestore ledger write succeeded
            const cleanItemPhone = (item.riderPhone || '').replace(/\D/g, '').slice(-10);
            const matchesRow = (e: CodDailyEntry) => {
              if (e.riderId === item.riderId) return true;
              const rowPhone = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
              return Boolean(cleanItemPhone && rowPhone && cleanItemPhone === rowPhone);
            };

            const cachedSheet = getCachedDailyCodSheetSync(item.date, userId);
            if (cachedSheet && Array.isArray(cachedSheet.entries)) {
              const patchedEntries = cachedSheet.entries.map((e) =>
                matchesRow(e)
                  ? {
                      ...e,
                      [item.syncProp]: true,
                      [item.idProp]: item.deterministicId,
                      updatedAt: new Date().toISOString(),
                    }
                  : e
              );
              await saveCodDailyEntries(userId, item.date, patchedEntries);
            }

            if (item.date === selectedDate) {
              setGridEntries((prev) => {
                const updated = prev.map((e) =>
                  matchesRow(e)
                    ? {
                        ...e,
                        [item.syncProp]: true,
                        [item.idProp]: item.deterministicId,
                        updatedAt: new Date().toISOString(),
                      }
                    : e
                );
                void saveCodDailyEntries(userId, selectedDate, updated);
                return updated;
              });
            }

            const targetRider = resolveTargetRider(item.riderId, item.riderPhone);
            if (targetRider) {
              if (item.kind === 'advance') {
                const prevAdv = Number(targetRider.totalAdvance) || 0;
                const exists = Boolean(targetRider.advances?.some((a) => a.id === item.deterministicId));
                const nextTotal = exists ? prevAdv : prevAdv + item.amount;
                const advItem: RiderAdvanceEntry = {
                  id: item.deterministicId,
                  riderId: targetRider.id,
                  riderName: targetRider.name,
                  riderPhone: targetRider.phone,
                  amount: item.amount,
                  remainingAmount: item.amount,
                  date: item.date,
                  reason: item.reason,
                  runningBalance: nextTotal,
                  isSettled: false,
                  isDeducted: false,
                  status: 'PENDING',
                  createdAt: item.createdAt || new Date().toISOString(),
                  createdBy: item.createdBy || 'Hub Staff',
                };
                const filteredAdvs = (targetRider.advances || []).filter((a) => a.id !== item.deterministicId);
                void persistUpdatedRiderResilient({
                  ...targetRider,
                  totalAdvance: nextTotal,
                  advances: [advItem, ...filteredAdvs],
                });
              } else {
                const prevInc = Number(targetRider.totalIncentive) || 0;
                const exists = Boolean(targetRider.incentives?.some((i) => i.id === item.deterministicId));
                const nextTotal = exists ? prevInc : prevInc + item.amount;
                const incItem: RiderIncentiveEntry = {
                  id: item.deterministicId,
                  riderId: targetRider.id,
                  riderName: targetRider.name,
                  riderPhone: targetRider.phone,
                  amount: item.amount,
                  date: item.date,
                  reason: item.reason,
                  source: 'surplus',
                  createdAt: item.createdAt || new Date().toISOString(),
                  createdBy: item.createdBy || 'Hub Staff',
                };
                const filteredIncs = (targetRider.incentives || []).filter((i) => i.id !== item.deterministicId);
                void persistUpdatedRiderResilient({
                  ...targetRider,
                  totalIncentive: nextTotal,
                  incentives: [incItem, ...filteredIncs],
                });
              }
            }

            removePendingCodLedgerTransfer(userId, item.deterministicId);
          } catch (err: any) {
            if (!isTransientNetworkError(err)) {
              console.error('Standalone queued ledger transfer failed permanently:', err);
              removePendingCodLedgerTransfer(userId, item.deterministicId);
            } else {
              console.warn('Standalone queued ledger transfer retry deferred:', err);
            }
          }
        }
      } finally {
        isFlushingRef.current = false;
      }
    };

    void flushPendingQueue();
    const handleOnlineOrFocus = () => {
      void flushPendingQueue();
    };
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void flushPendingQueue();
      }
    };
    const retryInterval = setInterval(() => {
      if (getPendingCodLedgerTransfers(userId).length > 0) {
        void flushPendingQueue();
      }
    }, 10000);

    window.addEventListener('online', handleOnlineOrFocus);
    window.addEventListener('focus', handleOnlineOrFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(retryInterval);
      window.removeEventListener('online', handleOnlineOrFocus);
      window.removeEventListener('focus', handleOnlineOrFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [userId, selectedDate]);

  // 2. Real-Time bi-directional synchronization on daily_cod_sheets/{selectedDate}
  // Immediately syncs whenever a rider saves in companion app without needing page reload
  useEffect(() => {
    let mounted = true;
    setEditingRiderId(null);
    setEditRowForm(null);
    setOwnerTemporaryUnlock(false);

    // Instant synchronous cache retrieval from phone memory for 0.0s switch:
    const syncCached = getCachedDailyCodSheetSync(selectedDate, userId);
    setSheetWithdrawals(syncCached?.cashWithdrawals);
    if (syncCached && syncCached.entries && syncCached.entries.length > 0) {
      setGridEntries(filterCachedEntriesForActiveRiders(syncCached.entries, activeTenantRidersRef.current));
    } else {
      setGridEntries([]);
    }

    // Initial cache-first load
    loadCodDailyEntries(userId, selectedDate, activeTenantRidersRef.current).then((entries) => {
      if (mounted) {
        setGridEntries(entries);
      }
    });

    // Active real-time Firestore onSnapshot listener on daily_cod_sheets/{selectedDate}
    const unsubscribe = subscribeToDailyCodSheet(
      selectedDate,
      (sheetData) => {
        if (!mounted) return;
        // Strictly ignore snapshot if it belongs to another date:
        if (sheetData.date && sheetData.date !== selectedDate) return;
        if (Array.isArray(sheetData.cashWithdrawals)) {
          setSheetWithdrawals(sheetData.cashWithdrawals);
        }
        if (sheetData && Array.isArray(sheetData.entries) && sheetData.entries.length > 0) {
          const latestRiders = activeTenantRidersRef.current;
          // Reconcile entries strictly with active tenant riders list
          const entryMap = new Map<string, CodDailyEntry>();
          const aliasToKey = new Map<string, string>();

          sheetData.entries.forEach((e) => {
            if (!e) return;
            const rId = e.riderId ? String(e.riderId).trim() : '';
            const cleanPhone = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
            const cleanName = (e.riderName || '').trim().toLowerCase();

            let targetKey: string | null = null;
            if (rId && aliasToKey.has(rId)) targetKey = aliasToKey.get(rId)!;
            else if (cleanPhone && aliasToKey.has(`phone_${cleanPhone}`)) targetKey = aliasToKey.get(`phone_${cleanPhone}`)!;
            else if (cleanName && cleanName !== 'राइडर' && aliasToKey.has(`name_${cleanName}`)) targetKey = aliasToKey.get(`name_${cleanName}`)!;

            if (!targetKey) {
              targetKey = rId || (cleanPhone ? `phone_${cleanPhone}` : `entry_${Math.random()}`);
              if (rId) aliasToKey.set(rId, targetKey);
              if (cleanPhone) aliasToKey.set(`phone_${cleanPhone}`, targetKey);
              if (cleanName && cleanName !== 'राइडर') aliasToKey.set(`name_${cleanName}`, targetKey);
              entryMap.set(targetKey, e);
            } else {
              if (rId) aliasToKey.set(rId, targetKey);
              if (cleanPhone) aliasToKey.set(`phone_${cleanPhone}`, targetKey);
              if (cleanName && cleanName !== 'राइडर') aliasToKey.set(`name_${cleanName}`, targetKey);
              const existing = entryMap.get(targetKey)!;
              const [merged] = mergeCodEntriesNonDestructively([existing], [e]);
              entryMap.set(targetKey, merged);
            }
          });

          const lookupEntry = (riderId?: string, riderPhone?: string, riderName?: string): CodDailyEntry | undefined => {
            const rId = riderId ? String(riderId).trim() : '';
            const cleanPhone = (riderPhone || '').replace(/\D/g, '').slice(-10);
            const cleanName = (riderName || '').trim().toLowerCase();

            let key: string | null = null;
            if (rId && aliasToKey.has(rId)) key = aliasToKey.get(rId)!;
            else if (cleanPhone && aliasToKey.has(`phone_${cleanPhone}`)) key = aliasToKey.get(`phone_${cleanPhone}`)!;
            else if (cleanName && cleanName !== 'राइडर' && aliasToKey.has(`name_${cleanName}`)) key = aliasToKey.get(`name_${cleanName}`)!;

            if (key && entryMap.has(key)) return entryMap.get(key);
            if (rId && entryMap.has(rId)) return entryMap.get(rId);
            if (cleanPhone && entryMap.has(`phone_${cleanPhone}`)) return entryMap.get(`phone_${cleanPhone}`);
            return undefined;
          };

          // The riders displayed in this COD sheet MUST be 100% IDENTICAL to the riders list in the Main App's "Riders" tab
          const merged: CodDailyEntry[] = latestRiders.map((r) => {
            const ex = lookupEntry(r.id, r.phone, r.name);
            if (ex) {
              const totalCod = (Number(ex.company1Amount) || 0) + (Number(ex.company2Amount) || 0);
              const totalDeposit = (Number(ex.cashDeposit) || 0) + (Number(ex.onlineDeposit) || 0);
              const balance = totalCod - totalDeposit;
              return {
                ...ex,
                riderName: r.name,
                riderPhone: r.phone,
                totalCod,
                totalDeposit,
                balance,
              };
            }
            return {
              id: `cod_${selectedDate}_${r.id}`,
              date: selectedDate,
              riderId: r.id,
              riderName: r.name,
              riderPhone: r.phone,
              company1Amount: 0,
              company2Amount: 0,
              totalCod: 0,
              cashDeposit: 0,
              onlineDeposit: 0,
              totalDeposit: 0,
              balance: 0,
              status: 'draft',
              updatedAt: new Date().toISOString(),
            };
          });

          // Retain unmatched entry ONLY if it has genuine recorded COD financial data (never inject blank ghost rows)
          const processedIds = new Set(latestRiders.map((r) => r.id));
          const processedPhones = new Set(
            latestRiders.map((r) => (r.phone || '').replace(/\D/g, '').slice(-10)).filter(Boolean)
          );

          (sheetData.entries || []).forEach((e) => {
            if (!e || e.isDeleted || (e as any).status === 'deleted') return;
            const cleanPhone = (e.riderPhone || '').replace(/\D/g, '').slice(-10);
            const isProcessed = (e.riderId && processedIds.has(e.riderId)) ||
              (cleanPhone && processedPhones.has(cleanPhone));
            if (!isProcessed && hasNonZeroCodFinancialData(e)) {
              merged.push(e);
              if (e.riderId) processedIds.add(e.riderId);
              if (cleanPhone) processedPhones.add(cleanPhone);
            }
          });

          setGridEntries(merged);
        }
      },
      (err) => {
        console.warn('Real-time sheet subscription notice in admin app:', err);
      },
      userId
    );

    return () => {
      mounted = false;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [selectedDate, userId]);

  // Fail-Safe Midnight / Historical Date Check
  const todayDateStr = getTodayDateString();
  const isHistoricalDate = selectedDate < todayDateStr;

  // Check if today is manually day-locked by Hub Incharge
  const isDayLocked = useMemo(() => {
    return gridEntries.length > 0 && gridEntries.every((e) => e.status === 'locked');
  }, [gridEntries]);

  // Active Staff User Record (if logged in as a staff role)
  const currentStaff = useMemo(() => {
    return staffUsers.find((s) => s.id === activeUser.id);
  }, [staffUsers, activeUser.id]);

  // Master / Owner privilege check (Hub Owner or Super Admin)
  const isOwnerOrMasterAdmin = useMemo(() => {
    return activeUser.role === 'owner' || isSuperAdmin;
  }, [activeUser.role, isSuperAdmin]);

  // Check if current user is authorized to edit financial rows:
  // Owner/SuperAdmin always allowed; Staff allowed when owner granted canEditEntries permission.
  const canUserEditEntries = useMemo(() => {
    if (isOwnerOrMasterAdmin || activeUser.role === 'owner') return true;
    if (currentStaff?.canEditEntries === true) return true;
    return false;
  }, [isOwnerOrMasterAdmin, activeUser.role, currentStaff?.canEditEntries]);

  // Effective Lock state against editing (Owner / Super Admin always have master editing override)
  const isGridLocked = useMemo(() => {
    if (isOwnerOrMasterAdmin) return false;
    if (isHistoricalDate && !ownerTemporaryUnlock) return true;
    if (isDayLocked) return true;
    return false;
  }, [isHistoricalDate, ownerTemporaryUnlock, isDayLocked, isOwnerOrMasterAdmin]);

  // View-First: Start editing a specific row
  const handleStartEditRow = (row: CodDailyEntry) => {
    // Permission checks
    const isSelfRider = activeUser.role === 'rider' && activeUser.riderId === row.riderId;
    if (!canUserEditEntries && !isSelfRider) {
      showToast('🔒 ऑफिस स्टाफ के लिए एंट्री एडिट बंद है। केवल ✓ मिलान (Tally) की अनुमति है।', 'error');
      return;
    }

    if (isGridLocked && !canUserEditEntries) {
      showToast(isHistoricalDate ? 'Past dates are locked in read-only mode.' : 'Day-End Lock is active.', 'error');
      return;
    }

    setEditingRiderId(row.riderId);
    setEditRowForm({
      company1Amount: row.company1Amount,
      company2Amount: row.company2Amount,
      cashDeposit: row.cashDeposit,
      onlineDeposit: row.onlineDeposit,
      cashDenomination: row.cashDenomination || null,
      notes: row.notes || '',
    });
  };

  // View-First: Save edits for currently editing row
  const handleSaveRowEdit = async (riderId: string) => {
    if (!editRowForm) return;

    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const numC1 = Math.max(0, editRowForm.company1Amount || 0);
    const numC2 = Math.max(0, editRowForm.company2Amount || 0);
    const numCash = Math.max(0, editRowForm.cashDeposit || 0);
    const numOnline = Math.max(0, editRowForm.onlineDeposit || 0);

    const totalCod = numC1 + numC2;
    const totalDeposit = numCash + numOnline;
    const balance = totalCod - totalDeposit;

    // Check if any value changed for audit log tracking
    const changes: string[] = [];
    if (targetRow.company1Amount !== numC1) changes.push(`${settings.company1Name}: ${targetRow.company1Amount}➔${numC1}`);
    if (targetRow.company2Amount !== numC2) changes.push(`${settings.company2Name}: ${targetRow.company2Amount}➔${numC2}`);
    if (targetRow.cashDeposit !== numCash) changes.push(`Cash: ${targetRow.cashDeposit}➔${numCash}`);
    if (targetRow.onlineDeposit !== numOnline) changes.push(`Online: ${targetRow.onlineDeposit}➔${numOnline}`);

    const isSelfRider = activeUser.role === 'rider';

    const updatedEntries = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      const willLockCash = isSelfRider ? true : row.isCashLocked;
      const effectiveCash = isSelfRider && row.isCashLocked ? row.cashDeposit : numCash;
      const effectiveDenom = isSelfRider && row.isCashLocked
        ? row.cashDenomination
        : (editRowForm.cashDenomination ? editRowForm.cashDenomination : row.cashDenomination);
      const effectiveTotalDep = effectiveCash + numOnline;

      return {
        ...row,
        company1Amount: numC1,
        company2Amount: numC2,
        totalCod,
        cashDeposit: effectiveCash,
        cashDenomination: effectiveDenom,
        isCashLocked: willLockCash,
        cashLockedAt: willLockCash ? (row.cashLockedAt || new Date().toISOString()) : undefined,
        cashLockedBy: willLockCash ? (row.cashLockedBy || activeUser.name) : undefined,
        onlineDeposit: numOnline,
        totalDeposit: effectiveTotalDep,
        balance: totalCod - effectiveTotalDep,
        notes: editRowForm.notes,
        updatedAt: new Date().toISOString(),
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    setEditingRiderId(null);
    setEditRowForm(null);

    await saveCodDailyEntries(userId, selectedDate, updatedEntries);

    // Audit event logging if values were altered
    if (changes.length > 0 && (targetRow.status === 'submitted' || targetRow.status === 'verified')) {
      recordCodAuditLog(userId, {
        changedBy: activeUser.name,
        role: activeUser.role,
        riderId: targetRow.riderId,
        riderName: targetRow.riderName,
        date: targetRow.date,
        field: 'Amount Edits',
        previousValue: `Total COD: ${targetRow.totalCod}`,
        newValue: `Total COD: ${totalCod}`,
        notes: changes.join(', '),
      }).then(() => {
        loadCodAuditLogs(userId).then(setAuditLogs);
      });
    }

    showToast(`✅ Saved changes for ${targetRow.riderName}!`, 'success');
  };

  // Helper: check granular verification permission for a column field
  const checkFieldVerificationPermission = (field: 'company1' | 'company2' | 'cash' | 'online'): boolean => {
    if (isOwnerOrMasterAdmin) return true;
    const currentStaff = staffUsers.find((s) => s.id === activeUser.id);
    if (field === 'company1' || field === 'company2') return Boolean(currentStaff?.canVerifyCod);
    if (field === 'cash') return Boolean(currentStaff?.canVerifyCash);
    if (field === 'online') return Boolean(currentStaff?.canVerifyOnline);
    return false;
  };

  // 2. Amount Verification Checkmark Toggle with Granular Permissions
  const handleToggleVerifyAmount = async (
    riderId: string, 
    field: 'company1' | 'company2' | 'cash' | 'online'
  ) => {
    const hasPerm = checkFieldVerificationPermission(field);
    const fieldLabel = field === 'company1' ? settings.company1Name : field === 'company2' ? settings.company2Name : field === 'cash' ? 'Cash' : 'Online';

    if (!hasPerm) {
      showToast(`⚠️ Permission Denied: You do not have permission to verify ${fieldLabel}. Contact Hub Incharge.`, 'error');
      return;
    }

    if (isHistoricalDate && !ownerTemporaryUnlock && !isOwnerOrMasterAdmin) {
      showToast('Past dates are locked in read-only mode.', 'error');
      return;
    }

    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const verifiedProp = `${field}Verified` as keyof CodDailyEntry;
    const verifiedByProp = `${field}VerifiedBy` as keyof CodDailyEntry;
    const verifiedAtProp = `${field}VerifiedAt` as keyof CodDailyEntry;

    const currentVal = Boolean(targetRow[verifiedProp]);
    const nextVal = !currentVal;

    const updatedEntries = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        [verifiedProp]: nextVal,
        [verifiedByProp]: nextVal ? activeUser.name : undefined,
        [verifiedAtProp]: nextVal ? new Date().toISOString() : undefined,
        updatedAt: new Date().toISOString(),
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    await saveCodDailyEntries(userId, selectedDate, updatedEntries);

    // Record verification event in Audit Log
    recordCodAuditLog(userId, {
      changedBy: activeUser.name,
      role: activeUser.role,
      riderId: targetRow.riderId,
      riderName: targetRow.riderName,
      date: targetRow.date,
      field: `${field}Verification`,
      previousValue: currentVal ? 'Verified ✓' : 'Unverified',
      newValue: nextVal ? 'Verified ✓' : 'Unverified',
      notes: `${field.toUpperCase()} marked as ${nextVal ? 'VERIFIED' : 'UNVERIFIED'} by ${activeUser.name}`,
    }).then(() => {
      loadCodAuditLogs(userId).then(setAuditLogs);
    });

    showToast(
      nextVal
        ? `✅ Verified ${field.toUpperCase()} for ${targetRow.riderName}`
        : `Unchecked ${field.toUpperCase()} verification for ${targetRow.riderName}`,
      'success'
    );
  };

  // 2a. Bulk Toggle Verification for All Riders in Column (Company 1, Company 2, Cash, Online)
  const handleToggleAllVerify = async (field: 'company1' | 'company2' | 'cash' | 'online') => {
    const fieldLabel =
      field === 'company1'
        ? settings.company1Name
        : field === 'company2'
        ? settings.company2Name
        : field === 'cash'
        ? 'Cash Deposit'
        : 'Online Deposit';

    if (!checkFieldVerificationPermission(field)) {
      showToast(`⚠️ Permission Denied: You cannot verify ${fieldLabel}. Contact Hub Incharge.`, 'error');
      return;
    }

    if (isHistoricalDate && !ownerTemporaryUnlock && !isOwnerOrMasterAdmin) {
      showToast('Past dates are locked in read-only mode.', 'error');
      return;
    }

    if (filteredRows.length === 0) {
      showToast('⚠️ No rider rows found for this date.', 'info');
      return;
    }

    const verifiedProp = `${field}Verified` as keyof CodDailyEntry;
    const verifiedByProp = `${field}VerifiedBy` as keyof CodDailyEntry;
    const verifiedAtProp = `${field}VerifiedAt` as keyof CodDailyEntry;

    // Check if all filtered rows are currently verified
    const allCurrentlyVerified = filteredRows.every((r) => Boolean(r[verifiedProp]));
    const nextVal = !allCurrentlyVerified;
    const nowIso = new Date().toISOString();

    const targetRiderIds = new Set(filteredRows.map((r) => r.riderId));

    const updatedEntries = gridEntries.map((row) => {
      if (!targetRiderIds.has(row.riderId)) return row;
      return {
        ...row,
        [verifiedProp]: nextVal,
        [verifiedByProp]: nextVal ? activeUser.name : undefined,
        [verifiedAtProp]: nextVal ? nowIso : undefined,
        updatedAt: nowIso,
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    await saveCodDailyEntries(userId, selectedDate, updatedEntries);

    recordCodAuditLog(userId, {
      changedBy: activeUser.name,
      role: activeUser.role,
      riderId: 'all',
      riderName: `All ${filteredRows.length} Riders`,
      date: selectedDate,
      field: `Bulk ${field.toUpperCase()} Verification`,
      previousValue: allCurrentlyVerified ? 'All Verified ✓' : 'Partially Verified',
      newValue: nextVal ? 'All Verified ✓' : 'All Unverified',
      notes: `All riders ${field.toUpperCase()} marked as ${nextVal ? 'VERIFIED' : 'UNVERIFIED'} by ${activeUser.name}`,
    }).then(() => {
      loadCodAuditLogs(userId).then(setAuditLogs);
    });

    showToast(
      nextVal
        ? `✅ सभी ${filteredRows.length} राइडर्स के ${fieldLabel} पर (✓) लगा दिया गया!`
        : `सभी ${filteredRows.length} राइडर्स के ${fieldLabel} से (✓) हटा दिया गया।`,
      'success'
    );
  };

  // 2b. Toggle Cash Lock Override (Admin & Staff Manual Override)
  const handleToggleCashLock = async (riderId: string) => {
    if (!checkFieldVerificationPermission('cash')) {
      showToast('⚠️ Only Admin or authorized staff can lock/unlock rider cash.', 'error');
      return;
    }

    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const nextVal = !Boolean(targetRow.isCashLocked);

    const updatedEntries = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        isCashLocked: nextVal,
        cashLockedAt: nextVal ? new Date().toISOString() : '',
        cashLockedBy: nextVal ? activeUser.name : '',
        updatedAt: new Date().toISOString(),
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    await saveCodDailyEntries(userId, selectedDate, updatedEntries);

    showToast(
      nextVal
        ? `🔒 Cash locked for ${targetRow.riderName}`
        : `🔓 Cash unlocked for ${targetRow.riderName}. Rider can now edit cash and denomination.`,
      'success'
    );
  };

  // 3. Open Shortage Modal for Per-Field Discrepancy Marking
  const handleOpenShortageModal = (
    row: CodDailyEntry, 
    field: 'company1' | 'company2' | 'cash' | 'online'
  ) => {
    const fieldLabel = field === 'company1' ? settings.company1Name : field === 'company2' ? settings.company2Name : field === 'cash' ? 'Cash Deposit' : 'Online Deposit';

    if (!checkFieldVerificationPermission(field)) {
      showToast(`⚠️ Permission Denied: You do not have permission to flag shortage on ${fieldLabel}. Contact Hub Incharge.`, 'error');
      return;
    }

    if (isHistoricalDate && !ownerTemporaryUnlock && !isOwnerOrMasterAdmin) {
      showToast('Past dates are locked in read-only mode.', 'error');
      return;
    }

    const reportedProp = (field === 'company1' ? 'company1Amount' : field === 'company2' ? 'company2Amount' : field === 'cash' ? 'cashDeposit' : 'onlineDeposit') as keyof CodDailyEntry;
    const reportedAmount = Number(row[reportedProp]) || 0;

    const actualProp = `${field}ActualReceived` as keyof CodDailyEntry;
    const shortageProp = `${field}Shortage` as keyof CodDailyEntry;
    const notesProp = `${field}ShortageNotes` as keyof CodDailyEntry;

    const existingShortage = Number(row[shortageProp]) || 0;
    const existingActual = row[actualProp] !== undefined ? Number(row[actualProp]) : (existingShortage > 0 ? Math.max(0, reportedAmount - existingShortage) : reportedAmount);
    const existingNotes = (row[notesProp] as string) || '';

    setShortageModal({
      isOpen: true,
      riderId: row.riderId,
      riderName: row.riderName,
      field,
      fieldLabel,
      reportedAmount,
      actualReceived: existingActual,
      shortageAmount: existingShortage,
      notes: existingNotes,
    });
  };

  // Save Shortage / Surplus Amount & Actual Received for Field
  const handleSaveShortage = async (data: {
    actualAmount: number;
    shortageAmount: number;
    surplusAmount: number;
    notes: string;
  }) => {
    if (!shortageModal) return;
    const { riderId, field, fieldLabel, reportedAmount } = shortageModal;

    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const safeActual = Math.max(0, Number(data.actualAmount) || 0);
    const safeShortage = Math.max(0, Number(data.shortageAmount) || 0);
    const safeSurplus = Math.max(0, Number(data.surplusAmount) || 0);

    const shortageProp = `${field}Shortage` as keyof CodDailyEntry;
    const surplusProp = `${field}Surplus` as keyof CodDailyEntry;
    const actualProp = `${field}ActualReceived` as keyof CodDailyEntry;
    const notesProp = `${field}ShortageNotes` as keyof CodDailyEntry;
    const flaggedByProp = `${field}ShortageFlaggedBy` as keyof CodDailyEntry;
    const flaggedAtProp = `${field}ShortageFlaggedAt` as keyof CodDailyEntry;

    const previousShortage = Number(targetRow[shortageProp]) || 0;
    const isDiscrepancy = safeShortage > 0 || safeSurplus > 0;

    const updatedEntries = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        [shortageProp]: safeShortage,
        [surplusProp]: safeSurplus,
        [actualProp]: safeActual,
        [notesProp]: isDiscrepancy ? data.notes.trim() : '',
        [flaggedByProp]: isDiscrepancy ? activeUser.name : '',
        [flaggedAtProp]: isDiscrepancy ? new Date().toISOString() : '',
        updatedAt: new Date().toISOString(),
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    setShortageModal(null);
    showToast(
      safeShortage > 0
        ? `⚠️ ${targetRow.riderName} (${fieldLabel}) में ₹${safeShortage} शॉर्टेज चिह्नित हो गया!`
        : safeSurplus > 0
        ? `✅ ${targetRow.riderName} (${fieldLabel}) में +₹${safeSurplus} अतिरिक्त राशि चिह्नित हुई!`
        : `✅ ${targetRow.riderName} का पूरा ₹${reportedAmount} हिसाब मिलान (Tally) कन्फर्म हो गया!`,
      safeShortage > 0 ? 'info' : 'success'
    );

    // Non-blocking 0s background persistence + Audit Log
    void saveCodDailyEntries(userId, selectedDate, updatedEntries);

    recordCodAuditLog(userId, {
      changedBy: activeUser.name,
      role: activeUser.role,
      riderId: targetRow.riderId,
      riderName: targetRow.riderName,
      date: targetRow.date,
      field: `${field.toUpperCase()} Audit Verified`,
      previousValue: previousShortage > 0 ? `Short: ₹${previousShortage}` : 'No Shortage',
      newValue:
        safeShortage > 0
          ? `Short: ₹${safeShortage} (Actual: ₹${safeActual})`
          : safeSurplus > 0
          ? `Surplus: +₹${safeSurplus} (Actual: ₹${safeActual})`
          : `Verified: ₹${safeActual} (No Shortage)`,
      notes:
        data.notes.trim() ||
        (safeShortage > 0
          ? `Shortage flagged on ${fieldLabel}`
          : safeSurplus > 0
          ? `Surplus marked on ${fieldLabel}`
          : `Verified match on ${fieldLabel}`),
    }).then(() => {
      loadCodAuditLogs(userId).then(setAuditLogs);
    });
  };

  // One-click Shortage to Advance Transfer with 0-second Optimistic UI & Background Retry Queue
  const handleSyncShortageToAdvance = async (
    row: CodDailyEntry,
    item: {
      field: 'company1' | 'company2' | 'cash' | 'online';
      fieldLabel: string;
      sourceType: 'cod' | 'cash_online';
      shortage: number;
    }
  ) => {
    const shortAmount = Number(item.shortage) || 0;
    if (!shortAmount || shortAmount <= 0) return;

    const syncedProp = `${item.field}SyncedToAdvance` as keyof CodDailyEntry;
    if ((row as any)[syncedProp]) {
      showToast(`⚠️ यह ₹${shortAmount} शॉर्टेज पहले ही एडवांस खाते में जुड़ चुका है!`, 'info');
      return;
    }

    if (isTransferInQueueOrFlight(row, item.field, 'advance')) {
      showToast('⏳ यह एडवांस एंट्री पहले से सिंक कतार में है — नेटवर्क ठीक होते ही अपने-आप दर्ज हो जाएगी।', 'info');
      return;
    }

    const lockKey = `sync_field_adv_${selectedDate}_${row.riderId}_${item.field}`;
    if (syncingKeysRef.current.has(lockKey)) return;
    syncingKeysRef.current.add(lockKey);

    const activeDate = selectedDate;
    const flightKey = `${activeDate}_${row.riderId}_${item.field}_advance`;
    markTransferInFlight(flightKey, true);

    const actorName = activeUser.name;
    const actorRole = activeUser.role;
    const shortType = item.sourceType === 'cod' ? 'COD शॉर्टेज' : 'कैश/ऑनलाइन शॉर्टेज';
    const reasonText = `दैनिक शॉर्टेज: ${shortType} (${activeDate})`;

    const targetRider = resolveTargetRider(row.riderId, row.riderPhone);
    const effectiveRiderId = targetRider?.id || row.riderId;
    const riderName = targetRider ? targetRider.name : row.riderName;
    const riderPhone = targetRider ? targetRider.phone : (row.riderPhone || '');
    const deterministicAdvId = buildDeterministicShortageAdvId(activeDate, effectiveRiderId, item.field);
    const previousPendingAdvance = Number(targetRider?.totalAdvance) || 0;
    const alreadyInProfile = Boolean(targetRider?.advances?.some((a) => a.id === deterministicAdvId));
    const newTotalAdvance = alreadyInProfile ? previousPendingAdvance : previousPendingAdvance + shortAmount;

    // 1. 0-SECOND OPTIMISTIC RIDER LEDGER UPDATE (UI reacts immediately)
    let updatedRiderPayload: Rider | null = null;
    if (targetRider) {
      const newAdvanceItem: RiderAdvanceEntry = {
        id: deterministicAdvId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: shortAmount,
        remainingAmount: shortAmount,
        date: activeDate,
        reason: reasonText,
        runningBalance: newTotalAdvance,
        isSettled: false,
        isDeducted: false,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        createdBy: actorName,
      };
      const filteredAdvances = (targetRider.advances || []).filter((a) => a.id !== deterministicAdvId);
      updatedRiderPayload = {
        ...targetRider,
        totalAdvance: newTotalAdvance,
        advances: [newAdvanceItem, ...filteredAdvances],
      };
      persistUpdatedRiderLocalOnly(updatedRiderPayload);
    }

    showToast(`⚡ ₹${shortAmount} ${shortType} एडवांस खाते में दर्ज किया जा रहा है...`, 'info');

    // 2. NON-BLOCKING BACKGROUND SYNC + SAFE LOCK STAMPING (Only stamps SyncedToAdvance AFTER Firestore confirms!)
    void (async () => {
      try {
        const advId = await withTransientAckTimeout(
          writeAdvanceEntryToFirestore(userId, {
            id: deterministicAdvId,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            amount: shortAmount,
            remainingAmount: shortAmount,
            date: activeDate,
            reason: reasonText,
            runningBalance: newTotalAdvance,
            isSettled: false,
            status: 'PENDING',
          }),
          6000
        );

        removePendingCodLedgerTransfer(userId, deterministicAdvId);

        setGridEntries((prev) => {
          const next = prev.map((e) =>
            e.riderId === row.riderId
              ? {
                  ...e,
                  [syncedProp]: true,
                  syncedAdvanceId: advId,
                  updatedAt: new Date().toISOString(),
                  updatedBy: actorName,
                }
              : e
          );
          void saveCodDailyEntries(userId, activeDate, next);
          return next;
        });

        if (updatedRiderPayload) {
          void persistUpdatedRiderResilient(updatedRiderPayload);
        }

        recordCodAuditLog(userId, {
          changedBy: actorName,
          role: actorRole,
          riderId: row.riderId,
          riderName,
          date: activeDate,
          field: `${item.field.toUpperCase()} Shortage → Advance`,
          previousValue: `Prev Adv: ₹${previousPendingAdvance}`,
          newValue: `+₹${shortAmount} (Total: ₹${newTotalAdvance})`,
          notes: reasonText,
        }).then(() => loadCodAuditLogs(userId).then(setAuditLogs)).catch(() => {});

        const statementUrl = getRiderStatementUrl(targetRider?.id || row.riderId);
        const smsText = formatAdvanceSmsText({
          riderName,
          amount: shortAmount,
          reason: reasonText,
          totalAdvance: newTotalAdvance,
          statementUrl,
        });

        dispatchAutomatedSms({
          riderName,
          riderPhone,
          amount: shortAmount,
          message: smsText,
          type: 'advance',
          statementUrl,
          actionId: `cod_adv_${deterministicAdvId}`,
        }).catch((e) => console.warn('Background shortage SMS notice:', e));

        showToast(`✅ ₹${shortAmount} ${shortType} सफलतापूर्वक एडवांस खाते में ट्रांसफर कर दिया गया एवं SMS भेजा गया!`, 'success');
      } catch (err: any) {
        if (isTransientNetworkError(err)) {
          console.warn('Shortage advance Firestore write deferred to auto-retry queue:', err);
          enqueuePendingCodLedgerTransfer({
            deterministicId: deterministicAdvId,
            kind: 'advance',
            hubId: userId,
            date: activeDate,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            field: item.field,
            amount: shortAmount,
            reason: reasonText,
            syncProp: String(syncedProp),
            idProp: 'syncedAdvanceId',
            createdBy: actorName,
            createdAt: new Date().toISOString(),
          });
          showToast('नेटवर्क कमज़ोर होने से एडवांस एंट्री सुरक्षित कतार में रखी गई — इंटरनेट जुड़ते ही अपने-आप दर्ज हो जाएगी।', 'info');
        } else {
          console.error('Shortage advance transfer failed:', err);
          if (targetRider) {
            persistUpdatedRiderLocalOnly(targetRider);
          }
          showToast(formatProtectedLedgerError(err, userId).friendlyHindiMessage, 'error');
        }
      } finally {
        markTransferInFlight(flightKey, false);
        syncingKeysRef.current.delete(lockKey);
      }
    })();
  };

  // Surplus (Excess Cash) Auto-Transfer to Incentive Ledger with 0-second Optimistic UI & Background Retry Queue
  const handleAddSurplusToIncentive = async (data: {
    surplusAmount: number;
    source: string;
    date: string;
  }) => {
    if (!shortageModal) return;
    const surplusAmt = Number(data.surplusAmount) || 0;
    if (surplusAmt <= 0) return;

    const { riderId, field, actualReceived } = shortageModal;
    const currentRow = gridEntries.find((r) => r.riderId === riderId);
    const syncedIncProp = `${field}SyncedToIncentive` as keyof CodDailyEntry;
    if (currentRow && (currentRow as any)[syncedIncProp]) {
      showToast(`⚠️ यह ₹${surplusAmt} अतिरिक्त राशि पहले ही इंसेंटिव खाते में जुड़ चुकी है!`, 'info');
      return;
    }

    const lockKey = `sync_field_inc_${selectedDate}_${riderId}_${field}`;
    if (syncingKeysRef.current.has(lockKey)) return;
    syncingKeysRef.current.add(lockKey);

    const activeDate = selectedDate;
    const flightKey = `${activeDate}_${riderId}_${field}_incentive`;
    markTransferInFlight(flightKey, true);
    const entryDate = data.date || activeDate;
    const actorName = activeUser.name;
    const actorRole = activeUser.role;

    const targetRider = resolveTargetRider(riderId, currentRow?.riderPhone);
    const effectiveRiderId = targetRider?.id || riderId;
    const riderName = targetRider ? targetRider.name : shortageModal.riderName;
    const riderPhone = targetRider ? targetRider.phone : (currentRow?.riderPhone || '');
    const reasonText = `COD Extra Deposit: ${data.source} (${entryDate})`;
    const deterministicIncId = buildDeterministicSurplusIncId(entryDate, effectiveRiderId, field);

    const surplusProp = `${field}Surplus` as keyof CodDailyEntry;
    const actualProp = `${field}ActualReceived` as keyof CodDailyEntry;
    const shortageProp = `${field}Shortage` as keyof CodDailyEntry;

    // 1. 0-SECOND OPTIMISTIC STATE + CLOSE MODAL
    setShortageModal(null);
    setGridEntries((prev) => {
      const next = prev.map((e) =>
        e.riderId === riderId
          ? {
              ...e,
              [shortageProp]: 0,
              [surplusProp]: surplusAmt,
              ...(actualReceived !== undefined ? { [actualProp]: actualReceived } : {}),
              updatedAt: new Date().toISOString(),
              updatedBy: actorName,
            }
          : e
      );
      void saveCodDailyEntries(userId, activeDate, next);
      return next;
    });

    const prevTotal = Number(targetRider?.totalIncentive) || 0;
    const alreadyInProfile = Boolean(targetRider?.incentives?.some((i) => i.id === deterministicIncId));
    const newTotalIncentive = alreadyInProfile ? prevTotal : prevTotal + surplusAmt;
    let updatedRiderPayload: Rider | null = null;
    if (targetRider) {
      const newIncItem: RiderIncentiveEntry = {
        id: deterministicIncId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: surplusAmt,
        date: entryDate,
        reason: reasonText,
        source: 'surplus',
        createdAt: new Date().toISOString(),
        createdBy: actorName,
      };
      const filteredIncs = (targetRider.incentives || []).filter((i) => i.id !== deterministicIncId);
      updatedRiderPayload = {
        ...targetRider,
        totalIncentive: newTotalIncentive,
        incentives: [newIncItem, ...filteredIncs],
      };
      persistUpdatedRiderLocalOnly(updatedRiderPayload);
    }

    showToast(`⚡ ₹${surplusAmt} सरप्लस ${riderName} के इंसेंटिव खाते में दर्ज किया जा रहा है...`, 'info');

    // 2. NON-BLOCKING BACKGROUND SYNC + SAFE LOCK STAMPING
    void (async () => {
      try {
        const incId = await withTransientAckTimeout(
          writeIncentiveEntryToFirestore(userId, {
            id: deterministicIncId,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            amount: surplusAmt,
            date: entryDate,
            reason: reasonText,
            source: 'surplus',
            createdBy: actorName,
          }),
          6000
        );

        removePendingCodLedgerTransfer(userId, deterministicIncId);

        setGridEntries((prev) => {
          const next = prev.map((e) =>
            e.riderId === riderId
              ? {
                  ...e,
                  [syncedIncProp]: true,
                  syncedIncentiveId: incId,
                  updatedAt: new Date().toISOString(),
                  updatedBy: actorName,
                }
              : e
          );
          void saveCodDailyEntries(userId, activeDate, next);
          return next;
        });

        if (updatedRiderPayload) {
          void persistUpdatedRiderResilient(updatedRiderPayload);
        }

        recordCodAuditLog(userId, {
          changedBy: actorName,
          role: actorRole,
          riderId,
          riderName,
          date: entryDate,
          field: `${field.toUpperCase()} Surplus → Incentive`,
          previousValue: 'Unrecorded Surplus',
          newValue: `+₹${surplusAmt} Incentive`,
          notes: reasonText,
        }).then(() => loadCodAuditLogs(userId).then(setAuditLogs)).catch(() => {});

        const statementUrl = getRiderStatementUrl(targetRider?.id || riderId);
        const smsText = formatIncentiveSmsText({
          riderName,
          amount: surplusAmt,
          reason: reasonText,
          totalIncentive: newTotalIncentive,
          statementUrl,
        });

        dispatchAutomatedSms({
          riderName,
          riderPhone,
          amount: surplusAmt,
          message: smsText,
          type: 'general',
          statementUrl,
          actionId: `cod_inc_${deterministicIncId}`,
        }).catch((e) => console.warn('Background surplus SMS notice:', e));

        showToast(`🎉 ₹${surplusAmt} सरप्लस सफलतापूर्वक ${riderName} के इंसेंटिव खाते में जोड़ दिया गया एवं SMS भेजा गया!`, 'success');
      } catch (err: any) {
        if (isTransientNetworkError(err)) {
          console.warn('Surplus incentive Firestore write deferred to auto-retry queue:', err);
          enqueuePendingCodLedgerTransfer({
            deterministicId: deterministicIncId,
            kind: 'incentive',
            hubId: userId,
            date: activeDate,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            field,
            amount: surplusAmt,
            reason: reasonText,
            syncProp: String(syncedIncProp),
            idProp: 'syncedIncentiveId',
            createdBy: actorName,
            createdAt: new Date().toISOString(),
          });
          showToast('नेटवर्क कमज़ोर होने से इंसेंटिव एंट्री सुरक्षित कतार में रखी गई — इंटरनेट जुड़ते ही अपने-आप दर्ज हो जाएगी।', 'info');
        } else {
          console.error('Surplus incentive transfer failed:', err);
          if (targetRider) {
            persistUpdatedRiderLocalOnly(targetRider);
          }
          showToast(formatProtectedLedgerError(err, userId).friendlyHindiMessage, 'error');
        }
      } finally {
        markTransferInFlight(flightKey, false);
        syncingKeysRef.current.delete(lockKey);
      }
    })();
  };

  // 1-Click Transfer COD Difference / Shortage to Advances Tab (0s Optimistic + Background Queue + Safe Lock)
  const handleTransferDifferenceToAdvance = async (row: CodDailyEntry, shortAmount: number) => {
    const safeShort = Number(shortAmount) || 0;
    if (!safeShort || safeShort <= 0) return;
    if (row.balanceSyncedToAdvance) {
      showToast(`⚠️ यह ₹${safeShort} शॉर्टेज पहले ही एडवांस खाते में जुड़ चुका है!`, 'info');
      return;
    }

    if (isTransferInQueueOrFlight(row, 'balance', 'advance')) {
      showToast('⏳ यह एडवांस एंट्री पहले से सिंक कतार में है — नेटवर्क ठीक होते ही अपने-आप दर्ज हो जाएगी।', 'info');
      return;
    }

    const lockKey = `diff_adv_${selectedDate}_${row.riderId}`;
    if (syncingKeysRef.current.has(lockKey)) return;
    syncingKeysRef.current.add(lockKey);

    const activeDate = selectedDate;
    const flightKey = `${activeDate}_${row.riderId}_balance_advance`;
    markTransferInFlight(flightKey, true);

    const actorName = activeUser.name;
    const actorRole = activeUser.role;
    const reasonText = `दैनिक COD शॉर्टेज: कम पैसा जमा किया (${activeDate})`;
    const targetRider = resolveTargetRider(row.riderId, row.riderPhone);
    const effectiveRiderId = targetRider?.id || row.riderId;
    const riderName = targetRider ? targetRider.name : row.riderName;
    const riderPhone = targetRider ? targetRider.phone : (row.riderPhone || '');
    const previousPendingAdvance = Number(targetRider?.totalAdvance) || 0;
    const deterministicAdvId = buildDeterministicShortageAdvId(activeDate, effectiveRiderId, 'balance');
    const alreadyInProfile = Boolean(targetRider?.advances?.some((a) => a.id === deterministicAdvId));
    const newTotalAdvance = alreadyInProfile ? previousPendingAdvance : previousPendingAdvance + safeShort;

    // 1. 0-SECOND OPTIMISTIC RIDER UPDATE (No premature grid lock until Firestore confirms)
    let updatedRiderPayload: Rider | null = null;
    if (targetRider) {
      const newAdvanceItem: RiderAdvanceEntry = {
        id: deterministicAdvId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: safeShort,
        remainingAmount: safeShort,
        date: activeDate,
        reason: reasonText,
        runningBalance: newTotalAdvance,
        isSettled: false,
        isDeducted: false,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        createdBy: actorName,
      };
      const filteredAdvances = (targetRider.advances || []).filter((a) => a.id !== deterministicAdvId);
      updatedRiderPayload = {
        ...targetRider,
        totalAdvance: newTotalAdvance,
        advances: [newAdvanceItem, ...filteredAdvances],
      };
      persistUpdatedRiderLocalOnly(updatedRiderPayload);
    }

    showToast(`⚡ ₹${safeShort} COD शॉर्टेज (${riderName}) एडवांस खाते में जोड़ा जा रहा है...`, 'info');

    // 2. NON-BLOCKING BACKGROUND FIRESTORE SYNC + SAFE LOCK STAMPING
    void (async () => {
      try {
        const advId = await withTransientAckTimeout(
          writeAdvanceEntryToFirestore(userId, {
            id: deterministicAdvId,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            amount: safeShort,
            remainingAmount: safeShort,
            date: activeDate,
            reason: reasonText,
            runningBalance: newTotalAdvance,
            isSettled: false,
            status: 'PENDING',
          }),
          6000
        );

        removePendingCodLedgerTransfer(userId, deterministicAdvId);

        setGridEntries((prev) => {
          const next = prev.map((e) =>
            e.riderId === row.riderId
              ? {
                  ...e,
                  balanceSyncedToAdvance: true,
                  syncedAdvanceId: advId,
                  updatedAt: new Date().toISOString(),
                  updatedBy: actorName,
                }
              : e
          );
          void saveCodDailyEntries(userId, activeDate, next);
          return next;
        });

        if (updatedRiderPayload) {
          void persistUpdatedRiderResilient(updatedRiderPayload);
        }

        recordCodAuditLog(userId, {
          changedBy: actorName,
          role: actorRole,
          riderId: row.riderId,
          riderName,
          date: activeDate,
          field: 'COD Shortage → Advance',
          previousValue: `Prev Adv: ₹${previousPendingAdvance}`,
          newValue: `+₹${safeShort} (Total: ₹${newTotalAdvance})`,
          notes: reasonText,
        }).then(() => loadCodAuditLogs(userId).then(setAuditLogs)).catch(() => {});

        const statementUrl = getRiderStatementUrl(targetRider?.id || row.riderId);
        const smsText = formatAdvanceSmsText({
          riderName,
          amount: safeShort,
          reason: reasonText,
          totalAdvance: newTotalAdvance,
          statementUrl,
        });

        dispatchAutomatedSms({
          riderName,
          riderPhone,
          amount: safeShort,
          message: smsText,
          type: 'advance',
          statementUrl,
          actionId: `cod_adv_${deterministicAdvId}`,
        }).catch((e) => console.warn('Background shortage SMS notice:', e));

        showToast(`✅ ₹${safeShort} COD शॉर्टेज दिनांक ${formatDateDisplay(activeDate)} एडवांस टैब में जुड़ गया एवं SMS भेजा गया!`, 'success');
      } catch (err: any) {
        if (isTransientNetworkError(err)) {
          console.warn('Difference advance Firestore write deferred to auto-retry queue:', err);
          enqueuePendingCodLedgerTransfer({
            deterministicId: deterministicAdvId,
            kind: 'advance',
            hubId: userId,
            date: activeDate,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            field: 'balance',
            amount: safeShort,
            reason: reasonText,
            syncProp: 'balanceSyncedToAdvance',
            idProp: 'syncedAdvanceId',
            createdBy: actorName,
            createdAt: new Date().toISOString(),
          });
          showToast('नेटवर्क कमज़ोर होने से एडवांस एंट्री सुरक्षित कतार में रखी गई — इंटरनेट जुड़ते ही अपने-आप दर्ज हो जाएगी।', 'info');
        } else {
          console.error('Difference advance transfer failed:', err);
          if (targetRider) {
            persistUpdatedRiderLocalOnly(targetRider);
          }
          showToast(formatProtectedLedgerError(err, userId).friendlyHindiMessage, 'error');
        }
      } finally {
        markTransferInFlight(flightKey, false);
        syncingKeysRef.current.delete(lockKey);
      }
    })();
  };

  // 1-Click Transfer COD Surplus (Extra Cash Given) to Incentives Tab (0s Optimistic + Background Queue + Safe Lock)
  const handleTransferDifferenceToIncentive = async (row: CodDailyEntry, surplusAmount: number) => {
    const safeSurplus = Number(surplusAmount) || 0;
    if (!safeSurplus || safeSurplus <= 0) return;
    if (row.balanceSyncedToIncentive) {
      showToast(`⚠️ यह ₹${safeSurplus} अतिरिक्त राशि पहले ही इंसेंटिव खाते में जुड़ चुकी है!`, 'info');
      return;
    }

    if (isTransferInQueueOrFlight(row, 'balance', 'incentive')) {
      showToast('⏳ यह इंसेंटिव एंट्री पहले से सिंक कतार में है — नेटवर्क ठीक होते ही अपने-आप दर्ज हो जाएगी।', 'info');
      return;
    }

    const lockKey = `diff_inc_${selectedDate}_${row.riderId}`;
    if (syncingKeysRef.current.has(lockKey)) return;
    syncingKeysRef.current.add(lockKey);

    const activeDate = selectedDate;
    const flightKey = `${activeDate}_${row.riderId}_balance_incentive`;
    markTransferInFlight(flightKey, true);

    const actorName = activeUser.name;
    const actorRole = activeUser.role;
    const reasonText = `दैनिक COD अतिरिक्त जमा: Surplus (${activeDate})`;
    const targetRider = resolveTargetRider(row.riderId, row.riderPhone);
    const effectiveRiderId = targetRider?.id || row.riderId;
    const riderName = targetRider ? targetRider.name : row.riderName;
    const riderPhone = targetRider ? targetRider.phone : (row.riderPhone || '');
    const deterministicIncId = buildDeterministicSurplusIncId(activeDate, effectiveRiderId, 'balance');
    const prevTotal = Number(targetRider?.totalIncentive) || 0;
    const alreadyInProfile = Boolean(targetRider?.incentives?.some((i) => i.id === deterministicIncId));
    const newTotalIncentive = alreadyInProfile ? prevTotal : prevTotal + safeSurplus;

    // 1. 0-SECOND OPTIMISTIC RIDER UPDATE
    let updatedRiderPayload: Rider | null = null;
    if (targetRider) {
      const newIncItem: RiderIncentiveEntry = {
        id: deterministicIncId,
        riderId: targetRider.id,
        riderName: targetRider.name,
        riderPhone: targetRider.phone,
        amount: safeSurplus,
        date: activeDate,
        reason: reasonText,
        source: 'surplus',
        createdAt: new Date().toISOString(),
        createdBy: actorName,
      };
      const filteredIncs = (targetRider.incentives || []).filter((i) => i.id !== deterministicIncId);
      updatedRiderPayload = {
        ...targetRider,
        totalIncentive: newTotalIncentive,
        incentives: [newIncItem, ...filteredIncs],
      };
      persistUpdatedRiderLocalOnly(updatedRiderPayload);
    }

    showToast(`⚡ ₹${safeSurplus} अतिरिक्त राशि (${riderName}) इंसेंटिव खाते में जोड़ी जा रही है...`, 'info');

    // 2. NON-BLOCKING BACKGROUND FIRESTORE SYNC + SAFE LOCK STAMPING
    void (async () => {
      try {
        const incId = await withTransientAckTimeout(
          writeIncentiveEntryToFirestore(userId, {
            id: deterministicIncId,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            amount: safeSurplus,
            date: activeDate,
            reason: reasonText,
            source: 'surplus',
            createdBy: actorName,
          }),
          6000
        );

        removePendingCodLedgerTransfer(userId, deterministicIncId);

        setGridEntries((prev) => {
          const next = prev.map((e) =>
            e.riderId === row.riderId
              ? {
                  ...e,
                  balanceSyncedToIncentive: true,
                  syncedIncentiveId: incId,
                  updatedAt: new Date().toISOString(),
                  updatedBy: actorName,
                }
              : e
          );
          void saveCodDailyEntries(userId, activeDate, next);
          return next;
        });

        if (updatedRiderPayload) {
          void persistUpdatedRiderResilient(updatedRiderPayload);
        }

        recordCodAuditLog(userId, {
          changedBy: actorName,
          role: actorRole,
          riderId: row.riderId,
          riderName,
          date: activeDate,
          field: 'COD Surplus → Incentive',
          previousValue: 'Unrecorded Surplus',
          newValue: `+₹${safeSurplus} Incentive`,
          notes: reasonText,
        }).then(() => loadCodAuditLogs(userId).then(setAuditLogs)).catch(() => {});

        const statementUrl = getRiderStatementUrl(targetRider?.id || row.riderId);
        const smsText = `नमस्ते ${riderName}, दिनांक ${formatDateDisplay(activeDate)} को COD में जमा की गई आपकी अतिरिक्त राशि ₹${safeSurplus} इंसेंटिव में जोड़ दी गई है। खाता विवरण: ${statementUrl}`;

        dispatchAutomatedSms({
          riderName,
          riderPhone,
          amount: safeSurplus,
          message: smsText,
          type: 'general',
          statementUrl,
          actionId: `cod_inc_${deterministicIncId}`,
        }).catch((e) => console.warn('Background surplus SMS notice:', e));

        showToast(`🎉 ₹${safeSurplus} अतिरिक्त राशि दिनांक ${formatDateDisplay(activeDate)} इंसेंटिव खाते में जुड़ गई एवं SMS भेजा गया!`, 'success');
      } catch (err: any) {
        if (isTransientNetworkError(err)) {
          console.warn('Difference incentive Firestore write deferred to auto-retry queue:', err);
          enqueuePendingCodLedgerTransfer({
            deterministicId: deterministicIncId,
            kind: 'incentive',
            hubId: userId,
            date: activeDate,
            riderId: effectiveRiderId,
            riderName,
            riderPhone,
            field: 'balance',
            amount: safeSurplus,
            reason: reasonText,
            syncProp: 'balanceSyncedToIncentive',
            idProp: 'syncedIncentiveId',
            createdBy: actorName,
            createdAt: new Date().toISOString(),
          });
          showToast('नेटवर्क कमज़ोर होने से इंसेंटिव एंट्री सुरक्षित कतार में रखी गई — इंटरनेट जुड़ते ही अपने-आप दर्ज हो जाएगी।', 'info');
        } else {
          console.error('Difference incentive transfer failed:', err);
          if (targetRider) {
            persistUpdatedRiderLocalOnly(targetRider);
          }
          showToast(formatProtectedLedgerError(err, userId).friendlyHindiMessage, 'error');
        }
      } finally {
        markTransferInFlight(flightKey, false);
        syncingKeysRef.current.delete(lockKey);
      }
    })();
  };

  // Day Reconciled / Tally Complete Status Check
  const isDayReconciled = useMemo(() => {
    if (gridEntries.length === 0) return false;
    return gridEntries.every((e) => e.status === 'verified' || e.status === 'locked');
  }, [gridEntries]);

  // Toggle Day Reconciled / Tally Complete
  const handleToggleDayReconciled = async () => {
    if (gridEntries.length === 0) {
      showToast('⚠️ इस तारीख के लिए कोई रिकॉर्ड नहीं है।', 'info');
      return;
    }
    const nextStatus = isDayReconciled ? 'submitted' : 'verified';
    const updated = gridEntries.map((e) => ({
      ...e,
      status: nextStatus as any,
      verifiedAt: nextStatus === 'verified' ? new Date().toISOString() : undefined,
      verifiedBy: nextStatus === 'verified' ? activeUser.name : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: activeUser.name,
    }));
    setGridEntries(updated);
    await saveCodDailyEntries(userId, selectedDate, updated);
    if (nextStatus === 'verified') {
      showToast(`✅ तारीख ${formatDateDisplay(selectedDate)} का हिसाब पूर्ण व टैली (Reconciled & Done) मार्क हो गया!`, 'success');
    } else {
      showToast(`दिनांक ${formatDateDisplay(selectedDate)} का हिसाब अन-टैली (Pending) कर दिया गया।`, 'info');
    }
  };

  // Clear Shortage for Field
  const handleClearShortage = async (riderId: string, field: 'company1' | 'company2' | 'cash' | 'online') => {
    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const fieldLabel = field === 'company1' ? settings.company1Name : field === 'company2' ? settings.company2Name : field === 'cash' ? 'Cash Deposit' : 'Online Deposit';

    if (!checkFieldVerificationPermission(field)) {
      showToast(`⚠️ Permission Denied: You cannot clear shortage for ${fieldLabel}.`, 'error');
      return;
    }

    const reportedProp = (field === 'company1' ? 'company1Amount' : field === 'company2' ? 'company2Amount' : field === 'cash' ? 'cashDeposit' : 'onlineDeposit') as keyof CodDailyEntry;
    const shortageProp = `${field}Shortage` as keyof CodDailyEntry;
    const surplusProp = `${field}Surplus` as keyof CodDailyEntry;
    const actualProp = `${field}ActualReceived` as keyof CodDailyEntry;
    const notesProp = `${field}ShortageNotes` as keyof CodDailyEntry;
    const flaggedByProp = `${field}ShortageFlaggedBy` as keyof CodDailyEntry;
    const flaggedAtProp = `${field}ShortageFlaggedAt` as keyof CodDailyEntry;

    const previousShortage = Number(targetRow[shortageProp]) || 0;
    const reportedAmount = Number(targetRow[reportedProp]) || 0;

    const updatedEntries = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        [shortageProp]: 0,
        [surplusProp]: 0,
        [actualProp]: reportedAmount,
        [notesProp]: '',
        [flaggedByProp]: '',
        [flaggedAtProp]: '',
        updatedAt: new Date().toISOString(),
        updatedBy: activeUser.name,
      };
    });

    setGridEntries(updatedEntries);
    await saveCodDailyEntries(userId, selectedDate, updatedEntries);

    // Audit Log
    recordCodAuditLog(userId, {
      changedBy: activeUser.name,
      role: activeUser.role,
      riderId: targetRow.riderId,
      riderName: targetRow.riderName,
      date: targetRow.date,
      field: `${field.toUpperCase()} Shortage Cleared`,
      previousValue: `Short: ₹${previousShortage}`,
      newValue: 'Shortage Cleared (₹0)',
      notes: `Shortage resolved/cleared by ${activeUser.name}`,
    }).then(() => {
      loadCodAuditLogs(userId).then(setAuditLogs);
    });

    if (shortageModal) setShortageModal(null);
    showToast(`✅ Shortage cleared for ${fieldLabel}!`, 'success');
  };

  // Submit Rider Row
  const handleSubmitRow = async (riderId: string) => {
    const updated = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        status: 'submitted' as const,
        isCashLocked: true,
        cashLockedAt: new Date().toISOString(),
        cashLockedBy: activeUser.name,
        submittedAt: new Date().toISOString(),
        submittedBy: activeUser.name,
      };
    });
    setGridEntries(updated);
    await saveCodDailyEntries(userId, selectedDate, updated);
    showToast(`COD submitted for rider row! Cash is auto-locked.`, 'success');
  };

  // Day-End Lock (Hub Incharge only)
  const handleToggleDayLock = async () => {
    if (!isOwnerOrMasterAdmin) {
      showToast('Only the Hub Incharge / Owner can lock or unlock the day.', 'error');
      return;
    }

    const nextStatus = isDayLocked ? ('verified' as const) : ('locked' as const);
    const updated = gridEntries.map((row) => ({
      ...row,
      status: nextStatus,
      lockedAt: nextStatus === 'locked' ? new Date().toISOString() : undefined,
    }));

    setGridEntries(updated);
    await saveCodDailyEntries(userId, selectedDate, updated);
    showToast(
      nextStatus === 'locked'
        ? `🔒 Day ${formatDateDisplay(selectedDate)} successfully locked!`
        : `🔓 Day ${formatDateDisplay(selectedDate)} unlocked for edits.`,
      'info'
    );
  };

  // Switch Persona by 4-digit PIN verification
  const handlePinLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');

    const cleanPin = inputPin.trim();
    if (cleanPin.length !== 4) {
      setPinError('Please enter a valid 4-digit numeric PIN.');
      return;
    }

    // Owner master bypass (Owner PIN: 9999 or any match for Super Admin)
    if (cleanPin === '9999' || isSuperAdmin) {
      setActiveUser({
        id: 'owner',
        name: 'Hub Incharge (Master Admin)',
        role: 'hub_incharge',
      });
      setIsPinModalOpen(false);
      setInputPin('');
      showToast('Logged in as Hub Incharge (Master Admin)', 'success');
      return;
    }

    const found = staffUsers.find((s) => s.pin === cleanPin && s.isActive);
    if (found) {
      setActiveUser({
        id: found.id,
        name: found.name,
        role: found.role,
        riderId: found.riderId,
      });
      setIsPinModalOpen(false);
      setInputPin('');
      showToast(`Welcome ${found.name}! Active role: ${found.role.replace('_', ' ').toUpperCase()}`, 'success');
    } else {
      setPinError('Invalid 4-digit PIN. Please contact Hub Incharge.');
    }
  };

  // 4. Handle Add Staff Member Form Submission
  const handleAddStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewStaffError('');

    if (!newStaffName.trim()) {
      setNewStaffError('Please enter the full name.');
      return;
    }

    const cleanPhone = cleanPhoneNumber(newStaffPhone);
    if (!isValidIndianPhone(cleanPhone)) {
      setNewStaffError('Please enter a valid 10-digit Indian mobile number (e.g. 9876543210)');
      return;
    }

    if (newStaffPin.trim().length !== 4 || !/^\d{4}$/.test(newStaffPin.trim())) {
      setNewStaffError('Please enter a 4-digit numeric PIN.');
      return;
    }

    const createdStaff = createNewStaffUser({
      name: newStaffName,
      phone: cleanPhone,
      role: newStaffRole,
      pin: newStaffPin.trim(),
      canVerifyCod: newStaffCanVerifyCod,
      canVerifyCash: newStaffCanVerifyCash,
      canVerifyOnline: newStaffCanVerifyOnline,
      canEditEntries: newStaffCanEditEntries,
    });

    const updatedList = [createdStaff, ...staffUsers];
    setStaffUsers(updatedList);
    await saveCodStaffUsers(userId, updatedList);

    // Reset Form
    setNewStaffName('');
    setNewStaffPhone('');
    setNewStaffPin('');
    setIsAddStaffModalOpen(false);
    showToast(`✅ Added ${createdStaff.name} as ${createdStaff.role.replace('_', ' ').toUpperCase()}!`, 'success');
  };

  // Save Staff Permissions List
  const handleSaveStaffAccess = async () => {
    setIsSaving(true);
    try {
      await saveCodStaffUsers(userId, staffUsers);
      showToast('Staff & Rider PIN access permissions saved!', 'success');
    } catch (err) {
      showToast('Failed to save staff permissions.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Save Company Configurations & Hub UPI ID
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUpi = tempHubUpiId.trim();
    const updated: CodSettings = {
      ...settings,
      company1Name: tempCompany1.trim() || 'Valmo COD',
      company2Name: tempCompany2.trim() || 'Xpressbees COD',
      defaultLockTime: tempLockTime.trim() || '23:00',
      hubUpiId: cleanUpi,
    };
    setSettings(updated);
    await saveCodSettings(userId, updated);

    if (db && userId && userId !== 'guest') {
      try {
        const todayDate = getTodayDateString();
        const updates: Promise<any>[] = [
          setDoc(doc(db, 'hubs', userId, 'daily_cod_sheets', todayDate), { hubUpiId: cleanUpi }, { merge: true }),
          setDoc(doc(db, 'hubs', userId), { hubUpiId: cleanUpi }, { merge: true }),
          setDoc(doc(db, 'all_users', userId), { 'rateConfig.hubUpiId': cleanUpi, hubUpiId: cleanUpi }, { merge: true }),
        ];
        if (selectedDate && selectedDate !== todayDate) {
          updates.push(
            setDoc(doc(db, 'hubs', userId, 'daily_cod_sheets', selectedDate), { hubUpiId: cleanUpi }, { merge: true })
          );
        }
        await Promise.all(updates);
      } catch (err) {
        console.warn('Sync hubUpiId error:', err);
      }
    }

    showToast('हब सेटिंग्स, कंपनी नाम व कलेक्शन UPI ID सफलतापूर्वक सेव हो गई!', 'success');
  };

  // Toggle Feature Flag (Super Admin / Owner)
  const handleToggleFeatureFlag = async () => {
    const nextState = !settings.isEnabled;
    const updated: CodSettings = {
      ...settings,
      isEnabled: nextState,
    };
    setSettings(updated);
    await saveCodSettings(userId, updated);
    showToast(
      nextState
        ? '✅ COD Module enabled for all workspace riders & staff!'
        : '⏸️ COD Module restricted to Super Admin only.',
      'info'
    );
  };

  // Filtered rows for Excel Grid
  const filteredRows = useMemo(() => {
    const list = gridEntries.filter((row) => {
      const matchesSearch =
        row.riderName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (row.riderPhone || '').includes(searchQuery);

      if (!matchesSearch) return false;

      if (statusFilter === 'due') return row.balance > 0;
      if (statusFilter === 'balanced') return row.balance === 0 && row.totalCod > 0;
      if (statusFilter === 'submitted') return row.status === 'submitted';
      if (statusFilter === 'verified') return row.status === 'verified' || row.status === 'locked';

      return true;
    });

    // Intelligent Sorting: Riders with recorded submissions/amounts first, then alphabetical
    return [...list].sort((a, b) => {
      const aHasData = (Number(a.totalCod) || 0) > 0 || (Number(a.totalDeposit) || 0) > 0 || a.status === 'submitted' || a.status === 'verified';
      const bHasData = (Number(b.totalCod) || 0) > 0 || (Number(b.totalDeposit) || 0) > 0 || b.status === 'submitted' || b.status === 'verified';
      if (aHasData && !bHasData) return -1;
      if (!aHasData && bHasData) return 1;
      return a.riderName.localeCompare(b.riderName);
    });
  }, [gridEntries, searchQuery, statusFilter]);

  // Aggregate Totals for Grid Footer
  const gridTotals = useMemo(() => {
    const c1 = filteredRows.reduce((sum, r) => sum + (Number(r.company1Amount) || 0), 0);
    const c2 = filteredRows.reduce((sum, r) => sum + (Number(r.company2Amount) || 0), 0);
    const totalCod = filteredRows.reduce((sum, r) => sum + (Number(r.totalCod) || 0), 0);
    const cash = filteredRows.reduce((sum, r) => sum + (Number(r.cashDeposit) || 0), 0);
    const online = filteredRows.reduce((sum, r) => sum + (Number(r.onlineDeposit) || 0), 0);
    const totalDeposit = filteredRows.reduce((sum, r) => sum + (Number(r.totalDeposit) || 0), 0);
    const balance = filteredRows.reduce((sum, r) => sum + (Number(r.balance) || 0), 0);
    const shortage = filteredRows.reduce(
      (sum, r) =>
        sum +
        ((Number(r.company1Shortage) || 0) +
          (Number(r.company2Shortage) || 0) +
          (Number(r.cashShortage) || 0) +
          (Number(r.onlineShortage) || 0)),
      0
    );

    return { c1, c2, totalCod, cash, online, totalDeposit, balance, shortage };
  }, [filteredRows]);

  // Selected Date Shortage Breakdown & Grand Total Outstanding Calculation
  const dateShortageSummary = useMemo(() => {
    const ridersWithShortage: Array<{
      row: CodDailyEntry;
      items: Array<{
        field: 'company1' | 'company2' | 'cash' | 'online';
        fieldLabel: string;
        sourceType: 'cod' | 'cash_online';
        reported: number;
        received: number;
        shortage: number;
        syncedToAdvance: boolean;
        notes?: string;
        flaggedBy?: string;
        flaggedAt?: string;
      }>;
      totalShort: number;
    }> = [];

    let grandTotalShortage = 0;

    gridEntries.forEach((row) => {
      const items: Array<{
        field: 'company1' | 'company2' | 'cash' | 'online';
        fieldLabel: string;
        sourceType: 'cod' | 'cash_online';
        reported: number;
        received: number;
        shortage: number;
        syncedToAdvance: boolean;
        notes?: string;
        flaggedBy?: string;
        flaggedAt?: string;
      }> = [];

      if (row.company1Shortage && row.company1Shortage > 0) {
        items.push({
          field: 'company1',
          fieldLabel: settings.company1Name,
          sourceType: 'cod',
          reported: row.company1Amount,
          received: row.company1ActualReceived ?? Math.max(0, row.company1Amount - row.company1Shortage),
          shortage: row.company1Shortage,
          syncedToAdvance: !!row.company1SyncedToAdvance,
          notes: row.company1ShortageNotes,
          flaggedBy: row.company1ShortageFlaggedBy,
          flaggedAt: row.company1ShortageFlaggedAt,
        });
      }

      if (row.company2Shortage && row.company2Shortage > 0) {
        items.push({
          field: 'company2',
          fieldLabel: settings.company2Name,
          sourceType: 'cod',
          reported: row.company2Amount,
          received: row.company2ActualReceived ?? Math.max(0, row.company2Amount - row.company2Shortage),
          shortage: row.company2Shortage,
          syncedToAdvance: !!row.company2SyncedToAdvance,
          notes: row.company2ShortageNotes,
          flaggedBy: row.company2ShortageFlaggedBy,
          flaggedAt: row.company2ShortageFlaggedAt,
        });
      }

      if (row.cashShortage && row.cashShortage > 0) {
        items.push({
          field: 'cash',
          fieldLabel: 'Cash Deposit',
          sourceType: 'cash_online',
          reported: row.cashDeposit,
          received: row.cashActualReceived ?? Math.max(0, row.cashDeposit - row.cashShortage),
          shortage: row.cashShortage,
          syncedToAdvance: !!row.cashSyncedToAdvance,
          notes: row.cashShortageNotes,
          flaggedBy: row.cashShortageFlaggedBy,
          flaggedAt: row.cashShortageFlaggedAt,
        });
      }

      if (row.onlineShortage && row.onlineShortage > 0) {
        items.push({
          field: 'online',
          fieldLabel: 'Online Deposit',
          sourceType: 'cash_online',
          reported: row.onlineDeposit,
          received: row.onlineActualReceived ?? Math.max(0, row.onlineDeposit - row.onlineShortage),
          shortage: row.onlineShortage,
          syncedToAdvance: !!row.onlineSyncedToAdvance,
          notes: row.onlineShortageNotes,
          flaggedBy: row.onlineShortageFlaggedBy,
          flaggedAt: row.onlineShortageFlaggedAt,
        });
      }

      if (items.length > 0) {
        const totalShort = items.reduce((sum, item) => sum + item.shortage, 0);
        grandTotalShortage += totalShort;
        ridersWithShortage.push({
          row,
          items,
          totalShort,
        });
      }
    });

    return {
      ridersWithShortage,
      grandTotalShortage,
    };
  }, [gridEntries, settings.company1Name, settings.company2Name]);

  // Active Rider Shortage Alert (Rider App Visibility)
  const activeRiderShortage = useMemo(() => {
    if (activeUser.role !== 'rider' || !activeUser.riderId) return null;
    return dateShortageSummary.ridersWithShortage.find(
      (r) => r.row.riderId === activeUser.riderId
    );
  }, [activeUser, dateShortageSummary]);

  return (
    <div 
      id="cod-standalone-subapp-root"
      className="fixed inset-0 z-[100] h-[100dvh] w-screen bg-slate-950 text-slate-100 flex flex-col font-sans overflow-hidden select-none sm:select-auto"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
    >
      {/* 1. DEDICATED TOP APP BAR FOR COD SUB-APP (Safe-area aware for Android status bar) */}
      <header
        className="bg-gradient-to-r from-emerald-950 via-slate-900 to-sky-950 px-3 pb-2.5 sm:px-5 sm:pb-3 border-b border-emerald-500/30 flex items-center justify-between gap-2 sm:gap-3 shrink-0 shadow-lg shadow-emerald-950/40 z-30"
        style={{ paddingTop: 'max(0.85rem, env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {/* Prominent Exit Button to Admin Dashboard */}
          <button
            type="button"
            id="exit-to-main-app-btn"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-emerald-300 hover:text-white border border-emerald-500/30 text-xs sm:text-sm font-bold shadow-md transition active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
            title="वापस एडमिन डैशबोर्ड (Back to Admin)"
          >
            <ArrowLeft className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="sm:hidden">वापस</span>
            <span className="hidden sm:inline">← वापस एडमिन डैशबोर्ड (Back to Admin)</span>
          </button>

          <div className="h-6 w-px bg-slate-700 hidden sm:block shrink-0" />

          {/* Title & Live Date & Role */}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h1 className="text-[11px] sm:text-base font-black text-white tracking-tight flex items-center gap-1 sm:gap-1.5 flex-wrap leading-tight">
                <span className="shrink-0">COD</span>
                <HisabKitabLabel text="हिसाब किताब" className="shrink-0" />
                <span className="shrink-0 text-emerald-300 uppercase tracking-wide">PORTAL</span>
              </h1>
              <span className="hidden md:inline-flex text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shrink-0">
                Standalone Sub-App
              </span>
              {isDayLocked && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                  <Lock className="w-3 h-3" /> <span className="hidden sm:inline">Day Locked</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-slate-400 mt-0.5">
              <span className="text-emerald-300/90 font-medium whitespace-nowrap">
                {new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              </span>
              <span>•</span>
              <span className="truncate max-w-[95px] sm:max-w-none">{hubName}</span>
            </div>
          </div>
        </div>

        {/* Top App Bar Right: Active Persona Switcher & Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Launch / Switch to Companion App (Delivery Boys & Staff) */}
          <button
            type="button"
            id="open-companion-app-top-btn"
            onClick={() => {
              const companionUrl = getRiderAppUrl();
              if (navigator.clipboard) {
                navigator.clipboard.writeText(companionUrl);
                showToast('📋 राइडर ऐप लिंक कॉपी हो गया! डिलीवरी बॉय को WhatsApp पर भेजें।', 'success');
              }
              window.location.hash = '/cod-entry';
            }}
            className="inline-flex items-center gap-1 px-2 py-1.5 sm:px-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-[11px] sm:text-xs font-bold shadow-md transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="डिलीवरी बॉय & स्टाफ मोबाइल ऐप खोलें / लिंक कॉपी करें"
          >
            <Bike className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">📱 राइडर ऐप (Companion)</span>
            <span className="sm:hidden">साथी ऐप</span>
          </button>

          {/* Active Persona Pill / Quick PIN Switch */}
          <button
            type="button"
            id="switch-cod-persona-top-btn"
            onClick={() => setIsPinModalOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1.5 sm:px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-[11px] sm:text-xs font-bold transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="Click to authenticate via 4-digit PIN"
          >
            <Key className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="hidden md:inline">User: {activeUser.name}</span>
            <span className="text-[9px] sm:text-[10px] uppercase font-mono px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              {activeUser.role === 'hub_incharge' ? 'ADMIN' : activeUser.role.replace('_', ' ')}
            </span>
          </button>

          {/* Super Admin Feature Flag Toggle */}
          {isSuperAdmin && (
            <button
              type="button"
              id="standalone-toggle-feature-flag-btn"
              onClick={handleToggleFeatureFlag}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition active:scale-95 cursor-pointer ${
                settings.isEnabled
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
              }`}
              title="Super Admin Flag: Toggle visibility for non-admin users"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{settings.isEnabled ? 'Public to Staff' : 'Admin Only'}</span>
            </button>
          )}

          {/* Quick Export in Top Bar */}
          <button
            type="button"
            onClick={async () => {
              try {
                await exportCodGridToCSV(selectedDate, gridEntries, settings.company1Name, settings.company2Name, hubName);
                showToast(`✅ ${formatDateDisplay(selectedDate)} की COD रिपोर्ट एक्सपोर्ट तैयार है!`, 'success');
              } catch (err: any) {
                showToast(err?.message || 'COD रिपोर्ट एक्सपोर्ट करने में त्रुटि हुई।', 'error');
              }
            }}
            className="p-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white transition active:scale-95 cursor-pointer shrink-0"
            title="Export Excel / CSV Sheet"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Toast Alert */}
      {toastMessage && (
        <div className={`px-4 py-2 text-xs font-bold flex items-center justify-between border-b shrink-0 z-40 ${
          toastMessage.type === 'error'
            ? 'bg-rose-950/90 text-rose-200 border-rose-800'
            : toastMessage.type === 'info'
            ? 'bg-sky-950/90 text-sky-200 border-sky-800'
            : 'bg-emerald-950/90 text-emerald-200 border-emerald-800'
        }`}>
          <span>{toastMessage.text}</span>
          <button onClick={() => setToastMessage(null)} className="p-0.5 hover:opacity-80">
            ✕
          </button>
        </div>
      )}

      {/* 2. SUB-APP MAIN VIEWPORT */}
      <main className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">
        
        {/* TAB 1: [📊 दैनिक COD शीट] VIEW-FIRST MULTI-COMPANY EXCEL GRID */}
        {activeTab === 'grid' && (
          <div className="space-y-3 max-w-7xl mx-auto">
            
            {/* 3. Fail-Safe Automated Historical Date Lock Banner */}
            {isHistoricalDate && (
              <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-500/50 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <span className="font-bold text-amber-300">
                      📅 Historical Date Safeguard: {formatDateDisplay(selectedDate)} (Read-Only Mode)
                    </span>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      All past dates are strictly locked against edits for riders and staff. Only the Hub Owner can grant a temporary unlock.
                    </p>
                  </div>
                </div>

                {isOwnerOrMasterAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setOwnerTemporaryUnlock(!ownerTemporaryUnlock);
                      showToast(
                        !ownerTemporaryUnlock
                          ? `🔓 Owner Temporary Unlock active for ${formatDateDisplay(selectedDate)}`
                          : `🔒 Historical read-only safeguard re-engaged.`,
                        'info'
                      );
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition shrink-0 cursor-pointer ${
                      ownerTemporaryUnlock
                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 hover:bg-rose-500/30'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30'
                    }`}
                  >
                    {ownerTemporaryUnlock ? 'Re-Lock Past Date' : 'Grant Temporary Unlock (Owner)'}
                  </button>
                )}
              </div>
            )}

            {/* 2. Rider App Visibility: Real-Time Shortage Alert Banner for Authenticated Rider */}
            {activeRiderShortage && (
              <div 
                id="rider-shortage-alert-banner"
                className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-rose-950/90 via-slate-900 to-amber-950/90 border-2 border-rose-500/70 shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in"
              >
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-400 shrink-0 border border-rose-500/40">
                    <AlertTriangle className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-black text-rose-200">
                        🚨 ध्यान दें: आपके दैनिक हिसाब में शॉर्टेज दर्ज की गई है! (Shortage Notice)
                      </h3>
                      <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-rose-500/30 text-rose-300 border border-rose-500/60 font-mono">
                        कुल कमी: -{formatINR(activeRiderShortage.totalShort)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1">
                      हब प्रबंधन द्वारा सत्यापन के दौरान निम्नलिखित राशि कम प्राप्त हुई है। कृपया तुरंत हब काउंटर पर संपर्क करें:
                    </p>
                    <div className="flex items-center gap-2 flex-wrap mt-2">
                      {activeRiderShortage.items.map((item, idx) => (
                        <span key={idx} className="text-[11px] font-bold px-2 py-1 rounded-lg bg-slate-950/90 text-rose-300 border border-rose-500/40 flex items-center gap-1.5 font-mono">
                          <span className="text-slate-400 font-sans">{item.fieldLabel}:</span>
                          <span>-₹{item.shortage}</span>
                          <span className="text-slate-500 text-[10px] font-sans font-normal">
                            (जमा होना था: ₹{item.reported} | मिला: ₹{item.received})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Date Selector Bar */}
            <div className="p-3 rounded-2xl bg-slate-900/95 border border-slate-800 shadow-md flex flex-col gap-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-emerald-400" />
                    <span>तारीख चुनें (Select Date):</span>
                  </span>
                  <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    {formatDateDisplay(selectedDate)}
                  </span>
                </div>

                {/* Quick Date Pills: Today, Yesterday, Day Before, Custom Picker */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleDateChange(getTodayDateString())}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                      selectedDate === getTodayDateString()
                        ? 'bg-emerald-600 text-white shadow-md ring-2 ring-emerald-400/50'
                        : 'bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700'
                    }`}
                  >
                    <span>आज (Today)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDateChange(getDaysAgoDateString(1))}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      selectedDate === getDaysAgoDateString(1)
                        ? 'bg-amber-600 text-white shadow-md ring-2 ring-amber-400/50 font-black'
                        : 'bg-amber-950/40 hover:bg-amber-900/50 text-amber-300 border border-amber-600/50'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>कल (Yesterday - {formatDateDisplay(getDaysAgoDateString(1))})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDateChange(getDaysAgoDateString(2))}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                      selectedDate === getDaysAgoDateString(2)
                        ? 'bg-blue-600 text-white shadow-md'
                        : 'bg-slate-800 hover:bg-slate-750 text-slate-400 border border-slate-700'
                    }`}
                  >
                    <span>परसों</span>
                  </button>

                  <div className="flex items-center gap-1 ml-1">
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(e) => handleDateChange(e.target.value)}
                      className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-emerald-500 font-medium cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Informative banner when viewing yesterday or past date */}
              {selectedDate === getDaysAgoDateString(1) && (
                <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      <strong>कल का हिसाब किताब (Yesterday's Sheet - {formatDateDisplay(selectedDate)}):</strong>{' '}
                      कुल <strong>{filteredRows.filter(r => (r.totalCod || 0) > 0 || (r.totalDeposit || 0) > 0 || r.status === 'submitted' || r.status === 'verified' || r.status === 'locked').length}</strong> राइडर्स का पूरा हिसाब दर्ज है।
                    </span>
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                    सुरक्षित व सत्यापित ✓
                  </span>
                </div>
              )}
            </div>

            {/* Search and Filters Toolbar */}
            <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-3">

              {/* Filter and Lock Buttons */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search rider..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8 pr-3 py-1 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 w-36 sm:w-44"
                  />
                </div>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1 text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
                >
                  <option value="all">All ({gridEntries.length})</option>
                  <option value="due">Pending Due</option>
                  <option value="balanced">Balanced (₹0)</option>
                  <option value="submitted">Submitted</option>
                  <option value="verified">Verified</option>
                </select>

                {/* Day-End Lock Toggle (Incharge only) */}
                {isOwnerOrMasterAdmin && (
                  <button
                    type="button"
                    id="standalone-toggle-day-lock-btn"
                    onClick={handleToggleDayLock}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold transition active:scale-95 cursor-pointer ${
                      isDayLocked
                        ? 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-black shadow-md'
                        : 'bg-rose-600 hover:bg-rose-500 text-white shadow-md'
                    }`}
                    title={isDayLocked ? 'Click to Unlock Day' : 'Lock entire day from edits'}
                  >
                    {isDayLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>{isDayLocked ? 'Unlock Day' : 'Day-End Lock'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Responsive View-First Excel Table with Verification Checkmarks */}
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/95 shadow-2xl scrollbar-thin">
              <table className="w-full text-left text-xs border-collapse min-w-[1020px]">
                <thead>
                  <tr className="bg-slate-800 text-slate-200 border-b border-slate-700 text-[11px] font-bold uppercase tracking-wider">
                    <th className="p-3 sticky left-0 z-30 bg-slate-900 border-r border-slate-800 shadow-md min-w-[165px]">
                      Rider Name
                    </th>
                    <th className="p-3 min-w-[145px] text-sky-300">
                      {settings.company1Name} (₹)
                    </th>
                    <th className="p-3 min-w-[145px] text-amber-300">
                      {settings.company2Name} (₹)
                    </th>
                    <th className="p-3 min-w-[115px] bg-slate-800/60 text-emerald-300">
                      Total COD (₹)
                    </th>
                    <th className="p-3 min-w-[135px] text-emerald-400">
                      Cash Deposit (₹)
                    </th>
                    <th className="p-3 min-w-[135px] text-purple-400">
                      Online Deposit (₹)
                    </th>
                    <th className="p-3 min-w-[115px] bg-slate-800/60 text-indigo-300">
                      Total Deposit (₹)
                    </th>
                    <th className="p-3 min-w-[130px] text-center">
                      Difference / Balance
                    </th>
                    <th className="p-3 min-w-[85px] text-slate-400">
                      Status
                    </th>
                    <th className="p-3 min-w-[125px] text-right">
                      Action
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-800/80">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-10 text-center text-slate-400">
                        No rider COD records found for this date.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const isSelfRider = activeUser.role === 'rider' && activeUser.riderId === row.riderId;
                      const isEditingThisRow = editingRiderId === row.riderId;
                      
                      // Row Edit Permissions:
                      // Riders can only edit their own row on today's date if Day-End lock is not active.
                      // Hub Owner can edit any date if temporary unlock is granted or day is not locked.
                      const canEditThisRow = !isGridLocked && (
                        canUserEditEntries ||
                        (isSelfRider && !isHistoricalDate)
                      );

                      // Display values when editing vs viewing
                      const displayC1 = isEditingThisRow && editRowForm ? editRowForm.company1Amount : row.company1Amount;
                      const displayC2 = isEditingThisRow && editRowForm ? editRowForm.company2Amount : row.company2Amount;
                      const displayCash = isEditingThisRow && editRowForm ? editRowForm.cashDeposit : row.cashDeposit;
                      const displayOnline = isEditingThisRow && editRowForm ? editRowForm.onlineDeposit : row.onlineDeposit;
                      const computedTotalCod = displayC1 + displayC2;
                      const computedTotalDeposit = displayCash + displayOnline;
                      const computedBalance = computedTotalCod - computedTotalDeposit;

                      const cleanRowPhone = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
                      const isListedInHubRiders = activeTenantRiders.some((r) => {
                        if (r.id === row.riderId) return true;
                        const rp = (r.phone || '').replace(/\D/g, '').slice(-10);
                        return Boolean(cleanRowPhone && rp && cleanRowPhone === rp);
                      });

                      return (
                        <tr
                          key={row.riderId}
                          className={`transition ${
                            isEditingThisRow
                              ? 'bg-slate-850/90 ring-1 ring-emerald-500/50'
                              : isSelfRider
                              ? 'bg-emerald-950/25'
                              : !isListedInHubRiders
                              ? 'bg-rose-950/15 hover:bg-rose-950/25'
                              : 'hover:bg-slate-800/40'
                          }`}
                        >
                          {/* 1. Rider Name */}
                          <td className="p-3 sticky left-0 z-20 bg-slate-900 border-r border-slate-800 shadow-sm">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 rounded-lg bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center font-bold text-xs shrink-0">
                                {row.riderName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-white truncate text-xs flex items-center gap-1.5 flex-wrap">
                                  <span>{row.riderName}</span>
                                  {isSelfRider && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-extrabold">
                                      YOU
                                    </span>
                                  )}
                                  {!isListedInHubRiders && (
                                    <span
                                      className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold"
                                      title="यह राइडर Riders टैब में सक्रिय नहीं है (लिस्ट से बाहर) — चाहें तो हटाएं बटन से साफ़ करें"
                                    >
                                      लिस्ट से बाहर
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {row.riderPhone || 'No Phone'}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 2. Company 1 COD (Clean Text or Input when editing, with Checkmark & Shortage Flag) */}
                          <td className={`p-2.5 transition ${row.company1Shortage && row.company1Shortage > 0 ? 'bg-rose-950/30 ring-1 ring-rose-500/40' : ''}`}>
                            {isEditingThisRow ? (
                              <div>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={editRowForm?.company1Amount || ''}
                                  onChange={(e) =>
                                    setEditRowForm((prev) => prev && { ...prev, company1Amount: Math.max(0, parseFloat(e.target.value) || 0) })
                                  }
                                  placeholder="0"
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-sky-200 font-mono font-bold focus:outline-none focus:border-sky-500"
                                />
                                {row.company1Shortage && row.company1Shortage > 0 && (
                                  <span className="text-[9px] text-rose-400 font-mono mt-0.5 block">
                                    ⚠️ Short: ₹{row.company1Shortage}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex flex-col min-w-0">
                                  <span className="font-mono font-bold text-sky-200 text-xs">
                                    {formatINR(row.company1Amount)}
                                  </span>
                                  {row.company1Shortage && row.company1Shortage > 0 && (
                                    <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                      <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-rose-300 bg-rose-500/25 px-1 py-0.2 rounded border border-rose-500/40">
                                        <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                        <span>Short: ₹{row.company1Shortage}</span>
                                      </span>
                                      <span className="text-[9px] text-slate-400 font-mono hidden sm:inline">
                                        (Recv: ₹{row.company1ActualReceived ?? Math.max(0, row.company1Amount - row.company1Shortage)})
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Verification Checkmark */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleVerifyAmount(row.riderId, 'company1')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.company1Verified
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 hover:bg-emerald-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                                    }`}
                                    title={
                                      row.company1Verified
                                        ? `✓ Verified by ${row.company1VerifiedBy || 'Staff'} on ${row.company1VerifiedAt ? new Date(row.company1VerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`
                                        : `Click to verify ${settings.company1Name}`
                                    }
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>

                                  {/* Shortage Flag Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShortageModal(row, 'company1')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.company1Shortage && row.company1Shortage > 0
                                        ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60 hover:bg-rose-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-amber-400 hover:border-amber-500/40'
                                    }`}
                                    title={
                                      row.company1Shortage && row.company1Shortage > 0
                                        ? `⚠️ Short: ₹${row.company1Shortage} in ${settings.company1Name} (Received: ₹${row.company1ActualReceived ?? (row.company1Amount - row.company1Shortage)}). Click to update/clear.`
                                        : `Flag Shortage in ${settings.company1Name}`
                                    }
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 3. Company 2 COD */}
                          <td className={`p-2.5 transition ${row.company2Shortage && row.company2Shortage > 0 ? 'bg-rose-950/30 ring-1 ring-rose-500/40' : ''}`}>
                            {isEditingThisRow ? (
                              <div>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={editRowForm?.company2Amount || ''}
                                  onChange={(e) =>
                                    setEditRowForm((prev) => prev && { ...prev, company2Amount: Math.max(0, parseFloat(e.target.value) || 0) })
                                  }
                                  placeholder="0"
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-amber-200 font-mono font-bold focus:outline-none focus:border-amber-500"
                                />
                                {row.company2Shortage && row.company2Shortage > 0 && (
                                  <span className="text-[9px] text-rose-400 font-mono mt-0.5 block">
                                    ⚠️ Short: ₹{row.company2Shortage}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex flex-col min-w-0">
                                  <span className="font-mono font-bold text-amber-200 text-xs">
                                    {formatINR(row.company2Amount)}
                                  </span>
                                  {row.company2Shortage && row.company2Shortage > 0 && (
                                    <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                      <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-rose-300 bg-rose-500/25 px-1 py-0.2 rounded border border-rose-500/40">
                                        <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                        <span>Short: ₹{row.company2Shortage}</span>
                                      </span>
                                      <span className="text-[9px] text-slate-400 font-mono hidden sm:inline">
                                        (Recv: ₹{row.company2ActualReceived ?? Math.max(0, row.company2Amount - row.company2Shortage)})
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Verification Checkmark */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleVerifyAmount(row.riderId, 'company2')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.company2Verified
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 hover:bg-emerald-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                                    }`}
                                    title={
                                      row.company2Verified
                                        ? `✓ Verified by ${row.company2VerifiedBy || 'Staff'} on ${row.company2VerifiedAt ? new Date(row.company2VerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`
                                        : `Click to verify ${settings.company2Name}`
                                    }
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>

                                  {/* Shortage Flag Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShortageModal(row, 'company2')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.company2Shortage && row.company2Shortage > 0
                                        ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60 hover:bg-rose-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-amber-400 hover:border-amber-500/40'
                                    }`}
                                    title={
                                      row.company2Shortage && row.company2Shortage > 0
                                        ? `⚠️ Short: ₹${row.company2Shortage} in ${settings.company2Name} (Received: ₹${row.company2ActualReceived ?? (row.company2Amount - row.company2Shortage)}). Click to update/clear.`
                                        : `Flag Shortage in ${settings.company2Name}`
                                    }
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 4. Total COD (Auto-calculated) */}
                          <td className="p-3 font-mono font-black text-emerald-300 bg-slate-950/70 text-xs">
                            {formatINR(computedTotalCod)}
                          </td>

                          {/* 5. Cash Deposit */}
                          <td className={`p-2.5 transition ${row.cashShortage && row.cashShortage > 0 ? 'bg-rose-950/30 ring-1 ring-rose-500/40' : ''}`}>
                            {isEditingThisRow ? (
                              <div>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    disabled={isSelfRider && Boolean(row.isCashLocked)}
                                    value={editRowForm?.cashDeposit || ''}
                                    onChange={(e) =>
                                      setEditRowForm((prev) => prev && { ...prev, cashDeposit: Math.max(0, parseFloat(e.target.value) || 0) })
                                    }
                                    placeholder="0"
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-emerald-200 font-mono font-bold focus:outline-none focus:border-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSelfRider && Boolean(row.isCashLocked)}
                                    onClick={() => setDenomModalRider({ rider: row, denom: editRowForm?.cashDenomination || row.cashDenomination || null })}
                                    className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                    title={isSelfRider && Boolean(row.isCashLocked) ? "🔒 Cash Locked by Hub Admin" : "कैश नोटों का विवरण (Cash Denomination)"}
                                  >
                                    <Banknote className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {isSelfRider && Boolean(row.isCashLocked) && (
                                  <span className="text-[9px] text-amber-400 font-medium mt-0.5 block leading-tight">
                                    🔒 कैश सबमिट हो चुका है और अपने-आप लॉक हो गया है। इसमें सुधार के लिए हब एडमिन/स्टाफ़ से अनलॉक कराएं।
                                  </span>
                                )}
                                {editRowForm?.cashDenomination && (editRowForm.cashDenomination.totalNotes || editRowForm.cashDenomination.total) ? (
                                  <span className="text-[9px] text-emerald-400 font-mono mt-0.5 block">
                                    ✓ {editRowForm.cashDenomination.totalNotes} नोट (₹{editRowForm.cashDenomination.total})
                                  </span>
                                ) : null}
                                {row.cashShortage && row.cashShortage > 0 && (
                                  <span className="text-[9px] text-rose-400 font-mono mt-0.5 block">
                                    ⚠️ Short: ₹{row.cashShortage}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex flex-col min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-bold text-emerald-200 text-xs">
                                      {formatINR(row.cashDeposit)}
                                    </span>
                                    {row.cashDenomination && (row.cashDenomination.totalNotes || row.cashDenomination.total) ? (
                                      <button
                                        type="button"
                                        onClick={() => setAuditDenomRider(row)}
                                        className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-bold border border-emerald-500/40 cursor-pointer"
                                        title="कैश नोट विवरण देखें (Denomination Audit)"
                                      >
                                        <Banknote className="w-2.5 h-2.5" />
                                        <span>{row.cashDenomination.totalNotes || ''}</span>
                                      </button>
                                    ) : null}
                                  </div>
                                  {row.cashShortage && row.cashShortage > 0 && (
                                    <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                      <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-rose-300 bg-rose-500/25 px-1 py-0.2 rounded border border-rose-500/40">
                                        <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                        <span>Short: ₹{row.cashShortage}</span>
                                      </span>
                                      <span className="text-[9px] text-slate-400 font-mono hidden sm:inline">
                                        (Recv: ₹{row.cashActualReceived ?? Math.max(0, row.cashDeposit - row.cashShortage)})
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* 🔒 / 🔓 Cash Lock Indicator & Admin/Staff Manual Override */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCashLock(row.riderId)}
                                    disabled={!checkFieldVerificationPermission('cash')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 ${
                                      row.isCashLocked
                                        ? 'bg-amber-500/25 text-amber-300 border border-amber-500/50 hover:bg-amber-500/35'
                                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                                    } ${!checkFieldVerificationPermission('cash') ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
                                    title={
                                      !checkFieldVerificationPermission('cash')
                                        ? row.isCashLocked
                                          ? '🔒 कैश लॉक है (अनलॉक हेतु एडमिन से संपर्क करें)'
                                          : '🔓 कैश अनलॉक है'
                                        : row.isCashLocked
                                        ? '🔒 Cash Locked. Click to unlock for rider.'
                                        : '🔓 Cash Unlocked. Click to lock.'
                                    }
                                  >
                                    <span>{row.isCashLocked ? '🔒' : '🔓'}</span>
                                  </button>

                                  {/* Verification Checkmark */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleVerifyAmount(row.riderId, 'cash')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.cashVerified
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 hover:bg-emerald-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                                    }`}
                                    title={
                                      row.cashVerified
                                        ? `✓ Verified by ${row.cashVerifiedBy || 'Staff'} on ${row.cashVerifiedAt ? new Date(row.cashVerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`
                                        : 'Click to verify Cash Deposit'
                                    }
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>

                                  {/* Shortage Flag Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShortageModal(row, 'cash')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.cashShortage && row.cashShortage > 0
                                        ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60 hover:bg-rose-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-amber-400 hover:border-amber-500/40'
                                    }`}
                                    title={
                                      row.cashShortage && row.cashShortage > 0
                                        ? `⚠️ Short: ₹${row.cashShortage} in Cash Deposit (Received: ₹${row.cashActualReceived ?? (row.cashDeposit - row.cashShortage)}). Click to update/clear.`
                                        : 'Flag Shortage in Cash Deposit'
                                    }
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 6. Online Deposit */}
                          <td className={`p-2.5 transition ${row.onlineShortage && row.onlineShortage > 0 ? 'bg-rose-950/30 ring-1 ring-rose-500/40' : ''}`}>
                            {isEditingThisRow ? (
                              <div>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={editRowForm?.onlineDeposit || ''}
                                  onChange={(e) =>
                                    setEditRowForm((prev) => prev && { ...prev, onlineDeposit: Math.max(0, parseFloat(e.target.value) || 0) })
                                  }
                                  placeholder="0"
                                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-purple-200 font-mono font-bold focus:outline-none focus:border-purple-500"
                                />
                                {row.onlineShortage && row.onlineShortage > 0 && (
                                  <span className="text-[9px] text-rose-400 font-mono mt-0.5 block">
                                    ⚠️ Short: ₹{row.onlineShortage}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex flex-col min-w-0">
                                  <span className="font-mono font-bold text-purple-200 text-xs">
                                    {formatINR(row.onlineDeposit)}
                                  </span>
                                  {row.onlineShortage && row.onlineShortage > 0 && (
                                    <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                      <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-rose-300 bg-rose-500/25 px-1 py-0.2 rounded border border-rose-500/40">
                                        <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                        <span>Short: ₹{row.onlineShortage}</span>
                                      </span>
                                      <span className="text-[9px] text-slate-400 font-mono hidden sm:inline">
                                        (Recv: ₹{row.onlineActualReceived ?? Math.max(0, row.onlineDeposit - row.onlineShortage)})
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Verification Checkmark */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleVerifyAmount(row.riderId, 'online')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.onlineVerified
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 hover:bg-emerald-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                                    }`}
                                    title={
                                      row.onlineVerified
                                        ? `✓ Verified by ${row.onlineVerifiedBy || 'Staff'} on ${row.onlineVerifiedAt ? new Date(row.onlineVerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`
                                        : 'Click to verify Online UPI/QR Deposit'
                                    }
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>

                                  {/* Shortage Flag Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShortageModal(row, 'online')}
                                    className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 cursor-pointer ${
                                      row.onlineShortage && row.onlineShortage > 0
                                        ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60 hover:bg-rose-500/35'
                                        : 'bg-slate-800 text-slate-500 border border-slate-700 hover:text-amber-400 hover:border-amber-500/40'
                                    }`}
                                    title={
                                      row.onlineShortage && row.onlineShortage > 0
                                        ? `⚠️ Short: ₹${row.onlineShortage} in Online Deposit (Received: ₹${row.onlineActualReceived ?? (row.onlineDeposit - row.onlineShortage)}). Click to update/clear.`
                                        : 'Flag Shortage in Online Deposit'
                                    }
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 7. Total Deposit (Auto-calculated) */}
                          <td className="p-3 font-mono font-black text-indigo-300 bg-slate-950/70 text-xs">
                            {formatINR(computedTotalDeposit)}
                          </td>

                          {/* 8. Difference / Balance (Clickable: Shortage -> Advance, Surplus -> Incentive with SMS) */}
                          <td className="p-3 text-center">
                            {computedBalance === 0 ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                ✓ Tally / ₹0
                              </span>
                            ) : computedBalance > 0 ? (
                              row.balanceSyncedToAdvance ? (
                                <span 
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-xs"
                                  title={`${formatINR(computedBalance)} शॉर्टेज एडवांस टैब में दिनांक ${formatDateDisplay(selectedDate)} पर दर्ज हो चुका है`}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  <span>✓ एडवांस में दर्ज ({formatINR(computedBalance)})</span>
                                </span>
                              ) : isTransferInQueueOrFlight(row, 'balance', 'advance') ? (
                                <span
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-xs"
                                  title="एंट्री सुरक्षित कतार में है — नेटवर्क ठीक होते ही अपने-आप पक्की दर्ज हो जाएगी"
                                >
                                  <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
                                  <span>⏳ सिंक कतार में ({formatINR(computedBalance)})</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleTransferDifferenceToAdvance(row, computedBalance)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border border-rose-500/50 hover:border-rose-400 shadow-sm transition active:scale-95 cursor-pointer group"
                                  title={`क्लिक करें: ${formatINR(computedBalance)} कम पैसा (Shortage) तुरंत एडवांस टैब में जोड़ें और SMS भेजें (तारीख: ${formatDateDisplay(selectedDate)})`}
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 group-hover:scale-110 transition shrink-0" />
                                  <span>Due: {formatINR(computedBalance)}</span>
                                  <span className="text-[9px] bg-rose-600 hover:bg-rose-500 text-white px-1.5 py-0.5 rounded font-extrabold shadow-2xs">
                                    + एडवांस
                                  </span>
                                </button>
                              )
                            ) : (
                              row.balanceSyncedToIncentive ? (
                                <span 
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 shadow-xs"
                                  title={`${formatINR(Math.abs(computedBalance))} सरप्लस इंसेंटिव टैब में दिनांक ${formatDateDisplay(selectedDate)} पर दर्ज हो चुका है`}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                  <span>✓ इंसेंटिव में दर्ज ({formatINR(Math.abs(computedBalance))})</span>
                                </span>
                              ) : isTransferInQueueOrFlight(row, 'balance', 'incentive') ? (
                                <span
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-xs"
                                  title="इंसेंटिव एंट्री सुरक्षित कतार में है — नेटवर्क ठीक होते ही अपने-आप पक्की दर्ज हो जाएगी"
                                >
                                  <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
                                  <span>⏳ सिंक कतार में ({formatINR(Math.abs(computedBalance))})</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleTransferDifferenceToIncentive(row, Math.abs(computedBalance))}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-500/20 hover:bg-blue-500/35 text-blue-300 border border-blue-500/50 hover:border-blue-400 shadow-sm transition active:scale-95 cursor-pointer group"
                                  title={`क्लिक करें: ${formatINR(Math.abs(computedBalance))} अतिरिक्त पैसा तुरंत इंसेंटिव में जोड़ें और SMS भेजें (तारीख: ${formatDateDisplay(selectedDate)})`}
                                >
                                  <ArrowRightCircle className="w-3.5 h-3.5 text-blue-400 group-hover:scale-110 transition shrink-0" />
                                  <span>Surplus: {formatINR(Math.abs(computedBalance))}</span>
                                  <span className="text-[9px] bg-blue-600 hover:bg-blue-500 text-white px-1.5 py-0.5 rounded font-extrabold shadow-2xs">
                                    + इंसेंटिव
                                  </span>
                                </button>
                              )
                            )}
                          </td>

                          {/* 9. Status */}
                          <td className="p-3">
                            <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                              row.status === 'locked'
                                ? 'bg-slate-800 text-slate-300 border-slate-700'
                                : row.status === 'verified'
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                : row.status === 'submitted'
                                ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}>
                              {row.status}
                            </span>
                          </td>

                          {/* 10. Actions (Edit vs Save/Cancel) */}
                          <td className="p-2.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {isEditingThisRow ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveRowEdit(row.riderId)}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow transition cursor-pointer"
                                    title="Save row changes"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Save</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingRiderId(null);
                                      setEditRowForm(null);
                                    }}
                                    className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition cursor-pointer"
                                    title="Cancel editing"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  {canEditThisRow && (
                                    <button
                                      type="button"
                                      onClick={() => handleStartEditRow(row)}
                                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white rounded-lg text-xs font-semibold flex items-center gap-1 border border-slate-700 transition cursor-pointer"
                                      title="Click to edit values"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Edit</span>
                                    </button>
                                  )}

                                  {isSelfRider && row.status === 'draft' && (
                                    <button
                                      type="button"
                                      onClick={() => handleSubmitRow(row.riderId)}
                                      className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg text-[11px] transition shadow cursor-pointer"
                                      title="Submit my daily collection"
                                    >
                                      Submit
                                    </button>
                                  )}

                                  {isOwnerOrMasterAdmin && (!isListedInHubRiders || (!isGridLocked && row.status !== 'locked')) && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteTarget({ kind: 'cod_row', row, isUnlisted: !isListedInHubRiders })}
                                      className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 border transition cursor-pointer ${
                                        !isListedInHubRiders
                                          ? 'bg-rose-600/25 hover:bg-rose-600 text-rose-200 hover:text-white border-rose-500/60'
                                          : 'bg-slate-800 hover:bg-rose-950/70 text-slate-400 hover:text-rose-300 border-slate-700 hover:border-rose-500/40'
                                      }`}
                                      title={!isListedInHubRiders ? 'लिस्ट से बाहर वाले इस राइडर को हमेशा के लिए हटाएं' : 'इस तारीख की शीट से एंट्री हटाएं'}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      {!isListedInHubRiders && <span>हटाएं</span>}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Summary Totals Footer Row */}
                <tfoot>
                  <tr className="bg-slate-900 border-t-2 border-emerald-500/40 font-black text-xs">
                    <td className="p-3.5 sticky left-0 z-10 bg-slate-900 text-white">
                      TOTAL SUMMARY ({filteredRows.length} Riders)
                    </td>
                    <td className="p-3 text-sky-300 font-mono">
                      <div className="font-bold text-xs">{formatINR(gridTotals.c1)}</div>
                      {filteredRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleToggleAllVerify('company1')}
                          className={`mt-1.5 w-full inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-bold border transition active:scale-95 cursor-pointer ${
                            filteredRows.every((r) => r.company1Verified)
                              ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/35'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                          }`}
                          title={`इस कॉलम के सभी (${filteredRows.length}) राइडर्स के ${settings.company1Name} पर एक साथ (✓) लगाएं या हटाएं`}
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          <span>सभी {filteredRows.every((r) => r.company1Verified) ? 'हटाएं' : '✓'}</span>
                          <span className="text-[9px] opacity-75">
                            ({filteredRows.filter((r) => r.company1Verified).length}/{filteredRows.length})
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-amber-300 font-mono">
                      <div className="font-bold text-xs">{formatINR(gridTotals.c2)}</div>
                      {filteredRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleToggleAllVerify('company2')}
                          className={`mt-1.5 w-full inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-bold border transition active:scale-95 cursor-pointer ${
                            filteredRows.every((r) => r.company2Verified)
                              ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/35'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                          }`}
                          title={`इस कॉलम के सभी (${filteredRows.length}) राइडर्स के ${settings.company2Name} पर एक साथ (✓) लगाएं या हटाएं`}
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          <span>सभी {filteredRows.every((r) => r.company2Verified) ? 'हटाएं' : '✓'}</span>
                          <span className="text-[9px] opacity-75">
                            ({filteredRows.filter((r) => r.company2Verified).length}/{filteredRows.length})
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-emerald-300 bg-slate-900 font-mono text-sm">
                      {formatINR(gridTotals.totalCod)}
                    </td>
                    <td className="p-3 text-emerald-400 font-mono">
                      <div className="font-bold text-xs">{formatINR(gridTotals.cash)}</div>
                      {filteredRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleToggleAllVerify('cash')}
                          className={`mt-1.5 w-full inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-bold border transition active:scale-95 cursor-pointer ${
                            filteredRows.every((r) => r.cashVerified)
                              ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/35'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                          }`}
                          title="इस कॉलम के सभी राइडर्स के Cash Deposit पर एक साथ (✓) लगाएं या हटाएं"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          <span>सभी {filteredRows.every((r) => r.cashVerified) ? 'हटाएं' : '✓'}</span>
                          <span className="text-[9px] opacity-75">
                            ({filteredRows.filter((r) => r.cashVerified).length}/{filteredRows.length})
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-purple-400 font-mono">
                      <div className="font-bold text-xs">{formatINR(gridTotals.online)}</div>
                      {filteredRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleToggleAllVerify('online')}
                          className={`mt-1.5 w-full inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-bold border transition active:scale-95 cursor-pointer ${
                            filteredRows.every((r) => r.onlineVerified)
                              ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/35'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-emerald-400 hover:border-emerald-500/40'
                          }`}
                          title="इस कॉलम के सभी राइडर्स के Online Deposit पर एक साथ (✓) लगाएं या हटाएं"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          <span>सभी {filteredRows.every((r) => r.onlineVerified) ? 'हटाएं' : '✓'}</span>
                          <span className="text-[9px] opacity-75">
                            ({filteredRows.filter((r) => r.onlineVerified).length}/{filteredRows.length})
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-indigo-300 bg-slate-900 font-mono text-sm">
                      {formatINR(gridTotals.totalDeposit)}
                    </td>
                    <td className="p-3 text-center font-mono">
                      <span className={`px-2.5 py-1 rounded-xl text-xs ${
                        gridTotals.balance === 0
                          ? 'bg-emerald-500/20 text-emerald-300 font-black'
                          : gridTotals.balance > 0
                          ? 'bg-rose-500/20 text-rose-300 font-black'
                          : 'bg-blue-500/20 text-blue-300 font-black'
                      }`}>
                        Net: {formatINR(gridTotals.balance)}
                      </span>
                    </td>
                    <td colSpan={2} className="p-3 text-right text-slate-300 text-[11px]">
                      {gridTotals.shortage > 0 ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <span className="text-slate-400">Total Shortage:</span>
                          <span className="font-mono text-rose-400 font-black text-xs bg-rose-500/20 px-2 py-0.5 rounded border border-rose-500/40">
                            -{formatINR(gridTotals.shortage)}
                          </span>
                        </div>
                      ) : (
                        <span>Auto-Calculated Reconciliation</span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* 2.5 DAY RECONCILED TALLY TOGGLE BAR */}
            <div className={`mt-3 p-3.5 sm:p-4 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg ${
              isDayReconciled
                ? 'bg-gradient-to-r from-emerald-950/90 via-slate-900 to-teal-950/90 border-emerald-500/70 text-emerald-100 shadow-emerald-950/40'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700 text-slate-200'
            }`}>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  id="toggle-day-reconciled-btn"
                  onClick={handleToggleDayReconciled}
                  className={`w-11 h-11 rounded-xl flex items-center justify-center font-black text-xl transition shadow-md cursor-pointer shrink-0 active:scale-95 ${
                    isDayReconciled
                      ? 'bg-emerald-500 text-white hover:bg-emerald-400 ring-4 ring-emerald-400/40 shadow-emerald-900/50'
                      : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 border border-slate-600'
                  }`}
                  title={isDayReconciled ? 'दिन का हिसाब पूर्ण चिह्नित है (अनमार्क करने हेतु क्लिक करें)' : 'दिन का हिसाब पूर्ण व टैली मार्क करने हेतु क्लिक करें'}
                >
                  {isDayReconciled ? <Check className="w-6 h-6 stroke-[3]" /> : '✓'}
                </button>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-sm sm:text-base text-white">
                      {isDayReconciled 
                        ? '✓ इस दिन का संपूर्ण हिसाब-किताब पूर्ण व टैली है (Reconciled & Done)' 
                        : 'तारीख का हिसाब मिलान पूरा करें (Mark Day as Reconciled)'}
                    </span>
                    <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${
                      isDayReconciled 
                        ? 'bg-emerald-500/30 text-emerald-300 border-emerald-400/60' 
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}>
                      {isDayReconciled ? '✓ टैली पूर्ण (VERIFIED)' : 'मिलान शेष (PENDING)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    तारीख: <strong className="text-amber-300">{formatDateDisplay(selectedDate)}</strong> • टिक लगाने से स्पष्ट रहेगा कि इस दिन का हिसाब-किताब फाइनल हो चुका है।
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleToggleDayReconciled}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition shadow-sm cursor-pointer shrink-0 active:scale-95 ${
                  isDayReconciled
                    ? 'bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 border border-emerald-500/50'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/50'
                }`}
              >
                <Check className="w-4 h-4" />
                <span>{isDayReconciled ? '✓ हिसाब मिला हुआ है' : '✓ इस दिन का हिसाब पूरा हो गया'}</span>
              </button>
            </div>

            {/* Daily Consolidated Hub Denomination Summary */}
            <div className="mt-4">
              <DailyConsolidatedDenominationSummary
                entries={filteredRows}
                selectedDate={selectedDate}
                hubName={hubName || (settings.company1Name ? `${settings.company1Name} Hub` : 'कूरियर हब')}
                isDarkTheme={true}
                hubId={userId}
                adminName={activeUser?.name || 'हब एडमिन'}
                cloudWithdrawals={sheetWithdrawals}
              />
            </div>

            {/* 3. DAILY SHORTAGE & OUTSTANDING LEDGER SUMMARY PANEL */}
            <div 
              id="daily-shortage-ledger-panel"
              className="mt-4 rounded-2xl bg-slate-900/95 border border-slate-800 p-4 sm:p-5 shadow-2xl space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/40 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                      <span>Daily Shortage & Outstanding Ledger</span>
                      <span className="text-xs font-medium text-slate-400">(दैनिक शॉर्टेज व वसूली लेज़र)</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Breakdown of short cash, online, and company collections for <strong className="text-amber-300">{formatDateDisplay(selectedDate)}</strong>
                    </p>
                  </div>
                </div>

                {/* Grand Total Shortage / Pending Recovery Badge */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-950 via-slate-900 to-amber-950 border border-rose-500/50 shadow-md">
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                      कुल दैनिक शॉर्टेज बकाया (Total Pending Recovery)
                    </span>
                    <span className="text-base sm:text-lg font-black text-rose-300 font-mono">
                      {formatINR(dateShortageSummary.grandTotalShortage)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Riders with Shortages Breakdown */}
              {dateShortageSummary.ridersWithShortage.length === 0 ? (
                <div className="p-6 text-center rounded-xl bg-slate-950/60 border border-emerald-500/30 text-xs text-emerald-400 flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-bold">
                    इस तारीख के लिए कोई शॉर्टेज नहीं है! सभी कलेक्शन 100% पूर्ण व टैली हैं। (Zero Shortages on {formatDateDisplay(selectedDate)})
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                    <span>
                      Discrepancies found across <strong className="text-rose-400">{dateShortageSummary.ridersWithShortage.length}</strong> rider(s):
                    </span>
                    <span className="text-[11px] text-amber-300">
                      Rider can view specific component short notices directly on their portal.
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {dateShortageSummary.ridersWithShortage.map(({ row, items, totalShort }) => (
                      <div
                        key={row.riderId}
                        className="p-3.5 rounded-xl bg-slate-950 border border-rose-500/40 shadow-md flex flex-col justify-between gap-3 hover:border-rose-500/60 transition"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 border-b border-slate-900 pb-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center justify-center font-bold text-xs shrink-0">
                                {row.riderName.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <h4 className="font-bold text-white text-xs flex items-center gap-1.5">
                                  <span>{row.riderName}</span>
                                  {activeUser.role === 'rider' && activeUser.riderId === row.riderId && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 font-black">
                                      YOU
                                    </span>
                                  )}
                                </h4>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {row.riderPhone || 'No Phone'}
                                </span>
                              </div>
                            </div>

                            <span className="text-xs font-black text-rose-300 font-mono bg-rose-500/20 px-2 py-0.5 rounded-lg border border-rose-500/40">
                              कुल कमी: -{formatINR(totalShort)}
                            </span>
                          </div>

                          {/* Component breakdown */}
                          <div className="mt-2.5 space-y-2">
                            {items.map((item, idx) => (
                              <div
                                key={idx}
                                className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {/* Clearly badge the shortage type: [COD शॉर्टेज] vs [कैश/ऑनलाइन शॉर्टेज] */}
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase border ${
                                        item.sourceType === 'cod'
                                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                          : 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                                      }`}
                                    >
                                      {item.sourceType === 'cod' ? '[COD शॉर्टेज]' : '[कैश/ऑनलाइन शॉर्टेज]'}
                                    </span>
                                    <span className="font-bold text-white">{item.fieldLabel}:</span>
                                    <span className="text-slate-300 font-mono">
                                      Reported ₹{item.reported} ➔ Recv/Actual ₹{item.received}
                                    </span>
                                  </div>
                                  {item.notes && (
                                    <p className="text-[10px] text-slate-400 italic truncate">
                                      विवरण: "{item.notes}"
                                    </p>
                                  )}
                                </div>
                                
                                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                  <span className="font-mono font-black text-rose-400 text-xs bg-rose-950/60 px-2 py-0.5 rounded-lg border border-rose-500/30">
                                    -₹{item.shortage} Short
                                  </span>

                                  {/* One-click Advance Sync Button / Queued Badge / Synced Badge */}
                                  {item.syncedToAdvance ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                      <span>✓ एडवांस खाते में ट्रांसफर्ड</span>
                                    </span>
                                  ) : isTransferInQueueOrFlight(row, item.field, 'advance') ? (
                                    <span
                                      className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                      title="सिंक कतार में है — नेटवर्क ठीक होते ही अपने-आप जुड़ जाएगी"
                                    >
                                      <Clock className="w-3 h-3 text-amber-400 animate-pulse" />
                                      <span>⏳ सिंक कतार में (Auto-Sync)</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSyncShortageToAdvance(row, item)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-600 to-rose-600 hover:from-amber-500 hover:to-rose-500 text-white text-[11px] font-bold shadow transition cursor-pointer active:scale-95"
                                      title="इस शॉर्टेज को राइडर के एडवांस लेजर खाते में ट्रांसफर करें और SMS भेजें"
                                    >
                                      <ArrowRightCircle className="w-3.5 h-3.5" />
                                      <span>एडवांस खाते में ट्रांसफर करें (Transfer to Advance)</span>
                                    </button>
                                  )}

                                  {checkFieldVerificationPermission(item.field) && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenShortageModal(row, item.field)}
                                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                                      title="Edit or Clear Shortage"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="text-[10px] text-slate-500 flex items-center justify-between pt-1 border-t border-slate-900">
                          <span>
                            Flagged By: <strong className="text-slate-400">{items[0]?.flaggedBy || 'Staff'}</strong>
                          </span>
                          <span>
                            {items[0]?.flaggedAt ? new Date(items[0].flaggedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: [🔑 स्टाफ & राइडर PIN] ACCESS CONTROL & ADD STAFF MEMBER */}
        {activeTab === 'access_control' && (
          <div className="space-y-4 max-w-4xl mx-auto">
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Key className="w-5 h-5 text-emerald-400" />
                  <span>स्टाफ & राइडर PIN (Role & Security Setup)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Designate individual 4-digit PINs, verification check permissions, and staff roles.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {/* 4. Add Staff Member Button */}
                <button
                  type="button"
                  id="open-add-staff-modal-btn"
                  onClick={() => {
                    setNewStaffName('');
                    setNewStaffPhone('');
                    setNewStaffRole('supervisor');
                    setNewStaffPin(String(Math.floor(1000 + Math.random() * 9000)));
                    setNewStaffCanVerifyCod(true);
                    setNewStaffCanVerifyCash(true);
                    setNewStaffCanVerifyOnline(true);
                    setNewStaffError('');
                    setIsAddStaffModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md transition active:scale-95 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Add Staff Member</span>
                </button>

                <button
                  type="button"
                  id="standalone-save-staff-access-btn"
                  onClick={handleSaveStaffAccess}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md active:scale-95 transition cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Saving...' : 'Save All PINs'}</span>
                </button>
              </div>
            </div>

            {/* Companion Mobile App Share & Launcher Card */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-950/70 via-slate-900 to-teal-950/70 border border-emerald-500/40 shadow-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/30">
                  <Bike className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <span>राइडर & स्टाफ साथी ऐप (COD Entry Companion)</span>
                    <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full font-bold">बिना हब कोड के लॉगिन</span>
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    डिलीवरी बॉय और स्टाफ सीधे अपने 10-अंकों के मोबाइल नंबर और 4-अंकों के सिक्योरिटी PIN से लॉगिन कर सकते हैं।
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    const url = getRiderAppUrl();
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(url);
                      showToast('📋 लिंक कॉपी हो गया! डिलीवरी बॉय को WhatsApp पर भेजें।', 'success');
                    }
                  }}
                  className="flex-1 sm:flex-initial px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition flex items-center justify-center gap-1.5"
                >
                  <span>📋 कॉपी लिंक</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const riderUrl = getRiderAppUrl();
                    try {
                      openExternalLinkSafely(riderUrl);
                    } catch {
                      window.location.hash = '/cod-entry';
                    }
                  }}
                  className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow"
                >
                  <Bike className="w-4 h-4" />
                  <span>ऐप खोलें</span>
                </button>
              </div>
            </div>

            {/* Roles Breakdown Info Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="font-bold text-sky-400">🚴 Rider</span>
                <p className="text-[11px] text-slate-400 mt-1">Can edit only their own daily row; read-only for others.</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="font-bold text-amber-400">⭐ Team Leader</span>
                <p className="text-[11px] text-slate-400 mt-1">Can review and verify rider submissions.</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="font-bold text-purple-400">🛡️ Supervisor</span>
                <p className="text-[11px] text-slate-400 mt-1">Can review team balances & verify collections.</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="font-bold text-emerald-400">👑 Hub Incharge</span>
                <p className="text-[11px] text-slate-400 mt-1">Full edit, audit review & day-end lock permissions.</p>
              </div>
            </div>

            {/* Staff & Rider List */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900 divide-y divide-slate-850 overflow-hidden shadow-xl">
              {staffUsers.map((staff, index) => {
                const isRevealed = !!revealedPins[staff.id];

                return (
                  <div
                    key={staff.id}
                    className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-850/60 transition"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded bg-slate-800 text-slate-400 text-xs font-mono flex items-center justify-center font-bold">
                        #{index + 1}
                      </span>
                      <div>
                        <div className="font-bold text-white text-xs flex items-center gap-2">
                          <span>{staff.name}</span>
                          <span className="text-[10px] text-slate-400 font-mono">({staff.phone || 'No phone'})</span>
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className={`text-[10px] font-bold uppercase px-2 py-0.2 rounded-full border inline-block ${
                            staff.role === 'hub_incharge'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : staff.role === 'supervisor'
                              ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                              : staff.role === 'team_leader'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                              : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                          }`}>
                            {staff.role.replace('_', ' ')}
                          </span>

                          {/* Verification Checkmark Permissions Badges */}
                          {staff.role !== 'rider' && (
                            <div className="flex items-center gap-1 text-[10px]">
                              <label className="flex items-center gap-1 text-slate-400 cursor-pointer bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                                <input
                                  type="checkbox"
                                  checked={staff.canVerifyCod ?? true}
                                  onChange={(e) => {
                                    setStaffUsers((prev) =>
                                      prev.map((s) => (s.id === staff.id ? { ...s, canVerifyCod: e.target.checked } : s))
                                    );
                                  }}
                                  className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                                />
                                <span>COD</span>
                              </label>

                              <label className="flex items-center gap-1 text-slate-400 cursor-pointer bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                                <input
                                  type="checkbox"
                                  checked={staff.canVerifyCash ?? (staff.role === 'hub_incharge' || staff.role === 'supervisor')}
                                  onChange={(e) => {
                                    setStaffUsers((prev) =>
                                      prev.map((s) => (s.id === staff.id ? { ...s, canVerifyCash: e.target.checked } : s))
                                    );
                                  }}
                                  className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                                />
                                <span>Cash</span>
                              </label>

                              <label className="flex items-center gap-1 text-slate-400 cursor-pointer bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                                <input
                                  type="checkbox"
                                  checked={staff.canVerifyOnline ?? true}
                                  onChange={(e) => {
                                    setStaffUsers((prev) =>
                                      prev.map((s) => (s.id === staff.id ? { ...s, canVerifyOnline: e.target.checked } : s))
                                    );
                                  }}
                                  className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                                />
                                <span>Online</span>
                              </label>

                              <label 
                                className={`flex items-center gap-1 cursor-pointer px-1.5 py-0.5 rounded border transition ${
                                  staff.canEditEntries 
                                    ? 'bg-amber-950/70 border-amber-500/60 text-amber-300 font-bold' 
                                    : 'bg-slate-950 border-slate-800 text-slate-400'
                                }`}
                                title="डिफ़ॉल्ट बंद: यदि चालू करेंगे तो यह स्टाफ मेंबर राइडर एंट्री एडिट कर सकेगा"
                              >
                                <input
                                  type="checkbox"
                                  checked={staff.canEditEntries ?? false}
                                  onChange={(e) => {
                                    setStaffUsers((prev) =>
                                      prev.map((s) => (s.id === staff.id ? { ...s, canEditEntries: e.target.checked } : s))
                                    );
                                  }}
                                  className="rounded border-slate-700 text-amber-500 focus:ring-0"
                                />
                                <span>✏️ Edit {staff.canEditEntries ? 'On' : 'Off'}</span>
                              </label>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Controls: Role selector & 4-digit PIN */}
                    <div className="flex items-center gap-3">
                      {/* Role Selector */}
                      <select
                        value={staff.role}
                        onChange={(e) => {
                          const newRole = e.target.value as CodStaffRole;
                          setStaffUsers((prev) =>
                            prev.map((s) => (s.id === staff.id ? { ...s, role: newRole } : s))
                          );
                        }}
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="rider">Rider</option>
                        <option value="team_leader">Team Leader</option>
                        <option value="supervisor">Supervisor</option>
                        <option value="hub_incharge">Hub Incharge</option>
                      </select>

                      {/* 4-Digit PIN */}
                      <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1">
                        <input
                          type={isRevealed ? 'text' : 'password'}
                          maxLength={4}
                          value={staff.pin}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, '').slice(0, 4);
                            setStaffUsers((prev) =>
                              prev.map((s) => (s.id === staff.id ? { ...s, pin: val } : s))
                            );
                          }}
                          className="w-14 bg-transparent text-xs font-mono font-bold text-amber-300 tracking-widest text-center focus:outline-none"
                          placeholder="0000"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedPins((prev) => ({ ...prev, [staff.id]: !prev[staff.id] }))
                          }
                          className="text-slate-400 hover:text-white"
                        >
                          {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>

                      {/* Quick PIN Regenerator */}
                      <button
                        type="button"
                        onClick={() => {
                          const randomPin = String(Math.floor(1000 + Math.random() * 9000));
                          setStaffUsers((prev) =>
                            prev.map((s) => (s.id === staff.id ? { ...s, pin: randomPin } : s))
                          );
                        }}
                        className="p-1 rounded text-slate-400 hover:text-amber-400"
                        title="Generate random 4-digit PIN"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>

                      {/* Remove Staff / Rider PIN */}
                      {isOwnerOrMasterAdmin && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTarget({ kind: 'staff', staff })}
                          className="p-1.5 rounded-lg bg-slate-950 hover:bg-rose-950/80 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/50 transition cursor-pointer"
                          title="इस स्टाफ/राइडर PIN को हटाएं"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: [📜 ऑडिट लॉग] AUDIT TRAIL */}
        {activeTab === 'audit_logs' && (
          <div className="space-y-3 max-w-4xl mx-auto">
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 shadow-md flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Clock className="w-5 h-5 text-emerald-400" />
                  <span>ऑडिट लॉग (Audit Trail & Discrepancies)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Tracks all post-submission edits and amount checkmark verifications with timestamps & authorized personnel.
                </p>
              </div>
              <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 px-3 py-1.5 rounded-xl border border-emerald-500/30">
                {auditLogs.length} Events Logged
              </span>
            </div>

            {auditLogs.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400 rounded-2xl bg-slate-900 border border-slate-800">
                No post-submission edits or discrepancies recorded yet. Pristine audit trail!
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden text-xs shadow-xl">
                {auditLogs.map((log) => (
                  <div key={log.id} className="p-3.5 flex items-start justify-between gap-3 hover:bg-slate-850/50 transition">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white text-xs">{log.riderName}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                          Field: {log.field}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold uppercase">
                          By: {log.changedBy} ({log.role})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-2">
                        <span>Old: <strong className="text-rose-400">{log.previousValue}</strong></span>
                        <span>➔</span>
                        <span>New: <strong className="text-emerald-400">{log.newValue}</strong></span>
                        {log.notes && <span className="text-slate-500 italic">({log.notes})</span>}
                      </div>
                    </div>

                    <span className="text-[10px] text-slate-500 font-mono shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {formatDateDisplay(log.date)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: [⚙️ COD सेटिंग्स] COMPANY MANAGEMENT & RULES */}
        {activeTab === 'settings' && (
          <div className="space-y-4 max-w-3xl mx-auto">
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 shadow-md">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Sliders className="w-5 h-5 text-emerald-400" />
                <span>COD सेटिंग्स (Company Management & Rules)</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure company columns, day-end cutoffs and access permissions for this hub workspace.
              </p>
            </div>

            <form onSubmit={handleSaveSettings} className="p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">Company 1 Column Name</label>
                  <input
                    type="text"
                    value={tempCompany1}
                    onChange={(e) => setTempCompany1(e.target.value)}
                    placeholder="e.g. Valmo COD"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-bold"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Primary logistics company client</span>
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">Company 2 Column Name</label>
                  <input
                    type="text"
                    value={tempCompany2}
                    onChange={(e) => setTempCompany2(e.target.value)}
                    placeholder="e.g. Xpressbees COD"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-bold"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Secondary logistics company client</span>
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">Day-End Auto Lock Time</label>
                <input
                  type="time"
                  value={tempLockTime}
                  onChange={(e) => setTempLockTime(e.target.value)}
                  className="w-48 px-3 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">Rider daily entry submission cutoff time</span>
              </div>

              <div className="pt-2 border-t border-slate-800">
                <label className="text-xs text-emerald-400 font-bold block mb-1 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>हब कलेक्शन UPI ID (GPay / PhonePe / Paytm)</span>
                </label>
                <input
                  type="text"
                  value={tempHubUpiId}
                  onChange={(e) => setTempHubUpiId(e.target.value)}
                  placeholder="उदा. 9876543210@ybl या hubname@okaxis"
                  className="w-full px-3 py-2 bg-slate-950 border border-emerald-500/50 rounded-xl text-xs text-emerald-300 placeholder-slate-500 focus:outline-none focus:border-emerald-400 font-mono tracking-wide"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  💡 राइडर ऐप में ऑनलाइन पैसा डालते ही सीधे GPay/PhonePe में यह UPI ID और रकम ऑटोमैटिक भर जाएगी।
                </span>
              </div>

              {/* Super Admin Feature Flag in Settings */}
              {isSuperAdmin && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-white">Public Portal Access</span>
                    <p className="text-[11px] text-slate-400">Allow regular hub staff & riders to access the COD sub-app.</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleFeatureFlag}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      settings.isEnabled
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    {settings.isEnabled ? 'Enabled (Public)' : 'Disabled (Admin Only)'}
                  </button>
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-emerald-950/40 transition active:scale-95 cursor-pointer"
                >
                  Save Settings
                </button>
              </div>
            </form>
          </div>
        )}

      </main>

      {/* 3. INDEPENDENT NEW BOTTOM NAVIGATION BAR (Exclusively for COD Sub-App) */}
      <nav 
        id="cod-standalone-bottom-navbar"
        className="bg-slate-900 border-t border-emerald-500/25 px-2 py-1.5 sm:px-4 sm:py-2 shrink-0 z-30 shadow-2xl"
      >
        <div className="max-w-xl mx-auto flex items-center justify-around gap-1">
          {/* Tab 1: [📊 दैनिक COD शीट] */}
          <button
            type="button"
            id="cod-bottom-tab-grid"
            onClick={() => setActiveTab('grid')}
            className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-150 cursor-pointer ${
              activeTab === 'grid'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shadow-md shadow-emerald-950/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Table className={`w-4 h-4 mb-0.5 ${activeTab === 'grid' ? 'text-emerald-400 scale-110' : 'text-slate-400'}`} />
            <span className="text-[10px] leading-tight font-medium">दैनिक COD शीट</span>
          </button>

          {/* Tab 2: [🔑 स्टाफ & राइडर PIN] */}
          <button
            type="button"
            id="cod-bottom-tab-access"
            onClick={() => setActiveTab('access_control')}
            className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-150 cursor-pointer ${
              activeTab === 'access_control'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shadow-md shadow-emerald-950/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Key className={`w-4 h-4 mb-0.5 ${activeTab === 'access_control' ? 'text-emerald-400 scale-110' : 'text-slate-400'}`} />
            <span className="text-[10px] leading-tight font-medium">स्टाफ & राइडर PIN</span>
          </button>

          {/* Tab 3: [📜 ऑडिट लॉग] */}
          <button
            type="button"
            id="cod-bottom-tab-audit"
            onClick={() => setActiveTab('audit_logs')}
            className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-150 cursor-pointer ${
              activeTab === 'audit_logs'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shadow-md shadow-emerald-950/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock className={`w-4 h-4 mb-0.5 ${activeTab === 'audit_logs' ? 'text-emerald-400 scale-110' : 'text-slate-400'}`} />
            <span className="text-[10px] leading-tight font-medium">ऑडिट लॉग</span>
          </button>

          {/* Tab 4: [⚙️ COD सेटिंग्स] */}
          <button
            type="button"
            id="cod-bottom-tab-settings"
            onClick={() => setActiveTab('settings')}
            className={`flex-1 flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-all duration-150 cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shadow-md shadow-emerald-950/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className={`w-4 h-4 mb-0.5 ${activeTab === 'settings' ? 'text-emerald-400 scale-110' : 'text-slate-400'}`} />
            <span className="text-[10px] leading-tight font-medium">COD सेटिंग्स</span>
          </button>
        </div>
      </nav>

      {/* 5. PER-FIELD SHORTAGE & DISCREPANCY AUDIT MODAL */}
      {shortageModal && (
        <CodShortageModal
          isOpen={shortageModal.isOpen}
          onClose={() => setShortageModal(null)}
          riderId={shortageModal.riderId}
          riderName={shortageModal.riderName}
          riderPhone={activeTenantRiders.find((r) => r.id === shortageModal.riderId)?.phone}
          field={shortageModal.field}
          fieldLabel={shortageModal.fieldLabel}
          reportedAmount={shortageModal.reportedAmount}
          initialActual={shortageModal.actualReceived}
          initialNotes={shortageModal.notes}
          currentShortage={shortageModal.shortageAmount}
          date={selectedDate}
          onSaveShortage={handleSaveShortage}
          onClearShortage={() => handleClearShortage(shortageModal.riderId, shortageModal.field)}
          onAddSurplusToIncentive={handleAddSurplusToIncentive}
        />
      )}

      {/* 4. ADD STAFF MEMBER MODAL (Supervisor, Hub Incharge, Team Leader) */}
      {isAddStaffModalOpen && (
        <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-emerald-500/40 w-full max-w-md rounded-2xl p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-blue-500/20 text-blue-400">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">+ Add New Staff Member</h3>
                  <p className="text-[11px] text-slate-400">Create login profile & assign check permissions</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddStaffModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddStaffSubmit} className="space-y-3.5">
              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newStaffName}
                  onChange={(e) => setNewStaffName(e.target.value)}
                  placeholder="e.g. Vikas Singh"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">10-Digit Mobile Number</label>
                <input
                  type="tel"
                  required
                  maxLength={10}
                  value={newStaffPhone}
                  onChange={(e) => setNewStaffPhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">Assigned Role</label>
                  <select
                    value={newStaffRole}
                    onChange={(e) => {
                      const r = e.target.value as any;
                      setNewStaffRole(r);
                      // Auto pre-check permissions based on role
                      if (r === 'hub_incharge' || r === 'supervisor') {
                        setNewStaffCanVerifyCod(true);
                        setNewStaffCanVerifyCash(true);
                        setNewStaffCanVerifyOnline(true);
                      } else if (r === 'team_leader') {
                        setNewStaffCanVerifyCod(true);
                        setNewStaffCanVerifyCash(false);
                        setNewStaffCanVerifyOnline(true);
                      }
                    }}
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="supervisor">Supervisor (सुपरवाइज़र)</option>
                    <option value="team_leader">Team Leader (टीम लीडर)</option>
                    <option value="hub_incharge">Hub Incharge (हब इंचार्ज)</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300 font-bold">4-Digit PIN</label>
                    <button
                      type="button"
                      onClick={() => setNewStaffPin(String(Math.floor(1000 + Math.random() * 9000)))}
                      className="text-[10px] text-amber-400 hover:underline"
                    >
                      Random
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={4}
                    value={newStaffPin}
                    onChange={(e) => setNewStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="0000"
                    className="w-full px-2.5 py-2 bg-slate-950 border border-slate-750 rounded-xl text-xs text-amber-300 font-mono font-bold tracking-widest text-center focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* 2. Granular Verification Permission Toggles */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <span className="text-[11px] font-bold text-slate-300 block">
                  Checkmark Verification Permissions (सत्यापन अधिकार):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStaffCanVerifyCod}
                      onChange={(e) => setNewStaffCanVerifyCod(e.target.checked)}
                      className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                    />
                    <span>Verify COD</span>
                  </label>

                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStaffCanVerifyCash}
                      onChange={(e) => setNewStaffCanVerifyCash(e.target.checked)}
                      className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                    />
                    <span>Verify Cash</span>
                  </label>

                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStaffCanVerifyOnline}
                      onChange={(e) => setNewStaffCanVerifyOnline(e.target.checked)}
                      className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                    />
                    <span>Verify Online</span>
                  </label>
                </div>

                {/* 3. Strict Edit Rows Permission (Disabled by default) */}
                <div className="pt-2 border-t border-slate-800">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStaffCanEditEntries}
                      onChange={(e) => setNewStaffCanEditEntries(e.target.checked)}
                      className="rounded border-slate-700 text-amber-500 focus:ring-0"
                    />
                    <span className="text-xs">
                      <strong className={newStaffCanEditEntries ? 'text-amber-300' : 'text-slate-400'}>
                        Allow Editing Rows & Amounts (एंट्री एडिट परमिशन)
                      </strong>
                      <span className="text-[10px] text-slate-500 block">
                        डिफ़ॉल्ट बंद: यदि यह बंद रहेगा तो स्टाफ केवल मिलान (✓ Tally) कर सकेगा, किसी का डेटा एडिट नहीं कर सकेगा।
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {newStaffError && (
                <p className="text-xs text-rose-400 font-bold">{newStaffError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsAddStaffModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow"
                >
                  Save Staff Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4-DIGIT PIN AUTHENTICATION / PERSONA SWITCHER MODAL */}
      {isPinModalOpen && (
        <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-emerald-500/40 w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Staff / Rider PIN Login</h3>
                  <p className="text-[11px] text-slate-400">Enter your 4-digit numeric access PIN</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPinModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handlePinLogin} className="space-y-3">
              <div>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  value={inputPin}
                  onChange={(e) => {
                    setInputPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                    if (pinError) setPinError('');
                  }}
                  placeholder="• • • •"
                  className="w-full text-center text-3xl font-mono tracking-widest py-2 bg-slate-950 border border-slate-700 rounded-xl text-amber-300 focus:outline-none focus:border-emerald-500"
                />
                {pinError && <p className="text-xs text-rose-400 mt-1 text-center font-bold">{pinError}</p>}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Riders can edit only their row.</span>
                <span>Owner Master PIN: 9999</span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsPinModalOpen(false)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow"
                >
                  Verify PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cash Denomination Entry Modal (Row Edit) */}
      {denomModalRider && (
        <CashDenominationModal
          isOpen={Boolean(denomModalRider)}
          onClose={() => setDenomModalRider(null)}
          initialDenomination={denomModalRider.denom}
          targetCashAmount={editRowForm?.cashDeposit}
          riderName={denomModalRider.rider.riderName}
          date={selectedDate}
          onConfirm={(denom) => {
            setEditRowForm((prev) => prev && {
              ...prev,
              cashDeposit: denom.total,
              cashDenomination: denom,
            });
            showToast(`💵 कुल ₹${denom.total} (${denom.totalNotes || 0} नोट) कैश में दर्ज हुआ!`, 'success');
          }}
        />
      )}

      {/* Cash Denomination Audit Modal (Read-Only) */}
      {auditDenomRider && (
        <CashDenominationModal
          isOpen={Boolean(auditDenomRider)}
          onClose={() => setAuditDenomRider(null)}
          initialDenomination={auditDenomRider.cashDenomination}
          targetCashAmount={auditDenomRider.cashDeposit}
          riderName={auditDenomRider.riderName}
          date={auditDenomRider.date || selectedDate}
          readOnly={true}
        />
      )}

      {/* IN-APP DELETE / PURGE CONFIRMATION MODAL */}
      {confirmDeleteTarget && (
        <div className="fixed inset-0 z-[140] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-rose-500/50 w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-black text-white">
                  {confirmDeleteTarget.kind === 'cod_row'
                    ? confirmDeleteTarget.isUnlisted
                      ? 'अनलिस्टेड राइडर हमेशा के लिए हटाएं?'
                      : 'शीट से एंट्री हटाएं?'
                    : 'स्टाफ / राइडर PIN हटाएं?'}
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  {confirmDeleteTarget.kind === 'cod_row' ? (
                    confirmDeleteTarget.isUnlisted ? (
                      <>
                        <strong>{confirmDeleteTarget.row.riderName}</strong> ({confirmDeleteTarget.row.riderPhone || 'No Phone'}) वर्तमान Riders लिस्ट में नहीं हैं। हटाने पर इनकी यह एंट्री और पुराना रिकॉर्ड सिस्टम से हमेशा के लिए साफ़ हो जाएगा।
                      </>
                    ) : (
                      <>
                        क्या आप वाकई <strong>{confirmDeleteTarget.row.riderName}</strong> की {formatDateDisplay(selectedDate)} की COD एंट्री को इस शीट से हटाना चाहते हैं?
                      </>
                    )
                  ) : (
                    <>
                      क्या आप वाकई <strong>{confirmDeleteTarget.staff.name}</strong> ({confirmDeleteTarget.staff.phone || 'No Phone'}) का 4-अंकीय PIN और एक्सेस हमेशा के लिए हटाना चाहते हैं?
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={isRemovingTarget}
                onClick={() => setConfirmDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                रद्द करें
              </button>
              <button
                type="button"
                disabled={isRemovingTarget}
                onClick={handleConfirmDeleteTarget}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isRemovingTarget ? 'हटाया जा रहा है...' : 'हाँ, हटाएं'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
