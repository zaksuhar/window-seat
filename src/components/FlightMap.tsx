import React, { Suspense, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  geoOrthographic,
  geoMercator,
  geoPath,
  geoGraticule10,
} from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import {
  Plus,
  Minus,
  Navigation,
  Route,
  Search,
  Bot,
  Settings,
  Layers,
  Info,
  X,
  Globe,
  Moon,
  ChevronUp,
  ChevronDown,
  Wifi,
  WifiOff,
  CloudSun,
} from 'lucide-react';
import type { LiveTrackState } from '../utils/liveTrackEngine';
import type { AirportInfo, FlightRecord, ScenicPOI } from '../types/flight';
import type { Camera3DMode, ExploreMapPoi } from './EarthHybridMap';
import type { NearbyAircraft } from '../utils/liveTelemetry';
import { loadCachedTopology } from '../utils/offlineStorage';
import {
  buildFlightTrackCoords,
  getPlanePosition,
  lerpAngleDeg,
  normalizeLon,
  shortestAngleDiff,
} from '../utils/flightTrack';
import { computeZoomAdaptiveSpeedScale } from '../utils/altitude';
import { isWebGLSupported } from '../utils/webgl';
import type { PoiVisibilityEvaluation } from '../utils/visibility';
import { PassportIcon } from './PassportIcon';
import { MorphIcon } from './MorphIcon';
import { loadGeodataManifest, type GeodataManifest } from '../utils/geoDataLoader';

const LazyEarthHybridMap = React.lazy(() => import('./EarthHybridMap'));

class MapErrorBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onError: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

interface FlightMapProps {
  flights: FlightRecord[];
  activeFlight: FlightRecord | null;
  selectedFlight?: FlightRecord | null;
  activeTab: 'detail' | 'flights' | 'search' | 'settings';
  flightProgressPct: number;
  selectedPoiId: string | null;
  followPlane: boolean;
  isSideBySide?: boolean;
  isOffline?: boolean;
  controlsBottomOffset?: string;
  hideFloatingControls?: boolean;
  hasOpenMapCard?: boolean;
  mobileDockDetent?: 'pill' | 'half' | 'full';
  onFocusPlane: () => void;
  onShowFullPath?: () => void;
  onUserPanMap: () => void;
  onSelectPoi: (poi: ScenicPOI) => void;
  onSelectFlight: (flight: FlightRecord) => void;
  onSelectAirport?: (airport: AirportInfo) => void;
  onSelectExplorePoi?: (poi: ExploreMapPoi) => void;
  onOpenMyFlights: () => void;
  onOpenSearch: () => void;
  onOpenAgents?: () => void;
  onOpenSettings: () => void;
  onShowHint?: (title: string, subtitle: string) => void;
  onZoomSpeedFactorChange?: (factor: number) => void;
  poiVisibilityById?: Record<string, PoiVisibilityEvaluation>;
  windowViewSide?: Camera3DMode;
  recenterNonce?: number;
  onSelectNearbyPlane?: (plane: NearbyAircraft) => void;
  onToggleOfflineCache?: () => void;
  weatherCloudImpactEnabled?: boolean;
  onToggleWeatherCloudImpact?: () => void;
  useHighDetailOffline?: boolean;
  liveTrack?: LiveTrackState | null;
  onTapMap?: () => void;
}

interface ScreenPoint {
  x: number;
  y: number;
  poi: ScenicPOI;
}

const MIN_GLOBE_ZOOM = 0.7;
const MAX_GLOBE_ZOOM = 220;

export const FlightMap: React.FC<FlightMapProps> = ({
  flights,
  activeFlight,
  selectedFlight = null,
  activeTab,
  flightProgressPct,
  selectedPoiId,
  followPlane,
  isSideBySide = false,
  isOffline = false,
  controlsBottomOffset = '16px',
  hideFloatingControls = false,
  hasOpenMapCard = false,
  mobileDockDetent = 'half',
  onFocusPlane,
  onShowFullPath,
  onUserPanMap,
  onSelectPoi,
  onSelectFlight,
  onSelectAirport,
  onSelectExplorePoi,
  onOpenMyFlights,
  onOpenSearch,
  onOpenAgents,
  onOpenSettings,
  onShowHint,
  onZoomSpeedFactorChange,
  poiVisibilityById,
  windowViewSide = null,
  recenterNonce = 0,
  onSelectNearbyPlane,
  onToggleOfflineCache,
  weatherCloudImpactEnabled = false,
  onToggleWeatherCloudImpact,
  useHighDetailOffline = false,
  liveTrack = null,
  onTapMap,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<'3d' | '2d'>(() => (isWebGLSupported() ? '3d' : '2d'));
  const [satelliteEnabled, setSatelliteEnabled] = useState<boolean>(true);
  const [webglFailed, setWebglFailed] = useState<boolean>(() => !isWebGLSupported());
  const [satZoom, setSatZoom] = useState<number>(6);
  const [fitRouteNonce, setFitRouteNonce] = useState<number>(0);
  const [focusPlaneNonce, setFocusPlaneNonce] = useState<number>(0);
  const [zoomRequest, setZoomRequest] = useState<{ delta: number; nonce: number } | null>(null);
  const [showMapMenu, setShowMapMenu] = useState<boolean>(false);
  // Default-collapse the right map rail on mobile/tablet so the map opens clean and uncluttered
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => !isSideBySide);
  const [isOnUserLocation, setIsOnUserLocation] = useState<boolean>(false);
  const [userLocationRequest, setUserLocationRequest] = useState<{
    lat: number;
    lon: number;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    setRailCollapsed(!isSideBySide);
  }, [isSideBySide]);

  useEffect(() => {
    if (activeFlight?.id) {
      setIsOnUserLocation(false);
    }
  }, [activeFlight?.id]);

  const handleUserPanMap = useCallback(() => {
    setIsOnUserLocation(false);
    onUserPanMap();
  }, [onUserPanMap]);

  // Trigger fit-to-route when floating Recenter pill is clicked
  const prevRecenterRef = useRef(recenterNonce);
  useEffect(() => {
    if (recenterNonce !== prevRecenterRef.current) {
      prevRecenterRef.current = recenterNonce;
      setFitRouteNonce((n) => n + 1);
    }
  }, [recenterNonce]);

  // Automatically switch to 3D Satellite when entering "Look Out Your Window" mode
  useEffect(() => {
    if (windowViewSide && !isOffline && !webglFailed) {
      setMode('3d');
      setSatelliteEnabled(true);
    }
  }, [windowViewSide, isOffline, webglFailed]);

  const useMapLibreGlobe = !isOffline && !webglFailed;
  const showEarthHybrid = satelliteEnabled && useMapLibreGlobe;

  // Fall back gracefully to a flat 2D map if user goes offline while on Earth Hybrid
  const prevOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (isOffline && !prevOfflineRef.current && satelliteEnabled) {
      setMode('2d');
    }
    prevOfflineRef.current = isOffline;
  }, [isOffline, satelliteEnabled]);

  const [landGeo, setLandGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [radarEnabled, setRadarEnabled] = useState<boolean>(false);
  const [geodataManifest, setGeodataManifest] = useState<GeodataManifest | null>(null);
  useEffect(() => {
    if (showMapMenu && !geodataManifest) {
      loadGeodataManifest().then((m) => {
        if (m) setGeodataManifest(m);
      });
    }
  }, [showMapMenu, geodataManifest]);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [rotation, setRotation] = useState<[number, number, number]>([115, -35, 0]);
  const [center2D, setCenter2D] = useState<[number, number]>([-105, 42]);

  const cameraRef = useRef<{
    zoom: number;
    rot: [number, number, number];
    c2d: [number, number];
    targetZoom: number;
    targetRot: [number, number, number];
    targetC2d: [number, number];
    animating: boolean;
  }>({
    zoom: 1,
    rot: [115, -35, 0],
    c2d: [-105, 42],
    targetZoom: 1,
    targetRot: [115, -35, 0],
    targetC2d: [-105, 42],
    animating: false,
  });
  const cameraRafRef = useRef<number | null>(null);

  const tracksByFlightId = useMemo(() => {
    const map = new Map<string, Array<[number, number]>>();
    for (const f of flights) {
      map.set(f.id, buildFlightTrackCoords(f));
    }
    return map;
  }, [flights]);

  const screenPoisRef = useRef<ScreenPoint[]>([]);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    lastMidX: number;
    lastMidY: number;
  } | null>(null);
  const followActiveRef = useRef<boolean>(followPlane);
  useEffect(() => {
    followActiveRef.current = followPlane;
  }, [followPlane]);

  const dragRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    moved: boolean;
    startRot: [number, number, number];
    startCenter: [number, number];
  }>({
    dragging: false,
    startX: 0,
    startY: 0,
    moved: false,
    startRot: [0, 0, 0],
    startCenter: [0, 0],
  });

  const startCameraEase = useCallback(() => {
    if (cameraRafRef.current !== null) return;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      const cam = cameraRef.current;
      const t = 1 - Math.exp(-dt * 8.5);

      const nextZoom = cam.zoom + (cam.targetZoom - cam.zoom) * t;
      const nextRot: [number, number, number] = [
        lerpAngleDeg(cam.rot[0], cam.targetRot[0], t),
        cam.rot[1] + (cam.targetRot[1] - cam.rot[1]) * t,
        cam.rot[2] + (cam.targetRot[2] - cam.rot[2]) * t,
      ];
      const nextC2d: [number, number] = [
        lerpAngleDeg(cam.c2d[0], cam.targetC2d[0], t),
        cam.c2d[1] + (cam.targetC2d[1] - cam.c2d[1]) * t,
      ];

      const done =
        Math.abs(cam.targetZoom - nextZoom) < Math.max(0.002, cam.targetZoom * 0.002) &&
        Math.abs(shortestAngleDiff(nextRot[0], cam.targetRot[0])) < 0.025 &&
        Math.abs(cam.targetRot[1] - nextRot[1]) < 0.025 &&
        Math.abs(shortestAngleDiff(nextC2d[0], cam.targetC2d[0])) < 0.025 &&
        Math.abs(cam.targetC2d[1] - nextC2d[1]) < 0.025;

      if (done) {
        cam.zoom = cam.targetZoom;
        cam.rot = [normalizeLon(cam.targetRot[0]), cam.targetRot[1], cam.targetRot[2]];
        cam.c2d = [normalizeLon(cam.targetC2d[0]), cam.targetC2d[1]];
        cam.animating = false;
        setZoomFactor(cam.zoom);
        setRotation([...cam.rot]);
        setCenter2D([...cam.c2d]);
        cameraRafRef.current = null;
        return;
      }

      cam.zoom = nextZoom;
      cam.rot = nextRot;
      cam.c2d = nextC2d;
      setZoomFactor(nextZoom);
      setRotation(nextRot);
      setCenter2D(nextC2d);
      cameraRafRef.current = requestAnimationFrame(tick);
    };

    cameraRef.current.animating = true;
    cameraRafRef.current = requestAnimationFrame(tick);
  }, []);

  const animateCameraTo = useCallback(
    (opts: {
      zoom?: number;
      rot?: [number, number, number];
      c2d?: [number, number];
    }) => {
      const cam = cameraRef.current;
      if (opts.zoom !== undefined) {
        cam.targetZoom = Math.max(MIN_GLOBE_ZOOM, Math.min(MAX_GLOBE_ZOOM, opts.zoom));
      }
      if (opts.rot !== undefined) {
        cam.targetRot = [normalizeLon(opts.rot[0]), opts.rot[1], opts.rot[2]];
      }
      if (opts.c2d !== undefined) {
        cam.targetC2d = [normalizeLon(opts.c2d[0]), opts.c2d[1]];
      }
      startCameraEase();
    },
    [startCameraEase]
  );

  const setCameraImmediate = useCallback(
    (opts: {
      zoom?: number;
      rot?: [number, number, number];
      c2d?: [number, number];
    }) => {
      if (cameraRafRef.current !== null) {
        cancelAnimationFrame(cameraRafRef.current);
        cameraRafRef.current = null;
      }
      const cam = cameraRef.current;
      cam.animating = false;
      if (opts.zoom !== undefined) {
        const clamped = Math.max(MIN_GLOBE_ZOOM, Math.min(MAX_GLOBE_ZOOM, opts.zoom));
        cam.zoom = clamped;
        cam.targetZoom = clamped;
        setZoomFactor(clamped);
      }
      if (opts.rot !== undefined) {
        cam.rot = opts.rot;
        cam.targetRot = opts.rot;
        setRotation(opts.rot);
      }
      if (opts.c2d !== undefined) {
        cam.c2d = opts.c2d;
        cam.targetC2d = opts.c2d;
        setCenter2D(opts.c2d);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (cameraRafRef.current !== null) {
        cancelAnimationFrame(cameraRafRef.current);
        cameraRafRef.current = null;
      }
      cameraRef.current.animating = false;
    };
  }, []);

  const loadedTopoHighDetailRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (showEarthHybrid) return;
    if (landGeo && loadedTopoHighDetailRef.current === useHighDetailOffline) return;
    let mounted = true;
    loadCachedTopology(useHighDetailOffline).then((topo) => {
      if (!mounted || !topo) return;
      try {
        const topology = topo as Topology<{ countries: GeometryCollection }>;
        if (topology.objects?.countries) {
          const fc = feature(topology, topology.objects.countries);
          loadedTopoHighDetailRef.current = useHighDetailOffline;
          setLandGeo(fc as unknown as GeoJSON.FeatureCollection);
        }
      } catch (e) {
        console.error('Topology decode error:', e);
      }
    });
    return () => {
      mounted = false;
    };
  }, [showEarthHybrid, landGeo, useHighDetailOffline]);

  const targetFlight = activeFlight ?? selectedFlight ?? flights[0] ?? null;

  const computeGlobeRouteCamera = useCallback(
    (flightToFit?: FlightRecord | null) => {
      const flight = flightToFit !== undefined ? flightToFit : activeFlight;
      if (!flight) {
        return {
          rot: [118, -30, 0] as [number, number, number],
          c2d: [-118, 30] as [number, number],
          zoom: 1.05,
        };
      }
      const coords = tracksByFlightId.get(flight.id) ?? buildFlightTrackCoords(flight);
      if (coords.length === 0) {
        return {
          rot: [-flight.origin.lon, -flight.origin.lat, 0] as [number, number, number],
          c2d: [flight.origin.lon, flight.origin.lat] as [number, number],
          zoom: 8,
        };
      }

      // Unwrap longitude relative to first point so Pacific / antimeridian routes bound cleanly
      const refLon = coords[0][0];
      let minLon = 0;
      let maxLon = 0;
      let minLat = coords[0][1];
      let maxLat = coords[0][1];
      for (const [lon, lat] of coords) {
        const dLon = shortestAngleDiff(refLon, lon);
        if (dLon < minLon) minLon = dLon;
        if (dLon > maxLon) maxLon = dLon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }

      const midLon = normalizeLon(refLon + (minLon + maxLon) / 2);
      const midLat = (minLat + maxLat) / 2;
      const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));

      const rect = containerRef.current?.getBoundingClientRect();
      const width = Math.max(300, rect?.width || 400);
      const height = Math.max(300, rect?.height || 600);
      const baseRadius = Math.min(width, height) * (isSideBySide ? 0.39 : 0.44);
      const mercScale = Math.min(width, height) * 0.55;
      const availW = Math.max(140, width * (isSideBySide ? 0.6 : 0.62));
      const availH = Math.max(140, height * (isSideBySide ? 0.6 : 0.4));

      const spanLonRad = Math.max(0.012, (((maxLon - minLon) * cosLat) * Math.PI) / 180);
      const spanLatRad = Math.max(0.012, ((maxLat - minLat) * Math.PI) / 180);

      let fitZoom: number;
      if (mode === '3d') {
        fitZoom = Math.min(
          availW / (spanLonRad * baseRadius),
          availH / (spanLatRad * baseRadius)
        );
      } else {
        const spanMercLonRad = Math.max(0.012, ((maxLon - minLon) * Math.PI) / 180);
        const spanMercLatRad = Math.max(0.012, ((maxLat - minLat) / cosLat * Math.PI) / 180);
        fitZoom = Math.min(
          availW / (spanMercLonRad * mercScale),
          availH / (spanMercLatRad * mercScale)
        );
      }

      return {
        rot: [-midLon, -midLat, 0] as [number, number, number],
        c2d: [midLon, midLat] as [number, number],
        zoom: Math.max(0.95, Math.min(95, fitZoom)),
      };
    },
    [targetFlight, mode, isSideBySide, tracksByFlightId]
  );

  const fitGlobeRoute = useCallback(
    (flightToFit?: FlightRecord | null) => {
      const cam = computeGlobeRouteCamera(flightToFit);
      animateCameraTo(cam);
    },
    [computeGlobeRouteCamera, animateCameraTo]
  );

  const handleShowFullPath = useCallback(() => {
    setIsOnUserLocation(false);
    if (flights.length === 0) {
      onShowHint?.('No Flights Added Yet', 'Tap + Add Flight to check a route and see its path.');
      return;
    }
    if (!activeFlight) {
      onShowHint?.('World Overview', 'Select any flight in My Flights to focus its full path.');
    }
    followActiveRef.current = false;
    onUserPanMap();
    onShowFullPath?.();
    if (useMapLibreGlobe) {
      setFitRouteNonce((n) => n + 1);
    } else {
      fitGlobeRoute(activeFlight);
    }
  }, [flights.length, activeFlight, onShowHint, onUserPanMap, onShowFullPath, useMapLibreGlobe, fitGlobeRoute]);

  const handleZoomInOnFlight = useCallback(() => {
    // When no flight is selected, locate the user's real-time GPS position!
    if (!activeFlight) {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        onShowHint?.('Location Unavailable', 'Enable location services in your browser to center on your position.');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          setIsOnUserLocation(true);
          setUserLocationRequest({ lat: latitude, lon: longitude, nonce: Date.now() });
          if (!useMapLibreGlobe) {
            animateCameraTo({
              rot: [-longitude, -latitude, 0],
              c2d: [longitude, latitude],
              zoom: Math.max(cameraRef.current.targetZoom, mode === '3d' ? 8 : 10),
            });
          }
        },
        () => {
          onShowHint?.('Location Permission Needed', 'Allow location access to center the map on your current position.');
        },
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60_000 }
      );
      return;
    }
    setIsOnUserLocation(false);
    followActiveRef.current = true;
    onFocusPlane();
    setFocusPlaneNonce((n) => n + 1);
    if (!useMapLibreGlobe && targetFlight) {
      const coords = tracksByFlightId.get(targetFlight.id) ?? buildFlightTrackCoords(targetFlight);
      const { pos } = getPlanePosition(coords, flightProgressPct);
      const routeCam = computeGlobeRouteCamera(targetFlight);
      const closeZoom = Math.min(
        MAX_GLOBE_ZOOM,
        Math.max(routeCam.zoom * 2.8, mode === '3d' ? 48 : 56, cameraRef.current.targetZoom)
      );
      animateCameraTo({
        rot: [-pos[0], -pos[1], 0],
        c2d: [pos[0], pos[1]],
        zoom: closeZoom,
      });
    }
  }, [
    flights.length,
    activeFlight,
    onShowHint,
    onFocusPlane,
    useMapLibreGlobe,
    targetFlight,
    tracksByFlightId,
    flightProgressPct,
    computeGlobeRouteCamera,
    animateCameraTo,
    mode,
  ]);

  const handleZoomStep = useCallback(
    (direction: 'in' | 'out') => {
      if (useMapLibreGlobe) {
        setZoomRequest((prev) => ({
          delta: direction === 'in' ? 1 : -1,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      } else {
        const mult = direction === 'in' ? 1.8 : 0.56;
        animateCameraTo({ zoom: cameraRef.current.targetZoom * mult });
      }
    },
    [useMapLibreGlobe, animateCameraTo]
  );

  // Follow active plane position smoothly without overriding user's zoom level
  useEffect(() => {
    if (showEarthHybrid || !followPlane || !followActiveRef.current || !activeFlight) return;
    const coords = tracksByFlightId.get(activeFlight.id) ?? buildFlightTrackCoords(activeFlight);
    const { pos } = getPlanePosition(coords, flightProgressPct);
    animateCameraTo({
      rot: [-pos[0], -pos[1], 0],
      c2d: [pos[0], pos[1]],
    });
  }, [
    showEarthHybrid,
    followPlane,
    activeFlight,
    flightProgressPct,
    animateCameraTo,
    tracksByFlightId,
  ]);

  // Smoothly fit full route when selecting a new flight, switching 3D/2D, or returning from Earth Hybrid
  useEffect(() => {
    if (showEarthHybrid || followPlane) return;
    fitGlobeRoute(activeFlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFlight?.id, mode, showEarthHybrid]);

  // Adjust simulation speed cleanly when zoomed in super close on Globe or Earth Hybrid
  useEffect(() => {
    if (!onZoomSpeedFactorChange) return;
    const dist = targetFlight?.distanceMiles ?? 500;
    if (showEarthHybrid) {
      const ratio = Math.pow(2, Math.max(0, satZoom - 7));
      onZoomSpeedFactorChange(computeZoomAdaptiveSpeedScale(ratio, dist));
    } else {
      const routeZoom = computeGlobeRouteCamera(targetFlight).zoom;
      const ratio = Math.max(1, zoomFactor / Math.max(0.95, routeZoom));
      onZoomSpeedFactorChange(computeZoomAdaptiveSpeedScale(ratio, dist));
    }
  }, [
    showEarthHybrid,
    satZoom,
    zoomFactor,
    targetFlight,
    computeGlobeRouteCamera,
    onZoomSpeedFactorChange,
  ]);

  useEffect(() => {
    if (showEarthHybrid) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const width = Math.max(300, rect.width);
    const height = Math.max(300, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Pure black Flight Deck / Flighty backdrop
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const cy = isSideBySide ? height * 0.5 : height * 0.36;
    const cx = width * 0.5;
    const baseRadius = Math.min(width, height) * (isSideBySide ? 0.39 : 0.44);

    const projection =
      mode === '3d'
        ? geoOrthographic()
            .scale(baseRadius * zoomFactor)
            .translate([cx, cy])
            .rotate(rotation)
            .clipAngle(90)
        : geoMercator()
            .center(center2D)
            .scale(Math.min(width, height) * 0.55 * zoomFactor)
            .translate([cx, cy]);

    const pathGen = geoPath(projection, ctx);

    if (mode === '3d') {
      const r = baseRadius * zoomFactor;
      if (r <= Math.max(width, height) * 2.5) {
        const limb = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.08);
        limb.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
        limb.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = limb;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.08, 0, Math.PI * 2);
        ctx.fill();

        const oceanGrad = ctx.createRadialGradient(
          cx - r * 0.2,
          cy - r * 0.2,
          r * 0.1,
          cx,
          cy,
          r
        );
        oceanGrad.addColorStop(0, '#0B0F17');
        oceanGrad.addColorStop(0.7, '#06080D');
        oceanGrad.addColorStop(1, '#020305');

        ctx.beginPath();
        pathGen({ type: 'Sphere' });
        ctx.fillStyle = oceanGrad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#070A10';
        ctx.fillRect(0, 0, width, height);
      }
    } else {
      ctx.fillStyle = '#030406';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.beginPath();
    pathGen(geoGraticule10());
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 0.65;
    ctx.stroke();

    if (landGeo) {
      ctx.beginPath();
      pathGen(landGeo);
      ctx.fillStyle = '#1B1D21';
      ctx.fill();
      ctx.strokeStyle = '#2A2D33';
      ctx.lineWidth = Math.max(0.45, 0.9 / Math.pow(zoomFactor, 0.25));
      ctx.stroke();
    }

    const flightsToDraw = activeFlight
      ? [...flights.filter((f) => f.id !== activeFlight.id), activeFlight]
      : flights;

    const hitPois: ScreenPoint[] = [];

    for (const flight of flightsToDraw) {
      const isActive = activeFlight?.id === flight.id;
      const allCoords = tracksByFlightId.get(flight.id) ?? buildFlightTrackCoords(flight);

      if (!isActive) {
        ctx.beginPath();
        pathGen({ type: 'LineString', coordinates: allCoords });
        ctx.strokeStyle = activeFlight ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = activeFlight ? 1.2 : 2.1;
        ctx.setLineDash([6, 6]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.setLineDash([]);

        for (const apt of [flight.origin, flight.destination]) {
          const p = projection([apt.lon, apt.lat]);
          if (p) {
            ctx.beginPath();
            ctx.arc(p[0], p[1], activeFlight ? 2.5 : 3.5, 0, Math.PI * 2);
            ctx.fillStyle = activeFlight ? 'rgba(255,255,255,0.28)' : '#FFFFFF';
            ctx.fill();

            if (!activeFlight) {
              ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
              const label = apt.iata;
              const tw = ctx.measureText(label).width;
              const bx = p[0] + 7;
              const by = p[1] - 10;
              ctx.fillStyle = '#FFFFFF';
              ctx.beginPath();
              ctx.roundRect(bx, by, tw + 11, 18, 9);
              ctx.fill();
              ctx.fillStyle = '#000000';
              ctx.fillText(label, bx + 5.5, by + 12.5);
            }
          }
        }
        continue;
      }

      const { pos: planeCoord, nextPos: planeNextCoord, floorIdx } = getPlanePosition(
        allCoords,
        flightProgressPct
      );
      const flownCoords = [...allCoords.slice(0, floorIdx + 1), planeCoord];
      const aheadCoords = [planeCoord, ...allCoords.slice(floorIdx + 1)];

      if (aheadCoords.length >= 2) {
        ctx.beginPath();
        pathGen({ type: 'LineString', coordinates: aheadCoords });
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 6]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (flownCoords.length >= 2 && flightProgressPct > 0) {
        const startPt = projection(flownCoords[0]);
        const endPt = projection(flownCoords[flownCoords.length - 1]);
        ctx.beginPath();
        pathGen({ type: 'LineString', coordinates: flownCoords });
        if (startPt && endPt && (startPt[0] !== endPt[0] || startPt[1] !== endPt[1])) {
          const grad = ctx.createLinearGradient(startPt[0], startPt[1], endPt[0], endPt[1]);
          grad.addColorStop(0, '#FACC15');
          grad.addColorStop(0.5, '#38BDF8');
          grad.addColorStop(1, '#6366F1');
          ctx.strokeStyle = grad;
        } else {
          ctx.strokeStyle = '#38BDF8';
        }
        ctx.lineWidth = 3.4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      for (const apt of [flight.origin, flight.destination]) {
        const pt = projection([apt.lon, apt.lat]);
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#000000';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const label = apt.iata;
        const tw = ctx.measureText(label).width;
        const bx = pt[0] + 9;
        const by = pt[1] - 11;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw + 12, 20, 6);
        ctx.fill();
        ctx.fillStyle = '#000000';
        ctx.fillText(label, bx + 6, by + 13.5);
      }

      const userSide = flight.seat?.confirmedBeforeTakeoff ? flight.seat.side : null;
      for (const poi of flight.pois) {
        const pt = projection([poi.lon, poi.lat]);
        if (!pt) continue;
        hitPois.push({ x: pt[0], y: pt[1], poi });

        const isSelected = poi.id === selectedPoiId;
        const isNearby = Math.abs(poi.progressPct - flightProgressPct) <= 9;
        const isUsersSide = !userSide || poi.side === 'BOTH' || poi.side === userSide;
        const poiVis = poiVisibilityById?.[poi.id];
        const isDimmedByConditions = Boolean(poiVis?.isDimmed);
        const isHighlightedNight = Boolean(poiVis?.isHighlightedNight);

        const baseColor =
          isHighlightedNight && !isSelected
            ? '#FACC15'
            : poi.side === 'LEFT'
            ? '#38BDF8'
            : poi.side === 'RIGHT'
            ? '#F59E0B'
            : '#34D399';

        ctx.save();
        ctx.globalAlpha = isSelected || isNearby
          ? 1
          : isDimmedByConditions
          ? 0.25
          : isUsersSide
          ? 1
          : 0.28;

        if (isSelected || isNearby || isHighlightedNight || (userSide && isUsersSide && !isDimmedByConditions)) {
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], isSelected ? 11.5 : isNearby ? 10 : isHighlightedNight ? 9.5 : 8, 0, Math.PI * 2);
          ctx.fillStyle = isHighlightedNight
            ? 'rgba(250, 204, 21, 0.28)'
            : poi.side === 'RIGHT'
            ? 'rgba(245, 158, 11, 0.22)'
            : poi.side === 'BOTH'
            ? 'rgba(52, 211, 153, 0.22)'
            : 'rgba(56, 189, 248, 0.22)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(pt[0], pt[1], isSelected ? 5.2 : isNearby ? 4.8 : 4, 0, Math.PI * 2);
        ctx.fillStyle = baseColor;
        ctx.fill();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        if (isSelected || isNearby || (isUsersSide && !isDimmedByConditions && zoomFactor >= 1.45)) {
          ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
          const labelText = poi.name;
          const tw = ctx.measureText(labelText).width;
          const lx = pt[0] - tw / 2 - 7;
          const ly = pt[1] - 24;
          ctx.fillStyle = isSelected ? '#FFFFFF' : 'rgba(24, 24, 28, 0.9)';
          ctx.beginPath();
          ctx.roundRect(lx, ly, tw + 14, 18, 6);
          ctx.fill();
          if (!isSelected) {
            ctx.strokeStyle = isNearby ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.16)';
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
          ctx.fillStyle = isSelected ? '#000000' : '#FFFFFF';
          ctx.fillText(labelText, lx + 7, ly + 12.5);
        }

        ctx.restore();
      }

      const planePt = projection(planeCoord);
      const nextPt = projection(planeNextCoord);
      if (planePt) {
        let angleRad = 0;
        if (nextPt) {
          angleRad = Math.atan2(nextPt[1] - planePt[1], nextPt[0] - planePt[0]);
        }

        ctx.save();
        ctx.translate(planePt[0], planePt[1]);
        ctx.rotate(angleRad);
        ctx.fillStyle = '#FFFFFF';
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(13, 0);
        ctx.lineTo(3.5, 2.5);
        ctx.lineTo(-2.5, 12);
        ctx.lineTo(-5.2, 12);
        ctx.lineTo(-1.8, 2.4);
        ctx.lineTo(-9, 1.8);
        ctx.lineTo(-11.8, 5);
        ctx.lineTo(-13.4, 5);
        ctx.lineTo(-11.8, 0);
        ctx.lineTo(-13.4, -5);
        ctx.lineTo(-11.8, -5);
        ctx.lineTo(-9, -1.8);
        ctx.lineTo(-1.8, -2.4);
        ctx.lineTo(-5.2, -12);
        ctx.lineTo(-2.5, -12);
        ctx.lineTo(3.5, -2.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    screenPoisRef.current = hitPois;
    ctx.restore();
  }, [
    showEarthHybrid,
    flights,
    activeFlight,
    flightProgressPct,
    selectedPoiId,
    mode,
    landGeo,
    zoomFactor,
    rotation,
    center2D,
    isSideBySide,
    tracksByFlightId,
    poiVisibilityById,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = {
        startDist: dist,
        startZoom: cameraRef.current.zoom,
        lastMidX: (pts[0].x + pts[1].x) / 2,
        lastMidY: (pts[0].y + pts[1].y) / 2,
      };
      dragRef.current.dragging = false;
      if (followPlane || isOnUserLocation) handleUserPanMap();
      return;
    }

    dragRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      startRot: [...cameraRef.current.rot],
      startCenter: [...cameraRef.current.c2d],
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      const scale = dist / pinchRef.current.startDist;
      const nextZoom = Math.max(
        MIN_GLOBE_ZOOM,
        Math.min(MAX_GLOBE_ZOOM, pinchRef.current.startZoom * scale)
      );

      const mdx = midX - pinchRef.current.lastMidX;
      const mdy = midY - pinchRef.current.lastMidY;
      pinchRef.current.lastMidX = midX;
      pinchRef.current.lastMidY = midY;

      const panLatSens = 0.25 / Math.max(0.7, nextZoom);
      if (mode === '3d') {
        const [lon, lat, roll] = cameraRef.current.rot;
        const cosLat = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
        setCameraImmediate({
          zoom: nextZoom,
          rot: [
            lon + (mdx * panLatSens) / cosLat,
            Math.max(-85, Math.min(85, lat - mdy * panLatSens)),
            roll,
          ],
        });
      } else {
        const [lon, lat] = cameraRef.current.c2d;
        const cosLat = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
        setCameraImmediate({
          zoom: nextZoom,
          c2d: [
            lon - mdx * panLatSens * 0.85,
            Math.max(-75, Math.min(80, lat + mdy * panLatSens * 0.85 * cosLat)),
          ],
        });
      }
      return;
    }

    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 4) {
      dragRef.current.moved = true;
      if (followPlane || isOnUserLocation) handleUserPanMap();
    }
    const latSens = 0.25 / Math.max(0.7, cameraRef.current.zoom);
    if (mode === '3d') {
      const [lon, lat, roll] = dragRef.current.startRot;
      const cosLat = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
      setCameraImmediate({
        rot: [
          lon + (dx * latSens) / cosLat,
          Math.max(-85, Math.min(85, lat - dy * latSens)),
          roll,
        ],
      });
    } else {
      const [lon, lat] = dragRef.current.startCenter;
      const cosLat = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
      setCameraImmediate({
        c2d: [
          lon - dx * latSens * 0.85,
          Math.max(-75, Math.min(80, lat + dy * latSens * 0.85 * cosLat)),
        ],
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);

    // Smooth handoff when lifting one of two pinch fingers back to 1-finger pan
    if (pointersRef.current.size === 1) {
      pinchRef.current = null;
      const [remaining] = Array.from(pointersRef.current.values());
      dragRef.current = {
        dragging: true,
        startX: remaining.x,
        startY: remaining.y,
        moved: true,
        startRot: [...cameraRef.current.rot],
        startCenter: [...cameraRef.current.c2d],
      };
      return;
    }

    if (pointersRef.current.size === 0) {
      pinchRef.current = null;
    }

    const wasMoved = dragRef.current.moved;
    dragRef.current.dragging = false;

    if (!wasMoved && pointersRef.current.size === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      let closest: ScreenPoint | null = null;
      let bestDist = 26;
      for (const sp of screenPoisRef.current) {
        const d = Math.hypot(sp.x - px, sp.y - py);
        if (d < bestDist) {
          bestDist = d;
          closest = sp;
        }
      }
      if (closest) {
        onSelectPoi(closest.poi);
      } else if (!activeFlight && flights.length > 0) {
        onSelectFlight(flights[0]);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const scale = Math.exp(-e.deltaY * (e.ctrlKey ? 0.009 : 0.0024));
    const next = Math.max(
      MIN_GLOBE_ZOOM,
      Math.min(MAX_GLOBE_ZOOM, cameraRef.current.targetZoom * scale)
    );
    if (e.ctrlKey) {
      setCameraImmediate({ zoom: next });
    } else {
      animateCameraTo({ zoom: next });
    }
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden bg-black select-none">
      {useMapLibreGlobe ? (
        <MapErrorBoundary
          onError={() => {
            setWebglFailed(true);
            setMode('2d');
          }}
        >
          <Suspense
            fallback={
              <div className="w-full h-full bg-[#05080F] flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-white/20 border-t-white/80 animate-spin" />
              </div>
            }
          >
            <LazyEarthHybridMap
              flights={flights}
              activeFlight={activeFlight}
              flightProgressPct={flightProgressPct}
              selectedPoiId={selectedPoiId}
              followPlane={followPlane}
              mode={mode}
              satelliteEnabled={satelliteEnabled}
              fitRouteNonce={fitRouteNonce}
              focusPlaneNonce={focusPlaneNonce}
              zoomRequest={zoomRequest}
              isSideBySide={isSideBySide}
              onUserPanMap={handleUserPanMap}
              onSelectPoi={onSelectPoi}
              onSelectFlight={onSelectFlight}
              onSelectAirport={onSelectAirport}
              onSelectExplorePoi={onSelectExplorePoi}
              onZoomChange={setSatZoom}
              onFallbackToFlat2D={() => {
                setWebglFailed(true);
                setMode('2d');
              }}
              poiVisibilityById={poiVisibilityById}
              windowViewSide={windowViewSide}
              liveTrack={liveTrack}
              onTapMap={onTapMap}
              radarEnabled={radarEnabled}
              qualityMode="high"
              nearbyPlanes={[]}
              onSelectNearbyPlane={onSelectNearbyPlane}
              userLocationRequest={userLocationRequest}
            />
          </Suspense>
        </MapErrorBoundary>
      ) : (
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
        />
      )}

      {/* Adaptive Top-Right Floating Pill:
          - Full screen mobile: 1 button -> expands popover with ALL controls & settings
          - Half screen mobile: collapsible rail with chevron toggle + pulled-out +/- zoom
          - Pill & Desktop: full sleek rail with popular toggles + +/- zoom + Layers (Nearby Live Planes & Data Providers) */}
      {(() => {
        const isMobileExpanded = !isSideBySide && (mobileDockDetent === 'full' || hideFloatingControls);
        const isCollapsedRail =
          isMobileExpanded || (!isSideBySide && hasOpenMapCard) || railCollapsed;

        return (
          <div className="absolute right-3.5 top-[calc(14px+env(safe-area-inset-top))] lg:top-4 z-40 ios-spring-ctrl flex items-start gap-2">
            {/* Popover: Full Settings on Mobile Expanded, or Map Layers (Nearby Live Planes + Data Providers) otherwise */}
            {showMapMenu && (
              <div className="w-56 p-3 rounded-2xl bg-[#111318]/96 backdrop-blur-2xl border border-white/14 shadow-2xl text-[11px] text-white/85 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white text-xs">
                    {isMobileExpanded ? 'Controls & Data' : 'Data Providers'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMapMenu(false)}
                    aria-label="Close info menu"
                    className="w-6 h-6 rounded-full hover:bg-white/15 flex items-center justify-center text-white/60"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* On Full-Screen Mobile, surface ALL navigation & view controls right inside the expanded menu */}
                {isMobileExpanded && (
                  <>
                    <div className="grid grid-cols-4 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          onOpenMyFlights();
                        }}
                        className={`py-1.5 rounded-xl border text-[10px] font-semibold flex flex-col items-center gap-1 transition ${
                          activeTab === 'flights'
                            ? 'bg-white/20 text-white border-white/25'
                            : 'bg-white/[0.06] text-white/75 border-white/[0.08] hover:text-white'
                        }`}
                      >
                        <PassportIcon className="w-3.5 h-3.5" />
                        <span>Flights</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          onOpenSearch();
                        }}
                        className={`py-1.5 rounded-xl border text-[10px] font-semibold flex flex-col items-center gap-1 transition ${
                          activeTab === 'search'
                            ? 'bg-white/20 text-white border-white/25'
                            : 'bg-white/[0.06] text-white/75 border-white/[0.08] hover:text-white'
                        }`}
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Search</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          onOpenAgents?.();
                        }}
                        aria-label="Window Seat for Agents"
                        className="py-1.5 rounded-xl border text-[10px] font-semibold flex flex-col items-center gap-1 transition bg-white/[0.06] text-white/75 border-white/[0.08] hover:text-white"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>Agents</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          onOpenSettings();
                        }}
                        className={`py-1.5 rounded-xl border text-[10px] font-semibold flex flex-col items-center gap-1 transition ${
                          activeTab === 'settings'
                            ? 'bg-white/20 text-white border-white/25'
                            : 'bg-white/[0.06] text-white/75 border-white/[0.08] hover:text-white'
                        }`}
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>Settings</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (isOffline) {
                            setShowMapMenu(false);
                            onShowHint?.(
                              'Offline Dark Map Active',
                              'Satellite imagery needs Wi-Fi. Turn off Airplane Mode in Settings for 3D Satellite.'
                            );
                            return;
                          }
                          if (webglFailed) {
                            setShowMapMenu(false);
                            onShowHint?.(
                              'Dark Vector Map Active',
                              '3D Satellite imagery requires WebGL support in this browser.'
                            );
                            return;
                          }
                          setSatelliteEnabled((s) => !s);
                        }}
                        className="py-1.5 px-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] text-white font-semibold flex items-center justify-center gap-1.5 transition"
                      >
                        {showEarthHybrid ? <Moon className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                        <span>{showEarthHybrid ? 'Dark' : 'Satellite'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode((m) => (m === '3d' ? '2d' : '3d'))}
                        className="py-1.5 px-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] text-white font-semibold flex items-center justify-center gap-1 transition"
                      >
                        <span>{mode === '3d' ? 'Switch 2D' : 'Switch 3D'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleZoomStep('in')}
                        className="py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] text-white flex items-center justify-center gap-1 transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span className="font-medium">Zoom In</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleZoomStep('out')}
                        className="py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] text-white flex items-center justify-center gap-1 transition"
                      >
                        <Minus className="w-3.5 h-3.5" />
                        <span className="font-medium">Zoom Out</span>
                      </button>
                    </div>
                  </>
                )}

                {/* Live Cloud Cover Filter Toggle (OFF by default — tucked cleanly inside vertical rail menu) */}
                {onToggleWeatherCloudImpact && (
                  <button
                    type="button"
                    onClick={onToggleWeatherCloudImpact}
                    className={`w-full px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 transition ${
                      weatherCloudImpactEnabled
                        ? 'bg-white/15 border-white/25 text-white'
                        : 'bg-white/[0.05] border-white/[0.08] text-white/80 hover:bg-white/[0.1]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-semibold text-[11px]">
                      <CloudSun className="w-3.5 h-3.5 text-white/80 shrink-0" />
                      <span>Cloud Cover Filter</span>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider ${
                        weatherCloudImpactEnabled
                          ? 'bg-[#30D158]/25 text-[#86EFAC]'
                          : 'bg-white/10 text-white/55'
                      }`}
                    >
                      {weatherCloudImpactEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}

                {/* Optional Free RainViewer Live Weather Radar Overlay (OFF by default) */}
                {useMapLibreGlobe && !isOffline && (
                  <button
                    type="button"
                    onClick={() => setRadarEnabled((v) => !v)}
                    className={`w-full px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 transition ${
                      radarEnabled
                        ? 'bg-[#38BDF8]/18 border-[#38BDF8]/40 text-white'
                        : 'bg-white/[0.05] border-white/[0.08] text-white/80 hover:bg-white/[0.1]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-semibold text-[11px]">
                      <CloudSun className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                      <span>Weather Radar</span>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider ${
                        radarEnabled
                          ? 'bg-[#38BDF8]/30 text-[#BAE6FD]'
                          : 'bg-white/10 text-white/55'
                      }`}
                    >
                      {radarEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}

                {/* Always-visible clean Data Providers & Open Licenses Attribution */}
                <div className="pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-semibold text-white/80 mb-1.5">
                    <span className="flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5" />
                      <span>Data Providers &amp; Licenses</span>
                    </span>
                    {geodataManifest?.generatedAt && (
                      <span className="text-[9px] font-mono-tabular text-white/40">
                        v{geodataManifest.version} · {geodataManifest.generatedAt.slice(0, 10)}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] leading-relaxed text-white/65 space-y-1 max-h-[210px] overflow-y-auto pr-0.5">
                    <div>
                      <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">Esri World Imagery</a> · Satellite &amp; Dark Canvas
                    </div>
                    <div>
                      <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">AWS Terrain Tiles</a> · Terrarium 3D DEM
                    </div>
                    <div>
                      <a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">OpenFreeMap</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OSM</a> (ODbL)
                    </div>
                    <div>
                      <a href="https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">NASA GIBS</a> · VIIRS Black Marble Night Lights
                    </div>
                    <div>
                      <a href="https://ourairports.com/data/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">OurAirports</a> · Runways &amp; Hubs (Public Domain)
                    </div>
                    <div>
                      <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">GeoNames</a> · Global Cities (CC BY 4.0)
                    </div>
                    <div>
                      <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">Natural Earth</a> · Coasts, Lakes &amp; Glaciers (Public Domain)
                    </div>
                    <div>
                      <a href="https://www.wikidata.org/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">Wikidata (CC0)</a> &amp; <a href="https://en.wikipedia.org/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">Wikipedia</a> (CC BY-SA 4.0)
                    </div>
                    <div>
                      <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">Open-Meteo</a> &amp; <a href="https://aviationweather.gov/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">NOAA</a> · Clouds, DEM &amp; METAR/Aurora
                    </div>
                    <div>
                      <a href="https://adsb.lol/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">adsb.lol</a> · Airplanes.live · <a href="https://adsb.fi/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">adsb.fi</a> · <a href="https://www.adsbdb.com/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">adsbdb</a> · <a href="https://opensky-network.org/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">OpenSky</a>
                    </div>
                    <div>
                      <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer" className="text-white/90 font-medium hover:underline">RainViewer</a> · Live Global Weather Radar
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="ios-glass-rail rounded-full p-1 flex flex-col items-center gap-0.5">
              {isCollapsedRail ? (
                <button
                  type="button"
                  onClick={() => {
                    if (isMobileExpanded) {
                      setShowMapMenu((v) => !v);
                    } else {
                      setRailCollapsed(false);
                    }
                  }}
                  aria-label={isMobileExpanded ? 'Expand all controls' : 'Expand map controls'}
                  title={isMobileExpanded ? 'Controls & Map' : 'Expand Map Controls'}
                  className={`w-[38px] h-[38px] rounded-full flex items-center justify-center transition ${
                    showMapMenu
                      ? 'bg-white/20 text-white'
                      : 'text-white/85 hover:bg-white/12'
                  }`}
                >
                  {isMobileExpanded ? (
                    <Layers className="w-[17px] h-[17px]" />
                  ) : (
                    <ChevronDown className="w-[17px] h-[17px]" />
                  )}
                </button>
              ) : (
                <>
                  {/* 1. Passport */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      onOpenMyFlights();
                    }}
                    aria-label="My Flights"
                    title="My Flights"
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                      activeTab === 'flights'
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <PassportIcon className="w-[16px] h-[16px]" />
                  </button>

                  {/* 2. Search */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      onOpenSearch();
                    }}
                    aria-label="Search flights"
                    title="Search Flights"
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                      activeTab === 'search'
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Search className="w-[15px] h-[15px]" />
                  </button>

                  {/* 3. Window Seat for Agents (Directly below Search, above Settings) */}
                  {onOpenAgents && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMapMenu(false);
                        onOpenAgents();
                      }}
                      aria-label="Window Seat for Agents"
                      title="Window Seat for Agents"
                      className="w-[38px] h-[34px] rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 active:scale-95 transition"
                    >
                      <Bot className="w-[15px] h-[15px]" />
                    </button>
                  )}

                  {/* 4. Settings */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      onOpenSettings();
                    }}
                    aria-label="Settings"
                    title="Settings"
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                      activeTab === 'settings'
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Settings className="w-[15px] h-[15px]" />
                  </button>

                  <div className="w-5 h-px bg-white/15 my-0.5" />

                  {/* 4. Location / Follow Plane <-> Flight Path (switches to Location icon when on user location or following flight) */}
                  {(() => {
                    const isLockedOnTarget = followPlane || isOnUserLocation;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          if (isLockedOnTarget) {
                            handleShowFullPath();
                          } else {
                            handleZoomInOnFlight();
                          }
                        }}
                        aria-label={
                          isLockedOnTarget
                            ? isOnUserLocation && !activeFlight
                              ? 'Centered on your location (tap for route overview)'
                              : 'Tracking aircraft (tap to fit flight path)'
                            : activeFlight
                            ? 'Viewing flight path (tap to follow plane)'
                            : 'Tap to center on your location'
                        }
                        title={
                          isLockedOnTarget
                            ? isOnUserLocation && !activeFlight
                              ? 'Your Location · Tap for Route Overview'
                              : 'Following Plane · Tap to Fit Flight Path'
                            : activeFlight
                            ? 'Flight Path · Tap to Follow Plane'
                            : 'Tap for My Location'
                        }
                        className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                          isLockedOnTarget
                            ? 'bg-white/24 text-white ring-1 ring-white/20'
                            : 'text-white/75 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        <MorphIcon stateKey={isLockedOnTarget ? 'nav' : 'route'}>
                          {isLockedOnTarget ? (
                            <Navigation className="w-[15px] h-[15px]" />
                          ) : (
                            <Route className="w-[15px] h-[15px]" />
                          )}
                        </MorphIcon>
                      </button>
                    );
                  })()}

                  {/* 5. Satellite <-> Dark (shows CURRENT active map style) */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      if (isOffline) {
                        onShowHint?.(
                          'Offline Dark Map Active',
                          'Satellite imagery needs Wi-Fi. Turn off Airplane Mode in Settings for 3D Satellite.'
                        );
                        return;
                      }
                      if (webglFailed) {
                        onShowHint?.(
                          'Dark Vector Map Active',
                          '3D Satellite imagery requires WebGL support in this browser.'
                        );
                        return;
                      }
                      setSatelliteEnabled((s) => !s);
                    }}
                    aria-label={showEarthHybrid ? 'Satellite active (tap for dark map)' : 'Dark map active (tap for satellite)'}
                    title={showEarthHybrid ? 'Satellite Map · Tap for Dark' : 'Dark Map · Tap for Satellite'}
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                      showEarthHybrid
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <MorphIcon stateKey={showEarthHybrid ? 'sat' : 'dark'}>
                      {showEarthHybrid ? (
                        <Globe className="w-[15px] h-[15px]" />
                      ) : (
                        <Moon className="w-[15px] h-[15px]" />
                      )}
                    </MorphIcon>
                  </button>

                  {/* 6. 3D <-> 2D (shows CURRENT active projection) */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      setMode((m) => (m === '3d' ? '2d' : '3d'));
                    }}
                    aria-label={mode === '3d' ? '3D active (tap for 2D)' : '2D active (tap for 3D)'}
                    title={mode === '3d' ? '3D Globe · Tap for 2D' : '2D Map · Tap for 3D'}
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center text-[11px] font-bold transition ${
                      mode === '3d'
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <MorphIcon stateKey={mode}>
                      <span>{mode === '3d' ? '3D' : '2D'}</span>
                    </MorphIcon>
                  </button>

                  {/* 7. Info (Data Providers) */}
                  <button
                    type="button"
                    onClick={() => setShowMapMenu((v) => !v)}
                    aria-label="Data providers information"
                    aria-expanded={showMapMenu}
                    title="Data Providers"
                    className={`w-[38px] h-[34px] rounded-full flex items-center justify-center transition ${
                      showMapMenu
                        ? 'bg-white/24 text-white ring-1 ring-white/20'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Info className="w-[15px] h-[15px]" />
                  </button>

                  <div className="w-5 h-px bg-white/15 my-0.5" />

                  {/* 8. Zoom + / - pulled out for instant access */}
                  <button
                    type="button"
                    onClick={() => handleZoomStep('in')}
                    aria-label="Zoom in"
                    title="Zoom in"
                    className="w-[38px] h-[32px] rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition"
                  >
                    <Plus className="w-[15px] h-[15px]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleZoomStep('out')}
                    aria-label="Zoom out"
                    title="Zoom out"
                    className="w-[38px] h-[32px] rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition"
                  >
                    <Minus className="w-[15px] h-[15px]" />
                  </button>

                  {/* 9. Neutral Grey Wi-Fi Status (Wifi = connected/loaded, WifiOff = offline/unloaded) */}
                  {onToggleOfflineCache && (
                    <>
                      <div className="w-5 h-px bg-white/15 my-0.5" />
                      <button
                        type="button"
                        onClick={() => {
                          setShowMapMenu(false);
                          onToggleOfflineCache();
                        }}
                        aria-label={
                          !isOffline || targetFlight?.offlinePackDownloaded
                            ? 'Connected / Loaded for airplane mode'
                            : 'Disconnected — tap to load for airplane mode or connect to plane Wi-Fi'
                        }
                        title={
                          isOffline && !targetFlight?.offlinePackDownloaded
                            ? 'Disconnected · Tap for Plane Wi-Fi'
                            : targetFlight?.offlinePackDownloaded
                            ? 'Loaded · Offline Ready'
                            : 'Connected · Tap to Cache Offline'
                        }
                        className="w-[38px] h-[34px] rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12 transition"
                      >
                        {isOffline && !targetFlight?.offlinePackDownloaded ? (
                          <WifiOff className="w-[15px] h-[15px] text-white/50" />
                        ) : (
                          <Wifi className="w-[15px] h-[15px]" />
                        )}
                      </button>
                    </>
                  )}

                  {/* Collapsible toggle on Mobile, Tablet & Desktop */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMapMenu(false);
                      setRailCollapsed(true);
                    }}
                    aria-label="Collapse map controls"
                    title="Collapse controls"
                    className="w-[38px] h-[30px] rounded-full flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition"
                  >
                    <ChevronUp className="w-[15px] h-[15px]" />
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })()}
      {/* Minimal RainViewer Radar Legend (only rendered when Radar is toggled ON) */}
      {radarEnabled && useMapLibreGlobe && !isOffline && (
        <div
          className="pointer-events-none absolute top-3 left-3 z-20 ios-glass-pill rounded-full px-2.5 py-1 flex items-center gap-2 text-[10px] font-medium text-white/85"
          style={{ marginTop: 'env(safe-area-inset-top, 0px)' }}
        >
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
            Rain
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
            Heavy
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
            Snow
          </span>
        </div>
      )}
    </div>
  );
};
