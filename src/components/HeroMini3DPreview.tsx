import React, { useEffect, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { slerpGreatCirclePoint } from '../utils/flightTrack';

export type HeroLandmarkId = 'manhattan' | 'rainier';

interface HeroMini3DPreviewProps {
  onLaunchLandmark: (landmarkId: HeroLandmarkId) => void;
}

interface LandmarkCardSpec {
  id: HeroLandmarkId;
  title: string;
  stopIndexLabel: string;
  etaLabel: string;
  altitudeLabel: string;
  side: 'LEFT' | 'RIGHT';
  center: [number, number];
  pin: [number, number];
  pinElevationMeters: number;
  padTop: number;
  zoom: number;
  pitch: number;
  bearing: number;
  orbitDelta: number;
  isUrbanBuildings: boolean;
}

const URBAN_HEIGHT_SCALE = 0.56;

const LANDMARK_CARDS: LandmarkCardSpec[] = [
  {
    id: 'manhattan',
    title: 'Empire State Building',
    stopIndexLabel: '3/12',
    etaLabel: '4m',
    altitudeLabel: '8,200 ft',
    side: 'RIGHT',
    // Exact OpenFreeMap z14 444m antenna spire centroid (-73.985669, 40.748419); z14.72 keeps the entire visible Midtown skyline inside full z14 3D building tiles (zero flat background gaps) while keeping the full spire tip in frame
    center: [-73.985669, 40.748419],
    pin: [-73.985669, 40.748419],
    pinElevationMeters: 444 * URBAN_HEIGHT_SCALE,
    padTop: 66,
    zoom: 14.72,
    pitch: 56,
    bearing: 318,
    orbitDelta: 24,
    isUrbanBuildings: true,
  },
  {
    id: 'rainier',
    title: 'Mount Rainier',
    stopIndexLabel: '10/12',
    etaLabel: '5h 18m',
    altitudeLabel: '28,000 ft',
    side: 'LEFT',
    // Exact highest AWS Terrarium DEM summit pixel (-121.760616, 46.852796 · 14,397 ft Columbia Crest) framed further out at z9.72 so the full volcanic cone & surrounding Cascades sit cleanly inside the card
    center: [-121.760616, 46.852796],
    pin: [-121.760616, 46.852796],
    pinElevationMeters: 0,
    padTop: 46,
    zoom: 9.72,
    pitch: 58,
    bearing: 145,
    orbitDelta: 24,
    isUrbanBuildings: false,
  },
];

function buildRouteGeoJson(): GeoJSON.FeatureCollection {
  const jfk: [number, number] = [-73.7781, 40.6413];
  const sea: [number, number] = [-122.3088, 47.4502];
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= 90; i++) {
    coords.push(slerpGreatCirclePoint(jfk, sea, i / 90));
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
  onLaunchLandmark: (landmarkId: HeroLandmarkId) => void;
}> = ({ spec, inView, onLaunchLandmark }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const pinElRef = useRef<HTMLDivElement | null>(null);
  const [isDragging3D, setIsDragging3D] = useState(false);

  const userInteractingRef = useRef(false);
  const resumeAutoAtRef = useRef(0);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    startTime: number;
    startBearing: number;
    startPitch: number;
    orbiting: boolean;
    movedPx: number;
  } | null>(null);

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
          maxPitch: 76,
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
              color: '#EBF4FF',
              intensity: 0.72,
              position: [1.5, 215, 40],
            },
            sky: {
              'sky-color': '#03060E',
              'horizon-color': spec.isUrbanBuildings ? '#15243A' : '#1A3452',
              'fog-color': '#0B1524',
              'sky-horizon-blend': 0.45,
              'horizon-fog-blend': 0.65,
              'fog-ground-blend': 0.35,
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
            terrain: spec.isUrbanBuildings
              ? undefined
              : {
                  source: 'terrain-dem',
                  exaggeration: 1.9,
                },
            layers: [
              { id: 'bg', type: 'background', paint: { 'background-color': '#070B12' } },
              {
                id: 'dark-base-layer',
                type: 'raster',
                source: 'dark-basemap',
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
                  'line-opacity': 0.74,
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
                  'hillshade-highlight-color': '#93C5FD',
                  'hillshade-accent-color': '#25415E',
                },
              },
              {
                id: 'city-3d-buildings',
                type: 'fill-extrusion',
                source: 'openfreemap-vector',
                'source-layer': 'building',
                minzoom: 11,
                // CRITICAL OpenMapTiles / ArcGIS 3D rule: exclude hide_3d bounding-box shells so detailed
                // stepped 3D building:part tiers (Empire State Building Art Deco setbacks + spire!) render cleanly!
                filter: ['!', ['has', 'hide_3d']],
                layout: {
                  visibility: spec.isUrbanBuildings ? 'visible' : 'none',
                },
                paint: {
                  'fill-extrusion-color': [
                    'interpolate',
                    ['linear'],
                    ['coalesce', ['get', 'render_height'], 14],
                    0,
                    '#141C28',
                    70,
                    '#223044',
                    180,
                    '#384F6E',
                    320,
                    '#7FA6D6',
                    395,
                    '#D6EAFF',
                  ],
                  'fill-extrusion-height': [
                    '*',
                    ['coalesce', ['get', 'render_height'], 14],
                    URBAN_HEIGHT_SCALE,
                  ],
                  'fill-extrusion-base': [
                    '*',
                    ['coalesce', ['get', 'render_min_height'], 0],
                    URBAN_HEIGHT_SCALE,
                  ],
                  'fill-extrusion-opacity': 0.97,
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
        if (spec.padTop > 0) {
          map.setPadding({ top: spec.padTop, bottom: 0, left: 0, right: 0 });
        }

        const DEG = Math.PI / 180;
        const FOV_RAD = 0.6435011087932844; // Exact MapLibre 36.8699° vertical pinhole FOV
        const mountTs = performance.now();
        let summitReady = spec.isUrbanBuildings;
        const syncPinPosition = () => {
          if (!map || !pinElRef.current) return;
          // For 3D mountain peaks (Mount Rainier), wait until AWS Terrarium DEM elevation has loaded
          // at the summit so the dot fades in directly ON the 14,411 ft peak instead of climbing from base!
          if (!summitReady) {
            try {
              const elev = map.queryTerrainElevation(spec.pin);
              if ((typeof elev === 'number' && elev > 2200) || performance.now() - mountTs > 2800) {
                summitReady = true;
              } else {
                pinElRef.current.style.opacity = '0';
                return;
              }
            } catch {
              if (performance.now() - mountTs > 1500) summitReady = true;
              else return;
            }
          }
          const pt = map.project(spec.pin);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
          // Exact MapLibre 512px Mercator pinhole perspective lift so the dot locks 0.0px onto the 444m Empire State antenna tip!
          let liftPx = 0;
          if (spec.pinElevationMeters > 0) {
            const h = containerRef.current?.clientHeight || 188;
            const z = map.getZoom();
            const p = map.getPitch();
            const camDist = (0.5 / Math.tan(FOV_RAD / 2)) * h;
            const worldSize = 512 * Math.pow(2, z);
            const pxPerMeter =
              worldSize / (40075016.68557849 * Math.max(0.2, Math.cos(spec.pin[1] * DEG)));
            const zPx = spec.pinElevationMeters * pxPerMeter;
            const yEye = zPx * Math.sin(p * DEG);
            const zEye = Math.max(40, camDist - zPx * Math.cos(p * DEG));
            liftPx = (yEye / zEye) * camDist;
          }
          const finalY = Math.max(18, pt.y - liftPx);
          pinElRef.current.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${finalY.toFixed(1)}px, 0) translate(-50%, -50%)`;
          pinElRef.current.style.opacity = '1';
        };

        map.on('render', syncPinPosition);
        map.on('move', syncPinPosition);
        map.on('idle', syncPinPosition);
        map.on('sourcedata', syncPinPosition);

        map.on('load', () => {
          if (cancelled || !map) return;
          try {
            if (!spec.isUrbanBuildings) {
              map.setTerrain({ source: 'terrain-dem', exaggeration: 1.9 });
            }
          } catch {
            // ignore if terrain unsupported
          }
          syncPinPosition();
          const reducedMotion =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const glide = () => {
            if (cancelled || !mapRef.current || reducedMotion) return;
            if (userInteractingRef.current || performance.now() < resumeAutoAtRef.current) return;
            const curBearing = mapRef.current.getBearing();
            mapRef.current.easeTo({
              center: spec.center,
              bearing: curBearing + dir * spec.orbitDelta,
              duration: 9500,
              easing: (t) => 0.5 - 0.5 * Math.cos(t * Math.PI),
              essential: true,
            });
            dir *= -1;
          };
          if (!reducedMotion) {
            glide();
            loopTimer = window.setInterval(glide, 9700);
          }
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const map = mapRef.current;
    if (!map) return;
    userInteractingRef.current = true;
    map.stop();
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      startBearing: map.getBearing(),
      startPitch: map.getPitch(),
      orbiting: false,
      movedPx: 0,
    };
    if (e.pointerType === 'mouse') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    const map = mapRef.current;
    if (!st || !st.active || st.pointerId !== e.pointerId || !map) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const dist = Math.hypot(dx, dy);
    st.movedPx = Math.max(st.movedPx, dist);

    if (!st.orbiting) {
      if (st.pointerType === 'touch') {
        const heldMs = performance.now() - st.startTime;
        if (dist > 6 && (heldMs >= 160 || Math.abs(dx) > Math.abs(dy) * 1.15)) {
          st.orbiting = true;
          setIsDragging3D(true);
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        } else {
          return;
        }
      } else if (dist > 5) {
        st.orbiting = true;
        setIsDragging3D(true);
      } else {
        return;
      }
    }

    // Orbit strictly around spec.center (Empire State Building antenna / Mount Rainier summit axis!)
    const nextBearing = st.startBearing - dx * 0.45;
    const nextPitch = Math.max(36, Math.min(76, st.startPitch - dy * 0.22));
    map.jumpTo({
      center: spec.center,
      bearing: nextBearing,
      pitch: nextPitch,
    });
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const wasTap = !st.orbiting && st.movedPx < 8 && e.type === 'pointerup';
    dragStateRef.current = null;
    userInteractingRef.current = false;
    setIsDragging3D(false);
    resumeAutoAtRef.current = performance.now() + 3500;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (wasTap) {
      onLaunchLandmark(spec.id);
    }
  };

  const pinBg = spec.side === 'LEFT' ? '#38BDF8' : '#FF9F0A';

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${spec.title} — hold and drag to orbit 3D view or click to snap to landmark on JFK to SEA`}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onLaunchLandmark(spec.id);
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      className={`group relative w-full h-[242px] sm:h-[272px] rounded-[24px] bg-[#070B12] border border-white/[0.1] hover:border-white/[0.24] overflow-hidden shadow-[0_20px_54px_rgba(0,0,0,0.85)] transition select-none touch-pan-y text-left ${
        isDragging3D ? 'cursor-grabbing border-[#38BDF8]/45' : 'cursor-grab'
      }`}
    >
      <div ref={containerRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      {/* Screen-Projected Glowing Axis Pin (Perched on Empire State Building Antenna & Mount Rainier Summit Peak!) */}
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

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/84 via-transparent to-black/28 z-10" />

      {/* Top Row: Stop Index + Time + Altitude + Orbit Hint */}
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

        <span className="px-2 py-0.5 rounded-full bg-black/68 border border-white/[0.1] backdrop-blur-md text-[9.5px] font-medium text-white/65 whitespace-nowrap">
          {isDragging3D ? 'Orbiting 3D' : 'Hold to orbit · Tap to fly'}
        </span>
      </div>

      {/* Bottom Row: Landmark Title + Side Badge */}
      <div className="pointer-events-none absolute bottom-3.5 left-4 right-4 z-20 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="block text-[14px] sm:text-[15px] font-bold text-white tracking-tight group-hover:text-[#38BDF8] transition truncate">
            {spec.title}
          </span>
          <span className="block text-[9px] text-white/45 leading-none mt-0.5">
            © Esri · © OpenFreeMap / © OSM{spec.isUrbanBuildings ? '' : ' · AWS Terrain'}
          </span>
        </div>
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
    </div>
  );
};

export const HeroMini3DPreview: React.FC<HeroMini3DPreviewProps> = ({ onLaunchLandmark }) => {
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
          onLaunchLandmark={onLaunchLandmark}
        />
      ))}
    </div>
  );
};
