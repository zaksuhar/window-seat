import type * as GeoJSON from 'geojson';
import type { FlightRecord } from '../types/flight';
import { findAirport } from '../data/airports';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from './flightTrack';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
} from './visibility';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export interface CelestialTimelineMoment {
  id: string;
  kind: 'sunrise' | 'sunset' | 'moonrise' | 'moonset' | 'aurora';
  label: string;
  etaMinutes: number;
  progressPct: number;
  side: 'LEFT' | 'RIGHT' | 'AHEAD';
  isHorizonHighlight: boolean;
  detail: string;
}

export interface RouteMoonSummary {
  illuminationPct: number;
  phaseName: string;
  visibleOnRoute: boolean;
  dominantSide: 'LEFT' | 'RIGHT' | 'AHEAD';
}

export interface ReverseDiscoveryRoute {
  originIata: string;
  destIata: string;
  label: string;
  closestPassMiles: number;
}

/**
 * Computes approximate lunar position (elevation & azimuth in degrees) + illumination %
 * using low-precision geocentric ecliptic astronomy (accurate within ~1.5°, 100% client-side, zero APIs).
 */
export function computeMoonPosition(
  lat: number,
  lon: number,
  timestampMs: number
): { elevationDeg: number; azimuthDeg: number; illuminationPct: number; phaseName: string } {
  const d = timestampMs / 86_400_000 - 10957.5; // days since J2000.0
  const L = (218.316 + 13.176396 * d) % 360; // mean longitude
  const M = (134.963 + 13.064993 * d) % 360; // mean anomaly
  const F = (93.272 + 13.22935 * d) % 360; // mean distance

  const lonEcl = (L + 6.289 * Math.sin(M * DEG)) * DEG;
  const latEcl = 5.128 * Math.sin(F * DEG) * DEG;
  const eps = 23.4397 * DEG;

  const sinDec = Math.sin(latEcl) * Math.cos(eps) + Math.cos(latEcl) * Math.sin(eps) * Math.sin(lonEcl);
  const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
  const ra = Math.atan2(
    Math.sin(lonEcl) * Math.cos(eps) - Math.tan(latEcl) * Math.sin(eps),
    Math.cos(lonEcl)
  );

  // Greenwich Mean Sidereal Time
  const gmst = (280.46061837 + 360.98564736629 * d) * DEG;
  const ha = gmst + lon * DEG - ra;
  const phi = lat * DEG;

  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha);
  const elevationDeg = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;

  const azRad = Math.atan2(
    -Math.sin(ha),
    Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha)
  );
  const azimuthDeg = (azRad * RAD + 360) % 360;

  // Synodic lunar phase (new moon reference: Jan 6, 2000 18:14 UTC)
  const synodicMonth = 29.53058867;
  const daysSinceRef = (timestampMs - Date.UTC(2000, 0, 6, 18, 14, 0)) / 86_400_000;
  const cycle = ((daysSinceRef % synodicMonth) + synodicMonth) % synodicMonth;
  const phaseAngle = (cycle / synodicMonth) * 2 * Math.PI;
  const illuminationPct = Math.round(((1 - Math.cos(phaseAngle)) / 2) * 100);

  const phaseName =
    illuminationPct >= 92
      ? 'Full Moon'
      : illuminationPct <= 8
      ? 'New Moon'
      : cycle < synodicMonth / 2
      ? illuminationPct >= 55
        ? 'Waxing Gibbous'
        : 'Waxing Crescent'
      : illuminationPct >= 55
      ? 'Waning Gibbous'
      : 'Waning Crescent';

  return { elevationDeg, azimuthDeg, illuminationPct, phaseName };
}

function classifyWindowSide(relAngleDeg: number): 'LEFT' | 'RIGHT' | 'AHEAD' {
  if (Math.abs(relAngleDeg) <= 22) return 'AHEAD';
  return relAngleDeg < 0 ? 'LEFT' : 'RIGHT';
}

/**
 * Scans a flight route for exact Sunrise, Sunset, Moonrise, Moonset, and dark high-latitude Aurora
 * crossings so they can be merged cleanly inline into the chronological POI Timeline.
 */
export function computeRouteCelestialMoments(
  flight: FlightRecord,
  kpIndex = 0
): {
  moments: CelestialTimelineMoment[];
  moon: RouteMoonSummary;
} {
  const coords = buildFlightTrackCoords(flight);
  const defaultMoon: RouteMoonSummary = {
    illuminationPct: 50,
    phaseName: 'Half Moon',
    visibleOnRoute: false,
    dominantSide: 'RIGHT',
  };
  if (coords.length < 2) return { moments: [], moon: defaultMoon };

  const steps = 28;
  const moments: CelestialTimelineMoment[] = [];
  let prevSunElev: number | null = null;
  let prevMoonElev: number | null = null;
  let moonVisibleCount = 0;
  let moonLeftCount = 0;
  let moonRightCount = 0;
  let midMoon = defaultMoon;

  // Track best dark auroral-oval window (only surfaced when NOAA Kp + latitude genuinely support aurora!)
  const ovalMinLat = Math.max(48, 66.5 - Math.max(0, kpIndex) * 2.4);
  let bestAurora: {
    absLat: number;
    lat: number;
    pct: number;
    etaMinutes: number;
    side: 'LEFT' | 'RIGHT' | 'AHEAD';
  } | null = null;

  for (let i = 0; i <= steps; i++) {
    const pct = (i / steps) * 100;
    const { pos, nextPos } = getPlanePosition(coords, pct);
    const heading = computeBearingDeg(pos, nextPos);
    const ts = getCrossingTimestampMs(flight, pct);

    const sunElev = computeSunElevationDeg(pos[1], pos[0], ts);
    const sunAz = computeSunAzimuthDeg(pos[1], pos[0], ts);
    let sunRel = ((sunAz - heading + 540) % 360) - 180;
    if (sunRel < -180) sunRel += 360;

    const moonPos = computeMoonPosition(pos[1], pos[0], ts);
    let moonRel = ((moonPos.azimuthDeg - heading + 540) % 360) - 180;
    if (moonRel < -180) moonRel += 360;

    if (i === Math.floor(steps / 2)) {
      midMoon = {
        illuminationPct: moonPos.illuminationPct,
        phaseName: moonPos.phaseName,
        visibleOnRoute: false,
        dominantSide: classifyWindowSide(moonRel),
      };
    }

    if (moonPos.elevationDeg > 2) {
      moonVisibleCount++;
      if (moonRel < 0) moonLeftCount++;
      else moonRightCount++;
    }

    const etaMinutes = Math.max(1, Math.round((pct / 100) * Math.max(20, flight.durationMinutes)));

    // Detect real dark high-latitude Aurora Borealis / Australis window (NOAA OVATION latitude vs Kp)
    const absLat = Math.abs(pos[1]);
    if (
      i > 1 &&
      i < steps - 1 &&
      sunElev < -6 &&
      absLat >= ovalMinLat &&
      (kpIndex >= 2.5 || (absLat >= 62 && kpIndex >= 1.5))
    ) {
      const poleAz = pos[1] >= 0 ? 0 : 180;
      let poleRel = ((poleAz - heading + 540) % 360) - 180;
      if (poleRel < -180) poleRel += 360;
      if (!bestAurora || absLat > bestAurora.absLat) {
        bestAurora = {
          absLat,
          lat: pos[1],
          pct,
          etaMinutes,
          side: classifyWindowSide(poleRel),
        };
      }
    }

    // Detect Sunrise / Sunset horizon crossing (at -0.8° apparent horizon from cruise altitude)
    if (prevSunElev !== null && i > 0 && i < steps) {
      if (prevSunElev < -0.8 && sunElev >= -0.8) {
        const side = classifyWindowSide(sunRel);
        moments.push({
          id: `celestial-sunrise-${flight.id}`,
          kind: 'sunrise',
          label: 'Sunrise',
          etaMinutes,
          progressPct: Math.round(pct),
          side,
          isHorizonHighlight: true,
          detail: `First golden light breaks across the horizon off your ${
            side === 'AHEAD' ? 'nose' : side === 'LEFT' ? 'left window' : 'right window'
          }.`,
        });
      } else if (prevSunElev > -0.8 && sunElev <= -0.8) {
        const side = classifyWindowSide(sunRel);
        moments.push({
          id: `celestial-sunset-${flight.id}`,
          kind: 'sunset',
          label: 'Sunset',
          etaMinutes,
          progressPct: Math.round(pct),
          side,
          isHorizonHighlight: true,
          detail: `Sun dips below the cloud deck with crimson twilight off your ${
            side === 'AHEAD' ? 'nose' : side === 'LEFT' ? 'left window' : 'right window'
          }.`,
        });
      }
    }

    // Detect Moonrise / Moonset (only surface when moon illumination >= 20% so it's actually visible!)
    if (prevMoonElev !== null && i > 0 && i < steps && moonPos.illuminationPct >= 20) {
      if (prevMoonElev < 0 && moonPos.elevationDeg >= 0) {
        const side = classifyWindowSide(moonRel);
        moments.push({
          id: `celestial-moonrise-${flight.id}`,
          kind: 'moonrise',
          label: `${moonPos.phaseName} Rise`,
          etaMinutes,
          progressPct: Math.round(pct),
          side,
          isHorizonHighlight: moonPos.illuminationPct >= 80 && sunElev < 4,
          detail: `${moonPos.illuminationPct}% lit moon rises over the horizon.`,
        });
      } else if (prevMoonElev > 0 && moonPos.elevationDeg <= 0) {
        const side = classifyWindowSide(moonRel);
        moments.push({
          id: `celestial-moonset-${flight.id}`,
          kind: 'moonset',
          label: `${moonPos.phaseName} Set`,
          etaMinutes,
          progressPct: Math.round(pct),
          side,
          isHorizonHighlight: false,
          detail: `${moonPos.illuminationPct}% lit moon sets near the horizon.`,
        });
      }
    }

    prevSunElev = sunElev;
    prevMoonElev = moonPos.elevationDeg;
  }

  if (bestAurora) {
    const isNorth = bestAurora.lat >= 0;
    moments.push({
      id: `celestial-aurora-${flight.id}`,
      kind: 'aurora',
      label: isNorth
        ? `Aurora Borealis · Kp ${kpIndex.toFixed(1)}`
        : `Aurora Australis · Kp ${kpIndex.toFixed(1)}`,
      etaMinutes: bestAurora.etaMinutes,
      progressPct: Math.round(bestAurora.pct),
      side: bestAurora.side,
      isHorizonHighlight: kpIndex >= 4 || bestAurora.absLat >= 62,
      detail: `Dark high-latitude crossing (${Math.round(bestAurora.absLat)}°${isNorth ? 'N' : 'S'}) — scan the ${
        isNorth ? 'northern' : 'southern'
      } horizon for green-violet curtains.`,
    });
  }

  return {
    moments: moments.slice(0, 5),
    moon: {
      ...midMoon,
      visibleOnRoute: moonVisibleCount > 0,
      dominantSide:
        moonLeftCount === moonRightCount
          ? midMoon.dominantSide
          : moonLeftCount > moonRightCount
          ? 'LEFT'
          : 'RIGHT',
    },
  };
}

/**
 * Generates a subtle real-time Solar Day/Night Terminator GeoJSON polygon for the 3D globe.
 * Pure spherical math — zero API calls, zero external tiles.
 */
export function buildSolarTerminatorGeoJSON(date: Date = new Date()): GeoJSON.FeatureCollection {
  const ms = date.getTime();
  const d = ms / 86_400_000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * DEG;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const eps = 23.439 * DEG;
  const dec = Math.asin(Math.sin(eps) * Math.sin(L));

  // Subsolar longitude
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let subsolarLon = (12 - utcHours) * 15;
  if (subsolarLon > 180) subsolarLon -= 360;
  if (subsolarLon < -180) subsolarLon += 360;

  const tanDec = Math.tan(dec);
  const ring: Array<[number, number]> = [];
  for (let lon = -180; lon <= 180; lon += 4) {
    const ha = (lon - subsolarLon) * DEG;
    const latRad =
      Math.abs(tanDec) < 1e-4
        ? 0
        : Math.atan(-Math.cos(ha) / tanDec);
    const latDeg = Math.max(-85, Math.min(85, latRad * RAD));
    ring.push([lon, latDeg]);
  }

  // Close polygon over whichever polar hemisphere is currently in night
  const nightPoleLat = dec >= 0 ? -85 : 85;
  ring.push([180, nightPoleLat]);
  ring.push([-180, nightPoleLat]);
  ring.push(ring[0]);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}

const SCENIC_DISCOVERY_CORRIDORS: Array<{ origin: string; dest: string }> = [
  { origin: 'KOA', dest: 'HNL' },
  { origin: 'HNL', dest: 'LIH' },
  { origin: 'OGG', dest: 'ITO' },
  { origin: 'AKL', dest: 'ZQN' },
  { origin: 'BOO', dest: 'SVJ' },
  { origin: 'SEA', dest: 'ANC' },
  { origin: 'JFK', dest: 'LAX' },
  { origin: 'JFK', dest: 'LHR' },
  { origin: 'LGA', dest: 'MKE' },
  { origin: 'HNL', dest: 'JFK' },
  { origin: 'SFO', dest: 'NRT' },
  { origin: 'SFO', dest: 'HNL' },
  { origin: 'LAS', dest: 'SFO' },
  { origin: 'DEN', dest: 'SLC' },
  { origin: 'ZRH', dest: 'FCO' },
];

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Reverse Discovery (Raylie-inspired): given any landmark or airport coordinate,
 * finds scenic routes whose flight corridor passes closest to that spot!
 */
export function findScenicRoutesNearLocation(
  lat: number,
  lon: number,
  maxResults = 3
): ReverseDiscoveryRoute[] {
  const ranked: ReverseDiscoveryRoute[] = [];

  for (const pair of SCENIC_DISCOVERY_CORRIDORS) {
    const o = findAirport(pair.origin);
    const d = findAirport(pair.dest);
    if (!o || !d) continue;

    // Sample 10 points along the corridor to compute closest pass distance
    let minMiles = Infinity;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const sLat = o.lat + (d.lat - o.lat) * t;
      let dLon = d.lon - o.lon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      let sLon = o.lon + dLon * t;
      if (sLon > 180) sLon -= 360;
      if (sLon < -180) sLon += 360;
      const dist = haversineMiles(lat, lon, sLat, sLon);
      if (dist < minMiles) minMiles = dist;
    }

    if (minMiles <= 320) {
      ranked.push({
        originIata: o.iata,
        destIata: d.iata,
        label: `${o.iata} → ${d.iata}`,
        closestPassMiles: Math.max(1, Math.round(minMiles)),
      });
    }
  }

  ranked.sort((a, b) => a.closestPassMiles - b.closestPassMiles);
  return ranked.slice(0, maxResults);
}
