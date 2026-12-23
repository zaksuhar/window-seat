import React, { useEffect, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { slerpGreatCirclePoint } from '../utils/flightTrack';

interface HeroMini3DPreviewProps {
  onLaunchRoute: () => void;
}

interface LandmarkCardSpec {
  id: 'manhattan' | 'glacier';
  title: string;
  stopIndexLabel: string;
  etaLabel: string;
  altitudeLabel: string;
  side: 'LEFT' | 'RIGHT';
  center: [number, number];
  pin: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  orbitDelta: number;
  isUrbanBuildings: boolean;
}

const LANDMARK_CARDS: LandmarkCardSpec[] = [
  {
    id: 'manhattan',
    title: 'Midtown Manhattan Skyline',
    stopIndexLabel: '3/12',
    etaLabel: '4m',
    altitudeLabel: '8,200 ft',
    side: 'RIGHT',
    // Framed slightly south of Empire State Building looking NNE so the iconic spire & Midtown skyline rise cleanly in 3D
    center: [-73.9857, 40.7455],
    pin: [-73.9857, 40.7484],
    zoom: 13.75,
    pitch: 66,
    bearing: 16,
    orbitDelta: 18,
    isUrbanBuildings: true,
  },
  {
    id: 'glacier',
    title: 'Glacier National Park',
    stopIndexLabel: '8/12',
    etaLabel: '3h 48m',
    altitudeLabel: '36,000 ft',
    side: 'LEFT',
    // Centered on Logan Pass / Mount Gould / Grinnell Glacier alpine ridge so jagged 3D mountain peaks fill the frame
    center: [-113.7195, 48.7595],
    pin: [-113.7195, 48.7595],
    zoom: 11.45,
    pitch: 68,
    bearing: 294,
    orbitDelta: 18,
    isUrbanBuildings: false,
  },
];

function buildRouteGeoJson(): GeoJSON.FeatureCollection {
  const jfk: [number, number] = [-73.7781, 40.6413];
  const yvr: [number, number] = [-123.1815, 49.1967];
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= 90; i++) {
    coords.push(slerpGreatCirclePoint(jfk, yvr, i / 90));
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { kind: 'route' },
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
      },
    ],
  };
}

const DarkEarthLandmarkCard: React.FC<{
  spec: LandmarkCardSpec;
  inView: boolean;
  onLaunchRoute: () => void;
}> = ({ spec, inView, onLaunchRoute }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const pinElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!inView || !containerRef.current) return;
    let cancelled = false;
    let map: MapLibreMap | null = null;
    let loopTimer: number | null = null;
    let dir = 1;

    (async () => {
      try {
        const mod = await import('maplibre-gl');
        if (cancelled || !containerRef.current) return;
        const MapLibre = mod.Map;

        map = new MapLibre({
          container: containerRef.current,
          attributionControl: false,
          interactive: false,
          maxPitch: 75,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
          center: spec.center,
          zoom: spec.zoom,
          pitch: spec.pitch,
          bearing: spec.bearing,
          style: {
            version: 8,
            glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
            light: {
              anchor: 'viewport',
              color: '#E8F2FF',
              intensity: 0.65,
              position: [1.4, 210, 42],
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
                data: buildRouteGeoJson(),
              },
            },
            layers: [
              { id: 'bg', type: 'background', paint: { 'background-color': '#080C13' } },
              {
                id: 'dark-base-layer',
                type: 'raster',
                source: 'dark-basemap',
                paint: {
                  'raster-opacity': 0.9,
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
                paint: {
                  'fill-color': '#030710',
                },
              },
              {
                id: 'dark-park',
                type: 'fill',
                source: 'openfreemap-vector',
                'source-layer': 'park',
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
                paint: {
                  'line-color': '#233248',
                  'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.5],
                  'line-opacity': 0.76,
                },
              },
              {
                id: 'terrain-hillshade',
                type: 'hillshade',
                source: 'terrain-dem',
                layout: {
                  visibility: spec.isUrbanBuildings ? 'none' : 'visible',
                },
                paint: {
                  'hillshade-illumination-direction': 315,
                  'hillshade-exaggeration': 0.88,
                  'hillshade-shadow-color': '#02050B',
                  'hillshade-highlight-color': '#6A94BD',
                  'hillshade-accent-color': '#21384F',
                },
              },
              {
                id: 'city-3d-buildings',
                type: 'fill-extrusion',
                source: 'openfreemap-vector',
                'source-layer': 'building',
                minzoom: 12.2,
                layout: {
                  visibility: spec.isUrbanBuildings ? 'visible' : 'none',
                },
                paint: {
                  'fill-extrusion-color': [
                    'interpolate',
                    ['linear'],
                    ['coalesce', ['get', 'render_height'], 14],
                    0,
                    '#171F2E',
                    60,
                    '#263449',
                    160,
                    '#3F5472',
                    280,
                    '#6482AD',
                    380,
                    '#8FB3E0',
                  ],
                  'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
                  'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
                  'fill-extrusion-opacity': 0.96,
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
                  'line-width': 9,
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
                  'line-width': 2.5,
                  'line-dasharray': [2.2, 1.8],
                  'line-opacity': 0.95,
                },
              },
            ],
          },
        });

        mapRef.current = map;

        const syncPinPosition = () => {
          if (!map || !pinElRef.current) return;
          const pt = map.project(spec.pin);
          if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
            pinElRef.current.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            pinElRef.current.style.opacity = '1';
          }
        };

        map.on('render', syncPinPosition);
        map.on('move', syncPinPosition);

        map.on('load', () => {
          if (cancelled || !map) return;
          try {
            if (!spec.isUrbanBuildings) {
              map.setTerrain({ source: 'terrain-dem', exaggeration: 2.55 });
            }
          } catch {
            // ignore if terrain unsupported
          }
          syncPinPosition();
          const glide = () => {
            if (cancelled || !mapRef.current) return;
            mapRef.current.easeTo({
              bearing: spec.bearing + (dir > 0 ? spec.orbitDelta : 0),
              duration: 9000,
              easing: (t) => 0.5 - 0.5 * Math.cos(t * Math.PI),
              essential: true,
            });
            dir *= -1;
          };
          glide();
          loopTimer = window.setInterval(glide, 9200);
        });
      } catch {
        // graceful dark fallback if WebGL unavailable
      }
    })();

    return () => {
      cancelled = true;
      if (loopTimer !== null) window.clearInterval(loopTimer);
      if (map) {
        map.remove();
        mapRef.current = null;
      }
    };
  }, [inView, spec]);

  const pinBg = spec.side === 'LEFT' ? '#38BDF8' : '#FF9F0A';

  return (
    <button
      type="button"
      onClick={onLaunchRoute}
      className="group relative w-full h-[228px] sm:h-[256px] rounded-[24px] bg-[#080C13] border border-white/[0.1] hover:border-white/[0.24] overflow-hidden shadow-[0_20px_54px_rgba(0,0,0,0.85)] transition cursor-pointer text-left"
    >
      <div ref={containerRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      {/* Screen-Projected Glowing POI Pin (Never Buried Under 3D Skyscrapers or Mountain Terrain!) */}
      <div
        ref={pinElRef}
        style={{ opacity: 0 }}
        className="pointer-events-none absolute top-0 left-0 z-[15] flex items-center justify-center will-change-transform"
        aria-hidden="true"
      >
        <span
          className="absolute w-7 h-7 rounded-full animate-ping opacity-35"
          style={{ backgroundColor: pinBg }}
        />
        <span
          className="relative w-3.5 h-3.5 rounded-full border-2 border-white shadow-[0_2px_12px_rgba(0,0,0,0.85)]"
          style={{
            backgroundColor: pinBg,
            boxShadow: `0 0 0 5px ${pinBg}44, 0 2px 10px rgba(0,0,0,0.85)`,
          }}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/84 via-transparent to-black/30 z-10" />

      {/* Top Row: Stop Index (3/12 · 8/12) + Time + Altitude */}
      <div className="pointer-events-none absolute top-3.5 left-4 right-4 z-20 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/78 border border-white/[0.14] backdrop-blur-md text-[10.5px] font-semibold text-white/92 font-mono-tabular">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: pinBg }}
          />
          <span>{spec.stopIndexLabel}</span>
          <span className="text-white/35">·</span>
          <span>{spec.etaLabel}</span>
          <span className="text-white/35">·</span>
          <span>{spec.altitudeLabel}</span>
        </div>
      </div>

      {/* Bottom Row: Landmark Title + Side Badge */}
      <div className="absolute bottom-3.5 left-4 right-4 z-20 flex items-center justify-between gap-2">
        <span className="text-[14px] sm:text-[15px] font-bold text-white tracking-tight group-hover:text-[#38BDF8] transition">
          {spec.title}
        </span>
        <span
          className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold backdrop-blur-md shrink-0 ${
            spec.side === 'LEFT'
              ? 'bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/35'
              : 'bg-[#FF9F0A]/20 text-[#FF9F0A] border border-[#FF9F0A]/35'
          }`}
        >
          {spec.side === 'LEFT' ? '← Left' : 'Right →'}
        </span>
      </div>
    </button>
  );
};

export const HeroMini3DPreview: React.FC<HeroMini3DPreviewProps> = ({ onLaunchRoute }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: '180px' }
    );
    io.observe(node);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={wrapRef} className="max-w-5xl mx-auto mt-12 grid grid-cols-1 md:grid-cols-2 gap-4">
      {LANDMARK_CARDS.map((spec) => (
        <DarkEarthLandmarkCard
          key={spec.id}
          spec={spec}
          inView={inView}
          onLaunchRoute={onLaunchRoute}
        />
      ))}
    </div>
  );
};
