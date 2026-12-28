import type * as GeoJSON from 'geojson';
import type { FlightRecord } from '../types/flight';
import type { LiveTrackState } from './liveTrackEngine';
import {
  computeBearingDeg,
  destinationPointNm,
  unwrapLongitudeNear,
} from './flightTrack';

export interface RouteCorridorData {
  origin: string;
  destination: string;
  sampleCount: number;
  coverage: 'typical' | 'limited' | 'none';
  timeRange?: { from: string; to: string };
  /** Observed median centerline [lon, lat][] from adsb.lol history */
  centerline: Array<[number, number]>;
  /** 85th-percentile lateral corridor half-width in nautical miles at each centerline point */
  halfWidthNm: number[];
  dominantDepHeadings?: number[];
  dominantArrHeadings?: number[];
  commonAircraft?: string[];
  faaPreferredRoutes?: Array<{ route: string; type?: string; altitude?: string }>;
  source: 'adsb.lol' | 'faa-preferred' | 'none';
  attribution?: string;
}

export interface PathTrustBadge {
  kind: 'live' | 'gps' | 'typical' | 'limited' | 'estimated';
  label: string;
  detail: string;
  isStale?: boolean;
}

const REMOTE_PAGES_CORRIDOR_BASE = 'https://zaksuhar.github.io/window-seat/';
const corridorCache = new Map<string, RouteCorridorData | null>();

export function clearRouteCorridorCache(): void {
  corridorCache.clear();
}

/**
 * Lazily loads the tiny per-route corridor JSON (~2-4 KB) for a single origin-destination pair.
 * Never bulk-downloads corridors; returns null cleanly if unavailable or offline.
 */
export async function fetchRouteCorridor(
  originIata: string,
  destIata: string,
  options: { isOffline?: boolean; fetchImpl?: typeof fetch; baseUrl?: string } = {}
): Promise<RouteCorridorData | null> {
  const o = originIata.trim().toUpperCase();
  const d = destIata.trim().toUpperCase();
  if (!o || !d || o === d) return null;

  const key = `${o}-${d}`;
  if (corridorCache.has(key)) {
    return corridorCache.get(key) ?? null;
  }

  const isOffline =
    options.isOffline ??
    (typeof navigator !== 'undefined' ? navigator.onLine === false : false);
  if (isOffline) return null;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const rawBase =
    options.baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  const cleanBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const relPath = `data/flight-routes/corridors/${encodeURIComponent(key)}.json`;
  const url = `${cleanBase}${relPath}`;

  const tryFetchCorridorUrl = async (targetUrl: string): Promise<RouteCorridorData | 'not-found' | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetchImpl(targetUrl, { signal: controller.signal });
      if (res.status === 404) return 'not-found';
      if (!res.ok) return null;
      const ct = res.headers?.get?.('content-type') || '';
      if (ct.includes('text/html')) return 'not-found';
      const data = (await res.json()) as RouteCorridorData;
      if (!data || typeof data.sampleCount !== 'number') return null;
      return data;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  let found = await tryFetchCorridorUrl(url);
  if (
    found === 'not-found' &&
    options.fetchImpl === undefined &&
    typeof window !== 'undefined' &&
    (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1') &&
    !url.startsWith(REMOTE_PAGES_CORRIDOR_BASE)
  ) {
    found = await tryFetchCorridorUrl(`${REMOTE_PAGES_CORRIDOR_BASE}${relPath}`);
  }

  if (found === 'not-found') {
    corridorCache.set(key, null);
    return null;
  }
  if (found) {
    corridorCache.set(key, found);
    return found;
  }
  return null;
}

/**
 * Builds a soft translucent corridor Polygon around a flight path.
 * Uses observed lateral spread when real corridor data is available, or a tapered
 * great-circle uncertainty band (narrow at airports, ~14 nm at cruise) so the map
 * communicates corridor width honestly instead of implying one exact line.
 */
export function buildCorridorBandPolygon(
  coords: Array<[number, number]>,
  halfWidthNmByPoint?: number[],
  unwrapRefLon?: number
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (coords.length < 3) return null;

  // Downsample to <= 64 spine points for crisp, lightweight WebGL fill rendering
  const stride = Math.max(1, Math.floor(coords.length / 60));
  const spine: Array<[number, number]> = [];
  const widths: number[] = [];

  for (let i = 0; i < coords.length; i += stride) {
    spine.push(coords[i]);
    const t = i / (coords.length - 1);
    const taper = Math.sin(Math.PI * Math.max(0.04, Math.min(0.96, t)));
    if (halfWidthNmByPoint && halfWidthNmByPoint.length > 0) {
      const wIdx = Math.min(
        halfWidthNmByPoint.length - 1,
        Math.round(t * (halfWidthNmByPoint.length - 1))
      );
      widths.push(Math.max(2.0, halfWidthNmByPoint[wIdx]));
    } else {
      widths.push(Math.max(2.5, 14.0 * taper));
    }
  }
  if (spine[spine.length - 1] !== coords[coords.length - 1]) {
    spine.push(coords[coords.length - 1]);
    widths.push(2.5);
  }

  const leftEdge: Array<[number, number]> = [];
  const rightEdge: Array<[number, number]> = [];

  for (let i = 0; i < spine.length; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(spine.length - 1, i + 1)];
    const hdg = computeBearingDeg(prev, next);
    const w = widths[i];
    let leftPt = destinationPointNm(spine[i], (hdg - 90 + 360) % 360, w);
    let rightPt = destinationPointNm(spine[i], (hdg + 90) % 360, w);
    if (typeof unwrapRefLon === 'number') {
      leftPt = [unwrapLongitudeNear(leftPt[0], unwrapRefLon), leftPt[1]];
      rightPt = [unwrapLongitudeNear(rightPt[0], unwrapRefLon), rightPt[1]];
    }
    leftEdge.push(leftPt);
    rightEdge.push(rightPt);
  }

  const ring: Array<[number, number]> = [
    ...leftEdge,
    ...rightEdge.reverse(),
    leftEdge[0],
  ];

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}

/**
 * Returns the exact honest path label & age detail for a flight.
 * Never presents observed flight count as a viewing probability.
 */
export function resolvePathTrustBadge(params: {
  liveTrack: LiveTrackState | null;
  hasLiveProxy: boolean;
  corridor: RouteCorridorData | null;
  nowMs?: number;
}): PathTrustBadge {
  const now = params.nowMs ?? Date.now();
  const trk = params.liveTrack;

  if (trk && trk.syncKind === 'gps-live' && trk.lastFixMs) {
    const ageSec = Math.max(0, Math.round((now - trk.lastFixMs) / 1000));
    const stale = ageSec > 90;
    return {
      kind: 'gps',
      label: stale ? 'GPS · Signal lost' : 'GPS',
      detail: stale
        ? `Signal lost · last seen ${Math.max(1, Math.round(ageSec / 60))}m ago`
        : `Observed · updated ${ageSec}s ago`,
      isStale: stale,
    };
  }

  if (trk && params.hasLiveProxy && trk.syncKind === 'adsb-live' && trk.lastFixMs) {
    const ageSec = Math.max(0, Math.round((now - trk.lastFixMs) / 1000));
    const stale = ageSec > 90;
    return {
      kind: 'live',
      label: stale ? 'Signal lost' : 'Live',
      detail: stale
        ? `Signal lost · last seen ${Math.max(1, Math.round(ageSec / 60))}m ago`
        : `Observed · updated ${ageSec}s ago`,
      isStale: stale,
    };
  }

  if (params.corridor && params.corridor.sampleCount >= 5) {
    return {
      kind: 'typical',
      label: `Typical route · ${params.corridor.sampleCount} flights`,
      detail: 'Flown corridor from adsb.lol history (actual runway & routing vary)',
    };
  }

  if (params.corridor && params.corridor.sampleCount > 0) {
    return {
      kind: 'limited',
      label: 'Limited coverage',
      detail: `${params.corridor.sampleCount} recent flight${
        params.corridor.sampleCount === 1 ? '' : 's'
      } observed — showing estimated corridor`,
    };
  }

  return {
    kind: 'estimated',
    label: 'Estimated route',
    detail: 'Great-circle path with typical runway alignment',
  };
}

/**
 * Converts an observed adsb.lol median corridor centerline into smooth waypoints
 * pinned to the exact airport origin & destination coordinates, so the flight track
 * follows the real flown corridor whenever >= 5 flights have been observed.
 */
export function buildCorridorWaypoints(
  flight: Pick<FlightRecord, 'origin' | 'destination' | 'waypoints'>,
  corridor: RouteCorridorData | null,
  options: { allowOverrideStaticWaypoints?: boolean } = {}
): Array<{ lat: number; lon: number }> | null {
  if (!corridor || corridor.sampleCount < 5 || corridor.centerline.length < 6) {
    return null;
  }
  // Observed adsb.lol corridors (>= 5 real flights) override static preset waypoints by default
  const allowOverride = options.allowOverrideStaticWaypoints ?? true;
  if (!allowOverride && flight.waypoints && flight.waypoints.length > 2) {
    return null;
  }
  const interior = corridor.centerline
    .slice(1, -1)
    .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))
    .map(([lon, lat]) => ({ lat, lon }));
  if (interior.length < 4) return null;
  return [
    { lat: flight.origin.lat, lon: flight.origin.lon },
    ...interior,
    { lat: flight.destination.lat, lon: flight.destination.lon },
  ];
}
