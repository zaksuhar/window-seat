import type { FlightRecord } from '../types/flight';
import { parseFlightIsoTimestamp } from './flightTime';

export function getFlightDepartureMs(flight: FlightRecord): number | null {
  if (flight.isRoutePreview && flight.dateLabel === 'Explore Route') {
    return null;
  }
  return parseFlightIsoTimestamp(flight.departureTimeISO, flight.origin);
}

export function getFlightEndMs(flight: FlightRecord): number | null {
  if (flight.isRoutePreview && flight.dateLabel === 'Explore Route') {
    return null;
  }

  // For date-only route searches, consider the whole calendar day active
  if (flight.isRoutePreview && /^\d{4}-\d{2}-\d{2}$/.test(flight.dateLabel || '')) {
    const endOfDay = parseFlightIsoTimestamp(
      `${flight.dateLabel}T23:59:59`,
      flight.destination
    );
    return endOfDay;
  }

  const depMs = getFlightDepartureMs(flight);
  const arrMs = parseFlightIsoTimestamp(flight.arrivalTimeISO, flight.destination);
  const durMs = Math.max(15, flight.durationMinutes || 60) * 60_000;

  if (arrMs !== null && (depMs === null || arrMs > depMs)) {
    return arrMs;
  }
  if (depMs !== null) {
    return depMs + durMs;
  }
  return null;
}

/**
 * Computes scheduled flight progress (0..100) from departure and arrival timestamps.
 * Returns 0 if the flight is not yet departed or has no resolvable schedule.
 */
export function getScheduledFlightProgressPct(
  flight: FlightRecord,
  nowMs = Date.now()
): number {
  const depMs = getFlightDepartureMs(flight);
  const endMs = getFlightEndMs(flight);
  if (depMs === null || endMs === null || endMs <= depMs) {
    return 0;
  }
  const rawPct = ((nowMs - depMs) / (endMs - depMs)) * 100;
  return Number(Math.max(0, Math.min(100, rawPct)).toFixed(1));
}

/**
 * Returns the initial scrubber progress percentage for a flight:
 * - 'Landed' -> 100%
 * - 'In Flight' -> schedule-derived progress percentage (never a hardcoded constant)
 * - Otherwise -> 0%
 */
export function getInitialFlightProgressPct(
  flight: FlightRecord,
  nowMs = Date.now()
): number {
  if (flight.status === 'Landed') return 100;
  if (flight.status === 'In Flight') {
    return getScheduledFlightProgressPct(flight, nowMs);
  }
  return 0;
}

export function hasFlightDatePassed(flight: FlightRecord, nowMs = Date.now()): boolean {
  const endMs = getFlightEndMs(flight);
  if (endMs === null) return false;
  return endMs < nowMs;
}

export function computeDaysUntil(flight: FlightRecord, nowMs = Date.now()): number {
  const depMs = getFlightDepartureMs(flight);
  if (depMs === null) return 0;

  const diffMs = depMs - nowMs;
  if (diffMs <= 0) return 0;

  const depDate = new Date(depMs);
  const nowDate = new Date(nowMs);
  const depDayStart = Date.UTC(depDate.getFullYear(), depDate.getMonth(), depDate.getDate());
  const nowDayStart = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const dayDiff = Math.round((depDayStart - nowDayStart) / 86_400_000);
  if (dayDiff > 0) return dayDiff;
  return Math.max(0, Math.floor(diffMs / 86_400_000));
}

export function sortUpcomingFlights(
  flights: FlightRecord[],
  nowMs = Date.now()
): FlightRecord[] {
  return [...flights].sort((a, b) => {
    if (a.status === 'In Flight' && b.status !== 'In Flight') return -1;
    if (b.status === 'In Flight' && a.status !== 'In Flight') return 1;

    const aDep = getFlightDepartureMs(a);
    const bDep = getFlightDepartureMs(b);
    if (aDep !== null && bDep !== null) return aDep - bDep;
    if (aDep !== null) return -1;
    if (bDep !== null) return 1;
    return computeDaysUntil(a, nowMs) - computeDaysUntil(b, nowMs);
  });
}

export function partitionUpcomingAndPastFlights(
  flights: FlightRecord[],
  nowMs = Date.now()
): { upcoming: FlightRecord[]; passed: FlightRecord[] } {
  const upcomingRaw: FlightRecord[] = [];
  const passed: FlightRecord[] = [];

  for (const f of flights) {
    if (hasFlightDatePassed(f, nowMs)) {
      passed.push(f);
    } else {
      upcomingRaw.push({
        ...f,
        daysUntil: computeDaysUntil(f, nowMs),
      });
    }
  }

  return {
    upcoming: sortUpcomingFlights(upcomingRaw, nowMs),
    passed,
  };
}
