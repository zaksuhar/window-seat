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
