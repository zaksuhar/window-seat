/**
 * WindowSeat Unified Scenic Intelligence Weight Configuration
 * Single source of truth for all left-vs-right seat verdict components.
 * Scores combine into a 2.8–9.8 rating per window side alongside Top 3 timestamped reasons.
 */

export const SCENIC_WEIGHTS = {
  /** Baseline score for a featureless open-ocean / empty corridor */
  baseline: 3.1,

  /** Maximum contribution from Takeoff & Landing runway + first-turn view geometry */
  takeoffLandingMax: 1.45,

  /** Per-landmark cruise contribution scaled by Wikidata/Wikipedia fame weight (0..10) */
  fameLandmarkScale: 0.145,

  /** Brief terminal (<=16% or >=84%) sight contribution cap */
  terminalPoiCap: 0.82,
  terminalTotalCap: 1.55,

  /** Natural Earth continuous physical geography (coastlines, fjords, lakes, rivers, glaciers) */
  coastWaterMax: 1.35,

  /** Continuous terrain relief / elevation contrast inside left/right viewing cones (Open-Meteo DEM) */
  terrainReliefMax: 1.25,

  /** GeoNames daytime urban skyline & nighttime VIIRS/log(pop) city-lights score */
  citySkylineDayMax: 0.95,
  cityLightsNightMax: 1.45,

  /** Solar comfort & front-lit aerial photography physics */
  glarePenalty: -0.5,
  frontLitShadeBonus: 0.42,
  goldenHourBonus: 0.6,

  /** High-latitude geomagnetic aurora potential (NOAA SWPC Kp >= 3.5 at night) */
  auroraBonus: 1.0,

  /** Open-ocean / empty-cruise penalties so water-only sides never inflate near 9.0 */
  emptyCruisePenalty: -0.65,
  relativeCruiseGapPenalty: -0.55,

  /** Cloud-cover visibility multipliers (separates geographic Scenic Potential from Live Visibility) */
  cloudVisibility: {
    prime: 1.04,
    fair: 0.78,
    dimmed: 0.42,
  },
} as const;

export type ConfidenceLevel = 'High' | 'Medium' | 'Estimate';
