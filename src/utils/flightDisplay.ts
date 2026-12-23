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
  return `Route Preview · ${flight.distanceMiles.toLocaleString()} mi`;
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

export function hasKnownAircraft(flight: FlightRecord): boolean {
  const code = `${flight.aircraftCode || ''} ${flight.aircraftType || ''}`.trim().toUpperCase();
  if (!code) return false;
  if (/^(REGIONAL \/ NARROWBODY|NARROWBODY JET|WIDEBODY JET|AIRCRAFT)$/.test(code)) {
    return false;
  }
  return /(B7\d\d|A22|A3\d\d|CRJ|E17|E19|E75|E90|ERJ|DH8|DASH|ATR|AT7|Q400|737|747|757|767|777|787|717|319|320|321|330|350|380|220)/.test(
    code
  );
}

/**
 * Returns window seat letters ONLY when the aircraft family is known; returns null otherwise.
 */
export function getKnownAircraftWindowLetters(
  flight: FlightRecord
): { left: string; right: string } | null {
  if (!hasKnownAircraft(flight)) return null;
  return getAircraftWindowLetters(flight);
}

/**
 * Returns the accurate left & right window seat letters for the flight's actual aircraft type:
 * - Regional 2-2 (CRJ, E175, E190, Dash 8, ATR): A & D
 * - Narrowbody 2-3 (A220, B717): A & E
 * - Standard Narrowbody 3-3 (B737, A320, A321, B757): A & F
 * - Widebody 2-3-2 (B767): A & G
 * - Widebody 2-4-2 (A330): A & J
 * - Widebody 3-3-3 / 3-4-3 (B787, B777, A350, A380, B747): A & K
 */
export function getAircraftWindowLetters(flight: FlightRecord): { left: string; right: string } {
  const code = `${flight.aircraftCode || ''} ${flight.aircraftType || ''}`.toUpperCase();
  const isGenericPreview =
    Boolean(flight.isRoutePreview) &&
    /REGIONAL \/ NARROWBODY|NARROWBODY JET|WIDEBODY JET/.test(code);

  if (/CRJ|E17|E19|ERJ|DH8|DASH|ATR|AT7|SF3|Q400|E75|E90/.test(code)) {
    return { left: 'A', right: 'D' };
  }
  if (/A22|220|717|B71/.test(code)) {
    return { left: 'A', right: 'E' };
  }
  if (/767|B76/.test(code)) {
    return { left: 'A', right: 'G' };
  }
  if (/A33|330/.test(code)) {
    return { left: 'A', right: 'J' };
  }
  if (/777|B77|787|B78|350|A35|380|A38|747|B74/.test(code)) {
    return { left: 'A', right: 'K' };
  }
  if (isGenericPreview) {
    return /WIDEBODY/.test(code) ? { left: 'A', right: 'K' } : { left: 'A', right: 'F' };
  }
  return { left: 'A', right: 'F' };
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

const SEATMAPS_AIRLINE_SLUGS: Record<string, string> = {
  AA: 'aa-american-airlines',
  AC: 'ac-air-canada',
  AF: 'af-air-france',
  AS: 'as-alaska-airlines',
  B6: 'b6-jetblue',
  BA: 'ba-british-airways',
  DL: 'dl-delta',
  EK: 'ek-emirates',
  F9: 'f9-frontier-airlines',
  HA: 'ha-hawaiian-airlines',
  IB: 'ib-iberia',
  JL: 'jl-japan-airlines',
  KL: 'kl-klm',
  LH: 'lh-lufthansa',
  LX: 'lx-swiss',
  NH: 'nh-all-nippon-airways',
  NK: 'nk-spirit-airlines',
  NZ: 'nz-air-new-zealand',
  QF: 'qf-qantas',
  QR: 'qr-qatar-airways',
  SK: 'sk-sas',
  SQ: 'sq-singapore-airlines',
  UA: 'ua-united-airlines',
  VS: 'vs-virgin-atlantic',
  WN: 'wn-southwest-airlines',
};

const AEROLOPA_AIRLINE_SLUGS: Record<string, string> = {
  AA: 'aa',
  AC: 'ac',
  AF: 'af',
  AS: 'as',
  B6: 'b6',
  BA: 'ba',
  DL: 'dl',
  EK: 'ek',
  HA: 'ha',
  IB: 'ib',
  JL: 'jl',
  KL: 'kl',
  LH: 'lh',
  LX: 'lx',
  NH: 'nh',
  NZ: 'nz',
  QF: 'qf',
  QR: 'qr',
  SK: 'sk',
  SQ: 'sq',
  UA: 'ua',
  VS: 'vs',
  WN: 'wn',
};

export function getAirlineSeatMapUrls(airlineCode?: string): {
  seatMapsUrl: string;
  aeroLopaUrl: string;
} {
  const code = (airlineCode || '').trim().toUpperCase();
  const smSlug = SEATMAPS_AIRLINE_SLUGS[code];
  const alSlug = AEROLOPA_AIRLINE_SLUGS[code];
  return {
    seatMapsUrl: smSlug ? `https://seatmaps.com/airlines/${smSlug}/` : 'https://seatmaps.com/',
    aeroLopaUrl: alSlug ? `https://www.aerolopa.com/${alSlug}` : 'https://www.aerolopa.com/',
  };
}
