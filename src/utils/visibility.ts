import type {
  FlightRecord,
  LightingCondition,
  LightingOverride,
  ScenicPOI,
  WeatherOverride,
} from '../types/flight';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
} from './flightTrack';

export interface WeatherSnapshot {
  cloudCoverPct: number;
  cloudLowPct?: number;
  cloudMidPct?: number;
  cloudHighPct?: number;
  cloudDeckNote?: string;
  visibilityMeters: number;
  recentRainMm: number;
  source: 'open-meteo' | 'offline-fallback' | 'preview';
}

export interface RouteWeatherReport {
  origin: WeatherSnapshot;
  midpoint: WeatherSnapshot;
  destination: WeatherSnapshot;
  /** Optional 5-point great-circle corridor weather segments (0%, 25%, 50%, 75%, 100%) */
  segments?: WeatherSnapshot[];
  fetchedAt: number;
}

export interface PoiVisibilityEvaluation {
  lighting: LightingCondition;
  lightingLabel: string;
  sunElevationDeg: number;
  isLitAtNight: boolean;
  isAurora: boolean;
  isWaterfall: boolean;
  status: 'prime' | 'fair' | 'dimmed';
  isDimmed: boolean;
  isHighlightedNight: boolean;
  badgeLabel: string;
  note: string;
  cloudCoverPct: number;
  confidence?: 'High' | 'Medium' | 'Low';
}

const WEATHER_CACHE_KEY = 'ws_route_weather_v1';
const WEATHER_TTL_MS = 30 * 60 * 1000;
const memoryWeatherCache = new Map<string, RouteWeatherReport>();

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Computes solar elevation angle in degrees above horizon for a coordinate and UTC timestamp.
 */
export function computeSunElevationDeg(lat: number, lon: number, utcMs: number): number {
  const date = new Date(utcMs);
  const julianDay = utcMs / 86_400_000 + 2440587.5;
  const n = julianDay - 2451545.0;

  const meanLongDeg = (280.46 + 0.9856474 * n) % 360;
  const meanAnomalyDeg = (357.528 + 0.9856003 * n) % 360;
  const meanAnomalyRad = meanAnomalyDeg * DEG2RAD;

  const eclipticLongDeg =
    meanLongDeg +
    1.915 * Math.sin(meanAnomalyRad) +
    0.02 * Math.sin(2 * meanAnomalyRad);
  const eclipticLongRad = eclipticLongDeg * DEG2RAD;

  const obliquityRad = (23.439 - 0.0000004 * n) * DEG2RAD;
  const sinDeclination = Math.sin(obliquityRad) * Math.sin(eclipticLongRad);
  const declinationRad = Math.asin(Math.max(-1, Math.min(1, sinDeclination)));

  const y = Math.tan(obliquityRad / 2) ** 2;
  const eqTimeMinutes =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * meanLongDeg * DEG2RAD) -
      2 * 0.0167 * Math.sin(meanAnomalyRad) +
      4 * 0.0167 * y * Math.sin(meanAnomalyRad) * Math.cos(2 * meanLongDeg * DEG2RAD) -
      0.5 * y * y * Math.sin(4 * meanLongDeg * DEG2RAD) -
      1.25 * 0.0167 * 0.0167 * Math.sin(2 * meanAnomalyRad));

  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60;
  const trueSolarTimeMin = ((utcMinutes + eqTimeMinutes + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = hourAngleDeg * DEG2RAD;

  const latRad = lat * DEG2RAD;
  const cosZenith =
    Math.sin(latRad) * Math.sin(declinationRad) +
    Math.cos(latRad) * Math.cos(declinationRad) * Math.cos(hourAngleRad);

  const zenithRad = Math.acos(Math.max(-1, Math.min(1, cosZenith)));
  return 90 - zenithRad * RAD2DEG;
}

/**
 * Computes solar azimuth angle in degrees clockwise from true North (0 = N, 90 = E, 180 = S, 270 = W).
 */
export function computeSunAzimuthDeg(lat: number, lon: number, utcMs: number): number {
  const date = new Date(utcMs);
  const julianDay = utcMs / 86_400_000 + 2440587.5;
  const n = julianDay - 2451545.0;

  const meanLongDeg = (280.46 + 0.9856474 * n) % 360;
  const meanAnomalyDeg = (357.528 + 0.9856003 * n) % 360;
  const meanAnomalyRad = meanAnomalyDeg * DEG2RAD;
  const eclipticLongRad =
    (meanLongDeg +
      1.915 * Math.sin(meanAnomalyRad) +
      0.02 * Math.sin(2 * meanAnomalyRad)) *
    DEG2RAD;

  const obliquityRad = (23.439 - 0.0000004 * n) * DEG2RAD;
  const sinDeclination = Math.sin(obliquityRad) * Math.sin(eclipticLongRad);
  const declinationRad = Math.asin(Math.max(-1, Math.min(1, sinDeclination)));

  const y = Math.tan(obliquityRad / 2) ** 2;
  const eqTimeMinutes =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * meanLongDeg * DEG2RAD) -
      2 * 0.0167 * Math.sin(meanAnomalyRad) +
      4 * 0.0167 * y * Math.sin(meanAnomalyRad) * Math.cos(2 * meanLongDeg * DEG2RAD) -
      0.5 * y * y * Math.sin(4 * meanLongDeg * DEG2RAD) -
      1.25 * 0.0167 * 0.0167 * Math.sin(2 * meanAnomalyRad));

  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60;
  const trueSolarTimeMin = ((utcMinutes + eqTimeMinutes + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngleRad = (trueSolarTimeMin / 4 - 180) * DEG2RAD;

  const latRad = lat * DEG2RAD;
  const sinAz = -Math.sin(hourAngleRad) * Math.cos(declinationRad);
  const cosAz =
    Math.cos(latRad) * Math.sin(declinationRad) -
    Math.sin(latRad) * Math.cos(declinationRad) * Math.cos(hourAngleRad);

  return ((Math.atan2(sinAz, cosAz) * RAD2DEG) + 360) % 360;
}

export interface RouteSunGlareReport {
  leftSunPct: number;
  rightSunPct: number;
  shadeSide: 'LEFT' | 'RIGHT';
  sunSide: 'LEFT' | 'RIGHT';
  isFullNight: boolean;
  solarEventLabel: string;
  solarEventDetail: string;
  isHighLatitude: boolean;
}

/**
 * Samples the curved flight track to compute FlightSide-style Left vs Right cabin sun exposure,
 * golden hour / sunrise / sunset events, and high-latitude aurora potential.
 */
export function computeRouteSunGlare(
  flight: FlightRecord,
  lightingOverride: LightingOverride = 'auto'
): RouteSunGlareReport {
  const coords = buildFlightTrackCoords(flight);
  const samples = 13;
  let leftWeight = 0;
  let rightWeight = 0;
  let daylightSamples = 0;
  let maxAbsLat = Math.max(Math.abs(flight.origin.lat), Math.abs(flight.destination.lat));

  let goldenEvent: { elapsedMin: number; side: 'LEFT' | 'RIGHT'; kind: 'Sunrise' | 'Sunset' | 'Golden Hour' } | null = null;
  let prevSunElev: number | null = null;

  for (let i = 0; i < samples; i++) {
    const pct = (i / (samples - 1)) * 100;
    const { pos, nextPos } = getPlanePosition(coords, pct);
    const lon = pos[0];
    const lat = pos[1];
    maxAbsLat = Math.max(maxAbsLat, Math.abs(lat));

    const heading = computeBearingDeg(pos, nextPos);
    const ts = getCrossingTimestampMs(flight, pct);
    const sunElev =
      lightingOverride === 'night'
        ? -12
        : lightingOverride === 'twilight'
        ? 2
        : lightingOverride === 'daylight'
        ? 35
        : computeSunElevationDeg(lat, lon, ts);
    const sunAz = computeSunAzimuthDeg(lat, lon, ts);
    const relAngle = ((sunAz - heading + 540) % 360) - 180; // >0 = RIGHT, <0 = LEFT
    const side: 'LEFT' | 'RIGHT' = relAngle >= 0 ? 'RIGHT' : 'LEFT';

    if (sunElev > -4) {
      daylightSamples++;
      const glareWeight = Math.max(0.2, Math.sin((Math.abs(relAngle) * Math.PI) / 180));
      if (side === 'LEFT') {
        leftWeight += glareWeight;
      } else {
        rightWeight += glareWeight;
      }
    }

    if (!goldenEvent && sunElev >= -4 && sunElev <= 8) {
      const elapsedMin = Math.round((pct / 100) * flight.durationMinutes);
      const kind =
        prevSunElev !== null && sunElev > prevSunElev
          ? 'Sunrise'
          : prevSunElev !== null && sunElev < prevSunElev
          ? 'Sunset'
          : 'Golden Hour';
      goldenEvent = { elapsedMin, side, kind };
    }
    prevSunElev = sunElev;
  }

  const totalSun = leftWeight + rightWeight;
  const isFullNight = daylightSamples === 0 || lightingOverride === 'night';
  const leftSunPct = isFullNight
    ? 0
    : totalSun > 0
    ? Math.round((leftWeight / totalSun) * 100)
    : 50;
  const rightSunPct = isFullNight ? 0 : 100 - leftSunPct;

  const sunSide: 'LEFT' | 'RIGHT' = leftSunPct >= rightSunPct ? 'LEFT' : 'RIGHT';
  const shadeSide: 'LEFT' | 'RIGHT' = sunSide === 'LEFT' ? 'RIGHT' : 'LEFT';

  let solarEventLabel = 'Full Daylight';
  let solarEventDetail = `Sun mostly on ${sunSide === 'LEFT' ? 'Left' : 'Right'}`;
  if (isFullNight) {
    solarEventLabel = 'Night Flight';
    solarEventDetail = 'Dark cabin · Minimal glare';
  } else if (goldenEvent) {
    solarEventLabel = `${goldenEvent.kind} · +${goldenEvent.elapsedMin}m`;
    solarEventDetail = `${goldenEvent.side === 'LEFT' ? 'Left' : 'Right'} window glow`;
  }

  return {
    leftSunPct,
    rightSunPct,
    shadeSide,
    sunSide,
    isFullNight,
    solarEventLabel,
    solarEventDetail,
    isHighLatitude: maxAbsLat >= 52,
  };
}

/**
 * Resolves a local wall-clock ISO string (without offset) in an IANA timezone to exact UTC ms
 * using Intl.DateTimeFormat (handles DST accurately worldwide!). Falls back to longitude offset if needed.
 */
function parseLocalIsoInTimezone(rawIso: string, timeZone: string | undefined, fallbackLon: number): number {
  const m = rawIso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m && timeZone && timeZone !== 'UTC') {
    const [, yStr, moStr, dStr, hStr, miStr, sStr] = m;
    const guessUtc = Date.UTC(
      Number(yStr),
      Number(moStr) - 1,
      Number(dStr),
      Number(hStr),
      Number(miStr),
      Number(sStr || '0')
    );
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const parts = fmt.formatToParts(new Date(guessUtc));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
      const tzH = get('hour') === 24 ? 0 : get('hour');
      const tzAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), tzH, get('minute'), get('second'));
      const offsetMs = tzAsUtc - guessUtc;
      const resolved = guessUtc - offsetMs;
      if (Number.isFinite(resolved)) return resolved;
    } catch {
      // Fallback to longitude estimate below
    }
  }
  const parsedUtc = Date.parse(rawIso ? `${rawIso}Z` : '');
  const lonOffsetMs = (fallbackLon / 15) * 3_600_000;
  return Number.isFinite(parsedUtc) ? parsedUtc - lonOffsetMs : Date.now();
}

/**
 * Estimates the UTC millisecond timestamp at a given progress percentage along the flight.
 */
export function getCrossingTimestampMs(flight: FlightRecord, progressPct: number): number {
  const raw = flight.departureTimeISO || '';
  const hasExplicitOffset = /([Zz]|[+-]\d{2}:\d{2})$/.test(raw);
  let baseMs: number;

  if (hasExplicitOffset) {
    baseMs = Date.parse(raw);
  } else {
    baseMs = parseLocalIsoInTimezone(raw, flight.origin.timezone, flight.origin.lon);
  }

  if (!Number.isFinite(baseMs)) {
    baseMs = Date.now();
  }

  const clamped = Math.max(0, Math.min(100, progressPct));
  return baseMs + (clamped / 100) * Math.max(1, flight.durationMinutes) * 60_000;
}

export function getGroundViewConfidence(cloudCoverPct: number): {
  label: 'Clear Ground View' | 'Scattered Clouds' | 'Cloud-Tops Only';
  tone: 'good' | 'fair' | 'cloudy';
} {
  if (cloudCoverPct <= 25) {
    return { label: 'Clear Ground View', tone: 'good' };
  }
  if (cloudCoverPct <= 60) {
    return { label: 'Scattered Clouds', tone: 'fair' };
  }
  return { label: 'Cloud-Tops Only', tone: 'cloudy' };
}

export function getLightingCondition(
  lat: number,
  lon: number,
  utcMs: number,
  override: LightingOverride = 'auto'
): { condition: LightingCondition; label: string; sunElevationDeg: number } {
  const sunElevationDeg = computeSunElevationDeg(lat, lon, utcMs);
  let condition: LightingCondition;

  if (override !== 'auto') {
    condition = override;
  } else if (sunElevationDeg >= 6) {
    condition = 'daylight';
  } else if (sunElevationDeg >= -6) {
    condition = 'twilight';
  } else {
    condition = 'night';
  }

  const label =
    condition === 'daylight'
      ? 'Daylight'
      : condition === 'twilight'
      ? 'Twilight'
      : 'Night';

  return { condition, label, sunElevationDeg };
}

export function isPoiLitAtNight(poi: ScenicPOI): boolean {
  if (typeof poi.litAtNight === 'boolean') {
    return poi.litAtNight;
  }
  const text = `${poi.name} ${poi.summary}`.toLowerCase();
  if (/unlit|rural|countryside|dark approach|wilderness|reef|cliffs|crater|canyon/.test(text)) {
    return false;
  }
  if (poi.category === 'Skyline' || poi.category === 'Monument') {
    return true;
  }
  return /illuminated|floodlit|lights|bridge|tower|strip|downtown/.test(text);
}

export function isCelestialNightPoi(poi: ScenicPOI): boolean {
  if (poi.category === 'Aurora') return true;
  const text = `${poi.name} ${poi.summary}`.toLowerCase();
  return /aurora|northern lights|southern lights|milky way/.test(text);
}

export function isWaterfallPoi(poi: ScenicPOI): boolean {
  const text = `${poi.name} ${poi.summary}`.toLowerCase();
  return /waterfall|falls\b|cascade|hāna|hana|waipi|rainforest/.test(text);
}

export function buildOfflineFallbackWeather(flight: FlightRecord): RouteWeatherReport {
  const hash = (flight.origin.iata + flight.destination.iata)
    .split('')
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);

  const originWet = ['ITO', 'HILO', 'SEA', 'PDX', 'ANC', 'OGG'].includes(flight.origin.iata);
  const destWet = ['ITO', 'HILO', 'SEA', 'PDX', 'ANC', 'MKE'].includes(flight.destination.iata);

  const origin: WeatherSnapshot = {
    cloudCoverPct: originWet ? 38 : 18 + (hash % 25),
    visibilityMeters: 16000,
    recentRainMm: originWet ? 3.4 : 0,
    source: 'offline-fallback',
  };

  const midpoint: WeatherSnapshot = {
    cloudCoverPct: 22 + ((hash * 3) % 30),
    visibilityMeters: 20000,
    recentRainMm: 0,
    source: 'offline-fallback',
  };

  const destination: WeatherSnapshot = {
    cloudCoverPct: destWet ? 42 : 20 + ((hash * 7) % 28),
    visibilityMeters: 16000,
    recentRainMm: destWet ? 2.8 : 0,
    source: 'offline-fallback',
  };

  return {
    origin,
    midpoint,
    destination,
    fetchedAt: Date.now(),
  };
}

function readWeatherFromStorage(routeKey: string): RouteWeatherReport | null {
  try {
    const raw = window.localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, RouteWeatherReport>;
    const cached = all[routeKey];
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > WEATHER_TTL_MS) return null;
    return cached;
  } catch {
    return null;
  }
}

function writeWeatherToStorage(routeKey: string, report: RouteWeatherReport): void {
  try {
    const raw = window.localStorage.getItem(WEATHER_CACHE_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, RouteWeatherReport>) : {};
    all[routeKey] = report;
    window.localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

interface OpenMeteoPointPayload {
  current?: {
    cloud_cover?: number;
    cloud_cover_low?: number;
    cloud_cover_mid?: number;
    cloud_cover_high?: number;
    visibility?: number;
    precipitation?: number;
    rain?: number;
  };
  hourly?: {
    time?: string[];
    cloud_cover?: number[];
    cloud_cover_low?: number[];
    cloud_cover_mid?: number[];
    cloud_cover_high?: number[];
    visibility?: number[];
    precipitation?: number[];
  };
  daily?: {
    precipitation_sum?: number[];
  };
}

function parseOpenMeteoSnapshot(
  item: OpenMeteoPointPayload | undefined,
  targetUtcMs?: number
): WeatherSnapshot {
  let cloud = Number(item?.current?.cloud_cover ?? 25);
  let low = Number(item?.current?.cloud_cover_low ?? Math.round(cloud * 0.45));
  let mid = Number(item?.current?.cloud_cover_mid ?? Math.round(cloud * 0.35));
  let high = Number(item?.current?.cloud_cover_high ?? Math.round(cloud * 0.25));
  let vis = Number(item?.current?.visibility ?? 18000);
  let currentPrecip = Number(item?.current?.rain ?? item?.current?.precipitation ?? 0);

  // If hourly forecast covers the exact flight crossing hour (within 6 days), use the crossing-hour layer!
  if (targetUtcMs && item?.hourly?.time && item.hourly.time.length > 0) {
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < item.hourly.time.length; i++) {
      const tMs = Date.parse(`${item.hourly.time[i]}Z`);
      if (!Number.isFinite(tMs)) continue;
      const diff = Math.abs(tMs - targetUtcMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDiff <= 2.5 * 3_600_000) {
      cloud = Number(item.hourly.cloud_cover?.[bestIdx] ?? cloud);
      low = Number(item.hourly.cloud_cover_low?.[bestIdx] ?? low);
      mid = Number(item.hourly.cloud_cover_mid?.[bestIdx] ?? mid);
      high = Number(item.hourly.cloud_cover_high?.[bestIdx] ?? high);
      vis = Number(item.hourly.visibility?.[bestIdx] ?? vis);
      currentPrecip = Number(item.hourly.precipitation?.[bestIdx] ?? currentPrecip);
    }
  }

  const dailyPrecip = Number(item?.daily?.precipitation_sum?.[0] ?? 0);

  let cloudDeckNote = 'Clear air column';
  if (low >= 60 && mid < 35 && high < 35) {
    cloudDeckNote = 'Low stratus · clear above 6k ft';
  } else if (high >= 60 && low < 30) {
    cloudDeckNote = 'High cirrus · ground clear';
  } else if (mid >= 55) {
    cloudDeckNote = 'Mid-level deck (~14k ft)';
  } else if (cloud <= 25) {
    cloudDeckNote = 'Clear air · crisp relief';
  }

  return {
    cloudCoverPct: Number.isFinite(cloud) ? Math.max(0, Math.min(100, cloud)) : 25,
    cloudLowPct: Number.isFinite(low) ? Math.max(0, Math.min(100, low)) : undefined,
    cloudMidPct: Number.isFinite(mid) ? Math.max(0, Math.min(100, mid)) : undefined,
    cloudHighPct: Number.isFinite(high) ? Math.max(0, Math.min(100, high)) : undefined,
    cloudDeckNote,
    visibilityMeters: Number.isFinite(vis) ? Math.max(200, vis) : 18000,
    recentRainMm: Math.max(
      Number.isFinite(currentPrecip) ? currentPrecip : 0,
      Number.isFinite(dailyPrecip) ? dailyPrecip : 0
    ),
    source: 'open-meteo',
  };
}

export async function fetchRouteWeather(
  flight: FlightRecord,
  isOffline: boolean
): Promise<RouteWeatherReport> {
  const depDay = (flight.departureTimeISO || '').slice(0, 10) || 'now';
  const routeKey = `${flight.origin.iata}-${flight.destination.iata}-${depDay}`;
  const mem = memoryWeatherCache.get(routeKey);
  if (mem && Date.now() - mem.fetchedAt <= WEATHER_TTL_MS) {
    return mem;
  }

  const stored = readWeatherFromStorage(routeKey);
  if (stored) {
    memoryWeatherCache.set(routeKey, stored);
    return stored;
  }

  if (isOffline) {
    return buildOfflineFallbackWeather(flight);
  }

  // Sample 5 points along the true spherical great-circle flight track (0%, 25%, 50%, 75%, 100%)
  const coords = buildFlightTrackCoords(flight);
  const samplePcts = [0, 25, 50, 75, 100];
  const sampleCoords = samplePcts.map((pct) => getPlanePosition(coords, pct).pos);
  const lats = sampleCoords.map((p) => p[1].toFixed(3)).join(',');
  const lons = sampleCoords.map((p) => p[0].toFixed(3)).join(',');

  // Check if flight departure is within 6 days so we can request exact hourly cloud layers
  const depMs = getCrossingTimestampMs(flight, 0);
  const daysOut = Math.abs(depMs - Date.now()) / 86_400_000;
  const forecastDays = daysOut <= 6 ? Math.max(2, Math.min(7, Math.ceil(daysOut) + 2)) : 1;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);

  try {
    const hourlyParam =
      daysOut <= 6
        ? '&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,precipitation'
        : '';
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,precipitation,rain${hourlyParam}&daily=precipitation_sum&forecast_days=${forecastDays}&timezone=UTC`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return buildOfflineFallbackWeather(flight);
    }
    const json = (await res.json()) as OpenMeteoPointPayload[] | OpenMeteoPointPayload;
    const list = Array.isArray(json) ? json : [json];

    const segments = samplePcts.map((pct, i) =>
      parseOpenMeteoSnapshot(list[i] ?? list[0], getCrossingTimestampMs(flight, pct))
    );

    const report: RouteWeatherReport = {
      origin: segments[0],
      midpoint: segments[2] ?? segments[0],
      destination: segments[4] ?? segments[segments.length - 1] ?? segments[0],
      segments,
      fetchedAt: Date.now(),
    };
    memoryWeatherCache.set(routeKey, report);
    writeWeatherToStorage(routeKey, report);
    return report;
  } catch {
    return buildOfflineFallbackWeather(flight);
  } finally {
    window.clearTimeout(timer);
  }
}

export function getEffectiveSegmentWeather(
  report: RouteWeatherReport,
  progressPct: number,
  weatherOverride: WeatherOverride = 'auto'
): WeatherSnapshot {
  if (weatherOverride === 'clear') {
    return { cloudCoverPct: 8, visibilityMeters: 24000, recentRainMm: 0, source: 'preview' };
  }
  if (weatherOverride === 'cloudy') {
    return { cloudCoverPct: 88, visibilityMeters: 3800, recentRainMm: 0.2, source: 'preview' };
  }
  if (weatherOverride === 'rain') {
    return { cloudCoverPct: 78, visibilityMeters: 6200, recentRainMm: 8.5, source: 'preview' };
  }

  if (report.segments && report.segments.length >= 5) {
    const idx = Math.max(0, Math.min(4, Math.round(progressPct / 25)));
    return report.segments[idx];
  }
  if (progressPct < 25) return report.origin;
  if (progressPct > 75) return report.destination;
  return report.midpoint;
}

export function summarizeFlightWeather(
  flight: FlightRecord,
  report: RouteWeatherReport,
  progressPct: number,
  lightingOverride: LightingOverride = 'auto',
  weatherOverride: WeatherOverride = 'auto'
): { lighting: LightingCondition; lightingLabel: string; summary: string } {
  const segWeather = getEffectiveSegmentWeather(report, progressPct, weatherOverride);
  const t = Math.max(0, Math.min(1, progressPct / 100));
  const curLat = flight.origin.lat + (flight.destination.lat - flight.origin.lat) * t;
  const curLon = flight.origin.lon + (flight.destination.lon - flight.origin.lon) * t;
  const utcMs = getCrossingTimestampMs(flight, progressPct);
  const { condition, label } = getLightingCondition(curLat, curLon, utcMs, lightingOverride);

  const hasWaterfalls = flight.pois.some((p) => isWaterfallPoi(p));
  const heavyClouds = segWeather.cloudCoverPct >= 82 || segWeather.visibilityMeters < 4500;
  const partlyCloudy = segWeather.cloudCoverPct >= 45 && segWeather.cloudCoverPct < 75;
  const wetWeather = segWeather.recentRainMm >= 1.5;

  if (wetWeather && hasWaterfalls && condition !== 'night') {
    return {
      lighting: condition,
      lightingLabel: label,
      summary: heavyClouds
        ? 'Recent rain — waterfalls flowing, low clouds may dip'
        : 'Recent rain — coastal waterfalls flowing',
    };
  }

  if (heavyClouds) {
    return {
      lighting: condition,
      lightingLabel: label,
      summary:
        progressPct > 75 || progressPct < 20
          ? 'Low clouds on approach — views may be limited'
          : 'Heavy cloud cover — ground views may be limited',
    };
  }

  if (condition === 'night') {
    return {
      lighting: condition,
      lightingLabel: label,
      summary: partlyCloudy
        ? 'Night skies with scattered clouds — lit cities still visible'
        : 'Clear night skies — lit skylines and stars visible',
    };
  }

  if (partlyCloudy) {
    return {
      lighting: condition,
      lightingLabel: label,
      summary: 'Partly cloudy — breaks for clear terrain windows',
    };
  }

  return {
    lighting: condition,
    lightingLabel: label,
    summary:
      condition === 'twilight'
        ? 'Clear skies — golden-hour terrain relief'
        : 'Clear skies — good view',
  };
}

export function evaluatePoiVisibility(
  flight: FlightRecord,
  poi: ScenicPOI,
  report: RouteWeatherReport,
  lightingOverride: LightingOverride = 'auto',
  weatherOverride: WeatherOverride = 'auto'
): PoiVisibilityEvaluation {
  const result = evaluatePoiVisibilityCore(flight, poi, report, lightingOverride, weatherOverride);
  const seg = getEffectiveSegmentWeather(report, poi.progressPct, weatherOverride);
  const isLiveWeather = seg.source === 'open-meteo';
  const confidence: 'High' | 'Medium' | 'Low' =
    result.status === 'dimmed'
      ? 'Low'
      : result.status === 'prime' && isLiveWeather && poi.distanceNm <= 28
      ? 'High'
      : 'Medium';
  return { ...result, confidence };
}

function evaluatePoiVisibilityCore(
  flight: FlightRecord,
  poi: ScenicPOI,
  report: RouteWeatherReport,
  lightingOverride: LightingOverride = 'auto',
  weatherOverride: WeatherOverride = 'auto'
): PoiVisibilityEvaluation {
  const utcMs = getCrossingTimestampMs(flight, poi.progressPct);
  const { condition, label, sunElevationDeg } = getLightingCondition(
    poi.lat,
    poi.lon,
    utcMs,
    lightingOverride
  );
  const segWeather = getEffectiveSegmentWeather(report, poi.progressPct, weatherOverride);

  const litAtNight = isPoiLitAtNight(poi);
  const aurora = isCelestialNightPoi(poi);
  const waterfall = isWaterfallPoi(poi);

  const heavyClouds = segWeather.cloudCoverPct >= 82 || segWeather.visibilityMeters < 4500;
  const partlyCloudy = segWeather.cloudCoverPct >= 45 && segWeather.cloudCoverPct < 75;
  const wetWeather = segWeather.recentRainMm >= 1.5;

  if (condition === 'night') {
    if (aurora) {
      if (heavyClouds) {
        return {
          lighting: condition,
          lightingLabel: label,
          sunElevationDeg,
          isLitAtNight: litAtNight,
          isAurora: true,
          isWaterfall: waterfall,
          status: 'fair',
          isDimmed: false,
          isHighlightedNight: true,
          badgeLabel: 'Aurora · Cloudy',
          note: 'High-latitude aurora active at night, though clouds may soften horizons.',
          cloudCoverPct: segWeather.cloudCoverPct,
        };
      }
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: litAtNight,
        isAurora: true,
        isWaterfall: waterfall,
        status: 'prime',
        isDimmed: false,
        isHighlightedNight: true,
        badgeLabel: 'Night sky exception',
        note: 'Dark skies ideal for spotting aurora glowing above the wing.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    if (litAtNight) {
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: true,
        isAurora: false,
        isWaterfall: waterfall,
        status: heavyClouds ? 'fair' : 'prime',
        isDimmed: false,
        isHighlightedNight: true,
        badgeLabel: heavyClouds ? 'Lit at night · Cloudy' : 'Lit at night',
        note: heavyClouds
          ? 'Lit skyline/landmark glows through breaks in the cloud deck.'
          : 'Lit at night — illuminated landmarks and city grids shine clearly.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: false,
      isAurora: false,
      isWaterfall: waterfall,
      status: 'dimmed',
      isDimmed: true,
      isHighlightedNight: false,
      badgeLabel: 'Low visibility at night',
      note: 'Low visibility at night — unlit terrain is dark below the wing.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  if (condition === 'twilight') {
    if (aurora) {
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: litAtNight,
        isAurora: true,
        isWaterfall: waterfall,
        status: 'fair',
        isDimmed: false,
        isHighlightedNight: false,
        badgeLabel: 'Twilight',
        note: 'Twilight sky — watch the darker northern horizon as dusk deepens.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    if (wetWeather && waterfall) {
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: litAtNight,
        isAurora: false,
        isWaterfall: true,
        status: heavyClouds ? 'fair' : 'prime',
        isDimmed: false,
        isHighlightedNight: false,
        badgeLabel: 'Golden Hour · Waterfalls flowing',
        note: 'Recent rain — coastal waterfalls flowing in warm twilight light.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    if (heavyClouds) {
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: litAtNight,
        isAurora: false,
        isWaterfall: waterfall,
        status: 'dimmed',
        isDimmed: true,
        isHighlightedNight: false,
        badgeLabel: 'Low clouds · Twilight',
        note: 'Low clouds on approach — twilight views may be limited.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: litAtNight,
      isAurora: false,
      isWaterfall: waterfall,
      status: 'prime',
      isDimmed: false,
      isHighlightedNight: litAtNight,
      badgeLabel: litAtNight ? 'Dusk · Lights coming on' : 'Golden Hour',
      note: litAtNight
        ? 'Twilight glow as landmark & city lights begin turning on.'
        : 'Warm golden-hour light brings crisp relief to cliffs and peaks.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  // Daylight
  if (aurora) {
    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: litAtNight,
      isAurora: true,
      isWaterfall: waterfall,
      status: 'dimmed',
      isDimmed: true,
      isHighlightedNight: false,
      badgeLabel: 'Daylight (Aurora hidden)',
      note: 'Aurora cannot be seen in bright daylight.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  if (wetWeather && waterfall) {
    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: litAtNight,
      isAurora: false,
      isWaterfall: true,
      status: 'prime',
      isDimmed: false,
      isHighlightedNight: false,
      badgeLabel: 'Waterfalls flowing',
      note: heavyClouds
        ? 'Recent rain — coastal waterfalls flowing, though passing clouds may drift across peaks.'
        : 'Recent rain — coastal waterfalls flowing clearly.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  if (heavyClouds) {
    // Cloud-deck altitude vs. terrain height: tall volcanoes & alpine peaks poke cleanly above low marine stratus!
    const isLowDeckOnly =
      (segWeather.cloudLowPct ?? 0) >= 60 &&
      (segWeather.cloudMidPct ?? 0) < 35 &&
      (segWeather.cloudHighPct ?? 0) < 40;
    const isHighPeak =
      poi.category === 'Volcano' ||
      poi.category === 'Mountain' ||
      poi.category === 'Glacier' ||
      (poi.elevationFt ?? 0) >= 6500;
    if (isLowDeckOnly && isHighPeak) {
      return {
        lighting: condition,
        lightingLabel: label,
        sunElevationDeg,
        isLitAtNight: litAtNight,
        isAurora: false,
        isWaterfall: waterfall,
        status: 'fair',
        isDimmed: false,
        isHighlightedNight: false,
        badgeLabel: 'Peaks above clouds',
        note: 'High terrain pokes above the low stratus deck for dramatic cloud-sea views.',
        cloudCoverPct: segWeather.cloudCoverPct,
      };
    }

    const isApproach = poi.progressPct > 75 || poi.progressPct < 20;
    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: litAtNight,
      isAurora: false,
      isWaterfall: waterfall,
      status: 'dimmed',
      isDimmed: true,
      isHighlightedNight: false,
      badgeLabel: isApproach ? 'Low clouds on approach' : 'Cloud cover',
      note: isApproach
        ? 'Low clouds on approach — views may be limited.'
        : 'Heavy cloud deck — terrain views may be limited.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  if (partlyCloudy) {
    return {
      lighting: condition,
      lightingLabel: label,
      sunElevationDeg,
      isLitAtNight: litAtNight,
      isAurora: false,
      isWaterfall: waterfall,
      status: 'fair',
      isDimmed: false,
      isHighlightedNight: false,
      badgeLabel: 'Partly cloudy',
      note: 'Scattered clouds — clear landmark windows between decks.',
      cloudCoverPct: segWeather.cloudCoverPct,
    };
  }

  return {
    lighting: condition,
    lightingLabel: label,
    sunElevationDeg,
    isLitAtNight: litAtNight,
    isAurora: false,
    isWaterfall: waterfall,
    status: 'prime',
    isDimmed: false,
    isHighlightedNight: false,
    badgeLabel: 'Clear skies',
    note: 'Clear skies — good view.',
    cloudCoverPct: segWeather.cloudCoverPct,
  };
}
