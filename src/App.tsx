import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  Search,
  Bot,
  ExternalLink,
  Bell,
  X,
  ChevronLeft,
  ChevronRight,
  Eye,
  Globe,
  Plane,
  Share2,
  Wifi,
} from 'lucide-react';
import {
  AIRPORTS,
  formatFullAirportName,
  getAirportNearbyHighlights,
  hydrateGlobalAirports,
} from './data/airports';
import { AIRLINE_REGISTRY, getAirlineByIcao } from './data/airlines';
import { resolveFlightNumber } from './utils/flightNumberResolver';
import { estimateFlightAltitude } from './utils/altitude';
import { PRESET_FLIGHTS } from './data/presetFlights';
import type {
  AirportInfo,
  FlightRecord,
  LightingOverride,
  NotificationSettings,
  PassportHistoryEntry,
  ScenicPOI,
  SeatAssignment,
  WeatherOverride,
} from './types/flight';
import { APP_CONFIG } from './config';
import {
  DEFAULT_MAP_PACKS,
  archiveFlightsToPassport,
  cacheFlightRouteOffline,
  cacheMapAssetInIndexedDB,
  loadMapPacks,
  loadNotificationSettings,
  loadPassportHistory,
  loadSavedFlights,
  persistFlights,
  persistMapPacks,
  persistNotificationSettings,
  removePassportEntry,
  type OfflineMapPack,
} from './utils/offlineStorage';
import {
  computeDaysUntil,
  getFlightDepartureMs,
  getFlightEndMs,
  getInitialFlightProgressPct,
  partitionUpcomingAndPastFlights,
  sortUpcomingFlights,
} from './utils/flightSchedule';
import {
  formatIsoInTimezone,
  formatLocalTimeEstimate,
  parseFlightIsoTimestamp,
  resolveAirportTimezone,
} from './utils/flightTime';
import {
  dispatchScenicPushNotification,
  requestScenicNotificationPermission,
  useOnlineStatus,
} from './utils/pwaAndAlerts';
// Gmail auth is loaded lazily on demand to keep initial startup fast and lightweight
import { FlightMap } from './components/FlightMap';
import { MyFlightsSheet } from './components/MyFlightsSheet';
import { FlightDetailSheet, type DockDetent, type ExpandedPhotoState } from './components/FlightDetailSheet';
import { PoiCategoryIcon } from './components/PoiCategoryIcon';
import { PoiThumbnail } from './components/PoiThumbnail';
import {
  getPhotoAttribution,
  getPoiThumbnailUrl,
  resolvePhotoAttribution,
  type PhotoAttribution,
} from './data/poiImages';
import { resolveAircraftFromIcao } from './data/aircraftFamilies';
import {
  buildCorridorWaypoints,
  fetchRouteCorridor,
  type RouteCorridorData,
} from './utils/corridorLoader';
import { getFlightCompactTitle, hasRealFlightNumber } from './utils/flightDisplay';
import { getTopRealRoutesForAirport } from './data/realPopularRoutes';
import { simplifyLandmarkName } from './utils/landmarkNames';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from './utils/flightTrack';
import { getPoiGoogleSearchUrl } from './utils/poiSearch';
import {
  buildOfflineFallbackWeather,
  evaluatePoiVisibility,
  type PoiVisibilityEvaluation,
  type RouteWeatherReport,
} from './utils/visibility';
import {
  buildFallbackAuroraForecast,
  fetchAirportMetar,
  fetchGlobalLiveAirliners,
  fetchLiveFlightTelemetry,
  fetchNoaaAuroraForecast,
  getCachedGlobalLiveAirliners,
  getLiveFeedHealth,
  subscribeGlobalLiveAirliners,
  type AirportMetarReport,
  type AuroraForecast,
  type LiveFeedHealth,
  type NearbyAircraft,
} from './utils/liveTelemetry';
import {
  appendTrajectoryPointSafe,
  buildEstimatedDepartureBridge,
  buildGpsTrajectoryPoint,
  createInitialLiveTrackState,
  evaluateFlightPhaseTransition,
  fetchHistoricalAdsbTrack,
  fetchRichLiveAdsbFix,
  getAdaptivePollIntervalMs,
  hasLiveDataProxyConfigured,
  isLiveTrackStale,
  mergeBackfilledTrajectory,
  persistLiveTrack,
  projectPositionOntoFlight,
  validateAdsbFixForFlight,
  type LiveTrackState,
  type TrajectoryPoint,
} from './utils/liveTrackEngine';
import { tryBuildRouteGuideFlight } from './utils/routePlanner';
import {
  computePlaybackPctPerSec,
  findTriggeredPoiOnStep,
  flightPlaybackStore,
  type PlaybackSpeedMultiplier,
} from './utils/flightPlaybackStore';
import { scoreFlightUnified } from './utils/liveRouteIntelligence';
import { type WindApproachPrediction } from './utils/aerialPhysics';
import { loadGlobalAirports } from './utils/geoDataLoader';
import { WindowSeatLogo } from './components/WindowSeatLogo';
import type { Camera3DMode, ExploreMapPoi } from './components/EarthHybridMap';
import { OnboardingExperience } from './components/OnboardingExperience';
import { AgentsModal } from './components/AgentsModal';
import { LandingPage } from './components/LandingPage';
import { findScenicRoutesNearLocation } from './utils/celestial';
import { syncRouteSeoMetadata } from './utils/routeSeo';

const OfflineAndAlertsView = React.lazy(() =>
  import('./components/OfflineAndAlertsView').then((m) => ({ default: m.OfflineAndAlertsView }))
);
const SearchFlightSheet = React.lazy(() =>
  import('./components/SearchFlightSheet').then((m) => ({ default: m.SearchFlightSheet }))
);
import type { SeatSyncUpdate } from './components/SeatPickerModal';
const SeatPickerModal = React.lazy(() =>
  import('./components/SeatPickerModal').then((m) => ({ default: m.SeatPickerModal }))
);
const RealShareModal = React.lazy(() =>
  import('./components/RealShareModal').then((m) => ({ default: m.RealShareModal }))
);

type NavTab = 'detail' | 'flights' | 'search' | 'settings';

interface ScenicToast {
  id: string;
  title: string;
  subtitle: string;
  side: ScenicPOI['side'];
  poiId?: string;
  actionLabel?: string;
  actionUrl?: string;
}

function formatEtaHoursMin(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

// Position the plane JUST BEFORE a landmark so you see it coming into view out the window (never already past it!)
function getLeadProgressForPoi(poiProgressPct: number): number {
  const leadOffset =
    poiProgressPct <= 5
      ? Math.min(1.4, poiProgressPct * 0.65)
      : poiProgressPct <= 14
      ? 2.2
      : 3.2;
  return Math.max(0.4, Number((poiProgressPct - leadOffset).toFixed(1)));
}

function pickUpcomingFlight(list: FlightRecord[]): FlightRecord | null {
  if (list.length === 0) return null;
  const sorted = sortUpcomingFlights(list);
  return sorted[0] ?? list[0];
}

function buildStarterFlights(): FlightRecord[] {
  const res = tryBuildRouteGuideFlight({
    originQuery: 'AKL',
    destinationQuery: 'ZQN',
    departureTime: '10:30',
  });
  if (!res.ok) return [];
  return [{ ...res.flight, id: 'starter-akl-zqn', isRoutePreview: true }];
}

const INITIAL_STARTER_FLIGHTS: FlightRecord[] = buildStarterFlights();

export default function App() {
  const isOnline = useOnlineStatus();
  const [isOfflineSimulated, setIsOfflineSimulated] = useState(false);
  const effectivelyOffline = !isOnline || isOfflineSimulated;

  const [flights, setFlights] = useState<FlightRecord[]>(() => INITIAL_STARTER_FLIGHTS);
  const [activePreviewFlight, setActivePreviewFlight] = useState<FlightRecord | null>(null);
  const [passportHistory, setPassportHistory] = useState<PassportHistoryEntry[]>([]);
  const [viewedPastFlight, setViewedPastFlight] = useState<FlightRecord | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('search');
  const [activeFlightId, setActiveFlightId] = useState<string | null>(null);
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);

  const [flightProgressPct, setFlightProgressPct] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeedMultiplier>(1);
  const [pendingFlightLookupQuery, setPendingFlightLookupQuery] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(
    APP_CONFIG.defaults.autoStartFlightSimulation
  );
  const [isAutoPoiPan, setIsAutoPoiPan] = useState<boolean>(false);
  const [followPlane, setFollowPlane] = useState<boolean>(false);

  // 3-position mobile & tablet dock (< 1024px): pill (10dvh), bottom third (36dvh), full screen (94dvh)
  // Desktop (>= 1024px) always renders full-screen side-by-side widget
  const [isWideScreen, setIsWideScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false
  );
  const [dockDetent, setDockDetent] = useState<DockDetent>('pill');
  const [dragHeightVh, setDragHeightVh] = useState<number | null>(null);

  const [seatPickerFlightId, setSeatPickerFlightId] = useState<string | null>(null);
  const [seatPickerFocusSync, setSeatPickerFocusSync] = useState<boolean>(false);
  const [expandedPhoto, setExpandedPhoto] = useState<ExpandedPhotoState | null>(null);
  const [expandedPhotoAttr, setExpandedPhotoAttr] = useState<PhotoAttribution | null>(null);
  const [routeCorridorByKey, setRouteCorridorByKey] = useState<
    Record<string, RouteCorridorData | null>
  >({});
  const [windowViewSide, setWindowViewSide] = useState<Camera3DMode>(null);
  const [selectedAirport, setSelectedAirport] = useState<AirportInfo | null>(null);
  const [selectedExplorePoi, setSelectedExplorePoi] = useState<ExploreMapPoi | null>(null);
  const [airportMetar, setAirportMetar] = useState<AirportMetarReport | null>(null);
  const [loadingMetar, setLoadingMetar] = useState<boolean>(false);
  const [liveAirliners, setLiveAirliners] = useState<NearbyAircraft[]>(() =>
    getCachedGlobalLiveAirliners()
  );
  const [liveFeedHealth, setLiveFeedHealth] = useState<LiveFeedHealth>(() =>
    getLiveFeedHealth(effectivelyOffline)
  );
  const [showLiveFeedBanner, setShowLiveFeedBanner] = useState<boolean>(false);
  const backfilledHexByFlightRef = useRef<Set<string>>(new Set());
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [landingSection, setLandingSection] = useState<'overview' | 'routes' | 'compare' | 'agents'>('overview');
  const [showLandingPage, setShowLandingPage] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (
      params.get('from') ||
      params.get('to') ||
      params.get('route') ||
      params.get('flight') ||
      params.get('map') === '1'
    ) {
      return false;
    }
    if (window.matchMedia?.('(display-mode: standalone)').matches) {
      return false;
    }
    try {
      if (window.sessionStorage.getItem('ws_entered_map') === '1') return false;
    } catch {
      // ignore
    }
    return true;
  });
  const [showAgentsModal, setShowAgentsModal] = useState<boolean>(false);
  const [shareModalState, setShareModalState] = useState<{
    flight: FlightRecord;
    poi: ScenicPOI | null;
  } | null>(null);
  const [hasPannedAway, setHasPannedAway] = useState(false);
  const [recenterNonce, setRecenterNonce] = useState(0);
  const [focusPlaneTrigger, setFocusPlaneTrigger] = useState(0);
  const [hudTapVisible, setHudTapVisible] = useState(false);
  const [liveTrackByFlight, setLiveTrackByFlight] = useState<Record<string, LiveTrackState>>({});
  const [gpsOptIn, setGpsOptIn] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ws_gps_opt_in') === '1';
    } catch {
      return false;
    }
  });
  const [showConnectivityCard, setShowConnectivityCard] = useState<boolean>(false);
  const [offlineWifiDismissed, setOfflineWifiDismissed] = useState<boolean>(false);

  // Gmail Workspace Auth (token kept strictly in memory)
  const [gmailUser, setGmailUser] = useState<User | null>(null);
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);
  const [gmailAuthError, setGmailAuthError] = useState<string | null>(null);

  const [mapPacks, setMapPacks] = useState<OfflineMapPack[]>(DEFAULT_MAP_PACKS);
  const [notifSettings, setNotifSettings] = useState<NotificationSettings>({
    enabled: true,
    leadMinutes: 2,
    onlyMySide: true,
    auroraAlerts: true,
  });
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [scenicToast, setScenicToast] = useState<ScenicToast | null>(null);

  const [lightingOverride, setLightingOverride] = useState<LightingOverride>('auto');
  // Use live weather when available; missing forecasts fall back honestly to "No forecast"
  const [weatherOverride, setWeatherOverride] = useState<WeatherOverride>('auto');
  const [sunPreference, setSunPreference] = useState<'shade' | 'sun'>('shade');
  const [auroraForecast, setAuroraForecast] = useState<AuroraForecast>(() =>
    buildFallbackAuroraForecast()
  );
  const [routeWeatherByFlight, setRouteWeatherByFlight] = useState<
    Record<string, RouteWeatherReport>
  >({});
  const [windApproachByFlight, setWindApproachByFlight] = useState<
    Record<string, WindApproachPrediction | null>
  >({});

  const triggeredPoisRef = useRef<Set<string>>(new Set());
  const prevCalloutPctRef = useRef<number>(0);
  const lastScenicToastMsRef = useRef<number>(0);
  const pendingPoiQueueRef = useRef<Array<{ flight: FlightRecord; poi: ScenicPOI; leadMin: number }>>([]);
  const pendingPoiTimerRef = useRef<number | null>(null);
  const userInteractedRef = useRef<boolean>(false);
  const hasHydratedSavedRef = useRef<boolean>(false);
  const zoomSpeedFactorRef = useRef<number>(1);
  const manualPoiLockUntilRef = useRef<number>(0);
  const liveAutoStartedIdsRef = useRef<Set<string>>(new Set());
  const selectedPoiIdRef = useRef<string | null>(null);
  selectedPoiIdRef.current = selectedPoiId;
  const isSimulatingRef = useRef<boolean>(false);
  isSimulatingRef.current = isSimulating;
  const isAutoPoiPanRef = useRef<boolean>(false);
  isAutoPoiPanRef.current = isAutoPoiPan;
  const autoTourVisitedRef = useRef<Set<string>>(new Set());
  const autoTourTimerRef = useRef<number | null>(null);
  const isManualPlayRef = useRef<boolean>(false);
  const windowViewSideRef = useRef<Camera3DMode>(windowViewSide);
  windowViewSideRef.current = windowViewSide;
  const activeFlightRef = useRef<FlightRecord | null>(null);
  const playbackProgressRef = useRef<number>(0);
  const playbackSpeedRef = useRef<PlaybackSpeedMultiplier>(1);
  playbackSpeedRef.current = playbackSpeed;

  const setPlaybackProgressImmediate = useCallback(
    (pct: number, source: 'snap' | 'scrub' = 'snap', flightIdOverride?: string | null) => {
      const clamped = Math.max(0, Math.min(100, pct));
      playbackProgressRef.current = clamped;
      prevCalloutPctRef.current = clamped;
      flightPlaybackStore.setFlightProgress(
        flightIdOverride !== undefined ? flightIdOverride : activeFlightRef.current?.id ?? null,
        clamped,
        source
      );
      setFlightProgressPct(clamped);
    },
    []
  );

  const sheetDragRef = useRef<{
    active: boolean;
    startY: number;
    startVh: number;
    startTime: number;
  }>({ active: false, startY: 0, startVh: 10, startTime: 0 });

  useEffect(() => {
    (async () => {
      const existing = await loadPassportHistory();
      const presetById = new Map(PRESET_FLIGHTS.map((f) => [f.id, f]));
      const hydrated = existing.map((entry) => {
        const preset = presetById.get(entry.flightId);
        if (preset && entry.flightSnapshot) {
          return {
            ...entry,
            flightSnapshot: {
              ...entry.flightSnapshot,
              bookingCode: undefined,
              delayIndex: undefined,
              pois: preset.pois,
              origin: preset.origin,
              destination: preset.destination,
            },
          };
        }
        return entry;
      });
      setPassportHistory(hydrated);

      const saved = await loadSavedFlights();
      hasHydratedSavedRef.current = true;

      let loggedUpcoming: FlightRecord[] = [];
      if (saved && saved.length > 0) {
        const presetMap = new Map(PRESET_FLIGHTS.map((p) => [p.id, p]));
        const syncedSaved = saved.map((f) => {
          const fresh = presetMap.get(f.id);
          if (fresh) {
            return {
              ...f,
              bookingCode: undefined,
              delayIndex: undefined,
              pois: fresh.pois,
              waypoints: fresh.waypoints,
              origin: fresh.origin,
              destination: fresh.destination,
            };
          }
          return {
            ...f,
            origin: {
              ...f.origin,
              name: formatFullAirportName(f.origin.name),
              timezone: resolveAirportTimezone(f.origin.lat, f.origin.lon, f.origin.timezone),
            },
            destination: {
              ...f.destination,
              name: formatFullAirportName(f.destination.name),
              timezone: resolveAirportTimezone(
                f.destination.lat,
                f.destination.lon,
                f.destination.timezone
              ),
            },
          };
        });
        const { upcoming, passed } = partitionUpcomingAndPastFlights(syncedSaved);
        if (passed.length > 0) {
          const updated = await archiveFlightsToPassport(passed);
          setPassportHistory(updated);
        }
        loggedUpcoming = upcoming.filter((f) => !f.isRoutePreview);
        setFlights(loggedUpcoming);
      } else {
        setFlights([]);
      }

      // 1. Deep-Link Hydration (?from=JFK&to=SEA, ?route=JFK-SEA, or ?flight=AS1067)
      // Wait for global airport dataset BEFORE opening shared links so secondary airports never fail,
      // and NEVER replace the user's saved flights.
      const urlParams =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const routePair = urlParams?.get('route')?.trim().split(/[-_]/);
      const sharedFrom = urlParams?.get('from')?.trim() || routePair?.[0]?.trim();
      const sharedTo = urlParams?.get('to')?.trim() || routePair?.[1]?.trim();
      const sharedFlightParam = urlParams?.get('flight')?.trim() || '';
      const sharedTime = urlParams?.get('time')?.trim() || undefined;
      const sharedDate = urlParams?.get('date')?.trim() || undefined;
      const sharedPoiQuery = urlParams?.get('poi')?.trim().toLowerCase() || '';

      if ((sharedFrom && sharedTo) || sharedFlightParam) {
        try {
          const airportMap = await loadGlobalAirports();
          hydrateGlobalAirports(Array.from(airportMap.values()));
        } catch {
          // continue with core airports if offline / unavailable
        }
      }

      if (sharedFlightParam && !(sharedFrom && sharedTo)) {
        setShowLandingPage(false);
        setPendingFlightLookupQuery(sharedFlightParam);
        setActiveTab('search');
        setDockDetent(window.matchMedia('(min-width: 1024px)').matches ? 'full' : 'half');
        return;
      }

      if (sharedFrom && sharedTo) {
        const built = tryBuildRouteGuideFlight({
          flightNumber: sharedFlightParam || undefined,
          originQuery: sharedFrom,
          destinationQuery: sharedTo,
          departureDate: sharedDate,
          departureTime: sharedTime,
        });
        if (!built.ok) {
          setShowLandingPage(false);
          setActiveTab('search');
          setDockDetent(window.matchMedia('(min-width: 1024px)').matches ? 'full' : 'half');
          setScenicToast({
            id: `shared-err-${Date.now()}`,
            title: 'Could not open shared route',
            subtitle: built.error,
            side: 'BOTH',
          });
          return;
        }
        const sharedFlight = built.flight;
        setShowLandingPage(false);
        setActivePreviewFlight(sharedFlight);
        setActiveTab('detail');
        setDockDetent('half');
        setIsSimulating(false);
        if (sharedPoiQuery) {
          const matched = sharedFlight.pois.find((p) =>
            p.name.toLowerCase().includes(sharedPoiQuery)
          );
          if (matched) {
            setSelectedPoiId(matched.id);
            setPlaybackProgressImmediate(
              getLeadProgressForPoi(matched.progressPct),
              'snap',
              sharedFlight.id
            );
          } else {
            setPlaybackProgressImmediate(0, 'snap', sharedFlight.id);
          }
        } else {
          setPlaybackProgressImmediate(0, 'snap', sharedFlight.id);
        }
        return;
      }

      // 2. Smart Returning-Flyer Loading State:
      // If the user has an active or upcoming logged flight within 24 hours, open straight into their
      // flight pill on the 3D globe; otherwise open on the globe centered on their region with Search ready!
      if (!userInteractedRef.current) {
        const nowMs = Date.now();
        const flightWithin24h =
          loggedUpcoming.find((f) => f.status === 'In Flight') ??
          loggedUpcoming.find((f) => {
            const depMs = getFlightDepartureMs(f);
            return depMs !== null && depMs >= nowMs - 6 * 3600_000 && depMs <= nowMs + 24 * 3600_000;
          }) ??
          null;

        if (flightWithin24h) {
          setShowLandingPage(false);
          setActiveFlightId(flightWithin24h.id);
          setPlaybackProgressImmediate(
            getInitialFlightProgressPct(flightWithin24h, nowMs),
            'snap',
            flightWithin24h.id
          );
          setIsSimulating(false);
          setActiveTab('detail');
          setDockDetent('pill');
        } else {
          setActiveFlightId(null);
          setActiveTab('search');
          setDockDetent(window.matchMedia('(min-width: 1024px)').matches ? 'full' : 'half');
        }
      }
    })();
    loadMapPacks().then((packs) => {
      setMapPacks(packs);
      // Silently auto-cache the 740 KB offline world map in the background so users never need a manual Download button
      const basePack = packs.find((p) => p.id === 'global-50m');
      if (basePack && !basePack.downloaded && typeof navigator !== 'undefined' && navigator.onLine) {
        window.setTimeout(() => {
          cacheMapAssetInIndexedDB(basePack)
            .then(() => {
              const updated = packs.map((p) =>
                p.id === basePack.id
                  ? { ...p, downloaded: true, downloadedAt: new Date().toISOString() }
                  : p
              );
              setMapPacks(updated);
              persistMapPacks(updated);
            })
            .catch(() => undefined);
        }, 2500);
      }
    });
    loadNotificationSettings().then(setNotifSettings);
    // Lazily hydrate ~5,300+ OurAirports commercial airports after first paint for global search
    const hydrateTimer = window.setTimeout(() => {
      loadGlobalAirports()
        .then((airportMap) => hydrateGlobalAirports(Array.from(airportMap.values())))
        .catch(() => undefined);
    }, 900);

    let unsubscribeAuth: (() => void) | undefined;
    let authCancelled = false;
    const authTimer = window.setTimeout(() => {
      import('./utils/gmailAuth')
        .then(({ initGmailAuth }) => {
          if (authCancelled) return;
          unsubscribeAuth = initGmailAuth(
            (user, token) => {
              setGmailUser(user);
              setGmailToken(token);
            },
            () => {
              setGmailUser(null);
              setGmailToken(null);
            }
          );
        })
        .catch(() => undefined);
    }, 1200);

    const mq = window.matchMedia('(min-width: 1024px)');
    const handleMq = (e: MediaQueryListEvent) => setIsWideScreen(e.matches);
    setIsWideScreen(mq.matches);
    mq.addEventListener('change', handleMq);

    const checkExpiredFlights = () => {
      setFlights((prev) => {
        const { upcoming, passed } = partitionUpcomingAndPastFlights(prev);
        if (passed.length === 0) return prev;
        archiveFlightsToPassport(passed).then(setPassportHistory);
        setActiveFlightId((currId) => {
          if (currId && upcoming.some((f) => f.id === currId)) return currId;
          const next = pickUpcomingFlight(upcoming);
          if (next) {
            setPlaybackProgressImmediate(getInitialFlightProgressPct(next), 'snap', next.id);
          }
          return next?.id ?? null;
        });
        return upcoming;
      });
    };
    const expiryInterval = window.setInterval(checkExpiredFlights, 60_000);
    window.addEventListener('focus', checkExpiredFlights);

    return () => {
      authCancelled = true;
      window.clearTimeout(authTimer);
      window.clearTimeout(hydrateTimer);
      unsubscribeAuth?.();
      mq.removeEventListener('change', handleMq);
      window.clearInterval(expiryInterval);
      window.removeEventListener('focus', checkExpiredFlights);
    };
  }, []);

  useEffect(() => {
    if (!hasHydratedSavedRef.current) return;
    // Only persist genuinely logged flights — preview routes stay ephemeral until user logs them
    persistFlights(flights.filter((f) => !f.isRoutePreview));
  }, [flights]);

  const activeFlight =
    activePreviewFlight ??
    viewedPastFlight ??
    (activeFlightId ? flights.find((f) => f.id === activeFlightId) ?? null : null);
  activeFlightRef.current = activeFlight;

  const activeFlightTrackCoords = useMemo(
    () => (activeFlight ? buildFlightTrackCoords(activeFlight) : []),
    [activeFlight]
  );

  const activeCorridorKey = activeFlight
    ? `${activeFlight.origin.iata}-${activeFlight.destination.iata}`
    : null;
  const activeRouteCorridor = activeCorridorKey
    ? routeCorridorByKey[activeCorridorKey] ?? null
    : null;

  const corridorAppliedFlightIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!activeFlight || !activeCorridorKey) return;
    const targetFlightId = activeFlight.id;

    const applyObservedCorridor = (corridor: RouteCorridorData | null) => {
      if (!corridor || corridor.sampleCount < 5) return;
      if (corridorAppliedFlightIdsRef.current.has(targetFlightId)) return;
      corridorAppliedFlightIdsRef.current.add(targetFlightId);
      // Force live POI & side re-scoring against the real observed corridor centerline!
      liveOptimizedFlightsRef.current.delete(targetFlightId);
      const applyToFlight = (f: FlightRecord): FlightRecord => {
        if (f.id !== targetFlightId) return f;
        const nextWps = buildCorridorWaypoints(f, corridor);
        return nextWps ? { ...f, waypoints: nextWps } : f;
      };
      setActivePreviewFlight((prev) => (prev ? applyToFlight(prev) : prev));
      setFlights((prev) => prev.map(applyToFlight));
    };

    if (activeCorridorKey in routeCorridorByKey) {
      applyObservedCorridor(routeCorridorByKey[activeCorridorKey] ?? null);
      return;
    }

    let cancelled = false;
    fetchRouteCorridor(activeFlight.origin.iata, activeFlight.destination.iata, {
      isOffline: effectivelyOffline,
    }).then((corridor) => {
      if (cancelled) return;
      setRouteCorridorByKey((prev) => ({ ...prev, [activeCorridorKey]: corridor }));
      applyObservedCorridor(corridor);
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeFlight?.origin.iata,
    activeFlight?.destination.iata,
    activeFlight?.id,
    activeCorridorKey,
    routeCorridorByKey,
    effectivelyOffline,
  ]);

  useEffect(() => {
    if (!expandedPhoto?.url) {
      setExpandedPhotoAttr(null);
      return;
    }
    let cancelled = false;
    setExpandedPhotoAttr(getPhotoAttribution(expandedPhoto.url));
    resolvePhotoAttribution(expandedPhoto.url).then((attr) => {
      if (!cancelled && attr) setExpandedPhotoAttr(attr);
    });
    return () => {
      cancelled = true;
    };
  }, [expandedPhoto?.url]);

  const allMapFlights = useMemo(() => {
    const map = new Map<string, FlightRecord>();
    if (activePreviewFlight) {
      map.set(activePreviewFlight.id, activePreviewFlight);
    }
    for (const f of flights) {
      map.set(f.id, f);
    }
    for (const entry of passportHistory) {
      if (entry.flightSnapshot && !map.has(entry.flightSnapshot.id)) {
        map.set(entry.flightSnapshot.id, entry.flightSnapshot);
      }
    }
    return Array.from(map.values());
  }, [activePreviewFlight, flights, passportHistory]);

  useEffect(() => {
    let cancelled = false;
    fetchNoaaAuroraForecast(effectivelyOffline).then((forecast) => {
      if (!cancelled) {
        setAuroraForecast(forecast);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectivelyOffline]);

  const liveOptimizedFlightsRef = useRef<Set<string>>(new Set());
  const [optimizingFlightId, setOptimizingFlightId] = useState<string | null>(null);
  const [ratingFlashNonce, setRatingFlashNonce] = useState<number>(0);

  const activeFlightWaypointsLen = activeFlight?.waypoints?.length ?? 0;
  const activeFlightDepIso = activeFlight?.departureTimeISO ?? '';
  const activeFlightNum = activeFlight?.flightNumber ?? '';

  useEffect(() => {
    if (!activeFlight) return;
    let cancelled = false;
    const flightSnapshot = activeFlight;
    const needsOptimization = !liveOptimizedFlightsRef.current.has(flightSnapshot.id);
    const optStartMs = Date.now();
    let capPulseTimer: number | undefined;
    if (needsOptimization) {
      setOptimizingFlightId(flightSnapshot.id);
      // Hard-cap visual pill pulse at <= 0.3s max so ratings feel snappy and instantaneous
      capPulseTimer = window.setTimeout(() => {
        setOptimizingFlightId((curr) => (curr === flightSnapshot.id ? null : curr));
      }, 280);
    }

    scoreFlightUnified(flightSnapshot, effectivelyOffline, auroraForecast).then(async (scored) => {
      if (cancelled) return;
      setRouteWeatherByFlight((prev) => ({
        ...prev,
        [flightSnapshot.id]: scored.weather,
      }));
      setWindApproachByFlight((prev) => ({
        ...prev,
        [flightSnapshot.id]: scored.windApproach,
      }));

      if (!needsOptimization) {
        setOptimizingFlightId((curr) => (curr === flightSnapshot.id ? null : curr));
        return;
      }
      liveOptimizedFlightsRef.current.add(flightSnapshot.id);

      if (capPulseTimer !== undefined) {
        window.clearTimeout(capPulseTimer);
      }
      setFlights((prev) =>
        prev.map((f) => {
          if (f.id !== flightSnapshot.id) return f;
          const enriched: FlightRecord = {
            ...f,
            pois: scored.pois,
            aiOverview: scored.aiOverview,
          };
          cacheFlightRouteOffline(enriched);
          return enriched;
        })
      );
      setActivePreviewFlight((prev) =>
        prev && prev.id === flightSnapshot.id
          ? { ...prev, pois: scored.pois, aiOverview: scored.aiOverview }
          : prev
      );
      setViewedPastFlight((prev) =>
        prev && prev.id === flightSnapshot.id
          ? { ...prev, pois: scored.pois, aiOverview: scored.aiOverview }
          : prev
      );
      setOptimizingFlightId((curr) => (curr === flightSnapshot.id ? null : curr));
      setRatingFlashNonce((n) => n + 1);
    });
    return () => {
      cancelled = true;
      if (capPulseTimer !== undefined) {
        window.clearTimeout(capPulseTimer);
      }
    };
  }, [
    activeFlight?.id,
    activeFlightWaypointsLen,
    activeFlightDepIso,
    effectivelyOffline,
    auroraForecast,
  ]);

  // Priority 0 Live Flight Tracking Engine:
  // - IATA->ICAO callsign resolution (AS1067 -> ASA1067) across adsb.lol -> airplanes.live -> FlyItalyADSB
  // - 7-state machine (SCHEDULED -> TAXI -> TAKEOFF_ROLL -> AIRBORNE -> CRUISE -> DESCENT -> LANDED)
  // - Adaptive polling (45s scheduled, 8s taxi/roll, 15s airborne), tab-hidden pause + catch-up, exponential backoff
  // - OpenSky /api/tracks/all historical backfill + clearly separated Estimated departure bridge
  // - Phone GPS watchPosition near window (works even in Airplane Mode!)
  useEffect(() => {
    if (!activeFlight || activeTab !== 'detail') return;
    const flightSnapshot = activeFlight;
    let cancelled = false;
    let pollTimer: number | null = null;
    let consecutiveErrors = 0;

    let currentTrack =
      liveTrackByFlight[flightSnapshot.id] ??
      createInitialLiveTrackState(flightSnapshot, effectivelyOffline);
    setLiveTrackByFlight((prev) =>
      prev[flightSnapshot.id] ? prev : { ...prev, [flightSnapshot.id]: currentTrack }
    );

    const logTransition = (from: string, to: string, detail: string) => {
      if (from !== to) {
        console.info(`[WindowSeat Live] ${flightSnapshot.flightNumber || flightSnapshot.id}: ${from} -> ${to} (${detail})`);
      }
    };

    const applyLiveProgressIfFree = (nextPct: number, shouldForceLock: boolean, altFt: number, gsMph: number) => {
      const isManuallyInspecting =
        Date.now() < manualPoiLockUntilRef.current ||
        (selectedPoiIdRef.current !== null && !isSimulatingRef.current);

      if (!isManuallyInspecting || shouldForceLock) {
        isManualPlayRef.current = false;
        setPlaybackProgressImmediate(nextPct, 'snap', flightSnapshot.id);
        setIsSimulating(true);
        setFollowPlane(true);
        if (shouldForceLock) {
          const cam: Camera3DMode = flightSnapshot.seat?.confirmedBeforeTakeoff
            ? flightSnapshot.seat.side
            : 'AUTO';
          setWindowViewSide(cam);
          if (!isWideScreen) setDockDetent('pill');
        }
      }

      setFlights((prev) =>
        prev.map((f) =>
          f.id === flightSnapshot.id
            ? {
                ...f,
                status: 'In Flight',
                cruiseAltitudeFt:
                  altFt > 1000 ? Math.max(f.cruiseAltitudeFt, altFt) : f.cruiseAltitudeFt,
                cruiseSpeedMph: gsMph > 120 ? gsMph : f.cruiseSpeedMph,
              }
            : f
        )
      );
    };

    // 1. Live Phone GPS sync (strictly opt-in; works even in Airplane Mode near the window!)
    let gpsWatchId: number | null = null;
    if (gpsOptIn && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      try {
        gpsWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (cancelled) return;
            const { point, progressPct: gpsPct, isInCorridor } = buildGpsTrajectoryPoint(
              flightSnapshot,
              pos
            );
            if (!isInCorridor) return;
            const prevPhase = currentTrack.phase;
            const nextPhase = evaluateFlightPhaseTransition(
              prevPhase,
              {
                lat: point.lat,
                lon: point.lon,
                altitudeFt: point.altitudeFt,
                groundSpeedKt: point.groundSpeedKt,
                verticalRateFpm: 0,
                onGround: point.altitudeFt < 350 && point.groundSpeedKt < 65,
              },
              flightSnapshot
            );
            const justTookOff =
              (prevPhase === 'SCHEDULED' || prevPhase === 'TAXI' || prevPhase === 'TAKEOFF_ROLL') &&
              (nextPhase === 'AIRBORNE' || nextPhase === 'CRUISE');
            logTransition(prevPhase, nextPhase, `GPS ${point.altitudeFt}ft ${point.groundSpeedKt}kt`);

            const updatedPts = appendTrajectoryPointSafe(currentTrack.confirmedPoints, point);
            const bridge =
              updatedPts.length > 0 && currentTrack.estimatedBridgePoints.length === 0
                ? buildEstimatedDepartureBridge(flightSnapshot, updatedPts[0])
                : currentTrack.estimatedBridgePoints;

            currentTrack = {
              ...currentTrack,
              phase: nextPhase,
              syncKind: 'gps-live',
              statusLabel: 'GPS Live',
              providerName: 'Device GPS',
              confirmedPoints: updatedPts,
              estimatedBridgePoints: bridge,
              currentLat: point.lat,
              currentLon: point.lon,
              currentAltFt: point.altitudeFt,
              currentSpeedKt: point.groundSpeedKt,
              currentTrackDeg: point.trackDeg,
              progressPct: gpsPct,
              actualTakeoffMs:
                currentTrack.actualTakeoffMs ?? (justTookOff ? Date.now() : null),
              lastFixMs: point.timestampMs,
              limitedData: false,
            };
            persistLiveTrack(currentTrack);
            setLiveTrackByFlight((prev) => ({ ...prev, [flightSnapshot.id]: currentTrack }));
            if (nextPhase === 'AIRBORNE' || nextPhase === 'CRUISE' || nextPhase === 'DESCENT') {
              const firstAirborneLock = !liveAutoStartedIdsRef.current.has(flightSnapshot.id);
              if (firstAirborneLock) liveAutoStartedIdsRef.current.add(flightSnapshot.id);
              applyLiveProgressIfFree(
                gpsPct,
                justTookOff || firstAirborneLock,
                point.altitudeFt,
                Math.round(point.groundSpeedKt * 1.15078)
              );
            }
          },
          () => {
            // GPS unavailable or denied — silently rely on ADS-B / Offline Synced
          },
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
        );
      } catch {
        // ignore geolocation errors
      }
    }

    // 2. Adaptive ADS-B Polling via configured proxy ONLY (browsers cannot call raw ADS-B feeds directly).
    // Never poll until close to departure (-2h..+2h of arrival), pause when hidden, stop after landing.
    const depMsForPoll = getFlightDepartureMs(flightSnapshot);
    const endMsForPoll = getFlightEndMs(flightSnapshot);
    const nowForPoll = Date.now();
    const withinFlightWindow =
      flightSnapshot.status === 'In Flight' ||
      (depMsForPoll !== null && endMsForPoll !== null
        ? nowForPoll >= depMsForPoll - 2 * 3600_000 && nowForPoll <= endMsForPoll + 2 * 3600_000
        : computeDaysUntil(flightSnapshot) <= 0);

    const shouldPollAdsb =
      hasLiveDataProxyConfigured() &&
      !effectivelyOffline &&
      hasRealFlightNumber(flightSnapshot) &&
      withinFlightWindow;

    const scheduleNextPoll = () => {
      if (cancelled || !shouldPollAdsb || document.hidden) return;
      const delayMs = getAdaptivePollIntervalMs(currentTrack.phase, consecutiveErrors);
      if (delayMs <= 0) return; // Stop polling after landing
      pollTimer = window.setTimeout(runAdsbPoll, delayMs);
    };

    const runAdsbPoll = async () => {
      if (cancelled || !shouldPollAdsb || document.hidden) return;
      try {
        const fix = await fetchRichLiveAdsbFix(flightSnapshot.flightNumber, false);
        if (cancelled) return;
        if (!fix) {
          consecutiveErrors = Math.min(5, consecutiveErrors + 1);
          // Preserve last known valid trajectory; mark stale if telemetry delayed > 90s
          if (currentTrack.syncKind !== 'gps-live') {
            const stale = isLiveTrackStale(currentTrack);
            currentTrack = {
              ...currentTrack,
              statusLabel: stale && currentTrack.confirmedPoints.length > 0 ? 'Delayed' : currentTrack.statusLabel,
              limitedData: stale && currentTrack.confirmedPoints.length > 0,
            };
            setLiveTrackByFlight((prev) => ({ ...prev, [flightSnapshot.id]: currentTrack }));
          }
          scheduleNextPoll();
          return;
        }

        // Validate fix against flight corridor, speed/altitude envelope & departure date window
        const validation = validateAdsbFixForFlight(fix, flightSnapshot);
        if (!validation.valid) {
          consecutiveErrors = Math.min(5, consecutiveErrors + 1);
          scheduleNextPoll();
          return;
        }

        consecutiveErrors = 0;
        const prevPhase = currentTrack.phase;
        const nextPhase = evaluateFlightPhaseTransition(prevPhase, fix, flightSnapshot);
        const justTookOff =
          (prevPhase === 'SCHEDULED' || prevPhase === 'TAXI' || prevPhase === 'TAKEOFF_ROLL') &&
          (nextPhase === 'AIRBORNE' || nextPhase === 'CRUISE' || nextPhase === 'DESCENT');
        logTransition(prevPhase, nextPhase, `${fix.provider} ${fix.callsign} ${fix.altitudeFt}ft ${fix.groundSpeedKt}kt`);

        const { progressPct: adsbPct } = projectPositionOntoFlight(flightSnapshot, fix.lat, fix.lon);
        const pt: TrajectoryPoint = {
          lat: fix.lat,
          lon: fix.lon,
          altitudeFt: fix.altitudeFt,
          groundSpeedKt: fix.groundSpeedKt,
          trackDeg: fix.trackDeg,
          verticalRateFpm: fix.verticalRateFpm,
          timestampMs: fix.timestampMs,
          provenance: 'confirmed-adsb',
        };

        let pts = appendTrajectoryPointSafe(currentTrack.confirmedPoints, pt);
        let bridge = currentTrack.estimatedBridgePoints;

        // Backfill real takeoff-to-current GPS path from OpenSky once per flight hex
        const backfillKey = `${flightSnapshot.id}:${fix.icao24}`;
        if (fix.icao24 && !backfilledHexByFlightRef.current.has(backfillKey)) {
          backfilledHexByFlightRef.current.add(backfillKey);
          const backfilled = await fetchHistoricalAdsbTrack(fix.icao24, flightSnapshot, false);
          if (!cancelled && backfilled.length >= 2) {
            pts = mergeBackfilledTrajectory(backfilled, pts);
            const firstDistPct = projectPositionOntoFlight(
              flightSnapshot,
              pts[0].lat,
              pts[0].lon
            ).progressPct;
            if (firstDistPct <= 5) {
              bridge = [];
            } else {
              bridge = buildEstimatedDepartureBridge(flightSnapshot, pts[0]);
            }
          }
        }

        if (pts.length > 0 && bridge.length === 0 && adsbPct > 4) {
          const firstPct = projectPositionOntoFlight(flightSnapshot, pts[0].lat, pts[0].lon).progressPct;
          if (firstPct > 4) {
            bridge = buildEstimatedDepartureBridge(flightSnapshot, pts[0]);
          }
        }

        const isAirbornePhase =
          nextPhase === 'AIRBORNE' || nextPhase === 'CRUISE' || nextPhase === 'DESCENT';

        currentTrack = {
          ...currentTrack,
          phase: nextPhase,
          syncKind: 'adsb-live',
          statusLabel:
            nextPhase === 'TAXI' || nextPhase === 'TAKEOFF_ROLL'
              ? 'Taxiing'
              : nextPhase === 'LANDED'
              ? 'Landed'
              : 'ADS-B Live',
          providerName: fix.provider,
          icao24: fix.icao24 || currentTrack.icao24,
          registration: fix.registration || currentTrack.registration,
          squawk: fix.squawk || currentTrack.squawk,
          callsignUsed: fix.callsign,
          confirmedPoints: pts,
          estimatedBridgePoints: bridge,
          currentLat: fix.lat,
          currentLon: fix.lon,
          currentAltFt: fix.altitudeFt,
          currentSpeedKt: fix.groundSpeedKt,
          currentTrackDeg: fix.trackDeg,
          progressPct: adsbPct,
          actualTakeoffMs:
            currentTrack.actualTakeoffMs ?? (justTookOff ? fix.timestampMs : null),
          lastFixMs: fix.timestampMs,
          limitedData: false,
        };
        persistLiveTrack(currentTrack);
        setLiveTrackByFlight((prev) => ({ ...prev, [flightSnapshot.id]: currentTrack }));

        // If live ADS-B reports the exact ICAO aircraft type operating this flight, hydrate it cleanly
        if (fix.aircraftCode) {
          const acMeta = resolveAircraftFromIcao(fix.aircraftCode);
          const resolvedName = acMeta?.name || fix.aircraftDesc || fix.aircraftCode;
          const applyAc = (f: FlightRecord): FlightRecord =>
            f.id === flightSnapshot.id && f.aircraftCode !== fix.aircraftCode
              ? { ...f, aircraftCode: fix.aircraftCode!, aircraftType: resolvedName }
              : f;
          setFlights((prev) => prev.map(applyAc));
          setActivePreviewFlight((prev) => (prev ? applyAc(prev) : prev));
        }

        if (isAirbornePhase) {
          const firstAirborneLock = !liveAutoStartedIdsRef.current.has(flightSnapshot.id);
          if (firstAirborneLock) liveAutoStartedIdsRef.current.add(flightSnapshot.id);
          applyLiveProgressIfFree(
            adsbPct,
            justTookOff || firstAirborneLock,
            fix.altitudeFt,
            Math.round(fix.groundSpeedKt * 1.15078)
          );
          if (justTookOff || firstAirborneLock) {
            setScenicToast({
              id: `live-takeoff-${flightSnapshot.id}`,
              title: `${getFlightCompactTitle(flightSnapshot)} · ${
                justTookOff && prevPhase !== 'SCHEDULED' ? 'Takeoff Detected' : 'Live Flight Synced'
              }`,
              subtitle: `Auto-started live tracking via ${fix.provider} (${fix.callsign}) at ${fix.altitudeFt.toLocaleString()} ft.`,
              side: 'BOTH',
            });
          }
        } else if (nextPhase === 'TAXI' || nextPhase === 'TAKEOFF_ROLL') {
          if (!isManualPlayRef.current) {
            setPlaybackProgressImmediate(0, 'snap', flightSnapshot.id);
          }
        }
      } catch {
        consecutiveErrors = Math.min(5, consecutiveErrors + 1);
      }
      scheduleNextPoll();
    };

    const handleVisibility = () => {
      if (!document.hidden && shouldPollAdsb) {
        if (pollTimer !== null) {
          window.clearTimeout(pollTimer);
          pollTimer = null;
        }
        runAdsbPoll();
      }
    };

    if (shouldPollAdsb) {
      runAdsbPoll();
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      if (gpsWatchId !== null && 'geolocation' in navigator) {
        try {
          navigator.geolocation.clearWatch(gpsWatchId);
        } catch {
          // ignore
        }
      }
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeFlight?.id, activeFlightNum, activeFlightDepIso, activeTab, effectivelyOffline, gpsOptIn]);

  const activeRouteWeather = useMemo(() => {
    if (!activeFlight) {
      return {
        origin: { cloudCoverPct: 20, visibilityMeters: 20000, recentRainMm: 0, source: 'offline-fallback' as const },
        midpoint: { cloudCoverPct: 20, visibilityMeters: 20000, recentRainMm: 0, source: 'offline-fallback' as const },
        destination: { cloudCoverPct: 20, visibilityMeters: 20000, recentRainMm: 0, source: 'offline-fallback' as const },
        fetchedAt: 0,
      };
    }
    return routeWeatherByFlight[activeFlight.id] ?? buildOfflineFallbackWeather(activeFlight);
  }, [activeFlight, routeWeatherByFlight]);

  const poiVisibilityById = useMemo<Record<string, PoiVisibilityEvaluation>>(() => {
    if (!activeFlight) return {};
    const rec: Record<string, PoiVisibilityEvaluation> = {};
    for (const poi of activeFlight.pois) {
      rec[poi.id] = evaluatePoiVisibility(
        activeFlight,
        poi,
        activeRouteWeather,
        lightingOverride,
        weatherOverride
      );
    }
    return rec;
  }, [activeFlight, activeRouteWeather, lightingOverride, weatherOverride]);

  const seatPickerFlight =
    (activePreviewFlight?.id === seatPickerFlightId ? activePreviewFlight : null) ??
    flights.find((f) => f.id === seatPickerFlightId) ??
    (viewedPastFlight?.id === seatPickerFlightId ? viewedPastFlight : null);
  const selectedPoi =
    activeFlight?.pois.find((p) => p.id === selectedPoiId) ?? null;

  const handleConnectGmail = async (): Promise<string | null> => {
    setIsConnectingGmail(true);
    setGmailAuthError(null);
    try {
      const { signInWithGoogleForGmail } = await import('./utils/gmailAuth');
      const res = await signInWithGoogleForGmail();
      setGmailUser(res.user);
      setGmailToken(res.accessToken);
      return res.accessToken;
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Allow pop-ups and try again.';
      setGmailAuthError(msg);
      return null;
    } finally {
      setIsConnectingGmail(false);
    }
  };

  const handleDisconnectGmail = async () => {
    const { signOutGoogleForGmail } = await import('./utils/gmailAuth');
    await signOutGoogleForGmail();
    setGmailUser(null);
    setGmailToken(null);
    setGmailAuthError(null);
  };

  const handleGmailTokenExpired = () => {
    import('./utils/gmailAuth').then(({ clearCachedGmailToken }) => {
      clearCachedGmailToken();
    }).catch(() => undefined);
    setGmailToken(null);
  };

  const triggerPoiAlert = async (flight: FlightRecord, poi: ScenicPOI, leadMinutes = 0) => {
    const dirArrow = poi.side === 'LEFT' ? '←' : poi.side === 'RIGHT' ? '→' : '↔';
    const baseName = poi.name
      .replace(/\s*\([^)]*\)/g, '')
      .split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0]
      .trim();
    const shortName = baseName || poi.name;
    const sideLabel =
      poi.side === 'BOTH'
        ? 'Both windows'
        : `Look ${poi.side === 'LEFT' ? 'Left' : 'Right'}${
            flight.seat?.side === poi.side ? ` (${flight.seat.code})` : ''
          }`;
    const firstClause = poi.photographyTip.split(/[.!?]/)[0].trim();
    const shortTip =
      firstClause.length > 68 ? `${firstClause.slice(0, 66).replace(/\s+\S*$/, '')}.` : `${firstClause}.`;

    setScenicToast({
      id: `${flight.id}-${poi.id}-${Date.now()}`,
      title: `${dirArrow} ${shortName}`,
      subtitle: `${sideLabel}${leadMinutes > 0 ? ` in ${leadMinutes} min` : ' now'} · ${shortTip}`,
      side: poi.side,
      poiId: poi.id,
    });

    await dispatchScenicPushNotification(flight, poi, leadMinutes);
  };

  const activeFlightIdForLoop = activeFlight?.id ?? null;

  useEffect(() => {
    if (!isSimulating || !activeFlightIdForLoop) return;
    let rafId = 0;
    let lastTime = performance.now();
    let lastReactSync = lastTime;

    const step = (now: number) => {
      const dt = Math.min(0.06, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      const curFlight = activeFlightRef.current;
      if (!curFlight) {
        rafId = requestAnimationFrame(step);
        return;
      }

      const curPct = playbackProgressRef.current;
      let nearPoiDist: number | null = null;
      for (const poi of curFlight.pois) {
        const d = Math.abs(poi.progressPct - curPct);
        if (nearPoiDist === null || d < nearPoiDist) {
          nearPoiDist = d;
        }
      }

      const isLiveAutoPace =
        curFlight.status === 'In Flight' && !isManualPlayRef.current;
      const speedPctPerSec = computePlaybackPctPerSec({
        distanceMiles: curFlight.distanceMiles,
        durationMinutes: curFlight.durationMinutes,
        progressPct: curPct,
        nearPoiDistancePct: nearPoiDist,
        speedMultiplier: playbackSpeedRef.current,
        isLiveAutoPace,
        isAutoPoiPan: isAutoPoiPanRef.current,
        zoomSpeedFactor: zoomSpeedFactorRef.current,
      });

      const nextPct = Math.min(100, curPct + speedPctPerSec * dt);
      playbackProgressRef.current = nextPct;
      // Push every display refresh frame (60Hz / 120Hz) to map & scrubber without React re-renders
      flightPlaybackStore.setFlightProgress(curFlight.id, nextPct, 'raf');

      if (nextPct >= 100) {
        setFlightProgressPct(100);
        isManualPlayRef.current = false;
        setIsSimulating(false);
        return;
      }

      // Throttle React HUD / timeline text sync to 4Hz (250ms) — map, plane, scrubbers & chart glide at 60/120fps via flightPlaybackStore
      if (now - lastReactSync >= 250) {
        lastReactSync = now;
        setFlightProgressPct(nextPct);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      setFlightProgressPct(playbackProgressRef.current);
    };
  }, [isSimulating, activeFlightIdForLoop]);

  useEffect(() => {
    if (!isSimulating || !activeFlight) {
      prevCalloutPctRef.current = flightProgressPct;
      pendingPoiQueueRef.current = [];
      if (pendingPoiTimerRef.current !== null) {
        window.clearTimeout(pendingPoiTimerRef.current);
        pendingPoiTimerRef.current = null;
      }
      return;
    }
    const prevPct = prevCalloutPctRef.current;
    prevCalloutPctRef.current = flightProgressPct;

    // If scrubbed backwards, clear triggered marks ahead of current position so sights re-trigger cleanly
    if (flightProgressPct < prevPct - 1.5) {
      for (const poi of activeFlight.pois) {
        if (poi.progressPct >= flightProgressPct) {
          triggeredPoisRef.current.delete(`${activeFlight.id}:${poi.id}`);
        }
      }
      return;
    }

    const isPreviewPlayback = activeFlight.status !== 'In Flight' || isManualPlayRef.current;
    if (!isPreviewPlayback && !notifSettings.enabled) return;

    const userSide = activeFlight.seat?.confirmedBeforeTakeoff
      ? activeFlight.seat.side
      : null;

    const match = findTriggeredPoiOnStep<ScenicPOI>({
      pois: activeFlight.pois,
      flightId: activeFlight.id,
      durationMinutes: activeFlight.durationMinutes,
      prevPct,
      curPct: flightProgressPct,
      leadMinutes: notifSettings.leadMinutes,
      isPreviewPlayback,
      triggeredKeys: triggeredPoisRef.current,
      onlyMySide: notifSettings.onlyMySide,
      userSide,
      auroraAlerts: notifSettings.auroraAlerts,
    });

    if (match) {
      triggeredPoisRef.current.add(`${activeFlight.id}:${match.poi.id}`);
      const nowMs = Date.now();
      const MIN_TOAST_GAP_MS = 2600;
      const elapsedSinceLast = nowMs - lastScenicToastMsRef.current;

      const flushNextQueued = () => {
        pendingPoiTimerRef.current = null;
        if (!isSimulatingRef.current) {
          pendingPoiQueueRef.current = [];
          return;
        }
        const next = pendingPoiQueueRef.current.shift();
        if (!next) return;
        lastScenicToastMsRef.current = Date.now();
        triggerPoiAlert(next.flight, next.poi, next.leadMin);
        if (pendingPoiQueueRef.current.length > 0) {
          pendingPoiTimerRef.current = window.setTimeout(flushNextQueued, MIN_TOAST_GAP_MS);
        }
      };

      if (elapsedSinceLast >= MIN_TOAST_GAP_MS && pendingPoiQueueRef.current.length === 0) {
        lastScenicToastMsRef.current = nowMs;
        triggerPoiAlert(activeFlight, match.poi, match.effectiveLeadMin);
      } else {
        // Queue clustered sights (e.g. Statue of Liberty + Verrazzano + Manhattan) so each gets a full readable beat
        pendingPoiQueueRef.current.push({
          flight: activeFlight,
          poi: match.poi,
          leadMin: match.effectiveLeadMin,
        });
        if (pendingPoiTimerRef.current === null) {
          const waitMs = Math.max(400, MIN_TOAST_GAP_MS - elapsedSinceLast);
          pendingPoiTimerRef.current = window.setTimeout(flushNextQueued, waitMs);
        }
      }
    }
  }, [flightProgressPct, isSimulating, activeFlight, notifSettings]);

  useEffect(() => {
    if (!scenicToast) return;
    const t = window.setTimeout(() => setScenicToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [scenicToast]);

  const handleSelectFlight = (rawFlight: FlightRecord) => {
    const flight = syncRealFlightScheduleStatus(rawFlight);
    userInteractedRef.current = true;
    setActivePreviewFlight(null);
    setViewedPastFlight(null);
    setActiveFlightId(flight.id);
    setSelectedPoiId(null);
    setIsAutoPoiPan(false);
    autoTourVisitedRef.current.clear();
    if (autoTourTimerRef.current) {
      window.clearTimeout(autoTourTimerRef.current);
      autoTourTimerRef.current = null;
    }
    const isAirborneNow = flight.status === 'In Flight';
    isManualPlayRef.current = false;
    setIsSimulating(isAirborneNow);
    setFollowPlane(isAirborneNow);
    if (isAirborneNow) {
      setWindowViewSide(
        flight.seat?.confirmedBeforeTakeoff ? flight.seat.side : 'CHASE'
      );
    }
    setPlaybackProgressImmediate(getInitialFlightProgressPct(flight), 'snap', flight.id);
    setActiveTab('detail');
    setDockDetent(isAirborneNow && !isWideScreen ? 'pill' : 'half');
    triggeredPoisRef.current.clear();
  };

  const handleSelectPastFlight = (pastFlight: FlightRecord) => {
    userInteractedRef.current = true;
    setActivePreviewFlight(null);
    setViewedPastFlight(pastFlight);
    setSelectedPoiId(null);
    setIsSimulating(false);
    setIsAutoPoiPan(false);
    autoTourVisitedRef.current.clear();
    setFollowPlane(false);
    setPlaybackProgressImmediate(100, 'snap', pastFlight.id);
    setActiveTab('detail');
    setDockDetent('half');
    triggeredPoisRef.current.clear();
  };

  // Smooth 4-Mode Playback Tracker: keeps Play locked onto the moving aircraft in 3D without ever
  // hijacking the camera with conflicting airport/landmark flyTo jumps!
  useEffect(() => {
    if (!isSimulating || !activeFlight || activeTab !== 'detail') {
      if (isAutoPoiPan) setIsAutoPoiPan(false);
      return;
    }
    if (Date.now() < manualPoiLockUntilRef.current) return;
    if (selectedPoiId === '__origin__' && flightProgressPct >= 1.2) {
      setSelectedPoiId(null);
    }
  }, [isSimulating, isAutoPoiPan, flightProgressPct, activeFlight, activeTab, selectedPoiId]);

  // Zero-Dead-End Sheet & Modal Choreography: Escape key & browser/swipe Back close overlays cleanly
  const hasOverlayOpen = Boolean(
    shareModalState ||
      seatPickerFlightId ||
      showAgentsModal ||
      showOnboarding ||
      expandedPhoto ||
      showConnectivityCard ||
      selectedExplorePoi ||
      selectedAirport ||
      selectedPoiId ||
      (!isWideScreen && dockDetent === 'full')
  );
  const backGuardPushedRef = useRef(false);
  const prevTabBeforeSettingsRef = useRef<NavTab>('search');

  const dismissTopOverlay = useRef<() => boolean>(() => false);
  dismissTopOverlay.current = () => {
    if (shareModalState) {
      setShareModalState(null);
      return true;
    }
    if (seatPickerFlightId) {
      setSeatPickerFlightId(null);
      return true;
    }
    if (showAgentsModal) {
      setShowAgentsModal(false);
      return true;
    }
    if (showOnboarding) {
      setShowOnboarding(false);
      return true;
    }
    if (expandedPhoto) {
      setExpandedPhoto(null);
      return true;
    }
    if (showConnectivityCard) {
      setShowConnectivityCard(false);
      return true;
    }
    if (selectedExplorePoi || selectedAirport || selectedPoiId) {
      setSelectedExplorePoi(null);
      setSelectedAirport(null);
      setSelectedPoiId(null);
      return true;
    }
    if (!isWideScreen && dockDetent === 'full') {
      setDockDetent('half');
      return true;
    }
    if (activeTab === 'settings') {
      setActiveTab(prevTabBeforeSettingsRef.current);
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dismissTopOverlay.current()) {
          e.preventDefault();
        }
      }
    };
    const onPopState = () => {
      if (backGuardPushedRef.current) {
        backGuardPushedRef.current = false;
        dismissTopOverlay.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (hasOverlayOpen && !backGuardPushedRef.current) {
      try {
        window.history.pushState({ wsOverlay: 1 }, '');
        backGuardPushedRef.current = true;
      } catch {
        // ignore restricted history environments
      }
    } else if (!hasOverlayOpen) {
      backGuardPushedRef.current = false;
    }
  }, [hasOverlayOpen]);

  // Global Live Airliners Feed (22s edge-cached snapshot + live feed health indicator)
  useEffect(() => {
    const unsub = subscribeGlobalLiveAirliners((planes, health) => {
      setLiveAirliners(planes);
      setLiveFeedHealth(health);
    });
    if (effectivelyOffline) {
      setLiveFeedHealth(getLiveFeedHealth(true));
      return unsub;
    }
    if (showLandingPage) return unsub;

    let timer: number | null = null;
    const poll = () => {
      if (!document.hidden && !effectivelyOffline) {
        fetchGlobalLiveAirliners(false).catch(() => undefined);
      }
    };
    poll();
    timer = window.setInterval(poll, 22_000);
    const ageTicker = window.setInterval(() => {
      setLiveFeedHealth(getLiveFeedHealth(effectivelyOffline));
    }, 5_000);
    const onVis = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      unsub();
      if (timer !== null) window.clearInterval(timer);
      window.clearInterval(ageTicker);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [effectivelyOffline, showLandingPage]);

  // 1-Tap Live Plane on Globe/Map -> Instant Synced Flight Sheet + Solid Runway Track Backfill
  const handleSelectNearbyPlane = useCallback(
    async (plane: NearbyAircraft) => {
      userInteractedRef.current = true;
      setSelectedAirport(null);
      setSelectedExplorePoi(null);
      setSelectedPoiId(null);
      setIsSimulating(false);

      const cs = plane.callsign.trim().toUpperCase();
      const airlineMeta = getAirlineByIcao(cs.slice(0, 3));
      const flightDigits = cs.slice(3);
      const displayFlightNum =
        airlineMeta && /^\d+[A-Z]?$/.test(flightDigits)
          ? `${airlineMeta.iata} ${flightDigits}`
          : cs;

      let originApt: AirportInfo | null = null;
      let destApt: AirportInfo | null = null;

      try {
        const resolved = await resolveFlightNumber(cs, {
          isOffline: effectivelyOffline,
          timeoutMs: 2800,
          skipLiveCheck: true,
        });
        if (resolved.candidates.length > 0) {
          // Pick candidate whose corridor lies closest to this plane's live (lat, lon)
          let bestCand = resolved.candidates[0];
          let bestScore = Infinity;
          for (const c of resolved.candidates) {
            const dOrig = Math.hypot(plane.lat - c.origin.lat, plane.lon - c.origin.lon);
            const dDest = Math.hypot(plane.lat - c.destination.lat, plane.lon - c.destination.lon);
            const dRoute = Math.hypot(c.destination.lat - c.origin.lat, c.destination.lon - c.origin.lon);
            const excess = Math.max(0, dOrig + dDest - dRoute);
            if (excess < bestScore) {
              bestScore = excess;
              bestCand = c;
            }
          }
          originApt = bestCand.origin;
          destApt = bestCand.destination;
        }
      } catch {
        // fall through to geometric airport inference
      }

      // Fallback for unindexed charter/regional callsigns: infer major hub behind tail & ahead of nose
      if (!originApt || !destApt || originApt.iata === destApt.iata) {
        const hdgRad = (plane.trackDeg * Math.PI) / 180;
        const fwdLat = Math.cos(hdgRad);
        const fwdLon = Math.sin(hdgRad);
        let bestBehind: { apt: AirportInfo; score: number } | null = null;
        let bestAhead: { apt: AirportInfo; score: number } | null = null;
        for (const apt of AIRPORTS.slice(0, 140)) {
          const dLat = apt.lat - plane.lat;
          const dLon = (apt.lon - plane.lon) * Math.max(0.25, Math.cos((plane.lat * Math.PI) / 180));
          const distDeg = Math.hypot(dLat, dLon);
          if (distDeg < 0.15 || distDeg > 36) continue;
          const dot = (dLat * fwdLat + dLon * fwdLon) / distDeg;
          if (dot < -0.35) {
            const sc = distDeg / Math.abs(dot);
            if (!bestBehind || sc < bestBehind.score) bestBehind = { apt, score: sc };
          } else if (dot > 0.35) {
            const sc = distDeg / dot;
            if (!bestAhead || sc < bestAhead.score) bestAhead = { apt, score: sc };
          }
        }
        originApt = originApt ?? bestBehind?.apt ?? AIRPORTS[0];
        destApt =
          destApt && destApt.iata !== originApt.iata
            ? destApt
            : bestAhead?.apt && bestAhead.apt.iata !== originApt.iata
            ? bestAhead.apt
            : AIRPORTS[1];
      }

      const acMeta = plane.aircraftType ? resolveAircraftFromIcao(plane.aircraftType) : null;
      const built = tryBuildRouteGuideFlight({
        flightNumber: displayFlightNum,
        originQuery: originApt.iata,
        destinationQuery: destApt.iata,
        aircraftCode: plane.aircraftType,
        aircraftType: acMeta?.name || plane.aircraftDesc,
        isRoutePreview: false,
      });
      if (!built.ok) return;

      const liveFlight: FlightRecord = {
        ...built.flight,
        id: `live-${cs.toLowerCase()}-${originApt.iata.toLowerCase()}-${destApt.iata.toLowerCase()}`,
        flightNumber: displayFlightNum,
        airlineCode: airlineMeta?.iata || built.flight.airlineCode,
        airlineName: airlineMeta?.name || plane.operatorName || built.flight.airlineName,
        brandColor: airlineMeta?.color || built.flight.brandColor,
        status: 'In Flight',
        isRoutePreview: false,
      };

      const { progressPct } = projectPositionOntoFlight(liveFlight, plane.lat, plane.lon);
      const initialPt: TrajectoryPoint = {
        lat: plane.lat,
        lon: plane.lon,
        altitudeFt: plane.altitudeFt,
        groundSpeedKt: plane.groundSpeedKt,
        trackDeg: plane.trackDeg,
        verticalRateFpm: plane.verticalRateFpm ?? 0,
        timestampMs: plane.fetchedAtMs || Date.now(),
        provenance: 'confirmed-adsb',
      };

      const seededTrack: LiveTrackState = {
        flightId: liveFlight.id,
        phase:
          plane.verticalRateFpm !== undefined && plane.verticalRateFpm <= -400 && progressPct >= 65
            ? 'DESCENT'
            : plane.altitudeFt >= 18000
            ? 'CRUISE'
            : 'AIRBORNE',
        syncKind: 'adsb-live',
        statusLabel: 'ADS-B Live',
        providerName: 'adsb.lol',
        icao24: plane.hex,
        registration: plane.registration,
        callsignUsed: cs,
        confirmedPoints: [initialPt],
        estimatedBridgePoints:
          progressPct > 4 ? buildEstimatedDepartureBridge(liveFlight, initialPt) : [],
        currentLat: plane.lat,
        currentLon: plane.lon,
        currentAltFt: plane.altitudeFt,
        currentSpeedKt: plane.groundSpeedKt,
        currentTrackDeg: plane.trackDeg,
        progressPct,
        actualTakeoffMs: null,
        lastFixMs: initialPt.timestampMs,
        limitedData: false,
      };

      persistLiveTrack(seededTrack);
      setLiveTrackByFlight((prev) => ({ ...prev, [liveFlight.id]: seededTrack }));
      setActivePreviewFlight(liveFlight);
      setViewedPastFlight(null);
      setPlaybackProgressImmediate(progressPct, 'snap', liveFlight.id);
      setActiveTab('detail');
      setDockDetent('half');
      setFollowPlane(true);
      setFocusPlaneTrigger((n) => n + 1);

      // Immediately backfill takeoff-to-current solid GPS track from OpenSky in the background
      if (plane.hex) {
        backfilledHexByFlightRef.current.add(`${liveFlight.id}:${plane.hex}`);
        fetchHistoricalAdsbTrack(plane.hex, liveFlight, effectivelyOffline)
          .then((backfilled) => {
            if (backfilled.length >= 2) {
              const mergedPts = mergeBackfilledTrajectory(backfilled, [initialPt]);
              const firstPct = projectPositionOntoFlight(
                liveFlight,
                mergedPts[0].lat,
                mergedPts[0].lon
              ).progressPct;
              const upgraded: LiveTrackState = {
                ...seededTrack,
                confirmedPoints: mergedPts,
                estimatedBridgePoints:
                  firstPct <= 5 ? [] : buildEstimatedDepartureBridge(liveFlight, mergedPts[0]),
              };
              persistLiveTrack(upgraded);
              setLiveTrackByFlight((prev) => ({ ...prev, [liveFlight.id]: upgraded }));
            }
          })
          .catch(() => undefined);
      }
    },
    [effectivelyOffline]
  );

  // Real App Zero-Latency Prefetch: idle-warm lazy Search/Settings/Seat chunks + top 3 POI thumbnails
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const warm = () => {
      import('./components/SearchFlightSheet').catch(() => undefined);
      import('./components/OfflineAndAlertsView').catch(() => undefined);
      import('./components/SeatPickerModal').catch(() => undefined);
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) {
      ric(warm, { timeout: 1400 });
    } else {
      window.setTimeout(warm, 900);
    }
  }, []);

  useEffect(() => {
    if (!activeFlight) return;
    syncRouteSeoMetadata(activeFlight);
    for (const poi of activeFlight.pois.slice(0, 3)) {
      const url = getPoiThumbnailUrl(poi);
      if (url) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
  }, [activeFlight?.id]);

  const handleToggleSimulate = () => {
    const next = !isSimulating;
    if (!next) {
      isManualPlayRef.current = false;
      setIsAutoPoiPan(false);
      if (autoTourTimerRef.current) {
        window.clearTimeout(autoTourTimerRef.current);
        autoTourTimerRef.current = null;
      }
      setIsSimulating(false);
      return;
    }
    if (!activeFlight) return;

    // Clean top-level state updates (never nested inside setIsSimulating updater!)
    isManualPlayRef.current = true;
    manualPoiLockUntilRef.current = 0;
    setIsAutoPoiPan(false);
    setHasPannedAway(false);
    setSelectedAirport(null);
    setSelectedExplorePoi(null);
    setSelectedPoiId(null);

    if (playbackProgressRef.current >= 99) {
      setPlaybackProgressImmediate(0, 'snap', activeFlight.id);
      triggeredPoisRef.current.clear();
      autoTourVisitedRef.current.clear();
    } else if (playbackProgressRef.current <= 1.5) {
      autoTourVisitedRef.current.clear();
      setPlaybackProgressImmediate(0, 'snap', activeFlight.id);
    }
    setWindowViewSide((prev) => prev ?? 'AUTO');
    setFollowPlane(true);
    setIsSimulating(true);
    if (!isWideScreen) {
      setDockDetent('pill');
    }
  };

  const handleRestartFlight = () => {
    isManualPlayRef.current = true;
    triggeredPoisRef.current.clear();
    autoTourVisitedRef.current.clear();
    setIsAutoPoiPan(false);
    if (autoTourTimerRef.current) {
      window.clearTimeout(autoTourTimerRef.current);
      autoTourTimerRef.current = null;
    }
    setSelectedPoiId(null);
    setPlaybackProgressImmediate(0, 'snap', activeFlight?.id ?? null);
    setWindowViewSide((prev) => prev ?? 'AUTO');
    setIsSimulating(true);
    setFollowPlane(true);
    if (activeFlight) {
      setScenicToast({
        id: `restart-${activeFlight.id}-${Date.now()}`,
        title: `${getFlightCompactTitle(activeFlight)} · Restarted (t = 0)`,
        subtitle: 'Timeline reset to takeoff with landmark alerts re-armed.',
        side: 'BOTH',
      });
    }
  };

  const applySeatAndSyncToFlight = (
    baseFlight: FlightRecord,
    seat: SeatAssignment,
    syncUpdate?: SeatSyncUpdate
  ): FlightRecord => {
    let nextDepIso = baseFlight.departureTimeISO;
    let nextDepLabel = baseFlight.departureLocalLabel;
    let nextArrLabel = baseFlight.arrivalLocalLabel;
    if (syncUpdate?.date) {
      const originTz = resolveAirportTimezone(
        baseFlight.origin.lat,
        baseFlight.origin.lon,
        baseFlight.origin.timezone
      );
      const destTz = resolveAirportTimezone(
        baseFlight.destination.lat,
        baseFlight.destination.lon,
        baseFlight.destination.timezone
      );
      const timeHm =
        syncUpdate.time ||
        baseFlight.departureTimeISO.match(/T(\d{2}:\d{2})/)?.[1] ||
        '09:00';
      const depUtc = parseFlightIsoTimestamp(`${syncUpdate.date}T${timeHm}:00`, baseFlight.origin);
      if (depUtc !== null) {
        nextDepIso = formatIsoInTimezone(depUtc, originTz);
        nextDepLabel = formatLocalTimeEstimate(depUtc, originTz).replace(/^~/, '');
        const arrUtc = depUtc + Math.max(15, baseFlight.durationMinutes) * 60_000;
        nextArrLabel = formatLocalTimeEstimate(arrUtc, destTz, syncUpdate.date);
      }
    }

    const nextFn = syncUpdate?.flightNumber?.trim() || baseFlight.flightNumber;
    const inferredIata = nextFn?.match(/^([A-Z0-9]{2})\b/)?.[1];
    const nextAirlineCode =
      syncUpdate?.airlineCode ||
      (inferredIata && baseFlight.airlineCode === 'WS' ? inferredIata : baseFlight.airlineCode);
    const airlineLookup = nextAirlineCode ? AIRLINE_REGISTRY[nextAirlineCode.toUpperCase()] : undefined;
    const nextAirlineName =
      syncUpdate?.airlineName ||
      (airlineLookup && baseFlight.airlineName === 'Route Preview'
        ? airlineLookup.name
        : baseFlight.airlineName === 'Route Preview'
        ? `${baseFlight.origin.iata} → ${baseFlight.destination.iata}`
        : baseFlight.airlineName);

    return {
      ...baseFlight,
      seat,
      isRoutePreview: false,
      flightNumber: nextFn,
      airlineCode: nextAirlineCode,
      airlineName: nextAirlineName,
      brandColor: airlineLookup?.color || baseFlight.brandColor,
      aircraftType: syncUpdate?.aircraftType || baseFlight.aircraftType,
      aircraftCode: syncUpdate?.aircraftCode || baseFlight.aircraftCode,
      departureTimeISO: nextDepIso,
      departureLocalLabel: nextDepLabel,
      arrivalLocalLabel: nextArrLabel,
      offlinePackDownloaded: true,
      offlinePackUpdatedAt: new Date().toISOString(),
    };
  };

  const syncRealFlightScheduleStatus = (f: FlightRecord): FlightRecord => {
    if (f.isRoutePreview || !hasRealFlightNumber(f)) return f;
    if (f.status === 'In Flight' || f.status === 'Landed') return f;
    const depMs = getFlightDepartureMs(f);
    const endMs = getFlightEndMs(f);
    if (depMs === null || endMs === null) return f;
    const now = Date.now();
    if (now >= depMs && now <= endMs) {
      return { ...f, status: 'In Flight' };
    }
    if (now > endMs + 20 * 60_000) {
      return { ...f, status: 'Landed' };
    }
    return f;
  };

  const handleConfirmSeat = (seat: SeatAssignment, syncUpdate?: SeatSyncUpdate) => {
    if (!seatPickerFlightId) return;
    setSeatPickerFocusSync(false);
    // Re-trigger corridor & night/day POI scoring if date, time, or flight number changed!
    liveOptimizedFlightsRef.current.delete(seatPickerFlightId);
    if (activePreviewFlight && activePreviewFlight.id === seatPickerFlightId) {
      const logged = syncRealFlightScheduleStatus(
        applySeatAndSyncToFlight(activePreviewFlight, seat, syncUpdate)
      );
      cacheFlightRouteOffline(logged);
      setActivePreviewFlight(null);
      setFlights((prev) => sortUpcomingFlights([logged, ...prev.filter((f) => f.id !== logged.id)]));
      setActiveFlightId(logged.id);
      setPlaybackProgressImmediate(getInitialFlightProgressPct(logged), 'snap', logged.id);
      setSeatPickerFlightId(null);
      setScenicToast({
        id: `seat-sync-${logged.id}-${Date.now()}`,
        title: logged.flightNumber
          ? `Seat ${seat.code} · Synced ${logged.flightNumber}`
          : `Seat ${seat.code} Saved`,
        subtitle: `${logged.origin.iata} → ${logged.destination.iata} · ${logged.departureLocalLabel}`,
        side: seat.side,
      });
      return;
    }
    let syncedFlightForToast: FlightRecord | null = null;
    setFlights((prev) =>
      prev.map((f) => {
        if (f.id !== seatPickerFlightId) return f;
        const updated = syncRealFlightScheduleStatus(applySeatAndSyncToFlight(f, seat, syncUpdate));
        syncedFlightForToast = updated;
        cacheFlightRouteOffline(updated);
        return updated;
      })
    );
    setViewedPastFlight((prev) => {
      if (prev && prev.id === seatPickerFlightId) {
        const updatedPast = applySeatAndSyncToFlight(prev, seat, syncUpdate);
        syncedFlightForToast = updatedPast;
        archiveFlightsToPassport([updatedPast]).then(setPassportHistory);
        return updatedPast;
      }
      return prev;
    });
    if (syncedFlightForToast) {
      const sf = syncedFlightForToast as FlightRecord;
      if (syncUpdate?.date || syncUpdate?.time || syncUpdate?.flightNumber) {
        setPlaybackProgressImmediate(getInitialFlightProgressPct(sf), 'snap', sf.id);
      }
      setScenicToast({
        id: `seat-sync-${sf.id}-${Date.now()}`,
        title: sf.flightNumber
          ? `Seat ${seat.code} · Synced ${sf.flightNumber}`
          : `Seat ${seat.code} Saved`,
        subtitle: `${sf.origin.iata} → ${sf.destination.iata} · ${sf.departureLocalLabel}`,
        side: seat.side,
      });
    }
    setSeatPickerFlightId(null);
  };

  const handleAddFlight = (rawNewFlight: FlightRecord) => {
    const newFlight = syncRealFlightScheduleStatus(rawNewFlight);
    userInteractedRef.current = true;
    setViewedPastFlight(null);
    autoTourVisitedRef.current.clear();
    setIsAutoPoiPan(false);

    // Never save route previews to My Flights / localStorage — keep transient until user taps "+ Log Flight"!
    if (newFlight.isRoutePreview) {
      setActivePreviewFlight(newFlight);
      setSelectedPoiId(null);
      setIsSimulating(false);
      setFollowPlane(false);
      setPlaybackProgressImmediate(0, 'snap', newFlight.id);
      setActiveTab('detail');
      setDockDetent('half');
      return;
    }

    setActivePreviewFlight(null);
    // Day-of protection: never auto-archive a flight dated Today (within 14h of arrival) as a "Past" flight at 100%!
    const arrMs = getFlightEndMs(newFlight);
    const isSameDayOrRecent =
      newFlight.status === 'In Flight' ||
      (arrMs !== null && Date.now() - arrMs < 14 * 3600_000);

    const { upcoming, passed } = isSameDayOrRecent
      ? { upcoming: [newFlight], passed: [] as FlightRecord[] }
      : partitionUpcomingAndPastFlights([newFlight]);

    if (passed.length > 0) {
      archiveFlightsToPassport(passed).then(setPassportHistory);
      setViewedPastFlight(newFlight);
      setSelectedPoiId(null);
      setIsSimulating(false);
      setFollowPlane(false);
      setPlaybackProgressImmediate(100, 'snap', newFlight.id);
      setActiveTab('detail');
      setDockDetent('half');
      return;
    }
    const added = upcoming[0] ?? newFlight;
    const initPct = getInitialFlightProgressPct(added);
    const isAirborneNow = added.status === 'In Flight';
    setFlights((prev) => sortUpcomingFlights([added, ...prev.filter((f) => f.id !== added.id)]));
    setActiveFlightId(added.id);
    setSelectedPoiId(null);
    isManualPlayRef.current = false;
    setIsSimulating(isAirborneNow);
    setFollowPlane(isAirborneNow);
    if (isAirborneNow) {
      setWindowViewSide(
        added.seat?.confirmedBeforeTakeoff ? added.seat.side : 'CHASE'
      );
    }
    setPlaybackProgressImmediate(initPct, 'snap', added.id);
    setActiveTab('detail');
    setDockDetent('half');
  };

  const handleAddMultipleFlights = (newFlights: FlightRecord[]) => {
    if (newFlights.length === 0) return;
    userInteractedRef.current = true;
    setViewedPastFlight(null);
    const { upcoming, passed } = partitionUpcomingAndPastFlights(newFlights);
    if (passed.length > 0) {
      archiveFlightsToPassport(passed).then(setPassportHistory);
    }
    if (upcoming.length > 0) {
      const incomingIds = new Set(upcoming.map((f) => f.id));
      setFlights((prev) =>
        sortUpcomingFlights([...upcoming, ...prev.filter((f) => !incomingIds.has(f.id))])
      );
      const first = pickUpcomingFlight(upcoming) ?? upcoming[0];
      setActiveFlightId(first.id);
      setSelectedPoiId(null);
      setIsSimulating(false);
      setFollowPlane(false);
      setPlaybackProgressImmediate(0, 'snap', first.id);
      setActiveTab('detail');
      setDockDetent('half');
    } else if (passed[0]) {
      setViewedPastFlight(passed[0]);
      setSelectedPoiId(null);
      setIsSimulating(false);
      setFollowPlane(false);
      setPlaybackProgressImmediate(100, 'snap', passed[0].id);
      setActiveTab('detail');
      setDockDetent('half');
    }
  };

  const handleDeleteFlight = (flightId: string) => {
    if (viewedPastFlight?.id === flightId) {
      setViewedPastFlight(null);
      setFollowPlane(false);
      setActiveTab('flights');
      setDockDetent('half');
      return;
    }
    const remaining = flights.filter((f) => f.id !== flightId);
    setFlights(remaining);
    if (activeFlightId === flightId) {
      setActiveFlightId(pickUpcomingFlight(remaining)?.id ?? null);
      setFollowPlane(false);
      setActiveTab('flights');
      setDockDetent('half');
    }
  };

  const handleReverseRoute = () => {
    if (!activeFlight) return;
    const rawTime = activeFlight.departureTimeISO.match(/T(\d{2}:\d{2})/)?.[1];
    const reversed = tryBuildRouteGuideFlight({
      originQuery: activeFlight.destination.iata,
      destinationQuery: activeFlight.origin.iata,
      departureDate: activeFlight.departureTimeISO.slice(0, 10),
      departureTime: rawTime,
    });
    if (!reversed.ok) {
      setScenicToast({
        id: `rev-err-${Date.now()}`,
        title: 'Could not reverse route',
        subtitle: reversed.error,
        side: 'BOTH',
      });
      return;
    }
    handleAddFlight(reversed.flight);
  };

  const handleCopyRouteLink = async () => {
    if (!activeFlight || typeof window === 'undefined') return;
    const rawTime = activeFlight.departureTimeISO.match(/T(\d{2}:\d{2})/)?.[1];
    const url = new URL(window.location.href);
    url.searchParams.set('from', activeFlight.origin.iata);
    url.searchParams.set('to', activeFlight.destination.iata);
    if (rawTime) url.searchParams.set('time', rawTime);
    try {
      await navigator.clipboard.writeText(url.toString());
      setScenicToast({
        id: `share-${Date.now()}`,
        title: `${activeFlight.origin.iata} → ${activeFlight.destination.iata} Link Copied`,
        subtitle: 'Share this link to open the same route & window seat pick.',
        side: 'BOTH',
      });
    } catch {
      setScenicToast({
        id: `share-${Date.now()}`,
        title: 'Shareable Route Ready',
        subtitle: url.toString(),
        side: 'BOTH',
      });
    }
  };

  const handleRefreshAI = async () => {
    if (!activeFlight) return;
    const [freshAurora, liveTelemetry] = await Promise.all([
      fetchNoaaAuroraForecast(effectivelyOffline),
      activeFlight.flightNumber
        ? fetchLiveFlightTelemetry(activeFlight.flightNumber, effectivelyOffline)
        : Promise.resolve(null),
    ]);
    setAuroraForecast(freshAurora);

    const scored = await scoreFlightUnified(activeFlight, effectivelyOffline, freshAurora, true);

    setRouteWeatherByFlight((prev) => ({
      ...prev,
      [activeFlight.id]: scored.weather,
    }));
    setWindApproachByFlight((prev) => ({
      ...prev,
      [activeFlight.id]: scored.windApproach,
    }));

    setFlights((prev) =>
      prev.map((f) => {
        if (f.id !== activeFlight.id) return f;
        const enriched: FlightRecord = {
          ...f,
          pois: scored.pois,
          status: liveTelemetry?.isAirborne ? 'In Flight' : f.status,
          cruiseAltitudeFt:
            liveTelemetry?.isAirborne && liveTelemetry.altitudeFt > 1000
              ? Math.max(f.cruiseAltitudeFt, liveTelemetry.altitudeFt)
              : f.cruiseAltitudeFt,
          aiOverview: scored.aiOverview,
        };
        cacheFlightRouteOffline(enriched);
        return enriched;
      })
    );
    setRatingFlashNonce((n) => n + 1);
  };

  const handleLogPreviewFlight = () => {
    if (!activeFlight) return;
    const logged: FlightRecord = {
      ...activeFlight,
      isRoutePreview: false,
      airlineName:
        activeFlight.airlineName === 'Route Preview'
          ? `${activeFlight.origin.iata} → ${activeFlight.destination.iata}`
          : activeFlight.airlineName,
      offlinePackDownloaded: true,
      offlinePackUpdatedAt: new Date().toISOString(),
    };
    cacheFlightRouteOffline(logged);
    setActivePreviewFlight(null);
    setFlights((prev) => sortUpcomingFlights([logged, ...prev.filter((f) => f.id !== logged.id)]));
    setActiveFlightId(logged.id);
    setScenicToast({
      id: `logged-${logged.id}-${Date.now()}`,
      title: 'Flight Logged to My Flights',
      subtitle: `${logged.origin.iata} → ${logged.destination.iata} saved & cached for live tracking.`,
      side: 'BOTH',
    });
  };

  const handleSelectAirport = (airport: AirportInfo) => {
    setSelectedPoiId(null);
    setSelectedAirport(airport);
    setAirportMetar(null);
    setLoadingMetar(true);
    const fallbackCloud =
      activeFlight?.origin.iata === airport.iata
        ? activeRouteWeather.origin.cloudCoverPct
        : activeRouteWeather.destination.cloudCoverPct;
    const fallbackVis =
      activeFlight?.origin.iata === airport.iata
        ? activeRouteWeather.origin.visibilityMeters
        : activeRouteWeather.destination.visibilityMeters;
    fetchAirportMetar(
      airport.iata,
      airport.lat,
      airport.lon,
      fallbackCloud,
      fallbackVis,
      effectivelyOffline
    )
      .then((report) => setAirportMetar(report))
      .finally(() => setLoadingMetar(false));
  };

  const handleDownloadFlightOffline = (flightId: string) => {
    const target = flights.find((f) => f.id === flightId);
    const wasAlreadyCached = Boolean(target?.offlinePackDownloaded);
    if (target) {
      cacheFlightRouteOffline(target);
    }
    setFlights((prev) =>
      prev.map((f) =>
        f.id === flightId
          ? {
              ...f,
              offlinePackDownloaded: true,
              offlinePackUpdatedAt: new Date().toISOString(),
            }
          : f
      )
    );
    setScenicToast({
      id: `offline-${flightId}-${Date.now()}`,
      title: effectivelyOffline
        ? wasAlreadyCached
          ? 'Loaded · Offline Airplane Mode'
          : 'Offline — Connect to Plane Wi-Fi'
        : wasAlreadyCached
        ? 'Loaded for Airplane Mode'
        : 'Loaded & Cached for Your Flight',
      subtitle:
        effectivelyOffline
          ? wasAlreadyCached
            ? 'Route & sights are loaded offline. Connect to plane Wi-Fi for live status ·'
            : 'Load routes before takeoff for airplane mode, or connect to plane Wi-Fi ·'
          : 'Saved locally for airplane mode. Connect to plane Wi-Fi in flight for live tracking ·',
      side: 'BOTH',
      actionLabel: 'flightywifi.com',
      actionUrl: 'http://flightywifi.com',
    });
  };

  const handleToggleGpsOptIn = () => {
    setGpsOptIn((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('ws_gps_opt_in', next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const handleDeletePastFlight = (flightId: string) => {
    removePassportEntry(flightId);
    setPassportHistory((prev) => prev.filter((entry) => entry.flightId !== flightId));
    if (viewedPastFlight?.id === flightId) {
      setViewedPastFlight(null);
      setActiveTab('flights');
    }
  };

  const handleDownloadMapPack = async (packId: string) => {
    const pack = mapPacks.find((p) => p.id === packId);
    if (!pack) return;
    await cacheMapAssetInIndexedDB(pack);
    const next = mapPacks.map((p) =>
      p.id === packId
        ? { ...p, downloaded: true, downloadedAt: new Date().toISOString() }
        : p
    );
    setMapPacks(next);
    await persistMapPacks(next);
  };

  const handleRequestNotifPermission = async () => {
    const perm = await requestScenicNotificationPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      const sampleFlight = activeFlight ?? flights[0];
      const samplePoi = sampleFlight?.pois[0];
      if (sampleFlight && samplePoi) {
        await triggerPoiAlert(sampleFlight, samplePoi, notifSettings.leadMinutes);
      }
    }
  };

  const handleSendTestNotification = async () => {
    if (notifPermission !== 'granted') {
      const perm = await requestScenicNotificationPermission();
      setNotifPermission(perm);
    }
    const sampleFlight = activeFlight ?? flights[0];
    const samplePoi =
      selectedPoi ??
      sampleFlight?.pois.find((p) =>
        sampleFlight.seat ? p.side === sampleFlight.seat.side : true
      ) ??
      sampleFlight?.pois[0];

    if (sampleFlight && samplePoi) {
      await triggerPoiAlert(sampleFlight, samplePoi, notifSettings.leadMinutes);
    }
  };

  const handleUpdateNotifSettings = (next: NotificationSettings) => {
    setNotifSettings(next);
    persistNotificationSettings(next);
  };

  const openPassportFlights = () => {
    userInteractedRef.current = true;
    setActivePreviewFlight(null);
    setViewedPastFlight(null);
    setIsSimulating(false);
    setIsAutoPoiPan(false);
    setFollowPlane(false);
    setSelectedPoiId(null);
    setSelectedExplorePoi(null);
    setSelectedAirport(null);
    setShowConnectivityCard(false);
    setScenicToast(null);
    setActiveTab('flights');
    setDockDetent('half');
  };

  const openSearch = () => {
    userInteractedRef.current = true;
    setIsSimulating(false);
    setFollowPlane(false);
    setSelectedPoiId(null);
    setSelectedExplorePoi(null);
    setSelectedAirport(null);
    setScenicToast(null);
    setActiveTab('search');
    setDockDetent('full');
  };

  const openSettings = () => {
    userInteractedRef.current = true;
    if (activeTab !== 'settings') {
      prevTabBeforeSettingsRef.current = activeTab;
    }
    setIsSimulating(false);
    setFollowPlane(false);
    setSelectedPoiId(null);
    setSelectedExplorePoi(null);
    setSelectedAirport(null);
    setScenicToast(null);
    setActiveTab('settings');
    setDockDetent('half');
  };

  const closeSettings = () => {
    userInteractedRef.current = true;
    const prev = prevTabBeforeSettingsRef.current;
    if (prev === 'detail' && activeFlight) {
      setActiveTab('detail');
      setDockDetent(isWideScreen ? 'full' : 'pill');
    } else if (prev === 'flights') {
      setActiveTab('flights');
      setDockDetent(isWideScreen ? 'full' : 'half');
    } else {
      setActiveTab('search');
      setDockDetent(isWideScreen ? 'full' : 'half');
    }
  };

  const closeMyFlights = () => {
    userInteractedRef.current = true;
    setViewedPastFlight(null);
    // Closing My Flights never forces a sample preview flight — open Explore Routes (Search) cleanly!
    setActiveTab('search');
    setDockDetent(isWideScreen ? 'full' : 'half');
  };

  const returnToActiveFlightPill = () => {
    userInteractedRef.current = true;
    setViewedPastFlight(null);
    const loggedFlights = flights.filter((f) => !f.isRoutePreview && hasRealFlightNumber(f));
    const nextReal =
      loggedFlights.find((f) => f.id === activeFlightId) ?? pickUpcomingFlight(loggedFlights);
    if (nextReal) {
      setActiveFlightId(nextReal.id);
      setActiveTab('detail');
      setDockDetent('pill');
    } else {
      setActiveTab('flights');
      setDockDetent('pill');
    }
  };

  // 3 dock detents on mobile & tablet: pill (82px Fly Bar) <-> half (45dvh zero-scroll Preview) <-> full (88dvh Deep Dive)
  const detentToVh = (d: DockDetent) => (d === 'full' ? 88 : d === 'half' ? 45 : 11);

  const handleSheetDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    const currentVh = dragHeightVh ?? detentToVh(dockDetent);
    sheetDragRef.current = {
      active: true,
      startY: e.clientY,
      startVh: currentVh,
      startTime: performance.now(),
    };
  };

  const handleSheetDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sheetDragRef.current.active) return;
    const dy = sheetDragRef.current.startY - e.clientY;
    const deltaVh = (dy / window.innerHeight) * 100;
    const rawVh = sheetDragRef.current.startVh + deltaVh;
    // Benji Taylor rubber-band damping past top (86dvh) and bottom (10dvh) detents
    const dampedVh =
      rawVh > 86
        ? 86 + (rawVh - 86) * 0.22
        : rawVh < 10
        ? 10 - (10 - rawVh) * 0.22
        : rawVh;
    setDragHeightVh(Math.max(7, Math.min(91, dampedVh)));
  };

  const handleSheetDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sheetDragRef.current.active) return;
    sheetDragRef.current.active = false;
    const rawDy = sheetDragRef.current.startY - e.clientY; // positive = dragged up
    const absDy = Math.abs(rawDy);
    const dtMs = Math.max(16, performance.now() - sheetDragRef.current.startTime);
    const velocity = rawDy / dtMs; // px/ms (> 0.35 = quick flick up, < -0.35 = quick flick down)
    const finalVh = dragHeightVh ?? detentToVh(dockDetent);

    if (absDy < 8) {
      setDockDetent((prev) =>
        prev === 'pill' ? 'half' : prev === 'half' ? 'full' : 'pill'
      );
    } else if (velocity > 0.32) {
      // Quick upward flick: step up smoothly one stage
      setDockDetent((prev) => (prev === 'pill' ? 'half' : 'full'));
    } else if (velocity < -0.32) {
      // Quick downward flick: step down smoothly one stage
      setDockDetent((prev) => (prev === 'full' ? 'half' : 'pill'));
    } else if (finalVh >= 62) {
      setDockDetent('full');
    } else if (finalVh >= 22) {
      setDockDetent('half');
    } else {
      setDockDetent('pill');
    }
    setDragHeightVh(null);
  };

  const activeMobileVh = dragHeightVh ?? detentToVh(dockDetent);
  const isPillMode = !isWideScreen && dockDetent === 'pill' && dragHeightVh === null;
  const isFullMobileSheet = !isWideScreen && activeMobileVh >= 72;
  const renderedDetent: DockDetent = isWideScreen ? 'full' : dockDetent;
  const controlsBottomOffset = isPillMode
    ? 'calc(104px + env(safe-area-inset-bottom))'
    : `calc(${activeMobileVh}dvh + 16px)`;

  const handleRecenterOnPlane = () => {
    if (!activeFlight) return;
    manualPoiLockUntilRef.current = 0;
    setIsAutoPoiPan(false);
    if (autoTourTimerRef.current) {
      window.clearTimeout(autoTourTimerRef.current);
      autoTourTimerRef.current = null;
    }
    setSelectedPoiId(null);
    setSelectedExplorePoi(null);
    setSelectedAirport(null);
    setHasPannedAway(false);
    const lt = liveTrackByFlight[activeFlight.id];
    if (
      lt &&
      (lt.syncKind === 'gps-live' ||
        (hasLiveDataProxyConfigured() && lt.syncKind === 'adsb-live') ||
        lt.progressPct > 0)
    ) {
      setPlaybackProgressImmediate(lt.progressPct, 'snap', activeFlight.id);
    }
    setFollowPlane(true);
    setWindowViewSide((prev) => prev ?? 'AUTO');
    setFocusPlaneTrigger((n) => n + 1);
  };

  const handleEnterMap = () => {
    try {
      window.sessionStorage.setItem('ws_entered_map', '1');
    } catch {
      // ignore
    }
    setShowLandingPage(false);
  };

  const handleGoHome = (section: 'overview' | 'routes' | 'compare' | 'agents' = 'overview') => {
    setShowOnboarding(false);
    setIsSimulating(false);
    setLandingSection(section);
    setShowLandingPage(true);
  };

  if (showLandingPage) {
    return (
      <>
        <LandingPage
          initialSection={landingSection}
          onExploreMap={handleEnterMap}
          onSearchFlightNumber={(flightQuery) => {
            handleEnterMap();
            setPendingFlightLookupQuery(flightQuery);
            setActiveTab('search');
            setDockDetent(isWideScreen ? 'full' : 'half');
          }}
          onSelectRoute={(origin, dest, focusLandmarkQuery) => {
            handleEnterMap();
            const built = tryBuildRouteGuideFlight({
              originQuery: origin,
              destinationQuery: dest,
            });
            if (!built.ok) {
              setActiveTab('search');
              setDockDetent(isWideScreen ? 'full' : 'half');
              setScenicToast({
                id: `landing-route-err-${Date.now()}`,
                title: 'Could not open route',
                subtitle: built.error,
                side: 'BOTH',
              });
              return;
            }
            const sample = built.flight;
            handleAddFlight(sample);
            if (focusLandmarkQuery) {
              const q = focusLandmarkQuery.toLowerCase();
              const matchedPoi = sample.pois.find((p) => p.name.toLowerCase().includes(q));
              if (matchedPoi) {
                manualPoiLockUntilRef.current = Date.now() + 12000;
                setFollowPlane(false);
                setWindowViewSide(null);
                setPlaybackProgressImmediate(
                  getLeadProgressForPoi(matchedPoi.progressPct),
                  'snap',
                  sample.id
                );
                setSelectedPoiId(matchedPoi.id);
                if (!isWideScreen) {
                  setDockDetent('pill');
                }
              }
            }
          }}
          onOpenAgents={() => setShowAgentsModal(true)}
        />
        {showAgentsModal && <AgentsModal onClose={() => setShowAgentsModal(false)} />}
      </>
    );
  }

  return (
    <div className="h-[100dvh] w-full bg-black text-white overflow-hidden flex flex-col lg:flex-row relative">

      {/* Slim, Clean Top Pop-Up Notification Toast (1-Line Title + Max 2-Line Description; Tap Snaps Straight to POI) */}
      <AnimatePresence>
        {scenicToast && (
          <motion.div
            key={scenicToast.id}
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32, mass: 0.8 }}
            className="fixed top-[calc(14px+env(safe-area-inset-top))] left-3 w-[min(340px,calc(100vw-78px))] sm:left-1/2 sm:-translate-x-1/2 sm:w-[392px] lg:top-4 lg:left-auto lg:right-[76px] lg:translate-x-0 z-50"
          >
            <div
              onClick={() => {
                if (scenicToast.poiId && activeFlight) {
                  const targetPoi = activeFlight.pois.find((p) => p.id === scenicToast.poiId);
                  setActiveTab('detail');
                  setFollowPlane(false);
                  setHasPannedAway(false);
                  setSelectedAirport(null);
                  setSelectedExplorePoi(null);
                  setSelectedPoiId(scenicToast.poiId);
                  if (targetPoi) {
                    setPlaybackProgressImmediate(
                      getLeadProgressForPoi(targetPoi.progressPct),
                      'snap',
                      activeFlight.id
                    );
                    if (
                      (windowViewSide === 'LEFT' || windowViewSide === 'RIGHT') &&
                      (targetPoi.side === 'LEFT' || targetPoi.side === 'RIGHT')
                    ) {
                      setWindowViewSide(targetPoi.side);
                    }
                  }
                  if (!isWideScreen) setDockDetent('pill');
                }
                setScenicToast(null);
              }}
              role="button"
              tabIndex={0}
              className="bg-[#12141A]/95 backdrop-blur-2xl border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.72)] rounded-[20px] px-3.5 py-2.5 flex items-center gap-3 cursor-pointer hover:bg-[#171A22]/95 transition"
            >
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                  scenicToast.side === 'RIGHT'
                    ? 'bg-[#FF9F0A]/18 text-[#FF9F0A]'
                    : scenicToast.side === 'LEFT'
                    ? 'bg-[#0A84FF]/18 text-[#38BDF8]'
                    : 'bg-white/[0.1] text-white/85'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-bold text-white leading-tight whitespace-nowrap truncate">
                  {scenicToast.title}
                </div>
                <p className="text-[11px] text-white/75 leading-[1.35] line-clamp-2 mt-0.5 text-pretty">
                  {scenicToast.subtitle}
                  {scenicToast.actionUrl && scenicToast.actionLabel && (
                    <>
                      {' '}
                      <a
                        href={scenicToast.actionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-white underline underline-offset-2 font-semibold hover:text-white/80"
                      >
                        {scenicToast.actionLabel} ↗
                      </a>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setScenicToast(null);
                }}
                aria-label="Dismiss notification"
                className="w-6 h-6 rounded-full hover:bg-white/10 flex items-center justify-center text-white/55 hover:text-white transition shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Interpolated Backdrop Dimming as Mobile Sheet Pulls Up Toward Full Screen */}
      {!isWideScreen && !isPillMode && activeMobileVh > 42 && (
        <div
          aria-hidden="true"
          onClick={() => setDockDetent('half')}
          style={{
            opacity: Math.min(0.45, ((activeMobileVh - 42) / 44) * 0.45),
          }}
          className="fixed inset-0 bg-black z-25 transition-opacity duration-150"
        />
      )}

      {/* FlightDeck-Style Floating Desktop Sidebar / Mobile & Tablet 3-Stage Frosted Glass Dock (Full Scroll in Every Detent) */}
      <aside
        style={
          isWideScreen || isPillMode
            ? undefined
            : {
                height: `${activeMobileVh}dvh`,
              }
        }
        className={`order-2 lg:order-1 lg:w-[508px] xl:w-[540px] lg:h-[calc(100dvh-24px)] lg:my-3 lg:ml-3 lg:mr-1.5 lg:rounded-[28px] lg:border lg:border-white/[0.12] lg:shadow-[0_24px_80px_rgba(0,0,0,0.85)] flex flex-col z-30 shrink-0 overflow-hidden ${
          dragHeightVh === null ? 'transition-[height] duration-250 ease-out' : ''
        } fixed lg:static ${
          isPillMode
            ? 'h-[76px] ios-glass-pill bottom-[calc(12px+env(safe-area-inset-bottom))] left-3 right-3 sm:max-w-[460px] sm:mx-auto rounded-[28px]'
            : 'max-h-[calc(100dvh-env(safe-area-inset-top)-14px)] ios-glass-sheet bottom-0 left-0 right-0 sm:max-w-[560px] sm:mx-auto lg:max-w-none rounded-t-[32px] lg:rounded-[28px] border-t border-white/15 lg:border-t pb-[env(safe-area-inset-bottom)] lg:pb-0'
        }`}
      >
        {/* Desktop Brand Header with Clickable Plane-Window Logo (Return to Homepage) + Primary Search CTA */}
        <div className="hidden lg:flex items-center justify-between gap-2 px-5 py-3 border-b border-white/[0.08] overflow-hidden">
          <button
            type="button"
            onClick={() => handleGoHome('overview')}
            title="Back to Window Seat Homepage"
            className="flex items-center gap-2 min-w-0 hover:opacity-85 active:scale-[0.98] transition cursor-pointer"
          >
            <WindowSeatLogo className="w-6 h-6 text-white shrink-0" />
            <span className="font-display text-[15px] font-bold tracking-tight text-white truncate">
              Window Seat
            </span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openSearch}
              className={`min-h-[30px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
                activeTab === 'search'
                  ? 'bg-white/24 text-white ring-1 ring-white/20'
                  : 'bg-white/[0.1] hover:bg-white/[0.18] text-white'
              }`}
            >
              <Search className="w-3 h-3 shrink-0" />
              <span>Find Flight</span>
            </button>
          </div>
        </div>

        {/* Mobile & Tablet Draggable Grabber (hidden in clean centered pill mode) */}
        {!isPillMode && (
          <div
            onPointerDown={handleSheetDragStart}
            onPointerMove={handleSheetDragMove}
            onPointerUp={handleSheetDragEnd}
            onPointerCancel={handleSheetDragEnd}
            className="lg:hidden w-full flex flex-col items-center justify-center cursor-grab active:cursor-grabbing touch-none shrink-0 py-3"
          >
            <span className="w-10 h-1 rounded-full bg-white/30" />
          </div>
        )}

        {/* Sheet Body — Benji Taylor Smooth Interruptible Transitions */}
        <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
          <AnimatePresence initial={false}>
            <motion.div
              key={`${activeTab}-${activeTab === 'detail' ? activeFlight?.id ?? 'none' : 'view'}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
              className="h-full min-w-0"
            >
              {activeTab === 'settings' ? (
                <Suspense fallback={<div className="p-6 text-xs text-white/50">Loading settings</div>}>
                  <OfflineAndAlertsView
                    dockDetent={renderedDetent}
                    mapPacks={mapPacks}
                    onDownloadPack={handleDownloadMapPack}
                    notifSettings={notifSettings}
                    onUpdateNotifSettings={handleUpdateNotifSettings}
                    notificationPermission={notifPermission}
                    onRequestNotificationPermission={handleRequestNotifPermission}
                    onSendTestNotification={handleSendTestNotification}
                    isOfflineSimulated={isOfflineSimulated}
                    onToggleOfflineSimulation={() => setIsOfflineSimulated((s) => !s)}
                    isOnline={isOnline}
                    gmailUser={gmailUser}
                    gmailToken={gmailToken}
                    isConnectingGmail={isConnectingGmail}
                    onConnectGmail={handleConnectGmail}
                    onDisconnectGmail={handleDisconnectGmail}
                    onOpenGmailScan={() => {
                      setActiveTab('search');
                      setDockDetent('half');
                    }}
                    cachedRoutesCount={flights.filter((f) => f.offlinePackDownloaded).length}
                    totalRoutesCount={flights.length}
                    onCacheAllRoutes={() => {
                      const nowIso = new Date().toISOString();
                      setFlights((prev) =>
                        prev.map((f) => {
                          const updated = {
                            ...f,
                            offlinePackDownloaded: true,
                            offlinePackUpdatedAt: nowIso,
                          };
                          cacheFlightRouteOffline(updated);
                          return updated;
                        })
                      );
                      setScenicToast({
                        id: `cache-all-${Date.now()}`,
                        title: 'All Routes Cached Offline',
                        subtitle: `${flights.length} flight${flights.length === 1 ? '' : 's'} ready for Airplane Mode.`,
                        side: 'BOTH',
                      });
                    }}
                    onExpandToHalf={() => setDockDetent('half')}
                    onStartOnboarding={() => setShowOnboarding(true)}
                    onGoHome={() => handleGoHome('overview')}
                    onClose={closeSettings}
                  />
                </Suspense>
              ) : activeTab === 'search' ? (
                <Suspense fallback={<div className="p-6 text-xs text-white/50">Loading search</div>}>
                  <SearchFlightSheet
                    dockDetent={renderedDetent}
                    isOffline={effectivelyOffline}
                    auroraForecast={auroraForecast}
                    initialFlightQuery={pendingFlightLookupQuery}
                    onConsumeInitialFlightQuery={() => setPendingFlightLookupQuery(null)}
                    gmailUser={gmailUser}
                    gmailToken={gmailToken}
                    isConnectingGmail={isConnectingGmail}
                    gmailAuthError={gmailAuthError}
                    onConnectGmail={handleConnectGmail}
                    onDisconnectGmail={handleDisconnectGmail}
                    onGmailTokenExpired={handleGmailTokenExpired}
                    onAddFlight={handleAddFlight}
                    onAddFlights={handleAddMultipleFlights}
                    onSelectLivePlane={handleSelectNearbyPlane}
                    onExpandToHalf={() => setDockDetent('half')}
                    onClose={returnToActiveFlightPill}
                  />
                </Suspense>
              ) : activeTab === 'detail' && activeFlight ? (
                <FlightDetailSheet
                  key={activeFlight.id}
                  flight={activeFlight}
                  dockDetent={renderedDetent}
                  flightProgressPct={flightProgressPct}
                  isSimulating={isSimulating}
                  followPlane={followPlane}
                  selectedPoiId={selectedPoiId}
                  routeWeather={activeRouteWeather}
                  windApproach={windApproachByFlight[activeFlight.id] ?? null}
                  sunPreference={sunPreference}
                  auroraForecast={auroraForecast}
                  isOffline={effectivelyOffline}
                  isOptimizingRoute={optimizingFlightId === activeFlight.id}
                  ratingFlashNonce={ratingFlashNonce}
                  poiVisibilityById={poiVisibilityById}
                  onChangeSunPreference={setSunPreference}
                  onExpandToHalf={() => setDockDetent('half')}
                  onExpandToFull={() => setDockDetent('full')}
                  onChangeProgress={(pct) => {
                    setIsSimulating(false);
                    setPlaybackProgressImmediate(pct, 'scrub');
                  }}
                  playbackSpeed={playbackSpeed}
                  onCyclePlaybackSpeed={() =>
                    setPlaybackSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))
                  }
                  onToggleSimulate={handleToggleSimulate}
                  onRestartFlight={handleRestartFlight}
                  onStartFromProgress={(pct, stopId) => {
                    manualPoiLockUntilRef.current = 0;
                    setIsAutoPoiPan(false);
                    if (autoTourTimerRef.current) {
                      window.clearTimeout(autoTourTimerRef.current);
                      autoTourTimerRef.current = null;
                    }
                    setHasPannedAway(false);
                    setSelectedAirport(null);
                    setSelectedExplorePoi(null);
                    if (stopId === '__origin__' || stopId === '__dest__') {
                      isManualPlayRef.current = false;
                      setIsSimulating(false);
                      setFollowPlane(false);
                      setWindowViewSide(null);
                      setPlaybackProgressImmediate(stopId === '__origin__' ? 0 : 100, 'snap');
                      setSelectedPoiId(stopId);
                      if (!isWideScreen) {
                        setDockDetent('pill');
                      }
                      return;
                    }
                    isManualPlayRef.current = true;
                    if (pct <= 1) {
                      triggeredPoisRef.current.clear();
                      autoTourVisitedRef.current.clear();
                    }
                    setSelectedPoiId(null);
                    setPlaybackProgressImmediate(pct, 'snap');
                    setWindowViewSide((prev) => prev ?? 'AUTO');
                    setFollowPlane(true);
                    setIsSimulating(true);
                    if (!isWideScreen) {
                      setDockDetent('pill');
                    }
                  }}
                  onToggleFollowPlane={() => setFollowPlane((f) => !f)}
                  onSelectPoi={(poi) => {
                    manualPoiLockUntilRef.current = Date.now() + 11000;
                    setIsSimulating(false);
                    setFollowPlane(false);
                    setHasPannedAway(false);
                    setWindowViewSide(null);
                    setSelectedExplorePoi(null);
                    setSelectedAirport(null);
                    setPlaybackProgressImmediate(getLeadProgressForPoi(poi.progressPct), 'snap');
                    setSelectedPoiId(poi.id);
                    if (!isWideScreen && dockDetent !== 'pill') {
                      setDockDetent('pill');
                    }
                  }}
                  onStepPoi={(poi) => {
                    manualPoiLockUntilRef.current = Date.now() + 11000;
                    setIsSimulating(false);
                    setFollowPlane(false);
                    setHasPannedAway(false);
                    setWindowViewSide(null);
                    setSelectedExplorePoi(null);
                    setSelectedAirport(null);
                    setPlaybackProgressImmediate(getLeadProgressForPoi(poi.progressPct), 'snap');
                    setSelectedPoiId(poi.id);
                    if (!isWideScreen && dockDetent === 'full') {
                      setDockDetent('pill');
                    }
                  }}
                  onExpandPhoto={setExpandedPhoto}
                  onOpenSeatPicker={() => {
                    setSeatPickerFocusSync(false);
                    setSeatPickerFlightId(activeFlight.id);
                  }}
                  onOpenDateSync={() => {
                    setSeatPickerFocusSync(true);
                    setSeatPickerFlightId(activeFlight.id);
                  }}
                  onReverseRoute={handleReverseRoute}
                  onCopyRouteLink={handleCopyRouteLink}
                  onOpenShare={(poi) =>
                    setShareModalState({ flight: activeFlight, poi: poi ?? null })
                  }
                  onDownloadOfflinePack={() => handleDownloadFlightOffline(activeFlight.id)}
                  onTriggerPoiAlert={(poi) => triggerPoiAlert(activeFlight, poi, 0)}
                  onAddAnotherFlight={openSearch}
                  onDeleteFlight={handleDeleteFlight}
                  onClose={() => {
                    setWindowViewSide(null);
                    openPassportFlights();
                  }}
                  windowViewSide={windowViewSide}
                  liveTrack={liveTrackByFlight[activeFlight.id] ?? null}
                  routeCorridor={activeRouteCorridor}
                  hasLiveProxy={hasLiveDataProxyConfigured()}
                  onSnapToLive={handleRecenterOnPlane}
                  connectivityLabel={(() => {
                    const isPreview = Boolean(
                      activeFlight.isRoutePreview || !hasRealFlightNumber(activeFlight)
                    );
                    const trk = liveTrackByFlight[activeFlight.id] ?? null;
                    const isGps = !isPreview && trk?.syncKind === 'gps-live';
                    const isStale = Boolean(trk && isLiveTrackStale(trk) && trk.confirmedPoints.length > 0);
                    const isLive =
                      isGps ||
                      (!isPreview &&
                        hasLiveDataProxyConfigured() &&
                        trk?.syncKind === 'adsb-live' &&
                        !isStale);
                    if (isLive) {
                      if (trk?.phase === 'TAXI' || trk?.phase === 'TAKEOFF_ROLL') {
                        const mph = Math.round((trk.currentSpeedKt || 0) * 1.15078);
                        return mph > 2 ? `Taxiing · ${mph} mph` : 'Taxiing · 0 ft';
                      }
                      if (trk?.phase === 'LANDED') return 'Landed';
                      return 'Live';
                    }
                    if (effectivelyOffline) return 'Offline';
                    const navConn =
                      typeof navigator !== 'undefined'
                        ? (navigator as unknown as { connection?: { type?: string; effectiveType?: string } }).connection
                        : undefined;
                    const isCell =
                      navConn?.type === 'cellular' ||
                      (!isWideScreen &&
                        navConn?.type !== 'wifi' &&
                        navConn?.type !== 'ethernet' &&
                        Boolean(navConn?.effectiveType));
                    return isCell ? 'Cellular' : 'Wi-Fi';
                  })()}
                  connectivityKind={(() => {
                    const isPreview = Boolean(
                      activeFlight.isRoutePreview || !hasRealFlightNumber(activeFlight)
                    );
                    const trk = liveTrackByFlight[activeFlight.id] ?? null;
                    const isGps = !isPreview && trk?.syncKind === 'gps-live';
                    const isStale = Boolean(trk && isLiveTrackStale(trk) && trk.confirmedPoints.length > 0);
                    const isLive =
                      isGps ||
                      (!isPreview &&
                        hasLiveDataProxyConfigured() &&
                        trk?.syncKind === 'adsb-live' &&
                        !isStale);
                    if (isLive) return 'live';
                    if (effectivelyOffline) return 'offline';
                    return 'wifi';
                  })()}
                  onOpenConnectivity={() => setShowConnectivityCard((v) => !v)}
                  onToggleWindowView={(side) => {
                    setSelectedPoiId(null);
                    setSelectedExplorePoi(null);
                    setSelectedAirport(null);
                    setHasPannedAway(false);
                    setWindowViewSide(side);
                    setFollowPlane(Boolean(side));
                    if (side && !isWideScreen && dockDetent !== 'pill') {
                      setDockDetent('pill');
                    }
                  }}
                  onLogPreviewFlight={
                    activePreviewFlight?.id === activeFlight.id ? handleLogPreviewFlight : undefined
                  }
                  isUnsavedTransient={activePreviewFlight?.id === activeFlight.id}
                  onSideFilterChange={(side) => {
                    if ((side === 'LEFT' || side === 'RIGHT') && selectedPoiId && activeFlight) {
                      const openPoi = activeFlight.pois.find((p) => p.id === selectedPoiId);
                      if (openPoi && openPoi.side !== side && openPoi.side !== 'BOTH') {
                        const match = activeFlight.pois.find(
                          (p) => p.side === side || p.side === 'BOTH'
                        );
                        setSelectedPoiId(match ? match.id : null);
                        if (match) {
                          setPlaybackProgressImmediate(
                            getLeadProgressForPoi(match.progressPct),
                            'snap',
                            activeFlight.id
                          );
                        }
                      }
                    }
                  }}
                />
              ) : (
                <MyFlightsSheet
                  flights={flights}
                  passportHistory={passportHistory}
                  dockDetent={renderedDetent}
                  onSelectFlight={handleSelectFlight}
                  onSelectPastFlight={handleSelectPastFlight}
                  onDeletePastFlight={handleDeletePastFlight}
                  onOpenAddFlight={openSearch}
                  onOpenAgents={() => setShowAgentsModal(true)}
                  onSelectSampleRoute={(origin, dest) => {
                    const sample = tryBuildRouteGuideFlight({
                      originQuery: origin,
                      destinationQuery: dest,
                    });
                    if (sample.ok) handleAddFlight(sample.flight);
                  }}
                  onSignInWithGoogle={async () => {
                    const tok = await handleConnectGmail();
                    if (tok) {
                      setActiveTab('search');
                      setDockDetent('half');
                    }
                  }}
                  isConnectingGoogle={isConnectingGmail}
                  onStartOnboarding={() => setShowOnboarding(true)}
                  onGoHome={() => handleGoHome('overview')}
                  onQuickSelectSeat={(f) => setSeatPickerFlightId(f.id)}
                  onDeleteFlight={handleDeleteFlight}
                  onExpandToHalf={() => setDockDetent('half')}
                  onClose={closeMyFlights}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </aside>

      {/* Interactive Offline Globe & Map */}
      <main className="order-1 lg:order-2 flex-1 h-full relative min-w-0">
        <FlightMap
          flights={allMapFlights}
          activeFlight={activeTab === 'detail' ? activeFlight : null}
          selectedFlight={activeFlight}
          activeTab={activeTab}
          flightProgressPct={flightProgressPct}
          selectedPoiId={selectedPoiId}
          followPlane={followPlane}
          isSimulating={isSimulating}
          isAutoPoiPan={isAutoPoiPan}
          isSideBySide={isWideScreen}
          isOffline={effectivelyOffline}
          controlsBottomOffset={controlsBottomOffset}
          hideFloatingControls={isFullMobileSheet}
          hasOpenMapCard={Boolean(selectedPoiId || selectedAirport || selectedExplorePoi)}
          mobileDockDetent={dockDetent}
          onFocusPlane={() => {
            if (activeTab === 'flights' && activeFlight) {
              setActiveTab('detail');
            }
            manualPoiLockUntilRef.current = 0;
            setSelectedPoiId(null);
            setHasPannedAway(false);
            if (activeFlight) {
              const lt = liveTrackByFlight[activeFlight.id];
              if (
                lt &&
                (lt.syncKind === 'gps-live' ||
                  (hasLiveDataProxyConfigured() && lt.syncKind === 'adsb-live'))
              ) {
                setPlaybackProgressImmediate(lt.progressPct, 'snap', activeFlight.id);
              }
            }
            setWindowViewSide((prev) => prev ?? 'AUTO');
            setFollowPlane(true);
            setIsSimulating(true);
          }}
          onShowFullPath={() => {
            if (activeTab === 'flights' && activeFlight) {
              setActiveTab('detail');
            }
            setFollowPlane(false);
          }}
          onUserPanMap={() => {
            setFollowPlane(false);
            setWindowViewSide(null);
            setHasPannedAway(true);
          }}
          onSelectPoi={(poi) => {
            manualPoiLockUntilRef.current = Date.now() + 11000;
            setIsSimulating(false);
            setFollowPlane(false);
            setHasPannedAway(false);
            setWindowViewSide(null);
            setSelectedAirport(null);
            setSelectedExplorePoi(null);
            setPlaybackProgressImmediate(getLeadProgressForPoi(poi.progressPct), 'snap');
            setSelectedPoiId(poi.id);
          }}
          onSelectFlight={(f) => {
            setWindowViewSide(null);
            setHasPannedAway(false);
            setSelectedAirport(null);
            setSelectedExplorePoi(null);
            handleSelectFlight(f);
          }}
          onSelectAirport={(apt) => {
            setIsSimulating(false);
            setFollowPlane(false);
            setWindowViewSide(null);
            setSelectedExplorePoi(null);
            handleSelectAirport(apt);
          }}
          onSelectExplorePoi={(poi) => {
            setIsSimulating(false);
            setFollowPlane(false);
            setWindowViewSide(null);
            setSelectedAirport(null);
            setSelectedPoiId(null);
            setSelectedExplorePoi(poi);
          }}
          onOpenMyFlights={openPassportFlights}
          onOpenSearch={openSearch}
          onOpenAgents={() => setShowAgentsModal(true)}
          onOpenSettings={openSettings}
          onShowHint={(title, subtitle) =>
            setScenicToast({
              id: `hint-${Date.now()}`,
              title,
              subtitle,
              side: 'BOTH',
            })
          }
          onZoomSpeedFactorChange={(factor) => {
            zoomSpeedFactorRef.current = factor;
          }}
          poiVisibilityById={poiVisibilityById}
          windowViewSide={windowViewSide}
          recenterNonce={recenterNonce}
          focusPlaneTrigger={focusPlaneTrigger}
          nearbyPlanes={liveAirliners}
          onSelectNearbyPlane={handleSelectNearbyPlane}
          weatherCloudImpactEnabled={weatherOverride === 'auto'}
          onToggleWeatherCloudImpact={() =>
            setWeatherOverride((prev) => (prev === 'auto' ? 'clear' : 'auto'))
          }
          useHighDetailOffline={mapPacks.some((p) => p.id === 'global-50m' && p.downloaded)}
          liveTrack={activeFlight ? liveTrackByFlight[activeFlight.id] ?? null : null}
          routeCorridor={activeRouteCorridor}
          onTapMap={() => {
            if (selectedExplorePoi || selectedAirport) {
              setSelectedExplorePoi(null);
              setSelectedAirport(null);
            }
            if (activeFlight && activeTab === 'detail') {
              setHudTapVisible((v) => !v);
            }
          }}
          onToggleOfflineCache={() => {
            const target = activeFlight ?? flights[0];
            if (target) {
              handleDownloadFlightOffline(target.id);
            } else {
              setScenicToast({
                id: `offline-empty-${Date.now()}`,
                title: 'Load a Flight for Airplane Mode',
                subtitle: 'Add or preview a route before takeoff so it works offline in flight.',
                side: 'BOTH',
              });
            }
          }}
        />

        {/* Anti-Dead-End Top-Left Escape Pill: Instant 1-tap exit from 3D Window View, Follow Lock, or POI Orbit back to full Route Overview */}
        <AnimatePresence>
          {activeFlight &&
            activeTab === 'detail' &&
            !isFullMobileSheet &&
            (Boolean(windowViewSide) || Boolean(selectedPoiId) || followPlane) && (
              <motion.button
                key="anti-dead-end-route-escape"
                type="button"
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.16 }}
                onClick={() => {
                  manualPoiLockUntilRef.current = Date.now() + 8000;
                  setIsSimulating(false);
                  setIsAutoPoiPan(false);
                  setWindowViewSide(null);
                  setFollowPlane(false);
                  setSelectedPoiId(null);
                  setSelectedAirport(null);
                  setSelectedExplorePoi(null);
                  setHasPannedAway(false);
                  setRecenterNonce((n) => n + 1);
                }}
                title="Exit camera lock and fit full flight route"
                className="pointer-events-auto absolute top-[calc(22px+env(safe-area-inset-top))] lg:top-4 left-3.5 lg:left-4 z-[27] h-10 px-3.5 rounded-full ios-glass-pill flex items-center gap-1 text-xs font-bold text-white hover:bg-white/[0.16] active:scale-95 transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4 -ml-0.5 text-white/85" />
                <span>Route</span>
              </motion.button>
            )}
        </AnimatePresence>

        {/* Unified 40px Top Center Flight HUD Pill (● Live / GPS / Offline Synced · Heading · L / Follow / R · Altitude) */}
        <AnimatePresence>
          {activeFlight && activeTab === 'detail' && !isFullMobileSheet && (windowViewSide || selectedPoiId || hudTapVisible) && (() => {
            const hudAlt = estimateFlightAltitude(activeFlight, flightProgressPct);
            const hudTrack = liveTrackByFlight[activeFlight.id] ?? null;
            const hudSyncText =
              hudTrack?.syncKind === 'gps-live'
                ? 'GPS'
                : hudTrack?.syncKind === 'adsb-live'
                ? 'Live'
                : effectivelyOffline
                ? 'Offline'
                : null;
            const hudSyncDotCls =
              hudTrack?.syncKind === 'gps-live' || hudTrack?.syncKind === 'adsb-live'
                ? 'bg-[#30D158]'
                : 'bg-[#FF9F0A]';
            const coords = activeFlightTrackCoords;
            let headingDeg = 0;
            if (coords.length >= 2) {
              const p0 = getPlanePosition(coords, flightProgressPct);
              let rawDeg = computeBearingDeg(p0.pos, p0.nextPos);
              if (flightProgressPct < 4 || flightProgressPct > 96) {
                const refP = getPlanePosition(coords, flightProgressPct < 4 ? 6 : 94);
                const corrDeg = computeBearingDeg(refP.pos, refP.nextPos);
                const diff = ((corrDeg - rawDeg + 540) % 360) - 180;
                if (Math.abs(diff) > 40) rawDeg = corrDeg;
              }
              headingDeg = Math.round(rawDeg);
            }
            const activeLookMode: Exclude<Camera3DMode, null> =
              windowViewSide ??
              (selectedPoi?.side === 'LEFT'
                ? 'LEFT'
                : selectedPoi?.side === 'RIGHT'
                ? 'RIGHT'
                : 'CHASE');
            const lookHeading =
              activeLookMode === 'LEFT'
                ? (headingDeg - 90 + 360) % 360
                : activeLookMode === 'RIGHT'
                ? (headingDeg + 90) % 360
                : headingDeg;
            const cardinal = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][
              Math.round(lookHeading / 45) % 8
            ];

            return (
              <div className="absolute top-[calc(22px+env(safe-area-inset-top))] lg:top-4 left-1/2 -translate-x-1/2 z-[25] flex flex-col items-center max-w-[calc(100vw-116px)]">
                <motion.div
                  key="compass-heading-tape"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="pointer-events-auto ios-glass-pill rounded-full px-2.5 h-10 flex items-center gap-2 whitespace-nowrap"
                >
                  {hudSyncText && (
                    <>
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-white/90">
                        <span className={`w-1.5 h-1.5 rounded-full ${hudSyncDotCls}`} />
                        <span>{hudSyncText}</span>
                      </span>
                      <span className="w-px h-3 bg-white/20" />
                    </>
                  )}
                  <span className="text-[11px] font-mono-tabular font-bold text-white tracking-wider">
                    {String(lookHeading).padStart(3, '0')}° {cardinal}
                  </span>
                  <span className="w-px h-3 bg-white/20" />
                  <div className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.07] p-0.5">
                    {(
                      [
                        { m: 'LEFT' as const, label: 'L' },
                        { m: 'CHASE' as const, label: 'Follow' },
                        { m: 'RIGHT' as const, label: 'R' },
                      ] as const
                    ).map((opt) => {
                      const active =
                        activeLookMode === opt.m ||
                        (opt.m === 'CHASE' && activeLookMode === 'AUTO');
                      return (
                        <button
                          key={opt.m}
                          type="button"
                          onClick={() => {
                            setSelectedPoiId(null);
                            setSelectedExplorePoi(null);
                            setSelectedAirport(null);
                            setHasPannedAway(false);
                            setIsAutoPoiPan(false);
                            setWindowViewSide(opt.m);
                            setFollowPlane(true);
                          }}
                          className={`h-6 px-2 rounded-full text-[10px] font-bold transition cursor-pointer ${
                            active
                              ? 'bg-white text-black'
                              : 'text-white/70 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="w-px h-3 bg-white/20 hidden sm:inline-block" />
                  <span className="text-[10.5px] font-mono-tabular text-white/75 hidden sm:inline">
                    {hudAlt.formattedFt}
                  </span>
                </motion.div>
              </div>
            );
          })()}
        </AnimatePresence>

        {/* Mobile Top Search Bar (Uniform 40px height matching adjacent rail & HUD pills) */}
        <AnimatePresence>
          {!isWideScreen &&
            !isFullMobileSheet &&
            activeTab !== 'search' &&
            !selectedPoiId &&
            !selectedExplorePoi &&
            !selectedAirport &&
            !(
              activeFlight &&
              activeTab === 'detail' &&
              (Boolean(windowViewSide) || isSimulating || hudTapVisible)
            ) && (
              <motion.div
                key="mobile-default-search-bar"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
                className="lg:hidden absolute top-[calc(22px+env(safe-area-inset-top))] left-3.5 right-[68px] z-[23] space-y-1.5"
              >
                <div className="w-full h-10 box-border pl-3.5 pr-1.5 rounded-full ios-glass-pill flex items-center gap-2">
                  <button
                    type="button"
                    onClick={openSearch}
                    aria-label="Search flights or routes"
                    className="flex-1 min-w-0 h-full flex items-center gap-2 text-left active:opacity-80 transition"
                  >
                    <Search className="w-4 h-4 text-white/60 shrink-0" />
                    <span className="text-[13px] font-medium text-white/75 truncate">
                      Find a flight or airport
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLiveFeedBanner((v) => !v)}
                    aria-label="Live air traffic status"
                    className="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] active:scale-95 flex items-center gap-1.5 shrink-0 transition"
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        liveFeedHealth.state === 'live'
                          ? 'bg-[#30D158] shadow-[0_0_8px_rgba(48,209,88,0.85)]'
                          : liveFeedHealth.state === 'delayed'
                          ? 'bg-[#FF9F0A]'
                          : liveFeedHealth.state === 'offline'
                          ? 'bg-white/40'
                          : 'bg-[#38BDF8] animate-pulse'
                      }`}
                    />
                    <span className="text-[11px] font-semibold text-white/85 whitespace-nowrap">
                      {liveFeedHealth.state === 'live'
                        ? 'Live'
                        : liveFeedHealth.state === 'delayed'
                        ? 'Delayed'
                        : liveFeedHealth.state === 'offline'
                        ? 'Offline'
                        : 'Syncing'}
                    </span>
                  </button>
                </div>
                {(showLiveFeedBanner || liveFeedHealth.state === 'delayed') && (
                  <div
                    onClick={() => setShowLiveFeedBanner(false)}
                    role="status"
                    className="w-full px-3.5 py-2 rounded-2xl ios-glass-pill text-[11px] text-white/80 leading-snug cursor-pointer"
                  >
                    {liveFeedHealth.state === 'live'
                      ? `Updated ${liveFeedHealth.ageSeconds <= 3 ? 'just now' : `${liveFeedHealth.ageSeconds}s ago`} · ${liveFeedHealth.planeCount.toLocaleString()} live flights via volunteer receivers.`
                      : liveFeedHealth.state === 'delayed'
                      ? `Live positions running late${liveFeedHealth.lastUpdatedMs ? ` (last heard ${liveFeedHealth.ageSeconds}s ago)` : ''}. Estimating plane positions.`
                      : 'Offline mode — cached routes & Airplane-Mode GPS remain available.'}
                  </div>
                )}
              </motion.div>
            )}
        </AnimatePresence>

        {/* Omnipresent Desktop Search Bar (shifts right cleanly when ‹ Route escape pill is visible) */}
        <AnimatePresence>
          {isWideScreen &&
            activeTab !== 'search' &&
            !selectedPoiId &&
            !selectedAirport &&
            !selectedExplorePoi && (
            <motion.div
              key="desktop-omnipresent-search-bar"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
              className={`hidden lg:block absolute top-4 ${
                activeFlight &&
                activeTab === 'detail' &&
                (Boolean(windowViewSide) || Boolean(selectedPoiId) || followPlane)
                  ? 'left-[108px]'
                  : 'left-4'
              } w-[346px] z-[23] space-y-1.5 transition-[left] duration-150`}
            >
              <div className="w-full h-10 pl-3.5 pr-1.5 rounded-full ios-glass-pill flex items-center gap-2">
                <button
                  type="button"
                  onClick={openSearch}
                  aria-label="Search flights or routes"
                  className="flex-1 min-w-0 h-full flex items-center gap-2 text-left hover:opacity-90 active:opacity-80 transition cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-white/60 shrink-0" />
                  <span className="text-[13px] font-medium text-white/75 truncate">
                    Find a flight or airport
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLiveFeedBanner((v) => !v)}
                  aria-label="Live air traffic status"
                  title="Tap for live feed freshness details"
                  className="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] active:scale-95 flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      liveFeedHealth.state === 'live'
                        ? 'bg-[#30D158] shadow-[0_0_8px_rgba(48,209,88,0.85)]'
                        : liveFeedHealth.state === 'delayed'
                        ? 'bg-[#FF9F0A]'
                        : liveFeedHealth.state === 'offline'
                        ? 'bg-white/40'
                        : 'bg-[#38BDF8] animate-pulse'
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-white/85 whitespace-nowrap">
                    {liveFeedHealth.state === 'live'
                      ? 'Live'
                      : liveFeedHealth.state === 'delayed'
                      ? 'Delayed'
                      : liveFeedHealth.state === 'offline'
                      ? 'Offline'
                      : 'Syncing'}
                  </span>
                </button>
              </div>
              {(showLiveFeedBanner || liveFeedHealth.state === 'delayed') && (
                <div
                  onClick={() => setShowLiveFeedBanner(false)}
                  role="status"
                  className="w-full px-3.5 py-2 rounded-2xl ios-glass-pill text-[11px] text-white/80 leading-snug cursor-pointer"
                >
                  {liveFeedHealth.state === 'live'
                    ? `Updated ${liveFeedHealth.ageSeconds <= 3 ? 'just now' : `${liveFeedHealth.ageSeconds}s ago`} · ${liveFeedHealth.planeCount.toLocaleString()} live flights via volunteer receivers.`
                    : liveFeedHealth.state === 'delayed'
                    ? `Live positions running late${liveFeedHealth.lastUpdatedMs ? ` (last heard ${liveFeedHealth.ageSeconds}s ago)` : ''}. Estimating plane positions.`
                    : 'Offline mode — cached routes & Airplane-Mode GPS remain available.'}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Single Unified 4-State Connectivity Pill (Live · Wi-Fi · Cellular · Offline) + FlightyWiFi Offline Banner */}
        <AnimatePresence>
          {activeFlight && activeTab === 'detail' && !isFullMobileSheet && (() => {
            const isPreviewFlight = Boolean(
              activeFlight.isRoutePreview || !hasRealFlightNumber(activeFlight)
            );
            const trk = liveTrackByFlight[activeFlight.id] ?? null;
            const isGps = !isPreviewFlight && trk?.syncKind === 'gps-live';
            const isStale = Boolean(trk && isLiveTrackStale(trk) && trk.confirmedPoints.length > 0);
            const isAdsbLive =
              !isPreviewFlight &&
              hasLiveDataProxyConfigured() &&
              trk?.syncKind === 'adsb-live' &&
              !isStale;
            const isLive = isGps || isAdsbLive;
            const isOfflineState = effectivelyOffline && !isGps;

            const navConn =
              typeof navigator !== 'undefined'
                ? (navigator as unknown as { connection?: { type?: string; effectiveType?: string } }).connection
                : undefined;
            const isCellular =
              !isOfflineState &&
              !isLive &&
              (navConn?.type === 'cellular' ||
                (!isWideScreen &&
                  navConn?.type !== 'wifi' &&
                  navConn?.type !== 'ethernet' &&
                  Boolean(navConn?.effectiveType)));

            const isDeviatedFromPlane = Boolean(
              selectedPoiId ||
                selectedExplorePoi ||
                selectedAirport ||
                hasPannedAway ||
                (isLive && trk && Math.abs(flightProgressPct - trk.progressPct) > 1.5)
            );

            const hasCompassHud =
              Boolean(windowViewSide) || isSimulating || Boolean(selectedPoiId) || hudTapVisible;
            const mobileSearchBarVisible =
              !isWideScreen &&
              !selectedPoiId &&
              !selectedExplorePoi &&
              !selectedAirport &&
              !hasCompassHud;

            const showFloatingRecenter = isDeviatedFromPlane;
            const showOfflineBanner = isOfflineState && !offlineWifiDismissed && !showConnectivityCard;
            if (!showFloatingRecenter && !showOfflineBanner && !showConnectivityCard) {
              return null;
            }

            const pillLabel = isLive ? 'Live · Recenter' : 'Recenter';

            return (
              <motion.div
                key="connectivity-pill-wrap"
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                className={`absolute left-1/2 -translate-x-1/2 z-[24] flex flex-col items-center gap-2 ${
                  mobileSearchBarVisible
                    ? 'top-[calc(74px+env(safe-area-inset-top))]'
                    : hasCompassHud
                    ? 'top-[calc(68px+env(safe-area-inset-top))] lg:top-[62px]'
                    : 'top-[calc(22px+env(safe-area-inset-top))] lg:top-4'
                }`}
              >
                {showFloatingRecenter && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowConnectivityCard(false);
                      handleRecenterOnPlane();
                    }}
                    title="Tap to recenter on the aircraft"
                    className="pointer-events-auto ios-glass-pill px-2.5 py-1 rounded-full text-[11px] font-semibold text-white/95 hover:text-white shadow-lg flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap"
                  >
                    <Plane className="w-3 h-3 text-[#34D399]" />
                    <span className="font-mono-tabular">{pillLabel}</span>
                  </button>
                )}

                {/* Auto FlightyWiFi Notification Banner when Offline */}
                {isOfflineState && !offlineWifiDismissed && !showConnectivityCard && (
                  <div className="pointer-events-auto w-[min(320px,calc(100vw-24px))] bg-[#12141A]/95 backdrop-blur-2xl border border-white/15 shadow-2xl rounded-[18px] px-3 py-2 flex items-center gap-2.5 text-left">
                    <div className="w-7 h-7 rounded-full bg-[#FF9F0A]/18 text-[#FF9F0A] flex items-center justify-center shrink-0">
                      <Wifi className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-white leading-tight truncate">
                        Offline · Connect to Plane Wi-Fi
                      </div>
                      <p className="text-[10px] text-white/65 leading-snug mt-0.5">
                        Route cached offline. Open{' '}
                        <a
                          href="http://flightywifi.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-white underline underline-offset-2 font-semibold"
                        >
                          flightywifi.com ↗
                        </a>{' '}
                        for live sync.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOfflineWifiDismissed(true)}
                      aria-label="Dismiss offline banner"
                      className="w-6 h-6 rounded-full hover:bg-white/10 flex items-center justify-center text-white/55 hover:text-white transition shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {showConnectivityCard && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.96 }}
                    transition={{ duration: 0.16 }}
                    className="pointer-events-auto w-[248px] bg-[#0B0D12]/95 backdrop-blur-2xl border border-white/15 rounded-[18px] p-3 text-left space-y-2.5 shadow-2xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isLive ? (
                          <Plane className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                        ) : isOfflineState ? (
                          <span className="w-2 h-2 rounded-full bg-[#FF9F0A] shrink-0" />
                        ) : (
                          <Wifi className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                        )}
                        <span className="text-[11.5px] font-semibold text-white truncate">
                          {isGps
                            ? 'Live · Device GPS'
                            : isAdsbLive
                            ? `Live · ${trk?.providerName || 'ADS-B'}`
                            : isOfflineState
                            ? 'Offline Mode'
                            : isCellular
                            ? 'Cellular'
                            : 'Wi-Fi Connected'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowConnectivityCard(false)}
                        aria-label="Close connectivity card"
                        className="w-5 h-5 rounded-full hover:bg-white/12 flex items-center justify-center text-white/55 hover:text-white transition shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-white">
                          Airplane-Mode GPS
                        </div>
                        <div className="text-[9.5px] text-white/45 leading-tight mt-0.5">
                          On-device only · never uploaded
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={gpsOptIn}
                        onClick={handleToggleGpsOptIn}
                        className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${
                          gpsOptIn ? 'bg-[#30D158]' : 'bg-white/15'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            gpsOptIn ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.08] text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => {
                          handleDownloadFlightOffline(activeFlight.id);
                          setShowConnectivityCard(false);
                        }}
                        className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white/90 font-medium transition whitespace-nowrap"
                      >
                        {activeFlight.offlinePackDownloaded ? 'Cached offline ✓' : 'Cache offline'}
                      </button>
                      <a
                        href="http://flightywifi.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 rounded-full text-white/60 hover:text-white font-medium transition whitespace-nowrap"
                      >
                        flightywifi.com ↗
                      </a>
                    </div>
                  </motion.div>
                )}
              </motion.div>
            );
          })()}
        </AnimatePresence>

        {/* Minimal Grey Discovery Dot Card (Title + 1-Sentence Overview as User Pans Around) */}
        <AnimatePresence>
          {selectedExplorePoi && !isFullMobileSheet && (
            <motion.div
              key={selectedExplorePoi.id}
              initial={{ opacity: 0, y: isWideScreen ? -8 : 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: isWideScreen ? -6 : 8, scale: 0.97 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={isWideScreen ? undefined : { bottom: controlsBottomOffset }}
              className="flex absolute left-3 right-3 sm:max-w-[440px] sm:mx-auto lg:top-4 lg:left-4 lg:bottom-auto lg:right-auto lg:mx-0 z-20 lg:w-[360px] ios-glass-pill rounded-[22px] p-3.5 gap-3 items-start"
            >
              {selectedExplorePoi.thumbnailUrl && (
                <img
                  src={selectedExplorePoi.thumbnailUrl}
                  alt={selectedExplorePoi.title}
                  width={56}
                  height={56}
                  loading="lazy"
                  className="w-14 h-14 rounded-xl object-cover border border-white/15 shrink-0"
                />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-[14px] font-bold text-white leading-snug">
                    {selectedExplorePoi.title}
                  </h3>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={`https://earth.google.com/web/@${selectedExplorePoi.lat.toFixed(4)},${selectedExplorePoi.lon.toFixed(4)},800a,6000d,35y,0h,60t,0r`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${selectedExplorePoi.title} in Google Earth 3D`}
                      title={`Open ${selectedExplorePoi.title} in 3D Google Earth`}
                      className="w-7 h-7 rounded-full bg-white/[0.09] hover:bg-white/[0.18] flex items-center justify-center text-white/80 hover:text-white transition"
                    >
                      <Globe className="w-3.5 h-3.5" />
                    </a>
                    <a
                      href={`https://www.google.com/search?q=${encodeURIComponent(selectedExplorePoi.title)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Search ${selectedExplorePoi.title} on Google`}
                      title={`Search ${selectedExplorePoi.title} on Google`}
                      className="w-7 h-7 rounded-full bg-white/[0.09] hover:bg-white/[0.18] flex items-center justify-center text-white/80 hover:text-white transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setSelectedExplorePoi(null)}
                      aria-label="Close explore card"
                      className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-white/70 hover:text-white transition"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-white/75 leading-relaxed">
                  {selectedExplorePoi.summary}
                </p>
                {/* Reverse Discovery (Raylie-style): Scenic flights passing near this landmark */}
                {(() => {
                  const nearbyRoutes = findScenicRoutesNearLocation(
                    selectedExplorePoi.lat,
                    selectedExplorePoi.lon,
                    3
                  );
                  if (nearbyRoutes.length === 0) return null;
                  return (
                    <div className="pt-2 mt-1 border-t border-white/10 space-y-1.5">
                      <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/45">
                        Flights Passing Nearby
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {nearbyRoutes.map((r) => (
                          <button
                            key={r.label}
                            type="button"
                            onClick={() => {
                              const built = tryBuildRouteGuideFlight({
                                originQuery: r.originIata,
                                destinationQuery: r.destIata,
                              });
                              setSelectedExplorePoi(null);
                              if (built.ok) handleAddFlight(built.flight);
                            }}
                            className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-[10.5px] font-semibold text-white whitespace-nowrap transition"
                          >
                            {r.label}{' '}
                            <span className="text-white/50 font-normal">· {r.closestPassMiles} mi</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Clickable Airport Code Live NOAA METAR Weather Card */}
        <AnimatePresence>
          {selectedAirport && !isFullMobileSheet && (
            <motion.div
              key={selectedAirport.iata}
              initial={{ opacity: 0, y: isWideScreen ? -10 : 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: isWideScreen ? -8 : 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              style={isWideScreen ? undefined : { bottom: controlsBottomOffset }}
              className="flex absolute left-3 right-3 sm:max-w-[440px] sm:mx-auto lg:top-4 lg:left-4 lg:bottom-auto lg:right-auto lg:mx-0 z-20 lg:w-[370px] ios-glass-pill rounded-[24px] p-4 flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-white text-black text-xs font-bold">
                      {selectedAirport.iata}
                    </span>
                    {airportMetar && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          airportMetar.flightCategory === 'VFR'
                            ? 'bg-[#30D158]/20 text-[#86EFAC]'
                            : airportMetar.flightCategory === 'MVFR'
                            ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                            : 'bg-[#FF9F0A]/20 text-[#FDE68A]'
                        }`}
                      >
                        {airportMetar.flightCategory}
                      </span>
                    )}
                    <span className="text-[10.5px] font-mono-tabular text-white/45">
                      {airportMetar?.icao ?? ''}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-white mt-1.5 leading-snug">
                    {formatFullAirportName(selectedAirport.name)}
                  </h3>
                  <p className="text-[11.5px] text-white/65 leading-snug mt-1">
                    {getAirportNearbyHighlights(selectedAirport)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAirport(null);
                    setAirportMetar(null);
                  }}
                  aria-label="Close airport weather card"
                  className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/15 flex items-center justify-center text-white/70 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {loadingMetar ? (
                <div className="text-xs text-white/55">Fetching live NOAA aviation weather</div>
              ) : airportMetar ? (
                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-white/10">
                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-white/45">Ceiling</div>
                    <div className="text-xs font-bold text-white truncate mt-0.5">
                      {airportMetar.ceilingLabel}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-white/45">Wind</div>
                    <div className="text-xs font-bold text-white font-mono-tabular truncate mt-0.5">
                      {airportMetar.windLabel}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-white/45">Vis / Temp</div>
                    <div className="text-xs font-bold text-white font-mono-tabular truncate mt-0.5">
                      {airportMetar.visibilityMiles} mi
                      {airportMetar.tempC !== null ? ` · ${airportMetar.tempC}°C` : ''}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* 4 Most Popular Real Commercial Flights from this Airport (BTS T-100 / OAG Volume Data) */}
              {(() => {
                const iata = selectedAirport.iata;
                const dests = getTopRealRoutesForAirport(selectedAirport);
                return (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/45">
                      Popular Flights from {iata}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {dests.slice(0, 4).map((destCode) => (
                        <button
                          key={destCode}
                          type="button"
                          onClick={() => {
                            const built = tryBuildRouteGuideFlight({
                              originQuery: iata,
                              destinationQuery: destCode,
                            });
                            setSelectedAirport(null);
                            setAirportMetar(null);
                            if (built.ok) handleAddFlight(built.flight);
                          }}
                          className="py-1.5 px-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.18] border border-white/12 text-[10.5px] font-semibold font-mono-tabular text-white flex items-center justify-center transition whitespace-nowrap cursor-pointer"
                        >
                          {iata} → {destCode}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Route Stop Cycle Card (Origin -> All POIs -> Destination) */}
        <AnimatePresence>
          {activeFlight &&
            activeTab === 'detail' &&
            !isFullMobileSheet &&
            Boolean(selectedPoiId) &&
            !selectedAirport &&
            !selectedExplorePoi && (() => {
            const stopIds: string[] = Array.from(
              new Set(['__origin__', ...activeFlight.pois.map((p) => p.id), '__dest__'])
            );
            const totalStops = stopIds.length;
            const activeStopIdx = selectedPoiId ? stopIds.indexOf(selectedPoiId) : -1;
            if (activeStopIdx === -1) return null;

            const stepStop = (delta: number) => {
              manualPoiLockUntilRef.current = Date.now() + 11000;
              setIsSimulating(false);
              setFollowPlane(false);
              setHasPannedAway(false);
              // Clear 3D window camera so Google Earth 3D flyTo + 36° terrain orbit pans directly onto the site!
              setWindowViewSide(null);
              const nextIdx = (activeStopIdx + delta + totalStops) % totalStops;
              const nextId = stopIds[nextIdx];
              setSelectedPoiId(nextId);
              if (nextId === '__origin__') {
                setPlaybackProgressImmediate(0, 'snap', activeFlight.id);
              } else if (nextId === '__dest__') {
                setPlaybackProgressImmediate(100, 'snap', activeFlight.id);
              } else {
                const targetPoi = activeFlight.pois.find((p) => p.id === nextId);
                if (targetPoi) {
                  setPlaybackProgressImmediate(
                    getLeadProgressForPoi(targetPoi.progressPct),
                    'snap',
                    activeFlight.id
                  );
                }
              }
            };

            const isOrigin = selectedPoiId === '__origin__';
            const isDest = selectedPoiId === '__dest__';
            const airportStop = isOrigin ? activeFlight.origin : isDest ? activeFlight.destination : null;

            return (
              <motion.div
                key="floating-stop-card"
                initial={{ opacity: 0, y: isWideScreen ? -8 : 10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: isWideScreen ? -6 : 8, scale: 0.98 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                style={isWideScreen ? undefined : { bottom: controlsBottomOffset }}
                className="flex absolute left-3 right-3 sm:max-w-[460px] sm:mx-auto lg:top-4 lg:left-4 lg:bottom-auto lg:right-auto lg:mx-0 z-[26] lg:w-[420px] ios-glass-pill rounded-[26px] p-4 lg:p-5 flex-col gap-3"
              >
                <div className="space-y-2">
                  <div
                    className={`text-[11px] lg:text-xs font-semibold tracking-wide whitespace-nowrap ${
                      airportStop
                        ? 'text-white/75'
                        : selectedPoi?.side === 'LEFT'
                        ? 'text-[#38BDF8]'
                        : selectedPoi?.side === 'RIGHT'
                        ? 'text-[#FF9F0A]'
                        : 'text-[#30D158]'
                    }`}
                  >
                    {isOrigin
                      ? `Departure · ${activeFlight.departureLocalLabel}`
                      : isDest
                      ? `Arrival · ${activeFlight.arrivalLocalLabel}`
                      : selectedPoi
                      ? `${
                          selectedPoi.side === 'BOTH'
                            ? '↔ Both Windows'
                            : selectedPoi.side === 'LEFT'
                            ? '← Left Window'
                            : 'Right Window →'
                        } · ${formatEtaHoursMin(selectedPoi.etaMinutes)} · ${
                          estimateFlightAltitude(activeFlight, selectedPoi.progressPct).formattedFt
                        }`
                      : ''}
                  </div>

                  {/* Left-aligned < 3/9 > toggle pill opposite right-aligned action icons so nothing crowds */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-0.5 bg-white/[0.09] border border-white/10 rounded-full px-1 py-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => stepStop(-1)}
                        aria-label="Previous stop"
                        className="w-7 h-7 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-[11px] font-mono-tabular font-semibold text-white/80 px-1.5">
                        {activeStopIdx + 1}/{totalStops}
                      </span>
                      <button
                        type="button"
                        onClick={() => stepStop(1)}
                        aria-label="Next stop"
                        className="w-7 h-7 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleRecenterOnPlane}
                        aria-label="Recenter on aircraft"
                        title="Recenter on plane"
                        className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition"
                      >
                        <Plane className="w-3.5 h-3.5" />
                      </button>

                      {selectedPoi && (
                        <>
                          <a
                            href={`https://earth.google.com/web/@${selectedPoi.lat.toFixed(4)},${selectedPoi.lon.toFixed(4)},${Math.max(250, Math.round((selectedPoi.elevationFt || 800) * 0.3048))}a,${
                              selectedPoi.category === 'Skyline' || selectedPoi.category === 'Monument'
                                ? 2400
                                : selectedPoi.category === 'Mountain' || selectedPoi.category === 'Volcano' || selectedPoi.category === 'Glacier'
                                ? 6200
                                : 4000
                            }d,35y,0h,58t,0r`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${selectedPoi.name} in Google Earth 3D`}
                            title="Open zoomed in 3D Google Earth"
                            className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition"
                          >
                            <Globe className="w-3.5 h-3.5" />
                          </a>
                          <a
                            href={getPoiGoogleSearchUrl(selectedPoi)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Search ${selectedPoi.name} on Google`}
                            title="Search landmark on Google"
                            className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setShareModalState({
                            flight: activeFlight,
                            poi: selectedPoi ?? null,
                          })
                        }
                        aria-label="Share scenic sight card"
                        title="Share screenshot card"
                        className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          // Lock auto-POI popups for 12s & mark this POI dismissed so playback doesn't re-open it!
                          manualPoiLockUntilRef.current = Date.now() + 12000;
                          if (selectedPoiId) {
                            triggeredPoisRef.current.add(`${activeFlight.id}:${selectedPoiId}`);
                          }
                          setSelectedPoiId(null);
                          if (windowViewSide === 'LEFT' || windowViewSide === 'RIGHT') {
                            setWindowViewSide('CHASE');
                          }
                        }}
                        aria-label="Close stop card"
                        className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {airportStop ? (
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="px-2.5 py-0.5 rounded-full bg-white text-black text-xs font-bold shrink-0">
                        {airportStop.iata}
                      </span>
                      <h3 className="text-[15.5px] lg:text-[16.5px] font-bold text-white tracking-tight leading-snug">
                        {formatFullAirportName(airportStop.name)}
                      </h3>
                    </div>
                  ) : (
                    selectedPoi && (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PoiCategoryIcon
                          category={selectedPoi.category}
                          name={selectedPoi.name}
                          badge
                        />
                        <h3 className="text-[16px] lg:text-[17px] font-bold text-white tracking-tight leading-snug">
                          {simplifyLandmarkName(selectedPoi.name)}
                        </h3>
                      </div>
                    )
                  )}
                </div>

                {airportStop ? (
                  <div className="pt-0.5 space-y-2.5">
                    <p className="text-xs lg:text-[13px] text-white/80 leading-relaxed">
                      {isOrigin
                        ? `Departing ${airportStop.city} (${airportStop.iata}) — tap › to step through every landmark along your flight corridor to ${activeFlight.destination.city}. `
                        : activeFlight.origin.iata === 'NP' && isDest
                        ? `Arriving in Chicago (${airportStop.iata}) — first stop of many! Passing the snowy North Shore and Winnetka’s Home Alone house before lifting off to the next city. `
                        : `Arriving in ${airportStop.city} (${airportStop.iata}) after ${activeFlight.distanceMiles.toLocaleString()} miles — tap ‹ to revisit final approach landmarks. `}
                      <span className="text-white/65">{getAirportNearbyHighlights(airportStop)}</span>
                    </p>
                    {airportStop.iata !== 'NP' && (() => {
                      const popularOut = getTopRealRoutesForAirport(airportStop);
                      return (
                        <div className="pt-2 border-t border-white/10 space-y-1.5">
                          <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/45">
                            Popular Flights from {airportStop.iata}
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {popularOut.slice(0, 4).map((destCode) => (
                              <button
                                key={destCode}
                                type="button"
                                onClick={() => {
                                  const built = tryBuildRouteGuideFlight({
                                    originQuery: airportStop.iata,
                                    destinationQuery: destCode,
                                  });
                                  if (built.ok) handleAddFlight(built.flight);
                                }}
                                className="py-1.5 px-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.18] border border-white/12 text-[10.5px] font-semibold font-mono-tabular text-white flex items-center justify-center transition whitespace-nowrap cursor-pointer"
                              >
                                {airportStop.iata} → {destCode}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  selectedPoi && (
                    <div className="flex items-start gap-3.5 pt-0.5">
                      <PoiThumbnail
                        src={getPoiThumbnailUrl(selectedPoi)}
                        alt={selectedPoi.name}
                        wikiTitle={selectedPoi.wikiTitle}
                        category={selectedPoi.category}
                        onExpand={(resolvedUrl) =>
                          setExpandedPhoto({
                            url: resolvedUrl,
                            title: selectedPoi.name,
                            subtitle: `${
                              selectedPoi.side === 'BOTH'
                                ? 'Both Windows'
                                : `${selectedPoi.side === 'LEFT' ? 'Left' : 'Right'} Window`
                            } · ${formatEtaHoursMin(selectedPoi.etaMinutes)} · ${
                              estimateFlightAltitude(activeFlight, selectedPoi.progressPct).formattedFt
                            }`,
                            tip: selectedPoi.photographyTip,
                          })
                        }
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-xs lg:text-[13px] text-white/85 leading-relaxed">
                          {selectedPoi.summary}
                        </p>
                        <p className="text-[11.5px] text-white/55 leading-snug">
                          {selectedPoi.photographyTip}
                        </p>
                      </div>
                    </div>
                  )
                )}
              </motion.div>
            );
          })()}
        </AnimatePresence>
      </main>

      {/* Click-to-Expand Full-Screen Photo Lightbox */}
      <AnimatePresence>
        {expandedPhoto && (
          <motion.div
            key="photo-lightbox"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setExpandedPhoto(null)}
            className="fixed inset-0 z-[70] bg-black/68 backdrop-blur-md flex items-center justify-center p-4 sm:p-8"
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-2xl w-full rounded-3xl overflow-hidden bg-[#12141A]/82 backdrop-blur-2xl border border-white/18 shadow-2xl"
            >
              <button
                type="button"
                onClick={() => setExpandedPhoto(null)}
                aria-label="Close expanded photo"
                className="absolute top-3 right-3 z-10 w-10 h-10 rounded-full bg-black/65 hover:bg-black/85 border border-white/20 flex items-center justify-center text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
              <img
                src={expandedPhoto.url}
                alt={expandedPhoto.title}
                decoding="async"
                className="w-full max-h-[65dvh] object-cover bg-black"
              />
              <div className="p-4 sm:p-5 space-y-1">
                <div className="text-xs font-semibold text-[#38BDF8]">
                  {expandedPhoto.subtitle}
                </div>
                <h3 className="text-lg font-bold text-white">{expandedPhoto.title}</h3>
                {expandedPhoto.tip && (
                  <p className="text-xs text-white/70 leading-relaxed pt-1">
                    {expandedPhoto.tip}
                  </p>
                )}
                {expandedPhotoAttr && (
                  <div className="pt-2 border-t border-white/10 text-[10.5px] text-white/45 flex items-center justify-between gap-2">
                    <span className="truncate">{expandedPhotoAttr.label}</span>
                    {expandedPhotoAttr.sourceUrl && (
                      <a
                        href={expandedPhotoAttr.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-white/60 hover:text-white underline underline-offset-2 shrink-0"
                      >
                        Source
                      </a>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Seat Picker Modal */}
      <AnimatePresence>
        {seatPickerFlight && (
          <Suspense fallback={null}>
            <SeatPickerModal
              flight={seatPickerFlight}
              initialFocusSync={seatPickerFocusSync}
              onConfirmSeat={handleConfirmSeat}
              onClose={() => {
                setSeatPickerFocusSync(false);
                setSeatPickerFlightId(null);
              }}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {/* Real App (@realapp)-Style Screenshot Share Sheet */}
      {shareModalState && (
        <Suspense fallback={null}>
          <RealShareModal
            flight={shareModalState.flight}
            spotlightPoi={shareModalState.poi}
            onClose={() => setShareModalState(null)}
          />
        </Suspense>
      )}

      {/* Window Seat for Agents Modal */}
      {showAgentsModal && (
        <AgentsModal onClose={() => setShowAgentsModal(false)} />
      )}

      {/* Replayable Onboarding Welcome Modal */}
      {showOnboarding && (
        <OnboardingExperience
          mode="modal"
          onExploreRoute={() => {
            setShowOnboarding(false);
            openSearch();
          }}
          onAddToAgent={() => {
            setShowOnboarding(false);
            setShowAgentsModal(true);
          }}
          onSelectSampleRoute={(origin, dest) => {
            setShowOnboarding(false);
            const sample = tryBuildRouteGuideFlight({
              originQuery: origin,
              destinationQuery: dest,
            });
            if (sample.ok) handleAddFlight(sample.flight);
          }}
          onSignInWithGoogle={async () => {
            const tok = await handleConnectGmail();
            if (tok) {
              setShowOnboarding(false);
              setActiveTab('search');
              setDockDetent('half');
            }
          }}
          onGoHome={() => handleGoHome('overview')}
          isConnectingGoogle={isConnectingGmail}
          onClose={() => setShowOnboarding(false)}
        />
      )}
    </div>
  );
}
