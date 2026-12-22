/**
 * WindowSeat Unified Scenic Intelligence Weight Configuration
 * Single source of truth for all left-vs-right seat verdict components.
 * Scores combine into a 2.8–9.8 rating per window side alongside Top 3 timestamped reasons.
 */

export const SCENIC_WEIGHTS = {
  /** Baseline score for a standard corridor before landform & sun bonuses */
  baseline: 3.85,

  /** Maximum contribution from Takeoff & Landing runway + first-turn view geometry */
  takeoffLandingMax: 1.5,

  /** Per-landmark cruise contribution scaled by Wikidata/Wikipedia fame weight (0..10) */
  fameLandmarkScale: 0.16,

  /** Brief terminal (<=16% or >=84%) sight contribution cap */
  terminalPoiCap: 1.05,
  terminalTotalCap: 2.05,

  /** Natural Earth continuous physical geography (coastlines, fjords, lakes, rivers, glaciers) */
  coastWaterMax: 1.55,

  /** Continuous terrain relief / elevation contrast inside left/right viewing cones (Open-Meteo DEM) */
  terrainReliefMax: 1.45,

  /** GeoNames daytime urban skyline & nighttime VIIRS/log(pop) city-lights score */
  citySkylineDayMax: 1.05,
  cityLightsNightMax: 1.55,

  /** Solar comfort & front-lit aerial photography physics */
  glarePenalty: -0.45,
  frontLitShadeBonus: 0.48,
  goldenHourBonus: 0.65,

  /** High-latitude geomagnetic aurora potential (NOAA SWPC Kp >= 3.5 at night) */
  auroraBonus: 1.1,

  /** Open-ocean / empty-cruise penalties so water-only sides never inflate near 9.0 */
  emptyCruisePenalty: -0.75,
  relativeCruiseGapPenalty: -0.6,

  /** Gentle cloud-cover visibility multipliers (preserves real geographic scenic value even on cloudy Arctic/coastal days) */
  cloudVisibility: {
    prime: 1.08,
    fair: 0.94,
    dimmed: 0.8,
  },
} as const;

export type ConfidenceLevel = 'High' | 'Medium' | 'Estimate';
