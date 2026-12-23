import React, { useEffect, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import { ArrowRight, Eye, Mountain, Sparkles } from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { slerpGreatCirclePoint } from '../utils/flightTrack';

interface HeroMini3DPreviewProps {
  onLaunchRoute: () => void;
}

interface PreviewStop {
  id: 'manhattan' | 'glacier';
  label: string;
  viewBadge: string;
  title: string;
  detail: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  orbitDelta: number;
}

const PREVIEW_STOPS: PreviewStop[] = [
  {
    id: 'manhattan',
    label: 'Manhattan',
    viewBadge: 'Looking Right · 8,200 ft',
    title: 'Midtown Manhattan Skyline',
    detail: 'Climb-out sweeping past Central Park & Hudson River',
    center: [-73.984, 40.7549],
    zoom: 12.6,
    pitch: 64,
    bearing: 32,
    orbitDelta: 18,
  },
  {
    id: 'glacier',
    label: 'Glacier Park',
    viewBadge: 'Looking Across · 36,000 ft',
    title: 'Glacier National Park',
    detail: '3D Continental Divide peaks & turquoise alpine tarns',
    center: [-113.7825, 48.9408],
    zoom: 11.4,
    pitch: 66,
    bearing: 308,
    orbitDelta: 22,
  },
];

function buildJfkYvrArcGeoJson(): GeoJSON.FeatureCollection {
  const jfk: [number, number] = [-73.7781, 40.6413];
  const yvr: [number, number] = [-123.1815, 49.1967];
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= 80; i++) {
    coords.push(slerpGreatCirclePoint(jfk, yvr, i / 80));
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
        properties: { name: 'Manhattan Skyline' },
        geometry: { type: 'Point', coordinates: [-73.984, 40.7549] },
      },
      {
        type: 'Feature',
        properties: { name: 'Glacier National Park' },
        geometry: { type: 'Point', coordinates: [-113.7825, 48.9408] },
      },
    ],
  };
}

export const HeroMini3DPreview: React.FC<HeroMini3DPreviewProps> = ({ onLaunchRoute }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [inView, setInView] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const activeIdxRef = useRef<number>(0);
  activeIdxRef.current = activeIdx;
  const userPausedRef = useRef<boolean>(false);

  // Lazy-mount WebGL map only when visible in viewport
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
      { rootMargin: '160px' }
    );
    io.observe(node);
    return () => io.disconnect();
  }, []);

  // Initialize lightweight 3D MapLibre + Esri Imagery + AWS Terrarium preview
  useEffect(() => {
    if (!inView || !mapContainerRef.current) return;
    let cancelled = false;
    let map: MapLibreMap | null = null;

    (async () => {
      try {
        const mod = await import('maplibre-gl');
        if (cancelled || !mapContainerRef.current) return;
        const MapLibre = mod.Map;
        const first = PREVIEW_STOPS[0];
        const arcData = buildJfkYvrArcGeoJson();

        map = new MapLibre({
          container: mapContainerRef.current,
          attributionControl: false,
          interactive: true,
          scrollZoom: false,
          dragRotate: true,
          pitchWithRotate: true,
          maxPitch: 74,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
          center: first.center,
          zoom: first.zoom,
          pitch: first.pitch,
          bearing: first.bearing,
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
              'jfk-yvr-route': {
                type: 'geojson',
                data: arcData,
              },
            },
            layers: [
              { id: 'bg', type: 'background', paint: { 'background-color': '#050810' } },
              { id: 'sat-base-layer', type: 'raster', source: 'sat-base' },
              { id: 'sat-hi-layer', type: 'raster', source: 'sat-hi' },
              {
                id: 'route-glow',
                type: 'line',
                source: 'jfk-yvr-route',
                filter: ['==', ['geometry-type'], 'LineString'],
                paint: {
                  'line-color': '#38BDF8',
                  'line-width': 8,
                  'line-opacity': 0.28,
                  'line-blur': 4,
                },
              },
              {
                id: 'route-line',
                type: 'line',
                source: 'jfk-yvr-route',
                filter: ['==', ['geometry-type'], 'LineString'],
                paint: {
                  'line-color': '#38BDF8',
                  'line-width': 2.5,
                  'line-dasharray': [2.2, 1.8],
                  'line-opacity': 0.92,
                },
              },
              {
                id: 'poi-ring',
                type: 'circle',
                source: 'jfk-yvr-route',
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                  'circle-radius': 8,
                  'circle-color': '#FF9F0A',
                  'circle-opacity': 0.28,
                },
              },
              {
                id: 'poi-dot',
                type: 'circle',
                source: 'jfk-yvr-route',
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                  'circle-radius': 4.5,
                  'circle-color': '#FF9F0A',
                  'circle-stroke-color': '#FFFFFF',
                  'circle-stroke-width': 1.6,
                },
              },
            ],
          },
        });

        mapRef.current = map;

        map.on('dragstart', () => {
          userPausedRef.current = true;
        });

        map.on('load', () => {
          if (cancelled || !map) return;
          try {
            map.setTerrain({ source: 'terrain-dem', exaggeration: 1.85 });
          } catch {
            // ignore terrain unsupported
          }
          setMapLoaded(true);
          // Start gentle initial 3D orbit sweep over Manhattan
          map.easeTo({
            bearing: first.bearing + first.orbitDelta,
            duration: 5600,
            easing: (t) => t,
            essential: true,
          });
        });
      } catch {
        // graceful static fallback if WebGL unavailable
      }
    })();

    return () => {
      cancelled = true;
      if (map) {
        map.remove();
        mapRef.current = null;
      }
    };
  }, [inView]);

  // Smooth auto-cycle between Manhattan (looking right) -> Glacier National Park 3D terrain
  useEffect(() => {
    if (!mapLoaded) return;
    const timer = window.setInterval(() => {
      if (userPausedRef.current) return;
      const nextIdx = (activeIdxRef.current + 1) % PREVIEW_STOPS.length;
      setActiveIdx(nextIdx);
      const stop = PREVIEW_STOPS[nextIdx];
      const map = mapRef.current;
      if (!map) return;
      map.flyTo({
        center: stop.center,
        zoom: stop.zoom,
        pitch: stop.pitch,
        bearing: stop.bearing,
        duration: 2100,
        curve: 1.15,
        essential: true,
      });
      window.setTimeout(() => {
        if (userPausedRef.current || activeIdxRef.current !== nextIdx || !mapRef.current) return;
        mapRef.current.easeTo({
          bearing: stop.bearing + stop.orbitDelta,
          duration: 4600,
          easing: (t) => t,
          essential: true,
        });
      }, 2200);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [mapLoaded]);

  const jumpToStop = (idx: number) => {
    userPausedRef.current = false;
    setActiveIdx(idx);
    const stop = PREVIEW_STOPS[idx];
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.flyTo({
      center: stop.center,
      zoom: stop.zoom,
      pitch: stop.pitch,
      bearing: stop.bearing,
      duration: 1650,
      curve: 1.15,
      essential: true,
    });
    window.setTimeout(() => {
      if (userPausedRef.current || activeIdxRef.current !== idx || !mapRef.current) return;
      mapRef.current.easeTo({
        bearing: stop.bearing + stop.orbitDelta,
        duration: 4500,
        easing: (t) => t,
        essential: true,
      });
    }, 1750);
  };

  const activeStop = PREVIEW_STOPS[activeIdx];

  return (
    <div
      ref={wrapRef}
      className="max-w-4xl mx-auto mt-10 rounded-[26px] bg-[#0A0B0E] border border-white/[0.11] overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
    >
      <div className="relative h-[220px] sm:h-[260px] w-full bg-[#050810] overflow-hidden">
        {/* Live 3D MapLibre Canvas */}
        <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />

        {/* Subtle Top & Bottom Legibility Vignettes */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/75 to-transparent z-10" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/90 via-black/45 to-transparent z-10" />

        {/* Top Bar: Live 3D Sample Indicator + Stop Switcher Pills */}
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-black/80 border border-white/[0.14] backdrop-blur-md text-[11px] font-semibold text-white">
            <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
            <span className="font-mono-tabular">JFK → YVR</span>
            <span className="text-white/45">·</span>
            <span className="text-[#38BDF8]">Live 3D Preview</span>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-black/80 border border-white/[0.14] backdrop-blur-md">
            {PREVIEW_STOPS.map((stop, idx) => (
              <button
                key={stop.id}
                type="button"
                onClick={() => jumpToStop(idx)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer inline-flex items-center gap-1 ${
                  activeIdx === idx
                    ? 'bg-white text-black'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                {stop.id === 'manhattan' ? (
                  <Eye className="w-3 h-3" />
                ) : (
                  <Mountain className="w-3 h-3" />
                )}
                <span>{stop.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Bottom Caption + Launch Full 3D CTA */}
        <div className="absolute bottom-3 left-3.5 right-3.5 z-20 flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 text-left">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[#FF9F0A]">
              <Sparkles className="w-3 h-3" />
              <span>{activeStop.viewBadge}</span>
            </div>
            <div className="text-[15px] sm:text-[17px] font-bold text-white leading-tight mt-0.5">
              {activeStop.title}
            </div>
            <div className="text-[11.5px] text-white/75">{activeStop.detail}</div>
          </div>

          <button
            type="button"
            onClick={onLaunchRoute}
            className="self-start sm:self-auto h-9 px-4 rounded-full bg-[#38BDF8]/[0.14] hover:bg-[#38BDF8]/[0.24] border-[1.5px] border-[#38BDF8] text-[#38BDF8] text-[12px] font-bold inline-flex items-center gap-1.5 backdrop-blur-md transition cursor-pointer whitespace-nowrap"
          >
            <span>Fly Full Route in 3D</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
