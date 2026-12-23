import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  X,
  Search,
  Loader2,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  ArrowLeftRight,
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
import type { AuroraForecast } from '../utils/liveTelemetry';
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
  suggestDateForUsualTime,
  type FlightNumberLookupResult,
  type ResolvedFlightRouteCandidate,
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
  onExpandToHalf: () => void;
  onClose: () => void;
}

const POPULAR_ROUTES = REAL_POPULAR_SCENIC_ROUTES;

const FLIGHT_NUMBER_INPUT_RE = /^(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,3}\s?\d{1,4}$/;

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
  const [departureDate, setDepartureDate] = useState<string>(() =>
    formatLocalDateISO()
  );
  const [departureTime, setDepartureTime] = useState('12:30');
  const universalInputRef = useRef<HTMLInputElement | null>(null);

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

  // Universal smart parser: supports pasted confirmation emails/texts, IATA BCBP, "JFK LAX", "AS 1067", or cities/airports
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

    // 0. Smart Paste Detection (confirmation emails, texts, boarding pass payloads, multi-token itineraries)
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

    // 1. Check for two-airport pair like "JFK LAX", "JFKLAX", "JFK-LHR", "JFK -> LHR", "New York to London"
    let parsedRoute: { origin: AirportInfo; dest: AirportInfo } | null = null;
    const toSplit = raw.split(/\s*(?:->|→|-|to)\s*/i).filter(Boolean);
    const spaceTokens = raw.split(/\s+/).filter(Boolean);
    if (toSplit.length === 2) {
      const o = findAirport(toSplit[0]);
      const d = findAirport(toSplit[1]);
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    } else if (spaceTokens.length === 2) {
      const o = findAirport(spaceTokens[0]);
      const d = findAirport(spaceTokens[1]);
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    } else if (/^[a-zA-Z]{6}$/.test(raw)) {
      const o = findAirport(raw.slice(0, 3));
      const d = findAirport(raw.slice(3, 6));
      if (o && d && o.iata !== d.iata) parsedRoute = { origin: o, dest: d };
    }

    // 2. Match global airports/cities (skip while entering a flight number)
    const matchedAirports =
      parsedRoute || pastedFlight || looksLikeFlightNumber ? [] : searchAirports(raw, 6);

    return { pastedFlight, parsedRoute, airports: matchedAirports, looksLikeFlightNumber };
  }, [universalQuery, airportsRev]);

  // Unified 4-source flight-number resolver (adsb.lol history -> VRS -> US DOT -> adsbdb tie-breaker)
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
            nextStep: 'Enter your From and To airports below to score your flight right away.',
            sourcesAttempted: [],
            sourcesFailed: [],
          });
        }
      } finally {
        if (!cancelled) setLoadingFlightLookup(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [universalQuery, isOffline, airportsRev]);

  const baseInstantPreview = useMemo(() => {
    const o = findAirport(originQuery);
    const d = findAirport(destinationQuery);
    if (!o || !d || o.iata === d.iata) return null;
    const built = tryBuildRouteGuideFlight({
      originQuery: o.iata,
      destinationQuery: d.iata,
      departureDate: departureDate || undefined,
      departureTime,
    });
    if (!built.ok) return null;
    const rawFlight = built.flight;
    const weather = buildOfflineFallbackWeather(rawFlight);
    const unifiedOverview = optimizeFlightOverviewLive(rawFlight, rawFlight.pois, weather, null);
    const previewFlight: FlightRecord = { ...rawFlight, aiOverview: unifiedOverview };
    const glare = computeRouteSunGlare(previewFlight);
    const groundView = getGroundViewConfidence(weather.midpoint.cloudCoverPct);
    return {
      key: `${o.iata}-${d.iata}-${departureDate}-${departureTime}`,
      flight: previewFlight,
      weather,
      glare,
      groundView,
    };
  }, [originQuery, destinationQuery, departureDate, departureTime]);

  const [enrichedPreview, setEnrichedPreview] = useState<{
    key: string;
    flight: FlightRecord;
  } | null>(null);
  const [isScoringPreview, setIsScoringPreview] = useState<boolean>(false);
  const [previewFlashNonce, setPreviewFlashNonce] = useState<number>(0);

  // Run the exact same scoreFlightUnified() pipeline used by App.tsx so Explore Routes & Opened Flight
  // ALWAYS share the exact same cached POIs, weather, runway wind, terrain relief, aurora & Left/Right ratings 1:1!
  useEffect(() => {
    if (!baseInstantPreview) {
      setEnrichedPreview(null);
      setIsScoringPreview(false);
      return;
    }
    let cancelled = false;
    const snap = baseInstantPreview;
    setIsScoringPreview(true);
    // Keep pulse until unified score settles (capped at 1.2s fallback so UI stays snappy even on slow cellular)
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

  const handleSelectResolvedCandidate = (cand: ResolvedFlightRouteCandidate) => {
    setFlightNumber(cand.flightNumber);
    setObservedAircraft({
      aircraftCode: cand.aircraftCode,
      aircraftType: cand.aircraftType,
    });
    setOriginQuery(`${cand.origin.iata} · ${cand.origin.city}`);
    setDestinationQuery(`${cand.destination.iata} · ${cand.destination.city}`);
    if (cand.usualDepartureLocal) {
      setDepartureTime(cand.usualDepartureLocal);
      setDepartureDate(
        suggestDateForUsualTime(cand.usualDepartureLocal, cand.origin.timezone)
      );
    }
    setUniversalQuery('');
    setShowUniversalAc(false);
    setErrorMsg(null);
  };

  // Synchronous local route creation (<50ms) — never blocks on network weather or telemetry!
  // App.tsx refines Wikipedia sights, weather & wind asynchronously after the sheet opens.
  const createFlightFromParams = (params: {
    flightNumber?: string;
    originQuery: string;
    destinationQuery: string;
    departureDate?: string;
    departureTime?: string;
    seatCode?: string;
    bookingCode?: string;
    aircraftCode?: string;
    aircraftType?: string;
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

  const handleImportParsedFlight = (parsed: ParsedFlightImport) => {
    setErrorMsg(null);
    try {
      createFlightFromParams({
        flightNumber: parsed.flightNumber,
        originQuery: parsed.origin.iata,
        destinationQuery: parsed.destination.iata,
        departureDate: parsed.departureDate,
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
        !hasFlightNo &&
        !seatCode.trim() &&
        enrichedPreview &&
        baseInstantPreview &&
        enrichedPreview.key === baseInstantPreview.key
      ) {
        onAddFlight({
          ...enrichedPreview.flight,
          id: `preview-${Date.now()}`,
        });
      } else {
        createFlightFromParams({
          flightNumber,
          originQuery,
          destinationQuery,
          departureDate,
          departureTime,
          seatCode: seatCode.trim().toUpperCase() || undefined,
          aircraftCode: observedAircraft.aircraftCode,
          aircraftType: observedAircraft.aircraftType,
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
      await createFlightFromParams({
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
              Explore Routes
            </div>
            <div className="text-[12px] font-medium text-white/55 truncate mt-0.5">
              Search From &amp; To airports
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

  // DOCK STATES 2 & 3: Half & Full
  return (
    <div className="flex flex-col h-full bg-transparent overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 pt-2 lg:pt-4 pb-3.5 border-b border-white/[0.08]">
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold tracking-tight text-white leading-tight truncate">
            Explore Routes
          </h1>
          <p className="text-[12px] text-white/55 mt-0.5 truncate">
            Find the best window seat &amp; sights for any flight path
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden sheet-scroll p-4 space-y-4">
        {/* PRIMARY: Universal Smart Search + From -> To */}
        <form
          onSubmit={handleSubmit}
          className="ios-glass-card rounded-[22px] p-4 space-y-3.5 min-w-0 max-w-full overflow-visible"
        >
          {/* Universal Smart Search Box ("JFK LAX", "AS 1067", "New York to London", "Tokyo") */}
          <div className="relative min-w-0">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-white/45 absolute left-3.5 pointer-events-none" />
              <input
                ref={universalInputRef}
                type="text"
                value={universalQuery}
                onFocus={() => setShowUniversalAc(true)}
                onBlur={() => window.setTimeout(() => setShowUniversalAc(false), 160)}
                onChange={(e) => {
                  setUniversalQuery(e.target.value);
                  setShowUniversalAc(true);
                  setErrorMsg(null);
                }}
                placeholder="Flight # (AS 1067), route (JFK SEA), or paste ticket"
                autoComplete="off"
                className="block w-full min-w-0 box-border min-h-[44px] pl-10 pr-10 rounded-xl bg-white/[0.08] border border-white/14 text-[16px] sm:text-sm text-white placeholder:text-[13px] placeholder:text-white/40 focus:outline-none focus:border-white/40"
              />
              {universalQuery && (
                <button
                  type="button"
                  onClick={() => setUniversalQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1 w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white/55"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {showUniversalAc &&
              (universalResults.pastedFlight ||
                loadingFlightLookup ||
                flightLookupResult ||
                universalResults.parsedRoute ||
                universalResults.airports.length > 0 ||
                universalResults.looksLikeFlightNumber) && (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl bg-[#111319] border border-white/18 shadow-[0_18px_50px_rgba(0,0,0,0.95)] overflow-hidden divide-y divide-white/[0.07]">
                  {universalResults.pastedFlight && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleImportParsedFlight(universalResults.pastedFlight!);
                      }}
                      className="w-full px-3.5 py-3 text-left bg-[#0A84FF]/12 hover:bg-[#0A84FF]/22 flex items-center justify-between gap-2 transition"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8] flex items-center gap-1">
                          <Sparkles className="w-3 h-3 shrink-0" />
                          <span>Smart Paste Detected · Tap to Open</span>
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
                          {universalResults.pastedFlight.departureDate && (
                            <span className="text-white/55 font-normal">
                              · {universalResults.pastedFlight.departureDate}
                            </span>
                          )}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    </button>
                  )}

                  {loadingFlightLookup && (
                    <div className="px-3.5 py-3 flex items-center gap-2 text-xs text-white/65">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" />
                      <span>
                        Checking flown routes for {universalQuery.trim().toUpperCase()}…
                      </span>
                    </div>
                  )}

                  {!loadingFlightLookup &&
                    flightLookupResult &&
                    flightLookupResult.candidates.length > 0 && (
                      <>
                        {flightLookupResult.candidates.map((cand) => {
                          const badgeCls =
                            cand.confidenceLabel.startsWith('Flew ') ||
                            cand.confidenceLabel === 'Sources agree'
                              ? 'bg-[#30D158]/18 text-[#86EFAC] border-[#30D158]/35'
                              : cand.confidenceLabel === 'Likely'
                              ? 'bg-[#38BDF8]/18 text-[#7DD3FC] border-[#38BDF8]/35'
                              : 'bg-[#FF9F0A]/18 text-[#FDE68A] border-[#FF9F0A]/35';
                          return (
                            <button
                              key={cand.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleSelectResolvedCandidate(cand);
                              }}
                              className="w-full min-h-[48px] px-3.5 py-2.5 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold font-mono-tabular text-white">
                                    {cand.flightNumber}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${badgeCls}`}
                                  >
                                    {cand.confidenceLabel}
                                  </span>
                                  {cand.usualDepartureLocal && (
                                    <span className="text-[10.5px] font-mono-tabular text-white/60">
                                      Usual {cand.usualDepartureLocal}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-white/55 truncate">
                                  {cand.origin.city} → {cand.destination.city}
                                  {cand.onTimePct !== undefined
                                    ? ` · ${Math.round(cand.onTimePct)}% on-time`
                                    : ''}
                                </div>
                              </div>
                              <span className="font-mono-tabular text-xs font-bold text-[#38BDF8] bg-white/10 px-2.5 py-1 rounded-full shrink-0">
                                {cand.origin.iata} → {cand.destination.iata}
                              </span>
                            </button>
                          );
                        })}
                        <div className="px-3.5 py-1.5 bg-white/[0.02] text-[10px] text-white/45 flex items-center justify-between gap-2">
                          <span>Confirm route &amp; date below</span>
                          <span>Data: adsb.lol (ODbL) · VRS · US DOT</span>
                        </div>
                      </>
                    )}

                  {!loadingFlightLookup &&
                    flightLookupResult &&
                    flightLookupResult.candidates.length === 0 && (
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setFlightNumber(universalQuery.trim().toUpperCase());
                          setUniversalQuery('');
                          setShowUniversalAc(false);
                        }}
                        className="w-full min-h-[48px] px-3.5 py-3 text-left bg-white/[0.03] hover:bg-white/[0.08] flex items-center justify-between gap-2 transition"
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-bold text-white">
                            {flightLookupResult.message}
                          </div>
                          <div className="text-[10.5px] text-white/55 mt-0.5">
                            {flightLookupResult.nextStep}
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-[#38BDF8] shrink-0" />
                      </button>
                    )}

                  {universalResults.parsedRoute && !universalResults.pastedFlight && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const { origin: o, dest: d } = universalResults.parsedRoute!;
                        setOriginQuery(`${o.iata} · ${o.city}`);
                        setDestinationQuery(`${d.iata} · ${d.city}`);
                        setFlightNumber('');
                        setUniversalQuery('');
                        setShowUniversalAc(false);
                        setErrorMsg(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#30D158]">
                          Instant Route Match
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
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (!originQuery.trim()) {
                          handleSelectAirport('origin', a);
                        } else {
                          handleSelectAirport('destination', a);
                        }
                        setUniversalQuery('');
                        setShowUniversalAc(false);
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2 text-left hover:bg-white/[0.08] flex items-center justify-between gap-2 transition"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {a.city}{normalizeCountryCode(a.country) ? `, ${normalizeCountryCode(a.country)}` : ''}{' '}
                          <span className="text-white/50 font-normal">· {formatCompactAirportName(a.name)}</span>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono-tabular text-[11px] font-bold text-[#38BDF8] shrink-0">
                        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white/60 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 2v3" />
                          <path d="M8 5h8" />
                          <path d="M6 8l1.5 4h9L18 8H6z" />
                          <path d="M9.5 12L8.5 21h7l-1-9" />
                          <path d="M7 21h10" />
                        </svg>
                        <span>{a.iata}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            {/* Fast Action Strip: 2x2 Grid on Mobile, 4-Across on Tablet & Desktop */}
            <div className="mt-2.5 space-y-1.5">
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={handleScanGmail}
                  disabled={isConnectingGmail || scanningGmail}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[12px] sm:text-[11px] font-semibold text-white/90 flex items-center justify-center gap-1.5 sm:gap-1 min-w-0 overflow-hidden transition whitespace-nowrap cursor-pointer"
                >
                  {isConnectingGmail || scanningGmail ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-3 sm:h-3 animate-spin shrink-0" />
                  ) : (
                    <Mail className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-white/75 shrink-0" />
                  )}
                  <span className="truncate">Sync Gmail</span>
                </button>
                <button
                  type="button"
                  onClick={() => boardingPassInputRef.current?.click()}
                  disabled={scanningBoardingPass}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[12px] sm:text-[11px] font-semibold text-white/90 flex items-center justify-center gap-1.5 sm:gap-1 min-w-0 overflow-hidden transition whitespace-nowrap cursor-pointer"
                >
                  {scanningBoardingPass ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-3 sm:h-3 animate-spin shrink-0" />
                  ) : (
                    <Camera className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-white/75 shrink-0" />
                  )}
                  <span className="truncate">Scan Ticket</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileImportInputRef.current?.click()}
                  disabled={importingFile}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 disabled:opacity-60 text-[12px] sm:text-[11px] font-semibold text-white/90 flex items-center justify-center gap-1.5 sm:gap-1 min-w-0 overflow-hidden transition whitespace-nowrap cursor-pointer"
                >
                  {importingFile ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-3 sm:h-3 animate-spin shrink-0" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-white/75 shrink-0" />
                  )}
                  <span className="truncate">Import CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const curO = findAirport(originQuery)?.iata;
                    const curD = findAirport(destinationQuery)?.iata;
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
                    } else {
                      setErrorMsg(built.error);
                    }
                  }}
                  title="Jump to a high-scoring 8.8+ scenic route"
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-2 rounded-full bg-[#38BDF8]/12 hover:bg-[#38BDF8]/22 border border-[#38BDF8]/30 text-[12px] sm:text-[11px] font-semibold text-[#7DD3FC] hover:text-white flex items-center justify-center gap-1.5 sm:gap-1 min-w-0 overflow-hidden transition whitespace-nowrap cursor-pointer"
                >
                  <Dices className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                  <span className="truncate">Feeling Lucky</span>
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
            </div>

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
                          className="min-h-[34px] px-3 rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-black text-xs font-bold flex items-center gap-1 shrink-0 transition"
                        >
                          {isAdding ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          <span>Add</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Instant Window Seat Preview — Top Verdict Card Right Under Search Bar with Highlighted Color Rating Pills */}
          {instantPreview && (
            <button
              type="submit"
              disabled={loading}
              className="w-full text-left rounded-2xl bg-white/[0.07] hover:bg-white/[0.11] border border-white/20 p-3.5 space-y-2 transition active:scale-[0.99] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#30D158]">
                    Best Window Pick · Tap to Open
                  </div>
                  <div className="text-sm font-bold text-white">
                    {instantPreview.bestSide === 'LEFT' ? 'Left Window' : 'Right Window'}
                  </div>
                </div>
                <span className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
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
                        {isScoringPreview ? (
                          <span className="inline-flex items-center gap-0.5 py-0.5" aria-label="Scoring">
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                          </span>
                        ) : (
                          `← L ${lScore.toFixed(1)}`
                        )}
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
                        {isScoringPreview ? (
                          <span className="inline-flex items-center gap-0.5 py-0.5" aria-label="Scoring">
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                            <span className="w-1 h-1 rounded-full bg-white/80 animate-pulse" />
                          </span>
                        ) : (
                          `R ${rScore.toFixed(1)} →`
                        )}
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
              <p className="text-[11.5px] text-white/75 leading-snug">
                {(() => {
                  const reason = instantPreview.flight.aiOverview.recommendationReason;
                  const winSide = instantPreview.bestSide;
                  const names = instantPreview.flight.pois
                    .filter((p) => p.side === winSide || p.side === 'BOTH')
                    .map((p) => p.name.trim())
                    .filter((n) => n.length >= 4)
                    .sort((a, b) => b.length - a.length);
                  if (names.length === 0) return reason;
                  const rx = new RegExp(
                    `(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
                    'gi'
                  );
                  const cls = winSide === 'LEFT' ? 'text-[#38BDF8] font-medium' : 'text-[#FF9F0A] font-medium';
                  return reason.split(rx).map((part, i) =>
                    i % 2 === 1 ? (
                      <span key={i} className={cls}>
                        {part}
                      </span>
                    ) : (
                      <React.Fragment key={i}>{part}</React.Fragment>
                    )
                  );
                })()}
              </p>
            </button>
          )}

          <div className="relative flex items-stretch gap-2 min-w-0">
            {/* From Input */}
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-medium text-white/75 mb-1.5 truncate">
                From Airport / City
              </label>
              <input
                type="text"
                role="combobox"
                aria-expanded={showOriginAc && originSuggestions.length > 0}
                aria-autocomplete="list"
                value={originQuery}
                onFocus={() => {
                  setShowOriginAc(true);
                  setShowDestAc(false);
                }}
                onBlur={() => window.setTimeout(() => setShowOriginAc(false), 140)}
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
                className="block w-full min-w-0 box-border min-h-[44px] px-3 rounded-xl bg-white/[0.06] border border-white/10 text-[16px] sm:text-sm text-white placeholder:text-[12px] placeholder:text-white/40 focus:outline-none focus:border-white/40"
              />
            </div>

            {/* Swap Airports Button */}
            <div className="flex items-end pb-0.5 shrink-0">
              <button
                type="button"
                onClick={handleSwapAirports}
                aria-label="Swap origin and destination airports"
                title="Swap airports"
                className="w-11 h-[44px] rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 flex items-center justify-center text-white/80 active:scale-95 transition"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            {/* To Input */}
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-medium text-white/75 mb-1.5 truncate">
                To Airport / City
              </label>
              <input
                type="text"
                role="combobox"
                aria-expanded={showDestAc && destSuggestions.length > 0}
                aria-autocomplete="list"
                value={destinationQuery}
                onFocus={() => {
                  setShowDestAc(true);
                  setShowOriginAc(false);
                }}
                onBlur={() => window.setTimeout(() => setShowDestAc(false), 140)}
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
                className="block w-full min-w-0 box-border min-h-[44px] px-3 rounded-xl bg-white/[0.06] border border-white/10 text-[16px] sm:text-sm text-white placeholder:text-[12px] placeholder:text-white/40 focus:outline-none focus:border-white/40"
              />
            </div>

            {/* Full-Width Clean Airport Dropdown (Zero cramped mobile wrapping) */}
            {((showOriginAc && originSuggestions.length > 0) ||
              (showDestAc && destSuggestions.length > 0)) && (
              <div
                role="listbox"
                className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-[260px] overflow-y-auto sheet-scroll rounded-2xl bg-[#111319] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.94)] divide-y divide-white/[0.06]"
              >
                {(showOriginAc ? originSuggestions : destSuggestions).map((a, idx) => {
                  const cc = normalizeCountryCode(a.country);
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
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectAirport(showOriginAc ? 'origin' : 'destination', a);
                      }}
                      className={`w-full min-h-[44px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition ${
                        isHighlighted ? 'bg-white/[0.12]' : 'hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-bold text-white leading-tight whitespace-nowrap">
                          {a.city}{cc ? `, ${cc}` : ''}
                        </div>
                        <div className="text-[11px] text-white/50 leading-snug mt-0.5 whitespace-nowrap overflow-hidden">
                          {formatCompactAirportName(a.name)}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono-tabular text-[11.5px] font-bold text-[#38BDF8] shrink-0">
                        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white/60 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 2v3" />
                          <path d="M8 5h8" />
                          <path d="M6 8l1.5 4h9L18 8H6z" />
                          <path d="M9.5 12L8.5 21h7l-1-9" />
                          <path d="M7 21h10" />
                        </svg>
                        <span>{a.iata}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Flighty-Style Flight Date & Seat Row (Single row on Mobile & Desktop) */}
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-white/50">Flight Date &amp; Seat</span>
            </div>
            <div className="flex items-center gap-1 sm:gap-1.5 flex-nowrap min-w-0">
              {[
                { label: 'Today', offsetDays: 0 },
                { label: 'Tomorrow', offsetDays: 1 },
              ].map((preset) => {
                const d = new Date();
                d.setDate(d.getDate() + preset.offsetDays);
                const iso = formatLocalDateISO(d);
                const active = departureDate === iso;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setDepartureDate(iso)}
                    className={`min-h-[44px] px-2.5 sm:px-3 shrink-0 rounded-xl border text-[11.5px] font-semibold transition whitespace-nowrap ${
                      active
                        ? 'bg-white/22 text-white border-white/30'
                        : 'bg-white/[0.06] text-white/65 border-white/10 hover:text-white hover:bg-white/[0.1]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <input
                type="text"
                value={seatCode}
                onChange={(e) => setSeatCode(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 4))}
                placeholder="Seat"
                aria-label="Seat number (optional)"
                autoComplete="off"
                className="w-[74px] sm:w-[88px] shrink-0 min-h-[44px] px-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-[16px] sm:text-xs font-mono-tabular font-semibold text-white placeholder:text-[12px] placeholder:text-white/40 placeholder:font-sans focus:outline-none focus:border-[#38BDF8]"
              />
              <DarkDatePicker
                value={departureDate}
                onChange={setDepartureDate}
                ariaLabel="Flight departure date"
              />
            </div>
          </div>

          {/* Exact Departure Time + Quick Sun Windows */}
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ws-exact-dep-time"
                className="text-[11px] font-medium text-white/50"
              >
                Departure Time (for Sun &amp; Lighting)
              </label>
              <input
                id="ws-exact-dep-time"
                type="time"
                value={departureTime}
                onChange={(e) => {
                  if (e.target.value) setDepartureTime(e.target.value);
                }}
                aria-label="Exact departure time"
                className="min-h-[44px] px-2.5 rounded-xl bg-white/[0.07] border border-white/14 text-[16px] sm:text-xs font-mono-tabular font-semibold text-white [color-scheme:dark] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.08]">
              {(
                [
                  { time: '08:00', label: 'Morning', icon: Sun },
                  { time: '12:30', label: 'Midday', icon: Sun },
                  { time: '17:30', label: 'Sunset', icon: Sunset },
                  { time: '22:00', label: 'Night', icon: Moon },
                ] as const
              ).map((slot) => {
                const Icon = slot.icon;
                const active = departureTime === slot.time;
                return (
                  <button
                    key={slot.time}
                    type="button"
                    onClick={() => setDepartureTime(slot.time)}
                    className={`min-h-[44px] sm:min-h-[38px] px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 border transition-all duration-200 active:scale-[0.97] ${
                      active
                        ? 'bg-white/[0.18] border-white/25 text-white shadow-sm'
                        : 'bg-transparent border-transparent text-white/60 hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span>{slot.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 8 Real High-Volume Scenic Routes (> 8.8 Scenic Score · BTS T-100 & OAG Top Corridors) */}
          <div className="min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium text-white/50">
                Popular Scenic Routes (8.8+ Rated)
              </span>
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
              className="w-full min-h-[46px] rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-black font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Building Route Guide</span>
                </>
              ) : (
                <>
                  <MapPin className="w-4 h-4" />
                  <span>Preview Window Seat Guide</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          )}

          {/* Check Flights & Check Starlink External Tools */}
          {(() => {
            const origApt = findAirport(originQuery);
            const destApt = findAirport(destinationQuery);
            const fromCode = origApt?.iata || 'ORD';
            const toCode = destApt?.iata || 'LGA';
            const dateStr = departureDate || formatLocalDateISO();
            const googleFlightsHref =
              origApt && destApt
                ? `https://www.google.com/travel/flights?q=${encodeURIComponent(
                    `Flights from ${origApt.iata} to ${destApt.iata}`
                  )}`
                : 'https://www.google.com/travel/flights';
            const starlinkFinderHref = `https://starlinkfinder.flocrivello.com/#/results?from=${encodeURIComponent(
              fromCode
            )}&to=${encodeURIComponent(toCode)}&d=${encodeURIComponent(dateStr)}&t=ow&a=1&c=economy`;

            return (
              <div className="flex items-center justify-center gap-4 pt-1 text-[11.5px] font-medium text-white/60">
                <a
                  href={googleFlightsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-white transition"
                >
                  <span>Check Flights</span>
                  <ArrowUpRight className="w-3 h-3" />
                </a>
                <span className="text-white/25" aria-hidden="true">·</span>
                <a
                  href={starlinkFinderHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-white transition"
                >
                  <span>Check Starlink</span>
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
            );
          })()}
        </form>
      </div>
    </div>
  );
};
