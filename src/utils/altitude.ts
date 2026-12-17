import type { FlightRecord, ScenicPOI } from '../types/flight';

export type FlightPhase = 'Climb' | 'Cruise' | 'Descent';

export interface AltitudeEstimate {
  altitudeFt: number;
  formattedFt: string;
  phase: FlightPhase;
}

/**
 * Smooth climb -> cruise -> descent altitude profile driven by flight progress (0..100).
 * Uses cosine ease curves so scrubbing through a flight visibly updates altitude & phase cleanly.
 */
export function estimateFlightAltitude(
  flight: Pick<FlightRecord, 'cruiseAltitudeFt' | 'durationMinutes'>,
  progressPct: number
): AltitudeEstimate {
  const pct = Math.max(0, Math.min(100, progressPct));
  const cruiseFt = Math.max(8000, flight.cruiseAltitudeFt || 35000);
  const runwayFt = 400;

  // Short flights spend slightly more % in climb/descent than transoceanic jets
  const isShortHop = flight.durationMinutes <= 75;
  const climbEndPct = isShortHop ? 28 : 20;
  const descentStartPct = isShortHop ? 72 : 80;

  let rawAlt: number;
  let phase: FlightPhase;

  if (pct < climbEndPct) {
    phase = 'Climb';
    const u = pct / climbEndPct;
    // Smooth ease-in-out climb curve (fast initial climb above airport, leveling gently into cruise)
    const ease = Math.sin((u * Math.PI) / 2);
    rawAlt = runwayFt + (cruiseFt - runwayFt) * Math.pow(ease, 0.85);
  } else if (pct <= descentStartPct) {
    phase = 'Cruise';
    rawAlt = cruiseFt;
  } else {
    phase = 'Descent';
    const u = (pct - descentStartPct) / (100 - descentStartPct);
    // Smooth S-curve descent down to final approach altitude
    const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
    rawAlt = cruiseFt - (cruiseFt - runwayFt) * ease;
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
  flight: Pick<FlightRecord, 'cruiseAltitudeFt' | 'durationMinutes'>,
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
