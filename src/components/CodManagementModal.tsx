import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  X, 
  Table, 
  Lock, 
  Unlock, 
  ShieldCheck, 
  Users, 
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
  ArrowLeft, 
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
  Banknote,
  Trash2,
  MessageCircle,
  Send,
  BellRing,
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
  loadCodDailyEntries, 
  saveCodDailyEntries, 
  loadCodAuditLogs, 
  recordCodAuditLog, 
  exportCodGridToCSV,
  subscribeToDailyCodSheet,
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
import { formatINR, formatDateDisplay, getTodayDateString, getDaysAgoDateString } from '../utils/formatters';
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
  dispatchAutomatedSms 
} from '../services/smsService';
import { getRiderStatementUrl } from '../utils/shareLink';
import { RiderAdvanceEntry, RiderIncentiveEntry } from '../types';
import { purgeLegacyMockStorage, loadRidersFromStorage, saveRidersToStorage } from '../utils/storage';
import {
  ADMIN_PARTICIPANT_ID,
  getOrCreateDirectChat,
  getRiderChatParticipantId,
  sendChatMessage,
} from '../services/kabiChatService';
import { openExternalLinkSafely } from '../utils/openExternalLink';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  riders: Rider[];
  userId: string;
  isSuperAdmin: boolean;
  hubName?: string;
}

export const CodManagementModal: React.FC<Props> = ({
  isOpen,
  onClose,
  riders,
  userId,
  isSuperAdmin,
  hubName = 'कूरियर हब',
}) => {
  // Navigation Tabs: 'grid' | 'access_control' | 'audit_logs'
  const [activeTab, setActiveTab] = useState<'grid' | 'access_control' | 'audit_logs'>('grid');

  // Selected Date for COD Grid (defaults to Today)
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString());

  // Settings state (Company names, feature flag)
  const [settings, setSettings] = useState<CodSettings>({
    isEnabled: false,
    company1Name: 'Valmo COD',
    company2Name: 'Xpressbees COD',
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
  const [sendingReminderRiderId, setSendingReminderRiderId] = useState<string | null>(null);
  const [isBulkReminding, setIsBulkReminding] = useState<boolean>(false);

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

  // PIN Login / Persona Switcher Modal
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [inputPin, setInputPin] = useState('');
  const [pinError, setPinError] = useState('');

  // Cash Denomination Modals State
  const [denomModalRider, setDenomModalRider] = useState<{ rider: CodDailyEntry; denom: CashDenomination | null } | null>(null);
  const [auditDenomRider, setAuditDenomRider] = useState<CodDailyEntry | null>(null);

  // Company Name & Hub UPI ID Config Popover
  const [isCompanyConfigOpen, setIsCompanyConfigOpen] = useState(false);
  const [tempCompany1, setTempCompany1] = useState('');
  const [tempCompany2, setTempCompany2] = useState('');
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
  const syncingKeysRef = useRef<Set<string>>(new Set());
  const isFlushingRef = useRef<boolean>(false);
  const [pendingTransfers, setPendingTransfers] = useState<PendingCodLedgerTransfer[]>(() =>
    getPendingCodLedgerTransfers(userId)
  );
  const [inFlightTransferKeys, setInFlightTransferKeys] = useState<Record<string, boolean>>({});
  const sessionRidersRef = useRef<Record<string, Rider>>({});

  const resolveTargetRider = (riderId: string, riderPhone?: string): Rider | undefined => {
    if (sessionRidersRef.current[riderId]) return sessionRidersRef.current[riderId];
    const cleanPhone = (riderPhone || '').replace(/\D/g, '').slice(-10);
    const fromProps = riders.find(
      (r) => r.id === riderId || (cleanPhone && (r.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)
    );
    if (fromProps) return fromProps;
    const stored = loadRidersFromStorage(userId).filter(isRiderEligibleForCod);
    return stored.find(
      (r) => r.id === riderId || (cleanPhone && (r.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)
    );
  };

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

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Strict Multi-Tenant Rider Isolation:
  const cleanRiders = useMemo(() => {
    if (!riders || !Array.isArray(riders)) return [];
    return riders;
  }, [riders]);

  // The riders displayed in this COD sheet MUST be 100% IDENTICAL to the riders list in the Main App's "Riders" tab.
  const activeTenantRiders = useMemo(() => {
    if (!cleanRiders || !Array.isArray(cleanRiders)) return [];
    const cleanUid = (userId || '').trim();
    return cleanRiders.filter((r) => {
      if (!isRiderEligibleForCod(r)) return false;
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

  const activeTenantRidersRef = useRef<Rider[]>(activeTenantRiders);
  activeTenantRidersRef.current = activeTenantRiders;

  useEffect(() => {
    if (isOpen) {
      purgeLegacyMockStorage();
    }
  }, [isOpen]);

  // 1. Initial Load of Settings, Staff, and Today's Grid
  useEffect(() => {
    if (!isOpen) return;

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
          setTempHubUpiId(loadedSettings.hubUpiId || '');
          setStaffUsers(loadedStaff);
          setAuditLogs(loadedLogs);
        }

        // Load Grid for Selected Date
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
  }, [isOpen, userId]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    loadCodStaffUsers(userId, activeTenantRiders)
      .then((syncedStaff) => {
        if (!cancelled) setStaffUsers(syncedStaff);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, userId, activeTenantRiders]);

  // 2. Real-Time bi-directional synchronization on daily_cod_sheets/{selectedDate}
  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;

    // Cache-first fast initialization
    loadCodDailyEntries(userId, selectedDate, activeTenantRidersRef.current).then((entries) => {
      if (mounted) {
        setGridEntries(entries);
      }
    });

    // Zero-second Firestore onSnapshot listener scoped to this hub
    const unsubscribe = subscribeToDailyCodSheet(
      selectedDate,
      (sheetData) => {
        if (!mounted) return;
        if (Array.isArray(sheetData.cashWithdrawals)) {
          setSheetWithdrawals(sheetData.cashWithdrawals);
        }
        if (sheetData && Array.isArray(sheetData.entries) && sheetData.entries.length > 0) {
          const latestRiders = activeTenantRidersRef.current;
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

          // Retain unmatched entry ONLY if it has genuine recorded COD financial data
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
        console.warn('Real-time sheet subscription notice in modal:', err);
      },
      userId
    );

    return () => {
      mounted = false;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [selectedDate, userId, isOpen]);

  // Reactive sync with background pending transfer queue across components/tabs
  useEffect(() => {
    if (!isOpen) return;
    const refreshPending = () => {
      setPendingTransfers(getPendingCodLedgerTransfers(userId));
    };
    refreshPending();
    window.addEventListener('courier-payout:cod-queue-changed', refreshPending as EventListener);
    return () => window.removeEventListener('courier-payout:cod-queue-changed', refreshPending as EventListener);
  }, [isOpen, userId]);

  // Auto-flush queued Shortage/Surplus transfers when modal opens, date changes, reconnect, focus, and 10s heartbeat
  useEffect(() => {
    if (!isOpen) return;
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
              console.error('Modal queued ledger transfer failed permanently:', err);
              removePendingCodLedgerTransfer(userId, item.deterministicId);
            } else {
              console.warn('Modal queued ledger transfer retry deferred:', err);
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
  }, [isOpen, userId, selectedDate]);

  // Smooth Escape key handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isPinModalOpen) setIsPinModalOpen(false);
        else if (isCompanyConfigOpen) setIsCompanyConfigOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isPinModalOpen, isCompanyConfigOpen]);

  // Check if today is day-locked by Hub Incharge
  const isDayLocked = useMemo(() => {
    return gridEntries.length > 0 && gridEntries.every((e) => e.status === 'locked');
  }, [gridEntries]);

  // Current Staff profile if logged in via PIN
  const currentStaff = useMemo(() => {
    return staffUsers.find((s) => s.id === activeUser.id);
  }, [staffUsers, activeUser.id]);

  // Check if current user is allowed to edit entries
  // Rule: By default, all office staff edit permissions are OFF (read-only/tally only).
  const canUserEdit = useMemo(() => {
    if (activeUser.role === 'owner' || isSuperAdmin) return true;
    if (currentStaff?.canEditEntries === true) return true;
    return false;
  }, [activeUser.role, isSuperAdmin, currentStaff?.canEditEntries]);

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

    const lockKey = `modal_diff_adv_${selectedDate}_${row.riderId}`;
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
          console.warn('Modal advance Firestore write deferred to auto-retry queue:', err);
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
          console.error('Modal advance transfer failed:', err);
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

  // 1-Click Transfer COD Surplus to Incentives Tab (0s Optimistic + Background Queue + Safe Lock)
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

    const lockKey = `modal_diff_inc_${selectedDate}_${row.riderId}`;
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
          console.warn('Modal incentive Firestore write deferred to auto-retry queue:', err);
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
          console.error('Modal incentive transfer failed:', err);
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

  // Day Reconciled Status
  const isDayReconciled = useMemo(() => {
    if (gridEntries.length === 0) return false;
    return gridEntries.every((e) => e.status === 'verified' || e.status === 'locked');
  }, [gridEntries]);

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

  // Handle cell edit in Excel Grid
  const handleCellChange = (
    riderId: string,
    field: 'company1Amount' | 'company2Amount' | 'cashDeposit' | 'onlineDeposit' | 'notes',
    value: string
  ) => {
    // Permission check
    const isRiderEditingSelf = activeUser.role === 'rider' && activeUser.riderId === riderId;

    if (!canUserEdit && !isRiderEditingSelf) {
      showToast('🔒 ऑफिस स्टाफ के लिए एंट्री एडिट बंद है। केवल ✓ मिलान (Tally) की अनुमति है।', 'error');
      return;
    }

    if (isDayLocked && !canUserEdit) {
      showToast('This day has been locked by the Hub Incharge.', 'error');
      return;
    }

    setGridEntries((prev) =>
      prev.map((row) => {
        if (row.riderId !== riderId) return row;

        const updatedRow = { ...row };
        const prevValue = row[field];

        if (field === 'notes') {
          updatedRow.notes = value;
        } else {
          const num = Math.max(0, parseFloat(value) || 0);
          updatedRow[field] = num;
        }

        // Auto-calculate Total COD & Total Deposit & Balance
        const totalCod = (Number(updatedRow.company1Amount) || 0) + (Number(updatedRow.company2Amount) || 0);
        const totalDeposit = (Number(updatedRow.cashDeposit) || 0) + (Number(updatedRow.onlineDeposit) || 0);
        const balance = totalCod - totalDeposit;

        updatedRow.totalCod = totalCod;
        updatedRow.totalDeposit = totalDeposit;
        updatedRow.balance = balance;
        updatedRow.updatedAt = new Date().toISOString();
        updatedRow.updatedBy = activeUser.name;

        // If previously submitted, record audit log for discrepancy tracking
        if (row.status === 'submitted' || row.status === 'verified') {
          if (prevValue !== value) {
            recordCodAuditLog(userId, {
              changedBy: activeUser.name,
              role: activeUser.role,
              riderId: row.riderId,
              riderName: row.riderName,
              date: row.date,
              field,
              previousValue: prevValue ?? 0,
              newValue: value,
              notes: `Edited by ${activeUser.role.toUpperCase()}`,
            }).then(() => {
              loadCodAuditLogs(userId).then(setAuditLogs);
            });
          }
        }

        return updatedRow;
      })
    );
  };

  const handleDenominationConfirm = (riderId: string, denom: CashDenomination) => {
    setGridEntries((prev) => {
      const updated = prev.map((row) => {
        if (row.riderId !== riderId) return row;
        const totalDeposit = denom.total + (Number(row.onlineDeposit) || 0);
        const totalCod = (Number(row.company1Amount) || 0) + (Number(row.company2Amount) || 0);
        return {
          ...row,
          cashDeposit: denom.total,
          cashDenomination: denom,
          totalDeposit,
          balance: totalCod - totalDeposit,
          updatedAt: new Date().toISOString(),
          updatedBy: activeUser.name,
        };
      });
      saveCodDailyEntries(userId, selectedDate, updated);
      return updated;
    });
    showToast(`💵 कुल ₹${denom.total} (${denom.totalNotes || 0} नोट) कैश में दर्ज हुआ!`, 'success');
  };

  // Save current grid changes to storage & Firestore
  const handleSaveGrid = async () => {
    setIsSaving(true);
    try {
      await saveCodDailyEntries(userId, selectedDate, gridEntries);
      showToast('COD grid changes saved successfully!', 'success');
    } catch (err) {
      console.error('Failed to save COD grid:', err);
      showToast('Failed to save COD grid.', 'error');
    } finally {
      setIsSaving(false);
    }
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

  // Toggle Cash Lock Override (Admin & Staff Manual Override)
  const handleToggleCashLock = async (riderId: string) => {
    if (activeUser.role === 'rider') {
      showToast('Only Admin or authorized staff can lock/unlock cash.', 'error');
      return;
    }

    const targetRow = gridEntries.find((r) => r.riderId === riderId);
    if (!targetRow) return;

    const nextVal = !Boolean(targetRow.isCashLocked);

    const updated = gridEntries.map((row) => {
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

    setGridEntries(updated);
    await saveCodDailyEntries(userId, selectedDate, updated);
    showToast(
      nextVal
        ? `🔒 Cash locked for ${targetRow.riderName}`
        : `🔓 Cash unlocked for ${targetRow.riderName}. Rider can now edit cash and denomination.`,
      'success'
    );
  };

  // Verify Rider Row (Team Leader / Supervisor / Hub Incharge)
  const handleVerifyRow = async (riderId: string) => {
    if (activeUser.role === 'rider') {
      showToast('Riders cannot verify submissions.', 'error');
      return;
    }

    const updated = gridEntries.map((row) => {
      if (row.riderId !== riderId) return row;
      return {
        ...row,
        status: 'verified' as const,
        verifiedBy: activeUser.name,
        verifiedAt: new Date().toISOString(),
      };
    });
    setGridEntries(updated);
    await saveCodDailyEntries(userId, selectedDate, updated);
    showToast(`Verified rider submission!`, 'success');
  };

  // Day-End Lock (Hub Incharge only)
  const handleToggleDayLock = async () => {
    if (activeUser.role !== 'hub_incharge' && activeUser.role !== 'owner') {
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

    // Owner master bypass (Owner PIN: 9999 or any match)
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

  // Save Staff & Rider Access Control List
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
  const handleSaveCompanyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUpi = tempHubUpiId.trim();
    const updated: CodSettings = {
      ...settings,
      company1Name: tempCompany1.trim() || 'Valmo COD',
      company2Name: tempCompany2.trim() || 'Xpressbees COD',
      hubUpiId: cleanUpi,
    };
    setSettings(updated);
    await saveCodSettings(userId, updated);

    // Sync to Firestore hubs doc & today's / selectedDate's sheet so all riders receive it immediately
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

    setIsCompanyConfigOpen(false);
    showToast('हब सेटिंग्स व कलेक्शन UPI ID सफलतापूर्वक सेव हो गई!', 'success');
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
    return gridEntries.filter((row) => {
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

    return { c1, c2, totalCod, cash, online, totalDeposit, balance };
  }, [filteredRows]);

  // Pending COD Due rows for 1-click reminder
  const pendingDueRows = useMemo(() => {
    return gridEntries.filter((row) => (Number(row.balance) || 0) > 0);
  }, [gridEntries]);

  const buildCodDueReminderText = (row: CodDailyEntry): string => {
    const dueAmt = Math.max(0, Number(row.balance) || 0);
    const upiLine = settings.hubUpiId ? `\nUPI ID: ${settings.hubUpiId}` : '';
    return [
      `नमस्ते ${row.riderName},`,
      `दिनांक ${formatDateDisplay(selectedDate)} का आपका COD बकाया (Pending Due) ${formatINR(dueAmt)} है।`,
      `• कुल COD: ${formatINR(row.totalCod)}`,
      `• जमा राशि: ${formatINR(row.totalDeposit)}`,
      `• शेष बकाया: ${formatINR(dueAmt)}${upiLine}`,
      `कृपया आज ही हब में शेष COD जमा कर दें।`,
      `— ${hubName}`,
    ].join('\n');
  };

  const handleSendKabiCodReminder = async (row: CodDailyEntry) => {
    if (!userId || userId === 'guest') {
      showToast('KabiTech SMS भेजने के लिए कृपया लॉगिन करें।', 'error');
      return;
    }
    if ((Number(row.balance) || 0) <= 0) return;

    setSendingReminderRiderId(row.riderId);
    try {
      const peerId = getRiderChatParticipantId(row.riderPhone, row.riderId);
      const adminParticipant = {
        id: ADMIN_PARTICIPANT_ID,
        name: hubName || 'हब एडमिन',
        role: 'admin' as const,
      };
      const riderParticipant = {
        id: peerId,
        name: row.riderName || 'राइडर',
        phone: row.riderPhone || '',
        role: 'rider' as const,
        riderDocId: row.riderId,
      };
      const chat = await getOrCreateDirectChat(userId, adminParticipant, riderParticipant);
      await sendChatMessage({
        hubId: userId,
        chat,
        sender: adminParticipant,
        text: buildCodDueReminderText(row),
        type: 'text',
      });
      showToast(`✅ ${row.riderName} को KabiTech SMS बकाया रिमाइंडर (${formatINR(row.balance)}) भेजा गया!`, 'success');
    } catch (err) {
      console.error('KabiTech COD reminder error:', err);
      showToast(`${row.riderName} को KabiTech SMS भेजने में त्रुटि आई।`, 'error');
    } finally {
      setSendingReminderRiderId(null);
    }
  };

  const handleSendWhatsAppCodReminder = (row: CodDailyEntry) => {
    const cleanPhone = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length < 10) {
      showToast(`${row.riderName} का सही मोबाइल नंबर दर्ज नहीं है।`, 'error');
      return;
    }
    const text = buildCodDueReminderText(row);
    const url = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(text)}`;
    openExternalLinkSafely(url);
  };

  const handleSendBulkKabiCodReminders = async () => {
    if (!userId || userId === 'guest') {
      showToast('KabiTech SMS भेजने के लिए कृपया लॉगिन करें।', 'error');
      return;
    }
    if (pendingDueRows.length === 0 || isBulkReminding) return;

    setIsBulkReminding(true);
    let sentCount = 0;
    try {
      const adminParticipant = {
        id: ADMIN_PARTICIPANT_ID,
        name: hubName || 'हब एडमिन',
        role: 'admin' as const,
      };
      for (const row of pendingDueRows) {
        try {
          const peerId = getRiderChatParticipantId(row.riderPhone, row.riderId);
          const riderParticipant = {
            id: peerId,
            name: row.riderName || 'राइडर',
            phone: row.riderPhone || '',
            role: 'rider' as const,
            riderDocId: row.riderId,
          };
          const chat = await getOrCreateDirectChat(userId, adminParticipant, riderParticipant);
          await sendChatMessage({
            hubId: userId,
            chat,
            sender: adminParticipant,
            text: buildCodDueReminderText(row),
            type: 'text',
          });
          sentCount += 1;
        } catch (err) {
          console.warn(`Bulk COD reminder skipped for ${row.riderName}:`, err);
        }
      }
      if (sentCount > 0) {
        showToast(`🔔 ${sentCount} बकाया राइडर्स को KabiTech SMS COD रिमाइंडर भेजा गया!`, 'success');
      } else {
        showToast('कोई भी रिमाइंडर भेजा नहीं जा सका। नेटवर्क जांचें।', 'error');
      }
    } finally {
      setIsBulkReminding(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div 
      id="cod-management-modal-backdrop"
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
    >
      <div 
        id="cod-management-modal-window"
        className="bg-slate-900 border border-emerald-500/30 w-full max-w-7xl rounded-2xl shadow-2xl flex flex-col my-auto max-h-[96vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top App Header */}
        <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-sky-950 p-3.5 sm:p-4 border-b border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center shadow-lg shrink-0">
              <Table className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-white tracking-tight flex items-center gap-2 flex-wrap">
                  <span className="flex items-center gap-1.5 flex-wrap">
                    <span>COD</span>
                    <HisabKitabLabel text="हिसाब किताब" />
                    <span className="text-emerald-300 uppercase tracking-wide">PORTAL</span>
                  </span>
                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    Excel Grid & PIN Portal
                  </span>
                </h2>
                {isDayLocked && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    <Lock className="w-3 h-3" /> Day Locked
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {hubName} • Multi-company parcel collections, daily deposits, cash-counter reconciliation & RBAC
              </p>
            </div>
          </div>

          {/* Persona Switcher & Feature Flag Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Active Persona Pill / Quick PIN Switch */}
            <button
              type="button"
              id="switch-cod-persona-btn"
              onClick={() => setIsPinModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition active:scale-95 cursor-pointer"
              title="Click to authenticate via 4-digit PIN"
            >
              <Key className="w-3.5 h-3.5 text-emerald-400" />
              <span>Persona: {activeUser.name} ({activeUser.role.toUpperCase()})</span>
            </button>

            {/* Super Admin Feature Flag Toggle */}
            {isSuperAdmin && (
              <button
                type="button"
                id="toggle-cod-feature-flag-btn"
                onClick={handleToggleFeatureFlag}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition active:scale-95 cursor-pointer ${
                  settings.isEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                }`}
                title="Super Admin Flag: Toggle visibility for non-admin users"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Portal: {settings.isEnabled ? 'Public to Staff' : 'Admin Only'}</span>
              </button>
            )}

            <button
              type="button"
              id="close-cod-modal-btn"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
              title="Close Portal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Toast Alert */}
        {toastMessage && (
          <div className={`px-4 py-2 text-xs font-bold flex items-center justify-between border-b ${
            toastMessage.type === 'error'
              ? 'bg-rose-950/80 text-rose-200 border-rose-800'
              : toastMessage.type === 'info'
              ? 'bg-sky-950/80 text-sky-200 border-sky-800'
              : 'bg-emerald-950/80 text-emerald-200 border-emerald-800'
          }`}>
            <span>{toastMessage.text}</span>
            <button onClick={() => setToastMessage(null)} className="p-0.5 hover:opacity-80">
              ✕
            </button>
          </div>
        )}

        {/* Sub-Module Navigation Bar */}
        <div className="bg-slate-950/90 px-4 py-2 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              id="cod-nav-grid-tab"
              onClick={() => setActiveTab('grid')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                activeTab === 'grid'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/50'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span>Multi-Company Excel Grid</span>
            </button>

            <button
              type="button"
              id="cod-nav-access-tab"
              onClick={() => setActiveTab('access_control')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                activeTab === 'access_control'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/50'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Key className="w-3.5 h-3.5" />
              <span>Staff & Rider PINs ({staffUsers.length})</span>
            </button>

            <button
              type="button"
              id="cod-nav-audit-tab"
              onClick={() => setActiveTab('audit_logs')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                activeTab === 'audit_logs'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/50'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Audit Trail ({auditLogs.length})</span>
            </button>
          </div>

          {/* Quick Actions in Tab Bar */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTempCompany1(settings.company1Name);
                setTempCompany2(settings.company2Name);
                setTempHubUpiId(settings.hubUpiId || '');
                setIsCompanyConfigOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-850 hover:bg-slate-800 text-slate-200 border border-slate-700 text-xs font-bold transition shadow-xs cursor-pointer active:scale-95"
              title="हब सेटिंग्स, कंपनी नाम व कलेक्शन UPI ID कॉन्फ़िगर करें"
            >
              <Settings2 className="w-3.5 h-3.5 text-amber-400" />
              <span>हब सेटिंग्स & UPI ID</span>
              {settings.hubUpiId && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block ml-0.5" title="UPI ID सक्रिय है" />
              )}
            </button>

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
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold shadow transition active:scale-95"
              title="Download Excel / CSV Statement for this date"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>

        {/* Main Tab Content */}
        <div className="p-3 sm:p-4 overflow-y-auto flex-1 space-y-4">
          
          {/* TAB 1: EXCEL COD GRID */}
          {activeTab === 'grid' && (
            <div className="space-y-3">
              {/* Date Selector & Search Toolbar */}
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                    <Calendar className="w-4 h-4 text-emerald-400" />
                    <span>Reconciliation Date:</span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedDate(getDaysAgoDateString(1))}
                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 text-xs font-medium"
                      title="Yesterday"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-emerald-500 font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedDate(getTodayDateString())}
                      className="px-2 py-1 rounded-lg bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold hover:bg-emerald-600/30"
                    >
                      Today
                    </button>
                  </div>
                </div>

                {/* Filter and Lock Buttons */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search rider..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-8 pr-3 py-1 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 w-36 sm:w-44"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1 text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All ({gridEntries.length})</option>
                    <option value="due">Pending Due</option>
                    <option value="balanced">Balanced (₹0)</option>
                    <option value="submitted">Submitted</option>
                    <option value="verified">Verified</option>
                  </select>

                  {/* Day-End Lock Toggle (Incharge only) */}
                  {(activeUser.role === 'hub_incharge' || activeUser.role === 'owner') && (
                    <button
                      type="button"
                      id="toggle-day-end-lock-btn"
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

                  {/* Bulk COD Due KabiTech SMS Reminder (Admin / Hub Incharge only) */}
                  {(activeUser.role === 'hub_incharge' || activeUser.role === 'owner' || isSuperAdmin) && pendingDueRows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleSendBulkKabiCodReminders}
                      disabled={isBulkReminding}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/45 text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer disabled:opacity-50"
                      title="सभी बकाया (Pending Due) राइडर्स को एक साथ KabiTech SMS रिमाइंडर भेजें"
                    >
                      <BellRing className="w-3.5 h-3.5 text-amber-300" />
                      <span>
                        {isBulkReminding
                          ? 'रिमाइंडर जा रहा है...'
                          : `सभी बकाया SMS (${pendingDueRows.length})`}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSaveGrid}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md active:scale-95 transition cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSaving ? 'Saving...' : 'Save All'}</span>
                  </button>
                </div>
              </div>

              {/* Responsive Excel-Style Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-700 bg-slate-950/80 shadow-xl scrollbar-thin">
                <table className="w-full text-left text-xs border-collapse min-w-[950px]">
                  <thead>
                    <tr className="bg-slate-800 text-slate-200 border-b border-slate-700 text-[11px] font-bold uppercase tracking-wider">
                      <th className="p-3 sticky left-0 z-30 bg-slate-900 border-r border-slate-800 shadow-md min-w-[165px]">
                        Rider Name
                      </th>
                      <th className="p-3 min-w-[130px] text-sky-300">
                        {settings.company1Name} (₹)
                      </th>
                      <th className="p-3 min-w-[130px] text-amber-300">
                        {settings.company2Name} (₹)
                      </th>
                      <th className="p-3 min-w-[110px] bg-slate-800/50 text-emerald-300">
                        Total COD (₹)
                      </th>
                      <th className="p-3 min-w-[120px] text-emerald-400">
                        Cash Deposit (₹)
                      </th>
                      <th className="p-3 min-w-[120px] text-purple-400">
                        Online Deposit (₹)
                      </th>
                      <th className="p-3 min-w-[110px] bg-slate-800/50 text-indigo-300">
                        Total Deposit (₹)
                      </th>
                      <th className="p-3 min-w-[120px] text-center">
                        Difference / Balance
                      </th>
                      <th className="p-3 min-w-[90px] text-slate-400">
                        Status
                      </th>
                      <th className="p-3 min-w-[110px] text-right">
                        Action
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-800">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="p-8 text-center text-slate-400">
                          No rider COD records found for this date.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row, idx) => {
                        const isSelfRider = activeUser.role === 'rider' && activeUser.riderId === row.riderId;
                        const canEditRow = 
                          (activeUser.role === 'owner' || isSuperAdmin || isSelfRider) &&
                          (!isDayLocked || activeUser.role === 'owner' || isSuperAdmin);

                        const cleanRowPhone = (row.riderPhone || '').replace(/\D/g, '').slice(-10);
                        const isListedInHubRiders = activeTenantRiders.some((r) => {
                          if (r.id === row.riderId) return true;
                          const rp = (r.phone || '').replace(/\D/g, '').slice(-10);
                          return Boolean(cleanRowPhone && rp && cleanRowPhone === rp);
                        });

                        return (
                          <tr
                            key={row.riderId}
                            className={`transition hover:bg-slate-800/40 ${
                              isSelfRider ? 'bg-emerald-950/20 ring-1 ring-emerald-500/30' : !isListedInHubRiders ? 'bg-rose-950/15' : ''
                            }`}
                          >
                            {/* 1. Rider Name */}
                            <td className="p-3 sticky left-0 z-10 bg-slate-900 shadow-sm">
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
                                        title="यह राइडर Riders टैब में सक्रिय नहीं है (लिस्ट से बाहर)"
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

                            {/* 2. Company 1 COD */}
                            <td className="p-2.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                disabled={!canEditRow}
                                value={row.company1Amount || ''}
                                onChange={(e) => handleCellChange(row.riderId, 'company1Amount', e.target.value)}
                                placeholder="0"
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-sky-200 font-mono font-bold focus:outline-none focus:border-sky-500 disabled:opacity-60"
                              />
                            </td>

                            {/* 3. Company 2 COD */}
                            <td className="p-2.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                disabled={!canEditRow}
                                value={row.company2Amount || ''}
                                onChange={(e) => handleCellChange(row.riderId, 'company2Amount', e.target.value)}
                                placeholder="0"
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-amber-200 font-mono font-bold focus:outline-none focus:border-amber-500 disabled:opacity-60"
                              />
                            </td>

                            {/* 4. Total COD (Auto-calculated) */}
                            <td className="p-3 font-mono font-black text-emerald-300 bg-slate-900/60 text-xs">
                              {formatINR(row.totalCod)}
                            </td>

                            {/* 5. Cash Deposit */}
                            <td className="p-2.5">
                              <div className="flex items-center gap-1">
                                {/* 🔒 / 🔓 Cash Lock Indicator & Admin Manual Override */}
                                <button
                                  type="button"
                                  onClick={() => handleToggleCashLock(row.riderId)}
                                  disabled={activeUser.role === 'rider'}
                                  className={`p-1 rounded-lg text-xs font-bold transition active:scale-90 ${
                                    row.isCashLocked
                                      ? 'bg-amber-500/25 text-amber-300 border border-amber-500/50 hover:bg-amber-500/35'
                                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                                  } ${activeUser.role === 'rider' ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
                                  title={
                                    activeUser.role === 'rider'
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

                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  disabled={!canEditRow || (activeUser.role === 'rider' && Boolean(row.isCashLocked))}
                                  value={row.cashDeposit || ''}
                                  onChange={(e) => handleCellChange(row.riderId, 'cashDeposit', e.target.value)}
                                  placeholder="0"
                                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-emerald-200 font-mono font-bold focus:outline-none focus:border-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed"
                                />
                                {canEditRow && !(activeUser.role === 'rider' && Boolean(row.isCashLocked)) ? (
                                  <button
                                    type="button"
                                    onClick={() => setDenomModalRider({ rider: row, denom: row.cashDenomination || null })}
                                    className="p-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs shrink-0 cursor-pointer"
                                    title="कैश नोटों का विवरण (Cash Denomination)"
                                  >
                                    <Banknote className="w-3.5 h-3.5" />
                                  </button>
                                ) : row.cashDenomination && (row.cashDenomination.totalNotes || row.cashDenomination.total) ? (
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
                              {activeUser.role === 'rider' && Boolean(row.isCashLocked) && (
                                <span className="text-[9px] text-amber-400 font-medium mt-0.5 block leading-tight">
                                  🔒 कैश सबमिट हो चुका है और अपने-आप लॉक हो गया है। इसमें सुधार के लिए हब एडमिन/स्टाफ़ से अनलॉक कराएं।
                                </span>
                              )}
                            </td>

                            {/* 6. Online Deposit */}
                            <td className="p-2.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                disabled={!canEditRow}
                                value={row.onlineDeposit || ''}
                                onChange={(e) => handleCellChange(row.riderId, 'onlineDeposit', e.target.value)}
                                placeholder="0"
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-purple-200 font-mono font-bold focus:outline-none focus:border-purple-500 disabled:opacity-60"
                              />
                            </td>

                            {/* 7. Total Deposit (Auto-calculated) */}
                            <td className="p-3 font-mono font-black text-indigo-300 bg-slate-900/60 text-xs">
                              {formatINR(row.totalDeposit)}
                            </td>

                            {/* 8. Difference / Balance (Clickable: Shortage -> Advance, Surplus -> Incentive with SMS) */}
                            <td className="p-3 text-center">
                              {row.balance === 0 ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                  ✓ Tally / ₹0
                                </span>
                              ) : row.balance > 0 ? (
                                <div className="flex flex-col items-center gap-1">
                                  {row.balanceSyncedToAdvance ? (
                                    <span 
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-xs"
                                      title={`${formatINR(row.balance)} शॉर्टेज एडवांस टैब में दिनांक ${formatDateDisplay(selectedDate)} पर दर्ज हो चुका है`}
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                      <span>✓ एडवांस में दर्ज ({formatINR(row.balance)})</span>
                                    </span>
                                  ) : isTransferInQueueOrFlight(row, 'balance', 'advance') ? (
                                    <span
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-xs"
                                      title="एंट्री सुरक्षित कतार में है — नेटवर्क ठीक होते ही अपने-आप पक्की दर्ज हो जाएगी"
                                    >
                                      <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
                                      <span>⏳ सिंक कतार में ({formatINR(row.balance)})</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleTransferDifferenceToAdvance(row, row.balance)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border border-rose-500/50 hover:border-rose-400 shadow-sm transition active:scale-95 cursor-pointer group"
                                      title={`क्लिक करें: ${formatINR(row.balance)} कम पैसा (Shortage) तुरंत एडवांस टैब में जोड़ें और SMS भेजें (तारीख: ${formatDateDisplay(selectedDate)})`}
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 group-hover:scale-110 transition shrink-0" />
                                      <span>Due: {formatINR(row.balance)}</span>
                                      <span className="text-[9px] bg-rose-600 hover:bg-rose-500 text-white px-1.5 py-0.5 rounded font-extrabold shadow-2xs">
                                        + एडवांस
                                      </span>
                                    </button>
                                  )}

                                  {/* Quick COD Due Reminder Buttons (KabiTech SMS + WhatsApp) */}
                                  {activeUser.role !== 'rider' && (
                                    <div className="flex items-center justify-center gap-1">
                                      <button
                                        type="button"
                                        disabled={sendingReminderRiderId === row.riderId}
                                        onClick={() => handleSendKabiCodReminder(row)}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-500/20 hover:bg-teal-500/35 text-teal-200 border border-teal-500/40 text-[9px] font-bold transition cursor-pointer disabled:opacity-50"
                                        title="KabiTech SMS द्वारा बकाया रिमाइंडर भेजें"
                                      >
                                        <Send className="w-2.5 h-2.5" />
                                        <span>{sendingReminderRiderId === row.riderId ? '...' : 'Kabi SMS'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleSendWhatsAppCodReminder(row)}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-500/40 text-[9px] font-bold transition cursor-pointer"
                                        title="WhatsApp द्वारा बकाया रिमाइंडर भेजें"
                                      >
                                        <MessageCircle className="w-2.5 h-2.5" />
                                        <span>WA</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                row.balanceSyncedToIncentive ? (
                                  <span 
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 shadow-xs"
                                    title={`${formatINR(Math.abs(row.balance))} सरप्लस इंसेंटिव टैब में दिनांक ${formatDateDisplay(selectedDate)} पर दर्ज हो चुका है`}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                    <span>✓ इंसेंटिव में दर्ज ({formatINR(Math.abs(row.balance))})</span>
                                  </span>
                                ) : isTransferInQueueOrFlight(row, 'balance', 'incentive') ? (
                                  <span
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-xs"
                                    title="इंसेंटिव एंट्री सुरक्षित कतार में है — नेटवर्क ठीक होते ही अपने-आप पक्की दर्ज हो जाएगी"
                                  >
                                    <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
                                    <span>⏳ सिंक कतार में ({formatINR(Math.abs(row.balance))})</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleTransferDifferenceToIncentive(row, Math.abs(row.balance))}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-500/20 hover:bg-blue-500/35 text-blue-300 border border-blue-500/50 hover:border-blue-400 shadow-sm transition active:scale-95 cursor-pointer group"
                                    title={`क्लिक करें: ${formatINR(Math.abs(row.balance))} अतिरिक्त पैसा तुरंत इंसेंटिव में जोड़ें और SMS भेजें (तारीख: ${formatDateDisplay(selectedDate)})`}
                                  >
                                    <Check className="w-3.5 h-3.5 text-blue-400 group-hover:scale-110 transition shrink-0" />
                                    <span>Surplus: {formatINR(Math.abs(row.balance))}</span>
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

                            {/* 10. Actions */}
                            <td className="p-2.5 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {isSelfRider && row.status === 'draft' && (
                                  <button
                                    type="button"
                                    onClick={() => handleSubmitRow(row.riderId)}
                                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg text-[11px] transition shadow"
                                    title="Submit my daily collection"
                                  >
                                    Submit
                                  </button>
                                )}

                                {activeUser.role !== 'rider' && row.status !== 'verified' && row.status !== 'locked' && (
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyRow(row.riderId)}
                                    className="px-2 py-1 bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white border border-emerald-500/40 font-bold rounded-lg text-[11px] transition"
                                    title="Verify collection numbers"
                                  >
                                    Verify
                                  </button>
                                )}

                                {(activeUser.role === 'owner' || activeUser.role === 'hub_incharge' || isSuperAdmin) && (!isListedInHubRiders || (!isDayLocked && row.status !== 'locked')) && (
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
                        {formatINR(gridTotals.c1)}
                      </td>
                      <td className="p-3 text-amber-300 font-mono">
                        {formatINR(gridTotals.c2)}
                      </td>
                      <td className="p-3 text-emerald-300 bg-slate-900 font-mono text-sm">
                        {formatINR(gridTotals.totalCod)}
                      </td>
                      <td className="p-3 text-emerald-400 font-mono">
                        {formatINR(gridTotals.cash)}
                      </td>
                      <td className="p-3 text-purple-400 font-mono">
                        {formatINR(gridTotals.online)}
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
                      <td colSpan={2} className="p-3 text-right text-slate-400 text-[11px]">
                        Auto-Tallied by Hub System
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
                    id="modal-toggle-day-reconciled-btn"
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
                  hubName={hubName || 'कूरियर हब'}
                  isDarkTheme={true}
                  hubId={userId}
                  cloudWithdrawals={sheetWithdrawals}
                />
              </div>
            </div>
          )}

          {/* TAB 2: STAFF & RIDER ACCESS CONTROL (PIN MANAGEMENT) */}
          {activeTab === 'access_control' && (
            <div className="space-y-4 max-w-4xl mx-auto">
              <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Key className="w-4 h-4 text-emerald-400" />
                    <span>Staff & Rider Access Control (4-Digit PIN Security)</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Assign individual 4-digit PINs and roles. Riders can only edit their own assigned row.
                  </p>
                </div>

                <button
                  type="button"
                  id="save-staff-access-btn"
                  onClick={handleSaveStaffAccess}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md active:scale-95 transition cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Saving...' : 'Save All PINs'}</span>
                </button>
              </div>

              {/* Roles Breakdown Info Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="font-bold text-sky-400">🚴 Rider</span>
                  <p className="text-[11px] text-slate-400 mt-1">Can edit only their own daily row; read-only for others.</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="font-bold text-amber-400">⭐ Team Leader</span>
                  <p className="text-[11px] text-slate-400 mt-1">Can review and verify rider submissions.</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="font-bold text-purple-400">🛡️ Supervisor</span>
                  <p className="text-[11px] text-slate-400 mt-1">Can review team balances & flag discrepancies.</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="font-bold text-emerald-400">👑 Hub Incharge</span>
                  <p className="text-[11px] text-slate-400 mt-1">Full edit, audit review & day-end lock permissions.</p>
                </div>
              </div>

              {/* Staff & Rider List */}
              <div className="rounded-xl border border-slate-800 bg-slate-950 divide-y divide-slate-850 overflow-hidden">
                {staffUsers.map((staff, index) => {
                  const isRevealed = !!revealedPins[staff.id];

                  return (
                    <div
                      key={staff.id}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-900/60 transition"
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
                          <span className={`text-[10px] font-bold uppercase px-2 py-0.2 rounded-full border mt-0.5 inline-block ${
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

                          {staff.role !== 'rider' && (
                            <label 
                              className={`flex items-center gap-1 cursor-pointer px-1.5 py-0.5 rounded border text-[10px] mt-1 transition ${
                                staff.canEditEntries 
                                  ? 'bg-amber-950/70 border-amber-500/60 text-amber-300 font-bold' 
                                  : 'bg-slate-900 border-slate-800 text-slate-400'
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
                          )}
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
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                        >
                          <option value="rider">Rider</option>
                          <option value="team_leader">Team Leader</option>
                          <option value="supervisor">Supervisor</option>
                          <option value="hub_incharge">Hub Incharge</option>
                        </select>

                        {/* 4-Digit PIN */}
                        <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1">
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
                        {(activeUser.role === 'owner' || activeUser.role === 'hub_incharge' || isSuperAdmin) && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTarget({ kind: 'staff', staff })}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/80 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/50 transition cursor-pointer"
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

          {/* TAB 3: AUDIT TRAIL / EDIT LOGS */}
          {activeTab === 'audit_logs' && (
            <div className="space-y-3 max-w-4xl mx-auto">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-emerald-400" />
                    <span>Audit Trail Foundation (Discrepancy & Alteration Log)</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Tracks post-submission edits with exact timestamps, previous vs new values & authorized personnel.
                  </p>
                </div>
                <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                  {auditLogs.length} Events Logged
                </span>
              </div>

              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 rounded-xl bg-slate-950 border border-slate-800">
                  No post-submission edits or discrepancies recorded yet. Pristine audit trail!
                </div>
              ) : (
                <div className="divide-y divide-slate-850 rounded-xl bg-slate-950 border border-slate-800 overflow-hidden text-xs">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="p-3 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white">{log.riderName}</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono">
                            Field: {log.field}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold uppercase">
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

        </div>

        {/* Modal Footer */}
        <div className="p-3.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Active Persona: <strong className="text-white">{activeUser.name}</strong> ({activeUser.role.toUpperCase()})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-200 font-semibold transition cursor-pointer"
          >
            Close / Return to Dashboard
          </button>
        </div>
      </div>

      {/* 4-DIGIT PIN AUTHENTICATION / PERSONA SWITCHER MODAL */}
      {isPinModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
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
                <X className="w-5 h-5" />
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
                  className="w-full text-center text-2xl font-mono tracking-widest py-2 bg-slate-950 border border-slate-700 rounded-xl text-amber-300 focus:outline-none focus:border-emerald-500"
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

      {/* CONFIGURE COMPANIES & HUB UPI ID MODAL */}
      {isCompanyConfigOpen && (
        <div className="fixed inset-0 z-60 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-emerald-500/40 w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400">
                  <Settings2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">हब सेटिंग्स & UPI ID</h3>
                  <p className="text-[11px] text-slate-400">कूरियर कंपनी नाम व राइडर कलेक्शन UPI ID</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCompanyConfigOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCompanyConfig} className="space-y-3.5">
              <div>
                <label className="text-xs text-slate-300 block mb-1 font-semibold">Company 1 Column Name</label>
                <input
                  type="text"
                  value={tempCompany1}
                  onChange={(e) => setTempCompany1(e.target.value)}
                  placeholder="e.g. Valmo COD"
                  className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-bold"
                />
              </div>

              <div>
                <label className="text-xs text-slate-300 block mb-1 font-semibold">Company 2 Column Name</label>
                <input
                  type="text"
                  value={tempCompany2}
                  onChange={(e) => setTempCompany2(e.target.value)}
                  placeholder="e.g. Xpressbees COD"
                  className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-bold"
                />
              </div>

              <div className="pt-2 border-t border-slate-800">
                <label className="text-xs text-emerald-400 block mb-1 font-bold flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>हब कलेक्शन UPI ID (GPay / PhonePe / Paytm)</span>
                </label>
                <input
                  type="text"
                  value={tempHubUpiId}
                  onChange={(e) => setTempHubUpiId(e.target.value)}
                  placeholder="उदा. 9876543210@ybl या hubname@okaxis"
                  className="w-full px-3 py-2 bg-slate-950 border border-emerald-500/50 rounded-xl text-xs text-emerald-300 placeholder-slate-500 focus:outline-none focus:border-emerald-400 font-mono tracking-wide"
                />
                <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                  💡 राइडर ऐप में ऑनलाइन पैसा डालते ही सीधे GPay/PhonePe में यह UPI ID और रकम ऑटोमैटिक भर जाएगी।
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsCompanyConfigOpen(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  रद्द करें
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md cursor-pointer transition active:scale-95"
                >
                  सेटिंग्स सेव करें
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
          targetCashAmount={denomModalRider.rider.cashDeposit}
          riderName={denomModalRider.rider.riderName}
          date={selectedDate}
          onConfirm={(denom) => {
            handleDenominationConfirm(denomModalRider.rider.riderId, denom);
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
        <div className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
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
