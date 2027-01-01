import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  RiderLiveLocation,
  formatLastLocationTime,
  getBatteryVisualTone,
  isLocationFreshLive,
  subscribeToHubRiderLocations,
} from '../services/riderLocationService';

interface RiderLiveMapModalProps {
  open: boolean;
  hubId: string;
  hubName: string;
  onClose: () => void;
  onMessageRider?: (phone?: string, participantId?: string) => void;
}

const DEFAULT_INDIA_CENTER = { lat: 22.7009, lng: 85.9328 }; // Seraikela / Jharkhand center fallback

interface FitControllerProps {
  locations: RiderLiveLocation[];
  selectedId: string | null;
  fitNonce: number;
}

const MapCameraController: React.FC<FitControllerProps> = ({
  locations,
  selectedId,
  fitNonce,
}) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const initialFitDoneRef = useRef(false);

  // Smooth pan to selected rider
  useEffect(() => {
    if (!map || !selectedId) return;
    const target = locations.find((l) => l.participantId === selectedId);
    if (!target) return;
    map.panTo({ lat: target.lat, lng: target.lng });
    const currentZoom = map.getZoom() || 10;
    if (currentZoom < 15) {
      map.setZoom(15);
    }
  }, [map, selectedId, locations]);

  // Fit all riders initially or when "Fit All" button clicked
  useEffect(() => {
    if (!map || !coreLib || locations.length === 0) return;
    if (fitNonce === 0 && initialFitDoneRef.current) return;
    initialFitDoneRef.current = true;

    if (locations.length === 1) {
      map.panTo({ lat: locations[0].lat, lng: locations[0].lng });
      map.setZoom(15);
      return;
    }

    const bounds = new coreLib.LatLngBounds();
    locations.forEach((l) => bounds.extend({ lat: l.lat, lng: l.lng }));
    map.fitBounds(bounds, { top: 64, right: 40, bottom: 64, left: 40 });
  }, [map, coreLib, locations.length, fitNonce]);

  return null;
};

function renderBatteryIcon(level?: number | null, isCharging?: boolean | null) {
  if (isCharging) return <BatteryCharging className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
  if (typeof level !== 'number') return <BatteryMedium className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  if (level <= 20) return <BatteryLow className="w-3.5 h-3.5 text-rose-600 shrink-0" />;
  if (level <= 50) return <BatteryMedium className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
  return <BatteryFull className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
}

export const RiderLiveMapModal: React.FC<RiderLiveMapModalProps> = ({
  open,
  hubId,
  hubName,
  onClose,
  onMessageRider,
}) => {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [locations, setLocations] = useState<RiderLiveLocation[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'live' | 'low_battery'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [fitNonce, setFitNonce] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [quotaError, setQuotaError] = useState(false);

  // Real-time Firestore listener
  useEffect(() => {
    if (!open || !hubId) return;
    return subscribeToHubRiderLocations(hubId, setLocations);
  }, [open, hubId]);

  // Refresh "2 min ago" labels cleanly
  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 20_000);
    return () => window.clearInterval(t);
  }, [open]);

  // Listen for Maps quota event
  useEffect(() => {
    const onQuota = () => setQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const filteredLocations = useMemo(() => {
    return locations.filter((loc) => {
      if (filterMode === 'live') return isLocationFreshLive(loc, nowTick);
      if (filterMode === 'low_battery') {
        return typeof loc.batteryLevel === 'number' && loc.batteryLevel <= 25;
      }
      return true;
    });
  }, [locations, filterMode, nowTick]);

  const liveCount = useMemo(
    () => locations.filter((l) => isLocationFreshLive(l, nowTick)).length,
    [locations, nowTick]
  );

  const lowBatteryCount = useMemo(
    () => locations.filter((l) => typeof l.batteryLevel === 'number' && l.batteryLevel <= 25).length,
    [locations]
  );

  const selectedLoc = useMemo(
    () => filteredLocations.find((l) => l.participantId === selectedId) || null,
    [filteredLocations, selectedId]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[130] bg-slate-950/90 flex flex-col h-[100dvh] w-full overflow-hidden">
      {/* Top Header */}
      <header
        className="bg-slate-900 border-b border-slate-800 px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 shrink-0"
        style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top, 0.625rem))' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              लाइव राइडर लोकेशन & बैटरी %
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              {hubName} · {liveCount} अभी लाइव / कुल {locations.length} शेयरिंग
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setMapTypeId((t) => (t === 'roadmap' ? 'hybrid' : 'roadmap'))}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            title="मैप / सैटेलाइट बदलें"
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{mapTypeId === 'roadmap' ? 'सैटेलाइट' : 'मैप'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setFitNonce((n) => n + 1);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            title="सभी राइडर्स मैप पर देखें"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">सब देखें</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-800 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition"
            aria-label="बंद करें"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Filter Bar */}
      <div className="bg-slate-900/95 border-b border-slate-800 px-3 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
        {(
          [
            { id: 'all', label: `सभी (${locations.length})` },
            { id: 'live', label: `अभी लाइव (${liveCount})` },
            { id: 'low_battery', label: `कम बैटरी (${lowBatteryCount})` },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilterMode(f.id)}
            className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
              filterMode === f.id
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {f.label}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-slate-400 hidden sm:inline shrink-0 flex items-center gap-1">
          <RefreshCw className="w-3 h-3 inline mr-1" />
          राइडर इंटरनेट चालू होते ही ऑटो अपडेट होता है
        </span>
      </div>

      {/* Main Content: Map + Rider List */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden bg-slate-950">
        {/* Google Map Panel */}
        <div className="flex-1 relative min-h-[52vh] md:min-h-0 h-full w-full">
          {!apiKey || quotaError ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-900 text-slate-200 gap-3">
              <MapPin className="w-10 h-10 text-amber-400" />
              <div className="text-sm font-bold">
                {quotaError
                  ? 'Google Maps कोटा सीमा पूरी हो गई है — नीचे सूची में सभी राइडर्स की लाइव स्थिति और बैटरी % देखें।'
                  : 'Google Maps अभी तैयार नहीं हुआ है — कृपया नया बिल्ड डाउनलोड करें।'}
              </div>
              <p className="text-xs text-slate-400 max-w-sm">
                नीचे किसी भी राइडर के नाम पर क्लिक करके उसका सटीक स्थान सीधे Google Maps ऐप में खोला जा सकता है।
              </p>
            </div>
          ) : (
            <APIProvider apiKey={apiKey} language="hi" region="IN">
              <div className="w-full h-full">
                <GoogleMap
                  defaultCenter={
                    filteredLocations[0]
                      ? { lat: filteredLocations[0].lat, lng: filteredLocations[0].lng }
                      : DEFAULT_INDIA_CENTER
                  }
                  defaultZoom={filteredLocations.length > 0 ? 12 : 8}
                  mapId="DEMO_MAP_ID"
                  mapTypeId={mapTypeId}
                  gestureHandling="greedy"
                  disableDefaultUI={false}
                  streetViewControl={false}
                  mapTypeControl={false}
                  fullscreenControl={false}
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  className="w-full h-full"
                >
                  <MapCameraController
                    locations={filteredLocations}
                    selectedId={selectedId}
                    fitNonce={fitNonce}
                  />

                  {filteredLocations.map((loc) => {
                    const isLive = isLocationFreshLive(loc, nowTick);
                    const batTone = getBatteryVisualTone(loc.batteryLevel);
                    const shortName = (loc.riderName || 'राइडर').split(' ')[0];
                    return (
                      <AdvancedMarker
                        key={loc.participantId}
                        position={{ lat: loc.lat, lng: loc.lng }}
                        onClick={() => setSelectedId(loc.participantId)}
                        zIndex={selectedId === loc.participantId ? 50 : isLive ? 20 : 5}
                      >
                        <div className="flex flex-col items-center select-none cursor-pointer -translate-y-1">
                          <div
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow-lg border flex items-center gap-1 whitespace-nowrap ${
                              isLive
                                ? 'bg-slate-900 text-white border-emerald-400'
                                : 'bg-white text-slate-800 border-slate-400'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isLive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
                              }`}
                            />
                            <span>{shortName}</span>
                            {typeof loc.batteryLevel === 'number' && (
                              <span
                                className="font-black tabular-nums"
                                style={{ color: isLive ? '#86efac' : batTone.pinColor }}
                              >
                                {loc.isCharging ? '⚡' : ''}
                                {loc.batteryLevel}%
                              </span>
                            )}
                          </div>
                          <div
                            className="w-4 h-4 rounded-full border-2 border-white shadow-md -mt-0.5"
                            style={{ backgroundColor: isLive ? '#059669' : '#64748b' }}
                          />
                        </div>
                      </AdvancedMarker>
                    );
                  })}

                  {selectedLoc && (
                    <InfoWindow
                      position={{ lat: selectedLoc.lat, lng: selectedLoc.lng }}
                      onCloseClick={() => setSelectedId(null)}
                      pixelOffset={[0, -34]}
                    >
                      <div className="text-slate-900 min-w-[200px] p-1 space-y-2 font-sans">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-extrabold leading-tight">
                              {selectedLoc.riderName}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {formatLastLocationTime(selectedLoc.updatedAt)}
                              {selectedLoc.sharingEnabled ? '' : ' · शेयरिंग बंद'}
                            </div>
                          </div>
                          {typeof selectedLoc.batteryLevel === 'number' && (
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] font-black border ${
                                getBatteryVisualTone(selectedLoc.batteryLevel).bg
                              } ${getBatteryVisualTone(selectedLoc.batteryLevel).text} ${
                                getBatteryVisualTone(selectedLoc.batteryLevel).border
                              }`}
                            >
                              {selectedLoc.isCharging ? '⚡' : ''}
                              {selectedLoc.batteryLevel}%
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 flex items-center gap-3">
                          {typeof selectedLoc.speedKmh === 'number' && (
                            <span>स्पीड: <strong>{selectedLoc.speedKmh} km/h</strong></span>
                          )}
                          {typeof selectedLoc.accuracy === 'number' && (
                            <span>सटीकता: <strong>±{selectedLoc.accuracy}m</strong></span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <a
                            href={`https://www.google.com/maps?q=${selectedLoc.lat},${selectedLoc.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 no-underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Maps</span>
                          </a>
                          {selectedLoc.phone && (
                            <a
                              href={`tel:${selectedLoc.phone}`}
                              className="py-1.5 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 no-underline"
                            >
                              <Phone className="w-3 h-3" />
                              <span>कॉल</span>
                            </a>
                          )}
                          {onMessageRider && (
                            <button
                              type="button"
                              onClick={() => onMessageRider(selectedLoc.phone, selectedLoc.participantId)}
                              className="py-1.5 px-2 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>SMS</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              </div>
            </APIProvider>
          )}
        </div>

        {/* Side / Bottom Rider List */}
        <aside className="w-full md:w-[320px] max-h-[38vh] md:max-h-none border-t md:border-t-0 md:border-l border-slate-800 bg-slate-900 overflow-y-auto shrink-0">
          {filteredLocations.length === 0 ? (
            <div className="p-6 text-center space-y-2 text-slate-400">
              <MapPin className="w-8 h-8 mx-auto text-slate-600" />
              <div className="text-xs font-bold text-slate-200">
                अभी किसी राइडर की लाइव लोकेशन नहीं मिली
              </div>
              <p className="text-[11px] leading-relaxed">
                राइडर ऐप में ऊपर <strong className="text-emerald-300">“लाइव लोकेशन शेयर ON”</strong> बटन दबाते ही और इंटरनेट चालू रहते ही उसका नाम, मैप पिन और बैटरी % यहाँ तुरंत दिखने लगेगा।
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800">
              {filteredLocations.map((loc) => {
                const isLive = isLocationFreshLive(loc, nowTick);
                const selected = selectedId === loc.participantId;
                const batTone = getBatteryVisualTone(loc.batteryLevel);
                return (
                  <button
                    key={loc.participantId}
                    type="button"
                    onClick={() => setSelectedId(loc.participantId)}
                    className={`w-full px-3.5 py-3 text-left flex items-center gap-3 transition cursor-pointer ${
                      selected ? 'bg-emerald-950/70' : 'hover:bg-slate-800/80'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-xs text-white shrink-0 relative ${
                        isLive ? 'bg-emerald-600' : 'bg-slate-700'
                      }`}
                    >
                      {(loc.riderName || 'R').slice(0, 2).toUpperCase()}
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-900 ${
                          isLive ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white truncate">
                          {loc.riderName}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-black border shrink-0 tabular-nums ${batTone.bg} ${batTone.text} ${batTone.border}`}
                        >
                          {renderBatteryIcon(loc.batteryLevel, loc.isCharging)}
                          {typeof loc.batteryLevel === 'number' ? `${loc.batteryLevel}%` : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-slate-400">
                        <span className={isLive ? 'text-emerald-400 font-semibold' : ''}>
                          {formatLastLocationTime(loc.updatedAt)}
                          {!loc.sharingEnabled ? ' (बंद)' : ''}
                        </span>
                        <a
                          href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-sky-400 hover:text-sky-300 font-bold inline-flex items-center gap-0.5 no-underline shrink-0"
                        >
                          <span>खोलें</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
