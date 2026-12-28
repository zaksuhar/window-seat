/**
 * Window Seat — Minimal Free Cloudflare Worker Data Proxy ($0 Cost)
 *
 * Strictly proxies free, open aviation feeds with respectful edge caching & multi-provider failover:
 *   1. GET /v2/live-airliners            -> adsb.lol global commercial airliners (20s edge cache, OpenSky fallback)
 *   2. GET /v2/point/{LAT}/{LON}/{DIST}  -> adsb.lol -> FlyItalyADSB -> adsb.fi local live traffic (15s edge cache)
 *   3. GET /v2/callsign/{CS1,CS2,...}    -> adsb.lol -> FlyItalyADSB -> adsb.fi batched callsigns (20s edge cache)
 *   4. GET /v2/track/{ICAO24}            -> OpenSky Network takeoff-to-current trajectory backfill (60s edge cache)
 *   5. GET /metar?ids={ICAO1,ICAO2}      -> NOAA AviationWeather METAR wind/ceiling (300s edge cache)
 *   6. GET /health                       -> health check JSON
 */

export interface Env {
  ALLOWED_ORIGINS?: string;
  /** Optional €0 self-service FlyItalyADSB API key (CC BY-SA 4.0) for secondary failover */
  FIA_API_KEY?: string;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://zaksuhar.github.io',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
];

const CALLSIGN_LIST_RE = /^[A-Z0-9]{2,8}(,[A-Z0-9]{2,8}){0,11}$/;
const ICAO_LIST_RE = /^[A-Z0-9]{4}(,[A-Z0-9]{4}){0,5}$/;
const HEX_RE = /^[0-9A-F]{6}$/;

const COMMERCIAL_AIRLINER_TYPES =
  'B738,B739,B737,B38M,B39M,A320,A321,A20N,A21N,A319,B77W,B772,B788,B789,B78X,A359,A35K,A332,A333,A339,B748,A388,E75L,E75S,E190,E295,CRJ9,CRJ7,BCS1,BCS3,AT76,DH8D';

const USER_AGENT = 'WindowSeatProxy/2.0 (+https://zaksuhar.github.io/window-seat/)';

function resolveAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return '*';

  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;

  if (allowlist.includes(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(
  bodyObj: unknown,
  status: number,
  cacheTtlSeconds: number,
  allowedOrigin: string | null,
  cacheHeader = 'MISS'
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control':
      cacheTtlSeconds > 0
        ? `public, max-age=${Math.max(5, cacheTtlSeconds - 5)}, s-maxage=${cacheTtlSeconds}`
        : 'no-store',
    'X-WindowSeat-Cache': cacheHeader,
  };
  if (allowedOrigin) Object.assign(headers, corsHeaders(allowedOrigin));
  return new Response(JSON.stringify(bodyObj), { status, headers });
}

function jsonError(status: number, message: string, allowedOrigin: string | null): Response {
  return jsonResponse({ error: message }, status, 0, allowedOrigin, 'BYPASS');
}

interface RawReadsbAc {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  seen_pos?: number;
  seen?: number;
}

async function fetchJsonUpstream<T>(
  url: string,
  cacheTtlSeconds: number,
  extraHeaders?: Record<string, string>
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(extraHeaders || {}),
      },
      cf: {
        cacheTtl: cacheTtlSeconds,
        cacheEverything: true,
      },
    } as RequestInit);
    if (!res.ok) return { ok: false, status: res.status };
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, status: 502 };
  }
}

async function withEdgeCache(
  cacheKeyUrl: string,
  cacheTtlSeconds: number,
  allowedOrigin: string,
  producer: () => Promise<{ status: number; payload: unknown }>
): Promise<Response> {
  const cache =
    typeof caches !== 'undefined'
      ? (caches as unknown as { default?: Cache }).default
      : undefined;
  const cacheKey = cache ? new Request(cacheKeyUrl, { method: 'GET' }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const res = new Response(cached.body, cached);
      for (const [k, v] of Object.entries(corsHeaders(allowedOrigin))) {
        res.headers.set(k, v);
      }
      res.headers.set('X-WindowSeat-Cache', 'HIT');
      return res;
    }
  }

  const { status, payload } = await producer();
  if (status !== 200) {
    return jsonResponse(payload, status, 0, allowedOrigin, 'BYPASS');
  }

  if (cache && cacheKey) {
    const toCache = jsonResponse(payload, 200, cacheTtlSeconds, null, 'MISS');
    await cache.put(cacheKey, toCache.clone());
  }

  return jsonResponse(payload, 200, cacheTtlSeconds, allowedOrigin, 'MISS');
}

function packCompactPlanes(acList: RawReadsbAc[]): Array<
  [string, string, string, string, number, number, number, number, number, number, number]
> {
  const out: Array<
    [string, string, string, string, number, number, number, number, number, number, number]
  > = [];
  const seenHex = new Set<string>();
  for (const a of acList) {
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue;
    if (a.alt_baro === 'ground') continue;
    const cs = (a.flight || '').trim().toUpperCase();
    if (!cs || cs.length < 3) continue;
    const hex = (a.hex || '').trim().toLowerCase();
    if (!hex || seenHex.has(hex)) continue;
    const age = typeof a.seen_pos === 'number' ? a.seen_pos : a.seen ?? 0;
    if (age > 120) continue;
    const alt =
      typeof a.alt_baro === 'number'
        ? Math.round(a.alt_baro)
        : typeof a.alt_geom === 'number'
        ? Math.round(a.alt_geom)
        : 0;
    if (alt < 400) continue;
    seenHex.add(hex);
    out.push([
      hex,
      cs,
      (a.r || '').trim().toUpperCase(),
      (a.t || '').trim().toUpperCase(),
      Math.round(a.lat * 10000) / 10000,
      Math.round(a.lon * 10000) / 10000,
      alt,
      Math.round(a.gs ?? 0),
      Math.round(a.track ?? 0),
      Math.round(age),
      Math.round(a.baro_rate ?? a.geom_rate ?? 0),
    ]);
  }
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowedOrigin = resolveAllowedOrigin(request, env);

    if (request.method === 'OPTIONS') {
      if (!allowedOrigin) return jsonError(403, 'Origin not allowed', null);
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }

    if (request.method !== 'GET') {
      return jsonError(405, 'Method not allowed', allowedOrigin);
    }

    if (!allowedOrigin) {
      return jsonError(403, 'Origin not allowed', null);
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/health' || pathname === '/') {
      return jsonResponse(
        {
          ok: true,
          service: 'window-seat-proxy',
          version: '2.0',
          endpoints: [
            '/v2/live-airliners',
            '/v2/point/{LAT}/{LON}/{RADIUS_NM}',
            '/v2/callsign/{CS1,CS2,...}',
            '/v2/track/{ICAO24}',
            '/metar?ids={ICAO1,ICAO2}',
          ],
        },
        200,
        0,
        allowedOrigin
      );
    }

    // 1. Global live commercial airliners snapshot (20s edge cache, ~85 KB gzipped)
    if (pathname === '/v2/live-airliners') {
      return withEdgeCache('https://window-seat.internal/v2/live-airliners', 20, allowedOrigin, async () => {
        const primary = await fetchJsonUpstream<{ now?: number; ac?: RawReadsbAc[] }>(
          `https://api.adsb.lol/v2/type/${COMMERCIAL_AIRLINER_TYPES}`,
          20
        );
        if (primary.ok && Array.isArray(primary.data.ac)) {
          const planes = packCompactPlanes(primary.data.ac);
          return {
            status: 200,
            payload: {
              ok: true,
              source: 'adsb.lol',
              fetchedAt: Date.now(),
              planes,
            },
          };
        }

        // Fallback: OpenSky global state vectors filtered to commercial callsigns
        const os = await fetchJsonUpstream<{ time?: number; states?: unknown[][] }>(
          'https://opensky-network.org/api/states/all',
          20
        );
        if (os.ok && Array.isArray(os.data.states)) {
          const planes: Array<
            [string, string, string, string, number, number, number, number, number, number, number]
          > = [];
          const nowSec = os.data.time || Math.floor(Date.now() / 1000);
          for (const s of os.data.states) {
            const hex = String(s[0] || '').trim().toLowerCase();
            const cs = String(s[1] || '').trim().toUpperCase();
            const lon = s[5];
            const lat = s[6];
            const baroM = s[7];
            const onGround = Boolean(s[8]);
            const velMs = s[9];
            const track = s[10];
            const vRateMs = s[11];
            const lastPos = typeof s[3] === 'number' ? s[3] : nowSec;
            if (
              onGround ||
              !/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(cs) ||
              typeof lat !== 'number' ||
              typeof lon !== 'number'
            ) {
              continue;
            }
            const altFt = typeof baroM === 'number' ? Math.round(baroM * 3.28084) : 0;
            if (altFt < 1000) continue;
            planes.push([
              hex,
              cs,
              '',
              '',
              Math.round(lat * 10000) / 10000,
              Math.round(lon * 10000) / 10000,
              altFt,
              typeof velMs === 'number' ? Math.round(velMs * 1.94384) : 0,
              typeof track === 'number' ? Math.round(track) : 0,
              Math.max(0, Math.round(nowSec - lastPos)),
              typeof vRateMs === 'number' ? Math.round(vRateMs * 196.85) : 0,
            ]);
          }
          return {
            status: 200,
            payload: {
              ok: true,
              source: 'opensky',
              fetchedAt: Date.now(),
              planes,
            },
          };
        }

        return { status: 502, payload: { error: 'Live airliner feeds temporarily unavailable' } };
      });
    }

    // 2. Viewport / Airport regional live aircraft (15s edge cache, 3-provider failover)
    const pointMatch = pathname.match(/^\/v2\/point\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
    if (pointMatch) {
      const lat = Number(pointMatch[1]);
      const lon = Number(pointMatch[2]);
      const radiusNm = Math.min(250, Math.max(10, Math.round(Number(pointMatch[3]))));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return jsonError(400, 'Invalid coordinates', allowedOrigin);
      }
      const qLat = lat.toFixed(2);
      const qLon = lon.toFixed(2);
      const cacheUrl = `https://window-seat.internal/v2/point/${qLat}/${qLon}/${radiusNm}`;

      return withEdgeCache(cacheUrl, 15, allowedOrigin, async () => {
        const p1 = await fetchJsonUpstream<{ ac?: RawReadsbAc[] }>(
          `https://api.adsb.lol/v2/point/${qLat}/${qLon}/${radiusNm}`,
          15
        );
        if (p1.ok && Array.isArray(p1.data.ac)) {
          return { status: 200, payload: { source: 'adsb.lol', fetchedAt: Date.now(), ac: p1.data.ac } };
        }

        if (env.FIA_API_KEY) {
          const distKm = Math.min(500, Math.round(radiusNm * 1.852));
          const p2 = await fetchJsonUpstream<{ ac?: RawReadsbAc[] }>(
            `https://api.flyitalyadsb.com/v2/lat/${qLat}/lon/${qLon}/dist/${distKm}`,
            15,
            { 'X-Api-Key': env.FIA_API_KEY }
          );
          if (p2.ok && Array.isArray(p2.data.ac)) {
            return { status: 200, payload: { source: 'flyitalyadsb', fetchedAt: Date.now(), ac: p2.data.ac } };
          }
        }

        const p3 = await fetchJsonUpstream<{ ac?: RawReadsbAc[]; aircraft?: RawReadsbAc[] }>(
          `https://opendata.adsb.fi/api/v2/lat/${qLat}/lon/${qLon}/dist/${radiusNm}`,
          15
        );
        if (p3.ok) {
          const ac = p3.data.ac ?? p3.data.aircraft ?? [];
          return { status: 200, payload: { source: 'adsb.fi', fetchedAt: Date.now(), ac } };
        }

        return { status: 502, payload: { error: 'Regional ADS-B feeds unreachable', ac: [] } };
      });
    }

    // 3. Multi-callsign live fix lookup (20s edge cache, checks mainline + ALL regional partners in 1 call)
    const callsignMatch = pathname.match(/^\/v2\/callsign\/([^/]+)$/);
    if (callsignMatch) {
      const csRaw = decodeURIComponent(callsignMatch[1]).trim().toUpperCase();
      if (!CALLSIGN_LIST_RE.test(csRaw)) {
        return jsonError(400, 'Invalid callsign list format', allowedOrigin);
      }
      const cacheUrl = `https://window-seat.internal/v2/callsign/${csRaw}`;

      return withEdgeCache(cacheUrl, 20, allowedOrigin, async () => {
        const p1 = await fetchJsonUpstream<{ now?: number; ac?: RawReadsbAc[] }>(
          `https://api.adsb.lol/v2/callsign/${csRaw}`,
          20
        );
        if (p1.ok && Array.isArray(p1.data.ac)) {
          if (p1.data.ac.length > 0 || !env.FIA_API_KEY) {
            return { status: 200, payload: { ...p1.data, source: 'adsb.lol' } };
          }
        }

        const list = csRaw.split(',');
        if (env.FIA_API_KEY) {
          for (const cs of list.slice(0, 6)) {
            const fia = await fetchJsonUpstream<{ ac?: RawReadsbAc[] }>(
              `https://api.flyitalyadsb.com/v2/callsign/${encodeURIComponent(cs)}`,
              20,
              { 'X-Api-Key': env.FIA_API_KEY }
            );
            if (fia.ok && Array.isArray(fia.data.ac) && fia.data.ac.length > 0) {
              return { status: 200, payload: { ac: fia.data.ac, source: 'flyitalyadsb' } };
            }
          }
        }

        for (const cs of list.slice(0, 3)) {
          const fi = await fetchJsonUpstream<{ ac?: RawReadsbAc[]; aircraft?: RawReadsbAc[] }>(
            `https://opendata.adsb.fi/api/v2/callsign/${encodeURIComponent(cs)}`,
            20
          );
          const arr = fi.ok ? fi.data.ac ?? fi.data.aircraft ?? [] : [];
          if (arr.length > 0) {
            return { status: 200, payload: { ac: arr, source: 'adsb.fi' } };
          }
        }

        if (p1.ok) {
          return { status: 200, payload: { ac: [], source: 'adsb.lol' } };
        }
        return { status: 502, payload: { error: 'Callsign ADS-B feeds unreachable', ac: [] } };
      });
    }

    // 4. OpenSky takeoff-to-current trajectory backfill (60s edge cache)
    const trackMatch = pathname.match(/^\/v2\/track\/([^/]+)$/);
    if (trackMatch) {
      const hex = decodeURIComponent(trackMatch[1]).trim().toUpperCase();
      if (!HEX_RE.test(hex)) {
        return jsonError(400, 'Invalid 6-char ICAO24 hex', allowedOrigin);
      }
      const lowerHex = hex.toLowerCase();
      const cacheUrl = `https://window-seat.internal/v2/track/${lowerHex}`;

      return withEdgeCache(cacheUrl, 60, allowedOrigin, async () => {
        const trk = await fetchJsonUpstream<{
          icao24?: string;
          callsign?: string;
          startTime?: number;
          endTime?: number;
          path?: unknown[][];
        }>(`https://opensky-network.org/api/tracks/all?icao24=${lowerHex}&time=0`, 60);

        if (trk.ok && Array.isArray(trk.data.path)) {
          return { status: 200, payload: trk.data };
        }
        return { status: 200, payload: { icao24: lowerHex, path: [] } };
      });
    }

    // 4.5 Inbound aircraft lookup by tail registration (e.g. /v2/reg/N208JQ, 30s edge cache, $0)
    const regMatch = pathname.match(/^\/v2\/reg\/([^/]+)$/);
    if (regMatch) {
      const reg = decodeURIComponent(regMatch[1]).trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,10}$/.test(reg)) {
        return jsonError(400, 'Invalid aircraft registration', allowedOrigin);
      }
      const cacheUrl = `https://window-seat.internal/v2/reg/${reg}`;
      return withEdgeCache(cacheUrl, 30, allowedOrigin, async () => {
        const p1 = await fetchJsonUpstream<{ ac?: RawReadsbAc[] }>(
          `https://api.adsb.lol/v2/reg/${encodeURIComponent(reg)}`,
          30
        );
        if (p1.ok && Array.isArray(p1.data.ac) && p1.data.ac.length > 0) {
          return { status: 200, payload: { ac: p1.data.ac, source: 'adsb.lol' } };
        }
        const p2 = await fetchJsonUpstream<{ ac?: RawReadsbAc[]; aircraft?: RawReadsbAc[] }>(
          `https://opendata.adsb.fi/api/v2/registration/${encodeURIComponent(reg)}`,
          30
        );
        const arr = p2.ok ? p2.data.ac ?? p2.data.aircraft ?? [] : [];
        if (arr.length > 0) {
          return { status: 200, payload: { ac: arr, source: 'adsb.fi' } };
        }
        return { status: 200, payload: { ac: [], source: 'adsb.lol' } };
      });
    }

    // 5. NOAA AviationWeather METAR proxy (300s cache, supports Origin + Dest batching)
    if (pathname === '/metar') {
      const ids = (url.searchParams.get('ids') || '').trim().toUpperCase();
      if (!ICAO_LIST_RE.test(ids)) {
        return jsonError(400, 'Invalid ICAO station list (expected 1-6 4-letter codes)', allowedOrigin);
      }
      const cacheUrl = `https://window-seat.internal/metar?ids=${ids}`;
      return withEdgeCache(cacheUrl, 300, allowedOrigin, async () => {
        const m = await fetchJsonUpstream<unknown[]>(
          `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(ids)}&format=json`,
          300
        );
        if (m.ok) return { status: 200, payload: m.data };
        return { status: 502, payload: { error: 'NOAA METAR unavailable' } };
      });
    }

    return jsonError(404, 'Not found', allowedOrigin);
  },
};
