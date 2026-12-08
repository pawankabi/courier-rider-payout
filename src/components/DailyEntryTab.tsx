import React, { useState, useEffect, useMemo } from 'react';
import { 
  Package, 
  Calendar, 
  Sparkles, 
  CheckCircle, 
  Trash2, 
  Edit3, 
  Plus, 
  UserCheck, 
  Coins, 
  ArrowRight,
  TrendingUp,
  AlertCircle,
  Save,
  RotateCcw,
  CheckCircle2,
  Phone,
  MessageCircle,
  Bell
} from 'lucide-react';
import { DeliveryEntry, Rider, UserRateConfig } from '../types';
import { 
  BASE_RATE, 
  INCENTIVE_RATE, 
  formatINR, 
  formatDateDisplay, 
  getTodayDateString 
} from '../utils/formatters';
import { EditEntryModal } from './EditEntryModal';
import { getFestivalAlert } from '../data/festivals';
import { FestivalGreetingsModal } from './FestivalGreetingsModal';
import { InstantShareSuccessModal } from './InstantShareSuccessModal';
import { safeLocalStorageSet } from '../services/appStorageAndFirebaseShield';

const DAILY_ENTRY_DRAFT_KEY = 'courier_daily_entry_draft_v1';

interface DraftData {
  selectedRiderId?: string;
  date?: string;
  parcels?: number | '';
  hasIncentive?: boolean;
  notes?: string;
  savedAt?: number;
}

interface Props {
  riders: Rider[];
  entries: DeliveryEntry[];
  onAddEntry: (entry: Omit<DeliveryEntry, 'id' | 'createdAt'>) => void;
  onUpdateEntry: (entry: DeliveryEntry) => void;
  onDeleteEntry: (id: string) => void;
  onNavigateToRiders: () => void;
  userRateConfig?: UserRateConfig;
  canAccessIncentives?: boolean;
  canAccessFestivalGreetings?: boolean;
}

export const DailyEntryTab: React.FC<Props> = ({
  riders,
  entries,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onNavigateToRiders,
  userRateConfig,
  canAccessIncentives = true,
  canAccessFestivalGreetings = false,
}) => {
  // Read saved draft if present
  const getInitialDraft = (): DraftData | null => {
    try {
      const raw = localStorage.getItem(DAILY_ENTRY_DRAFT_KEY);
      if (raw) {
        return JSON.parse(raw) as DraftData;
      }
    } catch (e) {
      console.warn('Could not read draft from localStorage', e);
    }
    return null;
  };

  const initialDraft = getInitialDraft();

  // Only show Active riders in Daily Entry (Inactive riders stay hidden until re-activated)
  const activeRiders = useMemo(
    () => riders.filter((r) => !r.isDeleted && r.active !== false && r.status !== 'inactive'),
    [riders]
  );

  // Form State with initial draft recovery (never auto-select an inactive rider)
  const [selectedRiderId, setSelectedRiderId] = useState<string>(() => {
    if (
      initialDraft?.selectedRiderId &&
      activeRiders.some((r) => r.id === initialDraft.selectedRiderId)
    ) {
      return initialDraft.selectedRiderId;
    }
    return activeRiders.length > 0 ? activeRiders[0].id : '';
  });

  const [date, setDate] = useState<string>(() => {
    return initialDraft?.date || getTodayDateString();
  });

  const [parcels, setParcels] = useState<number | ''>(() => {
    if (initialDraft && initialDraft.parcels !== undefined) {
      return initialDraft.parcels;
    }
    return '';
  });

  const [hasIncentive, setHasIncentive] = useState<boolean>(() => {
    if (initialDraft && typeof initialDraft.hasIncentive === 'boolean') {
      return initialDraft.hasIncentive;
    }
    return true;
  });

  const [notes, setNotes] = useState<string>(() => {
    return initialDraft?.notes || '';
  });

  const [isDraftRestored, setIsDraftRestored] = useState<boolean>(!!initialDraft);
  const [submittedToast, setSubmittedToast] = useState<string | null>(null);
  const [isFestivalModalOpen, setIsFestivalModalOpen] = useState(false);

  // Smart Festival Alert
  const festivalAlert = useMemo(() => getFestivalAlert(), []);

  // Automatically keep selectedRiderId valid and restricted strictly to active riders
  useEffect(() => {
    if (activeRiders.length > 0) {
      if (!selectedRiderId || !activeRiders.some((r) => r.id === selectedRiderId)) {
        if (initialDraft?.selectedRiderId && activeRiders.some((r) => r.id === initialDraft.selectedRiderId)) {
          setSelectedRiderId(initialDraft.selectedRiderId);
        } else {
          setSelectedRiderId(activeRiders[0].id);
        }
      }
    } else if (selectedRiderId !== '') {
      setSelectedRiderId('');
    }
  }, [activeRiders, selectedRiderId, initialDraft]);

  // Auto-Save in-progress draft on EVERY keystroke or field change
  useEffect(() => {
    const draft: DraftData = {
      selectedRiderId,
      date,
      parcels,
      hasIncentive,
      notes,
      savedAt: Date.now(),
    };

    safeLocalStorageSet(DAILY_ENTRY_DRAFT_KEY, JSON.stringify(draft));
  }, [selectedRiderId, date, parcels, hasIncentive, notes]);

  // Ensure draft is saved if user receives a phone call, minimizes, or switches apps
  useEffect(() => {
    const saveCurrentDraft = () => {
      try {
        const draft: DraftData = {
          selectedRiderId,
          date,
          parcels,
          hasIncentive,
          notes,
          savedAt: Date.now(),
        };
        safeLocalStorageSet(DAILY_ENTRY_DRAFT_KEY, JSON.stringify(draft));
      } catch (err) {}
    };

    window.addEventListener('visibilitychange', saveCurrentDraft);
    window.addEventListener('pagehide', saveCurrentDraft);
    window.addEventListener('beforeunload', saveCurrentDraft);

    return () => {
      window.removeEventListener('visibilitychange', saveCurrentDraft);
      window.removeEventListener('pagehide', saveCurrentDraft);
      window.removeEventListener('beforeunload', saveCurrentDraft);
    };
  }, [selectedRiderId, date, parcels, hasIncentive, notes]);

  // Discard draft helper
  const handleDiscardDraft = () => {
    try {
      localStorage.removeItem(DAILY_ENTRY_DRAFT_KEY);
    } catch {}
    setIsDraftRestored(false);
    setDate(getTodayDateString());
    setParcels('');
    setHasIncentive(true);
    setNotes('');
    if (activeRiders.length > 0) {
      setSelectedRiderId(activeRiders[0].id);
    } else {
      setSelectedRiderId('');
    }
  };

  // Edit Modal State
  const [editingEntry, setEditingEntry] = useState<DeliveryEntry | null>(null);
  // In-App Confirm Delete Entry State (Android WebView safe, zero window.confirm)
  const [deletingDailyEntry, setDeletingDailyEntry] = useState<DeliveryEntry | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showDuplicateGuard, setShowDuplicateGuard] = useState<boolean>(false);

  // Detect if selected rider already has delivery entries on the chosen date
  const existingSameDayEntries = useMemo(() => {
    if (!selectedRiderId || !date) return [];
    return entries.filter((e) => !e.isDeleted && e.riderId === selectedRiderId && e.date === date);
  }, [entries, selectedRiderId, date]);

  const existingSameDayParcels = useMemo(
    () => existingSameDayEntries.reduce((sum, e) => sum + (Number(e.parcels) || 0), 0),
    [existingSameDayEntries]
  );
  const existingSameDayEarnings = useMemo(
    () => existingSameDayEntries.reduce((sum, e) => sum + (Number(e.totalEarnings) || 0), 0),
    [existingSameDayEntries]
  );

  // Reset duplicate guard whenever rider or date changes
  useEffect(() => {
    setShowDuplicateGuard(false);
  }, [selectedRiderId, date]);

  // Instant 1-Tap SMS / WhatsApp popup state on save
  const [instantShareData, setInstantShareData] = useState<{
    riderName: string;
    riderPhone: string;
    riderId: string;
    amount: number;
    message: string;
  } | null>(null);

  // Dynamic Rate Calculations
  const selectedRider = activeRiders.find((r) => r.id === selectedRiderId);
  const activeBaseRate = 
    typeof selectedRider?.baseRate === 'number'
      ? selectedRider.baseRate
      : (userRateConfig?.defaultBaseRate ?? BASE_RATE);

  const activeIncentiveRate = 
    typeof selectedRider?.incentiveRate === 'number'
      ? selectedRider.incentiveRate
      : (userRateConfig?.defaultIncentiveRate ?? INCENTIVE_RATE);

  const hubIncentiveActive = canAccessIncentives && (userRateConfig?.incentivesEnabled !== false);
  const riderHasCustomIncentive = 
    typeof selectedRider?.incentiveRate === 'number' && 
    selectedRider.incentiveRate > 0 && 
    selectedRider.incentiveEnabled !== false;

  // Smart Incentive Visibility: Active if Hub enabled OR rider has specific custom incentive (> 0)
  const showIncentiveControl = hubIncentiveActive || riderHasCustomIncentive;
  const isApplyingIncentive = showIncentiveControl && hasIncentive;

  const parcelCount = typeof parcels === 'number' && parcels >= 0 ? parcels : 0;
  const baseAmount = parcelCount * activeBaseRate;
  const incentiveAmount = parcelCount * (isApplyingIncentive ? activeIncentiveRate : 0);
  const totalEarnings = baseAmount + incentiveAmount;
  const effectiveRate = isApplyingIncentive ? (activeBaseRate + activeIncentiveRate) : activeBaseRate;

  // Recent entries (sorted newest first)
  const recentEntries = [...entries]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);

  const commitAddEntry = () => {
    const rider = activeRiders.find((r) => r.id === selectedRiderId);
    if (!rider) return;

    onAddEntry({
      riderId: rider.id,
      riderName: rider.name,
      riderPhone: rider.phone,
      date,
      parcels: parcelCount,
      baseRate: activeBaseRate,
      hasIncentive: isApplyingIncentive,
      incentiveRate: activeIncentiveRate,
      baseAmount,
      incentiveAmount,
      totalEarnings,
      status: 'Unpaid',
      notes: notes.trim(),
    });

    // Explicit Rule: Saving a daily parcel record must NEVER send any SMS
    setSubmittedToast(`Logged ${parcelCount} parcels for ${rider.name} (Total: ${formatINR(totalEarnings)})`);
    setTimeout(() => setSubmittedToast(null), 3500);

    // Clear temporary draft ONLY when submitted successfully
    try {
      localStorage.removeItem(DAILY_ENTRY_DRAFT_KEY);
    } catch {}
    setIsDraftRestored(false);
    setShowDuplicateGuard(false);

    // Reset notes and parcels for next entry
    setNotes('');
    setParcels('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedRiderId) {
      setFormError('कृपया पहले एक राइडर चुनें या जोड़ें।');
      return;
    }

    if (parcelCount <= 0) {
      setFormError('कृपया डिलीवरी पार्सल की मान्य संख्या दर्ज करें (> 0)।');
      return;
    }

    // Duplicate same-day guard: warn admin before accidentally double-entering same rider + date
    if (existingSameDayEntries.length > 0 && !showDuplicateGuard) {
      setShowDuplicateGuard(true);
      return;
    }

    commitAddEntry();
  };

  const handleQuickAddParcels = (addQty: number) => {
    setParcels((prev) => (typeof prev === 'number' ? prev + addQty : addQty));
  };

  const handleSetExactParcels = (qty: number) => {
    setParcels(qty);
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Toast Notification */}
      {submittedToast && (
        <div
          id="entry-toast-success"
          className="bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-xl flex items-center justify-between text-xs font-semibold animate-in slide-in-from-top duration-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-200 shrink-0" />
            <span>{submittedToast}</span>
          </div>
          <button
            onClick={() => setSubmittedToast(null)}
            className="text-emerald-200 hover:text-white ml-2 text-sm"
          >
            ✕
          </button>
        </div>
      )}

      {/* Smart Festival Alert Ribbon (Today / Tomorrow / Upcoming) - strictly gated by Master Admin permission */}
      {canAccessFestivalGreetings && festivalAlert && (festivalAlert.status === 'today' || festivalAlert.status === 'tomorrow' || festivalAlert.status === 'upcoming') && (
        <div 
          id="daily-entry-festival-ribbon"
          className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-lg transition ${
            festivalAlert.status === 'today'
              ? 'bg-gradient-to-r from-emerald-950/70 via-slate-900 to-emerald-900/60 border-emerald-500/50 text-emerald-200'
              : festivalAlert.status === 'tomorrow'
              ? 'bg-gradient-to-r from-amber-950/70 via-slate-900 to-yellow-900/60 border-yellow-500/50 text-yellow-200'
              : 'bg-slate-850/90 border-slate-750 text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0 ${
              festivalAlert.status === 'today'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 animate-pulse'
                : festivalAlert.status === 'tomorrow'
                ? 'bg-yellow-500/20 text-yellow-300 border border-yellow-500/40'
                : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
            }`}>
              {festivalAlert.status === 'today' ? '🎉' : festivalAlert.status === 'tomorrow' ? '🔔' : '🗓️'}
            </div>
            <div>
              <div className="font-extrabold text-white text-xs sm:text-sm flex items-center gap-2 flex-wrap">
                <span>{festivalAlert.alertHeadline}</span>
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-white/10 text-amber-300 border border-white/10">
                  {festivalAlert.festival.badge}
                </span>
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5 line-clamp-1">
                {festivalAlert.festival.description}
              </div>
            </div>
          </div>

          <button
            type="button"
            id="open-festival-greetings-from-daily-entry-btn"
            onClick={() => setIsFestivalModalOpen(true)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs rounded-xl shadow-md transition active:scale-95 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-slate-950" />
            <span>शुभकामनाएं भेजें (WhatsApp/SMS)</span>
          </button>
        </div>
      )}

      {/* Main Form Card */}
      <div className="bg-gradient-to-br from-emerald-950/60 via-teal-900/40 to-slate-900/70 border border-emerald-500/40 shadow-lg shadow-emerald-950/25 rounded-2xl p-4 sm:p-6 backdrop-blur-md relative overflow-hidden">
        {/* Subtle decorative background glow */}
        <div className="absolute -top-24 -right-24 w-60 h-60 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                दैनिक डिलीवरी एंट्री
              </h2>
              <p className="text-xs text-slate-300">
                राइडर डिलीवरी दर्ज करें • हब रेट कार्ड अनुसार स्वचालित पे-आउट गणना
              </p>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900/80 border border-emerald-500/30 text-xs font-medium text-emerald-200">
            <Coins className="w-3.5 h-3.5 text-amber-400" />
            <span>दर: ₹{activeBaseRate}{showIncentiveControl && activeIncentiveRate > 0 ? ` + ₹${activeIncentiveRate} इंसेंटिव` : ''}</span>
          </div>
        </div>

        {activeRiders.length === 0 ? (
          <div className="text-center py-8 px-4 rounded-xl bg-slate-900/70 border border-slate-700/60">
            <AlertCircle className="w-8 h-8 text-amber-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-200">
              {riders.length === 0 ? 'कोई राइडर नहीं मिला (No Riders Found)' : 'कोई सक्रिय (Active) राइडर नहीं है'}
            </p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
              {riders.length === 0
                ? 'दैनिक डिलीवरी दर्ज करने के लिए पहले कम से कम एक राइडर जोड़ें।'
                : 'सभी राइडर अभी Inactive (निष्क्रिय) हैं। Daily Entry के लिए Riders टैब से राइडर को Active करें।'}
            </p>
            <button
              onClick={onNavigateToRiders}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white rounded-xl shadow transition"
            >
              <Plus className="w-4 h-4" />
              <span>{riders.length === 0 ? 'Add First Rider' : 'Riders टैब में जाएं'}</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Validation Error Banner */}
            {formError && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300 animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{formError}</span>
              </div>
            )}

            {/* Restored Draft Alert */}
            {isDraftRestored && (
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-xs text-blue-200 animate-in fade-in">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                  <span>
                    <strong>In-Progress Draft Restored:</strong> Recovered your previous typing automatically.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-700 hover:border-slate-600 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Form</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Rider Selector */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-300">
                    Select Courier Rider <span className="text-red-400">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={onNavigateToRiders}
                    className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  >
                    Manage Riders
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="relative">
                  <select
                    id="rider-select"
                    value={selectedRiderId}
                    onChange={(e) => setSelectedRiderId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm font-medium text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition appearance-none"
                    required
                  >
                    {activeRiders.map((rider) => (
                      <option key={rider.id} value={rider.id}>
                        {rider.name} • {rider.phone}
                      </option>
                    ))}
                  </select>
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 text-xs">
                    ▼
                  </div>
                </div>

                {/* Quick Call & Contact Pill for Selected Rider */}
                {(() => {
                  const currentRider = activeRiders.find((r) => r.id === selectedRiderId);
                  if (!currentRider) return null;
                  return (
                    <div className="mt-1.5 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900/80 border border-slate-800 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-300 truncate mr-2">
                        <UserCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="font-semibold truncate">{currentRider.name}</span>
                        <span className="text-slate-400 font-mono text-[11px] shrink-0">+91 {currentRider.phone}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <a
                          id={`call-selected-rider-${currentRider.id}`}
                          href={`tel:${currentRider.phone}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-300 hover:text-white text-[11px] font-bold shadow-sm transition active:scale-95"
                          title={`Direct Call ${currentRider.name}`}
                        >
                          <Phone className="w-3 h-3" />
                          <span>Call</span>
                        </a>
                        <a
                          href={`https://wa.me/91${currentRider.phone}`}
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
                  );
                })()}
              </div>

              {/* Delivery Date Picker */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Delivery Date <span className="text-red-400">*</span>
                </label>
                <div className="relative">
                  <input
                    id="delivery-date-input"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm font-medium text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Delivered Parcels Count */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-300">
                  Number of Delivered Parcels <span className="text-red-400">*</span>
                </label>
                <span className="text-[11px] text-slate-400">Quick count presets:</span>
              </div>
              
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    id="parcels-count-input"
                    type="number"
                    min="1"
                    max="1000"
                    placeholder="e.g. 65"
                    value={parcels}
                    onChange={(e) =>
                      setParcels(e.target.value === '' ? '' : parseInt(e.target.value, 10))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-base font-bold text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                    required
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                    pkts
                  </span>
                </div>

                {/* Quick Presets for fast depot tap */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  {[40, 50, 60, 75, 90].map((qty) => (
                    <button
                      key={qty}
                      type="button"
                      onClick={() => handleSetExactParcels(qty)}
                      className={`px-2.5 py-2 text-xs font-semibold rounded-xl border transition shrink-0 ${
                        parcels === qty
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-750'
                      }`}
                    >
                      {qty}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleQuickAddParcels(10)}
                    className="px-2.5 py-2 text-xs font-bold rounded-xl border border-slate-700 bg-slate-800 text-emerald-400 hover:bg-slate-750 shrink-0"
                    title="Add 10 parcels"
                  >
                    +10
                  </button>
                </div>
              </div>
            </div>

            {/* Incentive Toggle / Checkbox - Smart Visibility */}
            {showIncentiveControl && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-slate-800 to-slate-800/90 border border-slate-700/90 transition">
                <label className="flex items-start sm:items-center justify-between cursor-pointer gap-3">
                  <div className="flex items-center gap-3">
                    <input
                      id="incentive-checkbox"
                      type="checkbox"
                      checked={hasIncentive}
                      onChange={(e) => setHasIncentive(e.target.checked)}
                      className="w-5 h-5 rounded-md text-blue-600 focus:ring-blue-500 bg-slate-900 border-slate-600 cursor-pointer accent-blue-600 mt-0.5 sm:mt-0"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-bold text-white">
                          Add ₹{activeIncentiveRate} Incentive per parcel
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          ₹{activeBaseRate + activeIncentiveRate} Rate
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {hasIncentive
                          ? `Incentive active: ₹${activeBaseRate} Base + ₹${activeIncentiveRate} Extra = ₹${activeBaseRate + activeIncentiveRate} per parcel`
                          : `Standard payout: Base rate ₹${activeBaseRate} per parcel (No incentive)`}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block text-xs font-bold px-2.5 py-1 rounded-xl border transition ${
                        hasIncentive
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-700/60 text-slate-400 border-slate-600'
                      }`}
                    >
                      {hasIncentive ? `₹${activeBaseRate + activeIncentiveRate} / pkt` : `₹${activeBaseRate} / pkt`}
                    </span>
                  </div>
                </label>
              </div>
            )}

            {/* Optional Notes */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Route / Hub Notes <span className="text-slate-500 font-normal">(Optional)</span>
              </label>
              <input
                id="notes-input"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Sector 14 delivery beat, on-time delivery bonus"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-blue-500 transition"
              />
            </div>

            {/* Live Calculation Display */}
            <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-850 border border-blue-500/30 shadow-inner space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  Base Amount ({parcelCount} pkts × ₹{activeBaseRate})
                </span>
                <span className="font-semibold text-slate-200 text-sm">
                  {formatINR(baseAmount)}
                </span>
              </div>

              {showIncentiveControl && (
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isApplyingIncentive ? 'bg-emerald-400' : 'bg-slate-600'
                      }`}
                    />
                    Incentive Amount ({isApplyingIncentive ? `${parcelCount} pkts × ₹${activeIncentiveRate}` : 'Not applied'})
                  </span>
                  <span
                    className={`font-semibold text-sm ${
                      isApplyingIncentive ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    +{formatINR(incentiveAmount)}
                  </span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-xs uppercase font-bold tracking-wider text-slate-400">
                    Total Daily Earnings
                  </span>
                  <p className="text-[11px] text-slate-500">
                    Effective: ₹{effectiveRate} / parcel
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-emerald-300 to-emerald-400">
                    {formatINR(totalEarnings)}
                  </span>
                </div>
              </div>
            </div>

            {/* Proactive Duplicate Same-Day Info Notice */}
            {existingSameDayEntries.length > 0 && !showDuplicateGuard && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-amber-300">सूचना: इस तारीख की एंट्री पहले से दर्ज है</span>
                  <p className="text-[11px] text-amber-100/90 mt-0.5">
                    {selectedRider?.name || 'इस राइडर'} के लिए <strong>{formatDateDisplay(date)}</strong> को पहले से{' '}
                    <strong>{existingSameDayEntries.length}</strong> एंट्री ({existingSameDayParcels} पैकेट •{' '}
                    {formatINR(existingSameDayEarnings)}) दर्ज हैं। यदि आप गलती से दोबारा एंट्री नहीं कर रहे हैं तो आगे बढ़ें।
                  </p>
                </div>
              </div>
            )}

            {/* Explicit Duplicate Confirmation Guard Card */}
            {showDuplicateGuard && existingSameDayEntries.length > 0 && (
              <div className="p-4 rounded-2xl bg-amber-950/80 border-2 border-amber-400/70 text-xs text-amber-100 space-y-3 shadow-lg animate-in fade-in">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-extrabold text-amber-300 text-sm">
                      डुप्लीकेट एंट्री चेतावनी (Duplicate Entry Alert)
                    </div>
                    <p className="text-xs text-amber-100 mt-1">
                      <strong>{selectedRider?.name}</strong> के लिए <strong>{formatDateDisplay(date)}</strong> को पहले से{' '}
                      <strong>{existingSameDayParcels} पैकेट ({formatINR(existingSameDayEarnings)})</strong> दर्ज हैं।
                      क्या आप वाकई उसी तारीख की एक और नई एंट्री ({parcelCount} पैकेट • {formatINR(totalEarnings)}) जोड़ना चाहते हैं?
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDuplicateGuard(false)}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition cursor-pointer"
                  >
                    रद्द करें (Cancel)
                  </button>
                  <button
                    type="button"
                    onClick={commitAddEntry}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition cursor-pointer shadow-md"
                  >
                    हाँ, फिर भी जोड़ें (Add Anyway)
                  </button>
                </div>
              </div>
            )}

            {/* Submit Action */}
            <div className="space-y-2">
              <button
                id="submit-delivery-entry-btn"
                type="submit"
                className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-sm rounded-xl shadow-lg shadow-blue-600/25 active:scale-[0.99] transition flex items-center justify-center gap-2"
              >
                <CheckCircle className="w-4 h-4" />
                <span>Submit Delivery Entry</span>
              </button>
              
              <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
                <span className="flex items-center gap-1.5 text-emerald-400">
                  <Save className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Draft auto-saved continuously — safe from phone calls & app switching</span>
                </span>
                <span className="text-slate-500 text-[10px]">Auto-clears on submit</span>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Recent Entries Section */}
      <div className="bg-gradient-to-br from-emerald-950/40 via-slate-900/80 to-slate-900/90 border border-emerald-500/30 rounded-2xl p-4 sm:p-6 shadow-xl backdrop-blur-md">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white">Recent Delivery Entries</h3>
            <p className="text-xs text-slate-400">Showing the latest 10 recorded delivery entries</p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
            Total {entries.length} records
          </span>
        </div>

        {recentEntries.length === 0 ? (
          <div className="text-center py-12 px-4 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
            <div className="w-12 h-12 rounded-2xl bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center mx-auto mb-3">
              <Package className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-white mb-1">No deliveries recorded yet</h4>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Use the form above to record your first parcel delivery and start calculating rider payouts.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <div className="inline-block min-w-full align-middle">
              <table className="min-w-full divide-y divide-slate-800">
                <thead>
                  <tr className="bg-slate-900/60 text-slate-400 text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-2.5 px-3 text-left">Date</th>
                    <th className="py-2.5 px-3 text-left">Rider</th>
                    <th className="py-2.5 px-3 text-center">Parcels</th>
                    <th className="py-2.5 px-3 text-right">Base Pay</th>
                    <th className="py-2.5 px-3 text-center">Incentive</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {recentEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-3 text-slate-300 whitespace-nowrap font-medium">
                        {formatDateDisplay(entry.date)}
                      </td>
                      <td className="py-2.5 px-3 text-white font-semibold whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{entry.riderName}</span>
                          {entry.riderPhone && (
                            <a
                              id={`call-entry-rider-${entry.id}`}
                              href={`tel:${entry.riderPhone}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 hover:text-white text-[10px] font-bold transition active:scale-95"
                              title={`Direct Call ${entry.riderName} (+91 ${entry.riderPhone})`}
                            >
                              <Phone className="w-2.5 h-2.5" />
                              <span>Call</span>
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-blue-400 whitespace-nowrap">
                        {entry.parcels} pkts
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-300 whitespace-nowrap">
                        {formatINR(entry.baseAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {entry.hasIncentive ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            +₹{entry.incentiveRate ?? (entry.parcels > 0 ? Math.round(entry.incentiveAmount / entry.parcels) : activeIncentiveRate)} ({formatINR(entry.incentiveAmount)})
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500">None</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-emerald-400 whitespace-nowrap">
                        {formatINR(entry.totalEarnings)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            entry.status === 'Paid'
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => setEditingEntry(entry)}
                            className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-slate-800 rounded-lg transition"
                            title="Edit entry"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeletingDailyEntry(entry)}
                            className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                            title="Delete entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Edit Entry Modal */}
      {editingEntry && (
        <EditEntryModal
          entry={editingEntry}
          riders={riders}
          onSave={onUpdateEntry}
          onClose={() => setEditingEntry(null)}
          canAccessIncentives={canAccessIncentives}
        />
      )}

      {/* In-App Confirm Delete Daily Entry Modal (Android WebView safe, zero window.confirm) */}
      {deletingDailyEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in">
          <div 
            className="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-2xl p-5 shadow-2xl space-y-4 animate-in zoom-in-95"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">डिलीवरी एंट्री हटाएं?</h3>
                <p className="text-xs text-slate-400">यह रिकॉर्ड डेटाबेस से हटा दिया जाएगा।</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5 text-xs font-mono">
              <div className="flex justify-between text-slate-300 font-sans">
                <span>राइडर:</span>
                <span className="font-bold text-white">{deletingDailyEntry.riderName}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>दिनांक:</span>
                <span className="text-slate-200">{formatDateDisplay(deletingDailyEntry.date)}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>पार्सल:</span>
                <span className="font-bold text-amber-300">{deletingDailyEntry.parcels} pkts</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>कमाई:</span>
                <span className="font-bold text-emerald-400">₹{deletingDailyEntry.totalEarnings}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeletingDailyEntry(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
              >
                रद्द करें (Cancel)
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteEntry(deletingDailyEntry.id);
                  setDeletingDailyEntry(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-lg shadow-rose-900/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>हाँ, हटाएं (Confirm Delete)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Festival Greetings Modal */}
      {canAccessFestivalGreetings && isFestivalModalOpen && (
        <FestivalGreetingsModal
          isOpen={isFestivalModalOpen}
          onClose={() => setIsFestivalModalOpen(false)}
          riders={riders}
          initialFestivalId={festivalAlert?.festival?.id}
          hubSignature={userRateConfig?.hubSignature}
        />
      )}

      {/* Automatic 1-Tap SMS / WhatsApp Instant Share Success Modal */}
      {instantShareData && (
        <InstantShareSuccessModal
          isOpen={Boolean(instantShareData)}
          onClose={() => setInstantShareData(null)}
          riderName={instantShareData.riderName}
          riderPhone={instantShareData.riderPhone}
          riderId={instantShareData.riderId}
          title="पे-आउट एंट्री दर्ज हुई! (Payout Logged)"
          subtitle={`सफलतापूर्वक दर्ज की गई • ${instantShareData.riderName}`}
          amount={instantShareData.amount}
          entryType="payout"
          customMessage={instantShareData.message}
        />
      )}
    </div>
  );
};
