/**
 * WindowSeat Honest Live Flight Tracking Engine
 * - Single shared IATA -> ICAO callsign resolution (src/data/airlines.ts)
 * - Checks mainline + ALL regional partner callsigns (DAL, EDV, RPA, SKW, ENY, JIA, PDT, etc.) in 1 batched call
 * - Backfills real takeoff-to-current GPS path from departure runway via OpenSky /v2/track/{hex}
 * - 7-state flight phase machine: SCHEDULED -> TAXI -> TAKEOFF_ROLL -> AIRBORNE -> CRUISE -> DESCENT -> LANDED
 * - Prefers Phone GPS when user opts in (works in Airplane Mode near window)
 */

import type { FlightRecord } from '../types/flight';
import {
  AIRLINE_IATA_TO_ICAO,
  buildCallsignCandidates,
} from '../data/airlines';
import { buildFlightTrackCoords, computeBearingDeg } from './flightTrack';
import {
  getFlightDepartureMs,
  getFlightEndMs,
  getScheduledFlightProgressPct,
} from './flightSchedule';

export { AIRLINE_IATA_TO_ICAO, buildCallsignCandidates };

export type LiveTrackingPhase =
  | 'SCHEDULED'
  | 'TAXI'
  | 'TAKEOFF_ROLL'
  | 'AIRBORNE'
  | 'CRUISE'
  | 'DESCENT'
  | 'LANDED';

export type TelemetrySourceKind =
  | 'gps-live'
  | 'adsb-live'
  | 'offline-synced'
  | 'estimated'
  | 'waiting';

export interface TrajectoryPoint {
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKt: number;
  trackDeg: number;
  verticalRateFpm: number;
  timestampMs: number;
  provenance: 'confirmed-adsb' | 'confirmed-gps' | 'estimated';
}

export interface LiveTrackState {
  flightId: string;
  phase: LiveTrackingPhase;
  syncKind: TelemetrySourceKind;
  statusLabel: string;
  providerName?: string;
  icao24?: string;
  registration?: string;
  squawk?: string;
  callsignUsed?: string;
  confirmedPoints: TrajectoryPoint[];
  estimatedBridgePoints: Array<[number, number]>;
  currentLat: number | null;
  currentLon: number | null;
  currentAltFt: number | null;
  currentSpeedKt: number | null;
  currentTrackDeg: number | null;
  progressPct: number;
  actualTakeoffMs: number | null;
  lastFixMs: number | null;
  limitedData: boolean;
}

const TRACK_STORAGE_PREFIX = 'ws_live_track_v1_';
const DEG = Math.PI / 180;

export function getDataProxyUrl(): string | null {
  const viteRaw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_DATA_PROXY_URL as string | undefined)
      : undefined;
  const nodeEnv = (
    globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const nodeRaw = nodeEnv?.VITE_DATA_PROXY_URL;
  const trimmed = (viteRaw || nodeRaw || '').trim().replace(/\/+$/, '');
  if (trimmed.length > 0) return trimmed;

  // Automatic local dev proxy fallback when running via `npm run dev` (`tsx server.ts`)
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/proxy';
    }
    if (host.endsWith('github.io')) {
      return 'https://window-seat-proxy.zaksuhar.workers.dev';
    }
  }
  return null;
}

export function hasLiveDataProxyConfigured(): boolean {
  return getDataProxyUrl() !== null;
}

function haversineNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3440.065;
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export interface RichAdsbFix {
  icao24: string;
  callsign: string;
  registration?: string;
  squawk?: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKt: number;
  trackDeg: number;
  verticalRateFpm: number;
  onGround: boolean;
  provider: 'adsb.lol' | 'flyitalyadsb' | 'adsb.fi' | 'proxy';
  timestampMs: number;
  seenAgeSec: number;
  /** Observed ICAO aircraft type code from ADS-B (e.g. "B739", "A21N", "E75L") */
  aircraftCode?: string;
  /** Observed aircraft description from ADS-B */
  aircraftDesc?: string;
  /** Observed aircraft operator from ADS-B */
  operatorName?: string;
}

interface RawProxyAcItem {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
  squawk?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  seen_pos?: number;
  seen?: number;
}

function parseAcItemToRichFix(
  ac: RawProxyAcItem,
  fallbackCallsign: string,
  sourceName?: string
): RichAdsbFix | null {
  if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') return null;
  const ageSec = typeof ac.seen_pos === 'number' ? ac.seen_pos : ac.seen ?? 0;
  if (ageSec > 120) return null;

  const onGround = ac.alt_baro === 'ground';
  const rawAlt =
    typeof ac.alt_baro === 'number'
      ? ac.alt_baro
      : typeof ac.alt_geom === 'number'
      ? ac.alt_geom
      : 0;
  const gsKt = typeof ac.gs === 'number' ? Math.round(ac.gs) : 0;
  const vRate =
    typeof ac.baro_rate === 'number'
      ? Math.round(ac.baro_rate)
      : typeof ac.geom_rate === 'number'
      ? Math.round(ac.geom_rate)
      : 0;
  const provider: RichAdsbFix['provider'] =
    sourceName === 'flyitalyadsb' || sourceName === 'adsb.fi' || sourceName === 'adsb.lol'
      ? sourceName
      : 'adsb.lol';

  return {
    icao24: (ac.hex || '').trim().toLowerCase(),
    callsign: (ac.flight || fallbackCallsign).trim().toUpperCase(),
    registration: ac.r ? ac.r.trim().toUpperCase() : undefined,
    squawk: ac.squawk ? String(ac.squawk).trim() : undefined,
    lat: ac.lat,
    lon: ac.lon,
    altitudeFt: onGround ? 0 : Math.max(0, Math.round(rawAlt)),
    groundSpeedKt: gsKt,
    trackDeg: typeof ac.track === 'number' ? Math.round(ac.track) : 0,
    verticalRateFpm: vRate,
    onGround,
    provider,
    timestampMs: Date.now() - Math.max(0, Math.round(ageSec * 1000)),
    seenAgeSec: Math.max(0, Math.round(ageSec)),
    aircraftCode: ac.t ? ac.t.trim().toUpperCase() : undefined,
    aircraftDesc: ac.desc ? ac.desc.trim() : undefined,
    operatorName: ac.ownOp ? ac.ownOp.trim() : undefined,
  };
}

/**
 * Fetches a live ADS-B aircraft fix checking mainline + ALL regional partner callsigns
 * (e.g. DAL5780, EDV5780, RPA5780, SKW5780, DL5780) in ONE batched request, with automatic
 * parallel single-callsign fallback if talking to an older un-upgraded proxy worker.
 */
export async function fetchRichLiveAdsbFix(
  flightNumber: string,
  isOffline = false,
  fetchImpl: typeof fetch = fetch
): Promise<RichAdsbFix | null> {
  if (isOffline) return null;
  const proxyUrl = getDataProxyUrl();
  if (!proxyUrl) return null;

  const candidates = buildCallsignCandidates(flightNumber).slice(0, 10);
  if (candidates.length === 0) return null;
  const acceptedSet = new Set(candidates.map((c) => c.toUpperCase()));

  const pickBestFix = (items: RawProxyAcItem[], source?: string): RichAdsbFix | null => {
    const parsed: RichAdsbFix[] = [];
    for (const item of items) {
      const reportedCs = (item.flight || '').trim().toUpperCase();
      if (reportedCs && !acceptedSet.has(reportedCs)) continue;
      const fix = parseAcItemToRichFix(item, candidates[0], source);
      if (fix) parsed.push(fix);
    }
    if (parsed.length === 0) return null;
    // Prefer airborne / fresher fixes, then earlier candidate priority (mainline -> primary regional)
    parsed.sort((a, b) => {
      if (a.onGround !== b.onGround) return a.onGround ? 1 : -1;
      const idxA = candidates.indexOf(a.callsign);
      const idxB = candidates.indexOf(b.callsign);
      if (idxA !== idxB && idxA !== -1 && idxB !== -1) return idxA - idxB;
      return a.seenAgeSec - b.seenAgeSec;
    });
    return parsed[0];
  };

  // 1. Single-round-trip comma-batched query
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4200);
  let needLegacyFanout = false;
  try {
    const batchRes = await fetchImpl(
      `${proxyUrl}/v2/callsign/${candidates.map((c) => encodeURIComponent(c)).join(',')}`,
      { signal: controller.signal }
    );
    if (batchRes.ok) {
      const data = (await batchRes.json()) as { source?: string; ac?: RawProxyAcItem[] };
      if (Array.isArray(data.ac)) {
        return pickBestFix(data.ac, data.source);
      }
    } else if (batchRes.status === 400 && candidates.length > 1) {
      needLegacyFanout = true;
    }
  } catch {
    needLegacyFanout = candidates.length > 1;
  } finally {
    clearTimeout(timeout);
  }

  // 2. Legacy parallel fan-out across ALL candidates (never truncates at 2!)
  if (needLegacyFanout) {
    const fanCtrl = new AbortController();
    const fanTimer = setTimeout(() => fanCtrl.abort(), 4200);
    try {
      const results = await Promise.all(
        candidates.map(async (cs) => {
          try {
            const r = await fetchImpl(`${proxyUrl}/v2/callsign/${encodeURIComponent(cs)}`, {
              signal: fanCtrl.signal,
            });
            if (!r.ok) return [] as RawProxyAcItem[];
            const d = (await r.json()) as { ac?: RawProxyAcItem[] };
            return Array.isArray(d.ac) ? d.ac : [];
          } catch {
            return [] as RawProxyAcItem[];
          }
        })
      );
      return pickBestFix(results.flat(), 'adsb.lol');
    } finally {
      clearTimeout(fanTimer);
    }
  }

  return null;
}

/**
 * Backfills the aircraft's actual takeoff-to-current GPS trajectory from OpenSky via our edge proxy
 * (`/v2/track/{icao24}`), validating that the leg is active and inside the flight corridor
 * so earlier flights by the same tail are never attached.
 */
export async function fetchHistoricalAdsbTrack(
  icao24: string,
  flight?: FlightRecord | null,
  isOffline = false,
  fetchImpl: typeof fetch = fetch
): Promise<TrajectoryPoint[]> {
  if (isOffline) return [];
  const hex = (icao24 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) return [];
  const proxyUrl = getDataProxyUrl();
  if (!proxyUrl) return [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4800);
  try {
    const res = await fetchImpl(`${proxyUrl}/v2/track/${encodeURIComponent(hex)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      icao24?: string;
      callsign?: string;
      startTime?: number;
      endTime?: number;
      path?: unknown[][];
    };
    if (!Array.isArray(data.path) || data.path.length < 2) return [];

    // Reject stale historical legs that ended > 3 hours ago
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof data.endTime === 'number' && nowSec - data.endTime > 3 * 3600) {
      return [];
    }

    const pts: TrajectoryPoint[] = [];
    for (const row of data.path) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const [tSec, lat, lon, baroAltM, trackDeg, onGround] = row;
      if (typeof lat !== 'number' || typeof lon !== 'number') continue;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const tsMs = typeof tSec === 'number' ? tSec * 1000 : Date.now();
      const altFt =
        Boolean(onGround)
          ? 0
          : typeof baroAltM === 'number' && Number.isFinite(baroAltM)
          ? Math.max(0, Math.round(baroAltM * 3.28084))
          : 0;
      const hdg = typeof trackDeg === 'number' && Number.isFinite(trackDeg) ? Math.round(trackDeg) : 0;

      if (flight) {
        const { crossTrackNm } = projectPositionOntoFlight(flight, lat, lon);
        if (crossTrackNm > 400) continue;
      }

      pts.push({
        lat,
        lon,
        altitudeFt: altFt,
        groundSpeedKt: 0,
        trackDeg: hdg,
        verticalRateFpm: 0,
        timestampMs: tsMs,
        provenance: 'confirmed-adsb',
      });
    }

    // If flight is provided, trim any pre-origin leg points before the closest approach to origin airport
    if (flight && pts.length >= 3) {
      let originIdx = 0;
      let minOriginDist = Infinity;
      for (let i = 0; i < Math.min(pts.length, 30); i++) {
        const d = haversineNm(flight.origin.lat, flight.origin.lon, pts[i].lat, pts[i].lon);
        if (d <= minOriginDist) {
          minOriginDist = d;
          originIdx = i;
        }
      }
      if (minOriginDist <= 25 && originIdx > 0) {
        return pts.slice(originIdx);
      }
    }

    return pts;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Projects any live (lat, lon) onto the flight's planned great-circle/waypoint track
 * returning progress percentage [0..100] and cross-track deviation in nautical miles.
 */
export function projectPositionOntoFlight(
  flight: FlightRecord,
  lat: number,
  lon: number
): { progressPct: number; crossTrackNm: number } {
  const coords = buildFlightTrackCoords(flight);
  if (coords.length < 2) return { progressPct: 0, crossTrackNm: 0 };
  let bestIdx = 0;
  let bestNm = Infinity;
  for (let i = 0; i < coords.length; i++) {
    const d = haversineNm(coords[i][1], coords[i][0], lat, lon);
    if (d < bestNm) {
      bestNm = d;
      bestIdx = i;
    }
  }
  const progressPct = Math.max(0, Math.min(100, (bestIdx / (coords.length - 1)) * 100));
  return { progressPct, crossTrackNm: bestNm };
}

/**
 * Builds a clean estimated departure bridge from the departure airport/runway threshold
 * to the first confirmed ADS-B observation when live tracking starts mid-flight
 * and historical telemetry is unavailable. Never marked as confirmed ADS-B.
 */
export function buildEstimatedDepartureBridge(
  flight: FlightRecord,
  firstConfirmed: TrajectoryPoint
): Array<[number, number]> {
  const distFromOriginNm = haversineNm(
    flight.origin.lat,
    flight.origin.lon,
    firstConfirmed.lat,
    firstConfirmed.lon
  );
  if (distFromOriginNm < 3.5) return [];

  const coords = buildFlightTrackCoords(flight);
  const { progressPct } = projectPositionOntoFlight(flight, firstConfirmed.lat, firstConfirmed.lon);
  const stopIdx = Math.max(1, Math.floor((progressPct / 100) * (coords.length - 1)));
  const bridge: Array<[number, number]> = [
    [flight.origin.lon, flight.origin.lat],
    ...coords.slice(1, stopIdx),
    [firstConfirmed.lon, firstConfirmed.lat],
  ];
  return bridge;
}

/**
 * Computes the next flight phase in the 7-state machine using ADS-B / GPS telemetry.
 * Handles takeoff detection, climb->cruise->descent transitions, landing, and aborted takeoff/gate return.
 */
export function evaluateFlightPhaseTransition(
  prevPhase: LiveTrackingPhase,
  fix: Pick<RichAdsbFix, 'lat' | 'lon' | 'altitudeFt' | 'groundSpeedKt' | 'verticalRateFpm' | 'onGround'>,
  flight: FlightRecord
): LiveTrackingPhase {
  const distOriginNm = haversineNm(flight.origin.lat, flight.origin.lon, fix.lat, fix.lon);
  const distDestNm = haversineNm(flight.destination.lat, flight.destination.lon, fix.lat, fix.lon);
  const cruiseFloor = Math.max(10_000, (flight.cruiseAltitudeFt || 30_000) * 0.78);

  if ((fix.onGround || (fix.altitudeFt < 500 && fix.groundSpeedKt < 45)) && distDestNm < 12) {
    return 'LANDED';
  }

  if (fix.onGround && distOriginNm < 12) {
    if (fix.groundSpeedKt >= 65) return 'TAKEOFF_ROLL';
    if (fix.groundSpeedKt >= 4 || prevPhase === 'TAKEOFF_ROLL' || prevPhase === 'TAXI') {
      return 'TAXI';
    }
    return 'SCHEDULED';
  }

  const isAirborneNow =
    !fix.onGround &&
    (fix.altitudeFt >= 350 || (fix.groundSpeedKt >= 80 && fix.verticalRateFpm >= 200));

  if (isAirborneNow) {
    if (fix.altitudeFt >= cruiseFloor && Math.abs(fix.verticalRateFpm) < 450) {
      return 'CRUISE';
    }
    if (
      (prevPhase === 'CRUISE' || prevPhase === 'DESCENT' || distDestNm < Math.max(40, flight.distanceMiles * 0.28)) &&
      fix.verticalRateFpm <= -350
    ) {
      return 'DESCENT';
    }
    return 'AIRBORNE';
  }

  return prevPhase;
}

/**
 * Appends a new confirmed trajectory observation with deduplication and teleport/outlier rejection.
 */
export function appendTrajectoryPointSafe(
  existing: TrajectoryPoint[],
  incoming: TrajectoryPoint
): TrajectoryPoint[] {
  if (existing.length === 0) return [incoming];
  const last = existing[existing.length - 1];

  const dtSec = (incoming.timestampMs - last.timestampMs) / 1000;
  const distNm = haversineNm(last.lat, last.lon, incoming.lat, incoming.lon);
  if (dtSec < 1 && distNm < 0.05) return existing;
  if (distNm < 0.04 && Math.abs(incoming.altitudeFt - last.altitudeFt) < 50) return existing;

  if (dtSec > 0 && dtSec < 120) {
    const impliedKt = (distNm / dtSec) * 3600;
    if (impliedKt > 920) {
      return existing;
    }
  }

  const next = [...existing, incoming];
  if (next.length > 500) {
    return next.filter((_, idx) => idx === 0 || idx === next.length - 1 || idx % 2 === 0);
  }
  return next;
}

/**
 * Merges an OpenSky backfilled runway-to-current trajectory cleanly behind live ADS-B observations.
 */
export function mergeBackfilledTrajectory(
  backfilled: TrajectoryPoint[],
  livePoints: TrajectoryPoint[]
): TrajectoryPoint[] {
  if (backfilled.length === 0) return livePoints;
  if (livePoints.length === 0) return backfilled;
  const firstLiveTs = livePoints[0].timestampMs;
  const prefix = backfilled.filter((p) => p.timestampMs < firstLiveTs - 2000);
  let merged: TrajectoryPoint[] = [];
  for (const pt of [...prefix, ...livePoints]) {
    merged = appendTrajectoryPointSafe(merged, pt);
  }
  return merged;
}

/**
 * Flight-identity & route-corridor validation guard:
 * Prevents recycled flight numbers, codeshares, or wrong-date flights from hijacking telemetry.
 */
export function validateAdsbFixForFlight(
  fix: RichAdsbFix,
  flight: FlightRecord
): { valid: boolean; reason?: string } {
  if (
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lon) ||
    Math.abs(fix.lat) > 90 ||
    Math.abs(fix.lon) > 180
  ) {
    return { valid: false, reason: 'Invalid coordinates' };
  }
  if (fix.groundSpeedKt > 850 || fix.altitudeFt > 60_000) {
    return { valid: false, reason: 'Implausible speed/altitude' };
  }
  const { crossTrackNm } = projectPositionOntoFlight(flight, fix.lat, fix.lon);
  if (crossTrackNm > 400) {
    return { valid: false, reason: `Out of corridor (${Math.round(crossTrackNm)} nm)` };
  }
  const depMs = getFlightDepartureMs(flight);
  if (depMs !== null) {
    const hoursFromDep = (Date.now() - depMs) / 3_600_000;
    if (hoursFromDep < -24 || hoursFromDep > Math.max(36, flight.durationMinutes / 60 + 24)) {
      return { valid: false, reason: 'Outside flight date window' };
    }
  }
  return { valid: true };
}

export function isLiveTrackStale(track: LiveTrackState | null, thresholdMs = 90_000): boolean {
  if (!track || !track.lastFixMs) return false;
  if (track.syncKind !== 'adsb-live' && track.syncKind !== 'gps-live') return false;
  return Date.now() - track.lastFixMs > thresholdMs;
}

export function getAdaptivePollIntervalMs(phase: LiveTrackingPhase, consecutiveErrors = 0): number {
  if (phase === 'LANDED') return 0;
  const base =
    phase === 'TAXI' || phase === 'TAKEOFF_ROLL'
      ? 30_000
      : phase === 'AIRBORNE' || phase === 'CRUISE' || phase === 'DESCENT'
      ? 60_000
      : 75_000;
  const backoff = Math.min(4, Math.pow(1.6, Math.max(0, consecutiveErrors)));
  return Math.round(base * backoff);
}

export function computeDeadReckonedPosition(
  lastPoint: TrajectoryPoint,
  nowMs: number
): { lat: number; lon: number; trackDeg: number } {
  const dtSec = Math.max(0, Math.min(45, (nowMs - lastPoint.timestampMs) / 1000));
  if (dtSec <= 0.2 || lastPoint.groundSpeedKt < 40) {
    return { lat: lastPoint.lat, lon: lastPoint.lon, trackDeg: lastPoint.trackDeg };
  }
  const distNm = (lastPoint.groundSpeedKt * dtSec) / 3600;
  const distDeg = distNm / 60;
  const rad = lastPoint.trackDeg * DEG;
  const dLat = Math.cos(rad) * distDeg;
  const dLon = (Math.sin(rad) * distDeg) / Math.max(0.2, Math.cos(lastPoint.lat * DEG));
  return {
    lat: Math.max(-89.5, Math.min(89.5, lastPoint.lat + dLat)),
    lon: ((((lastPoint.lon + dLon) + 180) % 360 + 360) % 360) - 180,
    trackDeg: lastPoint.trackDeg,
  };
}

export function loadPersistedLiveTrack(flightId: string): LiveTrackState | null {
  try {
    const raw = localStorage.getItem(`${TRACK_STORAGE_PREFIX}${flightId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveTrackState;
    if (parsed.lastFixMs && Date.now() - parsed.lastFixMs > 18 * 3600 * 1000) {
      localStorage.removeItem(`${TRACK_STORAGE_PREFIX}${flightId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function persistLiveTrack(state: LiveTrackState): void {
  try {
    localStorage.setItem(`${TRACK_STORAGE_PREFIX}${state.flightId}`, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function createInitialLiveTrackState(
  flight: FlightRecord,
  isOffline: boolean,
  nowMs = Date.now()
): LiveTrackState {
  const persisted = loadPersistedLiveTrack(flight.id);
  if (persisted) return persisted;

  const depMs = getFlightDepartureMs(flight);
  const arrMs = getFlightEndMs(flight);
  const isScheduledInFlight =
    depMs !== null && arrMs !== null && arrMs > depMs && nowMs >= depMs && nowMs <= arrMs;

  const estProgress = isScheduledInFlight
    ? getScheduledFlightProgressPct(flight, nowMs)
    : 0;

  return {
    flightId: flight.id,
    phase: isScheduledInFlight ? 'CRUISE' : 'SCHEDULED',
    syncKind: isOffline ? 'offline-synced' : isScheduledInFlight ? 'estimated' : 'waiting',
    statusLabel: isOffline
      ? 'Offline Synced'
      : isScheduledInFlight
      ? 'Estimated'
      : 'Waiting for Takeoff',
    confirmedPoints: [],
    estimatedBridgePoints: [],
    currentLat: flight.origin.lat,
    currentLon: flight.origin.lon,
    currentAltFt: 0,
    currentSpeedKt: 0,
    currentTrackDeg: computeBearingDeg(
      [flight.origin.lon, flight.origin.lat],
      [flight.destination.lon, flight.destination.lat]
    ),
    progressPct: estProgress,
    actualTakeoffMs: null,
    lastFixMs: null,
    limitedData: isOffline,
  };
}

export function buildGpsTrajectoryPoint(
  flight: FlightRecord,
  pos: GeolocationPosition
): { point: TrajectoryPoint; progressPct: number; isInCorridor: boolean } {
  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  const altFt =
    typeof pos.coords.altitude === 'number' && Number.isFinite(pos.coords.altitude)
      ? Math.max(0, Math.round(pos.coords.altitude * 3.28084))
      : 0;
  const gsKt =
    typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed > 0
      ? Math.round(pos.coords.speed * 1.94384)
      : 0;
  const trackDeg =
    typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
      ? Math.round(pos.coords.heading)
      : 0;

  const { progressPct, crossTrackNm } = projectPositionOntoFlight(flight, lat, lon);
  const isInCorridor = crossTrackNm <= 65 && (gsKt >= 65 || altFt >= 1500 || progressPct <= 5);

  return {
    point: {
      lat,
      lon,
      altitudeFt: altFt,
      groundSpeedKt: gsKt,
      trackDeg,
      verticalRateFpm: 0,
      timestampMs: pos.timestamp || Date.now(),
      provenance: 'confirmed-gps',
    },
    progressPct,
    isInCorridor,
  };
}
