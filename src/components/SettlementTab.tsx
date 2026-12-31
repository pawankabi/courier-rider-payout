import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  CheckCircle2, 
  Clock, 
  MessageCircle, 
  Calendar, 
  User, 
  Package, 
  Coins, 
  Sparkles, 
  Share2, 
  AlertCircle,
  Receipt,
  Search,
  CheckCheck,
  Wallet,
  MinusCircle,
  Download,
  History,
  X,
  ArrowRight,
  TrendingDown,
  Phone,
  IndianRupee,
  Info,
  RotateCcw,
  Smartphone,
  CreditCard,
  AlertTriangle,
  Save
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { DeliveryEntry, Rider, RiderAdvanceEntry, SettlementRecord, UserRateConfig } from '../types';
import { 
  formatINR, 
  formatDateDisplay, 
  getTodayDateString, 
  getDaysAgoDateString, 
  BASE_RATE, 
  INCENTIVE_RATE 
} from '../utils/formatters';
import { WhatsAppSlipModal } from './WhatsAppSlipModal';
import { WhatsAppSlipData } from '../utils/whatsapp';
import { generatePayoutPDF } from '../utils/pdfGenerator';
import { 
  generateStatementUrl, 
  formatSalarySmsText, 
  dispatchAutomatedSms, 
  getWhatsAppUrl, 
  getNativeSmsUrl 
} from '../services/smsService';
import {
  calculateOpeningBalance,
  isUnsettledIncentive,
  isUnsettledAdvance,
  getActiveIncentives,
  getActiveAdvances,
  calculateActiveAdvanceTotal,
  calculateActiveIncentiveTotal
} from '../utils/payoutCalculations';
import {
  calculateRiderFinancialState,
  calculateMasterSettlement
} from '../utils/masterAccountingEngine';
import { isNativeAndroid, sendNativeBackgroundSms } from '../services/nativeSms';
import { VerifiedBadge } from './VerifiedBadge';
import { launchUpiPayment } from '../services/upiLauncher';

export interface SettlementTabProps {
  riders: Rider[];
  entries: DeliveryEntry[];
  settlements?: SettlementRecord[];
  advances?: RiderAdvanceEntry[];
  hubName?: string;
  isVerifiedHub?: boolean;
  onMarkEntriesPaid: (
    entryIds: string[],
    advanceAmount: number,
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
  ) => void;
  onUndoSettlement?: (settlement: SettlementRecord) => Promise<void> | void;
  onUpdateRider?: (rider: Rider) => void;
  onToggleEntryStatus: (entryId: string) => void;
  onNavigateToRiders: () => void;
  onViewLedger?: (riderId: string) => void;
  userRateConfig?: UserRateConfig;
}

export const SettlementTab: React.FC<SettlementTabProps> = ({
  riders,
  entries,
  settlements = [],
  advances,
  hubName,
  isVerifiedHub = false,
  onMarkEntriesPaid,
  onUndoSettlement,
  onUpdateRider,
  onToggleEntryStatus,
  onNavigateToRiders,
  onViewLedger,
  userRateConfig,
}) => {
  // Filter States
  const [selectedRiderId, setSelectedRiderId] = useState<string>(
    riders.length > 0 ? riders[0].id : ''
  );
  const [startDate, setStartDate] = useState<string>(getDaysAgoDateString(14));
  const [endDate, setEndDate] = useState<string>(getTodayDateString());
  const [statusFilter, setStatusFilter] = useState<'All' | 'Unpaid' | 'Paid'>('All');

  // Advance Payment States (Auto-populated with lifetime advance, date, and purpose)
  const [advanceAmount, setAdvanceAmount] = useState<number | string>(0);
  const [advanceDate, setAdvanceDate] = useState<string>('');
  const [advanceReason, setAdvanceReason] = useState<string>('');

  // Salary Payment Mode, Rider UPI Quick Edit & UTR State
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [paymentUtr, setPaymentUtr] = useState<string>('');
  const [inlineUpiInput, setInlineUpiInput] = useState<string>('');
  const [isEditingUpi, setIsEditingUpi] = useState<boolean>(false);

  // Confirm modal before toggling an already-Paid entry back to Unpaid
  const [confirmTogglePaidEntry, setConfirmTogglePaidEntry] = useState<DeliveryEntry | null>(null);

  // WhatsApp Slip Modal State
  const [slipData, setSlipData] = useState<WhatsAppSlipData | null>(null);
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Instant Salary SMS Feedback State
  const [salarySmsFeedback, setSalarySmsFeedback] = useState<{
    riderId: string;
    riderName: string;
    phone: string;
    smsMessage: string;
    statementUrl: string;
    waUrl: string;
    smsUrl: string;
    statusText: string;
    netSalary: number;
  } | null>(null);

  // Clear stale SMS banner whenever rider or date range changes
  useEffect(() => {
    setSalarySmsFeedback(null);
    setPaymentUtr('');
    setIsEditingUpi(false);
  }, [selectedRiderId, startDate, endDate]);

  // Selected Rider Object
  const selectedRider = useMemo(() => {
    return riders.find((r) => r.id === selectedRiderId) || riders[0];
  }, [riders, selectedRiderId]);

  useEffect(() => {
    setInlineUpiInput(selectedRider?.upiId || '');
  }, [selectedRider?.id, selectedRider?.upiId]);

  // 15-Day Payout Presets
  const setFirstHalfOfMonth = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    setStartDate(`${y}-${m}-01`);
    setEndDate(`${y}-${m}-15`);
  };

  const setSecondHalfOfMonth = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
    setStartDate(`${y}-${m}-16`);
    setEndDate(`${y}-${m}-${lastDay}`);
  };

  const setLast15Days = () => {
    setStartDate(getDaysAgoDateString(14));
    setEndDate(getTodayDateString());
  };

  // Filtered Entries for Settlement
  const filteredEntries = useMemo(() => {
    if (!selectedRider) return [];

    return entries.filter((entry) => {
      if (entry.riderId !== selectedRider.id) return false;
      if (startDate && entry.date < startDate) return false;
      if (endDate && entry.date > endDate) return false;
      if (statusFilter === 'Unpaid' && entry.status !== 'Unpaid') return false;
      if (statusFilter === 'Paid' && entry.status !== 'Paid') return false;
      return true;
    }).sort((a, b) => a.date.localeCompare(b.date));
  }, [entries, selectedRider, startDate, endDate, statusFilter]);

  // Relevant past active (non-cancelled) settlement for this rider and date range
  const matchingSettlement = useMemo(() => {
    if (!selectedRider) return undefined;
    return settlements.find(
      (s) =>
        s.riderId === selectedRider.id &&
        s.startDate === startDate &&
        s.endDate === endDate &&
        String(s.status || 'PAID').trim().toUpperCase() !== 'CANCELLED'
    );
  }, [settlements, selectedRider, startDate, endDate]);

  const currentRiderAdvances = useMemo(() => {
    if (!selectedRider || !advances || !Array.isArray(advances)) return [];

    const targetId = String(selectedRider.id || '').trim().toLowerCase();
    const targetPhone = String(selectedRider.phone || '').replace(/\D/g, '').slice(-10);
    const targetName = String(selectedRider.name || '').trim().toLowerCase();

    return advances.filter((adv: any) => {
      if (!adv) return false;
      const aId = String(adv.riderId || adv.rider_id || '').trim().toLowerCase();
      const aPhone = String(adv.riderPhone || adv.phone || '').replace(/\D/g, '').slice(-10);
      const aName = String(adv.riderName || '').trim().toLowerCase();

      // 1. Primary Match: Exact Normalized ID
      const matchesId = Boolean(targetId && aId && targetId === aId);
      
      // 2. Secondary Match: 10-Digit Mobile Number
      const matchesPhone = Boolean(targetPhone.length === 10 && aPhone.length === 10 && targetPhone === aPhone);
      
      // 3. Fallback Match: Exact Full Name
      const matchesName = Boolean(targetName && aName && targetName === aName);

      return matchesId || matchesPhone || matchesName;
    });
  }, [advances, selectedRider]);

  // Opening Balance prior to selected startDate (Clean Slate: ₹0 if past cycles are settled)
  const openingBalResult = useMemo(() => {
    if (!selectedRider) return null;
    return calculateOpeningBalance(
      selectedRider.id,
      startDate,
      entries,
      currentRiderAdvances,
      selectedRider.incentives,
      settlements
    );
  }, [selectedRider, startDate, entries, settlements, currentRiderAdvances]);

  const openingBalance = openingBalResult?.openingBalance || 0;

  // 1. ALL ACTIVE UNSETTLED INCENTIVES (Timeless / State-Scoped)
  // If an incentive of ₹7,100 or ANY amount exists and is unsettled, it MUST be added to Gross
  const activeIncentivesList = useMemo(() => {
    if (!selectedRider) return [];
    return getActiveIncentives(selectedRider.incentives, settlements, selectedRider.id);
  }, [selectedRider, settlements]);

  // 5. SETTLEMENT TAB (Smart Adjustment & Direction):
  // Robust lookup across advances
  const targetId = String(selectedRider?.id || '').trim();
  const targetPhone = String(selectedRider?.phone || '').replace(/\D/g, '').slice(-10);

  const activeAdvances = useMemo(() => {
    return currentRiderAdvances.filter(
      (adv) =>
        !adv.isSettled &&
        (adv as any).status !== 'PAID' &&
        !adv.isRecovery &&
        adv.type !== 'recovery' &&
        Number(adv.remainingAmount ?? adv.amount) > 0
    );
  }, [currentRiderAdvances]);

  const totalPendingAdvance = useMemo(() => {
    return activeAdvances.reduce(
      (sum, adv) => sum + Number(adv.remainingAmount ?? adv.amount ?? 0),
      0
    );
  }, [activeAdvances]);

  const liveActiveAdvanceTotal = useMemo(() => {
    if (totalPendingAdvance > 0) return totalPendingAdvance;
    if (selectedRider) {
      return calculateActiveAdvanceTotal(currentRiderAdvances, settlements, selectedRider.id);
    }
    return 0;
  }, [totalPendingAdvance, selectedRider, currentRiderAdvances, settlements]);

  const carriedDeficit = useMemo(() => {
    return openingBalResult?.status === 'rider_debt' ? Math.abs(openingBalResult?.openingBalance || 0) : 0;
  }, [openingBalResult]);

  // Unpaid & Paid split for the selected period
  const unpaidEntries = useMemo(() => {
    return filteredEntries.filter((e) => e.status === 'Unpaid');
  }, [filteredEntries]);

  const paidEntriesInPeriod = useMemo(() => {
    return filteredEntries.filter((e) => e.status === 'Paid');
  }, [filteredEntries]);

  // CRITICAL: When BOTH Paid and Unpaid entries exist in the selected range, calculate active
  // settlement figures strictly from unpaidEntries so already-Paid days are NEVER double-counted!
  const hasMixedEntries = unpaidEntries.length > 0 && paidEntriesInPeriod.length > 0;
  const activeCalcEntries = unpaidEntries.length > 0 ? unpaidEntries : filteredEntries;

  const totalParcels = activeCalcEntries.reduce((sum, e) => sum + e.parcels, 0);
  const totalBaseAmount = activeCalcEntries.reduce((sum, e) => sum + e.baseAmount, 0);
  const totalIncentiveAmount = activeCalcEntries.reduce((sum, e) => sum + e.incentiveAmount, 0);
  const deliveryGross = activeCalcEntries.reduce((sum, e) => sum + e.totalEarnings, 0);

  const isFullySettledPeriod = Boolean(
    unpaidEntries.length === 0 &&
    matchingSettlement &&
    (!matchingSettlement.status || matchingSettlement.status.trim().toUpperCase() === 'PAID')
  );

  // Master Engine: Ground-truth financial state for rider
  const riderFinancialState = useMemo(() => {
    if (!selectedRider) {
      return { rawAdvance: 0, rawIncentive: 0, netAdvance: 0, netIncentive: 0, unsettledAdvancesCount: 0, unsettledIncentivesCount: 0 };
    }
    return calculateRiderFinancialState(
      currentRiderAdvances,
      selectedRider.incentives,
      settlements,
      selectedRider.id
    );
  }, [selectedRider, currentRiderAdvances, settlements]);

  // Raw Active Unsettled Advance & Incentive (Single Ground Truth)
  const rawTotalAdvance = riderFinancialState.rawAdvance;
  const rawTotalIncentive = useMemo(() => {
    if (isFullySettledPeriod && matchingSettlement) {
      return Math.max(0, (matchingSettlement.grossTotal || 0) - deliveryGross);
    }
    return riderFinancialState.rawIncentive;
  }, [isFullySettledPeriod, matchingSettlement, deliveryGross, riderFinancialState.rawIncentive]);

  // Net advance required to deduct (always exact, never doubled)
  const totalDeductionRequired = useMemo(() => {
    if (isFullySettledPeriod && matchingSettlement) {
      return matchingSettlement.advanceAmount || 0;
    }
    return riderFinancialState.netAdvance;
  }, [isFullySettledPeriod, matchingSettlement, riderFinancialState.netAdvance]);

  const totalIncentive = useMemo(() => {
    if (isFullySettledPeriod && matchingSettlement) {
      return Math.max(0, (matchingSettlement.grossTotal || 0) - deliveryGross);
    }
    return riderFinancialState.netIncentive;
  }, [isFullySettledPeriod, matchingSettlement, deliveryGross, riderFinancialState.netIncentive]);

  const riderBonusIncentives = totalIncentive;
  const periodGross = deliveryGross + totalIncentive;
  const grossTotal = periodGross;

  // Default input box calculation: automatically pre-fills with full active net advance (never capped)
  const defaultAdvanceDeduction = useMemo(() => {
    return totalDeductionRequired;
  }, [totalDeductionRequired]);

  // Auto-populate advance deduction on rider/period change
  useEffect(() => {
    if (isFullySettledPeriod && matchingSettlement) {
      setAdvanceAmount(matchingSettlement.advanceAmount || 0);
      setAdvanceDate(matchingSettlement.advanceDate || '');
      setAdvanceReason(matchingSettlement.advanceReason || '');
    } else {
      setAdvanceAmount(defaultAdvanceDeduction);
      setAdvanceDate(getTodayDateString());
      if (totalDeductionRequired > 0) {
        setAdvanceReason(
          periodGross < totalDeductionRequired
            ? 'सक्रिय बकाया एडवांस आंशिक कटौती (Partial FIFO Deduction)'
            : 'सक्रिय बकाया एडवांस समायोजन (Advance Deducted)'
        );
      } else {
        setAdvanceReason('');
      }
    }
  }, [selectedRiderId, startDate, endDate, matchingSettlement, isFullySettledPeriod, defaultAdvanceDeduction, totalDeductionRequired, periodGross]);

  // POINT 1 FIX: TRUE NET PAYABLE / DUE
  // Gross Earnings = DeliveryEarnings + TotalIncentive;
  // Final Net = Gross Earnings - TotalAdvanceDeduction;
  // DO NOT clamp to 0! When Advance > Gross, Net is negative (e.g. -1000).
  const numericAdvance = Math.max(0, Number(advanceAmount) || 0);
  const netSettlement = isFullySettledPeriod && matchingSettlement
    ? matchingSettlement.netTotal
    : (grossTotal - numericAdvance);
  const netPayableAmount = netSettlement; // Keep signed value (can be negative!)

  const unpaidGross = filteredEntries
    .filter((e) => e.status === 'Unpaid')
    .reduce((sum, e) => sum + e.totalEarnings, 0);

  const paidGross = filteredEntries
    .filter((e) => e.status === 'Paid')
    .reduce((sum, e) => sum + e.totalEarnings, 0);

  // Quick preset advance buttons
  const handleAddPresetAdvance = (val: number) => {
    setAdvanceAmount((prev) => (Number(prev) || 0) + val);
  };

  const handleResetAdvance = () => {
    setAdvanceAmount(0);
    setAdvanceDate('');
    setAdvanceReason('');
  };

  const isSettlingRef = useRef(false);

  // Mark all entries as Paid
  const handleMarkAllAsPaid = () => {
    if (isSettlingRef.current) return;
    if (unpaidEntries.length === 0) {
      showToast('इस तारीख सीमा में सभी एंट्रियां पहले से पेड (Paid) हैं!');
      return;
    }

    isSettlingRef.current = true;
    setTimeout(() => {
      isSettlingRef.current = false;
    }, 3000);

    const ids = unpaidEntries.map((e) => e.id);
    const unpaidDates = unpaidEntries.map((e) => e.date).sort();
    const effectiveStartDate = hasMixedEntries ? (unpaidDates[0] || startDate) : startDate;
    const effectiveEndDate = hasMixedEntries ? (unpaidDates[unpaidDates.length - 1] || endDate) : endDate;

    onMarkEntriesPaid(ids, numericAdvance, advanceDate || undefined, {
      riderId: selectedRider.id,
      riderName: selectedRider.name,
      riderPhone: selectedRider.phone,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      totalParcels,
      baseAmount: totalBaseAmount,
      incentiveAmount: totalIncentiveAmount,
      grossTotal,
      bonusIncentiveAmount: riderBonusIncentives > 0 ? riderBonusIncentives : undefined,
      advanceReason: advanceReason.trim() || undefined,
      paymentMode: netSettlement > 0 ? paymentMode : 'CASH',
      paymentUtr: netSettlement > 0 && paymentUtr.trim() ? paymentUtr.trim() : undefined,
      openingBalance: openingBalResult?.openingBalance || 0,
      openingBalanceType: openingBalResult?.status || 'zero',
      settledIncentiveIds: activeIncentivesList.map((i) => i.id),
      settledAdvanceIds: activeAdvances.map((a: any) => a.id),
    } as any);

    // Fire celebratory confetti!
    try {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });
    } catch {
      // safe fallback
    }

    // Generate canonical public ledger link for the rider: ${window.location.origin}/statement/${rider.id}
    const statementUrl = generateStatementUrl(selectedRider.id);

    const cleanPhone = (selectedRider.phone || '').trim().replace(/\D/g, '').slice(-10);
    const effectiveHubName = (hubName || '').trim() || 'कूरियर हब';
    const utrNote = paymentUtr.trim() ? ` (UTR: ${paymentUtr.trim()})` : '';

    const settlementSms =
      netSettlement > 0
        ? `नमस्ते ${selectedRider.name}, आपका दिनांक ${formatDateDisplay(effectiveStartDate)} से ${formatDateDisplay(effectiveEndDate)} तक कुल पारिश्रमिक ${formatINR(grossTotal)} बना है। आपका कुल एडवांस ${formatINR(numericAdvance)} समायोजित कर कुल नेट भुगतान ${formatINR(netSettlement)}${utrNote} कर दिया गया है। धन्यवाद - ${effectiveHubName}`
        : netSettlement === 0
        ? `नमस्ते ${selectedRider.name}, आपका दिनांक ${formatDateDisplay(effectiveStartDate)} से ${formatDateDisplay(effectiveEndDate)} तक कुल पारिश्रमिक ${formatINR(grossTotal)} और एडवांस ${formatINR(numericAdvance)} समायोजित कर हिसाब चुकता (₹0) हो गया है। धन्यवाद - ${effectiveHubName}`
        : `नमस्ते ${selectedRider.name}, आपका दिनांक ${formatDateDisplay(effectiveStartDate)} से ${formatDateDisplay(effectiveEndDate)} तक का कुल पारिश्रमिक ${formatINR(grossTotal)} बना, जबकि आपका कुल एडवांस ${formatINR(numericAdvance)} था। हिसाब के उपरांत आपसे ${formatINR(Math.abs(netSettlement))} लेना शेष है। कृपया यह राशि आज ही कार्यालय में जमा कर दें ताकि अन्य डिलीवरी साथियों को भुगतान किया जा सके। आपके सहयोग के लिए धन्यवाद - ${effectiveHubName}`;

    const waUrl = getWhatsAppUrl(selectedRider.phone, settlementSms);
    const smsUrl = getNativeSmsUrl(selectedRider.phone, settlementSms);
    const settleActionId = `settle_${selectedRider.id}_${effectiveStartDate}_${effectiveEndDate}_${ids.length}_${Date.now()}`;

    if (isNativeAndroid()) {
      sendNativeBackgroundSms(cleanPhone, settlementSms, settleActionId, {
        riderName: selectedRider.name,
        category: 'salary',
      }).then((smsRes) => {
        setSalarySmsFeedback({
          riderId: selectedRider.id,
          riderName: selectedRider.name,
          phone: selectedRider.phone,
          smsMessage: settlementSms,
          statementUrl,
          waUrl,
          smsUrl,
          statusText: smsRes.success
            ? '✅ SIM ✓ | KabiTech SMS अलर्ट भेजा गया।'
            : `⚠️ SIM त्रुटि (KabiTech SMS भेजा जा रहा): ${smsRes.error || 'सिम से नहीं भेजा जा सका'}`,
          netSalary: netPayableAmount,
        });
      });
    } else {
      dispatchAutomatedSms({
        riderPhone: selectedRider.phone,
        riderName: selectedRider.name,
        message: settlementSms,
        type: 'salary',
        statementUrl,
        amount: netPayableAmount,
        actionId: settleActionId,
        smsCategory: 'salary',
      }).then((res) => {
        setSalarySmsFeedback({
          riderId: selectedRider.id,
          riderName: selectedRider.name,
          phone: selectedRider.phone,
          smsMessage: settlementSms,
          statementUrl,
          waUrl,
          smsUrl,
          statusText: res.message || 'वेतन SMS + KabiTech अलर्ट डिस्पैच सक्रिय!',
          netSalary: netPayableAmount,
        });
      });
    }
  };

  // 1-Click UPI Salary Payment Launcher
  const handleLaunchRiderUpi = async (targetApp: 'gpay' | 'phonepe' | 'paytm' | 'all') => {
    const upi = (selectedRider?.upiId || inlineUpiInput || '').trim();
    if (!upi || !upi.includes('@')) {
      showToast('कृपया पहले राइडर का सही UPI ID दर्ज करके सेव करें (जैसे: name@ybl)।');
      setIsEditingUpi(true);
      return;
    }
    if (netSettlement <= 0) {
      showToast('भुगतान राशि ₹0 से अधिक होनी चाहिए।');
      return;
    }
    setPaymentMode('UPI');
    const res = await launchUpiPayment({
      upiId: upi,
      amount: netSettlement,
      payeeName: selectedRider?.name,
      targetApp,
    });
    showToast(res.message);
  };

  const handleSaveInlineUpi = () => {
    if (!selectedRider || !onUpdateRider) return;
    const cleanUpi = inlineUpiInput.trim();
    if (cleanUpi && !cleanUpi.includes('@')) {
      showToast('सही UPI ID डालें जिसमें @ हो (जैसे: 9876543210@ybl)');
      return;
    }
    onUpdateRider({
      ...selectedRider,
      upiId: cleanUpi || undefined,
    });
    setIsEditingUpi(false);
    showToast(cleanUpi ? `✅ ${selectedRider.name} का UPI ID सेव हो गया!` : 'UPI ID हटा दिया गया।');
  };

  // Open WhatsApp Slip with full advance deduction breakdown
  const handleOpenSlip = () => {
    if (!selectedRider) return;

    setSlipData({
      riderId: selectedRider.id,
      statementUrl: generateStatementUrl(selectedRider.id),
      riderName: selectedRider.name,
      phone: selectedRider.phone,
      startDate,
      endDate,
      totalParcels,
      baseAmount: totalBaseAmount,
      incentiveAmount: totalIncentiveAmount,
      riderBonusIncentives,
      totalAmount: grossTotal,
      advanceAmount: numericAdvance,
      advanceDate: advanceDate || undefined,
      advanceReason: advanceReason.trim() || undefined,
      netAmount: netPayableAmount,
      paymentMode: matchingSettlement?.paymentMode || (paymentMode !== 'CASH' ? paymentMode : undefined),
      paymentUtr: matchingSettlement?.paymentUtr || paymentUtr.trim() || undefined,
      status: unpaidGross === 0 && grossTotal > 0 ? 'PAID' : 'UNPAID',
      settledDate: unpaidGross === 0 ? (matchingSettlement?.paidAt || undefined) : undefined,
      daysWorkedCount: activeCalcEntries.length,
    });
  };

  // Download PDF Payout Slip with Advance Deduction & Bonus Incentive
  const handleDownloadPDFReceipt = async () => {
    if (activeCalcEntries.length === 0) return;
    setIsExportingPDF(true);
    try {
      await generatePayoutPDF({
        riderFilterName: selectedRider.name,
        startDate,
        endDate,
        entries: activeCalcEntries,
        advanceAmount: numericAdvance,
        advanceDate: advanceDate || undefined,
        bonusIncentive: riderBonusIncentives,
        paymentMode: matchingSettlement?.paymentMode || (paymentMode !== 'CASH' ? paymentMode : undefined),
        paymentUtr: matchingSettlement?.paymentUtr || paymentUtr.trim() || undefined,
        isSettlementReceipt: true,
        riders,
        userRateConfig,
        hubName,
        isVerifiedHub,
      });
    } catch (err) {
      console.error('Error generating PDF receipt', err);
      showToast('पीडीएफ रसीद तैयार करने में असमर्थ। कृपया विवरण जांचें।');
    } finally {
      setTimeout(() => setIsExportingPDF(false), 800);
    }
  };

  // Rider's past settlements history
  const riderSettlements = useMemo(() => {
    if (!selectedRider) return [];
    return settlements.filter((s) => s.riderId === selectedRider.id);
  }, [settlements, selectedRider]);

  if (riders.length === 0) {
    return (
      <div className="bg-slate-850 rounded-2xl border border-slate-750 p-8 text-center max-w-md mx-auto my-12">
        <AlertCircle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
        <h3 className="font-bold text-base text-white">No Riders Available</h3>
        <p className="text-xs text-slate-400 mt-1 mb-4">
          Please add courier riders first to process settlements, advance deductions, and share WhatsApp payment slips.
        </p>
        <button
          onClick={onNavigateToRiders}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-xl"
        >
          Add Riders Now
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Header & Filter Card */}
      <div className="bg-gradient-to-br from-emerald-900/50 via-amber-950/40 to-slate-900/75 border border-emerald-400/40 shadow-lg shadow-emerald-950/30 rounded-2xl p-4 sm:p-6 backdrop-blur-md space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 shadow-sm">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  15-Day / Custom Payout Settlement
                </h2>
                {isVerifiedHub && (
                  <VerifiedBadge size={17} className="inline-block" />
                )}
              </div>
              <p className="text-xs text-slate-300 mt-0.5 flex items-center gap-1 flex-wrap">
                {hubName && (
                  <span className="font-semibold text-amber-200 inline-flex items-center gap-1">
                    <span>{hubName}</span>
                    {isVerifiedHub && <VerifiedBadge size={13} showTooltip={false} className="inline-block" />}
                    <span className="text-slate-500">•</span>
                  </span>
                )}
                <span>Advance deductions, instant balance clearance, PDF statements, and WhatsApp slips</span>
              </p>
            </div>
          </div>

          {/* Action Buttons: WhatsApp Slip & PDF Receipt */}
          <div className="flex items-center gap-2 flex-wrap">
            {selectedRider && (
              <a
                id="call-settlement-rider-top-btn"
                href={`tel:${selectedRider.phone}`}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 hover:text-white text-xs font-bold rounded-xl shadow-sm transition active:scale-95"
                title={`Direct Call ${selectedRider.name}`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Call Rider</span>
              </a>
            )}

            <button
              id="download-settlement-pdf-btn"
              onClick={handleDownloadPDFReceipt}
              disabled={filteredEntries.length === 0 || isExportingPDF}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-750 border border-slate-700 text-slate-200 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold rounded-xl transition"
              title="Download official PDF payout receipt"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" />
              <span>{isExportingPDF ? 'Generating...' : 'Download PDF'}</span>
            </button>

            <button
              id="share-slip-whatsapp-btn"
              onClick={handleOpenSlip}
              disabled={filteredEntries.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-lg shadow-emerald-600/25 active:scale-95 transition"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Share Slip on WhatsApp</span>
            </button>
          </div>
        </div>

        {/* Filters: Rider Selection & Date Range */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 pt-2 border-t border-slate-800">
          {/* Rider Selector */}
          <div className="md:col-span-5">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Select Courier Rider:
              </label>
              {selectedRider && (
                <a
                  href={`tel:${selectedRider.phone}`}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 font-bold"
                >
                  <Phone className="w-3 h-3" />
                  <span>Call ({selectedRider.phone})</span>
                </a>
              )}
            </div>
            <div className="relative">
              <select
                id="settlement-rider-select"
                value={selectedRiderId}
                onChange={(e) => setSelectedRiderId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500 appearance-none"
              >
                {riders.map((r) => {
                  const rIdNorm = String(r.id || '').trim().toLowerCase();
                  const rPhoneNorm = String(r.phone || '').replace(/\D/g, '').slice(-10);
                  const mergedAdvs = Array.isArray(advances) && advances.length > 0
                    ? advances.filter((a: any) => {
                        if (!a) return false;
                        const aId = String(a.riderId || a.rider_id || '').trim().toLowerCase();
                        const aPhone = String(a.riderPhone || a.phone || '').replace(/\D/g, '').slice(-10);
                        return (rIdNorm && aId === rIdNorm) || (rPhoneNorm.length === 10 && aPhone === rPhoneNorm);
                      })
                    : (r.advances || []);
                  const rFin = calculateRiderFinancialState(
                    mergedAdvs.length > 0 ? mergedAdvs : r.advances,
                    r.incentives,
                    settlements,
                    r.id
                  );
                  const rNetAdv = rFin.netAdvance;
                  return (
                    <option key={r.id} value={r.id}>
                      {r.name} • +91 {r.phone} {rNetAdv > 0 ? `(बकाया एडवांस: ${formatINR(rNetAdv)})` : ''}
                    </option>
                  );
                })}
              </select>
              <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 text-xs">
                ▼
              </div>
            </div>

            {/* Direct Call & WhatsApp Contact Pill with Active Advance Badge */}
            {selectedRider && (
              <div className="mt-2 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-755 text-xs">
                <div className="flex items-center gap-2 truncate">
                  <span className="text-slate-300 font-mono text-[11px] truncate">
                    +91 {selectedRider.phone}
                  </span>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border shrink-0 ${
                    totalDeductionRequired > 0
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}>
                    <IndianRupee className="w-3 h-3 text-amber-400" />
                    <span>{totalDeductionRequired > 0 ? `बकाया एडवांस: ${formatINR(totalDeductionRequired)}` : 'एडवांस: ₹0 (क्लियर)'}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    id="call-settlement-rider-btn"
                    href={`tel:${selectedRider.phone}`}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-300 hover:text-white text-[11px] font-bold shadow-sm transition active:scale-95"
                    title={`Direct Call ${selectedRider.name}`}
                  >
                    <Phone className="w-3 h-3" />
                    <span>Call</span>
                  </a>
                  <a
                    id="wa-settlement-rider-btn"
                    href={`https://wa.me/91${selectedRider.phone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition"
                    title="Chat on WhatsApp"
                  >
                    <MessageCircle className="w-3 h-3" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Date Range */}
          <div className="md:col-span-7 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              Settlement Period:
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                id="settlement-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-medium text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <input
                id="settlement-end-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-medium text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* 15-Day Payout Presets Row */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-semibold text-slate-400 mr-1">
            Settlement Cycles:
          </span>
          <button
            type="button"
            onClick={setLast15Days}
            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700 transition"
          >
            Last 15 Days
          </button>
          <button
            type="button"
            onClick={setFirstHalfOfMonth}
            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700 transition"
          >
            1st to 15th of Month
          </button>
          <button
            type="button"
            onClick={setSecondHalfOfMonth}
            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700 transition"
          >
            16th to End of Month
          </button>

          <div className="ml-auto flex items-center gap-1 bg-slate-800 p-0.5 rounded-lg border border-slate-700">
            {(['All', 'Unpaid', 'Paid'] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setStatusFilter(filter)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition ${
                  statusFilter === filter
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* RULE 2: BANK-GRADE OPENING BALANCE & CARRY-FORWARD DISPLAY */}
      {selectedRider && openingBalResult && (
        <div
          id="opening-balance-strip"
          className={`rounded-2xl p-3.5 sm:p-4 border backdrop-blur-md shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            openingBalResult.status === 'payable'
              ? 'bg-emerald-950/30 border-emerald-500/40'
              : openingBalResult.status === 'rider_debt'
              ? 'bg-rose-950/30 border-rose-500/40'
              : 'bg-slate-900/60 border-slate-800'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                openingBalResult.status === 'payable'
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                  : openingBalResult.status === 'rider_debt'
                  ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <History className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  प्रारंभिक शेष (Opening Balance - Previous Cycle Carry Forward)
                </span>
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                    openingBalResult.status === 'payable'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : openingBalResult.status === 'rider_debt'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {openingBalResult.status === 'payable'
                    ? 'हब से पाना बाकी'
                    : openingBalResult.status === 'rider_debt'
                    ? 'हब को देना है'
                    : 'हिसाब चुकता (₹0)'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {startDate ? `${formatDateDisplay(startDate)} से पूर्व के अनपेड पारिश्रमिक, एक्टिव इंसेंटिव एवं अनपेड एडवांस का शुद्ध शेष` : 'पूर्व चक्र का शुद्ध शेष'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 sm:self-center">
            <span className="text-xs text-slate-400">पिछला बकाया:</span>
            <span
              className={`text-sm sm:text-base font-extrabold font-mono px-3 py-1 rounded-xl border ${
                openingBalResult.status === 'payable'
                  ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50'
                  : openingBalResult.status === 'rider_debt'
                  ? 'bg-rose-950/80 text-rose-300 border-rose-500/50'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {openingBalResult.openingBalance > 0
                ? `+${formatINR(openingBalResult.openingBalance)}`
                : openingBalResult.openingBalance < 0
                ? `-${formatINR(Math.abs(openingBalResult.openingBalance))}`
                : '₹0'}
            </span>
          </div>
        </div>
      )}

      {/* NEW: Advance Payment Deduction Section */}
      <div
        id="advance-payment-deduction-section"
        className="bg-gradient-to-br from-amber-950/40 via-slate-900/80 to-slate-900 border border-amber-500/40 rounded-2xl p-4 sm:p-5 shadow-xl backdrop-blur-md relative overflow-hidden"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm sm:text-base text-white">
                  Deduct Advance Payment (Optional)
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  कुल एक्टिव बकाया एडवांस: {formatINR(totalDeductionRequired)}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {rawTotalIncentive > 0 && rawTotalAdvance > 0
                  ? `एडवांस ${formatINR(rawTotalAdvance)} में से ${formatINR(rawTotalIncentive)} बोनस/इंसेंटिव समायोजन = शुद्ध बकाया ${formatINR(totalDeductionRequired)}`
                  : carriedDeficit > 0 && liveActiveAdvanceTotal > 0
                  ? `सक्रिय बकाया एडवांस ${formatINR(liveActiveAdvanceTotal)} + पिछला घाटा ${formatINR(carriedDeficit)} समायोजित किए जाएंगे`
                  : carriedDeficit > 0
                  ? `पिछले सेटलमेंट का बकाया ${formatINR(carriedDeficit)} समायोजित किया जाएगा`
                  : 'इस अवधि के एडवांस स्वचालित रूप से समायोजित किए जाएंगे'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {totalDeductionRequired > 0 && Number(advanceAmount) !== totalDeductionRequired && (
              <button
                type="button"
                onClick={() => setAdvanceAmount(totalDeductionRequired)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-300 hover:text-white bg-indigo-500/20 px-2.5 py-1 rounded-lg border border-indigo-500/30 transition"
                title="Use entire active advance & deficit"
              >
                <span>कुल एक्टिव एडवांस भरें ({formatINR(totalDeductionRequired)})</span>
              </button>
            )}
            {numericAdvance > 0 && (
              <button
                type="button"
                onClick={handleResetAdvance}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-amber-400 transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Advance</span>
              </button>
            )}
          </div>
        </div>

        {/* Advance Input Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 mt-3.5">
          {/* Field 1: Advance Amount */}
          <div className="sm:col-span-6 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              Advance Amount (₹):
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-amber-400 text-sm">
                ₹
              </span>
              <input
                id="advance-amount-input"
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={advanceAmount === 0 ? '' : advanceAmount}
                onChange={(e) => {
                  const val = e.target.value;
                  setAdvanceAmount(val === '' ? 0 : Math.max(0, Number(val)));
                }}
                className="w-full pl-8 pr-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm font-bold text-amber-300 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition"
              />
            </div>

            {/* Quick preset chips */}
            <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
              <span className="text-[10px] text-slate-500 font-medium shrink-0">Quick Add:</span>
              {[200, 500, 1000, 2000].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => handleAddPresetAdvance(val)}
                  className="px-2 py-0.5 text-[11px] font-semibold rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700 hover:border-amber-500/40 transition shrink-0"
                >
                  +₹{val}
                </button>
              ))}
            </div>
          </div>

          {/* Field 2: Advance Date (Optional Date Picker) */}
          <div className="sm:col-span-6 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-300">
                Advance Date (Optional):
              </label>
              {advanceDate && (
                <button
                  type="button"
                  onClick={() => setAdvanceDate('')}
                  className="text-[10px] text-slate-400 hover:text-white"
                >
                  Clear Date
                </button>
              )}
            </div>
            <div className="relative">
              <input
                id="advance-date-picker"
                type="date"
                value={advanceDate}
                onChange={(e) => setAdvanceDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-medium text-slate-100 focus:outline-none focus:border-amber-500 transition"
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {advanceDate
                ? `Advance recorded for: ${formatDateDisplay(advanceDate)}`
                : 'Leave blank if advance date is not specified'}
            </p>
          </div>

          {/* Field 3: Advance Reason / Purpose */}
          <div className="sm:col-span-12 space-y-1.5 pt-1 border-t border-slate-800/80">
            <label className="block text-xs font-semibold text-slate-300">
              एडवांस देने का कारण (Reason / Purpose):
            </label>
            <input
              id="advance-reason-input"
              type="text"
              placeholder="e.g., Fuel / Bike Repair / Cash Advance / Emergency"
              value={advanceReason}
              onChange={(e) => setAdvanceReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-medium text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition"
            />
          </div>
        </div>

        {/* Real-time Calculation Breakdown Strip */}
        <div className="mt-4 p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 sm:gap-4">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-slate-400">अवधि पारिश्रमिक (Period Gross):</span>
              <span className="font-bold text-white">{formatINR(grossTotal)}</span>
              {riderBonusIncentives > 0 && (
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 font-bold px-1.5 py-0.5 rounded border border-emerald-500/40">
                  +{formatINR(riderBonusIncentives)} बोनस/इंसेंटिव
                </span>
              )}
            </div>
            <span className="text-slate-600 hidden sm:inline">—</span>
            <div className="flex items-center gap-1.5">
              <span className="text-amber-400 flex items-center gap-1">
                <MinusCircle className="w-3.5 h-3.5" />
                Advance:
              </span>
              <span className="font-bold text-amber-300">
                {numericAdvance > 0 ? `-${formatINR(numericAdvance)}` : '₹0'}
              </span>
              {numericAdvance > 0 && advanceDate && (
                <span className="text-[10px] text-slate-400">({formatDateDisplay(advanceDate)})</span>
              )}
              {numericAdvance > 0 && advanceReason && (
                <span className="text-[10px] text-amber-300/80 max-w-[150px] truncate">[{advanceReason}]</span>
              )}
            </div>
            <span className="text-slate-600 hidden sm:inline">=</span>
          </div>

          <div className="flex items-center gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-slate-800">
            {netSettlement >= 0 ? (
              <div className="flex items-center gap-2 bg-emerald-500/10 px-3 py-1.5 rounded-xl border border-emerald-500/30">
                <span className="font-bold text-emerald-400 uppercase tracking-wider text-[11px]">
                  FINAL NET PAYABLE:
                </span>
                <span className="text-base sm:text-lg font-black text-emerald-300">
                  {formatINR(netSettlement)}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 bg-rose-500/15 px-3 py-1.5 rounded-xl border border-rose-500/40">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="font-bold text-rose-300 uppercase tracking-wider text-[11px]">
                  राइडर से लेना बाकी (Recovery Due):
                </span>
                <span className="text-base sm:text-lg font-black text-rose-200">
                  -{formatINR(Math.abs(netSettlement))}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Prominent Recovery Due Alert Banner when advance exceeds gross */}
        {netSettlement < 0 && (
          <div className="mt-3 p-3.5 rounded-xl bg-gradient-to-r from-rose-950/60 via-amber-950/40 to-slate-900 border border-rose-500/50 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-lg">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <div>
                <p className="text-rose-200 font-bold">
                  कुल एक्टिव एडवांस ({formatINR(numericAdvance)}) इस अवधि के पारिश्रमिक ({formatINR(grossTotal)}) से अधिक है।
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  हिसाब के उपरांत शेष राशि राइडर के लेजर में रिकवरी हेतु दर्ज रहेगी।
                </p>
              </div>
            </div>
            <div className="text-rose-300 font-bold flex items-center gap-2 shrink-0">
              <span className="text-xs uppercase">राइडर से लेना बाकी:</span>
              <span className="text-rose-100 text-sm font-black bg-rose-900/80 px-2.5 py-1 rounded-lg border border-rose-500/60 shadow">
                -{formatINR(Math.abs(netSettlement))}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Instant Salary Settlement SMS Trigger Feedback Banner */}
      {salarySmsFeedback && (
        <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3 animate-in fade-in">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-emerald-300">
                  {salarySmsFeedback.statusText}
                </h4>
                <p className="text-xs text-slate-300 mt-0.5">
                  वेतन भुगतान संदेश स्वचालित रूप से +91 {salarySmsFeedback.phone} ({salarySmsFeedback.riderName}) पर डिस्पैच किया गया है।
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSalarySmsFeedback(null)}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-200 leading-relaxed font-sans">
            {salarySmsFeedback.smsMessage}
          </div>

          <div className="flex items-center gap-2.5 flex-wrap pt-1">
            {/* 1-Click WhatsApp Fallback Button */}
            <a
              href={salarySmsFeedback.waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-slate-950 text-xs font-bold shadow transition active:scale-95 cursor-pointer"
              title="1-Click WhatsApp Delivery"
            >
              <MessageCircle className="w-4 h-4" />
              <span>📲 Send via WhatsApp (1-Click)</span>
            </a>

            {/* 1-Click Native SMS Fallback Button */}
            <a
              href={salarySmsFeedback.smsUrl}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow transition active:scale-95 cursor-pointer"
              title="1-Click Native SMS Delivery"
            >
              <Phone className="w-4 h-4" />
              <span>📲 Send via SMS</span>
            </a>

            {/* Online Public Sheet View */}
            {onViewLedger && (
              <button
                type="button"
                onClick={() => onViewLedger(salarySmsFeedback.riderId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition ml-auto"
              >
                <span>📄 View Online Excel Sheet</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Payout Summary & "Mark as Paid" Action Card */}
      <div className="bg-gradient-to-br from-emerald-950/50 via-amber-950/30 to-slate-900/80 border border-emerald-500/40 rounded-2xl p-5 sm:p-6 shadow-xl backdrop-blur-md relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-400">
                Settlement Statement For:
              </span>
              <span className="text-sm font-black text-white">{selectedRider?.name}</span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              WhatsApp: +91 {selectedRider?.phone} • Period: {formatDateDisplay(startDate)} to {formatDateDisplay(endDate)}
            </p>
          </div>

          {/* Mark as Paid Button */}
          <button
            id="mark-all-as-paid-btn"
            onClick={handleMarkAllAsPaid}
            disabled={unpaidEntries.length === 0}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg shadow-blue-600/25 active:scale-95 transition"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark {unpaidEntries.length} Unpaid as Paid</span>
          </button>
        </div>

        {hasMixedEntries && (
          <div className="mt-4 p-3 rounded-xl bg-amber-950/50 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              इस तारीख में <strong>{paidEntriesInPeriod.length} दिन पहले से Paid</strong> हैं और <strong>{unpaidEntries.length} दिन Unpaid</strong> हैं। नीचे दिखाया गया हिसाब केवल <strong>{unpaidEntries.length} अनपेड दिनों</strong> का है ताकि कोई भी दिन दोबारा न जुड़े।
            </span>
          </div>
        )}

        {/* 4 Financial Figures in Settlement: Parcels, Gross Total, Advance Deducted, Final Net Payable */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mt-5">
          {/* 1. Total Parcels */}
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">Total Parcels</div>
            <div className="text-lg sm:text-xl font-extrabold text-white mt-1">
              {totalParcels.toLocaleString('en-IN')} pkts
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Across {activeCalcEntries.length} {hasMixedEntries ? 'unpaid shifts' : 'delivery shifts'}
            </div>
          </div>

          {/* 2. Gross Delivery Total */}
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">
              Gross Total (Base + Incentive)
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-slate-100 mt-1">
              {formatINR(grossTotal)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Base {formatINR(totalBaseAmount)} + Inc {formatINR(totalIncentiveAmount)}
              {riderBonusIncentives > 0 ? ` + Bonus ${formatINR(riderBonusIncentives)}` : ''}
            </div>
          </div>

          {/* 3. Advance Deducted */}
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-amber-500/30">
            <div className="text-[10px] uppercase font-bold text-amber-400">
              Advance Deducted
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-amber-300 mt-1">
              {numericAdvance > 0 ? `-${formatINR(numericAdvance)}` : '₹0'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 truncate">
              {numericAdvance > 0 && advanceDate
                ? `Date: ${formatDateDisplay(advanceDate)}`
                : numericAdvance > 0
                ? 'Advance applied'
                : 'No advance taken'}
            </div>
          </div>

          {/* 4. Final Net Payable Total / Recovery Due */}
          <div className={`p-3.5 rounded-xl bg-slate-900/90 border ${
            netSettlement >= 0 ? 'border-emerald-500/40' : 'border-rose-500/50'
          }`}>
            <div className={`text-[10px] uppercase font-bold ${
              netSettlement >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}>
              {netSettlement >= 0 ? 'Final Net Payable Total' : 'Final Net Payable Total (राइडर से लेना बाकी: - Bal)'}
            </div>
            <div className={`text-lg sm:text-xl font-black mt-1 ${
              netSettlement >= 0 ? 'text-emerald-300' : 'text-rose-200'
            }`}>
              {netSettlement >= 0 ? formatINR(netSettlement) : `-${formatINR(Math.abs(netSettlement))}`}
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5 font-medium">
              {netSettlement < 0 ? (
                <span className="text-rose-300 font-semibold">
                  एडवांस अधिक है: {formatINR(Math.abs(netSettlement))} रिकवर करना बाकी
                </span>
              ) : unpaidGross === 0 && grossTotal > 0 ? (
                <span className="text-emerald-400 font-bold">✓ Fully Settled</span>
              ) : (
                <span>Unpaid Gross: {formatINR(unpaidGross)}</span>
              )}
            </div>
          </div>
        </div>

        {/* 1-Click Rider Salary UPI Transfer + Payment Mode & UTR Tracking */}
        {unpaidEntries.length > 0 && netSettlement > 0 && selectedRider && (
          <div className="mt-4 p-4 rounded-xl bg-slate-950/75 border border-sky-500/30 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/30">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-white">
                    राइडर को 1-क्लिक सैलरी भुगतान (UPI / Cash / Bank) व UTR रिकॉर्ड
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    सीधे GPay/PhonePe/Paytm से {formatINR(netSettlement)} भेजें और UTR नंबर सेव करके सेटल करें
                  </p>
                </div>
              </div>

              {/* Payment Mode Chips */}
              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800 self-start">
                {(['CASH', 'UPI', 'BANK'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                      paymentMode === mode
                        ? 'bg-sky-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {mode === 'CASH' ? '💵 Cash' : mode === 'UPI' ? '📲 UPI' : '🏦 Bank'}
                  </button>
                ))}
              </div>
            </div>

            {/* Rider UPI ID + 1-Click Launch Buttons */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-6 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">
                    राइडर UPI ID:
                  </span>
                  {selectedRider.upiId && !isEditingUpi && onUpdateRider && (
                    <button
                      type="button"
                      onClick={() => setIsEditingUpi(true)}
                      className="text-[10px] text-sky-400 hover:underline font-semibold"
                    >
                      बदलें (Edit)
                    </button>
                  )}
                </div>

                {selectedRider.upiId && !isEditingUpi ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs">
                    <span className="font-mono font-bold text-emerald-300 truncate">
                      {selectedRider.upiId}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold shrink-0">
                      Saved
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={inlineUpiInput}
                      onChange={(e) => setInlineUpiInput(e.target.value)}
                      placeholder="जैसे: 9876543210@ybl या name@okaxis"
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                    />
                    {onUpdateRider && (
                      <button
                        type="button"
                        onClick={handleSaveInlineUpi}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>सेव</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="md:col-span-6 space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                  <span>UTR / ट्रांज़ैक्शन नंबर (Optional):</span>
                </label>
                <input
                  type="text"
                  value={paymentUtr}
                  onChange={(e) => setPaymentUtr(e.target.value)}
                  placeholder="जैसे: 423198765432 (भुगतान के बाद यहाँ दर्ज करें)"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* 1-Click UPI App Launcher Row */}
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <span className="text-[11px] font-semibold text-slate-400">
                1-क्लिक पेमेंट ({formatINR(netSettlement)}):
              </span>
              <button
                type="button"
                onClick={() => handleLaunchRiderUpi('gpay')}
                className="px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-blue-200 text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                GPay से भेजें
              </button>
              <button
                type="button"
                onClick={() => handleLaunchRiderUpi('phonepe')}
                className="px-3 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-purple-200 text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                PhonePe से भेजें
              </button>
              <button
                type="button"
                onClick={() => handleLaunchRiderUpi('paytm')}
                className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                Paytm से भेजें
              </button>
              <button
                type="button"
                onClick={() => handleLaunchRiderUpi('all')}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                अन्य UPI ऐप
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Day-Wise Settlement Entries Table */}
      <div className="bg-slate-850 border border-slate-750 rounded-2xl p-4 sm:p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white">
              Day-Wise Settlement Entries
            </h3>
            <p className="text-xs text-slate-400">
              Click status to toggle individual records or check settlement timestamps
            </p>
          </div>
          <span className="text-xs text-slate-400 font-semibold">
            {filteredEntries.length} Records
          </span>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="text-center py-10 text-slate-500 text-xs">
            No entries found for {selectedRider?.name} in this date range.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <div className="inline-block min-w-full align-middle">
              <table className="min-w-full divide-y divide-slate-800">
                <thead>
                  <tr className="bg-slate-900/70 text-slate-400 text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-2.5 px-3 text-left">Date</th>
                    <th className="py-2.5 px-3 text-center">Parcels</th>
                    <th className="py-2.5 px-3 text-right">Base Pay</th>
                    <th className="py-2.5 px-3 text-center">Incentive</th>
                    <th className="py-2.5 px-3 text-right">Day Total</th>
                    <th className="py-2.5 px-3 text-center">Status Action</th>
                    <th className="py-2.5 px-3 text-right">Settled At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {filteredEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-3 text-slate-200 font-medium whitespace-nowrap">
                        {formatDateDisplay(entry.date)}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-blue-400 whitespace-nowrap">
                        {entry.parcels} pkts
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-300 whitespace-nowrap">
                        {formatINR(entry.baseAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {entry.hasIncentive ? (
                          <span className="text-emerald-400 font-semibold">
                            +₹{entry.incentiveRate ?? (entry.parcels > 0 ? Math.round(entry.incentiveAmount / entry.parcels) : INCENTIVE_RATE)} ({formatINR(entry.incentiveAmount)})
                          </span>
                        ) : (
                          <span className="text-slate-500">₹0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-emerald-300 whitespace-nowrap">
                        {formatINR(entry.totalEarnings)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <button
                          onClick={() => {
                            if (entry.status === 'Paid') {
                              setConfirmTogglePaidEntry(entry);
                            } else {
                              onToggleEntryStatus(entry.id);
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                            entry.status === 'Paid'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30'
                              : 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30'
                          }`}
                          title="Click to toggle Paid / Unpaid"
                        >
                          {entry.status === 'Paid' ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Paid</span>
                            </>
                          ) : (
                            <>
                              <Clock className="w-3 h-3" />
                              <span>Mark Paid</span>
                            </>
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[11px] text-slate-400 whitespace-nowrap">
                        {entry.paidAt
                          ? new Date(entry.paidAt).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'Pending'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Rider's Settlement & Advance Payout History */}
      {riderSettlements.length > 0 && (
        <div className="bg-slate-850 border border-slate-750 rounded-2xl p-4 sm:p-6 shadow-xl">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-bold text-white">
                Previous Finalized Settlements for {selectedRider?.name}
              </h3>
            </div>
          </div>
          <div className="space-y-2">
            {riderSettlements.map((settlement) => {
              const isCancelled = String(settlement.status || '').trim().toUpperCase() === 'CANCELLED';
              const isRecovery = settlement.netTotal < 0;
              return (
                <div
                  key={settlement.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border text-xs ${
                    isCancelled
                      ? 'bg-slate-950/60 border-slate-800/70 opacity-65'
                      : 'bg-slate-900/80 border-slate-800'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`font-bold ${isCancelled ? 'line-through text-slate-400' : 'text-white'}`}>
                        {formatDateDisplay(settlement.startDate)} to {formatDateDisplay(settlement.endDate)}
                      </span>
                      {isCancelled ? (
                        <span className="px-2 py-0.5 rounded bg-slate-700/60 text-slate-300 text-[10px] font-bold border border-slate-600">
                          CANCELLED (रद्द)
                        </span>
                      ) : isRecovery ? (
                        <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold border border-rose-500/40">
                          RECOVERY DUE
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold border border-emerald-500/40">
                          PAID
                        </span>
                      )}
                      {settlement.paymentMode && !isCancelled && (
                        <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold border border-sky-500/30">
                          {settlement.paymentMode}
                          {settlement.paymentUtr ? ` • UTR: ${settlement.paymentUtr}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-400 text-[11px]">
                      Settled on:{' '}
                      {new Date(settlement.paidAt).toLocaleString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {isCancelled && settlement.cancelledAt && (
                        <span className="text-rose-400 ml-2">
                          • रद्द: {new Date(settlement.cancelledAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-right flex-wrap justify-end">
                    <div>
                      <div className="text-[10px] text-slate-400">Gross / Advance</div>
                      <div className="font-semibold text-slate-200">
                        {formatINR(settlement.grossTotal)}{' '}
                        <span className="text-amber-400">
                          {settlement.advanceAmount > 0 ? `(-${formatINR(settlement.advanceAmount)})` : ''}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className={`text-[10px] font-semibold ${settlement.netTotal >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {settlement.netTotal >= 0 ? 'Net Paid Total' : 'Rider Debt (लेना बाकी)'}
                      </div>
                      <div className={`font-black text-sm ${settlement.netTotal >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {settlement.netTotal >= 0 ? formatINR(settlement.netTotal) : `-${formatINR(Math.abs(settlement.netTotal))}`}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Confirm Modal before flipping a Paid entry back to Unpaid */}
      {confirmTogglePaidEntry && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-sm bg-slate-900 border border-amber-500/40 rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">क्या Paid एंट्री को अनपेड करना है?</h3>
                <p className="text-xs text-slate-400">
                  {formatDateDisplay(confirmTogglePaidEntry.date)} • {formatINR(confirmTogglePaidEntry.totalEarnings)}
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              यह दिन पहले से <strong>Paid</strong> है। केवल इस दिन को Unpaid करने से पहले से कट चुका एडवांस समायोजन अपने-आप वापस नहीं होगा। कृपया सुनिश्चित होकर आगे बढ़ें।
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setConfirmTogglePaidEntry(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                रद्द करें
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleEntryStatus(confirmTogglePaidEntry.id);
                  setConfirmTogglePaidEntry(null);
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
              >
                हाँ, केवल यह दिन Unpaid करें
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Slip Modal */}
      {slipData && (
        <WhatsAppSlipModal
          data={slipData}
          onClose={() => setSlipData(null)}
        />
      )}

      {/* In-App Toast Notification (Android WebView Safe) */}
      {toastMessage && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[80] bg-slate-900 border border-slate-700 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 text-xs font-semibold animate-in slide-in-from-top duration-200">
          <Info className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
