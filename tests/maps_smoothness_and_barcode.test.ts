import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildRouteGuideFlight } from '../src/utils/routePlanner';
import {
  buildFlightTrackCoords,
  computeBearingDeg,
  getPlanePosition,
  unwrapTrackLongitudes,
} from '../src/utils/flightTrack';
import {
  buildOfflineFallbackWeather,
  summarizeFlightWeather,
} from '../src/utils/visibility';
import {
  computePlaybackPctPerSec,
  flightPlaybackStore,
  smoothstep,
} from '../src/utils/flightPlaybackStore';
import { decodeBoardingPassWithDetector } from '../src/utils/flightImport';

const TRANSPACIFIC_PAIRS: Array<[string, string]> = [
  ['LAX', 'SYD'],
  ['SYD', 'LAX'],
  ['SFO', 'NRT'],
  ['NRT', 'SFO'],
  ['AKL', 'HNL'],
  ['HNL', 'AKL'],
];

test('Prompt 7: Pacific date-line routes (LAX↔SYD, SFO↔NRT, AKL↔HNL) unwrap cleanly without jumps and keep weather in the Pacific', () => {
  for (const [orig, dest] of TRANSPACIFIC_PAIRS) {
    const flight = buildRouteGuideFlight({
      originQuery: orig,
      destinationQuery: dest,
      departureDate: '2027-03-15',
      departureTime: '14:00',
    });
    const coords = buildFlightTrackCoords(flight);
    assert.ok(
      coords.length >= 240,
      `${orig}->${dest} long-haul track should have >=240 dense samples, got ${coords.length}`
    );

    const unwrapped = unwrapTrackLongitudes(coords);
    assert.equal(unwrapped.length, coords.length);
    for (let i = 1; i < unwrapped.length; i++) {
      const dLon = Math.abs(unwrapped[i][0] - unwrapped[i - 1][0]);
      const dLat = Math.abs(unwrapped[i][1] - unwrapped[i - 1][1]);
      assert.ok(
        dLon < 10 && dLat < 10,
        `${orig}->${dest} unwrapped segment ${i} jumped by (${dLon.toFixed(2)}, ${dLat.toFixed(2)})`
      );
    }

    // Verify heading continuity from 0% to 100% (no backward flip at 100%, no wild spike across ±180°)
    let prevBearing: number | null = null;
    for (let pct = 5; pct <= 100; pct += 5) {
      const sample = getPlanePosition(coords, pct);
      const b = computeBearingDeg(sample.pos, sample.nextPos);
      assert.ok(Number.isFinite(b), `${orig}->${dest} bearing at ${pct}% must be finite`);
      if (prevBearing !== null) {
        const diff = Math.abs(((b - prevBearing + 540) % 360) - 180);
        assert.ok(
          diff < 35,
          `${orig}->${dest} bearing jumped ${diff.toFixed(1)}° between ${pct - 5}% and ${pct}%`
        );
      }
      prevBearing = b;
    }

    // Verify fallback weather reports "No forecast" honestly instead of pretending "Clear skies"
    const fallbackWeather = buildOfflineFallbackWeather(flight);
    const summary = summarizeFlightWeather(flight, fallbackWeather, 50);
    assert.ok(
      summary.summary.toLowerCase().includes('no forecast'),
      `Expected honest "No forecast" fallback summary, got "${summary.summary}"`
    );
  }
});

test('Prompt 7.5: adaptive track sampling and watchable smooth playback pacing', () => {
  const shortHop = buildRouteGuideFlight({
    originQuery: 'KOA',
    destinationQuery: 'HNL',
    departureDate: '2027-05-01',
    departureTime: '11:00',
  });
  const longHaul = buildRouteGuideFlight({
    originQuery: 'JFK',
    destinationQuery: 'SEA',
    departureDate: '2027-05-01',
    departureTime: '11:00',
  });
  const shortCoords = buildFlightTrackCoords(shortHop);
  const longCoords = buildFlightTrackCoords(longHaul);
  assert.ok(shortCoords.length >= 160);
  assert.ok(longCoords.length >= 240);

  // Smoothstep properties
  assert.equal(smoothstep(0, 10, -5), 0);
  assert.equal(smoothstep(0, 10, 5), 0.5);
  assert.equal(smoothstep(0, 10, 15), 1);

  // Calm, watchable 1x speed: transcon completes in ~100-115s (~0.85-1.15%/sec in cruise, slowing gently near POIs)
  const cruiseSpeed = computePlaybackPctPerSec({
    distanceMiles: 2400,
    durationMinutes: 330,
    progressPct: 50,
    nearPoiDistancePct: 20,
    speedMultiplier: 1,
  });
  assert.ok(cruiseSpeed >= 0.75 && cruiseSpeed <= 1.8, `Expected calm watchable 1x cruise speed, got ${cruiseSpeed}`);

  // Slows smoothly near takeoff and near a POI
  const takeoffSpeed = computePlaybackPctPerSec({
    distanceMiles: 2400,
    durationMinutes: 330,
    progressPct: 1,
    nearPoiDistancePct: 20,
    speedMultiplier: 1,
  });
  const nearPoiSpeed = computePlaybackPctPerSec({
    distanceMiles: 2400,
    durationMinutes: 330,
    progressPct: 50,
    nearPoiDistancePct: 0.4,
    speedMultiplier: 1,
  });
  assert.ok(takeoffSpeed < cruiseSpeed, 'Takeoff should ease slower than cruise');
  assert.ok(nearPoiSpeed < cruiseSpeed, 'Near-POI glide should ease slower than open cruise');

  // 2x and 4x speed multipliers scale cleanly
  const speed2x = computePlaybackPctPerSec({
    distanceMiles: 2400,
    durationMinutes: 330,
    progressPct: 50,
    nearPoiDistancePct: 20,
    speedMultiplier: 2,
  });
  assert.ok(Math.abs(speed2x - cruiseSpeed * 2) < 1e-6);

  // Pub/sub store delivers updates cleanly
  const seen: number[] = [];
  const unsub = flightPlaybackStore.subscribe((evt) => {
    if (evt.flightId === 'test-flight') seen.push(evt.progressPct);
  });
  flightPlaybackStore.setFlightProgress('test-flight', 42.5, 'raf');
  unsub();
  assert.deepEqual(seen, [42.5]);
});

test('Prompt 10: self-hosted zxing_reader.wasm and barcode-detector ponyfill decode synthetic Aztec boarding pass', async (t) => {
  const wasmPath = path.resolve(process.cwd(), 'public/wasm/zxing_reader.wasm');
  const fixturePath = path.resolve(process.cwd(), 'tests/fixtures/sample_aztec_bcbp.png');
  assert.ok(fs.existsSync(wasmPath), 'Self-hosted public/wasm/zxing_reader.wasm must exist');
  assert.ok(fs.existsSync(fixturePath), 'Synthetic Aztec boarding pass fixture must exist');

  // Polyfill minimal DOMRectReadOnly for Node test runner (native in browsers/Safari)
  if (!(globalThis as Record<string, unknown>).DOMRectReadOnly) {
    (globalThis as Record<string, unknown>).DOMRectReadOnly = class DOMRectReadOnly {
      x: number;
      y: number;
      width: number;
      height: number;
      top: number;
      left: number;
      right: number;
      bottom: number;
      constructor(x = 0, y = 0, width = 0, height = 0) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
        this.top = y;
        this.left = x;
        this.right = x + width;
        this.bottom = y + height;
      }
      static fromRect(r?: { x?: number; y?: number; width?: number; height?: number }) {
        return new DOMRectReadOnly(r?.x, r?.y, r?.width, r?.height);
      }
    };
  }

  let ponyfill: {
    BarcodeDetector: new (opts?: { formats?: string[] }) => {
      detect: (src: Blob) => Promise<Array<{ rawValue?: string }>>;
    };
    prepareZXingModule: (opts?: Record<string, unknown>) => Promise<unknown>;
  } | null = null;

  try {
    ponyfill = (await import('barcode-detector/ponyfill')) as typeof ponyfill;
  } catch {
    t.skip('barcode-detector package not installed in local node_modules (verified via CI bun install)');
    return;
  }

  const nodeModulesWasmPath = path.resolve(
    process.cwd(),
    'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'
  );
  const activeWasmPath = fs.existsSync(nodeModulesWasmPath) ? nodeModulesWasmPath : wasmPath;
  const wasmBuf = fs.readFileSync(activeWasmPath);
  await ponyfill!.prepareZXingModule({
    overrides: {
      wasmBinary: wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength),
    },
    fireImmediately: true,
  });

  const detector = new ponyfill!.BarcodeDetector({ formats: ['aztec', 'pdf417', 'qr_code'] });
  const pngBuf = fs.readFileSync(fixturePath);
  const blob = new Blob([pngBuf], { type: 'image/png' });

  const decoded = await decodeBoardingPassWithDetector(
    blob,
    detector,
    new Date('2026-12-01T12:00:00Z')
  );
  assert.ok(decoded.flight, `Expected Aztec boarding pass to decode, got error: ${decoded.error}`);
  assert.equal(decoded.flight.flightNumber, 'AS 1067');
  assert.equal(decoded.flight.origin.iata, 'KOA');
  assert.equal(decoded.flight.destination.iata, 'HNL');
  assert.equal(decoded.flight.seatCode, '14F');
  assert.equal(decoded.flight.bookingCode, 'TEST01');
});
