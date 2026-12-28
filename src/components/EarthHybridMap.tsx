import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import {
  Map as MapLibreMap,
  Marker,
  LngLatBounds,
  setMaxParallelImageRequests,
  setWorkerUrl,
  type GeoJSONSource,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { AirportInfo, FlightRecord, ScenicPOI } from '../types/flight';
import { estimateFlightAltitude } from '../utils/altitude';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
  shortestAngleDiff,
  unwrapLongitudeNear,
  unwrapTrackLongitudes,
} from '../utils/flightTrack';
import { flightPlaybackStore, smoothstep } from '../utils/flightPlaybackStore';
import {
  computePlaybackCameraZoom,
  computeRealisticTerrainExaggeration,
  computeSafeMaxLiftPx,
  computeTerrainPixelOffset,
} from '../utils/terrainMath';
import {
  buildCorridorBandPolygon,
  type RouteCorridorData,
} from '../utils/corridorLoader';
import type { LiveTrackState } from '../utils/liveTrackEngine';
import { getMapCallsign } from '../utils/flightDisplay';
import { buildNightTerminatorGeoJSON } from '../utils/solarTerminator';
import { getAirlineBrandMeta } from './AirlineEmblem';
import {
  deadReckonPlane,
  fetchNearbyLivePlanes,
  selectBalancedMapPlanes,
  type NearbyAircraft,
} from '../utils/liveTelemetry';
import { getAirlineByIcao } from '../data/airlines';
import { destinationPointNm } from '../utils/flightTrack';
import {
  BAD_AERIAL_IMAGE_RX,
  cleanCompleteSentence,
  scoreAerialExploreCandidate,
} from '../utils/aerialCuration';
import { KNOWN_LANDMARKS } from '../utils/routePlanner';
import { AIRPORTS, formatFullAirportName } from '../data/airports';
import { simplifyLandmarkName } from '../utils/landmarkNames';
import { loadGlobalAirports, queryViewportLandmarks } from '../utils/geoDataLoader';
import {
  computeSunElevationDeg,
  getCrossingTimestampMs,
  type PoiVisibilityEvaluation,
} from '../utils/visibility';

// Point MapLibre GL JS v6 explicitly at our bundled ES module Web Worker so vector tiles,
// 3D extruded buildings, Dark Mode vector basemap, and GeoJSON layers NEVER 404 on subpath hosts!
// Also allow 16 parallel raster/DEM tile fetches so satellite & terrain pixels load instantaneously.
try {
  const baseUrl = import.meta.env.BASE_URL || '/';
  const workerPath = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}assets/maplibre-gl-worker.mjs`;
  setWorkerUrl(workerPath);
  setMaxParallelImageRequests(16);
} catch {
  // ignore in non-browser contexts
}

export type Camera3DMode = 'AUTO' | 'CHASE' | 'RIGHT' | 'LEFT' | null;

type MapWithTerrainElevation = MapLibreMap & {
  queryTerrainElevation?: (lngLat: [number, number]) => number | null;
  setCenterElevation?: (elevation: number) => void;
};

/**
 * Locks MapLibre camera target elevation to sea level (0m) when stepping the flight camera so
 * 3D mountains roll smoothly underneath without bouncing the camera vertically over ridges.
 */
function jumpToSeaLevel(
  map: MapLibreMap,
  opts: Parameters<MapLibreMap['jumpTo']>[0]
): void {
  const m = map as MapWithTerrainElevation;
  m.jumpTo({ ...opts, elevation: 0 } as Parameters<MapLibreMap['jumpTo']>[0]);
  if (typeof m.setCenterElevation === 'function') {
    try {
      m.setCenterElevation(0);
    } catch {
      // ignore if unsupported by this MapLibre runtime
    }
  }
}

function queryTerrainMeters(map: MapLibreMap, lon: number, lat: number): number {
  const m = map as MapWithTerrainElevation;
  if (typeof m.queryTerrainElevation !== 'function') return 0;
  try {
    const val = m.queryTerrainElevation([lon, lat]);
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export interface ExploreMapPoi {
  id: string;
  title: string;
  summary: string;
  lat: number;
  lon: number;
  thumbnailUrl?: string;
  wikiUrl: string;
}

export interface EarthHybridMapProps {
  flights: FlightRecord[];
  activeFlight: FlightRecord | null;
  flightProgressPct: number;
  selectedPoiId: string | null;
  followPlane: boolean;
  isSimulating?: boolean;
  isAutoPoiPan?: boolean;
  mode: '3d' | '2d';
  satelliteEnabled: boolean;
  fitRouteNonce: number;
  focusPlaneNonce: number;
  zoomRequest: { delta: number; nonce: number } | null;
  isSideBySide?: boolean;
  isMobilePill?: boolean;
  onUserPanMap: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onSelectFlight: (flight: FlightRecord) => void;
  onSelectAirport?: (airport: AirportInfo) => void;
  onSelectExplorePoi?: (poi: ExploreMapPoi) => void;
  onZoomChange?: (zoom: number) => void;
  onFallbackToFlat2D?: (reason: string) => void;
  poiVisibilityById?: Record<string, PoiVisibilityEvaluation>;
  windowViewSide?: Camera3DMode;
  qualityMode?: 'eco' | 'auto' | 'high';
  nearbyPlanes?: NearbyAircraft[];
  onSelectNearbyPlane?: (plane: NearbyAircraft) => void;
  userLocationRequest?: { lat: number; lon: number; nonce: number } | null;
  liveTrack?: LiveTrackState | null;
  routeCorridor?: RouteCorridorData | null;
  onTapMap?: () => void;
}

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/** Keep longitudes continuous across the antimeridian for GeoJSON lines. */
function unwrapLineCoords(coords: Array<[number, number]>): Array<[number, number]> {
  return unwrapTrackLongitudes(coords);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function buildHybridStyle(
  initialMode: '3d' | '2d',
  initialSatellite: boolean,
  isMobile: boolean,
  initialData?: {
    inactive: GeoJSON.FeatureCollection;
    ahead: GeoJSON.FeatureCollection;
    flown: GeoJSON.FeatureCollection;
  }
): StyleSpecification {
  const is3D = initialMode === '3d';
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    projection: { type: is3D ? 'globe' : 'mercator' },
    light: {
      anchor: 'viewport',
      color: '#FFF8EC',
      intensity: 0.55,
      position: [1.5, 210, 38],
    },
    sky: {
      'sky-color': '#02050E',
      'horizon-color': '#6BA8FF',
      'fog-color': '#2B5B9E',
      'sky-horizon-blend': 0.35,
      'horizon-fog-blend': 0.72,
      'fog-ground-blend': 0.3,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.9, 9, 0.35],
    },
    sources: {
      'dark-basemap': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
      },
      'dark-labels': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
      },
      'nasa-night-lights': {
        type: 'raster',
        tiles: [
          'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
        ],
        tileSize: 256,
        maxzoom: 8,
      },
      'satellite-base': {
        type: 'raster',
        tiles: [
          'https://tiles.versatiles.org/tiles/satellite-raster/{z}/{x}/{y}',
        ],
        // VersaTiles cloudless Sentinel-2 global mosaic (CC BY 4.0) for seamless orbital-to-regional views
        tileSize: 256,
        maxzoom: 12,
      },
      'satellite-raster': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        // High-res close-up aerial photography (z11.5-z16) for runways, bridges, craters & coastlines
        tileSize: 256,
        maxzoom: 16,
      },
      'openfreemap-vector': {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
      },
      'terrain-dem': {
        type: 'raster-dem',
        tiles: ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 14,
      },
      'inactive-routes': {
        type: 'geojson',
        data: initialData?.inactive ?? EMPTY_FC,
      },
      'active-ahead-route': {
        type: 'geojson',
        data: initialData?.ahead ?? EMPTY_FC,
      },
      'active-flown-route': {
        type: 'geojson',
        data: initialData?.flown ?? EMPTY_FC,
      },
      'route-corridor': {
        type: 'geojson',
        data: EMPTY_FC,
      },
      'night-terminator': {
        type: 'geojson',
        data: buildNightTerminatorGeoJSON(),
      },
      'runway-thresholds': {
        type: 'geojson',
        data: EMPTY_FC,
      },
    },
    terrain: undefined,
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          // OLED Obsidian dark land (#0E1117) vs pitch-black ocean (#030406) — FlightDeck / X dark mode contrast!
          'background-color': initialSatellite ? '#020306' : '#0E1117',
        },
      },
      {
        id: 'dark-basemap-layer',
        type: 'raster',
        source: 'dark-basemap',
        layout: {
          visibility: 'none',
        },
        paint: {
          'raster-opacity': 0,
        },
      },
      {
        id: 'dark-labels-layer',
        type: 'raster',
        source: 'dark-labels',
        layout: {
          visibility: 'none',
        },
        paint: {
          'raster-opacity': 0,
        },
      },
      // Real NASA VIIRS Black Marble Night City Lights on landmasses (oceans cleanly masked by dark-vec-water above)
      {
        id: 'nasa-night-lights-layer',
        type: 'raster',
        source: 'nasa-night-lights',
        maxzoom: 10,
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.9, 5.5, 0.74, 8.8, 0.22, 10, 0],
          'raster-contrast': 0.14,
          'raster-saturation': 0.12,
        },
      },
      // Apple/Google Maps-Grade Natural Biome & Topographic Landcover (translucent at low zoom so NASA city lights glow through)
      {
        id: 'dark-vec-landcover',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'landcover',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'ice', '#1C283A',
            'wood', '#0B1713',
            'grass', '#0F1815',
            'sand', '#191612',
            'wetland', '#0C1719',
            'rock', '#181E28',
            '#12161E',
          ],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0.16, 6, 0.34, 11.5, 0.82],
        },
      },
      // OLED Obsidian Aviation Vector Basemap (crisp X / FlightDeck contrast at every zoom in 3D & 2D)
      {
        id: 'dark-vec-landuse',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'landuse',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#131720',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.12, 8, 0.38, 12, 0.65],
        },
      },
      {
        id: 'dark-vec-park',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'park',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#0D1916',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.35, 9, 0.82],
        },
      },
      {
        id: 'dark-vec-water',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'water',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#030509',
          'fill-opacity': 0.96,
        },
      },
      {
        id: 'dark-vec-water-outline',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'water',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'line-color': '#253244',
          'line-opacity': 0.72,
          'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.7, 8, 1.15, 14, 1.5],
        },
      },
      {
        id: 'dark-vec-waterway',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'waterway',
        minzoom: 6,
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'line-color': '#05080E',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 13, 2.4],
        },
      },
      {
        id: 'dark-vec-boundary',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'boundary',
        filter: ['<=', ['coalesce', ['get', 'admin_level'], 4], 4],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'line-color': '#2B3544',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0.48, 8, 0.72],
          'line-width': ['interpolate', ['linear'], ['zoom'], 1.5, 0.7, 8, 1.2],
        },
      },
      {
        id: 'dark-vec-roads-minor',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['tertiary', 'minor', 'service', 'street']]],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#1E2C40',
          'line-opacity': 0.88,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 14, 1.6, 16, 3.2],
        },
      },
      {
        id: 'dark-vec-roads-major',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 5.5,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': ['match', ['get', 'class'], 'motorway', '#435D7E', 'trunk', '#344B68', '#293C55'],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 5.5, 0.5, 10, 0.88, 14, 0.96],
          'line-width': ['interpolate', ['linear'], ['zoom'], 5.5, 0.7, 10, 1.7, 14, 3.5, 16, 6],
        },
      },
      {
        id: 'dark-vec-road-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'transportation_name',
        minzoom: 13.2,
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'symbol-placement': 'line',
          'symbol-spacing': 380,
          'text-padding': 8,
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
        },
        paint: {
          'text-color': '#94A3B8',
          'text-halo-color': 'rgba(8, 13, 22, 0.94)',
          'text-halo-width': 1.3,
        },
      },
      {
        id: 'satellite-base-layer',
        type: 'raster',
        source: 'satellite-base',
        layout: {
          visibility: initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.1,
          'raster-saturation': 0.18,
          'raster-brightness-min': 0.03,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'satellite-layer',
        type: 'raster',
        source: 'satellite-raster',
        minzoom: 11.5,
        layout: {
          visibility: initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.12,
          'raster-saturation': 0.2,
          'raster-brightness-min': 0.03,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        minzoom: 3.5,
        layout: {
          // Apple/Google Maps-grade sculpted mountain relief across both 3D & 2D topography
          visibility: 'visible',
        },
        paint: {
          'hillshade-exaggeration': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5, initialSatellite ? 0.28 : 0.42,
            6.5, initialSatellite ? 0.55 : 0.68,
            11.5, initialSatellite ? 0.62 : 0.72,
            14, initialSatellite ? 0.34 : 0.44,
          ],
          'hillshade-illumination-anchor': 'viewport',
          'hillshade-shadow-color': initialSatellite ? 'rgba(2, 6, 18, 0.62)' : 'rgba(2, 5, 14, 0.78)',
          'hillshade-highlight-color': initialSatellite ? 'rgba(255, 252, 238, 0.34)' : 'rgba(148, 197, 255, 0.28)',
          'hillshade-accent-color': initialSatellite ? 'rgba(15, 23, 42, 0.34)' : 'rgba(15, 23, 42, 0.32)',
        },
      },
      // Google Maps-style progressive zoom label hierarchy (zero clutter at globe/regional zoom, rich detail as you zoom in)
      {
        id: 'vector-ocean-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'water_name',
        minzoom: 2.5,
        maxzoom: 9,
        filter: ['in', ['get', 'class'], ['literal', ['ocean', 'sea']]],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2.5, 10, 6.5, 12],
          'text-max-width': 8,
          'text-padding': 24,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#7BA7D9',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 2.5, 0.72, 7.5, 0.65, 9, 0],
          'text-halo-color': 'rgba(8, 13, 22, 0.9)',
          'text-halo-width': 1.3,
        },
      },
      {
        id: 'vector-lake-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'water_name',
        minzoom: 9.5,
        filter: ['in', ['get', 'class'], ['literal', ['lake', 'bay']]],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9.5, 10, 13, 12],
          'text-max-width': 8,
          'text-padding': 18,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#7BA7D9',
          'text-opacity': 0.78,
          'text-halo-color': 'rgba(8, 13, 22, 0.9)',
          'text-halo-width': 1.3,
        },
      },
      {
        id: 'vector-countries-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 1.5,
        maxzoom: 7.5,
        filter: ['==', ['get', 'class'], 'country'],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1.5, 9.5, 4.5, 11.5, 7, 13],
          'text-max-width': 8,
          'text-padding': 16,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#E2E8F0',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0.92, 6, 0.82, 7.5, 0],
          'text-halo-color': 'rgba(8, 13, 22, 0.95)',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'vector-states-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 4,
        maxzoom: 8.5,
        filter: ['==', ['get', 'class'], 'state'],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.06,
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 9.5, 7, 11],
          'text-max-width': 8,
          'text-padding': 18,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#CBD5E1',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0, 4.8, 0.72, 7.2, 0.65, 8.5, 0],
          'text-halo-color': 'rgba(8, 13, 22, 0.92)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'vector-cities-major-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 3.5,
        filter: [
          'all',
          ['==', ['get', 'class'], 'city'],
          ['<=', ['coalesce', ['get', 'rank'], 10], 4],
        ],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 3.5, 10, 6.5, 11.5, 10, 14, 13, 15.5],
          'text-max-width': 8,
          'text-padding': 16,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#F8FAFC',
          'text-halo-color': 'rgba(8, 13, 22, 0.96)',
          'text-halo-width': 1.7,
        },
      },
      {
        id: 'vector-cities-regional-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 7.5,
        filter: [
          'all',
          ['==', ['get', 'class'], 'city'],
          ['>', ['coalesce', ['get', 'rank'], 10], 4],
        ],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 7.5, 10, 10, 12, 13, 13.5],
          'text-max-width': 8,
          'text-padding': 14,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#E2E8F0',
          'text-halo-color': 'rgba(8, 13, 22, 0.95)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'vector-towns-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 10.5,
        filter: ['in', ['get', 'class'], ['literal', ['town', 'island']]],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10, 13.5, 12],
          'text-max-width': 8,
          'text-padding': 14,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#CBD5E1',
          'text-halo-color': 'rgba(8, 13, 22, 0.92)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'vector-neighborhoods-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'place',
        minzoom: 12.8,
        filter: ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'neighbourhood']]],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 10, 15, 11.5],
          'text-max-width': 8,
          'text-padding': 12,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#94A3B8',
          'text-halo-color': 'rgba(8, 13, 22, 0.92)',
          'text-halo-width': 1.3,
        },
      },
      {
        id: 'vector-national-parks-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'park',
        minzoom: 8.5,
        filter: ['==', ['get', 'class'], 'national_park'],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8.5, 10, 12, 12],
          'text-max-width': 8,
          'text-padding': 16,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#A7F3D0',
          'text-halo-color': 'rgba(8, 13, 22, 0.92)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'vector-parks-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'park',
        minzoom: 12.8,
        filter: ['!=', ['get', 'class'], 'national_park'],
        layout: {
          visibility: 'visible',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 10, 15, 12],
          'text-max-width': 8,
          'text-padding': 12,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#A7F3D0',
          'text-halo-color': 'rgba(8, 13, 22, 0.92)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'vector-peaks-labels',
        type: 'symbol',
        source: 'openfreemap-vector',
        'source-layer': 'mountain_peak',
        minzoom: 8.8,
        filter: [
          'any',
          ['>=', ['coalesce', ['get', 'ele'], 0], 2600],
          ['<=', ['coalesce', ['get', 'rank'], 10], 1],
        ],
        layout: {
          visibility: 'visible',
          'text-field': ['concat', '▲ ', ['coalesce', ['get', 'name:en'], ['get', 'name']]],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8.8, 9.5, 11.5, 11, 14, 12.5],
          'text-max-width': 9,
          'text-padding': 16,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 10],
        },
        paint: {
          'text-color': '#F1F5F9',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 8.8, 0.72, 10.5, 0.94],
          'text-halo-color': 'rgba(8, 13, 22, 0.94)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'night-terminator-layer',
        type: 'fill',
        source: 'night-terminator',
        layout: {
          // Only show real-time solar terminator shadow on Satellite mode so Dark Mode stays crisp & high-contrast
          visibility: initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'fill-color': '#030712',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.42, 6, 0.22, 9, 0.06],
        },
      },
      {
        id: 'night-city-roads-glow',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#F59E0B',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.22, 10, 0.42, 13, 0.5],
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 3.2, 14, 7],
          'line-blur': 3.5,
        },
      },
      {
        id: 'night-minor-roads-glow',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['tertiary', 'minor', 'service']]],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#FCD34D',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.16, 13.5, 0.34],
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 14, 2.2],
          'line-blur': 1.2,
        },
      },
      {
        id: 'night-city-streetlights',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 8.5,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#FFFBEB',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 0.48, 11.5, 0.9],
          'line-width': ['interpolate', ['linear'], ['zoom'], 8.5, 1.0, 12, 1.9, 15, 3.2],
          'line-dasharray': [0.35, 2.4],
        },
      },
      {
        id: 'airport-taxiways-layer',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'aeroway',
        minzoom: 11.5,
        filter: ['==', ['get', 'class'], 'taxiway'],
        paint: {
          'line-color': '#64748B',
          'line-opacity': 0.52,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 1, 14, 3],
        },
      },
      {
        id: 'airport-runways-layer',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'aeroway',
        minzoom: 11,
        filter: ['==', ['get', 'class'], 'runway'],
        layout: {
          'line-cap': 'butt',
        },
        paint: {
          'line-color': '#1E293B',
          'line-opacity': 0.94,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.8, 13.5, 8.5, 16, 18],
        },
      },
      {
        id: 'airport-runway-lights-dots',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'aeroway',
        minzoom: 11.2,
        filter: ['==', ['get', 'class'], 'runway'],
        layout: {
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#FEF08A',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 11.2, 0.72, 13.5, 0.98],
          'line-width': ['interpolate', ['linear'], ['zoom'], 11.2, 1.4, 13.5, 2.6, 16, 4.2],
          'line-dasharray': [0.22, 1.85],
        },
      },
      {
        id: 'runway-thresholds-layer',
        type: 'symbol',
        source: 'runway-thresholds',
        minzoom: 11.8,
        layout: {
          'text-field': ['get', 'ident'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.8, 9.5, 14, 11.5, 16, 13],
          'text-padding': 4,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': '#FEF9C3',
          'text-halo-color': 'rgba(8, 13, 22, 0.96)',
          'text-halo-width': 1.8,
        },
      },
      {
        id: 'city-3d-buildings',
        type: 'fill-extrusion',
        source: 'openfreemap-vector',
        'source-layer': 'building',
        minzoom: 14,
        filter: ['!', ['has', 'hide_3d']],
        layout: {
          // Pure crisp aerial satellite photography on Satellite mode (zero grey untextured blocks);
          // solid architectural 3D OSM skyscrapers render globally in Dark 3D mode
          visibility: is3D && !initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'fill-extrusion-color': initialSatellite
            ? [
                'interpolate',
                ['linear'],
                ['coalesce', ['get', 'render_height'], 14],
                0, '#3B4654',
                35, '#526072',
                110, '#78889C',
                240, '#B0C0D4',
              ]
            : [
                'interpolate',
                ['linear'],
                ['coalesce', ['get', 'render_height'], 18],
                0, '#182536',
                45, '#263B56',
                120, '#38587E',
                240, '#5A84B4',
              ],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 16],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': 1,
        },
      },
      {
        id: 'route-corridor-fill',
        type: 'fill',
        source: 'route-corridor',
        paint: {
          'fill-color': '#38BDF8',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.08, 6, 0.13, 10, 0.07],
        },
      },
      {
        id: 'route-corridor-outline',
        type: 'line',
        source: 'route-corridor',
        paint: {
          'line-color': '#7DD3FC',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.18, 6, 0.28, 10, 0.16],
          'line-width': 1.2,
          'line-blur': 1.5,
        },
      },
      {
        id: 'inactive-routes-glow',
        type: 'line',
        source: 'inactive-routes',
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#FFFFFF',
          'line-opacity': ['coalesce', ['get', 'glowOpacity'], 0.14],
          'line-width': ['coalesce', ['get', 'glowWidth'], 5],
          'line-blur': 3,
        },
      },
      {
        id: 'inactive-routes-layer',
        type: 'line',
        source: 'inactive-routes',
        layout: {
          visibility: 'none',
          'line-cap': 'butt',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#CBD5E1',
          'line-opacity': ['coalesce', ['get', 'opacity'], 0.8],
          'line-width': ['coalesce', ['get', 'width'], 2.2],
          'line-dasharray': [2.2, 2.2],
        },
      },
      {
        id: 'active-ahead-casing',
        type: 'line',
        source: 'active-ahead-route',
        layout: {
          visibility: 'none',
          'line-cap': 'butt',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#05080F',
          'line-opacity': 0.5,
          'line-width': 4.4,
        },
      },
      {
        id: 'active-ahead-layer',
        type: 'line',
        source: 'active-ahead-route',
        layout: {
          visibility: 'none',
          'line-cap': 'butt',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#E2E8F0',
          'line-opacity': 0.86,
          'line-width': 2.3,
          'line-dasharray': [2.2, 2.2],
        },
      },
      {
        id: 'active-flown-glow',
        type: 'line',
        source: 'active-flown-route',
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#FFFFFF',
          'line-opacity': 0.42,
          'line-width': 10,
          'line-blur': 4,
        },
      },
      {
        id: 'active-flown-layer',
        type: 'line',
        source: 'active-flown-route',
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 3.4,
        },
      },
    ],
  };
}

interface PoiMarkerRecord {
  poi: ScenicPOI;
  marker: Marker;
  container: HTMLDivElement;
  label: HTMLDivElement;
  pin: HTMLDivElement;
}

/**
 * Builds one refined, Flighty-grade top-down aircraft SVG icon with lightweight day/night wingtip flickering:
 * - Daytime: crisp white strobe dots flickering on left & right wingtips.
 * - Nighttime: red (left) & green (right) wingtip nav dots + white strobe flicker (+ dorsal red beacon when prominent).
 */
function buildCrispAircraftSvg(options: {
  sizeClass: string;
  bodyFill: string;
  accentFill?: string;
  isNight: boolean;
  showBeacon: boolean;
  strobeDelaySec: number;
}): {
  svg: SVGSVGElement;
  portNav: SVGCircleElement;
  starboardNav: SVGCircleElement;
  beaconDot: SVGCircleElement;
} {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('class', options.sizeClass);
  svg.style.setProperty('--strobe-delay', `${options.strobeDelaySec.toFixed(2)}s`);

  // Sculpted swept-wing commercial jet silhouette (points UP = heading 0°)
  const airframe = document.createElementNS(svgNS, 'path');
  airframe.setAttribute(
    'd',
    'M16 2.2 C16.9 2.2 17.6 4.4 17.75 7.4 L17.85 11.1 L28.7 17.2 L28.9 19.1 L17.8 15.9 L17.45 23.4 L21.7 26.5 L21.7 28.2 L16 26.7 L10.3 28.2 L10.3 26.5 L14.55 23.4 L14.2 15.9 L3.1 19.1 L3.3 17.2 L14.15 11.1 L14.25 7.4 C14.4 4.4 15.1 2.2 16 2.2 Z'
  );
  airframe.setAttribute('fill', options.bodyFill);
  airframe.setAttribute('stroke', 'rgba(3, 7, 18, 0.72)');
  airframe.setAttribute('stroke-width', '0.75');
  airframe.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(airframe);

  if (options.accentFill) {
    // Subtle airline tail-fin accent spine
    const fin = document.createElementNS(svgNS, 'path');
    fin.setAttribute('d', 'M16 21.8 L16.7 26.6 L16 27.6 L15.3 26.6 Z');
    fin.setAttribute('fill', options.accentFill);
    svg.appendChild(fin);
  }

  // Night port (left) red & starboard (right) green wingtip position lights
  const portNav = document.createElementNS(svgNS, 'circle');
  portNav.setAttribute('cx', '3.35');
  portNav.setAttribute('cy', '18.1');
  portNav.setAttribute('r', '1.45');
  portNav.setAttribute('fill', '#FF3B30');
  portNav.style.opacity = options.isNight ? '0.96' : '0';
  svg.appendChild(portNav);

  const starboardNav = document.createElementNS(svgNS, 'circle');
  starboardNav.setAttribute('cx', '28.65');
  starboardNav.setAttribute('cy', '18.1');
  starboardNav.setAttribute('r', '1.45');
  starboardNav.setAttribute('fill', '#30D158');
  starboardNav.style.opacity = options.isNight ? '0.96' : '0';
  svg.appendChild(starboardNav);

  // Synchronized white wingtip strobe flicker dots (active day & night!)
  const strobeGroup = document.createElementNS(svgNS, 'g');
  strobeGroup.setAttribute('class', 'ws-wing-strobe');
  const strobeL = document.createElementNS(svgNS, 'circle');
  strobeL.setAttribute('cx', '3.35');
  strobeL.setAttribute('cy', '18.1');
  strobeL.setAttribute('r', options.isNight ? '1.35' : '1.55');
  strobeL.setAttribute('fill', '#FFFFFF');
  const strobeR = document.createElementNS(svgNS, 'circle');
  strobeR.setAttribute('cx', '28.65');
  strobeR.setAttribute('cy', '18.1');
  strobeR.setAttribute('r', options.isNight ? '1.35' : '1.55');
  strobeR.setAttribute('fill', '#FFFFFF');
  strobeGroup.appendChild(strobeL);
  strobeGroup.appendChild(strobeR);
  svg.appendChild(strobeGroup);

  // Dorsal mid-fuselage red anti-collision beacon (alternates between wingtip flashes at night)
  const beaconDot = document.createElementNS(svgNS, 'circle');
  beaconDot.setAttribute('cx', '16');
  beaconDot.setAttribute('cy', '14.4');
  beaconDot.setAttribute('r', '1.2');
  beaconDot.setAttribute('fill', '#FF453A');
  beaconDot.setAttribute('class', options.isNight && options.showBeacon ? 'ws-beacon-pulse' : '');
  if (!options.isNight || !options.showBeacon) {
    beaconDot.style.opacity = '0';
  }
  svg.appendChild(beaconDot);

  return { svg, portNav, starboardNav, beaconDot };
}

export const EarthHybridMap: React.FC<EarthHybridMapProps> = ({
  flights,
  activeFlight,
  flightProgressPct,
  selectedPoiId,
  followPlane,
  isSimulating = false,
  isAutoPoiPan = false,
  mode,
  satelliteEnabled,
  fitRouteNonce,
  focusPlaneNonce,
  zoomRequest,
  isSideBySide = false,
  isMobilePill = false,
  onUserPanMap,
  onSelectPoi,
  onSelectFlight,
  onSelectAirport,
  onSelectExplorePoi,
  onZoomChange,
  onFallbackToFlat2D,
  poiVisibilityById,
  windowViewSide = null,
  qualityMode = 'auto',
  nearbyPlanes = [],
  onSelectNearbyPlane,
  userLocationRequest = null,
  liveTrack = null,
  routeCorridor = null,
  onTapMap,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const liveTrafficOverlayRef = useRef<HTMLDivElement | null>(null);
  const airportOverlayRef = useRef<HTMLDivElement | null>(null);
  const exploreOverlayRef = useRef<HTMLDivElement | null>(null);
  const planeOverlayRef = useRef<HTMLDivElement | null>(null);
  const planeWrapperRef = useRef<HTMLButtonElement | null>(null);
  const planePortNavRef = useRef<SVGCircleElement | null>(null);
  const planeStarboardNavRef = useRef<SVGCircleElement | null>(null);
  const planeBeaconDotRef = useRef<SVGCircleElement | null>(null);
  const nearbyPlanesRef = useRef<NearbyAircraft[]>(nearbyPlanes);
  nearbyPlanesRef.current = nearbyPlanes;
  const localViewportPlanesRef = useRef<NearbyAircraft[]>([]);
  const [localPlanesRev, setLocalPlanesRev] = useState(0);
  const onSelectNearbyPlaneRef = useRef(onSelectNearbyPlane);
  onSelectNearbyPlaneRef.current = onSelectNearbyPlane;
  const liveTrafficDomRef = useRef<
    Array<{
      plane: NearbyAircraft;
      el: HTMLButtonElement;
      svg: SVGSVGElement;
      labelEl: HTMLSpanElement;
    }>
  >([]);
  const viewportSizeRef = useRef<{ w: number; h: number }>({ w: 1200, h: 800 });
  const windowViewSideRef = useRef<Camera3DMode>(windowViewSide);
  windowViewSideRef.current = windowViewSide;
  const liveTrackRef = useRef<LiveTrackState | null>(liveTrack);
  liveTrackRef.current = liveTrack;
  const onTapMapRef = useRef(onTapMap);
  onTapMapRef.current = onTapMap;
  const airportDomItemsRef = useRef<Array<{ apt: AirportInfo; el: HTMLButtonElement; isPrimary: boolean }>>([]);
  const mapRef = useRef<MapLibreMap | null>(null);
  const svgInactiveGlowRef = useRef<SVGPathElement | null>(null);
  const svgInactiveLineRef = useRef<SVGPathElement | null>(null);
  const svgGroundShadowRef = useRef<SVGPathElement | null>(null);
  const svgPlaneDropRef = useRef<SVGLineElement | null>(null);
  const svgPlaneShadowDotRef = useRef<SVGCircleElement | null>(null);
  const svgEstimatedLineRef = useRef<SVGPathElement | null>(null);
  const svgAheadCasingRef = useRef<SVGPathElement | null>(null);
  const svgAheadLineRef = useRef<SVGPathElement | null>(null);
  const svgFlownGlowRef = useRef<SVGPathElement | null>(null);
  const svgFlownLineRef = useRef<SVGPathElement | null>(null);
  const svgAltGradRef = useRef<SVGLinearGradientElement | null>(null);
  const orbitRafRef = useRef<number | null>(null);
  const svgRafRef = useRef<number | null>(null);
  const terrainActiveRef = useRef<boolean>(false);
  const terrainExagRef = useRef<number>(0);
  const lastNightPctRef = useRef<number>(-99);
  const userGeoCenterRef = useRef<[number, number] | null>(null);
  const flightsRef = useRef(flights);
  flightsRef.current = flights;
  const [mapReady, setMapReady] = useState(false);
  const [isZoomedForLabels, setIsZoomedForLabels] = useState(false);
  const [styleRevision, setStyleRevision] = useState(0);
  const [terrainUnavailable, setTerrainUnavailable] = useState(false);

  const tracksById = useMemo(() => {
    const rec: Record<string, Array<[number, number]>> = {};
    for (const f of flights) {
      rec[f.id] = buildFlightTrackCoords(f);
    }
    return rec;
  }, [flights]);

  // Precompute normalized altitude ratios [0..1] once per flight (eliminates 322 estimateFlightAltitude calls/frame!)
  const altRatiosById = useMemo(() => {
    const rec: Record<string, Float32Array> = {};
    for (const f of flights) {
      const coords = tracksById[f.id] ?? [];
      const arr = new Float32Array(coords.length);
      const cruise = Math.max(10000, f.cruiseAltitudeFt || 35000);
      const denom = Math.max(1000, cruise - 400);
      const steps = Math.max(1, coords.length - 1);
      for (let i = 0; i < coords.length; i++) {
        const altFt = estimateFlightAltitude(f, (i / steps) * 100).altitudeFt;
        arr[i] = Math.max(0, Math.min(1, (altFt - 400) / denom));
      }
      rec[f.id] = arr;
    }
    return rec;
  }, [flights, tracksById]);

  const altRatiosByIdRef = useRef(altRatiosById);
  altRatiosByIdRef.current = altRatiosById;
  const followPlaneRef = useRef(followPlane);
  followPlaneRef.current = followPlane;
  const lastPhaseColorRef = useRef<string>('');
  const lastFollowTsRef = useRef<number>(0);

  const onUserPanRef = useRef(onUserPanMap);
  onUserPanRef.current = onUserPanMap;
  const onSelectPoiRef = useRef(onSelectPoi);
  onSelectPoiRef.current = onSelectPoi;
  const onSelectFlightRef = useRef(onSelectFlight);
  onSelectFlightRef.current = onSelectFlight;
  const onSelectAirportRef = useRef(onSelectAirport);
  onSelectAirportRef.current = onSelectAirport;
  const onSelectExplorePoiRef = useRef(onSelectExplorePoi);
  onSelectExplorePoiRef.current = onSelectExplorePoi;
  const explorePoiStoreRef = useRef<Map<string, ExploreMapPoi>>(new Map());
  const exploreDomItemsRef = useRef<Array<{ item: ExploreMapPoi; el: HTMLButtonElement }>>([]);
  const exploreFetchTimerRef = useRef<number | null>(null);
  const lastExploreCenterRef = useRef<{ lat: number; lon: number } | null>(null);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const onFallbackRef = useRef(onFallbackToFlat2D);
  onFallbackRef.current = onFallbackToFlat2D;

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const satelliteRef = useRef(satelliteEnabled);
  satelliteRef.current = satelliteEnabled;
  const progressRef = useRef(flightProgressPct);
  // During active 60/120fps playback, flightPlaybackStore is the single source of truth —
  // never overwrite progressRef backwards from React's 4Hz HUD state re-renders!
  if (!isSimulating || flightPlaybackStore.getFlightId() !== activeFlight?.id) {
    progressRef.current = flightProgressPct;
  }
  const terrainUnavailableRef = useRef(terrainUnavailable);
  terrainUnavailableRef.current = terrainUnavailable;
  const activeFlightRef = useRef(activeFlight);
  activeFlightRef.current = activeFlight;
  const isSimulatingRef = useRef(isSimulating);
  isSimulatingRef.current = isSimulating;
  const isAutoPoiPanRef = useRef(isAutoPoiPan);
  isAutoPoiPanRef.current = isAutoPoiPan;
  const selectedPoiIdRef = useRef(selectedPoiId);
  selectedPoiIdRef.current = selectedPoiId;
  const isSideBySideRef = useRef(isSideBySide);
  isSideBySideRef.current = isSideBySide;
  const isMobilePillRef = useRef(isMobilePill);
  isMobilePillRef.current = isMobilePill;
  const camDamperRafRef = useRef<number | null>(null);
  const camLiveRef = useRef<{
    flightId: string;
    planeLon: number;
    planeLat: number;
    offsetLon: number;
    offsetLat: number;
    zoom: number;
    pitch: number;
    bearing: number;
    lastTs: number;
  } | null>(null);
  const tracksByIdRef = useRef(tracksById);
  tracksByIdRef.current = tracksById;

  const redrawSvgRoutes = useMemo(() => {
    const DEG = Math.PI / 180;
    // Decoupled camera-pose cache vs plane-tick cache:
    // - Camera-pose changes recompute projected terrain, airport pills, explore dots, and POI label collisions.
    // - Plane-only playback ticks reuse cached projected screen vertices in O(1) for locked 60/120fps smoothness!
    let lastCameraPoseSig = '';
    let lastPlanePoseSig = '';
    let cachedActiveId: string | null = null;
    let cachedRawTerrain: Array<[number, number] | null> = [];
    let cachedSmoothedElevated: Array<[number, number] | null> = [];
    let cachedTerrElevM: Float32Array = new Float32Array(0);
    let secondaryHiddenForPlay = false;
    let lastPoiCollisionTs = 0;
    let cachedMaxLiftPx = 0;
    let cachedMaxJumpPx = 1200;
    let cachedIs3DGlobe = true;
    let scratchCap = 384;
    let bufAx = new Float64Array(scratchCap);
    let bufAy = new Float64Array(scratchCap);
    let bufBx = new Float64Array(scratchCap);
    let bufBy = new Float64Array(scratchCap);
    const ensureScratch = (needed: number) => {
      if (needed <= scratchCap) return;
      scratchCap = Math.max(needed + 64, scratchCap * 2);
      bufAx = new Float64Array(scratchCap);
      bufAy = new Float64Array(scratchCap);
      bufBx = new Float64Array(scratchCap);
      bufBy = new Float64Array(scratchCap);
    };

    const isPointVisibleOnGlobe = (
      lon: number,
      lat: number,
      centerLon: number,
      centerLat: number,
      curZoom = 4
    ): boolean => {
      const safeZoom = Number.isFinite(curZoom) ? curZoom : 4;
      const phi1 = centerLat * DEG;
      const phi2 = lat * DEG;
      const dLam = (lon - centerLon) * DEG;
      const cosC =
        Math.sin(phi1) * Math.sin(phi2) +
        Math.cos(phi1) * Math.cos(phi2) * Math.cos(dLam);
      const maxDeg =
        safeZoom <= 3.2
          ? 74
          : Math.min(78, 220 / Math.pow(2, Math.max(0, safeZoom - 1)) + 14);
      return cosC > Math.cos(maxDeg * DEG);
    };

    const projectGeoPoint = (
      map: MapLibreMap,
      lon: number,
      lat: number,
      is3DGlobe: boolean,
      centerLng: number
    ): { x: number; y: number } => {
      const projLon = is3DGlobe ? lon : unwrapLongitudeNear(lon, centerLng);
      return map.project([projLon, lat]);
    };

    const isFrontHemisphere = (
      lon: number,
      lat: number,
      centerLon: number,
      centerLat: number
    ): boolean => {
      const phi1 = centerLat * DEG;
      const phi2 = lat * DEG;
      const dLam = (lon - centerLon) * DEG;
      const cosC =
        Math.sin(phi1) * Math.sin(phi2) +
        Math.cos(phi1) * Math.cos(phi2) * Math.cos(dLam);
      return cosC > Math.cos(74 * DEG);
    };

    const projectToD = (
      map: MapLibreMap,
      coords: Array<[number, number]>,
      checkGlobeFront: boolean,
      liftForIndex?: (idx: number, total: number) => number,
      smoothCruise = false
    ): string => {
      if (coords.length < 2) return '';
      const maxJumpPx = Math.max(viewportSizeRef.current.w, viewportSizeRef.current.h, 600) * 1.6;
      const center = map.getCenter();
      const curZoom = map.getZoom();

      const segments: Array<Array<[number, number]>> = [];
      let currentSeg: Array<[number, number]> = [];

      for (let i = 0; i < coords.length; i++) {
        const [lon, lat] = coords[i];
        if (checkGlobeFront && !isPointVisibleOnGlobe(lon, lat, center.lng, center.lat, curZoom)) {
          if (currentSeg.length >= 2) segments.push(currentSeg);
          currentSeg = [];
          continue;
        }
        const pt = projectGeoPoint(map, lon, lat, checkGlobeFront, center.lng);
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
          if (currentSeg.length >= 2) segments.push(currentSeg);
          currentSeg = [];
          continue;
        }
        const lift = liftForIndex ? liftForIndex(i, coords.length) : 0;
        const px = pt.x;
        const py = pt.y - lift;
        if (currentSeg.length > 0) {
          const [prevX, prevY] = currentSeg[currentSeg.length - 1];
          if (Math.hypot(px - prevX, py - prevY) > maxJumpPx) {
            if (currentSeg.length >= 2) segments.push(currentSeg);
            currentSeg = [];
          }
        }
        currentSeg.push([px, py]);
      }
      if (currentSeg.length >= 2) segments.push(currentSeg);

      let d = '';
      for (const seg of segments) {
        let pts = seg;
        if (smoothCruise && terrainActiveRef.current && pts.length >= 5) {
          for (let pass = 0; pass < 2; pass++) {
            const next: Array<[number, number]> = [pts[0]];
            for (let i = 1; i < pts.length - 1; i++) {
              next.push([
                pts[i - 1][0] * 0.25 + pts[i][0] * 0.5 + pts[i + 1][0] * 0.25,
                pts[i - 1][1] * 0.25 + pts[i][1] * 0.5 + pts[i + 1][1] * 0.25,
              ]);
            }
            next.push(pts[pts.length - 1]);
            pts = next;
          }
        }
        for (let i = 0; i < pts.length; i++) {
          d += `${i === 0 ? 'M' : 'L'}${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}`;
        }
      }
      return d;
    };

    const screenPtsToD = (pts: Array<[number, number] | null>, maxJumpPx: number): string => {
      let d = '';
      let penDown = false;
      let prevX = 0;
      let prevY = 0;
      for (const p of pts) {
        if (!p) {
          penDown = false;
          continue;
        }
        if (penDown && Math.hypot(p[0] - prevX, p[1] - prevY) > maxJumpPx) {
          penDown = false;
        }
        d += `${penDown ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
        penDown = true;
        prevX = p[0];
        prevY = p[1];
      }
      return d;
    };

    return () => {
      const map = mapRef.current;
      if (!map) return;
      const projType = (map as unknown as { getProjection?: () => { type?: string } }).getProjection?.()?.type;
      const is3DGlobe = modeRef.current === '3d' && projType !== 'mercator';
      const curActive = activeFlightRef.current;
      const allTracks = tracksByIdRef.current;
      const allFlights = flightsRef.current;
      const mapCenter = map.getCenter();
      const curZoom = map.getZoom();
      const curPitch = map.getPitch();
      const curBearing = map.getBearing();
      const pct = progressRef.current;

      const liveGlideTick = Math.floor(Date.now() / 1200);
      const cameraPoseSig = `${curActive?.id ?? 'none'}|${allFlights.length}|${mapCenter.lng.toFixed(5)}|${mapCenter.lat.toFixed(5)}|${curZoom.toFixed(3)}|${curPitch.toFixed(2)}|${curBearing.toFixed(2)}|${terrainActiveRef.current ? 1 : 0}|${viewportSizeRef.current.w}x${viewportSizeRef.current.h}|${poiMarkersRef.current.size}|${exploreDomItemsRef.current.length}|${liveTrafficDomRef.current.length}|${liveGlideTick}|${is3DGlobe ? 1 : 0}`;
      const planePoseSig = `${cameraPoseSig}|${pct.toFixed(3)}`;
      if (planePoseSig === lastPlanePoseSig) {
        return;
      }
      const cameraChanged = cameraPoseSig !== lastCameraPoseSig || cachedActiveId !== (curActive?.id ?? null);
      lastPlanePoseSig = planePoseSig;

      const viewW = viewportSizeRef.current.w;
      const viewH = viewportSizeRef.current.h;

      if (cameraChanged) {
        lastCameraPoseSig = cameraPoseSig;
        if (cachedActiveId !== (curActive?.id ?? null)) {
          cachedActiveId = curActive?.id ?? null;
          cachedTerrElevM = new Float32Array(0);
        }
        cachedIs3DGlobe = is3DGlobe;

        const hasActive = Boolean(curActive);
        const playing = isSimulatingRef.current;

        // During active 60/120fps playback, hide secondary catalog airports & explore dots ONCE
        // instead of projecting and mutating 150+ DOM elements on every single frame!
        if (playing) {
          if (!secondaryHiddenForPlay) {
            secondaryHiddenForPlay = true;
            for (const item of airportDomItemsRef.current) {
              if (!item.isPrimary) item.el.style.display = 'none';
            }
            for (const { el } of exploreDomItemsRef.current) {
              el.style.display = 'none';
            }
            for (const { el } of liveTrafficDomRef.current) {
              el.style.display = 'none';
            }
          }
        } else if (secondaryHiddenForPlay) {
          secondaryHiddenForPlay = false;
        }

        // Live global & regional dead-reckoned traffic planes (1-tap inspectable, collision-safe labels)
        if (!playing && liveTrafficDomRef.current.length > 0) {
          const nowDeadMs = Date.now();
          const showTrafficLabels = curZoom >= 6.6 && !windowViewSideRef.current;
          const trafficBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
          const activeCs = curActive
            ? (liveTrackRef.current?.callsignUsed || getMapCallsign(curActive))
                .replace(/\s+/g, '')
                .toUpperCase()
            : '';
          const activeHex = (liveTrackRef.current?.icao24 || '').toLowerCase();

          for (const entry of liveTrafficDomRef.current) {
            const { plane, el, svg, labelEl } = entry;
            if (
              windowViewSideRef.current ||
              (activeHex && plane.hex === activeHex) ||
              (activeCs && plane.callsign.toUpperCase() === activeCs)
            ) {
              el.style.display = 'none';
              continue;
            }

            const dr = deadReckonPlane(plane, nowDeadMs);
            if (is3DGlobe && !isPointVisibleOnGlobe(dr.lon, dr.lat, mapCenter.lng, mapCenter.lat, curZoom)) {
              el.style.display = 'none';
              continue;
            }
            const pt = projectGeoPoint(map, dr.lon, dr.lat, is3DGlobe, mapCenter.lng);
            if (
              !Number.isFinite(pt.x) ||
              !Number.isFinite(pt.y) ||
              pt.x < -30 ||
              pt.x > viewW + 30 ||
              pt.y < -30 ||
              pt.y > viewH + 30
            ) {
              el.style.display = 'none';
              continue;
            }

            // Compute exact 3D spherical screen heading so planes orient naturally on the curved/tilted globe
            const aheadGeo = destinationPointNm([dr.lon, dr.lat], dr.trackDeg, 8);
            const ptAhead = projectGeoPoint(map, aheadGeo[0], aheadGeo[1], is3DGlobe, mapCenter.lng);
            const sdx = ptAhead.x - pt.x;
            const sdy = ptAhead.y - pt.y;
            const screenRotDeg =
              Math.hypot(sdx, sdy) > 0.1
                ? (Math.atan2(sdy, sdx) * 180) / Math.PI + 90
                : dr.trackDeg - curBearing;

            el.style.display = 'flex';
            el.style.opacity = hasActive ? '0.45' : '0.96';
            el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            svg.style.transform = `rotate(${screenRotDeg.toFixed(1)}deg)`;

            if (el.dataset.hovered === '1') {
              labelEl.style.display = 'inline-block';
            } else if (showTrafficLabels) {
              const box = { x1: pt.x + 10, y1: pt.y - 9, x2: pt.x + 68, y2: pt.y + 9 };
              const hit = trafficBoxes.some(
                (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
              );
              if (!hit) {
                labelEl.style.display = 'inline-block';
                trafficBoxes.push(box);
              } else {
                labelEl.style.display = 'none';
              }
            } else {
              labelEl.style.display = 'none';
            }
          }
        }

        for (const item of airportDomItemsRef.current) {
          const { apt, el, isPrimary } = item;
          if (playing && !isPrimary) continue;
          if (!isPrimary && (curZoom < (hasActive ? 7.5 : 6.0) || (hasActive && curZoom >= 11.2))) {
            el.style.display = 'none';
            continue;
          }
          if (is3DGlobe) {
            const phi1 = mapCenter.lat * DEG;
            const phi2 = apt.lat * DEG;
            const dLam = (apt.lon - mapCenter.lng) * DEG;
            const cosC =
              Math.sin(phi1) * Math.sin(phi2) +
              Math.cos(phi1) * Math.cos(phi2) * Math.cos(dLam);
            const maxAngleDeg = isPrimary
              ? curZoom <= 3.2
                ? 74
                : Math.min(78, 220 / Math.pow(2, Math.max(0, curZoom - 1)) + 14)
              : Math.min(68, 220 / Math.pow(2, Math.max(0, curZoom - 1)) + 10);
            if (cosC < Math.cos(maxAngleDeg * DEG)) {
              el.style.display = 'none';
              continue;
            }
          }
          const pt = projectGeoPoint(map, apt.lon, apt.lat, is3DGlobe, mapCenter.lng);
          if (
            !Number.isFinite(pt.x) ||
            !Number.isFinite(pt.y) ||
            pt.x < -36 ||
            pt.x > viewW + 36 ||
            pt.y < -36 ||
            pt.y > viewH + 36
          ) {
            el.style.display = 'none';
            continue;
          }
          el.style.display = '';
          el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        }

        if (!playing) {
          for (const { item, el } of exploreDomItemsRef.current) {
            if (curZoom < 5.2) {
              el.style.display = 'none';
              continue;
            }
            if (is3DGlobe && !isPointVisibleOnGlobe(item.lon, item.lat, mapCenter.lng, mapCenter.lat, curZoom)) {
              el.style.display = 'none';
              continue;
            }
            const pt = projectGeoPoint(map, item.lon, item.lat, is3DGlobe, mapCenter.lng);
            if (
              !Number.isFinite(pt.x) ||
              !Number.isFinite(pt.y) ||
              pt.x < -28 ||
              pt.x > viewW + 28 ||
              pt.y < -28 ||
              pt.y > viewH + 28
            ) {
              el.style.display = 'none';
              continue;
            }
            el.style.display = '';
            el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          }
        }

        // 3D Globe Backface Culling + 2D Date-Line Unwrapping + Label Collision Avoidance for POI Pins
        // Seed placedBoxes with primary airport pills (e.g. BOO, SVJ) so POI labels never collide with airport badges!
        const nowColTs = performance.now();
        if (poiMarkersRef.current.size > 0 && (!playing || nowColTs - lastPoiCollisionTs >= 120)) {
          lastPoiCollisionTs = nowColTs;
          const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
          for (const item of airportDomItemsRef.current) {
            if (!item.isPrimary || item.el.style.display === 'none') continue;
            const aptPt = projectGeoPoint(map, item.apt.lon, item.apt.lat, is3DGlobe, mapCenter.lng);
            if (Number.isFinite(aptPt.x) && Number.isFinite(aptPt.y)) {
              placedBoxes.push({
                x1: aptPt.x - 32,
                y1: aptPt.y - 16,
                x2: aptPt.x + 32,
                y2: aptPt.y + 16,
              });
            }
          }
          const entries = Array.from(poiMarkersRef.current.values()).sort(
            (a, b) => Number(b.container.dataset.baseZ || '5') - Number(a.container.dataset.baseZ || '5')
          );
          for (const rec of entries) {
            const { poi, marker, container, label } = rec;
            if (!is3DGlobe) {
              const targetLng = unwrapLongitudeNear(poi.lon, mapCenter.lng);
              const curMarkerLng = marker.getLngLat().lng;
              if (Math.abs(curMarkerLng - targetLng) > 180) {
                marker.setLngLat([targetLng, poi.lat]);
              }
            }
            if (is3DGlobe && !isPointVisibleOnGlobe(poi.lon, poi.lat, mapCenter.lng, mapCenter.lat, curZoom)) {
              container.style.visibility = 'hidden';
              continue;
            }
            container.style.visibility = 'visible';
            if (label.dataset.wantLabel !== '1') {
              label.style.visibility = '';
              continue;
            }
            const pt = projectGeoPoint(map, poi.lon, poi.lat, is3DGlobe, mapCenter.lng);
            if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
              label.style.visibility = 'hidden';
              continue;
            }
            const shortPinLabel = simplifyLandmarkName(poi.name);
            const estW = Math.min(185, Math.max(72, shortPinLabel.length * 6.2 + 16));
            const box = {
              x1: pt.x - estW / 2 - 4,
              y1: pt.y - 34,
              x2: pt.x + estW / 2 + 4,
              y2: pt.y - 8,
            };
            const isSelectedPin = Number(container.dataset.baseZ || '5') >= 20;
            const collides =
              !isSelectedPin &&
              placedBoxes.some(
                (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
              );
            if (collides) {
              label.style.visibility = 'hidden';
            } else {
              label.style.visibility = 'visible';
              placedBoxes.push(box);
            }
          }
        }

        let inactiveD = '';
        if (!curActive) {
          for (const f of allFlights) {
            const c = allTracks[f.id] ?? [];
            if (c.length >= 2) {
              inactiveD += projectToD(map, c, is3DGlobe);
            }
          }
        }

        if (svgInactiveGlowRef.current) {
          svgInactiveGlowRef.current.setAttribute('d', inactiveD);
          svgInactiveGlowRef.current.setAttribute('opacity', curActive ? '0' : '0.35');
        }
        if (svgInactiveLineRef.current) {
          svgInactiveLineRef.current.setAttribute('d', inactiveD);
          svgInactiveLineRef.current.setAttribute('opacity', curActive ? '0' : '0.92');
          svgInactiveLineRef.current.setAttribute('stroke-width', '2.6');
        }
      }

      if (!curActive) {
        svgGroundShadowRef.current?.setAttribute('d', '');
        svgPlaneDropRef.current?.setAttribute('opacity', '0');
        svgPlaneShadowDotRef.current?.setAttribute('opacity', '0');
        svgEstimatedLineRef.current?.setAttribute('d', '');
        svgAheadCasingRef.current?.setAttribute('d', '');
        svgAheadLineRef.current?.setAttribute('d', '');
        svgFlownGlowRef.current?.setAttribute('d', '');
        svgFlownLineRef.current?.setAttribute('d', '');
        if (planeWrapperRef.current) {
          planeWrapperRef.current.style.display = 'none';
        }
        return;
      }

      const activeCoords = allTracks[curActive.id] ?? [];
      if (activeCoords.length < 2) return;
      const totalSteps = Math.max(1, activeCoords.length - 1);
      const altRatios = altRatiosByIdRef.current[curActive.id];

      if (cameraChanged || cachedSmoothedElevated.length !== activeCoords.length) {
        const isMobView = !isSideBySideRef.current;
        const padHForLift = isMobView
          ? isMobilePillRef.current
            ? 124
            : Math.round(viewH * 0.34)
          : 0;
        const usableHForLift = Math.max(240, viewH - padHForLift);
        const maxLiftPx =
          modeRef.current === '3d' && curPitch > 6
            ? computeSafeMaxLiftPx(curPitch, curZoom, usableHForLift, isMobView)
            : 0;
        const maxSpan = Math.max(viewW, viewH, 700);
        const maxJumpPx = maxSpan * 1.65;
        const frustumClampPx = maxSpan * 3.4;

        cachedMaxLiftPx = maxLiftPx;
        cachedMaxJumpPx = maxJumpPx;

        const rawTerrain: Array<[number, number] | null> = new Array(activeCoords.length);
        const rawElevated: Array<[number, number] | null> = new Array(activeCoords.length);
        const activeTerrExag = terrainActiveRef.current ? terrainExagRef.current : 0;

        if (cachedTerrElevM.length !== activeCoords.length) {
          cachedTerrElevM = new Float32Array(activeCoords.length);
          cachedTerrElevM.fill(-1);
        }

        let lastSampledElevM = 0;
        for (let i = 0; i < activeCoords.length; i++) {
          const [lon, lat] = activeCoords[i];
          if (is3DGlobe && !isFrontHemisphere(lon, lat, mapCenter.lng, mapCenter.lat)) {
            rawTerrain[i] = null;
            rawElevated[i] = null;
            continue;
          }
          const pt = projectGeoPoint(map, lon, lat, is3DGlobe, mapCenter.lng);
          if (
            !Number.isFinite(pt.x) ||
            !Number.isFinite(pt.y) ||
            Math.abs(pt.x) > frustumClampPx ||
            Math.abs(pt.y) > frustumClampPx
          ) {
            rawTerrain[i] = null;
            rawElevated[i] = null;
            continue;
          }
          rawTerrain[i] = [pt.x, pt.y];
          const lift = maxLiftPx > 0.5 && altRatios ? altRatios[i] * maxLiftPx : 0;
          // O(1) cached terrain elevation: only sample DEM for visible on-screen stride-4 vertices once,
          // eliminating 320x/frame DEM raycasts while keeping the cruise line dead-level above 3D mountains!
          let terrElevM = 0;
          if (activeTerrExag > 0 && lift > 2) {
            const cachedVal = cachedTerrElevM[i];
            if (cachedVal >= 0) {
              terrElevM = cachedVal;
              lastSampledElevM = cachedVal;
            } else {
              const onScreen =
                pt.x >= -90 && pt.x <= viewW + 90 && pt.y >= -90 && pt.y <= viewH + 90;
              if (onScreen && (i % 4 === 0 || i === activeCoords.length - 1)) {
                const q = queryTerrainMeters(map, lon, lat);
                if (q > 0) {
                  cachedTerrElevM[i] = q;
                  terrElevM = q;
                  lastSampledElevM = q;
                } else {
                  terrElevM = lastSampledElevM * 0.5;
                }
              } else if (onScreen) {
                terrElevM = lastSampledElevM;
              }
            }
          }
          const terrPx =
            terrElevM > 0
              ? computeTerrainPixelOffset(terrElevM, curZoom, lat, curPitch, activeTerrExag)
              : 0;
          const seaLevelY = pt.y + terrPx;
          // Keep a clean 6px clearance over extreme 8,000m peaks without mirroring ridge undulations
          const minClearancePx = lift > 2 ? Math.min(6, lift * 0.45) : 0;
          rawElevated[i] = [pt.x, Math.min(pt.y - minClearancePx, seaLevelY - lift)];
        }

        // Fast ~10x-lighter elevated ribbon smoothing (1-round 4-radius valley bridge + 6-pass Gaussian + 2 finishing)
        const smoothedElevated: Array<[number, number] | null> = [...rawElevated];
        if (modeRef.current === '3d' && curPitch > 6 && rawElevated.length >= 5) {
          let segStart = -1;
          const smoothSegment = (s: number, e: number) => {
            const len = e - s + 1;
            if (len < 5) return;
            ensureScratch(len);
            for (let idx = 0; idx < len; idx++) {
              const p = smoothedElevated[s + idx]!;
              bufAx[idx] = p[0];
              bufAy[idx] = p[1];
            }

            const maxR = Math.min(4, Math.floor((len - 1) / 2));
            for (let r = 1; r <= maxR; r++) {
              for (let idx = 0; idx < len; idx++) bufBy[idx] = bufAy[idx];
              for (let idx = r; idx < len - r; idx++) {
                const pctK = ((s + idx) / totalSteps) * 100;
                const envWeight = Math.min(1, pctK / 10, (100 - pctK) / 10);
                if (envWeight <= 0) continue;
                const chordY = 0.5 * (bufAy[idx - r] + bufAy[idx + r]);
                if (bufBy[idx] > chordY) {
                  bufBy[idx] -= (bufBy[idx] - chordY) * envWeight;
                }
              }
              for (let idx = r; idx < len - r; idx++) bufAy[idx] = bufBy[idx];
            }

            const pinStart = s === 0;
            const pinEnd = e === totalSteps;
            const runGaussianFast = (passes: number) => {
              for (let pass = 0; pass < passes; pass++) {
                bufBx[0] = pinStart ? bufAx[0] : bufAx[0] * 0.75 + bufAx[1] * 0.25;
                bufBy[0] = pinStart ? bufAy[0] : bufAy[0] * 0.75 + bufAy[1] * 0.25;
                for (let idx = 1; idx < len - 1; idx++) {
                  bufBx[idx] = bufAx[idx - 1] * 0.25 + bufAx[idx] * 0.5 + bufAx[idx + 1] * 0.25;
                  bufBy[idx] = bufAy[idx - 1] * 0.25 + bufAy[idx] * 0.5 + bufAy[idx + 1] * 0.25;
                }
                bufBx[len - 1] = pinEnd
                  ? bufAx[len - 1]
                  : bufAx[len - 1] * 0.75 + bufAx[len - 2] * 0.25;
                bufBy[len - 1] = pinEnd
                  ? bufAy[len - 1]
                  : bufAy[len - 1] * 0.75 + bufAy[len - 2] * 0.25;
                for (let idx = 0; idx < len; idx++) {
                  bufAx[idx] = bufBx[idx];
                  bufAy[idx] = bufBy[idx];
                }
              }
            };
            runGaussianFast(6);

            for (let idx = 1; idx < len - 1; idx++) {
              const globalK = s + idx;
              const terr = rawTerrain[globalK];
              if (!terr) continue;
              const liftK = maxLiftPx > 0.5 && altRatios ? altRatios[globalK] * maxLiftPx : 0;
              // Gentle terrain-clearance floor only (6px) — never push the cruise line up by 88% of every peak!
              const ceilingY = terr[1] - (liftK > 2 ? Math.min(6, liftK * 0.45) : 0);
              if (bufAy[idx] > ceilingY) {
                bufAy[idx] = ceilingY;
              }
            }
            runGaussianFast(2);

            for (let idx = 0; idx < len; idx++) {
              smoothedElevated[s + idx] = [bufAx[idx], bufAy[idx]];
            }
          };

          for (let i = 0; i < rawElevated.length; i++) {
            const cur = rawElevated[i];
            const prev = i > 0 ? rawElevated[i - 1] : null;
            const jumpTooBig =
              cur && prev && Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) > maxJumpPx;
            if (!cur || jumpTooBig) {
              if (segStart >= 0) {
                smoothSegment(segStart, i - 1);
                segStart = -1;
              }
              if (cur) segStart = i;
            } else if (segStart < 0) {
              segStart = i;
            }
          }
          if (segStart >= 0) smoothSegment(segStart, rawElevated.length - 1);
        }

        cachedRawTerrain = rawTerrain;
        cachedSmoothedElevated = smoothedElevated;

        const groundShadowD = maxLiftPx > 2 ? screenPtsToD(rawTerrain, maxJumpPx) : '';
        svgGroundShadowRef.current?.setAttribute('d', groundShadowD);

        if (svgAltGradRef.current && activeCoords.length >= 2) {
          const startPt =
            smoothedElevated[0] ??
            (() => {
              const p = projectGeoPoint(map, activeCoords[0][0], activeCoords[0][1], is3DGlobe, mapCenter.lng);
              return [p.x, p.y] as [number, number];
            })();
          const lastCoord = activeCoords[activeCoords.length - 1];
          const endPt =
            smoothedElevated[smoothedElevated.length - 1] ??
            (() => {
              const p = projectGeoPoint(map, lastCoord[0], lastCoord[1], is3DGlobe, mapCenter.lng);
              return [p.x, p.y] as [number, number];
            })();
          if (
            Number.isFinite(startPt[0]) &&
            Number.isFinite(startPt[1]) &&
            Number.isFinite(endPt[0]) &&
            Number.isFinite(endPt[1])
          ) {
            svgAltGradRef.current.setAttribute('x1', startPt[0].toFixed(1));
            svgAltGradRef.current.setAttribute('y1', startPt[1].toFixed(1));
            svgAltGradRef.current.setAttribute('x2', endPt[0].toFixed(1));
            svgAltGradRef.current.setAttribute('y2', endPt[1].toFixed(1));
          }
        }
      }

      // Fast plane & ribbon split update (O(1) plane transform + ribbon split from cached vertices)
      const maxLiftPx = cachedMaxLiftPx;
      const maxJumpPx = cachedMaxJumpPx;
      const smoothedElevated = cachedSmoothedElevated;
      const { pos: pCoord, floorIdx } = getPlanePosition(activeCoords, pct);
      const exactIdx = (Math.max(0, Math.min(100, pct)) / 100) * totalSteps;

      const curLive =
        liveTrackRef.current && liveTrackRef.current.flightId === curActive.id
          ? liveTrackRef.current
          : null;
      const hasConfirmedLive = Boolean(
        curLive &&
          curLive.confirmedPoints.length >= 2 &&
          Math.abs(pct - curLive.progressPct) <= 2.5
      );

      const sampleSmoothedAt = (idxFloat: number): [number, number] | null => {
        const clamped = Math.max(0, Math.min(totalSteps, idxFloat));
        const i0 = Math.min(totalSteps - 1, Math.floor(clamped));
        const i1 = Math.min(totalSteps, i0 + 1);
        const frac = clamped - i0;
        const p0 = smoothedElevated[i0];
        const p1 = smoothedElevated[i1];
        if (!p0 && !p1) return null;
        if (!p0) return p1;
        if (!p1) return p0;
        if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > maxJumpPx) return p0;
        return [p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac];
      };

      const sampleGroundAt = (idxFloat: number): [number, number] | null => {
        const clamped = Math.max(0, Math.min(totalSteps, idxFloat));
        const i0 = Math.min(totalSteps - 1, Math.floor(clamped));
        const i1 = Math.min(totalSteps, i0 + 1);
        const frac = clamped - i0;
        const p0 = cachedRawTerrain[i0];
        const p1 = cachedRawTerrain[i1];
        if (!p0 || !p1) return null;
        if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > maxJumpPx) return p0;
        return [p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac];
      };

      const ratioIdx = Math.max(0, Math.min(totalSteps, Math.round(exactIdx)));
      const planeLiftPx = maxLiftPx > 0.5 && altRatios ? altRatios[ratioIdx] * maxLiftPx : 0;
      const hasLiveCoord = Boolean(
        curLive &&
          (curLive.syncKind === 'adsb-live' || curLive.syncKind === 'gps-live') &&
          curLive.currentLat !== null &&
          curLive.currentLon !== null &&
          Number.isFinite(curLive.currentLat) &&
          Number.isFinite(curLive.currentLon) &&
          Math.abs(pct - curLive.progressPct) <= 2.5
      );
      const liveGeoCoord: [number, number] | null = hasLiveCoord
        ? [curLive!.currentLon!, curLive!.currentLat!]
        : null;

      let smoothPlanePx = sampleSmoothedAt(exactIdx);
      // Sample tangent across a visible >= 16px screen-space chord along smoothedElevated so the
      // airplane nose sits dead-straight on the drawn route line even at 0% takeoff & zoomed out!
      let smoothPrevPx = sampleSmoothedAt(Math.max(0, exactIdx - 0.35));
      let smoothNextPx = sampleSmoothedAt(Math.min(totalSteps, exactIdx + 0.35));
      if (smoothPlanePx) {
        const minChordPx = curZoom < 9.5 ? 18 : 10;
        for (const step of [0.8, 1.8, 3.5, 6.5, 11]) {
          const pA = sampleSmoothedAt(Math.max(0, exactIdx - (exactIdx < 1 ? 0 : step * 0.45)));
          const pB = sampleSmoothedAt(Math.min(totalSteps, exactIdx + (exactIdx > totalSteps - 1 ? 0 : step)));
          if (pA && pB && Math.hypot(pB[0] - pA[0], pB[1] - pA[1]) >= minChordPx) {
            smoothPrevPx = pA;
            smoothNextPx = pB;
            break;
          }
          if (pA && pB) {
            smoothPrevPx = pA;
            smoothNextPx = pB;
          }
        }
      }
      let smoothGroundPx = sampleGroundAt(exactIdx);

      if (liveGeoCoord) {
        const liveGround = projectGeoPoint(
          map,
          liveGeoCoord[0],
          liveGeoCoord[1],
          cachedIs3DGlobe,
          mapCenter.lng
        );
        if (Number.isFinite(liveGround.x) && Number.isFinite(liveGround.y)) {
          smoothGroundPx = [liveGround.x, liveGround.y];
          smoothPlanePx = [liveGround.x, liveGround.y - planeLiftPx];
        }
      }

      const activePlaneCoord = liveGeoCoord ?? pCoord;
      const planeOnFront =
        !cachedIs3DGlobe ||
        isFrontHemisphere(activePlaneCoord[0], activePlaneCoord[1], mapCenter.lng, mapCenter.lat);
      if (planeWrapperRef.current) {
        if (!planeOnFront || !smoothPlanePx) {
          planeWrapperRef.current.style.display = 'none';
        } else {
          planeWrapperRef.current.style.display = 'flex';
          planeWrapperRef.current.style.transform = `translate3d(${smoothPlanePx[0].toFixed(1)}px, ${smoothPlanePx[1].toFixed(1)}px, 0) translate(-50%, -50%)`;
        }
      }
      if (planeSvgRef.current) {
        if (
          liveGeoCoord &&
          smoothPlanePx &&
          curLive?.currentTrackDeg !== null &&
          curLive?.currentTrackDeg !== undefined &&
          Number.isFinite(curLive.currentTrackDeg)
        ) {
          const noseGeo = destinationPointNm(liveGeoCoord, curLive.currentTrackDeg, 6);
          const noseScreen = projectGeoPoint(
            map,
            noseGeo[0],
            noseGeo[1],
            cachedIs3DGlobe,
            mapCenter.lng
          );
          const nextRatioIdx = Math.min(totalSteps, ratioIdx + 1);
          const nextLiftPx = maxLiftPx > 0.5 && altRatios ? altRatios[nextRatioIdx] * maxLiftPx : planeLiftPx;
          const sdx = noseScreen.x - smoothPlanePx[0];
          const sdy = noseScreen.y - nextLiftPx - smoothPlanePx[1];
          if (Math.hypot(sdx, sdy) > 0.15) {
            const screenAngleDeg = (Math.atan2(sdy, sdx) * 180) / Math.PI + 90;
            planeSvgRef.current.style.transform = `rotate(${screenAngleDeg.toFixed(1)}deg)`;
          }
        } else if (smoothPrevPx && smoothNextPx) {
          const sdx = smoothNextPx[0] - smoothPrevPx[0];
          const sdy = smoothNextPx[1] - smoothPrevPx[1];
          if (Math.hypot(sdx, sdy) > 0.15) {
            const screenAngleDeg = (Math.atan2(sdy, sdx) * 180) / Math.PI + 90;
            planeSvgRef.current.style.transform = `rotate(${screenAngleDeg.toFixed(1)}deg)`;
          }
        }
      }

      if (svgPlaneDropRef.current && svgPlaneShadowDotRef.current) {
        if (planeLiftPx > 3 && smoothPlanePx && smoothGroundPx) {
          svgPlaneDropRef.current.setAttribute('x1', smoothPlanePx[0].toFixed(1));
          svgPlaneDropRef.current.setAttribute('y1', smoothPlanePx[1].toFixed(1));
          svgPlaneDropRef.current.setAttribute('x2', smoothGroundPx[0].toFixed(1));
          svgPlaneDropRef.current.setAttribute('y2', smoothGroundPx[1].toFixed(1));
          svgPlaneDropRef.current.setAttribute('opacity', '0.45');

          svgPlaneShadowDotRef.current.setAttribute('cx', smoothGroundPx[0].toFixed(1));
          svgPlaneShadowDotRef.current.setAttribute('cy', smoothGroundPx[1].toFixed(1));
          svgPlaneShadowDotRef.current.setAttribute('opacity', '0.55');
        } else {
          svgPlaneDropRef.current.setAttribute('opacity', '0');
          svgPlaneShadowDotRef.current.setAttribute('opacity', '0');
        }
      }

      const liveConfirmedCoords: Array<[number, number]> = hasConfirmedLive
        ? [
            ...curLive!.confirmedPoints.map((pt) => [pt.lon, pt.lat] as [number, number]),
            ...(liveGeoCoord ? [liveGeoCoord] : []),
          ]
        : [];
      const flownLiftLive = (i: number) => {
        if (liveGeoCoord && i >= curLive!.confirmedPoints.length) return planeLiftPx;
        const pt = curLive!.confirmedPoints[Math.min(i, curLive!.confirmedPoints.length - 1)];
        const cruise = Math.max(10000, curActive.cruiseAltitudeFt || 35000);
        return maxLiftPx <= 0.5 ? 0 : Math.min(1, (pt?.altitudeFt ?? 0) / cruise) * maxLiftPx;
      };
      const aheadD = screenPtsToD([smoothPlanePx, ...smoothedElevated.slice(floorIdx + 1)], maxJumpPx);
      const flownD = hasConfirmedLive
        ? projectToD(
            map,
            liveConfirmedCoords,
            cachedIs3DGlobe,
            flownLiftLive,
            true
          )
        : pct > 0
        ? screenPtsToD([...smoothedElevated.slice(0, floorIdx + 1), smoothPlanePx], maxJumpPx)
        : '';
      const estimatedD =
        (hasConfirmedLive || hasLiveCoord) && curLive!.estimatedBridgePoints.length >= 2
          ? projectToD(map, curLive!.estimatedBridgePoints, cachedIs3DGlobe)
          : '';
      svgEstimatedLineRef.current?.setAttribute('d', estimatedD);

      svgAheadCasingRef.current?.setAttribute('d', aheadD);
      svgAheadLineRef.current?.setAttribute('d', aheadD);
      svgFlownGlowRef.current?.setAttribute('d', flownD);
      svgFlownLineRef.current?.setAttribute('d', flownD);
    };
  }, []);

  const isProgrammaticMoveRef = useRef(false);
  const userCancelledOrbitRef = useRef(false);
  const lastFittedFlightIdRef = useRef<string | null>(null);
  const handledFitNonceRef = useRef(0);
  const handledFocusNonceRef = useRef(0);
  const handledZoomNonceRef = useRef(0);
  const lastFocusedPoiRef = useRef<string | null>(null);

  const userLocationMarkerRef = useRef<Marker | null>(null);
  const poiMarkersRef = useRef<Map<string, PoiMarkerRecord>>(new Map());
  const planeSvgRef = useRef<SVGSVGElement | null>(null);
  const planeSunDotRef = useRef<SVGCircleElement | null>(null);
  const planeCallsignRef = useRef<HTMLSpanElement | null>(null);
  const planeLabelPillRef = useRef<HTMLDivElement | null>(null);
  const planeLabelStemRef = useRef<HTMLDivElement | null>(null);
  const [planeLabelMode, setPlaneLabelMode] = useState<'none' | 'callsign' | 'altitude' | 'full'>('none');
  const planeDotRef = useRef<HTMLSpanElement | null>(null);

  const computeBoundsForFlight = useMemo(() => {
    return (target: FlightRecord | null): LngLatBounds | null => {
      const targetList = target ? [target] : flights;
      if (targetList.length === 0) return null;
      const bounds = new LngLatBounds();
      let hasPt = false;
      for (const f of targetList) {
        const coords = unwrapLineCoords(tracksById[f.id] ?? buildFlightTrackCoords(f));
        for (const pt of coords) {
          bounds.extend(pt);
          hasPt = true;
        }
        // Unwrap POI longitudes into the same antimeridian branch as the route so Pacific
        // flights (LAX<->SYD, SFO<->NRT, AKL<->HNL) never wrap bounds across the whole world!
        const refLon =
          coords.length > 0 ? coords[Math.floor(coords.length / 2)][0] : f.origin.lon;
        for (const poi of f.pois) {
          bounds.extend([unwrapLongitudeNear(poi.lon, refLon), poi.lat]);
          hasPt = true;
        }
      }
      return hasPt ? bounds : null;
    };
  }, [flights, tracksById]);

  const getResponsivePadding = useMemo(() => {
    return () => {
      const rect = containerRef.current?.getBoundingClientRect();
      const h = rect?.height ?? 600;
      const w = rect?.width ?? 400;
      return {
        top: Math.min(72, Math.round(h * 0.14)),
        bottom: Math.min(isSideBySide ? 72 : 165, Math.round(h * (isSideBySide ? 0.14 : 0.28))),
        left: Math.min(76, Math.round(w * 0.16)),
        right: Math.min(84, Math.round(w * 0.18)),
      };
    };
  }, [isSideBySide]);

  // Initialize MapLibre GL map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let initialCenter: [number, number] = [-156.2, 20.6];
    if (activeFlight) {
      const coords = tracksById[activeFlight.id] ?? buildFlightTrackCoords(activeFlight);
      if (coords.length > 0) {
        initialCenter = getPlanePosition(coords, progressRef.current).pos;
      } else {
        initialCenter = [activeFlight.origin.lon, activeFlight.origin.lat];
      }
    }

    const initialInactive: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: (activeFlight ? flights.filter((f) => f.id !== activeFlight.id) : flights).map(
        (f) => ({
          type: 'Feature',
          properties: {
            id: f.id,
            opacity: activeFlight ? 0.25 : 0.92,
            width: activeFlight ? 1.6 : 2.8,
            glowOpacity: activeFlight ? 0.08 : 0.34,
            glowWidth: activeFlight ? 4 : 8.5,
          },
          geometry: {
            type: 'LineString',
            coordinates: unwrapLineCoords(tracksById[f.id] ?? buildFlightTrackCoords(f)),
          },
        })
      ),
    };

    let initialAhead: GeoJSON.FeatureCollection = EMPTY_FC;
    let initialFlown: GeoJSON.FeatureCollection = EMPTY_FC;
    if (activeFlight) {
      const allCoords = tracksById[activeFlight.id] ?? buildFlightTrackCoords(activeFlight);
      if (allCoords.length >= 2) {
        const { pos: pCoord, floorIdx: fIdx } = getPlanePosition(allCoords, progressRef.current);
        const flownC = unwrapLineCoords([...allCoords.slice(0, fIdx + 1), pCoord]);
        const aheadC = unwrapLineCoords([pCoord, ...allCoords.slice(fIdx + 1)]);
        if (aheadC.length >= 2) {
          initialAhead = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: aheadC } }],
          };
        }
        if (flownC.length >= 2 && progressRef.current > 0) {
          initialFlown = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: flownC } }],
          };
        }
      }
    }

    const isMobileViewport = !isSideBySide;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: buildHybridStyle(modeRef.current, satelliteRef.current, isMobileViewport, {
          inactive: initialInactive,
          ahead: initialAhead,
          flown: initialFlown,
        }),
        center: activeFlight ? initialCenter : (userGeoCenterRef.current ?? [-88, 36]),
        zoom: activeFlight ? (followPlane ? 9.5 : 5.2) : isSideBySide ? 2.3 : 1.65,
        pitch: modeRef.current === '3d' ? (activeFlight ? 44 : 12) : 0,
        bearing: 0,
        maxPitch: 78,
        minZoom: 1.5,
        maxZoom: 17.5,
        fadeDuration: 80,
        maxTileCacheSize: isMobileViewport ? 64 : 140,
        // Cap mobile pixelRatio at 1.5 (cuts 3x Retina fragment shader load by 4x with zero visible softness)
        pixelRatio: isMobileViewport
          ? Math.min(window.devicePixelRatio || 1, 1.5)
          : Math.min(window.devicePixelRatio || 1, 2),
        attributionControl: false,
        dragRotate: true,
        pitchWithRotate: true,
      });
    } catch {
      onFallbackRef.current?.('MapLibre failed to initialize WebGL context.');
      return;
    }

    mapRef.current = map;

    if (!isSideBySide) {
      const h = container.clientHeight || 700;
      map.setPadding({ top: 20, bottom: Math.round(h * 0.34), left: 0, right: 0 });
    }

    let demErrorCount = 0;
    let satErrorCount = 0;

    let readyFired = false;
    let sourcesSynced = false;

    // Silently check if user already enabled geolocation permission; if so, center default globe on their location
    if (
      !activeFlight &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator &&
      'permissions' in navigator &&
      typeof navigator.permissions.query === 'function'
    ) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          if (status.state !== 'granted') return;
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const lon = pos.coords.longitude;
              const lat = pos.coords.latitude;
              if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
              userGeoCenterRef.current = [lon, lat];
              if (!activeFlightRef.current && mapRef.current) {
                isProgrammaticMoveRef.current = true;
                mapRef.current.easeTo({
                  center: [lon, lat],
                  zoom: isSideBySide ? 2.8 : 2.1,
                  pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 12 : 0,
                  bearing: 0,
                  duration: 900,
                  essential: true,
                });
              }
            },
            () => undefined,
            { maximumAge: 300_000, timeout: 5000 }
          );
        })
        .catch(() => undefined);
    }

    const handleLoad = () => {
      if (!readyFired) {
        readyFired = true;
        setMapReady(true);
        onZoomChangeRef.current?.(map.getZoom());
      }
      if (!sourcesSynced && map.getSource('active-flown-route')) {
        sourcesSynced = true;
        setStyleRevision((r) => r + 1);
      }
    };

    let lastEmittedZoom = -1;
    const handleZoom = () => {
      const z = map.getZoom();
      setIsZoomedForLabels(z >= 7.5);
      if (Math.abs(z - lastEmittedZoom) >= 0.25) {
        lastEmittedZoom = z;
        onZoomChangeRef.current?.(z);
      }
    };

    const cancelActiveCameraMotion = (stopMapAnimation = true) => {
      userCancelledOrbitRef.current = true;
      const hadActiveMotion =
        orbitRafRef.current !== null ||
        camDamperRafRef.current !== null ||
        isProgrammaticMoveRef.current;
      if (orbitRafRef.current !== null) {
        cancelAnimationFrame(orbitRafRef.current);
        orbitRafRef.current = null;
      }
      if (camDamperRafRef.current !== null) {
        cancelAnimationFrame(camDamperRafRef.current);
        camDamperRafRef.current = null;
      }
      camLiveRef.current = null;
      isProgrammaticMoveRef.current = false;
      if (stopMapAnimation && hadActiveMotion) {
        try {
          map.stop();
        } catch {
          // ignore
        }
      }
    };

    const handleUserInteractStart = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) {
        // Don't call map.stop() inside dragstart — let MapLibre carry the user's drag freely!
        cancelActiveCameraMotion(false);
        onUserPanRef.current();
      }
    };

    // Interrupt any active flyover/orbit immediately on first touch or mouse press without killing free drag
    const handlePointerTouchCancel = () => {
      if (orbitRafRef.current !== null || camDamperRafRef.current !== null || isProgrammaticMoveRef.current) {
        cancelActiveCameraMotion(true);
        onUserPanRef.current();
      }
    };
    container.addEventListener('pointerdown', handlePointerTouchCancel, { passive: true });

    const fetchExploreGreyDots = async () => {
      const z = map.getZoom();
      if (z < 5.2) return;
      const center = map.getCenter();
      if (
        lastExploreCenterRef.current &&
        Math.hypot(center.lat - lastExploreCenterRef.current.lat, center.lng - lastExploreCenterRef.current.lon) <
          (z < 8 ? 0.55 : 0.14)
      ) {
        return;
      }
      lastExploreCenterRef.current = { lat: center.lat, lon: center.lng };

      try {
        const mainPois = activeFlightRef.current?.pois ?? [];
        const bounds = map.getBounds();
        const scoredCandidates: Array<{ item: ExploreMapPoi; score: number }> = [];

        // 1. Instant offline-first ambient grey discovery dots from our 3,281-landmark global grid (works at z >= 5.2!)
        const localDots = await queryViewportLandmarks(
          {
            south: bounds.getSouth(),
            north: bounds.getNorth(),
            west: bounds.getWest(),
            east: bounds.getEast(),
          },
          mainPois.map((mp) => ({ lat: mp.lat, lon: mp.lon })),
          20
        ).catch(() => []);
        for (const ld of localDots) {
          scoredCandidates.push({
            score: ld.fame,
            item: {
              id: ld.id,
              title: ld.title,
              summary: ld.summary,
              lat: ld.lat,
              lon: ld.lon,
              wikiUrl: ld.wikiUrl,
            },
          });
        }

        // 2. Curated corridor landmarks nearby
        for (const lm of KNOWN_LANDMARKS) {
          if (
            lm.lat < bounds.getSouth() - 0.15 ||
            lm.lat > bounds.getNorth() + 0.15 ||
            lm.lon < bounds.getWest() - 0.15 ||
            lm.lon > bounds.getEast() + 0.15
          ) {
            continue;
          }
          if (mainPois.some((mp) => Math.hypot(mp.lat - lm.lat, mp.lon - lm.lon) < 0.025)) continue;
          scoredCandidates.push({
            score: 11.5,
            item: {
              id: `exp-curated-${lm.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
              title: lm.name,
              summary: lm.summary,
              lat: lm.lat,
              lon: lm.lon,
              wikiUrl: `https://www.google.com/search?q=${encodeURIComponent(lm.name)}`,
            },
          });
        }

        // 3. Optional close-up Wikipedia geosearch enrichment only when zoomed in >= 9.0 & online
        let pages: Array<{
          pageid: number;
          title?: string;
          coordinates?: Array<{ lat: number; lon: number }>;
          extract?: string;
          thumbnail?: { source?: string };
        }> = [];
        if (z >= 9.0 && (typeof navigator === 'undefined' || navigator.onLine)) {
          const url =
            `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch` +
            `&ggscoord=${center.lat.toFixed(4)}|${center.lng.toFixed(4)}` +
            `&ggsradius=10000&ggslimit=30&prop=coordinates|extracts|pageimages` +
            `&exintro=1&explaintext=1&exsentences=2&piprop=thumbnail&pithumbsize=500&format=json&origin=*`;
          const res = await fetch(url).catch(() => null);
          if (res?.ok) {
            const json = (await res.json()) as {
              query?: { pages?: Record<string, (typeof pages)[number]> };
            };
            pages = json.query?.pages ? Object.values(json.query.pages) : [];
          }
        }

        const realJpgRx = /\.(jpe?g|webp)(\?|$)/i;
        for (const p of pages) {
          const rawTitle = p.title?.trim();
          const c = p.coordinates?.[0];
          if (!rawTitle || !c) continue;
          if (mainPois.some((mp) => Math.hypot(mp.lat - c.lat, mp.lon - c.lon) < 0.025)) continue;
          const rawThumb = p.thumbnail?.source;
          const safeThumb =
            rawThumb && realJpgRx.test(rawThumb) && !BAD_AERIAL_IMAGE_RX.test(rawThumb)
              ? rawThumb
              : undefined;
          const aerial = scoreAerialExploreCandidate(rawTitle, p.extract ?? '', Boolean(safeThumb));
          if (!aerial) continue;
          scoredCandidates.push({
            score: aerial.score,
            item: {
              id: `exp-${p.pageid}`,
              title: aerial.cleanTitle,
              summary: cleanCompleteSentence(p.extract, aerial.cleanTitle),
              lat: c.lat,
              lon: c.lon,
              thumbnailUrl: safeThumb,
              wikiUrl: `https://en.wikipedia.org/?curid=${p.pageid}`,
            },
          });
        }

        scoredCandidates.sort((a, b) => b.score - a.score);
        const items: ExploreMapPoi[] = [];
        const seenNames = new Set<string>();
        for (const cand of scoredCandidates) {
          if (items.length >= 10) break;
          const norm = cand.item.title.toLowerCase();
          if (seenNames.has(norm)) continue;
          if (items.some((ex) => Math.hypot(ex.lat - cand.item.lat, ex.lon - cand.item.lon) < 0.022)) continue;
          seenNames.add(norm);
          items.push(cand.item);
        }

        const overlay = exploreOverlayRef.current;
        if (!overlay) return;
        const store = explorePoiStoreRef.current;
        let addedAny = false;
        for (const item of items) {
          if (store.has(item.id)) continue;
          if (Array.from(store.values()).some((ex) => Math.hypot(ex.lat - item.lat, ex.lon - item.lon) < 0.022)) {
            continue;
          }
          store.set(item.id, item);
          addedAny = true;

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('aria-label', `Explore ${item.title}`);
          btn.className =
            'group absolute top-0 left-0 pointer-events-auto w-8 h-8 flex items-center justify-center cursor-pointer touch-manipulation select-none focus:outline-none';
          btn.style.willChange = 'transform';

          const dot = document.createElement('span');
          dot.className =
            'w-2.5 h-2.5 rounded-full bg-[#CBD5E1]/85 group-hover:bg-white border border-black/85 shadow-[0_1px_6px_rgba(0,0,0,0.85)] transition-transform duration-150 group-hover:scale-150 group-active:scale-125';

          const tip = document.createElement('span');
          tip.textContent = item.title;
          tip.className =
            'hidden sm:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-[calc(100%-2px)] left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#0B0F17]/95 border border-white/20 text-white text-[10.5px] font-semibold whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.85)]';

          btn.appendChild(dot);
          btn.appendChild(tip);
          btn.addEventListener('mouseenter', () => { btn.style.zIndex = '28'; });
          btn.addEventListener('mouseleave', () => { btn.style.zIndex = ''; });
          btn.addEventListener('mousedown', (ev) => { ev.stopPropagation(); });
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onSelectExplorePoiRef.current?.(item);
            isProgrammaticMoveRef.current = true;
            map.stop();
            map.flyTo({
              center: [item.lon, item.lat],
              zoom: Math.max(map.getZoom(), 13.2),
              pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 60 : 0,
              duration: 780,
              essential: true,
            });
          });

          overlay.appendChild(btn);
          exploreDomItemsRef.current.push({ item, el: btn });
        }

        while (exploreDomItemsRef.current.length > 40) {
          const oldest = exploreDomItemsRef.current.shift();
          if (oldest) {
            oldest.el.remove();
            store.delete(oldest.item.id);
          }
        }
        if (addedAny) redrawSvgRoutes();
      } catch {
        // ignore offline/transient errors
      }
    };

    const syncTerrainForZoom = () => {
      if (modeRef.current !== '3d' || terrainUnavailableRef.current || isSimulatingRef.current) return;
      try {
        const z = map.getZoom();
        const cCenter = map.getCenter();
        const activePoiObj =
          activeFlightRef.current && selectedPoiIdRef.current
            ? activeFlightRef.current.pois.find((p) => p.id === selectedPoiIdRef.current)
            : null;
        const centerElevM = queryTerrainMeters(map, cCenter.lng, cCenter.lat);
        const isFlatUrbanCloseup =
          z >= 12.8 &&
          (activePoiObj?.category === 'Skyline' ||
            activePoiObj?.category === 'Monument' ||
            activePoiObj?.category === 'Waterway' ||
            centerElevM < 220);

        if ((z >= 3.8 || Boolean(windowViewSideRef.current)) && !isFlatUrbanCloseup) {
          const targetExag = computeRealisticTerrainExaggeration(z, cCenter.lat, isSideBySideRef.current);
          if (!terrainActiveRef.current || Math.abs(terrainExagRef.current - targetExag) >= 0.08) {
            map.setTerrain({ source: 'terrain-dem', exaggeration: targetExag });
            terrainActiveRef.current = true;
            terrainExagRef.current = targetExag;
          }
        } else if (terrainActiveRef.current) {
          map.setTerrain(null);
          terrainActiveRef.current = false;
          terrainExagRef.current = 0;
        }
      } catch {
        // ignore transient terrain sync errors
      }
    };

    const handleMoveEnd = () => {
      isProgrammaticMoveRef.current = false;
      syncTerrainForZoom();
      if (exploreFetchTimerRef.current) window.clearTimeout(exploreFetchTimerRef.current);
      exploreFetchTimerRef.current = window.setTimeout(() => {
        fetchExploreGreyDots();
      }, 550);
    };

    // Run synchronously inside MapLibre's render/move loop (0-frame latency, 0.0px drift vs 3D terrain & markers!)
    const syncRedrawSvg = () => {
      redrawSvgRoutes();
    };

    const handleRotate = () => {
      redrawSvgRoutes();
    };

    const handleError = (rawEvent: unknown) => {
      const e = rawEvent as { sourceId?: string; error?: { message?: string } };
      if (e.sourceId === 'terrain-dem') {
        demErrorCount += 1;
        if (demErrorCount >= 3 && !terrainUnavailableRef.current) {
          terrainUnavailableRef.current = true;
          setTerrainUnavailable(true);
          try {
            map.setTerrain(null);
            if (map.getLayer('terrain-hillshade')) {
              map.setLayoutProperty('terrain-hillshade', 'visibility', 'none');
            }
            if (map.getPitch() > 10) {
              map.easeTo({ pitch: 0, duration: 400 });
            }
          } catch {
            // ignore
          }
        }
        return;
      }

      if (e.sourceId === 'satellite-raster' || e.sourceId === 'satellite-base') {
        satErrorCount += 1;
        if (satErrorCount >= 14 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          onFallbackRef.current?.('Satellite imagery unavailable; switched to offline 2D map.');
        }
        return;
      }

      if (e.error?.message?.toLowerCase().includes('webgl')) {
        onFallbackRef.current?.('WebGL rendering interrupted.');
      }
    };

    const canvas = map.getCanvas();
    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      onFallbackRef.current?.('WebGL context lost.');
    };

    map.on('style.load', handleLoad);
    map.on('styledata', handleLoad);
    map.on('load', handleLoad);
    if (map.isStyleLoaded()) {
      handleLoad();
    }
    const readyFallbackTimer = window.setTimeout(handleLoad, 600);
    map.on('render', syncRedrawSvg);
    map.on('move', syncRedrawSvg);
    map.on('resize', syncRedrawSvg);
    map.on('zoom', handleZoom);
    map.on('dragstart', handleUserInteractStart);
    map.on('rotatestart', handleUserInteractStart);
    map.on('pitchstart', handleUserInteractStart);
    map.on('wheel', handleUserInteractStart);
    map.on('moveend', handleMoveEnd);
    const handleMapClick = () => {
      onTapMapRef.current?.();
    };
    map.on('click', handleMapClick);
    map.on('rotate', handleRotate);
    map.on('error', handleError);
    canvas.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      window.clearTimeout(readyFallbackTimer);
      if (svgRafRef.current !== null) {
        cancelAnimationFrame(svgRafRef.current);
        svgRafRef.current = null;
      }
      if (camDamperRafRef.current !== null) {
        cancelAnimationFrame(camDamperRafRef.current);
        camDamperRafRef.current = null;
      }
      camLiveRef.current = null;
      setMapReady(false);
      container.removeEventListener('pointerdown', handlePointerTouchCancel);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      map.off('style.load', handleLoad);
      map.off('styledata', handleLoad);
      map.off('load', handleLoad);
      map.off('render', syncRedrawSvg);
      map.off('move', syncRedrawSvg);
      map.off('resize', syncRedrawSvg);
      map.off('zoom', handleZoom);
      map.off('dragstart', handleUserInteractStart);
      map.off('rotatestart', handleUserInteractStart);
      map.off('pitchstart', handleUserInteractStart);
      map.off('wheel', handleUserInteractStart);
      map.off('moveend', handleMoveEnd);
      map.off('click', handleMapClick);
      map.off('rotate', handleRotate);
      map.off('error', handleError);
      airportDomItemsRef.current = [];
      for (const entry of poiMarkersRef.current.values()) entry.marker.remove();
      poiMarkersRef.current.clear();
      if (exploreFetchTimerRef.current) {
        window.clearTimeout(exploreFetchTimerRef.current);
        exploreFetchTimerRef.current = null;
      }
      for (const { el } of exploreDomItemsRef.current) el.remove();
      exploreDomItemsRef.current = [];
      explorePoiStoreRef.current.clear();
      planeWrapperRef.current?.remove();
      planeWrapperRef.current = null;
      planeSunDotRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cache map viewport dimensions via ResizeObserver (zero layout reads during pan/zoom/playback!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      viewportSizeRef.current = {
        w: el.clientWidth || window.innerWidth || 1200,
        h: el.clientHeight || window.innerHeight || 800,
      };
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Track previous mode so toggling Satellite <-> Dark Mode NEVER resets camera, pitch, or playback!
  const prevRenderedModeRef = useRef<'3d' | '2d'>(mode);

  // Toggle between Satellite / FlightDeck Dark Vector Map and 3D / 2D seamlessly without remounting
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const use3D = mode === '3d' && !terrainUnavailable;
    const modeChanged = prevRenderedModeRef.current !== mode;
    prevRenderedModeRef.current = mode;

    if (!use3D && orbitRafRef.current !== null) {
      cancelAnimationFrame(orbitRafRef.current);
      orbitRafRef.current = null;
    }

    const darkVecLayers = [
      'dark-vec-landcover',
      'dark-vec-landuse',
      'dark-vec-park',
      'dark-vec-water',
      'dark-vec-water-outline',
      'dark-vec-waterway',
      'dark-vec-boundary',
      'dark-vec-roads-minor',
      'dark-vec-roads-major',
      'dark-vec-road-labels',
    ];

    try {
      if (map.getLayer('background')) {
        map.setPaintProperty('background', 'background-color', satelliteEnabled ? '#020306' : '#0E1117');
      }
      if (map.getLayer('satellite-base-layer')) {
        map.setLayoutProperty('satellite-base-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      if (map.getLayer('satellite-layer')) {
        map.setLayoutProperty('satellite-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      for (const darkId of darkVecLayers) {
        if (map.getLayer(darkId)) {
          map.setLayoutProperty(darkId, 'visibility', satelliteEnabled ? 'none' : 'visible');
        }
      }
      for (const vecLabelId of [
        'vector-ocean-labels',
        'vector-lake-labels',
        'vector-countries-labels',
        'vector-states-labels',
        'vector-cities-major-labels',
        'vector-cities-regional-labels',
        'vector-towns-labels',
        'vector-neighborhoods-labels',
        'vector-national-parks-labels',
        'vector-parks-labels',
        'vector-peaks-labels',
      ]) {
        if (map.getLayer(vecLabelId)) {
          map.setLayoutProperty(vecLabelId, 'visibility', 'visible');
        }
      }
      if (map.getLayer('night-terminator-layer')) {
        map.setLayoutProperty('night-terminator-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      for (const nightGlowId of [
        'nasa-night-lights-layer',
        'night-city-roads-glow',
        'night-minor-roads-glow',
        'night-city-streetlights',
      ]) {
        if (map.getLayer(nightGlowId)) {
          map.setLayoutProperty(nightGlowId, 'visibility', satelliteEnabled ? 'none' : 'visible');
        }
      }
      for (const legacyId of ['dark-basemap-layer', 'dark-labels-layer']) {
        if (map.getLayer(legacyId)) {
          map.setLayoutProperty(legacyId, 'visibility', 'none');
        }
      }

      if (use3D) {
        const z = map.getZoom();
        const cCenter = map.getCenter();
        const centerElevM = queryTerrainMeters(map, cCenter.lng, cCenter.lat);
        const activePoiObj =
          activeFlightRef.current && selectedPoiIdRef.current
            ? activeFlightRef.current.pois.find((p) => p.id === selectedPoiIdRef.current)
            : null;
        const isFlatUrbanCloseup =
          z >= 12.8 &&
          (activePoiObj?.category === 'Skyline' ||
            activePoiObj?.category === 'Monument' ||
            activePoiObj?.category === 'Waterway' ||
            centerElevM < 220);

        const targetProj = z >= 13.0 ? 'mercator' : 'globe';
        if (modeChanged || targetProj === 'mercator') {
          map.setProjection({ type: targetProj });
        }
        if ((z >= 3.8 || Boolean(windowViewSideRef.current)) && !isFlatUrbanCloseup) {
          const zoomExag = computeRealisticTerrainExaggeration(z, cCenter.lat, isSideBySide);
          map.setTerrain({ source: 'terrain-dem', exaggeration: zoomExag });
          terrainActiveRef.current = true;
          terrainExagRef.current = zoomExag;
        } else {
          map.setTerrain(null);
          terrainActiveRef.current = false;
          terrainExagRef.current = 0;
        }
        if (map.getLayer('city-3d-buildings')) {
          // Keep Satellite mode pure crisp aerial photography (no grey OSM boxes covering real roofs);
          // render solid architectural 3D skyscrapers globally in Dark 3D mode!
          map.setLayoutProperty('city-3d-buildings', 'visibility', satelliteEnabled ? 'none' : 'visible');
          if (!satelliteEnabled) {
            map.setPaintProperty('city-3d-buildings', 'fill-extrusion-color', [
              'interpolate',
              ['linear'],
              ['coalesce', ['get', 'render_height'], 18],
              0, '#14171F',
              45, '#1E2430',
              120, '#2C3648',
              240, '#44536B',
            ]);
            map.setPaintProperty('city-3d-buildings', 'fill-extrusion-opacity', 1);
          }
        }
        if (map.getLayer('terrain-hillshade')) {
          map.setLayoutProperty('terrain-hillshade', 'visibility', isFlatUrbanCloseup ? 'none' : 'visible');
          map.setPaintProperty('terrain-hillshade', 'hillshade-exaggeration', [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5, satelliteEnabled ? 0.28 : 0.42,
            6.5, satelliteEnabled ? 0.55 : 0.68,
            11.5, satelliteEnabled ? 0.62 : 0.72,
            14, satelliteEnabled ? 0.34 : 0.44,
          ]);
          map.setPaintProperty(
            'terrain-hillshade',
            'hillshade-shadow-color',
            satelliteEnabled ? 'rgba(2, 6, 18, 0.62)' : 'rgba(2, 5, 14, 0.78)'
          );
          map.setPaintProperty(
            'terrain-hillshade',
            'hillshade-highlight-color',
            satelliteEnabled ? 'rgba(255, 252, 238, 0.34)' : 'rgba(148, 197, 255, 0.28)'
          );
          map.setPaintProperty(
            'terrain-hillshade',
            'hillshade-accent-color',
            satelliteEnabled ? 'rgba(15, 23, 42, 0.34)' : 'rgba(15, 23, 42, 0.32)'
          );
        }
        if (modeChanged) {
          isProgrammaticMoveRef.current = true;
          map.easeTo({
            pitch: activeFlightRef.current ? Math.max(map.getPitch(), 52) : 22,
            bearing: map.getBearing(),
            duration: 460,
            essential: true,
          });
        }
      } else {
        // CRITICAL: Disable terrain & 3D layers BEFORE switching projection to mercator so 2D Map NEVER freezes!
        map.stop();
        map.setTerrain(null);
        terrainActiveRef.current = false;
        if (map.getLayer('city-3d-buildings')) {
          map.setLayoutProperty('city-3d-buildings', 'visibility', 'none');
        }
        if (map.getLayer('terrain-hillshade')) {
          // Keep subtle Apple/Google Maps topographic relief shading in 2D mode too!
          map.setLayoutProperty('terrain-hillshade', 'visibility', 'visible');
          map.setPaintProperty('terrain-hillshade', 'hillshade-exaggeration', [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5, satelliteEnabled ? 0.22 : 0.38,
            7, satelliteEnabled ? 0.42 : 0.56,
            12, satelliteEnabled ? 0.45 : 0.58,
          ]);
        }
        map.setProjection({ type: 'mercator' });
        if (modeChanged) {
          isProgrammaticMoveRef.current = true;
          map.jumpTo({
            pitch: 0,
            bearing: 0,
          });
        }
        map.triggerRepaint();
        redrawSvgRoutes();
      }
    } catch {
      // ignore style transition glitches
    }
  }, [mode, satelliteEnabled, mapReady, terrainUnavailable, isSideBySide, redrawSvgRoutes]);

  // Redraw SVG routes & update soft translucent flight corridor polygon whenever route changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    redrawSvgRoutes();

    const corridorSrc = map.getSource('route-corridor') as GeoJSONSource | undefined;
    if (corridorSrc) {
      if (!activeFlight) {
        corridorSrc.setData(EMPTY_FC);
      } else {
        const useRealCorridor =
          Boolean(routeCorridor && routeCorridor.sampleCount >= 5 && routeCorridor.centerline.length >= 6);
        const spine = useRealCorridor
          ? routeCorridor!.centerline
          : tracksById[activeFlight.id] ?? [];
        const widths = useRealCorridor ? routeCorridor!.halfWidthNm : undefined;
        const unwrapRef = mode === '2d' && spine.length > 0 ? spine[0][0] : undefined;
        const poly = buildCorridorBandPolygon(spine, widths, unwrapRef);
        corridorSrc.setData(
          poly ? { type: 'FeatureCollection', features: [poly] } : EMPTY_FC
        );
      }
    }
  }, [mapReady, styleRevision, flights, activeFlight, tracksById, routeCorridor, mode, redrawSvgRoutes]);

  // Update directional plane marker + throttled day/night terminator on scrubber ticks
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!activeFlight) {
      planeWrapperRef.current?.remove();
      planeWrapperRef.current = null;
      planeSunDotRef.current = null;
      redrawSvgRoutes();
      return;
    }

    const allCoords = tracksById[activeFlight.id] ?? [];
    if (allCoords.length < 2) return;

    const callsign = getMapCallsign(activeFlight);
    const liveAlt = estimateFlightAltitude(activeFlight, flightProgressPct);
    const estKt =
      liveAlt.phase === 'Cruise'
        ? Math.round((activeFlight.cruiseSpeedMph || 520) * 0.869)
        : liveAlt.phase === 'Climb'
        ? 295
        : 215;
    const labelText =
      planeLabelMode === 'callsign'
        ? callsign
        : planeLabelMode === 'altitude'
        ? liveAlt.formattedFt
        : planeLabelMode === 'full'
        ? `${callsign} · ${liveAlt.formattedFt} · ${estKt} kt`
        : '';
    const brandMeta = getAirlineBrandMeta(activeFlight.airlineCode, activeFlight.brandColor);

    // Sync Day/Night globe shadow only when paused or scrubbing — never re-triangulate GeoJSON on the WebGL worker mid-flight!
    if (!isSimulatingRef.current && Math.abs(flightProgressPct - lastNightPctRef.current) >= 2) {
      lastNightPctRef.current = flightProgressPct;
      const nightSrc = map.getSource('night-terminator') as GeoJSONSource | undefined;
      if (nightSrc) {
        const ts = getCrossingTimestampMs(activeFlight, flightProgressPct);
        nightSrc.setData(buildNightTerminatorGeoJSON(new Date(ts)));
      }
    }

    const isSantaFlight = activeFlight.origin.iata === 'NP';
    // Aviation Altitude Phase Color: Warm Amber Taxi/Ground -> Emerald Green Low-Alt Scenic Climb/Descent -> Sky Blue Cruise
    const activePhaseColor =
      liveAlt.altitudeFt <= 500 || flightProgressPct <= 1.5 || flightProgressPct >= 98.5
        ? '#FBBF24'
        : liveAlt.altitudeFt < 18000 || flightProgressPct < 20 || flightProgressPct > 80
        ? '#30D158'
        : '#38BDF8';
    if (
      planeWrapperRef.current &&
      planeWrapperRef.current.dataset.isSanta !== (isSantaFlight ? '1' : '0')
    ) {
      planeWrapperRef.current.remove();
      planeWrapperRef.current = null;
      planeSvgRef.current = null;
    }

    if (!planeWrapperRef.current && planeOverlayRef.current) {
      const wrapper = document.createElement('button');
      wrapper.type = 'button';
      wrapper.dataset.isSanta = isSantaFlight ? '1' : '0';
      wrapper.setAttribute('aria-label', isSantaFlight ? "Santa's Sleigh tracker" : 'Toggle aircraft info label');
      wrapper.title = isSantaFlight
        ? "Santa's Sleigh — tap to toggle label"
        : 'Tap plane to toggle label (Off · Callsign · Altitude · Full)';
      wrapper.className =
        'pointer-events-auto absolute top-0 left-0 w-9 h-9 flex items-center justify-center cursor-pointer select-none will-change-transform';
      wrapper.style.zIndex = '15';

      // Optional tethered dark-glass label positioned cleanly ABOVE the centered plane/sleigh icon
      const pill = document.createElement('div');
      pill.className =
        'hidden absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-[#111318]/92 border border-white/20 text-white shadow-[0_6px_18px_rgba(0,0,0,0.75)] items-center gap-1.5 whitespace-nowrap backdrop-blur-md';
      const dot = document.createElement('span');
      dot.className = 'w-2 h-2 rounded-full shrink-0';
      const label = document.createElement('span');
      label.className = 'text-[10.5px] font-bold font-mono-tabular tracking-tight text-white';

      pill.appendChild(dot);
      pill.appendChild(label);

      const stem = document.createElement('div');
      stem.className = 'hidden absolute bottom-full left-1/2 -translate-x-1/2 w-px h-2 bg-white/70';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 28 28');
      svg.setAttribute(
        'class',
        isSantaFlight
          ? 'w-9 h-9 block drop-shadow-[0_3px_12px_rgba(239,68,68,0.75)]'
          : 'w-8 h-8 block drop-shadow-[0_3px_10px_rgba(0,0,0,0.85)]'
      );

      if (isSantaFlight) {
        // Festive top-down Santa's Sleigh + Gold Runners + Reindeer & Glowing Red Rudolph Nose (points UP = heading 0°)
        const reins = document.createElementNS(svgNS, 'path');
        reins.setAttribute('d', 'M14 5.5 L11.5 14 M14 5.5 L16.5 14');
        reins.setAttribute('stroke', '#FACC15');
        reins.setAttribute('stroke-width', '1.1');
        reins.setAttribute('fill', 'none');
        svg.appendChild(reins);

        const reindeer = document.createElementNS(svgNS, 'ellipse');
        reindeer.setAttribute('cx', '14');
        reindeer.setAttribute('cy', '7.2');
        reindeer.setAttribute('rx', '2.1');
        reindeer.setAttribute('ry', '3.3');
        reindeer.setAttribute('fill', '#B45309');
        reindeer.setAttribute('stroke', '#FEF3C7');
        reindeer.setAttribute('stroke-width', '0.6');
        svg.appendChild(reindeer);

        const nose = document.createElementNS(svgNS, 'circle');
        nose.setAttribute('cx', '14');
        nose.setAttribute('cy', '3.2');
        nose.setAttribute('r', '1.6');
        nose.setAttribute('fill', '#EF4444');
        svg.appendChild(nose);

        const runners = document.createElementNS(svgNS, 'path');
        runners.setAttribute('d', 'M9 13.5 L9 24.5 M19 13.5 L19 24.5');
        runners.setAttribute('stroke', '#FACC15');
        runners.setAttribute('stroke-width', '1.8');
        runners.setAttribute('stroke-linecap', 'round');
        svg.appendChild(runners);

        const sleigh = document.createElementNS(svgNS, 'rect');
        sleigh.setAttribute('x', '10');
        sleigh.setAttribute('y', '14');
        sleigh.setAttribute('width', '8');
        sleigh.setAttribute('height', '10');
        sleigh.setAttribute('rx', '3');
        sleigh.setAttribute('fill', '#DC2626');
        sleigh.setAttribute('stroke', '#FFFFFF');
        sleigh.setAttribute('stroke-width', '1');
        svg.appendChild(sleigh);

        const hat = document.createElementNS(svgNS, 'circle');
        hat.setAttribute('cx', '14');
        hat.setAttribute('cy', '18.5');
        hat.setAttribute('r', '2.4');
        hat.setAttribute('fill', '#FFFFFF');
        svg.appendChild(hat);
      } else {
        const crossingTs = getCrossingTimestampMs(activeFlight, flightProgressPct);
        const [pLon, pLat] = getPlanePosition(allCoords, flightProgressPct).pos;
        const isNightNow = computeSunElevationDeg(pLat, pLon, crossingTs) < -1;
        const built = buildCrispAircraftSvg({
          sizeClass: 'w-8 h-8 block drop-shadow-[0_3px_10px_rgba(0,0,0,0.85)]',
          bodyFill: '#FFFFFF',
          accentFill: brandMeta.bg,
          isNight: isNightNow,
          showBeacon: true,
          strobeDelaySec: 0,
        });
        // Replace outer svg children with crisp sculpted airliner + day/night wingtip flicker
        while (built.svg.firstChild) {
          svg.appendChild(built.svg.firstChild);
        }
        svg.setAttribute('viewBox', '0 0 32 32');
        planePortNavRef.current = built.portNav;
        planeStarboardNavRef.current = built.starboardNav;
        planeBeaconDotRef.current = built.beaconDot;
      }

      const sunDot = document.createElementNS(svgNS, 'circle');
      sunDot.setAttribute('r', '1.8');
      sunDot.setAttribute('fill', '#FACC15');
      sunDot.setAttribute('opacity', '0');
      svg.appendChild(sunDot);
      planeSunDotRef.current = sunDot;

      wrapper.appendChild(pill);
      wrapper.appendChild(stem);
      wrapper.appendChild(svg);

      wrapper.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
      });
      wrapper.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setPlaneLabelMode((prev) =>
          prev === 'none'
            ? 'callsign'
            : prev === 'callsign'
            ? 'altitude'
            : prev === 'altitude'
            ? 'full'
            : 'none'
        );
      });

      planeSvgRef.current = svg;
      planeDotRef.current = dot;
      planeCallsignRef.current = label;
      planeLabelPillRef.current = pill;
      planeLabelStemRef.current = stem;

      planeOverlayRef.current.appendChild(wrapper);
      planeWrapperRef.current = wrapper;
    }

    if (planeSvgRef.current && !isSantaFlight && lastPhaseColorRef.current !== activePhaseColor) {
      lastPhaseColorRef.current = activePhaseColor;
      planeSvgRef.current.style.filter = `drop-shadow(0 0 8px ${activePhaseColor}CC) drop-shadow(0 2px 6px rgba(0,0,0,0.9))`;
    }

    if (planeSvgRef.current) {
      planeSvgRef.current.style.opacity = '1';
    }
    if (planeSunDotRef.current) {
      planeSunDotRef.current.setAttribute('opacity', '0');
    }
    if (planeDotRef.current) {
      planeDotRef.current.style.backgroundColor = brandMeta.bg;
    }
    if (!isSantaFlight && (planePortNavRef.current || planeStarboardNavRef.current)) {
      const crossingTs = getCrossingTimestampMs(activeFlight, flightProgressPct);
      const [pLon, pLat] = getPlanePosition(allCoords, flightProgressPct).pos;
      const isNightNow = computeSunElevationDeg(pLat, pLon, crossingTs) < -1;
      if (planePortNavRef.current) {
        planePortNavRef.current.style.opacity = isNightNow ? '0.96' : '0';
      }
      if (planeStarboardNavRef.current) {
        planeStarboardNavRef.current.style.opacity = isNightNow ? '0.96' : '0';
      }
      if (planeBeaconDotRef.current) {
        planeBeaconDotRef.current.setAttribute('class', isNightNow ? 'ws-beacon-pulse' : '');
        planeBeaconDotRef.current.style.opacity = isNightNow ? '' : '0';
      }
    }
    if (planeLabelPillRef.current && planeLabelStemRef.current) {
      const showLabel = planeLabelMode !== 'none';
      planeLabelPillRef.current.style.display = showLabel ? 'flex' : 'none';
      planeLabelStemRef.current.style.display = showLabel ? 'block' : 'none';
    }
    if (planeCallsignRef.current && planeCallsignRef.current.textContent !== labelText) {
      planeCallsignRef.current.textContent = labelText;
    }
    // During active playback, flightPlaybackStore already drives redrawSvgRoutes at 60/120fps — skip redundant 4Hz redraws
    if (!isSimulatingRef.current) {
      redrawSvgRoutes();
    }
  }, [mapReady, styleRevision, activeFlight, tracksById, flightProgressPct, planeLabelMode, windowViewSide, redrawSvgRoutes]);

  // Manage Origin / Destination Airport Code Pills (screen-locked directly to exact SVG route endpoints)
  useEffect(() => {
    const map = mapRef.current;
    const overlay = airportOverlayRef.current;
    airportDomItemsRef.current = [];
    if (overlay) {
      overlay.innerHTML = '';
    }
    if (!map || !mapReady || !overlay) return;

    const airportsToRender: Array<{
      apt: AirportInfo;
      fallbackFlight?: FlightRecord;
      isPrimary: boolean;
    }> = [];
    const seenIata = new Set<string>();

    if (!activeFlight) {
      for (const f of flights) {
        for (const apt of [f.origin, f.destination]) {
          if (seenIata.has(apt.iata)) continue;
          seenIata.add(apt.iata);
          airportsToRender.push({ apt, fallbackFlight: f, isPrimary: true });
        }
      }
      // Also always keep global major airports clickable on the map (visible when zoomed in or if 0 flights logged)
      const showCatalogAtAllZooms = flights.length === 0;
      for (const apt of AIRPORTS) {
        if (seenIata.has(apt.iata)) continue;
        seenIata.add(apt.iata);
        airportsToRender.push({ apt, isPrimary: showCatalogAtAllZooms });
      }
    } else {
      seenIata.add(activeFlight.origin.iata);
      airportsToRender.push({ apt: activeFlight.origin, isPrimary: true });
      if (!seenIata.has(activeFlight.destination.iata)) {
        seenIata.add(activeFlight.destination.iata);
        airportsToRender.push({ apt: activeFlight.destination, isPrimary: true });
      }
      // Keep surrounding regional airports clickable as white code pills when exploring the map
      for (const apt of AIRPORTS) {
        if (seenIata.has(apt.iata)) continue;
        seenIata.add(apt.iata);
        airportsToRender.push({ apt, isPrimary: false });
      }
    }

    const items: Array<{ apt: AirportInfo; el: HTMLButtonElement; isPrimary: boolean }> = [];
    for (const { apt, fallbackFlight, isPrimary } of airportsToRender) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', `Inspect ${apt.iata} (${formatFullAirportName(apt.name)})`);
      // Generous invisible touch padding around the centered white pill; NO transition on transform!
      btn.className =
        'group absolute top-0 left-0 pointer-events-auto p-2 cursor-pointer select-none touch-manipulation focus:outline-none';
      btn.style.willChange = 'transform';

      const pill = document.createElement('span');
      pill.className = isPrimary
        ? 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-black text-[10.5px] font-bold tracking-tight shadow-[0_3px_12px_rgba(0,0,0,0.72)] ring-1 ring-black/20 transition-transform duration-150 group-hover:scale-110 group-active:scale-95 whitespace-nowrap leading-tight'
        : 'inline-flex items-center px-1.5 py-0.5 rounded-full bg-[#0B0F17]/75 hover:bg-white text-white/70 hover:text-black border border-white/20 text-[9px] font-semibold tracking-tight shadow-[0_2px_8px_rgba(0,0,0,0.6)] transition-all duration-150 group-hover:scale-110 group-active:scale-95 whitespace-nowrap leading-tight';
      pill.textContent = isPrimary ? `✈ ${apt.iata}` : apt.iata;

      // Desktop hover official full airport name tooltip (unabbreviated)
      const tip = document.createElement('span');
      tip.textContent = formatFullAirportName(apt.name);
      tip.className =
        'hidden sm:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-[calc(100%-2px)] left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#0B0F17]/95 border border-white/20 text-white text-[10px] font-semibold whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.85)]';

      btn.appendChild(pill);
      btn.appendChild(tip);

      btn.addEventListener('mouseenter', () => {
        btn.style.zIndex = '28';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.zIndex = '';
      });
      btn.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (onSelectAirportRef.current) {
          onUserPanRef.current();
          onSelectAirportRef.current(apt);
          isProgrammaticMoveRef.current = true;
          map.flyTo({
            center: [apt.lon, apt.lat],
            zoom: 13.4,
            pitch: modeRef.current === '3d' ? 50 : 0,
            duration: 820,
            essential: true,
          });
        } else if (fallbackFlight) {
          onSelectFlightRef.current(fallbackFlight);
        }
      });

      overlay.appendChild(btn);
      items.push({ apt, el: btn, isPrimary });
    }

    airportDomItemsRef.current = items;
    redrawSvgRoutes();

    return () => {
      airportDomItemsRef.current = [];
      if (overlay) {
        overlay.innerHTML = '';
      }
    };
  }, [mapReady, activeFlight, flights, redrawSvgRoutes]);

  // Build POI DOM markers once per activeFlight (fast scrubber performance)
  useEffect(() => {
    const map = mapRef.current;
    for (const entry of poiMarkersRef.current.values()) {
      entry.marker.remove();
    }
    poiMarkersRef.current.clear();
    if (!map || !mapReady || !activeFlight) return;

    for (const poi of activeFlight.pois) {
      // Compact 28px pin hit container; label is positioned absolutely above so hidden labels NEVER block clicks!
      const container = document.createElement('div');
      container.className =
        'group relative w-7 h-7 flex items-center justify-center cursor-pointer select-none touch-manipulation transition-opacity duration-150';

      const label = document.createElement('div');
      label.textContent = simplifyLandmarkName(poi.name);

      const pin = document.createElement('div');
      pin.className = 'rounded-full border border-black shadow-md transition-transform duration-150 group-hover:scale-125';

      container.appendChild(label);
      container.appendChild(pin);

      container.addEventListener('mouseenter', () => {
        container.style.zIndex = '26';
      });
      container.addEventListener('mouseleave', () => {
        container.style.zIndex = container.dataset.baseZ || '5';
      });
      container.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
      });
      container.addEventListener('click', (ev) => {
        ev.stopPropagation();
        // Reset lastFocusedPoiRef so re-clicking the same pin smoothly re-centers in 3D
        lastFocusedPoiRef.current = null;
        onSelectPoiRef.current(poi);
      });

      const marker = new Marker({
        element: container,
        anchor: 'center',
      })
        .setLngLat([poi.lon, poi.lat])
        .addTo(map);

      poiMarkersRef.current.set(poi.id, { poi, marker, container, label, pin });
    }
  }, [mapReady, activeFlight]);

  const nearbyPoiKey = useMemo(() => {
    if (!activeFlight) return '';
    const rangePct = windowViewSide ? 14 : 9;
    return activeFlight.pois
      .filter((p) => Math.abs(p.progressPct - flightProgressPct) <= rangePct)
      .map((p) => p.id)
      .join(',');
  }, [activeFlight, flightProgressPct, windowViewSide]);

  // Update POI pin visual states in-place when selection, scrubber proximity, or visibility changes
  useEffect(() => {
    if (!activeFlight) return;
    const nearbySet = new Set(nearbyPoiKey ? nearbyPoiKey.split(',') : []);
    const activeLookSide: 'LEFT' | 'RIGHT' | null =
      windowViewSide === 'LEFT' || windowViewSide === 'RIGHT'
        ? windowViewSide
        : activeFlight.seat?.confirmedBeforeTakeoff
        ? activeFlight.seat.side
        : null;

    for (const [id, rec] of poiMarkersRef.current.entries()) {
      const { poi, marker, container, label, pin } = rec;
      const isSelected = id === selectedPoiId;
      const isNearby = nearbySet.has(id);
      const isUsersSide = !activeLookSide || poi.side === 'BOTH' || poi.side === activeLookSide;
      const distMi = poi.distanceNm > 0 ? Math.max(1, Math.round(poi.distanceNm * 1.15078)) : 0;
      // In 3D Window View, render crisp distance-badged POI callout pills directly on the 3D terrain!
      const baseName = simplifyLandmarkName(poi.name);
      label.textContent =
        windowViewSide && (isSelected || isNearby) && distMi > 0
          ? `${baseName} · ${distMi} mi`
          : baseName;
      const poiVis = poiVisibilityById?.[id];
      const isDimmed = Boolean(poiVis?.isDimmed);
      const isHighlightedNight = Boolean(poiVis?.isHighlightedNight);
      const hiddenOppositeWindow =
        (windowViewSide === 'LEFT' || windowViewSide === 'RIGHT') &&
        !isUsersSide &&
        !isSelected;

      const dotBg =
        poi.side === 'LEFT'
          ? '#38BDF8'
          : poi.side === 'RIGHT'
          ? '#FF9F0A'
          : '#34D399';

      container.style.opacity = hiddenOppositeWindow
        ? '0.12'
        : isSelected
        ? '1'
        : isNearby && isUsersSide
        ? '1'
        : isDimmed
        ? '0.32'
        : isUsersSide
        ? '0.96'
        : '0.35';
      const baseZ = isSelected
        ? '20'
        : isNearby && isUsersSide
        ? '14'
        : isHighlightedNight
        ? '9'
        : '5';
      container.dataset.baseZ = baseZ;
      container.style.zIndex = baseZ;

      const showLabel =
        !hiddenOppositeWindow &&
        (isSelected || (isNearby && isUsersSide) || (Boolean(windowViewSide) && isUsersSide) || isZoomedForLabels);
      label.dataset.wantLabel = showLabel ? '1' : '0';
      label.className = `absolute bottom-[calc(100%-2px)] left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shadow-md transition-opacity duration-150 ${
        showLabel ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none sm:group-hover:opacity-100'
      } ${
        isSelected
          ? 'bg-white text-black'
          : isNearby
          ? 'bg-[#0B0F17]/95 text-white border border-white/45'
          : isHighlightedNight
          ? 'bg-[#18181C]/95 text-white border border-white/45'
          : 'bg-[#18181C]/88 text-white border border-white/15'
      }`;

      const size = isSelected ? 13 : isNearby ? 11.5 : 9;
      pin.style.width = `${size}px`;
      pin.style.height = `${size}px`;
      pin.style.backgroundColor = dotBg;
      pin.style.boxShadow = isSelected
        ? `0 0 0 6px ${dotBg}55`
        : isNearby
        ? `0 0 0 5px ${dotBg}44`
        : isHighlightedNight
        ? '0 0 0 4px rgba(255, 255, 255, 0.28)'
        : 'none';
      marker.setOffset([0, 0]);
    }
    redrawSvgRoutes();
  }, [activeFlight, selectedPoiId, nearbyPoiKey, poiVisibilityById, isZoomedForLabels, windowViewSide, redrawSvgRoutes]);

  // Fit route on initial load or when switching active flight.
  // For Home / My Flights overview (activeFlight === null), frame a clean mid-latitude globe view
  // so transpacific + transatlantic routes NEVER tilt the globe over the 85°N polar cap!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const currentId = activeFlight?.id ?? '__all__';
    if (lastFittedFlightIdRef.current !== currentId) {
      lastFittedFlightIdRef.current = currentId;
      if (
        !followPlane &&
        handledFitNonceRef.current === fitRouteNonce &&
        handledFocusNonceRef.current === focusPlaneNonce
      ) {
        if (!activeFlight) {
          // Default globe view: user's location if geolocation is enabled, otherwise Canada, USA & Caribbean
          const defaultCenter: [number, number] = userGeoCenterRef.current ?? [-88, 36];
          const defaultZoom = userGeoCenterRef.current
            ? isSideBySide
              ? 2.8
              : 2.1
            : isSideBySide
            ? 2.3
            : 1.65;
          isProgrammaticMoveRef.current = true;
          map.easeTo({
            center: defaultCenter,
            zoom: defaultZoom,
            pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 12 : 0,
            bearing: 0,
            duration: 680,
            essential: true,
          });
          return;
        }
        const bounds = computeBoundsForFlight(activeFlight);
        if (bounds) {
          isProgrammaticMoveRef.current = true;
          map.fitBounds(bounds, {
            padding: getResponsivePadding(),
            pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 40 : 0,
            bearing: 0,
            duration: 650,
            maxZoom: 12,
          });
        }
      }
    }
  }, [
    mapReady,
    activeFlight,
    followPlane,
    fitRouteNonce,
    focusPlaneNonce,
    computeBoundsForFlight,
    getResponsivePadding,
    isSideBySide,
  ]);

  // Explicit "Center on Route" button action
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fitRouteNonce === 0) return;
    if (handledFitNonceRef.current === fitRouteNonce) return;
    handledFitNonceRef.current = fitRouteNonce;

    const bounds = computeBoundsForFlight(activeFlight);
    if (bounds) {
      isProgrammaticMoveRef.current = true;
      map.fitBounds(bounds, {
        padding: getResponsivePadding(),
        pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 42 : 0,
        bearing: 0,
        duration: 700,
        maxZoom: 12.5,
      });
    }
  }, [mapReady, fitRouteNonce, activeFlight, computeBoundsForFlight, getResponsivePadding]);

  // Explicit "Follow Plane / Zoom on Flight" button action
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeFlight || focusPlaneNonce === 0) return;
    if (handledFocusNonceRef.current === focusPlaneNonce) return;
    handledFocusNonceRef.current = focusPlaneNonce;

    // Immediately cancel any landmark orbit animation so camera snaps cleanly onto the plane!
    if (orbitRafRef.current !== null) {
      cancelAnimationFrame(orbitRafRef.current);
      orbitRafRef.current = null;
    }

    const curLive =
      liveTrackRef.current &&
      liveTrackRef.current.flightId === activeFlight.id &&
      (liveTrackRef.current.syncKind === 'gps-live' || liveTrackRef.current.syncKind === 'adsb-live')
        ? liveTrackRef.current
        : null;
    const coords = tracksById[activeFlight.id] ?? [];
    let targetPos: [number, number] | null = null;
    let targetBearing = map.getBearing();
    if (curLive && curLive.currentLat !== null && curLive.currentLon !== null) {
      targetPos = [curLive.currentLon, curLive.currentLat];
      if (coords.length >= 2) {
        const { pos, nextPos } = getPlanePosition(coords, curLive.progressPct);
        targetBearing = computeBearingDeg(pos, nextPos);
      }
    } else if (coords.length >= 2) {
      const { pos, nextPos } = getPlanePosition(coords, progressRef.current);
      targetPos = pos;
      targetBearing = computeBearingDeg(pos, nextPos);
    }
    if (!targetPos) return;

    const use3D = modeRef.current === '3d' && !terrainUnavailableRef.current;
    if (use3D && !terrainActiveRef.current) {
      try {
        const focusExag = computeRealisticTerrainExaggeration(10.6, targetPos[1], isSideBySide);
        map.setTerrain({ source: 'terrain-dem', exaggeration: focusExag });
        terrainActiveRef.current = true;
        terrainExagRef.current = focusExag;
      } catch {
        // ignore
      }
    }

    isProgrammaticMoveRef.current = true;
    map.stop();
    map.flyTo({
      center: targetPos,
      zoom: 10.6,
      bearing: use3D ? targetBearing : 0,
      pitch: use3D ? 56 : 0,
      duration: 720,
      essential: true,
    });
  }, [mapReady, activeFlight, tracksById, focusPlaneNonce, isSideBySide]);

  // Focus camera smoothly in full 3D when a POI is clicked + 36° Cinematic 3D Landmark Orbit!
  const activeFlightId = activeFlight?.id ?? null;
  useEffect(() => {
    const map = mapRef.current;
    const curFlight = activeFlightRef.current;
    if (orbitRafRef.current !== null) {
      cancelAnimationFrame(orbitRafRef.current);
      orbitRafRef.current = null;
    }
    if (!map || !mapReady || !curFlight) {
      lastFocusedPoiRef.current = selectedPoiId;
      return;
    }
    if (!selectedPoiId) {
      lastFocusedPoiRef.current = null;
      if (modeRef.current === '3d' && !terrainUnavailableRef.current) {
        try {
          const z = map.getZoom();
          map.setProjection({ type: z >= 13.0 ? 'mercator' : 'globe' });
          if (map.getLayer('city-3d-buildings')) {
            map.setLayoutProperty(
              'city-3d-buildings',
              'visibility',
              satelliteRef.current ? 'none' : 'visible'
            );
          }
          if (!terrainActiveRef.current && z < 12.8) {
            const exag = computeRealisticTerrainExaggeration(
              z,
              map.getCenter().lat,
              isSideBySide
            );
            map.setTerrain({ source: 'terrain-dem', exaggeration: exag });
            terrainActiveRef.current = true;
            terrainExagRef.current = exag;
          }
        } catch {
          // ignore
        }
      }
      return;
    }
    // During active Start/Play simulation, stay in Chase unless Auto-Tour is actively panning to this landmark!
    // Check this BEFORE recording lastFocusedPoiRef so transitioning isAutoPoiPan false -> true NEVER gets skipped!
    if (isSimulatingRef.current && !isAutoPoiPanRef.current) {
      return;
    }

    const focusKey = `${selectedPoiId}:${isAutoPoiPanRef.current ? 'auto' : 'manual'}`;
    if (lastFocusedPoiRef.current === focusKey) {
      return;
    }
    lastFocusedPoiRef.current = focusKey;

    const use3D = modeRef.current === '3d' && !terrainUnavailableRef.current;

    if (selectedPoiId === '__origin__' || selectedPoiId === '__dest__') {
      // When 3D Follow Camera (Auto/Chase/Left/Right) is actively flying, let it drive smoothly without tug-of-war!
      if (Boolean(windowViewSideRef.current)) {
        return;
      }
      const apt = selectedPoiId === '__origin__' ? curFlight.origin : curFlight.destination;
      if (use3D) {
        try {
          map.setProjection({ type: 'mercator' });
          // Flatten 30m urban DSM on airport close-ups so runways/terminals stay razor-flat
          map.setTerrain(null);
          terrainActiveRef.current = false;
          terrainExagRef.current = 0;
          if (map.getLayer('city-3d-buildings')) {
            map.setLayoutProperty(
              'city-3d-buildings',
              'visibility',
              satelliteRef.current ? 'none' : 'visible'
            );
          }
          if (map.getLayer('terrain-hillshade')) {
            map.setLayoutProperty('terrain-hillshade', 'visibility', 'none');
          }
        } catch {
          // ignore
        }
      }
      isProgrammaticMoveRef.current = true;
      map.stop();
      map.flyTo({
        center: [apt.lon, apt.lat],
        zoom: 13.8,
        pitch: use3D ? (satelliteRef.current ? 46 : 58) : 0,
        duration: 820,
        essential: true,
      });
      return;
    }
    const poi = curFlight.pois.find((p) => p.id === selectedPoiId);
    if (!poi) return;

    // Global 3D landmark framing:
    // - On Satellite urban skylines & waterfront monuments, flatten 30m DSM terrain and hide grey OSM boxes
    //   so real Esri aerial imagery stays razor-sharp (zero melted roofs, zero untextured grey polygons) at a
    //   natural airplane-window pitch (44°–48°).
    // - In Dark 3D mode, render full solid architectural OSM 3D skyscrapers at z14.3.
    // - Keep full realistic 3D AWS DEM terrain ON globally for all Mountains, Volcanoes, Glaciers, Canyons & Coastlines!
    const isSkyline3D = poi.category === 'Skyline';
    const isMonument3D = poi.category === 'Monument';
    const isUrban3D = isSkyline3D || isMonument3D || poi.category === 'Waterway';
    const isCoastal3D = poi.category === 'Coastline' || poi.category === 'Island';

    if (use3D) {
      try {
        map.setProjection({ type: isUrban3D ? 'mercator' : 'globe' });
        if (isUrban3D) {
          map.setTerrain(null);
          terrainActiveRef.current = false;
          terrainExagRef.current = 0;
        } else {
          const approxZoom = isCoastal3D ? 12.4 : 11.1;
          const poiExag = computeRealisticTerrainExaggeration(approxZoom, poi.lat, isSideBySide);
          map.setTerrain({
            source: 'terrain-dem',
            exaggeration: poiExag,
          });
          terrainActiveRef.current = true;
          terrainExagRef.current = poiExag;
        }
        if (map.getLayer('city-3d-buildings')) {
          map.setLayoutProperty(
            'city-3d-buildings',
            'visibility',
            satelliteRef.current ? 'none' : 'visible'
          );
        }
        if (map.getLayer('terrain-hillshade')) {
          map.setLayoutProperty('terrain-hillshade', 'visibility', isUrban3D ? 'none' : 'visible');
        }
      } catch {
        // ignore if style mid-load
      }
    }

    const activeCoords = tracksByIdRef.current[curFlight.id] ?? [];
    let targetCenter: [number, number] = [poi.lon, poi.lat];
    let targetBearing = map.getBearing();
    // Only clamp zoom on remote uninhabited high-Arctic/Antarctic ice sheets & Aurora (> 72°),
    // NOT Norway/Lofoten (67-69°N), Iceland (64°N), or Alaska (64°N) which have crisp Sentinel-2 & Esri 3D imagery!
    const isRemotePolar =
      Math.abs(poi.lat) >= 72 ||
      poi.category === 'Aurora' ||
      (Math.abs(poi.lat) >= 60 && /hudson bay|baffin|polar ice|greenland ice|nunavut/i.test(poi.name));
    const isMountainView =
      poi.category === 'Mountain' || poi.category === 'Volcano' || poi.category === 'Glacier' || poi.category === 'Canyon';
    const targetZoom = isRemotePolar
      ? 8.4
      : isSkyline3D
      ? satelliteRef.current
        ? 13.8
        : 14.5
      : isUrban3D
      ? satelliteRef.current
        ? 14.1
        : 14.4
      : isCoastal3D
      ? 13.3
      : isMountainView
      ? 12.4
      : 13.0;
    const targetPitch = use3D
      ? isRemotePolar
        ? 46
        : isUrban3D
        ? satelliteRef.current
          ? 45
          : 62
        : isMountainView
        ? 60
        : 58
      : 0;

    if (activeCoords.length >= 2) {
      const anchorPct =
        Math.abs(progressRef.current - poi.progressPct) <= 6
          ? progressRef.current
          : Math.max(0, Math.min(100, poi.progressPct - 1.2));
      const { pos: planePos } = getPlanePosition(activeCoords, anchorPct);
      const dLatNm = (poi.lat - planePos[1]) * 60;
      const dLonNm =
        shortestAngleDiff(planePos[0], poi.lon) *
        60 *
        Math.cos(((poi.lat + planePos[1]) * 0.5 * Math.PI) / 180);
      const distNm = Math.hypot(dLatNm, dLonNm);

      if (distNm >= 0.4) {
        const lookBearing = computeBearingDeg(planePos, [poi.lon, poi.lat]);
        const sideOffsetDeg = poi.side === 'LEFT' ? -16 : poi.side === 'RIGHT' ? 16 : -12;
        targetBearing = (lookBearing + sideOffsetDeg + 360) % 360;

        // Lock tightly on the 3D landmark so towers & terrain relief fill the frame dramatically
        const poiWeight = distNm <= 6 ? 0.94 : 1.0;
        const midLon = planePos[0] + shortestAngleDiff(planePos[0], poi.lon) * poiWeight;
        const midLat = planePos[1] + (poi.lat - planePos[1]) * poiWeight;
        targetCenter = [midLon, midLat];
      }
    }

    userCancelledOrbitRef.current = false;
    isProgrammaticMoveRef.current = true;
    map.stop();

    let cancelled = false;
    const startOrbit = () => {
      if (cancelled || userCancelledOrbitRef.current || lastFocusedPoiRef.current !== focusKey || !use3D) {
        isProgrammaticMoveRef.current = false;
        return;
      }
      const startBearing = map.getBearing();
      const startPitch = map.getPitch();
      const orbitStart = performance.now();
      const orbitDurationMs = 9500;
      const stepOrbit = (now: number) => {
        if (cancelled || userCancelledOrbitRef.current || lastFocusedPoiRef.current !== focusKey) {
          orbitRafRef.current = null;
          isProgrammaticMoveRef.current = false;
          return;
        }
        const t = Math.min(1, (now - orbitStart) / orbitDurationMs);
        const eased = 0.5 - 0.5 * Math.cos(t * Math.PI);
        const pitchWave = Math.sin(t * Math.PI) * 3.5;
        isProgrammaticMoveRef.current = true;
        map.jumpTo({
          center: targetCenter,
          bearing: startBearing + eased * 32,
          pitch: Math.min(72, startPitch + pitchWave),
        });
        if (t < 1) {
          orbitRafRef.current = requestAnimationFrame(stepOrbit);
        } else {
          orbitRafRef.current = null;
          isProgrammaticMoveRef.current = false;
        }
      };
      orbitRafRef.current = requestAnimationFrame(stepOrbit);
    };

    const reduced = prefersReducedMotion();
    if (use3D && !reduced) {
      map.once('moveend', startOrbit);
    }

    map.flyTo({
      center: targetCenter,
      zoom: targetZoom,
      bearing: targetBearing,
      pitch: targetPitch,
      duration: reduced ? 0 : 1250,
      curve: 1.18,
      easing: (t) => 0.5 - 0.5 * Math.cos(t * Math.PI),
      essential: true,
    });

    return () => {
      cancelled = true;
      map.off('moveend', startOrbit);
      if (orbitRafRef.current !== null) {
        cancelAnimationFrame(orbitRafRef.current);
        orbitRafRef.current = null;
      }
    };
  }, [mapReady, activeFlightId, selectedPoiId, windowViewSide, isAutoPoiPan, isSideBySide]);

  // InboundAir-style Atmospheric 3D Sky + Horizon Fog + Zoom-Adaptive Terrain Performance
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const applySkyAndTerrain = () => {
      const z = map.getZoom();
      const enableTerrain =
        mode === '3d' &&
        !terrainUnavailableRef.current &&
        qualityMode !== 'eco' &&
        (z >= 4.5 || Boolean(windowViewSide));

      // Seamless globe <-> crisp mercator street transition for BOTH Satellite 3D and Dark 3D!
      // Skip projection/terrain swaps during active playback so flight playback never hitches.
      if (!isSimulatingRef.current) {
        const activePoiObj =
          activeFlightRef.current && selectedPoiId
            ? activeFlightRef.current.pois.find((p) => p.id === selectedPoiId)
            : null;
        const cCenter = map.getCenter();
        const centerElevM = queryTerrainMeters(map, cCenter.lng, cCenter.lat);
        const isFlatUrbanCloseup =
          z >= 12.8 &&
          (activePoiObj?.category === 'Skyline' ||
            activePoiObj?.category === 'Monument' ||
            activePoiObj?.category === 'Waterway' ||
            centerElevM < 220);

        try {
          if (mode === '3d' && !terrainUnavailableRef.current) {
            const curProj = (map as unknown as { getProjection?: () => { type?: string } }).getProjection?.()?.type;
            if (z >= 13.0 && curProj !== 'mercator') {
              map.setProjection({ type: 'mercator' });
            } else if (z < 12.4 && curProj !== 'globe') {
              map.setProjection({ type: 'globe' });
            }
          }
        } catch {
          // ignore mid-transition projection errors
        }

        try {
          if (enableTerrain && !isFlatUrbanCloseup) {
            const exag = computeRealisticTerrainExaggeration(z, cCenter.lat, isSideBySide);
            if (!terrainActiveRef.current || Math.abs(terrainExagRef.current - exag) > 0.08) {
              terrainActiveRef.current = true;
              terrainExagRef.current = exag;
              map.setTerrain({ source: 'terrain-dem', exaggeration: exag });
            }
          } else if (terrainActiveRef.current) {
            terrainActiveRef.current = false;
            terrainExagRef.current = 0;
            map.setTerrain(null);
          }
          if (map.getLayer('terrain-hillshade')) {
            map.setLayoutProperty(
              'terrain-hillshade',
              'visibility',
              isFlatUrbanCloseup ? 'none' : 'visible'
            );
          }
        } catch {
          // ignore if style mid-load
        }
      }

      // Google Earth-inspired deep space + glowing blue atmospheric rim when zoomed out,
      // smoothly transitioning into crisp daylight / golden-hour / starlit sky in 3D Window views.
      try {
        let skyColor = '#0A1328';
        let horizonColor = '#1E345E';
        let fogColor = '#0F1D38';

        if (satelliteEnabled && mode === '3d') {
          if (z < 7.2 && !windowViewSide) {
            // Iconic Google Earth orbital globe halo against deep space
            skyColor = '#02040B';
            horizonColor = '#78B4FF';
            fogColor = '#2F65B3';
          } else {
            let sunElev = 32;
            if (activeFlight) {
              const coords = tracksById[activeFlight.id] ?? [];
              if (coords.length >= 2) {
                const { pos } = getPlanePosition(coords, progressRef.current);
                const ts = getCrossingTimestampMs(activeFlight, progressRef.current);
                sunElev = computeSunElevationDeg(pos[1], pos[0], ts);
              }
            }
            if (sunElev >= 10) {
              skyColor = '#2E62A1';
              horizonColor = '#BED5EA';
              fogColor = '#8BAAC9';
            } else if (sunElev >= -6) {
              skyColor = '#192242';
              horizonColor = '#E6A87C';
              fogColor = '#9D7B74';
            } else {
              skyColor = '#030612';
              horizonColor = '#101C32';
              fogColor = '#080F1E';
            }
          }
        }

        (map as unknown as { setSky?: (sky: Record<string, unknown>) => void }).setSky?.({
          'sky-color': skyColor,
          'sky-horizon-blend': z < 7.2 && !windowViewSide ? 0.34 : 0.52,
          'horizon-color': horizonColor,
          'horizon-fog-blend': 0.72,
          'fog-color': fogColor,
          'fog-ground-blend': mode === '3d' ? (satelliteEnabled ? 0.42 : 0.36) : 0.2,
          'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.9, 9, 0.38],
        });
      } catch {
        // graceful fallback if setSky unsupported
      }
    };

    applySkyAndTerrain();
    map.on('zoomend', applySkyAndTerrain);
    return () => {
      map.off('zoomend', applySkyAndTerrain);
    };
  }, [mapReady, styleRevision, mode, satelliteEnabled, qualityMode, windowViewSide, activeFlight, selectedPoiId, tracksById, isSideBySide]);

  // Keep mobile viewport padding synced with collapsed pill (88px) vs half-sheet (34% height)
  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !mapReady || !container) return;
    if (isSideBySide) {
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    } else {
      const h = container.clientHeight || 700;
      map.setPadding({
        top: isMobilePill ? 56 : 24,
        bottom: isMobilePill ? 88 : Math.round(h * 0.34),
        left: 0,
        right: 0,
      });
    }
  }, [mapReady, isSideBySide, isMobilePill]);

  // Frame-Locked 4-Mode 3D Camera Engine: AUTO (Smart Director) · CHASE · RIGHT Window · LEFT Window
  // Driven synchronously on every native display frame from flightPlaybackStore (0-frame lag, zero 30Hz/60Hz judder!)
  // with smoothstep zoom/pitch curves and smooth AUTO look-ahead bearing blends.
  const wakeCameraDamperRef = useRef<(() => void) | null>(null);
  const stepCameraOnceRef = useRef<((now: number) => void) | null>(null);

  useEffect(() => {
    const DEG = Math.PI / 180;

    const computeTargetPose = () => {
      const map = mapRef.current;
      const curFlight = activeFlightRef.current;
      const viewMode = windowViewSideRef.current;
      const curPoiId = selectedPoiIdRef.current;
      const isMidRoutePoiPan =
        (!isSimulatingRef.current || isAutoPoiPanRef.current) &&
        Boolean(curPoiId && curPoiId !== '__origin__' && curPoiId !== '__dest__');
      if (!map || !curFlight || !viewMode || isMidRoutePoiPan) {
        return null;
      }
      const coords = tracksByIdRef.current[curFlight.id] ?? [];
      if (coords.length < 2) return null;

      const pct = progressRef.current;
      const { pos, nextPos } = getPlanePosition(coords, pct);

      // Smoothly blend heading away from sharp runway hooks near 0% and 100%
      const rawHeading = computeBearingDeg(pos, nextPos);
      let heading = rawHeading;
      if (pct < 4 || pct > 96) {
        const refPct = pct < 4 ? 6 : 94;
        const refPos = getPlanePosition(coords, refPct);
        const corridorHeading = computeBearingDeg(refPos.pos, refPos.nextPos);
        if (Math.abs(shortestAngleDiff(rawHeading, corridorHeading)) > 40) {
          heading = corridorHeading;
        }
      }

      // Resolve effective look direction, smooth side-blend [0..1], and continuous POI zoom bell-curve [0..1]
      let effMode: 'CHASE' | 'LEFT' | 'RIGHT' = 'CHASE';
      let sideBlend = 0;
      let poiFocusBlend = 0;
      let focusPoi: ScenicPOI | null = null;

      // Find nearest approaching/passing POI across a wider [-5.0%, +3.6%] window so camera zooms IN cleanly
      // onto each landmark and then glides smoothly back OUT to the wide route corridor!
      let bestDist = Infinity;
      for (const p of curFlight.pois) {
        const d = pct - p.progressPct;
        const sideAllowed =
          viewMode === 'LEFT' || viewMode === 'RIGHT'
            ? p.side === viewMode || p.side === 'BOTH'
            : true;
        if (sideAllowed && d >= -5.0 && d <= 3.6 && Math.abs(d) < bestDist) {
          bestDist = Math.abs(d);
          focusPoi = p;
        }
      }

      if (focusPoi) {
        const d = pct - focusPoi.progressPct;
        const zoomIn = smoothstep(-5.0, -1.2, d);
        const zoomOut = 1 - smoothstep(0.9, 3.6, d);
        poiFocusBlend = Math.min(zoomIn, zoomOut);
      }

      if (viewMode === 'LEFT' || viewMode === 'RIGHT') {
        effMode = viewMode;
        sideBlend = 1;
      } else if (viewMode === 'AUTO') {
        // Smart Scenic Director: cruises wide in Chase, smoothly zooms in & banks Left/Right as landmarks pass
        if (focusPoi && (focusPoi.side === 'LEFT' || focusPoi.side === 'RIGHT')) {
          effMode = focusPoi.side;
          const d = pct - focusPoi.progressPct;
          const rampIn = smoothstep(-4.2, -1.5, d);
          const rampOut = 1 - smoothstep(0.9, 2.8, d);
          sideBlend = Math.min(rampIn, rampOut);
        } else {
          effMode = 'CHASE';
          sideBlend = 0;
        }
      } else {
        effMode = 'CHASE';
        sideBlend = 0;
      }

      const sideBearing =
        effMode === 'LEFT'
          ? (heading - 90 + 360) % 360
          : (heading + 90) % 360;

      let fullSideBearing = sideBearing;
      if (effMode !== 'CHASE' && focusPoi) {
        const poiBrng = computeBearingDeg(pos, [focusPoi.lon, focusPoi.lat]);
        const delta = shortestAngleDiff(sideBearing, poiBrng);
        const clampedDelta = Math.max(-16, Math.min(16, delta));
        fullSideBearing = (sideBearing + clampedDelta + 360) % 360;
      }
      const targetBearing =
        sideBlend <= 0.001
          ? heading
          : (heading + shortestAngleDiff(heading, fullSideBearing) * sideBlend + 360) % 360;

      // Continuous smoothstep curves replace discontinuous step cutoffs
      const takeoffClose = 1 - smoothstep(1.0, 5.5, pct);
      const landingClose = smoothstep(91.0, 97.0, pct);
      const use3DCam = modeRef.current === '3d' && !terrainUnavailableRef.current;
      const isMob = !isSideBySideRef.current;

      // Gentler portrait-mobile pitch (43°–51°), tilting slightly steeper as we zoom in on a POI
      const chasePitch = isMob
        ? 43 + Math.max(takeoffClose, landingClose) * 3 + poiFocusBlend * 6
        : 49 + Math.max(takeoffClose, landingClose) * 3 + poiFocusBlend * 6;
      const sidePitch = isMob ? 51 : 58;
      const targetPitch = !use3DCam
        ? 0
        : chasePitch + (sidePitch - chasePitch) * sideBlend;

      const targetZoom = computePlaybackCameraZoom({
        distanceMiles: curFlight.distanceMiles,
        progressPct: pct,
        isMobile: isMob,
        sideBlend,
        poiFocusBlend,
      });

      const rawH = viewportSizeRef.current.h || 800;
      const padH = isSideBySideRef.current
        ? 0
        : isMobilePillRef.current
        ? 124
        : Math.round(rawH * 0.34);
      const usableH = Math.max(240, rawH - padH);

      const maxLiftPx =
        use3DCam && targetPitch > 6
          ? computeSafeMaxLiftPx(targetPitch, targetZoom, usableH, isMob)
          : 0;
      const altRatios = altRatiosByIdRef.current[curFlight.id];
      const idx = altRatios
        ? Math.max(0, Math.min(altRatios.length - 1, Math.round((pct / 100) * (altRatios.length - 1))))
        : 0;
      const altRatio = altRatios ? altRatios[idx] : 0;
      const planeLiftPx = altRatio * maxLiftPx;

      const cosLat = Math.max(0.25, Math.cos(pos[1] * DEG));
      const mercPxPerGcDeg = (512 * Math.pow(2, targetZoom)) / (360 * cosLat);
      const vertPxPerGcDeg = mercPxPerGcDeg * Math.max(0.45, Math.cos(targetPitch * DEG));
      const desiredDownPx =
        planeLiftPx * 0.78 + usableH * (isMob ? 0.04 + sideBlend * 0.025 : 0.025 + sideBlend * 0.03);
      const forwardGcDeg = desiredDownPx / Math.max(24, vertPxPerGcDeg);

      const rad = targetBearing * DEG;
      const offsetLat = Math.cos(rad) * forwardGcDeg;
      const offsetLon = (Math.sin(rad) * forwardGcDeg) / cosLat;

      return {
        flightId: curFlight.id,
        planeLon: pos[0],
        planeLat: pos[1],
        offsetLon,
        offsetLat,
        zoom: targetZoom,
        pitch: targetPitch,
        bearing: targetBearing,
        use3DCam,
      };
    };

    const stepDamperOnce = (now: number): boolean => {
      const map = mapRef.current;
      const target = computeTargetPose();
      if (!map || !target) {
        camLiveRef.current = null;
        return false;
      }

      if (orbitRafRef.current !== null) {
        cancelAnimationFrame(orbitRafRef.current);
        orbitRafRef.current = null;
      }

      // Initialize 3D terrain ONCE when playback starts — NEVER call setTerrain() mid-flight
      // (rebuilding MapLibre's GPU terrain mesh while flying across latitudes causes 100-250ms hitches!)
      if (target.use3DCam && !terrainActiveRef.current) {
        const desiredExag = computeRealisticTerrainExaggeration(
          target.zoom,
          target.planeLat,
          isSideBySideRef.current
        );
        try {
          map.setTerrain({
            source: 'terrain-dem',
            exaggeration: desiredExag,
          });
          terrainActiveRef.current = true;
          terrainExagRef.current = desiredExag;
        } catch {
          // ignore
        }
      }

      let st = camLiveRef.current;
      if (!st || st.flightId !== target.flightId) {
        const curCenter = map.getCenter();
        let initOffLon = shortestAngleDiff(target.planeLon, curCenter.lng);
        let initOffLat = curCenter.lat - target.planeLat;
        const initHyp = Math.hypot(initOffLon, initOffLat);
        if (initHyp > 2.4) {
          const scale = 2.4 / initHyp;
          initOffLon *= scale;
          initOffLat *= scale;
        }
        st = {
          flightId: target.flightId,
          planeLon: target.planeLon,
          planeLat: target.planeLat,
          offsetLon: initOffLon,
          offsetLat: initOffLat,
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
          lastTs: now,
        };
        camLiveRef.current = st;
      }

      const dt = Math.min(0.064, Math.max(0.004, (now - st.lastTs) / 1000));
      st.lastTs = now;

      st.planeLon = target.planeLon;
      st.planeLat = target.planeLat;

      const reduced = prefersReducedMotion();
      const alpha = reduced ? 1 : 1 - Math.exp(-dt * 6.2);
      const alphaZoom = reduced ? 1 : 1 - Math.exp(-dt * 5.0);
      st.offsetLon += (target.offsetLon - st.offsetLon) * alpha;
      st.offsetLat += (target.offsetLat - st.offsetLat) * alpha;
      st.zoom += (target.zoom - st.zoom) * alphaZoom;
      st.pitch += (target.pitch - st.pitch) * alpha;
      st.bearing =
        (st.bearing + shortestAngleDiff(st.bearing, target.bearing) * alpha + 360) % 360;

      const nextLon = st.planeLon + st.offsetLon;
      const nextLat = Math.max(-85, Math.min(85, st.planeLat + st.offsetLat));

      isProgrammaticMoveRef.current = true;
      jumpToSeaLevel(map, {
        center: [nextLon, nextLat],
        zoom: st.zoom,
        pitch: st.pitch,
        bearing: st.bearing,
      });

      const converged =
        Math.abs(st.zoom - target.zoom) < 0.006 &&
        Math.abs(st.pitch - target.pitch) < 0.08 &&
        Math.abs(shortestAngleDiff(st.bearing, target.bearing)) < 0.1 &&
        Math.hypot(st.offsetLon - target.offsetLon, st.offsetLat - target.offsetLat) < 0.0003;
      return !converged;
    };

    const tickDamper = (now: number) => {
      // During active playback, flightPlaybackStore drives stepDamperOnce inside the same rAF frame
      // (zero dual-rAF beat judder!). When paused, tickDamper settles remaining camera easing cleanly.
      if (isSimulatingRef.current) {
        camDamperRafRef.current = null;
        return;
      }
      const needsMore = stepDamperOnce(now);
      if (needsMore) {
        camDamperRafRef.current = requestAnimationFrame(tickDamper);
      } else {
        camDamperRafRef.current = null;
      }
    };

    stepCameraOnceRef.current = (now: number) => {
      stepDamperOnce(now);
    };

    wakeCameraDamperRef.current = () => {
      if (isSimulatingRef.current) {
        stepDamperOnce(performance.now());
        return;
      }
      if (camDamperRafRef.current === null) {
        if (camLiveRef.current) {
          camLiveRef.current.lastTs = performance.now();
        }
        camDamperRafRef.current = requestAnimationFrame(tickDamper);
      }
    };

    return () => {
      wakeCameraDamperRef.current = null;
      stepCameraOnceRef.current = null;
      if (camDamperRafRef.current !== null) {
        cancelAnimationFrame(camDamperRafRef.current);
        camDamperRafRef.current = null;
      }
    };
  }, [redrawSvgRoutes]);

  // Direct 60/120fps subscription to flightPlaybackStore: updates plane + camera inside the SAME rAF frame!
  useEffect(() => {
    if (!mapReady) return;
    return flightPlaybackStore.subscribe((evt) => {
      const curFlight = activeFlightRef.current;
      const map = mapRef.current;
      if (!curFlight || !map || evt.flightId !== curFlight.id) return;
      progressRef.current = evt.progressPct;
      const now = performance.now();

      if (windowViewSideRef.current) {
        // stepCameraOnce calls jumpToSeaLevel -> synchronously fires MapLibre move/render -> redrawSvgRoutes() once
        stepCameraOnceRef.current?.(now);
      } else if (followPlaneRef.current) {
        const coords = tracksByIdRef.current[curFlight.id] ?? [];
        if (coords.length >= 2) {
          const { pos } = getPlanePosition(coords, evt.progressPct);
          const cur = map.getCenter();
          const dt = Math.min(0.064, Math.max(0.004, (now - (lastFollowTsRef.current || now)) / 1000));
          lastFollowTsRef.current = now;
          const posAlpha = 1 - Math.exp(-dt * 12.0);
          const zoomAlpha = 1 - Math.exp(-dt * 3.5);
          const dLng = shortestAngleDiff(cur.lng, pos[0]);
          const dLat = pos[1] - cur.lat;
          const targetZoom = computePlaybackCameraZoom({
            distanceMiles: curFlight.distanceMiles,
            progressPct: evt.progressPct,
            isMobile: !isSideBySideRef.current,
            sideBlend: 0,
            poiFocusBlend: 0,
          });
          const nextZoom = map.getZoom() + (targetZoom - map.getZoom()) * zoomAlpha;
          jumpToSeaLevel(map, {
            center: [cur.lng + dLng * posAlpha, Math.max(-85, Math.min(85, cur.lat + dLat * posAlpha))],
            zoom: nextZoom,
          });
        }
      } else {
        redrawSvgRoutes();
      }
    });
  }, [mapReady, redrawSvgRoutes]);

  useEffect(() => {
    const isMidRoutePoiPan =
      (!isSimulating || isAutoPoiPan) &&
      Boolean(selectedPoiId && selectedPoiId !== '__origin__' && selectedPoiId !== '__dest__');
    if (!mapReady || !activeFlight || !windowViewSide || isMidRoutePoiPan) {
      if (camDamperRafRef.current !== null) {
        cancelAnimationFrame(camDamperRafRef.current);
        camDamperRafRef.current = null;
      }
      camLiveRef.current = null;
      return;
    }
    // While actively playing, flightPlaybackStore drives stepDamperOnce inside the single rAF loop —
    // never double-step out-of-phase when React's 4Hz flightProgressPct updates!
    if (isSimulating && camLiveRef.current && camLiveRef.current.flightId === activeFlight.id) {
      return;
    }
    wakeCameraDamperRef.current?.();
  }, [
    mapReady,
    activeFlight,
    tracksById,
    windowViewSide,
    flightProgressPct,
    selectedPoiId,
    isSimulating,
    isAutoPoiPan,
    mode,
    isSideBySide,
    isMobilePill,
  ]);

  // Smooth date-line-safe follow when scrubbing/snapping outside active playback
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeFlight || !followPlane || windowViewSide || isSimulating) return;
    if (isProgrammaticMoveRef.current) return;
    const coords = tracksById[activeFlight.id] ?? [];
    if (coords.length < 2) return;
    const { pos } = getPlanePosition(coords, flightProgressPct);
    const cur = map.getCenter();
    const dLng = shortestAngleDiff(cur.lng, pos[0]);
    const dLat = pos[1] - cur.lat;
    const targetZoom = computePlaybackCameraZoom({
      distanceMiles: activeFlight.distanceMiles,
      progressPct: flightProgressPct,
      isMobile: !isSideBySideRef.current,
      sideBlend: 0,
      poiFocusBlend: 0,
    });
    const nextZoom = map.getZoom() + (targetZoom - map.getZoom()) * 0.14;
    jumpToSeaLevel(map, {
      center: [cur.lng + dLng * 0.35, Math.max(-85, Math.min(85, cur.lat + dLat * 0.35))],
      zoom: nextZoom,
    });
  }, [mapReady, activeFlight, tracksById, followPlane, windowViewSide, isSimulating, flightProgressPct]);

  // Fly to user's real-time GPS location when triangle Navigation button is tapped with no flight selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !userLocationRequest) return;
    const { lat, lon } = userLocationRequest;

    if (!userLocationMarkerRef.current) {
      const dot = document.createElement('div');
      dot.className = 'relative w-4 h-4 flex items-center justify-center pointer-events-none';
      const pulse = document.createElement('span');
      pulse.className = 'absolute inline-flex h-full w-full rounded-full bg-[#0A84FF] opacity-60 animate-ping';
      const core = document.createElement('span');
      core.className = 'relative inline-flex rounded-full w-3 h-3 bg-[#0A84FF] border-2 border-white shadow-lg';
      dot.appendChild(pulse);
      dot.appendChild(core);
      userLocationMarkerRef.current = new Marker({ element: dot, anchor: 'center' })
        .setLngLat([lon, lat])
        .addTo(map);
    } else {
      userLocationMarkerRef.current.setLngLat([lon, lat]);
    }

    isProgrammaticMoveRef.current = true;
    map.flyTo({
      center: [lon, lat],
      zoom: 11.5,
      pitch: modeRef.current === '3d' ? 45 : 0,
      duration: 900,
      essential: true,
    });
  }, [mapReady, userLocationRequest]);

  // Respond to + / - zoom rail buttons
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomRequest) return;
    if (handledZoomNonceRef.current === zoomRequest.nonce) return;
    handledZoomNonceRef.current = zoomRequest.nonce;

    const nextZoom = Math.max(1.5, Math.min(17.5, map.getZoom() + zoomRequest.delta));
    map.easeTo({ zoom: nextZoom, duration: 280 });
  }, [mapReady, zoomRequest]);

  // Populate runway threshold identifier badges (01L, 19R, 04, 22, 13, 31) from OurAirports geodata
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    loadGlobalAirports()
      .then((airportsMap) => {
        if (cancelled || !mapRef.current) return;
        const src = map.getSource('runway-thresholds') as GeoJSONSource | undefined;
        if (!src) return;
        const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
        for (const apt of airportsMap.values()) {
          if (apt.type === 'S' || !apt.runways || apt.runways.length === 0) continue;
          for (const rwy of apt.runways) {
            if (!rwy.lenFt || rwy.lenFt < 3500) continue;
            const halfNm = rwy.lenFt / 12152.24;
            if (rwy.le) {
              const lePos = destinationPointNm([apt.lon, apt.lat], (rwy.hdg + 180) % 360, halfNm);
              features.push({
                type: 'Feature',
                properties: { ident: rwy.le, iata: apt.iata },
                geometry: { type: 'Point', coordinates: lePos },
              });
            }
            if (rwy.he) {
              const hePos = destinationPointNm([apt.lon, apt.lat], rwy.hdg, halfNm);
              features.push({
                type: 'Feature',
                properties: { ident: rwy.he, iata: apt.iata },
                geometry: { type: 'Point', coordinates: hePos },
              });
            }
          }
        }
        src.setData({ type: 'FeatureCollection', features });
      })
      .catch(() => {
        // ignore offline fallback
      });
    return () => {
      cancelled = true;
    };
  }, [mapReady]);

  // Regional live ADS-B viewport enrichment when zoomed in (zoom >= 6.4) + 1.2s dead-reckoning glide tick
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let regionalTimer: number | null = null;
    let debounceTimer: number | null = null;
    let cancelled = false;

    const refreshRegionalTraffic = async () => {
      if (cancelled || document.hidden || isSimulatingRef.current) return;
      const z = map.getZoom();
      if (z < 6.4) {
        if (localViewportPlanesRef.current.length > 0) {
          localViewportPlanesRef.current = [];
          setLocalPlanesRev((r) => r + 1);
        }
        return;
      }
      const c = map.getCenter();
      const radiusNm = z >= 9.5 ? 85 : z >= 7.8 ? 150 : 220;
      const local = await fetchNearbyLivePlanes(c.lat, c.lng, radiusNm, false);
      if (!cancelled) {
        localViewportPlanesRef.current = local;
        setLocalPlanesRev((r) => r + 1);
      }
    };

    const onMoveEndTraffic = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(refreshRegionalTraffic, 550);
    };

    map.on('moveend', onMoveEndTraffic);
    refreshRegionalTraffic();
    regionalTimer = window.setInterval(refreshRegionalTraffic, 18_000);

    const glideInterval = window.setInterval(() => {
      if (!document.hidden && !isSimulatingRef.current && liveTrafficDomRef.current.length > 0) {
        redrawSvgRoutes();
      }
    }, 1250);

    return () => {
      cancelled = true;
      map.off('moveend', onMoveEndTraffic);
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (regionalTimer !== null) window.clearInterval(regionalTimer);
      window.clearInterval(glideInterval);
    };
  }, [mapReady, redrawSvgRoutes]);

  // Build spatially balanced live traffic icons (with day/night wingtip strobe flicker & airline accents)
  useEffect(() => {
    const map = mapRef.current;
    const overlay = liveTrafficOverlayRef.current;
    liveTrafficDomRef.current = [];
    if (overlay) overlay.innerHTML = '';
    if (!map || !mapReady || !overlay) return;

    const z = map.getZoom();
    const c = map.getCenter();
    const selected = selectBalancedMapPlanes(
      nearbyPlanes,
      localViewportPlanesRef.current,
      z,
      c.lat,
      c.lng
    );
    if (selected.length === 0) return;

    const nowMs = Date.now();
    const items: typeof liveTrafficDomRef.current = [];

    for (let i = 0; i < selected.length; i++) {
      const plane = selected[i];
      const airlineMeta = getAirlineByIcao(plane.callsign.slice(0, 3));
      const accent = airlineMeta?.color || '#38BDF8';
      const isNightHere = computeSunElevationDeg(plane.lat, plane.lon, nowMs) < -1;
      const delaySec = -((i * 0.23) % 1.36);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute(
        'aria-label',
        `Live flight ${plane.callsign}${airlineMeta ? ` (${airlineMeta.name})` : ''} at ${plane.altitudeFt.toLocaleString()} ft`
      );
      btn.title = `${plane.callsign}${airlineMeta ? ` · ${airlineMeta.name}` : ''} · ${plane.altitudeFt.toLocaleString()} ft · Tap to open window view`;
      btn.className =
        'group pointer-events-auto absolute top-0 left-0 w-7 h-7 flex items-center justify-center cursor-pointer select-none touch-manipulation focus:outline-none will-change-transform';

      const iconSizeCls =
        z < 3.4
          ? 'w-[17px] h-[17px] block drop-shadow-[0_2px_5px_rgba(0,0,0,0.88)] transition-transform duration-150 group-hover:scale-125'
          : 'w-[21px] h-[21px] block drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] transition-transform duration-150 group-hover:scale-125';

      const { svg } = buildCrispAircraftSvg({
        sizeClass: iconSizeCls,
        bodyFill: '#F1F5F9',
        accentFill: accent,
        isNight: isNightHere,
        showBeacon: z >= 7.2,
        strobeDelaySec: delaySec,
      });

      const labelEl = document.createElement('span');
      labelEl.textContent = plane.callsign;
      labelEl.style.display = 'none';
      labelEl.className =
        'pointer-events-none absolute left-[calc(100%-1px)] top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-[#090D16]/88 border border-white/15 text-[9.5px] font-bold font-mono-tabular text-white/90 whitespace-nowrap shadow-md';

      btn.appendChild(svg);
      btn.appendChild(labelEl);

      btn.addEventListener('mouseenter', () => {
        btn.dataset.hovered = '1';
        btn.style.zIndex = '25';
        labelEl.style.display = 'inline-block';
      });
      btn.addEventListener('mouseleave', () => {
        delete btn.dataset.hovered;
        btn.style.zIndex = '';
        if (!mapRef.current || mapRef.current.getZoom() < 6.6) {
          labelEl.style.display = 'none';
        }
      });
      btn.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectNearbyPlaneRef.current?.(plane);
      });

      overlay.appendChild(btn);
      items.push({ plane, el: btn, svg, labelEl });
    }

    liveTrafficDomRef.current = items;
    redrawSvgRoutes();

    return () => {
      liveTrafficDomRef.current = [];
      if (overlay) overlay.innerHTML = '';
    };
  }, [mapReady, nearbyPlanes, localPlanesRev, isZoomedForLabels, redrawSvgRoutes]);

  return (
    <div className="relative w-full h-full earth-starfield-bg">
      <div ref={containerRef} className="w-full h-full" />
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none z-[4]"
        aria-hidden="true"
      >
        <defs>
          {/* Cohesive Aviation Altitude Spectrum: Amber Taxi/Ground -> Emerald Green Climb/Descent -> Stratosphere Sky Blue Cruise */}
          <linearGradient
            ref={svgAltGradRef}
            id="wsFlightDeckGrad"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="0"
            x2="100"
            y2="0"
          >
            <stop offset="0%" stopColor="#FBBF24" />
            <stop offset="4%" stopColor="#30D158" />
            <stop offset="18%" stopColor="#30D158" />
            <stop offset="30%" stopColor="#38BDF8" />
            <stop offset="50%" stopColor="#60A5FA" />
            <stop offset="70%" stopColor="#38BDF8" />
            <stop offset="82%" stopColor="#30D158" />
            <stop offset="96%" stopColor="#30D158" />
            <stop offset="100%" stopColor="#FBBF24" />
          </linearGradient>
        </defs>
        {/* Home / Passport dotted light-grey/white upcoming flight arcs (zero-cost wide halo, no SVG blur filter!) */}
        <path
          ref={svgInactiveGlowRef}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.12"
        />
        <path
          ref={svgInactiveLineRef}
          fill="none"
          stroke="#CBD5E1"
          strokeWidth="2.2"
          strokeLinecap="butt"
          strokeLinejoin="round"
          strokeDasharray="5 6"
          opacity="0.82"
        />
        {/* Elevated 3D Flight Path Ground Shadow & Altitude Drop Tether */}
        <path
          ref={svgGroundShadowRef}
          fill="none"
          stroke="rgba(0, 0, 0, 0.42)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          ref={svgPlaneDropRef}
          stroke="rgba(255, 255, 255, 0.7)"
          strokeWidth="1.2"
          strokeDasharray="2 2.5"
          opacity="0"
        />
        <circle
          ref={svgPlaneShadowDotRef}
          r="3.2"
          fill="rgba(0, 0, 0, 0.72)"
          stroke="rgba(255, 255, 255, 0.35)"
          strokeWidth="0.8"
          opacity="0"
        />
        {/* Estimated departure/gap segment (clearly distinct dashed amber — never disguised as confirmed ADS-B!) */}
        <path
          ref={svgEstimatedLineRef}
          fill="none"
          stroke="#F59E0B"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="3 5"
          opacity="0.72"
        />
        {/* Active flight dotted white/light-grey planned ahead path */}
        <path
          ref={svgAheadCasingRef}
          fill="none"
          stroke="rgba(5, 8, 15, 0.5)"
          strokeWidth="4.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          ref={svgAheadLineRef}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="2.2"
          strokeLinecap="butt"
          strokeLinejoin="round"
          strokeDasharray="5 6"
          opacity="0.88"
        />
        {/* Active flight FlightDeck altitude-gradient flown path behind plane (zero-cost wide translucent halo) */}
        <path
          ref={svgFlownGlowRef}
          fill="none"
          stroke="url(#wsFlightDeckGrad)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.24"
        />
        <path
          ref={svgFlownLineRef}
          fill="none"
          stroke="url(#wsFlightDeckGrad)"
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {/* Lightweight Animated Snowfall on Santa's Sleigh Route (18 GPU-friendly particles, zero box-shadow overhead) */}
      {activeFlight?.origin.iata === 'NP' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden z-[18]"
        >
          {Array.from({ length: 18 }, (_, i) => {
            const leftPct = (i * 37 + 5) % 100;
            const sizePx = 3 + ((i * 7) % 4);
            const durSec = 6.0 + ((i * 13) % 5.5);
            const delaySec = -((i * 1.9) % 9);
            const dxPx = (i % 2 === 0 ? 1 : -1) * (14 + ((i * 11) % 28));
            const opacity = 0.6 + ((i * 9) % 30) / 100;
            return (
              <span
                key={i}
                className="ws-snowflake"
                style={{
                  left: `${leftPct}%`,
                  width: `${sizePx}px`,
                  height: `${sizePx}px`,
                  ['--snow-dur' as string]: `${durSec.toFixed(1)}s`,
                  ['--snow-delay' as string]: `${delaySec.toFixed(1)}s`,
                  ['--snow-dx' as string]: `${dxPx}px`,
                  ['--snow-o' as string]: opacity.toFixed(2),
                }}
              />
            );
          })}
        </div>
      )}
      {/* Live Global & Regional Airborne Traffic Layer (1-tap inspectable, day/night wingtip flicker) */}
      <div
        ref={liveTrafficOverlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden z-[12]"
      />
      {/* Clickable Grey Discovery Dots (Google Maps-progressive, shown at zoom >= 8.5) */}
      <div
        ref={exploreOverlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden z-[13]"
      />
      {/* Screen-locked Airport Code Pills aligned 1:1 with SVG flight endpoints */}
      <div
        ref={airportOverlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden z-[14]"
      />
      {/* Screen-locked Aircraft Icon aligned 1:1 with SVG elevated flight ribbon (0.0px drift!) */}
      <div
        ref={planeOverlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden z-[15]"
      />
    </div>
  );
};

export default EarthHybridMap;
