import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCallsignCandidates, parseFlightCode } from '../src/data/airlines';
import {
  clearFlightResolverCaches,
  resolveFlightNumber,
  splitMultiStopLegs,
  suggestDateForUsualTime,
} from '../src/utils/flightNumberResolver';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Prompt 3: shared airline table maps ticket codes and expands US regional partner callsigns', () => {
  const parsedAs = parseFlightCode('AS 1067');
  assert.ok(parsedAs);
  assert.equal(parsedAs.iata, 'AS');
  assert.equal(parsedAs.icao, 'ASA');
  assert.equal(parsedAs.number, '1067');
  assert.equal(parsedAs.primaryCallsign, 'ASA1067');

  const parsedB6 = parseFlightCode('B6 23');
  assert.ok(parsedB6);
  assert.equal(parsedB6.iata, 'B6');
  assert.equal(parsedB6.icao, 'JBU');
  assert.equal(parsedB6.primaryCallsign, 'JBU23');

  const dlRegional = buildCallsignCandidates('DL 5780');
  assert.ok(dlRegional.includes('DAL5780'));
  assert.ok(dlRegional.includes('EDV5780'));
  assert.ok(dlRegional.includes('RPA5780'));
  assert.ok(dlRegional.includes('SKW5780'));
});

test('Prompt 3: VRS multi-stop strings split cleanly into separate consecutive legs', () => {
  assert.deepEqual(splitMultiStopLegs('KSEA-KDEN-KORD'), [
    { from: 'KSEA', to: 'KDEN' },
    { from: 'KDEN', to: 'KORD' },
  ]);
  assert.deepEqual(splitMultiStopLegs(['KOA', 'HNL', 'SEA']), [
    { from: 'KOA', to: 'HNL' },
    { from: 'HNL', to: 'SEA' },
  ]);
});

test('Prompt 3: 4-source resolver merges adsb.lol history, VRS, US DOT usual times, and adsbdb tie-breaker', async () => {
  clearFlightResolverCaches();

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('flight-routes/adsblol/ASA.json')) {
      return jsonResponse({
        airline: 'ASA',
        updatedAt: '2026-12-22T06:00:00Z',
        routes: {
          '1067': [{ from: 'KOA', to: 'HNL', seen: 18, lastSeen: '2026-12-22', callsign: 'ASA1067' }],
        },
      });
    }
    if (url.includes('vrs-standing-data.adsb.lol/routes/AS/ASA1067.json')) {
      return jsonResponse({ callsign: 'ASA1067', _airport_codes_iata: 'KOA-HNL-SEA' });
    }
    if (url.includes('flight-routes/dot/AS.json')) {
      return jsonResponse({
        airline: 'AS',
        month: '2026-10',
        routes: {
          '1067': [
            {
              from: 'KOA',
              to: 'HNL',
              usualDepLocal: '11:20',
              usualArrLocal: '12:08',
              onTimePct: 89,
              flights: 30,
            },
          ],
        },
      });
    }
    if (url.includes('api.adsbdb.com/v0/callsign/ASA1067')) {
      return jsonResponse({
        response: {
          flightroute: {
            origin: { iata_code: 'KOA' },
            destination: { iata_code: 'HNL' },
          },
        },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  const result = await resolveFlightNumber('AS 1067', { fetchImpl: mockFetch });
  assert.equal(result.status, 'found');
  assert.ok(result.candidates.length >= 2, 'Should surface both KOA->HNL and split multi-stop HNL->SEA leg');

  const top = result.candidates[0];
  assert.equal(top.origin.iata, 'KOA');
  assert.equal(top.destination.iata, 'HNL');
  assert.equal(top.confidenceLabel, 'Flew Dec 22');
  assert.equal(top.usualDepartureLocal, '11:20');
  assert.equal(top.onTimePct, 89);
  assert.ok(top.sources.includes('adsb.lol'));
  assert.ok(top.sources.includes('vrs'));
  assert.ok(top.sources.includes('us-dot'));

  const secondLeg = result.candidates.find((c) => c.origin.iata === 'HNL' && c.destination.iata === 'SEA');
  assert.ok(secondLeg, 'Multi-stop VRS route must be split into separate HNL->SEA leg');
});

test('Prompt 3: US regional partner flown route is trusted ONLY when US DOT lists the same route', async () => {
  clearFlightResolverCaches();

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('flight-routes/adsblol/EDV.json')) {
      return jsonResponse({
        airline: 'EDV',
        updatedAt: '2026-12-22T06:00:00Z',
        routes: {
          '5780': [
            { from: 'LGA', to: 'MKE', seen: 14, lastSeen: '2026-12-22', callsign: 'EDV5780' },
            { from: 'ATL', to: 'BOS', seen: 20, lastSeen: '2026-12-22', callsign: 'EDV5780' },
          ],
        },
      });
    }
    if (url.includes('flight-routes/dot/DL.json')) {
      return jsonResponse({
        airline: 'DL',
        month: '2026-10',
        routes: {
          '5780': [
            { from: 'LGA', to: 'MKE', usualDepLocal: '20:55', usualArrLocal: '22:18', onTimePct: 84 },
          ],
        },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  const result = await resolveFlightNumber('DL 5780', { fetchImpl: mockFetch });
  assert.equal(result.status, 'found');
  assert.equal(result.candidates.length, 1, 'Unverified regional partner route ATL->BOS must be filtered out');
  assert.equal(result.candidates[0].origin.iata, 'LGA');
  assert.equal(result.candidates[0].destination.iata, 'MKE');
  assert.equal(result.candidates[0].confidenceLabel, 'Flew Dec 22');
  assert.equal(result.candidates[0].usualDepartureLocal, '20:55');
});

test('Prompt 3: distinct offline, not-found, and source-error responses each include a clear next step', async () => {
  clearFlightResolverCaches();

  const offlineRes = await resolveFlightNumber('AS 1067', { isOffline: true });
  assert.equal(offlineRes.status, 'offline');
  assert.ok(offlineRes.message.length > 5);
  assert.ok(offlineRes.nextStep.length > 5);

  const notFoundFetch: typeof fetch = async () => new Response('Not Found', { status: 404 });
  const notFoundRes = await resolveFlightNumber('AS 9876', { fetchImpl: notFoundFetch });
  assert.equal(notFoundRes.status, 'not-found');
  assert.ok(notFoundRes.nextStep.toLowerCase().includes('airport'));

  clearFlightResolverCaches();
  const errorFetch: typeof fetch = async () => {
    throw new Error('network down');
  };
  const errRes = await resolveFlightNumber('UA 4321', { fetchImpl: errorFetch });
  assert.equal(errRes.status, 'source-error');
  assert.ok(errRes.sourcesFailed.length > 0);
  assert.ok(errRes.nextStep.length > 5);
});

test('Prompt 8: suggestDateForUsualTime picks tomorrow once today’s departure has already passed', () => {
  // 2026-12-22 18:00 UTC = 13:00 America/New_York
  const now = new Date('2026-12-22T18:00:00Z');
  // 09:00 local has already passed -> tomorrow (2026-12-23)
  assert.equal(suggestDateForUsualTime('09:00', 'America/New_York', now), '2026-12-23');
  // 16:30 local is still upcoming -> today (2026-12-22)
  assert.equal(suggestDateForUsualTime('16:30', 'America/New_York', now), '2026-12-22');
});
