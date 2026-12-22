import { buildCallsignCandidates } from './liveTrackEngine';

/**
 * Free, keyless real-time web data adapters:
 * - adsb.lol community ADS-B feed for live aircraft position / altitude / airborne detection
 * - NOAA SWPC planetary Kp index for real-time geomagnetic aurora activity
 *
 * Both gracefully fall back to offline/local simulation with zero API keys required.
 */

export interface LiveTelemetrySnapshot {
  callsign: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedMph: number;
  trackDeg: number;
  isAirborne: boolean;
  source: 'adsb.lol' | 'airplanes.live' | 'adsb.fi' | 'flyitalyadsb' | 'local-sim';
  fetchedAt: number;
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

const AURORA_CACHE_KEY = 'ws_noaa_aurora_v1';
const AURORA_TTL_MS = 30 * 60 * 1000;
let memoryAuroraCache: AuroraForecast | null = null;

const ADSB_PROVIDERS = [
  { name: 'adsb.lol' as const, baseUrl: 'https://api.adsb.lol/v2' },
  { name: 'airplanes.live' as const, baseUrl: 'https://api.airplanes.live/v2' },
  { name: 'adsb.fi' as const, baseUrl: 'https://opendata.adsb.fi/api/v2' },
  { name: 'flyitalyadsb' as const, baseUrl: 'https://api.flyitalyadsb.com/v2' },
];

/**
 * Queries 3 free, keyless community ADS-B providers (adsb.lol -> airplanes.live -> FlyItalyADSB)
 * for a flight's live ADS-B state using ICAO callsign resolution (e.g. AS1067 -> ASA1067).
 * Falls back cleanly to null when offline or not currently airborne.
 */
export async function fetchLiveFlightTelemetry(
  flightNumber: string,
  isOffline = false
): Promise<LiveTelemetrySnapshot | null> {
  if (isOffline) return null;
  const candidates = buildCallsignCandidates(flightNumber);
  if (candidates.length === 0) return null;

  for (const callsign of candidates) {
    for (const provider of ADSB_PROVIDERS) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(
          `${provider.baseUrl}/callsign/${encodeURIComponent(callsign)}`,
          { signal: controller.signal }
        );
        if (!res.ok) continue;
        const data = (await res.json()) as {
          ac?: Array<{
            flight?: string;
            lat?: number;
            lon?: number;
            alt_baro?: number | 'ground';
            alt_geom?: number;
            gs?: number;
            track?: number;
          }>;
        };

        const ac = data.ac?.find(
          (item) => typeof item.lat === 'number' && typeof item.lon === 'number'
        );
        if (!ac || typeof ac.lat !== 'number' || typeof ac.lon !== 'number') {
          continue;
        }

        const rawAlt =
          typeof ac.alt_baro === 'number'
            ? ac.alt_baro
            : typeof ac.alt_geom === 'number'
            ? ac.alt_geom
            : 0;
        const isAirborne = ac.alt_baro !== 'ground' && rawAlt > 200;
        const groundSpeedMph = typeof ac.gs === 'number' ? Math.round(ac.gs * 1.15078) : 0;

        return {
          callsign: (ac.flight || callsign).trim(),
          lat: ac.lat,
          lon: ac.lon,
          altitudeFt: Math.max(0, Math.round(rawAlt)),
          groundSpeedMph,
          trackDeg: typeof ac.track === 'number' ? ac.track : 0,
          isAirborne,
          source: provider.name,
          fetchedAt: Date.now(),
        };
      } catch {
        // try next ADS-B provider
      } finally {
        window.clearTimeout(timeout);
      }
    }
  }
  return null;
}

export interface NearbyAircraft {
  hex: string;
  callsign: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKt: number;
  trackDeg: number;
  aircraftType?: string;
}

export interface NearbyRouteInfo {
  originIata: string;
  destinationIata: string;
  source: 'adsb.lol' | 'heading-estimate';
}

/**
 * Fetches up to 24 live nearby airborne aircraft around a map coordinate
 * cascading across adsb.lol -> airplanes.live -> FlyItalyADSB (100% keyless).
 */
export async function fetchNearbyLivePlanes(
  lat: number,
  lon: number,
  radiusNm = 140,
  isOffline = false
): Promise<NearbyAircraft[]> {
  if (isOffline) return [];
  const dist = Math.min(250, Math.max(40, Math.round(radiusNm)));

  for (const provider of ADSB_PROVIDERS) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(
        `${provider.baseUrl}/lat/${lat.toFixed(3)}/lon/${lon.toFixed(3)}/dist/${dist}`,
        { signal: controller.signal }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        ac?: Array<{
          hex?: string;
          flight?: string;
          lat?: number;
          lon?: number;
          alt_baro?: number | 'ground';
          gs?: number;
          track?: number;
          t?: string;
        }>;
      };
      const list = Array.isArray(data.ac) ? data.ac : [];
      const results: NearbyAircraft[] = [];
      for (const ac of list) {
        if (results.length >= 24) break;
        if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;
        if (ac.alt_baro === 'ground') continue;
        const alt = typeof ac.alt_baro === 'number' ? Math.round(ac.alt_baro) : 0;
        if (alt < 400) continue;
        const callsign = (ac.flight || ac.hex || 'AIRCRAFT').trim().toUpperCase();
        results.push({
          hex: ac.hex || callsign,
          callsign,
          lat: ac.lat,
          lon: ac.lon,
          altitudeFt: alt,
          groundSpeedKt: typeof ac.gs === 'number' ? Math.round(ac.gs) : 0,
          trackDeg: typeof ac.track === 'number' ? ac.track : 0,
          aircraftType: ac.t,
        });
      }
      if (results.length > 0) return results;
    } catch {
      // try next provider
    } finally {
      window.clearTimeout(timeout);
    }
  }

  // Final CORS-open global fallback: OpenSky Network anonymous bounding box (100% keyless)
  const osCtrl = new AbortController();
  const osTimer = window.setTimeout(() => osCtrl.abort(), 4500);
  try {
    const degSpan = Math.max(1.8, Math.min(5.5, dist / 55));
    const lamin = Math.max(-85, lat - degSpan).toFixed(2);
    const lamax = Math.min(85, lat + degSpan).toFixed(2);
    const lomin = Math.max(-180, lon - degSpan).toFixed(2);
    const lomax = Math.min(180, lon + degSpan).toFixed(2);
    const res = await fetch(
      `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`,
      { signal: osCtrl.signal }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        states?: Array<
          [
            string, // 0: icao24
            string | null, // 1: callsign
            string, // 2: origin_country
            number | null, // 3
            number, // 4
            number | null, // 5: lon
            number | null, // 6: lat
            number | null, // 7: baro_altitude (m)
            boolean, // 8: on_ground
            number | null, // 9: velocity (m/s)
            number | null // 10: true_track
          ]
        >;
      };
      const results: NearbyAircraft[] = [];
      for (const st of json.states ?? []) {
        if (results.length >= 24) break;
        const sLon = st[5];
        const sLat = st[6];
        const onGround = st[8];
        if (typeof sLat !== 'number' || typeof sLon !== 'number' || onGround) continue;
        const altFt = typeof st[7] === 'number' ? Math.round(st[7] * 3.28084) : 0;
        if (altFt < 400) continue;
        const callsign = (st[1] || st[0] || 'AIRCRAFT').trim().toUpperCase();
        const gsKt = typeof st[9] === 'number' ? Math.round(st[9] * 1.94384) : 0;
        results.push({
          hex: st[0] || callsign,
          callsign,
          lat: sLat,
          lon: sLon,
          altitudeFt: altFt,
          groundSpeedKt: gsKt,
          trackDeg: typeof st[10] === 'number' ? st[10] : 0,
        });
      }
      if (results.length > 0) return results;
    }
  } catch {
    // ignore
  } finally {
    window.clearTimeout(osTimer);
  }
  return [];
}

const HAWAII_IATA = new Set(['HNL', 'OGG', 'KOA', 'ITO', 'LIH', 'MKK', 'LNY']);
const ALASKA_IATA = new Set(['ANC', 'FAI', 'JNU', 'KTN', 'SIT', 'BET']);
const SPECIAL_ICAO: Record<string, string> = {
  LHR: 'EGLL',
  LGW: 'EGKK',
  CDG: 'LFPG',
  AMS: 'EHAM',
  FRA: 'EDDF',
  ZRH: 'LSZH',
  MAD: 'LEMD',
  BCN: 'LEBL',
  FCO: 'LIRF',
  NRT: 'RJAA',
  HND: 'RJTT',
  ICN: 'RKSI',
  SIN: 'WSSS',
  SYD: 'YSSY',
  AKL: 'NZAA',
  DXB: 'OMDB',
  YYZ: 'CYYZ',
  YVR: 'CYVR',
  YUL: 'CYUL',
  MEX: 'MMMX',
  CUN: 'MMUN',
  KEF: 'BIKF',
};

export function iataToIcao(iata: string): string {
  const code = iata.trim().toUpperCase();
  if (code.length === 4) return code;
  if (SPECIAL_ICAO[code]) return SPECIAL_ICAO[code];
  if (HAWAII_IATA.has(code)) return `PH${code.slice(0, 2)}`;
  if (ALASKA_IATA.has(code)) return `PA${code.slice(0, 2)}`;
  return `K${code}`;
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

  // 1. Try NOAA Aviation Weather METAR JSON
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(
      `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`,
      { signal: ctrl.signal }
    );
    if (res.ok) {
      const arr = (await res.json()) as Array<{
        icaoId?: string;
        fltCat?: string;
        temp?: number;
        wdir?: number | string;
        wspd?: number;
        wgst?: number;
        visib?: number | string;
        clouds?: Array<{ cover?: string; base?: number }>;
        rawOb?: string;
      }>;
      const m = Array.isArray(arr) ? arr[0] : undefined;
      if (m) {
        const catRaw = (m.fltCat || '').toUpperCase();
        const flightCategory: AirportMetarReport['flightCategory'] =
          catRaw === 'VFR' || catRaw === 'MVFR' || catRaw === 'IFR' || catRaw === 'LIFR'
            ? catRaw
            : fallbackCat;
        const firstCloud = m.clouds?.find((c) => c.cover && c.cover !== 'CLR' && c.cover !== 'SKC');
        const ceilingLabel = firstCloud
          ? `${firstCloud.cover} ${firstCloud.base ? `${firstCloud.base.toLocaleString()} ft` : ''}`.trim()
          : 'Clear (CLR)';
        const windLabel =
          typeof m.wspd === 'number' && m.wspd > 0
            ? `${typeof m.wdir === 'number' ? `${String(m.wdir).padStart(3, '0')}°` : m.wdir || 'VRB'} at ${m.wspd}${m.wgst ? `G${m.wgst}` : ''} kt`
            : 'Calm';
        const visNum =
          typeof m.visib === 'number'
            ? m.visib
            : typeof m.visib === 'string'
            ? parseFloat(m.visib.replace('+', '')) || fallbackVisMi
            : fallbackVisMi;
        return {
          icao: m.icaoId || icao,
          iata: iata.toUpperCase(),
          flightCategory,
          ceilingLabel,
          windLabel,
          windDirDeg: typeof m.wdir === 'number' ? m.wdir : null,
          windSpeedKt: typeof m.wspd === 'number' ? m.wspd : null,
          visibilityMiles: Math.round(visNum),
          tempC: typeof m.temp === 'number' ? Math.round(m.temp) : null,
          rawOb: m.rawOb,
          source: 'noaa-metar',
          fetchedAt: Date.now(),
        };
      }
    }
  } catch {
    // CORS or network fallback to Open-Meteo current wind + temp
  } finally {
    window.clearTimeout(t);
  }

  // 2. Keyless Open-Meteo live wind/temp/cloud fallback (always CORS-open!)
  const ctrl2 = new AbortController();
  const t2 = window.setTimeout(() => ctrl2.abort(), 3500);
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
    window.clearTimeout(t2);
  }

  return makeFallback();
}

/**
 * Looks up a live plane's origin & destination via adsb.lol routeset (keyless).
 */
export async function lookupNearbyAircraftRoute(
  plane: NearbyAircraft
): Promise<NearbyRouteInfo | null> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planes: [{ callsign: plane.callsign, lat: plane.lat, lng: plane.lon }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      _airports?: Array<{ iata?: string }>;
      airport_codes?: string;
    }>;
    const first = Array.isArray(rows) ? rows[0] : null;
    if (first?._airports && first._airports.length >= 2) {
      const o = first._airports[0]?.iata;
      const d = first._airports[first._airports.length - 1]?.iata;
      if (o && d && o !== d) {
        return { originIata: o, destinationIata: d, source: 'adsb.lol' };
      }
    }
    if (first?.airport_codes && first.airport_codes.includes('-')) {
      const parts = first.airport_codes.split('-').map((s) => s.trim());
      if (parts.length >= 2 && parts[0].length === 3 && parts[parts.length - 1].length === 3) {
        return {
          originIata: parts[0],
          destinationIata: parts[parts.length - 1],
          source: 'adsb.lol',
        };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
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

/**
 * Fetches live geomagnetic Kp index from NOAA Space Weather Prediction Center (no API key).
 */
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
  const timeout = window.setTimeout(() => controller.abort(), 4000);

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
    window.clearTimeout(timeout);
  }
}
