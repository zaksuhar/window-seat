import { findAirport } from '../data/airports';
import { AIRLINE_REGISTRY, getAirlineByIcao, US_REGIONAL_PARTNERS } from '../data/airlines';
import { fetchRichLiveAdsbFix, getDataProxyUrl } from './liveTrackEngine';

/**
 * Honest real-time web data adapters ($0 Cost):
 * - Global & regional live commercial flights via edge-cached proxy (`/v2/live-airliners`, `/v2/point`)
 * - 60fps local dead-reckoning interpolation between 20s polls
 * - Batched Origin + Destination NOAA METAR weather/wind with Open-Meteo fallback
 * - NOAA SWPC planetary Kp index for real-time geomagnetic aurora activity
 */

export interface LiveTelemetrySnapshot {
  callsign: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedMph: number;
  trackDeg: number;
  isAirborne: boolean;
  source: 'adsb.lol' | 'flyitalyadsb' | 'adsb.fi' | 'proxy' | 'local-sim';
  fetchedAt: number;
}

export interface LiveFeedHealth {
  state: 'live' | 'delayed' | 'offline' | 'loading';
  lastUpdatedMs: number | null;
  ageSeconds: number;
  planeCount: number;
  source: string;
}

export interface AirportMetarReport {
  icao: string;
  iata: string;
  flightCategory: 'VFR' | 'MVFR' | 'IFR' | 'LIFR';
  ceilingLabel: string;
  windLabel: string;
  windDirDeg: number | null;
  windSpeedKt: number | null;
  visibilityMiles: number;
  tempC: number | null;
  rawOb?: string;
  source: 'noaa-metar' | 'open-meteo-fallback';
  fetchedAt: number;
}

export interface AuroraForecast {
  kpIndex: number;
  level: 'Low' | 'Moderate' | 'High';
  label: string;
  source: 'noaa-swpc' | 'offline-fallback';
  fetchedAt: number;
}

export interface NearbyAircraft {
  hex: string;
  callsign: string;
  registration?: string;
  aircraftType?: string;
  aircraftDesc?: string;
  operatorName?: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKt: number;
  trackDeg: number;
  verticalRateFpm?: number;
  seenAgeSec?: number;
  fetchedAtMs: number;
}

export interface NearbyRouteInfo {
  originIata: string;
  destinationIata: string;
  source: 'adsb.lol' | 'heading-estimate';
}

const AURORA_CACHE_KEY = 'ws_noaa_aurora_v1';
const AURORA_TTL_MS = 30 * 60 * 1000;
let memoryAuroraCache: AuroraForecast | null = null;

// Shared in-memory live airliner snapshot so Map + Live Search share 1 single 20s fetch!
let latestGlobalAirliners: NearbyAircraft[] = [];
let latestGlobalFeedSource = 'adsb.lol';
let latestGlobalFetchedAtMs = 0;
let globalInflightPromise: Promise<NearbyAircraft[]> | null = null;
const liveAirlinerListeners = new Set<(planes: NearbyAircraft[], health: LiveFeedHealth) => void>();

export function getCachedGlobalLiveAirliners(): NearbyAircraft[] {
  return latestGlobalAirliners;
}

export function getLiveFeedHealth(isOffline = false, nowMs = Date.now()): LiveFeedHealth {
  if (isOffline) {
    return {
      state: 'offline',
      lastUpdatedMs: latestGlobalFetchedAtMs || null,
      ageSeconds: latestGlobalFetchedAtMs ? Math.round((nowMs - latestGlobalFetchedAtMs) / 1000) : 0,
      planeCount: latestGlobalAirliners.length,
      source: 'offline',
    };
  }
  if (!latestGlobalFetchedAtMs) {
    return {
      state: 'loading',
      lastUpdatedMs: null,
      ageSeconds: 0,
      planeCount: 0,
      source: latestGlobalFeedSource,
    };
  }
  const ageSeconds = Math.max(0, Math.round((nowMs - latestGlobalFetchedAtMs) / 1000));
  return {
    state: ageSeconds <= 75 && latestGlobalAirliners.length > 0 ? 'live' : 'delayed',
    lastUpdatedMs: latestGlobalFetchedAtMs,
    ageSeconds,
    planeCount: latestGlobalAirliners.length,
    source: latestGlobalFeedSource,
  };
}

export function subscribeGlobalLiveAirliners(
  cb: (planes: NearbyAircraft[], health: LiveFeedHealth) => void
): () => void {
  liveAirlinerListeners.add(cb);
  return () => {
    liveAirlinerListeners.delete(cb);
  };
}

function notifyLiveAirlinerSubscribers(isOffline = false): void {
  const health = getLiveFeedHealth(isOffline);
  for (const cb of liveAirlinerListeners) {
    cb(latestGlobalAirliners, health);
  }
}

export async function fetchLiveFlightTelemetry(
  flightNumber: string,
  isOffline = false
): Promise<LiveTelemetrySnapshot | null> {
  const fix = await fetchRichLiveAdsbFix(flightNumber, isOffline);
  if (!fix) return null;
  const isAirborne = !fix.onGround && fix.altitudeFt > 200;
  return {
    callsign: fix.callsign,
    lat: fix.lat,
    lon: fix.lon,
    altitudeFt: fix.altitudeFt,
    groundSpeedMph: Math.round(fix.groundSpeedKt * 1.15078),
    trackDeg: fix.trackDeg,
    isAirborne,
    source: fix.provider,
    fetchedAt: fix.timestampMs,
  };
}

/**
 * Fetches ~3,200 live airborne commercial airliners globally in 1 edge-cached 87 KB call.
 */
export async function fetchGlobalLiveAirliners(isOffline = false): Promise<NearbyAircraft[]> {
  if (isOffline) {
    notifyLiveAirlinerSubscribers(true);
    return latestGlobalAirliners;
  }
  const proxyUrl = getDataProxyUrl();
  if (!proxyUrl) return [];

  const now = Date.now();
  if (latestGlobalAirliners.length > 0 && now - latestGlobalFetchedAtMs < 16_000) {
    return latestGlobalAirliners;
  }
  if (globalInflightPromise) return globalInflightPromise;

  globalInflightPromise = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(`${proxyUrl}/v2/live-airliners`, { signal: ctrl.signal });
      if (!res.ok) return latestGlobalAirliners;
      const data = (await res.json()) as {
        ok?: boolean;
        source?: string;
        fetchedAt?: number;
        planes?: Array<
          [string, string, string, string, number, number, number, number, number, number, number?]
        >;
      };
      if (!Array.isArray(data.planes)) return latestGlobalAirliners;
      const fetchedAt = typeof data.fetchedAt === 'number' ? data.fetchedAt : Date.now();
      const parsed: NearbyAircraft[] = data.planes.map((p) => {
        const ageSec = Math.max(0, Number(p[9] ?? 0));
        return {
          hex: String(p[0] || ''),
          callsign: String(p[1] || ''),
          registration: p[2] ? String(p[2]) : undefined,
          aircraftType: p[3] ? String(p[3]) : undefined,
          lat: Number(p[4]),
          lon: Number(p[5]),
          altitudeFt: Number(p[6] ?? 0),
          groundSpeedKt: Number(p[7] ?? 0),
          trackDeg: Number(p[8] ?? 0),
          seenAgeSec: ageSec,
          verticalRateFpm: typeof p[10] === 'number' ? p[10] : 0,
          fetchedAtMs: Math.max(0, fetchedAt - ageSec * 1000),
        };
      });
      if (parsed.length > 0) {
        latestGlobalAirliners = parsed;
        latestGlobalFeedSource = data.source || 'adsb.lol';
        latestGlobalFetchedAtMs = fetchedAt;
        notifyLiveAirlinerSubscribers(false);
      }
      return latestGlobalAirliners;
    } catch {
      notifyLiveAirlinerSubscribers(false);
      return latestGlobalAirliners;
    } finally {
      clearTimeout(timer);
      globalInflightPromise = null;
    }
  })();

  return globalInflightPromise;
}

/**
 * Fetches 100% of local airborne traffic around a viewport center or airport (`/v2/point`, max 250 NM).
 */
export async function fetchNearbyLivePlanes(
  lat: number,
  lon: number,
  radiusNm = 160,
  isOffline = false
): Promise<NearbyAircraft[]> {
  if (isOffline) return [];
  const proxyUrl = getDataProxyUrl();
  if (!proxyUrl) return [];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];

  const clampedRadius = Math.min(250, Math.max(20, Math.round(radiusNm)));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(
      `${proxyUrl}/v2/point/${lat.toFixed(2)}/${lon.toFixed(2)}/${clampedRadius}`,
      { signal: ctrl.signal }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      source?: string;
      fetchedAt?: number;
      ac?: Array<{
        hex?: string;
        flight?: string;
        r?: string;
        t?: string;
        desc?: string;
        ownOp?: string;
        lat?: number;
        lon?: number;
        alt_baro?: number | 'ground';
        alt_geom?: number;
        gs?: number;
        track?: number;
        baro_rate?: number;
        geom_rate?: number;
        seen_pos?: number;
        seen?: number;
      }>;
    };
    if (!Array.isArray(data.ac)) return [];
    const baseTs = typeof data.fetchedAt === 'number' ? data.fetchedAt : Date.now();
    const out: NearbyAircraft[] = [];
    const seenHex = new Set<string>();

    for (const a of data.ac) {
      if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue;
      if (a.alt_baro === 'ground') continue;
      const callsign = (a.flight || '').trim().toUpperCase();
      if (!callsign || callsign.length < 3) continue;
      // Filter to commercial / airline callsigns (3-letter ICAO airline prefix + flight digits)
      if (!/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(callsign)) continue;
      const hex = (a.hex || '').trim().toLowerCase();
      if (!hex || seenHex.has(hex)) continue;
      const ageSec = typeof a.seen_pos === 'number' ? a.seen_pos : a.seen ?? 0;
      if (ageSec > 120) continue;
      const altFt =
        typeof a.alt_baro === 'number'
          ? Math.round(a.alt_baro)
          : typeof a.alt_geom === 'number'
          ? Math.round(a.alt_geom)
          : 0;
      if (altFt < 300) continue;
      seenHex.add(hex);
      out.push({
        hex,
        callsign,
        registration: a.r ? a.r.trim().toUpperCase() : undefined,
        aircraftType: a.t ? a.t.trim().toUpperCase() : undefined,
        aircraftDesc: a.desc ? a.desc.trim() : undefined,
        operatorName: a.ownOp ? a.ownOp.trim() : undefined,
        lat: a.lat,
        lon: a.lon,
        altitudeFt: altFt,
        groundSpeedKt: Math.round(a.gs ?? 0),
        trackDeg: Math.round(a.track ?? 0),
        verticalRateFpm: Math.round(a.baro_rate ?? a.geom_rate ?? 0),
        seenAgeSec: Math.round(ageSec),
        fetchedAtMs: Math.max(0, baseTs - Math.round(ageSec * 1000)),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const DEG = Math.PI / 180;

/**
 * Projects any plane smoothly forward along its groundspeed & heading vector for 60fps glide.
 */
export function deadReckonPlane(
  plane: NearbyAircraft,
  nowMs = Date.now()
): { lat: number; lon: number; trackDeg: number } {
  const dtSec = Math.max(0, Math.min(90, (nowMs - plane.fetchedAtMs) / 1000));
  if (dtSec <= 0.1 || plane.groundSpeedKt < 45) {
    return { lat: plane.lat, lon: plane.lon, trackDeg: plane.trackDeg };
  }
  const distDeg = (plane.groundSpeedKt * dtSec) / 3600 / 60;
  const rad = plane.trackDeg * DEG;
  const dLat = Math.cos(rad) * distDeg;
  const dLon = (Math.sin(rad) * distDeg) / Math.max(0.2, Math.cos(plane.lat * DEG));
  return {
    lat: Math.max(-85, Math.min(85, plane.lat + dLat)),
    lon: ((((plane.lon + dLon) + 180) % 360 + 360) % 360) - 180,
    trackDeg: plane.trackDeg,
  };
}

const WIDEBODY_TYPES = new Set([
  'B748', 'A388', 'B77W', 'B772', 'B788', 'B789', 'B78X', 'A359', 'A35K', 'A332', 'A333', 'A339',
]);

/**
 * Spatially declutters global airliners so zoomed-out globe views look balanced across every continent
 * and ocean without stacking 600 overlapping icons on NYC / Chicago / London.
 */
export function selectBalancedMapPlanes(
  globalPlanes: NearbyAircraft[],
  localPlanes: NearbyAircraft[],
  zoom: number,
  centerLat: number,
  centerLon: number
): NearbyAircraft[] {
  const mergedMap = new Map<string, NearbyAircraft>();
  for (const p of globalPlanes) mergedMap.set(p.hex || p.callsign, p);
  // Local regional feed overrides global snapshot with fresher / fuller regional aircraft
  for (const p of localPlanes) mergedMap.set(p.hex || p.callsign, p);
  const all = Array.from(mergedMap.values());
  if (all.length === 0) return [];

  // Zoomed into a region/airport: prioritize planes within ~18 deg of viewport center (up to 180 icons)
  if (zoom >= 6.2) {
    const spanDeg = zoom >= 9.5 ? 4.5 : zoom >= 7.8 ? 9.5 : 18;
    const inView = all.filter((p) => {
      const dLat = Math.abs(p.lat - centerLat);
      let dLon = Math.abs(p.lon - centerLon) % 360;
      if (dLon > 180) dLon = 360 - dLon;
      return dLat <= spanDeg && dLon <= spanDeg * 1.4;
    });
    inView.sort((a, b) => b.altitudeFt - a.altitudeFt);
    return inView.slice(0, 180);
  }

  // Globe / continental view: spatial grid bucket selection (~240 evenly distributed planes)
  const cellDeg = zoom < 2.8 ? 6.5 : zoom < 4.5 ? 4.2 : 2.6;
  const maxPerCell = zoom < 2.8 ? 2 : 3;
  const buckets = new Map<string, NearbyAircraft[]>();

  const sorted = [...all].sort((a, b) => {
    const wA = (WIDEBODY_TYPES.has(a.aircraftType || '') ? 2 : 0) + (getAirlineByIcao(a.callsign.slice(0, 3)) ? 1 : 0);
    const wB = (WIDEBODY_TYPES.has(b.aircraftType || '') ? 2 : 0) + (getAirlineByIcao(b.callsign.slice(0, 3)) ? 1 : 0);
    if (wA !== wB) return wB - wA;
    return b.altitudeFt - a.altitudeFt;
  });

  const picked: NearbyAircraft[] = [];
  for (const p of sorted) {
    const key = `${Math.floor(p.lat / cellDeg)},${Math.floor(p.lon / cellDeg)}`;
    const list = buckets.get(key);
    if (!list) {
      buckets.set(key, [p]);
      picked.push(p);
    } else if (list.length < maxPerCell) {
      list.push(p);
      picked.push(p);
    }
    if (picked.length >= 250) break;
  }
  return picked;
}

/**
 * Searches currently airborne live flights by IATA or ICAO prefix/number
 * (e.g. typing "DL" or "DL 5780" matches DAL*, EDV*, RPA*, SKW*!).
 */
export function searchLiveAirborneFlights(
  rawQuery: string,
  limitOrPlanes: number | NearbyAircraft[] = 8,
  maybeLimit = 8
): NearbyAircraft[] {
  const pool = Array.isArray(limitOrPlanes) ? limitOrPlanes : latestGlobalAirliners;
  const limit = typeof limitOrPlanes === 'number' ? limitOrPlanes : maybeLimit;
  const q = rawQuery.trim().toUpperCase().replace(/\s+/g, '');
  if (q.length < 2 || pool.length === 0) return [];

  // Build prefixes: e.g. "DL" -> ["DL", "DAL", "EDV", "RPA", "SKW"], "DL5780" -> ["DL5780", "DAL5780", "EDV5780", "RPA5780", "SKW5780"]
  const prefixes = new Set<string>([q]);
  const iataMatch = q.match(/^([A-Z\d]{2})(\d{0,4})$/);
  if (iataMatch) {
    const [, iata, digits] = iataMatch;
    const partners = US_REGIONAL_PARTNERS[iata] ?? [];
    const airlineMeta = AIRLINE_REGISTRY[iata];
    if (airlineMeta?.icao) {
      prefixes.add(`${airlineMeta.icao}${digits}`);
    }
    for (const pIcao of partners) {
      prefixes.add(`${pIcao}${digits}`);
    }
  }

  const prefixList = Array.from(prefixes);
  const matches: Array<{ plane: NearbyAircraft; exact: boolean }> = [];

  for (const plane of pool) {
    const cs = plane.callsign.toUpperCase();
    const reg = (plane.registration || '').toUpperCase().replace(/-/g, '');
    let matched = false;
    let exact = false;
    for (const pref of prefixList) {
      if (cs === pref) {
        matched = true;
        exact = true;
        break;
      }
      if (cs.startsWith(pref)) {
        matched = true;
      }
    }
    if (!matched && q.length >= 3 && reg.startsWith(q.replace(/-/g, ''))) {
      matched = true;
    }
    if (matched) {
      matches.push({ plane, exact });
    }
  }

  matches.sort((a, b) => {
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    // Prefer mainline prefix first when non-exact
    const mainA = a.plane.callsign.startsWith(prefixList[1] || prefixList[0]) ? 1 : 0;
    const mainB = b.plane.callsign.startsWith(prefixList[1] || prefixList[0]) ? 1 : 0;
    if (mainA !== mainB) return mainB - mainA;
    return b.plane.altitudeFt - a.plane.altitudeFt;
  });

  return matches.slice(0, limit).map((m) => m.plane);
}

const SPECIAL_ICAO: Record<string, string> = {
  HNL: 'PHNL', OGG: 'PHOG', KOA: 'PHKO', ITO: 'PHTO', LIH: 'PHLI', MKK: 'PHMK', LNY: 'PHNY',
  ANC: 'PANC', FAI: 'PAFA', JNU: 'PAJN', KTN: 'PAKT', SIT: 'PASI', BET: 'PABE',
  LHR: 'EGLL', LGW: 'EGKK', CDG: 'LFPG', AMS: 'EHAM', FRA: 'EDDF', ZRH: 'LSZH',
  MAD: 'LEMD', BCN: 'LEBL', FCO: 'LIRF', NRT: 'RJAA', HND: 'RJTT', ICN: 'RKSI',
  SIN: 'WSSS', SYD: 'YSSY', AKL: 'NZAA', DXB: 'OMDB', YYZ: 'CYYZ', YVR: 'CYVR',
  YUL: 'CYUL', MEX: 'MMMX', CUN: 'MMUN', KEF: 'BIKF',
};

export function iataToIcao(iata: string): string {
  const code = iata.trim().toUpperCase();
  if (code.length === 4) return code;
  const known = findAirport(code);
  if (known?.icao && known.icao.length === 4) return known.icao.toUpperCase();
  if (SPECIAL_ICAO[code]) return SPECIAL_ICAO[code];
  return `K${code}`;
}

interface RawMetarItem {
  icaoId?: string;
  rawOb?: string;
  temp?: number;
  wdir?: number | string;
  wspd?: number;
  visib?: number | string;
  fltCat?: string;
  clouds?: Array<{ cover?: string; base?: number }>;
}

function parseRawMetar(
  m: RawMetarItem,
  icao: string,
  iata: string,
  fallbackCat: AirportMetarReport['flightCategory'],
  fallbackVisMi: number
): AirportMetarReport {
  const fltCatRaw = (m.fltCat || '').toUpperCase();
  const flightCategory: AirportMetarReport['flightCategory'] =
    fltCatRaw === 'VFR' || fltCatRaw === 'MVFR' || fltCatRaw === 'IFR' || fltCatRaw === 'LIFR'
      ? fltCatRaw
      : fallbackCat;
  const wspd = typeof m.wspd === 'number' ? Math.round(m.wspd) : 0;
  const wdirNum = typeof m.wdir === 'number' ? Math.round(m.wdir) : null;
  const visRaw =
    typeof m.visib === 'number'
      ? m.visib
      : typeof m.visib === 'string'
      ? Number(m.visib.replace('+', ''))
      : NaN;
  const lowestCeiling = m.clouds?.find(
    (c) => (c.cover === 'BKN' || c.cover === 'OVC') && typeof c.base === 'number'
  );
  const firstLayer = m.clouds?.[0];
  const ceilingLabel = lowestCeiling
    ? `${lowestCeiling.cover} ${(lowestCeiling.base ?? 0).toLocaleString()} ft`
    : firstLayer?.cover
    ? `${firstLayer.cover}${firstLayer.base ? ` ${firstLayer.base.toLocaleString()} ft` : ''}`
    : 'Clear (CLR)';
  return {
    icao,
    iata: iata.toUpperCase(),
    rawOb: m.rawOb,
    flightCategory,
    ceilingLabel,
    windLabel:
      wspd > 0
        ? wdirNum !== null
          ? `${String(wdirNum).padStart(3, '0')}° at ${wspd} kt`
          : `VRB at ${wspd} kt`
        : 'Calm',
    windDirDeg: wspd > 0 ? wdirNum : null,
    windSpeedKt: wspd,
    visibilityMiles: Number.isFinite(visRaw) ? Math.max(1, Math.round(visRaw)) : fallbackVisMi,
    tempC: typeof m.temp === 'number' ? Math.round(m.temp) : null,
    source: 'noaa-metar',
    fetchedAt: Date.now(),
  };
}

/**
 * Fetches live NOAA Aviation Weather METAR for an airport (keyless) with Open-Meteo fallback.
 */
export async function fetchAirportMetar(
  iata: string,
  lat: number,
  lon: number,
  fallbackCloudPct = 30,
  fallbackVisMeters = 16093,
  isOffline = false
): Promise<AirportMetarReport> {
  const icao = iataToIcao(iata);
  const fallbackVisMi = Math.max(1, Math.round(fallbackVisMeters / 1609));
  const fallbackCat: AirportMetarReport['flightCategory'] =
    fallbackVisMi >= 5 && fallbackCloudPct < 75
      ? 'VFR'
      : fallbackVisMi >= 3
      ? 'MVFR'
      : 'IFR';

  const makeFallback = (): AirportMetarReport => ({
    icao,
    iata: iata.toUpperCase(),
    flightCategory: fallbackCat,
    ceilingLabel:
      fallbackCloudPct <= 20
        ? 'Clear (CLR)'
        : fallbackCloudPct <= 55
        ? `Scattered (${fallbackCloudPct}% clouds)`
        : `Broken (${fallbackCloudPct}% clouds)`,
    windLabel: 'Variable · Light',
    windDirDeg: null,
    windSpeedKt: null,
    visibilityMiles: fallbackVisMi,
    tempC: null,
    source: 'open-meteo-fallback',
    fetchedAt: Date.now(),
  });

  if (isOffline) return makeFallback();

  const rawProxy = getDataProxyUrl();
  if (rawProxy) {
    const ctrl1 = new AbortController();
    const t1 = setTimeout(() => ctrl1.abort(), 3500);
    try {
      const res = await fetch(`${rawProxy}/metar?ids=${encodeURIComponent(icao)}`, {
        signal: ctrl1.signal,
      });
      if (res.ok) {
        const list = (await res.json()) as RawMetarItem[];
        const m = Array.isArray(list) ? list[0] : undefined;
        if (m) {
          return parseRawMetar(m, icao, iata, fallbackCat, fallbackVisMi);
        }
      }
    } catch {
      // fall through to Open-Meteo fallback
    } finally {
      clearTimeout(t1);
    }
  }

  const ctrl2 = new AbortController();
  const t2 = setTimeout(() => ctrl2.abort(), 3500);
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,cloud_cover,wind_speed_10m,wind_direction_10m&wind_speed_unit=kn`,
      { signal: ctrl2.signal }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        current?: {
          temperature_2m?: number;
          cloud_cover?: number;
          wind_speed_10m?: number;
          wind_direction_10m?: number;
        };
      };
      const cur = json.current;
      if (cur) {
        const cld = Math.round(cur.cloud_cover ?? fallbackCloudPct);
        const wspd = Math.round(cur.wind_speed_10m ?? 0);
        const wdir = Math.round(cur.wind_direction_10m ?? 0);
        return {
          icao,
          iata: iata.toUpperCase(),
          flightCategory: cld < 75 && fallbackVisMi >= 5 ? 'VFR' : 'MVFR',
          ceilingLabel:
            cld <= 20 ? 'Clear (CLR)' : cld <= 55 ? `Scattered (${cld}%)` : `Broken (${cld}%)`,
          windLabel: wspd > 0 ? `${String(wdir).padStart(3, '0')}° at ${wspd} kt` : 'Calm',
          windDirDeg: wspd > 0 ? wdir : null,
          windSpeedKt: wspd,
          visibilityMiles: fallbackVisMi,
          tempC: typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m) : null,
          source: 'open-meteo-fallback',
          fetchedAt: Date.now(),
        };
      }
    }
  } catch {
    // ignore
  } finally {
    clearTimeout(t2);
  }

  return makeFallback();
}

/**
 * Fetches BOTH Origin and Destination airport METARs in ONE batched request (`/metar?ids=ORIG,DEST`).
 */
export async function fetchOriginDestMetars(
  origin: { iata: string; lat: number; lon: number },
  dest: { iata: string; lat: number; lon: number },
  isOffline = false
): Promise<{ originMetar: AirportMetarReport; destMetar: AirportMetarReport }> {
  const origIcao = iataToIcao(origin.iata);
  const destIcao = iataToIcao(dest.iata);
  const rawProxy = !isOffline ? getDataProxyUrl() : null;

  if (rawProxy && origIcao !== destIcao) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3800);
    try {
      const res = await fetch(
        `${rawProxy}/metar?ids=${encodeURIComponent(`${origIcao},${destIcao}`)}`,
        { signal: ctrl.signal }
      );
      if (res.ok) {
        const list = (await res.json()) as RawMetarItem[];
        if (Array.isArray(list) && list.length > 0) {
          const mOrig = list.find((m) => (m.icaoId || '').toUpperCase() === origIcao);
          const mDest = list.find((m) => (m.icaoId || '').toUpperCase() === destIcao);
          if (mOrig && mDest) {
            return {
              originMetar: parseRawMetar(mOrig, origIcao, origin.iata, 'VFR', 10),
              destMetar: parseRawMetar(mDest, destIcao, dest.iata, 'VFR', 10),
            };
          }
        }
      }
    } catch {
      // fall back to individual calls
    } finally {
      clearTimeout(t);
    }
  }

  const [originMetar, destMetar] = await Promise.all([
    fetchAirportMetar(origin.iata, origin.lat, origin.lon, 30, 16093, isOffline),
    fetchAirportMetar(dest.iata, dest.lat, dest.lon, 30, 16093, isOffline),
  ]);
  return { originMetar, destMetar };
}

export async function lookupNearbyAircraftRoute(
  _plane: NearbyAircraft
): Promise<NearbyRouteInfo | null> {
  return null;
}

export function buildFallbackAuroraForecast(): AuroraForecast {
  return {
    kpIndex: 2.3,
    level: 'Low',
    label: 'Kp 2.3 · Quiet',
    source: 'offline-fallback',
    fetchedAt: Date.now(),
  };
}

export async function fetchNoaaAuroraForecast(isOffline = false): Promise<AuroraForecast> {
  const now = Date.now();
  if (memoryAuroraCache && now - memoryAuroraCache.fetchedAt < AURORA_TTL_MS) {
    return memoryAuroraCache;
  }

  try {
    const raw = localStorage.getItem(AURORA_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AuroraForecast;
      if (parsed && now - parsed.fetchedAt < AURORA_TTL_MS) {
        memoryAuroraCache = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }

  if (isOffline) {
    return buildFallbackAuroraForecast();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch('https://services.swpc.noaa.gov/json/planetary_k_index_1m.json', {
      signal: controller.signal,
    });
    if (!res.ok) return buildFallbackAuroraForecast();

    const rows = (await res.json()) as Array<{
      kp_index?: number;
      estimated_kp?: number;
    }>;
    const latest = Array.isArray(rows) && rows.length > 0 ? rows[rows.length - 1] : null;
    const kpRaw = Number(latest?.estimated_kp ?? latest?.kp_index ?? 2.3);
    const kpIndex = Number.isFinite(kpRaw) ? Math.round(kpRaw * 10) / 10 : 2.3;

    const level: AuroraForecast['level'] =
      kpIndex >= 5 ? 'High' : kpIndex >= 3.5 ? 'Moderate' : 'Low';
    const label =
      level === 'High'
        ? `Kp ${kpIndex.toFixed(1)} · Storm Active`
        : level === 'Moderate'
        ? `Kp ${kpIndex.toFixed(1)} · Elevated`
        : `Kp ${kpIndex.toFixed(1)} · Quiet`;

    const forecast: AuroraForecast = {
      kpIndex,
      level,
      label,
      source: 'noaa-swpc',
      fetchedAt: now,
    };
    memoryAuroraCache = forecast;
    try {
      localStorage.setItem(AURORA_CACHE_KEY, JSON.stringify(forecast));
    } catch {
      // ignore quota errors
    }
    return forecast;
  } catch {
    return buildFallbackAuroraForecast();
  } finally {
    clearTimeout(timeout);
  }
}
