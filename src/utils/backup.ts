import {
  Rider,
  DeliveryEntry,
  SettlementRecord,
  DailyCodSheetData,
  CodAuditLog,
  RiderAttendanceRecord,
  HubDailyExpenseRecord,
} from '../types';
import { getTodayDateString } from './formatters';
import { exportFileNativelyOrWeb } from './fileExporter';

interface BackupData {
  userEmail?: string | null;
  riders: Rider[];
  entries: DeliveryEntry[];
  settlements: SettlementRecord[];
  settings?: any;
  codSheets?: DailyCodSheetData[];
  codAuditLogs?: CodAuditLog[];
  attendanceRecords?: RiderAttendanceRecord[];
  hubExpenses?: HubDailyExpenseRecord[];
}

/**
 * Generates and downloads a complete JSON backup file to the user's phone or computer.
 */
export async function downloadJsonBackup({
  userEmail,
  riders,
  entries,
  settlements,
  settings,
  codSheets,
  codAuditLogs,
  attendanceRecords,
  hubExpenses,
}: BackupData): Promise<void> {
  const totalParcels = entries.reduce((sum, e) => sum + (e.parcels || 0), 0);
  const totalEarnings = entries.reduce((sum, e) => sum + (e.totalEarnings || 0), 0);
  const unpaidCount = entries.filter((e) => e.status === 'Unpaid').length;
  const paidCount = entries.filter((e) => e.status === 'Paid').length;

  const validCodSheets = Array.isArray(codSheets) ? codSheets : [];
  const validAuditLogs = Array.isArray(codAuditLogs) ? codAuditLogs : [];
  const validAttendance = Array.isArray(attendanceRecords) ? attendanceRecords : [];
  const validExpenses = Array.isArray(hubExpenses) ? hubExpenses : [];

  let totalCodCollections = 0;
  let totalCashDeposits = 0;
  let totalOnlineDeposits = 0;
  let totalShortageAmount = 0;

  validCodSheets.forEach((sheet) => {
    (sheet.entries || []).forEach((e) => {
      totalCodCollections += Number(e.totalCod) || 0;
      totalCashDeposits += Number(e.cashDeposit) || 0;
      totalOnlineDeposits += Number(e.onlineDeposit) || 0;
      const deposit = (Number(e.cashDeposit) || 0) + (Number(e.onlineDeposit) || 0);
      const short = (Number(e.totalCod) || 0) - deposit;
      if (short > 0) totalShortageAmount += short;
    });
  });

  const backupPayload = {
    appName: 'Courier Rider Payout & Delivery Manager',
    version: '2.1',
    exportedAt: new Date().toISOString(),
    userEmail: userEmail || 'Local Guest User',
    summary: {
      totalRiders: riders.length,
      totalDeliveryEntries: entries.length,
      totalParcelsDelivered: totalParcels,
      totalPayoutINR: totalEarnings,
      unpaidEntriesCount: unpaidCount,
      paidEntriesCount: paidCount,
      totalSettlements: settlements.length,
      totalCodSheets: validCodSheets.length,
      totalCodAmount: totalCodCollections,
      totalCodCashDeposited: totalCashDeposits,
      totalCodOnlineDeposited: totalOnlineDeposits,
      totalCodShortage: totalShortageAmount,
      totalCodAuditLogs: validAuditLogs.length,
      totalAttendanceRecords: validAttendance.length,
      totalHubExpenses: validExpenses.length,
    },
    riders,
    deliveries: entries,
    settlements,
    codSheets: validCodSheets,
    codAuditLogs: validAuditLogs,
    attendanceRecords: validAttendance,
    hubExpenses: validExpenses,
    settings: settings || { defaultBaseRate: 13, defaultIncentiveRate: 2, incentivesEnabled: true },
  };

  const jsonString = JSON.stringify(backupPayload, null, 2);
  const todayStr = getTodayDateString();
  const fileName = `courier_payout_backup_${todayStr}.json`;

  await exportFileNativelyOrWeb({
    filename: fileName,
    content: jsonString,
    mimeType: 'application/json;charset=utf-8;',
    title: 'Courier Payout Backup (JSON)',
    text: `Complete Hub JSON Backup (${todayStr})`,
  });
}

/**
 * Generates and downloads a complete Master Excel/CSV backup file containing all
 * Riders, Deliveries, Settlements, COD Sheets, Attendance, Hub Expenses, and Full Audit Logs.
 */
export async function downloadExcelMasterBackup({
  userEmail,
  riders,
  entries,
  settlements,
  codSheets = [],
  codAuditLogs = [],
  attendanceRecords = [],
  hubExpenses = [],
}: BackupData): Promise<void> {
  const lines: string[] = [];

  // UTF-8 BOM so Excel opens Hindi/Special chars cleanly
  lines.push('\uFEFF');

  // 1. MASTER HEADER
  lines.push('=== COURIER RIDER PAYOUT & DELIVERY MANAGER - COMPLETE MASTER BACKUP ===');
  lines.push(`Exported At,"${new Date().toLocaleString('en-IN')}"`);
  lines.push(`User Email,"${userEmail || 'Local User'}"`);
  lines.push(`Total Riders,${riders.length}`);
  lines.push(`Total Deliveries,${entries.length}`);
  lines.push(`Total Settlements,${settlements.length}`);
  lines.push(`Total COD Sheets,${codSheets.length}`);
  lines.push(`Total Attendance Records,${attendanceRecords.length}`);
  lines.push(`Total Hub Expenses,${hubExpenses.length}`);
  lines.push(`Total COD Audit Logs,${codAuditLogs.length}`);
  lines.push('');

  // 2. RIDERS SECTION
  lines.push('=== RIDERS MASTER LIST ===');
  lines.push('Rider ID,Name,Phone,Vehicle,Status,Joined Date,Total Advances');
  riders.forEach((r) => {
    lines.push(`"${r.id}","${r.name}","${r.phone || ''}","${r.vehicleType || ''}","${r.status || 'active'}","${r.joinedDate || ''}",${r.totalAdvance || 0}`);
  });
  lines.push('');

  // 3. DELIVERIES SECTION
  lines.push('=== DELIVERY ENTRIES ===');
  lines.push('Entry ID,Date,Rider ID,Parcels,Base Rate,Base Amount,Incentive Rate,Incentive Amount,Total Earnings,Status,Created At');
  entries.forEach((e) => {
    lines.push(`"${e.id}","${e.date}","${e.riderId}",${e.parcels || 0},${e.baseRate || 0},${e.baseAmount || 0},${e.incentiveRate || 0},${e.incentiveAmount || 0},${e.totalEarnings || 0},"${e.status}","${e.createdAt || ''}"`);
  });
  lines.push('');

  // 4. SETTLEMENTS SECTION
  lines.push('=== SETTLEMENT RECORDS ===');
  lines.push('Settlement ID,Start Date,End Date,Paid At,Rider ID,Gross Total,Advance Deducted,Net Paid,Payment Mode,UTR,Status');
  settlements.forEach((s) => {
    lines.push(`"${s.id}","${s.startDate}","${s.endDate}","${s.paidAt || ''}","${s.riderId}",${s.grossTotal || 0},${s.advanceAmount || 0},${s.netTotal || 0},"${s.paymentMode || ''}","${s.paymentUtr || ''}","${s.status}"`);
  });
  lines.push('');

  // 5. COD DAILY SHEETS SECTION
  lines.push('=== DAILY COD SHEETS & RIDER COLLECTIONS ===');
  lines.push('Date,Rider ID,Rider Name,Company 1 COD,Company 2 COD,Total COD,Cash Deposit,Online Deposit,Total Deposit,Balance,Status,Locked');
  codSheets.forEach((sheet) => {
    (sheet.entries || []).forEach((e) => {
      lines.push(`"${e.date || sheet.date}","${e.riderId}","${e.riderName}",${e.company1Amount || 0},${e.company2Amount || 0},${e.totalCod || 0},${e.cashDeposit || 0},${e.onlineDeposit || 0},${e.totalDeposit || 0},${e.balance || 0},"${e.status || 'draft'}",${Boolean(sheet.isLocked)}`);
    });
  });
  lines.push('');

  // 6. RIDER ATTENDANCE SECTION
  lines.push('=== RIDER ATTENDANCE RECORDS ===');
  lines.push('Date,Rider ID,Rider Name,Status,Bag Number,Marked At');
  attendanceRecords.forEach((att) => {
    const bag = String(att.bagNumber || '').replace(/"/g, '""');
    lines.push(`"${att.date}","${att.riderId}","${att.riderName || ''}","${att.status}","${bag}","${att.markedAt || ''}"`);
  });
  lines.push('');

  // 7. HUB EXPENSES SECTION
  lines.push('=== HUB DAILY EXPENSES ===');
  lines.push('Expense ID,Date,Category,Description,Amount,Created At');
  hubExpenses.forEach((exp) => {
    const desc = String(exp.description || '').replace(/"/g, '""');
    lines.push(`"${exp.id}","${exp.date}","${exp.category}","${desc}",${exp.amount || 0},"${exp.createdAt || ''}"`);
  });
  lines.push('');

  // 8. COD AUDIT LOGS SECTION (RE-ENABLED COMPLETE AUDIT TRAIL)
  lines.push('=== COD AUDIT TRAIL & EDIT HISTORY ===');
  lines.push('Audit ID,Timestamp,Edited By,Role,Rider ID,Rider Name,Date,Field,Previous Value,Updated Value,Notes');
  codAuditLogs.forEach((log) => {
    const prev = String(log.previousValue ?? '').replace(/"/g, '""');
    const updated = String(log.newValue ?? log.updatedValue ?? '').replace(/"/g, '""');
    const notes = String(log.notes ?? '').replace(/"/g, '""');
    lines.push(`"${log.id}","${log.timestamp || log.editedAt || ''}","${log.changedBy}","${log.role}","${log.riderId}","${log.riderName}","${log.date}","${log.field}","${prev}","${updated}","${notes}"`);
  });

  const csvContent = lines.join('\n');
  const todayStr = getTodayDateString();
  const fileName = `courier_master_backup_${todayStr}.csv`;

  await exportFileNativelyOrWeb({
    filename: fileName,
    content: csvContent,
    mimeType: 'text/csv;charset=utf-8;',
    title: 'Master Excel Backup (CSV)',
    text: `Complete Master Hub Excel Backup (${todayStr})`,
  });
}

export interface ParsedBackupResult {
  riders: Rider[];
  entries: DeliveryEntry[];
  settlements: SettlementRecord[];
  summary?: any;
  userEmail?: string;
  settings?: any;
  codSheets?: DailyCodSheetData[];
  codAuditLogs?: CodAuditLog[];
}

function safeParseJsonString(val: any): any {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return val;
      }
    }
  }
  return val;
}

function isDeliveryItem(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  return (
    item.parcels !== undefined ||
    item.totalEarnings !== undefined ||
    item.baseAmount !== undefined ||
    (item.riderId !== undefined && item.date !== undefined) ||
    item.hasIncentive !== undefined
  );
}

function isRiderItem(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  // If it has parcels or grossTotal, it's not a rider
  if (item.parcels !== undefined || item.grossTotal !== undefined || item.netTotal !== undefined) {
    return false;
  }
  return (
    item.name !== undefined &&
    (item.phone !== undefined ||
      item.vehicleType !== undefined ||
      item.joinedDate !== undefined ||
      (typeof item.id === 'string' && item.id.toLowerCase().includes('rider')) ||
      item.active !== undefined)
  );
}

function isSettlementItem(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  return (
    item.grossTotal !== undefined ||
    item.netTotal !== undefined ||
    Array.isArray(item.entryIds) ||
    item.status === 'PAID'
  );
}

function normalizeRider(raw: any, index: number): Rider {
  const id = String(raw.id || raw._id || raw.riderId || raw.rider_id || `rider_${Date.now()}_${index}`);
  const name = String(raw.name || raw.riderName || raw.fullName || `Rider ${index + 1}`).trim();
  const phone = String(raw.phone || raw.riderPhone || raw.mobile || raw.contact || raw.phoneNumber || '').trim();
  const vehicleType = raw.vehicleType || raw.vehicle || raw.bike || raw.transport || 'Hero Splendor (Bike)';
  const joinedDate = raw.joinedDate || raw.joinDate || raw.createdDate || raw.date || getTodayDateString();
  const active = raw.active !== undefined ? Boolean(raw.active) : true;
  const order = typeof raw.order === 'number' ? raw.order : index;

  return {
    id,
    name,
    phone,
    vehicleType,
    joinedDate,
    active,
    order,
    baseRate: typeof raw.baseRate === 'number' ? raw.baseRate : undefined,
    incentiveRate: typeof raw.incentiveRate === 'number' ? raw.incentiveRate : undefined,
    incentiveEnabled: raw.incentiveEnabled !== undefined ? Boolean(raw.incentiveEnabled) : undefined,
  };
}

function normalizeDelivery(raw: any, index: number, ridersMap: Map<string, Rider>): DeliveryEntry {
  const id = String(raw.id || raw._id || raw.entryId || raw.entry_id || `entry_${Date.now()}_${index}`);
  const riderId = String(raw.riderId || raw.rider_id || raw.rider || '');
  const matchedRider = ridersMap.get(riderId);

  const riderName = String(raw.riderName || raw.name || matchedRider?.name || 'Unknown Rider');
  const riderPhone = String(raw.riderPhone || raw.phone || raw.mobile || matchedRider?.phone || '');
  const date = String(raw.date || raw.deliveryDate || raw.logDate || raw.entryDate || getTodayDateString());
  const parcels = Number(
    raw.parcels ??
    raw.packets ??
    raw.packetCount ??
    raw.deliveredPackets ??
    raw.count ??
    raw.totalParcels ??
    raw.packages ??
    0
  ) || 0;
  const baseRate = Number(raw.baseRate ?? matchedRider?.baseRate ?? 13) || 13;
  const hasIncentive = Boolean(raw.hasIncentive ?? raw.incentive ?? false);
  const incentiveRate = Number(raw.incentiveRate ?? matchedRider?.incentiveRate ?? 2) || 2;

  const baseAmount = typeof raw.baseAmount === 'number' ? raw.baseAmount : parcels * baseRate;
  const incentiveAmount =
    typeof raw.incentiveAmount === 'number' ? raw.incentiveAmount : parcels * (hasIncentive ? incentiveRate : 0);
  const totalEarnings =
    typeof raw.totalEarnings === 'number'
      ? raw.totalEarnings
      : (typeof raw.dailyPayout === 'number'
          ? raw.dailyPayout
          : (typeof raw.payoutAmount === 'number'
              ? raw.payoutAmount
              : (typeof raw.amount === 'number' ? raw.amount : baseAmount + incentiveAmount)));

  const rawStatus = String(raw.status || raw.paymentStatus || (raw.isPaid ? 'Paid' : 'Unpaid')).trim().toLowerCase();
  const status: 'Unpaid' | 'Paid' = (rawStatus === 'paid' || raw.isPaid === true) ? 'Paid' : 'Unpaid';
  const createdAt = raw.createdAt || raw.created_at || new Date().toISOString();

  return {
    id,
    riderId,
    riderName,
    riderPhone,
    date,
    parcels,
    baseRate,
    hasIncentive,
    incentiveRate,
    baseAmount,
    incentiveAmount,
    totalEarnings,
    status,
    paidAt: raw.paidAt || (status === 'Paid' ? (raw.paid_at || new Date().toISOString()) : undefined),
    advanceAmount: typeof raw.advanceAmount === 'number' ? raw.advanceAmount : undefined,
    advanceDate: raw.advanceDate,
    settlementId: raw.settlementId,
    notes: raw.notes || raw.remarks,
    createdAt,
  };
}

function normalizeSettlement(raw: any, index: number): SettlementRecord {
  return {
    id: String(raw.id || raw._id || `settlement_${Date.now()}_${index}`),
    riderId: String(raw.riderId || raw.rider_id || ''),
    riderName: String(raw.riderName || raw.name || 'Unknown Rider'),
    riderPhone: String(raw.riderPhone || raw.phone || ''),
    startDate: String(raw.startDate || raw.start_date || getTodayDateString()),
    endDate: String(raw.endDate || raw.end_date || getTodayDateString()),
    entryIds: Array.isArray(raw.entryIds) ? raw.entryIds.map(String) : [],
    totalParcels: Number(raw.totalParcels ?? raw.parcels ?? raw.packets) || 0,
    baseAmount: Number(raw.baseAmount) || 0,
    incentiveAmount: Number(raw.incentiveAmount) || 0,
    grossTotal: Number(raw.grossTotal ?? raw.total) || 0,
    advanceAmount: Number(raw.advanceAmount ?? raw.advance) || 0,
    advanceDate: raw.advanceDate,
    netTotal: Number(raw.netTotal ?? raw.payoutAmount ?? raw.netPayout) || 0,
    paidAt: String(raw.paidAt || raw.paid_at || new Date().toISOString()),
    status: 'PAID',
  };
}

/**
 * Robust universal parser for backups, JSON strings, localStorage dumps, and API responses
 */
export function parseBackupContent(content: string | any): ParsedBackupResult {
  let parsed: any = content;
  if (typeof content === 'string') {
    const trimmed = content.trim();
    // Check if HTML containing JSON script tags
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.includes('<script')) {
      // Extract script tags that might contain JSON
      const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      let extractedJson: any = null;
      while ((match = scriptRegex.exec(trimmed)) !== null) {
        const body = match[1].trim();
        if ((body.startsWith('{') && body.endsWith('}')) || (body.startsWith('[') && body.endsWith(']'))) {
          try {
            extractedJson = JSON.parse(body);
            if (extractedJson && (extractedJson.riders || extractedJson.deliveries || Array.isArray(extractedJson))) {
              parsed = extractedJson;
              break;
            }
          } catch {}
        }
      }
      if (!extractedJson) {
        // Search for JSON substrings
        const jsonMatch = trimmed.match(/\{[\s\S]*"riders"[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch {}
        }
      }
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('Invalid JSON format. Please provide valid JSON content.');
      }
    }
  }

  if (!parsed || (typeof parsed !== 'object' && !Array.isArray(parsed))) {
    throw new Error('Data payload is empty or corrupted.');
  }

  let rawRiders: any[] = [];
  let rawEntries: any[] = [];
  let rawSettlements: any[] = [];

  // Case 1: The backup itself is a top-level array of items
  if (Array.isArray(parsed)) {
    parsed.forEach((item) => {
      if (isDeliveryItem(item)) {
        rawEntries.push(item);
      } else if (isSettlementItem(item)) {
        rawSettlements.push(item);
      } else if (isRiderItem(item)) {
        rawRiders.push(item);
      } else {
        // Fallback: If it has riderId or parcels, assume delivery; otherwise rider
        if (item?.parcels !== undefined || item?.riderId !== undefined) {
          rawEntries.push(item);
        } else if (item?.name) {
          rawRiders.push(item);
        }
      }
    });
  } else {
    // Case 2: Object representation
    // Unwrap nested container wrappers like { data: ... } or { backup: ... }
    let targetObj = parsed;
    if (targetObj.data && typeof targetObj.data === 'object' && !Array.isArray(targetObj.data)) {
      targetObj = { ...targetObj, ...targetObj.data };
    }
    if (targetObj.backup && typeof targetObj.backup === 'object' && !Array.isArray(targetObj.backup)) {
      targetObj = { ...targetObj, ...targetObj.backup };
    }
    if (targetObj.payload && typeof targetObj.payload === 'object' && !Array.isArray(targetObj.payload)) {
      targetObj = { ...targetObj, ...targetObj.payload };
    }

    // Scan all keys (case-insensitive and handling localStorage dumps like 'courier_riders_v1')
    for (const key of Object.keys(targetObj)) {
      const lowerKey = key.toLowerCase();
      let value = safeParseJsonString(targetObj[key]);

      // If value is an object (id -> item map) rather than array, convert to array
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const valuesList = Object.values(value);
        if (valuesList.length > 0 && typeof valuesList[0] === 'object') {
          value = valuesList;
        }
      }

      if (Array.isArray(value)) {
        if (
          lowerKey === 'riders' ||
          lowerKey === 'rider' ||
          lowerKey === 'riderslist' ||
          lowerKey === 'riders_list' ||
          lowerKey === 'operators' ||
          lowerKey === 'operator' ||
          lowerKey === 'drivers' ||
          lowerKey === 'agents' ||
          lowerKey === 'workers' ||
          lowerKey.includes('courier_riders')
        ) {
          rawRiders.push(...value);

          // If operators have nested logs, extract them as delivery entries
          value.forEach((op: any, opIdx: number) => {
            if (op && typeof op === 'object' && Array.isArray(op.logs)) {
              op.logs.forEach((log: any, logIdx: number) => {
                const dateStr = targetObj.log_list_timestamp
                  ? new Date(targetObj.log_list_timestamp).toISOString().slice(0, 10)
                  : getTodayDateString();
                rawEntries.push({
                  id: log.log_id || log.id || `entry_op_${opIdx}_${logIdx}`,
                  riderId: String(op.id || `rider_op_${opIdx}`),
                  riderName: String(op.name || `Operator ${opIdx + 1}`),
                  riderPhone: String(Array.isArray(op.email) ? op.email[0] : (op.phone || op.email || '')),
                  date: dateStr,
                  parcels: typeof log.parcels === 'number' ? log.parcels : 45,
                  baseRate: 13,
                  hasIncentive: false,
                  incentiveRate: 2,
                  status: 'Unpaid',
                  notes: log.description || log.url || '',
                });
              });
            }
          });
        } else if (
          lowerKey === 'deliveries' ||
          lowerKey === 'entries' ||
          lowerKey === 'deliveryentries' ||
          lowerKey === 'delivery_entries' ||
          lowerKey === 'dailyentries' ||
          lowerKey === 'daily_entries' ||
          lowerKey === 'logs' ||
          lowerKey === 'records' ||
          lowerKey.includes('courier_deliveries')
        ) {
          rawEntries.push(...value);
        } else if (
          lowerKey === 'settlements' ||
          lowerKey === 'settlement' ||
          lowerKey === 'settlementrecords' ||
          lowerKey.includes('courier_settlements')
        ) {
          rawSettlements.push(...value);
        }
      }
    }

    // If still not identified, inspect any unknown arrays in targetObj
    if (rawRiders.length === 0 && rawEntries.length === 0) {
      for (const [key, val] of Object.entries(targetObj)) {
        const parsedVal = safeParseJsonString(val);
        const list = Array.isArray(parsedVal)
          ? parsedVal
          : parsedVal && typeof parsedVal === 'object'
          ? Object.values(parsedVal)
          : [];

        if (Array.isArray(list) && list.length > 0 && typeof list[0] === 'object') {
          list.forEach((item: any) => {
            if (isDeliveryItem(item)) {
              rawEntries.push(item);
            } else if (isSettlementItem(item)) {
              rawSettlements.push(item);
            } else if (isRiderItem(item)) {
              rawRiders.push(item);
            }
          });
        }
      }
    }

    // Check nested users structure e.g. { users: { <uid>: { riders: [...], deliveries: [...] } } }
    if (rawRiders.length === 0 && rawEntries.length === 0 && targetObj.users && typeof targetObj.users === 'object') {
      const userObjects = Object.values(targetObj.users);
      userObjects.forEach((uObj: any) => {
        if (uObj && typeof uObj === 'object') {
          if (Array.isArray(uObj.riders)) rawRiders.push(...uObj.riders);
          if (Array.isArray(uObj.deliveries)) rawEntries.push(...uObj.deliveries);
          if (Array.isArray(uObj.entries)) rawEntries.push(...uObj.entries);
          if (Array.isArray(uObj.settlements)) rawSettlements.push(...uObj.settlements);
        }
      });
    }
  }

  // Deduplicate riders by ID (or name+phone)
  const ridersMap = new Map<string, Rider>();
  rawRiders.forEach((raw, idx) => {
    const r = normalizeRider(raw, idx);
    if (!ridersMap.has(r.id)) {
      ridersMap.set(r.id, r);
    }
  });

  // If riders are missing but entries have rider info, auto-derive riders from deliveries
  rawEntries.forEach((raw, idx) => {
    const riderId = String(raw.riderId || raw.rider_id || '');
    if (riderId && !ridersMap.has(riderId)) {
      const name = String(raw.riderName || raw.name || `Rider ${ridersMap.size + 1}`);
      const phone = String(raw.riderPhone || raw.phone || '');
      const derivedRider: Rider = {
        id: riderId,
        name,
        phone,
        vehicleType: 'Hero Splendor (Bike)',
        joinedDate: String(raw.date || getTodayDateString()),
        active: true,
        order: ridersMap.size,
      };
      ridersMap.set(riderId, derivedRider);
    }
  });

  const normalizedRiders = Array.from(ridersMap.values());

  // Deduplicate entries by ID
  const entriesMap = new Map<string, DeliveryEntry>();
  rawEntries.forEach((raw, idx) => {
    const entry = normalizeDelivery(raw, idx, ridersMap);
    if (!entriesMap.has(entry.id)) {
      entriesMap.set(entry.id, entry);
    }
  });
  const normalizedEntries = Array.from(entriesMap.values());

  // Deduplicate settlements by ID
  const settlementsMap = new Map<string, SettlementRecord>();
  rawSettlements.forEach((raw, idx) => {
    const s = normalizeSettlement(raw, idx);
    if (!settlementsMap.has(s.id)) {
      settlementsMap.set(s.id, s);
    }
  });
  const normalizedSettlements = Array.from(settlementsMap.values());

  if (normalizedRiders.length === 0 && normalizedEntries.length === 0 && normalizedSettlements.length === 0) {
    const detectedKeys = Object.keys(parsed).slice(0, 8).join(', ');
    throw new Error(
      `No riders or delivery entries found in this backup file (Found keys: [${detectedKeys || 'none'}]). Please ensure you selected a valid Courier Rider Payout JSON file.`
    );
  }

  let rawSettings: any = null;
  let rawCodSheets: DailyCodSheetData[] = [];
  let rawCodAuditLogs: CodAuditLog[] = [];

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    rawSettings =
      parsed.settings ||
      parsed.rateConfig ||
      parsed.userRateConfig ||
      parsed.config ||
      (parsed.data && typeof parsed.data === 'object' ? (parsed.data.settings || parsed.data.rateConfig) : null);

    if (Array.isArray(parsed.codSheets)) {
      rawCodSheets = parsed.codSheets;
    } else if (Array.isArray(parsed.daily_cod_sheets)) {
      rawCodSheets = parsed.daily_cod_sheets;
    } else if (Array.isArray(parsed.cod_sheets)) {
      rawCodSheets = parsed.cod_sheets;
    }

    if (Array.isArray(parsed.codAuditLogs)) {
      rawCodAuditLogs = parsed.codAuditLogs;
    } else if (Array.isArray(parsed.cod_audit_logs)) {
      rawCodAuditLogs = parsed.cod_audit_logs;
    } else if (Array.isArray(parsed.auditLogs)) {
      rawCodAuditLogs = parsed.auditLogs;
    }
  }

  return {
    riders: normalizedRiders,
    entries: normalizedEntries,
    settlements: normalizedSettlements,
    summary: parsed.summary,
    userEmail: parsed.userEmail,
    settings: rawSettings,
    codSheets: rawCodSheets,
    codAuditLogs: rawCodAuditLogs,
  };
}

/**
 * Parses a File object by extracting its text content and running universal parser
 */
export async function parseBackupFile(file: File): Promise<ParsedBackupResult> {
  const text = await file.text();
  return parseBackupContent(text);
}
