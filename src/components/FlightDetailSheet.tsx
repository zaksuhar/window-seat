import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ArrowUpRight,
  ArrowRight,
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
  Cloud,
  CloudRain,
  Sparkles,
  ExternalLink,
  Plus,
  Eye,
  Globe,
  ChevronDown,
  Sunrise,
} from 'lucide-react';
import type {
  FlightRecord,
  ScenicPOI,
} from '../types/flight';
import { getPoiThumbnailUrl } from '../data/poiImages';
import { computeVerticalProfileBounds, estimateFlightAltitude } from '../utils/altitude';
import { getFlightDepartureMs, getFlightEndMs } from '../utils/flightSchedule';
import { resolveAirportTimezone } from '../utils/flightTime';
import { computeRouteCelestialMoments } from '../utils/celestial';
import { buildFlightTrackCoords, getPlanePosition } from '../utils/flightTrack';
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
import { simplifyLandmarkName } from '../utils/landmarkNames';
import { getPoiGoogleSearchUrl } from '../utils/poiSearch';
import { getRatingBadgeStyle } from '../utils/liveRouteIntelligence';
import {
  computeRouteSunGlare,
  getCrossingTimestampMs,
  summarizeFlightWeather,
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
  onChangeProgress: (pct: number) => void;
  onToggleSimulate: () => void;
  onRestartFlight: () => void;
  onStartFromProgress?: (pct: number, stopId?: '__origin__' | '__dest__') => void;
  onToggleFollowPlane: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onExpandPhoto: (photo: ExpandedPhotoState) => void;
  onOpenSeatPicker: () => void;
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
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function getCabinAndWindowSpecs(aircraftType: string, airlineCode: string): {
  windowSpec: string;
  windowNote: string;
  pitchSpec: string;
  pitchNote: string;
  wifiSpec: string;
  wifiNote: string;
  starlinkUrl: string;
  hasStarlink: boolean;
} {
  const ac = (aircraftType || '').toUpperCase();
  const al = (airlineCode || '').toUpperCase();

  let windowSpec = '13.5" · Shade';
  let windowNote = 'Standard oval';
  let pitchSpec = '30–32" Econ';
  let pitchNote = '34"+ Extra';

  if (ac.includes('787') || ac.includes('DREAMLINER')) {
    windowSpec = 'Large dimmable';
    windowNote = 'Electrochromic';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  } else if (ac.includes('350')) {
    windowSpec = 'Widebody window';
    windowNote = 'Panoramic family';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  } else if (ac.includes('737')) {
    windowSpec = 'Standard oval';
    windowNote = 'Verify layout on aeroLOPA';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  } else if (ac.includes('321') || ac.includes('320') || ac.includes('319')) {
    windowSpec = 'Standard oval';
    windowNote = 'Verify layout on aeroLOPA';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  } else if (ac.includes('220')) {
    windowSpec = 'Large narrowbody';
    windowNote = '2-3 family layout';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  } else if (ac.includes('777') || ac.includes('330')) {
    windowSpec = 'Widebody window';
    windowNote = 'Verify layout on aeroLOPA';
    pitchSpec = 'Check airline';
    pitchNote = 'Varies by cabin';
  }

  let wifiSpec = 'Check airline';
  let wifiNote = 'Varies by aircraft';
  let hasStarlink = false;
  let starlinkUrl = 'https://www.starlink.com/aviation';

  if (al === 'HA') {
    wifiSpec = 'Starlink equipped';
    wifiNote = 'Most mainline aircraft';
    hasStarlink = true;
    starlinkUrl = 'https://www.hawaiianairlines.com/our-services/in-flight-services/starlink-wi-fi';
  } else if (al === 'UA') {
    wifiSpec = 'Starlink rollout';
    wifiNote = 'Select fleet';
    hasStarlink = true;
    starlinkUrl = 'https://www.united.com/en/us/fly/travel/inflight/wifi.html';
  } else if (al === 'AS') {
    wifiSpec = 'In-flight Wi-Fi';
    wifiNote = 'Check flight details';
    starlinkUrl = 'https://www.alaskaair.com/content/travel-info/flight-experience/inflight-entertainment/wifi';
  } else if (al === 'DL') {
    wifiSpec = 'Delta Sync Wi-Fi';
    wifiNote = 'Most mainline flights';
    starlinkUrl = 'https://www.delta.com/us/en/onboard/inflight-entertainment/onboard-wifi';
  } else if (al === 'B6') {
    wifiSpec = 'Fly-Fi';
    wifiNote = 'Gate-to-gate';
    starlinkUrl = 'https://www.jetblue.com/flying-with-us/wifi';
  } else if (al === 'QR') {
    wifiSpec = 'Starlink rollout';
    wifiNote = 'Select widebodies';
    hasStarlink = true;
    starlinkUrl = 'https://www.qatarairways.com/en/onboard/connectivity.html';
  }

  return {
    windowSpec,
    windowNote,
    pitchSpec,
    pitchNote,
    wifiSpec,
    wifiNote,
    starlinkUrl,
    hasStarlink,
  };
}

function shortBulletName(name: string): string {
  const trimmed = name.split(/\s*[&–—,]\s*/)[0].trim();
  return trimmed.length > 0 ? trimmed : name;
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
  onChangeSunPreference: _onChangeSunPreference,
  onExpandToHalf,
  onChangeProgress,
  onToggleSimulate,
  onRestartFlight,
  onStartFromProgress,
  onSelectPoi,
  onExpandPhoto,
  onOpenSeatPicker,
  onReverseRoute,
  onCopyRouteLink,
  onOpenShare,
  onDownloadOfflinePack: _onDownloadOfflinePack,
  onTriggerPoiAlert: _onTriggerPoiAlert,
  onAddAnotherFlight,
  onDeleteFlight,
  onClose,
  windowViewSide = null,
  onToggleWindowView,
  onLogPreviewFlight,
  liveTrack = null,
  onSnapToLive,
  onSideFilterChange,
  connectivityLabel,
  connectivityKind,
  onOpenConnectivity,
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
  const weatherDetailsRef = useRef<HTMLElement | null>(null);
  const scrubberFillRef = useRef<HTMLDivElement | null>(null);
  const scrubberInputRef = useRef<HTMLInputElement | null>(null);
  const pillScrubberFillRef = useRef<HTMLDivElement | null>(null);
  const pillScrubberThumbRef = useRef<HTMLSpanElement | null>(null);
  const pillScrubberInputRef = useRef<HTMLInputElement | null>(null);
  const [flightInfoExpanded, setFlightInfoExpanded] = useState<boolean>(true);
  const [showMoreFlightInfo, setShowMoreFlightInfo] = useState<boolean>(true);
  const celestial = useMemo(
    () => computeRouteCelestialMoments(flight, auroraForecast.kpIndex),
    [flight, auroraForecast.kpIndex]
  );

  // Keep both full-sheet & collapsed-pill scrubber bars gliding at locked 60/120fps directly from flightPlaybackStore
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

  const seatConfirmed = !!flight.seat?.confirmedBeforeTakeoff;
  const userSide = flight.seat?.side ?? null;
  const windowLetters = useMemo(() => getKnownAircraftWindowLetters(flight), [flight]);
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

  // Highlight POI landmark names directly inside Left/Right summary text using Left blue / Right orange
  // (gives mobile cards the same landmark color clarity as desktop's colored bullets without adding bullets)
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
        ? 'text-[#38BDF8] font-medium lg:text-white/75 lg:font-normal'
        : 'text-[#FF9F0A] font-medium lg:text-white/75 lg:font-normal';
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

  // Highlight user's confirmed seat side if set; otherwise highlight only the recommended side
  const highlightedSide = seatConfirmed && userSide ? userSide : recommendedSide;

  const avgCloudPct = Math.round(
    (routeWeather.origin.cloudCoverPct +
      routeWeather.midpoint.cloudCoverPct +
      routeWeather.destination.cloudCoverPct) /
      3
  );

  const sideLetter = seatConfirmed
    ? flight.seat!.side === 'LEFT'
      ? 'L'
      : 'R'
    : recommendedSide === 'LEFT'
    ? 'L'
    : 'R';
  const headerSightCount =
    seatConfirmed && userSide
      ? flight.pois.filter((p) => p.side === userSide || p.side === 'BOTH').length
      : flight.pois.length;

  // Dynamic route bearing & live speed/distance for Aviation Information
  const routeHeadingDeg = useMemo(() => {
    const toRad = Math.PI / 180;
    const lat1 = flight.origin.lat * toRad;
    const lat2 = flight.destination.lat * toRad;
    const dLon = (flight.destination.lon - flight.origin.lon) * toRad;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x =
      Math.cos(lat1) * Math.sin(lat2) -
      Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
  }, [flight.origin.lat, flight.origin.lon, flight.destination.lat, flight.destination.lon]);

  const headingCardinal = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][
    Math.round(routeHeadingDeg / 45) % 8
  ];

  const altEstimate = estimateFlightAltitude(flight, flightProgressPct);
  const flightConditions = summarizeFlightWeather(flight, routeWeather, flightProgressPct);

  // Exact live geocoordinates along the spherical flight track for Maps Information
  const trackCoords = useMemo(() => buildFlightTrackCoords(flight), [flight]);
  const [liveLon, liveLat] = useMemo(() => {
    if (trackCoords.length < 2) return [flight.origin.lon, flight.origin.lat];
    const { pos } = getPlanePosition(trackCoords, flightProgressPct);
    return pos ?? [flight.origin.lon, flight.origin.lat];
  }, [trackCoords, flightProgressPct, flight.origin.lon, flight.origin.lat]);

  const latFixed = liveLat.toFixed(4);
  const lonFixed = liveLon.toFixed(4);
  const coordLabel = `${Math.abs(liveLat).toFixed(4)}° ${liveLat >= 0 ? 'N' : 'S'}, ${Math.abs(liveLon).toFixed(4)}° ${liveLon >= 0 ? 'E' : 'W'}`;
  const earthAltMeters = Math.max(500, Math.round(altEstimate.altitudeFt * 0.3048));
  const earthRangeMeters = Math.max(8000, Math.round(earthAltMeters * 3.2));
  const googleMapsUrl = `https://www.google.com/maps/@${latFixed},${lonFixed},10z`;
  const googleEarthUrl = `https://earth.google.com/web/@${latFixed},${lonFixed},${earthAltMeters}a,${earthRangeMeters}d,35y,${routeHeadingDeg}h,55t,0r`;
  const appleMapsUrl = `https://maps.apple.com/?ll=${latFixed},${lonFixed}&t=h&z=10`;
  const cabinSpecs = useMemo(
    () => getCabinAndWindowSpecs(flight.aircraftType, flight.airlineCode),
    [flight.aircraftType, flight.airlineCode]
  );
  const googleAiOverviewUrl = `https://www.google.com/search?q=${encodeURIComponent(
    `${flight.origin.iata} to ${flight.destination.iata} best side of plane flight path`
  )}`;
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

  // DOCK STATE 1: Uniform 76px Mobile Pill — top lane for Pause · Title · Best/Sights · X, dedicated bottom scrubber lane (zero overlap!)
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
        className="relative h-full px-3.5 pb-4 pt-1 flex items-center justify-between gap-2.5 cursor-pointer select-none overflow-hidden"
      >
        {/* Dedicated bottom scrubber lane (bottom-2 left-5 right-5) — zero overlap with Pause or X, glides at 60/120fps */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-1.5 left-5 right-5 h-[14px] flex items-center z-20 touch-none"
        >
          <div
            aria-hidden="true"
            className="relative w-full h-[3.5px] rounded-full bg-white/[0.16]"
          >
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

        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSimulate();
            }}
            aria-label={isSimulating ? 'Pause flight playback' : 'Start flight playback'}
            className={`w-9 h-9 rounded-full active:scale-95 flex items-center justify-center shadow-sm transition shrink-0 ${
              isSimulating
                ? 'bg-white text-black'
                : 'bg-white/[0.14] hover:bg-white/[0.22] text-white'
            }`}
          >
            {isSimulating ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>
          <div className="min-w-0">
            <div className="text-[14px] font-bold text-white tracking-tight leading-tight truncate">
              {getFlightCompactTitle(flight)}
            </div>
            <div className="text-[11px] font-medium text-white/55 tracking-wide mt-0.5 truncate">
              {flight.origin.iata} → {flight.destination.iata} · {formatDurationHM(elapsedMin)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-[14px] font-bold text-white tabular-nums leading-tight">
              {seatConfirmed ? flight.seat!.code : sideLetter}
            </div>
            <div className="text-[10px] font-medium text-white/55 leading-none mt-0.5">
              {seatConfirmed ? (userSide === 'LEFT' ? 'Left' : 'Right') : 'Best'}
            </div>
          </div>

          <div className="text-right">
            <div className="text-[14px] font-bold text-white tabular-nums leading-tight">
              {headerSightCount}
            </div>
            <div className="text-[10px] font-medium text-white/55 leading-none mt-0.5">
              {headerSightCount === 1 ? 'Sight' : 'Sights'}
            </div>
          </div>

          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Back to My Flights"
            className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* 1. Ultra-Clean Flight Header (Click Seat/Best stat to pick seat; Share & X optically centered at 36px) */}
      <div className="px-5 pt-2.5 lg:pt-4 pb-3">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <AirlineEmblem
              airlineCode={flight.airlineCode}
              brandColor={flight.brandColor}
              size="lg"
              isPreview={Boolean(flight.isRoutePreview) || !hasRealFlightNumber(flight)}
            />
            <div className="min-w-0">
              <h1 className="text-[20px] font-bold text-white tracking-tight leading-tight whitespace-nowrap">
                {getFlightCompactTitle(flight)}
              </h1>
              <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
                <p className="text-[12px] text-white/55 leading-tight whitespace-nowrap truncate">
                  {flight.isRoutePreview || !hasRealFlightNumber(flight)
                    ? 'Route preview'
                    : getFlightSubtitle(flight)}
                </p>
                {isOptimizingRoute && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/[0.1] text-[10px] font-medium text-white/70 shrink-0">
                    Provisional
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Big Stacked Quick Stats — Seat/Best + Sights Count */}
            <div className="flex items-end gap-3 text-right">
              <button
                type="button"
                onClick={onOpenSeatPicker}
                title={seatConfirmed ? `Edit Seat ${flight.seat!.code}` : 'Pick your window seat'}
                className="text-right hover:opacity-80 active:scale-95 transition cursor-pointer"
              >
                <div className="text-[20px] font-bold text-white tracking-tight tabular-nums leading-tight">
                  {seatConfirmed ? flight.seat!.code : sideLetter}
                </div>
                <div className="text-[12px] text-white/55 mt-0.5 leading-tight whitespace-nowrap">
                  {seatConfirmed
                    ? flight.seat?.seatPositionLabel
                      ? flight.seat.seatPositionLabel
                          .replace('Left Window', 'Left')
                          .replace('Right Window', 'Right')
                          .replace('Middle Left Aisle', 'Mid L Aisle')
                          .replace('Middle Right Aisle', 'Mid R Aisle')
                          .replace('Middle Center', 'Center Mid')
                      : `${userSide === 'LEFT' ? 'Left' : 'Right'}${
                          flight.seat?.seatPosition === 'middle'
                            ? ' · Mid'
                            : flight.seat?.seatPosition === 'aisle'
                            ? ' · Aisle'
                            : ''
                        }`
                    : 'Best'}
                </div>
              </button>
              <div className="text-right">
                <div className="text-[20px] font-bold text-white tracking-tight tabular-nums leading-tight">
                  {headerSightCount}
                </div>
                <div className="text-[12px] text-white/55 mt-0.5 leading-tight whitespace-nowrap">
                  Sights
                </div>
              </div>
            </div>

            {/* Uniform 40px Sheet Header Icon Cluster: Share · Close */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (onOpenShare ? onOpenShare() : onCopyRouteLink())}
                aria-label="Share flight card"
                title="Share flight card"
                className="w-10 h-10 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition shrink-0 cursor-pointer"
              >
                <Share2 className="w-4 h-4 -ml-0.5" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Back to My Flights"
                title="Close flight"
                className="flex w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 items-center justify-center text-white transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* One-Tap Quick Actions: Reverse · Pick Seat · Save (Google Earth pill removed so Play stays above the fold) */}
        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={onReverseRoute}
            title={`Reverse route (${flight.destination.iata} → ${flight.origin.iata})`}
            className="min-h-[32px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 bg-white/[0.08] text-white/90 border border-white/14 hover:bg-white/[0.15] active:scale-95 transition whitespace-nowrap cursor-pointer"
          >
            <ArrowLeftRight className="w-3 h-3 shrink-0" />
            <span>Reverse</span>
          </button>
          {!seatConfirmed && (
            <button
              type="button"
              onClick={onOpenSeatPicker}
              className="min-h-[32px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 bg-white/[0.08] text-white/90 border border-white/14 hover:bg-white/[0.15] active:scale-95 transition whitespace-nowrap cursor-pointer"
            >
              <Armchair className="w-3 h-3 shrink-0" />
              <span>Pick Seat</span>
            </button>
          )}
          {flight.isRoutePreview && onLogPreviewFlight && (
            <button
              type="button"
              onClick={onLogPreviewFlight}
              className="min-h-[32px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1 bg-white/20 text-white border border-white/25 hover:bg-white/28 active:scale-95 transition whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>Save Flight</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body: L/R Boxes -> Playback/Scrubber -> Timeline (POIs) -> Sun/Good-to-Know/Aircraft */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sheet-scroll px-4 pb-6 space-y-3">
        {/* 2. Left vs Right Side Boxes (Brief <=0.3s Pill Pulse + X-Style Green Rating Illumination) */}
        <section>
          <div className="grid grid-cols-2 gap-2.5 min-w-0 items-stretch">
            {/* Left Side Card */}
            <button
              type="button"
              onClick={() => applyPoiFilter(poiFilter === 'LEFT' ? 'all' : 'LEFT')}
              className={`flex flex-col justify-start items-stretch h-full text-left ios-glass-card rounded-[20px] p-3 sm:p-3.5 gap-1.5 sm:gap-2 transition active:scale-[0.98] cursor-pointer ${
                poiFilter === 'LEFT'
                  ? '!border-white/55 bg-white/[0.1] opacity-100'
                  : poiFilter === 'RIGHT'
                  ? 'opacity-65 hover:opacity-95'
                  : highlightedSide === 'LEFT'
                  ? '!border-white/35 bg-white/[0.07]'
                  : 'opacity-85 hover:opacity-100'
              }`}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <div className="min-w-0">
                  <div className="text-[13px] sm:text-[13.5px] font-bold text-white leading-tight">
                    ← Left{windowLetters ? ` (${windowLetters.left})` : ''}
                  </div>
                  {seatConfirmed && userSide === 'LEFT' ? (
                    <div className="text-[10.5px] font-semibold text-white/90 mt-0.5">
                      Seat {flight.seat!.code}
                    </div>
                  ) : poiFilter === 'LEFT' ? (
                    <div className="text-[10.5px] font-semibold text-white/90 mt-0.5">
                      Viewing Left
                    </div>
                  ) : !seatConfirmed && Math.abs(leftRating - rightRating) < 0.35 ? (
                    <div className="text-[10.5px] font-semibold text-white/75 mt-0.5">
                      Either side
                    </div>
                  ) : !seatConfirmed && recommendedSide === 'LEFT' ? (
                    <div className="text-[10.5px] font-semibold text-[#30D158] mt-0.5">
                      Best Side
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-white/45 mt-0.5">
                      {windowLetters ? `Window ${windowLetters.left}` : 'Left Window'}
                    </div>
                  )}
                </div>
                <span
                  key={`left-score-${ratingFlashNonce}`}
                  className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold shrink-0 inline-flex items-center justify-center min-w-[34px] ${
                    isOptimizingRoute
                      ? 'bg-white/15 text-white/75 animate-pulse'
                      : `${getRatingBadgeStyle(leftRating)} ${
                          ratingFlashNonce > 0 && recommendedSide === 'LEFT' ? 'ws-rating-flash' : ''
                        }`
                  }`}
                >
                  {isOptimizingRoute ? (
                    <span className="inline-flex items-center gap-0.5 py-0.5" aria-label="Scoring">
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                    </span>
                  ) : (
                    <RollingNumber value={leftRating.toFixed(1)} />
                  )}
                </span>
              </div>
              <p className="flex-1 text-[11px] sm:text-[11.5px] text-white/75 leading-snug lg:min-h-[34px]">
                {renderHighlightedSideSummary(flight.aiOverview.leftSideSummary, 'LEFT')}
              </p>
              {(() => {
                const leftSights = flight.pois
                  .filter((p) => p.side === 'LEFT' || p.side === 'BOTH')
                  .slice(0, 3);
                if (leftSights.length === 0) return null;
                return (
                  <ul className="hidden lg:block pt-2 border-t border-white/[0.08] space-y-1 min-h-[58px] overflow-hidden">
                    {leftSights.map((p) => (
                      <li
                        key={p.id}
                        className="flex items-center gap-1.5 text-[10.5px] text-white/70 leading-tight whitespace-nowrap"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] shrink-0" />
                        <span>{shortBulletName(p.name)}</span>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </button>

            {/* Right Side Card */}
            <button
              type="button"
              onClick={() => applyPoiFilter(poiFilter === 'RIGHT' ? 'all' : 'RIGHT')}
              className={`flex flex-col justify-start items-stretch h-full text-left ios-glass-card rounded-[20px] p-3 sm:p-3.5 gap-1.5 sm:gap-2 transition active:scale-[0.98] cursor-pointer ${
                poiFilter === 'RIGHT'
                  ? '!border-white/55 bg-white/[0.1] opacity-100'
                  : poiFilter === 'LEFT'
                  ? 'opacity-65 hover:opacity-95'
                  : highlightedSide === 'RIGHT'
                  ? '!border-white/35 bg-white/[0.07]'
                  : 'opacity-85 hover:opacity-100'
              }`}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <div className="min-w-0">
                  <div className="text-[13px] sm:text-[13.5px] font-bold text-white leading-tight">
                    Right{windowLetters ? ` (${windowLetters.right})` : ''} →
                  </div>
                  {seatConfirmed && userSide === 'RIGHT' ? (
                    <div className="text-[10.5px] font-semibold text-white/90 mt-0.5">
                      Seat {flight.seat!.code}
                    </div>
                  ) : poiFilter === 'RIGHT' ? (
                    <div className="text-[10.5px] font-semibold text-white/90 mt-0.5">
                      Viewing Right
                    </div>
                  ) : !seatConfirmed && Math.abs(leftRating - rightRating) < 0.35 ? (
                    <div className="text-[10.5px] font-semibold text-white/75 mt-0.5">
                      Either side
                    </div>
                  ) : !seatConfirmed && recommendedSide === 'RIGHT' ? (
                    <div className="text-[10.5px] font-semibold text-[#30D158] mt-0.5">
                      Best Side
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-white/45 mt-0.5">
                      {windowLetters ? `Window ${windowLetters.right}` : 'Right Window'}
                    </div>
                  )}
                </div>
                <span
                  key={`right-score-${ratingFlashNonce}`}
                  className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold shrink-0 inline-flex items-center justify-center min-w-[34px] ${
                    isOptimizingRoute
                      ? 'bg-white/15 text-white/75 animate-pulse'
                      : `${getRatingBadgeStyle(rightRating)} ${
                          ratingFlashNonce > 0 && recommendedSide === 'RIGHT' ? 'ws-rating-flash' : ''
                        }`
                  }`}
                >
                  {isOptimizingRoute ? (
                    <span className="inline-flex items-center gap-0.5 py-0.5" aria-label="Scoring">
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                      <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                    </span>
                  ) : (
                    <RollingNumber value={rightRating.toFixed(1)} />
                  )}
                </span>
              </div>
              <p className="flex-1 text-[11px] sm:text-[11.5px] text-white/75 leading-snug lg:min-h-[34px]">
                {renderHighlightedSideSummary(flight.aiOverview.rightSideSummary, 'RIGHT')}
              </p>
              {(() => {
                const rightSights = flight.pois
                  .filter((p) => p.side === 'RIGHT' || p.side === 'BOTH')
                  .slice(0, 3);
                if (rightSights.length === 0) return null;
                return (
                  <ul className="hidden lg:block pt-2 border-t border-white/[0.08] space-y-1 min-h-[58px] overflow-hidden">
                    {rightSights.map((p) => (
                      <li
                        key={p.id}
                        className="flex items-center gap-1.5 text-[10.5px] text-white/70 leading-tight whitespace-nowrap"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A] shrink-0" />
                        <span>{shortBulletName(p.name)}</span>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </button>
          </div>
        </section>

        {/* 3. Unified Route & Flight Playback Card: Play + Scrubber ABOVE Airport Codes (Always Above-the-Fold!) */}
        <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2.5">
          {/* Primary Playback Row on Top: Play · (Restart if underway) · Wide Scrubber · (Now) · 3D Eye */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleSimulate}
              aria-label={isSimulating ? 'Pause flight playback' : 'Play flight preview'}
              className={`w-9 h-9 rounded-full active:scale-95 flex items-center justify-center transition shrink-0 ${
                isSimulating
                  ? 'bg-white text-black shadow-sm'
                  : 'bg-white/[0.12] hover:bg-white/[0.2] text-white'
              }`}
            >
              <MorphIcon stateKey={isSimulating ? 'pause' : 'play'}>
                {isSimulating ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5" />
                )}
              </MorphIcon>
            </button>

            {flightProgressPct > 1 && (
              <button
                type="button"
                onClick={onRestartFlight}
                aria-label="Restart flight from takeoff"
                title="Restart flight (t = 0)"
                className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 text-white/85 flex items-center justify-center transition shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Wide Clean Playback Bar: White Thumb Rides Cleanly Over Colored POI Dots at 60fps */}
            <div className="flex-1 min-w-0 relative isolate flex items-center h-6">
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
                    className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-2 h-2 rounded-full ring-1 ring-black/60 ${dotColor}`}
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

            {onCyclePlaybackSpeed && (
              <button
                type="button"
                onClick={onCyclePlaybackSpeed}
                aria-label={`Playback speed ${playbackSpeed}x (tap to change)`}
                title="Playback speed (1x · 2x · 4x)"
                className={`h-8 px-2 rounded-full font-mono-tabular text-[11px] font-bold active:scale-95 transition shrink-0 cursor-pointer ${
                  playbackSpeed > 1
                    ? 'bg-[#38BDF8]/22 text-[#7DD3FC] border border-[#38BDF8]/40'
                    : 'bg-white/[0.08] hover:bg-white/[0.16] text-white/80'
                }`}
              >
                {playbackSpeed}×
              </button>
            )}

            {/* Compact "Now" Snap Button (Raylie-style): appears whenever scrubbed away from live GPS/ADS-B */}
            {liveTrack &&
              (liveTrack.syncKind === 'gps-live' || liveTrack.syncKind === 'adsb-live') &&
              Math.abs(flightProgressPct - liveTrack.progressPct) > 2 &&
              onSnapToLive && (
                <button
                  type="button"
                  onClick={onSnapToLive}
                  title="Jump back to live aircraft position"
                  className="h-8 px-2.5 rounded-full bg-[#30D158]/20 hover:bg-[#30D158]/30 border border-[#30D158]/45 text-[#86EFAC] text-[11px] font-bold active:scale-95 transition shrink-0 whitespace-nowrap"
                >
                  Now
                </button>
              )}

            {/* Unified 4-Mode 3D Camera Toggle: Auto · Chase · Right · Left */}
            {onToggleWindowView && (
              <button
                type="button"
                onClick={() => {
                  const cycle: Array<Exclude<Camera3DMode, null>> = [
                    'AUTO',
                    'CHASE',
                    'RIGHT',
                    'LEFT',
                  ];
                  if (!windowViewSide) {
                    const initial: Exclude<Camera3DMode, null> =
                      poiFilter === 'LEFT'
                        ? 'LEFT'
                        : poiFilter === 'RIGHT'
                        ? 'RIGHT'
                        : 'AUTO';
                    onToggleWindowView(initial);
                  } else {
                    const idx = cycle.indexOf(windowViewSide);
                    const nextMode = cycle[(idx + 1) % cycle.length];
                    onToggleWindowView(nextMode);
                  }
                }}
                aria-label="Cycle 3D camera views (Auto, Chase, Right, Left)"
                title={
                  windowViewSide
                    ? `Camera: ${windowViewSide} (tap to cycle Auto · Chase · Right · Left)`
                    : '3D Camera View (Auto · Chase · Right · Left)'
                }
                className={`w-9 h-9 rounded-full flex items-center justify-center transition shrink-0 active:scale-95 cursor-pointer ${
                  windowViewSide === 'AUTO'
                    ? 'bg-[#34D399]/20 text-[#34D399] ring-1 ring-[#34D399]/40'
                    : windowViewSide
                    ? 'bg-white/24 text-white ring-1 ring-white/25'
                    : 'bg-white/[0.08] hover:bg-white/[0.16] text-white/85'
                }`}
              >
                <Eye className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Origin <> Duration & Times <> Destination Anchored Cleanly Below Play */}
          <div className="flex items-end justify-between gap-2 pt-2 border-t border-white/[0.08]">
            <div>
              <div className="text-[20px] font-bold text-white tracking-tight leading-none">
                {flight.origin.iata}
              </div>
              <div className="text-[11px] text-white/55 mt-1">{flight.origin.city}</div>
            </div>

            <div className="text-center flex flex-col items-center">
              <div className="flex items-center gap-1.5">
                {connectivityKind === 'live' && onOpenConnectivity ? (
                  <button
                    type="button"
                    onClick={onOpenConnectivity}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#30D158]/15 border border-[#30D158]/30 text-[10px] font-bold text-[#34D399] hover:bg-[#30D158]/25 transition cursor-pointer"
                    title="Live flight tracking active"
                  >
                    <span className="relative flex h-1.5 w-1.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#30D158] opacity-75" />
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#30D158]" />
                    </span>
                    <span>{connectivityLabel || 'Live'}</span>
                  </button>
                ) : isOffline && onOpenConnectivity ? (
                  <button
                    type="button"
                    onClick={onOpenConnectivity}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#FF9F0A]/15 border border-[#FF9F0A]/30 text-[10px] font-bold text-[#FBBF24] hover:bg-[#FF9F0A]/25 transition cursor-pointer"
                    title="Offline Airplane Mode"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A]" />
                    <span>Offline</span>
                  </button>
                ) : null}
                <span className="text-[12px] font-medium text-white/80 tabular-nums">
                  {remH > 0 ? `${remH}h ` : ''}{remM}m left
                </span>
              </div>
              <div className="text-[10.5px] text-white/45 font-mono-tabular mt-0.5">
                {flight.departureLocalLabel} → {flight.arrivalLocalLabel}
              </div>
            </div>

            <div className="text-right">
              <div className="text-[20px] font-bold text-white tracking-tight leading-none">
                {flight.destination.iata}
              </div>
              <div className="text-[11px] text-white/55 mt-1">{flight.destination.city}</div>
            </div>
          </div>

          {/* Centered Single-Line Telemetry Row: Honest Visibility Label ("No forecast" when weather is unavailable) */}
          <div className="flex items-center justify-center text-center text-[10.5px] text-white/55 px-1 whitespace-nowrap overflow-hidden">
            {(() => {
              const hasLiveForecast =
                routeWeather.origin.source === 'open-meteo' ||
                routeWeather.midpoint.source === 'open-meteo' ||
                routeWeather.destination.source === 'open-meteo';
              const isStormy =
                hasLiveForecast &&
                (routeWeather.origin.recentRainMm > 0.8 ||
                  routeWeather.midpoint.recentRainMm > 0.8 ||
                  routeWeather.destination.recentRainMm > 0.8);
              const visTier = !hasLiveForecast
                ? { label: 'No forecast', cls: 'text-white/55' }
                : isStormy
                ? { label: 'Stormy Vis', cls: 'text-[#FF453A]' }
                : avgCloudPct <= 35
                ? { label: 'Clear Vis', cls: 'text-[#30D158]' }
                : avgCloudPct <= 70
                ? { label: 'Med Vis', cls: 'text-[#FACC15]' }
                : { label: 'Low Vis', cls: 'text-[#FF453A]' };
              return (
                <button
                  type="button"
                  onClick={() =>
                    weatherDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  title="Jump to Flight Information"
                  className="inline-flex items-center justify-center gap-1.5 font-mono-tabular tabular-nums truncate hover:opacity-90 transition cursor-pointer"
                >
                  <span className={`font-sans font-semibold ${visTier.cls}`}>{visTier.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{altEstimate.phase}</span>
                  <span aria-hidden="true">·</span>
                  <span>{flightConditions.lightingLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-white/85 font-semibold">
                    {altEstimate.altitudeFt >= 10000
                      ? `${Math.round(altEstimate.altitudeFt / 1000)}k ft`
                      : altEstimate.formattedFt}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDurationHM(elapsedMin)}</span>
                </button>
              );
            })()}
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

        {/* 5. Timeline Section: TIMELINE label + Single-Line [Compact | Cards] & [All | ← Left | Right →] Controls */}
        <section className="space-y-2.5 pt-1">
          <div className="space-y-1.5 px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white/60">
              Timeline ({flight.pois.length})
            </h2>
            <div className="flex items-center justify-between gap-1.5 flex-nowrap">
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] shrink-0">
                {(
                  [
                    { compact: true, label: 'Compact' },
                    { compact: false, label: 'Cards' },
                  ] as const
                ).map((mode) => {
                  const isActiveMode = timelineCompact === mode.compact;
                  return (
                    <button
                      key={mode.label}
                      type="button"
                      onClick={() => setTimelineCompact(mode.compact)}
                      className={`px-2 sm:px-2.5 py-1 rounded-full text-[10.5px] font-semibold transition-all duration-200 active:scale-[0.97] whitespace-nowrap ${
                        isActiveMode
                          ? 'bg-white text-black shadow-sm'
                          : 'text-white/55 hover:text-white'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] shrink-0">
                {[
                  { id: 'all', label: 'All' },
                  {
                    id: 'LEFT',
                    label: seatConfirmed && userSide === 'LEFT' ? '← Left (Mine)' : '← Left',
                  },
                  {
                    id: 'RIGHT',
                    label: seatConfirmed && userSide === 'RIGHT' ? 'Right (Mine) →' : 'Right →',
                  },
                ].map((tab) => {
                  const isActiveTab =
                    poiFilter === tab.id ||
                    (poiFilter === 'mine' && userSide === tab.id);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => applyPoiFilter(tab.id as typeof poiFilter)}
                      className={`px-2 sm:px-2.5 py-1 rounded-full text-[10.5px] font-semibold transition-all duration-200 active:scale-[0.97] whitespace-nowrap ${
                        isActiveTab
                          ? 'bg-white/[0.18] text-white shadow-sm'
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

            {/* Inline Chronological Timeline: Scenic POIs + Compact Raylie-Style Celestial & Aurora Moments */}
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
                | { kind: 'celestial'; progressPct: number; etaMinutes: number; moment: (typeof celestial.moments)[number] }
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

              // Always position the timeline plane indicator using flightProgressPct so it smoothly tracks
              // Start/Play, timeline scrubbing, AND live GPS/ADS-B position (never frozen at 0% when scrubbed!)
              const isLiveLock = Boolean(
                liveTrack && (liveTrack.syncKind === 'gps-live' || liveTrack.syncKind === 'adsb-live')
              );
              const livePct = flightProgressPct;
              const showLivePlane =
                timelineItems.length > 0 && (isLiveLock || isSimulating || flightProgressPct > 0.5);
              let planeTopPct = Math.max(2, Math.min(97, livePct));
              if (timelineItems.length > 0) {
                const n = timelineItems.length;
                const dotAnchor = timelineCompact ? 0.5 : 0.14;
                const firstP = timelineItems[0].progressPct;
                const lastP = timelineItems[n - 1].progressPct;
                let visualSlot = 0;
                if (livePct <= firstP) {
                  const frac = firstP > 0 ? Math.max(0, livePct / firstP) : 1;
                  // Keep plane cleanly above the first POI dot until arrival
                  visualSlot = Math.max(0.02, dotAnchor - 0.12 * (1 - frac));
                } else if (livePct >= lastP) {
                  const tailSpan = Math.max(1, 100 - lastP);
                  const frac = Math.min(1, (livePct - lastP) / tailSpan);
                  visualSlot = n - 1 + dotAnchor + frac * (1 - dotAnchor - 0.08);
                } else {
                  for (let i = 0; i < n - 1; i++) {
                    const p0 = timelineItems[i].progressPct;
                    const p1 = timelineItems[i + 1].progressPct;
                    if (livePct >= p0 && livePct <= p1) {
                      const t = p1 > p0 ? (livePct - p0) / (p1 - p0) : 0;
                      // Smooth ease so approaching the next POI (t -> 0.85..0.98) keeps the plane visibly just ABOVE its dot
                      const startY = i + dotAnchor;
                      const endY = i + 1 + dotAnchor;
                      const leadOffset = t > 0.05 && t < 0.99 ? Math.min(0.11, (1 - t) * 0.22 + 0.04) : 0;
                      visualSlot = Math.max(startY, startY + t * (endY - startY) - leadOffset);
                      break;
                    }
                  }
                }
                planeTopPct = Math.max(1.2, Math.min(98, (visualSlot / n) * 100));
              }

              // Pick ONLY the single closest active POI as the primary "In progress" sight so 3+ cards never
              // turn green simultaneously; truly simultaneous sights (within ~1.2% of plane) show a quiet inline tag.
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

              const renderedItems = timelineItems.map((entry, idx) => {
                const prevEta = idx > 0 ? timelineItems[idx - 1].etaMinutes : 0;
                const gapMin = Math.max(0, Math.round(entry.etaMinutes - prevEta));
                const showCompactGap = timelineCompact && idx > 0 && gapMin >= 4;

                if (entry.kind === 'celestial') {
                  const m = entry.moment;
                  const sideTag =
                    m.side === 'LEFT' ? '← Left' : m.side === 'RIGHT' ? 'Right →' : 'Ahead';
                  return (
                    <React.Fragment key={m.id}>
                      {showCompactGap && (
                        <div className="pl-1 py-0.5 text-[10px] font-mono-tabular text-white/40">
                          {formatDurationHM(gapMin)}
                        </div>
                      )}
                      <div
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
                          <span className="text-xs font-semibold text-white truncate">
                            {m.label}
                          </span>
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
                    </React.Fragment>
                  );
                }

                const poi = entry.poi;
              const isSelected = selectedPoiId === poi.id;
              const isMySide = userSide ? poi.side === userSide || poi.side === 'BOTH' : true;
              const windowHalfPct =
                flight.durationMinutes > 0
                  ? Math.min(3.2, Math.max(1.5, ((poi.visibilityWindowMin || 5) / flight.durationMinutes) * 42))
                  : 2.5;
              const isUnderway = isFlightUnderway;
              const isInProgress = isUnderway && poi.id === primaryInProgressPoiId;
              const isAlsoVisibleNow =
                isUnderway &&
                !isInProgress &&
                Math.abs(flightProgressPct - poi.progressPct) <= 1.25;
              const isPassed =
                isUnderway &&
                !isInProgress &&
                !isAlsoVisibleNow &&
                flightProgressPct > poi.progressPct + windowHalfPct;
              const deltaMin = Math.round(poi.etaMinutes - elapsedMin);
              const fmtRelMin = (minsAbs: number) => {
                const m = Math.max(1, Math.abs(minsAbs));
                if (m < 60) return `${m}m`;
                return `${Math.floor(m / 60)}h ${m % 60}m`;
              };
              const timingLabel = !isUnderway
                ? formatDurationHM(poi.etaMinutes)
                : isInProgress
                ? 'Now'
                : isAlsoVisibleNow
                ? 'Also visible'
                : isPassed
                ? `${fmtRelMin(deltaMin)} ago`
                : `In ${fmtRelMin(deltaMin)}`;
              const poiAlt = estimateFlightAltitude(flight, poi.progressPct);
              const thumbSrc = getPoiThumbnailUrl(poi);
              const vis = poiVisibilityById[poi.id];
              const isDimmedCard = Boolean(vis?.isDimmed) || !isMySide;
              const compactDisplayName =
                vis?.lighting === 'night' &&
                poi.category === 'Skyline' &&
                !/lights/i.test(poi.name)
                  ? `Lights of ${simplifyLandmarkName(poi.name)}`
                  : simplifyLandmarkName(poi.name);

              const dotColor =
                poi.side === 'LEFT'
                  ? 'bg-[#0A84FF]'
                  : poi.side === 'RIGHT'
                  ? 'bg-[#FF9F0A]'
                  : 'bg-[#30D158]';

              if (timelineCompact) {
                const clockStr = formatClockLocal(getCrossingTimestampMs(flight, poi.progressPct));
                return (
                  <React.Fragment key={poi.id}>
                    {showCompactGap && (
                      <div className="pl-1 py-0.5 text-[10px] font-mono-tabular text-white/40">
                        {formatDurationHM(gapMin)}
                      </div>
                    )}
                    <div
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
                      {isSelected || isInProgress ? (
                        <span className="absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#30D158] opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#30D158] ring-4 ring-[#161619]" />
                        </span>
                      ) : (
                        <span
                          className={`absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-4 ring-[#161619] ${
                            isPassed ? 'bg-white/30' : dotColor
                          }`}
                        />
                      )}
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
                            {poi.side === 'LEFT'
                              ? '← Left'
                              : poi.side === 'RIGHT'
                              ? 'Right →'
                              : '↔ Both'}
                          </span>
                          <span className="text-white/35 font-normal normal-case">·</span>
                          <span className="text-white/50 font-mono-tabular font-normal normal-case">
                            {timingLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <PoiCategoryIcon
                            category={poi.category}
                            name={poi.name}
                            className="w-3.5 h-3.5 shrink-0"
                          />
                          <span className="text-[12.5px] font-semibold text-white leading-snug">
                            {compactDisplayName}
                          </span>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono-tabular font-medium text-white/75 shrink-0 whitespace-nowrap">
                        {clockStr}
                      </span>
                    </div>
                  </React.Fragment>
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
                      ? '!bg-white/[0.13] !border-white/70 shadow-[0_0_20px_rgba(255,255,255,0.12)]'
                      : isInProgress || isAlsoVisibleNow
                      ? '!border-white/55 !bg-white/[0.08] shadow-[0_0_20px_rgba(48,209,88,0.12)]'
                      : isPassed
                      ? 'opacity-55 hover:opacity-90'
                      : isDimmedCard
                      ? 'opacity-50 hover:opacity-80'
                      : 'hover:bg-white/[0.09]'
                  }`}
                >
                  {isSelected || isInProgress ? (
                    <span className="absolute left-[-13.5px] -translate-x-1/2 top-5 flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#30D158] opacity-75" />
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-[#30D158] ring-4 ring-[#161619]" />
                    </span>
                  ) : (
                    <span
                      className={`absolute left-[-13.5px] -translate-x-1/2 top-5 w-3 h-3 rounded-full ring-4 ring-[#161619] ${
                        isPassed ? 'bg-white/30' : dotColor
                      }`}
                    />
                  )}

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
                        <span
                          className={`font-mono-tabular ${
                            isInProgress ? 'text-[#30D158] font-bold' : ''
                          }`}
                        >
                          {timingLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-white/70">
                          {poiAlt.formattedFt}
                        </span>
                        {isInProgress && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#30D158]/20 text-[#30D158] text-[10px] font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] animate-pulse" />
                            In progress
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 mt-1">
                        <PoiCategoryIcon
                          category={poi.category}
                          name={poi.name}
                          badge
                        />
                        <h4 className="text-sm font-bold text-white leading-snug">
                          {simplifyLandmarkName(poi.name)}
                        </h4>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={`https://earth.google.com/web/@${poi.lat.toFixed(4)},${poi.lon.toFixed(4)},${Math.max(500, Math.round((poi.elevationFt || 1500) * 0.3048))}a,12000d,35y,0h,55t,0r`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Open ${poi.name} in Google Earth 3D`}
                        title={`Explore ${poi.name} in 3D Google Earth`}
                        className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition"
                      >
                        <Globe className="w-3.5 h-3.5" />
                      </a>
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
                      {onOpenShare && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenShare(poi);
                          }}
                          aria-label={`Share ${poi.name}`}
                          title={`Share ${poi.name} card`}
                          className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center text-white/65 hover:text-white transition cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Clean 2-Column Body: Always-Present Photo on Left + Merged Description & Tip on Right */}
                  <div className="mt-2.5 flex items-start gap-3">
                    <PoiThumbnail
                      src={thumbSrc}
                      alt={poi.name}
                      category={poi.category}
                      onExpand={(resolvedUrl) =>
                        onExpandPhoto({
                          url: resolvedUrl,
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
                      }
                    />
                    <div className="min-w-0 flex-1 space-y-1 break-words">
                      <p className="text-xs text-white/85 leading-relaxed break-words">
                        {poi.summary}
                      </p>
                      {(() => {
                        const geom = computePoiViewingGeometry(flight, poi);
                        return (
                          <div className="text-[10.5px] text-white/60 leading-snug flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5">
                            <span className="font-medium text-white/75">{geom.angleLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{geom.lightingTag}</span>
                            {vis?.confidence && vis.confidence !== 'High' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-white/45">{vis.confidence} conf.</span>
                              </>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              );
            });

              const livePlaneEl = showLivePlane ? (
                <div
                  key="timeline-live-plane"
                  aria-hidden="true"
                  title={
                    isLiveLock
                      ? `Live aircraft (${Math.round(livePct)}%)`
                      : `Flight position (${Math.round(livePct)}%)`
                  }
                  style={{ top: `${planeTopPct.toFixed(1)}%` }}
                  className="pointer-events-none absolute left-[7.5px] -translate-x-1/2 -translate-y-1/2 z-20 flex items-center justify-center transition-[top] duration-200 ease-out"
                >
                  <svg
                    viewBox="0 0 28 28"
                    className="w-4 h-4 text-white/60 rotate-180 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]"
                    fill="currentColor"
                  >
                    <path d="M14 2 L16.4 10.2 L25 14.2 L25 16.8 L16.3 14.3 L15.5 21.8 L19.2 24.4 L19.2 26.2 L14 24.8 L8.8 26.2 L8.8 24.4 L12.5 21.8 L11.7 14.3 L3 16.8 L3 14.2 L11.6 10.2 Z" />
                  </svg>
                </div>
              ) : null;

              const takeoffAnchor = (
                <button
                  type="button"
                  onClick={() => {
                    if (onStartFromProgress) {
                      onStartFromProgress(0, '__origin__');
                    } else {
                      onRestartFlight();
                    }
                  }}
                  title={`Start flight from ${flight.origin.iata} takeoff`}
                  className="relative w-full rounded-full px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] active:scale-[0.99] border border-white/[0.1] flex items-center justify-between text-[11px] transition cursor-pointer"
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
              );

              const landingAnchor = (
                <button
                  type="button"
                  onClick={() => {
                    if (onStartFromProgress) {
                      onStartFromProgress(94, '__dest__');
                    } else {
                      onChangeProgress(94);
                      if (!isSimulating) onToggleSimulate();
                    }
                  }}
                  title={`Start final approach into ${flight.destination.iata}`}
                  className="relative w-full rounded-full px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] active:scale-[0.99] border border-white/[0.1] flex items-center justify-between text-[11px] transition cursor-pointer"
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
              );

              const skeletonRows =
                isOptimizingRoute && renderedItems.length === 0 ? (
                  <div className="space-y-2.5" aria-label="Loading sights">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={`skel-${idx}`}
                        className="relative rounded-[18px] p-3 bg-white/[0.04] border border-white/[0.08] flex items-center gap-3 animate-pulse"
                      >
                        <span className="absolute left-[-13.5px] -translate-x-1/2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white/25 ring-4 ring-[#161619]" />
                        <div className="w-12 h-12 rounded-xl bg-white/[0.08] shrink-0" />
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="h-3 w-2/3 rounded-full bg-white/[0.1]" />
                          <div className="h-2.5 w-1/2 rounded-full bg-white/[0.06]" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null;

              return (
                <>
                  {livePlaneEl}
                  {takeoffAnchor}
                  {skeletonRows ?? renderedItems}
                  {landingAnchor}
                </>
              );
            })()}
          </div>

          {/* Interactive "When to Look" Chart at the bottom of Timeline, right before Flight Information */}
          <WhenToLookChart
            flight={flight}
            flightProgressPct={flightProgressPct}
            onChangeProgress={onChangeProgress}
          />
        </section>

        {/* 6. Unified Single Toggleable FLIGHT INFORMATION Section (Auto-Expanded by Default) */}
        <section ref={weatherDetailsRef} className="space-y-2.5 pt-2">
          <button
            type="button"
            onClick={() => setFlightInfoExpanded((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-1 py-1 text-left group"
          >
            <span className="text-[11px] font-bold uppercase tracking-wider text-white/60 group-hover:text-white/85 transition">
              Flight Information
            </span>
            <ChevronDown
              className={`w-4 h-4 text-white/50 group-hover:text-white/80 shrink-0 transition-transform duration-200 ${
                flightInfoExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          {flightInfoExpanded && (
            <div className="space-y-2.5">
              {/* Honest Path Source Badge (moved here from top so Play stays above the fold on mobile) */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] px-0.5">
                <span
                  title={pathTrust.detail}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
                    pathTrust.isStale
                      ? 'bg-[#FF9F0A]/12 border-[#FF9F0A]/30 text-[#FDE68A]'
                      : pathTrust.kind === 'live' || pathTrust.kind === 'gps'
                      ? 'bg-[#30D158]/14 border-[#30D158]/35 text-[#86EFAC]'
                      : pathTrust.kind === 'typical'
                      ? 'bg-[#38BDF8]/12 border-[#38BDF8]/30 text-[#7DD3FC]'
                      : 'bg-white/[0.06] border-white/12 text-white/65'
                  }`}
                >
                  {(pathTrust.kind === 'live' || pathTrust.kind === 'gps') && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        pathTrust.isStale ? 'bg-[#FF9F0A]' : 'bg-[#30D158]'
                      }`}
                    />
                  )}
                  <span>{pathTrust.label}</span>
                  <span className="text-white/50">· {pathTrust.detail}</span>
                </span>
                {flight.aiOverview.limitedData && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FF9F0A]/12 border border-[#FF9F0A]/25 text-[#FDE68A] whitespace-nowrap">
                    Limited live data
                  </span>
                )}
              </div>

              {/* 1. Draggable Live Cabin Sun Path + 2. Sleep / Views / Avoid */}
              <CabinSunDial
                flight={flight}
                flightProgressPct={flightProgressPct}
                sunGlare={sunGlare}
                recommendedSide={recommendedSide}
                onChangeProgress={onChangeProgress}
              />

              {/* 3. Sun Glare · Solar · Aurora (Pulled Directly into Flight Information) */}
              <div className="grid grid-cols-3 gap-2 items-stretch min-w-0">
                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      Sun Glare
                    </span>
                    <Sun className="w-3.5 h-3.5 text-white/55 shrink-0" />
                  </div>
                  <div className="text-[11px] font-bold text-white font-mono-tabular leading-tight">
                    {sunGlare.isFullNight
                      ? 'Night · 0%'
                      : `L ${sunGlare.leftSunPct}% · R ${sunGlare.rightSunPct}%`}
                  </div>
                  <div className="text-[10px] text-white/55 leading-snug">
                    {sunGlare.isFullNight
                      ? 'No sun glare'
                      : `Shade on ${sunGlare.shadeSide === 'LEFT' ? 'Left' : 'Right'}`}
                  </div>
                </div>

                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      Solar
                    </span>
                    <Sunset className="w-3.5 h-3.5 text-white/55 shrink-0" />
                  </div>
                  <div className="text-[11px] font-bold text-white leading-tight">
                    {sunGlare.solarEventLabel}
                  </div>
                  <div className="text-[10px] text-white/55 leading-snug">
                    {sunGlare.solarEventDetail}
                  </div>
                </div>

                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      Aurora
                    </span>
                    <Sparkles className="w-3.5 h-3.5 text-white/55 shrink-0" />
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-white/85">
                      {auroraForecast.level}
                    </span>
                    <span className="text-[10px] font-mono-tabular text-white/75">
                      Kp {auroraForecast.kpIndex.toFixed(1)}
                    </span>
                  </div>
                  <div className="text-[10px] text-white/55 leading-snug">
                    {sunGlare.isFullNight
                      ? `${celestial.moon.phaseName} · ${celestial.moon.illuminationPct}%`
                      : sunGlare.isHighLatitude
                      ? 'High-lat route'
                      : 'NOAA live Kp'}
                  </div>
                </div>
              </div>

              {/* Extra Flight Details — Matches Flight Information All-Caps Gray Header, Auto-Expanded on Load */}
              <button
                type="button"
                onClick={() => setShowMoreFlightInfo((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-1 pt-2 pb-0.5 text-left group"
              >
                <span className="text-[11px] font-bold uppercase tracking-wider text-white/60 group-hover:text-white/85 transition">
                  Extra Flight Details
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-white/50 group-hover:text-white/80 shrink-0 transition-transform duration-200 ${
                    showMoreFlightInfo ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showMoreFlightInfo && (
                <div className="space-y-2.5">

              {/* 4. Climb · Cruise · Land */}
              <div className="grid grid-cols-3 gap-2 items-stretch min-w-0">
                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      {flight.origin.iata} Climb
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {routeWeather.origin.recentRainMm > 0.5 ? (
                        <CloudRain className="w-3.5 h-3.5 text-white/55" />
                      ) : routeWeather.origin.cloudCoverPct <= 25 ? (
                        <Sun className="w-3.5 h-3.5 text-white/55" />
                      ) : (
                        <Cloud className="w-3.5 h-3.5 text-white/55" />
                      )}
                      <ArrowUpRight className="w-3 h-3 text-white/45" />
                    </div>
                  </div>
                  <div className="text-[11.5px] font-bold text-white leading-tight">
                    {routeWeather.origin.recentRainMm > 0.5
                      ? 'Light Rain'
                      : routeWeather.origin.cloudCoverPct <= 25
                      ? 'Clear Skies'
                      : 'Partly Cloudy'}
                  </div>
                  <div className="text-[10px] text-white/55 font-mono-tabular leading-snug">
                    {routeWeather.origin.cloudCoverPct}% cld · {Math.round(routeWeather.origin.visibilityMeters / 1609)} mi
                  </div>
                </div>

                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      Cruise
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {sunGlare.isFullNight ? (
                        <Moon className="w-3.5 h-3.5 text-white/55" />
                      ) : routeWeather.midpoint.cloudCoverPct <= 30 ? (
                        <Sun className="w-3.5 h-3.5 text-white/55" />
                      ) : (
                        <Cloud className="w-3.5 h-3.5 text-white/55" />
                      )}
                      <ArrowRight className="w-3 h-3 text-white/45" />
                    </div>
                  </div>
                  <div className="text-[11.5px] font-bold text-white leading-tight">
                    {sunGlare.isFullNight
                      ? 'Night Sky'
                      : routeWeather.midpoint.cloudCoverPct <= 30
                      ? 'Clear View'
                      : 'Scattered'}
                  </div>
                  <div className="text-[10px] text-white/55 leading-snug">
                    {sunGlare.isFullNight
                      ? `Kp ${auroraForecast.kpIndex.toFixed(1)} · City lights`
                      : routeWeather.midpoint.cloudDeckNote ??
                        `Shade ${sunGlare.shadeSide === 'LEFT' ? 'Left' : 'Right'}`}
                  </div>
                </div>

                <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                      {flight.destination.iata} Land
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {routeWeather.destination.recentRainMm > 0.5 ? (
                        <CloudRain className="w-3.5 h-3.5 text-white/55" />
                      ) : routeWeather.destination.cloudCoverPct <= 25 ? (
                        <Sun className="w-3.5 h-3.5 text-white/55" />
                      ) : (
                        <Cloud className="w-3.5 h-3.5 text-white/55" />
                      )}
                      <ArrowDownRight className="w-3 h-3 text-white/45" />
                    </div>
                  </div>
                  <div className="text-[11.5px] font-bold text-white leading-tight">
                    {routeWeather.destination.recentRainMm > 0.5
                      ? 'Showers'
                      : routeWeather.destination.cloudCoverPct <= 25
                      ? 'Clear View'
                      : 'Partly Cloudy'}
                  </div>
                  <div className="text-[10px] text-white/55 font-mono-tabular leading-snug">
                    {windApproach
                      ? windApproach.runwayLabel.split(' (')[0]
                      : `${routeWeather.destination.cloudCoverPct}% cld · ${Math.round(routeWeather.destination.visibilityMeters / 1609)} mi`}
                  </div>
                </div>
              </div>

              {/* 5. Aircraft / Flight Name + Draggable 3D Livery Render */}
              <div className="ios-glass-card rounded-[20px] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center flex-wrap gap-2">
                      <div className="text-sm font-bold text-white">
                        {flight.aircraftType || 'Aircraft not yet confirmed'}
                      </div>
                      {hasRealFlightNumber(flight) && flight.aircraftCode && (
                        <span className="px-2 py-0.5 rounded-lg bg-white/[0.1] font-mono-tabular text-[10.5px] font-semibold text-white shrink-0">
                          {flight.aircraftCode}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-white/55 font-mono-tabular mt-0.5">
                      {getRealRegistration(flight)
                        ? `${getRealRegistration(flight)} · ${flight.distanceMiles.toLocaleString()} mi`
                        : `${flight.distanceMiles.toLocaleString()} mi route`}
                      {cabinSpecs.hasStarlink ? ' · Starlink Wi-Fi' : ''}
                    </div>
                  </div>
                  <AircraftLiveryRender
                    airlineCode={flight.airlineCode}
                    brandColor={flight.brandColor}
                  />
                </div>
              </div>

              {/* 6. Altitude Profile (Directly Beneath Aircraft Card) */}
              <div className="ios-glass-card rounded-[18px] px-3.5 py-3 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-white/55">
                  <span>Altitude Profile</span>
                  <span className="font-mono-tabular text-white/80">
                    {altEstimate.formattedFt} · Cruise {Math.round(flight.cruiseAltitudeFt / 1000)}k ft
                  </span>
                </div>
                {(() => {
                  const cruiseAlt = Math.max(10000, flight.cruiseAltitudeFt || 35000);
                  const ceilAlt = Math.max(42000, Math.round(cruiseAlt * 1.48));
                  const pts: string[] = [];
                  for (let i = 0; i <= 32; i++) {
                    const p = (i / 32) * 100;
                    const a = estimateFlightAltitude(flight, p).altitudeFt;
                    const x = (p / 100) * 260;
                    const y = 56 - Math.min(1, a / ceilAlt) * 44;
                    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
                  }
                  const curAlt = estimateFlightAltitude(flight, flightProgressPct).altitudeFt;
                  const curX = (flightProgressPct / 100) * 260;
                  const curY = 56 - Math.min(1, curAlt / ceilAlt) * 44;
                  const cruiseY = 56 - Math.min(1, cruiseAlt / ceilAlt) * 44;
                  const bounds = computeVerticalProfileBounds(flight);
                  const climbStop = Math.max(2, Math.min(48, Math.round(bounds.climbEndPct)));
                  const cruiseStartStop = Math.max(climbStop + 2, Math.min(50, climbStop + 8));
                  const descentStop = Math.max(52, Math.min(98, Math.round(bounds.descentStartPct)));
                  const cruiseEndStop = Math.min(descentStop - 2, Math.max(50, descentStop - 8));
                  return (
                    <svg viewBox="0 0 260 62" className="w-full h-14 overflow-visible">
                      <defs>
                        <linearGradient id="wsAltSparkStroke" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#30D158" />
                          <stop offset={`${climbStop}%`} stopColor="#30D158" />
                          <stop offset={`${cruiseStartStop}%`} stopColor="#38BDF8" />
                          <stop offset={`${cruiseEndStop}%`} stopColor="#E2F1FF" />
                          <stop offset={`${descentStop}%`} stopColor="#30D158" />
                          <stop offset="100%" stopColor="#30D158" />
                        </linearGradient>
                        <linearGradient id="wsAltSparkFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
                          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <line x1="0" y1="12" x2="260" y2="12" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 4" />
                      <line x1="0" y1={cruiseY.toFixed(1)} x2="260" y2={cruiseY.toFixed(1)} stroke="rgba(255,255,255,0.10)" strokeDasharray="2 3" />
                      <line x1="0" y1="56" x2="260" y2="56" stroke="rgba(255,255,255,0.12)" />
                      <path d={`${pts.join(' ')} L260,56 L0,56 Z`} fill="url(#wsAltSparkFill)" />
                      <path d={pts.join(' ')} fill="none" stroke="url(#wsAltSparkStroke)" strokeWidth="2.1" strokeLinecap="round" />
                      {flight.pois.map((poi) => {
                        const px = (poi.progressPct / 100) * 260;
                        const pa = estimateFlightAltitude(flight, poi.progressPct).altitudeFt;
                        const py = 56 - Math.min(1, pa / ceilAlt) * 44;
                        const fill = poi.side === 'LEFT' ? '#38BDF8' : poi.side === 'RIGHT' ? '#FF9F0A' : '#30D158';
                        return <circle key={poi.id} cx={px} cy={py} r="2.6" fill={fill} stroke="#0B0D12" strokeWidth="0.9" />;
                      })}
                      <circle cx={curX} cy={curY} r="3.8" fill="#FFFFFF" stroke="#0B0D12" strokeWidth="1.4" />
                    </svg>
                  );
                })()}
              </div>

              {/* 7. Tracker & Google AI Overview Links — Always 1 Single Line */}
              <div className="ios-glass-card rounded-full px-3 sm:px-3.5 py-2 flex items-center justify-between gap-1 flex-nowrap overflow-hidden">
                <a
                  href={flightAwareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>FlightAware</span>
                </a>
                <a
                  href={flightRadarUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>Flightradar24</span>
                </a>
                <a
                  href={
                    liveTrack?.icao24
                      ? `https://wingbits.com/?lat=${liveLat.toFixed(4)}&lon=${liveLon.toFixed(4)}&zoom=6.5&flight=${encodeURIComponent(liveTrack.icao24.toLowerCase())}`
                      : `https://wingbits.com/?lat=${liveLat.toFixed(4)}&lon=${liveLon.toFixed(4)}&zoom=6`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>Wingbits</span>
                </a>
                <a
                  href={
                    liveTrack?.icao24
                      ? `https://globe.adsbexchange.com/?icao=${encodeURIComponent(liveTrack.icao24)}`
                      : `https://globe.adsbexchange.com/?lat=${liveLat.toFixed(4)}&lon=${liveLon.toFixed(4)}&zoom=8`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>ADS-B Exch</span>
                </a>
                <a
                  href={getAirlineSeatMapUrls(flight.airlineCode).seatMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#38BDF8] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>SeatMaps</span>
                </a>
                <a
                  href={googleAiOverviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[9.5px] min-[390px]:text-[10px] sm:text-[11px] tracking-[-0.01em] sm:tracking-normal font-medium text-[#38BDF8] hover:underline whitespace-nowrap"
                >
                  <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                  <span>Open in Google</span>
                </a>
              </div>
                </div>
              )}
            </div>
          )}

          {/* Dedicated Maps Pill Section (No Title, Guaranteed 1 Single Line on Mobile & Desktop; Live Coords Bottom-Right) */}
          <div className="space-y-1.5">
            <div className="ios-glass-card rounded-full px-2.5 sm:px-3.5 py-2 flex items-center justify-between gap-1 flex-nowrap overflow-hidden">
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[9px] min-[390px]:text-[9.5px] sm:text-[11px] tracking-[-0.02em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap shrink-0"
              >
                <svg viewBox="0 0 24 24" className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-white/55 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                <span>Open in Google Maps</span>
              </a>
              <a
                href={googleEarthUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[9px] min-[390px]:text-[9.5px] sm:text-[11px] tracking-[-0.02em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap shrink-0"
              >
                <Globe className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-white/55 shrink-0" />
                <span>Open in Google Earth</span>
              </a>
              <a
                href={appleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[9px] min-[390px]:text-[9.5px] sm:text-[11px] tracking-[-0.02em] sm:tracking-normal font-medium text-[#0A84FF] hover:underline whitespace-nowrap shrink-0"
              >
                <svg viewBox="0 0 24 24" className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-white/55 shrink-0" fill="currentColor" aria-hidden="true">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.33c.67-.81 1.12-1.94 1-3.08-.96.04-2.13.64-2.82 1.45-.61.71-1.15 1.86-1.01 2.97 1.08.08 2.16-.54 2.83-1.34z" />
                </svg>
                <span>Open in Apple Maps</span>
              </a>
            </div>
            <div className="px-1 pt-0.5 flex items-center justify-between gap-2 text-[10px] text-white/45 font-mono-tabular whitespace-nowrap">
              <span>
                {isOffline
                  ? 'Offline cache active'
                  : `Synced · ${
                      routeWeather.fetchedAt
                        ? new Date(routeWeather.fetchedAt).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })
                        : 'just now'
                    }`}
              </span>
              <span>{coordLabel}</span>
            </div>
          </div>
        </section>

        {/* 7. Clean Bottom Action Bar: Small Compact Buttons to the Left of Share */}
        <div className="pt-2.5 pb-2 flex items-center justify-between gap-2 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onAddAnotherFlight}
              className="h-9 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onOpenSeatPicker}
              className="h-9 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1 transition"
            >
              <Armchair className="w-3.5 h-3.5" />
              <span>{seatConfirmed ? `Seat ${flight.seat!.code}` : 'Seat'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteFlight(flight.id)}
              aria-label="Remove flight"
              title="Remove flight"
              className="h-9 px-3 rounded-full bg-white/[0.05] text-xs font-medium text-white/60 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onCopyRouteLink}
            className="h-9 px-4 rounded-full bg-white hover:bg-white/90 active:scale-95 text-black text-xs font-bold flex items-center gap-1.5 transition shrink-0"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
};
