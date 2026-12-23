import tzlookup from '@photostructure/tz-lookup';
import type { AirportInfo } from '../types/flight';

const DAY_MS = 86_400_000;
const validTimeZoneCache = new Map<string, boolean>();

/**
 * Validates whether a string is a recognized IANA timezone in Intl.DateTimeFormat.
 */
export function isValidIanaTimeZone(tz: string | undefined): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed) return false;
  const cached = validTimeZoneCache.get(trimmed);
  if (cached !== undefined) return cached;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    validTimeZoneCache.set(trimmed, true);
    return true;
  } catch {
    validTimeZoneCache.set(trimmed, false);
    return false;
  }
}

/**
 * Resolves a real IANA timezone for any airport coordinate using @photostructure/tz-lookup.
 * Preserves an already-valid non-UTC IANA timezone if provided; otherwise looks it up from lat/lon.
 */
export function resolveAirportTimezone(
  lat: number,
  lon: number,
  existing?: string
): string {
  const trimmed = (existing || '').trim();
  if (
    trimmed &&
    trimmed.toUpperCase() !== 'UTC' &&
    trimmed.includes('/') &&
    isValidIanaTimeZone(trimmed)
  ) {
    return trimmed;
  }
  if (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  ) {
    try {
      const lookedUp = tzlookup(lat, lon);
      if (isValidIanaTimeZone(lookedUp)) {
        return lookedUp;
      }
    } catch {
      // Fall through to UTC only if coordinates are out of range
    }
  }
  return isValidIanaTimeZone(trimmed) ? trimmed : 'UTC';
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Returns the user's local calendar date formatted as YYYY-MM-DD (never UTC).
 */
export function formatLocalDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolves a yearless month/day against referenceDate's local calendar date.
 * If the date in the current year falls more than 180 days ago, rolls forward to next year.
 */
export function resolveYearlessDate(
  month1To12: number,
  day: number,
  referenceDate: Date = new Date()
): string | undefined {
  if (
    !Number.isInteger(month1To12) ||
    !Number.isInteger(day) ||
    month1To12 < 1 ||
    month1To12 > 12 ||
    day < 1 ||
    day > 31
  ) {
    return undefined;
  }
  const refYear = referenceDate.getFullYear();
  const validCurrent = isValidCalendarDate(refYear, month1To12, day);
  const validNext = isValidCalendarDate(refYear + 1, month1To12, day);
  if (!validCurrent && !validNext) return undefined;

  const refDayUtc = Date.UTC(refYear, referenceDate.getMonth(), referenceDate.getDate());
  const candUtc = Date.UTC(refYear, month1To12 - 1, day);
  const daysAgo = Math.round((refDayUtc - candUtc) / DAY_MS);
  const year = daysAgo > 180 || !validCurrent ? refYear + 1 : refYear;
  if (!isValidCalendarDate(year, month1To12, day)) return undefined;
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves an IATA BCBP Julian day-of-year (1..366) against referenceDate's local calendar date.
 * If the day in the current year falls more than 180 days ago, rolls forward to next year.
 */
export function resolveYearlessJulianDay(
  julianDay: number,
  referenceDate: Date = new Date()
): string | undefined {
  if (!Number.isFinite(julianDay) || julianDay < 1 || julianDay > 366) {
    return undefined;
  }
  const dayInt = Math.trunc(julianDay);
  const refYear = referenceDate.getFullYear();
  const refDayUtc = Date.UTC(refYear, referenceDate.getMonth(), referenceDate.getDate());
  const candUtc = Date.UTC(refYear, 0, dayInt);
  const daysAgo = (refDayUtc - candUtc) / DAY_MS;
  const resolved = new Date(daysAgo > 180 ? Date.UTC(refYear + 1, 0, dayInt) : candUtc);
  const y = resolved.getUTCFullYear();
  const m = String(resolved.getUTCMonth() + 1).padStart(2, '0');
  const d = String(resolved.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const tzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = tzFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    tzFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function getZonedDateParts(utcMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = getTzPartsFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) === 24 ? 0 : Number(p.value);
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
  }
  return { year, month, day, hour, minute, second };
}

function getTimezoneOffsetMs(utcMs: number, timeZone: string): number {
  const wholeSecUtc = Math.floor(utcMs / 1000) * 1000;
  const p = getZonedDateParts(wholeSecUtc, timeZone);
  const tzAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return tzAsUtc - wholeSecUtc;
}

const ISO_EXPLICIT_OFFSET_RX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|z|([+-])(\d{2}):?(\d{2}))$/;

const ISO_LOCAL_RX =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/;

/**
 * Shared flight ISO timestamp parser.
 * - Parses explicit UTC/offset ISO strings without Date.parse.
 * - Resolves offset-free local ISO strings (and YYYY-MM-DD date-only strings as local noon)
 *   using the airport's real IANA timezone from @photostructure/tz-lookup (never longitude estimates).
 */
export function parseFlightIsoTimestamp(
  raw: string | undefined,
  airport?: Pick<AirportInfo, 'lat' | 'lon' | 'timezone'>
): number | null {
  const val = (raw || '').trim();
  if (!val) return null;

  const explicitMatch = val.match(ISO_EXPLICIT_OFFSET_RX);
  if (explicitMatch) {
    const year = Number(explicitMatch[1]);
    const month = Number(explicitMatch[2]);
    const day = Number(explicitMatch[3]);
    const hour = Number(explicitMatch[4]);
    const minute = Number(explicitMatch[5]);
    const second = Number(explicitMatch[6] || '0');
    const msStr = explicitMatch[7] || '0';
    const ms = Number(msStr.slice(0, 3).padEnd(3, '0'));
    const baseUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    if (!Number.isFinite(baseUtc)) return null;

    const tzToken = explicitMatch[8];
    if (tzToken === 'Z' || tzToken === 'z') {
      return baseUtc;
    }
    const sign = explicitMatch[9] === '+' ? 1 : -1;
    const offH = Number(explicitMatch[10]);
    const offM = Number(explicitMatch[11]);
    return baseUtc - sign * (offH * 60 + offM) * 60_000;
  }

  const localMatch = val.match(ISO_LOCAL_RX);
  if (!localMatch) return null;

  const year = Number(localMatch[1]);
  const month = Number(localMatch[2]);
  const day = Number(localMatch[3]);
  const hasTime = localMatch[4] !== undefined;
  const hour = hasTime ? Number(localMatch[4]) : 12;
  const minute = hasTime ? Number(localMatch[5]) : 0;
  const second = hasTime ? Number(localMatch[6] || '0') : 0;
  const msStr = localMatch[7] || '0';
  const ms = hasTime ? Number(msStr.slice(0, 3).padEnd(3, '0')) : 0;

  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (!Number.isFinite(guessUtc)) return null;

  const timeZone = airport
    ? resolveAirportTimezone(airport.lat, airport.lon, airport.timezone)
    : 'UTC';

  if (timeZone === 'UTC') {
    return guessUtc;
  }

  try {
    const off1 = getTimezoneOffsetMs(guessUtc, timeZone);
    const cand1 = guessUtc - off1;
    const off2 = getTimezoneOffsetMs(cand1, timeZone);
    const resolved = guessUtc - off2;
    return Number.isFinite(resolved) ? resolved : guessUtc;
  } catch {
    return guessUtc;
  }
}

/**
 * Formats a UTC millisecond timestamp as an ISO-8601 string with explicit offset in the given IANA timezone.
 */
export function formatIsoInTimezone(utcMs: number, timeZone: string): string {
  const safeTz = timeZone || 'UTC';
  try {
    const p = getZonedDateParts(utcMs, safeTz);
    const offsetMin = Math.round(getTimezoneOffsetMs(utcMs, safeTz) / 60_000);
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const oh = String(Math.floor(absMin / 60)).padStart(2, '0');
    const om = String(absMin % 60).padStart(2, '0');
    const pad2 = (n: number) => String(n).padStart(2, '0');
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${sign}${oh}:${om}`;
  } catch {
    return new Date(utcMs).toISOString();
  }
}

/**
 * Formats a UTC millisecond timestamp into a local 12-hour clock estimate label (e.g. "~1:45 PM" or "~8:41 AM +1").
 */
export function formatLocalTimeEstimate(
  utcMs: number,
  timeZone: string,
  referenceLocalDateYmd?: string
): string {
  const safeTz = timeZone || 'UTC';
  try {
    const p = getZonedDateParts(utcMs, safeTz);
    const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
    const minStr = String(p.minute).padStart(2, '0');
    const ampm = p.hour >= 12 ? 'PM' : 'AM';

    let daySuffix = '';
    if (referenceLocalDateYmd) {
      const m = referenceLocalDateYmd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        const refDayUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const arrDayUtc = Date.UTC(p.year, p.month - 1, p.day);
        const dayDelta = Math.round((arrDayUtc - refDayUtc) / DAY_MS);
        if (dayDelta > 0) daySuffix = ` +${dayDelta}`;
        else if (dayDelta < 0) daySuffix = ` ${dayDelta}`;
      }
    }

    return `~${hour12}:${minStr} ${ampm}${daySuffix}`;
  } catch {
    const d = new Date(utcMs);
    const h = d.getUTCHours();
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    const minStr = String(d.getUTCMinutes()).padStart(2, '0');
    return `~${hour12}:${minStr} ${h >= 12 ? 'PM' : 'AM'}`;
  }
}
