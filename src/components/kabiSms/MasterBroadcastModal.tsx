import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Globe, Loader2, Search, Send, Square, X } from 'lucide-react';
import {
  CrossHubBroadcastTarget,
  MASTER_ADMIN_NAME,
  MasterHubDirectoryEntry,
  broadcastToAllHubs,
  fetchAllHubsForMasterBroadcast,
} from '../../services/kabiChatService';
import { VerifiedBadge } from '../VerifiedBadge';

interface MasterBroadcastModalProps {
  open: boolean;
  onClose: () => void;
  onSentSummary: (summary: string) => void;
}

export const MasterBroadcastModal: React.FC<MasterBroadcastModalProps> = ({
  open,
  onClose,
  onSentSummary,
}) => {
  const [hubs, setHubs] = useState<MasterHubDirectoryEntry[]>([]);
  const [loadingHubs, setLoadingHubs] = useState(false);
  const [selectedHubIds, setSelectedHubIds] = useState<Record<string, boolean>>({});
  const [targetScope, setTargetScope] = useState<CrossHubBroadcastTarget>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; detail: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setProgress(null);
    setLoadingHubs(true);
    void fetchAllHubsForMasterBroadcast()
      .then((list) => {
        setHubs(list);
        const initial: Record<string, boolean> = {};
        list.forEach((h) => {
          initial[h.hubId] = true;
        });
        setSelectedHubIds(initial);
      })
      .catch(() => {
        setErrorMsg('हब सूची लोड करने में समस्या आई। कृपया इंटरनेट जांचें।');
      })
      .finally(() => setLoadingHubs(false));
  }, [open]);

  const filteredHubs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return hubs;
    return hubs.filter(
      (h) =>
        h.hubName.toLowerCase().includes(q) ||
        (h.email || '').toLowerCase().includes(q) ||
        h.hubId.toLowerCase().includes(q)
    );
  }, [hubs, searchQuery]);

  const chosenHubs = useMemo(
    () => hubs.filter((h) => selectedHubIds[h.hubId]),
    [hubs, selectedHubIds]
  );

  const toggleAllVisible = () => {
    const allSelected =
      filteredHubs.length > 0 && filteredHubs.every((h) => selectedHubIds[h.hubId]);
    setSelectedHubIds((prev) => {
      const next = { ...prev };
      filteredHubs.forEach((h) => {
        next[h.hubId] = !allSelected;
      });
      return next;
    });
  };

  const handleSend = async () => {
    if (isSending) return;
    const text = messageText.trim();
    if (!text) {
      setErrorMsg('कृपया भेजने वाला SMS मैसेज लिखें।');
      return;
    }
    if (chosenHubs.length === 0) {
      setErrorMsg('कृपया कम से कम 1 हब चुनें।');
      return;
    }
    setErrorMsg(null);
    setIsSending(true);
    setProgress({ done: 0, total: chosenHubs.length, detail: 'शुरू किया जा रहा है...' });
    try {
      const res = await broadcastToAllHubs({
        targetScope,
        hubs: chosenHubs,
        text,
        onProgress: (done, total, detail) => setProgress({ done, total, detail }),
      });
      const summary = `${res.hubsProcessed} हब • ${res.adminsSent} Admin और ${res.ridersSent} Riders को SMS भेजा गया!`;
      setMessageText('');
      onSentSummary(summary);
      onClose();
    } catch {
      setErrorMsg('सभी हब SMS भेजने में त्रुटि आई। पुनः प्रयास करें।');
    } finally {
      setIsSending(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[230] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3"
      onClick={() => !isSending && onClose()}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#008069] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold truncate">
                सभी हब मास्टर SMS ब्रॉडकास्ट
              </h3>
              <p className="text-[11px] text-emerald-100 flex items-center gap-1 truncate">
                <span>भेजने वाला: {MASTER_ADMIN_NAME}</span>
                <VerifiedBadge size={13} showTooltip={false} />
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="w-8 h-8 rounded-full hover:bg-white/20 flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {/* Audience Selector */}
          <div className="space-y-1.5">
            <div className="text-xs font-extrabold text-slate-700">किसको भेजना है?</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'all', label: 'Admin + Rider' },
                  { id: 'admins', label: 'सिर्फ़ Admin' },
                  { id: 'riders', label: 'सिर्फ़ Rider' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => setTargetScope(opt.id)}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    targetScope === opt.id
                      ? 'bg-emerald-50 border-[#008069] text-[#075E54]'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Hub Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-700">
                हब चुनें ({chosenHubs.length}/{hubs.length})
              </span>
              <button
                type="button"
                disabled={isSending || filteredHubs.length === 0}
                onClick={toggleAllVisible}
                className="text-[11px] font-bold text-[#008069] hover:underline cursor-pointer disabled:opacity-40"
              >
                {filteredHubs.length > 0 && filteredHubs.every((h) => selectedHubIds[h.hubId])
                  ? 'सभी हटाएं'
                  : 'सभी चुनें'}
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="हब नाम या ईमेल से खोजें..."
                disabled={isSending}
                className="w-full h-9 pl-8 pr-3 rounded-xl bg-slate-100 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-[#008069]/40"
              />
            </div>

            <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {loadingHubs ? (
                <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#008069]" />
                  <span>सभी हब लोड हो रहे हैं...</span>
                </div>
              ) : filteredHubs.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  कोई हब नहीं मिला।
                </div>
              ) : (
                filteredHubs.map((hub) => {
                  const checked = Boolean(selectedHubIds[hub.hubId]);
                  return (
                    <button
                      key={hub.hubId}
                      type="button"
                      disabled={isSending}
                      onClick={() =>
                        setSelectedHubIds((prev) => ({
                          ...prev,
                          [hub.hubId]: !prev[hub.hubId],
                        }))
                      }
                      className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-[#008069] shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {hub.hubName}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {hub.email || hub.hubId.slice(0, 12)}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Message Text */}
          <div className="space-y-1.5">
            <label className="text-xs font-extrabold text-slate-700 block">
              मैसेज लिखें
            </label>
            <textarea
              rows={3}
              value={messageText}
              disabled={isSending}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="सभी हब और राइडर्स के लिए महत्वपूर्ण सूचना लिखें..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#008069]/50 resize-none"
            />
          </div>

          {/* Progress */}
          {progress && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-900">
                <span className="truncate">{progress.detail}</span>
                <span className="tabular-nums shrink-0">
                  {progress.done}/{progress.total}
                </span>
              </div>
              <div className="w-full h-1.5 bg-emerald-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#008069] transition-all duration-200"
                  style={{
                    width: `${
                      progress.total > 0
                        ? Math.round((progress.done / progress.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer disabled:opacity-40"
          >
            रद्द करें
          </button>
          <button
            type="button"
            disabled={isSending || chosenHubs.length === 0 || !messageText.trim()}
            onClick={handleSend}
            className="px-4 py-2 rounded-xl bg-[#008069] hover:bg-[#016a57] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>
              {isSending
                ? 'भेजा जा रहा है...'
                : `${chosenHubs.length} हब में भेजें`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
