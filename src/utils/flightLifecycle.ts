import type { FlightRecord } from '../types/flight';
import { hasRealFlightNumber } from './flightDisplay';
import { getFlightDepartureMs, getFlightEndMs } from './flightSchedule';
import type { LiveTrackState } from './liveTrackEngine';

export type FlightLifecyclePhase =
  | 'preview'
  | 'not_started'
  | 'starting'
  | 'in_flight'
  | 'offline_in_flight'
  | 'ended';

export interface FlightLifecycleInfo {
  phase: FlightLifecyclePhase;
  tone: 'neutral' | 'emerald' | 'amber' | 'sky';
  badgeLabel: string;
  headline: string;
  subline: string;
  isLiveTracking: boolean;
  isScrubbedAwayFromLive: boolean;
  liveProgressPct: number | null;
  isReplayReady: boolean;
  estimatedClockProgressPct: number | null;
}

function fmtHm(totalMinutes: number): string {
  const m = Math.max(1, Math.round(Math.abs(totalMinutes)));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

/**
 * Single authoritative flight lifecycle state machine (6 states) so users NEVER wonder
 * whether a flight is a preview, hasn't started yet, is taxiing, is live in flight,
 * is scrubbed away from live, is estimating offline, or has landed/ended.
 */
export function computeFlightLifecycleState(opts: {
  flight: FlightRecord;
  liveTrack?: LiveTrackState | null;
  flightProgressPct: number;
  isSimulating?: boolean;
  isOffline?: boolean;
  nowMs?: number;
}): FlightLifecycleInfo {
  const {
    flight,
    liveTrack = null,
    flightProgressPct,
    isSimulating = false,
    isOffline = false,
    nowMs = Date.now(),
  } = opts;

  const isPreview = Boolean(flight.isRoutePreview || !hasRealFlightNumber(flight));
  const isReplayReady = flightProgressPct >= 99.2 && !isSimulating;
  const depMs = getFlightDepartureMs(flight);
  const endMs = getFlightEndMs(flight);
  const durMin = Math.max(15, flight.durationMinutes || 90);

  // Clock-estimated schedule progress when inside scheduled flight window
  let clockPct: number | null = null;
  if (depMs !== null && endMs !== null && endMs > depMs) {
    if (nowMs >= depMs && nowMs <= endMs) {
      clockPct = Math.max(1, Math.min(99, ((nowMs - depMs) / (endMs - depMs)) * 100));
    } else if (nowMs > endMs) {
      clockPct = 100;
    } else {
      clockPct = 0;
    }
  }

  // 1. Unsynced Route Preview
  if (isPreview) {
    if (isReplayReady) {
      return {
        phase: 'ended',
        tone: 'neutral',
        badgeLabel: 'Preview Complete',
        headline: 'Route preview complete',
        subline: 'Tap Replay to fly again, or pick a seat & date to sync a real flight.',
        isLiveTracking: false,
        isScrubbedAwayFromLive: false,
        liveProgressPct: null,
        isReplayReady: true,
        estimatedClockProgressPct: null,
      };
    }
    return {
      phase: 'preview',
      tone: 'sky',
      badgeLabel: 'Route Preview',
      headline: `${flight.origin.city} to ${flight.destination.city} · ${fmtHm(durMin)}`,
      subline: 'Unsynced preview — pick your seat & add a flight date to sync live.',
      isLiveTracking: false,
      isScrubbedAwayFromLive: false,
      liveProgressPct: null,
      isReplayReady: false,
      estimatedClockProgressPct: null,
    };
  }

  const hasLiveLock = Boolean(
    liveTrack && (liveTrack.syncKind === 'adsb-live' || liveTrack.syncKind === 'gps-live')
  );
  const livePct = hasLiveLock && liveTrack ? liveTrack.progressPct : clockPct;

  // 2. Live Taxiing / Starting Now
  if (
    hasLiveLock &&
    (liveTrack?.phase === 'TAXI' || liveTrack?.phase === 'TAKEOFF_ROLL')
  ) {
    const scrubbed = Math.abs(flightProgressPct - (liveTrack?.progressPct ?? 0)) > 3 || isSimulating;
    return {
      phase: 'starting',
      tone: 'amber',
      badgeLabel: 'Starting Now · Taxiing',
      headline: `On runway / taxiing at ${flight.origin.iata}`,
      subline: scrubbed
        ? 'Previewing ahead of aircraft — tap Back to Live to follow liftoff.'
        : 'Live transponder active · awaiting liftoff.',
      isLiveTracking: true,
      isScrubbedAwayFromLive: scrubbed,
      liveProgressPct: liveTrack?.progressPct ?? 0,
      isReplayReady,
      estimatedClockProgressPct: clockPct,
    };
  }

  // 3. Confirmed Landed / Flight Ended
  const endedBySchedule =
    !hasLiveLock &&
    endMs !== null &&
    nowMs > endMs + 20 * 60_000;
  if (liveTrack?.phase === 'LANDED' || endedBySchedule) {
    const agoMin = endMs !== null && nowMs > endMs ? Math.round((nowMs - endMs) / 60_000) : 0;
    return {
      phase: 'ended',
      tone: 'neutral',
      badgeLabel: 'Flight Ended · Landed',
      headline: `Landed in ${flight.destination.city} (${flight.destination.iata})`,
      subline:
        agoMin > 0 && agoMin < 24 * 60
          ? `Arrived ${fmtHm(agoMin)} ago · Tap Replay to fly the full route.`
          : `${fmtHm(durMin)} flight · Tap Replay to fly the full route.`,
      isLiveTracking: false,
      isScrubbedAwayFromLive: false,
      liveProgressPct: 100,
      isReplayReady: flightProgressPct >= 98.5 || flightProgressPct <= 0.5,
      estimatedClockProgressPct: 100,
    };
  }

  // 4. Live Airborne (ADS-B or Device Window GPS)
  if (hasLiveLock && liveTrack) {
    const elapsedMin = Math.max(1, Math.round((liveTrack.progressPct / 100) * durMin));
    const remMin = Math.max(1, durMin - elapsedMin);
    const scrubbed = Math.abs(flightProgressPct - liveTrack.progressPct) > 2.5 || isSimulating;
    const isGps = liveTrack.syncKind === 'gps-live';
    return {
      phase: isOffline && isGps ? 'offline_in_flight' : 'in_flight',
      tone: 'emerald',
      badgeLabel: isGps ? 'Live · Window GPS' : 'In Flight · Live ADS-B',
      headline: `Lands in ~${fmtHm(remMin)} · ${flight.arrivalLocalLabel}`,
      subline: scrubbed
        ? `Previewing +${fmtHm((flightProgressPct / 100) * durMin)} (live plane is at +${fmtHm(elapsedMin)}).`
        : `Started ~${fmtHm(elapsedMin)} ago · Live ${liveTrack.providerName || 'ADS-B'} lock.`,
      isLiveTracking: true,
      isScrubbedAwayFromLive: scrubbed,
      liveProgressPct: liveTrack.progressPct,
      isReplayReady: false,
      estimatedClockProgressPct: clockPct,
    };
  }

  // 5. Scheduled Future Flight (Not Started Yet)
  if (depMs !== null && nowMs < depMs - 10 * 60_000) {
    const untilMin = Math.round((depMs - nowMs) / 60_000);
    const countdown =
      untilMin >= 24 * 60
        ? `in ${Math.round(untilMin / (24 * 60))}d`
        : `in ${fmtHm(untilMin)}`;
    return {
      phase: 'not_started',
      tone: 'sky',
      badgeLabel: `Not Started · Departs ${countdown}`,
      headline: `Scheduled ${flight.departureLocalLabel} from ${flight.origin.iata}`,
      subline: 'Synced · Live radar tracking activates automatically near pushback.',
      isLiveTracking: false,
      isScrubbedAwayFromLive: false,
      liveProgressPct: null,
      isReplayReady,
      estimatedClockProgressPct: 0,
    };
  }

  // 6. Imminent Pushback / Starting Window (within 10m before to 18m after scheduled departure)
  if (depMs !== null && nowMs >= depMs - 10 * 60_000 && nowMs <= depMs + 18 * 60_000 && !isOffline) {
    return {
      phase: 'starting',
      tone: 'amber',
      badgeLabel: 'Starting Soon · Listening for Radar',
      headline: `Scheduled departure ${flight.departureLocalLabel}`,
      subline: 'Polling live ADS-B receivers for pushback & takeoff roll.',
      isLiveTracking: false,
      isScrubbedAwayFromLive: false,
      liveProgressPct: clockPct,
      isReplayReady,
      estimatedClockProgressPct: clockPct,
    };
  }

  // 7. Offline or Schedule-Estimated Active Flight Window (Never stuck at 0%!)
  const estPct = clockPct ?? flightProgressPct;
  const estElapsed = Math.max(1, Math.round((estPct / 100) * durMin));
  const estRem = Math.max(1, durMin - estElapsed);
  if (isOffline) {
    return {
      phase: 'offline_in_flight',
      tone: 'amber',
      badgeLabel: `Offline · Est. +${fmtHm(estElapsed)}`,
      headline: `~${fmtHm(estRem)} remaining to ${flight.destination.iata}`,
      subline: 'Estimated from schedule — hold phone near window for GPS or join plane Wi-Fi.',
      isLiveTracking: false,
      isScrubbedAwayFromLive: clockPct !== null && Math.abs(flightProgressPct - clockPct) > 4,
      liveProgressPct: clockPct,
      isReplayReady,
      estimatedClockProgressPct: clockPct,
    };
  }

  return {
    phase: 'in_flight',
    tone: 'emerald',
    badgeLabel: `In Flight · Est. +${fmtHm(estElapsed)}`,
    headline: `Lands in ~${fmtHm(estRem)} · ${flight.arrivalLocalLabel}`,
    subline: 'Synced to schedule while awaiting next ADS-B receiver ping.',
    isLiveTracking: false,
    isScrubbedAwayFromLive: clockPct !== null && Math.abs(flightProgressPct - clockPct) > 4,
    liveProgressPct: clockPct,
    isReplayReady,
    estimatedClockProgressPct: clockPct,
  };
}
