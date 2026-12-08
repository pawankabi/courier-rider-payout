import React, { useState, useEffect, useRef } from 'react';
import {
  TrendingUp,
  Plus,
  Trash2,
  X,
  IndianRupee,
  Calendar,
  Download,
  BarChart3,
  Check,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DeliveryEntry, HubDailyExpenseRecord } from '../types';
import {
  loadHubExpenses,
  loadHubExpensesRange,
  saveHubExpense,
  deleteHubExpense,
  loadHubCompanyRate,
  saveHubCompanyRate,
  calculateHubDailyProfitLoss,
} from '../services/hubOperationsService';
import { formatINR, formatDateDisplay, getTodayDateString } from '../utils/formatters';
import { exportFileNativelyOrWeb } from '../utils/fileExporter';

interface HubProfitLossModalProps {
  isOpen: boolean;
  onClose: () => void;
  hubId: string;
  entries: DeliveryEntry[];
  selectedDate?: string;
  defaultCompanyRate?: number;
}

type PnlViewMode = 'daily' | 'range';

function getMonthBounds(dateStr: string): { start: string; end: string } {
  const [y, m] = (dateStr || getTodayDateString()).split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

function getPreviousMonthBounds(dateStr: string): { start: string; end: string } {
  const [y, m] = (dateStr || getTodayDateString()).split('-').map(Number);
  const prevDate = new Date(y, m - 2, 1);
  const py = prevDate.getFullYear();
  const pm = prevDate.getMonth() + 1;
  const lastDay = new Date(py, pm, 0).getDate();
  return {
    start: `${py}-${String(pm).padStart(2, '0')}-01`,
    end: `${py}-${String(pm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

function getPastDaysBounds(days: number): { start: string; end: string } {
  const end = getTodayDateString();
  const d = new Date();
  d.setDate(d.getDate() - (days - 1));
  const start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start, end };
}

function formatPdfCurrency(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(rounded).toLocaleString('en-IN')}`;
}

export const HubProfitLossModal: React.FC<HubProfitLossModalProps> = ({
  isOpen,
  onClose,
  hubId,
  entries,
  selectedDate = getTodayDateString(),
  defaultCompanyRate = 18,
}) => {
  const [viewMode, setViewMode] = useState<PnlViewMode>('daily');
  const [currentDate, setCurrentDate] = useState(selectedDate);
  const initialMonth = getMonthBounds(selectedDate);
  const [rangeStart, setRangeStart] = useState(initialMonth.start);
  const [rangeEnd, setRangeEnd] = useState(getTodayDateString());
  const [companyRate, setCompanyRate] = useState<number>(defaultCompanyRate);
  const [rateSavedTick, setRateSavedTick] = useState(false);
  const [expenses, setExpenses] = useState<HubDailyExpenseRecord[]>([]);
  const [isAddingExpense, setIsAddingExpense] = useState(false);
  const [expDate, setExpDate] = useState(selectedDate);
  const [expCategory, setExpCategory] = useState<'FUEL' | 'OFFICE_RENT' | 'STAFF_TEA_SNACKS' | 'MAINTENANCE' | 'OTHER'>('STAFF_TEA_SNACKS');
  const [expDescription, setExpDescription] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const rateSaveTimerRef = useRef<number | null>(null);

  // Load persisted company rate when modal opens
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    loadHubCompanyRate(hubId, defaultCompanyRate).then((savedRate) => {
      if (active) setCompanyRate(savedRate);
    });
    return () => {
      active = false;
    };
  }, [isOpen, hubId, defaultCompanyRate]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (rateSaveTimerRef.current) {
        window.clearTimeout(rateSaveTimerRef.current);
      }
    };
  }, []);

  const fetchExpenses = async () => {
    try {
      if (viewMode === 'daily') {
        const list = await loadHubExpenses(hubId, currentDate);
        setExpenses(list);
      } else {
        const s = rangeStart <= rangeEnd ? rangeStart : rangeEnd;
        const e = rangeStart <= rangeEnd ? rangeEnd : rangeStart;
        const list = await loadHubExpensesRange(hubId, s, e);
        setExpenses(list);
      }
    } catch (err) {
      console.warn('Failed to load expenses:', err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchExpenses();
    }
  }, [isOpen, hubId, viewMode, currentDate, rangeStart, rangeEnd]);

  useEffect(() => {
    if (viewMode === 'daily') {
      setExpDate(currentDate);
    }
  }, [currentDate, viewMode]);

  if (!isOpen) return null;

  const effectiveStart = viewMode === 'daily' ? currentDate : (rangeStart <= rangeEnd ? rangeStart : rangeEnd);
  const effectiveEnd = viewMode === 'daily' ? currentDate : (rangeStart <= rangeEnd ? rangeEnd : rangeStart);

  const filteredEntries = (entries || []).filter(
    (e) => !e.isDeleted && e.date >= effectiveStart && e.date <= effectiveEnd
  );
  const pnl = calculateHubDailyProfitLoss(filteredEntries, expenses, companyRate);

  const handleCompanyRateChange = (val: string) => {
    const num = Math.max(0, Number(val) || 0);
    setCompanyRate(num);
    if (rateSaveTimerRef.current) {
      window.clearTimeout(rateSaveTimerRef.current);
    }
    rateSaveTimerRef.current = window.setTimeout(async () => {
      await saveHubCompanyRate(hubId, num);
      setRateSavedTick(true);
      setTimeout(() => setRateSavedTick(false), 1800);
    }, 500);
  };

  const handleAddExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!amt || amt <= 0) return;

    const targetDate = viewMode === 'daily' ? currentDate : (expDate || getTodayDateString());
    const newExp: HubDailyExpenseRecord = {
      id: `exp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      date: targetDate,
      category: expCategory,
      description: expDescription.trim() || 'दैनिक हब खर्च',
      amount: amt,
      createdAt: new Date().toISOString(),
    };

    await saveHubExpense(hubId, newExp);
    if (targetDate >= effectiveStart && targetDate <= effectiveEnd) {
      setExpenses((prev) => [newExp, ...prev]);
    }
    setExpDescription('');
    setExpAmount('');
    setIsAddingExpense(false);
  };

  const handleDeleteExpenseClick = async (exp: HubDailyExpenseRecord) => {
    await deleteHubExpense(hubId, exp.date || currentDate, exp.id);
    setExpenses((prev) => prev.filter((item) => item.id !== exp.id));
  };

  const getCategoryLabel = (cat: string) => {
    switch (cat) {
      case 'FUEL': return 'पेट्रोल / डीजल';
      case 'OFFICE_RENT': return 'ऑफिस किराया';
      case 'STAFF_TEA_SNACKS': return 'चाय / नाश्ता';
      case 'MAINTENANCE': return 'मेंटेनेंस / मरम्मत';
      default: return 'अन्य खर्च';
    }
  };

  const getCategoryLabelAscii = (cat: string) => {
    switch (cat) {
      case 'FUEL': return 'Fuel / Petrol';
      case 'OFFICE_RENT': return 'Office Rent';
      case 'STAFF_TEA_SNACKS': return 'Staff Tea & Snacks';
      case 'MAINTENANCE': return 'Maintenance';
      default: return 'Other Expense';
    }
  };

  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const periodLabel =
        effectiveStart === effectiveEnd
          ? formatDateDisplay(effectiveStart)
          : `${formatDateDisplay(effectiveStart)} to ${formatDateDisplay(effectiveEnd)}`;

      // Header Banner
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageWidth, 28, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(15);
      doc.setFont('helvetica', 'bold');
      doc.text('HUB PROFIT & LOSS REPORT', 14, 12);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(`Period: ${periodLabel}   |   Company Rate: Rs. ${companyRate}/parcel`, 14, 19);
      doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, 14, 24);

      // Summary Table
      autoTable(doc, {
        startY: 34,
        head: [['Financial Metric', 'Details', 'Amount']],
        body: [
          ['Total Delivered Parcels', `${filteredEntries.length} delivery entries`, `${pnl.totalDeliveredParcels} pkts`],
          ['Gross Company Revenue', `${pnl.totalDeliveredParcels} pkts x Rs. ${companyRate}`, formatPdfCurrency(pnl.grossCompanyRevenue)],
          ['Total Rider Payouts', 'Base + Delivery Incentives', `- ${formatPdfCurrency(pnl.totalRiderPayouts)}`],
          ['Gross Hub Margin', 'Revenue - Rider Payouts', formatPdfCurrency(pnl.grossHubMargin)],
          ['Total Hub Expenses', `${expenses.length} expense items`, `- ${formatPdfCurrency(pnl.totalExpenses)}`],
          [
            pnl.netProfit >= 0 ? 'NET HUB PROFIT' : 'NET HUB DEFICIT',
            'Gross Margin - Total Expenses',
            formatPdfCurrency(pnl.netProfit),
          ],
        ],
        theme: 'grid',
        headStyles: { fillColor: [16, 185, 129], textColor: 255, fontStyle: 'bold', fontSize: 9 },
        styles: { fontSize: 9, cellPadding: 3 },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 62 },
          2: { halign: 'right', fontStyle: 'bold', cellWidth: 42 },
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.row.index === 5) {
            data.cell.styles.fillColor = pnl.netProfit >= 0 ? [209, 250, 229] : [254, 226, 226];
            data.cell.styles.textColor = pnl.netProfit >= 0 ? [6, 95, 70] : [153, 27, 27];
            data.cell.styles.fontSize = 10;
          }
        },
      });

      const afterSummaryY = (doc as any).lastAutoTable?.finalY || 95;

      // Expenses Breakdown Table
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('Hub Expenses Breakdown', 14, afterSummaryY + 10);

      if (expenses.length > 0) {
        autoTable(doc, {
          startY: afterSummaryY + 14,
          head: [['Date', 'Category', 'Description', 'Amount']],
          body: expenses.map((exp) => [
            formatDateDisplay(exp.date),
            getCategoryLabelAscii(exp.category),
            (exp.description || 'Hub Expense').replace(/[^\x20-\x7E]/g, '').trim() || getCategoryLabelAscii(exp.category),
            formatPdfCurrency(exp.amount),
          ]),
          theme: 'striped',
          headStyles: { fillColor: [51, 65, 85], textColor: 255, fontSize: 8.5 },
          styles: { fontSize: 8.5, cellPadding: 2.5 },
          columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
        });
      } else {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text('No hub expenses recorded for this period.', 14, afterSummaryY + 17);
      }

      const dataUri = doc.output('datauristring');
      const base64Pdf = dataUri.split(',')[1];
      const fileName =
        effectiveStart === effectiveEnd
          ? `Hub_PnL_${effectiveStart}.pdf`
          : `Hub_PnL_${effectiveStart}_to_${effectiveEnd}.pdf`;

      await exportFileNativelyOrWeb({
        filename: fileName,
        content: base64Pdf,
        mimeType: 'application/pdf',
        encoding: 'base64',
        title: `Hub Profit & Loss (${periodLabel})`,
        text: `Hub P&L Report: ${periodLabel} | Net: ${formatPdfCurrency(pnl.netProfit)}`,
      });
    } catch (err) {
      console.error('Hub P&L PDF export failed:', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-xs animate-in fade-in">
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-950 via-slate-900 to-indigo-950 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold flex items-center gap-2 flex-wrap">
                <span>हब लाभ-हानि रिपोर्ट (Profit & Loss)</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/30 text-emerald-200 text-[10px] font-mono font-bold">
                  {viewMode === 'daily' ? 'दैनिक' : 'मासिक / अवधि'}
                </span>
              </h3>
              <p className="text-[11px] text-slate-300 font-medium mt-0.5 truncate">
                कंपनी रेवेन्यू − राइडर पेआउट − हब खर्च = सटीक शुद्ध मुनाफा
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher + Filter Bar */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Daily vs Range Toggle */}
            <div className="inline-flex rounded-xl bg-slate-200/80 p-1">
              <button
                type="button"
                onClick={() => setViewMode('daily')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'daily'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>दैनिक (Single Day)</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('range')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'range'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>मासिक / अवधि (Monthly)</span>
              </button>
            </div>

            {/* Company Rate (Auto-Saved) */}
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600 font-semibold">कंपनी दर/पैकेट:</span>
              <div className="flex items-center gap-1 bg-white px-2.5 py-1 rounded-xl border border-slate-300">
                <span className="text-slate-400 font-bold">₹</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={companyRate}
                  onChange={(e) => handleCompanyRateChange(e.target.value)}
                  className="w-14 font-mono font-bold text-xs text-slate-900 focus:outline-none"
                />
              </div>
              {rateSavedTick && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-md">
                  <Check className="w-3 h-3" /> सेव
                </span>
              )}
            </div>
          </div>

          {/* Date Controls */}
          {viewMode === 'daily' ? (
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              <input
                type="date"
                value={currentDate}
                onChange={(e) => setCurrentDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setCurrentDate(getTodayDateString())}
                className="px-2.5 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer"
              >
                आज
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800"
                />
                <span className="text-xs font-bold text-slate-500">से</span>
                <input
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const b = getPastDaysBounds(15);
                    setRangeStart(b.start);
                    setRangeEnd(b.end);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-indigo-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  पिछले 15 दिन
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const b = getMonthBounds(getTodayDateString());
                    setRangeStart(b.start);
                    setRangeEnd(getTodayDateString());
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-indigo-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  यह महीना
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const b = getPreviousMonthBounds(getTodayDateString());
                    setRangeStart(b.start);
                    setRangeEnd(b.end);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-indigo-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  पिछला महीना
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Main P&L Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Summary Stat Cards Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200">
              <span className="text-[11px] font-bold text-indigo-700 block">कुल डिलीवरी पैकेट्स</span>
              <span className="text-xl font-extrabold text-indigo-950 font-mono mt-1 block">
                {pnl.totalDeliveredParcels}
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200">
              <span className="text-[11px] font-bold text-sky-700 block">कंपनी रेवेन्यू (₹{companyRate})</span>
              <span className="text-xl font-extrabold text-sky-950 font-mono mt-1 block">
                {formatINR(pnl.grossCompanyRevenue)}
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
              <span className="text-[11px] font-bold text-amber-700 block">कुल राइडर पेआउट</span>
              <span className="text-xl font-extrabold text-amber-950 font-mono mt-1 block">
                {formatINR(pnl.totalRiderPayouts)}
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
              <span className="text-[11px] font-bold text-rose-700 block">
                {viewMode === 'daily' ? 'कुल दैनिक खर्च' : 'अवधि का कुल खर्च'}
              </span>
              <span className="text-xl font-extrabold text-rose-950 font-mono mt-1 block">
                {formatINR(pnl.totalExpenses)}
              </span>
            </div>
          </div>

          {/* NET PROFIT HIGHLIGHT BANNER */}
          <div className={`p-4 rounded-3xl border-2 flex items-center justify-between gap-4 shadow-sm ${
            pnl.netProfit >= 0
              ? 'bg-gradient-to-r from-emerald-500/10 to-teal-500/10 border-emerald-400 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}>
            <div className="flex items-center gap-3">
              <div className={`p-2.5 rounded-2xl ${pnl.netProfit >= 0 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                <IndianRupee className="w-6 h-6" />
              </div>
              <div>
                <span className="text-xs font-bold uppercase tracking-wider block">
                  {pnl.netProfit >= 0
                    ? (viewMode === 'daily' ? 'हब शुद्ध मुनाफा (Net Daily Profit)' : 'अवधि का शुद्ध मुनाफा (Net Period Profit)')
                    : 'हब शुद्ध घाटा (Net Deficit)'}
                </span>
                <span className="text-xs text-slate-600 font-medium">
                  ग्रॉस मार्जिन {formatINR(pnl.grossHubMargin)} − खर्च {formatINR(pnl.totalExpenses)}
                </span>
              </div>
            </div>
            <div className="text-right">
              <span className={`text-2xl sm:text-3xl font-extrabold font-mono ${pnl.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {formatINR(pnl.netProfit)}
              </span>
            </div>
          </div>

          {/* Hub Expenses Section */}
          <div className="border border-slate-200 rounded-3xl p-4 bg-slate-50/50">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                हब खर्च (Expenses) — {formatINR(pnl.totalExpenses)}
              </h4>
              <button
                onClick={() => setIsAddingExpense(true)}
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1 shadow-2xs transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>खर्च जोड़ें</span>
              </button>
            </div>

            {/* Add Expense Form Drawer */}
            {isAddingExpense && (
              <form onSubmit={handleAddExpenseSubmit} className="mb-4 p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
                <div className={`grid grid-cols-1 ${viewMode === 'range' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2.5`}>
                  {viewMode === 'range' && (
                    <input
                      type="date"
                      value={expDate}
                      onChange={(e) => setExpDate(e.target.value)}
                      className="px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-mono font-semibold focus:outline-none"
                    />
                  )}
                  <select
                    value={expCategory}
                    onChange={(e: any) => setExpCategory(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none"
                  >
                    <option value="STAFF_TEA_SNACKS">चाय / नाश्ता</option>
                    <option value="FUEL">पेट्रोल / डीजल</option>
                    <option value="OFFICE_RENT">ऑफिस किराया</option>
                    <option value="MAINTENANCE">मेंटेनेंस / मरम्मत</option>
                    <option value="OTHER">अन्य खर्च</option>
                  </select>

                  <input
                    type="text"
                    placeholder="खर्च का विवरण (उदा. शाम का नाश्ता)"
                    value={expDescription}
                    onChange={(e) => setExpDescription(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none"
                  />

                  <input
                    type="number"
                    min="1"
                    placeholder="राशि ₹"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono font-bold focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAddingExpense(false)}
                    className="px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    रद्द करें
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-2xs transition cursor-pointer"
                  >
                    सुरक्षित करें
                  </button>
                </div>
              </form>
            )}

            {/* Expense Items List */}
            {expenses.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">इस अवधि के लिए कोई अतिरिक्त खर्च दर्ज नहीं है।</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {expenses.map((exp) => (
                  <div key={exp.id} className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-800">{exp.description}</span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                        {getCategoryLabel(exp.category)}
                      </span>
                      {viewMode === 'range' && (
                        <span className="ml-2 text-[10px] font-mono text-slate-400">
                          {formatDateDisplay(exp.date)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono font-bold text-slate-900">{formatINR(exp.amount)}</span>
                      <button
                        onClick={() => handleDeleteExpenseClick(exp)}
                        className="text-slate-400 hover:text-rose-600 p-1 transition cursor-pointer"
                        title="हटाएं"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500 font-medium">
            {effectiveStart === effectiveEnd ? (
              <>तारीख: <strong>{formatDateDisplay(effectiveStart)}</strong></>
            ) : (
              <>अवधि: <strong>{formatDateDisplay(effectiveStart)} – {formatDateDisplay(effectiveEnd)}</strong></>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingPdf ? 'PDF बन रही है...' : 'PDF रिपोर्ट डाउनलोड'}</span>
            </button>
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs transition cursor-pointer"
            >
              बंद करें
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
