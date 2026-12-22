import type { FlightRecord, ScenicPOI, WindowSide } from '../types/flight';
import { estimateFlightAltitude } from './altitude';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from './flightTrack';
import { predictGlobalRunwayView } from './geoDataLoader';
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
  confidence?: 'High' | 'Medium' | 'Estimate';
}

export interface ContinuousTerrainRelief {
  leftReliefScore: number;
  rightReliefScore: number;
  maxLeftElevFt: number;
  maxRightElevFt: number;
  leftCoastalContrast: boolean;
  rightCoastalContrast: boolean;
  sampleCount: number;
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
      confidence: 'High',
    };
  }

  return null;
}

/**
 * Global OurAirports-backed runway & first-turn predictor for ANY airport worldwide.
 * Uses our 6 curated terminal rules first (High confidence), then falls back to OurAirports
 * runway headings aligned with live wind (Medium/Estimate confidence).
 */
export async function predictWindDrivenApproachGlobal(
  flight: FlightRecord,
  windDirDeg: number | null,
  windSpeedKt: number | null,
  windSource: 'noaa-metar' | 'open-meteo-fallback' | 'offline' = 'open-meteo-fallback'
): Promise<WindApproachPrediction | null> {
  const curated = predictWindDrivenApproach(
    flight.destination.iata,
    windDirDeg,
    windSpeedKt
  );
  if (curated) {
    return { ...curated, confidence: curated.confidence ?? 'High' };
  }

  const coords = buildFlightTrackCoords(flight);
  const inboundBearing =
    coords.length >= 2
      ? computeBearingDeg(coords[Math.max(0, coords.length - 8)], coords[coords.length - 1])
      : computeBearingDeg(
          [flight.origin.lon, flight.origin.lat],
          [flight.destination.lon, flight.destination.lat]
        );

  const globalPred = await predictGlobalRunwayView(
    flight.destination.iata,
    inboundBearing,
    windDirDeg,
    windSpeedKt,
    windSource
  );
  if (!globalPred) return null;

  const spd = windSpeedKt !== null ? `${Math.round(windSpeedKt)} kt` : 'light';
  const windSummary =
    windDirDeg !== null && Number.isFinite(windDirDeg)
      ? `${String(Math.round(((windDirDeg % 360) + 360) % 360)).padStart(3, '0')}° at ${spd}`
      : 'Calm / longest runway';

  return {
    runwayLabel: `${globalPred.runwayIdent} (${globalPred.confidence})`,
    windSummary,
    preferredArrivalSide: globalPred.preferredSide,
    approachNote: globalPred.summary,
    didFlipFromDefault: false,
    confidence: globalPred.confidence,
  };
}

const RELIEF_CACHE_PREFIX = 'ws_terrain_relief_v1_';
const memoryReliefCache = new Map<string, ContinuousTerrainRelief>();

function offsetLatLonNm(
  lat: number,
  lon: number,
  bearingDeg: number,
  distNm: number
): [number, number] {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (distNm / 60) * Math.cos(rad);
  const cosLat = Math.max(0.18, Math.cos((lat * Math.PI) / 180));
  const dLon = (distNm / (60 * cosLat)) * Math.sin(rad);
  return [
    Math.max(-85, Math.min(85, lat + dLat)),
    ((lon + dLon + 540) % 360) - 180,
  ];
}

/**
 * Continuous DEM-based Left vs. Right Terrain Relief & Coastal Contrast Scoring (Free Open-Meteo Elevation API).
 * Samples 6 corridor positions x 2 sides (~16 nm off-wing) in ONE single batched request so even routes with
 * zero named landmarks accurately favor mountainous ridges, coastal escarpments, and alpine relief over flat plains/ocean.
 */
export async function computeContinuousTerrainRelief(
  flight: FlightRecord,
  isOffline: boolean
): Promise<ContinuousTerrainRelief | null> {
  if (isOffline) return null;
  const key = `${flight.origin.iata}-${flight.destination.iata}`;
  const mem = memoryReliefCache.get(key);
  if (mem) return mem;

  try {
    const raw = sessionStorage.getItem(`${RELIEF_CACHE_PREFIX}${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as ContinuousTerrainRelief;
      if (parsed && typeof parsed.leftReliefScore === 'number') {
        memoryReliefCache.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }

  const coords = buildFlightTrackCoords(flight);
  if (coords.length < 2) return null;

  const samplePcts = [12, 26, 42, 58, 74, 88];
  const offWingNm = flight.distanceMiles < 220 ? 11 : 18;
  const lats: number[] = [];
  const lons: number[] = [];

  for (const pct of samplePcts) {
    const { pos, nextPos } = getPlanePosition(coords, pct);
    const hdg = computeBearingDeg(pos, nextPos);
    const leftPt = offsetLatLonNm(pos[1], pos[0], (hdg + 270) % 360, offWingNm);
    const rightPt = offsetLatLonNm(pos[1], pos[0], (hdg + 90) % 360, offWingNm);
    lats.push(
      Number(pos[1].toFixed(3)),
      Number(leftPt[0].toFixed(3)),
      Number(rightPt[0].toFixed(3))
    );
    lons.push(
      Number(pos[0].toFixed(3)),
      Number(leftPt[1].toFixed(3)),
      Number(rightPt[1].toFixed(3))
    );
  }

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 4500);
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { elevation?: number[] };
    const elevs = data.elevation;
    if (!Array.isArray(elevs) || elevs.length < samplePcts.length * 3) return null;

    let leftSum = 0;
    let rightSum = 0;
    let maxLeftM = 0;
    let maxRightM = 0;
    let leftCoastalContrast = false;
    let rightCoastalContrast = false;

    for (let i = 0; i < samplePcts.length; i++) {
      const eCenter = Math.max(0, elevs[i * 3] ?? 0);
      const eLeft = Math.max(0, elevs[i * 3 + 1] ?? 0);
      const eRight = Math.max(0, elevs[i * 3 + 2] ?? 0);

      if (eLeft > maxLeftM) maxLeftM = eLeft;
      if (eRight > maxRightM) maxRightM = eRight;

      const leftProm = Math.abs(eLeft - eCenter);
      const rightProm = Math.abs(eRight - eCenter);

      // Coastal cliff / volcanic island contrast: track over ocean (<= 15m) beside rising landmass (>= 180m)
      if (eCenter <= 15 && eLeft >= 180) leftCoastalContrast = true;
      if (eCenter <= 15 && eRight >= 180) rightCoastalContrast = true;

      leftSum += Math.min(1.5, eLeft / 1200 + leftProm / 900);
      rightSum += Math.min(1.5, eRight / 1200 + rightProm / 900);
    }

    const result: ContinuousTerrainRelief = {
      leftReliefScore: Number(
        Math.min(1.6, leftSum / samplePcts.length + (leftCoastalContrast ? 0.35 : 0)).toFixed(2)
      ),
      rightReliefScore: Number(
        Math.min(1.6, rightSum / samplePcts.length + (rightCoastalContrast ? 0.35 : 0)).toFixed(2)
      ),
      maxLeftElevFt: Math.round(maxLeftM * 3.28084),
      maxRightElevFt: Math.round(maxRightM * 3.28084),
      leftCoastalContrast,
      rightCoastalContrast,
      sampleCount: samplePcts.length,
    };

    memoryReliefCache.set(key, result);
    try {
      sessionStorage.setItem(`${RELIEF_CACHE_PREFIX}${key}`, JSON.stringify(result));
    } catch {
      // ignore storage quota
    }
    return result;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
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
