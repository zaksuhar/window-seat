import type { FlightRecord } from '../types/flight';

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function shortestAngleDiff(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

export function buildFlightTrackCoords(flight: FlightRecord): Array<[number, number]> {
  const rawPts: Array<[number, number]> =
    flight.waypoints && flight.waypoints.length >= 2
      ? flight.waypoints.map((w) => [w.lon, w.lat])
      : [
          [flight.origin.lon, flight.origin.lat],
          [flight.destination.lon, flight.destination.lat],
        ];

  if (rawPts.length < 2) return rawPts;

  // Unwrap longitudes across the antimeridian so Pacific routes curve smoothly
  const pts: Array<[number, number]> = [rawPts[0]];
  for (let i = 1; i < rawPts.length; i++) {
    let lon = rawPts[i][0];
    const prevLon = pts[i - 1][0];
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    pts.push([lon, rawPts[i][1]]);
  }

  const dense: Array<[number, number]> = [];
  const subSteps = 28;

  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p0: [number, number] =
      i > 0 ? pts[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3: [number, number] =
      i + 2 < pts.length ? pts[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];

    for (let s = 0; s < subSteps; s++) {
      const t = s / subSteps;
      const t2 = t * t;
      const t3 = t2 * t;

      const lon =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const lat =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);

      dense.push([normalizeLon(lon), Math.max(-89.5, Math.min(89.5, lat))]);
    }
  }

  const last = pts[pts.length - 1];
  dense.push([normalizeLon(last[0]), Math.max(-89.5, Math.min(89.5, last[1]))]);
  return dense;
}

export function sampleSplineAt(
  coords: Array<[number, number]>,
  exactIdx: number
): [number, number] {
  const clamped = Math.max(0, Math.min(coords.length - 1, exactIdx));
  const i0 = Math.min(coords.length - 2, Math.floor(clamped));
  const frac = clamped - i0;
  const a = coords[i0];
  const b = coords[i0 + 1];
  let dLon = b[0] - a[0];
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return [normalizeLon(a[0] + dLon * frac), a[1] + (b[1] - a[1]) * frac];
}

export function getPlanePosition(
  coords: Array<[number, number]>,
  progressPct: number
): { pos: [number, number]; nextPos: [number, number]; floorIdx: number } {
  const exactIdx = (Math.max(0, Math.min(100, progressPct)) / 100) * (coords.length - 1);
  const floorIdx = Math.max(0, Math.min(coords.length - 2, Math.floor(exactIdx)));
  const pos = sampleSplineAt(coords, exactIdx);
  const lookAheadIdx = Math.min(coords.length - 1, exactIdx + 3.5);
  const nextPos =
    lookAheadIdx > exactIdx + 0.05
      ? sampleSplineAt(coords, lookAheadIdx)
      : sampleSplineAt(coords, Math.max(0, exactIdx - 1.5));
  return { pos, nextPos, floorIdx };
}

export function computeBearingDeg(from: [number, number], to: [number, number]): number {
  const toRad = Math.PI / 180;
  const lon1 = from[0] * toRad;
  const lat1 = from[1] * toRad;
  const lon2 = to[0] * toRad;
  const lat2 = to[1] * toRad;
  const dLon = lon2 - lon1;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function lerpAngleDeg(current: number, target: number, t: number): number {
  const diff = shortestAngleDiff(current, target);
  return normalizeLon(current + diff * t);
}
