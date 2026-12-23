import { findAirport } from '../data/airports';
import { fetchRichLiveAdsbFix } from './liveTrackEngine';

/**
 * Honest real-time web data adapters:
 * - Live ADS-B only runs via configured VITE_DATA_PROXY_URL (browsers never spray CORS-blocked ADS-B feeds)
 * - Airport weather via VITE_DATA_PROXY_URL METAR or Open-Meteo fallback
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
  source: 'adsb.lol' | 'proxy' | 'local-sim';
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

/**
 * Fetches live aircraft telemetry strictly through the configured data proxy.
 * Returns null cleanly when offline or when VITE_DATA_PROXY_URL is unset.
 */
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
 * Direct browser nearby-aircraft polling is disabled (ADS-B feeds block browser CORS).
 */
export async function fetchNearbyLivePlanes(
  _lat: number,
  _lon: number,
  _radiusNm = 140,
  _isOffline = false
): Promise<NearbyAircraft[]> {
  return [];
}

const SPECIAL_ICAO: Record<string, string> = {
  HNL: 'PHNL',
  OGG: 'PHOG',
  KOA: 'PHKO',
  ITO: 'PHTO',
  LIH: 'PHLI',
  MKK: 'PHMK',
  LNY: 'PHNY',
  ANC: 'PANC',
  FAI: 'PAFA',
  JNU: 'PAJN',
  KTN: 'PAKT',
  SIT: 'PASI',
  BET: 'PABE',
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
  const known = findAirport(code);
  if (known?.icao && known.icao.length === 4) return known.icao.toUpperCase();
  if (SPECIAL_ICAO[code]) return SPECIAL_ICAO[code];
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

  // 1. Prefer live NOAA AviationWeather METAR via configured VITE_DATA_PROXY_URL
  const rawProxy =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_DATA_PROXY_URL
      ? String(import.meta.env.VITE_DATA_PROXY_URL).trim().replace(/\/+$/, '')
      : '';
  if (rawProxy) {
    const ctrl1 = new AbortController();
    const t1 = window.setTimeout(() => ctrl1.abort(), 3500);
    try {
      const res = await fetch(`${rawProxy}/metar?ids=${encodeURIComponent(icao)}`, {
        signal: ctrl1.signal,
      });
      if (res.ok) {
        const list = (await res.json()) as Array<{
          icaoId?: string;
          rawOb?: string;
          temp?: number;
          wdir?: number | string;
          wspd?: number;
          visib?: number | string;
          fltCat?: string;
          clouds?: Array<{ cover?: string; base?: number }>;
        }>;
        const m = Array.isArray(list) ? list[0] : undefined;
        if (m) {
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
            rawMetar: m.rawOb,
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
      }
    } catch {
      // fall through to Open-Meteo fallback
    } finally {
      window.clearTimeout(t1);
    }
  }

  // 2. Keyless CORS-open Open-Meteo live airport wind/temp/cloud/visibility fallback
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
 * Direct browser adsb.lol routeset lookup is disabled (CORS-blocked); use flightNumberResolver instead.
 */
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
