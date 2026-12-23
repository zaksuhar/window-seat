import { AIRPORTS, findAirport } from '../data/airports';
import type { AirportInfo } from '../types/flight';
import {
  resolveAirportTimezone,
  resolveYearlessDate,
  resolveYearlessJulianDay,
} from './flightTime';

export interface ParsedFlightImport {
  flightNumber?: string;
  origin: AirportInfo;
  destination: AirportInfo;
  departureDate?: string;
  departureTime?: string;
  seatCode?: string;
  bookingCode?: string;
  sourceLabel: string;
}

const AIRLINE_ICAO_PREFIX: Record<string, string> = {
  AS: 'ASA',
  DL: 'DAL',
  AA: 'AAL',
  UA: 'UAL',
  WN: 'SWA',
  HA: 'HAL',
  B6: 'JBU',
  BA: 'BAW',
  LH: 'DLH',
  AF: 'AFR',
  LX: 'SWR',
  AC: 'ACA',
  NZ: 'ANZ',
  QF: 'QFA',
  SQ: 'SIA',
  NH: 'ANA',
  JL: 'JAL',
  EK: 'UAE',
  WF: 'WIF',
};

const KNOWN_IATA_SET = new Set(AIRPORTS.map((a) => a.iata.toUpperCase()));

/**
 * Paste-Anything Smart Flight Parser (Flighty-style zero-login import):
 * Extracts Flight #, Origin, Destination, Date, Time, and Seat from emails, texts,
 * calendar invites, or boarding pass text snippets.
 */
export function parsePastedFlightText(
  raw: string,
  referenceDate: Date = new Date()
): ParsedFlightImport | null {
  const text = raw.trim();
  if (text.length < 5) return null;

  // Check if raw string is an IATA BCBP boarding pass barcode payload first
  if (text.startsWith('M1') && text.length >= 44) {
    const bcbp = parseIataBcbpString(text, referenceDate);
    if (bcbp) return bcbp;
  }

  // Extract flight number (e.g. AS 1067, DL650, NZ 615, B6 23)
  const flightMatch = text.match(
    /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/
  );
  const flightNumber =
    flightMatch && !['AM', 'PM', 'ET', 'PT', 'CT', 'MT', 'ST', 'RD', 'TH', 'ND'].includes(flightMatch[1])
      ? `${flightMatch[1]} ${flightMatch[2]}`
      : undefined;

  // Extract Origin -> Destination pair
  let origin: AirportInfo | undefined;
  let destination: AirportInfo | undefined;

  // Pattern A: Explicit arrow / dash / "to" between 3-letter codes ("KOA to HNL", "JFK -> LAX", "AKL-ZQN")
  const pairMatch = text.match(/\b([A-Z]{3})\s*(?:->|→|–|-|to)\s*([A-Z]{3})\b/i);
  if (pairMatch) {
    const o = findAirport(pairMatch[1]);
    const d = findAirport(pairMatch[2]);
    if (o && d && o.iata !== d.iata) {
      origin = o;
      destination = d;
    }
  }

  // Pattern B: Scan all uppercase 3-letter known IATA codes in chronological order
  if (!origin || !destination) {
    const foundCodes: string[] = [];
    const tokens = text.match(/\b[A-Z]{3}\b/g) ?? [];
    for (const tok of tokens) {
      if (KNOWN_IATA_SET.has(tok) && !foundCodes.includes(tok)) {
        foundCodes.push(tok);
      }
      if (foundCodes.length >= 2) break;
    }
    if (foundCodes.length >= 2) {
      origin = findAirport(foundCodes[0]);
      destination = findAirport(foundCodes[1]);
    }
  }

  // Pattern C: City names separated by "to" / "->" (e.g. "Auckland to Queenstown")
  if (!origin || !destination) {
    const cityMatch = text.match(/([A-Za-z\s'-]{3,24})\s+(?:to|->|→)\s+([A-Za-z\s'-]{3,24})/i);
    if (cityMatch) {
      const o = findAirport(cityMatch[1].trim());
      const d = findAirport(cityMatch[2].trim());
      if (o && d && o.iata !== d.iata) {
        origin = o;
        destination = d;
      }
    }
  }

  if (!origin || !destination || origin.iata === destination.iata) {
    return null;
  }

  // Extract ISO date (2026-12-21) or month-day ("Dec 21", "12/21/2026")
  let departureDate: string | undefined;
  const isoDate = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoDate) {
    departureDate = isoDate[1];
  } else {
    const monDate = text.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i
    );
    if (monDate) {
      const months: Record<string, number> = {
        jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
        jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
      };
      const m = months[monDate[1].slice(0, 3).toLowerCase()];
      const dayNum = Number(monDate[2]);
      if (m && Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31) {
        if (monDate[3]) {
          departureDate = `${monDate[3]}-${String(m).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        } else {
          departureDate = resolveYearlessDate(m, dayNum, referenceDate);
        }
      }
    } else {
      const slashDate = text.match(
        /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?:\/(20\d{2}))?\b/
      );
      if (slashDate) {
        const monthNum = Number(slashDate[1]);
        const dayNum = Number(slashDate[2]);
        if (slashDate[3]) {
          departureDate = `${slashDate[3]}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        } else {
          departureDate = resolveYearlessDate(monthNum, dayNum, referenceDate);
        }
      }
    }
  }

  // Extract time ("11:20 AM", "17:39")
  let departureTime: string | undefined;
  const time12 = text.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
  if (time12) {
    let h = Number(time12[1]);
    const min = time12[2];
    const ampm = time12[3].toUpperCase();
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    departureTime = `${String(h).padStart(2, '0')}:${min}`;
  } else {
    const time24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (time24) {
      departureTime = `${time24[1].padStart(2, '0')}:${time24[2]}`;
    }
  }

  // Extract Seat ("Seat 14F", "14F", "6A")
  let seatCode: string | undefined;
  const seatExplicit = text.match(/\bseat\s*#?:?\s*(\d{1,2}[A-K])\b/i);
  if (seatExplicit) {
    seatCode = seatExplicit[1].toUpperCase();
  }

  return {
    flightNumber,
    origin,
    destination,
    departureDate,
    departureTime,
    seatCode,
    sourceLabel: 'Smart Paste',
  };
}

/**
 * Decodes an IATA Bar Coded Boarding Pass (BCBP M1 standard) string directly into
 * Flight #, Origin, Destination, Date, Booking Code, and exact Seat Number!
 * Example: M1SUHAR/ZAK           ECPWLHQ KOAHNLAS 1067 355Y014F0042 100
 */
export function parseIataBcbpString(
  raw: string,
  referenceDate: Date = new Date()
): ParsedFlightImport | null {
  const s = raw.replace(/\r?\n/g, '').trim();
  if (!s.startsWith('M') || s.length < 44) return null;

  // Standard IATA BCBP fixed field offsets:
  // [23..29] PNR (7 chars), [30..32] From (3), [33..35] To (3), [36..38] Carrier (3),
  // [39..43] Flight # (5), [44..46] Julian Day (3), [47] Cabin (1), [48..51] Seat (4)
  const bookingCode = s.slice(23, 30).trim() || undefined;
  const fromCode = s.slice(30, 33).trim().toUpperCase();
  const toCode = s.slice(33, 36).trim().toUpperCase();
  const carrier = s.slice(36, 39).trim().toUpperCase();
  const flightNumRaw = s.slice(39, 44).trim().replace(/^0+/, '');
  const julianDay = Number(s.slice(44, 47).trim());
  const seatRaw = s.slice(48, 52).trim().replace(/^0+/, '').toUpperCase();

  const origin = findAirport(fromCode);
  const destination = findAirport(toCode);
  if (!origin || !destination || origin.iata === destination.iata) {
    return null;
  }

  const departureDate = resolveYearlessJulianDay(julianDay, referenceDate);

  const seatCode = /^\d{1,2}[A-K]$/.test(seatRaw) ? seatRaw : undefined;
  const flightNumber = carrier && flightNumRaw ? `${carrier} ${flightNumRaw}` : undefined;

  return {
    flightNumber,
    origin,
    destination,
    departureDate,
    seatCode,
    bookingCode,
    sourceLabel: 'Boarding Pass',
  };
}

/**
 * Scans an uploaded boarding pass photo/screenshot (Aztec, PDF417, QR) using the browser's
 * native BarcodeDetector API and decodes IATA BCBP flight & seat details!
 */
export async function scanBoardingPassImage(file: File): Promise<{
  flight: ParsedFlightImport | null;
  error?: string;
}> {
  const BarcodeDetectorCtor = (
    window as unknown as {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (source: ImageBitmap | HTMLImageElement) => Promise<Array<{ rawValue?: string }>>;
      };
    }
  ).BarcodeDetector;

  if (!BarcodeDetectorCtor) {
    return {
      flight: null,
      error:
        'Your browser does not support native barcode scanning yet — paste your confirmation text or flight # into the search bar above instead!',
    };
  }

  try {
    const detector = new BarcodeDetectorCtor({
      formats: ['aztec', 'pdf417', 'qr_code', 'data_matrix'],
    });
    const bitmap = await createImageBitmap(file);
    try {
      const codes = await detector.detect(bitmap);
      for (const code of codes) {
        const val = code.rawValue?.trim();
        if (!val) continue;
        const parsed = parseIataBcbpString(val) ?? parsePastedFlightText(val);
        if (parsed) {
          return { flight: { ...parsed, sourceLabel: 'Boarding Pass Scan' } };
        }
      }
    } finally {
      bitmap.close();
    }
    return {
      flight: null,
      error: 'No boarding pass barcode detected in that image. Try cropping closer to the square Aztec/QR code.',
    };
  } catch {
    return {
      flight: null,
      error: 'Could not read that image. Try a crisp screenshot of your Apple Wallet or airline boarding pass.',
    };
  }
}

/**
 * Parses Flighty CSV exports (and generic flight CSV spreadsheets) into Flight imports.
 */
export function parseFlightyCsv(csvText: string): ParsedFlightImport[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const findCol = (...names: string[]) =>
    headers.findIndex((h) => names.some((n) => h.includes(n)));

  const fromIdx = findCol('from', 'origin', 'departure airport', 'dep');
  const toIdx = findCol('to', 'dest', 'arrival airport', 'arr');
  const airlineIdx = findCol('airline', 'carrier');
  const flightIdx = findCol('flight', 'number');
  const dateIdx = findCol('date', 'departure time', 'scheduled');
  const seatIdx = findCol('seat');
  const pnrIdx = findCol('pnr', 'booking', 'confirmation');

  const out: ParsedFlightImport[] = [];
  for (let i = 1; i < lines.length && out.length < 25; i++) {
    const cols = splitRow(lines[i]);
    const fromVal = fromIdx >= 0 ? cols[fromIdx] : '';
    const toVal = toIdx >= 0 ? cols[toIdx] : '';
    const origin = findAirport(fromVal);
    const destination = findAirport(toVal);
    if (!origin || !destination || origin.iata === destination.iata) continue;

    const airlineVal = airlineIdx >= 0 ? cols[airlineIdx] : '';
    const flightVal = flightIdx >= 0 ? cols[flightIdx] : '';
    let flightNumber: string | undefined;
    if (flightVal && /^[A-Z0-9]{2}\s?\d{1,4}$/i.test(flightVal)) {
      flightNumber = flightVal.toUpperCase();
    } else if (airlineVal && flightVal && /^\d{1,4}$/.test(flightVal)) {
      flightNumber = `${airlineVal.slice(0, 2).toUpperCase()} ${flightVal}`;
    }

    const rawDate = dateIdx >= 0 ? cols[dateIdx] : '';
    const isoDate = rawDate.match(/(20\d{2}-\d{2}-\d{2})/)?.[1];
    const isoTime = rawDate.match(/T?(\d{2}:\d{2})/)?.[1];
    const rawSeat = seatIdx >= 0 ? cols[seatIdx].toUpperCase() : '';
    const seatCode = /^\d{1,2}[A-K]$/.test(rawSeat) ? rawSeat : undefined;
    const bookingCode = pnrIdx >= 0 && cols[pnrIdx] ? cols[pnrIdx].toUpperCase() : undefined;

    out.push({
      flightNumber,
      origin,
      destination,
      departureDate: isoDate,
      departureTime: isoTime,
      seatCode,
      bookingCode,
      sourceLabel: 'Flighty CSV',
    });
  }
  return out;
}

/**
 * Parses Apple Calendar / Google Calendar / TripIt / Airline .ics files into Flight imports.
 */
export function parseCalendarIcs(icsText: string): ParsedFlightImport[] {
  const events = icsText.split(/BEGIN:VEVENT/i).slice(1);
  const out: ParsedFlightImport[] = [];

  for (const ev of events) {
    if (out.length >= 25) break;
    const unfolded = ev.replace(/\r?\n[ \t]/g, '');
    const summary = unfolded.match(/SUMMARY[^:]*:([^\r\n]+)/i)?.[1] ?? '';
    const desc = unfolded.match(/DESCRIPTION[^:]*:([^\r\n]+)/i)?.[1]?.replace(/\\n/g, ' ') ?? '';
    const dtStart = unfolded.match(/DTSTART[^:]*:(\d{8})(?:T(\d{4}))?/i);

    const parsed = parsePastedFlightText(`${summary} ${desc}`);
    if (!parsed) continue;

    let departureDate = parsed.departureDate;
    let departureTime = parsed.departureTime;
    if (dtStart) {
      const ymd = dtStart[1];
      departureDate = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      if (dtStart[2]) {
        departureTime = `${dtStart[2].slice(0, 2)}:${dtStart[2].slice(2, 4)}`;
      }
    }

    out.push({
      ...parsed,
      departureDate,
      departureTime,
      sourceLabel: 'Calendar (.ics)',
    });
  }
  return out;
}

/**
 * Keyless live flight number route & airline lookup via adsbdb (primary, planelive.com stack)
 * with adsb.lol routeset fallback for the Smart Search bar.
 * Resolves any real commercial flight # (e.g. "DL 650", "AS 1067", "UA 837") automatically!
 */
export async function lookupLiveFlightCallsign(rawQuery: string): Promise<{
  flightNumber: string;
  origin: AirportInfo;
  destination: AirportInfo;
  airlineName?: string;
  sourceLabel?: string;
} | null> {
  const m = rawQuery.trim().toUpperCase().match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})$/);
  if (!m) return null;
  const iataPrefix = m[1];
  const num = m[2];
  const icaoPrefix = AIRLINE_ICAO_PREFIX[iataPrefix] ?? iataPrefix;
  const callsign = `${icaoPrefix}${num}`;

  const toAirportFromAdsbdb = (a?: {
    iata_code?: string;
    icao_code?: string;
    name?: string;
    municipality?: string;
    country_iso_name?: string;
    latitude?: number;
    longitude?: number;
  }): AirportInfo | undefined => {
    if (!a?.iata_code) return undefined;
    const known = findAirport(a.iata_code);
    if (known) return known;
    if (typeof a.latitude !== 'number' || typeof a.longitude !== 'number') return undefined;
    return {
      iata: a.iata_code.toUpperCase(),
      icao: (a.icao_code || a.iata_code).toUpperCase(),
      name: a.name || a.iata_code.toUpperCase(),
      city: a.municipality || a.name || a.iata_code.toUpperCase(),
      country: a.country_iso_name || '',
      lat: a.latitude,
      lon: a.longitude,
      timezone: resolveAirportTimezone(a.latitude, a.longitude),
    };
  };

  // 1. Primary: free keyless adsbdb callsign route & airline lookup
  try {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`, {
      signal: ctrl.signal,
    });
    window.clearTimeout(t);
    if (res.ok) {
      const json = (await res.json()) as {
        response?: {
          flightroute?: {
            airline?: { name?: string };
            origin?: {
              iata_code?: string;
              icao_code?: string;
              name?: string;
              municipality?: string;
              country_iso_name?: string;
              latitude?: number;
              longitude?: number;
            };
            destination?: {
              iata_code?: string;
              icao_code?: string;
              name?: string;
              municipality?: string;
              country_iso_name?: string;
              latitude?: number;
              longitude?: number;
            };
          };
        };
      };
      const fr = json.response?.flightroute;
      const origin = toAirportFromAdsbdb(fr?.origin);
      const destination = toAirportFromAdsbdb(fr?.destination);
      if (origin && destination && origin.iata !== destination.iata) {
        return {
          flightNumber: `${iataPrefix} ${num}`,
          origin,
          destination,
          airlineName: fr?.airline?.name,
          sourceLabel: 'Live Route (adsbdb)',
        };
      }
    }
  } catch {
    // Fall through to adsb.lol routeset
  }

  // 2. Fallback: adsb.lol routeset API
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planes: [{ callsign, lat: 0, lng: 0 }] }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{
      _airport_codes_iata?: string;
      airport_codes?: string;
    }>;
    const routeStr = data?.[0]?._airport_codes_iata || data?.[0]?.airport_codes || '';
    const codes = routeStr.split('-').map((c) => c.trim()).filter(Boolean);
    if (codes.length < 2) return null;
    const origin = findAirport(codes[0]);
    const destination = findAirport(codes[codes.length - 1]);
    if (!origin || !destination || origin.iata === destination.iata) return null;
    return {
      flightNumber: `${iataPrefix} ${num}`,
      origin,
      destination,
      sourceLabel: 'Live Route (adsb.lol)',
    };
  } catch {
    return null;
  }
}
