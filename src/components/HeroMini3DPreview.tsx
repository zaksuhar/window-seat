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
  side: 'LEFT' | 'RIGHT';
  center: [number, number];
  pin: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  orbitDelta: number;
  exaggeration: number;
}

const LANDMARK_CARDS: LandmarkCardSpec[] = [
  {
    id: 'manhattan',
    title: 'Midtown Manhattan Skyline',
    side: 'RIGHT',
    center: [-73.984, 40.7549],
    pin: [-73.984, 40.7549],
    zoom: 12.5,
    pitch: 62,
    bearing: 28,
    orbitDelta: 14,
    // Keep urban riverbanks smooth (no Hudson stairstep artifacts) while preserving subtle skyline depth
    exaggeration: 1.05,
  },
  {
    id: 'glacier',
    title: 'Glacier National Park',
    side: 'LEFT',
    center: [-113.7825, 48.9408],
    pin: [-113.7825, 48.9408],
    zoom: 11.4,
    pitch: 65,
    bearing: 306,
    orbitDelta: 16,
    exaggeration: 1.85,
  },
];

function buildRouteGeoJson(pin: [number, number]): GeoJSON.FeatureCollection {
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
      {
        type: 'Feature',
        properties: { kind: 'pin' },
        geometry: { type: 'Point', coordinates: pin },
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
        const pinColor = spec.side === 'LEFT' ? '#38BDF8' : '#FF9F0A';

        map = new MapLibre({
          container: containerRef.current,
          attributionControl: false,
          interactive: false,
          maxPitch: 74,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
          center: spec.center,
          zoom: spec.zoom,
          pitch: spec.pitch,
          bearing: spec.bearing,
          style: {
            version: 8,
            sources: {
              'sat-base': {
                type: 'raster',
                tiles: [
                  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
                ],
                tileSize: 256,
                maxzoom: 8,
              },
              'sat-hi': {
                type: 'raster',
                tiles: [
                  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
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
              'route-data': {
                type: 'geojson',
                data: buildRouteGeoJson(spec.pin),
              },
            },
            layers: [
              { id: 'bg', type: 'background', paint: { 'background-color': '#03050A' } },
              // Moody Dark-Mode Google Earth color grading on Esri World Imagery
              {
                id: 'sat-base-layer',
                type: 'raster',
                source: 'sat-base',
                paint: {
                  'raster-brightness-max': 0.62,
                  'raster-brightness-min': 0.0,
                  'raster-contrast': 0.24,
                  'raster-saturation': -0.22,
                },
              },
              {
                id: 'sat-hi-layer',
                type: 'raster',
                source: 'sat-hi',
                paint: {
                  'raster-brightness-max': 0.62,
                  'raster-brightness-min': 0.0,
                  'raster-contrast': 0.24,
                  'raster-saturation': -0.22,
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
                  'line-width': 2.6,
                  'line-dasharray': [2.2, 1.8],
                  'line-opacity': 0.95,
                },
              },
              {
                id: 'poi-ring',
                type: 'circle',
                source: 'route-data',
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                  'circle-radius': 9,
                  'circle-color': pinColor,
                  'circle-opacity': 0.3,
                },
              },
              {
                id: 'poi-dot',
                type: 'circle',
                source: 'route-data',
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                  'circle-radius': 4.5,
                  'circle-color': pinColor,
                  'circle-stroke-color': '#FFFFFF',
                  'circle-stroke-width': 1.6,
                },
              },
            ],
          },
        });

        mapRef.current = map;

        map.on('load', () => {
          if (cancelled || !map) return;
          try {
            map.setTerrain({ source: 'terrain-dem', exaggeration: spec.exaggeration });
          } catch {
            // ignore if terrain unsupported
          }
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

  return (
    <button
      type="button"
      onClick={onLaunchRoute}
      className="group relative w-full h-[210px] sm:h-[235px] rounded-[24px] bg-[#06080D] border border-white/[0.1] hover:border-white/[0.24] overflow-hidden shadow-[0_20px_54px_rgba(0,0,0,0.82)] transition cursor-pointer text-left"
    >
      <div ref={containerRef} className="absolute inset-0 w-full h-full pointer-events-none" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 z-10" />
      <div className="absolute bottom-3.5 left-4 right-4 z-20 flex items-center justify-between gap-2">
        <span className="text-[14px] sm:text-[15px] font-bold text-white tracking-tight group-hover:text-[#38BDF8] transition">
          {spec.title}
        </span>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold backdrop-blur-md ${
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
