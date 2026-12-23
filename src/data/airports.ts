import type { AirportInfo } from '../types/flight';
import { resolveAirportTimezone } from '../utils/flightTime';

const CORE_AIRPORTS: AirportInfo[] = [
  { iata: 'JFK', icao: 'KJFK', name: 'John F. Kennedy International Airport', city: 'New York', country: 'US', lat: 40.6413, lon: -73.7781, terminal: '4', gate: 'B20', timezone: 'America/New_York' },
  { iata: 'LGA', icao: 'KLGA', name: 'LaGuardia Airport', city: 'New York', country: 'US', lat: 40.7769, lon: -73.874, terminal: 'B', gate: '14', timezone: 'America/New_York' },
  { iata: 'SEA', icao: 'KSEA', name: 'Seattle-Tacoma International Airport', city: 'Seattle', country: 'US', lat: 47.4502, lon: -122.3088, terminal: 'Main', gate: 'B3', baggageClaim: '4', timezone: 'America/Los_Angeles' },
  { iata: 'SFO', icao: 'KSFO', name: 'San Francisco International Airport', city: 'San Francisco', country: 'US', lat: 37.6213, lon: -122.379, terminal: '2', gate: 'D8', baggageClaim: '6', timezone: 'America/Los_Angeles' },
  { iata: 'LAX', icao: 'KLAX', name: 'Los Angeles International Airport', city: 'Los Angeles', country: 'US', lat: 33.9416, lon: -118.4085, terminal: '3', gate: '34B', baggageClaim: '3', timezone: 'America/Los_Angeles' },
  { iata: 'LAS', icao: 'KLAS', name: 'Harry Reid International Airport', city: 'Las Vegas', country: 'US', lat: 36.084, lon: -115.1537, terminal: '1', gate: 'C14', baggageClaim: '9', timezone: 'America/Los_Angeles' },
  { iata: 'DEN', icao: 'KDEN', name: 'Denver International Airport', city: 'Denver', country: 'US', lat: 39.8561, lon: -104.6737, terminal: 'West', gate: 'A32', baggageClaim: '11', timezone: 'America/Denver' },
  { iata: 'ORD', icao: 'KORD', name: "Chicago O'Hare International Airport", city: 'Chicago', country: 'US', lat: 41.9742, lon: -87.9073, terminal: '1', gate: 'B12', baggageClaim: '2', timezone: 'America/Chicago' },
  { iata: 'MKE', icao: 'KMKE', name: 'Milwaukee Mitchell International Airport', city: 'Milwaukee', country: 'US', lat: 42.9472, lon: -87.8966, terminal: 'Main', gate: 'D32', baggageClaim: '3', timezone: 'America/Chicago' },
  { iata: 'MIA', icao: 'KMIA', name: 'Miami International Airport', city: 'Miami', country: 'US', lat: 25.7959, lon: -80.287, terminal: 'N', gate: 'D24', baggageClaim: '5', timezone: 'America/New_York' },
  { iata: 'HNL', icao: 'PHNL', name: 'Daniel K. Inouye International Airport', city: 'Honolulu', country: 'US', lat: 21.3187, lon: -157.9225, terminal: '2', gate: 'G4', baggageClaim: '18', timezone: 'Pacific/Honolulu' },
  { iata: 'OGG', icao: 'PHOG', name: 'Kahului Airport', city: 'Kahului', country: 'US', lat: 20.8986, lon: -156.4305, terminal: 'Main', gate: '19', timezone: 'Pacific/Honolulu' },
  { iata: 'ITO', icao: 'PHTO', name: 'Hilo International Airport', city: 'Hilo', country: 'US', lat: 19.7203, lon: -155.0485, terminal: 'Main', gate: '6', baggageClaim: 'D', timezone: 'Pacific/Honolulu' },
  { iata: 'KOA', icao: 'PHKO', name: 'Ellison Onizuka Kona International Airport', city: 'Kailua-Kona', country: 'US', lat: 19.7388, lon: -156.0456, terminal: 'Main', gate: '4', timezone: 'Pacific/Honolulu' },
  { iata: 'ANC', icao: 'PANC', name: 'Ted Stevens Anchorage International Airport', city: 'Anchorage', country: 'US', lat: 61.1743, lon: -149.9962, terminal: 'S', gate: 'C3', timezone: 'America/Anchorage' },
  { iata: 'YVR', icao: 'CYVR', name: 'Vancouver International Airport', city: 'Vancouver', country: 'CA', lat: 49.1967, lon: -123.1815, terminal: 'Main', gate: 'C42', timezone: 'America/Vancouver' },
  { iata: 'YYC', icao: 'CYYC', name: 'Calgary International Airport', city: 'Calgary', country: 'CA', lat: 51.1215, lon: -114.0076, terminal: 'D', gate: 'D72', timezone: 'America/Edmonton' },
  { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow Airport', city: 'London', country: 'GB', lat: 51.47, lon: -0.4543, terminal: '5', gate: 'A18', baggageClaim: '7', timezone: 'Europe/London' },
  { iata: 'CDG', icao: 'LFPG', name: 'Paris Charles de Gaulle Airport', city: 'Paris', country: 'FR', lat: 49.0097, lon: 2.5479, terminal: '2E', gate: 'K41', baggageClaim: '32', timezone: 'Europe/Paris' },
  { iata: 'ZRH', icao: 'LSZH', name: 'Zurich Airport', city: 'Zurich', country: 'CH', lat: 47.4647, lon: 8.5492, terminal: 'E', gate: 'E42', timezone: 'Europe/Zurich' },
  { iata: 'KEF', icao: 'BIKF', name: 'Keflavik International Airport', city: 'Reykjavik', country: 'IS', lat: 63.985, lon: -22.6056, terminal: 'Main', gate: 'A12', timezone: 'Atlantic/Reykjavik' },
  { iata: 'HND', icao: 'RJTT', name: 'Tokyo Haneda International Airport', city: 'Tokyo', country: 'JP', lat: 35.5494, lon: 139.7798, terminal: '3', gate: '112', timezone: 'Asia/Tokyo' },
  { iata: 'NRT', icao: 'RJAA', name: 'Narita International Airport', city: 'Tokyo', country: 'JP', lat: 35.772, lon: 140.3929, terminal: '1', gate: '46', timezone: 'Asia/Tokyo' },
  { iata: 'SYD', icao: 'YSSY', name: 'Sydney Kingsford Smith Airport', city: 'Sydney', country: 'AU', lat: -33.9399, lon: 151.1753, terminal: '1', gate: '24', timezone: 'Australia/Sydney' },
  { iata: 'ZQN', icao: 'NZQN', name: 'Queenstown Airport', city: 'Queenstown', country: 'NZ', lat: -45.0211, lon: 168.7392, terminal: 'Main', gate: '2', timezone: 'Pacific/Auckland' },
  { iata: 'BOS', icao: 'KBOS', name: 'Boston Logan International Airport', city: 'Boston', country: 'US', lat: 42.3656, lon: -71.0096, terminal: 'E', timezone: 'America/New_York' },
  { iata: 'EWR', icao: 'KEWR', name: 'Newark Liberty International Airport', city: 'Newark', country: 'US', lat: 40.6895, lon: -74.1745, terminal: 'C', timezone: 'America/New_York' },
  { iata: 'ATL', icao: 'KATL', name: 'Hartsfield-Jackson Atlanta International Airport', city: 'Atlanta', country: 'US', lat: 33.6407, lon: -84.4277, terminal: 'S', timezone: 'America/New_York' },
  { iata: 'DFW', icao: 'KDFW', name: 'Dallas Fort Worth International Airport', city: 'Dallas', country: 'US', lat: 32.8998, lon: -97.0403, terminal: 'D', timezone: 'America/Chicago' },
  { iata: 'MSP', icao: 'KMSP', name: 'Minneapolis-Saint Paul International Airport', city: 'Minneapolis', country: 'US', lat: 44.8848, lon: -93.2223, terminal: '1', timezone: 'America/Chicago' },
  { iata: 'DTW', icao: 'KDTW', name: 'Detroit Metropolitan Wayne County Airport', city: 'Detroit', country: 'US', lat: 42.2162, lon: -83.3554, terminal: 'McNamara', timezone: 'America/Detroit' },
  { iata: 'PHX', icao: 'KPHX', name: 'Phoenix Sky Harbor International Airport', city: 'Phoenix', country: 'US', lat: 33.4373, lon: -112.0078, terminal: '4', timezone: 'America/Phoenix' },
  { iata: 'SLC', icao: 'KSLC', name: 'Salt Lake City International Airport', city: 'Salt Lake City', country: 'US', lat: 40.7899, lon: -111.9791, terminal: 'Main', timezone: 'America/Denver' },
  { iata: 'SAN', icao: 'KSAN', name: 'San Diego International Airport', city: 'San Diego', country: 'US', lat: 32.7338, lon: -117.1933, terminal: '2', timezone: 'America/Los_Angeles' },
  { iata: 'PDX', icao: 'KPDX', name: 'Portland International Airport', city: 'Portland', country: 'US', lat: 45.5898, lon: -122.5951, terminal: 'Main', timezone: 'America/Los_Angeles' },
  { iata: 'YYZ', icao: 'CYYZ', name: 'Toronto Pearson International Airport', city: 'Toronto', country: 'CA', lat: 43.6777, lon: -79.6248, terminal: '1', timezone: 'America/Toronto' },
  { iata: 'AMS', icao: 'EHAM', name: 'Amsterdam Airport Schiphol', city: 'Amsterdam', country: 'NL', lat: 52.3105, lon: 4.7683, terminal: 'Main', timezone: 'Europe/Amsterdam' },
  { iata: 'FRA', icao: 'EDDF', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'DE', lat: 50.0379, lon: 8.5622, terminal: '1', timezone: 'Europe/Berlin' },
  { iata: 'DUB', icao: 'EIDW', name: 'Dublin Airport', city: 'Dublin', country: 'IE', lat: 53.4264, lon: -6.2499, terminal: '2', timezone: 'Europe/Dublin' },
  { iata: 'ICN', icao: 'RKSI', name: 'Incheon International Airport', city: 'Seoul', country: 'KR', lat: 37.4602, lon: 126.4407, terminal: '2', timezone: 'Asia/Seoul' },
  { iata: 'SIN', icao: 'WSSS', name: 'Singapore Changi Airport', city: 'Singapore', country: 'SG', lat: 1.3644, lon: 103.9915, terminal: '3', timezone: 'Asia/Singapore' },
  { iata: 'BOO', icao: 'ENBO', name: 'Bodø Airport', city: 'Bodø', country: 'NO', lat: 67.2692, lon: 14.3653, terminal: 'Main', timezone: 'Europe/Oslo' },
  { iata: 'SVJ', icao: 'ENSH', name: 'Svolvær Airport, Helle', city: 'Svolvær', country: 'NO', lat: 68.2433, lon: 14.6692, terminal: 'Main', timezone: 'Europe/Oslo' },
  { iata: 'AKL', icao: 'NZAA', name: 'Auckland Airport', city: 'Auckland', country: 'NZ', lat: -37.0082, lon: 174.785, terminal: 'Domestic', timezone: 'Pacific/Auckland' },
  { iata: 'LIH', icao: 'PHLI', name: 'Līhuʻe Airport', city: 'Līhuʻe', country: 'US', lat: 21.976, lon: -159.339, terminal: 'Main', timezone: 'Pacific/Honolulu' },
  { iata: 'GVA', icao: 'LSGG', name: 'Geneva Airport', city: 'Geneva', country: 'CH', lat: 46.2381, lon: 6.1089, terminal: '1', timezone: 'Europe/Zurich' },
  { iata: 'MXP', icao: 'LIMC', name: 'Milan Malpensa Airport', city: 'Milan', country: 'IT', lat: 45.6306, lon: 8.7281, terminal: '1', timezone: 'Europe/Rome' },
  { iata: 'VCE', icao: 'LIPZ', name: 'Venice Marco Polo Airport', city: 'Venice', country: 'IT', lat: 45.5053, lon: 12.3519, terminal: 'Main', timezone: 'Europe/Rome' },
  { iata: 'SCL', icao: 'SCEL', name: 'Arturo Merino Benítez International Airport', city: 'Santiago', country: 'CL', lat: -33.393, lon: -70.7858, terminal: '2', timezone: 'America/Santiago' },
  { iata: 'FTE', icao: 'SAWC', name: 'Comandante Armando Tola International Airport', city: 'El Calafate', country: 'AR', lat: -50.2803, lon: -72.0531, terminal: 'Main', timezone: 'America/Argentina/Rio_Gallegos' },
  { iata: 'NP', icao: 'SNTA', name: "Santa's North Pole Base", city: 'North Pole', country: 'CA', lat: 82.5018, lon: -62.3481, terminal: 'Sleighpad 1', timezone: 'UTC' },
  { iata: 'WIN', icao: 'KWIN', name: 'McCallister Rooftop Landing Pad', city: 'Winnetka', country: 'US', lat: 42.1081, lon: -87.7359, terminal: 'Lincoln Ave', timezone: 'America/Chicago' },
];

export const AIRPORTS: AirportInfo[] = CORE_AIRPORTS.map((airport) => ({
  ...airport,
  timezone: resolveAirportTimezone(airport.lat, airport.lon, airport.timezone),
}));

const AIRPORT_NEARBY_HIGHLIGHTS: Record<string, string> = {
  KOA: 'Within 30 minutes: Kekaha Kai black-sand coves, Kaloko-Honokōhau reefs, Kailua-Kona waterfront, and Kona coffee farms.',
  HNL: 'Within 30 minutes: Pearl Harbor National Memorial, Waikīkī Beach, Diamond Head Crater, and Nuʻuanu Pali Lookout.',
  OGG: 'Within 30 minutes: Pāʻia surf town, Hoʻokipa sea turtles, ʻĪao Valley Needle, and Kīhei golden beaches.',
  ITO: 'Within 30 minutes: Rainbow Falls, Richardson Black Sand Beach, Liliʻuokalani Gardens, and Hilo Bay waterfront.',
  LIH: 'Within 30 minutes: Kalapakī Bay, Wailua Falls, ʻŌpaekaʻa Falls, and Poʻipū South Shore reefs.',
  JFK: 'Within 30 minutes: Jamaica Bay Wildlife Refuge, Rockaway Beach boardwalk, and Flushing Meadows Corona Park.',
  LGA: 'Within 30 minutes: Citi Field, Arthur Ashe Stadium, Astoria Park, and Midtown Manhattan skyline views.',
  EWR: 'Within 30 minutes: Liberty State Park, Statue of Liberty ferry terminal, and Lower Manhattan waterfront.',
  MKE: 'Within 30 minutes: Milwaukee Art Museum, Hoan Bridge lakefront, Historic Third Ward, and Bradford Beach.',
  ORD: 'Within 30 minutes: Lake Michigan waterfront, Wrigley Field, Lincoln Park Conservatory, and Chicago Riverwalk.',
  SFO: 'Within 30 minutes: Golden Gate Park, Twin Peaks overlook, Embarcadero waterfront, and Pacifica coastal bluffs.',
  LAX: 'Within 30 minutes: Santa Monica Pier, Venice Canals, Manhattan Beach, and Kenneth Hahn skyline overlook.',
  SEA: 'Within 30 minutes: Pike Place Market, Space Needle, Kerry Park skyline view, and Alki Beach on Puget Sound.',
  DEN: 'Within 30 minutes: Rocky Mountain Arsenal National Wildlife Refuge, RiNo Arts District, and Downtown Union Station.',
  LAS: 'Within 30 minutes: Las Vegas Strip, Red Rock Canyon scenic loop, and Bellagio Fountains.',
  MIA: 'Within 30 minutes: Wynwood Walls, Biscayne Bay, South Beach Art Deco District, and Vizcaya Museum gardens.',
  BOS: 'Within 30 minutes: Boston Harborwalk, Freedom Trail, Fenway Park, and Charles River Esplanade.',
  ANC: 'Within 30 minutes: Tony Knowles Coastal Trail, Flattop Mountain trailhead, and Earthquake Park views of Denali.',
  LHR: 'Within 30 minutes: Windsor Castle, Kew Royal Botanic Gardens, and Richmond Park.',
  CDG: 'Within 30 minutes: Château de Chantilly, Parc Astérix, and northern Paris Montmartre overlooks.',
  ZRH: 'Within 30 minutes: Lake Zurich promenade, Old Town Lindenhof hill, and Uetliberg alpine lookout.',
  KEF: 'Within 30 minutes: Blue Lagoon geothermal spa, Bridge Between Continents, and Reykjanes lava cliffs.',
  HND: 'Within 30 minutes: Odaiba Bayfront, Tokyo Tower, Shibuya Crossing, and Meiji Shrine.',
  SYD: 'Within 30 minutes: Sydney Opera House, Harbour Bridge, Bondi Beach, and Royal Botanic Garden.',
  AKL: 'Within 30 minutes: Mount Eden volcanic cone, Viaduct Harbour, Mission Bay, and One Tree Hill.',
  ZQN: 'Within 30 minutes: Lake Wakatipu waterfront, Skyline Gondola, Arrowtown, and Kawarau Gorge.',
  BOO: 'Within 30 minutes: Saltstraumen maelstrom, Keiservarden summit lookout, and Bodø Harbor promenade.',
  SVJ: 'Within 30 minutes: Svolværgeita peak trailhead, Kabelvåg wooden village, and Henningsvær island harbor.',
  GVA: 'Within 30 minutes: Lake Geneva Jet d’Eau, Mont Salève ridge overlook, and Old Town Geneva.',
  MXP: 'Within 30 minutes: Lake Maggiore, Stresa waterfront, and Lombardy alpine foothills.',
  VCE: 'Within 30 minutes: Venice Grand Canal, St. Mark’s Square, Burano colorful islands, and Lido beaches.',
  SCL: 'Within 30 minutes: Cerro San Cristóbal overlook, Costanera Center skyline, and Andes foothills.',
  FTE: 'Within 30 minutes: Lago Argentino turquoise shoreline, Glaciarium museum, and Perito Moreno Glacier corridor.',
  NP: 'Within 30 minutes: Polar Ice Cap, Aurora Oval sky dome, and Reindeer Runway 12-25.',
  WIN: 'Within 30 minutes: The Home Alone house on Lincoln Avenue, Tower Road Beach, Lake Michigan bluffs, and downtown Winnetka.',
};

/**
 * Formats airport names cleanly without abbreviations (e.g. "Intl" -> "International Airport").
 */
export function formatFullAirportName(name: string): string {
  return name
    .replace(/\bIntl\.?$/i, 'International Airport')
    .replace(/\bIntl\.?\b/gi, 'International')
    .trim();
}

/**
 * Concise single-line airport name for compact mobile dropdown rows.
 */
export function formatCompactAirportName(name: string): string {
  return formatFullAirportName(name)
    .replace(/\s+International\s+Airport$/i, ' Intl')
    .replace(/\s+Regional\s+Airport$/i, ' Regional')
    .replace(/\s+Metropolitan\s+Wayne\s+County\s+Airport$/i, ' Metro')
    .replace(/\s+Airport$/i, '')
    .trim();
}

/**
 * Normalizes any country string to a uniform 2-letter uppercase ISO country code.
 */
export function normalizeCountryCode(country?: string): string {
  const c = (country || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(c)) return c;
  if (c === 'USA' || c === 'UNITED STATES') return 'US';
  if (c === 'UK' || c === 'UNITED KINGDOM') return 'GB';
  if (c === 'CANADA') return 'CA';
  if (c === 'ARCTIC') return 'CA';
  return c.slice(0, 2);
}

/**
 * Returns a crisp 1-sentence local highlights guide for attractions within ~30 minutes of the airport.
 */
export function getAirportNearbyHighlights(airport: AirportInfo): string {
  return (
    AIRPORT_NEARBY_HIGHLIGHTS[airport.iata.toUpperCase()] ??
    `Within 30 minutes: downtown ${airport.city}, local waterfront overlooks, and regional parks near ${airport.iata}.`
  );
}

let extendedAirports: AirportInfo[] = [];
const airportSizeByIata = new Map<string, 'L' | 'M' | 'S'>();
const coreIataSet = new Set(AIRPORTS.map((a) => a.iata.toUpperCase()));
const hydrationListeners = new Set<() => void>();

export function subscribeAirportsHydrated(cb: () => void): () => void {
  hydrationListeners.add(cb);
  return () => {
    hydrationListeners.delete(cb);
  };
}

export function getGlobalAirportCount(): number {
  return AIRPORTS.length + extendedAirports.length;
}

/**
 * Hydrates the search & lookup catalog with lazy-loaded OurAirports commercial airports (~5,338+ worldwide,
 * covering large, medium, and small scheduled airports) without overwriting curated core hub metadata.
 */
export function hydrateGlobalAirports(
  records: Array<{
    iata: string;
    icao: string;
    name: string;
    city: string;
    country: string;
    lat: number;
    lon: number;
    type?: 'L' | 'M' | 'S';
    timezone?: string;
  }>
): void {
  const next: AirportInfo[] = [];
  const seen = new Set(coreIataSet);
  for (const r of records) {
    const code = r.iata.toUpperCase();
    if (!code) continue;
    if (r.type) airportSizeByIata.set(code, r.type);
    if (seen.has(code)) continue;
    seen.add(code);
    next.push({
      iata: code,
      icao: r.icao || code,
      name: formatFullAirportName(r.name),
      city: r.city || code,
      country: r.country || '',
      lat: r.lat,
      lon: r.lon,
      timezone: resolveAirportTimezone(r.lat, r.lon, r.timezone),
    });
  }
  extendedAirports = next;
  hydrationListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

function getAllAirports(): AirportInfo[] {
  return extendedAirports.length > 0 ? [...AIRPORTS, ...extendedAirports] : AIRPORTS;
}

export function findAirport(query: string): AirportInfo | undefined {
  const raw = query.trim().toLowerCase();
  if (!raw) return undefined;
  const q = raw.split('·')[0].trim();
  const catalog = getAllAirports();
  // Prefer exact IATA or ICAO match first
  const exact = catalog.find(
    (a) => a.iata.toLowerCase() === q || a.icao.toLowerCase() === q
  );
  if (exact) return exact;
  // Support "LGA · New York" or "New York (LGA)" autocomplete strings
  const codeMatch = raw.match(/\b([a-z]{3})\b/);
  if (codeMatch) {
    const byCode = catalog.find((a) => a.iata.toLowerCase() === codeMatch[1]);
    if (byCode) return byCode;
  }
  return catalog.find(
    (a) =>
      a.city.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q)
  );
}

export function searchAirports(query: string, limit = 8): AirportInfo[] {
  const cleaned = query.split('·')[0].trim().toLowerCase();
  if (!cleaned) return AIRPORTS.slice(0, limit);
  const catalog = getAllAirports();
  const scored: Array<{ airport: AirportInfo; score: number }> = [];
  for (const a of catalog) {
    const iata = a.iata.toLowerCase();
    const city = a.city.toLowerCase();
    const name = a.name.toLowerCase();
    const icao = a.icao.toLowerCase();
    const country = (a.country || '').toLowerCase();
    let score = 0;
    if (iata === cleaned || icao === cleaned) score = 120;
    else if (iata.startsWith(cleaned)) score = 95;
    else if (city.startsWith(cleaned)) score = 75;
    else if (name.startsWith(cleaned)) score = 62;
    else if (city.includes(cleaned)) score = 46;
    else if (name.includes(cleaned)) score = 36;
    else if (country === cleaned && cleaned.length === 2) score = 28;
    else if (iata.includes(cleaned) || icao.includes(cleaned)) score = 22;
    if (score > 0) {
      const sz = airportSizeByIata.get(a.iata.toUpperCase());
      if (sz === 'L') score += 8;
      else if (sz === 'M') score += 4;
      else if (sz === 'S') score += 1;
      if (coreIataSet.has(a.iata.toUpperCase())) score += 6;
      scored.push({ airport: a, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.airport.iata.localeCompare(b.airport.iata));
  return scored.slice(0, limit).map((entry) => entry.airport);
}
