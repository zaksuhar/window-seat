import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import {
  Check,
  Copy,
  Download,
  Globe,
  Moon,
  Share2,
  X,
} from 'lucide-react';
import type { FlightRecord, ScenicPOI } from '../types/flight';
import { estimateFlightAltitude } from '../utils/altitude';
import { getKnownAircraftWindowLetters } from '../utils/flightDisplay';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
} from '../utils/flightTrack';
import { simplifyLandmarkName } from '../utils/landmarkNames';
import { WindowSeatLogo } from './WindowSeatLogo';

interface RealShareModalProps {
  flight: FlightRecord;
  spotlightPoi?: ScenicPOI | null;
  initialMapStyle?: 'satellite' | 'dark';
  onClose: () => void;
}

function formatDurationShort(totalMinutes: number): string {
  const m = Math.max(1, Math.round(totalMinutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const words = text.split(/\s+/);
  let acc = '';
  for (const w of words) {
    const candidate = acc ? `${acc} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      acc = candidate;
    } else {
      break;
    }
  }
  if (acc) return acc;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut.trim();
}

function lngLatToTileFloat(lon: number, lat: number, zoom: number): { fx: number; fy: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-84, Math.min(84, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { fx, fy };
}

function getTileUrl(style: 'satellite' | 'dark', z: number, x: number, y: number): string {
  const n = Math.pow(2, z);
  const wrappedX = ((x % n) + n) % n;
  const clampedY = Math.max(0, Math.min(n - 1, y));
  if (style === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${clampedY}/${wrappedX}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${clampedY}/${wrappedX}`;
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 3500);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function quadBezierPt(
  t: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number
): { x: number; y: number; angleRad: number } {
  const u = 1 - t;
  const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
  const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
  const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx);
  const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy);
  return { x, y, angleRad: Math.atan2(dy, dx) };
}

function buildShare3DStyle(
  isSatellite: boolean,
  isUrban: boolean,
  useTerrain3D: boolean,
  routeGeoJson: GeoJSON.FeatureCollection
): StyleSpecification {
  const urbanScale = 0.62;
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    light: {
      anchor: 'viewport',
      color: '#EBF4FF',
      intensity: 0.72,
      position: [1.5, 215, 40],
    },
    sky: {
      'sky-color': '#03060E',
      'horizon-color': isSatellite ? '#295180' : isUrban ? '#15243A' : '#1A3452',
      'fog-color': isSatellite ? '#0E1E33' : '#0B1524',
      'sky-horizon-blend': 0.45,
      'horizon-fog-blend': 0.65,
      'fog-ground-blend': 0.35,
    },
    sources: {
      'satellite-basemap': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
      },
      'dark-basemap': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ],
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
      'route-data': {
        type: 'geojson',
        data: routeGeoJson,
      },
    },
    layers: [
      {
        id: 'bg',
        type: 'background',
        paint: { 'background-color': isSatellite ? '#050B14' : '#070B12' },
      },
      {
        id: 'satellite-layer',
        type: 'raster',
        source: 'satellite-basemap',
        layout: {
          visibility: isSatellite ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.16,
          'raster-saturation': 0.24,
          'raster-brightness-min': 0.02,
          'raster-brightness-max': 0.98,
        },
      },
      {
        id: 'dark-base-layer',
        type: 'raster',
        source: 'dark-basemap',
        layout: {
          visibility: isSatellite ? 'none' : 'visible',
        },
        paint: {
          'raster-opacity': 0.88,
          'raster-brightness-min': 0.03,
          'raster-brightness-max': 0.48,
          'raster-contrast': 0.28,
        },
      },
      {
        id: 'dark-water',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'water',
        layout: {
          visibility: isSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#030710',
        },
      },
      {
        id: 'dark-park',
        type: 'fill',
        source: 'openfreemap-vector',
        'source-layer': 'park',
        layout: {
          visibility: isSatellite ? 'none' : 'visible',
        },
        paint: {
          'fill-color': '#0C1A17',
          'fill-opacity': 0.72,
        },
      },
      {
        id: 'dark-roads',
        type: 'line',
        source: 'openfreemap-vector',
        'source-layer': 'transportation',
        minzoom: 9,
        layout: {
          visibility: isSatellite ? 'none' : 'visible',
        },
        paint: {
          'line-color': '#233248',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.5],
          'line-opacity': 0.74,
        },
      },
      {
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        layout: {
          visibility: useTerrain3D ? 'visible' : 'none',
        },
        paint: {
          'hillshade-illumination-direction': 315,
          'hillshade-exaggeration': isSatellite ? 0.38 : 0.86,
          'hillshade-shadow-color': '#02050B',
          'hillshade-highlight-color': isSatellite ? '#FFFFFF' : '#93C5FD',
          'hillshade-accent-color': '#25415E',
        },
      },
      {
        id: 'city-3d-buildings',
        type: 'fill-extrusion',
        source: 'openfreemap-vector',
        'source-layer': 'building',
        minzoom: 11,
        filter: ['!', ['has', 'hide_3d']],
        layout: {
          visibility: isUrban ? 'visible' : 'none',
        },
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 14],
            0,
            isSatellite ? '#1E293B' : '#141C28',
            70,
            isSatellite ? '#334155' : '#223044',
            180,
            isSatellite ? '#64748B' : '#384F6E',
            320,
            isSatellite ? '#CBD5E1' : '#7FA6D6',
            395,
            isSatellite ? '#F1F5F9' : '#D6EAFF',
          ],
          'fill-extrusion-height': [
            '*',
            ['coalesce', ['get', 'render_height'], 14],
            urbanScale,
          ],
          'fill-extrusion-base': [
            '*',
            ['coalesce', ['get', 'render_min_height'], 0],
            urbanScale,
          ],
          'fill-extrusion-opacity': isSatellite ? 0.72 : 0.96,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'route-glow',
        type: 'line',
        source: 'route-data',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: {
          'line-color': '#38BDF8',
          'line-width': 8,
          'line-opacity': 0.34,
          'line-blur': 4,
        },
      },
      {
        id: 'route-line',
        type: 'line',
        source: 'route-data',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: {
          'line-color': '#38BDF8',
          'line-width': 2.4,
          'line-dasharray': [2.2, 1.8],
          'line-opacity': 0.95,
        },
      },
    ],
  };
}

export const RealShareModal: React.FC<RealShareModalProps> = ({
  flight,
  spotlightPoi = null,
  initialMapStyle = 'satellite',
  onClose,
}) => {
  const [mapStyle, setMapStyle] = useState<'satellite' | 'dark'>(initialMapStyle);
  const [statusBadge, setStatusBadge] = useState<
    'shared-link' | 'copied' | 'copy-error' | 'saved' | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [poiMapReady, setPoiMapReady] = useState(false);

  const poiMapContainerRef = useRef<HTMLDivElement | null>(null);
  const poiMapRef = useRef<MapLibreMap | null>(null);
  const poiPinRef = useRef<HTMLDivElement | null>(null);

  const recommendedSide = flight.aiOverview.recommendedSide;
  const knownWindowLetters = getKnownAircraftWindowLetters(flight);
  const bestLetter = knownWindowLetters
    ? recommendedSide === 'LEFT'
      ? knownWindowLetters.left
      : knownWindowLetters.right
    : null;
  const leftRating = flight.aiOverview.leftRating;
  const rightRating = flight.aiOverview.rightRating;
  const winningRating = recommendedSide === 'LEFT' ? leftRating : rightRating;

  const trackCoords = useMemo(() => buildFlightTrackCoords(flight), [flight]);

  const routeGeoJson = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: trackCoords,
          },
        },
      ],
    }),
    [trackCoords]
  );

  const poi3DSpec = useMemo(() => {
    if (!spotlightPoi) return null;
    const lower = spotlightPoi.name.toLowerCase();
    const isPolar = Math.abs(spotlightPoi.lat) >= 64;
    const isSkyscraper =
      /\b(empire state|one world trade|willis tower|sears tower|burj khalifa|eiffel tower|space needle|cn tower|transamerica|chrysler building)\b/.test(
        lower
      );
    const isUrban =
      isSkyscraper ||
      spotlightPoi.category === 'Skyline' ||
      spotlightPoi.category === 'Monument' ||
      /\b(statue of liberty|skyline|downtown|stadium|field|arena|opera house|bridge|tower|manhattan|midtown)\b/.test(
        lower
      );
    const isMountain =
      spotlightPoi.category === 'Mountain' ||
      spotlightPoi.category === 'Volcano' ||
      spotlightPoi.category === 'Glacier' ||
      spotlightPoi.category === 'Canyon' ||
      /\b(mount |mt\.?\s|peak|volcano|glacier|canyon|alps|rockies|sierra|teton|matterhorn|fuji|rainier|denali|kilimanjaro|everest|yosemite|grand canyon)\b/.test(
        lower
      );

    // Only apply 30m DEM terrain relief to genuine topographic landmarks;
    // coastal/island/harbor/urban monuments distort badly under coarse DEM tiles.
    const useTerrain3D = isMountain && !isUrban;

    const { pos } = getPlanePosition(trackCoords, spotlightPoi.progressPct);
    const rawBrng = computeBearingDeg(pos, [spotlightPoi.lon, spotlightPoi.lat]);
    const bearing = Number.isFinite(rawBrng) ? rawBrng : 315;
    const isEmpireState = /empire state/i.test(spotlightPoi.name);

    return {
      center: [spotlightPoi.lon, spotlightPoi.lat] as [number, number],
      zoom: isPolar
        ? 7.6
        : isSkyscraper
        ? 14.55
        : isUrban
        ? 13.4
        : useTerrain3D
        ? 10.2
        : 11.4,
      pitch: isSkyscraper ? 56 : isUrban ? 50 : useTerrain3D ? 59 : 44,
      bearing,
      padTop: isSkyscraper ? 48 : isUrban ? 24 : useTerrain3D ? 34 : 18,
      isUrban,
      useTerrain3D,
      terrainExag: useTerrain3D ? 1.85 : 0,
      pinLiftMeters: isEmpireState ? 444 * 0.62 : 0,
    };
  }, [spotlightPoi, trackCoords]);

  // Mount Live 3D MapLibre Renderer for POI Share Mode
  useEffect(() => {
    if (!spotlightPoi || !poi3DSpec || !poiMapContainerRef.current) {
      setPoiMapReady(false);
      return;
    }
    let cancelled = false;
    let map: MapLibreMap | null = null;
    let orbitTimer: number | null = null;
    let orbitDir = 1;

    (async () => {
      try {
        const mod = await import('maplibre-gl');
        if (cancelled || !poiMapContainerRef.current) return;

        map = new mod.Map({
          container: poiMapContainerRef.current,
          attributionControl: false,
          interactive: true,
          dragPan: false,
          scrollZoom: false,
          doubleClickZoom: false,
          maxPitch: 76,
          pixelRatio: Math.min(window.devicePixelRatio || 2, 2),
          canvasContextAttributes: {
            preserveDrawingBuffer: true,
          },
          center: poi3DSpec.center,
          zoom: poi3DSpec.zoom,
          pitch: poi3DSpec.pitch,
          bearing: poi3DSpec.bearing,
          style: buildShare3DStyle(
            mapStyle === 'satellite',
            poi3DSpec.isUrban,
            poi3DSpec.useTerrain3D,
            routeGeoJson
          ),
        });

        poiMapRef.current = map;
        if (poi3DSpec.padTop > 0) {
          map.setPadding({ top: poi3DSpec.padTop, bottom: 0, left: 0, right: 0 });
        }

        const DEG = Math.PI / 180;
        const FOV_RAD = 0.6435011087932844;
        const syncPin = () => {
          if (!map || !poiPinRef.current) return;
          const pt = map.project(poi3DSpec.center);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
          let liftPx = 0;
          if (poi3DSpec.pinLiftMeters > 0) {
            const h = poiMapContainerRef.current?.clientHeight || 260;
            const z = map.getZoom();
            const p = map.getPitch();
            const camDist = (0.5 / Math.tan(FOV_RAD / 2)) * h;
            const worldSize = 512 * Math.pow(2, z);
            const pxPerMeter =
              worldSize / (40075016.68557849 * Math.max(0.2, Math.cos(poi3DSpec.center[1] * DEG)));
            const zPx = poi3DSpec.pinLiftMeters * pxPerMeter;
            const yEye = zPx * Math.sin(p * DEG);
            const zEye = Math.max(40, camDist - zPx * Math.cos(p * DEG));
            liftPx = (yEye / zEye) * camDist;
          }
          const finalY = Math.max(20, pt.y - liftPx);
          poiPinRef.current.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${finalY.toFixed(
            1
          )}px, 0) translate(-50%, -50%)`;
          poiPinRef.current.style.opacity = '1';
        };

        map.on('render', syncPin);
        map.on('move', syncPin);
        map.on('idle', () => {
          if (!cancelled) setPoiMapReady(true);
          syncPin();
        });

        map.on('load', () => {
          if (cancelled || !map) return;
          if (poi3DSpec.useTerrain3D && poi3DSpec.terrainExag > 0) {
            try {
              map.setTerrain({
                source: 'terrain-dem',
                exaggeration: poi3DSpec.terrainExag,
              });
            } catch {
              // ignore if DEM unavailable
            }
          }
          setPoiMapReady(true);
          syncPin();

          const prefersReducedMotion =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const stepOrbit = () => {
            if (cancelled || !map || prefersReducedMotion) return;
            const targetBrng = poi3DSpec.bearing + orbitDir * 14;
            orbitDir *= -1;
            map.easeTo({
              center: poi3DSpec.center,
              bearing: targetBrng,
              pitch: poi3DSpec.pitch,
              zoom: poi3DSpec.zoom,
              duration: 5400,
              easing: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
            });
            orbitTimer = window.setTimeout(stepOrbit, 5550);
          };
          if (!prefersReducedMotion) {
            orbitTimer = window.setTimeout(stepOrbit, 650);
          }
        });
      } catch {
        setPoiMapReady(false);
      }
    })();

    return () => {
      cancelled = true;
      if (orbitTimer !== null) window.clearTimeout(orbitTimer);
      poiMapRef.current = null;
      if (map) {
        try {
          map.remove();
        } catch {
          // ignore
        }
      }
    };
    // Intentionally re-sync Satellite vs Dark via layer toggles below without remounting WebGL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotlightPoi?.id, poi3DSpec, routeGeoJson]);

  // Instantaneous Satellite <-> Dark toggle on the live 3D POI WebGL map
  useEffect(() => {
    const map = poiMapRef.current;
    if (!map || !poi3DSpec) return;
    const isSat = mapStyle === 'satellite';
    const setVis = (layerId: string, visible: boolean) => {
      try {
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
        }
      } catch {
        // style still loading
      }
    };
    setVis('satellite-layer', isSat);
    setVis('dark-base-layer', !isSat);
    setVis('dark-water', !isSat);
    setVis('dark-park', !isSat);
    setVis('dark-roads', !isSat);
    setVis('terrain-hillshade', poi3DSpec.useTerrain3D);
    setVis('city-3d-buildings', poi3DSpec.isUrban);
    try {
      if (map.getLayer('terrain-hillshade')) {
        map.setPaintProperty('terrain-hillshade', 'hillshade-exaggeration', isSat ? 0.38 : 0.86);
        map.setPaintProperty(
          'terrain-hillshade',
          'hillshade-highlight-color',
          isSat ? '#FFFFFF' : '#93C5FD'
        );
      }
      if (map.getLayer('city-3d-buildings')) {
        map.setPaintProperty('city-3d-buildings', 'fill-extrusion-opacity', isSat ? 0.72 : 0.96);
      }
      map.triggerRepaint();
    } catch {
      // ignore
    }
  }, [mapStyle, poi3DSpec, poiMapReady]);

  // Backdrop geospatial mosaic (used for Overview Satellite mode & instant POI fallback)
  const backdropCoords = useMemo(() => {
    if (spotlightPoi) {
      const isPolar = Math.abs(spotlightPoi.lat) >= 64;
      const isMtn =
        spotlightPoi.category === 'Mountain' ||
        spotlightPoi.category === 'Volcano' ||
        spotlightPoi.category === 'Glacier';
      return {
        lat: spotlightPoi.lat,
        lon: spotlightPoi.lon,
        zoom: isPolar ? 7 : isMtn ? 11 : 13,
      };
    }
    const midPt = getPlanePosition(trackCoords, 50).pos;
    const dist = flight.distanceMiles || 800;
    const corridorZoom = dist > 3500 ? 3 : dist > 1600 ? 4 : dist > 600 ? 5 : 6;
    return {
      lat: midPt[1],
      lon: midPt[0],
      zoom: corridorZoom,
    };
  }, [flight.distanceMiles, spotlightPoi, trackCoords]);

  const previewTiles = useMemo(() => {
    const { fx, fy } = lngLatToTileFloat(
      backdropCoords.lon,
      backdropCoords.lat,
      backdropCoords.zoom
    );
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    const offsetXPct = (fx - cx) * 100;
    const offsetYPct = (fy - cy) * 100;
    const grid: Array<{ key: string; dx: number; dy: number; url: string }> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        grid.push({
          key: `${mapStyle}-${backdropCoords.zoom}-${cx + dx}-${cy + dy}`,
          dx,
          dy,
          url: getTileUrl(mapStyle, backdropCoords.zoom, cx + dx, cy + dy),
        });
      }
    }
    return { grid, offsetXPct, offsetYPct };
  }, [backdropCoords, mapStyle]);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://zaksuhar.github.io/window-seat/';
    const u = new URL(window.location.origin + window.location.pathname);
    u.searchParams.set('from', flight.origin.iata);
    u.searchParams.set('to', flight.destination.iata);
    if (flight.seat?.code) {
      u.searchParams.set('seat', flight.seat.code);
    }
    if (spotlightPoi) {
      u.searchParams.set('poi', simplifyLandmarkName(spotlightPoi.name));
    }
    return u.toString();
  }, [flight, spotlightPoi]);

  const leftHighlights = useMemo(() => {
    const names = flight.pois
      .filter((p) => p.side === 'LEFT' || p.side === 'BOTH')
      .slice(0, 2)
      .map((p) => simplifyLandmarkName(p.name));
    return names.length > 0 ? names.join(', ') : 'Horizon & cloudscape views';
  }, [flight.pois]);

  const rightHighlights = useMemo(() => {
    const names = flight.pois
      .filter((p) => p.side === 'RIGHT' || p.side === 'BOTH')
      .slice(0, 2)
      .map((p) => simplifyLandmarkName(p.name));
    return names.length > 0 ? names.join(', ') : 'Horizon & cloudscape views';
  }, [flight.pois]);

  const cleanPoiTitle = spotlightPoi ? simplifyLandmarkName(spotlightPoi.name) : null;

  const shareText = useMemo(() => {
    if (spotlightPoi && cleanPoiTitle) {
      const sideWord =
        spotlightPoi.side === 'BOTH'
          ? 'both windows'
          : `the ${spotlightPoi.side.toLowerCase()} window`;
      return `${cleanPoiTitle} from ${sideWord} on ${flight.origin.iata} → ${flight.destination.iata} (${flight.origin.city} to ${flight.destination.city}) via Window Seat`;
    }
    return `${flight.origin.iata} → ${flight.destination.iata}: Sit ${
      recommendedSide === 'LEFT' ? '← Left' : 'Right →'
    }${bestLetter ? ` (Window ${bestLetter})` : ''} · ${winningRating.toFixed(1)}/10 best rating · ${
      flight.pois.length
    } sights on Window Seat`;
  }, [bestLetter, cleanPoiTitle, flight, recommendedSide, spotlightPoi, winningRating]);

  const flashBadge = (kind: 'shared-link' | 'copied' | 'copy-error' | 'saved') => {
    setStatusBadge(kind);
    window.setTimeout(() => {
      setStatusBadge((curr) => (curr === kind ? null : curr));
    }, 2400);
  };

  const activeSide = spotlightPoi?.side ?? recommendedSide;
  const sideColorHex =
    activeSide === 'LEFT' ? '#38BDF8' : activeSide === 'RIGHT' ? '#FF9F0A' : '#30D158';

  const sideArrowLabel =
    activeSide === 'LEFT' ? '← Left' : activeSide === 'RIGHT' ? 'Right →' : '↔ Both';

  /**
   * Renders a crisp 1080x1080 (1:1 Square) Retina PNG for easy social sharing:
   * - POI Mode: composites the live pitched 3D MapLibre WebGL canvas of that POI + Landmark Name + Airport-Code Route
   * - Flight Overview Mode: renders the square Flight Overview card with Satellite/Dark stage, glowing curved Flight Path arc + colored POI dots, Best Rating, # of POIs, and Left vs Right score boxes
   */
  const renderCardBlob = useCallback(async (): Promise<Blob | null> => {
    const W = 1080;
    const H = 1080;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const fontStack = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';

    drawRoundedRect(ctx, 0, 0, W, H, 44);
    ctx.fillStyle = '#090C12';
    ctx.fill();
    ctx.save();
    drawRoundedRect(ctx, 0, 0, W, H, 44);
    ctx.clip();

    const drawTileMosaic = async (bannerH: number) => {
      const { fx, fy } = lngLatToTileFloat(
        backdropCoords.lon,
        backdropCoords.lat,
        backdropCoords.zoom
      );
      const cx = Math.floor(fx);
      const cy = Math.floor(fy);
      const tileDrawSize = 420;
      const centerPxX = W * 0.5 - (fx - cx) * tileDrawSize;
      const centerPxY = bannerH * 0.5 - (fy - cy) * tileDrawSize;

      const jobs: Array<Promise<{ img: HTMLImageElement | null; dx: number; dy: number }>> = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const url = getTileUrl(mapStyle, backdropCoords.zoom, cx + dx, cy + dy);
          jobs.push(loadCorsImage(url).then((img) => ({ img, dx, dy })));
        }
      }
      const tiles = await Promise.all(jobs);
      for (const t of tiles) {
        if (t.img) {
          ctx.drawImage(
            t.img,
            centerPxX + t.dx * tileDrawSize,
            centerPxY + t.dy * tileDrawSize,
            tileDrawSize + 1,
            tileDrawSize + 1
          );
        }
      }
    };

    const drawEmblem = (x: number, y: number, size: number) => {
      drawRoundedRect(ctx, x, y, size, size, Math.round(size * 0.26));
      ctx.fillStyle = '#05070B';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const ecx = x + size * 0.5;
      const ecy = y + size * 0.5;
      const winW = size * 0.44;
      const winH = size * 0.62;
      drawRoundedRect(ctx, ecx - winW / 2, ecy - winH / 2, winW, winH, winW / 2);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(ecx - winW * 0.34, ecy + winH * 0.18);
      ctx.lineTo(ecx, ecy - winH * 0.08);
      ctx.lineTo(ecx + winW * 0.34, ecy + winH * 0.18);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };

    if (spotlightPoi && cleanPoiTitle) {
      // === MODE A: 1:1 SQUARE 3D POI SHARE CARD ===
      const BANNER_H = 740;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, BANNER_H);
      ctx.clip();
      ctx.fillStyle = mapStyle === 'satellite' ? '#07111E' : '#060A12';
      ctx.fillRect(0, 0, W, BANNER_H);

      let drewWebGL3D = false;
      let drawRect: { dx: number; dy: number; dw: number; dh: number } | null = null;
      const liveMap = poiMapRef.current;
      if (liveMap) {
        try {
          liveMap.triggerRepaint();
          const glCanvas = liveMap.getCanvas();
          if (glCanvas && glCanvas.width > 0 && glCanvas.height > 0) {
            const scale = Math.max(W / glCanvas.width, BANNER_H / glCanvas.height);
            const dw = glCanvas.width * scale;
            const dh = glCanvas.height * scale;
            const dx = (W - dw) * 0.5;
            const dy = (BANNER_H - dh) * 0.5;
            ctx.drawImage(glCanvas, dx, dy, dw, dh);
            drawRect = { dx, dy, dw, dh };
            drewWebGL3D = true;
          }
        } catch {
          drewWebGL3D = false;
        }
      }

      if (!drewWebGL3D) {
        await drawTileMosaic(BANNER_H);
      }

      const fade = ctx.createLinearGradient(0, BANNER_H * 0.58, 0, BANNER_H);
      fade.addColorStop(0, 'rgba(9, 12, 18, 0)');
      fade.addColorStop(0.76, 'rgba(9, 12, 18, 0.58)');
      fade.addColorStop(1, '#090C12');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, W, BANNER_H);

      // Center 3D Pin on canvas (aligned to cover-crop transform)
      let pinCanvasX = W * 0.5;
      let pinCanvasY = BANNER_H * 0.5;
      if (drewWebGL3D && liveMap && poi3DSpec && drawRect) {
        const cont = poiMapContainerRef.current;
        const pt = liveMap.project(poi3DSpec.center);
        if (cont && cont.clientWidth > 0 && cont.clientHeight > 0) {
          pinCanvasX = drawRect.dx + (pt.x / cont.clientWidth) * drawRect.dw;
          pinCanvasY = Math.max(
            54,
            Math.min(BANNER_H - 54, drawRect.dy + (pt.y / cont.clientHeight) * drawRect.dh)
          );
        }
      }

      ctx.beginPath();
      ctx.arc(pinCanvasX, pinCanvasY, 22, 0, Math.PI * 2);
      ctx.fillStyle = `${sideColorHex}44`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pinCanvasX, pinCanvasY, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = sideColorHex;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.restore();

      // Top-left Route Pill
      const routePill = `${flight.origin.iata} → ${flight.destination.iata}`;
      ctx.font = `800 24px ${fontStack}`;
      const rpW = ctx.measureText(routePill).width + 44;
      drawRoundedRect(ctx, 40, 34, rpW, 50, 25);
      ctx.fillStyle = 'rgba(7, 10, 16, 0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(routePill, 62, 67);

      // Top-right Window Side Pill (with directional arrow)
      const sidePill = `${sideArrowLabel} Window`;
      ctx.font = `800 23px ${fontStack}`;
      const spW = ctx.measureText(sidePill).width + 44;
      drawRoundedRect(ctx, W - 40 - spW, 34, spW, 50, 25);
      ctx.fillStyle = 'rgba(7, 10, 16, 0.84)';
      ctx.fill();
      ctx.strokeStyle = `${sideColorHex}88`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = sideColorHex;
      ctx.fillText(sidePill, W - 40 - spW + 22, 67);

      // Body: Emblem + Landmark Name + Single-Line Airport-Code Route
      const bodyY = BANNER_H + 34;
      drawEmblem(48, bodyY, 88);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 44px ${fontStack}`;
      ctx.fillText(fitCanvasText(ctx, cleanPoiTitle, W - 210), 158, bodyY + 42);

      const altStr = estimateFlightAltitude(flight, spotlightPoi.progressPct).formattedFt;
      const subLine = `${flight.origin.iata} → ${flight.destination.iata} · ${formatDurationShort(
        spotlightPoi.etaMinutes
      )} · ${altStr}`;
      ctx.fillStyle = '#9CA3AF';
      ctx.font = `600 25px ${fontStack}`;
      ctx.fillText(fitCanvasText(ctx, subLine, W - 210), 158, bodyY + 80);

      // Bottom flight progress bar with POI dots
      const trackX = 54;
      const trackW = W - 108;
      const trackY = H - 110;
      drawRoundedRect(ctx, trackX, trackY - 4, trackW, 8, 4);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fill();

      const grad = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
      grad.addColorStop(0, '#34D399');
      grad.addColorStop(0.5, '#38BDF8');
      grad.addColorStop(1, '#FBBF24');
      const frac = Math.max(0.06, Math.min(1, spotlightPoi.progressPct / 100));
      drawRoundedRect(ctx, trackX, trackY - 4, trackW * frac, 8, 4);
      ctx.fillStyle = grad;
      ctx.fill();

      for (const p of flight.pois) {
        const px = trackX + (Math.max(3, Math.min(97, p.progressPct)) / 100) * trackW;
        const isSpot = p.id === spotlightPoi.id;
        ctx.beginPath();
        ctx.arc(px, trackY, isSpot ? 11 : 6.5, 0, Math.PI * 2);
        ctx.fillStyle = isSpot
          ? '#FFFFFF'
          : p.side === 'LEFT'
          ? '#38BDF8'
          : p.side === 'RIGHT'
          ? '#FF9F0A'
          : '#30D158';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#090C12';
        ctx.stroke();
      }

      ctx.font = `700 20px ${fontStack}`;
      ctx.fillStyle = '#9CA3AF';
      ctx.fillText(flight.origin.iata, trackX, trackY + 46);
      ctx.fillStyle = '#38BDF8';
      const brandTxt = 'Window Seat · 3D Flight Guide';
      const brandW = ctx.measureText(brandTxt).width;
      ctx.fillText(brandTxt, W * 0.5 - brandW * 0.5, trackY + 46);
      ctx.fillStyle = '#9CA3AF';
      const destW = ctx.measureText(flight.destination.iata).width;
      ctx.fillText(flight.destination.iata, trackX + trackW - destW, trackY + 46);
    } else {
      // === MODE B: 1:1 SQUARE FLIGHT OVERVIEW CARD ===
      const STAGE_H = 500;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, STAGE_H);
      ctx.clip();

      if (mapStyle === 'satellite') {
        ctx.fillStyle = '#07111E';
        ctx.fillRect(0, 0, W, STAGE_H);
        await drawTileMosaic(STAGE_H);
        ctx.fillStyle = 'rgba(6, 10, 18, 0.52)';
        ctx.fillRect(0, 0, W, STAGE_H);
      } else {
        const bgGrad = ctx.createLinearGradient(0, 0, 0, STAGE_H);
        bgGrad.addColorStop(0, '#060A13');
        bgGrad.addColorStop(0.55, '#0B1426');
        bgGrad.addColorStop(1, '#090C12');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, STAGE_H);

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.lineWidth = 1.5;
        for (let gx = 120; gx < W; gx += 140) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, STAGE_H);
          ctx.stroke();
        }
        for (let gy = 95; gy < STAGE_H; gy += 100) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(W, gy);
          ctx.stroke();
        }
      }

      const stageFade = ctx.createLinearGradient(0, STAGE_H * 0.65, 0, STAGE_H);
      stageFade.addColorStop(0, 'rgba(9, 12, 18, 0)');
      stageFade.addColorStop(1, '#090C12');
      ctx.fillStyle = stageFade;
      ctx.fillRect(0, 0, W, STAGE_H);

      // Top Pills on Flight Path Stage
      const topLeftTxt = `3D Flight Path · ${formatDurationShort(flight.durationMinutes)}`;
      ctx.font = `700 22px ${fontStack}`;
      const tlW = ctx.measureText(topLeftTxt).width + 40;
      drawRoundedRect(ctx, 40, 34, tlW, 46, 23);
      ctx.fillStyle = 'rgba(6, 9, 15, 0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(topLeftTxt, 60, 64);

      const bestPillTxt = `${winningRating.toFixed(1)} Best · ${
        recommendedSide === 'LEFT' ? '← Left' : 'Right →'
      }`;
      ctx.font = `800 22px ${fontStack}`;
      const bpW = ctx.measureText(bestPillTxt).width + 42;
      drawRoundedRect(ctx, W - 40 - bpW, 34, bpW, 46, 23);
      ctx.fillStyle = 'rgba(16, 46, 36, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#34D399';
      ctx.fillText(bestPillTxt, W - 40 - bpW + 21, 64);

      // Curved Flight Path Arc + Color-Coded POI Dots + Origin / Destination Pills
      const x0 = 112;
      const y0 = 368;
      const cx = W * 0.5;
      const cy = 122;
      const x1 = W - 112;
      const y1 = 358;

      // Soft glow behind arc
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // Main dashed gradient flight arc
      const arcGrad = ctx.createLinearGradient(x0, 0, x1, 0);
      arcGrad.addColorStop(0, '#34D399');
      arcGrad.addColorStop(0.5, '#38BDF8');
      arcGrad.addColorStop(1, '#FBBF24');
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.strokeStyle = arcGrad;
      ctx.lineWidth = 6.5;
      ctx.setLineDash([12, 11]);
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // Origin & Destination Endpoint Dots + White IATA Pills
      for (const ep of [
        { x: x0, y: y0, code: flight.origin.iata },
        { x: x1, y: y1, code: flight.destination.iata },
      ]) {
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();

        ctx.font = `800 22px ${fontStack}`;
        const pw = ctx.measureText(ep.code).width + 34;
        drawRoundedRect(ctx, ep.x - pw / 2, ep.y + 24, pw, 40, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.fillStyle = '#000000';
        ctx.fillText(ep.code, ep.x - pw / 2 + 17, ep.y + 51);
      }

      // Colored POI Dots along the curved Flight Path
      for (const p of flight.pois) {
        const t = Math.max(0.08, Math.min(0.92, p.progressPct / 100));
        const pt = quadBezierPt(t, x0, y0, cx, cy, x1, y1);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 8, 0, Math.PI * 2);
        ctx.fillStyle =
          p.side === 'LEFT' ? '#38BDF8' : p.side === 'RIGHT' ? '#FF9F0A' : '#30D158';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#090C12';
        ctx.stroke();
      }
      ctx.restore();

      // Overview Body Header: Emblem + Airport Codes + Best Side + # of POIs
      const bodyY = STAGE_H + 34;
      drawEmblem(48, bodyY, 86);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 44px ${fontStack}`;
      ctx.fillText(`${flight.origin.iata} → ${flight.destination.iata}`, 154, bodyY + 42);

      ctx.fillStyle = '#9CA3AF';
      ctx.font = `600 24px ${fontStack}`;
      const routeMeta = `${flight.distanceMiles.toLocaleString()} mi · ${formatDurationShort(
        flight.durationMinutes
      )}`;
      ctx.fillText(fitCanvasText(ctx, routeMeta, 540), 154, bodyY + 78);

      // Right Stats: Best Side & # of POIs
      ctx.textAlign = 'right';
      ctx.fillStyle = '#34D399';
      ctx.font = `800 38px ${fontStack}`;
      ctx.fillText(
        `${recommendedSide === 'LEFT' ? '← L' : 'R →'} ${winningRating.toFixed(1)}`,
        W - 190,
        bodyY + 42
      );
      ctx.fillStyle = '#9CA3AF';
      ctx.font = `600 20px ${fontStack}`;
      ctx.fillText('Best Side', W - 190, bodyY + 74);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 38px ${fontStack}`;
      ctx.fillText(`${flight.pois.length}`, W - 52, bodyY + 42);
      ctx.fillStyle = '#9CA3AF';
      ctx.font = `600 20px ${fontStack}`;
      ctx.fillText(flight.pois.length === 1 ? 'Sight' : 'POIs', W - 52, bodyY + 74);
      ctx.textAlign = 'left';

      // Two Side-by-Side Left vs Right Mini Verdict Cards
      const cardsY = bodyY + 132;
      const cardGap = 24;
      const cardW = (W - 96 - cardGap) / 2;
      const cardH = 264;

      const sideBoxes = [
        {
          x: 48,
          title: knownWindowLetters ? `← Left (${knownWindowLetters.left})` : '← Left Window',
          score: leftRating,
          isWinner: recommendedSide === 'LEFT',
          highlights: leftHighlights,
        },
        {
          x: 48 + cardW + cardGap,
          title: knownWindowLetters ? `Right (${knownWindowLetters.right}) →` : 'Right Window →',
          score: rightRating,
          isWinner: recommendedSide === 'RIGHT',
          highlights: rightHighlights,
        },
      ];

      for (const box of sideBoxes) {
        drawRoundedRect(ctx, box.x, cardsY, cardW, cardH, 28);
        ctx.fillStyle = '#121620';
        ctx.fill();
        ctx.strokeStyle = box.isWinner
          ? 'rgba(52, 211, 153, 0.5)'
          : 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 28px ${fontStack}`;
        ctx.fillText(box.title, box.x + 28, cardsY + 58);

        const scoreTxt = box.score.toFixed(1);
        ctx.font = `800 24px ${fontStack}`;
        const sw = ctx.measureText(scoreTxt).width + 32;
        drawRoundedRect(ctx, box.x + cardW - 28 - sw, cardsY + 30, sw, 40, 20);
        ctx.fillStyle = box.isWinner ? '#34D399' : '#FBBF24';
        ctx.fill();
        ctx.fillStyle = '#000000';
        ctx.fillText(scoreTxt, box.x + cardW - 28 - sw + 16, cardsY + 58);

        ctx.fillStyle = box.isWinner ? '#34D399' : '#6B7280';
        ctx.font = `700 21px ${fontStack}`;
        ctx.fillText(
          box.isWinner ? 'Recommended Window' : 'Opposite Window',
          box.x + 28,
          cardsY + 112
        );

        ctx.fillStyle = '#D1D5DB';
        ctx.font = `500 23px ${fontStack}`;
        ctx.fillText(
          fitCanvasText(ctx, box.highlights, cardW - 56),
          box.x + 28,
          cardsY + 172
        );
      }

      // Subtle Brand Footer + Map Attribution
      ctx.fillStyle = '#38BDF8';
      ctx.font = `700 20px ${fontStack}`;
      const footerTxt =
        mapStyle === 'satellite'
          ? 'Window Seat · Imagery © Esri · Map © OpenStreetMap'
          : 'Window Seat · Map © OpenFreeMap & OpenStreetMap';
      const fw = ctx.measureText(footerTxt).width;
      ctx.fillText(footerTxt, W * 0.5 - fw * 0.5, H - 52);
    }

    ctx.restore();
    drawRoundedRect(ctx, 1.5, 1.5, W - 3, H - 3, 42.5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 3;
    ctx.stroke();

    return new Promise((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/png', 1);
      } catch {
        resolve(null);
      }
    });
  }, [
    backdropCoords,
    cleanPoiTitle,
    flight,
    knownWindowLetters,
    leftHighlights,
    leftRating,
    mapStyle,
    poi3DSpec,
    recommendedSide,
    rightHighlights,
    rightRating,
    sideArrowLabel,
    sideColorHex,
    spotlightPoi,
    winningRating,
  ]);

  const handleShareLink = async () => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: cleanPoiTitle
            ? `${cleanPoiTitle} · ${flight.origin.iata} → ${flight.destination.iata}`
            : `${flight.origin.iata} → ${flight.destination.iata} · Window Seat`,
          text: shareText,
          url: shareUrl,
        });
        flashBadge('shared-link');
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    }
    try {
      await navigator.clipboard?.writeText(shareUrl);
      flashBadge('shared-link');
    } catch {
      // ignore
    }
  };

  const handleCopyToClipboard = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const canWriteImage =
        typeof navigator !== 'undefined' &&
        !!navigator.clipboard &&
        typeof navigator.clipboard.write === 'function' &&
        typeof ClipboardItem !== 'undefined';

      if (canWriteImage) {
        // Pass Promise<Blob> synchronously inside the tap/click gesture so Safari/iOS
        // preserves user activation while the 1080x1080 PNG renders.
        const blobPromise = renderCardBlob().then((b) => {
          if (!b) throw new Error('Could not render share image');
          return b;
        });
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': blobPromise }),
          ]);
          flashBadge('copied');
          return;
        } catch {
          // Fallback for browsers whose ClipboardItem requires a resolved Blob
          const resolvedBlob = await blobPromise;
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': resolvedBlob }),
          ]);
          flashBadge('copied');
          return;
        }
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
        flashBadge('copied');
        return;
      }
      throw new Error('Clipboard unavailable');
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = `${shareText}\n${shareUrl}`;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) {
          flashBadge('copied');
          return;
        }
      } catch {
        // ignore
      }
      flashBadge('copy-error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveToPhotos = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderCardBlob();
      if (!blob) return;

      // On iOS/Android mobile browsers that support file sharing to Photos, offer native Save/Share sheet if download is restricted
      const slug = cleanPoiTitle
        ? `${flight.origin.iata}-${flight.destination.iata}-${cleanPoiTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')}`
        : `${flight.origin.iata}-${flight.destination.iata}-window-seat`;
      const filename = `${slug}-${mapStyle}.png`;

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 3000);
      flashBadge('saved');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[110] bg-black/82 backdrop-blur-md flex items-center justify-center p-3.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={spotlightPoi ? 'Share 3D landmark card' : 'Share flight overview card'}
        className="w-full max-w-[436px] max-h-[92dvh] overflow-y-auto sheet-scroll rounded-[28px] bg-[#090B10] border border-white/[0.14] shadow-[0_30px_95px_rgba(0,0,0,0.94)] p-4 sm:p-5 space-y-3.5 text-left"
      >
        {/* Pop-Up Top Bar: Title + Satellite / Dark Toggle + Close */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <WindowSeatLogo className="w-5 h-5 shrink-0" />
            <span className="text-[13.5px] font-bold text-white tracking-tight">
              {spotlightPoi ? 'Share 3D Sight' : 'Share Flight Overview'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Share card imagery mode"
              className="inline-flex items-center p-0.5 rounded-full bg-white/[0.07] border border-white/[0.12]"
            >
              <button
                type="button"
                onClick={() => setMapStyle('satellite')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                  mapStyle === 'satellite'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>Satellite</span>
              </button>
              <button
                type="button"
                onClick={() => setMapStyle('dark')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                  mapStyle === 'dark'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                <Moon className="w-3 h-3" />
                <span>Dark</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close share pop-up"
              className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white/85 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Shareable Visual Card (1:1 Square 3D POI Imagery View OR Square Flight Overview Card) */}
        {spotlightPoi && cleanPoiTitle ? (
          <div className="aspect-square flex flex-col rounded-[22px] bg-[#0B0E15] border border-white/[0.13] overflow-hidden shadow-[0_16px_44px_rgba(0,0,0,0.8)]">
            {/* Live Pitched 3D Imagery Stage of the Selected POI */}
            <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#070B12]">
              {/* Instantaneous Tile Backdrop While 3D DEM & Vector Extrusions Hydrate */}
              <div
                aria-hidden="true"
                className={`absolute left-1/2 top-1/2 w-[540px] h-[540px] grid grid-cols-3 grid-rows-3 pointer-events-none transition-opacity duration-300 ${
                  poiMapReady ? 'opacity-0' : 'opacity-100'
                }`}
                style={{
                  transform: `translate(calc(-33.333% - ${
                    (previewTiles.offsetXPct / 100) * 180
                  }px), calc(-33.333% - ${(previewTiles.offsetYPct / 100) * 180}px))`,
                }}
              >
                {previewTiles.grid.map((tile) => (
                  <img
                    key={tile.key}
                    src={tile.url}
                    alt=""
                    crossOrigin="anonymous"
                    className="w-[180px] h-[180px] object-cover block"
                  />
                ))}
              </div>

              {/* Live 3D MapLibre Terrain & Building Canvas */}
              <div ref={poiMapContainerRef} className="absolute inset-0 w-full h-full" />

              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0E15] via-transparent to-black/30" />

              {/* Top Overlay Pills: From -> To + Window Side + 3D Badge */}
              <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
                <div className="flex items-center gap-1.5">
                  <span className="px-2.5 py-1 rounded-full bg-black/78 backdrop-blur-md border border-white/15 text-[11px] font-bold font-mono-tabular text-white">
                    {flight.origin.iata} → {flight.destination.iata}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#34D399]/20 border border-[#34D399]/40 text-[10px] font-bold text-[#34D399] backdrop-blur-md">
                    3D
                  </span>
                </div>
                <span
                  className="px-2.5 py-1 rounded-full bg-black/78 backdrop-blur-md border text-[11px] font-bold"
                  style={{
                    color: sideColorHex,
                    borderColor: `${sideColorHex}66`,
                  }}
                >
                  {sideArrowLabel} Window
                </span>
              </div>

              {/* 3D Projected Landmark Pin */}
              <div
                ref={poiPinRef}
                style={{ left: 0, top: 0, opacity: poiMapReady ? 1 : 0 }}
                className="pointer-events-none absolute z-10 transition-opacity duration-200"
              >
                <span
                  className="block w-3.5 h-3.5 rounded-full border-2 border-white"
                  style={{
                    backgroundColor: sideColorHex,
                    boxShadow: `0 0 0 6px ${sideColorHex}44, 0 2px 10px rgba(0,0,0,0.9)`,
                  }}
                />
              </div>
            </div>

            {/* POI Card Details: Landmark Name + Single-Line Airport-Code Route + Route Track */}
            <div className="shrink-0 px-4 pb-4 pt-2.5 space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#05070B] border border-white/[0.12] flex items-center justify-center shrink-0">
                  <WindowSeatLogo className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[16px] font-extrabold text-white tracking-tight leading-snug truncate">
                    {cleanPoiTitle}
                  </div>
                  <div className="text-[11.5px] text-white/65 font-medium font-mono-tabular leading-snug mt-0.5 whitespace-nowrap truncate">
                    {flight.origin.iata} → {flight.destination.iata} ·{' '}
                    {formatDurationShort(spotlightPoi.etaMinutes)} ·{' '}
                    {estimateFlightAltitude(flight, spotlightPoi.progressPct).formattedFt}
                  </div>
                </div>
              </div>

              {/* Mini Flight Path Track */}
              <div className="pt-1">
                <div className="relative h-1.5 rounded-full bg-white/[0.12]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#34D399] via-[#38BDF8] to-[#FBBF24]"
                    style={{
                      width: `${Math.max(6, Math.min(100, spotlightPoi.progressPct))}%`,
                    }}
                  />
                  {flight.pois.map((p) => {
                    const leftPct = Math.max(3, Math.min(97, p.progressPct));
                    const isSpot = spotlightPoi.id === p.id;
                    const dotCls = isSpot
                      ? 'bg-white w-2.5 h-2.5'
                      : p.side === 'LEFT'
                      ? 'bg-[#38BDF8] w-[5.5px] h-[5.5px]'
                      : p.side === 'RIGHT'
                      ? 'bg-[#FF9F0A] w-[5.5px] h-[5.5px]'
                      : 'bg-[#30D158] w-[5.5px] h-[5.5px]';
                    return (
                      <span
                        key={p.id}
                        style={{ left: `${leftPct}%` }}
                        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-[#0B0E15] ${dotCls}`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* 1:1 Square Flight Overview Card: Flight Path + Best Rating + # of POIs + Left vs Right */
          <div className="aspect-square flex flex-col rounded-[22px] bg-[#0A0C12] border border-white/[0.13] overflow-hidden shadow-[0_16px_44px_rgba(0,0,0,0.8)]">
            {/* Flight Path Arc Header (Dark Aviation Stage or Satellite Corridor Mosaic) */}
            <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-gradient-to-b from-[#060A13] via-[#0B1424] to-[#0A0C12] p-3.5 flex flex-col justify-between">
              {mapStyle === 'satellite' && (
                <>
                  <div
                    aria-hidden="true"
                    className="absolute left-1/2 top-1/2 w-[540px] h-[540px] grid grid-cols-3 grid-rows-3 pointer-events-none opacity-80"
                    style={{
                      transform: `translate(calc(-33.333% - ${
                        (previewTiles.offsetXPct / 100) * 180
                      }px), calc(-33.333% - ${(previewTiles.offsetYPct / 100) * 180}px))`,
                    }}
                  >
                    {previewTiles.grid.map((tile) => (
                      <img
                        key={tile.key}
                        src={tile.url}
                        alt=""
                        crossOrigin="anonymous"
                        className="w-[180px] h-[180px] object-cover block saturate-110"
                      />
                    ))}
                  </div>
                  <div className="pointer-events-none absolute inset-0 bg-[#060A12]/55" />
                </>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0C12] via-transparent to-black/20" />

              {/* Stage Top Pills */}
              <div className="relative z-10 flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular">
                <span className="px-2.5 py-1 rounded-full bg-black/80 border border-white/[0.13] text-white/85 font-bold">
                  3D Flight Path · {formatDurationShort(flight.durationMinutes)}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-[#062319]/90 border border-[#34D399]/45 text-[#34D399] font-bold">
                  {winningRating.toFixed(1)} Best ·{' '}
                  {recommendedSide === 'LEFT' ? '← Left' : 'Right →'}
                </span>
              </div>

              {/* Curved Glowing Flight Path Arc with Color-Coded POI Dots */}
              <svg
                viewBox="0 0 340 94"
                className="relative z-10 w-full h-[84px] my-auto overflow-visible"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="wsShareArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="50%" stopColor="#38BDF8" />
                    <stop offset="100%" stopColor="#FBBF24" />
                  </linearGradient>
                </defs>
                <path
                  d="M 28 74 Q 170 10 312 70"
                  fill="none"
                  stroke="rgba(56,189,248,0.24)"
                  strokeWidth="8"
                  strokeLinecap="round"
                />
                <path
                  d="M 28 74 Q 170 10 312 70"
                  fill="none"
                  stroke="url(#wsShareArcGrad)"
                  strokeWidth="3.2"
                  strokeDasharray="5 6"
                  strokeLinecap="round"
                />
                <circle cx="28" cy="74" r="4" fill="#FFFFFF" />
                <circle cx="312" cy="70" r="4" fill="#FFFFFF" />
                {flight.pois.map((p) => {
                  const t = Math.max(0.08, Math.min(0.92, p.progressPct / 100));
                  const pt = quadBezierPt(t, 28, 74, 170, 10, 312, 70);
                  const fill =
                    p.side === 'LEFT'
                      ? '#38BDF8'
                      : p.side === 'RIGHT'
                      ? '#FF9F0A'
                      : '#30D158';
                  return (
                    <circle
                      key={p.id}
                      cx={pt.x.toFixed(1)}
                      cy={pt.y.toFixed(1)}
                      r="4.2"
                      fill={fill}
                      stroke="#090C12"
                      strokeWidth="1.6"
                    />
                  );
                })}
              </svg>

              {/* Origin & Destination Airport Pills */}
              <div className="relative z-10 flex items-center justify-between text-[10.5px]">
                <span className="px-2.5 py-0.5 rounded-full bg-white text-black font-extrabold font-mono-tabular">
                  {flight.origin.iata}
                </span>
                <span className="text-[11px] font-medium text-white/70">
                  {flight.distanceMiles.toLocaleString()} mi scenic corridor
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white text-black font-extrabold font-mono-tabular">
                  {flight.destination.iata}
                </span>
              </div>
            </div>

            {/* Little Card Body: Route + Best Rating + # of POIs + Left vs Right Mini Verdict */}
            <div className="shrink-0 p-4 bg-[#0A0C12] border-t border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[16px] font-extrabold text-white leading-tight font-mono-tabular whitespace-nowrap truncate">
                    {flight.origin.iata} → {flight.destination.iata}
                  </div>
                  <div className="text-[11.5px] text-[#9CA3AF] mt-0.5 whitespace-nowrap truncate">
                    {flight.distanceMiles.toLocaleString()} mi ·{' '}
                    {formatDurationShort(flight.durationMinutes)}
                  </div>
                </div>

                <div className="flex items-center gap-3.5 text-right shrink-0">
                  <div>
                    <div className="text-[15px] font-extrabold text-[#34D399] font-mono-tabular leading-none">
                      {recommendedSide === 'LEFT' ? '← L' : 'R →'} {winningRating.toFixed(1)}
                    </div>
                    <div className="text-[10px] text-[#9CA3AF] mt-1">Best Side</div>
                  </div>
                  <div>
                    <div className="text-[15px] font-extrabold text-white font-mono-tabular leading-none">
                      {flight.pois.length}
                    </div>
                    <div className="text-[10px] text-[#9CA3AF] mt-1">
                      {flight.pois.length === 1 ? 'POI' : 'POIs'}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2-Column Left vs Right Score Boxes */}
              <div className="grid grid-cols-2 gap-2">
                <div
                  className={`rounded-2xl bg-[#12151D] p-2.5 border ${
                    recommendedSide === 'LEFT'
                      ? 'border-[#34D399]/40'
                      : 'border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11.5px] font-bold text-white">
                      {knownWindowLetters ? `← Left (${knownWindowLetters.left})` : '← Left'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-extrabold font-mono-tabular text-black ${
                        recommendedSide === 'LEFT' ? 'bg-[#34D399]' : 'bg-[#FBBF24]'
                      }`}
                    >
                      {leftRating.toFixed(1)}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#9CA3AF] mt-1.5 leading-snug">
                    {leftHighlights}
                  </div>
                </div>

                <div
                  className={`rounded-2xl bg-[#12151D] p-2.5 border ${
                    recommendedSide === 'RIGHT'
                      ? 'border-[#34D399]/40'
                      : 'border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11.5px] font-bold text-white">
                      {knownWindowLetters ? `Right (${knownWindowLetters.right}) →` : 'Right →'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-extrabold font-mono-tabular text-black ${
                        recommendedSide === 'RIGHT' ? 'bg-[#34D399]' : 'bg-[#FBBF24]'
                      }`}
                    >
                      {rightRating.toFixed(1)}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#9CA3AF] mt-1.5 leading-snug">
                    {rightHighlights}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Unified Action Row Directly Beneath Card: Share Link · Copy Image · Save Photo */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleShareLink}
            className="h-11 px-2 rounded-2xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] active:scale-[0.98] flex items-center justify-center gap-1.5 min-w-0 overflow-hidden text-[11.5px] sm:text-[12px] font-bold text-white transition cursor-pointer whitespace-nowrap"
          >
            {statusBadge === 'shared-link' ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                <span className="text-[#34D399] truncate">Link Copied</span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span className="truncate">Share Link</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyToClipboard}
            disabled={busy}
            className="h-11 px-2 rounded-2xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] disabled:opacity-60 active:scale-[0.98] flex items-center justify-center gap-1.5 min-w-0 overflow-hidden text-[11.5px] sm:text-[12px] font-bold text-white transition cursor-pointer whitespace-nowrap"
          >
            {statusBadge === 'copied' ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                <span className="text-[#34D399] truncate">Copied!</span>
              </>
            ) : statusBadge === 'copy-error' ? (
              <span className="text-amber-300 truncate">Try Save Photo</span>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-white/85 shrink-0" />
                <span className="truncate">Copy Image</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleSaveToPhotos}
            disabled={busy}
            className="h-11 px-2 rounded-2xl bg-[#38BDF8]/16 hover:bg-[#38BDF8]/26 border border-[#38BDF8]/40 disabled:opacity-60 active:scale-[0.98] flex items-center justify-center gap-1.5 min-w-0 overflow-hidden text-[11.5px] sm:text-[12px] font-bold text-white transition cursor-pointer whitespace-nowrap"
          >
            {statusBadge === 'saved' ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                <span className="text-[#34D399] truncate">Saved!</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 text-[#7DD3FC] shrink-0" />
                <span className="truncate">Save Photo</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
