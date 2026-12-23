import type { FlightRecord, ScenicPOI } from '../types/flight';

export type FlightPhase = 'Climb' | 'Cruise' | 'Descent';

export interface AltitudeEstimate {
  altitudeFt: number;
  formattedFt: string;
  phase: FlightPhase;
}

const STATUTE_MILE_TO_NM = 0.868976;
export const CLIMB_NM_PER_1000FT = 3.6;
export const DESCENT_NM_PER_1000FT = 3.1;

/**
 * Computes climb/descent phase boundaries (in % of route distance) using realistic
 * aviation climb (~3.6 nm per 1,000 ft) and descent (~3.1 nm per 1,000 ft) profiles.
 */
export function computeVerticalProfileBounds(
  flight: Pick<FlightRecord, 'cruiseAltitudeFt' | 'durationMinutes'> &
    Partial<Pick<FlightRecord, 'distanceMiles' | 'cruiseSpeedMph'>>
): {
  totalNm: number;
  climbNm: number;
  descentNm: number;
  climbEndPct: number;
  descentStartPct: number;
  effectiveCruiseFt: number;
  runwayFt: number;
} {
  const nominalCruiseFt = Math.max(8000, flight.cruiseAltitudeFt || 35000);
  const runwayFt = 400;
  const speedMph = flight.cruiseSpeedMph && flight.cruiseSpeedMph > 100 ? flight.cruiseSpeedMph : 490;
  const estimatedMiles = Math.max(35, Math.max(15, (flight.durationMinutes || 60) - 20) * (speedMph / 60));
  const totalMiles =
    typeof flight.distanceMiles === 'number' && flight.distanceMiles > 0
      ? flight.distanceMiles
      : estimatedMiles;
  const totalNm = Math.max(20, totalMiles * STATUTE_MILE_TO_NM);

  const altGainFt = Math.max(0, nominalCruiseFt - runwayFt);
  const idealClimbNm = (altGainFt / 1000) * CLIMB_NM_PER_1000FT;
  const idealDescentNm = (altGainFt / 1000) * DESCENT_NM_PER_1000FT;

  if (idealClimbNm + idealDescentNm <= totalNm) {
    return {
      totalNm,
      climbNm: idealClimbNm,
      descentNm: idealDescentNm,
      climbEndPct: (idealClimbNm / totalNm) * 100,
      descentStartPct: 100 - (idealDescentNm / totalNm) * 100,
      effectiveCruiseFt: nominalCruiseFt,
      runwayFt,
    };
  }

  // Short route where climb + descent would exceed route length: preserve the 3.6 : 3.1 ratio
  const climbShare = CLIMB_NM_PER_1000FT / (CLIMB_NM_PER_1000FT + DESCENT_NM_PER_1000FT);
  const climbNm = totalNm * climbShare;
  const descentNm = totalNm - climbNm;
  const peakAltFt = Math.min(
    nominalCruiseFt,
    Math.max(runwayFt + 2000, runwayFt + (climbNm / CLIMB_NM_PER_1000FT) * 1000)
  );
  const climbEndPct = climbShare * 100;
  return {
    totalNm,
    climbNm,
    descentNm,
    climbEndPct,
    descentStartPct: climbEndPct,
    effectiveCruiseFt: peakAltFt,
    runwayFt,
  };
}

/**
 * Smooth climb -> cruise -> descent altitude profile driven by flight progress (0..100).
 * Uses ~3.6 nm per 1,000 ft for climb and ~3.1 nm per 1,000 ft for descent.
 */
export function estimateFlightAltitude(
  flight: Pick<FlightRecord, 'cruiseAltitudeFt' | 'durationMinutes'> &
    Partial<Pick<FlightRecord, 'distanceMiles' | 'cruiseSpeedMph'>>,
  progressPct: number
): AltitudeEstimate {
  const pct = Math.max(0, Math.min(100, progressPct));
  const { climbEndPct, descentStartPct, effectiveCruiseFt, runwayFt } =
    computeVerticalProfileBounds(flight);

  let rawAlt: number;
  let phase: FlightPhase;

  if (pct < climbEndPct) {
    phase = 'Climb';
    const u = climbEndPct > 0 ? pct / climbEndPct : 1;
    // Smooth ease-in-out climb curve (fast initial climb above airport, leveling gently into cruise)
    const ease = Math.sin((u * Math.PI) / 2);
    rawAlt = runwayFt + (effectiveCruiseFt - runwayFt) * Math.pow(ease, 0.85);
  } else if (pct <= descentStartPct) {
    phase = 'Cruise';
    rawAlt = effectiveCruiseFt;
  } else {
    phase = 'Descent';
    const denom = Math.max(1e-6, 100 - descentStartPct);
    const u = (pct - descentStartPct) / denom;
    // Smooth S-curve descent down to final approach altitude
    const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
    rawAlt = effectiveCruiseFt - (effectiveCruiseFt - runwayFt) * ease;
  }

  const rounded = Math.max(200, Math.round(rawAlt / 100) * 100);
  return {
    altitudeFt: rounded,
    formattedFt: `${rounded.toLocaleString()} ft`,
    phase,
  };
}

/**
 * Generates an informative altitude & visibility note for a POI based on its flight phase & altitude.
 */
export function getPoiAltitudeNote(
  flight: Pick<FlightRecord, 'cruiseAltitudeFt' | 'durationMinutes'> &
    Partial<Pick<FlightRecord, 'distanceMiles' | 'cruiseSpeedMph'>>,
  poi: ScenicPOI
): string {
  if (poi.altitudeNote) return poi.altitudeNote;
  const est = estimateFlightAltitude(flight, poi.progressPct);
  if (est.phase === 'Climb') {
    return `Low-altitude climb (~${est.formattedFt}) keeps shoreline, valleys, and urban detail sharp.`;
  }
  if (est.phase === 'Descent') {
    return `Approach descent (~${est.formattedFt}) offers crisp close-up perspective on landmarks below.`;
  }
  return `Cruise altitude (~${est.formattedFt}) opens sweeping panoramic views across wide horizons.`;
}

/**
 * Computes a zoom-aware simulation speed multiplier in [0.04, 1.0] so zoomed-in close-ups
 * glide smoothly across ground terrain instead of zipping out of frame.
 */
export function computeZoomAdaptiveSpeedScale(
  zoomScaleRatio: number,
  distanceMiles: number
): number {
  const ratio = Math.max(1, zoomScaleRatio);
  if (ratio <= 1.25) return 1;
  // Extra damping on ultra-long flights when zoomed tightly onto local landmarks
  const distFactor = Math.max(1, Math.sqrt(Math.max(120, distanceMiles) / 300));
  const raw = 1 / (Math.pow(ratio, 0.92) * (ratio > 2.2 ? distFactor * 0.65 : 1));
  return Math.max(0.035, Math.min(1, raw));
}
