import type * as GeoJSON from 'geojson';

/**
 * Pure astronomical math for the live Day/Night solar terminator polygon on the 3D globe.
 * Zero external dependencies, zero API keys, runs in <1ms.
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Computes subsolar point [lonDeg, latDeg] for a given UTC Date. */
export function computeSubsolarPoint(date: Date = new Date()): [number, number] {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - startOfYear) / 86_400_000 + 1;
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Solar declination (radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // Equation of time (minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const subsolarLat = decl * RAD_TO_DEG;
  let subsolarLon = -15 * (utcHours - 12) - eqTime / 4;
  while (subsolarLon > 180) subsolarLon -= 360;
  while (subsolarLon < -180) subsolarLon += 360;

  return [subsolarLon, subsolarLat];
}

/**
 * Builds a GeoJSON FeatureCollection representing Earth's night hemisphere
 * for MapLibre's 3D globe / 2D map.
 */
export function buildNightTerminatorGeoJSON(date: Date = new Date()): GeoJSON.FeatureCollection {
  const [sunLon, sunLat] = computeSubsolarPoint(date);
  const declRad = sunLat * DEG_TO_RAD;
  const tanDecl = Math.tan(declRad);

  const ring: Array<[number, number]> = [];
  for (let lon = -180; lon <= 180; lon += 4) {
    const haRad = (lon - sunLon) * DEG_TO_RAD;
    let latDeg: number;
    if (Math.abs(tanDecl) < 1e-4) {
      latDeg = Math.cos(haRad) >= 0 ? -89.5 : 89.5;
    } else {
      latDeg = Math.atan(-Math.cos(haRad) / tanDecl) * RAD_TO_DEG;
    }
    ring.push([lon, Math.max(-85, Math.min(85, latDeg))]);
  }

  // Close the polygon across the winter pole (the pole in darkness)
  const darkPoleLat = sunLat >= 0 ? -85 : 85;
  ring.push([180, darkPoleLat]);
  ring.push([-180, darkPoleLat]);
  ring.push(ring[0]);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { kind: 'night-shadow' },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}
