import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  Marker,
  LngLatBounds,
  setMaxParallelImageRequests,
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
} from '../utils/flightTrack';
import { getMapCallsign } from '../utils/flightDisplay';
import { buildNightTerminatorGeoJSON } from '../utils/solarTerminator';
import { getAirlineBrandMeta } from './AirlineEmblem';
import type { NearbyAircraft } from '../utils/liveTelemetry';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
  type PoiVisibilityEvaluation,
} from '../utils/visibility';

// Tune raster & DEM parallel fetches so terrain streams smoothly without saturating mobile
try {
  setMaxParallelImageRequests(6);
} catch {
  // ignore in non-browser contexts
}

export type Camera3DMode = 'LEFT' | 'RIGHT' | 'COCKPIT' | 'CHASE' | 'AUTO' | null;

export interface EarthHybridMapProps {
  flights: FlightRecord[];
  activeFlight: FlightRecord | null;
  flightProgressPct: number;
  selectedPoiId: string | null;
  followPlane: boolean;
  mode: '3d' | '2d';
  satelliteEnabled: boolean;
  fitRouteNonce: number;
  focusPlaneNonce: number;
  zoomRequest: { delta: number; nonce: number } | null;
  isSideBySide?: boolean;
  onUserPanMap: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onSelectFlight: (flight: FlightRecord) => void;
  onSelectAirport?: (airport: AirportInfo) => void;
  onZoomChange?: (zoom: number) => void;
  onFallbackToFlat2D?: (reason: string) => void;
  poiVisibilityById?: Record<string, PoiVisibilityEvaluation>;
  windowViewSide?: Camera3DMode;
  qualityMode?: 'eco' | 'auto' | 'high';
  nearbyPlanes?: NearbyAircraft[];
  onSelectNearbyPlane?: (plane: NearbyAircraft) => void;
  userLocationRequest?: { lat: number; lon: number; nonce: number } | null;
}

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/** Keep longitudes continuous across the antimeridian for GeoJSON lines. */
function unwrapLineCoords(coords: Array<[number, number]>): Array<[number, number]> {
  if (coords.length <= 1) return coords;
  const out: Array<[number, number]> = [[coords[0][0], coords[0][1]]];
  for (let i = 1; i < coords.length; i++) {
    const prevLon = out[i - 1][0];
    const nextLon = prevLon + shortestAngleDiff(prevLon, coords[i][0]);
    out.push([nextLon, coords[i][1]]);
  }
  return out;
}

function buildHybridStyle(
  initialMode: '3d' | '2d',
  initialSatellite: boolean,
  initialData?: {
    inactive: GeoJSON.FeatureCollection;
    ahead: GeoJSON.FeatureCollection;
    flown: GeoJSON.FeatureCollection;
  }
): StyleSpecification {
  const is3D = initialMode === '3d';
  return {
    version: 8,
    projection: { type: is3D ? 'globe' : 'mercator' },
    sky: {
      'sky-color': '#050B16',
      'horizon-color': '#2B4C7E',
      'fog-color': '#0C1626',
      'sky-horizon-blend': 0.55,
      'horizon-fog-blend': 0.65,
      'fog-ground-blend': 0.45,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 6, 0.55, 10, 0],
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
      'satellite-raster': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        // Cap at zoom 11 so Esri never returns grey "Map data not yet available" tiles over open ocean;
        // MapLibre smoothly over-zooms while vector runways & 3D buildings stay razor-sharp above zoom 11.
        maxzoom: 11,
      },
      'openfreemap-vector': {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
      },
      'satellite-labels': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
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
      'night-terminator': {
        type: 'geojson',
        data: buildNightTerminatorGeoJSON(),
      },
    },
    terrain: is3D && initialSatellite ? { source: 'terrain-dem', exaggeration: 1.65 } : undefined,
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': '#05080F',
        },
      },
      {
        id: 'dark-basemap-layer',
        type: 'raster',
        source: 'dark-basemap',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.12,
          'raster-brightness-max': 0.9,
        },
      },
      {
        id: 'dark-labels-layer',
        type: 'raster',
        source: 'dark-labels',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'raster-opacity': 0.85,
        },
      },
      {
        id: 'satellite-layer',
        type: 'raster',
        source: 'satellite-raster',
        layout: {
          visibility: initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.06,
          'raster-saturation': 0.08,
          'raster-brightness-min': 0.02,
        },
      },
      {
        id: 'satellite-labels-layer',
        type: 'raster',
        source: 'satellite-labels',
        layout: {
          visibility: initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 0.85,
        },
      },
      {
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        layout: {
          visibility: is3D && initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'hillshade-exaggeration': 0.44,
          'hillshade-shadow-color': 'rgba(0, 0, 0, 0.56)',
          'hillshade-highlight-color': 'rgba(255, 248, 228, 0.22)',
          'hillshade-accent-color': 'rgba(15, 23, 42, 0.3)',
        },
      },
      {
        id: 'night-terminator-layer',
        type: 'fill',
        source: 'night-terminator',
        paint: {
          'fill-color': '#030712',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.42, 6, 0.22, 9, 0.06],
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
          'line-color': '#94A3B8',
          'line-opacity': 0.55,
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
          'line-color': '#F8FAFC',
          'line-opacity': 0.9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 13.5, 6.5, 16, 14],
        },
      },
      {
        id: 'city-3d-buildings',
        type: 'fill-extrusion',
        source: 'openfreemap-vector',
        'source-layer': 'building',
        minzoom: 12.5,
        layout: {
          visibility: is3D ? 'visible' : 'none',
        },
        paint: {
          'fill-extrusion-color': initialSatellite ? '#1E293B' : '#181C24',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.72,
        },
      },
      {
        id: 'inactive-routes-glow',
        type: 'line',
        source: 'inactive-routes',
        layout: {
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

export const EarthHybridMap: React.FC<EarthHybridMapProps> = ({
  flights,
  activeFlight,
  flightProgressPct,
  selectedPoiId,
  followPlane,
  mode,
  satelliteEnabled,
  fitRouteNonce,
  focusPlaneNonce,
  zoomRequest,
  isSideBySide = false,
  onUserPanMap,
  onSelectPoi,
  onSelectFlight,
  onSelectAirport,
  onZoomChange,
  onFallbackToFlat2D,
  poiVisibilityById,
  windowViewSide = null,
  qualityMode = 'auto',
  nearbyPlanes = [],
  onSelectNearbyPlane,
  userLocationRequest = null,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const svgInactiveGlowRef = useRef<SVGPathElement | null>(null);
  const svgInactiveLineRef = useRef<SVGPathElement | null>(null);
  const svgAheadCasingRef = useRef<SVGPathElement | null>(null);
  const svgAheadLineRef = useRef<SVGPathElement | null>(null);
  const svgFlownGlowRef = useRef<SVGPathElement | null>(null);
  const svgFlownLineRef = useRef<SVGPathElement | null>(null);
  const svgAltGradRef = useRef<SVGLinearGradientElement | null>(null);
  const flightsRef = useRef(flights);
  flightsRef.current = flights;
  const [mapReady, setMapReady] = useState(false);
  const [styleRevision, setStyleRevision] = useState(0);
  const [terrainUnavailable, setTerrainUnavailable] = useState(false);
  const [showAttribution, setShowAttribution] = useState(false);

  const tracksById = useMemo(() => {
    const rec: Record<string, Array<[number, number]>> = {};
    for (const f of flights) {
      rec[f.id] = buildFlightTrackCoords(f);
    }
    return rec;
  }, [flights]);

  const onUserPanRef = useRef(onUserPanMap);
  onUserPanRef.current = onUserPanMap;
  const onSelectPoiRef = useRef(onSelectPoi);
  onSelectPoiRef.current = onSelectPoi;
  const onSelectFlightRef = useRef(onSelectFlight);
  onSelectFlightRef.current = onSelectFlight;
  const onSelectAirportRef = useRef(onSelectAirport);
  onSelectAirportRef.current = onSelectAirport;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const onFallbackRef = useRef(onFallbackToFlat2D);
  onFallbackRef.current = onFallbackToFlat2D;

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const satelliteRef = useRef(satelliteEnabled);
  satelliteRef.current = satelliteEnabled;
  const progressRef = useRef(flightProgressPct);
  progressRef.current = flightProgressPct;
  const terrainUnavailableRef = useRef(terrainUnavailable);
  terrainUnavailableRef.current = terrainUnavailable;
  const activeFlightRef = useRef(activeFlight);
  activeFlightRef.current = activeFlight;
  const tracksByIdRef = useRef(tracksById);
  tracksByIdRef.current = tracksById;

  const redrawSvgRoutes = useMemo(() => {
    const DEG = Math.PI / 180;
    const isPointVisibleOnGlobe = (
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
      return cosC > -0.05;
    };

    const projectToD = (
      map: MapLibreMap,
      coords: Array<[number, number]>,
      checkGlobeFront: boolean
    ): string => {
      if (coords.length < 2) return '';
      const container = map.getContainer();
      const maxJumpPx = Math.max(container.clientWidth, container.clientHeight, 600) * 1.6;
      const center = map.getCenter();
      let d = '';
      let penDown = false;
      let prevX = 0;
      let prevY = 0;

      for (let i = 0; i < coords.length; i++) {
        const [lon, lat] = coords[i];
        if (checkGlobeFront && !isPointVisibleOnGlobe(lon, lat, center.lng, center.lat)) {
          penDown = false;
          continue;
        }
        const pt = map.project([lon, lat]);
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
          penDown = false;
          continue;
        }
        if (penDown && Math.hypot(pt.x - prevX, pt.y - prevY) > maxJumpPx) {
          penDown = false;
        }
        d += `${penDown ? 'L' : 'M'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
        penDown = true;
        prevX = pt.x;
        prevY = pt.y;
      }
      return d;
    };

    return () => {
      const map = mapRef.current;
      if (!map) return;
      const is3DGlobe = modeRef.current === '3d';
      const curActive = activeFlightRef.current;
      const allTracks = tracksByIdRef.current;
      const allFlights = flightsRef.current;

      // On Passport / Home globe (no flight selected), draw glowing dotted lines for ALL flights.
      // When one flight IS selected, isolate ONLY that flight cleanly.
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

      if (!curActive) {
        svgAheadCasingRef.current?.setAttribute('d', '');
        svgAheadLineRef.current?.setAttribute('d', '');
        svgFlownGlowRef.current?.setAttribute('d', '');
        svgFlownLineRef.current?.setAttribute('d', '');
        return;
      }

      const activeCoords = allTracks[curActive.id] ?? [];
      if (activeCoords.length < 2) return;
      const pct = progressRef.current;
      const { pos: pCoord, floorIdx } = getPlanePosition(activeCoords, pct);
      const flownCoords: Array<[number, number]> =
        pct > 0 ? [...activeCoords.slice(0, floorIdx + 1), pCoord] : [];
      const aheadCoords: Array<[number, number]> = [pCoord, ...activeCoords.slice(floorIdx + 1)];

      const aheadD = projectToD(map, aheadCoords, is3DGlobe);
      const flownD = projectToD(map, flownCoords, is3DGlobe);

      if (svgAltGradRef.current && activeCoords.length >= 2) {
        const startPt = map.project(activeCoords[0]);
        const endPt = map.project(activeCoords[activeCoords.length - 1]);
        if (
          Number.isFinite(startPt.x) &&
          Number.isFinite(startPt.y) &&
          Number.isFinite(endPt.x) &&
          Number.isFinite(endPt.y)
        ) {
          svgAltGradRef.current.setAttribute('x1', startPt.x.toFixed(1));
          svgAltGradRef.current.setAttribute('y1', startPt.y.toFixed(1));
          svgAltGradRef.current.setAttribute('x2', endPt.x.toFixed(1));
          svgAltGradRef.current.setAttribute('y2', endPt.y.toFixed(1));
        }
      }

      svgAheadCasingRef.current?.setAttribute('d', aheadD);
      svgAheadLineRef.current?.setAttribute('d', aheadD);
      svgFlownGlowRef.current?.setAttribute('d', flownD);
      svgFlownLineRef.current?.setAttribute('d', flownD);
    };
  }, []);

  const isProgrammaticMoveRef = useRef(false);
  const lastFittedFlightIdRef = useRef<string | null>(null);
  const handledFitNonceRef = useRef(0);
  const handledFocusNonceRef = useRef(0);
  const handledZoomNonceRef = useRef(0);
  const lastFocusedPoiRef = useRef<string | null>(null);

  const airportMarkersRef = useRef<Marker[]>([]);
  const nearbyPlaneMarkersRef = useRef<Marker[]>([]);
  const userLocationMarkerRef = useRef<Marker | null>(null);
  const onSelectNearbyPlaneRef = useRef(onSelectNearbyPlane);
  onSelectNearbyPlaneRef.current = onSelectNearbyPlane;
  const poiMarkersRef = useRef<Map<string, PoiMarkerRecord>>(new Map());
  const planeMarkerRef = useRef<Marker | null>(null);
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
        for (const poi of f.pois) {
          bounds.extend([poi.lon, poi.lat]);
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

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: buildHybridStyle(modeRef.current, satelliteRef.current, {
          inactive: initialInactive,
          ahead: initialAhead,
          flown: initialFlown,
        }),
        center: activeFlight ? initialCenter : [-115, 32],
        zoom: activeFlight ? (followPlane ? 9.5 : 5.2) : isSideBySide ? 2.1 : 1.45,
        pitch: modeRef.current === '3d' ? (activeFlight ? 44 : 14) : 0,
        bearing: 0,
        maxPitch: 74,
        minZoom: 1.5,
        maxZoom: 17.5,
        fadeDuration: 100,
        maxTileCacheSize: 64,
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

    const handleZoom = () => {
      onZoomChangeRef.current?.(map.getZoom());
    };

    const handleUserInteractStart = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) {
        isProgrammaticMoveRef.current = false;
        onUserPanRef.current();
      }
    };

    const handleMoveEnd = () => {
      isProgrammaticMoveRef.current = false;
    };

    const handleRotate = () => {
      const currentFlight = activeFlightRef.current;
      if (!planeSvgRef.current || !currentFlight) return;
      const coords = tracksByIdRef.current[currentFlight.id] ?? [];
      if (coords.length < 2) return;
      const { pos, nextPos } = getPlanePosition(coords, progressRef.current);
      const heading = computeBearingDeg(pos, nextPos);
      planeSvgRef.current.style.transform = `rotate(${heading - map.getBearing()}deg)`;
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

      if (e.sourceId === 'satellite-raster') {
        satErrorCount += 1;
        if (satErrorCount >= 6) {
          onFallbackRef.current?.('Satellite imagery unavailable; switched to 2D map.');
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
    map.on('render', redrawSvgRoutes);
    map.on('move', redrawSvgRoutes);
    map.on('zoom', handleZoom);
    map.on('dragstart', handleUserInteractStart);
    map.on('rotatestart', handleUserInteractStart);
    map.on('pitchstart', handleUserInteractStart);
    map.on('wheel', handleUserInteractStart);
    map.on('moveend', handleMoveEnd);
    map.on('rotate', handleRotate);
    map.on('error', handleError);
    canvas.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      window.clearTimeout(readyFallbackTimer);
      setMapReady(false);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      map.off('style.load', handleLoad);
      map.off('styledata', handleLoad);
      map.off('load', handleLoad);
      map.off('render', redrawSvgRoutes);
      map.off('move', redrawSvgRoutes);
      map.off('zoom', handleZoom);
      map.off('dragstart', handleUserInteractStart);
      map.off('rotatestart', handleUserInteractStart);
      map.off('pitchstart', handleUserInteractStart);
      map.off('wheel', handleUserInteractStart);
      map.off('moveend', handleMoveEnd);
      map.off('rotate', handleRotate);
      map.off('error', handleError);
      for (const m of airportMarkersRef.current) m.remove();
      airportMarkersRef.current = [];
      for (const entry of poiMarkersRef.current.values()) entry.marker.remove();
      poiMarkersRef.current.clear();
      planeMarkerRef.current?.remove();
      planeMarkerRef.current = null;
      planeSunDotRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle between Satellite / FlightDeck Dark Map and 3D / 2D seamlessly without remounting
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const use3D = mode === '3d' && !terrainUnavailable;

    try {
      if (map.getLayer('satellite-layer')) {
        map.setLayoutProperty('satellite-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      if (map.getLayer('satellite-labels-layer')) {
        map.setLayoutProperty('satellite-labels-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      if (map.getLayer('dark-basemap-layer')) {
        map.setLayoutProperty('dark-basemap-layer', 'visibility', satelliteEnabled ? 'none' : 'visible');
      }
      if (map.getLayer('dark-labels-layer')) {
        map.setLayoutProperty('dark-labels-layer', 'visibility', satelliteEnabled ? 'none' : 'visible');
      }
      map.setProjection({ type: use3D ? 'globe' : 'mercator' });
      if (use3D && satelliteEnabled) {
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1.65 });
        if (map.getLayer('terrain-hillshade')) {
          map.setLayoutProperty('terrain-hillshade', 'visibility', 'visible');
        }
      } else {
        map.setTerrain(null);
        if (map.getLayer('terrain-hillshade')) {
          map.setLayoutProperty('terrain-hillshade', 'visibility', 'none');
        }
      }
      isProgrammaticMoveRef.current = true;
      map.easeTo({
        pitch: use3D ? (activeFlightRef.current ? Math.max(map.getPitch(), 48) : 18) : 0,
        bearing: use3D ? map.getBearing() : 0,
        duration: 480,
        essential: true,
      });
    } catch {
      // ignore style transition glitches
    }
  }, [mode, satelliteEnabled, mapReady, terrainUnavailable]);

  // Update inactive routes GeoJSON whenever flights or activeFlight changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('inactive-routes') as GeoJSONSource | undefined;
    if (!src) return;

    const others = activeFlight
      ? flights.filter((f) => f.id !== activeFlight.id)
      : flights;

    src.setData({
      type: 'FeatureCollection',
      features: others.map((f) => ({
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
          coordinates: unwrapLineCoords(tracksById[f.id] ?? []),
        },
      })),
    });
    redrawSvgRoutes();
  }, [mapReady, styleRevision, flights, activeFlight, tracksById, redrawSvgRoutes]);

  // Update ahead & flown GeoJSON + directional plane marker cleanly on every scrubber tick
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const aheadSrc = map.getSource('active-ahead-route') as GeoJSONSource | undefined;
    const flownSrc = map.getSource('active-flown-route') as GeoJSONSource | undefined;

    if (!activeFlight) {
      aheadSrc?.setData(EMPTY_FC);
      flownSrc?.setData(EMPTY_FC);
      planeMarkerRef.current?.remove();
      planeMarkerRef.current = null;
      planeSunDotRef.current = null;
      return;
    }

    const allCoords = tracksById[activeFlight.id] ?? [];
    if (allCoords.length < 2) return;

    const { pos: planeCoord, nextPos: planeNextCoord, floorIdx } = getPlanePosition(
      allCoords,
      flightProgressPct
    );
    const flownCoords = unwrapLineCoords([...allCoords.slice(0, floorIdx + 1), planeCoord]);
    const aheadCoords = unwrapLineCoords([planeCoord, ...allCoords.slice(floorIdx + 1)]);

    aheadSrc?.setData(
      aheadCoords.length >= 2
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: aheadCoords },
              },
            ],
          }
        : EMPTY_FC
    );

    flownSrc?.setData(
      flownCoords.length >= 2 && flightProgressPct > 0
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: flownCoords },
              },
            ],
          }
        : EMPTY_FC
    );

    const heading = computeBearingDeg(planeCoord, planeNextCoord);
    const relativeRot = heading - map.getBearing();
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

    // Sync Day/Night globe shadow to the flight's crossing timestamp
    const nightSrc = map.getSource('night-terminator') as GeoJSONSource | undefined;
    if (nightSrc) {
      const ts = getCrossingTimestampMs(activeFlight, flightProgressPct);
      nightSrc.setData(buildNightTerminatorGeoJSON(new Date(ts)));
    }

    if (!planeMarkerRef.current) {
      const wrapper = document.createElement('button');
      wrapper.type = 'button';
      wrapper.setAttribute('aria-label', 'Toggle aircraft info label');
      wrapper.title = 'Tap plane to toggle label (Off · Callsign · Altitude · Full)';
      wrapper.className = 'flex flex-col items-center cursor-pointer select-none';

      // Optional tethered dark-glass label (hidden by default; click plane to cycle modes)
      const pill = document.createElement('div');
      pill.className =
        'hidden px-2.5 py-1 rounded-lg bg-[#111318]/92 border border-white/20 text-white shadow-[0_6px_18px_rgba(0,0,0,0.75)] items-center gap-1.5 whitespace-nowrap backdrop-blur-md';
      const dot = document.createElement('span');
      dot.className = 'w-2 h-2 rounded-full shrink-0';
      const label = document.createElement('span');
      label.className = 'text-[10.5px] font-bold font-mono-tabular tracking-tight text-white';

      pill.appendChild(dot);
      pill.appendChild(label);

      const stem = document.createElement('div');
      stem.className = 'hidden w-px h-2.5 bg-white/70';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 40 40');
      svg.setAttribute(
        'class',
        'w-10 h-10 transition-transform duration-75'
      );

      const defs = document.createElementNS(svgNS, 'defs');
      const bodyGrad = document.createElementNS(svgNS, 'linearGradient');
      bodyGrad.setAttribute('id', 'ws-plane3d-body');
      bodyGrad.setAttribute('x1', '0');
      bodyGrad.setAttribute('y1', '0');
      bodyGrad.setAttribute('x2', '1');
      bodyGrad.setAttribute('y2', '0');
      const s1 = document.createElementNS(svgNS, 'stop');
      s1.setAttribute('offset', '0%');
      s1.setAttribute('stop-color', '#CBD5E1');
      const s2 = document.createElementNS(svgNS, 'stop');
      s2.setAttribute('offset', '45%');
      s2.setAttribute('stop-color', '#FFFFFF');
      const s3 = document.createElementNS(svgNS, 'stop');
      s3.setAttribute('offset', '100%');
      s3.setAttribute('stop-color', '#94A3B8');
      bodyGrad.appendChild(s1);
      bodyGrad.appendChild(s2);
      bodyGrad.appendChild(s3);
      defs.appendChild(bodyGrad);
      svg.appendChild(defs);

      // Soft 3D elevation ground shadow
      const shadow = document.createElementNS(svgNS, 'path');
      shadow.setAttribute(
        'd',
        'M20 4 L22.6 13.5 L34 19 L34 22 L22.5 19 L21.7 27.8 L26 31 L26 33 L20 31.2 L14 33 L14 31 L18.3 27.8 L17.5 19 L6 22 L6 19 L17.4 13.5 Z'
      );
      shadow.setAttribute('fill', 'rgba(0,0,0,0.48)');
      shadow.setAttribute('transform', 'translate(2.4, 3.2)');
      svg.appendChild(shadow);

      // Swept shaded wings + twin engine pods
      const wings = document.createElementNS(svgNS, 'path');
      wings.setAttribute('d', 'M20 13.5 L35 19.5 L35 22 L20 18.8 L5 22 L5 19.5 Z');
      wings.setAttribute('fill', '#E2E8F0');
      wings.setAttribute('stroke', 'rgba(15,23,42,0.45)');
      wings.setAttribute('stroke-width', '0.6');
      svg.appendChild(wings);

      const engL = document.createElementNS(svgNS, 'rect');
      engL.setAttribute('x', '13.2');
      engL.setAttribute('y', '16.2');
      engL.setAttribute('width', '2.1');
      engL.setAttribute('height', '4.4');
      engL.setAttribute('rx', '1');
      engL.setAttribute('fill', '#64748B');
      svg.appendChild(engL);

      const engR = document.createElementNS(svgNS, 'rect');
      engR.setAttribute('x', '24.7');
      engR.setAttribute('y', '16.2');
      engR.setAttribute('width', '2.1');
      engR.setAttribute('height', '4.4');
      engR.setAttribute('rx', '1');
      engR.setAttribute('fill', '#64748B');
      svg.appendChild(engR);

      // Tail stabilizer
      const tail = document.createElementNS(svgNS, 'path');
      tail.setAttribute('d', 'M20 27.2 L26.2 31.2 L26.2 33.2 L20 31.4 L13.8 33.2 L13.8 31.2 Z');
      tail.setAttribute('fill', '#CBD5E1');
      svg.appendChild(tail);

      // 3D metallic cylindrical fuselage
      const fuselage = document.createElementNS(svgNS, 'path');
      fuselage.setAttribute(
        'd',
        'M20 3.5 C21.8 5 22.3 9.5 22.3 15 L21.7 28.5 L20 32.5 L18.3 28.5 L17.7 15 C17.7 9.5 18.2 5 20 3.5 Z'
      );
      fuselage.setAttribute('fill', 'url(#ws-plane3d-body)');
      fuselage.setAttribute('stroke', 'rgba(15,23,42,0.5)');
      fuselage.setAttribute('stroke-width', '0.55');
      svg.appendChild(fuselage);

      // Cockpit windshield glass
      const glass = document.createElementNS(svgNS, 'path');
      glass.setAttribute('d', 'M18.6 7.4 Q20 6.2 21.4 7.4 L21 8.4 Q20 7.6 19 8.4 Z');
      glass.setAttribute('fill', '#0F172A');
      svg.appendChild(glass);

      // Vertical tail fin spine
      const fin = document.createElementNS(svgNS, 'line');
      fin.setAttribute('x1', '20');
      fin.setAttribute('y1', '26.5');
      fin.setAttribute('x2', '20');
      fin.setAttribute('y2', '33');
      fin.setAttribute('stroke', '#38BDF8');
      fin.setAttribute('stroke-width', '1.4');
      fin.setAttribute('stroke-linecap', 'round');
      svg.appendChild(fin);

      // Port (red) & Starboard (green) wingtip nav lights
      const portLight = document.createElementNS(svgNS, 'circle');
      portLight.setAttribute('cx', '5.3');
      portLight.setAttribute('cy', '20.6');
      portLight.setAttribute('r', '1.2');
      portLight.setAttribute('fill', '#EF4444');
      svg.appendChild(portLight);

      const stbdLight = document.createElementNS(svgNS, 'circle');
      stbdLight.setAttribute('cx', '34.7');
      stbdLight.setAttribute('cy', '20.6');
      stbdLight.setAttribute('r', '1.2');
      stbdLight.setAttribute('fill', '#22C55E');
      svg.appendChild(stbdLight);

      const sunDot = document.createElementNS(svgNS, 'circle');
      sunDot.setAttribute('r', '1.8');
      sunDot.setAttribute('fill', '#FACC15');
      sunDot.setAttribute('opacity', '0');
      svg.appendChild(sunDot);
      planeSunDotRef.current = sunDot;

      wrapper.appendChild(pill);
      wrapper.appendChild(stem);
      wrapper.appendChild(svg);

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

      const marker = new Marker({
        element: wrapper,
        anchor: 'bottom',
        rotationAlignment: 'viewport',
        pitchAlignment: 'viewport',
      })
        .setLngLat(planeCoord)
        .addTo(map);
      marker.setOffset([0, 14]);
      planeMarkerRef.current = marker;
    } else {
      planeMarkerRef.current.setLngLat(planeCoord);
    }

    if (planeSvgRef.current) {
      planeSvgRef.current.style.transform = `rotate(${relativeRot}deg)`;
      // In Cockpit view, hide the aircraft icon so you look purely out the front windshield
      planeSvgRef.current.style.opacity = windowViewSide === 'COCKPIT' ? '0' : '1';
    }
    if (planeSunDotRef.current) {
      const ts = getCrossingTimestampMs(activeFlight, flightProgressPct);
      const sunElev = computeSunElevationDeg(planeCoord[1], planeCoord[0], ts);
      if (sunElev > -4) {
        const sunAz = computeSunAzimuthDeg(planeCoord[1], planeCoord[0], ts);
        const relRad = ((sunAz - heading) * Math.PI) / 180;
        const cx = 14 + Math.sin(relRad) * 11.2;
        const cy = 14 - Math.cos(relRad) * 11.2;
        planeSunDotRef.current.setAttribute('cx', cx.toFixed(1));
        planeSunDotRef.current.setAttribute('cy', cy.toFixed(1));
        planeSunDotRef.current.setAttribute('opacity', '0.85');
      } else {
        planeSunDotRef.current.setAttribute('opacity', '0');
      }
    }
    if (planeDotRef.current) {
      planeDotRef.current.style.backgroundColor = brandMeta.bg;
    }
    if (planeLabelPillRef.current && planeLabelStemRef.current) {
      const showLabel = planeLabelMode !== 'none';
      planeLabelPillRef.current.style.display = showLabel ? 'flex' : 'none';
      planeLabelStemRef.current.style.display = showLabel ? 'block' : 'none';
    }
    if (planeCallsignRef.current && planeCallsignRef.current.textContent !== labelText) {
      planeCallsignRef.current.textContent = labelText;
    }
    redrawSvgRoutes();
  }, [mapReady, styleRevision, activeFlight, tracksById, flightProgressPct, planeLabelMode, redrawSvgRoutes]);

  // Manage Origin / Destination Airport markers
  useEffect(() => {
    const map = mapRef.current;
    for (const m of airportMarkersRef.current) m.remove();
    airportMarkersRef.current = [];
    if (!map || !mapReady) return;

    if (!activeFlight) {
      const placed: Array<{ lat: number; lon: number }> = [];
      const markers: Marker[] = [];
      for (const f of flights) {
        const tooClose = placed.some(
          (p) => Math.hypot(p.lat - f.origin.lat, p.lon - f.origin.lon) < 2.8
        );
        if (tooClose) continue;
        placed.push({ lat: f.origin.lat, lon: f.origin.lon });

        const el = document.createElement('button');
        el.type = 'button';
        el.className =
          'inline-flex items-center px-2 py-0.5 rounded-full bg-white text-black text-[10.5px] font-bold shadow-lg hover:scale-105 transition cursor-pointer';
        el.textContent = f.origin.iata;

        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onSelectFlightRef.current(f);
        });
        markers.push(
          new Marker({ element: el, anchor: 'center' })
            .setLngLat([f.origin.lon, f.origin.lat])
            .addTo(map)
        );
      }
      airportMarkersRef.current = markers;
      return;
    }

    airportMarkersRef.current = [
      { apt: activeFlight.origin, isDest: false },
      { apt: activeFlight.destination, isDest: true },
    ].map(({ apt }) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', `Inspect ${apt.iata} (${apt.name}) live weather & METAR`);
      el.className = 'flex items-center gap-1.5 cursor-pointer select-none group';

      const dot = document.createElement('span');
      dot.className = 'w-2.5 h-2.5 rounded-full bg-black border-2 border-white shadow-md shrink-0';

      const badge = document.createElement('span');
      badge.className =
        'px-2 py-0.5 rounded-full bg-white text-black text-[10.5px] font-bold shadow-lg leading-tight whitespace-nowrap group-hover:scale-105 transition-transform';
      badge.textContent = apt.iata;

      el.appendChild(dot);
      el.appendChild(badge);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onUserPanRef.current();
        onSelectAirportRef.current?.(apt);
        // Smoothly zoom into the airport to reveal crisp vector runways & taxiways
        isProgrammaticMoveRef.current = true;
        map.flyTo({
          center: [apt.lon, apt.lat],
          zoom: 13.4,
          pitch: modeRef.current === '3d' ? 52 : 0,
          duration: 850,
          essential: true,
        });
      });

      return new Marker({ element: el, anchor: 'left' })
        .setLngLat([apt.lon, apt.lat])
        .setOffset([-5, 0])
        .addTo(map);
    });
  }, [mapReady, activeFlight, flights]);

  // Build POI DOM markers once per activeFlight (fast scrubber performance)
  useEffect(() => {
    const map = mapRef.current;
    for (const entry of poiMarkersRef.current.values()) {
      entry.marker.remove();
    }
    poiMarkersRef.current.clear();
    if (!map || !mapReady || !activeFlight) return;

    for (const poi of activeFlight.pois) {
      const container = document.createElement('div');
      container.className =
        'flex flex-col items-center cursor-pointer select-none transition-opacity duration-150';

      const label = document.createElement('div');
      label.textContent = poi.name.length > 22 ? `${poi.name.slice(0, 21)}…` : poi.name;

      const pin = document.createElement('div');
      pin.className = 'rounded-full border border-black shadow-md transition-all';

      container.appendChild(label);
      container.appendChild(pin);

      container.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onUserPanRef.current();
        onSelectPoiRef.current(poi);
        isProgrammaticMoveRef.current = true;
        map.flyTo({
          center: [poi.lon, poi.lat],
          zoom: Math.max(map.getZoom(), 9.8),
          pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 56 : 0,
          duration: 720,
          essential: true,
        });
      });

      const marker = new Marker({
        element: container,
        anchor: 'bottom',
      })
        .setLngLat([poi.lon, poi.lat])
        .setOffset([0, 5])
        .addTo(map);

      poiMarkersRef.current.set(poi.id, { poi, marker, container, label, pin });
    }
  }, [mapReady, activeFlight]);

  const nearbyPoiKey = useMemo(() => {
    if (!activeFlight) return '';
    return activeFlight.pois
      .filter((p) => Math.abs(p.progressPct - flightProgressPct) <= 9)
      .map((p) => p.id)
      .join(',');
  }, [activeFlight, flightProgressPct]);

  // Update POI pin visual states in-place when selection, scrubber proximity, or visibility changes
  useEffect(() => {
    if (!activeFlight) return;
    const nearbySet = new Set(nearbyPoiKey ? nearbyPoiKey.split(',') : []);
    const userSide = activeFlight.seat?.confirmedBeforeTakeoff
      ? activeFlight.seat.side
      : null;

    for (const [id, rec] of poiMarkersRef.current.entries()) {
      const { poi, marker, container, label, pin } = rec;
      const isSelected = id === selectedPoiId;
      const isNearby = nearbySet.has(id);
      // Always display full untruncated POI name when clicked/selected
      label.textContent = isSelected
        ? poi.name
        : poi.name.length > 22
        ? `${poi.name.slice(0, 21)}…`
        : poi.name;
      const isUsersSide = !userSide || poi.side === 'BOTH' || poi.side === userSide;
      const poiVis = poiVisibilityById?.[id];
      const isDimmed = Boolean(poiVis?.isDimmed);
      const isHighlightedNight = Boolean(poiVis?.isHighlightedNight);

      const dotBg = isHighlightedNight
        ? '#FACC15'
        : poi.side === 'LEFT'
        ? '#38BDF8'
        : poi.side === 'RIGHT'
        ? '#F59E0B'
        : '#34D399';

      container.style.opacity = isSelected
        ? '1'
        : isNearby
        ? '1'
        : isDimmed
        ? '0.32'
        : isUsersSide
        ? '0.96'
        : '0.38';
      container.style.zIndex = isSelected
        ? '20'
        : isNearby
        ? '14'
        : isHighlightedNight
        ? '9'
        : '5';

      const showLabel = isSelected || isNearby;
      label.style.display = showLabel ? 'block' : 'none';
      label.className = `mb-1 px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shadow-md ${
        isSelected
          ? 'bg-white text-black'
          : isNearby
          ? 'bg-[#0B0F17]/95 text-white border border-white/45'
          : isHighlightedNight
          ? 'bg-[#18181C]/95 text-[#FACC15] border border-[#FACC15]/40'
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
        ? '0 0 0 4px rgba(250, 204, 21, 0.28)'
        : 'none';
      marker.setOffset([0, Math.round(size / 2)]);
    }
  }, [activeFlight, selectedPoiId, nearbyPoiKey, poiVisibilityById]);

  // Fit route on initial load or when switching active flight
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
        const bounds = computeBoundsForFlight(activeFlight);
        if (bounds) {
          isProgrammaticMoveRef.current = true;
          map.fitBounds(bounds, {
            padding: getResponsivePadding(),
            pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 42 : 0,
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

    const coords = tracksById[activeFlight.id] ?? [];
    if (coords.length < 2) return;
    const { pos } = getPlanePosition(coords, progressRef.current);

    isProgrammaticMoveRef.current = true;
    map.flyTo({
      center: pos,
      zoom: Math.max(map.getZoom(), 10.6),
      pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 56 : 0,
      duration: 720,
      essential: true,
    });
  }, [mapReady, activeFlight, tracksById, focusPlaneNonce]);

  // Focus camera smoothly when POI is selected from Timeline/sheet
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeFlight) {
      lastFocusedPoiRef.current = selectedPoiId;
      return;
    }
    if (!selectedPoiId || lastFocusedPoiRef.current === selectedPoiId) {
      lastFocusedPoiRef.current = selectedPoiId;
      return;
    }
    lastFocusedPoiRef.current = selectedPoiId;
    if (selectedPoiId === '__origin__' || selectedPoiId === '__dest__') {
      const apt = selectedPoiId === '__origin__' ? activeFlight.origin : activeFlight.destination;
      isProgrammaticMoveRef.current = true;
      map.flyTo({
        center: [apt.lon, apt.lat],
        zoom: Math.max(map.getZoom(), 11),
        pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 56 : 0,
        duration: 720,
        essential: true,
      });
      return;
    }
    const poi = activeFlight.pois.find((p) => p.id === selectedPoiId);
    if (!poi) return;

    isProgrammaticMoveRef.current = true;
    map.flyTo({
      center: [poi.lon, poi.lat],
      zoom: Math.max(map.getZoom(), 9.8),
      pitch: modeRef.current === '3d' && !terrainUnavailableRef.current ? 56 : 0,
      duration: 720,
      essential: true,
    });
  }, [mapReady, activeFlight, selectedPoiId]);

  // InboundAir-style Atmospheric 3D Sky + Horizon Fog + Zoom-Adaptive Terrain Performance
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const applySkyAndTerrain = () => {
      const z = map.getZoom();
      const enableTerrain =
        mode === '3d' &&
        satelliteEnabled &&
        !terrainUnavailableRef.current &&
        qualityMode !== 'eco' &&
        (z >= 5.2 || Boolean(windowViewSide));

      try {
        if (enableTerrain) {
          const exag = qualityMode === 'high' ? 1.75 : 1.5;
          map.setTerrain({ source: 'terrain-dem', exaggeration: exag });
        } else {
          map.setTerrain(null);
        }
      } catch {
        // ignore if style mid-load
      }

      // Dynamic atmospheric sky dome reacting to solar elevation (Daylight / Golden Hour / Night)
      try {
        let skyColor = '#070B14';
        let horizonColor = '#162338';
        let fogColor = '#0B1220';

        if (satelliteEnabled && mode === '3d') {
          let sunElev = 32;
          if (activeFlight) {
            const coords = tracksById[activeFlight.id] ?? [];
            if (coords.length >= 2) {
              const { pos } = getPlanePosition(coords, flightProgressPct);
              const ts = getCrossingTimestampMs(activeFlight, flightProgressPct);
              sunElev = computeSunElevationDeg(pos[1], pos[0], ts);
            }
          }
          if (sunElev >= 10) {
            // Crisp daylight sky & misty horizon like InboundAir
            skyColor = '#3B6EA5';
            horizonColor = '#B8CDE0';
            fogColor = '#8FAAC4';
          } else if (sunElev >= -6) {
            // Warm golden-hour / twilight horizon like InboundAir Oahu approach
            skyColor = '#1E2542';
            horizonColor = '#E6A87C';
            fogColor = '#9D7B74';
          } else {
            // Deep starlit night sky
            skyColor = '#050814';
            horizonColor = '#121C30';
            fogColor = '#0A101E';
          }
        }

        (map as unknown as { setSky?: (sky: Record<string, unknown>) => void }).setSky?.({
          'sky-color': skyColor,
          'sky-horizon-blend': 0.55,
          'horizon-color': horizonColor,
          'horizon-fog-blend': 0.72,
          'fog-color': fogColor,
          'fog-ground-blend': satelliteEnabled && mode === '3d' ? 0.55 : 0.2,
          'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.85, 9, 0.45],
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
  }, [mapReady, styleRevision, mode, satelliteEnabled, qualityMode, windowViewSide, activeFlight, tracksById, flightProgressPct]);

  // True 5-Mode 3D Camera Suite: Left Window, Right Window, Cockpit, Chase & Auto Cinematic Pan
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeFlight || !windowViewSide) return;
    const coords = tracksById[activeFlight.id] ?? [];
    if (coords.length < 2) return;
    const { pos, nextPos } = getPlanePosition(coords, flightProgressPct);
    const heading = computeBearingDeg(pos, nextPos);
    const hdgRad = (heading * Math.PI) / 180;

    // Helper to offset camera center slightly along/across heading for true Cockpit & Chase angles
    const offsetPoint = (distDeg: number, bearingDeg: number): [number, number] => {
      const r = (bearingDeg * Math.PI) / 180;
      const dLat = Math.cos(r) * distDeg;
      const dLon = (Math.sin(r) * distDeg) / Math.max(0.25, Math.cos((pos[1] * Math.PI) / 180));
      return [pos[0] + dLon, pos[1] + dLat];
    };

    if (windowViewSide === 'AUTO') {
      // Smoothly pan & cycle across Chase -> Left Window -> Cockpit -> Right Window -> 360° Orbit
      let rafId = 0;
      const startTime = performance.now();

      const animateAuto = (now: number) => {
        const elapsedSec = (now - startTime) / 1000;
        const bearing = (heading + elapsedSec * 14) % 360;
        const zoomWave = 10.6 + Math.sin(elapsedSec * 0.4) * 0.7; // sweeping 9.9 -> 11.3 vistas
        const pitchWave = 68 + Math.cos(elapsedSec * 0.3) * 9; // 59° orbit -> 77° horizon
        isProgrammaticMoveRef.current = true;
        map.jumpTo({
          center: pos,
          zoom: zoomWave,
          pitch: pitchWave,
          bearing,
        });
        rafId = requestAnimationFrame(animateAuto);
      };
      rafId = requestAnimationFrame(animateAuto);
      return () => {
        cancelAnimationFrame(rafId);
      };
    }

    const lookBearing =
      windowViewSide === 'LEFT'
        ? (heading - 90 + 360) % 360
        : windowViewSide === 'RIGHT'
        ? (heading + 90) % 360
        : heading;

    const targetCenter: [number, number] =
      windowViewSide === 'COCKPIT'
        ? offsetPoint(0.035, heading) // true pilot's-eye front windshield view
        : windowViewSide === 'CHASE'
        ? offsetPoint(0.012, (heading + 180) % 360) // tight InboundAir-style chase behind the mini 3D plane
        : windowViewSide === 'LEFT'
        ? offsetPoint(0.032, (heading - 90 + 360) % 360) // zoomed-in port window terrain vista
        : offsetPoint(0.032, (heading + 90) % 360); // zoomed-in starboard window terrain vista

    const targetPitch =
      windowViewSide === 'COCKPIT'
        ? 84
        : windowViewSide === 'CHASE'
        ? 66
        : 76;
    const targetZoom =
      windowViewSide === 'COCKPIT'
        ? 12.6
        : windowViewSide === 'CHASE'
        ? 12.4
        : 12.2;

    // Suppress unused variable warning for hdgRad
    void hdgRad;

    isProgrammaticMoveRef.current = true;
    map.easeTo({
      center: targetCenter,
      zoom: targetZoom,
      pitch: targetPitch,
      bearing: lookBearing,
      duration: 600,
      essential: true,
    });
  }, [mapReady, activeFlight, tracksById, windowViewSide, flightProgressPct]);

  // Render optional translucent nearby live planes (adsb.lol, OFF by default)
  useEffect(() => {
    const map = mapRef.current;
    for (const m of nearbyPlaneMarkersRef.current) m.remove();
    nearbyPlaneMarkersRef.current = [];
    if (!map || !mapReady || !nearbyPlanes || nearbyPlanes.length === 0) return;

    const markers: Marker[] = [];
    for (const plane of nearbyPlanes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', `Nearby live plane ${plane.callsign}`);
      btn.className =
        'group flex flex-col items-center cursor-pointer opacity-45 hover:opacity-95 transition-opacity';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('class', 'w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]');
      svg.style.transform = `rotate(${plane.trackDeg - map.getBearing()}deg)`;
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute(
        'd',
        'M12 2 L14 9 L21 12.5 L21 14.5 L14 12.5 L13.4 18 L16 20 L16 21.5 L12 20.5 L8 21.5 L8 20 L10.6 18 L10 12.5 L3 14.5 L3 12.5 L10 9 Z'
      );
      p.setAttribute('fill', '#E2E8F0');
      svg.appendChild(p);
      btn.appendChild(svg);

      const tag = document.createElement('span');
      tag.textContent = plane.callsign;
      tag.className =
        'mt-0.5 px-1.5 py-0.5 rounded bg-black/75 border border-white/15 text-[9px] font-mono-tabular text-white/85 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity';
      btn.appendChild(tag);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectNearbyPlaneRef.current?.(plane);
      });

      const marker = new Marker({ element: btn, anchor: 'center' })
        .setLngLat([plane.lon, plane.lat])
        .addTo(map);
      markers.push(marker);
    }
    nearbyPlaneMarkersRef.current = markers;

    return () => {
      for (const m of nearbyPlaneMarkersRef.current) m.remove();
      nearbyPlaneMarkersRef.current = [];
    };
  }, [mapReady, styleRevision, nearbyPlanes]);

  // Continuous smooth 60fps follow during playback — zooms in closer on Climb & Approach!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeFlight || !followPlane) return;
    if (isProgrammaticMoveRef.current) return;
    const coords = tracksById[activeFlight.id] ?? [];
    if (coords.length < 2) return;
    const { pos } = getPlanePosition(coords, flightProgressPct);
    const cur = map.getCenter();
    const dLng = pos[0] - cur.lng;
    const dLat = pos[1] - cur.lat;

    // Automatically zoom in closer during Takeoff/Climb (< 16%) and Final Approach (> 84%)
    const isTerminalPhase = flightProgressPct < 16 || flightProgressPct > 84;
    const targetZoom = isTerminalPhase ? 10.8 : 9.1;
    const curZoom = map.getZoom();
    const nextZoom = curZoom + (targetZoom - curZoom) * 0.06;

    if (Math.abs(dLng) > 120) {
      map.jumpTo({ center: pos, zoom: nextZoom });
    } else {
      map.jumpTo({
        center: [cur.lng + dLng * 0.28, cur.lat + dLat * 0.28],
        zoom: nextZoom,
      });
    }
  }, [mapReady, activeFlight, tracksById, followPlane, flightProgressPct]);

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

  return (
    <div className="relative w-full h-full bg-[#05080F]">
      <div ref={containerRef} className="w-full h-full" />
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none z-[5]"
        aria-hidden="true"
      >
        <defs>
          <filter id="wsRouteGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
          {/* FlightDeck altitude gradient: Yellow/Green takeoff -> Cyan/Indigo cruise -> Cyan/Green/Yellow approach */}
          <linearGradient
            ref={svgAltGradRef}
            id="wsFlightDeckGrad"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="0"
            x2="100"
            y2="0"
          >
            <stop offset="0%" stopColor="#FACC15" />
            <stop offset="12%" stopColor="#4ADE80" />
            <stop offset="26%" stopColor="#22D3EE" />
            <stop offset="50%" stopColor="#6366F1" />
            <stop offset="74%" stopColor="#22D3EE" />
            <stop offset="88%" stopColor="#4ADE80" />
            <stop offset="100%" stopColor="#FACC15" />
          </linearGradient>
        </defs>
        {/* Home / Passport dotted light-grey/white upcoming flight arcs */}
        <path
          ref={svgInactiveGlowRef}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
          filter="url(#wsRouteGlow)"
          opacity="0.16"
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
        {/* Active flight FlightDeck altitude-gradient flown path behind plane */}
        <path
          ref={svgFlownGlowRef}
          fill="none"
          stroke="url(#wsFlightDeckGrad)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
          filter="url(#wsRouteGlow)"
          opacity="0.48"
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
    </div>
  );
};

export default EarthHybridMap;
