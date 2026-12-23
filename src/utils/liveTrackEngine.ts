/**
 * WindowSeat Honest Live Flight Tracking Engine
 * - Single shared IATA -> ICAO callsign resolution (src/data/airlines.ts)
 * - 7-state flight phase machine: SCHEDULED -> TAXI -> TAKEOFF_ROLL -> AIRBORNE -> CRUISE -> DESCENT -> LANDED
 * - Prefers Phone GPS when user opts in (works in Airplane Mode near window)
 * - Live ADS-B only runs when VITE_DATA_PROXY_URL is configured (never sprays CORS-blocked feeds or claims fake "live")
 * - Respectful adaptive polling (35s taxi, 75s cruise, stops after landing), 90s freshness guard, corridor & callsign validation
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

function getDataProxyUrl(): string | null {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_DATA_PROXY_URL as string | undefined)
      : undefined;
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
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
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKt: number;
  trackDeg: number;
  verticalRateFpm: number;
  onGround: boolean;
  provider: 'adsb.lol' | 'proxy';
  timestampMs: number;
  /** Observed ICAO aircraft type code from ADS-B (e.g. "B739", "A21N", "E75L") */
  aircraftCode?: string;
  /** Observed aircraft description from ADS-B */
  aircraftDesc?: string;
}

/**
 * Fetches a live ADS-B aircraft fix ONLY through the configured VITE_DATA_PROXY_URL
 * (which proxies api.adsb.lol/v2/callsign/{CALLSIGN} with short caching and CORS headers).
 * Rejects positions older than 90 seconds or mismatched callsigns.
 * Returns null cleanly when no proxy is configured so browsers never spray CORS-blocked feeds.
 */
export async function fetchRichLiveAdsbFix(
  flightNumber: string,
  isOffline = false
): Promise<RichAdsbFix | null> {
  if (isOffline) return null;
  const proxyUrl = getDataProxyUrl();
  if (!proxyUrl) return null;

  const candidates = buildCallsignCandidates(flightNumber);
  if (candidates.length === 0) return null;
  const acceptedSet = new Set(candidates.map((c) => c.toUpperCase()));

  for (const callsign of candidates.slice(0, 2)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(
        `${proxyUrl}/v2/callsign/${encodeURIComponent(callsign)}`,
        { signal: controller.signal }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        now?: number;
        ac?: Array<{
          hex?: string;
          flight?: string;
          t?: string;
          desc?: string;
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
        }>;
      };
      const ac = data.ac?.find((item) => {
        if (typeof item.lat !== 'number' || typeof item.lon !== 'number') return false;
        // Reject stale positions older than 90 seconds
        const ageSec = typeof item.seen_pos === 'number' ? item.seen_pos : item.seen ?? 0;
        if (ageSec > 90) return false;
        const reportedCs = (item.flight || '').trim().toUpperCase();
        if (reportedCs && !acceptedSet.has(reportedCs)) return false;
        return true;
      });
      if (!ac || typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;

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
      const ageSec = typeof ac.seen_pos === 'number' ? ac.seen_pos : ac.seen ?? 0;

      return {
        icao24: (ac.hex || '').toLowerCase(),
        callsign: (ac.flight || callsign).trim().toUpperCase(),
        lat: ac.lat,
        lon: ac.lon,
        altitudeFt: onGround ? 0 : Math.max(0, Math.round(rawAlt)),
        groundSpeedKt: gsKt,
        trackDeg: typeof ac.track === 'number' ? Math.round(ac.track) : 0,
        verticalRateFpm: vRate,
        onGround,
        provider: 'adsb.lol',
        timestampMs: Date.now() - Math.max(0, Math.round(ageSec * 1000)),
        aircraftCode: ac.t ? ac.t.trim().toUpperCase() : undefined,
        aircraftDesc: ac.desc ? ac.desc.trim() : undefined,
      };
    } catch {
      // fall through
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

/**
 * Historical track backfill is disabled in browser-only builds unless proven to belong
 * to the exact same flight leg (never attaches unrelated earlier flights).
 */
export async function fetchHistoricalAdsbTrack(
  _icao24: string,
  _isOffline = false
): Promise<TrajectoryPoint[]> {
  return [];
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

  // Landed at destination
  if ((fix.onGround || (fix.altitudeFt < 500 && fix.groundSpeedKt < 45)) && distDestNm < 12) {
    return 'LANDED';
  }

  // Ground operations / aborted takeoff / gate return near origin
  if (fix.onGround && distOriginNm < 12) {
    if (fix.groundSpeedKt >= 65) return 'TAKEOFF_ROLL';
    if (fix.groundSpeedKt >= 4 || prevPhase === 'TAKEOFF_ROLL' || prevPhase === 'TAXI') {
      return 'TAXI';
    }
    return 'SCHEDULED';
  }

  // Liftoff / Takeoff transition detection:
  // on_ground flips false, OR groundspeed >= 80 kt with positive climb rate / altitude > 350 ft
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

  // Deduplicate identical/near-identical timestamps or coordinates
  const dtSec = (incoming.timestampMs - last.timestampMs) / 1000;
  const distNm = haversineNm(last.lat, last.lon, incoming.lat, incoming.lon);
  if (dtSec < 1 && distNm < 0.05) return existing;
  if (distNm < 0.04 && Math.abs(incoming.altitudeFt - last.altitudeFt) < 50) return existing;

  // Reject impossible teleport glitches (> 920 kt implied groundspeed over short intervals)
  if (dtSec > 0 && dtSec < 120) {
    const impliedKt = (distNm / dtSec) * 3600;
    if (impliedKt > 920) {
      return existing;
    }
  }

  // Cap stored trail to 500 points (decimating evenly if ultra-long haul for mobile Safari memory safety)
  const next = [...existing, incoming];
  if (next.length > 500) {
    return next.filter((_, idx) => idx === 0 || idx === next.length - 1 || idx % 2 === 0);
  }
  return next;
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
  // Reject fixes > 400 nm outside the planned corridor (guards against recycled callsign on a different route)
  const { crossTrackNm } = projectPositionOntoFlight(flight, fix.lat, fix.lon);
  if (crossTrackNm > 400) {
    return { valid: false, reason: `Out of corridor (${Math.round(crossTrackNm)} nm)` };
  }
  // Date-window sanity guard: reject if scheduled departure is > 24h in the future or > 36h past
  const depMs = getFlightDepartureMs(flight);
  if (depMs !== null) {
    const hoursFromDep = (Date.now() - depMs) / 3_600_000;
    if (hoursFromDep < -24 || hoursFromDep > Math.max(36, flight.durationMinutes / 60 + 24)) {
      return { valid: false, reason: 'Outside flight date window' };
    }
  }
  return { valid: true };
}

/**
 * Stale telemetry detector: flags fixes older than 90s while preserving last known trajectory.
 */
export function isLiveTrackStale(track: LiveTrackState | null, thresholdMs = 90_000): boolean {
  if (!track || !track.lastFixMs) return false;
  if (track.syncKind !== 'adsb-live' && track.syncKind !== 'gps-live') return false;
  return Date.now() - track.lastFixMs > thresholdMs;
}

/**
 * Returns respectful adaptive polling interval (ms) per phase:
 * - TAXI / TAKEOFF_ROLL: 35s
 * - AIRBORNE / CRUISE / DESCENT: 75s
 * - SCHEDULED: 90s (only polled near departure)
 * - LANDED: 0 (stop polling after landing)
 */
export function getAdaptivePollIntervalMs(phase: LiveTrackingPhase, consecutiveErrors = 0): number {
  if (phase === 'LANDED') return 0;
  const base =
    phase === 'TAXI' || phase === 'TAKEOFF_ROLL'
      ? 35_000
      : phase === 'AIRBORNE' || phase === 'CRUISE' || phase === 'DESCENT'
      ? 75_000
      : 90_000;
  const backoff = Math.min(4, Math.pow(1.6, Math.max(0, consecutiveErrors)));
  return Math.round(base * backoff);
}

/**
 * Dead-reckoning interpolation between live ADS-B polls (smooths aircraft motion without mutating confirmed history).
 */
export function computeDeadReckonedPosition(
  lastPoint: TrajectoryPoint,
  nowMs: number
): { lat: number; lon: number; trackDeg: number } {
  const dtSec = Math.max(0, Math.min(25, (nowMs - lastPoint.timestampMs) / 1000));
  if (dtSec <= 0.2 || lastPoint.groundSpeedKt < 40) {
    return { lat: lastPoint.lat, lon: lastPoint.lon, trackDeg: lastPoint.trackDeg };
  }
  const distNm = (lastPoint.groundSpeedKt * dtSec) / 3600;
  const distDeg = distNm / 60;
  const rad = lastPoint.trackDeg * DEG;
  const dLat = Math.cos(rad) * distDeg;
  const dLon = (Math.sin(rad) * distDeg) / Math.max(0.2, Math.cos(lastPoint.lat * DEG));
  return {
    lat: lastPoint.lat + dLat,
    lon: lastPoint.lon + dLon,
    trackDeg: lastPoint.trackDeg,
  };
}

export function loadPersistedLiveTrack(flightId: string): LiveTrackState | null {
  try {
    const raw = localStorage.getItem(`${TRACK_STORAGE_PREFIX}${flightId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveTrackState;
    // Expire tracks older than 18 hours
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

/**
 * Evaluates whether a phone GPS coordinate lies along the active flight corridor
 * (within 65 nm of the route, moving > 75 kt or airborne near the flight).
 * Enables live window-seat tracking even in Airplane Mode!
 */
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
