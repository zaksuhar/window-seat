import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

const COMMERCIAL_AIRLINER_TYPES =
  'B738,B739,B737,B38M,B39M,A320,A321,A20N,A21N,A319,B77W,B772,B788,B789,B78X,A359,A35K,A332,A333,A339,B748,A388,E75L,E75S,E190,E295,CRJ9,CRJ7,BCS1,BCS3,AT76,DH8D';

const USER_AGENT = 'WindowSeatDevProxy/2.0 (+https://zaksuhar.github.io/window-seat/)';

interface CacheEntry {
  expiresAt: number;
  payload: unknown;
}
const proxyMemoryCache = new Map<string, CacheEntry>();

async function withMemoryCache<T>(
  key: string,
  ttlMs: number,
  producer: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const hit = proxyMemoryCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.payload as T;
  }
  const payload = await producer();
  proxyMemoryCache.set(key, { expiresAt: now + ttlMs, payload });
  if (proxyMemoryCache.size > 250) {
    for (const [k, v] of proxyMemoryCache.entries()) {
      if (v.expiresAt <= now) proxyMemoryCache.delete(k);
    }
  }
  return payload;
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
  seen_pos?: number;
  seen?: number;
}

function packCompactPlanes(acList: RawReadsbAc[]) {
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

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 6500,
  extraHeaders?: Record<string, string>
): Promise<T | null> {
  try {
    const r = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...(extraHeaders || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

app.get(['/api/health', '/api/proxy/health'], (_req, res) => {
  res.json({ ok: true, service: 'window-seat', mode: 'zero-api-key' });
});

// 1. Global live commercial airliners snapshot (20s cache)
app.get('/api/proxy/v2/live-airliners', async (_req, res) => {
  try {
    const payload = await withMemoryCache('live-airliners', 20_000, async () => {
      const d = await fetchJsonSafe<{ ac?: RawReadsbAc[] }>(
        `https://api.adsb.lol/v2/type/${COMMERCIAL_AIRLINER_TYPES}`,
        8000
      );
      if (d && Array.isArray(d.ac)) {
        return {
          ok: true,
          source: 'adsb.lol',
          fetchedAt: Date.now(),
          planes: packCompactPlanes(d.ac),
        };
      }
      const os = await fetchJsonSafe<{ time?: number; states?: unknown[][] }>(
        'https://opensky-network.org/api/states/all',
        8000
      );
      if (os && Array.isArray(os.states)) {
        const nowSec = os.time || Math.floor(Date.now() / 1000);
        const planes: Array<
          [string, string, string, string, number, number, number, number, number, number, number]
        > = [];
        for (const s of os.states) {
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
        return { ok: true, source: 'opensky', fetchedAt: Date.now(), planes };
      }
      return { ok: false, source: 'none', fetchedAt: Date.now(), planes: [] };
    });
    res.json(payload);
  } catch {
    res.json({ ok: false, source: 'none', fetchedAt: Date.now(), planes: [] });
  }
});

// 2. Regional live aircraft around a point (15s cache, adsb.lol -> FlyItalyADSB -> adsb.fi failover)
app.get('/api/proxy/v2/point/:lat/:lon/:radius', async (req, res) => {
  const lat = Number(req.params.lat);
  const lon = Number(req.params.lon);
  const radius = Math.min(250, Math.max(10, Math.round(Number(req.params.radius))));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    res.status(400).json({ error: 'Invalid coordinates', ac: [] });
    return;
  }
  const qLat = lat.toFixed(2);
  const qLon = lon.toFixed(2);
  const payload = await withMemoryCache(`pt:${qLat}:${qLon}:${radius}`, 15_000, async () => {
    const p1 = await fetchJsonSafe<{ ac?: RawReadsbAc[] }>(
      `https://api.adsb.lol/v2/point/${qLat}/${qLon}/${radius}`
    );
    if (p1 && Array.isArray(p1.ac)) {
      return { source: 'adsb.lol', fetchedAt: Date.now(), ac: p1.ac };
    }
    const fiaKey = process.env.FIA_API_KEY?.trim();
    if (fiaKey) {
      const km = Math.min(500, Math.round(radius * 1.852));
      const p2 = await fetchJsonSafe<{ ac?: RawReadsbAc[] }>(
        `https://api.flyitalyadsb.com/v2/lat/${qLat}/lon/${qLon}/dist/${km}`,
        5500,
        { 'X-Api-Key': fiaKey }
      );
      if (p2 && Array.isArray(p2.ac)) {
        return { source: 'flyitalyadsb', fetchedAt: Date.now(), ac: p2.ac };
      }
    }
    const p3 = await fetchJsonSafe<{ ac?: RawReadsbAc[]; aircraft?: RawReadsbAc[] }>(
      `https://opendata.adsb.fi/api/v2/lat/${qLat}/lon/${qLon}/dist/${radius}`
    );
    if (p3) {
      return { source: 'adsb.fi', fetchedAt: Date.now(), ac: p3.ac ?? p3.aircraft ?? [] };
    }
    return { source: 'none', fetchedAt: Date.now(), ac: [] };
  });
  res.json(payload);
});

// 3. Multi-callsign live fix lookup (20s cache, supports comma-separated mainline + regional partners)
app.get(['/api/proxy/v2/callsign/:callsigns', '/api/telemetry/:callsigns'], async (req, res) => {
  const csRaw = String(req.params.callsigns || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9,]/g, '');
  if (!/^[A-Z0-9]{2,8}(,[A-Z0-9]{2,8}){0,11}$/.test(csRaw)) {
    res.status(400).json({ error: 'Invalid callsign format', ac: [] });
    return;
  }
  const payload = await withMemoryCache(`cs:${csRaw}`, 20_000, async () => {
    const p1 = await fetchJsonSafe<{ ac?: RawReadsbAc[] }>(
      `https://api.adsb.lol/v2/callsign/${csRaw}`
    );
    if (p1 && Array.isArray(p1.ac) && p1.ac.length > 0) {
      return { ac: p1.ac, source: 'adsb.lol' };
    }
    const fiaKey = process.env.FIA_API_KEY?.trim();
    const list = csRaw.split(',');
    if (fiaKey) {
      for (const cs of list.slice(0, 6)) {
        const fia = await fetchJsonSafe<{ ac?: RawReadsbAc[] }>(
          `https://api.flyitalyadsb.com/v2/callsign/${encodeURIComponent(cs)}`,
          5000,
          { 'X-Api-Key': fiaKey }
        );
        if (fia && Array.isArray(fia.ac) && fia.ac.length > 0) {
          return { ac: fia.ac, source: 'flyitalyadsb' };
        }
      }
    }
    for (const cs of list.slice(0, 3)) {
      const fi = await fetchJsonSafe<{ ac?: RawReadsbAc[]; aircraft?: RawReadsbAc[] }>(
        `https://opendata.adsb.fi/api/v2/callsign/${encodeURIComponent(cs)}`,
        5000
      );
      const arr = fi ? fi.ac ?? fi.aircraft ?? [] : [];
      if (arr.length > 0) {
        return { ac: arr, source: 'adsb.fi' };
      }
    }
    return { ac: [], source: 'adsb.lol' };
  });
  res.json(payload);
});

// 4. OpenSky runway-to-current trajectory backfill (60s cache)
app.get('/api/proxy/v2/track/:icao24', async (req, res) => {
  const hex = String(req.params.icao24 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) {
    res.status(400).json({ error: 'Invalid ICAO24 hex', path: [] });
    return;
  }
  const payload = await withMemoryCache(`trk:${hex}`, 60_000, async () => {
    const trk = await fetchJsonSafe<{
      icao24?: string;
      callsign?: string;
      startTime?: number;
      endTime?: number;
      path?: unknown[][];
    }>(`https://opensky-network.org/api/tracks/all?icao24=${hex}&time=0`, 6500);
    return trk ?? { icao24: hex, path: [] };
  });
  res.json(payload);
});

// 5. NOAA AviationWeather METAR proxy (300s cache)
app.get('/api/proxy/metar', async (req, res) => {
  const ids = String(req.query.ids || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4}(,[A-Z0-9]{4}){0,5}$/.test(ids)) {
    res.status(400).json({ error: 'Invalid ICAO station list' });
    return;
  }
  const payload = await withMemoryCache(`metar:${ids}`, 300_000, async () => {
    const data = await fetchJsonSafe<unknown[]>(
      `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(ids)}&format=json`,
      5500
    );
    return data ?? [];
  });
  res.json(payload);
});

async function startServer() {
  const port = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Window Seat server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Window Seat server:', err);
  process.exit(1);
});
