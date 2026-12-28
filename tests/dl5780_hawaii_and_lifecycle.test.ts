import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import worker from '../cloudflare-worker/src/index';
import { PRESET_FLIGHTS } from '../src/data/presetFlights';
import { buildCorridorWaypoints } from '../src/utils/corridorLoader';
import { buildFlightTrackCoords, classifySideOverPass } from '../src/utils/flightTrack';
import {
  classifyScenicArticle,
  reprojectAndValidatePoisOnTrack,
} from '../src/utils/liveRouteIntelligence';
import { buildWhenToLookChartData } from '../src/utils/whenToLookData';
import { computeFlightLifecycleState } from '../src/utils/flightLifecycle';
import {
  createInitialLiveTrackState,
  fetchRichLiveAdsbFix,
  mergeBackfilledTrajectory,
} from '../src/utils/liveTrackEngine';
import {
  deadReckonPlane,
  searchLiveAirborneFlights,
  selectBalancedMapPlanes,
  type NearbyAircraft,
} from '../src/utils/liveTelemetry';
import type { ScenicPOI } from '../src/types/flight';

test('Phase 1 & 2: Cloudflare Worker v2.0 supports live-airliners, batched callsigns, OpenSky track, and batched METAR', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.adsb.lol/v2/callsign/DAL5780,EDV5780,RPA5780,SKW5780')) {
        return new Response(
          JSON.stringify({
            ac: [
              {
                hex: 'a1b2c3',
                flight: 'RPA5780 ',
                r: 'N208JQ',
                t: 'E75L',
                lat: 41.22,
                lon: -81.45,
                alt_baro: 34000,
                gs: 452,
                track: 284,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('opensky-network.org/api/tracks/all')) {
        return new Response(
          JSON.stringify({
            icao24: 'a1b2c3',
            callsign: 'RPA5780 ',
            path: [
              [1766542200, 40.777, -73.872, 100, 145, false],
              [1766542500, 40.805, -73.81, 1100, 290, false],
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('aviationweather.gov/api/data/metar')) {
        return new Response(
          JSON.stringify([
            { icaoId: 'KLGA', wdir: 40, wspd: 11, fltCat: 'VFR' },
            { icaoId: 'KMKE', wdir: 10, wspd: 9, fltCat: 'VFR' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const headers = { Origin: 'https://zaksuhar.github.io' };

    const csRes = await worker.fetch(
      new Request(
        'https://window-seat-proxy.zaksuhar.workers.dev/v2/callsign/DAL5780,EDV5780,RPA5780,SKW5780',
        { headers }
      ),
      {}
    );
    assert.equal(csRes.status, 200);
    const csJson = (await csRes.json()) as { ac: Array<{ flight: string; r: string }> };
    assert.equal(csJson.ac[0].flight.trim(), 'RPA5780');
    assert.equal(csJson.ac[0].r, 'N208JQ');

    const trkRes = await worker.fetch(
      new Request('https://window-seat-proxy.zaksuhar.workers.dev/v2/track/a1b2c3', { headers }),
      {}
    );
    assert.equal(trkRes.status, 200);

    const metarRes = await worker.fetch(
      new Request('https://window-seat-proxy.zaksuhar.workers.dev/metar?ids=KLGA,KMKE', {
        headers,
      }),
      {}
    );
    assert.equal(metarRes.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 1 & 2: DL 5780 resolves regional operator RPA5780 live and matches IATA prefix search', async () => {
  const planes: NearbyAircraft[] = [
    {
      hex: 'a1b2c3',
      callsign: 'RPA5780',
      lat: 41.22,
      lon: -81.45,
      altitudeFt: 34000,
      groundSpeedKt: 455,
      trackDeg: 284,
      aircraftType: 'E75L',
      registration: 'N208JQ',
      seenAgeSec: 2,
      fetchedAtMs: Date.now() - 5000,
    },
  ];

  // Live airborne search matches IATA "DL 5780" and "DL 57" to regional operator RPA5780!
  const hits = searchLiveAirborneFlights('DL 5780', planes);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].callsign, 'RPA5780');
  assert.equal(searchLiveAirborneFlights('DL 57', planes).length, 1);

  const moved = deadReckonPlane(planes[0], Date.now());
  assert.ok(moved.lon < planes[0].lon, 'West-northwest dead-reckoning advances longitude west');

  const balanced = selectBalancedMapPlanes(planes, [], 4.5, 41.0, -82.0);
  assert.equal(balanced.length, 1);

  const originalFetch = globalThis.fetch;
  const prevProxyEnv = process.env.VITE_DATA_PROXY_URL;
  process.env.VITE_DATA_PROXY_URL = 'https://window-seat-proxy.zaksuhar.workers.dev';
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ac: [
            {
              hex: 'a1b2c3',
              flight: 'RPA5780 ',
              r: 'N208JQ',
              t: 'E75L',
              lat: 41.22,
              lon: -81.45,
              alt_baro: 34000,
              gs: 455,
              track: 284,
            },
          ],
        }),
        { status: 200 }
      )) as typeof fetch;

    const fix = await fetchRichLiveAdsbFix('DL 5780', false);
    assert.ok(fix, 'fetchRichLiveAdsbFix finds regional RPA5780 for ticket code DL 5780');
    assert.equal(fix.callsign, 'RPA5780');
    assert.equal(fix.registration, 'N208JQ');
    assert.equal(fix.aircraftCode, 'E75L');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevProxyEnv === undefined) delete process.env.VITE_DATA_PROXY_URL;
    else process.env.VITE_DATA_PROXY_URL = prevProxyEnv;
  }
});

test('Phase 3: Observed corridor overrides preset waypoints and OpenSky track backfills runway path', () => {
  const dl5780 = PRESET_FLIGHTS.find((f) => f.id === 'dl-5780-lga-mke');
  assert.ok(dl5780, 'DL 5780 preset exists');
  assert.equal(dl5780.aircraftCode, 'E75L');

  const observedSouthernCenterline: Array<[number, number]> = [
    [-73.8726, 40.7772],
    [-73.81, 40.802],
    [-75.5, 40.88],
    [-78.9, 41.05],
    [-82.2, 41.12],
    [-85.05, 41.25],
    [-87.84, 42.82],
    [-87.8966, 42.9472],
  ];
  const upgraded = buildCorridorWaypoints(dl5780, {
    pair: 'LGA-MKE',
    sampleCount: 18,
    centerline: observedSouthernCenterline,
    band: observedSouthernCenterline.map(([lon, lat]) => [lon, lat, 12]),
  });
  assert.ok(upgraded && upgraded.length === observedSouthernCenterline.length);

  const merged = mergeBackfilledTrajectory(
    [
      { lat: 40.7772, lon: -73.8726, altitudeFt: 50, timestampMs: 1_000, source: 'adsb' },
      { lat: 40.802, lon: -73.81, altitudeFt: 2800, timestampMs: 90_000, source: 'adsb' },
    ],
    [{ lat: 41.12, lon: -82.2, altitudeFt: 34000, timestampMs: 2_400_000, source: 'adsb' }]
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].altitudeFt, 50);
});

test('Phase 4: 12 systemic landmark fixes — bridges, Hawaii state parks, 3D LEFT/RIGHT cone, off-corridor pruning, and expanded geodata', () => {
  // 1. Wikipedia classifier fixes
  const whitstone = classifyScenicArticle(
    'Bronx–Whitstone Bridge',
    'The Bronx–Whitstone Bridge is a suspension bridge in New York City, carrying six lanes of Interstate 678 over the East River.'
  );
  assert.ok(whitstone && whitstone.category === 'Monument' && whitstone.litAtNight);

  const throgs = classifyScenicArticle(
    'Throgs Neck Bridge',
    'The Throgs Neck Bridge is a suspension bridge in New York City, carrying six lanes across the East River between the Bronx and Queens.'
  );
  assert.ok(throgs && throgs.category === 'Monument' && throgs.litAtNight);

  const naPali = classifyScenicArticle(
    'Nā Pali Coast State Wilderness Park',
    'Nā Pali Coast State Wilderness Park encompasses 6,175 acres along the northwest sea cliffs and coastline of Kauaʻi, Hawaii.'
  );
  assert.ok(naPali, 'State Wilderness Park is no longer blocked by state park regex');

  const marinaBay = classifyScenicArticle(
    'Marina Bay, Singapore',
    'Marina Bay is a bay and waterfront skyline district located in the Central Area of Singapore.'
  );
  assert.ok(marinaBay, 'Comma-containing landmark bay title is accepted');

  const townCalif = classifyScenicArticle(
    'Volcano, California',
    'Volcano is a census-designated place in Amador County, California.'
  );
  assert.equal(townCalif, null, 'Town/CDP in US State is still rejected');

  // 2. 3D depression-angle LEFT vs BOTH on DL 5780 climb-out & post-touchdown Milwaukee rejection
  const dl5780 = {
    ...PRESET_FLIGHTS.find((f) => f.id === 'dl-5780-lga-mke')!,
    departureTimeISO: '2026-12-23T20:59:00-05:00',
  };
  const trackCoords = buildFlightTrackCoords(dl5780);

  // Throgs Neck Bridge (~2 mi left on initial LGA climb-out at ~2,800 ft) must be LEFT, not BOTH!
  const throgsPass = classifySideOverPass(trackCoords, 40.8001, -73.7933, 2800);
  assert.equal(throgsPass.side, 'LEFT');

  // Waukesha (43.0117, -88.2315) is 15 mi WEST (past MKE Runway 25L touchdown) -> must be excluded as post-touchdown!
  const pastTouchdownPass = classifySideOverPass(trackCoords, 43.0117, -88.2315, 900);
  assert.equal(pastTouchdownPass.inCone, false, 'Post-touchdown city past landing runway is excluded');

  // 3. Reprojecting POIs onto DL 5780 southern corridor prunes off-corridor Niagara Falls while keeping real Left 7A sights!
  const fakeNiagara: ScenicPOI = {
    id: 'fake-niagara',
    name: 'Illuminated Niagara Falls',
    category: 'Waterway',
    side: 'RIGHT',
    lat: 43.0828,
    lon: -79.0742,
    progressPct: 45,
    etaMinutes: 55,
    visibilityWindowMin: 5,
    distanceNm: 8,
    litAtNight: true,
    summary: 'Niagara Falls.',
    photographyTip: 'Look down.',
  };
  const validated = reprojectAndValidatePoisOnTrack(dl5780, trackCoords, [
    ...dl5780.pois,
    fakeNiagara,
  ]);
  assert.ok(!validated.some((p) => p.id === 'fake-niagara'), 'Off-corridor Niagara Falls pruned');
  assert.ok(validated.some((p) => p.name.includes('Throgs Neck') && p.side === 'LEFT'));
  assert.ok(validated.some((p) => p.name.includes('Whitstone') && p.side === 'LEFT'));
  assert.ok(validated.some((p) => p.name.includes('Fort Wayne') && p.side === 'LEFT'));
  assert.ok(validated.some((p) => p.name.includes('South Milwaukee') && p.side === 'LEFT'));

  // 4. Expanded static geodata verification
  const lmkPath = path.resolve(process.cwd(), 'public/data/global-landmarks.json');
  const citPath = path.resolve(process.cwd(), 'public/data/cities-grid.json');
  const lmkData = JSON.parse(fs.readFileSync(lmkPath, 'utf8')) as { count: number };
  const citData = JSON.parse(fs.readFileSync(citPath, 'utf8')) as { count: number };
  assert.ok(lmkData.count >= 2500, `Expected >= 2500 global landmarks, got ${lmkData.count}`);
  assert.ok(citData.count >= 10000, `Expected >= 10000 cities, got ${citData.count}`);
});

test('Phase 5 & 6: Night flights never emit Sun on that side, and all 6 flight lifecycle states resolve cleanly', () => {
  const dl5780Night = {
    ...PRESET_FLIGHTS.find((f) => f.id === 'dl-5780-lga-mke')!,
    isRoutePreview: false,
    departureTimeISO: '2026-12-23T20:59:00-05:00',
  };

  // Night sun check
  const chart = buildWhenToLookChartData(dl5780Night, 48);
  const anySunSide = chart.samples.some((s) => s.sunSide !== null);
  assert.equal(anySunSide, false, 'Night flight DL 5780 must have zero sunSide segments');

  // 1. Preview state
  const stPreview = computeFlightLifecycleState({
    flight: { ...dl5780Night, isRoutePreview: true },
    flightProgressPct: 0,
  });
  assert.equal(stPreview.phase, 'preview');

  // 2. Not started countdown
  const depUtc = Date.parse('2026-12-23T20:59:00-05:00');
  const stFuture = computeFlightLifecycleState({
    flight: dl5780Night,
    flightProgressPct: 0,
    nowMs: depUtc - 3 * 3600_000,
  });
  assert.equal(stFuture.phase, 'not_started');

  // 3. Starting / Taxiing
  const liveTaxi = {
    ...createInitialLiveTrackState(dl5780Night),
    syncKind: 'adsb-live' as const,
    phase: 'TAXI' as const,
    progressPct: 1,
  };
  const stTaxi = computeFlightLifecycleState({
    flight: dl5780Night,
    liveTrack: liveTaxi,
    flightProgressPct: 1,
    nowMs: depUtc + 5 * 60_000,
  });
  assert.equal(stTaxi.phase, 'starting');

  // 4. Live airborne + scrubbed away detection
  const liveAir = {
    ...liveTaxi,
    phase: 'CRUISE' as const,
    progressPct: 48,
    providerName: 'adsb.lol',
  };
  const stLiveScrubbed = computeFlightLifecycleState({
    flight: dl5780Night,
    liveTrack: liveAir,
    flightProgressPct: 76,
    nowMs: depUtc + 62 * 60_000,
  });
  assert.equal(stLiveScrubbed.phase, 'in_flight');
  assert.equal(stLiveScrubbed.isScrubbedAwayFromLive, true);

  // 5. Offline mid-flight schedule estimate (never stuck at 0%!)
  const stOffline = computeFlightLifecycleState({
    flight: dl5780Night,
    flightProgressPct: 40,
    isOffline: true,
    nowMs: depUtc + 55 * 60_000,
  });
  assert.equal(stOffline.phase, 'offline_in_flight');
  assert.ok((stOffline.estimatedClockProgressPct ?? 0) > 30);

  // 6. Flight ended / Replay ready
  const stEnded = computeFlightLifecycleState({
    flight: dl5780Night,
    flightProgressPct: 100,
    nowMs: depUtc + 5 * 3600_000,
  });
  assert.equal(stEnded.phase, 'ended');
  assert.equal(stEnded.isReplayReady, true);
});

test('End-to-end audit: regional callsign parsing, route builder aircraft retention, and scoreFlightUnified across DL 5780, Hawaii, and LAX->HNL', async () => {
  const { parseFlightCode } = await import('../src/data/airlines');
  const { buildRouteGuideFlight } = await import('../src/utils/routePlanner');
  const { scoreFlightUnified } = await import('../src/utils/liveRouteIntelligence');

  // 1. Regional 3-letter ICAO callsign (1-tap live map click on RPA5780) resolves directly
  const parsedRpa = parseFlightCode('RPA5780');
  assert.ok(parsedRpa, 'RPA5780 parses cleanly');
  assert.equal(parsedRpa.icao, 'RPA');
  assert.equal(parsedRpa.number, '5780');

  // 2. Exact flight-# route build preserves Embraer E175 (E75L) from DL 5780 preset
  const builtDl5780 = buildRouteGuideFlight({
    originQuery: 'LGA',
    destinationQuery: 'MKE',
    flightNumber: 'DL 5780',
    departureDate: '2026-12-23',
    departureTime: '20:59',
    isRoutePreview: false,
  });
  assert.equal(builtDl5780.aircraftCode, 'E75L');
  assert.ok(builtDl5780.aircraftType.includes('175'));

  // 3. End-to-end scoreFlightUnified against local static geodata (no network needed)
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.startsWith('/data/') || u.startsWith('data/')) {
        const rel = u.replace(/^\//, '').split('?')[0];
        const p = path.resolve(process.cwd(), 'public', rel);
        if (fs.existsSync(p)) {
          return new Response(fs.readFileSync(p, 'utf8'), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }
      return new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const dl5780 = {
      ...PRESET_FLIGHTS.find((f) => f.id === 'dl-5780-lga-mke')!,
      isRoutePreview: false,
      departureTimeISO: '2026-12-23T20:59:00-05:00',
    };
    const scoredDl = await scoreFlightUnified(dl5780, false, null, true);
    assert.ok(
      scoredDl.aiOverview.leftSideSummary.includes('Bronx–Whitstone Bridge'),
      `Expected Bronx–Whitstone Bridge in Left summary, got: ${scoredDl.aiOverview.leftSideSummary}`
    );
    assert.ok(
      !scoredDl.aiOverview.leftSideSummary.includes(' Bronx '),
      'En-dash compound name Bronx–Whitstone Bridge is never truncated to bare Bronx'
    );
    assert.ok(scoredDl.pois.some((p) => p.name.includes('Bronx–Whitstone') && p.side === 'LEFT'));
    assert.ok(scoredDl.pois.some((p) => p.name.includes('Throgs Neck') && p.side === 'LEFT'));
    assert.ok(scoredDl.pois.some((p) => p.name.includes('Fort Wayne') && p.side === 'LEFT'));
    assert.ok(scoredDl.pois.some((p) => p.name.includes('South Milwaukee') && p.side === 'LEFT'));

    // LAX -> HNL oceanic check: zero unincorporated town noise ("Altadena"), no "Open Ocean Crossing mid-flight" summary phrasing
    const laxHnl = buildRouteGuideFlight({
      originQuery: 'LAX',
      destinationQuery: 'HNL',
      flightNumber: 'DL 445',
      departureDate: '2026-12-23',
      departureTime: '09:15',
      isRoutePreview: false,
    });
    const scoredLaxHnl = await scoreFlightUnified(laxHnl, false, null, true);
    assert.ok(!scoredLaxHnl.pois.some((p) => p.name === 'Altadena'));
    assert.ok(scoredLaxHnl.pois.some((p) => p.id.startsWith('ocean-crossing-')));
    assert.ok(!scoredLaxHnl.aiOverview.leftSideSummary.includes('Open Ocean Crossing'));

    // AS 1067 (KOA -> HNL): zero behind-origin Kealakekua Bay ghost, includes South Molokaʻi & Makapuʻu
    const as1067 = buildRouteGuideFlight({
      flightNumber: 'AS 1067',
      originQuery: 'KOA',
      destinationQuery: 'HNL',
      departureDate: '2026-12-27',
      departureTime: '11:20',
      isRoutePreview: false,
    });
    const scoredAs = await scoreFlightUnified(as1067, false, null, true);
    assert.ok(!scoredAs.pois.some((p) => p.name.includes('Kealakekua')), 'Behind-origin Kealakekua Bay pruned');
    assert.ok(scoredAs.pois.some((p) => p.name.includes('South Molokaʻi')));
    assert.ok(scoredAs.pois.some((p) => p.name.includes('Makapuʻu')));

    // AKL -> ZQN: Lake Wakatipu & The Remarkables restored on arrival!
    const aklZqn = buildRouteGuideFlight({
      originQuery: 'AKL',
      destinationQuery: 'ZQN',
      departureDate: '2026-12-27',
      departureTime: '10:30',
    });
    const scoredAkl = await scoreFlightUnified(aklZqn, false, null, true);
    assert.ok(
      scoredAkl.pois.some((p) => p.name.includes('Wakatipu') || p.name.includes('Remarkables')),
      'Queenstown arrival landmark Lake Wakatipu & The Remarkables preserved'
    );

    // DL 650 (HNL -> JFK, A333 2-4-2): 30C is Middle Left (Aisle) & 30E is Middle Right
    const dl650C = buildRouteGuideFlight({
      flightNumber: 'DL 650',
      originQuery: 'HNL',
      destinationQuery: 'JFK',
      seatCode: '30C',
    });
    assert.equal(dl650C.seat?.seatPositionLabel, 'Middle Left (Aisle)');
    const dl650E = buildRouteGuideFlight({
      flightNumber: 'DL 650',
      originQuery: 'HNL',
      destinationQuery: 'JFK',
      seatCode: '30E',
    });
    assert.equal(dl650E.seat?.seatPositionLabel, 'Middle Right');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
