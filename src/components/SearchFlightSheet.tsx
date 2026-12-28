import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  X,
  Search,
  Loader2,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Mail,
  Plus,
  LogOut,
  CheckCircle2,
  MapPin,
  Sun,
  Moon,
  Sunset,
  Camera,
  Dices,
  Upload,
  Sparkles,
  Plane,
  ChevronDown,
} from 'lucide-react';
import type { AirportInfo, FlightRecord } from '../types/flight';
import {
  findAirport,
  formatCompactAirportName,
  getGlobalAirportCount,
  hydrateGlobalAirports,
  normalizeCountryCode,
  searchAirports,
  subscribeAirportsHydrated,
} from '../data/airports';
import { getAirlineByIcao } from '../data/airlines';
import { resolveAircraftFromIcao } from '../data/aircraftFamilies';
import { DarkDatePicker } from './DarkDatePicker';
import { FEELING_LUCKY_ROUTES, REAL_POPULAR_SCENIC_ROUTES } from '../data/realPopularRoutes';
import { formatLocalDateISO } from '../utils/flightTime';
import { loadGlobalAirports } from '../utils/geoDataLoader';
import { tryBuildRouteGuideFlight } from '../utils/routePlanner';
import {
  getRatingBadgeStyle,
  optimizeFlightOverviewLive,
  scoreFlightUnified,
} from '../utils/liveRouteIntelligence';
import {
  searchLiveAirborneFlights,
  subscribeGlobalLiveAirliners,
  type AuroraForecast,
  type NearbyAircraft,
} from '../utils/liveTelemetry';
import {
  buildOfflineFallbackWeather,
  computeRouteSunGlare,
  getGroundViewConfidence,
} from '../utils/visibility';
import type { DockDetent } from './FlightDetailSheet';
import { scanGmailForFlights, type ExtractedGmailFlight } from '../utils/gmailScanner';
import {
  parseCalendarIcs,
  parseFlightyCsv,
  parsePastedFlightText,
  scanBoardingPassImage,
  type ParsedFlightImport,
} from '../utils/flightImport';
import {
  resolveFlightNumber,
  resolveFlightsForAirportPair,
  suggestDateForUsualTime,
  type FlightNumberLookupResult,
  type ResolvedFlightRouteCandidate,
  type RoutePairFlightOption,
} from '../utils/flightNumberResolver';

interface SearchFlightSheetProps {
  dockDetent: DockDetent;
  isOffline: boolean;
  auroraForecast?: AuroraForecast | null;
  initialFlightQuery?: string | null;
  onConsumeInitialFlightQuery?: () => void;
  gmailUser: User | null;
  gmailToken: string | null;
  isConnectingGmail: boolean;
  gmailAuthError: string | null;
  onConnectGmail: () => Promise<string | null>;
  onDisconnectGmail: () => Promise<void>;
  onGmailTokenExpired: () => void;
  onAddFlight: (flight: FlightRecord) => void;
  onAddFlights?: (flights: FlightRecord[]) => void;
  onSelectLivePlane?: (plane: NearbyAircraft) => void;
  onExpandToHalf: () => void;
  onClose: () => void;
}

const POPULAR_ROUTES = REAL_POPULAR_SCENIC_ROUTES;

const FLIGHT_NUMBER_INPUT_RE = /^(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,3}\s?\d{1,4}$/;

/** Default departure time to current local clock (rounded to 15m) instead of hardcoded 12:30 noon! */
function getCurrentRoundedTimeHHMM(): string {
  const now = new Date();
  const roundedMin = Math.floor(now.getMinutes() / 15) * 15;
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(roundedMin).padStart(2, '0');
  return `${h}:${m}`;
}

function format24hTo12h(hhmm?: string): string {
  if (!hhmm) return '';
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const h24 = Number(m[1]) % 24;
  const mins = m[2];
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mins} ${suffix}`;
}

export const SearchFlightSheet: React.FC<SearchFlightSheetProps> = ({
  dockDetent,
  isOffline,
  auroraForecast = null,
  initialFlightQuery = null,
  onConsumeInitialFlightQuery,
  gmailUser,
  gmailToken,
  isConnectingGmail,
  gmailAuthError,
  onConnectGmail,
  onDisconnectGmail,
  onGmailTokenExpired,
  onAddFlight,
  onAddFlights,
  onSelectLivePlane,
  onExpandToHalf,
  onClose,
}) => {
  const [originQuery, setOriginQuery] = useState('');
  const [destinationQuery, setDestinationQuery] = useState('');
  const [universalQuery, setUniversalQuery] = useState('');
  const [showUniversalAc, setShowUniversalAc] = useState(false);
  const [showOriginAc, setShowOriginAc] = useState(false);
  const [showDestAc, setShowDestAc] = useState(false);
  const [originActiveIdx, setOriginActiveIdx] = useState(0);
  const [destActiveIdx, setDestActiveIdx] = useState(0);

  const [flightNumber, setFlightNumber] = useState('');
  const [observedAircraft, setObservedAircraft] = useState<{
    aircraftCode?: string;
    aircraftType?: string;
  }>({});
  const [seatCode, setSeatCode] = useState('');
  const [departureDate, setDepartureDate] = useState<string>(() => formatLocalDateISO());
  const [userPickedExplicitDate, setUserPickedExplicitDate] = useState<boolean>(false);
  const [departureTime, setDepartureTime] = useState<string>(() => getCurrentRoundedTimeHHMM());
  const [showImportsDrawer, setShowImportsDrawer] = useState<boolean>(false);

  const universalInputRef = useRef<HTMLInputElement | null>(null);
  const originInputRef = useRef<HTMLInputElement | null>(null);
  const destInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialFlightQuery && initialFlightQuery.trim()) {
      setUniversalQuery(initialFlightQuery.trim());
      setShowUniversalAc(true);
      setErrorMsg(null);
      onConsumeInitialFlightQuery?.();
    }
  }, [initialFlightQuery, onConsumeInitialFlightQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      universalInputRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, []);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [flightLookupResult, setFlightLookupResult] =
    useState<FlightNumberLookupResult | null>(null);
  const [loadingFlightLookup, setLoadingFlightLookup] = useState(false);

  // Day-of flights for FROM -> TO airport pair
  const [routePairFlights, setRoutePairFlights] = useState<RoutePairFlightOption[]>([]);
  const [loadingRoutePairFlights, setLoadingRoutePairFlights] = useState<boolean>(false);

  // Live airborne snapshot revision so typing "DL" updates immediately as global feed arrives
  const [liveFeedRev, setLiveFeedRev] = useState(0);
  useEffect(() => {
    return subscribeGlobalLiveAirliners(() => setLiveFeedRev((n) => n + 1));
  }, []);

  const [scanningBoardingPass, setScanningBoardingPass] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const boardingPassInputRef = useRef<HTMLInputElement | null>(null);
  const fileImportInputRef = useRef<HTMLInputElement | null>(null);

  const [scanningGmail, setScanningGmail] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [gmailResults, setGmailResults] = useState<ExtractedGmailFlight[] | null>(null);
  const [scannedCount, setScannedCount] = useState<number>(0);
  const [importingGmailId, setImportingGmailId] = useState<string | null>(null);

  const [airportsRev, setAirportsRev] = useState<number>(() => getGlobalAirportCount());
  useEffect(() => {
    const unsub = subscribeAirportsHydrated(() => setAirportsRev(getGlobalAirportCount()));
    if (getGlobalAirportCount() < 100) {
      loadGlobalAirports()
        .then((airportMap) => hydrateGlobalAirports(Array.from(airportMap.values())))
        .catch(() => undefined);
    }
    return unsub;
  }, []);

  const originSuggestions = useMemo(() => searchAirports(originQuery, 8), [originQuery, airportsRev]);
  const destSuggestions = useMemo(() => searchAirports(destinationQuery, 8), [destinationQuery, airportsRev]);

  useEffect(() => {
    setOriginActiveIdx(0);
  }, [originQuery, showOriginAc]);

  useEffect(() => {
    setDestActiveIdx(0);
  }, [destinationQuery, showDestAc]);

  // Live airborne prefix matches (e.g. typing "DL", "DL 5780", "RPA5780", "UA")
  const liveAirborneMatches = useMemo(() => {
    const q = universalQuery.trim();
    if (q.length < 2 || isOffline) return [];
    return searchLiveAirborneFlights(q, 5);
  }, [universalQuery, isOffline, liveFeedRev]);

  // Universal smart parser: supports pasted confirmation emails/texts, IATA BCBP, "JFK LAX", "DL 5780", or cities/airports
  const universalResults = useMemo(() => {
    const raw = universalQuery.trim();
    if (!raw) {
      return {
        pastedFlight: null as ParsedFlightImport | null,
        parsedRoute: null as { origin: AirportInfo; dest: AirportInfo } | null,
        airports: [] as AirportInfo[],
        looksLikeFlightNumber: false,
      };
    }

    const looksLikeFlightNumber = FLIGHT_NUMBER_INPUT_RE.test(raw);

    const parsedPaste = parsePastedFlightText(raw);
    const isRichPaste = Boolean(
      parsedPaste &&
        (parsedPaste.flightNumber ||
          parsedPaste.seatCode ||
          parsedPaste.departureDate ||
          parsedPaste.departureTime ||
          raw.length > 14 ||
          raw.includes('\n'))
    );
    const pastedFlight = isRichPaste ? parsedPaste : null;

    let parsedRoute: { origin: AirportInfo; dest: AirportInfo } | null = null;
    const toSplit = raw.split(/\s*(?:->|→|-|to)\s*/i).filter(Boolean);
    const spaceTokens = raw.split(/\s+/).filter(Boolean);
    if (toSplit.length === 2) {
      const o = findAirport(toSplit[0]);
      const d = findAirport(toSplit[1]);
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    } else if (spaceTokens.length === 2 && !looksLikeFlightNumber) {
      const o = findAirport(spaceTokens[0]);
      const d = findAirport(spaceTokens[1]);
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    } else if (/^[a-zA-Z]{6}$/.test(raw)) {
      const o = findAirport(raw.slice(0, 3));
      const d = findAirport(raw.slice(3, 6));
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    }

    const matchedAirports =
      parsedRoute || pastedFlight || looksLikeFlightNumber ? [] : searchAirports(raw, 6);

    return { pastedFlight, parsedRoute, airports: matchedAirports, looksLikeFlightNumber };
  }, [universalQuery, airportsRev]);

  // Unified live-first flight-number resolver (Live ADS-B -> adsb.lol -> DOT -> VRS -> adsbdb fallback)
  useEffect(() => {
    const raw = universalQuery.trim();
    if (!FLIGHT_NUMBER_INPUT_RE.test(raw)) {
      setFlightLookupResult(null);
      setLoadingFlightLookup(false);
      return;
    }

    let cancelled = false;
    setLoadingFlightLookup(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await resolveFlightNumber(raw, { isOffline });
        if (!cancelled) {
          setFlightLookupResult(res);
        }
      } catch {
        if (!cancelled) {
          setFlightLookupResult({
            status: 'source-error',
            query: raw,
            parsed: null,
            candidates: [],
            message: 'Flight route sources did not respond.',
            nextStep: 'Pick your From and To airports below to open your route right away.',
            sourcesAttempted: [],
            sourcesFailed: [],
          });
        }
      } finally {
        if (!cancelled) setLoadingFlightLookup(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [universalQuery, isOffline, airportsRev]);

  const resolvedOriginAirport = useMemo(() => findAirport(originQuery), [originQuery, airportsRev]);
  const resolvedDestAirport = useMemo(() => findAirport(destinationQuery), [destinationQuery, airportsRev]);

  // Day-of Airport Pair Flight Lookup (`FROM: LGA` -> `TO: MKE` lists DL 5780 & today's real flights!)
  useEffect(() => {
    if (
      !resolvedOriginAirport ||
      !resolvedDestAirport ||
      resolvedOriginAirport.iata === resolvedDestAirport.iata ||
      isOffline
    ) {
      setRoutePairFlights([]);
      setLoadingRoutePairFlights(false);
      return;
    }

    let cancelled = false;
    setLoadingRoutePairFlights(true);
    resolveFlightsForAirportPair(resolvedOriginAirport.iata, resolvedDestAirport.iata, { isOffline })
      .then((list) => {
        if (!cancelled) {
          setRoutePairFlights(list);
          setLoadingRoutePairFlights(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRoutePairFlights([]);
          setLoadingRoutePairFlights(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedOriginAirport?.iata, resolvedDestAirport?.iata, isOffline, liveFeedRev]);

  // Critical fix: NEVER drop `flightNumber` or `observedAircraft` when building the instant preview!
  const baseInstantPreview = useMemo(() => {
    const o = resolvedOriginAirport;
    const d = resolvedDestAirport;
    if (!o || !d || o.iata === d.iata) return null;
    const cleanFn = flightNumber.trim();
    const built = tryBuildRouteGuideFlight({
      flightNumber: cleanFn || undefined,
      originQuery: o.iata,
      destinationQuery: d.iata,
      departureDate: departureDate || undefined,
      departureTime,
      seatCode: seatCode.trim().toUpperCase() || undefined,
      aircraftCode: observedAircraft.aircraftCode,
      aircraftType: observedAircraft.aircraftType,
      isRoutePreview: !cleanFn,
    });
    if (!built.ok) return null;
    const rawFlight = built.flight;
    const weather = buildOfflineFallbackWeather(rawFlight);
    const unifiedOverview = optimizeFlightOverviewLive(rawFlight, rawFlight.pois, weather, null);
    const previewFlight: FlightRecord = { ...rawFlight, aiOverview: unifiedOverview };
    const glare = computeRouteSunGlare(previewFlight);
    const groundView = getGroundViewConfidence(weather.midpoint.cloudCoverPct);
    return {
      key: `${cleanFn}-${o.iata}-${d.iata}-${departureDate}-${departureTime}`,
      flight: previewFlight,
      weather,
      glare,
      groundView,
    };
  }, [
    resolvedOriginAirport,
    resolvedDestAirport,
    flightNumber,
    observedAircraft.aircraftCode,
    observedAircraft.aircraftType,
    seatCode,
    departureDate,
    departureTime,
  ]);

  const [enrichedPreview, setEnrichedPreview] = useState<{
    key: string;
    flight: FlightRecord;
  } | null>(null);
  const [isScoringPreview, setIsScoringPreview] = useState<boolean>(false);
  const [previewFlashNonce, setPreviewFlashNonce] = useState<number>(0);

  useEffect(() => {
    if (!baseInstantPreview) {
      setEnrichedPreview(null);
      setIsScoringPreview(false);
      return;
    }
    let cancelled = false;
    const snap = baseInstantPreview;
    setIsScoringPreview(true);
    const pulseCapTimer = window.setTimeout(() => {
      if (!cancelled) setIsScoringPreview(false);
    }, 1200);

    scoreFlightUnified(snap.flight, isOffline, auroraForecast)
      .then((scored) => {
        if (cancelled) return;
        setEnrichedPreview({
          key: snap.key,
          flight: {
            ...snap.flight,
            pois: scored.pois,
            aiOverview: scored.aiOverview,
          },
        });
        window.clearTimeout(pulseCapTimer);
        setIsScoringPreview(false);
        setPreviewFlashNonce((n) => n + 1);
      })
      .catch(() => {
        if (!cancelled) {
          window.clearTimeout(pulseCapTimer);
          setEnrichedPreview(null);
          setIsScoringPreview(false);
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(pulseCapTimer);
    };
  }, [baseInstantPreview, isOffline, auroraForecast]);

  const instantPreview = useMemo(() => {
    if (!baseInstantPreview) return null;
    const flight =
      enrichedPreview && enrichedPreview.key === baseInstantPreview.key
        ? enrichedPreview.flight
        : baseInstantPreview.flight;
    return {
      flight,
      glare: baseInstantPreview.glare,
      groundView: baseInstantPreview.groundView,
      bestSide: flight.aiOverview.recommendedSide,
    };
  }, [baseInstantPreview, enrichedPreview]);

  const handleSelectAirport = (field: 'origin' | 'destination', airport: AirportInfo) => {
    const formatted = `${airport.iata} · ${airport.city}`;
    if (field === 'origin') {
      setOriginQuery(formatted);
      setShowOriginAc(false);
      // Auto-focus TO input if empty for seamless 2-tap airport picking
      if (!destinationQuery.trim()) {
        window.setTimeout(() => destInputRef.current?.focus(), 40);
      }
    } else {
      setDestinationQuery(formatted);
      setShowDestAc(false);
    }
    setErrorMsg(null);
  };

  const handleSwapAirports = () => {
    const prevOrigin = originQuery;
    setOriginQuery(destinationQuery);
    setDestinationQuery(prevOrigin);
    setErrorMsg(null);
  };

  const createFlightFromParams = (params: {
    flightNumber?: string;
    airlineName?: string;
    howWeKnow?: string;
    initialStatus?: FlightRecord['status'];
    originQuery: string;
    destinationQuery: string;
    departureDate?: string;
    departureTime?: string;
    seatCode?: string;
    bookingCode?: string;
    aircraftCode?: string;
    aircraftType?: string;
    isRoutePreview?: boolean;
  }) => {
    const built = tryBuildRouteGuideFlight(params);
    if (!built.ok) {
      throw new Error(built.error);
    }
    const rawFlight = built.flight;
    const weather = buildOfflineFallbackWeather(rawFlight);
    const flight: FlightRecord = {
      ...rawFlight,
      aiOverview: optimizeFlightOverviewLive(rawFlight, rawFlight.pois, weather, auroraForecast),
    };
    onAddFlight(flight);
  };

  /**
   * 1-TAP OPEN: Tapping a resolved flight candidate (`DL 5780 · LGA -> MKE`) immediately opens
   * the synced flight on the map in `Half` view — NEVER forces a 2nd form submit!
   */
  const handleOpenResolvedCandidateImmediate = (cand: ResolvedFlightRouteCandidate) => {
    setErrorMsg(null);
    const depTime = cand.usualDepartureLocal || departureTime;
    const targetDate = userPickedExplicitDate
      ? departureDate
      : suggestDateForUsualTime(
          cand.usualDepartureLocal,
          cand.origin.timezone,
          new Date(),
          Boolean(cand.isLiveNow)
        );
    setUniversalQuery('');
    setShowUniversalAc(false);
    try {
      createFlightFromParams({
        flightNumber: cand.flightNumber,
        airlineName: cand.airlineName,
        howWeKnow: cand.howWeKnow,
        initialStatus: cand.isLiveNow ? 'In Flight' : undefined,
        originQuery: cand.origin.iata,
        destinationQuery: cand.destination.iata,
        departureDate: targetDate,
        departureTime: depTime,
        seatCode: seatCode.trim().toUpperCase() || undefined,
        aircraftCode: cand.aircraftCode,
        aircraftType: cand.aircraftType,
        isRoutePreview: false,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open flight.');
    }
  };

  /**
   * 1-TAP OPEN from Day-Of Airport Pair flight row (`FROM: LGA` -> `TO: MKE` -> `DL 5780`)
   */
  const handleOpenRoutePairFlight = (opt: RoutePairFlightOption) => {
    setErrorMsg(null);
    const originTz = resolvedOriginAirport?.timezone || 'America/New_York';
    const depTime = opt.usualDepLocal || departureTime;
    const targetDate = userPickedExplicitDate
      ? departureDate
      : suggestDateForUsualTime(opt.usualDepLocal, originTz, new Date(), Boolean(opt.isLiveNow));
    try {
      createFlightFromParams({
        flightNumber: opt.flightNumber,
        airlineName: opt.airlineName,
        howWeKnow: opt.howWeKnow,
        initialStatus: opt.isLiveNow ? 'In Flight' : undefined,
        originQuery: opt.originIata,
        destinationQuery: opt.destinationIata,
        departureDate: targetDate,
        departureTime: depTime,
        seatCode: seatCode.trim().toUpperCase() || undefined,
        aircraftCode: opt.aircraftCode,
        aircraftType: opt.aircraftType,
        isRoutePreview: false,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open flight.');
    }
  };

  const handleImportParsedFlight = (parsed: ParsedFlightImport) => {
    setErrorMsg(null);
    try {
      createFlightFromParams({
        flightNumber: parsed.flightNumber,
        originQuery: parsed.origin.iata,
        destinationQuery: parsed.destination.iata,
        departureDate: parsed.departureDate || departureDate,
        departureTime: parsed.departureTime || departureTime,
        seatCode: parsed.seatCode,
        bookingCode: parsed.bookingCode,
      });
      setUniversalQuery('');
      setShowUniversalAc(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import parsed flight.');
    }
  };

  const handleBoardingPassFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanningBoardingPass(true);
    setImportFeedback(null);
    try {
      const { flight: parsed, error } = await scanBoardingPassImage(file);
      if (!parsed) {
        setImportFeedback({
          type: 'error',
          text:
            error ||
            'No barcode detected. Try a closer boarding pass screenshot, or paste your confirmation text into the search box above.',
        });
        return;
      }
      createFlightFromParams({
        flightNumber: parsed.flightNumber,
        originQuery: parsed.origin.iata,
        destinationQuery: parsed.destination.iata,
        departureDate: parsed.departureDate,
        departureTime: parsed.departureTime,
        seatCode: parsed.seatCode,
        bookingCode: parsed.bookingCode,
      });
      setImportFeedback({
        type: 'success',
        text: `Scanned ${parsed.flightNumber || `${parsed.origin.iata} → ${parsed.destination.iata}`}${
          parsed.seatCode ? ` · Seat ${parsed.seatCode}` : ''
        }`,
      });
    } catch (err: unknown) {
      setImportFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not scan boarding pass image.',
      });
    } finally {
      setScanningBoardingPass(false);
    }
  };

  const handleCsvOrIcsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingFile(true);
    setImportFeedback(null);
    try {
      const text = await file.text();
      const isIcs =
        file.name.toLowerCase().endsWith('.ics') || text.includes('BEGIN:VCALENDAR');
      const parsedList = isIcs ? parseCalendarIcs(text) : parseFlightyCsv(text);
      if (parsedList.length === 0) {
        setImportFeedback({
          type: 'error',
          text: isIcs
            ? 'No flight events with airport codes found in that .ics calendar file.'
            : 'No flights found in that CSV. Export directly from Flighty or include From/To airport columns.',
        });
        return;
      }
      const builtFlights: FlightRecord[] = [];
      for (const item of parsedList.slice(0, 60)) {
        const res = tryBuildRouteGuideFlight({
          flightNumber: item.flightNumber,
          originQuery: item.origin.iata,
          destinationQuery: item.destination.iata,
          departureDate: item.departureDate,
          departureTime: item.departureTime,
          seatCode: item.seatCode,
          bookingCode: item.bookingCode,
        });
        if (res.ok) builtFlights.push(res.flight);
      }
      if (builtFlights.length === 0) {
        setImportFeedback({
          type: 'error',
          text: 'Could not match valid airport pairs in that file.',
        });
        return;
      }
      if (onAddFlights) {
        onAddFlights(builtFlights);
      } else if (builtFlights[0]) {
        onAddFlight(builtFlights[0]);
      }
      setImportFeedback({
        type: 'success',
        text: `Imported ${builtFlights.length} flight${builtFlights.length === 1 ? '' : 's'} from ${
          isIcs ? 'Calendar (.ics)' : 'Flighty CSV'
        }.`,
      });
    } catch (err: unknown) {
      setImportFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not read that CSV or calendar file.',
      });
    } finally {
      setImportingFile(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    // If user typed a flight number directly into the top search box and hit Enter, open top candidate!
    if (
      flightLookupResult &&
      flightLookupResult.candidates.length > 0 &&
      FLIGHT_NUMBER_INPUT_RE.test(universalQuery.trim())
    ) {
      handleOpenResolvedCandidateImmediate(flightLookupResult.candidates[0]);
      return;
    }

    const hasAirports = Boolean(originQuery.trim() && destinationQuery.trim());
    const hasFlightNo = Boolean(flightNumber.trim());

    if (!hasAirports) {
      if (hasFlightNo) {
        setErrorMsg(`Pick your From and To airports below for ${flightNumber.trim().toUpperCase()}.`);
      } else {
        setErrorMsg('Enter a flight number above or choose both a From and To airport.');
      }
      return;
    }

    setLoading(true);
    try {
      if (
        !seatCode.trim() &&
        enrichedPreview &&
        baseInstantPreview &&
        enrichedPreview.key === baseInstantPreview.key
      ) {
        onAddFlight({
          ...enrichedPreview.flight,
          id: `${hasFlightNo ? 'route' : 'preview'}-${Date.now()}`,
        });
      } else {
        createFlightFromParams({
          flightNumber: hasFlightNo ? flightNumber : undefined,
          originQuery,
          destinationQuery,
          departureDate,
          departureTime,
          seatCode: seatCode.trim().toUpperCase() || undefined,
          aircraftCode: observedAircraft.aircraftCode,
          aircraftType: observedAircraft.aircraftType,
          isRoutePreview: !hasFlightNo,
        });
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to build route guide.');
    } finally {
      setLoading(false);
    }
  };

  const handleScanGmail = async () => {
    setGmailError(null);
    let token = gmailToken;
    if (!token) {
      token = await onConnectGmail();
      if (!token) return;
    }

    onExpandToHalf();
    setScanningGmail(true);
    try {
      const { flights: found, scannedMessagesCount } = await scanGmailForFlights(token);
      setGmailResults(found);
      setScannedCount(scannedMessagesCount);
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        onGmailTokenExpired();
        setGmailError('Google session expired. Sign in again to scan Gmail.');
      } else {
        setGmailError(err instanceof Error ? err.message : 'Could not scan Gmail inbox.');
      }
    } finally {
      setScanningGmail(false);
    }
  };

  const handleImportGmailFlight = async (item: ExtractedGmailFlight) => {
    setGmailError(null);
    setImportingGmailId(item.id);
    try {
      createFlightFromParams({
        flightNumber: item.flightNumber,
        originQuery: item.originQuery,
        destinationQuery: item.destinationQuery,
        departureDate: item.departureDate || departureDate,
        seatCode: item.seatCode,
        bookingCode: item.bookingCode,
      });
    } catch (err: unknown) {
      setGmailError(err instanceof Error ? err.message : 'Could not add flight from Gmail.');
    } finally {
      setImportingGmailId(null);
    }
  };

  // DOCK STATE 1: Smallest Pill (~74px)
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
          <div className="w-10 h-10 rounded-full bg-white/[0.12] flex items-center justify-center text-white shrink-0">
            <Search className="w-[18px] h-[18px]" />
          </div>
          <div className="min-w-0">
            <div className="text-[16px] font-bold text-white tracking-tight leading-tight truncate">
              Find Flight
            </div>
            <div className="text-[12px] font-medium text-white/55 truncate mt-0.5">
              Flight #, live plane, or From → To
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close search"
          className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const hasDropdownContent = Boolean(
    universalResults.pastedFlight ||
      liveAirborneMatches.length > 0 ||
      loadingFlightLookup ||
      flightLookupResult ||
      universalResults.parsedRoute ||
      universalResults.airports.length > 0 ||
      universalResults.looksLikeFlightNumber
  );

  // DOCK STATES 2 & 3: Half & Full
  return (
    <div className="flex flex-col h-full bg-transparent overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 pt-2 lg:pt-4 pb-3 border-b border-white/[0.08]">
        <div className="min-w-0">
          <h1 className="text-[20px] font-bold tracking-tight text-white leading-tight truncate">
            Find Your Flight
          </h1>
          <p className="text-[12px] text-white/55 mt-0.5 truncate">
            1 tap opens live flight or route window preview
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sheet-scroll p-4 pb-6 space-y-3.5">
        <form
          onSubmit={handleSubmit}
          className="ios-glass-card rounded-[22px] p-3.5 sm:p-4 space-y-3.5 min-w-0 max-w-full overflow-visible"
        >
          {/* 1. Quick Date Chips Right Up Front (`Today` · `Tomorrow` · `Yesterday` · Calendar) */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { label: 'Today', offsetDays: 0 },
                { label: 'Tomorrow', offsetDays: 1 },
                { label: 'Yesterday', offsetDays: -1 },
              ] as const
            ).map((preset) => {
              const d = new Date();
              d.setDate(d.getDate() + preset.offsetDays);
              const iso = formatLocalDateISO(d);
              const active = departureDate === iso;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setDepartureDate(iso);
                    setUserPickedExplicitDate(true);
                  }}
                  className={`h-8 px-3 rounded-full border text-[11.5px] font-semibold transition whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white text-black border-white shadow-sm'
                      : 'bg-white/[0.06] text-white/70 border-white/10 hover:text-white hover:bg-white/[0.12]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            <div className="ml-auto shrink-0">
              <DarkDatePicker
                value={departureDate}
                onChange={(nextIso) => {
                  setDepartureDate(nextIso);
                  setUserPickedExplicitDate(true);
                }}
                ariaLabel="Pick flight date"
              />
            </div>
          </div>

          {/* 2. Universal 1-Tap Flight #, Live Plane, Route Pair, or Ticket Paste Search */}
          <div className="relative min-w-0">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-white/50 absolute left-3.5 pointer-events-none" />
              <input
                ref={universalInputRef}
                type="text"
                value={universalQuery}
                onFocus={() => setShowUniversalAc(true)}
                onBlur={() => window.setTimeout(() => setShowUniversalAc(false), 200)}
                onChange={(e) => {
                  setUniversalQuery(e.target.value);
                  setShowUniversalAc(true);
                  setErrorMsg(null);
                }}
                placeholder="Flight # (DL 5780), route (LGA MKE), or airline"
                autoComplete="off"
                className="block w-full min-w-0 box-border min-h-[46px] pl-10 pr-10 rounded-xl bg-white/[0.08] border border-white/16 text-[16px] sm:text-sm text-white placeholder:text-[13px] placeholder:text-white/42 focus:outline-none focus:border-[#38BDF8]"
              />
              {universalQuery && (
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setUniversalQuery('');
                    universalInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-1 w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white/60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {flightNumber && !universalQuery && (
              <div className="mt-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/30 text-xs">
                <span className="text-white/90 font-medium">
                  Attached flight: <strong className="font-mono-tabular text-white">{flightNumber}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFlightNumber('');
                    setObservedAircraft({});
                  }}
                  className="text-[11px] text-white/60 hover:text-white"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Inline / Dropdown Unified Results (iOS-safe onPointerDown + onClick!) */}
            {showUniversalAc && hasDropdownContent && (
              <div className="mt-2 rounded-2xl bg-[#111319] border border-white/18 shadow-[0_16px_44px_rgba(0,0,0,0.92)] overflow-hidden divide-y divide-white/[0.07]">
                {universalResults.pastedFlight && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => handleImportParsedFlight(universalResults.pastedFlight!)}
                    className="w-full px-3.5 py-3 text-left bg-[#0A84FF]/14 hover:bg-[#0A84FF]/24 flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8] flex items-center gap-1">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>Smart Ticket Paste · Tap to Open</span>
                      </div>
                      <div className="text-xs font-bold text-white mt-0.5 flex flex-wrap items-center gap-1.5">
                        {universalResults.pastedFlight.flightNumber && (
                          <span className="font-mono-tabular">
                            {universalResults.pastedFlight.flightNumber}
                          </span>
                        )}
                        <span>
                          {universalResults.pastedFlight.origin.iata} →{' '}
                          {universalResults.pastedFlight.destination.iata}
                        </span>
                        {universalResults.pastedFlight.seatCode && (
                          <span className="text-[#30D158] font-mono-tabular">
                            Seat {universalResults.pastedFlight.seatCode}
                          </span>
                        )}
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#38BDF8] shrink-0" />
                  </button>
                )}

                {loadingFlightLookup && (
                  <div className="px-3.5 py-3 flex items-center gap-2 text-xs text-white/70">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" />
                    <span>
                      Finding live &amp; scheduled flights for {universalQuery.trim().toUpperCase()}…
                    </span>
                  </div>
                )}

                {/* 1-Tap Resolved Flight Number Candidates (`DL 5780 -> LGA -> MKE`) */}
                {!loadingFlightLookup &&
                  flightLookupResult &&
                  flightLookupResult.candidates.length > 0 && (
                    <>
                      {flightLookupResult.candidates.map((cand) => {
                        const isLive = Boolean(cand.isLiveNow);
                        const badgeCls = isLive
                          ? 'bg-[#30D158]/22 text-[#86EFAC] border-[#30D158]/45'
                          : cand.confidenceLabel.startsWith('Flew ') ||
                            cand.confidenceLabel === 'Sources agree'
                          ? 'bg-[#38BDF8]/18 text-[#7DD3FC] border-[#38BDF8]/35'
                          : 'bg-white/[0.08] text-white/75 border-white/15';
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            onPointerDown={(e) => e.preventDefault()}
                            onClick={() => handleOpenResolvedCandidateImmediate(cand)}
                            className="w-full min-h-[54px] px-3.5 py-2.5 text-left hover:bg-white/[0.09] active:bg-white/[0.14] flex items-center justify-between gap-2.5 transition cursor-pointer"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-bold font-mono-tabular text-white">
                                  {cand.flightNumber}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold inline-flex items-center gap-1 ${badgeCls}`}
                                >
                                  {isLive && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] animate-pulse" />
                                  )}
                                  <span>
                                    {isLive
                                      ? `Live${cand.liveAltitudeFt ? ` · ${Math.round(cand.liveAltitudeFt / 100) / 10}k ft` : ''}`
                                      : 'Synced Route'}
                                  </span>
                                </span>
                                {cand.usualDepartureLocal && (
                                  <span className="text-[11px] font-mono-tabular text-white/65">
                                    {format24hTo12h(cand.usualDepartureLocal)}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] text-white/70 truncate">
                                {cand.origin.city} → {cand.destination.city}
                                {cand.aircraftType ? ` · ${cand.aircraftType}` : ''}
                              </div>
                              <div className="text-[10px] text-white/45 truncate">
                                {cand.howWeKnow}
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 font-mono-tabular text-xs font-bold text-black bg-white px-2.5 py-1 rounded-full shrink-0">
                              <span>
                                {cand.origin.iata} → {cand.destination.iata}
                              </span>
                              <ArrowRight className="w-3 h-3" />
                            </span>
                          </button>
                        );
                      })}
                    </>
                  )}

                {/* Live Airborne Planes Matching Prefix (`DL` -> Delta & Delta Connection in the air right now!) */}
                {liveAirborneMatches.length > 0 && (
                  <div className="divide-y divide-white/[0.05]">
                    <div className="px-3.5 py-1.5 bg-white/[0.03] text-[10px] font-bold uppercase tracking-wider text-[#34D399] flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#30D158]" />
                      <span>In the Air Right Now</span>
                    </div>
                    {liveAirborneMatches.map((plane) => {
                      const airlineMeta = getAirlineByIcao(plane.callsign.slice(0, 3));
                      const acMeta = plane.aircraftType
                        ? resolveAircraftFromIcao(plane.aircraftType)
                        : null;
                      return (
                        <button
                          key={plane.hex || plane.callsign}
                          type="button"
                          onPointerDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setUniversalQuery('');
                            setShowUniversalAc(false);
                            if (onSelectLivePlane) {
                              onSelectLivePlane(plane);
                            }
                          }}
                          className="w-full min-h-[48px] px-3.5 py-2 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Plane className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-bold font-mono-tabular text-white flex items-center gap-1.5">
                                <span>{plane.callsign}</span>
                                <span className="text-[10.5px] font-normal text-[#86EFAC]">
                                  · {plane.altitudeFt.toLocaleString()} ft
                                </span>
                              </div>
                              <div className="text-[11px] text-white/55 truncate">
                                {airlineMeta?.name || plane.operatorName || 'Live ADS-B'}
                                {acMeta?.name
                                  ? `, ${acMeta.name}`
                                  : plane.aircraftType
                                  ? `, ${plane.aircraftType}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] font-mono-tabular text-white/55 shrink-0">
                            {plane.registration || `${plane.groundSpeedKt} kt`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {!loadingFlightLookup &&
                  flightLookupResult &&
                  flightLookupResult.candidates.length === 0 && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setFlightNumber(universalQuery.trim().toUpperCase());
                        setUniversalQuery('');
                        setShowUniversalAc(false);
                        originInputRef.current?.focus();
                      }}
                      className="w-full min-h-[48px] px-3.5 py-3 text-left bg-white/[0.03] hover:bg-white/[0.08] flex items-center justify-between gap-2 transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-bold text-white">
                          {flightLookupResult.message}
                        </div>
                        <div className="text-[10.5px] text-white/55 mt-0.5">
                          Tap to keep {universalQuery.trim().toUpperCase()} &amp; pick From → To below
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    </button>
                  )}

                {universalResults.parsedRoute && !universalResults.pastedFlight && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      const { origin: o, dest: d } = universalResults.parsedRoute!;
                      setOriginQuery(`${o.iata} · ${o.city}`);
                      setDestinationQuery(`${d.iata} · ${d.city}`);
                      setUniversalQuery('');
                      setShowUniversalAc(false);
                      setErrorMsg(null);
                    }}
                    className="w-full min-h-[46px] px-3.5 py-2.5 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#30D158]">
                        Route Match · See Today’s Flights
                      </div>
                      <div className="text-xs font-bold text-white truncate mt-0.5">
                        {universalResults.parsedRoute.origin.city} →{' '}
                        {universalResults.parsedRoute.dest.city}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-xs font-bold text-white bg-white/15 px-2.5 py-1 rounded-full shrink-0">
                      {universalResults.parsedRoute.origin.iata} →{' '}
                      {universalResults.parsedRoute.dest.iata}
                    </span>
                  </button>
                )}

                {universalResults.airports.map((a) => (
                  <button
                    key={a.iata}
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (!originQuery.trim()) {
                        handleSelectAirport('origin', a);
                      } else {
                        handleSelectAirport('destination', a);
                      }
                      setUniversalQuery('');
                      setShowUniversalAc(false);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        {a.city}
                        {normalizeCountryCode(a.country)
                          ? `, ${normalizeCountryCode(a.country)}`
                          : ''}{' '}
                        <span className="text-white/50 font-normal">
                          · {formatCompactAirportName(a.name)}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono-tabular text-[11.5px] font-bold text-[#38BDF8] shrink-0">
                      {a.iata}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. Airport Code Picker (`FROM` ⇄ `TO`) With iOS-Safe Touch Selection & Clear Buttons */}
          <div className="relative flex items-stretch gap-1.5 min-w-0">
            {/* From Input */}
            <div className="flex-1 min-w-0">
              <label
                style={{ fontVariant: 'small-caps' }}
                className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-white/60 mb-1 truncate"
              >
                FROM
              </label>
              <div className="relative flex items-center">
                <input
                  ref={originInputRef}
                  type="text"
                  role="combobox"
                  aria-expanded={showOriginAc && originSuggestions.length > 0}
                  aria-autocomplete="list"
                  value={originQuery}
                  onFocus={() => {
                    setShowOriginAc(true);
                    setShowDestAc(false);
                  }}
                  onBlur={() => window.setTimeout(() => setShowOriginAc(false), 200)}
                  onKeyDown={(e) => {
                    if (!showOriginAc || originSuggestions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setOriginActiveIdx((i) => (i + 1) % originSuggestions.length);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setOriginActiveIdx(
                        (i) => (i - 1 + originSuggestions.length) % originSuggestions.length
                      );
                    } else if (e.key === 'Enter') {
                      const pick = originSuggestions[originActiveIdx];
                      if (pick) {
                        e.preventDefault();
                        handleSelectAirport('origin', pick);
                      }
                    } else if (e.key === 'Escape') {
                      setShowOriginAc(false);
                    }
                  }}
                  onChange={(e) => {
                    setOriginQuery(e.target.value);
                    setShowOriginAc(true);
                    setErrorMsg(null);
                  }}
                  placeholder="LGA, New York"
                  autoComplete="off"
                  className="block w-full min-w-0 box-border min-h-[44px] pl-3 pr-7 rounded-xl bg-white/[0.06] border border-white/12 text-[16px] sm:text-sm text-white placeholder:text-[12px] placeholder:text-white/40 focus:outline-none focus:border-[#38BDF8]"
                />
                {originQuery && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setOriginQuery('');
                      originInputRef.current?.focus();
                    }}
                    aria-label="Clear origin airport"
                    className="absolute right-1 w-6 h-6 rounded-full hover:bg-white/15 flex items-center justify-center text-white/50"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Swap Airports */}
            <div className="flex items-end pb-0.5 shrink-0">
              <button
                type="button"
                onClick={handleSwapAirports}
                aria-label="Swap origin and destination airports"
                title="Swap airports"
                className="min-w-[30px] h-[44px] px-1 flex items-center justify-center text-[17px] leading-none font-medium text-white/60 hover:text-white active:scale-95 transition cursor-pointer"
              >
                ⇄
              </button>
            </div>

            {/* To Input */}
            <div className="flex-1 min-w-0">
              <label
                style={{ fontVariant: 'small-caps' }}
                className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-white/60 mb-1 truncate"
              >
                TO
              </label>
              <div className="relative flex items-center">
                <input
                  ref={destInputRef}
                  type="text"
                  role="combobox"
                  aria-expanded={showDestAc && destSuggestions.length > 0}
                  aria-autocomplete="list"
                  value={destinationQuery}
                  onFocus={() => {
                    setShowDestAc(true);
                    setShowOriginAc(false);
                  }}
                  onBlur={() => window.setTimeout(() => setShowDestAc(false), 200)}
                  onKeyDown={(e) => {
                    if (!showDestAc || destSuggestions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setDestActiveIdx((i) => (i + 1) % destSuggestions.length);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setDestActiveIdx(
                        (i) => (i - 1 + destSuggestions.length) % destSuggestions.length
                      );
                    } else if (e.key === 'Enter') {
                      const pick = destSuggestions[destActiveIdx];
                      if (pick) {
                        e.preventDefault();
                        handleSelectAirport('destination', pick);
                      }
                    } else if (e.key === 'Escape') {
                      setShowDestAc(false);
                    }
                  }}
                  onChange={(e) => {
                    setDestinationQuery(e.target.value);
                    setShowDestAc(true);
                    setErrorMsg(null);
                  }}
                  placeholder="MKE, Milwaukee"
                  autoComplete="off"
                  className="block w-full min-w-0 box-border min-h-[44px] pl-3 pr-7 rounded-xl bg-white/[0.06] border border-white/12 text-[16px] sm:text-sm text-white placeholder:text-[12px] placeholder:text-white/40 focus:outline-none focus:border-[#38BDF8]"
                />
                {destinationQuery && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setDestinationQuery('');
                      destInputRef.current?.focus();
                    }}
                    aria-label="Clear destination airport"
                    className="absolute right-1 w-6 h-6 rounded-full hover:bg-white/15 flex items-center justify-center text-white/50"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Full-Width Airport Autocomplete (iOS Safari safe: onPointerDown prevent-blur + onClick!) */}
            {((showOriginAc && originSuggestions.length > 0) ||
              (showDestAc && destSuggestions.length > 0)) && (
              <div
                role="listbox"
                className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-[250px] overflow-y-auto sheet-scroll rounded-2xl bg-[#111319] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.94)] divide-y divide-white/[0.06]"
              >
                {(showOriginAc ? originSuggestions : destSuggestions).map((a, idx) => {
                  const cc = normalizeCountryCode(a.country);
                  const activeField = showOriginAc ? 'origin' : 'destination';
                  const isHighlighted =
                    idx === (showOriginAc ? originActiveIdx : destActiveIdx);
                  return (
                    <button
                      key={a.iata}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseEnter={() =>
                        showOriginAc ? setOriginActiveIdx(idx) : setDestActiveIdx(idx)
                      }
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectAirport(activeField, a)}
                      className={`w-full min-h-[44px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                        isHighlighted ? 'bg-white/[0.12]' : 'hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-bold text-white leading-tight truncate">
                          {a.city}
                          {cc ? `, ${cc}` : ''}
                        </div>
                        <div className="text-[11px] text-white/50 leading-snug mt-0.5 truncate">
                          {formatCompactAirportName(a.name)}
                        </div>
                      </div>
                      <span className="font-mono-tabular text-[12px] font-bold text-[#38BDF8] shrink-0">
                        {a.iata}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. DAY-OF REAL FLIGHTS ON THIS AIRPORT PAIR (`LGA -> MKE` -> 1-tap `DL 5780 · 8:59 PM · E175`!) */}
          {resolvedOriginAirport &&
            resolvedDestAirport &&
            resolvedOriginAirport.iata !== resolvedDestAirport.iata && (
              <div className="rounded-2xl bg-white/[0.04] border border-white/12 overflow-hidden divide-y divide-white/[0.07]">
                <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-white/[0.03]">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-white/75">
                    Real Flights · {resolvedOriginAirport.iata} → {resolvedDestAirport.iata}
                  </span>
                  {loadingRoutePairFlights && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" />
                  )}
                </div>

                {routePairFlights.length > 0 ? (
                  <div className="max-h-[210px] overflow-y-auto sheet-scroll divide-y divide-white/[0.06]">
                    {routePairFlights.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleOpenRoutePairFlight(opt)}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-white/[0.08] active:bg-white/[0.13] flex items-center justify-between gap-2 transition cursor-pointer"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold font-mono-tabular text-white">
                              {opt.flightNumber}
                            </span>
                            {opt.isLiveNow ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#30D158]/22 border border-[#30D158]/45 text-[10px] font-semibold text-[#86EFAC] inline-flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#30D158] animate-pulse" />
                                <span>
                                  Live
                                  {opt.liveAltitudeFt
                                    ? ` · ${Math.round(opt.liveAltitudeFt / 100) / 10}k ft`
                                    : ''}
                                </span>
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded-full bg-white/[0.08] text-[10px] font-medium text-white/70">
                                {opt.airlineName}
                              </span>
                            )}
                            {opt.usualDepLocal && (
                              <span className="text-[11px] font-mono-tabular text-white/70">
                                {format24hTo12h(opt.usualDepLocal)}
                                {opt.usualArrLocal ? ` → ${format24hTo12h(opt.usualArrLocal)}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-white/50 truncate">
                            {opt.aircraftType ? `${opt.aircraftType} · ` : ''}
                            {opt.howWeKnow}
                          </div>
                        </div>
                        <span className="h-7 px-2.5 rounded-full bg-white text-black text-[11px] font-bold inline-flex items-center gap-1 shrink-0">
                          <span>Sync</span>
                          <ArrowRight className="w-3 h-3" />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : !loadingRoutePairFlights ? (
                  <div className="px-3.5 py-2.5 text-[11px] text-white/55">
                    {isOffline
                      ? 'Offline — open route preview below or connect for live flight numbers.'
                      : 'No scheduled flight numbers cached for this pair — open route preview below or type your flight # above.'}
                  </div>
                ) : null}
              </div>
            )}

          {/* 5. Instant Window Seat Preview Card (Preserves flightNumber when attached!) */}
          {instantPreview && (
            <button
              type="submit"
              disabled={loading}
              className="w-full text-left rounded-2xl bg-white/[0.07] hover:bg-white/[0.11] border border-white/20 p-3.5 space-y-2 transition active:scale-[0.99] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#30D158]">
                    {flightNumber.trim()
                      ? `${flightNumber.trim().toUpperCase()} · Tap to Open`
                      : 'Preview Route Without Flight # · Tap to Open'}
                  </div>
                  <div className="text-sm font-bold text-white">
                    Best Side: {instantPreview.bestSide === 'LEFT' ? 'Left Window' : 'Right Window'}
                  </div>
                </div>
                <span className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/75">
                {(() => {
                  const lScore = Number(instantPreview.flight.aiOverview.leftRating ?? 7.5);
                  const rScore = Number(instantPreview.flight.aiOverview.rightRating ?? 7.5);
                  const isLeftWin = instantPreview.bestSide === 'LEFT';
                  return (
                    <>
                      <span
                        key={`prev-l-${previewFlashNonce}`}
                        className={`px-2 py-0.5 rounded-full font-mono-tabular font-bold inline-flex items-center justify-center min-w-[54px] ${
                          isScoringPreview
                            ? 'bg-white/15 text-white/75 animate-pulse'
                            : `${getRatingBadgeStyle(lScore)} ${
                                previewFlashNonce > 0 && isLeftWin ? 'ws-rating-flash' : ''
                              }`
                        }`}
                      >
                        {isScoringPreview ? '…' : `← L ${lScore.toFixed(1)}`}
                      </span>
                      <span
                        key={`prev-r-${previewFlashNonce}`}
                        className={`px-2 py-0.5 rounded-full font-mono-tabular font-bold inline-flex items-center justify-center min-w-[54px] ${
                          isScoringPreview
                            ? 'bg-white/15 text-white/75 animate-pulse'
                            : `${getRatingBadgeStyle(rScore)} ${
                                previewFlashNonce > 0 && !isLeftWin ? 'ws-rating-flash' : ''
                              }`
                        }`}
                      >
                        {isScoringPreview ? '…' : `R ${rScore.toFixed(1)} →`}
                      </span>
                    </>
                  );
                })()}
                <span className="px-2 py-0.5 rounded-full bg-white/[0.08] font-mono-tabular">
                  {instantPreview.glare.isFullNight
                    ? 'Night · 0% glare'
                    : `Sun L ${instantPreview.glare.leftSunPct}% · R ${instantPreview.glare.rightSunPct}%`}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.08]">
                  {instantPreview.flight.pois.length} sights
                </span>
              </div>
            </button>
          )}

          {/* Optional Time-of-Day & Seat Row (Clean & Compact) */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="flex-1 grid grid-cols-4 gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
              {(
                [
                  { time: '08:00', label: 'AM', icon: Sun },
                  { time: '13:00', label: 'Noon', icon: Sun },
                  { time: '17:30', label: 'Dusk', icon: Sunset },
                  { time: '21:00', label: 'Night', icon: Moon },
                ] as const
              ).map((slot) => {
                const Icon = slot.icon;
                const active = departureTime === slot.time;
                return (
                  <button
                    key={slot.time}
                    type="button"
                    onClick={() => setDepartureTime(slot.time)}
                    className={`min-h-[36px] px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 border transition cursor-pointer ${
                      active
                        ? 'bg-white/[0.18] border-white/25 text-white'
                        : 'bg-transparent border-transparent text-white/60 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span>{slot.label}</span>
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={seatCode}
              onChange={(e) =>
                setSeatCode(
                  e.target.value
                    .toUpperCase()
                    .replace(/[^0-9A-Z]/g, '')
                    .slice(0, 4)
                )
              }
              placeholder="Seat (7A)"
              aria-label="Seat number (optional)"
              autoComplete="off"
              className="w-[84px] shrink-0 min-h-[44px] px-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-[15px] sm:text-xs font-mono-tabular font-semibold text-white placeholder:text-[11px] placeholder:text-white/40 placeholder:font-sans focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          {/* Popular Scenic Routes */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium text-white/50">
                Popular Scenic Corridors
              </span>
              <button
                type="button"
                onClick={() => {
                  const curO = resolvedOriginAirport?.iata;
                  const curD = resolvedDestAirport?.iata;
                  const candidates = FEELING_LUCKY_ROUTES.filter(
                    (r) => !(r.origin === curO && r.dest === curD)
                  );
                  const pick =
                    candidates[Math.floor(Math.random() * candidates.length)] ??
                    FEELING_LUCKY_ROUTES[0];
                  const built = tryBuildRouteGuideFlight({
                    originQuery: pick.origin,
                    destinationQuery: pick.dest,
                    departureDate: departureDate || undefined,
                    departureTime,
                  });
                  if (built.ok) {
                    onAddFlight(built.flight);
                  }
                }}
                className="text-[11px] font-semibold text-[#7DD3FC] hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Dices className="w-3 h-3" />
                <span>Surprise Me</span>
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {POPULAR_ROUTES.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => {
                    setOriginQuery(r.origin);
                    setDestinationQuery(r.dest);
                    setFlightNumber('');
                    setErrorMsg(null);
                  }}
                  title={`${r.label} · ${r.highlight} (${r.score.toFixed(1)}/10)`}
                  className="min-h-[34px] px-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[10.5px] sm:text-xs font-semibold font-mono-tabular text-white flex items-center justify-center transition whitespace-nowrap cursor-pointer"
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!instantPreview && (
            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-black font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Opening Flight</span>
                </>
              ) : (
                <>
                  <MapPin className="w-4 h-4" />
                  <span>Open Flight Preview</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          )}

          {/* Tucked-Away Import Itinerary Drawer (Gmail · Boarding Pass · Flighty CSV / Calendar) */}
          <div className="pt-2 border-t border-white/[0.08]">
            <input
              ref={boardingPassInputRef}
              type="file"
              accept="image/*"
              onChange={handleBoardingPassFile}
              className="hidden"
            />
            <input
              ref={fileImportInputRef}
              type="file"
              accept=".csv,.ics,text/csv,text/calendar"
              onChange={handleCsvOrIcsFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => setShowImportsDrawer((v) => !v)}
              className="w-full py-1 text-[11.5px] font-medium text-white/60 hover:text-white flex items-center justify-between transition cursor-pointer"
            >
              <span>Import from Gmail, Boarding Pass, or CSV</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  showImportsDrawer ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showImportsDrawer && (
              <div className="mt-2.5 space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={handleScanGmail}
                    disabled={isConnectingGmail || scanningGmail}
                    className="min-h-[36px] px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[11.5px] font-semibold text-white/90 flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    {isConnectingGmail || scanningGmail ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Mail className="w-3.5 h-3.5 text-white/75 shrink-0" />
                    )}
                    <span className="truncate">Gmail</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => boardingPassInputRef.current?.click()}
                    disabled={scanningBoardingPass}
                    className="min-h-[36px] px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[11.5px] font-semibold text-white/90 flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    {scanningBoardingPass ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Camera className="w-3.5 h-3.5 text-white/75 shrink-0" />
                    )}
                    <span className="truncate">Scan Ticket</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileImportInputRef.current?.click()}
                    disabled={importingFile}
                    className="min-h-[36px] px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[11.5px] font-semibold text-white/90 flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    {importingFile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-white/75 shrink-0" />
                    )}
                    <span className="truncate">CSV / ICS</span>
                  </button>
                </div>

                {gmailToken && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setGmailResults(null);
                        setGmailError(null);
                        onDisconnectGmail();
                      }}
                      className="text-[10.5px] text-white/50 hover:text-white inline-flex items-center gap-1 transition cursor-pointer"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Sign out {gmailUser?.email ? `(${gmailUser.email})` : 'Gmail'}</span>
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-center gap-4 pt-1 text-[11px] font-medium text-white/50">
                  <a
                    href={
                      resolvedOriginAirport && resolvedDestAirport
                        ? `https://www.google.com/travel/flights?q=${encodeURIComponent(
                            `Flights from ${resolvedOriginAirport.iata} to ${resolvedDestAirport.iata}`
                          )}`
                        : 'https://www.google.com/travel/flights'
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-white transition"
                  >
                    <span>Google Flights</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </a>
                  <span className="text-white/25" aria-hidden="true">
                    ·
                  </span>
                  <a
                    href={`https://starlinkfinder.flocrivello.com/#/results?from=${encodeURIComponent(
                      resolvedOriginAirport?.iata || 'ORD'
                    )}&to=${encodeURIComponent(
                      resolvedDestAirport?.iata || 'LGA'
                    )}&d=${encodeURIComponent(departureDate || formatLocalDateISO())}&t=ow&a=1&c=economy`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-white transition"
                  >
                    <span>Check Starlink</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}

            {importFeedback && (
              <div
                className={`mt-2 flex items-start gap-2 p-2.5 rounded-xl border text-xs ${
                  importFeedback.type === 'success'
                    ? 'bg-[#30D158]/12 border-[#30D158]/30 text-[#30D158]'
                    : 'bg-red-500/15 border-red-500/30 text-red-200'
                }`}
              >
                {importFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#30D158] shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span>{importFeedback.text}</span>
              </div>
            )}

            {(gmailAuthError || gmailError) && (
              <div className="mt-2 flex items-start gap-2 p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{gmailError || gmailAuthError}</span>
              </div>
            )}

            {gmailResults !== null && (
              <div className="mt-2 space-y-1.5">
                {gmailResults.length === 0 ? (
                  <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-white/60">
                    Checked {scannedCount} recent messages — no airline itineraries found.
                  </div>
                ) : (
                  gmailResults.map((item) => {
                    const isAdding = importingGmailId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-2xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-white font-mono-tabular">
                              {item.flightNumber}
                            </span>
                            <span className="text-xs font-semibold text-white/80">
                              {item.originQuery} → {item.destinationQuery}
                            </span>
                            {item.seatCode && (
                              <span className="text-[11px] font-medium text-[#30D158] flex items-center gap-0.5">
                                <CheckCircle2 className="w-3 h-3" />
                                {item.seatCode}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-white/55 truncate mt-0.5">
                            {item.departureDate} · {item.emailSubject}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleImportGmailFlight(item)}
                          disabled={isAdding}
                          className="min-h-[34px] px-3 rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-black text-xs font-bold flex items-center gap-1 shrink-0 transition cursor-pointer"
                        >
                          {isAdding ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          <span>Open</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
