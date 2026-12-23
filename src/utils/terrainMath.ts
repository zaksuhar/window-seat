import { smoothstep } from './flightPlaybackStore';

const DEG = Math.PI / 180;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

/**
 * Computes realistic, latitude-compensated 3D terrain exaggeration for AWS Terrarium DEM.
 *
 * - Keeps 3D terrain ALWAYS ON globally in 3D mode (including mountains, cities, bridges & coasts).
 * - Uses realistic 1.0x–1.35x relief instead of exaggerated 2.2x–2.4x spikes so cities/bridges
 *   never melt into brown mounds while the Alps, Rockies, Cascades & Himalayas still look majestic.
 * - Applies a gentle cos(lat) high-latitude taper above 45° so Web Mercator polar scaling never
 *   blows Greenland/Arctic terrain into giant blurry walls right in front of the camera lens.
 */
export function computeRealisticTerrainExaggeration(
  zoom: number,
  latDeg: number,
  isDesktop: boolean
): number {
  const absLat = Math.min(85, Math.abs(Number.isFinite(latDeg) ? latDeg : 0));
  const z = Number.isFinite(zoom) ? zoom : 7;

  // Base realistic relief: 1.35x desktop / 1.25x mobile at flight zoom, tapering to true 1.0x at z >= 12.6
  const cruiseExag = isDesktop ? 1.35 : 1.25;
  const closeUrbanT = smoothstep(9.5, 12.6, z);
  const baseExag = cruiseExag + (1.0 - cruiseExag) * closeUrbanT;

  // High-latitude Web Mercator compensation above 45° latitude (cos(45°) ≈ 0.7071)
  const latFactor =
    absLat <= 45
      ? 1.0
      : Math.max(0.45, Math.min(1.0, Math.cos(absLat * DEG) / Math.cos(45 * DEG)));

  return Number((baseExag * latFactor).toFixed(2));
}

/**
 * Converts a ground elevation in meters into vertical screen-pixel shift at a given
 * MapLibre zoom, latitude, pitch, and DEM exaggeration.
 *
 * Subtracting this offset from map.project([lon, lat]).y returns the sea-level screen Y,
 * allowing the aircraft and elevated flight line to cruise dead-level above 3D mountains
 * instead of bouncing up and down over every ridge.
 */
export function computeTerrainPixelOffset(
  terrainElevMeters: number,
  zoom: number,
  latDeg: number,
  pitchDeg: number,
  exaggeration: number
): number {
  if (!Number.isFinite(terrainElevMeters) || terrainElevMeters <= 0 || exaggeration <= 0 || pitchDeg <= 2) {
    return 0;
  }
  const clampedLat = Math.max(-82, Math.min(82, Number.isFinite(latDeg) ? latDeg : 0));
  const cosLat = Math.max(0.14, Math.cos(clampedLat * DEG));
  const metersPerPixel = (EARTH_CIRCUMFERENCE_M * cosLat) / (512 * Math.pow(2, zoom));
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) return 0;

  const verticalPx = (terrainElevMeters * exaggeration * Math.sin(pitchDeg * DEG)) / metersPerPixel;
  // Cap safely so anomalous DEM spikes can never push the track off-screen
  return Math.max(0, Math.min(260, verticalPx));
}

/**
 * Viewport-safe vertical lift (in CSS px) for the elevated cruise flight ribbon & plane.
 * Prevents the aircraft from floating above the top edge of narrow portrait mobile screens.
 */
export function computeSafeMaxLiftPx(
  pitchDeg: number,
  zoom: number,
  usableH: number,
  isMobile: boolean
): number {
  if (pitchDeg <= 6) return 0;
  const rawLift = Math.sin(pitchDeg * DEG) * Math.min(isMobile ? 68 : 112, Math.max(32, (zoom - 1.5) * (isMobile ? 9.5 : 12.8)));
  const viewportCap = Math.max(28, usableH * (isMobile ? 0.14 : 0.18));
  return Math.min(rawLift, viewportCap);
}

/**
 * Route-scaled playback camera zoom with dramatic POI zoom-in & wide route zoom-out:
 * - Cruises wide over open stretches (z 6.4–7.9 depending on route length) to frame the route corridor.
 * - Smoothly zooms IN (+2.25 zoom levels, to z ~9.0–9.9) as a scenic POI approaches and passes.
 * - Glides smoothly back OUT to the route view once the landmark is behind the wing.
 */
export function computePlaybackCameraZoom(params: {
  distanceMiles: number;
  progressPct: number;
  isMobile: boolean;
  sideBlend: number;
  poiFocusBlend: number;
}): number {
  const dist = Math.max(40, params.distanceMiles || 800);
  const pct = Math.max(0, Math.min(100, params.progressPct));
  const takeoffClose = 1 - smoothstep(1.0, 5.5, pct);
  const landingClose = smoothstep(91.0, 97.0, pct);
  const terminalBlend = Math.max(1 - smoothstep(5.5, 16.0, pct), smoothstep(84.0, 94.5, pct));

  // Wide scenic cruise framing by route length:
  // ~200 mi -> 7.8 (desktop) / 7.45 (mobile)
  // ~1000 mi -> 7.1 / 6.8
  // ~3000+ mi -> 6.55 / 6.3
  const longHaulT = smoothstep(250, 2600, dist);
  const baseCruise = (params.isMobile ? 7.45 : 7.85) - longHaulT * 1.2;
  const poiZoomBoost = Math.max(0, Math.min(1, params.poiFocusBlend)) * 2.25;

  const chaseZoom =
    baseCruise +
    terminalBlend * 0.65 +
    takeoffClose * 1.25 +
    landingClose * 1.35 +
    poiZoomBoost;

  const sideZoom =
    baseCruise +
    0.85 +
    terminalBlend * 0.45 +
    Math.max(0, Math.min(1, params.poiFocusBlend)) * 1.65;

  return Math.min(10.6, chaseZoom + (sideZoom - chaseZoom) * params.sideBlend);
}
