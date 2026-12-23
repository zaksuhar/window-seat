import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePlaybackCameraZoom,
  computeRealisticTerrainExaggeration,
  computeSafeMaxLiftPx,
  computeTerrainPixelOffset,
} from '../src/utils/terrainMath';
import { buildWhenToLookChartData } from '../src/utils/whenToLookData';
import { buildCorridorWaypoints, type RouteCorridorData } from '../src/utils/corridorLoader';
import {
  computePlaybackPctPerSec,
  findTriggeredPoiOnStep,
} from '../src/utils/flightPlaybackStore';
import { tryBuildRouteGuideFlight } from '../src/utils/routePlanner';

test('3D terrain exaggeration stays realistic globally and tapers at Arctic latitudes', () => {
  const desktopMidLat = computeRealisticTerrainExaggeration(7.5, 38, true);
  const mobileMidLat = computeRealisticTerrainExaggeration(7.5, 38, false);
  const urbanClose = computeRealisticTerrainExaggeration(14.0, 37.8, true);
  const arcticGreenland = computeRealisticTerrainExaggeration(7.5, 76, false);

  assert.ok(desktopMidLat >= 1.2 && desktopMidLat <= 1.38, `expected ~1.35x desktop, got ${desktopMidLat}`);
  assert.ok(mobileMidLat >= 1.15 && mobileMidLat <= 1.3, `expected ~1.25x mobile, got ${mobileMidLat}`);
  assert.equal(urbanClose, 1.0, 'close urban/bridge zoom should stay 3D at true 1.0x relief');
  assert.ok(
    arcticGreenland < mobileMidLat * 0.65 && arcticGreenland >= 0.45,
    `expected Arctic latitude taper, got ${arcticGreenland} vs ${mobileMidLat}`
  );
});

test('terrain pixel offset and mobile safe lift prevent mountain bounce and off-screen plane', () => {
  const zeroOff = computeTerrainPixelOffset(0, 7.5, 45, 48, 1.25);
  const mountainOff = computeTerrainPixelOffset(3200, 8.0, 46, 50, 1.25);
  assert.equal(zeroOff, 0);
  assert.ok(mountainOff > 0 && mountainOff <= 260, `expected bounded mountain pixel offset, got ${mountainOff}`);

  const mobLift = computeSafeMaxLiftPx(50, 10, 620, true);
  const deskLift = computeSafeMaxLiftPx(55, 10, 900, false);
  assert.ok(mobLift > 20 && mobLift <= 68, `mobile lift must stay <= 68px, got ${mobLift}`);
  assert.ok(deskLift > mobLift && deskLift <= 112, `desktop lift bounded <= 112px, got ${deskLift}`);
});

test('playback camera zoom scales smoothly by route distance and terminal proximity', () => {
  const shortHopCruise = computePlaybackCameraZoom({
    distanceMiles: 220,
    progressPct: 50,
    isMobile: true,
    sideBlend: 0,
    poiFocusBlend: 0,
  });
  const longHaulCruise = computePlaybackCameraZoom({
    distanceMiles: 3800,
    progressPct: 50,
    isMobile: true,
    sideBlend: 0,
    poiFocusBlend: 0,
  });
  const longHaulLanding = computePlaybackCameraZoom({
    distanceMiles: 3800,
    progressPct: 96,
    isMobile: true,
    sideBlend: 0,
    poiFocusBlend: 0,
  });
  const longHaulPoiClose = computePlaybackCameraZoom({
    distanceMiles: 3800,
    progressPct: 50,
    isMobile: true,
    sideBlend: 0.8,
    poiFocusBlend: 1,
  });

  assert.ok(longHaulCruise < shortHopCruise - 0.8, 'long-haul cruise should pull back to prevent tile thrashing');
  assert.ok(longHaulLanding > longHaulCruise + 1.0, 'final approach should zoom closer into destination');
  assert.ok(longHaulPoiClose > longHaulCruise + 1.8, 'passing a POI should zoom in markedly before pulling back out');
});

test('When to Look chart builds left/right curves, lighting bands, sun side, and screen-reader text', () => {
  const built = tryBuildRouteGuideFlight({
    originQuery: 'JFK',
    destinationQuery: 'SEA',
    departureDate: '2026-07-15',
    departureTime: '16:00',
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;

  const data = buildWhenToLookChartData(built.flight, 48);
  assert.equal(data.samples.length, 48);
  for (const s of data.samples) {
    assert.ok(s.leftStrength >= 0 && s.leftStrength <= 1);
    assert.ok(s.rightStrength >= 0 && s.rightStrength <= 1);
    assert.ok(['day', 'twilight', 'night'].includes(s.lighting));
  }
  assert.ok(data.bestMomentTitle.length > 5);
  assert.ok(data.ariaDescription.includes('JFK') && data.ariaDescription.includes('SEA'));
});

test('buildCorridorWaypoints upgrades flights with observed adsb.lol centerline when >= 5 flights exist', () => {
  const built = tryBuildRouteGuideFlight({ originQuery: 'JFK', destinationQuery: 'SEA' });
  assert.equal(built.ok, true);
  if (!built.ok) return;

  const limited: RouteCorridorData = {
    origin: 'JFK',
    destination: 'SEA',
    sampleCount: 3,
    coverage: 'limited',
    centerline: [
      [-73.78, 40.64],
      [-85, 43],
      [-95, 45],
      [-105, 46],
      [-115, 47],
      [-122.31, 47.45],
    ],
    halfWidthNm: [4, 12, 14, 14, 10, 4],
    source: 'adsb.lol',
  };
  assert.equal(buildCorridorWaypoints(built.flight, limited), null);

  const typical: RouteCorridorData = { ...limited, sampleCount: 18, coverage: 'typical' };
  const wps = buildCorridorWaypoints({ ...built.flight, waypoints: undefined }, typical);
  assert.ok(wps && wps.length === 6);
  assert.equal(wps![0].lat, built.flight.origin.lat);
  assert.equal(wps![wps!.length - 1].lon, built.flight.destination.lon);
});

test('global POI callouts reliably trigger takeoff landmarks (e.g. Midtown off LGA) and calm 1x JFK->LAX pace', () => {
  const jfkLaxCruise = computePlaybackPctPerSec({
    distanceMiles: 2475,
    durationMinutes: 340,
    progressPct: 45,
    nearPoiDistancePct: null,
    speedMultiplier: 1,
  });
  const jfkLaxNearPoi = computePlaybackPctPerSec({
    distanceMiles: 2475,
    durationMinutes: 340,
    progressPct: 45,
    nearPoiDistancePct: 0.4,
    speedMultiplier: 1,
  });
  assert.ok(jfkLaxCruise < 1.15 && jfkLaxCruise > 0.75, `expected calm JFK->LAX 1x pace, got ${jfkLaxCruise}`);
  assert.ok(jfkLaxNearPoi < jfkLaxCruise * 0.55, `expected noticeable POI slow-down, got ${jfkLaxNearPoi}`);

  const triggered = new Set<string>();
  const hit = findTriggeredPoiOnStep({
    pois: [
      { id: 'midtown', progressPct: 0.9, side: 'LEFT', category: 'Skyline' },
      { id: 'lake-michigan', progressPct: 92.0, side: 'RIGHT', category: 'Coastline' },
    ],
    flightId: 'lga-mke',
    durationMinutes: 135,
    prevPct: 0,
    curPct: 0.65,
    leadMinutes: 5,
    isPreviewPlayback: true,
    triggeredKeys: triggered,
  });
  assert.ok(hit && hit.poi.id === 'midtown', 'expected Midtown Manhattan takeoff callout to fire');

  triggered.add('lga-mke:midtown');
  const midHit = findTriggeredPoiOnStep({
    pois: [
      { id: 'midtown', progressPct: 0.9, side: 'LEFT', category: 'Skyline' },
      { id: 'lake-michigan', progressPct: 92.0, side: 'RIGHT', category: 'Coastline' },
    ],
    flightId: 'lga-mke',
    durationMinutes: 135,
    prevPct: 87.5,
    curPct: 91.5,
    leadMinutes: 5,
    isPreviewPlayback: true,
    triggeredKeys: triggered,
  });
  assert.ok(midHit && midHit.poi.id === 'lake-michigan', 'expected fast-step interval crossing to fire Lake Michigan');
});
