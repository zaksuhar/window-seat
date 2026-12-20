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
  Check,
  Plane,
  Trash2,
  Moon,
  Sunset,
  Cloud,
  CloudRain,
  Sparkles,
  ExternalLink,
  Plus,
  Wifi,
  WifiOff,
  Eye,
} from 'lucide-react';
import type {
  FlightRecord,
  ScenicPOI,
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

export interface ExpandedPhotoState {
  url: string;
  title: string;
  subtitle: string;
  tip?: string;
}

interface FlightDetailSheetProps {
  flight: FlightRecord;
  dockDetent: DockDetent;
  flightProgressPct: number;
  isSimulating: boolean;
  followPlane: boolean;
  selectedPoiId: string | null;
  routeWeather: RouteWeatherReport;
  sunPreference: 'shade' | 'sun';
  auroraForecast: AuroraForecast;
  isOffline: boolean;
  poiVisibilityById: Record<string, PoiVisibilityEvaluation>;
  onChangeSunPreference: (pref: 'shade' | 'sun') => void;
  onExpandToHalf: () => void;
  onChangeProgress: (pct: number) => void;
  onToggleSimulate: () => void;
  onRestartFlight: () => void;
  onToggleFollowPlane: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onExpandPhoto: (photo: ExpandedPhotoState) => void;
  onOpenSeatPicker: () => void;
  onReverseRoute: () => void;
  onCopyRouteLink: () => void;
  onDownloadOfflinePack: () => void;
  onTriggerPoiAlert: (poi: ScenicPOI) => void;
  onAddAnotherFlight: () => void;
  onDeleteFlight: (flightId: string) => void;
  onClose: () => void;
  windowViewSide?: 'LEFT' | 'RIGHT' | null;
  onToggleWindowView?: (side: 'LEFT' | 'RIGHT' | null) => void;
  onLogPreviewFlight?: () => void;
}

function getRatingBadgeStyle(score: number, isHighlighted: boolean): string {
  if (isHighlighted) {
    return 'bg-white text-black';
  }
  if (score >= 8.0) {
    return 'bg-white/16 text-white';
  }
  return 'bg-white/10 text-white/75';
}

export const FlightDetailSheet: React.FC<FlightDetailSheetProps> = ({
  flight,
  dockDetent,
  flightProgressPct,
  isSimulating,
  followPlane,
  selectedPoiId,
  routeWeather,
  sunPreference,
  auroraForecast,
  isOffline,
  poiVisibilityById,
  onChangeSunPreference,
  onExpandToHalf,
  onChangeProgress,
  onToggleSimulate,
  onRestartFlight,
  onToggleFollowPlane,
  onSelectPoi,
  onExpandPhoto,
  onOpenSeatPicker,
  onReverseRoute,
  onCopyRouteLink,
  onDownloadOfflinePack,
  onTriggerPoiAlert,
  onAddAnotherFlight,
  onDeleteFlight,
  onClose,
  windowViewSide = null,
  onToggleWindowView,
  onLogPreviewFlight,
}) => {
  const [poiFilter, setPoiFilter] = useState<'all' | 'mine' | 'LEFT' | 'RIGHT'>('all');

  const seatConfirmed = !!flight.seat?.confirmedBeforeTakeoff;
  const userSide = flight.seat?.side ?? null;

  const leftRating = Number(flight.aiOverview.leftRating ?? 8.0);
  const rightRating = Number(flight.aiOverview.rightRating ?? 7.5);
  const sunGlare = useMemo(() => computeRouteSunGlare(flight, 'auto'), [flight]);
  const recommendedSide = sunGlare.isFullNight
    ? flight.aiOverview.recommendedSide
    : sunPreference === 'sun'
    ? sunGlare.sunSide
    : sunGlare.shadeSide;

  // Highlight user's confirmed seat side if set; otherwise highlight only the recommended side
  const highlightedSide = seatConfirmed && userSide ? userSide : recommendedSide;

  const avgCloudPct = Math.round(
    (routeWeather.origin.cloudCoverPct +
      routeWeather.midpoint.cloudCoverPct +
      routeWeather.destination.cloudCoverPct) /
      3
  );
  const groundView = getGroundViewConfidence(avgCloudPct);

  const sideLetter = seatConfirmed
    ? flight.seat!.side === 'LEFT'
      ? 'L'
      : 'R'
    : recommendedSide === 'LEFT'
    ? 'L'
    : 'R';
  const sideSubLabel = seatConfirmed ? `Seat ${flight.seat!.code}` : 'Best side';
  const interestCount = flight.pois.length;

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
  const flightConditions = summarizeFlightWeather(flight, routeWeather, flightProgressPct);

  const phaseBadgeClass = 'bg-white/[0.08] text-white/85 border-white/15';
  const lightingBadgeClass = 'bg-white/[0.06] text-white/75 border-white/12';

  // DOCK STATE 1: Compact Pill (Clean, never clips)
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
        className="h-full px-3.5 flex items-center justify-between gap-2.5 cursor-pointer select-none"
      >
        <div className="flex items-center gap-3 min-w-0">
          <AirlineEmblem
            airlineCode={flight.airlineCode}
            brandColor={flight.brandColor}
            size="md"
          />
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-white tracking-tight leading-tight truncate">
              {getFlightCompactTitle(flight)}
            </div>
            <div className="text-[11.5px] font-medium text-white/55 tracking-wide mt-0.5 truncate">
              {hasRealFlightNumber(flight)
                ? `${flight.origin.iata} → ${flight.destination.iata}`
                : `${flight.origin.city} to ${flight.destination.city}`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-[15px] font-bold text-white tabular-nums leading-none">
              {sideLetter}
            </div>
            <div className="text-[10px] font-medium text-white/60 mt-0.5 leading-none">
              {sideSubLabel}
            </div>
          </div>

          <div className="text-right">
            <div className="text-[15px] font-bold text-white tabular-nums leading-none">
              {interestCount}
            </div>
            <div className="text-[10px] font-medium text-white/60 mt-0.5 leading-none">
              {interestCount === 1 ? 'Sight' : 'Sights'}
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Back to My Flights"
            className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* 1. Flight Header */}
      <div className="px-5 pt-2 lg:pt-4 pb-3.5">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <AirlineEmblem
              airlineCode={flight.airlineCode}
              brandColor={flight.brandColor}
              size="lg"
            />
            <div className="min-w-0">
              <h1 className="text-[20px] font-bold text-white tracking-tight leading-tight truncate">
                {getFlightCompactTitle(flight)}
              </h1>
              <p className="text-[12px] text-white/55 truncate mt-0.5">
                {getFlightSubtitle(flight)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {flight.isRoutePreview && onLogPreviewFlight && (
              <button
                type="button"
                onClick={onLogPreviewFlight}
                aria-label="Log this flight to My Flights"
                title="Save this route to My Flights for live tracking"
                className="h-8 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1 bg-white text-black hover:bg-white/90 active:scale-95 transition whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Log</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSeatPicker}
              aria-label={seatConfirmed ? `Edit seat ${flight.seat!.code}` : 'Pick seat'}
              title={seatConfirmed ? `Seat ${flight.seat!.code} — tap to edit` : 'Pick your window seat'}
              className={`h-8 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 border active:scale-95 transition whitespace-nowrap ${
                seatConfirmed
                  ? 'bg-white/[0.16] text-white border-white/25 hover:bg-white/[0.22]'
                  : 'bg-white/[0.08] text-white/85 border-white/15 hover:bg-white/[0.15]'
              }`}
            >
              <Armchair className="w-3.5 h-3.5 shrink-0" />
              <span>{seatConfirmed ? `${flight.seat!.code} · Edit` : 'Pick Seat'}</span>
            </button>

            <button
              type="button"
              onClick={onDownloadOfflinePack}
              aria-label={
                isOffline
                  ? 'Offline — connect to plane Wi-Fi'
                  : flight.offlinePackDownloaded
                  ? 'Online & offline cached'
                  : 'Save route for offline mode'
              }
              title={
                isOffline
                  ? 'Offline — tap for plane Wi-Fi help (flightywifi.com)'
                  : 'Connected to Wi-Fi · tap to cache route offline'
              }
              className={`w-8 h-8 rounded-full flex items-center justify-center active:scale-95 transition border ${
                !isOffline
                  ? 'bg-white/[0.12] text-white border-white/20 hover:bg-white/[0.2]'
                  : flight.offlinePackDownloaded
                  ? 'bg-white/[0.08] text-white/80 border-white/15 hover:bg-white/[0.16]'
                  : 'bg-white/[0.06] text-white/55 border-white/12 hover:bg-white/[0.14]'
              }`}
            >
              {!isOffline ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : flight.offlinePackDownloaded ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onCopyRouteLink}
              aria-label="Share route link"
              title="Copy shareable route link"
              className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Back to My Flights"
              title="Close flight"
              className="flex w-8 h-8 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 items-center justify-center text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Airport Pair Row */}
        <div className="mt-3 flex items-end justify-between gap-2">
          <div>
            <div className="text-[24px] font-bold text-white tracking-tight leading-none">
              {flight.origin.iata}
            </div>
            <div className="text-[12px] text-white/60 mt-1">{flight.origin.city}</div>
          </div>

          <div className="text-center pb-0.5 flex flex-col items-center">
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
            <div className="text-[24px] font-bold text-white tracking-tight leading-none">
              {flight.destination.iata}
            </div>
            <div className="text-[12px] text-white/60 mt-1">{flight.destination.city}</div>
          </div>
        </div>
      </div>

      {/* Scrollable Body: Flight -> Offline & Seat -> Overview (L/R) -> Timeline -> Sun/Solar/Aurora */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden sheet-scroll px-4 pb-6 space-y-3.5">
        {/* 2. Flight Playback, Altitude-Profile POI Sparkline & Scrubber Card */}
        <div className="ios-glass-card rounded-[22px] p-3.5 space-y-2.5">
          {/* Google Finance / PlaneTrack-inspired Altitude Profile with Interactive Glowing POI Dots */}
          {(() => {
            const maxAlt = Math.max(12000, flight.cruiseAltitudeFt || 35000);
            const curvePts: string[] = [];
            const samples = 36;
            for (let i = 0; i <= samples; i++) {
              const p = (i / samples) * 100;
              const est = estimateFlightAltitude(flight, p);
              const x = 6 + (p / 100) * 288;
              const y = 34 - (Math.min(maxAlt, est.altitudeFt) / maxAlt) * 26;
              curvePts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
            }
            const linePath = `M ${curvePts.join(' L ')}`;
            const areaPath = `${linePath} L 294,36 L 6,36 Z`;
            const curX = 6 + (flightProgressPct / 100) * 288;
            const curY = 34 - (Math.min(maxAlt, altEstimate.altitudeFt) / maxAlt) * 26;

            return (
              <div className="relative w-full h-10 select-none">
                <svg
                  viewBox="0 0 300 40"
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-visible"
                >
                  <defs>
                    <linearGradient id="wsSparkStroke" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#FACC15" />
                      <stop offset="16%" stopColor="#4ADE80" />
                      <stop offset="34%" stopColor="#22D3EE" />
                      <stop offset="50%" stopColor="#818CF8" />
                      <stop offset="68%" stopColor="#22D3EE" />
                      <stop offset="86%" stopColor="#4ADE80" />
                      <stop offset="100%" stopColor="#FACC15" />
                    </linearGradient>
                    <linearGradient id="wsSparkFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(255,255,255,0.14)" />
                      <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                    </linearGradient>
                  </defs>
                  <path d={areaPath} fill="url(#wsSparkFill)" />
                  <path
                    d={linePath}
                    fill="none"
                    stroke="url(#wsSparkStroke)"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.88"
                  />
                  {/* Glowing POI Dots directly on the altitude curve (tap to jump to sight) */}
                  {flight.pois.map((poi) => {
                    const pAlt = estimateFlightAltitude(flight, poi.progressPct);
                    const px = 6 + (poi.progressPct / 100) * 288;
                    const py = 34 - (Math.min(maxAlt, pAlt.altitudeFt) / maxAlt) * 26;
                    const isSel = selectedPoiId === poi.id;
                    const dotColor =
                      poi.side === 'LEFT'
                        ? '#38BDF8'
                        : poi.side === 'RIGHT'
                        ? '#FF9F0A'
                        : '#4ADE80';
                    return (
                      <g
                        key={poi.id}
                        onClick={() => {
                          onChangeProgress(poi.progressPct);
                          onSelectPoi(poi);
                        }}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={px}
                          cy={py}
                          r={isSel ? 7 : 5}
                          fill={dotColor}
                          opacity={isSel ? 0.35 : 0.22}
                        />
                        <circle
                          cx={px}
                          cy={py}
                          r={isSel ? 3.2 : 2.3}
                          fill={dotColor}
                          stroke="#0D0F14"
                          strokeWidth="0.9"
                        />
                        <title>{`${poi.name} (+${poi.etaMinutes}m · ${poi.side})`}</title>
                      </g>
                    );
                  })}
                  {/* Current Aircraft Progress Marker */}
                  <circle cx={curX} cy={curY} r="3.2" fill="#FFFFFF" stroke="#0B0D12" strokeWidth="1.2" />
                </svg>
              </div>
            );
          })()}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleSimulate}
              aria-label={isSimulating ? 'Pause flight playback' : 'Play flight preview'}
              className="w-10 h-10 rounded-full bg-white/[0.12] hover:bg-white/[0.2] active:scale-95 text-white flex items-center justify-center transition shrink-0"
            >
              {isSimulating ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onRestartFlight}
              aria-label="Restart flight from takeoff"
              title="Restart flight (t = 0)"
              className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 text-white/85 flex items-center justify-center transition shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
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
              aria-label={followPlane ? 'Stop following plane' : 'Follow plane'}
              title={followPlane ? 'Following plane' : 'Follow plane'}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition shrink-0 active:scale-95 ${
                followPlane
                  ? 'bg-white/25 text-white'
                  : 'bg-white/[0.08] hover:bg-white/[0.16] text-white/85'
              }`}
            >
              <Plane className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-white/60 font-mono-tabular px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`px-2 py-0.5 rounded-full border font-sans text-[10px] font-semibold shrink-0 ${phaseBadgeClass}`}>
                {altEstimate.phase}
              </span>
              <span className="text-white font-semibold tabular-nums">{altEstimate.formattedFt}</span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-sans text-[10px] font-semibold shrink-0 ${lightingBadgeClass}`}>
                {flightConditions.lighting === 'night' ? (
                  <Moon className="w-2.5 h-2.5" />
                ) : flightConditions.lighting === 'twilight' ? (
                  <Sunset className="w-2.5 h-2.5" />
                ) : (
                  <Sun className="w-2.5 h-2.5" />
                )}
                {flightConditions.lightingLabel}
              </span>
            </div>
            <span className="truncate shrink-0">
              +{elapsedMin}m · {flight.distanceMiles.toLocaleString()} mi
            </span>
          </div>

          {isOffline && (
            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px] text-white/70">
              <span className="leading-snug">
                Offline Mode — connect to plane Wi-Fi for live status. Need help?{' '}
                <a
                  href="http://flightywifi.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-white underline underline-offset-2 font-semibold"
                >
                  flightywifi.com ↗
                </a>
              </span>
            </div>
          )}
        </div>

        {/* 3. Overview Section: Left vs Right Side (Pulled Right Above the Fold) */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white/60">
              Overview
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.08] text-white/75 border border-white/[0.1]">
              {groundView.label} · {avgCloudPct}% clouds
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            {/* Left Side Card (Interactive: monochrome highlight with subtle Best Side accent) */}
            <button
              type="button"
              onClick={() => setPoiFilter((prev) => (prev === 'LEFT' ? 'all' : 'LEFT'))}
              className={`text-left ios-glass-card rounded-[20px] p-3.5 space-y-2 transition active:scale-[0.98] cursor-pointer ${
                poiFilter === 'LEFT'
                  ? '!border-white/60 bg-white/[0.1] opacity-100'
                  : poiFilter === 'RIGHT'
                  ? 'opacity-60 hover:opacity-90'
                  : highlightedSide === 'LEFT'
                  ? '!border-white/40 bg-white/[0.07]'
                  : 'opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white leading-tight">Left (A)</div>
                  {seatConfirmed && userSide === 'LEFT' ? (
                    <span className="text-[10px] font-semibold text-white/90">
                      Your Seat {flight.seat!.code}
                    </span>
                  ) : poiFilter === 'LEFT' ? (
                    <span className="text-[10px] font-semibold text-white/90">
                      Viewing Left
                    </span>
                  ) : !seatConfirmed && recommendedSide === 'LEFT' ? (
                    <span className="text-[10px] font-semibold text-[#30D158]">
                      Best Side
                    </span>
                  ) : (
                    <span className="text-[10px] text-white/45">Window A</span>
                  )}
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full font-mono-tabular text-xs font-bold shrink-0 ${getRatingBadgeStyle(
                    leftRating,
                    poiFilter === 'LEFT' || (poiFilter === 'all' && highlightedSide === 'LEFT')
                  )}`}
                >
                  {leftRating.toFixed(1)}
                </span>
              </div>
              <p className="text-[11.5px] text-white/75 leading-snug line-clamp-4">
                {flight.aiOverview.leftSideSummary}
              </p>
            </button>

            {/* Right Side Card (Interactive: monochrome highlight with subtle Best Side accent) */}
            <button
              type="button"
              onClick={() => setPoiFilter((prev) => (prev === 'RIGHT' ? 'all' : 'RIGHT'))}
              className={`text-left ios-glass-card rounded-[20px] p-3.5 space-y-2 transition active:scale-[0.98] cursor-pointer ${
                poiFilter === 'RIGHT'
                  ? '!border-white/60 bg-white/[0.1] opacity-100'
                  : poiFilter === 'LEFT'
                  ? 'opacity-60 hover:opacity-90'
                  : highlightedSide === 'RIGHT'
                  ? '!border-white/40 bg-white/[0.07]'
                  : 'opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white leading-tight">Right (F/K)</div>
                  {seatConfirmed && userSide === 'RIGHT' ? (
                    <span className="text-[10px] font-semibold text-white/90">
                      Your Seat {flight.seat!.code}
                    </span>
                  ) : poiFilter === 'RIGHT' ? (
                    <span className="text-[10px] font-semibold text-white/90">
                      Viewing Right
                    </span>
                  ) : !seatConfirmed && recommendedSide === 'RIGHT' ? (
                    <span className="text-[10px] font-semibold text-[#30D158]">
                      Best Side
                    </span>
                  ) : (
                    <span className="text-[10px] text-white/45">Window F / K</span>
                  )}
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full font-mono-tabular text-xs font-bold shrink-0 ${getRatingBadgeStyle(
                    rightRating,
                    poiFilter === 'RIGHT' || (poiFilter === 'all' && highlightedSide === 'RIGHT')
                  )}`}
                >
                  {rightRating.toFixed(1)}
                </span>
              </div>
              <p className="text-[11.5px] text-white/75 leading-snug line-clamp-4">
                {flight.aiOverview.rightSideSummary}
              </p>
            </button>
          </div>
        </section>

        {/* 5. Timeline Section (Directly Beneath Overview — Main Focus of the App) */}
        <section className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white/60 shrink-0">
                Timeline ({flight.pois.length})
              </h2>
              {onToggleWindowView && (
                <button
                  type="button"
                  onClick={() => {
                    const targetSide: 'LEFT' | 'RIGHT' =
                      poiFilter === 'LEFT'
                        ? 'LEFT'
                        : poiFilter === 'RIGHT'
                        ? 'RIGHT'
                        : userSide ?? recommendedSide;
                    onToggleWindowView(windowViewSide ? null : targetSide);
                  }}
                  title="Preview 3D terrain looking 90° out your window seat"
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold flex items-center gap-1 border transition whitespace-nowrap ${
                    windowViewSide
                      ? 'bg-white text-black border-white'
                      : 'bg-white/[0.07] text-white/80 border-white/[0.12] hover:bg-white/[0.14] hover:text-white'
                  }`}
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  <span>{windowViewSide ? `${windowViewSide === 'LEFT' ? 'L' : 'R'} Window` : '3D Window'}</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] shrink-0">
              {[
                { id: 'all', label: 'All' },
                ...(userSide
                  ? [{ id: 'mine', label: `Mine (${userSide === 'LEFT' ? 'L' : 'R'})` }]
                  : []),
                { id: 'LEFT', label: 'Left' },
                { id: 'RIGHT', label: 'Right' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPoiFilter(tab.id as typeof poiFilter)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition whitespace-nowrap ${
                    poiFilter === tab.id
                      ? 'bg-white/[0.18] text-white'
                      : 'text-white/55 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative pl-5 space-y-2.5">
            <div className="absolute left-[7px] top-3 bottom-3 w-px bg-white/15" />

            {/* Dynamic Mid-Flight Phenomena (Triggered only when today's conditions qualify) */}
            {!sunGlare.isFullNight && sunGlare.solarEventLabel.includes('+') && (
              <div className="relative rounded-[18px] p-3 ios-glass-card !border-[#FF9F0A]/35 bg-[#FF9F0A]/[0.06]">
                <span className="absolute -left-[18px] top-4 w-3 h-3 rounded-full ring-4 ring-[#161619] bg-[#FF9F0A]" />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#FDE68A]">
                    <Sunset className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
                    <span>{sunGlare.solarEventLabel}</span>
                  </div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FF9F0A]">
                    Golden Hour
                  </span>
                </div>
                <p className="text-[11px] text-white/75 mt-1">
                  {sunGlare.solarEventDetail} — golden light sweeps the horizon and cloud tops.
                </p>
              </div>
            )}

            {sunGlare.isHighLatitude &&
              (sunGlare.isFullNight || flightConditions.lighting === 'night') &&
              auroraForecast.kpIndex >= 3.5 && (
                <div className="relative rounded-[18px] p-3 ios-glass-card !border-[#30D158]/40 bg-[#30D158]/[0.07]">
                  <span className="absolute -left-[18px] top-4 w-3 h-3 rounded-full ring-4 ring-[#161619] bg-[#30D158]" />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#86EFAC]">
                      <Sparkles className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                      <span>Aurora Window · Kp {auroraForecast.kpIndex.toFixed(1)}</span>
                    </div>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#30D158]">
                      Active Tonight
                    </span>
                  </div>
                  <p className="text-[11px] text-white/75 mt-1">
                    Elevated geomagnetic activity along this high-latitude night corridor — cup your hands against the glass to spot green/violet ribbons.
                  </p>
                </div>
              )}

            {filteredPois.map((poi) => {
              const isSelected = selectedPoiId === poi.id;
              const isMySide = userSide ? poi.side === userSide || poi.side === 'BOTH' : true;
              const windowHalfPct =
                flight.durationMinutes > 0
                  ? Math.max(3.5, ((poi.visibilityWindowMin || 6) / flight.durationMinutes) * 55)
                  : 5;
              const isInProgress = Math.abs(flightProgressPct - poi.progressPct) <= windowHalfPct;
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
                  className={`relative rounded-[20px] p-3.5 transition cursor-pointer ios-glass-card ${
                    isSelected
                      ? '!bg-white/[0.14] !border-white/30'
                      : vis?.isHighlightedNight
                      ? '!border-[#FACC15]/45 hover:bg-white/[0.09]'
                      : isDimmedCard
                      ? 'opacity-50 hover:opacity-80'
                      : 'hover:bg-white/[0.09]'
                  }`}
                >
                  {isInProgress ? (
                    <span className="absolute -left-[18px] top-5 w-3 h-3 flex items-center justify-center">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-[#30D158] opacity-75 animate-ping" />
                      <span className="relative inline-flex rounded-full w-3 h-3 bg-[#30D158] ring-4 ring-[#161619]" />
                    </span>
                  ) : (
                    <span
                      className={`absolute -left-[18px] top-5 w-3 h-3 rounded-full ring-4 ring-[#161619] ${dotColor}`}
                    />
                  )}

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
                        aria-label={`Open ${poi.name} in Google`}
                        title={`Learn more about ${poi.name}`}
                        className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTriggerPoiAlert(poi);
                        }}
                        aria-label={`Test alert for ${poi.name}`}
                        className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white transition"
                      >
                        <Bell className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-white/80 mt-2 leading-relaxed">{poi.summary}</p>

                  {/* Click-to-Expand Thumbnail + Camera Tip */}
                  <div className="mt-2.5 flex items-center gap-3">
                    <PoiThumbnail
                      src={thumbSrc}
                      alt={poi.name}
                      category={poi.category}
                      onExpand={
                        thumbSrc
                          ? () =>
                              onExpandPhoto({
                                url: thumbSrc,
                                title: poi.name,
                                subtitle: `${
                                  poi.side === 'BOTH'
                                    ? 'Visible Both Sides'
                                    : `Look ${poi.side === 'LEFT' ? 'Left' : 'Right'}`
                                } · ${formatWhenToLook(
                                  poi.etaMinutes,
                                  flight.durationMinutes,
                                  poi.distanceNm
                                )}`,
                                tip: poi.photographyTip,
                              })
                          : undefined
                      }
                    />
                    <div className="min-w-0 flex-1 flex items-start gap-1.5 text-[11px] text-white/60">
                      <Camera className="w-3.5 h-3.5 text-[#0A84FF] shrink-0 mt-0.5" />
                      <span className="leading-snug">{poi.photographyTip}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 6. Sun Glare, Solar & Aurora Conditions (Moved cleanly to bottom) */}
        <section className="space-y-2.5 pt-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-white/60 px-1">
            Sun &amp; Sky Conditions
          </h2>
          <div className="grid grid-cols-3 gap-2 min-w-0">
            <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5">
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

          {/* Flighty-Style "Good to Know" Live Conditions Stack (Takeoff, Mid-Flight Phenomena & Approach) */}
          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 px-1">
              Good to Know · Today&apos;s Conditions
            </h3>
            <div className="ios-glass-card rounded-[20px] divide-y divide-white/[0.08] overflow-hidden">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sun className="w-4 h-4 text-[#FACC15] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      Takeoff &amp; Climb · {flight.origin.iata}
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {routeWeather.origin.recentRainMm > 0.5
                        ? `Light rain · ${routeWeather.origin.cloudCoverPct}% clouds`
                        : routeWeather.origin.cloudCoverPct <= 25
                        ? `Clear skies · ${routeWeather.origin.cloudCoverPct}% clouds`
                        : `Scattered clouds · ${routeWeather.origin.cloudCoverPct}% clouds`}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono-tabular text-white/60 shrink-0">
                  {Math.round(routeWeather.origin.visibilityMeters / 1609)} mi vis
                </span>
              </div>

              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#30D158] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {sunGlare.isHighLatitude && auroraForecast.kpIndex >= 3.5
                        ? 'Mid-Flight Phenomena'
                        : 'Cruise & Sky Conditions'}
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {sunGlare.isHighLatitude && auroraForecast.kpIndex >= 3.5
                        ? `Aurora watch active (Kp ${auroraForecast.kpIndex.toFixed(1)}) · look poleward`
                        : sunGlare.isFullNight
                        ? `Night crossing · city lights & ${auroraForecast.level.toLowerCase()} aurora (Kp ${auroraForecast.kpIndex.toFixed(1)})`
                        : `${sunGlare.solarEventLabel} · Shade favors ${sunGlare.shadeSide === 'LEFT' ? 'Left (A)' : 'Right (F)'}`}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono-tabular text-white/60 shrink-0">
                  {sunGlare.isFullNight ? `Kp ${auroraForecast.kpIndex.toFixed(1)}` : `${sunGlare.leftSunPct}/${sunGlare.rightSunPct}%`}
                </span>
              </div>

              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Cloud className="w-4 h-4 text-[#38BDF8] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      Approach &amp; Landing · {flight.destination.iata}
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {routeWeather.destination.recentRainMm > 0.5
                        ? `Rain / coastal waterfalls active · ${routeWeather.destination.cloudCoverPct}% clouds`
                        : routeWeather.destination.cloudCoverPct <= 25
                        ? `Clear final approach · ${routeWeather.destination.cloudCoverPct}% clouds`
                        : `Partly cloudy approach · ${routeWeather.destination.cloudCoverPct}% clouds`}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono-tabular text-white/60 shrink-0">
                  {Math.round(routeWeather.destination.visibilityMeters / 1609)} mi vis
                </span>
              </div>
            </div>
          </div>

          {/* Aircraft & Backtesting Sources */}
          <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-white">{flight.aircraftType}</div>
                <div className="text-[11px] text-white/55 font-mono-tabular mt-0.5">
                  {getRealRegistration(flight)
                    ? `${getRealRegistration(flight)} · ${flight.distanceMiles.toLocaleString()} mi`
                    : `${flight.distanceMiles.toLocaleString()} mi route`}
                </div>
              </div>
              {hasRealFlightNumber(flight) && (
                <span className="px-2 py-0.5 rounded-lg bg-white/[0.1] font-mono-tabular text-[11px] font-semibold text-white">
                  {flight.aircraftCode}
                </span>
              )}
            </div>

            {flight.trustedSources && flight.trustedSources.length > 0 && (
              <div className="pt-2 border-t border-white/[0.08] flex flex-wrap gap-3">
                {flight.trustedSources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0A84FF] hover:underline"
                  >
                    <ArrowUpRight className="w-3 h-3 shrink-0" />
                    <span className="truncate max-w-[200px]">{src.title}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 7. Flighty-Style Bottom Action Bar: Add / Remove / Share */}
        <div className="pt-2 pb-2 flex items-center justify-between gap-2 border-t border-white/[0.08]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onAddAnotherFlight}
              className="min-h-[40px] px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteFlight(flight.id)}
              aria-label="Remove flight"
              title="Remove flight"
              className="min-h-[40px] px-3 rounded-full text-xs font-medium text-white/55 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onCopyRouteLink}
            className="min-h-[40px] px-4 rounded-full bg-[#0A84FF] hover:bg-[#3399FF] active:scale-95 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-[#0A84FF]/25 transition"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
};
