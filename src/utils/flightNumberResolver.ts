import { findAirport } from '../data/airports';
import {
  getAirlineByCode,
  parseFlightCode,
  US_REGIONAL_PARTNERS,
  type ParsedFlightCode,
} from '../data/airlines';
import { resolveAircraftFromIcao } from '../data/aircraftFamilies';
import type { AirportInfo } from '../types/flight';
import { formatLocalDateISO, resolveAirportTimezone } from './flightTime';

export type FlightRouteSource = 'adsb.lol' | 'vrs' | 'us-dot' | 'adsbdb';

export type RouteConfidenceLabel =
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
  /** Number of recent flights seen in adsb.lol history */
  seenCount?: number;
  /** ISO YYYY-MM-DD date last flown in adsb.lol history */
  lastSeenDate?: string;
  /** Usual local departure time (HH:MM, 24h) from US DOT historical data */
  usualDepartureLocal?: string;
  /** Usual local arrival time (HH:MM, 24h) from US DOT historical data */
  usualArrivalLocal?: string;
  /** Historical US DOT on-time arrival percentage (0..100) */
  onTimePct?: number;
  /** Callsign(s) matched (including verified regional partner callsign if applicable) */
  matchedCallsigns: string[];
  /** Most common observed ICAO aircraft code from adsb.lol history (e.g. "B739", "A21N") */
  aircraftCode?: string;
  /** Human-readable aircraft type resolved from observed ICAO code */
  aircraftType?: string;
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

export interface ResolveFlightOptions {
  isOffline?: boolean;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const historyCache = new Map<string, AdsbHistoryAirlineFile | null>();
const dotCache = new Map<string, UsDotAirlineFile | null>();

export function clearFlightResolverCaches(): void {
  historyCache.clear();
  dotCache.clear();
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

/**
 * Splits a multi-stop VRS route string (e.g. "SEA-DEN-ORD" or ["KSEA", "KDEN", "KORD"])
 * into separate consecutive legs: [{from: "SEA", to: "DEN"}, {from: "DEN", to: "ORD"}].
 */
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
 * Chooses today's local date unless today's usual flight time in the origin timezone
 * has already departed/landed, in which case it defaults to tomorrow.
 */
export function suggestDateForUsualTime(
  usualDepLocal: string | undefined,
  originTz: string,
  now: Date = new Date()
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
    // If today's usual departure time is more than 30 minutes in the past, roll to tomorrow
    if (nowMin > targetMin + 30) {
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
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, failed: true };
  } finally {
    clearTimeout(timer);
  }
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
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = `${cleanBase}data/flight-routes/adsblol/${encodeURIComponent(key)}.json`;
  const res = await fetchJsonWithTimeout<AdsbHistoryAirlineFile>(fetchImpl, url, timeoutMs);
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
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = `${cleanBase}data/flight-routes/dot/${encodeURIComponent(key)}.json`;
  const res = await fetchJsonWithTimeout<UsDotAirlineFile>(fetchImpl, url, timeoutMs);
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

/**
 * Resolves a flight number (e.g. "AS 1067", "DL 5780") across four free sources
 * in strict order of trust:
 * 1. adsb.lol daily flown history (per-airline static JSON)
 * 2. VRS standing route data (splitting multi-stop flights into separate legs)
 * 3. US DOT BTS historical schedules (usual local times & on-time rates)
 * 4. adsbdb (tie-breaker / fallback only)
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
      message: 'Enter a flight number like AS 1067 or DL 650.',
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
    parsed.number.length === 4 ? US_REGIONAL_PARTNERS[parsed.iata] ?? [] : [];
  const historyCarrierKeys = Array.from(new Set([parsed.icao, ...partnerIcaos]));

  // Query all four sources in parallel
  const [historyResults, dotResult, vrsPrimary, vrsPartners, adsbdbPrimary] = await Promise.all([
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

  // Collect US DOT routes for this flight number first so we can verify US regional partners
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
      };
      byRoute.set(key, existing);
    } else if (!isPartner) {
      existing.fromPartnerOnly = false;
    }
    existing.matchedCallsigns.add(callsign);
    return existing;
  };

  // Source 1: adsb.lol daily history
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
      // Trust a regional partner's flown route ONLY when US DOT lists the same route
      if (hr.isPartner && !dotRouteKeys.has(rKey)) {
        continue;
      }
      const agg = ensureCandidate(o, d, item.callsign || callsign, hr.isPartner);
      agg.sources.add('adsb.lol');
      agg.seenCount += Math.max(1, item.seen || 1);
      if (!agg.lastSeenDate || item.lastSeen > agg.lastSeenDate) {
        agg.lastSeenDate = item.lastSeen;
      }
      if (item.ac && !agg.aircraftCode) {
        agg.aircraftCode = item.ac.trim().toUpperCase();
      }
    }
  }

  // Source 2: VRS standing data (multi-stop already split into legs)
  for (const leg of vrsPrimary.legs) {
    const agg = ensureCandidate(leg.origin, leg.destination, parsed.primaryCallsign, false);
    agg.sources.add('vrs');
  }
  for (const vp of vrsPartners) {
    for (const leg of vp.res.legs) {
      const rKey = `${leg.origin.iata}-${leg.destination.iata}`;
      if (!dotRouteKeys.has(rKey)) continue;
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

  // Source 4: adsbdb tie-breaker (and fallback when other sources didn't match)
  if (adsbdbPrimary.route) {
    const { origin, destination, airlineName } = adsbdbPrimary.route;
    const agg = ensureCandidate(origin, destination, parsed.primaryCallsign, false, airlineName);
    agg.sources.add('adsbdb');
  }

  // Score and label every candidate in strict order of trust:
  // adsb.lol history > VRS > US DOT > adsbdb tie-breaker
  const candidates: ResolvedFlightRouteCandidate[] = [];
  for (const [key, agg] of byRoute.entries()) {
    const sources: FlightRouteSource[] = (
      ['adsb.lol', 'vrs', 'us-dot', 'adsbdb'] as const
    ).filter((s) => agg.sources.has(s));

    let score = 0;
    if (agg.sources.has('adsb.lol')) {
      score += 100 + Math.min(30, agg.seenCount * 2.5);
    }
    if (agg.sources.has('vrs')) score += 45;
    if (agg.sources.has('us-dot')) score += 35;
    if (agg.sources.has('adsbdb')) score += 12;
    if (sources.length >= 2) score += 20;

    let confidenceLabel: RouteConfidenceLabel;
    if (agg.sources.has('adsb.lol') && agg.lastSeenDate) {
      confidenceLabel = formatFlewDateLabel(agg.lastSeenDate);
    } else if (sources.length >= 2) {
      confidenceLabel = 'Sources agree';
    } else if (agg.sources.has('vrs') || agg.sources.has('us-dot')) {
      confidenceLabel = 'Likely';
    } else {
      confidenceLabel = 'Check your ticket';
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
      seenCount: agg.seenCount > 0 ? agg.seenCount : undefined,
      lastSeenDate: agg.lastSeenDate,
      usualDepartureLocal: agg.usualDepartureLocal,
      usualArrivalLocal: agg.usualArrivalLocal,
      onTimePct: agg.onTimePct,
      matchedCallsigns: Array.from(agg.matchedCallsigns),
      aircraftCode: agg.aircraftCode,
      aircraftType: resolvedAc?.name,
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
          : `Found ${candidates.length} likely routes for ${parsed.display} — pick yours.`,
      nextStep: 'Confirm your route and departure date to see your best window side.',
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
      nextStep: 'Try again in a moment, or pick your From and To airports directly below.',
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
    nextStep: 'Check the flight number, or choose your From and To airports below.',
    sourcesAttempted,
    sourcesFailed: Array.from(sourcesFailed),
  };
}
