import type { FlightRecord } from '../types/flight';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function shortestAngleDiff(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

/**
 * Unwraps a target longitude into the continuous coordinate branch nearest to referenceLon
 * so routes, markers, and bounding boxes crossing the +/-180 Pacific date line stay contiguous.
 */
export function unwrapLongitudeNear(lon: number, referenceLon: number): number {
  return referenceLon + shortestAngleDiff(referenceLon, lon);
}

/**
 * Keeps longitudes continuous across the antimeridian (+/-180) along a track.
 */
export function unwrapTrackLongitudes(coords: Array<[number, number]>): Array<[number, number]> {
  if (coords.length <= 1) return coords;
  const out: Array<[number, number]> = [[coords[0][0], coords[0][1]]];
  for (let i = 1; i < coords.length; i++) {
    const prevLon = out[i - 1][0];
    out.push([prevLon + shortestAngleDiff(prevLon, coords[i][0]), coords[i][1]]);
  }
  return out;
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
 * Primary commercial runway centerline true headings (degrees) for major hubs so
 * takeoff climb-out and final approach align naturally down the actual runway axis
 * instead of cutting perpendicularly across terminals.
 */
const PRIMARY_RUNWAY_HEADINGS: Record<string, number> = {
  JFK: 314,
  LGA: 44,
  EWR: 207,
  ORD: 273,
  MKE: 192,
  SFO: 284,
  LAX: 249,
  SEA: 164,
  DEN: 353,
  LAS: 259,
  MIA: 270,
  BOS: 220,
  HNL: 80,
  OGG: 23,
  KOA: 174,
  ITO: 80,
  LIH: 350,
  YVR: 264,
  YYZ: 237,
  ANC: 330,
  LHR: 271,
  CDG: 266,
  AMS: 183,
  FRA: 249,
  DUB: 278,
  ZRH: 275,
  GVA: 224,
  MXP: 348,
  VCE: 43,
  KEF: 196,
  BOO: 72,
  SVJ: 12,
  HND: 337,
  NRT: 336,
  ICN: 330,
  SIN: 23,
  SYD: 162,
  AKL: 231,
  ZQN: 230,
  SCL: 175,
  FTE: 251,
};

export function destinationPointNm(
  origin: [number, number],
  bearingDeg: number,
  distanceNm: number
): [number, number] {
  const angular = distanceNm / 3440.065;
  const lat1 = origin[1] * DEG;
  const lon1 = origin[0] * DEG;
  const brng = bearingDeg * DEG;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(angular);
  const cosAng = Math.cos(angular);
  const lat2 = Math.asin(sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(brng));
  const lon2 =
    lon1 + Math.atan2(Math.sin(brng) * sinAng * cosLat1, cosAng - sinLat1 * Math.sin(lat2));
  return [normalizeLon(lon2 * RAD), Math.max(-89.5, Math.min(89.5, lat2 * RAD))];
}

function alignRunwayHeading(runwayHdg: number, desiredCourseDeg: number): number {
  const recip = (runwayHdg + 180) % 360;
  return Math.abs(shortestAngleDiff(runwayHdg, desiredCourseDeg)) <=
    Math.abs(shortestAngleDiff(recip, desiredCourseDeg))
    ? runwayHdg
    : recip;
}

/**
 * Builds a dense, uniformly arc-length-spaced spherical great-circle flight track.
 * Aligns takeoff & final approach onto real runway centerlines for commercial airports,
 * guarantees true great-circle curvature on the 3D globe, physically uniform aircraft speed
 * along the scrubber, and zero segment-clipping gaps when zoomed in.
 */
export function buildFlightTrackCoords(flight: FlightRecord): Array<[number, number]> {
  const originPt: [number, number] = [flight.origin.lon, flight.origin.lat];
  const destPt: [number, number] = [flight.destination.lon, flight.destination.lat];
  let rawPts: Array<[number, number]>;

  if (flight.waypoints && flight.waypoints.length > 2) {
    rawPts = flight.waypoints.map((w) => [w.lon, w.lat]);
  } else {
    const routeDistNm = angularDistRad(originPt, destPt) * 3440.065;
    const depRwy = PRIMARY_RUNWAY_HEADINGS[flight.origin.iata.toUpperCase()];
    const arrRwy = PRIMARY_RUNWAY_HEADINGS[flight.destination.iata.toUpperCase()];

    if (routeDistNm >= 28 && (depRwy !== undefined || arrRwy !== undefined)) {
      const courseOut = computeBearingDeg(originPt, destPt);
      const nearDest = slerpGreatCirclePoint(originPt, destPt, 0.92);
      const courseIn = computeBearingDeg(nearDest, destPt);
      const pts: Array<[number, number]> = [originPt];

      if (depRwy !== undefined) {
        const takeoffHdg = alignRunwayHeading(depRwy, courseOut);
        const legNm = Math.min(4.2, Math.max(1.8, routeDistNm * 0.035));
        // Straight off the runway threshold, then smooth initial climb turn
        pts.push(destinationPointNm(originPt, takeoffHdg, legNm * 0.55));
        pts.push(destinationPointNm(originPt, takeoffHdg, legNm));
      }

      // Preserve straight high-altitude great-circle cruise spine between climb & descent
      if (routeDistNm >= 60) {
        pts.push(slerpGreatCirclePoint(originPt, destPt, 0.25));
        pts.push(slerpGreatCirclePoint(originPt, destPt, 0.5));
        pts.push(slerpGreatCirclePoint(originPt, destPt, 0.75));
      } else {
        pts.push(slerpGreatCirclePoint(originPt, destPt, 0.5));
      }

      if (arrRwy !== undefined) {
        const landingHdg = alignRunwayHeading(arrRwy, courseIn);
        const approachFromBearing = (landingHdg + 180) % 360;
        const finalNm = Math.min(5.0, Math.max(2.0, routeDistNm * 0.04));
        // Final approach fix straight out from runway threshold -> smooth touchdown on centerline
        pts.push(destinationPointNm(destPt, approachFromBearing, finalNm));
        pts.push(destinationPointNm(destPt, approachFromBearing, finalNm * 0.45));
      }

      pts.push(destPt);
      rawPts = pts;
    } else {
      rawPts = [originPt, destPt];
    }
  }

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

  // Adaptive uniformly spaced spherical samples so ultra-long-haul routes stay smooth
  // and runway climb/approach legs are never undersampled.
  const totalNm = totalLen * 3440.065;
  const totalSamples = totalNm > 4000 ? 320 : totalNm > 1200 ? 240 : 160;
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
  if (coords.length === 0) {
    return { pos: [0, 0], nextPos: [0, 0], floorIdx: 0 };
  }
  if (coords.length === 1) {
    return { pos: coords[0], nextPos: coords[0], floorIdx: 0 };
  }
  const exactIdx = (Math.max(0, Math.min(100, progressPct)) / 100) * (coords.length - 1);
  const floorIdx = Math.max(0, Math.min(coords.length - 2, Math.floor(exactIdx)));
  const pos = sampleSplineAt(coords, exactIdx);

  // Physical arc-length look-ahead (~12 nm at cruise, clamped to [1.0, 2.2] indices) so heading
  // stays crisp on short hops and glides smoothly across runway turns without snapping at 100%.
  const localStepNm = Math.max(
    0.2,
    angularDistRad(coords[floorIdx], coords[Math.min(coords.length - 1, floorIdx + 1)]) * 3440.065
  );
  const lookAheadSteps = Math.max(1.0, Math.min(2.2, 12.0 / localStepNm));
  const lookAheadIdx = Math.min(coords.length - 1, exactIdx + lookAheadSteps);
  let nextPos: [number, number];
  if (lookAheadIdx > exactIdx + 0.05) {
    nextPos = sampleSplineAt(coords, lookAheadIdx);
  } else {
    // At/near 100%, extend forward along the final approach heading instead of looking backwards
    const prevIdx = Math.max(0, exactIdx - lookAheadSteps);
    const prevPos = sampleSplineAt(coords, prevIdx);
    const finalHeading = computeBearingDeg(prevPos, pos);
    const stepNm = Math.max(0.5, angularDistRad(prevPos, pos) * 3440.065);
    nextPos = destinationPointNm(pos, finalHeading, stepNm);
  }
  return { pos, nextPos, floorIdx };
}

export interface PassSideResult {
  side: 'LEFT' | 'RIGHT' | 'BOTH';
  progressPct: number;
  distMiles: number;
  distNm: number;
  inCone: boolean;
}

/**
 * Decides whether a sight is LEFT, RIGHT, or BOTH over the entire pass near the sight
 * (rather than at a single tangent point), so local runway turns near arrival/departure
 * cannot flip the dominant window side.
 */
export function classifySideOverPass(
  coords: Array<[number, number]>,
  targetLat: number,
  targetLon: number,
  altitudeFt?: number
): PassSideResult {
  if (coords.length < 2) {
    return { side: 'BOTH', progressPct: 50, distMiles: 0, distNm: 0, inCone: true };
  }

  // Ensure dense evaluation along sparse custom tracks as well as dense tracks
  let samples: Array<[number, number]> = coords;
  if (coords.length < 80) {
    const cum: number[] = [0];
    let tot = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      tot += Math.max(1e-6, angularDistRad(coords[i], coords[i + 1]));
      cum.push(tot);
    }
    if (tot >= 1e-6) {
      const targetCount = 120;
      const dense: Array<[number, number]> = [];
      let seg = 0;
      for (let s = 0; s <= targetCount; s++) {
        const d = (s / targetCount) * tot;
        while (seg < coords.length - 2 && cum[seg + 1] < d) seg++;
        const span = Math.max(1e-7, cum[seg + 1] - cum[seg]);
        const t = Math.max(0, Math.min(1, (d - cum[seg]) / span));
        dense.push(slerpGreatCirclePoint(coords[seg], coords[seg + 1], t));
      }
      samples = dense;
    }
  }

  const targetPt: [number, number] = [targetLon, targetLat];
  let bestIdx = 0;
  let bestDistNm = Infinity;
  const distsNm: number[] = new Array(samples.length);

  for (let i = 0; i < samples.length; i++) {
    const dNm = angularDistRad(samples[i], targetPt) * 3440.065;
    distsNm[i] = dNm;
    if (dNm < bestDistNm) {
      bestDistNm = dNm;
      bestIdx = i;
    }
  }

  const bestPctRaw = (bestIdx / (samples.length - 1)) * 100;
  let refinedPct = bestPctRaw;
  let refinedDistNm = bestDistNm;
  const loPct = Math.max(0, bestPctRaw - 1.5);
  const hiPct = Math.min(100, bestPctRaw + 1.5);
  for (let p = loPct; p <= hiPct; p += 0.15) {
    const { pos } = getPlanePosition(samples, p);
    const dNm = angularDistRad(pos, targetPt) * 3440.065;
    if (dNm < refinedDistNm) {
      refinedDistNm = dNm;
      refinedPct = p;
    }
  }

  const distMiles = refinedDistNm * 1.15078;
  const isTerminalPass =
    refinedPct <= 14 ||
    refinedPct >= 86 ||
    (altitudeFt !== undefined && Number.isFinite(altitudeFt) && altitudeFt < 14000);
  const passRadiusNm = isTerminalPass
    ? Math.max(refinedDistNm * 1.45, refinedDistNm + 4.5)
    : Math.max(refinedDistNm * 1.85, refinedDistNm + 28);
  let leftScore = 0;
  let rightScore = 0;
  let maxSinRel = 0;

  for (let i = 0; i < samples.length; i++) {
    const dNm = distsNm[i];
    if (dNm > passRadiusNm) continue;

    const pct = (i / (samples.length - 1)) * 100;
    const { pos, nextPos } = getPlanePosition(samples, pct);
    const heading = computeBearingDeg(pos, nextPos);
    const bearingToPoi = computeBearingDeg(pos, targetPt);
    const rel = shortestAngleDiff(heading, bearingToPoi); // + = RIGHT, - = LEFT
    const sinRel = Math.sin(rel * DEG);
    const absSin = Math.abs(sinRel);
    if (absSin > maxSinRel) maxSinRel = absSin;

    // Inverse-square proximity weighting during terminal climb/approach so the closest abeam pass
    // dominates over post-SID / pre-STAR 120° banking turns miles away!
    const proxWeight = isTerminalPass ? 1 / (dNm * dNm + 3) : 1 / (dNm + 6);
    const lateralWeight = absSin * proxWeight;
    if (sinRel > 0) rightScore += lateralWeight;
    else if (sinRel < 0) leftScore += lateralWeight;
  }

  const { pos: abeamPos, nextPos: abeamNext } = getPlanePosition(samples, refinedPct);
  const abeamRel = Math.abs(
    shortestAngleDiff(computeBearingDeg(abeamPos, abeamNext), computeBearingDeg(abeamPos, targetPt))
  );
  // Reject landmarks past the landing runway threshold (> 4.5 nm beyond touchdown, preserving scenic arrival basins like ZQN/Lake Wakatipu)
  // or behind the departure threshold (> 4.5 nm behind takeoff, pruning behind-origin 0% ghosts like Kealakekua Bay on KOA->HNL)
  const isBeyondTrackEnds =
    (refinedPct >= 99.5 && abeamRel < 55 && refinedDistNm > 4.5) ||
    (refinedPct <= 0.5 && abeamRel > 115 && refinedDistNm > 4.5);
  const inCone =
    !isBeyondTrackEnds &&
    ((abeamRel >= 14 && abeamRel <= 166) ||
      refinedDistNm <= 3.5 ||
      maxSinRel >= Math.sin(14 * DEG));

  const totalSideScore = leftScore + rightScore;
  const dominance = totalSideScore > 0 ? Math.abs(rightScore - leftScore) / totalSideScore : 0;

  // 3D depression-angle threshold for 'BOTH': at 3,000 ft climb/approach, 1.5-3.0 mi lateral is 11°-21°
  // strictly out ONE window side; only sights steeply beneath the belly (>= ~64° depression) belong to BOTH.
  const bothMilesCap =
    altitudeFt !== undefined && Number.isFinite(altitudeFt)
      ? Math.max(0.45, Math.min(3.0, (altitudeFt / 5280) * 0.48))
      : isTerminalPass
      ? 0.75
      : 2.8;

  let side: 'LEFT' | 'RIGHT' | 'BOTH';
  if (
    distMiles <= bothMilesCap ||
    (distMiles <= bothMilesCap * 2.0 && dominance < 0.14) ||
    totalSideScore < 1e-6
  ) {
    side = 'BOTH';
  } else {
    side = rightScore > leftScore ? 'RIGHT' : 'LEFT';
  }

  return {
    side,
    progressPct: Number(refinedPct.toFixed(1)),
    distMiles,
    distNm: refinedDistNm,
    inCone,
  };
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
