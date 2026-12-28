import { findAirport } from '../data/airports';
import {
  getAirlineByCode,
  getAirlineByIcao,
  parseFlightCode,
  US_REGIONAL_PARTNERS,
  type ParsedFlightCode,
} from '../data/airlines';
import { resolveAircraftFromIcao } from '../data/aircraftFamilies';
import type { AirportInfo } from '../types/flight';
import { formatLocalDateISO, resolveAirportTimezone } from './flightTime';
import { fetchRichLiveAdsbFix, type RichAdsbFix } from './liveTrackEngine';
import { getCachedGlobalLiveAirliners } from './liveTelemetry';

export type FlightRouteSource = 'live-adsb' | 'adsb.lol' | 'vrs' | 'us-dot' | 'adsbdb';

export type RouteConfidenceLabel =
  | 'Live now'
  | `Flew ${string}`
  | 'Sources agree'
  | 'Likely'
  | 'Check your ticket';

export interface ResolvedFlightRouteCandidate {
  id: string;
  flightNumber: string;
  airlineName: string;
  airlineCode: string;
  origin: AirportInfo;
  destination: AirportInfo;
  sources: FlightRouteSource[];
  confidenceLabel: RouteConfidenceLabel;
  /** Plain-English provenance ("This callsign (RPA5780) flew LGA → MKE 3× this week") */
  howWeKnow: string;
  /** Number of recent flights seen in adsb.lol history */
  seenCount?: number;
  /** ISO YYYY-MM-DD date last flown in adsb.lol history */
  lastSeenDate?: string;
  /** Usual local departure time (HH:MM, 24h) from US DOT / schedule index */
  usualDepartureLocal?: string;
  /** Usual local arrival time (HH:MM, 24h) from US DOT / schedule index */
  usualArrivalLocal?: string;
  /** Historical US DOT on-time arrival percentage (0..100) */
  onTimePct?: number;
  /** Callsign(s) matched (including verified regional partner callsign if applicable) */
  matchedCallsigns: string[];
  /** Most common or live observed ICAO aircraft code (e.g. "B739", "A21N", "E75L") */
  aircraftCode?: string;
  /** Human-readable aircraft type resolved from observed ICAO code */
  aircraftType?: string;
  /** Live ADS-B state if this flight is actively broadcasting right now */
  isLiveNow?: boolean;
  liveAltitudeFt?: number;
  liveGroundSpeedKt?: number;
  liveRegistration?: string;
  liveCallsign?: string;
  liveIcao24?: string;
  /** Internal ranking score (higher = more trustworthy) */
  score: number;
}

export type FlightLookupStatus = 'found' | 'not-found' | 'offline' | 'source-error';

export interface FlightNumberLookupResult {
  status: FlightLookupStatus;
  query: string;
  parsed: ParsedFlightCode | null;
  candidates: ResolvedFlightRouteCandidate[];
  message: string;
  nextStep: string;
  sourcesAttempted: FlightRouteSource[];
  sourcesFailed: FlightRouteSource[];
}

export interface AdsbHistoryAirlineFile {
  airline: string;
  updatedAt: string;
  daysCovered?: number;
  routes: Record<
    string,
    Array<{
      from: string;
      to: string;
      seen: number;
      lastSeen: string;
      callsign?: string;
      ac?: string;
    }>
  >;
}

export interface UsDotAirlineFile {
  airline: string;
  month: string;
  routes: Record<
    string,
    Array<{
      from: string;
      to: string;
      usualDepLocal?: string;
      usualArrLocal?: string;
      onTimePct?: number;
      flights?: number;
    }>
  >;
}

export interface RoutePairFlightOption {
  id: string;
  flightNumber: string;
  callsign: string;
  airlineCode: string;
  airlineName: string;
  originIata: string;
  destinationIata: string;
  usualDepLocal?: string;
  usualArrLocal?: string;
  aircraftCode?: string;
  aircraftType?: string;
  onTimePct?: number;
  seenCount?: number;
  lastSeenDate?: string;
  isLiveNow?: boolean;
  liveAltitudeFt?: number;
  liveRegistration?: string;
  howWeKnow: string;
}

export interface ByOriginRouteIndexFile {
  origin: string;
  updatedAt: string;
  destinations: Record<
    string,
    Array<{
      fn: string;
      cs?: string;
      airline?: string;
      dep?: string;
      arr?: string;
      ac?: string;
      seen?: number;
      lastSeen?: string;
      onTimePct?: number;
    }>
  >;
}

export interface ResolveFlightOptions {
  isOffline?: boolean;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  skipLiveCheck?: boolean;
}

const REMOTE_PAGES_DATA_BASE = 'https://zaksuhar.github.io/window-seat/';

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const historyCache = new Map<string, AdsbHistoryAirlineFile | null>();
const dotCache = new Map<string, UsDotAirlineFile | null>();
const byOriginCache = new Map<string, ByOriginRouteIndexFile | null>();

export function clearFlightResolverCaches(): void {
  historyCache.clear();
  dotCache.clear();
  byOriginCache.clear();
}

export function formatFlewDateLabel(isoDate: string): `Flew ${string}` {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 'Flew recently';
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const mon = SHORT_MONTHS[monthIdx];
  if (!mon || !Number.isFinite(day) || day < 1 || day > 31) return 'Flew recently';
  return `Flew ${mon} ${day}`;
}

export function splitMultiStopLegs(rawCodes: string | string[]): Array<{ from: string; to: string }> {
  const list = Array.isArray(rawCodes)
    ? rawCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
    : rawCodes
        .split(/[-→>,/\s]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
  if (list.length < 2) return [];

  const legs: Array<{ from: string; to: string }> = [];
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (a && b && a !== b) {
      legs.push({ from: a, to: b });
    }
  }
  return legs;
}

/**
 * Chooses today's local date in the origin timezone unless today's scheduled flight departed
 * more than 8 hours ago (already completed earlier in the day). Never rolls evening flights
 * or delayed/in-flight day-of searches prematurely to tomorrow!
 */
export function suggestDateForUsualTime(
  usualDepLocal: string | undefined,
  originTz: string,
  now: Date = new Date(),
  isLiveNow = false
): string {
  const todayInOrigin = formatDateInTimeZone(now, originTz);
  if (!usualDepLocal) return todayInOrigin;
  const m = usualDepLocal.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return todayInOrigin;
  const targetMin = Number(m[1]) * 60 + Number(m[2]);

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: originTz,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const min = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const nowMin = h * 60 + min;

    if (isLiveNow) {
      // If a late-evening flight (>= 4 PM local) is still airborne shortly after midnight (< 6 AM local),
      // its departure date in originTz was yesterday evening — never 20 hours in the future!
      if (targetMin >= 16 * 60 && nowMin < 6 * 60) {
        const yesterday = new Date(now.getTime() - 86_400_000);
        return formatDateInTimeZone(yesterday, originTz);
      }
      return todayInOrigin;
    }

    // Only roll to tomorrow once today's scheduled flight window (> 3 hours past departure) has completed
    if (nowMin > targetMin + 180) {
      const tomorrow = new Date(now.getTime() + 86_400_000);
      return formatDateInTimeZone(tomorrow, originTz);
    }
  } catch {
    // fallback to local calendar date
  }
  return todayInOrigin;
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const mo = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && mo && d) return `${y}-${mo}-${d}`;
  } catch {
    // fallback
  }
  return formatLocalDateISO(date);
}

type JsonFetchResult<T> =
  | { ok: true; data: T; notFound?: false; failed?: false }
  | { ok: false; data?: undefined; notFound?: boolean; failed: boolean };

async function fetchJsonWithTimeout<T>(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number
): Promise<JsonFetchResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (res.status === 404) {
      return { ok: false, notFound: true, failed: false };
    }
    if (!res.ok) {
      return { ok: false, failed: true };
    }
    const ct = res.headers?.get?.('content-type') || '';
    if (ct.includes('text/html')) {
      // SPA dev server returned index.html for missing local static file -> treat as 404
      return { ok: false, notFound: true, failed: false };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, failed: true };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStaticRouteJson<T>(
  relativePath: string,
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<JsonFetchResult<T>> {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const localUrl = `${cleanBase}${relativePath}`;
  const first = await fetchJsonWithTimeout<T>(fetchImpl, localUrl, timeoutMs);
  if (first.ok) return first;

  // When running locally (`localhost` / `127.0.0.1`) without local 30-day route archives,
  // seamlessly fall back to the deployed CORS-open GitHub Pages static dataset!
  const allowRemoteFallback =
    typeof window !== 'undefined' &&
    (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1') &&
    !localUrl.startsWith(REMOTE_PAGES_DATA_BASE);

  if (allowRemoteFallback) {
    return fetchJsonWithTimeout<T>(fetchImpl, `${REMOTE_PAGES_DATA_BASE}${relativePath}`, timeoutMs);
  }
  return first;
}

function resolveAirportFromCode(
  code: string,
  fallback?: {
    iata?: string;
    icao?: string;
    name?: string;
    city?: string;
    country?: string;
    lat?: number;
    lon?: number;
  }
): AirportInfo | null {
  const known = findAirport(code);
  if (known) return known;
  if (fallback?.iata) {
    const byIata = findAirport(fallback.iata);
    if (byIata) return byIata;
  }
  if (fallback?.icao) {
    const byIcao = findAirport(fallback.icao);
    if (byIcao) return byIcao;
  }
  if (
    fallback &&
    typeof fallback.lat === 'number' &&
    typeof fallback.lon === 'number' &&
    Number.isFinite(fallback.lat) &&
    Number.isFinite(fallback.lon)
  ) {
    const iata = (fallback.iata || code).toUpperCase().slice(0, 3);
    return {
      iata,
      icao: (fallback.icao || code).toUpperCase(),
      name: fallback.name || iata,
      city: fallback.city || fallback.name || iata,
      country: fallback.country || '',
      lat: fallback.lat,
      lon: fallback.lon,
      timezone: resolveAirportTimezone(fallback.lat, fallback.lon),
    };
  }
  return null;
}

async function loadAirlineHistoryFile(
  carrierKey: string,
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ data: AdsbHistoryAirlineFile | null; failed: boolean }> {
  const key = carrierKey.toUpperCase();
  if (historyCache.has(key)) {
    return { data: historyCache.get(key) ?? null, failed: false };
  }
  const res = await fetchStaticRouteJson<AdsbHistoryAirlineFile>(
    `data/flight-routes/adsblol/${encodeURIComponent(key)}.json`,
    baseUrl,
    fetchImpl,
    timeoutMs
  );
  if (res.ok) {
    historyCache.set(key, res.data);
    return { data: res.data, failed: false };
  }
  if (res.notFound) {
    historyCache.set(key, null);
    return { data: null, failed: false };
  }
  return { data: null, failed: true };
}

async function loadAirlineDotFile(
  iataCarrier: string,
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ data: UsDotAirlineFile | null; failed: boolean }> {
  const key = iataCarrier.toUpperCase();
  if (dotCache.has(key)) {
    return { data: dotCache.get(key) ?? null, failed: false };
  }
  const res = await fetchStaticRouteJson<UsDotAirlineFile>(
    `data/flight-routes/dot/${encodeURIComponent(key)}.json`,
    baseUrl,
    fetchImpl,
    timeoutMs
  );
  if (res.ok) {
    dotCache.set(key, res.data);
    return { data: res.data, failed: false };
  }
  if (res.notFound) {
    dotCache.set(key, null);
    return { data: null, failed: false };
  }
  return { data: null, failed: true };
}

interface VrsRoutePayload {
  callsign?: string;
  _airport_codes_iata?: string;
  airport_codes?: string;
  plausible?: number;
  _airports?: Array<{
    iata?: string;
    icao?: string;
    name?: string;
    location?: string;
    countryiso2?: string;
    lat?: number;
    lon?: number;
  }>;
}

async function fetchVrsLegs(
  callsign: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{
  legs: Array<{ origin: AirportInfo; destination: AirportInfo }>;
  failed: boolean;
}> {
  const cs = callsign.trim().toUpperCase();
  if (cs.length < 3) return { legs: [], failed: false };
  const prefix2 = cs.slice(0, 2);
  const url = `https://vrs-standing-data.adsb.lol/routes/${encodeURIComponent(prefix2)}/${encodeURIComponent(cs)}.json`;
  const res = await fetchJsonWithTimeout<VrsRoutePayload>(fetchImpl, url, timeoutMs);
  if (!res.ok) {
    return { legs: [], failed: res.failed };
  }

  const payload = res.data;
  const airportByCode = new Map<
    string,
    {
      iata?: string;
      icao?: string;
      name?: string;
      city?: string;
      country?: string;
      lat?: number;
      lon?: number;
    }
  >();
  for (const a of payload._airports ?? []) {
    const meta = {
      iata: a.iata,
      icao: a.icao,
      name: a.name,
      city: a.location,
      country: a.countryiso2,
      lat: a.lat,
      lon: a.lon,
    };
    if (a.iata) airportByCode.set(a.iata.toUpperCase(), meta);
    if (a.icao) airportByCode.set(a.icao.toUpperCase(), meta);
  }

  const rawRoute =
    payload._airport_codes_iata ||
    payload.airport_codes ||
    (payload._airports?.map((a) => a.iata || a.icao || '').filter(Boolean) ?? []);
  const rawLegs = splitMultiStopLegs(rawRoute);
  const legs: Array<{ origin: AirportInfo; destination: AirportInfo }> = [];
  for (const leg of rawLegs) {
    const o = resolveAirportFromCode(leg.from, airportByCode.get(leg.from));
    const d = resolveAirportFromCode(leg.to, airportByCode.get(leg.to));
    if (o && d && o.iata !== d.iata) {
      legs.push({ origin: o, destination: d });
    }
  }
  return { legs, failed: false };
}

interface AdsbdbPayload {
  response?: {
    flightroute?: {
      airline?: { name?: string };
      origin?: {
        iata_code?: string;
        icao_code?: string;
        name?: string;
        municipality?: string;
        country_iso_name?: string;
        latitude?: number;
        longitude?: number;
      };
      destination?: {
        iata_code?: string;
        icao_code?: string;
        name?: string;
        municipality?: string;
        country_iso_name?: string;
        latitude?: number;
        longitude?: number;
      };
    };
  };
}

async function fetchAdsbdbRoute(
  callsign: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{
  route: { origin: AirportInfo; destination: AirportInfo; airlineName?: string } | null;
  failed: boolean;
}> {
  const url = `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`;
  const res = await fetchJsonWithTimeout<AdsbdbPayload>(fetchImpl, url, timeoutMs);
  if (!res.ok) {
    return { route: null, failed: res.failed };
  }
  const fr = res.data.response?.flightroute;
  if (!fr?.origin || !fr?.destination) return { route: null, failed: false };
  const origin = resolveAirportFromCode(fr.origin.iata_code || fr.origin.icao_code || '', {
    iata: fr.origin.iata_code,
    icao: fr.origin.icao_code,
    name: fr.origin.name,
    city: fr.origin.municipality,
    country: fr.origin.country_iso_name,
    lat: fr.origin.latitude,
    lon: fr.origin.longitude,
  });
  const destination = resolveAirportFromCode(
    fr.destination.iata_code || fr.destination.icao_code || '',
    {
      iata: fr.destination.iata_code,
      icao: fr.destination.icao_code,
      name: fr.destination.name,
      city: fr.destination.municipality,
      country: fr.destination.country_iso_name,
      lat: fr.destination.latitude,
      lon: fr.destination.longitude,
    }
  );
  if (!origin || !destination || origin.iata === destination.iata) {
    return { route: null, failed: false };
  }
  return {
    route: { origin, destination, airlineName: fr.airline?.name },
    failed: false,
  };
}

function isLiveFixInsideRouteBox(fix: RichAdsbFix, origin: AirportInfo, dest: AirportInfo): boolean {
  const minLat = Math.min(origin.lat, dest.lat) - 5.5;
  const maxLat = Math.max(origin.lat, dest.lat) + 5.5;
  const minLon = Math.min(origin.lon, dest.lon) - 7.0;
  const maxLon = Math.max(origin.lon, dest.lon) + 7.0;
  return fix.lat >= minLat && fix.lat <= maxLat && fix.lon >= minLon && fix.lon <= maxLon;
}

/**
 * Resolves a flight number (e.g. "DL 5780", "RPA5780", "AS 1067") across live & historical free sources:
 * 0. Live ADS-B transponder check (`DAL5780,EDV5780,RPA5780,SKW5780` in 1 batch)
 * 1. adsb.lol 30-day rolling flown history (mainline + ALL regional partners, never discarded when DOT lags!)
 * 2. US DOT BTS historical schedules (usual local times & on-time %)
 * 3. VRS standing route data
 * 4. adsbdb (strictly last-resort fallback ONLY when 1–3 return zero routes!)
 */
export async function resolveFlightNumber(
  rawQuery: string,
  options: ResolveFlightOptions = {}
): Promise<FlightNumberLookupResult> {
  const query = rawQuery.trim();
  const parsed = parseFlightCode(query);
  if (!parsed) {
    return {
      status: 'not-found',
      query,
      parsed: null,
      candidates: [],
      message: 'Enter a flight number like DL 5780 or AS 1067.',
      nextStep: 'Or choose your departure and arrival airports below.',
      sourcesAttempted: [],
      sourcesFailed: [],
    };
  }

  const isOffline =
    options.isOffline ??
    (typeof navigator !== 'undefined' ? navigator.onLine === false : false);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl =
    options.baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  const timeoutMs = options.timeoutMs ?? 3800;

  if (isOffline) {
    return {
      status: 'offline',
      query: parsed.display,
      parsed,
      candidates: [],
      message: `You're offline, so we can't look up ${parsed.display} right now.`,
      nextStep: 'Pick your From and To airports below — route guides work 100% offline.',
      sourcesAttempted: [],
      sourcesFailed: [],
    };
  }

  const sourcesAttempted: FlightRouteSource[] = ['adsb.lol', 'vrs', 'us-dot', 'adsbdb'];
  const sourcesFailed = new Set<FlightRouteSource>();

  const partnerIcaos =
    parsed.number.length >= 3 ? US_REGIONAL_PARTNERS[parsed.iata] ?? [] : [];
  const historyCarrierKeys = Array.from(new Set([parsed.icao, ...partnerIcaos]));

  const shouldCheckLive =
    !options.skipLiveCheck &&
    options.fetchImpl === undefined; // Skip live proxy calls inside isolated unit-test mocks

  // Query live ADS-B + static history + DOT + VRS + adsbdb in parallel
  const [liveFix, historyResults, dotResult, vrsPrimary, vrsPartners, adsbdbPrimary] =
    await Promise.all([
      shouldCheckLive
        ? fetchRichLiveAdsbFix(parsed.display, false).catch(() => null)
        : Promise.resolve(null),
      Promise.all(
        historyCarrierKeys.map(async (carrierIcao) => ({
          carrierIcao,
          isPartner: carrierIcao !== parsed.icao,
          res: await loadAirlineHistoryFile(carrierIcao, baseUrl, fetchImpl, timeoutMs),
        }))
      ),
      loadAirlineDotFile(parsed.iata, baseUrl, fetchImpl, timeoutMs),
      fetchVrsLegs(parsed.primaryCallsign, fetchImpl, timeoutMs),
      Promise.all(
        partnerIcaos.map(async (partnerIcao) => ({
          callsign: `${partnerIcao}${parsed.number}`,
          res: await fetchVrsLegs(`${partnerIcao}${parsed.number}`, fetchImpl, timeoutMs),
        }))
      ),
      fetchAdsbdbRoute(parsed.primaryCallsign, fetchImpl, timeoutMs),
    ]);

  if (historyResults.every((h) => h.res.failed)) sourcesFailed.add('adsb.lol');
  if (vrsPrimary.failed && vrsPartners.every((v) => v.res.failed)) sourcesFailed.add('vrs');
  if (dotResult.failed) sourcesFailed.add('us-dot');
  if (adsbdbPrimary.failed) sourcesFailed.add('adsbdb');

  const dotEntries = dotResult.data?.routes?.[parsed.number] ?? [];
  const dotRouteKeys = new Set<string>();
  const dotByRouteKey = new Map<
    string,
    { usualDepLocal?: string; usualArrLocal?: string; onTimePct?: number; flights?: number }
  >();
  for (const row of dotEntries) {
    const o = resolveAirportFromCode(row.from);
    const d = resolveAirportFromCode(row.to);
    if (!o || !d || o.iata === d.iata) continue;
    const rKey = `${o.iata}-${d.iata}`;
    dotRouteKeys.add(rKey);
    const prev = dotByRouteKey.get(rKey);
    if (!prev || (row.flights ?? 0) > (prev.flights ?? 0)) {
      dotByRouteKey.set(rKey, row);
    }
  }

  interface AggregatedCandidate {
    origin: AirportInfo;
    destination: AirportInfo;
    sources: Set<FlightRouteSource>;
    matchedCallsigns: Set<string>;
    seenCount: number;
    lastSeenDate?: string;
    usualDepartureLocal?: string;
    usualArrivalLocal?: string;
    onTimePct?: number;
    airlineName: string;
    fromPartnerOnly: boolean;
    dotVerifiedPartner: boolean;
    aircraftCode?: string;
  }

  const byRoute = new Map<string, AggregatedCandidate>();
  const ensureCandidate = (
    origin: AirportInfo,
    destination: AirportInfo,
    callsign: string,
    isPartner: boolean,
    airlineNameOverride?: string
  ): AggregatedCandidate => {
    const key = `${origin.iata}-${destination.iata}`;
    let existing = byRoute.get(key);
    if (!existing) {
      const dotMeta = dotByRouteKey.get(key);
      existing = {
        origin,
        destination,
        sources: new Set<FlightRouteSource>(),
        matchedCallsigns: new Set<string>(),
        seenCount: 0,
        usualDepartureLocal: dotMeta?.usualDepLocal,
        usualArrivalLocal: dotMeta?.usualArrLocal,
        onTimePct: dotMeta?.onTimePct,
        airlineName:
          airlineNameOverride ||
          getAirlineByCode(parsed.iata)?.name ||
          parsed.airlineName,
        fromPartnerOnly: isPartner,
        dotVerifiedPartner: !isPartner || dotRouteKeys.has(key),
      };
      byRoute.set(key, existing);
    } else {
      if (!isPartner) existing.fromPartnerOnly = false;
      if (!isPartner || dotRouteKeys.has(key)) existing.dotVerifiedPartner = true;
    }
    existing.matchedCallsigns.add(callsign);
    return existing;
  };

  // Source 1: adsb.lol daily history (Mainline + ALL Regional Partners!)
  // Critical fix: NEVER drop regional partner routes (`RPA5780` LGA->MKE, `SKW*`, `EDV*`) when DOT is missing or 2 months behind!
  for (const hr of historyResults) {
    const file = hr.res.data;
    if (!file?.routes) continue;
    const callsign = `${hr.carrierIcao}${parsed.number}`;
    const entries = file.routes[callsign] ?? file.routes[parsed.number] ?? [];
    for (const item of entries) {
      const o = resolveAirportFromCode(item.from);
      const d = resolveAirportFromCode(item.to);
      if (!o || !d || o.iata === d.iata) continue;
      const rKey = `${o.iata}-${d.iata}`;
      const seen = Math.max(1, item.seen || 1);
      const isLiveMatchingPartner = Boolean(
        liveFix && liveFix.callsign === callsign && isLiveFixInsideRouteBox(liveFix, o, d)
      );
      // When DOT explicitly lists routes for this flight #, verify partner matches against DOT (unless live airborne now);
      // when DOT is unavailable/empty for this flight #, accept the partner's observed flown route!
      if (
        hr.isPartner &&
        dotRouteKeys.size > 0 &&
        !dotRouteKeys.has(rKey) &&
        !isLiveMatchingPartner
      ) {
        continue;
      }
      const agg = ensureCandidate(o, d, item.callsign || callsign, hr.isPartner);
      agg.sources.add('adsb.lol');
      agg.seenCount += seen;
      if (!agg.lastSeenDate || item.lastSeen > agg.lastSeenDate) {
        agg.lastSeenDate = item.lastSeen;
      }
      if (item.ac && !agg.aircraftCode) {
        agg.aircraftCode = item.ac.trim().toUpperCase();
      }
    }
  }

  // Source 2: VRS standing data
  for (const leg of vrsPrimary.legs) {
    const agg = ensureCandidate(leg.origin, leg.destination, parsed.primaryCallsign, false);
    agg.sources.add('vrs');
  }
  for (const vp of vrsPartners) {
    for (const leg of vp.res.legs) {
      const rKey = `${leg.origin.iata}-${leg.destination.iata}`;
      if (dotRouteKeys.size > 0 && !dotRouteKeys.has(rKey) && byRoute.size > 0) continue;
      const agg = ensureCandidate(leg.origin, leg.destination, vp.callsign, true);
      agg.sources.add('vrs');
    }
  }

  // Source 3: US DOT historical schedules
  for (const row of dotEntries) {
    const o = resolveAirportFromCode(row.from);
    const d = resolveAirportFromCode(row.to);
    if (!o || !d || o.iata === d.iata) continue;
    const agg = ensureCandidate(o, d, parsed.primaryCallsign, false);
    agg.sources.add('us-dot');
    if (row.usualDepLocal && !agg.usualDepartureLocal) agg.usualDepartureLocal = row.usualDepLocal;
    if (row.usualArrLocal && !agg.usualArrivalLocal) agg.usualArrivalLocal = row.usualArrLocal;
    if (typeof row.onTimePct === 'number' && agg.onTimePct === undefined) {
      agg.onTimePct = row.onTimePct;
    }
  }

  // Source 4: adsbdb ONLY as last-resort fallback (or tie-breaker on an ALREADY matched route)
  // Never let stale years-old adsbdb routes (`DCA->JFK`) pollute real flown `adsb.lol`/`DOT` routes!
  if (adsbdbPrimary.route) {
    const { origin, destination, airlineName } = adsbdbPrimary.route;
    const adsbdbKey = `${origin.iata}-${destination.iata}`;
    if (byRoute.size === 0 || byRoute.has(adsbdbKey)) {
      const agg = ensureCandidate(origin, destination, parsed.primaryCallsign, false, airlineName);
      agg.sources.add('adsbdb');
    }
  }

  const candidates: ResolvedFlightRouteCandidate[] = [];
  for (const [key, agg] of byRoute.entries()) {
    const matchesLive = Boolean(
      liveFix &&
        (agg.matchedCallsigns.has(liveFix.callsign) || byRoute.size === 1) &&
        isLiveFixInsideRouteBox(liveFix, agg.origin, agg.destination)
    );
    if (matchesLive) {
      agg.sources.add('live-adsb');
      if (liveFix?.aircraftCode) agg.aircraftCode = liveFix.aircraftCode;
    }

    const sources: FlightRouteSource[] = (
      ['live-adsb', 'adsb.lol', 'vrs', 'us-dot', 'adsbdb'] as const
    ).filter((s) => agg.sources.has(s));

    let score = 0;
    if (matchesLive) score += 260;
    if (agg.sources.has('adsb.lol')) {
      score += (agg.dotVerifiedPartner ? 105 : 78) + Math.min(35, agg.seenCount * 3);
    }
    if (agg.sources.has('vrs')) score += 45;
    if (agg.sources.has('us-dot')) score += 42;
    if (agg.sources.has('adsbdb')) score += 12;
    if (sources.length >= 2) score += 22;

    let confidenceLabel: RouteConfidenceLabel;
    if (matchesLive) {
      confidenceLabel = 'Live now';
    } else if (agg.sources.has('adsb.lol') && agg.lastSeenDate) {
      confidenceLabel = formatFlewDateLabel(agg.lastSeenDate);
    } else if (sources.length >= 2) {
      confidenceLabel = 'Sources agree';
    } else if (agg.sources.has('vrs') || agg.sources.has('us-dot')) {
      confidenceLabel = 'Likely';
    } else {
      confidenceLabel = 'Check your ticket';
    }

    const primaryCs = Array.from(agg.matchedCallsigns)[0] || parsed.primaryCallsign;
    let howWeKnow = 'Matched historical airline route filings';
    if (matchesLive && liveFix) {
      howWeKnow = `Live ADS-B transponder (${liveFix.callsign}${liveFix.registration ? ` · ${liveFix.registration}` : ''}) broadcasting now`;
    } else if (agg.sources.has('adsb.lol') && agg.seenCount > 0) {
      howWeKnow = `Callsign ${primaryCs} flew ${agg.origin.iata} → ${agg.destination.iata} ${agg.seenCount}× in recent ADS-B history`;
    } else if (agg.sources.has('us-dot')) {
      howWeKnow = `Scheduled in US DOT carrier records${agg.onTimePct !== undefined ? ` (${Math.round(agg.onTimePct)}% on-time)` : ''}`;
    } else if (agg.sources.has('vrs')) {
      howWeKnow = `Listed in VRS standing callsign directory (${primaryCs})`;
    }

    const resolvedAc = resolveAircraftFromIcao(agg.aircraftCode);
    candidates.push({
      id: `${parsed.iata}${parsed.number}-${key}`,
      flightNumber: parsed.display,
      airlineName: agg.airlineName,
      airlineCode: parsed.iata,
      origin: agg.origin,
      destination: agg.destination,
      sources,
      confidenceLabel,
      howWeKnow,
      seenCount: agg.seenCount > 0 ? agg.seenCount : undefined,
      lastSeenDate: agg.lastSeenDate,
      usualDepartureLocal: agg.usualDepartureLocal,
      usualArrivalLocal: agg.usualArrivalLocal,
      onTimePct: agg.onTimePct,
      matchedCallsigns: Array.from(agg.matchedCallsigns),
      aircraftCode: agg.aircraftCode,
      aircraftType: resolvedAc?.name,
      isLiveNow: matchesLive || undefined,
      liveAltitudeFt: matchesLive ? liveFix?.altitudeFt : undefined,
      liveGroundSpeedKt: matchesLive ? liveFix?.groundSpeedKt : undefined,
      liveRegistration: matchesLive ? liveFix?.registration : undefined,
      liveCallsign: matchesLive ? liveFix?.callsign : undefined,
      liveIcao24: matchesLive ? liveFix?.icao24 : undefined,
      score,
    });
  }

  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      (b.seenCount ?? 0) - (a.seenCount ?? 0) ||
      (b.lastSeenDate ?? '').localeCompare(a.lastSeenDate ?? '')
  );

  if (candidates.length > 0) {
    return {
      status: 'found',
      query: parsed.display,
      parsed,
      candidates,
      message:
        candidates.length === 1
          ? `Found route for ${parsed.display}.`
          : `Found ${candidates.length} routes for ${parsed.display} — tap yours to open.`,
      nextStep: 'Tap to open route preview immediately.',
      sourcesAttempted,
      sourcesFailed: Array.from(sourcesFailed),
    };
  }

  const allLiveSourcesFailed =
    sourcesFailed.has('vrs') && sourcesFailed.has('adsbdb');
  if (allLiveSourcesFailed) {
    return {
      status: 'source-error',
      query: parsed.display,
      parsed,
      candidates: [],
      message: `Flight route sources aren't responding right now for ${parsed.display}.`,
      nextStep: 'Pick your From and To airports directly below to open your route.',
      sourcesAttempted,
      sourcesFailed: Array.from(sourcesFailed),
    };
  }

  return {
    status: 'not-found',
    query: parsed.display,
    parsed,
    candidates: [],
    message: `No recent route found for ${parsed.display}.`,
    nextStep: 'Choose your From and To airports below — we’ll keep your flight number attached.',
    sourcesAttempted,
    sourcesFailed: Array.from(sourcesFailed),
  };
}

const MAJOR_DOT_CARRIERS = ['DL', 'AA', 'UA', 'WN', 'AS', 'B6', 'HA', 'NK', 'F9', 'G4'];
const MAJOR_ADSB_CARRIERS = [
  'DAL', 'AAL', 'UAL', 'SWA', 'ASA', 'JBU', 'HAL', 'RPA', 'SKW', 'EDV', 'ENY', 'JIA', 'PDT',
  'BAW', 'DLH', 'AFR', 'KLM', 'ACA', 'ANZ', 'QFA', 'JAL', 'ANA', 'UAE', 'SIA',
];

const REGIONAL_TO_MAINLINE_IATA: Record<string, string> = {
  RPA: 'DL',
  EDV: 'DL',
  SKW: 'UA',
  ENY: 'AA',
  JIA: 'AA',
  PDT: 'AA',
  GJS: 'UA',
  ASH: 'UA',
  QXE: 'AS',
};

/**
 * Day-Of Airport Code Picker Engine (`FROM: LGA` -> `TO: MKE`):
 * Discovers real flights operating between `originIata` and `destIata` today by combining:
 *   1. Pre-built `/data/flight-routes/by-origin/{ORIG}.json` (fast single-file index when present)
 *   2. Carrier DOT & adsb.lol tables (`DL.json`, `RPA.json`, `UA.json`, `AA.json`, etc.)
 *   3. Currently airborne live aircraft (`getCachedGlobalLiveAirliners()`) matching any discovered flight!
 */
export async function resolveFlightsForAirportPair(
  originIata: string,
  destIata: string,
  options: ResolveFlightOptions = {}
): Promise<RoutePairFlightOption[]> {
  const orig = originIata.trim().toUpperCase();
  const dest = destIata.trim().toUpperCase();
  if (orig.length !== 3 || dest.length !== 3 || orig === dest) return [];

  const isOffline =
    options.isOffline ??
    (typeof navigator !== 'undefined' ? navigator.onLine === false : false);
  if (isOffline) return [];

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl =
    options.baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  const timeoutMs = options.timeoutMs ?? 3500;

  const liveByCallsign = new Map(
    getCachedGlobalLiveAirliners().map((p) => [p.callsign.toUpperCase(), p])
  );

  const byFlightNum = new Map<string, RoutePairFlightOption>();

  const upsertOption = (opt: RoutePairFlightOption) => {
    const key = opt.flightNumber.replace(/\s+/g, '').toUpperCase();
    const prev = byFlightNum.get(key);
    if (!prev) {
      byFlightNum.set(key, opt);
      return;
    }
    byFlightNum.set(key, {
      ...prev,
      usualDepLocal: prev.usualDepLocal || opt.usualDepLocal,
      usualArrLocal: prev.usualArrLocal || opt.usualArrLocal,
      aircraftCode: opt.aircraftCode || prev.aircraftCode,
      aircraftType: opt.aircraftType || prev.aircraftType,
      onTimePct: prev.onTimePct ?? opt.onTimePct,
      seenCount: Math.max(prev.seenCount ?? 0, opt.seenCount ?? 0) || undefined,
      lastSeenDate:
        opt.lastSeenDate && (!prev.lastSeenDate || opt.lastSeenDate > prev.lastSeenDate)
          ? opt.lastSeenDate
          : prev.lastSeenDate,
      isLiveNow: prev.isLiveNow || opt.isLiveNow,
      liveAltitudeFt: prev.liveAltitudeFt ?? opt.liveAltitudeFt,
      liveRegistration: prev.liveRegistration ?? opt.liveRegistration,
      callsign: opt.isLiveNow ? opt.callsign : prev.callsign,
      howWeKnow: opt.isLiveNow ? opt.howWeKnow : prev.seenCount ? prev.howWeKnow : opt.howWeKnow,
    });
  };

  // 1. Try fast per-origin index file (`/data/flight-routes/by-origin/{ORIG}.json`)
  let indexFile = byOriginCache.get(orig);
  if (indexFile === undefined) {
    const idxRes = await fetchStaticRouteJson<ByOriginRouteIndexFile>(
      `data/flight-routes/by-origin/${encodeURIComponent(orig)}.json`,
      baseUrl,
      fetchImpl,
      timeoutMs
    );
    indexFile = idxRes.ok ? idxRes.data : null;
    byOriginCache.set(orig, indexFile);
  }

  if (indexFile?.destinations?.[dest]) {
    for (const row of indexFile.destinations[dest]) {
      const parsed = parseFlightCode(row.fn);
      const airlineCode = row.airline || parsed?.iata || row.fn.slice(0, 2);
      const airlineMeta = getAirlineByCode(airlineCode);
      const cs = (row.cs || parsed?.primaryCallsign || row.fn.replace(/\s+/g, '')).toUpperCase();
      const liveHit = liveByCallsign.get(cs);
      const acCode = liveHit?.aircraftType || row.ac;
      const acMeta = resolveAircraftFromIcao(acCode);
      upsertOption({
        id: `${orig}-${dest}-${row.fn.replace(/\s+/g, '')}`,
        flightNumber: parsed?.display || row.fn,
        callsign: cs,
        airlineCode,
        airlineName: airlineMeta?.name || airlineCode,
        originIata: orig,
        destinationIata: dest,
        usualDepLocal: row.dep,
        usualArrLocal: row.arr,
        aircraftCode: acCode,
        aircraftType: acMeta?.name,
        onTimePct: row.onTimePct,
        seenCount: row.seen,
        lastSeenDate: row.lastSeen,
        isLiveNow: Boolean(liveHit),
        liveAltitudeFt: liveHit?.altitudeFt,
        liveRegistration: liveHit?.registration,
        howWeKnow: liveHit
          ? `Live ADS-B (${cs}) airborne now`
          : row.seen
          ? `Flew ${orig} → ${dest} ${row.seen}× recently`
          : `Scheduled ${orig} → ${dest}`,
      });
    }
  }

  // 2. If index file wasn't available or had < 2 flights, scan cached/deployed DOT + adsb.lol carrier tables
  if (byFlightNum.size < 2) {
    const [dotFiles, adsbFiles] = await Promise.all([
      Promise.all(
        MAJOR_DOT_CARRIERS.map(async (iata) => ({
          iata,
          res: await loadAirlineDotFile(iata, baseUrl, fetchImpl, timeoutMs),
        }))
      ),
      Promise.all(
        MAJOR_ADSB_CARRIERS.map(async (icao) => ({
          icao,
          res: await loadAirlineHistoryFile(icao, baseUrl, fetchImpl, timeoutMs),
        }))
      ),
    ]);

    for (const { iata, res } of dotFiles) {
      if (!res.data?.routes) continue;
      const airlineMeta = getAirlineByCode(iata);
      for (const [fnum, list] of Object.entries(res.data.routes)) {
        for (const entry of list) {
          if (entry.from !== orig || entry.to !== dest) continue;
          const display = `${iata} ${fnum}`;
          const candidates = [
            `${airlineMeta?.icao || iata}${fnum}`,
            ...(US_REGIONAL_PARTNERS[iata] || []).map((p) => `${p}${fnum}`),
          ];
          const liveHit = candidates.map((c) => liveByCallsign.get(c)).find(Boolean);
          const acMeta = resolveAircraftFromIcao(liveHit?.aircraftType);
          upsertOption({
            id: `${orig}-${dest}-${iata}${fnum}`,
            flightNumber: display,
            callsign: liveHit?.callsign || candidates[0],
            airlineCode: iata,
            airlineName: airlineMeta?.name || iata,
            originIata: orig,
            destinationIata: dest,
            usualDepLocal: entry.usualDepLocal,
            usualArrLocal: entry.usualArrLocal,
            aircraftCode: liveHit?.aircraftType,
            aircraftType: acMeta?.name,
            onTimePct: entry.onTimePct,
            isLiveNow: Boolean(liveHit),
            liveAltitudeFt: liveHit?.altitudeFt,
            liveRegistration: liveHit?.registration,
            howWeKnow: liveHit
              ? `Live ADS-B (${liveHit.callsign}) airborne now`
              : `Scheduled in US DOT filings${entry.onTimePct !== undefined ? ` (${Math.round(entry.onTimePct)}% on-time)` : ''}`,
          });
        }
      }
    }

    for (const { icao, res } of adsbFiles) {
      if (!res.data?.routes) continue;
      const directAirline = getAirlineByIcao(icao);
      for (const [csKey, list] of Object.entries(res.data.routes)) {
        for (const entry of list) {
          if (entry.from !== orig || entry.to !== dest) continue;
          const digits = csKey.replace(/^[A-Z]{3}/, '');
          if (!digits) continue;
          // Map regional callsigns (e.g. RPA5780) to their mainline flight if DOT already matched it, or show carrier code
          let matchedMainlineIata = directAirline?.iata;
          for (const mIata of ['DL', 'AA', 'UA', 'AS']) {
            if ((US_REGIONAL_PARTNERS[mIata] || []).includes(icao)) {
              if (byFlightNum.has(`${mIata}${digits}`)) {
                matchedMainlineIata = mIata;
                break;
              }
            }
          }
          const finalIata = matchedMainlineIata || REGIONAL_TO_MAINLINE_IATA[icao] || directAirline?.iata || icao;
          const finalMeta = getAirlineByCode(finalIata) || directAirline;
          const display = `${finalIata} ${digits}`;
          const liveHit = liveByCallsign.get(csKey.toUpperCase());
          const acCode = liveHit?.aircraftType || entry.ac;
          const acMeta = resolveAircraftFromIcao(acCode);
          upsertOption({
            id: `${orig}-${dest}-${finalIata}${digits}`,
            flightNumber: display,
            callsign: csKey.toUpperCase(),
            airlineCode: finalIata,
            airlineName: finalMeta?.name || finalIata,
            originIata: orig,
            destinationIata: dest,
            aircraftCode: acCode,
            aircraftType: acMeta?.name,
            seenCount: entry.seen,
            lastSeenDate: entry.lastSeen,
            isLiveNow: Boolean(liveHit),
            liveAltitudeFt: liveHit?.altitudeFt,
            liveRegistration: liveHit?.registration,
            howWeKnow: liveHit
              ? `Live ADS-B (${csKey}) airborne now`
              : `Callsign ${csKey} flew ${orig} → ${dest} ${entry.seen}× recently`,
          });
        }
      }
    }
  }

  const results = Array.from(byFlightNum.values());
  results.sort((a, b) => {
    if (Boolean(a.isLiveNow) !== Boolean(b.isLiveNow)) return a.isLiveNow ? -1 : 1;
    if (a.usualDepLocal && b.usualDepLocal && a.usualDepLocal !== b.usualDepLocal) {
      return a.usualDepLocal.localeCompare(b.usualDepLocal);
    }
    return (b.seenCount ?? 0) - (a.seenCount ?? 0);
  });
  return results.slice(0, 14);
}
