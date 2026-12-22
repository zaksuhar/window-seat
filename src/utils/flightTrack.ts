import type { FlightRecord } from '../types/flight';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function shortestAngleDiff(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

function toVec3(lon: number, lat: number): [number, number, number] {
  const phi = lat * DEG;
  const lam = lon * DEG;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lam), cosPhi * Math.sin(lam), Math.sin(phi)];
}

function fromVec3(v: [number, number, number]): [number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  const x = v[0] / len;
  const y = v[1] / len;
  const z = Math.max(-1, Math.min(1, v[2] / len));
  return [normalizeLon(Math.atan2(y, x) * RAD), Math.asin(z) * RAD];
}

function angularDistRad(a: [number, number], b: [number, number]): number {
  const va = toVec3(a[0], a[1]);
  const vb = toVec3(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  return Math.acos(dot);
}

/**
 * True spherical great-circle interpolation (SLERP) between two [lon, lat] points.
 */
export function slerpGreatCirclePoint(
  a: [number, number],
  b: [number, number],
  t: number
): [number, number] {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const va = toVec3(a[0], a[1]);
  const vb = toVec3(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-6) {
    return [normalizeLon(a[0] + shortestAngleDiff(a[0], b[0]) * t), a[1] + (b[1] - a[1]) * t];
  }
  const sinOmega = Math.sin(omega);
  const wA = Math.sin((1 - t) * omega) / sinOmega;
  const wB = Math.sin(t * omega) / sinOmega;
  return fromVec3([
    wA * va[0] + wB * vb[0],
    wA * va[1] + wB * vb[1],
    wA * va[2] + wB * vb[2],
  ]);
}

/**
 * Builds a dense, uniformly arc-length-spaced spherical great-circle flight track.
 * Guarantees true great-circle curvature on the 3D globe, physically uniform aircraft speed
 * along the scrubber, and zero segment-clipping gaps when zoomed in.
 */
export function buildFlightTrackCoords(flight: FlightRecord): Array<[number, number]> {
  const rawPts: Array<[number, number]> =
    flight.waypoints && flight.waypoints.length >= 2
      ? flight.waypoints.map((w) => [w.lon, w.lat])
      : [
          [flight.origin.lon, flight.origin.lat],
          [flight.destination.lon, flight.destination.lat],
        ];

  if (rawPts.length < 2) return rawPts;

  // Smooth multi-waypoint flight paths with 2 passes of spherical Chaikin corner-cutting
  // so airways curve naturally like real radar/ADS-B tracks and never form jagged zig-zags.
  let smoothPts = rawPts;
  if (rawPts.length > 2) {
    for (let pass = 0; pass < 2; pass++) {
      const next: Array<[number, number]> = [smoothPts[0]];
      for (let i = 0; i < smoothPts.length - 1; i++) {
        const a = smoothPts[i];
        const b = smoothPts[i + 1];
        if (i > 0) next.push(slerpGreatCirclePoint(a, b, 0.25));
        if (i < smoothPts.length - 2) next.push(slerpGreatCirclePoint(a, b, 0.75));
      }
      next.push(smoothPts[smoothPts.length - 1]);
      smoothPts = next;
    }
  }

  // Compute cumulative spherical arc length across smoothed waypoints
  const cumLen: number[] = [0];
  let totalLen = 0;
  for (let i = 0; i < smoothPts.length - 1; i++) {
    const segLen = Math.max(1e-6, angularDistRad(smoothPts[i], smoothPts[i + 1]));
    totalLen += segLen;
    cumLen.push(totalLen);
  }

  if (totalLen < 1e-6) return smoothPts;

  // 160 uniformly spaced spherical great-circle samples along the entire route
  const totalSamples = 160;
  const dense: Array<[number, number]> = [];
  let segIdx = 0;

  for (let s = 0; s <= totalSamples; s++) {
    const targetDist = (s / totalSamples) * totalLen;
    while (segIdx < smoothPts.length - 2 && cumLen[segIdx + 1] < targetDist) {
      segIdx++;
    }
    const segStart = cumLen[segIdx];
    const segSpan = Math.max(1e-7, cumLen[segIdx + 1] - segStart);
    const localT = Math.max(0, Math.min(1, (targetDist - segStart) / segSpan));
    const pt = slerpGreatCirclePoint(smoothPts[segIdx], smoothPts[segIdx + 1], localT);
    dense.push([pt[0], Math.max(-89.5, Math.min(89.5, pt[1]))]);
  }

  return dense;
}

export function sampleSplineAt(
  coords: Array<[number, number]>,
  exactIdx: number
): [number, number] {
  const clamped = Math.max(0, Math.min(coords.length - 1, exactIdx));
  const i0 = Math.min(coords.length - 2, Math.floor(clamped));
  const frac = clamped - i0;
  return slerpGreatCirclePoint(coords[i0], coords[i0 + 1], frac);
}

export function getPlanePosition(
  coords: Array<[number, number]>,
  progressPct: number
): { pos: [number, number]; nextPos: [number, number]; floorIdx: number } {
  const exactIdx = (Math.max(0, Math.min(100, progressPct)) / 100) * (coords.length - 1);
  const floorIdx = Math.max(0, Math.min(coords.length - 2, Math.floor(exactIdx)));
  const pos = sampleSplineAt(coords, exactIdx);
  const lookAheadIdx = Math.min(coords.length - 1, exactIdx + 2.5);
  const nextPos =
    lookAheadIdx > exactIdx + 0.05
      ? sampleSplineAt(coords, lookAheadIdx)
      : sampleSplineAt(coords, Math.max(0, exactIdx - 1.5));
  return { pos, nextPos, floorIdx };
}

export function computeBearingDeg(from: [number, number], to: [number, number]): number {
  const lon1 = from[0] * DEG;
  const lat1 = from[1] * DEG;
  const lon2 = to[0] * DEG;
  const lat2 = to[1] * DEG;
  const dLon = lon2 - lon1;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD) + 360) % 360;
}

export function lerpAngleDeg(current: number, target: number, t: number): number {
  const diff = shortestAngleDiff(current, target);
  return normalizeLon(current + diff * t);
}
