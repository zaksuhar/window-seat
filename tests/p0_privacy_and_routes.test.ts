import test from 'node:test';
import assert from 'node:assert/strict';

import { AIRPORTS } from '../src/data/airports';
import { PRESET_FLIGHTS } from '../src/data/presetFlights';
import {
  buildRouteGuideFlight,
  RouteLookupError,
  tryBuildRouteGuideFlight,
} from '../src/utils/routePlanner';
import { iataToIcao } from '../src/utils/liveTelemetry';
import {
  getKnownAircraftWindowLetters,
  hasKnownAircraft,
} from '../src/utils/flightDisplay';
import {
  getAdaptivePollIntervalMs,
  hasLiveDataProxyConfigured,
} from '../src/utils/liveTrackEngine';

test('Prompt 2: presetFlights and CORE_AIRPORTS contain no booking codes or fabricated gate/terminal/delay fields', () => {
  for (const flight of PRESET_FLIGHTS) {
    assert.equal(flight.bookingCode, undefined, `${flight.id} must not expose bookingCode`);
    assert.equal(flight.delayIndex, undefined, `${flight.id} must not expose fabricated delayIndex`);
    assert.equal(flight.registration, undefined, `${flight.id} must not expose hardcoded registration`);
    assert.equal(flight.seat, null, `${flight.id} must not expose a hardcoded personal seat`);
    assert.equal(flight.origin.terminal, undefined, `${flight.id} origin terminal should not be invented`);
    assert.equal(flight.origin.gate, undefined, `${flight.id} origin gate should not be invented`);
    assert.equal(flight.origin.baggageClaim, undefined, `${flight.id} origin baggageClaim should not be invented`);
    assert.equal(flight.destination.terminal, undefined, `${flight.id} dest terminal should not be invented`);
    assert.equal(flight.destination.gate, undefined, `${flight.id} dest gate should not be invented`);
    assert.equal(flight.destination.baggageClaim, undefined, `${flight.id} dest baggageClaim should not be invented`);
  }

  for (const airport of AIRPORTS) {
    assert.equal(airport.terminal, undefined, `${airport.iata} terminal should not be invented`);
    assert.equal(airport.gate, undefined, `${airport.iata} gate should not be invented`);
    assert.equal(airport.baggageClaim, undefined, `${airport.iata} baggageClaim should not be invented`);
  }
});

test('Prompt 2: buildRouteGuideFlight always honors user date, time, seat, flight number, and booking code on preset routes', () => {
  const flight = buildRouteGuideFlight({
    flightNumber: 'AS 9999',
    originQuery: 'KOA',
    destinationQuery: 'HNL',
    departureDate: '2027-07-04',
    departureTime: '06:45',
    seatCode: '9A',
    bookingCode: 'USER99',
  });

  assert.equal(flight.origin.iata, 'KOA');
  assert.equal(flight.destination.iata, 'HNL');
  assert.equal(flight.flightNumber, 'AS 9999');
  assert.ok(
    flight.departureTimeISO.startsWith('2027-07-04T06:45'),
    `Expected user date/time 2027-07-04T06:45, got ${flight.departureTimeISO}`
  );
  assert.equal(flight.seat?.code, '9A');
  assert.equal(flight.seat?.side, 'LEFT');
  assert.equal(flight.bookingCode, 'USER99');

  // Without user seat or booking code, sample routes must NOT fall back to any preset personal values
  const plainPreview = buildRouteGuideFlight({
    originQuery: 'KOA',
    destinationQuery: 'HNL',
    departureDate: '2027-08-15',
    departureTime: '15:10',
  });
  assert.equal(plainPreview.seat, null);
  assert.equal(plainPreview.bookingCode, undefined);
  assert.ok(plainPreview.departureTimeISO.startsWith('2027-08-15T15:10'));
});

test('Prompt 3: buildRouteGuideFlight rejects unknown and identical airports instead of falling back to defaults', () => {
  assert.throws(
    () => buildRouteGuideFlight({ originQuery: 'ZZZ', destinationQuery: 'SEA' }),
    (err: unknown) => err instanceof RouteLookupError && err.code === 'UNKNOWN_ORIGIN'
  );

  assert.throws(
    () => buildRouteGuideFlight({ originQuery: 'JFK', destinationQuery: 'QXQ' }),
    (err: unknown) => err instanceof RouteLookupError && err.code === 'UNKNOWN_DESTINATION'
  );

  assert.throws(
    () => buildRouteGuideFlight({ originQuery: 'SEA', destinationQuery: 'SEA' }),
    (err: unknown) => err instanceof RouteLookupError && err.code === 'IDENTICAL_AIRPORTS'
  );

  const safeResult = tryBuildRouteGuideFlight({ originQuery: 'NOPE', destinationQuery: 'LAX' });
  assert.equal(safeResult.ok, false);
  if (!safeResult.ok) {
    assert.equal(safeResult.code, 'UNKNOWN_ORIGIN');
    assert.ok(safeResult.error.length > 5);
  }
});

test('Prompt 6: iataToIcao maps Hawaii and Alaska airports to P-prefixed ICAO codes and guards live polling', () => {
  assert.equal(iataToIcao('HNL'), 'PHNL');
  assert.equal(iataToIcao('KOA'), 'PHKO');
  assert.equal(iataToIcao('ITO'), 'PHTO');
  assert.equal(iataToIcao('OGG'), 'PHOG');
  assert.equal(iataToIcao('LIH'), 'PHLI');
  assert.equal(iataToIcao('ANC'), 'PANC');
  assert.equal(iataToIcao('JFK'), 'KJFK');

  // Without VITE_DATA_PROXY_URL configured, live proxy must report false
  assert.equal(hasLiveDataProxyConfigured(), false);

  // Adaptive polling intervals: 30-60s taxi, 60-120s cruise, 0 (stop) after landing
  const taxiMs = getAdaptivePollIntervalMs('TAXI', 0);
  assert.ok(taxiMs >= 30_000 && taxiMs <= 60_000, `Expected 30-60s taxi poll, got ${taxiMs}`);
  const cruiseMs = getAdaptivePollIntervalMs('CRUISE', 0);
  assert.ok(cruiseMs >= 60_000 && cruiseMs <= 120_000, `Expected 60-120s cruise poll, got ${cruiseMs}`);
  assert.equal(getAdaptivePollIntervalMs('LANDED', 0), 0);
});

test('Prompt 8 & 15: unknown aircraft never invents window seat letters', () => {
  const unknownFlight = buildRouteGuideFlight({
    originQuery: 'JFK',
    destinationQuery: 'SEA',
    departureDate: '2027-06-15',
    departureTime: '09:00',
  });
  assert.equal(hasKnownAircraft(unknownFlight), false);
  assert.equal(getKnownAircraftWindowLetters(unknownFlight), null);

  const narrowbody = { ...unknownFlight, aircraftType: 'Boeing 737-900ER', aircraftCode: 'B739' };
  assert.equal(hasKnownAircraft(narrowbody), true);
  assert.deepEqual(getKnownAircraftWindowLetters(narrowbody), { left: 'A', right: 'F' });

  const a330 = { ...unknownFlight, aircraftType: 'Airbus A330-300', aircraftCode: 'A333' };
  assert.equal(hasKnownAircraft(a330), true);
  assert.deepEqual(getKnownAircraftWindowLetters(a330), { left: 'A', right: 'J' });
});
