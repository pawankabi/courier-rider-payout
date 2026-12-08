import { db } from '../firebase';
import {
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
} from 'firebase/firestore';
import {
  RiderAttendanceRecord,
  HubDailyExpenseRecord,
  DeliveryEntry,
} from '../types';
import { getTodayDateString } from '../utils/formatters';
import { cleanForFirestore } from './firestoreSync';
import { safeLocalStorageSet } from './appStorageAndFirebaseShield';

const LOCAL_ATTENDANCE_KEY = 'cp_hub_attendance_';
const LOCAL_EXPENSES_KEY = 'cp_hub_expenses_';
const LOCAL_COMPANY_RATE_KEY = 'cp_hub_company_rate_';

/**
 * 0. Persist & Load Hub Company Rate Per Parcel (for P&L)
 */
export async function saveHubCompanyRate(hubId: string, rate: number): Promise<void> {
  const effectiveHubId = (hubId || 'guest').trim();
  const safeRate = Number.isFinite(rate) && rate >= 0 ? rate : 18;

  try {
    safeLocalStorageSet(`${LOCAL_COMPANY_RATE_KEY}${effectiveHubId}`, String(safeRate), effectiveHubId);
  } catch {}

  if (db && effectiveHubId !== 'guest') {
    try {
      const docRef = doc(db, 'hubs', effectiveHubId, 'settings', 'pnl_config');
      await setDoc(
        docRef,
        { companyRatePerParcel: safeRate, updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (err) {
      console.warn('Company rate firestore write notice:', err);
    }
  }
}

export async function loadHubCompanyRate(hubId: string, fallback = 18): Promise<number> {
  const effectiveHubId = (hubId || 'guest').trim();
  let resolvedRate: number | null = null;

  try {
    const raw = localStorage.getItem(`${LOCAL_COMPANY_RATE_KEY}${effectiveHubId}`);
    if (raw !== null && raw !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        resolvedRate = parsed;
      }
    }
  } catch {}

  if (db && effectiveHubId !== 'guest') {
    try {
      const docRef = doc(db, 'hubs', effectiveHubId, 'settings', 'pnl_config');
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data() as any;
        const cloudRate = Number(data?.companyRatePerParcel);
        if (Number.isFinite(cloudRate) && cloudRate >= 0) {
          resolvedRate = cloudRate;
          try {
            safeLocalStorageSet(`${LOCAL_COMPANY_RATE_KEY}${effectiveHubId}`, String(cloudRate), effectiveHubId);
          } catch {}
        }
      }
    } catch (err) {
      console.warn('Company rate firestore read notice:', err);
    }
  }

  return resolvedRate !== null ? resolvedRate : fallback;
}

/**
 * 1. Save Rider Attendance Record for a Date
 */
export async function saveRiderAttendance(
  hubId: string,
  record: RiderAttendanceRecord
): Promise<void> {
  const effectiveHubId = (hubId || 'guest').trim();
  const dateStr = record.date || getTodayDateString();
  const storageKey = `${LOCAL_ATTENDANCE_KEY}${effectiveHubId}_${dateStr}`;

  // Local storage update
  try {
    const raw = localStorage.getItem(storageKey);
    const list: RiderAttendanceRecord[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex((r) => r.riderId === record.riderId);
    if (idx >= 0) {
      list[idx] = record;
    } else {
      list.push(record);
    }
    safeLocalStorageSet(storageKey, JSON.stringify(list), effectiveHubId);
  } catch {}

  // Firestore
  if (db && effectiveHubId !== 'guest') {
    try {
      const docRef = doc(db, 'hubs', effectiveHubId, 'attendance', `${dateStr}_${record.riderId}`);
      await setDoc(docRef, cleanForFirestore(record), { merge: true });
    } catch (err) {
      console.warn('Attendance firestore write notice:', err);
    }
  }
}

/**
 * Load Attendance Records for a Date
 */
export async function loadRiderAttendance(
  hubId: string,
  date: string
): Promise<RiderAttendanceRecord[]> {
  const effectiveHubId = (hubId || 'guest').trim();
  const dateStr = date || getTodayDateString();
  const recordsMap = new Map<string, RiderAttendanceRecord>();

  // 1. Local storage
  try {
    const raw = localStorage.getItem(`${LOCAL_ATTENDANCE_KEY}${effectiveHubId}_${dateStr}`);
    if (raw) {
      const list: RiderAttendanceRecord[] = JSON.parse(raw);
      list.forEach((r) => recordsMap.set(r.riderId, r));
    }
  } catch {}

  // 2. Firestore
  if (db && effectiveHubId !== 'guest') {
    try {
      const colRef = collection(db, 'hubs', effectiveHubId, 'attendance');
      const snaps = await getDocs(colRef);
      if (!snaps.empty) {
        snaps.docs.forEach((docSnap) => {
          const data = docSnap.data() as RiderAttendanceRecord;
          if (data && data.date === dateStr && data.riderId) {
            recordsMap.set(data.riderId, data);
          }
        });
      }
    } catch (err) {
      console.warn('Notice loading attendance from firestore:', err);
    }
  }

  return Array.from(recordsMap.values());
}

/**
 * Load ALL Attendance Records for a Hub (used for Monthly Summary & Master Backup)
 */
export async function loadAllHubAttendance(
  hubId: string
): Promise<RiderAttendanceRecord[]> {
  const effectiveHubId = (hubId || 'guest').trim();
  const recordsMap = new Map<string, RiderAttendanceRecord>();
  const prefix = `${LOCAL_ATTENDANCE_KEY}${effectiveHubId}_`;

  // 1. Scan all localStorage keys for this hub
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const list: RiderAttendanceRecord[] = JSON.parse(raw);
          if (Array.isArray(list)) {
            list.forEach((rec) => {
              if (rec && rec.date && rec.riderId) {
                recordsMap.set(`${rec.date}_${rec.riderId}`, rec);
              }
            });
          }
        } catch {}
      }
    }
  } catch {}

  // 2. Merge Firestore records
  if (db && effectiveHubId !== 'guest') {
    try {
      const colRef = collection(db, 'hubs', effectiveHubId, 'attendance');
      const snaps = await getDocs(colRef);
      if (!snaps.empty) {
        snaps.docs.forEach((docSnap) => {
          const data = docSnap.data() as RiderAttendanceRecord;
          if (data && data.date && data.riderId) {
            recordsMap.set(`${data.date}_${data.riderId}`, data);
          }
        });
      }
    } catch (err) {
      console.warn('Notice loading all attendance from firestore:', err);
    }
  }

  return Array.from(recordsMap.values()).sort((a, b) =>
    (b.date || '').localeCompare(a.date || '')
  );
}

/**
 * Load Attendance Records for a specific YYYY-MM month
 */
export async function loadRiderAttendanceMonth(
  hubId: string,
  yearMonth: string
): Promise<RiderAttendanceRecord[]> {
  const all = await loadAllHubAttendance(hubId);
  return all.filter((r) => typeof r.date === 'string' && r.date.startsWith(yearMonth));
}

/**
 * 2. Save Hub Daily Expense Record
 */
export async function saveHubExpense(
  hubId: string,
  expense: HubDailyExpenseRecord
): Promise<void> {
  const effectiveHubId = (hubId || 'guest').trim();
  const dateStr = expense.date || getTodayDateString();
  const storageKey = `${LOCAL_EXPENSES_KEY}${effectiveHubId}_${dateStr}`;

  // Local storage update
  try {
    const raw = localStorage.getItem(storageKey);
    const list: HubDailyExpenseRecord[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex((e) => e.id === expense.id);
    if (idx >= 0) {
      list[idx] = expense;
    } else {
      list.push(expense);
    }
    safeLocalStorageSet(storageKey, JSON.stringify(list), effectiveHubId);
  } catch {}

  // Firestore
  if (db && effectiveHubId !== 'guest') {
    try {
      const docRef = doc(db, 'hubs', effectiveHubId, 'expenses', expense.id);
      await setDoc(docRef, cleanForFirestore(expense), { merge: true });
    } catch (err) {
      console.warn('Expense firestore write notice:', err);
    }
  }
}

/**
 * Delete Hub Expense (Soft Delete)
 */
export async function deleteHubExpense(
  hubId: string,
  date: string,
  expenseId: string
): Promise<void> {
  const effectiveHubId = (hubId || 'guest').trim();
  const dateStr = date || getTodayDateString();
  const storageKey = `${LOCAL_EXPENSES_KEY}${effectiveHubId}_${dateStr}`;

  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      let list: HubDailyExpenseRecord[] = JSON.parse(raw);
      list = list.filter((e) => e.id !== expenseId);
      safeLocalStorageSet(storageKey, JSON.stringify(list), effectiveHubId);
    }
  } catch {}

  if (db && effectiveHubId !== 'guest') {
    try {
      const docRef = doc(db, 'hubs', effectiveHubId, 'expenses', expenseId);
      await setDoc(docRef, { isDeleted: true, deletedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.warn('Expense soft-delete firestore notice:', err);
    }
  }
}

/**
 * Load ALL Hub Expenses for a Hub (used for Date Range P&L & Master Backup)
 */
export async function loadAllHubExpenses(
  hubId: string
): Promise<HubDailyExpenseRecord[]> {
  const effectiveHubId = (hubId || 'guest').trim();
  const expensesMap = new Map<string, HubDailyExpenseRecord>();
  const prefix = `${LOCAL_EXPENSES_KEY}${effectiveHubId}_`;

  // 1. Local storage across all dates
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const list: HubDailyExpenseRecord[] = JSON.parse(raw);
          if (Array.isArray(list)) {
            list.forEach((e) => {
              if (e && e.id && !(e as any).isDeleted) {
                expensesMap.set(e.id, e);
              }
            });
          }
        } catch {}
      }
    }
  } catch {}

  // 2. Firestore
  if (db && effectiveHubId !== 'guest') {
    try {
      const colRef = collection(db, 'hubs', effectiveHubId, 'expenses');
      const snaps = await getDocs(colRef);
      if (!snaps.empty) {
        snaps.docs.forEach((docSnap) => {
          const data = docSnap.data() as HubDailyExpenseRecord;
          if (!data || !data.id) return;
          if ((data as any).isDeleted) {
            expensesMap.delete(data.id);
          } else {
            expensesMap.set(data.id, data);
          }
        });
      }
    } catch (err) {
      console.warn('Notice loading all expenses from firestore:', err);
    }
  }

  return Array.from(expensesMap.values()).sort((a, b) =>
    (b.date || '').localeCompare(a.date || '')
  );
}

/**
 * Load Hub Expenses for a Date Range (inclusive YYYY-MM-DD)
 */
export async function loadHubExpensesRange(
  hubId: string,
  startDate: string,
  endDate: string
): Promise<HubDailyExpenseRecord[]> {
  const all = await loadAllHubExpenses(hubId);
  return all.filter((e) => {
    if (!e.date) return false;
    return e.date >= startDate && e.date <= endDate;
  });
}

/**
 * Load Hub Expenses for a Single Date
 */
export async function loadHubExpenses(
  hubId: string,
  date: string
): Promise<HubDailyExpenseRecord[]> {
  const dateStr = date || getTodayDateString();
  return loadHubExpensesRange(hubId, dateStr, dateStr);
}

/**
 * 3. Hub Profit & Loss Calculation (works for Single Day or Date Range / Monthly)
 */
export function calculateHubDailyProfitLoss(
  dateEntries: DeliveryEntry[],
  expenses: HubDailyExpenseRecord[],
  companyRatePerParcel: number = 18
): {
  totalDeliveredParcels: number;
  companyRatePerParcel: number;
  grossCompanyRevenue: number;
  totalRiderPayouts: number;
  grossHubMargin: number;
  totalExpenses: number;
  netProfit: number;
} {
  const activeEntries = (dateEntries || []).filter((e) => !e.isDeleted);
  const totalDeliveredParcels = activeEntries.reduce((sum, e) => sum + (Number(e.parcels) || 0), 0);
  const totalRiderPayouts = activeEntries.reduce((sum, e) => sum + (Number(e.totalEarnings) || 0), 0);
  const grossCompanyRevenue = totalDeliveredParcels * companyRatePerParcel;
  const grossHubMargin = grossCompanyRevenue - totalRiderPayouts;
  const totalExpenses = (expenses || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const netProfit = grossHubMargin - totalExpenses;

  return {
    totalDeliveredParcels,
    companyRatePerParcel,
    grossCompanyRevenue,
    totalRiderPayouts,
    grossHubMargin,
    totalExpenses,
    netProfit,
  };
}
