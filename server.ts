import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'window-seat', mode: 'zero-api-key' });
});

// Optional CORS-safe proxy to the free, keyless adsb.lol community ADS-B feed
app.get('/api/telemetry/:callsign', async (req, res) => {
  const callsign = String(req.params.callsign || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  if (!callsign || callsign.length < 3) {
    res.status(400).json({ error: 'Invalid callsign' });
    return;
  }

  try {
    const upstream = await fetch(
      `https://api.adsb.lol/v2/callsign/${encodeURIComponent(callsign)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!upstream.ok) {
      res.status(upstream.status).json({ ac: [] });
      return;
    }
    const data = await upstream.json();
    res.json(data);
  } catch {
    res.json({ ac: [] });
  }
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
