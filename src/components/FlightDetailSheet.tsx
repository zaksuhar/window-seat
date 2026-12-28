import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ArrowUpRight,
  ArrowLeftRight,
  ArrowDownRight,
  Share2,
  Armchair,
  Play,
  Pause,
  RotateCcw,
  Sun,
  Trash2,
  Moon,
  Sunset,
  Sparkles,
  ExternalLink,
  Plus,
  Eye,
  Globe,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sunrise,
  Calendar,
} from 'lucide-react';
import type { FlightRecord, ScenicPOI } from '../types/flight';
import { getPoiThumbnailUrl } from '../data/poiImages';
import { computeVerticalProfileBounds, estimateFlightAltitude } from '../utils/altitude';
import { getFlightDepartureMs, getFlightEndMs } from '../utils/flightSchedule';
import { resolveAirportTimezone } from '../utils/flightTime';
import { computeRouteCelestialMoments } from '../utils/celestial';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from '../utils/flightTrack';
import {
  formatWhenToLook,
  getKnownAircraftWindowLetters,
  getAirlineSeatMapUrls,
  getFlightCompactTitle,
  getFlightSubtitle,
  getRealRegistration,
  hasRealFlightNumber,
} from '../utils/flightDisplay';
import {
  flightPlaybackStore,
  type PlaybackSpeedMultiplier,
} from '../utils/flightPlaybackStore';
import {
  resolvePathTrustBadge,
  type RouteCorridorData,
} from '../utils/corridorLoader';
import { computeFlightLifecycleState } from '../utils/flightLifecycle';
import { simplifyLandmarkName } from '../utils/landmarkNames';
import { getPoiGoogleSearchUrl } from '../utils/poiSearch';
import { getRatingBadgeStyle } from '../utils/liveRouteIntelligence';
import {
  computeRouteSunGlare,
  computeSunElevationDeg,
  getCrossingTimestampMs,
  type PoiVisibilityEvaluation,
  type RouteWeatherReport,
} from '../utils/visibility';
import type { AuroraForecast } from '../utils/liveTelemetry';
import {
  computePoiViewingGeometry,
  type WindApproachPrediction,
} from '../utils/aerialPhysics';
import { AirlineEmblem } from './AirlineEmblem';
import { MorphIcon } from './MorphIcon';
import { RollingNumber } from './RollingNumber';
import { AircraftLiveryRender } from './AircraftLiveryRender';
import { CabinSunDial } from './CabinSunDial';
import { WhenToLookChart } from './WhenToLookChart';
import type { Camera3DMode } from './EarthHybridMap';
import type { LiveTrackState } from '../utils/liveTrackEngine';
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
  windApproach?: WindApproachPrediction | null;
  sunPreference: 'shade' | 'sun';
  auroraForecast: AuroraForecast;
  isOffline: boolean;
  isOptimizingRoute?: boolean;
  ratingFlashNonce?: number;
  poiVisibilityById: Record<string, PoiVisibilityEvaluation>;
  onChangeSunPreference: (pref: 'shade' | 'sun') => void;
  onExpandToHalf: () => void;
  onExpandToFull?: () => void;
  onChangeProgress: (pct: number) => void;
  onToggleSimulate: () => void;
  onRestartFlight: () => void;
  onStartFromProgress?: (pct: number, stopId?: '__origin__' | '__dest__') => void;
  onToggleFollowPlane: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onStepPoi?: (poi: ScenicPOI) => void;
  onExpandPhoto: (photo: ExpandedPhotoState) => void;
  onOpenSeatPicker: () => void;
  onOpenDateSync?: () => void;
  onReverseRoute: () => void;
  onCopyRouteLink: () => void;
  onOpenShare?: (poi?: ScenicPOI) => void;
  onDownloadOfflinePack: () => void;
  onTriggerPoiAlert: (poi: ScenicPOI) => void;
  onAddAnotherFlight: () => void;
  onDeleteFlight: (flightId: string) => void;
  onClose: () => void;
  windowViewSide?: Camera3DMode;
  onToggleWindowView?: (mode: Camera3DMode) => void;
  onLogPreviewFlight?: () => void;
  isUnsavedTransient?: boolean;
  liveTrack?: LiveTrackState | null;
  onSnapToLive?: () => void;
  onSideFilterChange?: (side: 'all' | 'mine' | 'LEFT' | 'RIGHT') => void;
  connectivityLabel?: string;
  connectivityKind?: 'live' | 'wifi' | 'cellular' | 'offline';
  onOpenConnectivity?: () => void;
  playbackSpeed?: PlaybackSpeedMultiplier;
  onCyclePlaybackSpeed?: () => void;
  routeCorridor?: RouteCorridorData | null;
  hasLiveProxy?: boolean;
}

function formatDurationHM(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h} hr` : `${h} hr ${rem} min`;
}

function shortBulletName(name: string): string {
  const trimmed = name
    .replace(/\s*\([^)]*\)/g, '')
    .split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0]
    .trim();
  return trimmed.length > 0 ? trimmed : name;
}

function formatCompactFlightDate(iso: string | undefined): string {
  const m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 'Set Date';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export const FlightDetailSheet: React.FC<FlightDetailSheetProps> = ({
  flight,
  dockDetent,
  flightProgressPct,
  isSimulating,
  selectedPoiId,
  routeWeather,
  windApproach = null,
  sunPreference,
  auroraForecast,
  isOffline,
  isOptimizingRoute = false,
  ratingFlashNonce = 0,
  poiVisibilityById,
  onExpandToHalf,
  onExpandToFull,
  onChangeProgress,
  onToggleSimulate,
  onRestartFlight,
  onStartFromProgress,
  onSelectPoi,
  onStepPoi,
  onExpandPhoto,
  onOpenSeatPicker,
  onOpenDateSync,
  onReverseRoute,
  onCopyRouteLink,
  onOpenShare,
  onAddAnotherFlight,
  onDeleteFlight,
  onClose,
  windowViewSide = null,
  onToggleWindowView,
  onLogPreviewFlight,
  isUnsavedTransient = false,
  liveTrack = null,
  onSnapToLive,
  onSideFilterChange,
  playbackSpeed = 1,
  onCyclePlaybackSpeed,
  routeCorridor = null,
  hasLiveProxy = false,
}) => {
  const [poiFilter, setPoiFilter] = useState<'all' | 'mine' | 'LEFT' | 'RIGHT'>('all');
  const applyPoiFilter = (next: 'all' | 'mine' | 'LEFT' | 'RIGHT') => {
    setPoiFilter(next);
    onSideFilterChange?.(next);
  };
  const [timelineCompact, setTimelineCompact] = useState<boolean>(false);
  // Collapsed by default in Phase 5 so Full view focuses cleanly on Sights & When to Look!
  const [tripDetailsExpanded, setTripDetailsExpanded] = useState<boolean>(false);
  const [aircraftDetailsExpanded, setAircraftDetailsExpanded] = useState<boolean>(false);

  const scrubberFillRef = useRef<HTMLDivElement | null>(null);
  const scrubberInputRef = useRef<HTMLInputElement | null>(null);
  const pillScrubberFillRef = useRef<HTMLDivElement | null>(null);
  const pillScrubberThumbRef = useRef<HTMLSpanElement | null>(null);
  const pillScrubberInputRef = useRef<HTMLInputElement | null>(null);

  const celestial = useMemo(
    () => computeRouteCelestialMoments(flight, auroraForecast.kpIndex),
    [flight, auroraForecast.kpIndex]
  );

  // Smooth 60/120fps scrubber updates directly from flightPlaybackStore
  useEffect(() => {
    return flightPlaybackStore.subscribe((evt) => {
      if (evt.flightId !== flight.id) return;
      const clamped = Math.max(0, Math.min(100, evt.progressPct));
      const pctStr = `${clamped}%`;
      if (scrubberFillRef.current) {
        scrubberFillRef.current.style.width = pctStr;
      }
      if (scrubberInputRef.current && document.activeElement !== scrubberInputRef.current) {
        scrubberInputRef.current.value = String(clamped);
      }
      if (pillScrubberFillRef.current) {
        pillScrubberFillRef.current.style.width = pctStr;
      }
      if (pillScrubberThumbRef.current) {
        pillScrubberThumbRef.current.style.left = `${Math.max(1.5, Math.min(98.5, clamped))}%`;
      }
      if (pillScrubberInputRef.current && document.activeElement !== pillScrubberInputRef.current) {
        pillScrubberInputRef.current.value = String(clamped);
      }
    });
  }, [flight.id]);

  const seatConfirmed = Boolean(flight.seat?.confirmedBeforeTakeoff);
  const userSide = flight.seat?.side ?? null;
  const windowLetters = useMemo(() => getKnownAircraftWindowLetters(flight), [flight]);
  const isRealSyncedFlight = !flight.isRoutePreview && hasRealFlightNumber(flight);

  const lifecycle = useMemo(
    () =>
      computeFlightLifecycleState({
        flight,
        liveTrack,
        flightProgressPct,
        isSimulating,
        isOffline,
      }),
    [flight, liveTrack, flightProgressPct, isSimulating, isOffline]
  );

  const pathTrust = useMemo(
    () =>
      resolvePathTrustBadge({
        liveTrack,
        hasLiveProxy,
        corridor: routeCorridor,
      }),
    [liveTrack, hasLiveProxy, routeCorridor]
  );

  const leftRating = Number(flight.aiOverview.leftRating ?? 8.0);
  const rightRating = Number(flight.aiOverview.rightRating ?? 7.5);
  const sunGlare = useMemo(() => computeRouteSunGlare(flight, 'auto'), [flight]);
  const recommendedSide: 'LEFT' | 'RIGHT' =
    sunPreference === 'sun' && !sunGlare.isFullNight
      ? sunGlare.sunSide
      : leftRating === rightRating
      ? flight.aiOverview.recommendedSide
      : leftRating > rightRating
      ? 'LEFT'
      : 'RIGHT';
  const highlightedSide = seatConfirmed && userSide ? userSide : recommendedSide;

  const filteredPois = useMemo(
    () =>
      flight.pois.filter((p) => {
        if (poiFilter === 'mine' && userSide) return p.side === userSide || p.side === 'BOTH';
        if (poiFilter === 'LEFT') return p.side === 'LEFT' || p.side === 'BOTH';
        if (poiFilter === 'RIGHT') return p.side === 'RIGHT' || p.side === 'BOTH';
        return true;
      }),
    [flight.pois, poiFilter, userSide]
  );

  const stepperPois = filteredPois.length > 0 ? filteredPois : flight.pois;
  const activeStepperIdx = useMemo(() => {
    if (stepperPois.length === 0) return -1;
    if (selectedPoiId) {
      const exact = stepperPois.findIndex((p) => p.id === selectedPoiId);
      if (exact >= 0) return exact;
    }
    // Find currently passing POI within ±3.5% progress
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < stepperPois.length; i++) {
      const d = Math.abs(stepperPois[i].progressPct - flightProgressPct);
      if (d <= 3.5 && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }, [stepperPois, selectedPoiId, flightProgressPct]);

  const activePoi = activeStepperIdx >= 0 ? stepperPois[activeStepperIdx] : null;

  const handleStepPoiDelta = (delta: -1 | 1, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (stepperPois.length === 0) return;
    let nextPoi: ScenicPOI;
    if (activeStepperIdx >= 0) {
      const nextIdx = (activeStepperIdx + delta + stepperPois.length) % stepperPois.length;
      nextPoi = stepperPois[nextIdx];
    } else if (delta > 0) {
      nextPoi =
        stepperPois.find((p) => p.progressPct > flightProgressPct + 0.6) ?? stepperPois[0];
    } else {
      nextPoi =
        [...stepperPois].reverse().find((p) => p.progressPct < flightProgressPct - 0.6) ??
        stepperPois[stepperPois.length - 1];
    }
    if (onStepPoi) {
      onStepPoi(nextPoi);
    } else {
      onSelectPoi(nextPoi);
    }
  };

  const handlePrimaryPlayOrReplay = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (flightProgressPct >= 99.2 && !isSimulating) {
      onRestartFlight();
      return;
    }
    onToggleSimulate();
  };

  const handleCycleWindowView = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!onToggleWindowView) return;
    const cycle: Array<Exclude<Camera3DMode, null>> = ['AUTO', 'CHASE', 'RIGHT', 'LEFT'];
    if (!windowViewSide) {
      const initial: Exclude<Camera3DMode, null> =
        poiFilter === 'LEFT'
          ? 'LEFT'
          : poiFilter === 'RIGHT'
          ? 'RIGHT'
          : userSide === 'LEFT' || userSide === 'RIGHT'
          ? userSide
          : 'AUTO';
      onToggleWindowView(initial);
    } else {
      const idx = cycle.indexOf(windowViewSide);
      if (idx === cycle.length - 1) {
        onToggleWindowView(null);
      } else {
        onToggleWindowView(cycle[(idx + 1) % cycle.length]);
      }
    }
  };

  const renderHighlightedSideSummary = (summary: string, side: 'LEFT' | 'RIGHT'): React.ReactNode => {
    const sidePois = flight.pois.filter((p) => p.side === side || p.side === 'BOTH');
    const terms = new Set<string>();
    for (const p of sidePois) {
      const full = p.name.trim();
      const short = shortBulletName(full).trim();
      if (full.length >= 4) terms.add(full);
      if (short.length >= 4) terms.add(short);
    }
    const sorted = Array.from(terms).sort((a, b) => b.length - a.length);
    if (sorted.length === 0) return summary;
    const escaped = sorted.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const rx = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = summary.split(rx);
    const colorCls =
      side === 'LEFT'
        ? 'text-[#38BDF8] font-medium'
        : 'text-[#FF9F0A] font-medium';
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <span key={idx} className={colorCls}>
          {part}
        </span>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      )
    );
  };

  // Live / Simulated position, altitude, ground speed & heading
  const trackCoords = useMemo(() => buildFlightTrackCoords(flight), [flight]);
  const currentPose = useMemo(() => {
    if (trackCoords.length < 2) {
      return {
        lon: flight.origin.lon,
        lat: flight.origin.lat,
        headingDeg: 90,
      };
    }
    const { pos, nextPos } = getPlanePosition(trackCoords, flightProgressPct);
    const hdg =
      liveTrack?.currentTrackDeg != null &&
      Number.isFinite(liveTrack.currentTrackDeg) &&
      !lifecycle.isScrubbedAwayFromLive
        ? Math.round(liveTrack.currentTrackDeg)
        : Math.round(computeBearingDeg(pos, nextPos));
    return {
      lon:
        liveTrack?.currentLon != null && !lifecycle.isScrubbedAwayFromLive
          ? liveTrack.currentLon
          : pos[0],
      lat:
        liveTrack?.currentLat != null && !lifecycle.isScrubbedAwayFromLive
          ? liveTrack.currentLat
          : pos[1],
      headingDeg: (hdg + 360) % 360,
    };
  }, [
    trackCoords,
    flightProgressPct,
    flight.origin.lon,
    flight.origin.lat,
    liveTrack,
    lifecycle.isScrubbedAwayFromLive,
  ]);

  const altEstimate = estimateFlightAltitude(flight, flightProgressPct);
  const displayAltFt =
    liveTrack?.currentAltFt != null &&
    liveTrack.currentAltFt > 0 &&
    !lifecycle.isScrubbedAwayFromLive
      ? Math.round(liveTrack.currentAltFt)
      : altEstimate.altitudeFt;
  const displaySpeedKt =
    liveTrack?.currentSpeedKt != null &&
    liveTrack.currentSpeedKt > 5 &&
    !lifecycle.isScrubbedAwayFromLive
      ? Math.round(liveTrack.currentSpeedKt)
      : flightProgressPct <= 0.5 || flightProgressPct >= 99.6
      ? 0
      : Math.max(
          145,
          Math.round(
            ((flight.distanceMiles * 0.868976) / Math.max(0.4, flight.durationMinutes / 60)) *
              (displayAltFt < 10000 ? 0.62 : 1.02)
          )
        );
  const headingCardinal = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'][
    Math.round(currentPose.headingDeg / 45) % 8
  ];

  // Current outside sky line (HorizonBoard / Flighty plain-English clarity)
  const currentSunElev = useMemo(
    () =>
      computeSunElevationDeg(
        currentPose.lat,
        currentPose.lon,
        getCrossingTimestampMs(flight, flightProgressPct)
      ),
    [currentPose.lat, currentPose.lon, flight, flightProgressPct]
  );

  const plainEnglishSkyLine = useMemo(() => {
    const nextSolar = celestial.moments.find(
      (m) => (m.kind === 'sunrise' || m.kind === 'sunset') && m.progressPct > flightProgressPct + 1
    );
    const curElapsed = Math.round((flightProgressPct / 100) * flight.durationMinutes);
    if (currentSunElev < -5) {
      if (nextSolar && nextSolar.kind === 'sunrise') {
        return `Night outside. Sunrise from the window in ~${formatDurationHM(
          Math.max(1, nextSolar.etaMinutes - curElapsed)
        )}.`;
      }
      return 'Night outside until landing — city lights, bridges, and harbors glow clearest.';
    }
    if (currentSunElev <= 3) {
      return currentSunElev >= -1
        ? 'Golden hour on the horizon — warm low-angle light across terrain.'
        : 'Civil twilight outside — horizon glow and city lights below.';
    }
    if (nextSolar && nextSolar.kind === 'sunset') {
      return `Daylight outside. Sunset from the window in ~${formatDurationHM(
        Math.max(1, nextSolar.etaMinutes - curElapsed)
      )}.`;
    }
    return `Daylight outside · ${
      sunGlare.shadeSide === 'LEFT' ? 'Left' : 'Right'
    } windows stay cooler and glare-free.`;
  }, [celestial.moments, currentSunElev, flight.durationMinutes, flightProgressPct, sunGlare.shadeSide]);

  const elapsedMin = Math.round((flightProgressPct / 100) * flight.durationMinutes);
  const remainingMin = Math.max(0, flight.durationMinutes - elapsedMin);
  const flownMi = Math.round((flightProgressPct / 100) * flight.distanceMiles);
  const leftMi = Math.max(0, flight.distanceMiles - flownMi);
  const isReplayButton = flightProgressPct >= 99.2 && !isSimulating;

  const lifecycleToneCls =
    lifecycle.tone === 'emerald'
      ? 'bg-[#30D158]/16 border-[#30D158]/40 text-[#86EFAC]'
      : lifecycle.tone === 'amber'
      ? 'bg-[#FF9F0A]/16 border-[#FF9F0A]/40 text-[#FDE68A]'
      : lifecycle.tone === 'sky'
      ? 'bg-[#38BDF8]/14 border-[#38BDF8]/35 text-[#7DD3FC]'
      : 'bg-white/[0.08] border-white/15 text-white/75';

  // Shared Always-Visible Playback + Scrubber + ‹ POI › Stepper + 3D Window Bar (used in BOTH Half & Full!)
  const renderPinnedPlaybackAndPoiBar = (compact = false) => (
    <div className="flex items-center gap-1.5 sm:gap-2">
      {/* 1. Play / Pause / Replay */}
      <button
        type="button"
        onClick={handlePrimaryPlayOrReplay}
        aria-label={
          isReplayButton
            ? 'Replay flight from takeoff'
            : isSimulating
            ? 'Pause flight playback'
            : 'Play flight'
        }
        title={isReplayButton ? 'Replay flight' : isSimulating ? 'Pause' : 'Play'}
        className={`h-9 ${
          isReplayButton ? 'px-3 gap-1.5' : 'w-9'
        } rounded-full active:scale-95 flex items-center justify-center transition shrink-0 cursor-pointer font-bold text-xs ${
          isSimulating || isReplayButton
            ? 'bg-white text-black shadow-sm'
            : 'bg-white/[0.14] hover:bg-white/[0.22] text-white'
        }`}
      >
        {isReplayButton ? (
          <>
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Replay</span>
          </>
        ) : (
          <MorphIcon stateKey={isSimulating ? 'pause' : 'play'}>
            {isSimulating ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </MorphIcon>
        )}
      </button>

      {/* 2. 60fps Scrubber with Colored Left/Right/Both POI Dots */}
      <div className="flex-1 min-w-[72px] relative isolate flex items-center h-7">
        <div
          className="absolute left-0 right-0 h-1.5 rounded-full bg-white/[0.14] pointer-events-none overflow-hidden"
          aria-hidden="true"
        >
          <div
            ref={scrubberFillRef}
            className="h-full rounded-full bg-gradient-to-r from-[#30D158] via-[#38BDF8] to-[#30D158]"
            style={{ width: `${Math.max(0, Math.min(100, flightProgressPct))}%` }}
          />
        </div>
        {flight.pois.map((p) => {
          const leftPct = Math.max(3, Math.min(97, p.progressPct));
          const dotColor =
            p.side === 'LEFT'
              ? 'bg-[#38BDF8]'
              : p.side === 'RIGHT'
              ? 'bg-[#FF9F0A]'
              : 'bg-[#30D158]';
          return (
            <span
              key={p.id}
              aria-hidden="true"
              style={{ left: `${leftPct}%` }}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-2 h-2 rounded-full ring-1 ring-black/65 ${dotColor}`}
            />
          );
        })}
        <input
          ref={scrubberInputRef}
          type="range"
          min={0}
          max={100}
          step="any"
          value={flightProgressPct}
          onChange={(e) => onChangeProgress(Number(e.target.value))}
          className="scenic-ombre-slider relative z-20 w-full cursor-pointer"
          aria-label="Flight path progress"
        />
      </div>

      {/* 3. Always-Visible ‹ POI › Stepper Pill */}
      {stepperPois.length > 0 && (
        <div className="h-8 rounded-full bg-white/[0.09] border border-white/14 flex items-center px-0.5 shrink-0">
          <button
            type="button"
            onClick={(e) => handleStepPoiDelta(-1, e)}
            aria-label="Previous landmark"
            title="Previous landmark"
            className="w-7 h-7 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => handleStepPoiDelta(1, e)}
            title="Step to next landmark"
            className="px-1 text-[10.5px] font-mono-tabular font-bold text-white/90 whitespace-nowrap cursor-pointer"
          >
            {activeStepperIdx >= 0
              ? `${activeStepperIdx + 1}/${stepperPois.length}`
              : `POI (${stepperPois.length})`}
          </button>
          <button
            type="button"
            onClick={(e) => handleStepPoiDelta(1, e)}
            aria-label="Next landmark"
            title="Next landmark"
            className="w-7 h-7 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4. Back to Live chip when scrubbed away from real-time position */}
      {lifecycle.isScrubbedAwayFromLive && onSnapToLive && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSnapToLive();
          }}
          title="Snap back to live aircraft position"
          className="h-8 px-2.5 rounded-full bg-[#30D158]/22 hover:bg-[#30D158]/32 border border-[#30D158]/50 text-[#86EFAC] text-[10.5px] font-bold active:scale-95 transition shrink-0 whitespace-nowrap cursor-pointer"
        >
          ↩ Live
        </button>
      )}

      {/* 5. Speed multiplier (Full view) */}
      {!compact && onCyclePlaybackSpeed && (
        <button
          type="button"
          onClick={onCyclePlaybackSpeed}
          aria-label={`Playback speed ${playbackSpeed}x`}
          title="Playback speed (1x · 2x · 4x)"
          className={`h-8 px-2 rounded-full font-mono-tabular text-[10.5px] font-bold active:scale-95 transition shrink-0 cursor-pointer ${
            playbackSpeed > 1
              ? 'bg-[#38BDF8]/22 text-[#7DD3FC] border border-[#38BDF8]/40'
              : 'bg-white/[0.08] hover:bg-white/[0.16] text-white/80'
          }`}
        >
          {playbackSpeed}×
        </button>
      )}

      {/* 6. Explicit 3-Way Camera Pill (← L · Follow · R → — zero cryptic 5-tap eye cycle!) */}
      {onToggleWindowView && (
        <div className="h-8 rounded-full bg-white/[0.08] border border-white/14 p-0.5 flex items-center shrink-0">
          {(
            [
              { mode: 'LEFT' as const, label: 'L' },
              { mode: 'CHASE' as const, label: 'Follow' },
              { mode: 'RIGHT' as const, label: 'R' },
            ] as const
          ).map((opt) => {
            const active =
              windowViewSide === opt.mode ||
              (opt.mode === 'CHASE' && windowViewSide === 'AUTO');
            return (
              <button
                key={opt.mode}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleWindowView(active ? null : opt.mode);
                }}
                aria-label={`${opt.label} 3D camera view`}
                className={`h-7 px-2 rounded-full text-[10.5px] font-bold transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  // Shared Seat + Date/Sync Row (Reverse lives strictly in Flight Search — zero clutter here!)
  const renderSeatAndSyncRow = () => (
    <div className="flex items-center gap-1.5 flex-wrap">
      <button
        type="button"
        onClick={onOpenSeatPicker}
        className={`min-h-[34px] px-3.5 rounded-full text-[11.5px] font-bold flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap cursor-pointer ${
          seatConfirmed
            ? 'bg-white/[0.11] text-white border border-white/20 hover:bg-white/[0.17]'
            : 'bg-white text-black shadow-sm hover:bg-white/90'
        }`}
      >
        <Armchair className="w-3.5 h-3.5 shrink-0" />
        <span>
          {seatConfirmed
            ? `Seat ${flight.seat!.code} · ${
                flight.seat!.seatPositionLabel || (userSide === 'LEFT' ? 'Left Window' : 'Right Window')
              }`
            : flight.isRoutePreview || isUnsavedTransient
            ? 'Pick Seat & Save'
            : 'Pick Seat'}
        </span>
      </button>

      <button
        type="button"
        onClick={() => (onOpenDateSync ? onOpenDateSync() : onOpenSeatPicker())}
        title="Change flight date, departure time, or sync a real flight number"
        className={`min-h-[34px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 border active:scale-95 transition whitespace-nowrap cursor-pointer ${
          isRealSyncedFlight
            ? 'bg-[#30D158]/12 border-[#30D158]/35 text-[#86EFAC] hover:bg-[#30D158]/20'
            : 'bg-white/[0.07] border-white/14 text-white/85 hover:bg-white/[0.14]'
        }`}
      >
        <Calendar className="w-3 h-3 shrink-0" />
        <span>
          {formatCompactFlightDate(flight.departureTimeISO)} ·{' '}
          {isRealSyncedFlight ? 'Synced' : 'Sync Flight'}
        </span>
      </button>

      {(flight.isRoutePreview || isUnsavedTransient) && onLogPreviewFlight && (
        <button
          type="button"
          onClick={onLogPreviewFlight}
          className="min-h-[34px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1 bg-white/20 text-white border border-white/25 hover:bg-white/28 active:scale-95 transition whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3 h-3 shrink-0" />
          <span>Save</span>
        </button>
      )}
    </div>
  );

  // Shared Left vs Right Side Verdict Cards
  const renderVerdictCards = (compactHalf = false) => (
    <div className="grid grid-cols-2 gap-2.5 min-w-0 items-stretch">
      {(
        [
          {
            side: 'LEFT' as const,
            rating: leftRating,
            summary: flight.aiOverview.leftSideSummary,
            title: `← Left${windowLetters ? ` (${windowLetters.left})` : ''}`,
            dotCls: 'bg-[#38BDF8]',
          },
          {
            side: 'RIGHT' as const,
            rating: rightRating,
            summary: flight.aiOverview.rightSideSummary,
            title: `Right${windowLetters ? ` (${windowLetters.right})` : ''} →`,
            dotCls: 'bg-[#FF9F0A]',
          },
        ] as const
      ).map((card) => {
        const isUsersCard = seatConfirmed && userSide === card.side;
        const isBestCard = !seatConfirmed && recommendedSide === card.side;
        const sideSights = flight.pois
          .filter((p) => p.side === card.side || p.side === 'BOTH')
          .slice(0, 3);
        return (
          <button
            key={card.side}
            type="button"
            onClick={() => {
              applyPoiFilter(poiFilter === card.side ? 'all' : card.side);
              if (compactHalf && onExpandToFull) {
                onExpandToFull();
              }
            }}
            className={`flex flex-col justify-start items-stretch h-full text-left ios-glass-card rounded-[18px] ${
              compactHalf ? 'p-2.5 gap-1' : 'p-3 sm:p-3.5 gap-1.5'
            } transition active:scale-[0.98] cursor-pointer ${
              poiFilter === card.side
                ? '!border-white/55 bg-white/[0.1] opacity-100'
                : highlightedSide === card.side
                ? '!border-white/35 bg-white/[0.07]'
                : 'opacity-85 hover:opacity-100'
            }`}
          >
            <div className="flex items-start justify-between gap-1.5 w-full">
              <div className="min-w-0">
                <div className="text-[12.5px] sm:text-[13.5px] font-bold text-white leading-tight truncate">
                  {card.title}
                </div>
                <div
                  className={`text-[10px] font-semibold mt-0.5 ${
                    isUsersCard
                      ? 'text-white/90'
                      : Math.abs(leftRating - rightRating) < 0.35 && !seatConfirmed
                      ? 'text-white/65'
                      : isBestCard
                      ? 'text-[#30D158]'
                      : 'text-white/45'
                  }`}
                >
                  {isUsersCard
                    ? `Seat ${flight.seat!.code}`
                    : Math.abs(leftRating - rightRating) < 0.35 && !seatConfirmed
                    ? 'Either side'
                    : isBestCard
                    ? 'Best Side'
                    : `${sideSights.length} Sights`}
                </div>
              </div>
              <span
                key={`${card.side}-score-${ratingFlashNonce}`}
                className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold shrink-0 inline-flex items-center justify-center min-w-[34px] ${
                  isOptimizingRoute
                    ? 'bg-white/15 text-white/75 animate-pulse'
                    : getRatingBadgeStyle(card.rating)
                }`}
              >
                {isOptimizingRoute ? '···' : <RollingNumber value={card.rating.toFixed(1)} />}
              </span>
            </div>
            <p
              className={`text-[11px] text-white/75 leading-snug ${
                compactHalf ? 'line-clamp-2' : 'flex-1'
              }`}
            >
              {renderHighlightedSideSummary(card.summary, card.side)}
            </p>
            {!compactHalf && sideSights.length > 0 && (
              <ul className="hidden lg:block pt-2 border-t border-white/[0.08] space-y-1 overflow-hidden">
                {sideSights.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-1.5 text-[10.5px] text-white/70 leading-tight whitespace-nowrap truncate"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${card.dotCls} shrink-0`} />
                    <span className="truncate">{shortBulletName(p.name)}</span>
                  </li>
                ))}
              </ul>
            )}
          </button>
        );
      })}
    </div>
  );

  // =========================================================================
  // STATE 1: COLLAPSED ("Fly Bar" — 84px floating bar with Play + ‹ POI › + Scrubber)
  // =========================================================================
  if (dockDetent === 'pill') {
    const activeDistMi = activePoi ? Math.max(1, Math.round(activePoi.distanceNm * 1.15078)) : 0;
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
        className="relative h-full px-3 pb-4 pt-1 flex items-center justify-between gap-2 cursor-pointer select-none overflow-hidden"
      >
        {/* Bottom 60/120fps Scrubber Lane with Colored POI Dots */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-1.5 left-4 right-4 h-[14px] flex items-center z-20 touch-none"
        >
          <div aria-hidden="true" className="relative w-full h-[3.5px] rounded-full bg-white/[0.16]">
            <div
              ref={pillScrubberFillRef}
              className="h-full rounded-full bg-gradient-to-r from-[#30D158] via-[#38BDF8] to-[#30D158]"
              style={{ width: `${Math.max(0, Math.min(100, flightProgressPct))}%` }}
            />
            {flight.pois.map((poi) => {
              const dotCls =
                poi.side === 'LEFT'
                  ? 'bg-[#38BDF8]'
                  : poi.side === 'RIGHT'
                  ? 'bg-[#FF9F0A]'
                  : 'bg-[#30D158]';
              const clamped = Math.max(3, Math.min(97, poi.progressPct));
              return (
                <span
                  key={poi.id}
                  style={{ left: `${clamped}%` }}
                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[5px] h-[5px] rounded-full ring-[1.5px] ring-[#0E1623] ${dotCls}`}
                />
              );
            })}
            <span
              ref={pillScrubberThumbRef}
              style={{ left: `${Math.max(1.5, Math.min(98.5, flightProgressPct))}%` }}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)] ring-[1.5px] ring-black/75"
            />
          </div>
          <input
            ref={pillScrubberInputRef}
            type="range"
            min={0}
            max={100}
            step="any"
            value={flightProgressPct}
            onChange={(e) => onChangeProgress(Number(e.target.value))}
            aria-label="Scrub flight progress"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-30 touch-none"
          />
        </div>

        {/* Left: Play/Pause/Replay + Active Sight or Flight Title */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={handlePrimaryPlayOrReplay}
            aria-label={
              isReplayButton
                ? 'Replay flight'
                : isSimulating
                ? 'Pause flight playback'
                : 'Start flight playback'
            }
            className={`w-9 h-9 rounded-full active:scale-95 flex items-center justify-center shadow-sm transition shrink-0 ${
              isSimulating || isReplayButton
                ? 'bg-white text-black'
                : 'bg-white/[0.14] hover:bg-white/[0.22] text-white'
            }`}
          >
            {isReplayButton ? (
              <RotateCcw className="w-4 h-4" />
            ) : isSimulating ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-bold text-white tracking-tight leading-tight truncate">
              {activePoi ? simplifyLandmarkName(activePoi.name) : getFlightCompactTitle(flight)}
            </div>
            <div className="text-[10.5px] font-medium text-white/60 tracking-wide mt-0.5 truncate flex items-center gap-1">
              {activePoi ? (
                <>
                  <span
                    className={
                      activePoi.side === 'LEFT'
                        ? 'text-[#38BDF8] font-semibold'
                        : activePoi.side === 'RIGHT'
                        ? 'text-[#FF9F0A] font-semibold'
                        : 'text-[#30D158] font-semibold'
                    }
                  >
                    {activePoi.side === 'LEFT'
                      ? '← Left'
                      : activePoi.side === 'RIGHT'
                      ? 'Right →'
                      : '↔ Both'}
                  </span>
                  <span>· {activeDistMi} mi · {getFlightCompactTitle(flight)}</span>
                </>
              ) : (
                <>
                  {lifecycle.isLiveTracking && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] shrink-0" />
                  )}
                  <span className="truncate">
                    {flight.origin.iata} → {flight.destination.iata} ·{' '}
                    {isReplayButton
                      ? 'Complete · Tap ↺'
                      : `${formatDurationHM(remainingMin)} left`}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right: Always-Visible ‹ POI › Stepper + Back-to-Live / Window Eye + Close */}
        <div
          className="flex items-center gap-1.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          {lifecycle.isScrubbedAwayFromLive && onSnapToLive && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSnapToLive();
              }}
              className="h-8 px-2 rounded-full bg-[#30D158]/22 border border-[#30D158]/50 text-[#86EFAC] text-[10px] font-bold active:scale-95 transition whitespace-nowrap"
            >
              ↩ Live
            </button>
          )}

          {stepperPois.length > 0 && (
            <div className="h-8 rounded-full bg-white/[0.1] border border-white/15 flex items-center px-0.5">
              <button
                type="button"
                onClick={(e) => handleStepPoiDelta(-1, e)}
                aria-label="Previous landmark"
                className="w-6 h-6 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/90"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => handleStepPoiDelta(1, e)}
                className="px-1 text-[10px] font-mono-tabular font-bold text-white/90"
              >
                {activeStepperIdx >= 0
                  ? `${activeStepperIdx + 1}/${stepperPois.length}`
                  : `${stepperPois.length}`}
              </button>
              <button
                type="button"
                onClick={(e) => handleStepPoiDelta(1, e)}
                aria-label="Next landmark"
                className="w-6 h-6 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/90"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {onToggleWindowView && (
            <button
              type="button"
              onClick={handleCycleWindowView}
              aria-label="Toggle 3D Window View"
              className={`w-8 h-8 rounded-full active:scale-95 flex items-center justify-center transition ${
                windowViewSide
                  ? 'bg-white text-black'
                  : 'bg-white/[0.1] hover:bg-white/[0.18] text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close flight"
            className="w-8 h-8 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // STATE 2: HALF ("Preview & Decide" — Zero-Scroll Above-the-Fold Sheet!)
  // =========================================================================
  if (dockDetent === 'half') {
    return (
      <div className="flex flex-col h-full justify-between px-4 pt-1.5 pb-3.5 gap-2 overflow-hidden">
        {/* 1. Compact Header + Explicit Lifecycle/Sync Pill */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <AirlineEmblem
                airlineCode={flight.airlineCode}
                brandColor={flight.brandColor}
                size="md"
                isPreview={!isRealSyncedFlight}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h1 className="text-[18px] font-bold text-white tracking-tight leading-tight truncate">
                    {getFlightCompactTitle(flight)}
                  </h1>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${lifecycleToneCls}`}
                  >
                    {lifecycle.isLiveTracking && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] animate-pulse" />
                    )}
                    <span>{lifecycle.badgeLabel}</span>
                  </span>
                </div>
                <p className="text-[11px] text-white/60 leading-tight truncate mt-0.5">
                  {flight.origin.iata} → {flight.destination.iata} · {formatDurationHM(flight.durationMinutes)} ·{' '}
                  {plainEnglishSkyLine.split('—')[0].split('.')[0]}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => (onOpenShare ? onOpenShare() : onCopyRouteLink())}
                aria-label="Share flight"
                className="w-8 h-8 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white/85 transition cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close flight"
                className="w-8 h-8 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 2. 1-Tap Seat / Save & Date Sync Action Row */}
          {renderSeatAndSyncRow()}
        </div>

        {/* 3. Compact 2-Column Left vs. Right Verdict Cards */}
        {renderVerdictCards(true)}

        {/* 4. Always-Visible Pinned Playback + Scrubber + ‹ POI › + Clear Timeline/Fly Actions */}
        <div className="pt-1.5 border-t border-white/[0.08] space-y-2">
          {renderPinnedPlaybackAndPoiBar(true)}
          {onExpandToFull && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onExpandToFull}
                className="h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11.5px] font-semibold text-white/90 transition cursor-pointer"
              >
                Sights Timeline ({flight.pois.length})
              </button>
              <button
                type="button"
                onClick={handlePrimaryPlayOrReplay}
                className="h-8 rounded-full bg-white text-black hover:bg-white/90 text-[11.5px] font-bold transition cursor-pointer"
              >
                {isReplayButton ? 'Replay Flight' : isSimulating ? 'Pause Flight' : 'Fly Route'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // STATE 3: FULL ("Deep Dive" — Sticky Playback/POI Bar + Sky Arc + Timeline)
  // =========================================================================
  const latFixed = currentPose.lat.toFixed(4);
  const lonFixed = currentPose.lon.toFixed(4);
  const earthAltMeters = Math.max(500, Math.round(displayAltFt * 0.3048));
  const earthRangeMeters = Math.max(8000, Math.round(earthAltMeters * 3.2));
  const googleEarthUrl = `https://earth.google.com/web/@${latFixed},${lonFixed},${earthAltMeters}a,${earthRangeMeters}d,35y,${currentPose.headingDeg}h,55t,0r`;
  const compactFlightCode = (flight.flightNumber || '').replace(/\s+/g, '');
  const flightAwareUrl =
    flight.trustedSources?.find((s) => s.url.includes('flightaware'))?.url ??
    (hasRealFlightNumber(flight)
      ? `https://www.flightaware.com/live/flight/${encodeURIComponent(compactFlightCode)}`
      : `https://www.flightaware.com/live/findflight?origin=${flight.origin.iata}&destination=${flight.destination.iata}`);
  const flightRadarUrl =
    flight.trustedSources?.find((s) => s.url.includes('flightradar24'))?.url ??
    (hasRealFlightNumber(flight)
      ? `https://www.flightradar24.com/data/flights/${encodeURIComponent(compactFlightCode.toLowerCase())}`
      : `https://www.flightradar24.com/data/airports/${flight.origin.iata.toLowerCase()}`);

  // Compute curved Sky Arc plane coordinates (x: 18..282, quadratic Bezier peak y=16 at t=0.5 from y=54)
  const arcT = Math.max(0, Math.min(1, flightProgressPct / 100));
  const arcPlaneX = 18 + arcT * 264;
  const arcPlaneY = (1 - arcT) * (1 - arcT) * 54 + 2 * (1 - arcT) * arcT * 2 + arcT * arcT * 54;
  const arcSlopeDx = 264;
  const arcSlopeDy = 2 * (arcT - 0.5) * 104;
  const arcAngleDeg = (Math.atan2(arcSlopeDy, arcSlopeDx) * 180) / Math.PI + 90;
  const solarSunriseMoment = celestial.moments.find((m) => m.kind === 'sunrise' || m.kind === 'sunset');

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* 1. Sticky Top Header + Sticky Always-Visible Playback & ‹ POI › Bar */}
      <div className="px-4 pt-2 lg:pt-3.5 pb-2.5 border-b border-white/[0.08] space-y-2 shrink-0 bg-[#10131C]/90 backdrop-blur-xl z-20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <AirlineEmblem
              airlineCode={flight.airlineCode}
              brandColor={flight.brandColor}
              size="md"
              isPreview={!isRealSyncedFlight}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[18px] font-bold text-white tracking-tight leading-tight whitespace-nowrap">
                  {getFlightCompactTitle(flight)}
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap inline-flex items-center gap-1 ${lifecycleToneCls}`}
                >
                  {lifecycle.isLiveTracking && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] animate-pulse" />
                  )}
                  <span>{lifecycle.badgeLabel}</span>
                </span>
              </div>
              <p className="text-[11.5px] text-white/55 leading-tight truncate mt-0.5">
                {isRealSyncedFlight ? getFlightSubtitle(flight) : `${flight.origin.city} → ${flight.destination.city}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => (onOpenShare ? onOpenShare() : onCopyRouteLink())}
              aria-label="Share flight card"
              title="Share flight card"
              className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition cursor-pointer"
            >
              <Share2 className="w-4 h-4 -ml-0.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close flight"
              title="Close flight"
              className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sticky Always-Visible Play + Scrubber + ‹ POI › + Window Toggle */}
        {renderPinnedPlaybackAndPoiBar(false)}
      </div>

      {/* Scrollable Deep-Dive Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sheet-scroll px-4 py-3.5 space-y-3.5">
        {/* 2. Horizon-Style Visual Sky Arc + 3-Column Route & Live Telemetry Card */}
        <div className="ios-glass-card rounded-[22px] overflow-hidden border border-white/[0.1]">
          {/* Visual Sky Progress Arc */}
          <div
            className="relative h-[68px] w-full overflow-hidden"
            style={{
              background: sunGlare.isFullNight
                ? 'linear-gradient(180deg, #050814 0%, #0B1328 65%, #131F3A 100%)'
                : solarSunriseMoment
                ? 'linear-gradient(90deg, #070C1B 0%, #1B2440 42%, #9A4D2E 72%, #7CC2F5 100%)'
                : 'linear-gradient(180deg, #0C2242 0%, #1C4574 70%, #3A6EA5 100%)',
            }}
          >
            <svg viewBox="0 0 300 68" className="w-full h-full block" aria-hidden="true">
              {/* Subtle Night Stars */}
              {(sunGlare.isFullNight || Boolean(solarSunriseMoment)) &&
                [24, 52, 84, 118, 146, 178, 215, 254].map((sx, idx) => (
                  <circle
                    key={sx}
                    cx={sx}
                    cy={10 + ((idx * 17) % 26)}
                    r={idx % 3 === 0 ? 1.15 : 0.8}
                    fill="#FFFFFF"
                    opacity={solarSunriseMoment && sx > 180 ? 0.15 : 0.65}
                  />
                ))}
              {solarSunriseMoment && (
                <circle
                  cx={18 + (solarSunriseMoment.progressPct / 100) * 264}
                  cy={64}
                  r={14}
                  fill="#FDBA74"
                  opacity="0.45"
                />
              )}
              {/* Dotted Planned Trajectory Arc */}
              <path
                d="M 18 54 Q 150 2 282 54"
                fill="none"
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="1.8"
                strokeDasharray="2.5 5.5"
                strokeLinecap="round"
              />
              {/* Flown Warm Accent Dots Along Arc */}
              {Array.from({ length: 24 }, (_, idx) => {
                const t = idx / 23;
                if (t > arcT) return null;
                const x = 18 + t * 264;
                const y = (1 - t) * (1 - t) * 54 + 2 * (1 - t) * t * 2 + t * t * 54;
                return <circle key={idx} cx={x} cy={y} r={1.8} fill="#FB923C" />;
              })}
              <circle cx="18" cy="54" r="3" fill="#FB923C" />
              <circle cx="282" cy="54" r="3" fill="#0F172A" stroke="#FB923C" strokeWidth="1.5" />
              {/* Crisp Sculpted Aircraft Along Arc */}
              <g transform={`translate(${arcPlaneX.toFixed(1)}, ${arcPlaneY.toFixed(1)}) rotate(${arcAngleDeg.toFixed(1)}) scale(0.56)`}>
                <path
                  d="M0 -13 C1.2 -13 2 -10.5 2.1 -6.5 L2.2 -2 L12.5 4.2 L12.5 6.2 L2.1 2.8 L1.8 9.2 L6 12.2 L6 13.8 L0 12.1 L-6 13.8 L-6 12.2 L-1.8 9.2 L-2.1 2.8 L-12.5 6.2 L-12.5 4.2 L-2.2 -2 L-2.1 -6.5 C-2 -10.5 -1.2 -13 0 -13 Z"
                  fill="#FFFFFF"
                />
              </g>
            </svg>
          </div>

          <div className="p-3.5 space-y-3">
            {/* 3-Column Route Header: ORIG — FLIGHT — DEST */}
            <div className="grid grid-cols-3 items-start gap-2">
              <div>
                <div className="text-[22px] font-bold text-white tracking-tight leading-none">
                  {flight.origin.iata}
                </div>
                <div className="text-[11px] text-white/65 mt-1 truncate">{flight.origin.city}</div>
                <div className="text-[10px] font-mono-tabular text-white/45 mt-0.5">
                  {flownMi.toLocaleString()} mi flown
                </div>
              </div>

              <div className="text-center">
                <div className="text-[16px] font-bold text-white tracking-tight leading-tight truncate">
                  {hasRealFlightNumber(flight)
                    ? flight.flightNumber
                    : `${flight.origin.iata}–${flight.destination.iata}`}
                </div>
                <div className="text-[11px] text-white/65 mt-0.5 truncate">
                  {flight.airlineName}
                </div>
                <div className="text-[10px] text-white/45 mt-0.5 truncate">
                  {flight.aircraftType || 'Commercial Jet'}
                </div>
              </div>

              <div className="text-right">
                <div className="text-[22px] font-bold text-white tracking-tight leading-none">
                  {flight.destination.iata}
                </div>
                <div className="text-[11px] text-white/65 mt-1 truncate">{flight.destination.city}</div>
                <div className="text-[10px] font-mono-tabular text-white/45 mt-0.5">
                  {leftMi.toLocaleString()} mi left
                </div>
              </div>
            </div>

            {/* Clean 1-Line Route Status + Outside Sky Summary (no duplicate Altitude/Speed/Heading block!) */}
            <div className="pt-2.5 border-t border-white/[0.08] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13.5px] font-bold text-white leading-snug">
                  {lifecycle.headline}
                </div>
                {lifecycle.isScrubbedAwayFromLive && onSnapToLive && (
                  <button
                    type="button"
                    onClick={onSnapToLive}
                    className="px-2.5 py-1 rounded-full bg-[#30D158]/20 border border-[#30D158]/45 text-[#86EFAC] text-[10.5px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    ↩ Back to Live
                  </button>
                )}
              </div>
              <p className="text-[11.5px] text-white/70 leading-snug">{plainEnglishSkyLine}</p>
            </div>
          </div>
        </div>

        {/* 3. Editable Seat & Date / Live Sync Row */}
        {renderSeatAndSyncRow()}

        {/* 4. Left vs. Right Verdict Cards */}
        <section>{renderVerdictCards(false)}</section>

        {/* 5. Chronological Sights Timeline */}
        <section className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-1.5 px-1 flex-wrap">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white/60">
              Timed Sights ({flight.pois.length})
            </h2>
            <div className="flex items-center gap-1.5">
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                {(
                  [
                    { compact: true, label: 'Compact' },
                    { compact: false, label: 'Cards' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.label}
                    type="button"
                    onClick={() => setTimelineCompact(mode.compact)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold transition cursor-pointer ${
                      timelineCompact === mode.compact
                        ? 'bg-white text-black'
                        : 'text-white/55 hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                {[
                  { id: 'all', label: 'All' },
                  {
                    id: 'LEFT',
                    label: seatConfirmed && userSide === 'LEFT' ? '← Mine' : '← L',
                  },
                  {
                    id: 'RIGHT',
                    label: seatConfirmed && userSide === 'RIGHT' ? 'Mine →' : 'R →',
                  },
                ].map((tab) => {
                  const isActiveTab =
                    poiFilter === tab.id || (poiFilter === 'mine' && userSide === tab.id);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => applyPoiFilter(tab.id as typeof poiFilter)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold transition cursor-pointer ${
                        isActiveTab
                          ? 'bg-white/[0.18] text-white'
                          : 'text-white/55 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="relative pl-5 space-y-2.5">
            <div className="absolute left-[7px] top-3 bottom-3 w-px bg-white/15" />

            {(() => {
              const originTz = resolveAirportTimezone(
                flight.origin.lat,
                flight.origin.lon,
                flight.origin.timezone
              );
              const destTz = resolveAirportTimezone(
                flight.destination.lat,
                flight.destination.lon,
                flight.destination.timezone
              );
              const tzDiffers = Boolean(originTz && destTz && originTz !== destTz);
              const getTzShort = (tz?: string, utcMs?: number | null): string => {
                if (!tz) return '';
                try {
                  const parts = new Intl.DateTimeFormat('en-US', {
                    timeZone: tz,
                    timeZoneName: 'short',
                  }).formatToParts(new Date(utcMs ?? Date.now()));
                  return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
                } catch {
                  return '';
                }
              };
              const depMs = getFlightDepartureMs(flight);
              const arrMs = getFlightEndMs(flight);
              const originTzTag = tzDiffers ? getTzShort(originTz, depMs) : '';
              const destTzTag = tzDiffers ? getTzShort(destTz, arrMs ?? depMs) : '';
              const formatClockLocal = (utcMs: number): string => {
                try {
                  const base = new Intl.DateTimeFormat('en-US', {
                    timeZone: originTz || destTz || undefined,
                    hour: 'numeric',
                    minute: '2-digit',
                    hour12: true,
                  }).format(new Date(utcMs));
                  return originTzTag ? `${base} ${originTzTag}` : base;
                } catch {
                  const d = new Date(utcMs);
                  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                }
              };

              const timelineItems: Array<
                | { kind: 'poi'; progressPct: number; etaMinutes: number; poi: ScenicPOI }
                | {
                    kind: 'celestial';
                    progressPct: number;
                    etaMinutes: number;
                    moment: (typeof celestial.moments)[number];
                  }
              > = [
                ...filteredPois.map((poi) => ({
                  kind: 'poi' as const,
                  progressPct: poi.progressPct,
                  etaMinutes: poi.etaMinutes,
                  poi,
                })),
                ...celestial.moments
                  .filter((m) => {
                    if (poiFilter === 'LEFT') return m.side === 'LEFT' || m.side === 'AHEAD';
                    if (poiFilter === 'RIGHT') return m.side === 'RIGHT' || m.side === 'AHEAD';
                    return true;
                  })
                  .map((moment) => ({
                    kind: 'celestial' as const,
                    progressPct: moment.progressPct,
                    etaMinutes: moment.etaMinutes,
                    moment,
                  })),
              ].sort((a, b) => a.progressPct - b.progressPct);

              const isFlightUnderway = flightProgressPct > 0.5;
              let primaryInProgressPoiId: string | null = null;
              if (isFlightUnderway) {
                let bestDist = Infinity;
                for (const p of filteredPois) {
                  const halfPct =
                    flight.durationMinutes > 0
                      ? Math.min(3.2, Math.max(1.5, ((p.visibilityWindowMin || 5) / flight.durationMinutes) * 42))
                      : 2.5;
                  const dist = Math.abs(flightProgressPct - p.progressPct);
                  if (dist <= halfPct && dist < bestDist) {
                    bestDist = dist;
                    primaryInProgressPoiId = p.id;
                  }
                }
              }

              const renderedItems = timelineItems.map((entry) => {
                if (entry.kind === 'celestial') {
                  const m = entry.moment;
                  const sideTag =
                    m.side === 'LEFT' ? '← Left' : m.side === 'RIGHT' ? 'Right →' : 'Ahead';
                  return (
                    <div
                      key={m.id}
                      onClick={() => onChangeProgress(m.progressPct)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onChangeProgress(m.progressPct);
                        }
                      }}
                      className={`relative rounded-[14px] px-3 py-2 flex items-center justify-between gap-2 transition cursor-pointer ${
                        m.kind === 'aurora'
                          ? 'bg-[#30D158]/[0.09] border border-[#30D158]/30 hover:bg-[#30D158]/[0.14]'
                          : m.isHorizonHighlight
                          ? 'bg-[#FF9F0A]/[0.09] border border-[#FF9F0A]/30 hover:bg-[#FF9F0A]/[0.14]'
                          : 'bg-white/[0.035] border border-white/[0.07] hover:bg-white/[0.07]'
                      }`}
                    >
                      <span
                        className={`absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-4 ring-[#161619] ${
                          m.kind === 'aurora'
                            ? 'bg-[#30D158]'
                            : m.kind === 'sunrise' || m.kind === 'sunset'
                            ? 'bg-[#FF9F0A]'
                            : 'bg-[#A5B4FC]'
                        }`}
                      />
                      <div className="flex items-center gap-2 min-w-0">
                        {m.kind === 'aurora' ? (
                          <Sparkles className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                        ) : m.kind === 'sunrise' ? (
                          <Sunrise className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                        ) : m.kind === 'sunset' ? (
                          <Sunset className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
                        ) : (
                          <Moon className="w-3.5 h-3.5 text-[#A5B4FC] shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-white truncate">{m.label}</span>
                        <span className="text-[10.5px] font-medium text-white/55 whitespace-nowrap">
                          · {sideTag}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono-tabular text-white/60 shrink-0">
                        {timelineCompact
                          ? formatClockLocal(getCrossingTimestampMs(flight, m.progressPct))
                          : formatDurationHM(m.etaMinutes)}
                      </span>
                    </div>
                  );
                }

                const poi = entry.poi;
                const isSelected = selectedPoiId === poi.id;
                const isMySide = userSide ? poi.side === userSide || poi.side === 'BOTH' : true;
                const windowHalfPct =
                  flight.durationMinutes > 0
                    ? Math.min(3.2, Math.max(1.5, ((poi.visibilityWindowMin || 5) / flight.durationMinutes) * 42))
                    : 2.5;
                const isInProgress = isFlightUnderway && poi.id === primaryInProgressPoiId;
                const isPassed =
                  isFlightUnderway &&
                  !isInProgress &&
                  flightProgressPct > poi.progressPct + windowHalfPct;
                const deltaMin = Math.round(poi.etaMinutes - elapsedMin);
                const timingLabel = !isFlightUnderway
                  ? formatDurationHM(poi.etaMinutes)
                  : isInProgress
                  ? 'Passing now'
                  : isPassed
                  ? `${formatDurationHM(Math.abs(deltaMin))} ago`
                  : `In ${formatDurationHM(Math.abs(deltaMin))}`;
                const poiAlt = estimateFlightAltitude(flight, poi.progressPct);
                const thumbSrc = getPoiThumbnailUrl(poi);
                const isDimmedCard = !isMySide;
                const distMi = poi.distanceNm > 0 ? Math.max(1, Math.round(poi.distanceNm * 1.15078)) : 0;

                const dotColor =
                  poi.side === 'LEFT'
                    ? 'bg-[#0A84FF]'
                    : poi.side === 'RIGHT'
                    ? 'bg-[#FF9F0A]'
                    : 'bg-[#30D158]';

                if (timelineCompact) {
                  const clockStr = formatClockLocal(getCrossingTimestampMs(flight, poi.progressPct));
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
                      className={`relative rounded-[14px] px-3 py-2 flex items-center justify-between gap-2 transition cursor-pointer ios-glass-card ${
                        isInProgress
                          ? '!border-[#30D158]/50 !bg-[#30D158]/[0.09]'
                          : isSelected
                          ? '!bg-white/[0.14] !border-white/30'
                          : isPassed
                          ? 'opacity-55 hover:opacity-90'
                          : 'hover:bg-white/[0.09]'
                      }`}
                    >
                      <span
                        className={`absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-4 ring-[#161619] ${
                          isSelected || isInProgress
                            ? 'bg-[#30D158]'
                            : isPassed
                            ? 'bg-white/30'
                            : dotColor
                        }`}
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                          <span
                            className={
                              poi.side === 'LEFT'
                                ? 'text-[#38BDF8]'
                                : poi.side === 'RIGHT'
                                ? 'text-[#FF9F0A]'
                                : 'text-[#30D158]'
                            }
                          >
                            {poi.side === 'LEFT' ? '← Left' : poi.side === 'RIGHT' ? 'Right →' : '↔ Both'}
                          </span>
                          <span className="text-white/35">·</span>
                          <span className="text-white/55 font-mono-tabular normal-case font-normal">
                            {timingLabel}
                            {distMi > 0 ? ` · ${distMi} mi` : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <PoiCategoryIcon category={poi.category} name={poi.name} className="w-3.5 h-3.5 shrink-0" />
                          <span className="text-[12.5px] font-semibold text-white truncate">
                            {simplifyLandmarkName(poi.name)}
                          </span>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono-tabular font-medium text-white/70 shrink-0">
                        {clockStr}
                      </span>
                    </div>
                  );
                }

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
                    className={`relative rounded-[20px] p-3.5 min-w-0 max-w-full transition cursor-pointer ios-glass-card ${
                      isSelected
                        ? '!bg-white/[0.13] !border-white/65'
                        : isInProgress
                        ? '!border-[#30D158]/55 !bg-[#30D158]/[0.08]'
                        : isPassed
                        ? 'opacity-55 hover:opacity-90'
                        : isDimmedCard
                        ? 'opacity-55 hover:opacity-85'
                        : 'hover:bg-white/[0.09]'
                    }`}
                  >
                    <span
                      className={`absolute left-[-13.5px] -translate-x-1/2 top-5 w-3 h-3 rounded-full ring-4 ring-[#161619] ${
                        isSelected || isInProgress
                          ? 'bg-[#30D158]'
                          : isPassed
                          ? 'bg-white/30'
                          : dotColor
                      }`}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/55">
                          <span
                            className={`font-semibold ${
                              poi.side === 'LEFT'
                                ? 'text-[#38BDF8]'
                                : poi.side === 'RIGHT'
                                ? 'text-[#FF9F0A]'
                                : 'text-[#30D158]'
                            }`}
                          >
                            {poi.side === 'BOTH'
                              ? '↔ Both Windows'
                              : poi.side === 'LEFT'
                              ? '← Left Window'
                              : 'Right Window →'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={`font-mono-tabular ${isInProgress ? 'text-[#30D158] font-bold' : ''}`}>
                            {timingLabel}
                          </span>
                          {distMi > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-white/70">{distMi} mi</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-white/60">{poiAlt.formattedFt}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <PoiCategoryIcon category={poi.category} name={poi.name} badge />
                          <h4 className="text-sm font-bold text-white leading-snug">
                            {simplifyLandmarkName(poi.name)}
                          </h4>
                        </div>
                      </div>

                      {onOpenShare && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenShare(poi);
                          }}
                          aria-label={`Share ${poi.name}`}
                          className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition shrink-0 cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-start gap-3">
                      <PoiThumbnail
                        src={thumbSrc}
                        alt={poi.name}
                        wikiTitle={poi.wikiTitle}
                        category={poi.category}
                        onExpand={(resolvedUrl) =>
                          onExpandPhoto({
                            url: resolvedUrl,
                            title: poi.name,
                            subtitle: `${
                              poi.side === 'BOTH'
                                ? 'Visible Both Sides'
                                : `Look ${poi.side === 'LEFT' ? 'Left' : 'Right'}`
                            } · ${formatWhenToLook(poi.etaMinutes, flight.durationMinutes, poi.distanceNm)}`,
                            tip: poi.photographyTip,
                          })
                        }
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-xs text-white/85 leading-relaxed break-words">{poi.summary}</p>
                        {(() => {
                          const geom = computePoiViewingGeometry(flight, poi);
                          return (
                            <div className="text-[10.5px] text-white/55 leading-snug flex flex-wrap items-center gap-x-1.5 pt-0.5">
                              <span className="font-medium text-white/75">{geom.angleLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span>{geom.lightingTag}</span>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                );
              });

              return (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onStartFromProgress ? onStartFromProgress(0, '__origin__') : onRestartFlight()
                    }
                    className="relative w-full rounded-full px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] flex items-center justify-between text-[11px] transition cursor-pointer"
                  >
                    <span className="absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white ring-4 ring-[#161619]" />
                    <span className="font-semibold text-white flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5 text-white shrink-0" />
                      Takeoff · {flight.origin.iata}
                    </span>
                    <span className="font-mono-tabular text-white/75">
                      {flight.departureLocalLabel}
                      {originTzTag ? ` ${originTzTag}` : ''}
                    </span>
                  </button>

                  {renderedItems}

                  <button
                    type="button"
                    onClick={() =>
                      onStartFromProgress ? onStartFromProgress(94, '__dest__') : onChangeProgress(94)
                    }
                    className="relative w-full rounded-full px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] flex items-center justify-between text-[11px] transition cursor-pointer"
                  >
                    <span className="absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white ring-4 ring-[#161619]" />
                    <span className="font-semibold text-white flex items-center gap-1.5">
                      <ArrowDownRight className="w-3.5 h-3.5 text-white shrink-0" />
                      Landing · {flight.destination.iata}
                    </span>
                    <span className="font-mono-tabular text-white/75">
                      {flight.arrivalLocalLabel}
                      {destTzTag ? ` ${destTzTag}` : ''}
                    </span>
                  </button>
                </>
              );
            })()}
          </div>

          <WhenToLookChart
            flight={flight}
            flightProgressPct={flightProgressPct}
            onChangeProgress={onChangeProgress}
          />

          {/* Promoted Altitude Profile With Generous Headroom, Emerald Climb/Descent Viewing Zones & Clickable POI Dots */}
          {(() => {
            const cruiseAlt = Math.max(10000, flight.cruiseAltitudeFt || 35000);
            // Extra headroom above cruise (1.85x) so the altitude curve sits cleanly with generous sky space above!
            const ceilAlt = Math.max(54000, Math.round(cruiseAlt * 1.85));
            const pts: string[] = [];
            for (let i = 0; i <= 40; i++) {
              const p = (i / 40) * 100;
              const a = estimateFlightAltitude(flight, p).altitudeFt;
              const x = (p / 100) * 280;
              const y = 76 - Math.min(1, a / ceilAlt) * 46;
              pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
            }
            const curX = (flightProgressPct / 100) * 280;
            const curY = 76 - Math.min(1, displayAltFt / ceilAlt) * 46;
            const bounds = computeVerticalProfileBounds(flight);
            const climbStop = Math.max(4, Math.min(46, Math.round(bounds.climbEndPct)));
            const descentStop = Math.max(54, Math.min(96, Math.round(bounds.descentStartPct)));
            return (
              <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-white">Altitude Profile</span>
                  <span className="font-mono-tabular text-white/60">
                    {displayAltFt.toLocaleString()} ft · {altEstimate.phase}
                  </span>
                </div>
                <svg viewBox="0 0 280 84" className="w-full h-[78px] overflow-visible">
                  <defs>
                    <linearGradient id="wsAltMainStroke" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#30D158" />
                      <stop offset={`${climbStop}%`} stopColor="#38BDF8" />
                      <stop offset={`${descentStop}%`} stopColor="#38BDF8" />
                      <stop offset="100%" stopColor="#30D158" />
                    </linearGradient>
                  </defs>
                  <line x1="0" y1="76" x2="280" y2="76" stroke="rgba(255,255,255,0.12)" />
                  <path
                    d={pts.join(' ')}
                    fill="none"
                    stroke="url(#wsAltMainStroke)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                  {flight.pois.map((p) => {
                    const pa = estimateFlightAltitude(flight, p.progressPct).altitudeFt;
                    const px = (p.progressPct / 100) * 280;
                    const py = 76 - Math.min(1, pa / ceilAlt) * 46;
                    const dotFill =
                      p.side === 'LEFT' ? '#38BDF8' : p.side === 'RIGHT' ? '#FF9F0A' : '#30D158';
                    return (
                      <circle
                        key={`alt-dot-${p.id}`}
                        cx={px.toFixed(1)}
                        cy={py.toFixed(1)}
                        r={selectedPoiId === p.id ? 4.2 : 2.8}
                        fill={dotFill}
                        stroke="#0B0D12"
                        strokeWidth="1.1"
                        className="cursor-pointer"
                        onClick={() => onSelectPoi(p)}
                      >
                        <title>{p.name}</title>
                      </circle>
                    );
                  })}
                  <circle cx={curX.toFixed(1)} cy={curY.toFixed(1)} r="4" fill="#FFFFFF" stroke="#0B0D12" strokeWidth="1.4" />
                </svg>
                <div className="flex items-center justify-between text-[10px] text-white/50">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-0.5 bg-[#30D158] rounded-full" />
                    <span>Climb &amp; descent (best views)</span>
                  </span>
                  <span className="font-mono-tabular">
                    Cruise {Math.round(cruiseAlt / 1000)}k ft
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Promoted Dynamic Cabin Sun & Moon Compass */}
          <CabinSunDial
            flight={flight}
            flightProgressPct={flightProgressPct}
            sunGlare={sunGlare}
            recommendedSide={recommendedSide}
            onChangeProgress={onChangeProgress}
          />
        </section>

        {/* 6. Compact Collapsed Details (Provenance, Aircraft & External Links — Zero Cloud Cover Clutter) */}
        <section className="space-y-2 pt-1">
          <div className="ios-glass-card rounded-[18px] overflow-hidden">
            <button
              type="button"
              onClick={() => setTripDetailsExpanded((v) => !v)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">Trip, Aircraft &amp; Trackers</div>
                <div className="text-[10.5px] text-white/55 truncate mt-0.5">
                  {pathTrust.label} · {flight.aircraftType || 'Commercial jet'}
                  {getRealRegistration(flight) ? ` · ${getRealRegistration(flight)}` : ''}
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-white/55 shrink-0 transition-transform duration-200 ${
                  tripDetailsExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            {tripDetailsExpanded && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-white/[0.08] space-y-3">
                <div className="text-[11px] text-white/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">Path source</span>
                    <span className="font-semibold text-white">
                      {pathTrust.label} · {pathTrust.detail}
                    </span>
                  </div>
                  {flight.howWeKnow && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white/50">Route verification</span>
                      <span className="text-white/85 text-right">{flight.howWeKnow}</span>
                    </div>
                  )}
                  {windApproach && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white/50">Active arrival runway</span>
                      <span className="text-white/85 text-right">{windApproach.runwayLabel}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">Aurora Kp</span>
                    <span className="font-mono-tabular text-white/85">
                      Kp {auroraForecast.kpIndex.toFixed(1)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1 border-t border-white/[0.07]">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">
                      {flight.aircraftType || 'Aircraft unconfirmed'}
                    </div>
                    <div className="text-[10.5px] text-white/55 font-mono-tabular mt-0.5">
                      {getRealRegistration(flight)
                        ? `${getRealRegistration(flight)} · ${flight.distanceMiles.toLocaleString()} mi`
                        : `${flight.distanceMiles.toLocaleString()} mi`}
                    </div>
                  </div>
                  <AircraftLiveryRender airlineCode={flight.airlineCode} brandColor={flight.brandColor} />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                  <a
                    href={googleEarthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline font-medium"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Google Earth</span>
                  </a>
                  <a
                    href={flightAwareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline font-medium"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>FlightAware</span>
                  </a>
                  <a
                    href={flightRadarUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline font-medium"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Flightradar24</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 7. Bottom Footer Actions */}
        <div className="pt-2 pb-2 flex items-center justify-between gap-2 border-t border-white/[0.08]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onAddAnotherFlight}
              className="h-9 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Find Flight</span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteFlight(flight.id)}
              className="h-9 px-3 rounded-full bg-white/[0.05] text-xs font-medium text-white/60 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onCopyRouteLink}
            className="h-9 px-4 rounded-full bg-white hover:bg-white/90 active:scale-95 text-black text-xs font-bold flex items-center gap-1.5 transition shrink-0 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
};
