import type { FlightRecord, ScenicPOI } from '../types/flight';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
  shortestAngleDiff,
} from './flightTrack';
import { simplifyLandmarkName } from './landmarkNames';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
} from './visibility';

export type LightingBand = 'day' | 'twilight' | 'night';

export interface WhenToLookSample {
  progressPct: number;
  leftStrength: number; // 0..1 plotted above center line
  rightStrength: number; // 0..1 plotted below center line
  lighting: LightingBand;
  sunSide: 'LEFT' | 'RIGHT' | null;
}

export interface WhenToLookData {
  samples: WhenToLookSample[];
  bestMomentTitle: string;
  bestMomentProgressPct: number;
  bestMomentSide: 'LEFT' | 'RIGHT' | 'BOTH' | null;
  ariaDescription: string;
}

function formatOffsetHM(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m in`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h in` : `${h}h ${rem}m in`;
}

function poiWeight(poi: ScenicPOI): number {
  let base = 0.68;
  if (
    poi.category === 'Mountain' ||
    poi.category === 'Volcano' ||
    poi.category === 'Glacier' ||
    poi.category === 'Canyon' ||
    poi.category === 'Skyline' ||
    poi.category === 'Monument' ||
    poi.category === 'Aurora'
  ) {
    base = 0.92;
  } else if (poi.category === 'Coastline' || poi.category === 'Island' || poi.category === 'Waterway') {
    base = 0.82;
  }
  const distBonus = poi.distanceNm <= 25 ? 1.08 : poi.distanceNm <= 55 ? 0.95 : 0.78;
  return Math.min(1.0, base * distBonus);
}

/**
 * Pure on-device computation for the "When to look" timeline chart:
 * - Left view strength above center (0..1)
 * - Right view strength below center (0..1)
 * - Background lighting bands (day / twilight / night)
 * - Thin yellow sun-side indicator along the daylight/twilight portion of the flight
 * - Plain-English best moment headline and screen-reader summary
 */
export function buildWhenToLookChartData(
  flight: FlightRecord,
  numSamples = 48
): WhenToLookData {
  const count = Math.max(12, numSamples);
  const coords = buildFlightTrackCoords(flight);
  const samples: WhenToLookSample[] = [];

  for (let i = 0; i < count; i++) {
    const pct = (i / (count - 1)) * 100;
    let leftAcc = 0;
    let rightAcc = 0;

    for (const poi of flight.pois) {
      const spanPct =
        flight.durationMinutes > 0
          ? Math.max(2.6, Math.min(8.5, ((poi.visibilityWindowMin || 6) / flight.durationMinutes) * 100 * 0.9))
          : 4.5;
      const d = (pct - poi.progressPct) / spanPct;
      if (Math.abs(d) > 3.2) continue;
      const kernel = Math.exp(-0.5 * d * d) * poiWeight(poi);
      if (poi.side === 'LEFT') {
        leftAcc = Math.max(leftAcc, kernel);
      } else if (poi.side === 'RIGHT') {
        rightAcc = Math.max(rightAcc, kernel);
      } else {
        leftAcc = Math.max(leftAcc, kernel * 0.85);
        rightAcc = Math.max(rightAcc, kernel * 0.85);
      }
    }

    let lighting: LightingBand = 'day';
    let sunSide: 'LEFT' | 'RIGHT' | null = null;

    if (coords.length >= 2) {
      const { pos, nextPos } = getPlanePosition(coords, pct);
      const heading = computeBearingDeg(pos, nextPos);
      const ts = getCrossingTimestampMs(flight, pct);
      const sunElev = computeSunElevationDeg(pos[1], pos[0], ts);
      if (sunElev >= 0) {
        lighting = 'day';
      } else if (sunElev >= -12) {
        lighting = 'twilight';
      } else {
        lighting = 'night';
      }

      // Only indicate sun on a window side when the solar disk is genuinely above the aerial horizon (> -1°) — NEVER on night flights!
      if (sunElev > -1.0) {
        const sunAz = computeSunAzimuthDeg(pos[1], pos[0], ts);
        const rel = shortestAngleDiff(heading, sunAz); // negative = left of nose, positive = right
        if (Math.abs(rel) >= 12 && Math.abs(rel) <= 168) {
          sunSide = rel < 0 ? 'LEFT' : 'RIGHT';
        }
      }
    }

    samples.push({
      progressPct: pct,
      leftStrength: Number(Math.min(1, leftAcc).toFixed(3)),
      rightStrength: Number(Math.min(1, rightAcc).toFixed(3)),
      lighting,
      sunSide,
    });
  }

  // Pick the single strongest highlight sight for the concise top headline
  let bestPoi: ScenicPOI | null = null;
  let bestScore = -1;
  for (const poi of flight.pois) {
    const score = poiWeight(poi) + (poi.side === flight.aiOverview.recommendedSide ? 0.08 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestPoi = poi;
    }
  }

  const bestMomentSide = bestPoi ? bestPoi.side : null;
  const bestMomentProgressPct = bestPoi ? bestPoi.progressPct : 50;
  const sidePhrase =
    bestPoi?.side === 'LEFT'
      ? 'left side'
      : bestPoi?.side === 'RIGHT'
      ? 'right side'
      : bestPoi?.side === 'BOTH'
      ? 'both sides'
      : null;

  const bestMomentTitle = bestPoi
    ? `${simplifyLandmarkName(bestPoi.name)}, ${sidePhrase}, ${formatOffsetHM(bestPoi.etaMinutes)}`
    : `Clear cruise corridor from ${flight.origin.iata} to ${flight.destination.iata}`;

  const dayCount = samples.filter((s) => s.lighting === 'day').length;
  const nightCount = samples.filter((s) => s.lighting === 'night').length;
  const lightingSummary =
    nightCount === count
      ? 'entirely at night'
      : dayCount === count
      ? 'entirely in daylight'
      : 'spanning daylight, twilight, and night';

  const ariaDescription = `When to look chart for ${flight.origin.iata} to ${flight.destination.iata}, ${lightingSummary}. Best moment: ${bestMomentTitle}. Left window strength appears above the center line, right window strength below it. Drag along the chart to scrub the aircraft position.`;

  return {
    samples,
    bestMomentTitle,
    bestMomentProgressPct,
    bestMomentSide,
    ariaDescription,
  };
}
