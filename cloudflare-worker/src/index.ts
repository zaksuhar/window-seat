/**
 * Window Seat — Minimal Free Cloudflare Worker Data Proxy
 *
 * Strictly proxies ONLY two free aviation endpoints for the Window Seat web app:
 *   1. GET /v2/callsign/{CALLSIGN} -> https://api.adsb.lol/v2/callsign/{CALLSIGN} (25s edge cache)
 *   2. GET /metar?ids={ICAO}       -> https://aviationweather.gov/api/data/metar?ids={ICAO}&format=json (300s edge cache)
 *   3. GET /health                 -> health check JSON
 *
 * Locked down with strict origin CORS allowlist, input regex validation, short edge caching,
 * and graceful upstream rate-limit pass-through.
 */

export interface Env {
  ALLOWED_ORIGINS?: string;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://zaksuhar.github.io',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
];

const CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;
const ICAO_LIST_RE = /^[A-Z0-9]{4}(,[A-Z0-9]{4}){0,5}$/;

function resolveAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return '*'; // Non-browser health checks / curl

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

function jsonError(status: number, message: string, allowedOrigin: string | null): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (allowedOrigin) Object.assign(headers, corsHeaders(allowedOrigin));
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

async function fetchWithEdgeCache(
  request: Request,
  upstreamUrl: string,
  cacheTtlSeconds: number,
  allowedOrigin: string
): Promise<Response> {
  const cache = caches.default;
  const cacheKey = new Request(upstreamUrl, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const res = new Response(cached.body, cached);
    const ch = corsHeaders(allowedOrigin);
    for (const [k, v] of Object.entries(ch)) res.headers.set(k, v);
    res.headers.set('X-WindowSeat-Cache', 'HIT');
    return res;
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'WindowSeatProxy/1.0 (+https://zaksuhar.github.io/window-seat/)',
      },
      cf: {
        cacheTtl: cacheTtlSeconds,
        cacheEverything: true,
      },
    });
  } catch {
    return jsonError(502, 'Upstream aviation feed unreachable', allowedOrigin);
  }

  if (upstreamRes.status === 429) {
    const retryAfter = upstreamRes.headers.get('Retry-After') || '60';
    return new Response(JSON.stringify({ error: 'Upstream rate limit reached' }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Retry-After': retryAfter,
        'Cache-Control': 'no-store',
        ...corsHeaders(allowedOrigin),
      },
    });
  }

  if (!upstreamRes.ok) {
    return jsonError(
      upstreamRes.status >= 500 ? 502 : upstreamRes.status,
      `Upstream returned HTTP ${upstreamRes.status}`,
      allowedOrigin
    );
  }

  const body = await upstreamRes.text();
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': `public, max-age=${Math.max(10, cacheTtlSeconds - 5)}, s-maxage=${cacheTtlSeconds}`,
    'X-WindowSeat-Cache': 'MISS',
  };

  const toCache = new Response(body, { status: 200, headers: baseHeaders });
  await cache.put(cacheKey, toCache.clone());

  const clientHeaders = new Headers(baseHeaders);
  const ch = corsHeaders(allowedOrigin);
  for (const [k, v] of Object.entries(ch)) clientHeaders.set(k, v);

  return new Response(body, { status: 200, headers: clientHeaders });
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
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'window-seat-proxy',
          endpoints: ['/v2/callsign/{CALLSIGN}', '/metar?ids={ICAO}'],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...corsHeaders(allowedOrigin),
          },
        }
      );
    }

    // 1. adsb.lol live callsign proxy (25s cache)
    const callsignMatch = pathname.match(/^\/v2\/callsign\/([^/]+)$/);
    if (callsignMatch) {
      const callsign = decodeURIComponent(callsignMatch[1]).trim().toUpperCase();
      if (!CALLSIGN_RE.test(callsign)) {
        return jsonError(400, 'Invalid callsign format', allowedOrigin);
      }
      const upstream = `https://api.adsb.lol/v2/callsign/${encodeURIComponent(callsign)}`;
      return fetchWithEdgeCache(request, upstream, 25, allowedOrigin);
    }

    // 2. NOAA AviationWeather METAR proxy (300s cache)
    if (pathname === '/metar') {
      const ids = (url.searchParams.get('ids') || '').trim().toUpperCase();
      if (!ICAO_LIST_RE.test(ids)) {
        return jsonError(400, 'Invalid ICAO station list (expected 1-6 4-letter codes)', allowedOrigin);
      }
      const upstream = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(ids)}&format=json`;
      return fetchWithEdgeCache(request, upstream, 300, allowedOrigin);
    }

    return jsonError(404, 'Not found', allowedOrigin);
  },
};
