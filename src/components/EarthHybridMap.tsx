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
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FlightRecord, ScenicPOI } from '../types/flight';
import { loadCachedTopology } from '../utils/offlineStorage';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
  shortestAngleDiff,
} from '../utils/flightTrack';
import { getMapCallsign } from '../utils/flightDisplay';
import { getAirlineBrandMeta } from './AirlineEmblem';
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
  onZoomChange?: (zoom: number) => void;
  onFallbackToFlat2D?: (reason: string) => void;
  poiVisibilityById?: Record<string, PoiVisibilityEvaluation>;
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

function buildHybridStyle(initialMode: '3d' | '2d', initialSatellite: boolean): StyleSpecification {
  const is3D = initialMode === '3d';
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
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
      'vector-landmass': {
        type: 'geojson',
        data: EMPTY_FC,
      },
      'satellite-raster': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
      },
      'terrain-dem': {
        type: 'raster-dem',
        tiles: ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 14,
      },
      openfreemap: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
      },
      'inactive-routes': {
        type: 'geojson',
        data: EMPTY_FC,
      },
      'active-ahead-route': {
        type: 'geojson',
        data: EMPTY_FC,
      },
      'active-flown-route': {
        type: 'geojson',
        data: EMPTY_FC,
      },
    },
    terrain: is3D && initialSatellite ? { source: 'terrain-dem', exaggeration: 1.45 } : undefined,
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': '#05080F',
        },
      },
      {
        id: 'vector-landmass-fill',
        type: 'fill',
        source: 'vector-landmass',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#151B26',
        },
      },
      {
        id: 'vector-landmass-outline',
        type: 'line',
        source: 'vector-landmass',
        layout: {
          visibility: initialSatellite ? 'none' : 'visible',
        },
        paint: {
          'line-color': 'rgba(255, 255, 255, 0.14)',
          'line-width': 0.9,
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
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        layout: {
          visibility: is3D && initialSatellite ? 'visible' : 'none',
        },
        paint: {
          'hillshade-exaggeration': 0.36,
          'hillshade-shadow-color': 'rgba(0, 0, 0, 0.56)',
          'hillshade-highlight-color': 'rgba(255, 248, 228, 0.22)',
          'hillshade-accent-color': 'rgba(15, 23, 42, 0.3)',
        },
      },
      {
        id: 'country-borders',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'boundary',
        filter: ['<=', ['get', 'admin_level'], 4],
        paint: {
          'line-color': 'rgba(255, 255, 255, 0.28)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 8, 1.2],
          'line-dasharray': [3, 2],
        },
      },
      {
        id: 'water-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'water_name',
        minzoom: 2,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 8, 13],
          'text-letter-spacing': 0.14,
          'text-max-width': 8,
        },
        paint: {
          'text-color': 'rgba(191, 219, 254, 0.78)',
          'text-halo-color': 'rgba(5, 10, 20, 0.85)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'place-country-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        filter: ['==', ['get', 'class'], 'country'],
        maxzoom: 7,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 11, 6, 15],
          'text-letter-spacing': 0.08,
          'text-transform': 'uppercase',
          'text-max-width': 8,
        },
        paint: {
          'text-color': 'rgba(255, 255, 255, 0.86)',
          'text-halo-color': 'rgba(0, 0, 0, 0.85)',
          'text-halo-width': 1.8,
        },
      },
      {
        id: 'place-state-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        filter: ['==', ['get', 'class'], 'state'],
        minzoom: 4,
        maxzoom: 9,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 13],
          'text-letter-spacing': 0.06,
        },
        paint: {
          'text-color': 'rgba(226, 232, 240, 0.75)',
          'text-halo-color': 'rgba(0, 0, 0, 0.85)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'place-city-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        minzoom: 4,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 14],
          'text-padding': 4,
        },
        paint: {
          'text-color': '#FFFFFF',
          'text-halo-color': 'rgba(0, 0, 0, 0.88)',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'peak-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'mountain_peak',
        minzoom: 8,
        layout: {
          'text-field': [
            'concat',
            '▲ ',
            ['coalesce', ['get', 'name:en'], ['get', 'name']],
          ],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
          'text-padding': 3,
        },
        paint: {
          'text-color': '#FDE68A',
          'text-halo-color': 'rgba(0, 0, 0, 0.9)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'airport-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'aerodrome_label',
        minzoom: 7,
        layout: {
          'text-field': [
            'coalesce',
            ['get', 'iata'],
            ['get', 'name:en'],
            ['get', 'name'],
          ],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10.5,
        },
        paint: {
          'text-color': '#CBD5E1',
          'text-halo-color': 'rgba(0, 0, 0, 0.9)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'inactive-routes-layer',
        type: 'line',
        source: 'inactive-routes',
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#38BDF8',
          'line-opacity': ['coalesce', ['get', 'opacity'], 0.72],
          'line-width': ['coalesce', ['get', 'width'], 2.2],
          'line-dasharray': [2, 2.2],
        },
      },
      {
        id: 'active-ahead-casing',
        type: 'line',
        source: 'active-ahead-route',
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': 'rgba(0, 0, 0, 0.5)',
          'line-width': 5,
        },
      },
      {
        id: 'active-ahead-layer',
        type: 'line',
        source: 'active-ahead-route',
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': 'rgba(255, 255, 255, 0.9)',
          'line-width': 2.6,
          'line-dasharray': [2, 2],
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
          'line-color': '#FACC15',
          'line-opacity': 0.32,
          'line-width': 10,
          'line-blur': 3,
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
          'line-color': '#FACC15',
          'line-width': 4.5,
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
  onZoomChange,
  onFallbackToFlat2D,
  poiVisibilityById,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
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

  const isProgrammaticMoveRef = useRef(false);
  const lastFittedFlightIdRef = useRef<string | null>(null);
  const handledFitNonceRef = useRef(0);
  const handledFocusNonceRef = useRef(0);
  const handledZoomNonceRef = useRef(0);
  const lastFocusedPoiRef = useRef<string | null>(null);

  const airportMarkersRef = useRef<Marker[]>([]);
  const poiMarkersRef = useRef<Map<string, PoiMarkerRecord>>(new Map());
  const planeMarkerRef = useRef<Marker | null>(null);
  const planeSvgRef = useRef<SVGSVGElement | null>(null);
  const planeSunDotRef = useRef<SVGCircleElement | null>(null);
  const planeCallsignRef = useRef<HTMLSpanElement | null>(null);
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

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: buildHybridStyle(modeRef.current, satelliteRef.current),
        center: activeFlight ? initialCenter : [-118, 30],
        zoom: activeFlight ? (followPlane ? 9.5 : 5.2) : 2.1,
        pitch: modeRef.current === '3d' ? (activeFlight ? 44 : 18) : 0,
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

  // Populate local bundled landmass GeoJSON once so dark vector globe renders offline/instantly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let cancelled = false;
    loadCachedTopology(false).then((topo) => {
      if (cancelled || !topo) return;
      try {
        const topology = topo as Topology<{ countries: GeometryCollection }>;
        if (topology.objects?.countries) {
          const fc = feature(topology, topology.objects.countries) as unknown as GeoJSON.FeatureCollection;
          const src = map.getSource('vector-landmass') as GeoJSONSource | undefined;
          src?.setData(fc);
        }
      } catch {
        // ignore
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mapReady, styleRevision]);

  // Toggle between Satellite / Dark Vector and 3D / 2D seamlessly without remounting
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const use3D = mode === '3d' && !terrainUnavailable;

    try {
      if (map.getLayer('satellite-layer')) {
        map.setLayoutProperty('satellite-layer', 'visibility', satelliteEnabled ? 'visible' : 'none');
      }
      if (map.getLayer('vector-landmass-fill')) {
        map.setLayoutProperty('vector-landmass-fill', 'visibility', satelliteEnabled ? 'none' : 'visible');
      }
      if (map.getLayer('vector-landmass-outline')) {
        map.setLayoutProperty('vector-landmass-outline', 'visibility', satelliteEnabled ? 'none' : 'visible');
      }
      map.setProjection({ type: use3D ? 'globe' : 'mercator' });
      if (use3D && satelliteEnabled) {
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1.45 });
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
          opacity: activeFlight ? 0.22 : 0.62,
          width: activeFlight ? 1.5 : 2.6,
        },
        geometry: {
          type: 'LineString',
          coordinates: unwrapLineCoords(tracksById[f.id] ?? []),
        },
      })),
    });
  }, [mapReady, styleRevision, flights, activeFlight, tracksById]);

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
    const brandMeta = getAirlineBrandMeta(activeFlight.airlineCode, activeFlight.brandColor);

    if (!planeMarkerRef.current) {
      const wrapper = document.createElement('div');
      wrapper.className = 'flex items-center pointer-events-none select-none';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 28 28');
      svg.setAttribute(
        'class',
        'w-7 h-7 drop-shadow-[0_2px_6px_rgba(0,0,0,0.92)] transition-transform duration-75'
      );
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute(
        'd',
        'M14 2 L16.4 10.2 L25 14.2 L25 16.5 L16.2 14 L15.4 20.6 L18.5 23.2 L18.5 24.8 L14 23.5 L9.5 24.8 L9.5 23.2 L12.6 20.6 L11.8 14 L3 16.5 L3 14.2 L11.6 10.2 Z'
      );
      path.setAttribute('fill', '#FFFFFF');
      svg.appendChild(path);

      const sunDot = document.createElementNS(svgNS, 'circle');
      sunDot.setAttribute('r', '1.8');
      sunDot.setAttribute('fill', '#FACC15');
      sunDot.setAttribute('opacity', '0');
      svg.appendChild(sunDot);
      planeSunDotRef.current = sunDot;

      const pill = document.createElement('div');
      pill.className =
        'ml-1.5 px-2 py-0.5 rounded-full bg-white text-black shadow-lg flex items-center gap-1.5 whitespace-nowrap';
      const dot = document.createElement('span');
      dot.className = 'w-2.5 h-2.5 rounded-full shrink-0';
      const label = document.createElement('span');
      label.className = 'text-[10.5px] font-bold tracking-tight';

      pill.appendChild(dot);
      pill.appendChild(label);
      wrapper.appendChild(svg);
      wrapper.appendChild(pill);

      planeSvgRef.current = svg;
      planeDotRef.current = dot;
      planeCallsignRef.current = label;

      const marker = new Marker({
        element: wrapper,
        anchor: 'left',
        rotationAlignment: 'viewport',
        pitchAlignment: 'viewport',
      })
        .setLngLat(planeCoord)
        .addTo(map);
      marker.setOffset([-14, 0]);
      planeMarkerRef.current = marker;
    } else {
      planeMarkerRef.current.setLngLat(planeCoord);
    }

    if (planeSvgRef.current) {
      planeSvgRef.current.style.transform = `rotate(${relativeRot}deg)`;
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
    if (planeCallsignRef.current && planeCallsignRef.current.textContent !== callsign) {
      planeCallsignRef.current.textContent = callsign;
    }
  }, [mapReady, styleRevision, activeFlight, tracksById, flightProgressPct]);

  // Manage Origin / Destination Airport markers
  useEffect(() => {
    const map = mapRef.current;
    for (const m of airportMarkersRef.current) m.remove();
    airportMarkersRef.current = [];
    if (!map || !mapReady) return;

    if (!activeFlight) {
      airportMarkersRef.current = flights.map((f) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className =
          'px-2 py-0.5 rounded-md bg-white text-black text-[11px] font-bold shadow-md hover:scale-105 transition cursor-pointer';
        el.textContent = f.origin.iata;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onSelectFlightRef.current(f);
        });
        return new Marker({ element: el, anchor: 'center' })
          .setLngLat([f.origin.lon, f.origin.lat])
          .addTo(map);
      });
      return;
    }

    airportMarkersRef.current = [activeFlight.origin, activeFlight.destination].map((apt) => {
      const el = document.createElement('div');
      el.className = 'flex items-center gap-1.5 pointer-events-none select-none';

      const dot = document.createElement('span');
      dot.className =
        'w-3 h-3 rounded-full bg-black border-2 border-white shadow-md shrink-0';

      const badge = document.createElement('span');
      badge.className =
        'px-2 py-0.5 rounded-md bg-white text-black text-[11px] font-bold shadow-lg leading-tight';
      badge.textContent = apt.iata;

      el.appendChild(dot);
      el.appendChild(badge);

      return new Marker({ element: el, anchor: 'left' })
        .setLngLat([apt.lon, apt.lat])
        .setOffset([-6, 0])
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

  // Continuous smooth follow during scrubber playback when followPlane is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeFlight || !followPlane) return;
    if (isProgrammaticMoveRef.current) return;
    const coords = tracksById[activeFlight.id] ?? [];
    if (coords.length < 2) return;
    const { pos } = getPlanePosition(coords, flightProgressPct);
    map.setCenter(pos);
  }, [mapReady, activeFlight, tracksById, followPlane, flightProgressPct]);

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
    </div>
  );
};

export default EarthHybridMap;
