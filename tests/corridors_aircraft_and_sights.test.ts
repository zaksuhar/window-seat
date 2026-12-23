import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildCorridorBandPolygon,
  clearRouteCorridorCache,
  fetchRouteCorridor,
  resolvePathTrustBadge,
} from '../src/utils/corridorLoader';
import {
  CABIN_FAMILIES,
  inferCabinFamilyId,
  resolveAircraftFromIcao,
} from '../src/data/aircraftFamilies';
import {
  clearFlightResolverCaches,
  resolveFlightNumber,
} from '../src/utils/flightNumberResolver';
import { getPhotoAttribution } from '../src/data/poiImages';
import { buildRouteGuideFlight } from '../src/utils/routePlanner';
import { buildFlightTrackCoords } from '../src/utils/flightTrack';
import workerHandler from '../cloudflare-worker/src/index';

test('Prompt 5: soft corridor polygon and honest path trust labels', async () => {
  const flight = buildRouteGuideFlight({
    originQuery: 'JFK',
    destinationQuery: 'SEA',
    departureDate: '2027-06-10',
    departureTime: '10:00',
  });
  const coords = buildFlightTrackCoords(flight);
  const poly = buildCorridorBandPolygon(coords);
  assert.ok(poly, 'Expected valid corridor polygon');
  const ring = poly.geometry.coordinates[0];
  assert.ok(ring.length >= 10);
  assert.deepEqual(ring[0], ring[ring.length - 1], 'Corridor ring must be closed');

  const now = 1_800_000_000_000;
  // Fresh live ADS-B
  const liveFresh = resolvePathTrustBadge({
    liveTrack: {
      flightId: flight.id,
      phase: 'CRUISE',
      syncKind: 'adsb-live',
      statusLabel: 'ADS-B Live',
      confirmedPoints: [],
      estimatedBridgePoints: [],
      currentLat: 42,
      currentLon: -95,
      currentAltFt: 35000,
      currentSpeedKt: 450,
      currentTrackDeg: 280,
      progressPct: 50,
      actualTakeoffMs: now - 3600_000,
      lastFixMs: now - 28_000,
      limitedData: false,
    },
    hasLiveProxy: true,
    corridor: null,
    nowMs: now,
  });
  assert.equal(liveFresh.kind, 'live');
  assert.equal(liveFresh.label, 'Live');
  assert.equal(liveFresh.detail, 'Observed · updated 28s ago');
  assert.equal(liveFresh.isStale, false);

  // Stale live ADS-B (> 90s)
  const liveStale = resolvePathTrustBadge({
    liveTrack: {
      flightId: flight.id,
      phase: 'CRUISE',
      syncKind: 'adsb-live',
      statusLabel: 'Delayed',
      confirmedPoints: [],
      estimatedBridgePoints: [],
      currentLat: 42,
      currentLon: -95,
      currentAltFt: 35000,
      currentSpeedKt: 450,
      currentTrackDeg: 280,
      progressPct: 50,
      actualTakeoffMs: now - 3600_000,
      lastFixMs: now - 8 * 60_000,
      limitedData: true,
    },
    hasLiveProxy: true,
    corridor: null,
    nowMs: now,
  });
  assert.equal(liveStale.isStale, true);
  assert.equal(liveStale.detail, 'Signal lost · last seen 8m ago');

  // Typical route from real adsb.lol corridor
  clearRouteCorridorCache();
  const corridor = await fetchRouteCorridor('JFK', 'SEA', {
    isOffline: false,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          origin: 'JFK',
          destination: 'SEA',
          sampleCount: 42,
          coverage: 'typical',
          centerline: [
            [-73.78, 40.64],
            [-95.0, 44.5],
            [-122.31, 47.45],
          ],
          halfWidthNm: [3, 14, 3],
          source: 'adsb.lol',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  assert.ok(corridor);
  const typicalBadge = resolvePathTrustBadge({
    liveTrack: null,
    hasLiveProxy: false,
    corridor,
    nowMs: now,
  });
  assert.equal(typicalBadge.kind, 'typical');
  assert.equal(typicalBadge.label, 'Typical route · 42 flights');

  // Estimated route fallback
  const estBadge = resolvePathTrustBadge({
    liveTrack: null,
    hasLiveProxy: false,
    corridor: null,
    nowMs: now,
  });
  assert.equal(estBadge.kind, 'estimated');
  assert.equal(estBadge.label, 'Estimated route');
});

test('Prompt 6: Cloudflare Worker proxy strictly enforces CORS, allowlisted routes, and input validation', async () => {
  const env = { ALLOWED_ORIGINS: 'https://zaksuhar.github.io' };

  // Allowed origin health check
  const okRes = await workerHandler.fetch(
    new Request('https://proxy.example/health', {
      headers: { Origin: 'https://zaksuhar.github.io' },
    }),
    env
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('Access-Control-Allow-Origin'), 'https://zaksuhar.github.io');

  // Disallowed origin blocked with 403
  const forbiddenRes = await workerHandler.fetch(
    new Request('https://proxy.example/v2/callsign/ASA1067', {
      headers: { Origin: 'https://evil.example.com' },
    }),
    env
  );
  assert.equal(forbiddenRes.status, 403);

  // Invalid callsign rejected with 400
  const badCallsign = await workerHandler.fetch(
    new Request('https://proxy.example/v2/callsign/BAD!!CALLSIGN', {
      headers: { Origin: 'https://zaksuhar.github.io' },
    }),
    env
  );
  assert.equal(badCallsign.status, 400);

  // Invalid METAR ICAO rejected with 400
  const badMetar = await workerHandler.fetch(
    new Request('https://proxy.example/metar?ids=NOT_AN_ICAO', {
      headers: { Origin: 'https://zaksuhar.github.io' },
    }),
    env
  );
  assert.equal(badMetar.status, 400);

  // Disallowed arbitrary path returns 404
  const notFound = await workerHandler.fetch(
    new Request('https://proxy.example/v2/mil', {
      headers: { Origin: 'https://zaksuhar.github.io' },
    }),
    env
  );
  assert.equal(notFound.status, 404);
});

test('Prompt 14: natural-geography-grid.json has zero generic Coastline/Icefield stubs and photos carry attribution', () => {
  const gridPath = path.resolve(process.cwd(), 'public/data/natural-geography-grid.json');
  const grid = JSON.parse(fs.readFileSync(gridPath, 'utf8')) as {
    count: number;
    cells: Record<string, Array<[string, string, number, number, number]>>;
  };
  assert.ok(grid.count >= 2500, `Expected >= 2500 real named geography entries, got ${grid.count}`);

  let genericCount = 0;
  for (const rows of Object.values(grid.cells)) {
    for (const [, label] of rows) {
      const low = label.trim().toLowerCase();
      if (low === 'coastline' || low === 'dramatic coastline' || low === 'glaciated icefield') {
        genericCount++;
      }
    }
  }
  assert.equal(genericCount, 0, `Expected zero generic Coastline/Icefield labels, found ${genericCount}`);

  const esriAttr = getPhotoAttribution(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/11/10/10'
  );
  assert.ok(esriAttr?.label.includes('Esri'));

  const bundledAttr = getPhotoAttribution('/src/assets/images/poi_diamond_head_1797495041947.webp');
  assert.ok(bundledAttr?.label.includes('Window Seat'));
});

test('Prompt 15: ICAO aircraft registry & resolver detect real aircraft and cabin family cleanly', async () => {
  assert.equal(CABIN_FAMILIES.length, 7);
  assert.equal(resolveAircraftFromIcao('B39M')?.name, 'Boeing 737 MAX 9');
  assert.equal(inferCabinFamilyId('A339', ''), 'widebody-2-4-2');
  assert.equal(inferCabinFamilyId('E75L', ''), 'regional-2-2');
  assert.equal(inferCabinFamilyId('B789', ''), 'widebody-3-3-3');
  assert.equal(inferCabinFamilyId('', ''), null);

  clearFlightResolverCaches();
  const res = await resolveFlightNumber('AS 1067', {
    isOffline: false,
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('flight-routes/adsblol/ASA.json')) {
        return new Response(
          JSON.stringify({
            airline: 'ASA',
            updatedAt: '2026-12-22T06:00:00Z',
            routes: {
              ASA1067: [{ from: 'KOA', to: 'HNL', seen: 20, lastSeen: '2026-12-22', ac: 'B39M' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    },
  });
  assert.equal(res.status, 'found');
  assert.equal(res.candidates[0].aircraftCode, 'B39M');
  assert.equal(res.candidates[0].aircraftType, 'Boeing 737 MAX 9');
});
