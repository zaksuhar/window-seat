# Window Seat — Free Cloudflare Worker Proxy

Proxies **only** two free aviation feeds with strict CORS (`https://zaksuhar.github.io`) and short edge caching so the Window Seat web app can fetch live ADS-B positions and NOAA METARs cleanly from browsers:

- `GET /v2/callsign/{CALLSIGN}` → `https://api.adsb.lol/v2/callsign/{CALLSIGN}` (25s cache)
- `GET /metar?ids={ICAO}` → `https://aviationweather.gov/api/data/metar?ids={ICAO}&format=json` (300s cache)
- `GET /health` → health check

## Deploy in 2 minutes (Free Tier — 100,000 requests/day)

```bash
cd cloudflare-worker
npx wrangler login
npx wrangler deploy
```

Wrangler prints your live Worker URL (for example `https://window-seat-proxy.<your-subdomain>.workers.dev`).

Then add it to GitHub Actions:
1. Open **GitHub repo → Settings → Secrets and variables → Actions → Variables**.
2. Add a repository variable named `VITE_DATA_PROXY_URL` with your Worker URL (no trailing slash).
3. Re-run **Deploy Window Seat to GitHub Pages** (or push to `main`).
