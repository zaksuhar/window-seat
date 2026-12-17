import React, { useMemo, useState } from 'react';
import {
  X,
  ArrowUpRight,
  ArrowLeftRight,
  Share2,
  Armchair,
  Play,
  Pause,
  RotateCcw,
  Camera,
  Sun,
  Bell,
  Download,
  Check,
  Loader2,
  AlertCircle,
  Plane,
  Trash2,
  RefreshCw,
  Moon,
  Sunset,
  Cloud,
  CloudRain,
  Sparkles,
  Search,
} from 'lucide-react';
import type {
  FlightRecord,
  LightingOverride,
  ScenicPOI,
  WeatherOverride,
} from '../types/flight';
import { getPoiThumbnailUrl } from '../data/poiImages';
import { estimateFlightAltitude } from '../utils/altitude';
import {
  formatWhenToLook,
  getFlightCompactTitle,
  getFlightSubtitle,
  getRealRegistration,
  hasRealFlightNumber,
} from '../utils/flightDisplay';
import { getPoiGoogleSearchUrl } from '../utils/poiSearch';
import {
  computeRouteSunGlare,
  getGroundViewConfidence,
  summarizeFlightWeather,
  type PoiVisibilityEvaluation,
  type RouteWeatherReport,
} from '../utils/visibility';
import type { AuroraForecast } from '../utils/liveTelemetry';
import { AirlineEmblem } from './AirlineEmblem';
import { PoiCategoryIcon } from './PoiCategoryIcon';
import { PoiThumbnail } from './PoiThumbnail';

export type DockDetent = 'pill' | 'half' | 'full';

interface FlightDetailSheetProps {
  flight: FlightRecord;
  dockDetent: DockDetent;
  flightProgressPct: number;
  isSimulating: boolean;
  followPlane: boolean;
  selectedPoiId: string | null;
  routeWeather: RouteWeatherReport;
  lightingOverride: LightingOverride;
  weatherOverride: WeatherOverride;
  sunPreference: 'shade' | 'sun';
  auroraForecast: AuroraForecast;
  poiVisibilityById: Record<string, PoiVisibilityEvaluation>;
  onChangeLightingOverride: (mode: LightingOverride) => void;
  onChangeWeatherOverride: (mode: WeatherOverride) => void;
  onChangeSunPreference: (pref: 'shade' | 'sun') => void;
  onExpandToHalf: () => void;
  onExpandToFull: () => void;
  onChangeProgress: (pct: number) => void;
  onToggleSimulate: () => void;
  onRestartFlight: () => void;
  onToggleFollowPlane: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onOpenSeatPicker: () => void;
  onRefreshAI: () => Promise<void>;
  onReverseRoute: () => void;
  onCopyRouteLink: () => void;
  onDownloadOfflinePack: () => void;
  onTriggerPoiAlert: (poi: ScenicPOI) => void;
  onDeleteFlight: (flightId: string) => void;
  onClose: () => void;
  isOnline: boolean;
}

function getRatingBadgeStyle(score: number, isRecommended: boolean): string {
  if (isRecommended || score >= 8.0) {
    return 'bg-[#30D158] text-[#051B0B]';
  }
  if (score >= 6.5) {
    return 'bg-[#FF9F0A] text-[#1C1100]';
  }
  return 'bg-white/15 text-white';
}

export const FlightDetailSheet: React.FC<FlightDetailSheetProps> = ({
  flight,
  dockDetent,
  flightProgressPct,
  isSimulating,
  followPlane,
  selectedPoiId,
  routeWeather,
  lightingOverride,
  weatherOverride,
  sunPreference,
  auroraForecast,
  poiVisibilityById,
  onChangeLightingOverride,
  onChangeWeatherOverride,
  onChangeSunPreference,
  onExpandToHalf,
  onExpandToFull,
  onChangeProgress,
  onToggleSimulate,
  onRestartFlight,
  onToggleFollowPlane,
  onSelectPoi,
  onOpenSeatPicker,
  onRefreshAI,
  onReverseRoute,
  onCopyRouteLink,
  onDownloadOfflinePack,
  onTriggerPoiAlert,
  onDeleteFlight,
  onClose,
  isOnline,
}) => {
  const [subTab, setSubTab] = useState<'overview' | 'timeline'>('overview');
  const [poiFilter, setPoiFilter] = useState<'all' | 'mine' | 'LEFT' | 'RIGHT'>('all');
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [showConditionToggles, setShowConditionToggles] = useState(false);

  const seatConfirmed = !!flight.seat?.confirmedBeforeTakeoff;
  const userSide = flight.seat?.side ?? null;

  const leftRating = Number(flight.aiOverview.leftRating ?? 8.0);
  const rightRating = Number(flight.aiOverview.rightRating ?? 7.5);
  const sunGlare = useMemo(
    () => computeRouteSunGlare(flight, lightingOverride),
    [flight, lightingOverride]
  );
  const avgCloudPct = Math.round(
    (routeWeather.origin.cloudCoverPct +
      routeWeather.midpoint.cloudCoverPct +
      routeWeather.destination.cloudCoverPct) /
      3
  );
  const effectiveCloudPct =
    weatherOverride === 'clear'
      ? 10
      : weatherOverride === 'cloudy'
      ? 75
      : weatherOverride === 'rain'
      ? 85
      : avgCloudPct;
  const groundView = getGroundViewConfidence(effectiveCloudPct);
  const recommendedSide = sunGlare.isFullNight
    ? flight.aiOverview.recommendedSide
    : sunPreference === 'sun'
    ? sunGlare.sunSide
    : sunGlare.shadeSide;
  const recommendedRating = recommendedSide === 'LEFT' ? leftRating : rightRating;

  const sideLetter = seatConfirmed
    ? flight.seat!.side === 'LEFT'
      ? 'L'
      : 'R'
    : recommendedSide === 'LEFT'
    ? 'L'
    : 'R';
  const sideSubLabel = seatConfirmed ? `Seat ${flight.seat!.code}` : 'Best side';
  const interestCount = flight.pois.length;

  const leftPois = flight.pois.filter((p) => p.side === 'LEFT' || p.side === 'BOTH');
  const rightPois = flight.pois.filter((p) => p.side === 'RIGHT' || p.side === 'BOTH');

  const filteredPois = flight.pois.filter((p) => {
    if (poiFilter === 'mine' && userSide) {
      return p.side === userSide || p.side === 'BOTH';
    }
    if (poiFilter === 'LEFT') return p.side === 'LEFT' || p.side === 'BOTH';
    if (poiFilter === 'RIGHT') return p.side === 'RIGHT' || p.side === 'BOTH';
    return true;
  });

  const elapsedMin = Math.round((flightProgressPct / 100) * flight.durationMinutes);
  const remainingMin = Math.max(0, flight.durationMinutes - elapsedMin);
  const remH = Math.floor(remainingMin / 60);
  const remM = remainingMin % 60;

  const altEstimate = estimateFlightAltitude(flight, flightProgressPct);
  const flightConditions = summarizeFlightWeather(
    flight,
    routeWeather,
    flightProgressPct,
    lightingOverride,
    weatherOverride
  );
  const phaseBadgeClass =
    altEstimate.phase === 'Climb'
      ? 'bg-[#0A84FF]/18 text-[#38BDF8] border-[#0A84FF]/30'
      : altEstimate.phase === 'Descent'
      ? 'bg-[#FF9F0A]/18 text-[#FF9F0A] border-[#FF9F0A]/30'
      : 'bg-[#30D158]/18 text-[#30D158] border-[#30D158]/30';
  const lightingBadgeClass =
    flightConditions.lighting === 'night'
      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30'
      : flightConditions.lighting === 'twilight'
      ? 'bg-[#FF9F0A]/20 text-[#FF9F0A] border-[#FF9F0A]/30'
      : 'bg-sky-500/18 text-sky-300 border-sky-400/30';

  const nextPoi =
    flight.pois.find((p) => p.progressPct >= flightProgressPct) ?? flight.pois[0];

  const handleRefresh = async () => {
    setRefreshError(null);
    setRefreshLoading(true);
    try {
      await onRefreshAI();
    } catch (err: unknown) {
      setRefreshError(err instanceof Error ? err.message : 'Could not refresh overview.');
    } finally {
      setRefreshLoading(false);
    }
  };

  // DOCK STATE 1: Small Pill
  if (dockDetent === 'pill') {
    return (
      <div
        onClick={onExpandToHalf}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpandToHalf();
          }
        }}
        className="h-full px-4 flex items-center justify-between gap-3 cursor-pointer select-none"
      >
        <div className="flex items-center gap-3 min-w-0">
          <AirlineEmblem
            airlineCode={flight.airlineCode}
            brandColor={flight.brandColor}
            size="md"
          />
          <div className="min-w-0">
            <div className="text-[16px] font-bold text-white tracking-tight leading-tight truncate">
              {getFlightCompactTitle(flight)}
            </div>
            <div className="text-[12px] font-medium text-white/55 tracking-wide mt-0.5 truncate">
              {hasRealFlightNumber(flight)
                ? `${flight.origin.iata}  ${flight.destination.iata}`
                : `${flight.origin.city} to ${flight.destination.city}`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3.5 shrink-0">
          {/* Best Side / User Seat Side */}
          <div className="text-right">
            <div className="text-[16px] font-bold text-white tabular-nums leading-none">
              {sideLetter}
            </div>
            <div className="text-[10px] font-medium text-white/60 mt-1 leading-none">
              {sideSubLabel}
            </div>
          </div>

          {/* Interests Count */}
          <div className="text-right">
            <div className="text-[16px] font-bold text-white tabular-nums leading-none">
              {interestCount}
            </div>
            <div className="text-[10px] font-medium text-white/60 mt-1 leading-none">
              {interestCount === 1 ? 'Interest' : 'Interests'}
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close flight"
            className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* Flight Deck / Flighty Liquid Glass Top Header */}
      <div className="px-5 pt-1 lg:pt-4 pb-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AirlineEmblem
              airlineCode={flight.airlineCode}
              brandColor={flight.brandColor}
              size="lg"
            />
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold text-white tracking-tight leading-tight truncate">
                {getFlightCompactTitle(flight)}
              </h1>
              <p className="text-[12px] text-white/55 truncate mt-0.5">
                {getFlightSubtitle(flight)}
              </p>
            </div>
          </div>

          {/* R/L Best Side (or User Seat Side) & X Interests + Close Button */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenSeatPicker}
              className="text-right group"
            >
              <div className="text-[20px] font-bold text-white tabular-nums leading-none">
                {sideLetter}
              </div>
              <div className="text-[10.5px] font-medium text-white/60 group-hover:text-white mt-1 leading-none">
                {sideSubLabel}
              </div>
            </button>

            <div className="text-right">
              <div className="text-[20px] font-bold text-white tabular-nums leading-none">
                {interestCount}
              </div>
              <div className="text-[10.5px] font-medium text-white/60 mt-1 leading-none">
                {interestCount === 1 ? 'Interest' : 'Interests'}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close flight"
              className="hidden lg:flex min-w-[38px] min-h-[38px] rounded-full bg-white/[0.1] hover:bg-white/[0.16] active:scale-95 items-center justify-center text-white transition"
            >
              <X className="w-[17px] h-[17px]" />
            </button>
          </div>
        </div>

        {/* Big Bold Airport Pair Row (HNL <-> LAS matching IMG_6323) */}
        <div className="mt-3.5 flex items-end justify-between gap-2">
          <div>
            <div className="text-[26px] font-bold text-white tracking-tight leading-none">
              {flight.origin.iata}
            </div>
            <div className="text-[13px] text-white/60 mt-1">{flight.origin.city}</div>
          </div>

          <div className="text-center pb-1 flex flex-col items-center">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-medium text-white/75 tabular-nums">
                {remH > 0 ? `${remH}h ` : ''}{remM}m left
              </span>
              <button
                type="button"
                onClick={onReverseRoute}
                aria-label="Check return flight"
                title={`Check return flight (${flight.destination.iata} → ${flight.origin.iata})`}
                className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/75 hover:text-white transition"
              >
                <ArrowLeftRight className="w-3 h-3" />
              </button>
            </div>
            <div className="text-[11px] text-white/45 font-mono-tabular mt-0.5">
              {flight.departureLocalLabel} → {flight.arrivalLocalLabel}
            </div>
          </div>

          <div className="text-right">
            <div className="text-[26px] font-bold text-white tracking-tight leading-none">
              {flight.destination.iata}
            </div>
            <div className="text-[13px] text-white/60 mt-1">{flight.destination.city}</div>
          </div>
        </div>
      </div>

      {/* Scrollable Liquid Glass Body (Half & Full) */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden sheet-scroll px-4 pb-5 space-y-3">
        <>
          {/* Playback & Zoom-on-Plane Liquid Glass Card */}
            <div className="ios-glass-card rounded-[22px] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleSimulate}
                  aria-label={isSimulating ? 'Pause flight playback' : 'Play flight and zoom on plane'}
                  className="min-w-[44px] min-h-[44px] rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 text-white flex items-center justify-center transition shrink-0"
                >
                  {isSimulating ? (
                    <Pause className="w-[18px] h-[18px]" />
                  ) : (
                    <Play className="w-[18px] h-[18px] ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onRestartFlight}
                  aria-label="Restart flight from t = 0"
                  title="Restart flight (t = 0)"
                  className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 text-white/85 flex items-center justify-center transition shrink-0"
                >
                  <RotateCcw className="w-[16px] h-[16px]" />
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step="any"
                  value={flightProgressPct}
                  onChange={(e) => onChangeProgress(Number(e.target.value))}
                  className="flex-1 min-w-0 w-full accent-white cursor-pointer"
                  aria-label="Flight path progress"
                />

                <button
                  type="button"
                  onClick={onToggleFollowPlane}
                  aria-label={followPlane ? 'Stop zooming on plane' : 'Zoom in on plane'}
                  title={followPlane ? 'Following plane' : 'Zoom in on plane'}
                  className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition shrink-0 active:scale-95 ${
                    followPlane
                      ? 'bg-[#0A84FF] text-white'
                      : 'bg-white/[0.1] hover:bg-white/[0.18] text-white'
                  }`}
                >
                  <Plane className="w-[18px] h-[18px]" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-white/60 font-mono-tabular px-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`px-2 py-0.5 rounded-full border font-sans text-[10px] font-semibold shrink-0 ${phaseBadgeClass}`}>
                    {altEstimate.phase}
                  </span>
                  <span className="text-white font-semibold tabular-nums">{altEstimate.formattedFt}</span>
                </div>
                <span className="truncate">
                  +{elapsedMin}m · {flight.distanceMiles.toLocaleString()} mi
                </span>
              </div>

              {/* Lighting & Weather Visibility Readout + Compact Preview Toggles */}
              <div className="pt-2 border-t border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${lightingBadgeClass}`}
                    >
                      {flightConditions.lighting === 'night' ? (
                        <Moon className="w-3 h-3" />
                      ) : flightConditions.lighting === 'twilight' ? (
                        <Sunset className="w-3 h-3" />
                      ) : (
                        <Sun className="w-3 h-3" />
                      )}
                      {flightConditions.lightingLabel}
                    </span>
                    <span className="text-[11px] text-white/75 truncate">
                      {flightConditions.summary}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowConditionToggles((v) => !v)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition shrink-0 ${
                      showConditionToggles || lightingOverride !== 'auto' || weatherOverride !== 'auto'
                        ? 'bg-white/[0.14] text-white border-white/25'
                        : 'bg-white/[0.06] text-white/65 border-white/10 hover:text-white'
                    }`}
                  >
                    {lightingOverride !== 'auto' || weatherOverride !== 'auto'
                      ? 'Preview On'
                      : 'Simulate Sky'}
                  </button>
                </div>

                {showConditionToggles && (
                  <div className="space-y-1.5 pt-1 px-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-semibold text-white/45 w-9 shrink-0">
                        Light
                      </span>
                      <div className="flex-1 grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'auto', label: 'Auto' },
                            { id: 'daylight', label: 'Day' },
                            { id: 'twilight', label: 'Dusk' },
                            { id: 'night', label: 'Night' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onChangeLightingOverride(opt.id)}
                            className={`h-7 rounded-full text-[10px] font-semibold transition ${
                              lightingOverride === opt.id
                                ? 'bg-white text-black'
                                : 'bg-white/[0.06] text-white/65 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-semibold text-white/45 w-9 shrink-0">
                        Sky
                      </span>
                      <div className="flex-1 grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'auto', label: 'Auto' },
                            { id: 'clear', label: 'Clear' },
                            { id: 'cloudy', label: 'Clouds' },
                            { id: 'rain', label: 'Rain' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onChangeWeatherOverride(opt.id)}
                            className={`h-7 rounded-full text-[10px] font-semibold transition ${
                              weatherOverride === opt.id
                                ? 'bg-white text-black'
                                : 'bg-white/[0.06] text-white/65 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 2-Card Action Row: Offline + Seat */}
            <div className="grid grid-cols-2 gap-3 min-w-0">
              <button
                type="button"
                onClick={onDownloadOfflinePack}
                className="text-left p-3.5 rounded-[22px] ios-glass-card hover:bg-white/[0.09] transition min-h-[76px]"
              >
                <div className="flex items-center justify-between">
                  {flight.offlinePackDownloaded ? (
                    <Check className="w-4 h-4 text-[#30D158]" />
                  ) : (
                    <Download className="w-4 h-4 text-white/80" />
                  )}
                  <span className="font-mono-tabular text-[11px] font-medium text-white/50">
                    {flight.bookingCode || flight.aircraftCode}
                  </span>
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {flight.offlinePackDownloaded ? 'Offline Ready' : 'Save Offline'}
                </div>
                <div className="text-[11px] text-white/55">
                  {flight.offlinePackDownloaded ? 'Route cached' : 'Download map'}
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenSeatPicker}
                className="text-left p-3.5 rounded-[22px] ios-glass-card hover:bg-white/[0.09] transition min-h-[76px]"
              >
                <div className="flex items-center justify-between">
                  <Armchair
                    className={`w-4 h-4 ${
                      seatConfirmed
                        ? flight.seat!.side === 'LEFT'
                          ? 'text-[#0A84FF]'
                          : 'text-[#FF9F0A]'
                        : 'text-white/55'
                    }`}
                  />
                  <span className="text-[11px] font-medium text-[#0A84FF]">Edit</span>
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {seatConfirmed ? `Seat ${flight.seat!.code}` : 'No Seat Set'}
                </div>
                <div className="text-[11px] text-white/55">
                  {seatConfirmed
                    ? `${flight.seat!.side === 'LEFT' ? 'Left' : 'Right'} Window`
                    : 'Tap to choose'}
                </div>
              </button>
            </div>

            {/* Apple iOS Segmented Control: Overview | POI Timeline */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-white/[0.06] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                className={`min-h-[40px] rounded-full text-xs font-semibold transition ${
                  subTab === 'overview'
                    ? 'bg-white/[0.16] text-white'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubTab('timeline');
                  onExpandToFull();
                }}
                className={`min-h-[40px] rounded-full text-xs font-semibold transition ${
                  subTab === 'timeline'
                    ? 'bg-white/[0.16] text-white'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                POI Timeline ({flight.pois.length})
              </button>
            </div>

            {subTab === 'overview' ? (
              <div className="space-y-3">
                {/* FlightSide-Style Glanceable Mini Info Boxes: Sun Glare, Solar Event, Aurora Kp */}
                <div className="grid grid-cols-3 gap-2.5 min-w-0">
                  <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                        Sun Glare
                      </span>
                      <Sun className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                    </div>
                    <div className="text-[11px] font-bold text-white font-mono-tabular leading-tight">
                      {sunGlare.isFullNight
                        ? 'Night · 0%'
                        : `L ${sunGlare.leftSunPct}% · R ${sunGlare.rightSunPct}%`}
                    </div>
                    {sunGlare.isFullNight ? (
                      <div className="text-[10px] text-white/50 truncate">No sun glare</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSunPreference(sunPreference === 'shade' ? 'sun' : 'shade')
                        }
                        className="w-full py-1 px-1.5 rounded-full bg-white/[0.1] hover:bg-white/[0.18] text-[10px] font-semibold text-white transition truncate"
                      >
                        {sunPreference === 'shade' ? 'Prefer Shade' : 'Prefer Sun'}
                      </button>
                    )}
                  </div>

                  <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                        Solar
                      </span>
                      <Sunset className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
                    </div>
                    <div className="text-[11px] font-bold text-white leading-tight truncate">
                      {sunGlare.solarEventLabel}
                    </div>
                    <div className="text-[10px] text-white/55 truncate">
                      {sunGlare.solarEventDetail}
                    </div>
                  </div>

                  <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                        Aurora
                      </span>
                      <Sparkles className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                    </div>
                    <div className="flex items-center gap-1">
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                          auroraForecast.level === 'High'
                            ? 'bg-[#30D158]/25 text-[#30D158]'
                            : auroraForecast.level === 'Moderate'
                            ? 'bg-[#FF9F0A]/25 text-[#FF9F0A]'
                            : 'bg-white/10 text-white/80'
                        }`}
                      >
                        {auroraForecast.level}
                      </span>
                      <span className="text-[10px] font-mono-tabular text-white/75 truncate">
                        Kp {auroraForecast.kpIndex.toFixed(1)}
                      </span>
                    </div>
                    <div className="text-[10px] text-white/55 truncate">
                      {sunGlare.isHighLatitude ? 'High-lat route' : 'NOAA live Kp'}
                    </div>
                  </div>
                </div>

                {/* BOX 1: Crisp Decision Card (Best Window Side) */}
                <div className="ios-glass-card rounded-[22px] p-4 space-y-2.5 border-white/20">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#30D158]">
                        Best Window Side
                      </div>
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <h2 className="text-2xl font-extrabold text-white tracking-tight">
                          {recommendedSide}
                        </h2>
                        <span className="text-xs font-medium text-white/60">
                          {recommendedSide === 'LEFT' ? 'Seat A' : 'Seat F / K'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="px-2 py-0.5 rounded-full bg-[#30D158]/20 text-[#30D158] text-[10px] font-bold">
                          {Math.abs(leftRating - rightRating) >= 1.0 ? 'HIGH confidence' : 'MODERATE confidence'}
                        </span>
                        <span className="text-[11px] text-white/45">
                          Avoid {recommendedSide === 'LEFT' ? 'RIGHT' : 'LEFT'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-3 py-1 rounded-full bg-[#30D158] text-[#051B0B] font-mono-tabular text-sm font-bold">
                        {recommendedRating.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        onClick={onCopyRouteLink}
                        aria-label="Copy shareable route link"
                        title="Copy shareable route link"
                        className="min-w-[36px] min-h-[36px] rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/85 hover:text-white transition"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleRefresh}
                        disabled={refreshLoading || !isOnline}
                        aria-label="Refresh overview"
                        className="min-w-[36px] min-h-[36px] rounded-full bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 flex items-center justify-center text-white transition"
                      >
                        {refreshLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {refreshError && (
                    <div className="flex items-start gap-2 p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <span>{refreshError}</span>
                    </div>
                  )}

                  <p className="text-xs text-white/80 leading-relaxed">
                    {flight.aiOverview.recommendationReason}
                  </p>

                  <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          groundView.tone === 'good'
                            ? 'bg-[#30D158]/20 text-[#30D158]'
                            : groundView.tone === 'fair'
                            ? 'bg-[#FF9F0A]/20 text-[#FF9F0A]'
                            : 'bg-white/10 text-white/75'
                        }`}
                      >
                        {groundView.label} · {effectiveCloudPct}% clouds
                      </span>
                    </div>
                    <p className="text-xs text-white/80 leading-relaxed">
                      {flight.aiOverview.generalSummary}
                    </p>
                    <div className="flex items-start gap-2 pt-1 text-xs text-white/55">
                      <Sun className="w-3.5 h-3.5 text-[#FACC15] shrink-0 mt-0.5" />
                      <span>{flight.aiOverview.sunlightNote}</span>
                    </div>
                  </div>
                </div>

                {/* BOX 2: Left Side + Rating */}
                <div
                  className={`ios-glass-card rounded-[22px] p-4 space-y-2.5 transition ${
                    recommendedSide === 'LEFT' ? '!border-[#30D158]/55' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-white">Left Side</h3>
                        {recommendedSide === 'LEFT' && (
                          <span className="text-[11px] font-semibold text-[#30D158]">
                            Best View
                          </span>
                        )}
                        {userSide === 'LEFT' && (
                          <span className="text-[11px] font-semibold text-[#0A84FF]">
                            Your Side
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-white/55">Window A</p>
                    </div>

                    <span
                      className={`px-3 py-1 rounded-full font-mono-tabular text-sm font-bold ${getRatingBadgeStyle(
                        leftRating,
                        recommendedSide === 'LEFT'
                      )}`}
                    >
                      {leftRating.toFixed(1)}
                    </span>
                  </div>

                  <p className="text-xs text-white/75 leading-relaxed">
                    {flight.aiOverview.leftSideSummary}
                  </p>

                  <div className="space-y-1 pt-2 border-t border-white/[0.08]">
                    {leftPois.map((poi) => {
                      const vis = poiVisibilityById[poi.id];
                      return (
                        <a
                          key={poi.id}
                          href={getPoiGoogleSearchUrl(poi)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => onSelectPoi(poi)}
                          title={`Search Google & AI Overview for ${poi.name}`}
                          className={`w-full min-h-[44px] text-left flex items-center gap-2.5 px-2 -mx-2 rounded-xl hover:bg-white/[0.06] transition group ${
                            vis?.isDimmed ? 'opacity-50' : ''
                          }`}
                        >
                          <PoiCategoryIcon category={poi.category} className="w-4 h-4 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white group-hover:text-[#0A84FF] truncate transition-colors">
                              {poi.name}
                            </div>
                            {vis && (vis.isHighlightedNight || vis.isDimmed || vis.isWaterfall) && (
                              <div
                                className={`text-[10px] font-medium truncate ${
                                  vis.isHighlightedNight
                                    ? 'text-[#FACC15]'
                                    : vis.isDimmed
                                    ? 'text-white/50'
                                    : 'text-[#38BDF8]'
                                }`}
                              >
                                {vis.badgeLabel}
                              </div>
                            )}
                          </div>
                          <span className="font-mono-tabular text-[11px] text-white/55 shrink-0">
                            {formatWhenToLook(poi.etaMinutes, flight.durationMinutes, poi.distanceNm, true)}
                          </span>
                          <Search className="w-3.5 h-3.5 text-white/40 group-hover:text-[#0A84FF] shrink-0 transition-colors" />
                        </a>
                      );
                    })}
                  </div>
                </div>

                {/* BOX 3: Right Side + Rating */}
                <div
                  className={`ios-glass-card rounded-[22px] p-4 space-y-2.5 transition ${
                    recommendedSide === 'RIGHT' ? '!border-[#30D158]/55' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-white">Right Side</h3>
                        {recommendedSide === 'RIGHT' && (
                          <span className="text-[11px] font-semibold text-[#30D158]">
                            Best View
                          </span>
                        )}
                        {userSide === 'RIGHT' && (
                          <span className="text-[11px] font-semibold text-[#FF9F0A]">
                            Your Side
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-white/55">Window F / K</p>
                    </div>

                    <span
                      className={`px-3 py-1 rounded-full font-mono-tabular text-sm font-bold ${getRatingBadgeStyle(
                        rightRating,
                        recommendedSide === 'RIGHT'
                      )}`}
                    >
                      {rightRating.toFixed(1)}
                    </span>
                  </div>

                  <p className="text-xs text-white/75 leading-relaxed">
                    {flight.aiOverview.rightSideSummary}
                  </p>

                  <div className="space-y-1 pt-2 border-t border-white/[0.08]">
                    {rightPois.map((poi) => {
                      const vis = poiVisibilityById[poi.id];
                      return (
                        <a
                          key={poi.id}
                          href={getPoiGoogleSearchUrl(poi)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => onSelectPoi(poi)}
                          title={`Search Google & AI Overview for ${poi.name}`}
                          className={`w-full min-h-[44px] text-left flex items-center gap-2.5 px-2 -mx-2 rounded-xl hover:bg-white/[0.06] transition group ${
                            vis?.isDimmed ? 'opacity-50' : ''
                          }`}
                        >
                          <PoiCategoryIcon category={poi.category} className="w-4 h-4 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white group-hover:text-[#0A84FF] truncate transition-colors">
                              {poi.name}
                            </div>
                            {vis && (vis.isHighlightedNight || vis.isDimmed || vis.isWaterfall) && (
                              <div
                                className={`text-[10px] font-medium truncate ${
                                  vis.isHighlightedNight
                                    ? 'text-[#FACC15]'
                                    : vis.isDimmed
                                    ? 'text-white/50'
                                    : 'text-[#38BDF8]'
                                }`}
                              >
                                {vis.badgeLabel}
                              </div>
                            )}
                          </div>
                          <span className="font-mono-tabular text-[11px] text-white/55 shrink-0">
                            {formatWhenToLook(poi.etaMinutes, flight.durationMinutes, poi.distanceNm, true)}
                          </span>
                          <Search className="w-3.5 h-3.5 text-white/40 group-hover:text-[#0A84FF] shrink-0 transition-colors" />
                        </a>
                      );
                    })}
                  </div>
                </div>

                {/* Aircraft & Route Card */}
                <div className="ios-glass-card rounded-[22px] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-base font-bold text-white">{flight.aircraftType}</div>
                      <div className="text-xs text-white/55 font-mono-tabular mt-0.5">
                        {getRealRegistration(flight)
                          ? `${getRealRegistration(flight)} · ${flight.distanceMiles.toLocaleString()} mi`
                          : `${flight.distanceMiles.toLocaleString()} mi route`}
                      </div>
                    </div>
                    {hasRealFlightNumber(flight) && (
                      <span className="px-2.5 py-1 rounded-lg bg-white/[0.1] font-mono-tabular text-xs font-semibold text-white">
                        {flight.aircraftCode}
                      </span>
                    )}
                  </div>

                  {flight.airwaySummary && (
                    <div className="pt-2 border-t border-white/[0.08]">
                      <div className="text-[11px] text-white/50">Filed Route</div>
                      <div className="font-mono-tabular text-[11px] text-white/85 mt-0.5">
                        {flight.airwaySummary}
                      </div>
                    </div>
                  )}

                  {flight.trustedSources && flight.trustedSources.length > 0 && (
                    <div className="pt-2 border-t border-white/[0.08] flex flex-wrap gap-3">
                      {flight.trustedSources.map((src) => (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#0A84FF] hover:underline"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[220px]">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Vertical POI Timeline */
              <div className="space-y-3">
                <div className="flex items-center gap-1 p-1 rounded-full bg-white/[0.06] border border-white/[0.08] overflow-x-auto">
                  {[
                    { id: 'all', label: 'All' },
                    ...(userSide
                      ? [{ id: 'mine', label: `My Side (${userSide === 'LEFT' ? 'L' : 'R'})` }]
                      : []),
                    { id: 'LEFT', label: 'Left' },
                    { id: 'RIGHT', label: 'Right' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPoiFilter(tab.id as typeof poiFilter)}
                      className={`flex-1 min-h-[40px] px-3 rounded-full text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                        poiFilter === tab.id
                          ? 'bg-white/[0.16] text-white'
                          : 'text-white/55 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative pl-5 space-y-3">
                  <div className="absolute left-[7px] top-3 bottom-3 w-px bg-white/15" />

                  {filteredPois.map((poi) => {
                    const isSelected = selectedPoiId === poi.id;
                    const isMySide = userSide ? poi.side === userSide || poi.side === 'BOTH' : true;
                    const isInProgress = Math.abs(flightProgressPct - poi.progressPct) <= 6;
                    const poiAlt = estimateFlightAltitude(flight, poi.progressPct);
                    const thumbSrc = getPoiThumbnailUrl(poi);
                    const vis = poiVisibilityById[poi.id];
                    const isDimmedCard = Boolean(vis?.isDimmed) || !isMySide;

                    const dotColor =
                      poi.side === 'LEFT'
                        ? 'bg-[#0A84FF]'
                        : poi.side === 'RIGHT'
                        ? 'bg-[#FF9F0A]'
                        : 'bg-[#30D158]';

                    return (
                      <div
                        key={poi.id}
                        onClick={() => onSelectPoi(poi)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectPoi(poi);
                          }
                        }}
                        className={`relative rounded-[22px] p-3.5 transition cursor-pointer ios-glass-card ${
                          isSelected
                            ? '!bg-white/[0.14] !border-white/30'
                            : vis?.isHighlightedNight
                            ? '!border-[#FACC15]/45 hover:bg-white/[0.09]'
                            : isDimmedCard
                            ? 'opacity-50 hover:opacity-80'
                            : 'hover:bg-white/[0.09]'
                        }`}
                      >
                        <span
                          className={`absolute -left-[18px] top-5 w-3 h-3 rounded-full ring-4 ring-[#161619] ${dotColor}`}
                        />

                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/55">
                              <span
                                className={`font-semibold ${
                                  poi.side === 'LEFT'
                                    ? 'text-[#0A84FF]'
                                    : poi.side === 'RIGHT'
                                    ? 'text-[#FF9F0A]'
                                    : 'text-[#30D158]'
                                }`}
                              >
                                {poi.side === 'BOTH'
                                  ? 'Both Sides'
                                  : poi.side === 'LEFT'
                                  ? 'Left Window'
                                  : 'Right Window'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {formatWhenToLook(poi.etaMinutes, flight.durationMinutes, poi.distanceNm)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-white/70">
                                {poiAlt.phase} {poiAlt.formattedFt}
                              </span>
                              {isInProgress && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#30D158] font-semibold">Now</span>
                                </>
                              )}
                            </div>

                            <div className="flex items-center gap-2 mt-1">
                              <PoiCategoryIcon category={poi.category} className="w-4 h-4 shrink-0" />
                              <h4 className="text-sm font-bold text-white truncate">
                                {poi.name}
                              </h4>
                            </div>

                            {vis && (
                              <div className="mt-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    vis.isHighlightedNight
                                      ? 'bg-[#FACC15]/15 text-[#FACC15] border-[#FACC15]/35'
                                      : vis.isDimmed
                                      ? 'bg-white/[0.06] text-white/60 border-white/15'
                                      : vis.isWaterfall && vis.badgeLabel.includes('flowing')
                                      ? 'bg-[#0A84FF]/15 text-[#38BDF8] border-[#0A84FF]/30'
                                      : 'bg-[#30D158]/14 text-[#30D158] border-[#30D158]/25'
                                  }`}
                                >
                                  {vis.lighting === 'night' ? (
                                    vis.isHighlightedNight ? (
                                      <Sparkles className="w-2.5 h-2.5" />
                                    ) : (
                                      <Moon className="w-2.5 h-2.5" />
                                    )
                                  ) : vis.badgeLabel.includes('Waterfalls') ? (
                                    <CloudRain className="w-2.5 h-2.5" />
                                  ) : vis.isDimmed ? (
                                    <Cloud className="w-2.5 h-2.5" />
                                  ) : (
                                    <Sun className="w-2.5 h-2.5" />
                                  )}
                                  {vis.badgeLabel}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={getPoiGoogleSearchUrl(poi)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Search Google & AI Overview for ${poi.name}`}
                              title={`Learn more about ${poi.name}`}
                              className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition"
                            >
                              <Search className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onTriggerPoiAlert(poi);
                              }}
                              aria-label={`Send alert for ${poi.name}`}
                              className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white transition"
                            >
                              <Bell className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <p className="text-xs text-white/80 mt-2 leading-relaxed">{poi.summary}</p>

                        {/* Clean Square Thumbnail + single concise camera/viewing note */}
                        <div className="mt-2.5 flex items-center gap-3">
                          <PoiThumbnail src={thumbSrc} alt={poi.name} category={poi.category} />
                          <div className="min-w-0 flex-1 flex items-start gap-1.5 text-[11px] text-white/60">
                            <Camera className="w-3.5 h-3.5 text-[#0A84FF] shrink-0 mt-0.5" />
                            <span className="leading-snug">{poi.photographyTip}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pt-1 pb-4 flex justify-end">
              <button
                type="button"
                onClick={() => onDeleteFlight(flight.id)}
                className="min-h-[44px] px-4 rounded-full text-xs font-medium text-white/55 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5 transition"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Flight</span>
              </button>
            </div>
        </>
      </div>
    </div>
  );
};
