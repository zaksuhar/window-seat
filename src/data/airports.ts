import type { AirportInfo } from '../types/flight';

export const AIRPORTS: AirportInfo[] = [
  { iata: 'JFK', icao: 'KJFK', name: 'John F. Kennedy Intl', city: 'New York', country: 'US', lat: 40.6413, lon: -73.7781, terminal: '4', gate: 'B20', timezone: 'America/New_York' },
  { iata: 'LGA', icao: 'KLGA', name: 'LaGuardia Airport', city: 'New York', country: 'US', lat: 40.7769, lon: -73.874, terminal: 'B', gate: '14', timezone: 'America/New_York' },
  { iata: 'SEA', icao: 'KSEA', name: 'Seattle-Tacoma Intl', city: 'Seattle', country: 'US', lat: 47.4502, lon: -122.3088, terminal: 'Main', gate: 'B3', baggageClaim: '4', timezone: 'America/Los_Angeles' },
  { iata: 'SFO', icao: 'KSFO', name: 'San Francisco Intl', city: 'San Francisco', country: 'US', lat: 37.6213, lon: -122.379, terminal: '2', gate: 'D8', baggageClaim: '6', timezone: 'America/Los_Angeles' },
  { iata: 'LAX', icao: 'KLAX', name: 'Los Angeles Intl', city: 'Los Angeles', country: 'US', lat: 33.9416, lon: -118.4085, terminal: '3', gate: '34B', baggageClaim: '3', timezone: 'America/Los_Angeles' },
  { iata: 'LAS', icao: 'KLAS', name: 'Harry Reid Intl', city: 'Las Vegas', country: 'US', lat: 36.084, lon: -115.1537, terminal: '1', gate: 'C14', baggageClaim: '9', timezone: 'America/Los_Angeles' },
  { iata: 'DEN', icao: 'KDEN', name: 'Denver Intl', city: 'Denver', country: 'US', lat: 39.8561, lon: -104.6737, terminal: 'West', gate: 'A32', baggageClaim: '11', timezone: 'America/Denver' },
  { iata: 'ORD', icao: 'KORD', name: "O'Hare Intl", city: 'Chicago', country: 'US', lat: 41.9742, lon: -87.9073, terminal: '1', gate: 'B12', baggageClaim: '2', timezone: 'America/Chicago' },
  { iata: 'MKE', icao: 'KMKE', name: 'Milwaukee Mitchell Intl', city: 'Milwaukee', country: 'US', lat: 42.9472, lon: -87.8966, terminal: 'Main', gate: 'D32', baggageClaim: '3', timezone: 'America/Chicago' },
  { iata: 'MIA', icao: 'KMIA', name: 'Miami Intl', city: 'Miami', country: 'US', lat: 25.7959, lon: -80.287, terminal: 'N', gate: 'D24', baggageClaim: '5', timezone: 'America/New_York' },
  { iata: 'HNL', icao: 'PHNL', name: 'Daniel K. Inouye Intl', city: 'Honolulu', country: 'US', lat: 21.3187, lon: -157.9225, terminal: '2', gate: 'G4', baggageClaim: '18', timezone: 'Pacific/Honolulu' },
  { iata: 'OGG', icao: 'PHOG', name: 'Kahului Airport', city: 'Kahului', country: 'US', lat: 20.8986, lon: -156.4305, terminal: 'Main', gate: '19', timezone: 'Pacific/Honolulu' },
  { iata: 'ITO', icao: 'PHTO', name: 'Hilo Intl', city: 'Hilo', country: 'US', lat: 19.7203, lon: -155.0485, terminal: 'Main', gate: '6', baggageClaim: 'D', timezone: 'Pacific/Honolulu' },
  { iata: 'KOA', icao: 'PHKO', name: 'Ellison Onizuka Kona Intl', city: 'Kailua-Kona', country: 'US', lat: 19.7388, lon: -156.0456, terminal: 'Main', gate: '4', timezone: 'Pacific/Honolulu' },
  { iata: 'ANC', icao: 'PANC', name: 'Ted Stevens Anchorage Intl', city: 'Anchorage', country: 'US', lat: 61.1743, lon: -149.9962, terminal: 'S', gate: 'C3', timezone: 'America/Anchorage' },
  { iata: 'YVR', icao: 'CYVR', name: 'Vancouver Intl', city: 'Vancouver', country: 'CA', lat: 49.1967, lon: -123.1815, terminal: 'Main', gate: 'C42', timezone: 'America/Vancouver' },
  { iata: 'YYC', icao: 'CYYC', name: 'Calgary Intl', city: 'Calgary', country: 'CA', lat: 51.1215, lon: -114.0076, terminal: 'D', gate: 'D72', timezone: 'America/Edmonton' },
  { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow', city: 'London', country: 'GB', lat: 51.47, lon: -0.4543, terminal: '5', gate: 'A18', baggageClaim: '7', timezone: 'Europe/London' },
  { iata: 'CDG', icao: 'LFPG', name: 'Paris Charles de Gaulle', city: 'Paris', country: 'FR', lat: 49.0097, lon: 2.5479, terminal: '2E', gate: 'K41', baggageClaim: '32', timezone: 'Europe/Paris' },
  { iata: 'ZRH', icao: 'LSZH', name: 'Zurich Airport', city: 'Zurich', country: 'CH', lat: 47.4647, lon: 8.5492, terminal: 'E', gate: 'E42', timezone: 'Europe/Zurich' },
  { iata: 'KEF', icao: 'BIKF', name: 'Keflavik Intl', city: 'Reykjavik', country: 'IS', lat: 63.985, lon: -22.6056, terminal: 'Main', gate: 'A12', timezone: 'Atlantic/Reykjavik' },
  { iata: 'HND', icao: 'RJTT', name: 'Tokyo Haneda', city: 'Tokyo', country: 'JP', lat: 35.5494, lon: 139.7798, terminal: '3', gate: '112', timezone: 'Asia/Tokyo' },
  { iata: 'NRT', icao: 'RJAA', name: 'Tokyo Narita', city: 'Tokyo', country: 'JP', lat: 35.772, lon: 140.3929, terminal: '1', gate: '46', timezone: 'Asia/Tokyo' },
  { iata: 'SYD', icao: 'YSSY', name: 'Sydney Kingsford Smith', city: 'Sydney', country: 'AU', lat: -33.9399, lon: 151.1753, terminal: '1', gate: '24', timezone: 'Australia/Sydney' },
  { iata: 'ZQN', icao: 'NZQN', name: 'Queenstown Airport', city: 'Queenstown', country: 'NZ', lat: -45.0211, lon: 168.7392, terminal: 'Main', gate: '2', timezone: 'Pacific/Auckland' },
  { iata: 'BOS', icao: 'KBOS', name: 'Boston Logan Intl', city: 'Boston', country: 'US', lat: 42.3656, lon: -71.0096, terminal: 'E', timezone: 'America/New_York' },
  { iata: 'EWR', icao: 'KEWR', name: 'Newark Liberty Intl', city: 'Newark', country: 'US', lat: 40.6895, lon: -74.1745, terminal: 'C', timezone: 'America/New_York' },
  { iata: 'ATL', icao: 'KATL', name: 'Hartsfield-Jackson Atlanta Intl', city: 'Atlanta', country: 'US', lat: 33.6407, lon: -84.4277, terminal: 'S', timezone: 'America/New_York' },
  { iata: 'DFW', icao: 'KDFW', name: 'Dallas Fort Worth Intl', city: 'Dallas', country: 'US', lat: 32.8998, lon: -97.0403, terminal: 'D', timezone: 'America/Chicago' },
  { iata: 'MSP', icao: 'KMSP', name: 'Minneapolis-St. Paul Intl', city: 'Minneapolis', country: 'US', lat: 44.8848, lon: -93.2223, terminal: '1', timezone: 'America/Chicago' },
  { iata: 'DTW', icao: 'KDTW', name: 'Detroit Metropolitan Wayne County', city: 'Detroit', country: 'US', lat: 42.2162, lon: -83.3554, terminal: 'McNamara', timezone: 'America/Detroit' },
  { iata: 'PHX', icao: 'KPHX', name: 'Phoenix Sky Harbor Intl', city: 'Phoenix', country: 'US', lat: 33.4373, lon: -112.0078, terminal: '4', timezone: 'America/Phoenix' },
  { iata: 'SLC', icao: 'KSLC', name: 'Salt Lake City Intl', city: 'Salt Lake City', country: 'US', lat: 40.7899, lon: -111.9791, terminal: 'Main', timezone: 'America/Denver' },
  { iata: 'SAN', icao: 'KSAN', name: 'San Diego Intl', city: 'San Diego', country: 'US', lat: 32.7338, lon: -117.1933, terminal: '2', timezone: 'America/Los_Angeles' },
  { iata: 'PDX', icao: 'KPDX', name: 'Portland Intl', city: 'Portland', country: 'US', lat: 45.5898, lon: -122.5951, terminal: 'Main', timezone: 'America/Los_Angeles' },
  { iata: 'YYZ', icao: 'CYYZ', name: 'Toronto Pearson Intl', city: 'Toronto', country: 'CA', lat: 43.6777, lon: -79.6248, terminal: '1', timezone: 'America/Toronto' },
  { iata: 'AMS', icao: 'EHAM', name: 'Amsterdam Schiphol', city: 'Amsterdam', country: 'NL', lat: 52.3105, lon: 4.7683, terminal: 'Main', timezone: 'Europe/Amsterdam' },
  { iata: 'FRA', icao: 'EDDF', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'DE', lat: 50.0379, lon: 8.5622, terminal: '1', timezone: 'Europe/Berlin' },
  { iata: 'DUB', icao: 'EIDW', name: 'Dublin Airport', city: 'Dublin', country: 'IE', lat: 53.4264, lon: -6.2499, terminal: '2', timezone: 'Europe/Dublin' },
  { iata: 'ICN', icao: 'RKSI', name: 'Incheon Intl', city: 'Seoul', country: 'KR', lat: 37.4602, lon: 126.4407, terminal: '2', timezone: 'Asia/Seoul' },
  { iata: 'SIN', icao: 'WSSS', name: 'Singapore Changi', city: 'Singapore', country: 'SG', lat: 1.3644, lon: 103.9915, terminal: '3', timezone: 'Asia/Singapore' },
  { iata: 'BOO', icao: 'ENBO', name: 'Bodø Airport', city: 'Bodø', country: 'NO', lat: 67.2692, lon: 14.3653, terminal: 'Main', timezone: 'Europe/Oslo' },
  { iata: 'SVJ', icao: 'ENSH', name: 'Svolvær Airport, Helle', city: 'Svolvær', country: 'NO', lat: 68.2433, lon: 14.6692, terminal: 'Main', timezone: 'Europe/Oslo' },
  { iata: 'AKL', icao: 'NZAA', name: 'Auckland Airport', city: 'Auckland', country: 'NZ', lat: -37.0082, lon: 174.785, terminal: 'Domestic', timezone: 'Pacific/Auckland' },
  { iata: 'LIH', icao: 'PHLI', name: 'Līhuʻe Airport', city: 'Līhuʻe', country: 'US', lat: 21.976, lon: -159.339, terminal: 'Main', timezone: 'Pacific/Honolulu' },
];

export function findAirport(query: string): AirportInfo | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  // Prefer exact IATA or ICAO match first
  const exact = AIRPORTS.find(
    (a) => a.iata.toLowerCase() === q || a.icao.toLowerCase() === q
  );
  if (exact) return exact;
  // Support "LGA · New York" or "New York (LGA)" autocomplete strings
  const codeMatch = q.match(/\b([a-z]{3})\b/);
  if (codeMatch) {
    const byCode = AIRPORTS.find((a) => a.iata.toLowerCase() === codeMatch[1]);
    if (byCode) return byCode;
  }
  return AIRPORTS.find(
    (a) =>
      a.city.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q)
  );
}

export function searchAirports(query: string, limit = 6): AirportInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return AIRPORTS.slice(0, limit);
  const scored = AIRPORTS.map((a) => {
    const iata = a.iata.toLowerCase();
    const city = a.city.toLowerCase();
    const name = a.name.toLowerCase();
    const icao = a.icao.toLowerCase();
    let score = 0;
    if (iata === q || icao === q) score = 100;
    else if (iata.startsWith(q)) score = 80;
    else if (city.startsWith(q)) score = 60;
    else if (name.startsWith(q)) score = 40;
    else if (city.includes(q) || name.includes(q) || iata.includes(q)) score = 20;
    return { airport: a, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.airport.iata.localeCompare(b.airport.iata));
  return scored.slice(0, limit).map((entry) => entry.airport);
}
