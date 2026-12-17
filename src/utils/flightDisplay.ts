import type { FlightRecord } from '../types/flight';

export function hasRealFlightNumber(flight: FlightRecord): boolean {
  if (flight.isRoutePreview) return false;
  const raw = (flight.flightNumber || '').trim();
  if (!raw) return false;
  const compact = raw.replace(/\s+/g, '').toUpperCase();
  const routeMashup = `${flight.origin.iata}${flight.destination.iata}`.toUpperCase();
  if (compact === routeMashup) return false;
  return true;
}

export function getFlightPrimaryTitle(flight: FlightRecord): string {
  if (hasRealFlightNumber(flight)) {
    return flight.flightNumber.trim();
  }
  return `${flight.origin.iata} → ${flight.destination.iata}`;
}

export function getFlightCompactTitle(flight: FlightRecord): string {
  if (hasRealFlightNumber(flight)) {
    return flight.flightNumber.replace(/\s+/g, '');
  }
  return `${flight.origin.iata} → ${flight.destination.iata}`;
}

export function getFlightSubtitle(flight: FlightRecord): string {
  if (hasRealFlightNumber(flight)) {
    return flight.airlineName;
  }
  return `${flight.origin.city} to ${flight.destination.city} · Route Preview`;
}

export function getMapCallsign(flight: FlightRecord): string {
  if (hasRealFlightNumber(flight)) {
    return flight.flightNumber.replace(/\s+/g, '');
  }
  return `${flight.origin.iata} → ${flight.destination.iata}`;
}

export function getRealRegistration(flight: FlightRecord): string | null {
  const reg = (flight.registration || '').trim();
  if (!reg || reg.toUpperCase() === 'N412WS') return null;
  return reg;
}

/**
 * Formats POI timing into plain-English "When to look" labels
 * (e.g. "5m after takeoff", "12m before landing", or "+45m in · 14 mi").
 */
export function formatWhenToLook(
  etaMinutes: number,
  durationMinutes: number,
  distanceNm?: number,
  compact = false
): string {
  const eta = Math.max(1, Math.round(etaMinutes));
  const rem = Math.max(0, Math.round(durationMinutes - eta));
  const distMi =
    typeof distanceNm === 'number' && distanceNm > 0
      ? Math.round(distanceNm * 1.15078)
      : null;

  let timing: string;
  if (eta <= 8) {
    timing = compact ? `${eta}m post-T/O` : `${eta}m after takeoff`;
  } else if (rem <= 18 && durationMinutes > 25) {
    const minsBefore = Math.max(1, rem);
    timing = compact ? `${minsBefore}m pre-land` : `${minsBefore}m before landing`;
  } else {
    timing = compact ? `+${eta}m` : `+${eta}m in`;
  }

  if (!compact && distMi !== null) {
    return `${timing} · ${distMi} mi`;
  }
  return timing;
}
