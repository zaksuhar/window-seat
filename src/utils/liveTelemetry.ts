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
  source: 'adsb.lol' | 'local-sim';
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

function normalizeFlightCallsign(flightNumber: string): string {
  return flightNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/**
 * Queries the free, keyless adsb.lol v2 API for a flight's live ADS-B state.
 * Falls back cleanly to null when offline, rate-limited, or not currently airborne.
 */
export async function fetchLiveFlightTelemetry(
  flightNumber: string,
  isOffline = false
): Promise<LiveTelemetrySnapshot | null> {
  if (isOffline) return null;
  const callsign = normalizeFlightCallsign(flightNumber);
  if (!callsign || callsign.length < 3) return null;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(`https://api.adsb.lol/v2/callsign/${encodeURIComponent(callsign)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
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
      return null;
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
      source: 'adsb.lol',
      fetchedAt: Date.now(),
    };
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
