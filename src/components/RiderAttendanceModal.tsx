import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Users,
  Calendar,
  X,
  Briefcase,
  Search,
  CheckCircle2,
  BarChart3,
  Download,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Rider, RiderAttendanceRecord } from '../types';
import {
  loadRiderAttendance,
  loadRiderAttendanceMonth,
  saveRiderAttendance,
} from '../services/hubOperationsService';
import { getTodayDateString } from '../utils/formatters';
import { exportFileNativelyOrWeb } from '../utils/fileExporter';

interface RiderAttendanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  hubId: string;
  riders: Rider[];
  selectedDate?: string;
}

type AttendanceViewMode = 'daily' | 'monthly';

export const RiderAttendanceModal: React.FC<RiderAttendanceModalProps> = ({
  isOpen,
  onClose,
  hubId,
  riders,
  selectedDate = getTodayDateString(),
}) => {
  const [viewMode, setViewMode] = useState<AttendanceViewMode>('daily');
  const [currentDate, setCurrentDate] = useState(selectedDate);
  const [selectedMonth, setSelectedMonth] = useState(() => (selectedDate || getTodayDateString()).slice(0, 7));
  const [attendanceMap, setAttendanceMap] = useState<Record<string, RiderAttendanceRecord>>({});
  const [monthlyRecords, setMonthlyRecords] = useState<RiderAttendanceRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Debounce timers for bag number inputs (prevents firing Firestore write on every keystroke)
  const bagDebounceTimersRef = useRef<Record<string, number>>({});
  const pendingBagWritesRef = useRef<Record<string, RiderAttendanceRecord>>({});

  const activeRiders = useMemo(
    () => (riders || []).filter((r) => !r.isDeleted && r.active),
    [riders]
  );

  // Flush any pending bag writes cleanly
  const flushPendingBagWrites = async () => {
    const timers = bagDebounceTimersRef.current;
    Object.keys(timers).forEach((k) => {
      window.clearTimeout(timers[k]);
      delete timers[k];
    });
    const pending = { ...pendingBagWritesRef.current };
    pendingBagWritesRef.current = {};
    for (const rec of Object.values(pending)) {
      try {
        await saveRiderAttendance(hubId, rec);
      } catch (err) {
        console.warn('Flush bag write notice:', err);
      }
    }
  };

  useEffect(() => {
    return () => {
      flushPendingBagWrites();
    };
  }, []);

  const fetchDailyAttendance = async () => {
    try {
      const records = await loadRiderAttendance(hubId, currentDate);
      const map: Record<string, RiderAttendanceRecord> = {};
      records.forEach((rec) => {
        map[rec.riderId] = rec;
      });
      setAttendanceMap(map);
    } catch (err) {
      console.warn('Failed to load attendance:', err);
    }
  };

  const fetchMonthlyAttendance = async () => {
    try {
      const records = await loadRiderAttendanceMonth(hubId, selectedMonth);
      setMonthlyRecords(records);
    } catch (err) {
      console.warn('Failed to load monthly attendance:', err);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (viewMode === 'daily') {
      fetchDailyAttendance();
    } else {
      fetchMonthlyAttendance();
    }
  }, [isOpen, hubId, viewMode, currentDate, selectedMonth]);

  // Compute monthly summary per rider
  const monthlySummaryRows = useMemo(() => {
    const byRider = new Map<
      string,
      { riderId: string; riderName: string; phone: string; present: number; halfDay: number; absent: number; totalDays: number }
    >();

    activeRiders.forEach((r) => {
      byRider.set(r.id, {
        riderId: r.id,
        riderName: r.name,
        phone: r.phone || '',
        present: 0,
        halfDay: 0,
        absent: 0,
        totalDays: 0,
      });
    });

    monthlyRecords.forEach((rec) => {
      if (!byRider.has(rec.riderId)) {
        byRider.set(rec.riderId, {
          riderId: rec.riderId,
          riderName: rec.riderName || 'Rider',
          phone: '',
          present: 0,
          halfDay: 0,
          absent: 0,
          totalDays: 0,
        });
      }
      const row = byRider.get(rec.riderId)!;
      if (rec.status === 'PRESENT') {
        row.present += 1;
        row.totalDays += 1;
      } else if (rec.status === 'HALF_DAY') {
        row.halfDay += 1;
        row.totalDays += 0.5;
      } else if (rec.status === 'ABSENT') {
        row.absent += 1;
      }
    });

    return Array.from(byRider.values()).filter(
      (r) =>
        !searchQuery.trim() ||
        r.riderName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.phone.includes(searchQuery)
    );
  }, [activeRiders, monthlyRecords, searchQuery]);

  if (!isOpen) return null;

  const handleStatusChange = async (rider: Rider, status: 'PRESENT' | 'ABSENT' | 'HALF_DAY') => {
    const existing = attendanceMap[rider.id];
    const updated: RiderAttendanceRecord = {
      id: existing?.id || `att_${currentDate}_${rider.id}`,
      date: currentDate,
      riderId: rider.id,
      riderName: rider.name,
      status,
      markedAt: new Date().toISOString(),
      bagNumber: existing?.bagNumber || '',
      assignedParcelsCount: existing?.assignedParcelsCount || 0,
      notes: existing?.notes || '',
    };

    setAttendanceMap((prev) => ({ ...prev, [rider.id]: updated }));
    await saveRiderAttendance(hubId, updated);
    setSaveNotice(`${rider.name}: ${status === 'PRESENT' ? 'उपस्थित (Present)' : status === 'HALF_DAY' ? 'आधा दिन' : 'अनुपस्थित'} दर्ज!`);
    setTimeout(() => setSaveNotice(null), 2500);
  };

  // Debounced bag number change (700ms) so typing doesn't spam Firestore
  const handleBagChange = (rider: Rider, bagNumber: string) => {
    const existing = attendanceMap[rider.id];
    const updated: RiderAttendanceRecord = {
      id: existing?.id || `att_${currentDate}_${rider.id}`,
      date: currentDate,
      riderId: rider.id,
      riderName: rider.name,
      status: existing?.status || 'PRESENT',
      markedAt: existing?.markedAt || new Date().toISOString(),
      bagNumber,
      assignedParcelsCount: existing?.assignedParcelsCount || 0,
    };

    setAttendanceMap((prev) => ({ ...prev, [rider.id]: updated }));
    pendingBagWritesRef.current[rider.id] = updated;

    if (bagDebounceTimersRef.current[rider.id]) {
      window.clearTimeout(bagDebounceTimersRef.current[rider.id]);
    }
    bagDebounceTimersRef.current[rider.id] = window.setTimeout(async () => {
      const latest = pendingBagWritesRef.current[rider.id];
      delete bagDebounceTimersRef.current[rider.id];
      delete pendingBagWritesRef.current[rider.id];
      if (latest) {
        await saveRiderAttendance(hubId, latest);
      }
    }, 700);
  };

  const handleBagBlur = async (riderId: string) => {
    if (bagDebounceTimersRef.current[riderId]) {
      window.clearTimeout(bagDebounceTimersRef.current[riderId]);
      delete bagDebounceTimersRef.current[riderId];
    }
    const latest = pendingBagWritesRef.current[riderId];
    if (latest) {
      delete pendingBagWritesRef.current[riderId];
      await saveRiderAttendance(hubId, latest);
    }
  };

  const handleCloseSafe = async () => {
    await flushPendingBagWrites();
    onClose();
  };

  const handleExportMonthlyPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageWidth, 26, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(15);
      doc.setFont('helvetica', 'bold');
      doc.text('MONTHLY RIDER ATTENDANCE REPORT', 14, 12);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(`Month: ${selectedMonth}   |   Total Riders: ${monthlySummaryRows.length}`, 14, 19);

      const totals = monthlySummaryRows.reduce(
        (acc, r) => ({
          present: acc.present + r.present,
          halfDay: acc.halfDay + r.halfDay,
          absent: acc.absent + r.absent,
          totalDays: acc.totalDays + r.totalDays,
        }),
        { present: 0, halfDay: 0, absent: 0, totalDays: 0 }
      );

      autoTable(doc, {
        startY: 32,
        head: [['#', 'Rider Name', 'Phone', 'Present', 'Half-Day', 'Absent', 'Working Days']],
        body: [
          ...monthlySummaryRows.map((r, idx) => [
            String(idx + 1),
            r.riderName,
            r.phone || '-',
            String(r.present),
            String(r.halfDay),
            String(r.absent),
            String(r.totalDays),
          ]),
          [
            '',
            'TOTAL',
            '',
            String(totals.present),
            String(totals.halfDay),
            String(totals.absent),
            String(totals.totalDays),
          ],
        ],
        theme: 'grid',
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
        styles: { fontSize: 8.5, cellPadding: 2.5 },
        columnStyles: {
          0: { halign: 'center', cellWidth: 10 },
          3: { halign: 'center' },
          4: { halign: 'center' },
          5: { halign: 'center' },
          6: { halign: 'center', fontStyle: 'bold' },
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.row.index === monthlySummaryRows.length) {
            data.cell.styles.fillColor = [226, 232, 240];
            data.cell.styles.fontStyle = 'bold';
          }
        },
      });

      const dataUri = doc.output('datauristring');
      const base64Pdf = dataUri.split(',')[1];
      await exportFileNativelyOrWeb({
        filename: `Rider_Attendance_${selectedMonth}.pdf`,
        content: base64Pdf,
        mimeType: 'application/pdf',
        encoding: 'base64',
        title: `Monthly Attendance (${selectedMonth})`,
        text: `Rider Attendance Summary for ${selectedMonth}`,
      });
    } catch (err) {
      console.error('Monthly attendance PDF export failed:', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const filteredRiders = activeRiders.filter(
    (r) =>
      r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (r.phone && r.phone.includes(searchQuery))
  );

  const presentCount = Object.values(attendanceMap).filter((a) => a.status === 'PRESENT').length;
  const halfDayCount = Object.values(attendanceMap).filter((a) => a.status === 'HALF_DAY').length;
  const absentCount = Object.values(attendanceMap).filter((a) => a.status === 'ABSENT').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-xs animate-in fade-in">
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-blue-950 via-slate-900 to-indigo-950 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-blue-500/20 text-blue-300 border border-blue-400/30 shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold flex items-center gap-2 flex-wrap">
                <span>राइडर हाजिरी व बैग आवंटन</span>
                <span className="px-2 py-0.5 rounded-full bg-blue-500/30 text-blue-200 text-[10px] font-mono font-bold">
                  {viewMode === 'daily' ? 'दैनिक' : 'मासिक रिपोर्ट'}
                </span>
              </h3>
              <p className="text-[11px] text-slate-300 font-medium mt-0.5 truncate">
                सुबह की हाजिरी, बैग नंबर और पूरे महीने का हाजिरी सारांश (PDF सहित)
              </p>
            </div>
          </div>
          <button
            onClick={handleCloseSafe}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch + Date/Month Bar */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-200/80 p-1">
              <button
                type="button"
                onClick={async () => {
                  await flushPendingBagWrites();
                  setViewMode('daily');
                }}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'daily'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>दैनिक हाजिरी</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await flushPendingBagWrites();
                  setViewMode('monthly');
                }}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'monthly'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>मासिक सारांश</span>
              </button>
            </div>

            {viewMode === 'daily' ? (
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-500" />
                <input
                  type="date"
                  value={currentDate}
                  onChange={async (e) => {
                    await flushPendingBagWrites();
                    setCurrentDate(e.target.value);
                  }}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800 focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-500" />
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800 focus:outline-none"
                />
              </div>
            )}
          </div>

          {viewMode === 'daily' && (
            <div className="flex items-center gap-2 text-xs flex-wrap">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold">
                उपस्थित: {presentCount}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-bold">
                हाफ-डे: {halfDayCount}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-bold">
                अनुपस्थित: {absentCount}
              </span>
            </div>
          )}
        </div>

        {/* Search Input */}
        <div className="px-5 pt-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="राइडर का नाम या फोन नंबर खोजें..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        {/* Toast Save Notice */}
        {saveNotice && (
          <div className="mx-5 mt-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-semibold flex items-center gap-2 shadow-2xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveNotice}</span>
          </div>
        )}

        {/* Main Content: Daily List OR Monthly Summary Table */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {viewMode === 'daily' ? (
            filteredRiders.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <Users className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                <p className="text-sm font-semibold">कोई सक्रिय राइडर नहीं मिला।</p>
              </div>
            ) : (
              filteredRiders.map((rider) => {
                const rec = attendanceMap[rider.id];
                const status = rec?.status;

                return (
                  <div
                    key={rider.id}
                    className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-slate-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{rider.name}</span>
                        <span className="text-xs text-slate-500 font-mono">{rider.phone}</span>
                      </div>
                      {/* Bag assignment field (debounced save) */}
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <input
                          type="text"
                          placeholder="बैग/रनर नंबर (उदा. Bag-01)"
                          value={rec?.bagNumber || ''}
                          onChange={(e) => handleBagChange(rider, e.target.value)}
                          onBlur={() => handleBagBlur(rider.id)}
                          className="px-2 py-0.5 rounded-lg border border-slate-300 bg-white text-[11px] font-mono text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 w-36"
                        />
                      </div>
                    </div>

                    {/* Status Toggle Buttons */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rider, 'PRESENT')}
                        className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer ${
                          status === 'PRESENT'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-white border border-slate-300 text-slate-700 hover:bg-emerald-50'
                        }`}
                      >
                        ✓ उपस्थित
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rider, 'HALF_DAY')}
                        className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer ${
                          status === 'HALF_DAY'
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'bg-white border border-slate-300 text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        ½ हाफ-डे
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rider, 'ABSENT')}
                        className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer ${
                          status === 'ABSENT'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'bg-white border border-slate-300 text-slate-700 hover:bg-rose-50'
                        }`}
                      >
                        ✕ अनुपस्थित
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold">
                  <tr>
                    <th className="py-2.5 px-3 text-left">राइडर</th>
                    <th className="py-2.5 px-2 text-center text-emerald-700">उपस्थित</th>
                    <th className="py-2.5 px-2 text-center text-amber-700">हाफ-डे</th>
                    <th className="py-2.5 px-2 text-center text-rose-700">अनुपस्थित</th>
                    <th className="py-2.5 px-3 text-center text-indigo-700">कुल कार्य दिन</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {monthlySummaryRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        इस महीने का कोई हाजिरी रिकॉर्ड नहीं मिला।
                      </td>
                    </tr>
                  ) : (
                    monthlySummaryRows.map((row) => (
                      <tr key={row.riderId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{row.riderName}</div>
                          {row.phone && <div className="text-[10px] font-mono text-slate-500">{row.phone}</div>}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold text-emerald-700">
                          {row.present}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold text-amber-700">
                          {row.halfDay}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold text-rose-700">
                          {row.absent}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-extrabold text-indigo-700">
                          {row.totalDays} दिन
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500 font-medium">
            कुल राइडर्स: <strong>{activeRiders.length}</strong>
          </span>
          <div className="flex items-center gap-2">
            {viewMode === 'monthly' && (
              <button
                type="button"
                onClick={handleExportMonthlyPdf}
                disabled={isExportingPdf}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingPdf ? 'PDF बन रही है...' : 'मासिक PDF डाउनलोड'}</span>
              </button>
            )}
            <button
              onClick={handleCloseSafe}
              className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs transition cursor-pointer"
            >
              पूर्ण (Done)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
