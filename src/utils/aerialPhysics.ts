import type { FlightRecord, ScenicPOI, WindowSide } from '../types/flight';
import { estimateFlightAltitude } from './altitude';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from './flightTrack';
import { haversineMiles } from './routePlanner';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
} from './visibility';

export interface WindApproachPrediction {
  runwayLabel: string;
  windSummary: string;
  preferredArrivalSide: 'LEFT' | 'RIGHT';
  approachNote: string;
  didFlipFromDefault: boolean;
}

export interface PoiViewingGeometry {
  depressionDeg: number;
  angleLabel: string;
  isSteepUnderWing: boolean;
  lightingTag: string;
  isFrontLit: boolean;
}

const ELEVATION_CACHE_KEY_PREFIX = 'ws_elev_los_v1_';
const memoryOccludedCache = new Map<string, Set<string>>();

/**
 * Upgrade 1: Live Wind-Based Runway Approach Side Prediction (NOAA METAR / Open-Meteo wind).
 * Aircraft take off and land INTO the wind — flipping which side faces iconic skylines & coastlines.
 */
export function predictWindDrivenApproach(
  destIata: string,
  windDirDeg: number | null,
  windSpeedKt: number | null
): WindApproachPrediction | null {
  if (windDirDeg === null || !Number.isFinite(windDirDeg)) return null;
  const iata = destIata.toUpperCase();
  const dir = ((windDirDeg % 360) + 360) % 360;
  const spd = windSpeedKt !== null ? `${Math.round(windSpeedKt)} kt` : 'light';
  const windSummary = `${String(Math.round(dir)).padStart(3, '0')}° at ${spd}`;

  if (iata === 'HNL') {
    const isKonaWind = dir >= 150 && dir <= 265;
    return {
      runwayLabel: isKonaWind ? 'Runway 26L (Kona Wind)' : 'Runway 8L (Trade Winds)',
      windSummary,
      preferredArrivalSide: isKonaWind ? 'LEFT' : 'RIGHT',
      approachNote: isKonaWind
        ? 'Kona south winds flip arrivals to Runway 26L — Diamond Head & Waikīkī shift to the Left window.'
        : 'NE trade winds favor Runway 8L — Waikīkī & Diamond Head sit cleanly on the Right window.',
      didFlipFromDefault: isKonaWind,
    };
  }
  if (iata === 'LGA') {
    const isRunway31 = dir >= 255 || dir <= 25;
    return {
      runwayLabel: isRunway31 ? 'Runway 31 (Expressway Visual)' : 'Runway 22 (River Approach)',
      windSummary,
      preferredArrivalSide: isRunway31 ? 'LEFT' : 'RIGHT',
      approachNote: isRunway31
        ? 'NW winds favor Runway 31 — Citi Field, Arthur Ashe Stadium & Flushing Meadows pass right below.'
        : 'NE/SW winds favor Runway 22 — Midtown Manhattan & East River bridges frame the Right window.',
      didFlipFromDefault: !isRunway31,
    };
  }
  if (iata === 'JFK') {
    const isCanarsie13 = dir >= 70 && dir <= 200;
    return {
      runwayLabel: isCanarsie13 ? 'Runway 13L (Canarsie Visual)' : 'Runway 31R (Rockaway Approach)',
      windSummary,
      preferredArrivalSide: isCanarsie13 ? 'LEFT' : 'RIGHT',
      approachNote: isCanarsie13
        ? 'SE winds favor Canarsie 13L — sweeping banking views of Lower Manhattan & Brooklyn on the Left.'
        : 'NW winds favor Runway 31R — Long Island South Shore beaches & Rockaway Peninsula on the Right.',
      didFlipFromDefault: isCanarsie13,
    };
  }
  if (iata === 'LAX') {
    const isReverseEast = dir >= 45 && dir <= 145;
    return {
      runwayLabel: isReverseEast ? 'Runway 6/7 (Over-Ocean East)' : 'Runway 24/25 (Standard West)',
      windSummary,
      preferredArrivalSide: isReverseEast ? 'LEFT' : 'RIGHT',
      approachNote: isReverseEast
        ? 'Rare east winds reverse LAX arrivals over Santa Monica Bay — coastal cliffs shift Left.'
        : 'Standard west flow brings Downtown LA, Hollywood Hills & SoFi Stadium right beside the cabin.',
      didFlipFromDefault: isReverseEast,
    };
  }
  if (iata === 'SFO') {
    const isSoutheastFlow = dir >= 100 && dir <= 215;
    return {
      runwayLabel: isSoutheastFlow ? 'Runway 19L (Bay South Flow)' : 'Runway 28R (Standard West)',
      windSummary,
      preferredArrivalSide: isSoutheastFlow ? 'RIGHT' : 'LEFT',
      approachNote: isSoutheastFlow
        ? 'SE storm winds flip SFO to Runway 19 — Golden Gate Bridge & Downtown SF sweep past the Right.'
        : 'Standard Runway 28 approach glides up San Francisco Bay with the Peninsula & Silicon Valley Left.',
      didFlipFromDefault: isSoutheastFlow,
    };
  }
  if (iata === 'SEA') {
    const isSouthFlow = dir >= 115 && dir <= 255;
    return {
      runwayLabel: isSouthFlow ? 'Runway 16L (South Flow)' : 'Runway 34R (North Flow)',
      windSummary,
      preferredArrivalSide: isSouthFlow ? 'LEFT' : 'RIGHT',
      approachNote: isSouthFlow
        ? 'South winds route arrivals past Downtown Seattle & Space Needle on the Left.'
        : 'North winds bring Mount Rainier & Puget Sound islands into view on the Right.',
      didFlipFromDefault: !isSouthFlow,
    };
  }

  return null;
}

/**
 * Upgrade 2: True Terrain-Ridge Line-of-Sight Raycasting (Free Open-Meteo Elevation API).
 * Samples 2 terrain elevations between the aircraft abeam point and each coastal/valley POI.
 * Returns the set of POI IDs physically blocked behind a higher intervening ridge.
 */
export async function findTerrainOccludedPoiIds(
  flight: FlightRecord,
  pois: ScenicPOI[],
  isOffline: boolean
): Promise<Set<string>> {
  const empty = new Set<string>();
  if (isOffline || pois.length === 0) return empty;

  const cacheKey = `${flight.origin.iata}-${flight.destination.iata}-${pois.map((p) => p.id).join(',')}`;
  const mem = memoryOccludedCache.get(cacheKey);
  if (mem) return mem;

  try {
    const raw = sessionStorage.getItem(`${ELEVATION_CACHE_KEY_PREFIX}${cacheKey}`);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) {
        const s = new Set(parsed);
        memoryOccludedCache.set(cacheKey, s);
        return s;
      }
    }
  } catch {
    // ignore storage errors
  }

  const coords = buildFlightTrackCoords(flight);
  if (coords.length < 2) return empty;

  // Only raycast low-relief coastal/waterway/monument POIs (tall volcanoes & mountain ranges rise above ridges)
  const candidates = pois.filter(
    (p) =>
      (p.category === 'Coastline' ||
        p.category === 'Waterway' ||
        p.category === 'Monument' ||
        p.category === 'Skyline') &&
      p.progressPct >= 8 &&
      p.progressPct <= 92
  );
  if (candidates.length === 0) return empty;

  // Build 1 single batched Open-Meteo Elevation query (3 samples per POI: 35% ray, 68% ray, and target POI)
  const lats: number[] = [];
  const lons: number[] = [];
  const meta: Array<{ poi: ScenicPOI; aircraftAltM: number }> = [];

  for (const poi of candidates) {
    const { pos } = getPlanePosition(coords, poi.progressPct);
    const aircraftAltM = estimateFlightAltitude(flight, poi.progressPct).altitudeFt * 0.3048;
    const pLon = pos[0];
    const pLat = pos[1];

    // Sample at 35%, 68%, and 100% (POI ground elevation)
    lats.push(
      Number((pLat + (poi.lat - pLat) * 0.35).toFixed(4)),
      Number((pLat + (poi.lat - pLat) * 0.68).toFixed(4)),
      Number(poi.lat.toFixed(4))
    );
    lons.push(
      Number((pLon + (poi.lon - pLon) * 0.35).toFixed(4)),
      Number((pLon + (poi.lon - pLon) * 0.68).toFixed(4)),
      Number(poi.lon.toFixed(4))
    );
    meta.push({ poi, aircraftAltM });
  }

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 4000);
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return empty;
    const data = (await res.json()) as { elevation?: number[] };
    const elevs = data.elevation;
    if (!Array.isArray(elevs) || elevs.length < meta.length * 3) return empty;

    const occluded = new Set<string>();
    for (let i = 0; i < meta.length; i++) {
      const { poi, aircraftAltM } = meta[i];
      const e35 = elevs[i * 3] ?? 0;
      const e68 = elevs[i * 3 + 1] ?? 0;
      const eTarget = elevs[i * 3 + 2] ?? 0;

      const ray35 = aircraftAltM + (eTarget - aircraftAltM) * 0.35;
      const ray68 = aircraftAltM + (eTarget - aircraftAltM) * 0.68;

      // If an intervening ridge rises > 140m above the geometric sightline ray, POI is hidden behind terrain
      if (e35 > ray35 + 140 || e68 > ray68 + 140) {
        occluded.add(poi.id);
      }
    }

    memoryOccludedCache.set(cacheKey, occluded);
    try {
      sessionStorage.setItem(
        `${ELEVATION_CACHE_KEY_PREFIX}${cacheKey}`,
        JSON.stringify(Array.from(occluded))
      );
    } catch {
      // ignore storage quota
    }
    return occluded;
  } catch {
    return empty;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Upgrades 3 & 4: Window Depression Angle (theta = atan(alt / dist)) + Front-Lit vs. Backlit Photography Physics.
 */
export function computePoiViewingGeometry(
  flight: FlightRecord,
  poi: ScenicPOI
): PoiViewingGeometry {
  const coords = buildFlightTrackCoords(flight);
  const { pos, nextPos } =
    coords.length >= 2
      ? getPlanePosition(coords, poi.progressPct)
      : { pos: [flight.origin.lon, flight.origin.lat] as [number, number], nextPos: [flight.destination.lon, flight.destination.lat] as [number, number] };

  const altFt = Math.max(1500, estimateFlightAltitude(flight, poi.progressPct).altitudeFt);
  const distMiles = Math.max(1.2, haversineMiles(pos[1], pos[0], poi.lat, poi.lon));
  const distFt = distMiles * 5280;
  const depressionDeg = Math.round((Math.atan2(altFt, distFt) * 180) / Math.PI);

  const isSteepUnderWing = depressionDeg > 64;
  const angleLabel =
    depressionDeg > 64
      ? `Directly below (${depressionDeg}°) · lean forward`
      : depressionDeg >= 48
      ? `Look ${depressionDeg}° steep down`
      : depressionDeg >= 10
      ? `Look ${depressionDeg}° down`
      : altFt < 10000
      ? 'Look out & slightly down'
      : 'Sweeping horizon view';

  // Front-lit vs. Backlit solar physics at the exact crossing timestamp
  const ts = getCrossingTimestampMs(flight, poi.progressPct);
  const sunElev = computeSunElevationDeg(pos[1], pos[0], ts);
  let lightingTag = 'Night lights';
  let isFrontLit = false;

  if (sunElev < -4) {
    lightingTag = poi.litAtNight ? 'Lit at night' : 'Dark terrain';
  } else {
    const heading = computeBearingDeg(pos, nextPos);
    const sunAz = computeSunAzimuthDeg(pos[1], pos[0], ts);
    let relSun = ((sunAz - heading + 540) % 360) - 180;
    if (relSun < -180) relSun += 360;
    const sunSide: WindowSide = relSun >= 0 ? 'RIGHT' : 'LEFT';

    if (poi.side !== 'BOTH' && poi.side !== sunSide) {
      isFrontLit = true;
      lightingTag = sunElev <= 18 ? 'Front-lit · golden glow' : 'Front-lit · vivid colors';
    } else if (sunElev <= 16) {
      lightingTag = 'Golden silhouette';
    } else {
      lightingTag = 'Backlit · cup lens to glass';
    }
  }

  return {
    depressionDeg,
    angleLabel,
    isSteepUnderWing,
    lightingTag,
    isFrontLit,
  };
}
