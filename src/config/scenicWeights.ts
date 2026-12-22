/**
 * WindowSeat Unified Scenic Intelligence Weight Configuration
 * Single source of truth for all left-vs-right seat verdict components.
 * Scores combine into a 2.8–9.8 rating per window side alongside Top 3 timestamped reasons.
 */

export const SCENIC_WEIGHTS = {
  /** Calibrated baseline so ordinary farmland/water corridors stay honest (~5.5–7.6) while epic alpine/volcanic routes hit 8.5–9.7 */
  baseline: 3.35,

  /** Maximum contribution from Takeoff & Landing runway + first-turn view geometry */
  takeoffLandingMax: 1.35,

  /** Per-landmark cruise contribution scaled by Wikidata/Wikipedia fame weight (0..10) */
  fameLandmarkScale: 0.145,

  /** Brief terminal (<=16% or >=84%) sight contribution cap */
  terminalPoiCap: 0.88,
  terminalTotalCap: 1.65,

  /** Natural Earth continuous physical geography (coastlines, fjords, lakes, rivers, glaciers) */
  coastWaterMax: 1.35,

  /** Continuous terrain relief / elevation contrast inside left/right viewing cones (Open-Meteo DEM) */
  terrainReliefMax: 1.25,

  /** GeoNames daytime urban skyline & nighttime VIIRS/log(pop) city-lights score */
  citySkylineDayMax: 0.85,
  cityLightsNightMax: 1.4,

  /** Solar comfort & front-lit aerial photography physics */
  glarePenalty: -0.55,
  frontLitShadeBonus: 0.52,
  goldenHourBonus: 0.62,

  /** High-latitude geomagnetic aurora potential (NOAA SWPC Kp >= 3.5 at night) */
  auroraBonus: 1.05,

  /** Open-ocean / empty-cruise penalties so water-only sides never inflate near 9.0 */
  emptyCruisePenalty: -0.75,
  relativeCruiseGapPenalty: -0.6,

  /** Gentle cloud-cover visibility multipliers (preserves real geographic scenic value even on cloudy Arctic/coastal days) */
  cloudVisibility: {
    prime: 1.06,
    fair: 0.93,
    dimmed: 0.8,
  },
} as const;

export type ConfidenceLevel = 'High' | 'Medium' | 'Estimate';
