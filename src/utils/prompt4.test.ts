import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { AIRPORTS, findAirport, hydrateGlobalAirports } from '../data/airports';
import type { FlightRecord } from '../types/flight';
import {
  CLIMB_NM_PER_1000FT,
  DESCENT_NM_PER_1000FT,
  computeVerticalProfileBounds,
  estimateFlightAltitude,
} from './altitude';
import { parseIataBcbpString, parsePastedFlightText } from './flightImport';
import {
  getFlightDepartureMs,
  getFlightEndMs,
  getScheduledFlightProgressPct,
} from './flightSchedule';
import {
  formatLocalDateISO,
  parseFlightIsoTimestamp,
  resolveAirportTimezone,
  resolveYearlessDate,
  resolveYearlessJulianDay,
} from './flightTime';
import {
  buildFlightTrackCoords,
  classifySideOverPass,
  computeBearingDeg,
  getPlanePosition,
  shortestAngleDiff,
} from './flightTrack';
import {
  discoverLiveCorridorPois,
  meetsWikiPageviewThreshold,
  MIN_WIKI_PAGEVIEWS_14D,
  sumWikiPageviews,
} from './liveRouteIntelligence';
import {
  buildRouteGuideFlight,
  computeMaxVisibleDistanceMiles,
} from './routePlanner';
import { getCrossingTimestampMs } from './visibility';

describe('Prompt 4 fixes', () => {
  it('1. gives every airport a real IANA timezone using @photostructure/tz-lookup', () => {
    for (const apt of AIRPORTS) {
      assert.ok(
        apt.timezone && apt.timezone !== 'UTC' && apt.timezone.includes('/'),
        `Expected real IANA timezone for ${apt.iata}, got ${apt.timezone}`
      );
    }

    assert.equal(resolveAirportTimezone(40.6413, -73.7781), 'America/New_York');
    assert.equal(resolveAirportTimezone(35.5494, 139.7798), 'Asia/Tokyo');
    assert.equal(resolveAirportTimezone(19.0896, 72.8656), 'Asia/Kolkata');

    // Hydrated airports with missing or 'UTC' timezone get real IANA timezones
    hydrateGlobalAirports([
      {
        iata: 'BOM',
        icao: 'VABB',
        name: 'Chhatrapati Shivaji Maharaj International Airport',
        city: 'Mumbai',
        country: 'IN',
        lat: 19.0896,
        lon: 72.8656,
        timezone: 'UTC',
      },
    ]);
    const bom = findAirport('BOM');
    assert.ok(bom);
    assert.equal(bom.timezone, 'Asia/Kolkata');
  });

  it('2. uses one shared time parser with real IANA offsets instead of longitude estimates', () => {
    // Mumbai (72.87E) has +05:30 offset; longitude estimate (72.87/15 = +4.86h) would be off by ~38 min
    const mumbai = { lat: 19.0896, lon: 72.8656, timezone: 'Asia/Kolkata' };
    const msMumbai = parseFlightIsoTimestamp('2026-06-15T12:00:00', mumbai);
    assert.equal(msMumbai, Date.UTC(2026, 5, 15, 6, 30, 0));

    // New York winter EST (-05:00) vs summer EDT (-04:00)
    const jfk = findAirport('JFK')!;
    const winterMs = parseFlightIsoTimestamp('2026-01-15T10:00:00', jfk);
    const summerMs = parseFlightIsoTimestamp('2026-07-15T10:00:00', jfk);
    assert.equal(winterMs, Date.UTC(2026, 0, 15, 15, 0, 0));
    assert.equal(summerMs, Date.UTC(2026, 6, 15, 14, 0, 0));

    // Schedule and visibility share the exact same timestamp resolution
    const flight = buildRouteGuideFlight({
      originQuery: 'JFK',
      destinationQuery: 'SEA',
      departureDate: '2026-07-15',
      departureTime: '10:00',
    });
    const depFromSchedule = getFlightDepartureMs(flight);
    const depFromVisibility = getCrossingTimestampMs(flight, 0);
    assert.equal(depFromSchedule, summerMs);
    assert.equal(depFromVisibility, summerMs);
  });

  it('3. defaults to the user local calendar date, not the UTC date', () => {
    const localLateNight = new Date(2026, 11, 23, 23, 45, 0);
    assert.equal(formatLocalDateISO(localLateNight), '2026-12-23');

    const localEarlyMorning = new Date(2026, 0, 1, 0, 15, 0);
    assert.equal(formatLocalDateISO(localEarlyMorning), '2026-01-01');

    const preview = buildRouteGuideFlight({
      originQuery: 'JFK',
      destinationQuery: 'SEA',
    });
    assert.ok(preview.departureTimeISO.startsWith(formatLocalDateISO()));
  });

  it('4. rolls yearless dates > 180 days ago to next year, including boarding pass Julian days', () => {
    const dec23 = new Date(2026, 11, 23, 12, 0, 0);

    // Pasted text: Jan 15 is 342 days ago (> 180) -> next year (2027)
    const nextYearPaste = parsePastedFlightText('AS 1067 KOA to HNL Jan 15 11:20 AM', dec23);
    assert.equal(nextYearPaste?.departureDate, '2027-01-15');

    // Pasted text: Nov 10 is 43 days ago (<= 180) -> current year (2026)
    const sameYearPaste = parsePastedFlightText('AS 1067 KOA to HNL Nov 10 11:20 AM', dec23);
    assert.equal(sameYearPaste?.departureDate, '2026-11-10');

    // Exact boundary check: 181 days ago rolls over, 180 days ago stays
    assert.equal(resolveYearlessDate(6, 25, dec23), '2027-06-25'); // 181 days before Dec 23
    assert.equal(resolveYearlessDate(6, 26, dec23), '2026-06-26'); // 180 days before Dec 23

    // IATA BCBP boarding pass Julian day 015 (Jan 15) on Dec 23 -> 2027-01-15
    const bcbpNextYear = 'M1SUHAR/ZAK           ECPWLHQ KOAHNLAS 1067 015Y014F0042 100';
    const parsedBcbpNext = parseIataBcbpString(bcbpNextYear, dec23);
    assert.equal(parsedBcbpNext?.departureDate, '2027-01-15');

    // IATA BCBP boarding pass Julian day 355 (Dec 21) on Dec 23 -> 2026-12-21
    const bcbpSameYear = 'M1SUHAR/ZAK           ECPWLHQ KOAHNLAS 1067 355Y014F0042 100';
    const parsedBcbpSame = parseIataBcbpString(bcbpSameYear, dec23);
    assert.equal(parsedBcbpSame?.departureDate, '2026-12-21');

    assert.equal(resolveYearlessJulianDay(15, dec23), '2027-01-15');
  });

  it('5. calculates arrival time and formats it in destination local time as an estimate', () => {
    const flight = buildRouteGuideFlight({
      originQuery: 'JFK',
      destinationQuery: 'SEA',
      departureDate: '2026-12-23',
      departureTime: '10:30',
    });

    assert.notEqual(flight.arrivalTimeISO, flight.departureTimeISO);
    const depMs = parseFlightIsoTimestamp(flight.departureTimeISO, flight.origin)!;
    const arrMs = parseFlightIsoTimestamp(flight.arrivalTimeISO, flight.destination)!;
    assert.equal(arrMs - depMs, flight.durationMinutes * 60_000);

    // Arrival label must be a local-time estimate (e.g. "~1:02 PM"), not duration ("5h 32m")
    assert.match(flight.arrivalLocalLabel, /^~\d{1,2}:\d{2}\s+(AM|PM)(\s+[+-]\d+)?$/);
    // Departure 10:30 AM EST + ~5h30m = ~4:00 PM EST = ~1:00 PM PST in Seattle
    assert.ok(flight.arrivalLocalLabel.includes('PM'), `Expected PM in SEA local time, got ${flight.arrivalLocalLabel}`);

    // Red-eye crossing midnight shows +1 day indicator
    const redeye = buildRouteGuideFlight({
      originQuery: 'LAX',
      destinationQuery: 'JFK',
      departureDate: '2026-12-23',
      departureTime: '22:30',
    });
    assert.match(redeye.arrivalLocalLabel, /\+1$/);
  });

  it('6. computes in-flight progress from schedule instead of a fixed 56%', () => {
    const flight = buildRouteGuideFlight({
      flightNumber: 'DL 404',
      originQuery: 'JFK',
      destinationQuery: 'SEA',
      departureDate: '2026-12-23',
      departureTime: '10:00',
    });
    flight.status = 'In Flight';

    const depMs = getFlightDepartureMs(flight)!;
    const endMs = getFlightEndMs(flight)!;
    const span = endMs - depMs;

    assert.equal(getScheduledFlightProgressPct(flight, depMs - 60_000), 0);
    assert.equal(getScheduledFlightProgressPct(flight, depMs + span * 0.25), 25);
    assert.equal(getScheduledFlightProgressPct(flight, depMs + span * 0.72), 72);
    assert.equal(getScheduledFlightProgressPct(flight, endMs + 60_000), 100);
  });

  it('7. uses ~3.6 nm per 1,000 ft for climb and ~3.1 nm per 1,000 ft for descent', () => {
    const longFlight = {
      cruiseAltitudeFt: 35000,
      durationMinutes: 330,
      distanceMiles: 2420,
    };
    const bounds = computeVerticalProfileBounds(longFlight);
    const altGainK = (35000 - bounds.runwayFt) / 1000;

    assert.ok(
      Math.abs(bounds.climbNm / altGainK - CLIMB_NM_PER_1000FT) < 0.05,
      `Expected ~3.6 nm/1000ft climb, got ${bounds.climbNm / altGainK}`
    );
    assert.ok(
      Math.abs(bounds.descentNm / altGainK - DESCENT_NM_PER_1000FT) < 0.05,
      `Expected ~3.1 nm/1000ft descent, got ${bounds.descentNm / altGainK}`
    );

    assert.equal(estimateFlightAltitude(longFlight, bounds.climbEndPct * 0.5).phase, 'Climb');
    assert.equal(estimateFlightAltitude(longFlight, 50).phase, 'Cruise');
    assert.equal(
      estimateFlightAltitude(longFlight, (bounds.descentStartPct + 100) / 2).phase,
      'Descent'
    );
  });

  it('8. uses saved waypoints in buildFlightTrackCoords only when there are more than two', () => {
    const jfk = findAirport('JFK')!;
    const sea = findAirport('SEA')!;
    const twoWaypointFlight = {
      origin: jfk,
      destination: sea,
      waypoints: [
        { lat: jfk.lat, lon: jfk.lon, label: 'JFK' },
        { lat: sea.lat, lon: sea.lon, label: 'SEA' },
      ],
    } as FlightRecord;

    const noWaypointFlight = {
      origin: jfk,
      destination: sea,
      waypoints: [],
    } as FlightRecord;

    const alignedTrack = buildFlightTrackCoords(twoWaypointFlight);
    const noWpTrack = buildFlightTrackCoords(noWaypointFlight);
    // 2-endpoint waypoints must produce the exact same runway-aligned track as no waypoints
    assert.deepEqual(alignedTrack, noWpTrack);

    const rawGreatCircleHdg = computeBearingDeg([jfk.lon, jfk.lat], [sea.lon, sea.lat]);
    const initialHdg = computeBearingDeg(alignedTrack[0], alignedTrack[1]);
    // Runway 314 alignment pulls the initial climb-out heading closer to 314° than pure great-circle (~293°)
    assert.ok(
      Math.abs(shortestAngleDiff(initialHdg, 314)) <
        Math.abs(shortestAngleDiff(rawGreatCircleHdg, 314)),
      `Expected takeoff heading (${initialHdg.toFixed(1)}°) to pull toward JFK runway 314° vs raw GC (${rawGreatCircleHdg.toFixed(1)}°)`
    );

    // With > 2 saved waypoints, saved waypoints should be honored instead of runway alignment
    const customThreeWaypoints = {
      origin: jfk,
      destination: sea,
      waypoints: [
        { lat: jfk.lat, lon: jfk.lon, label: 'JFK' },
        { lat: 35.0, lon: -95.0, label: 'SOUTH_DETOUR' },
        { lat: sea.lat, lon: sea.lon, label: 'SEA' },
      ],
    } as FlightRecord;
    const customTrack = buildFlightTrackCoords(customThreeWaypoints);
    const midPt = getPlanePosition(customTrack, 50).pos;
    assert.ok(midPt[1] < 40, `Expected southern detour through saved waypoint, got mid lat ${midPt[1]}`);
  });

  it('9. extends the final heading at 100% in getPlanePosition instead of flipping backwards', () => {
    const flight = buildRouteGuideFlight({
      originQuery: 'JFK',
      destinationQuery: 'SEA',
      departureDate: '2026-12-23',
      departureTime: '10:30',
    });
    const coords = buildFlightTrackCoords(flight);
    const nearEnd = getPlanePosition(coords, 98.5);
    const atEnd = getPlanePosition(coords, 100);

    const hdgNearEnd = computeBearingDeg(nearEnd.pos, nearEnd.nextPos);
    const hdgAtEnd = computeBearingDeg(atEnd.pos, atEnd.nextPos);
    const delta = Math.abs(shortestAngleDiff(hdgNearEnd, hdgAtEnd));

    assert.ok(
      delta < 20,
      `Expected final heading at 100% (${hdgAtEnd.toFixed(1)}°) to continue approach (${hdgNearEnd.toFixed(1)}°), not flip backwards`
    );
  });

  it('10. decides left or right over the whole pass; Mount Rainier is LEFT for JFK->SEA and RIGHT for LAX->SEA', () => {
    const jfkToSea = buildRouteGuideFlight({
      originQuery: 'JFK',
      destinationQuery: 'SEA',
      departureDate: '2026-12-23',
      departureTime: '10:30',
    });
    const rainierJfk = jfkToSea.pois.find((p) => /rainier/i.test(p.name));
    assert.ok(rainierJfk, 'Expected Mount Rainier POI on JFK -> SEA');
    assert.equal(rainierJfk.side, 'LEFT');

    const laxToSea = buildRouteGuideFlight({
      originQuery: 'LAX',
      destinationQuery: 'SEA',
      departureDate: '2026-12-23',
      departureTime: '10:30',
    });
    const rainierLax = laxToSea.pois.find((p) => /rainier/i.test(p.name));
    assert.ok(rainierLax, 'Expected Mount Rainier POI on LAX -> SEA');
    assert.equal(rainierLax.side, 'RIGHT');

    // Synthetic pass-wide test: long straight pass eastbound with sight to the south (RIGHT),
    // followed by a sharp 120° hook right at the end — whole-pass decision must remain RIGHT.
    const hookedCoords: Array<[number, number]> = [];
    for (let i = 0; i <= 40; i++) {
      hookedCoords.push([-122.0 + i * 0.05, 47.0]); // Eastbound from -122 to -120
    }
    // Sharp hook north-west at the very end
    hookedCoords.push([-120.02, 47.05], [-120.05, 47.1]);
    const passRes = classifySideOverPass(hookedCoords, 46.75, -120.2);
    assert.equal(passRes.side, 'RIGHT');
  });

  it('11. keeps mountains visible from at least 45 miles', () => {
    assert.ok(computeMaxVisibleDistanceMiles('Mountain', 3000) >= 45);
    assert.ok(computeMaxVisibleDistanceMiles('Mountain', 10000) >= 45);
    assert.ok(computeMaxVisibleDistanceMiles('Mountain', 35000) >= 45);
  });

  it('12. drops Wikipedia sights with under 300 page views in 14 days', async () => {
    assert.equal(MIN_WIKI_PAGEVIEWS_14D, 300);
    assert.equal(sumWikiPageviews({ '2026-12-10': 100, '2026-12-11': null, '2026-12-12': 199 }), 299);
    assert.equal(meetsWikiPageviewThreshold({ '2026-12-10': 299 }), false);
    assert.equal(meetsWikiPageviewThreshold({ '2026-12-10': 150, '2026-12-11': 150 }), true);
    assert.equal(meetsWikiPageviewThreshold(undefined), false);

    // End-to-end check on discoverLiveCorridorPois with mocked fetch
    const origFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              '101': {
                pageid: 101,
                title: 'Obscure Peak',
                coordinates: [{ lat: 46.9, lon: -121.6 }],
                thumbnail: { source: 'https://upload.wikimedia.org/peak1.jpg' },
                extract: 'Obscure Peak is a dramatic volcanic mountain peak in the Cascade Range.',
                pageviews: { '2026-12-10': 120, '2026-12-11': 80 }, // 200 < 300 -> drop
              },
              '102': {
                pageid: 102,
                title: 'Mount St. Helens',
                coordinates: [{ lat: 46.1914, lon: -122.1956 }],
                thumbnail: { source: 'https://upload.wikimedia.org/msh.jpg' },
                extract: 'Mount St. Helens is an active volcano in Washington state.',
                pageviews: { '2026-12-10': 200, '2026-12-11': 250 }, // 450 >= 300 -> keep
              },
            },
          },
        }),
      } as unknown as Response;
    }) as typeof fetch;

    try {
      const flight = buildRouteGuideFlight({
        originQuery: 'LAX',
        destinationQuery: 'SEA',
        departureDate: '2026-07-15',
        departureTime: '12:00',
      });
      const discovered = await discoverLiveCorridorPois(flight, false);
      assert.ok(
        requestedUrls.some((u) => u.includes('pageviews') && u.includes('pvipdays=14')),
        'Expected Wikipedia GeoSearch query to request 14-day pageviews'
      );
      assert.ok(
        !discovered.some((p) => p.name === 'Obscure Peak'),
        'Expected Wikipedia sight with < 300 views in 14 days to be dropped'
      );
      assert.ok(
        discovered.some((p) => p.name === 'Mount St. Helens'),
        'Expected Wikipedia sight with >= 300 views in 14 days to be kept'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
