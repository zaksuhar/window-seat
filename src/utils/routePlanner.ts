import type { AirportInfo, FlightRecord, ScenicPOI } from '../types/flight';
import { PRESET_FLIGHTS } from '../data/presetFlights';
import { findAirport } from '../data/airports';
import { getAirlineByCode } from '../data/airlines';
import { classifySeatForAircraft } from '../data/aircraftFamilies';
import { estimateFlightAltitude } from './altitude';
import {
  buildFlightTrackCoords,
  classifySideOverPass,
  slerpGreatCirclePoint,
} from './flightTrack';
import {
  formatIsoInTimezone,
  formatLocalDateISO,
  formatLocalTimeEstimate,
  parseFlightIsoTimestamp,
  resolveAirportTimezone,
} from './flightTime';

export function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

export function initialBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLambda = (lon2 - lon1) * toRad;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function parseSeatCode(
  raw: string,
  aircraftCode?: string,
  aircraftType?: string
): FlightRecord['seat'] {
  const clean = raw.trim().toUpperCase();
  if (!clean) return null;
  const match = clean.match(/^(\d{1,2})([A-K])$/);
  if (!match) return null;
  const row = Number(match[1]);
  const letter = match[2];
  const meta = classifySeatForAircraft(row, letter, aircraftCode, aircraftType);
  return {
    code: `${row}${letter}`,
    side: meta.side,
    row,
    letter,
    seatPosition: meta.position,
    seatPositionLabel: meta.label,
    confirmedBeforeTakeoff: true,
  };
}

export interface CorridorLandmarkSpec {
  name: string;
  category: ScenicPOI['category'];
  lat: number;
  lon: number;
  litAtNight: boolean;
  summary: string;
  photographyTip: string;
}

export const KNOWN_LANDMARKS: CorridorLandmarkSpec[] = [
  {
    name: 'Matterhorn & Pennine Alps',
    category: 'Mountain',
    lat: 45.9766,
    lon: 7.6586,
    litAtNight: false,
    summary: 'The unmistakable 14,692-ft pyramidal granite horn of the Matterhorn rises above Zermatt and the glaciated Pennine Alps along the Swiss-Italian border.',
    photographyTip: 'Crisp morning and late-afternoon light carves deep contrast across the iconic East and North faces.',
  },
  {
    name: 'Mont Blanc Massif & Chamonix Glaciers',
    category: 'Glacier',
    lat: 45.8326,
    lon: 6.8652,
    litAtNight: false,
    summary: 'Western Europe’s highest alpine dome and the Mer de Glace ice rivers gleam directly below trans-Alpine flights out of Geneva.',
    photographyTip: 'Look down-angle right after climb-out as snowfields give way to sharp granite spires.',
  },
  {
    name: 'Dolomites & Tre Cime di Lavaredo',
    category: 'Mountain',
    lat: 46.6187,
    lon: 12.3028,
    litAtNight: false,
    summary: 'Pale limestone towers of the Italian Dolomites glow rose-gold at sunset on descents between Switzerland and Venice.',
    photographyTip: 'Angle slightly forward to catch the serrated pale ridgelines rising above green alpine valleys.',
  },
  {
    name: 'Cerro Fitz Roy & Southern Patagonian Ice Field',
    category: 'Glacier',
    lat: -49.2712,
    lon: -73.0432,
    litAtNight: false,
    summary: 'Jagged granite spires of Fitz Roy and massive blue glacial tongues pour off the Southern Patagonian Ice Field into turquoise Andean lakes.',
    photographyTip: 'Clear Patagonian air gives 100+ mile visibility; watch for lenticular clouds capping the spires.',
  },
  {
    name: 'Perito Moreno Glacier & Lago Argentino',
    category: 'Glacier',
    lat: -50.4967,
    lon: -73.0497,
    litAtNight: false,
    summary: 'A 19-mile-long river of fractured electric-blue ice advances directly into the milky turquoise arms of Lago Argentino near El Calafate.',
    photographyTip: 'Views peak during final descent below 14,000 ft as the glacial terminus fills the window.',
  },
  {
    name: 'Mount Aconcagua & High Andes Spine',
    category: 'Mountain',
    lat: -32.6532,
    lon: -70.0109,
    litAtNight: false,
    summary: 'At 22,837 ft, the tallest peak in the Americas anchors the dramatic snow-dusted Andean cordillera east of Santiago.',
    photographyTip: 'Look out early after takeoff from Santiago while climbing parallel to the high peaks.',
  },
  {
    name: 'Glacier National Park & Crown of the Continent',
    category: 'Glacier',
    lat: 48.9408,
    lon: -113.7825,
    litAtNight: false,
    summary: 'Carved glacial cirques, turquoise alpine tarns, and the jagged Continental Divide cut cleanly across Glacier National Park & Waterton along northern transcontinental routes.',
    photographyTip: 'Even from 36,000 ft, the bright glacial lakes and sharp snow-dusted arêtes stand out cleanly below.',
  },
  {
    name: 'Canadian Rockies & Bow Valley Peaks',
    category: 'Mountain',
    lat: 49.95,
    lon: -115.4,
    litAtNight: false,
    summary: 'Towering limestone walls, emerald glacial valleys, and icefields of the southern Canadian Rockies unfold along the northern horizon.',
    photographyTip: 'Look north across the ice-carved spine during high-altitude cruise.',
  },
  {
    name: 'Lake Superior & Whitefish Bay',
    category: 'Coastline',
    lat: 46.85,
    lon: -85.1,
    litAtNight: false,
    summary: 'Earth’s largest freshwater inland sea stretches horizon to horizon with deep cobalt water, Pictured Rocks cliffs, and rugged northern shorelines.',
    photographyTip: 'Clear winter and autumn skies reveal crisp lake coastlines and cloud streets.',
  },
  {
    name: 'North Cascades & Mount Baker',
    category: 'Volcano',
    lat: 48.7768,
    lon: -121.8145,
    litAtNight: false,
    summary: 'Heavily glaciated volcanic dome of Mount Baker and the serrated alpine peaks of the North Cascades herald the descent toward Vancouver.',
    photographyTip: 'Best framed during descent below 18,000 ft before reaching the Fraser River delta.',
  },
  {
    name: 'Arctic Polar Ice Cap & Aurora Oval',
    category: 'Aurora',
    lat: 74.5,
    lon: -78.5,
    litAtNight: true,
    summary: 'Vast fractured sea-ice leads and shimmering emerald aurora curtains stretch across the high Arctic skies south of the North Pole.',
    photographyTip: 'Shield the window glass from cabin lights and use a 2-second night-mode exposure for vivid green ribbons.',
  },
  {
    name: 'Hudson Bay Frozen Archipelago',
    category: 'Glacier',
    lat: 60.2,
    lon: -84.0,
    litAtNight: false,
    summary: 'Sweeping sub-Arctic coastlines and geometric winter sea-ice ridges line the crossing from the Canadian Arctic toward Lake Michigan.',
    photographyTip: 'Low winter polar sun casts dramatic pink and violet tones across the frozen bay.',
  },
  {
    name: 'Sydney Harbour Bridge',
    category: 'Monument',
    lat: -33.8523,
    lon: 151.2108,
    litAtNight: true,
    summary: 'The iconic steel arch of Sydney Harbour Bridge spans the deep-blue harbour right beside Circular Quay and the Opera House.',
    photographyTip: 'Keep your camera ready right after climb-out or on harbour final approach.',
  },
  {
    name: 'Verrazzano-Narrows Bridge',
    category: 'Monument',
    lat: 40.6066,
    lon: -74.0447,
    litAtNight: true,
    summary: 'Twin steel suspension towers guard the entrance to New York Harbor between Staten Island and Brooklyn.',
    photographyTip: 'Clearly framed during low-altitude climb-out or approach across New York Harbor.',
  },
  {
    name: 'Statue of Liberty & New York Harbor',
    category: 'Monument',
    lat: 40.6892,
    lon: -74.0445,
    litAtNight: true,
    summary: 'Liberty Island, Ellis Island, and the Verrazzano-Narrows Bridge frame New York Harbor on departures and approaches across JFK, LGA, and EWR.',
    photographyTip: 'Look down-angle below 6,000 ft; the illuminated green torch stands out clearly even at dusk.',
  },
  {
    name: 'Manhattan Skyline & Central Park',
    category: 'Skyline',
    lat: 40.758,
    lon: -73.9855,
    litAtNight: true,
    summary: 'Midtown towers, Empire State Building, One World Trade, and Central Park align sharply shortly after takeoff or before final approach.',
    photographyTip: 'Use rows ahead of the wing for an unobstructed vertical cityscape.',
  },
  {
    name: 'Hāmākua Coast Waterfalls (Onomea & Laeopuni)',
    category: 'Coastline',
    lat: 19.812,
    lon: -155.088,
    litAtNight: false,
    summary: 'Low-altitude coastal approach into Hilo reveals emerald sea cliffs and cascading waterfalls plunging directly into the surf along Onomea and Laeopuni.',
    photographyTip: 'Keep your camera ready below 4,500 ft; recent windward rain makes dozens of coastal ribbons pop.',
  },
  {
    name: 'Puʻu Ōlaʻi Cinder Cone & Mākena State Park',
    category: 'Volcano',
    lat: 20.6326,
    lon: -156.4494,
    litAtNight: false,
    summary: 'A textbook red-brown volcanic cinder cone rises directly beside the golden curve of Mākena Big Beach and bright turquoise coral reefs.',
    photographyTip: 'Spot the crater dimple right at the edge of the surf along South Maui.',
  },
  {
    name: 'Molokini Crater Marine Preserve',
    category: 'Island',
    lat: 20.631,
    lon: -156.4955,
    litAtNight: false,
    summary: 'Partially submerged crescent volcanic caldera glowing with turquoise reef water off South Maui.',
    photographyTip: 'Unmistakable crescent ring sitting three miles offshore from Mākena.',
  },
  {
    name: 'ʻĀhihi-Kīnaʻu Natural Area Reserve',
    category: 'Coastline',
    lat: 20.5975,
    lon: -156.4375,
    litAtNight: false,
    summary: 'Dramatic pitch-black 1790 lava fields meet glowing aquamarine tide pools and protected coral bays at Maui’s southwestern tip.',
    photographyTip: 'Stark black lava fingers contrast vividly against turquoise coastal reefs.',
  },
  {
    name: 'Kahoʻolawe Island Reserve',
    category: 'Island',
    lat: 20.5505,
    lon: -156.605,
    litAtNight: false,
    summary: 'Uninhabited crimson volcanic island and protected marine reserve sitting cleanly across the channel from South Maui.',
    photographyTip: 'Look for the windswept red summit plateau ringed by deep blue ocean.',
  },
  {
    name: 'Haleakalā Volcanic Crater',
    category: 'Volcano',
    lat: 20.7155,
    lon: -156.1855,
    litAtNight: false,
    summary: 'East Maui’s 10,023-foot shield volcano features a vast, rust-red caldera dotted with colorful volcanic cinder cones above the clouds.',
    photographyTip: 'Morning light casts dramatic shadows across the crater’s terraced cones.',
  },
  {
    name: 'Kīlauea Caldera & Hawaiʻi Volcanoes National Park',
    category: 'Volcano',
    lat: 19.4069,
    lon: -155.2834,
    litAtNight: false,
    summary: 'One of Earth’s most active volcanic calderas, surrounded by dark basalt lava flows, Halemaʻumaʻu crater, and emerald rainforest.',
    photographyTip: 'Look for the vast dark collapse pit and sweeping lava rivers toward the sea.',
  },
  {
    name: 'Waimea Canyon State Park',
    category: 'Canyon',
    lat: 22.0545,
    lon: -159.6645,
    litAtNight: false,
    summary: 'The "Grand Canyon of the Pacific" carves 3,000-foot crimson and emerald gorges across western Kauaʻi.',
    photographyTip: 'Afternoon sun lights up the red canyon walls and cascading waterfalls.',
  },
  {
    name: 'Nā Pali Coast State Wilderness Park',
    category: 'Coastline',
    lat: 22.1835,
    lon: -159.644,
    litAtNight: false,
    summary: 'Razor-sharp 4,000-foot fluted emerald sea cliffs plunge straight into turquoise Pacific surf along Kauaʻi’s wild northwest shore.',
    photographyTip: 'Trace the pleated cathedral valleys meeting secluded golden coves.',
  },
  {
    name: 'Grand Canyon & Colorado River Gorge',
    category: 'Canyon',
    lat: 36.1069,
    lon: -112.1129,
    litAtNight: false,
    summary: 'Mile-deep terracotta canyon walls and the winding Colorado River cut dramatically across northern Arizona.',
    photographyTip: 'Morning and late-afternoon sun casts deep crimson shadows inside the inner gorge.',
  },
  {
    name: 'Monument Valley & Red Rock Buttes',
    category: 'Canyon',
    lat: 36.998,
    lon: -110.098,
    litAtNight: false,
    summary: 'Iconic sandstone mittens and mesas rise straight out of the desert floor along the Utah–Arizona border.',
    photographyTip: 'Scan the red desert plateau for tall isolated shadows stretching across the valley.',
  },
  {
    name: 'Mount Rainier & Cascade Volcanoes',
    category: 'Mountain',
    lat: 46.8523,
    lon: -121.7603,
    litAtNight: false,
    summary: 'Glacier-draped 14,411 ft Mount Rainier towers above Puget Sound and the Cascade Range on Pacific Northwest departures and arrivals.',
    photographyTip: 'Often rises cleanly above low coastal marine decks — look slightly above the horizon.',
  },
  {
    name: 'Washington DC National Mall & Potomac',
    category: 'Monument',
    lat: 38.8895,
    lon: -77.0353,
    litAtNight: true,
    summary: 'The Washington Monument, Lincoln Memorial, and Capitol dome line up cleanly along the curving Potomac River.',
    photographyTip: 'Best seen below 5,000 ft on Potomac River visual approaches.',
  },
  {
    name: 'Boston Harbor & Cape Cod',
    category: 'Coastline',
    lat: 42.345,
    lon: -70.96,
    litAtNight: true,
    summary: 'Harbor islands, downtown Boston piers, and the sweeping hook of Cape Cod stretch into Massachusetts Bay.',
    photographyTip: 'Clear coastal sightlines appear immediately during climb-out over the harbor.',
  },
  {
    name: 'Miami Beach & Biscayne Bay',
    category: 'Coastline',
    lat: 25.7907,
    lon: -80.13,
    litAtNight: true,
    summary: 'Turquoise shallow sandbars, barrier islands, and glowing beachfront high-rises line South Florida’s Atlantic coast.',
    photographyTip: 'Midday sun turns Biscayne Bay and the Florida Keys reefs bright aquamarine.',
  },
  {
    name: 'Southern Greenland Ice Sheet & Fjords',
    category: 'Glacier',
    lat: 61.2,
    lon: -45.5,
    litAtNight: false,
    summary: 'Jagged dark coastal peaks give way to the blinding-white Greenland icecap and iceberg-filled fjords on transatlantic crossings.',
    photographyTip: 'Sunglasses or a polarizer helps cut glare off the bright glacier sheet.',
  },
  {
    name: 'Swiss Alps & Mont Blanc Massif',
    category: 'Mountain',
    lat: 46.02,
    lon: 7.75,
    litAtNight: false,
    summary: 'Snow-covered Alpine ridges, glacial valleys, and sharp Matterhorn-style peaks span the heart of Europe.',
    photographyTip: 'Sit forward of the wing for crisp high-altitude ridge profiles.',
  },
  {
    name: 'Mount Fuji & Suruga Bay',
    category: 'Volcano',
    lat: 35.3606,
    lon: 138.7274,
    litAtNight: false,
    summary: 'Japan’s symmetrical snow-capped volcanic cone rises dramatically beside Suruga Bay on Tokyo approaches and departures.',
    photographyTip: 'Morning flights offer the clearest air before afternoon clouds build around the summit.',
  },
  {
    name: 'Delaware Water Gap & Pocono Ridges',
    category: 'Mountain',
    lat: 40.968,
    lon: -75.142,
    litAtNight: false,
    summary: 'The Delaware River slices cleanly through the forested Appalachian ridge of the Kittatinny Mountains west of New York.',
    photographyTip: 'Look down-angle for the deep S-shaped notch carved through the dark green mountain crest.',
  },
  {
    name: 'Finger Lakes Glacial Valleys',
    category: 'Waterway',
    lat: 42.68,
    lon: -76.82,
    litAtNight: false,
    summary: 'Eleven long, parallel glacial lakes — led by Seneca and Cayuga — cut deep blue streaks across rolling upstate New York hills.',
    photographyTip: 'Easy to spot even from 37,000 ft; the parallel lake fingers glint cleanly in afternoon sun.',
  },
  {
    name: 'Niagara Falls & Lake Erie Gorge',
    category: 'Waterway',
    lat: 43.0828,
    lon: -79.0742,
    litAtNight: true,
    summary: 'Where Lake Erie narrows into the Niagara River, Horseshoe and American Falls carve a white spray notch in clear weather—and glow floodlit after dark.',
    photographyTip: 'Scan the narrow river bend connecting the two eastern Great Lakes.',
  },
  {
    name: 'Detroit & Windsor Riverfront',
    category: 'Skyline',
    lat: 42.3314,
    lon: -83.0458,
    litAtNight: true,
    summary: 'Twin downtown riverfronts and the Ambassador Bridge straddle the curving Detroit River corridor between Lakes Erie and Huron.',
    photographyTip: 'Look straight down-side as the shoreline curve enters Michigan.',
  },
  {
    name: 'Lake Michigan & Chicago Shoreline',
    category: 'Skyline',
    lat: 41.8827,
    lon: -87.6233,
    litAtNight: true,
    summary: 'Chicago’s lakefront high-rises trace the turquoise-to-deep-blue shallows along southern Lake Michigan.',
    photographyTip: 'Glance along the straight waterfront edge where urban blocks meet open water.',
  },
  {
    name: 'Milwaukee Harbor & Hoan Bridge',
    category: 'Coastline',
    lat: 43.025,
    lon: -87.895,
    litAtNight: true,
    summary: 'Descending off Lake Michigan opens clear views of Milwaukee’s harbor breakwater, the Art Museum’s white wings, and the Hoan Bridge.',
    photographyTip: 'Waterfront landmarks appear crispest below 10,000 ft on final.',
  },
  {
    name: 'Rocky Mountain Front Range',
    category: 'Mountain',
    lat: 39.8,
    lon: -105.65,
    litAtNight: false,
    summary: 'Snow-dusted fourteeners rise abruptly out of the western Great Plains along the Continental Divide.',
    photographyTip: 'Morning and late-afternoon light carves deep relief into eastern ridges.',
  },
  {
    name: 'Sierra Nevada & Lake Tahoe',
    category: 'Mountain',
    lat: 39.0968,
    lon: -120.0324,
    litAtNight: false,
    summary: 'Cobalt-blue Lake Tahoe sits cupped inside snow-lined Sierra granite peaks along transcontinental crossings.',
    photographyTip: 'Look down gently during cruise; Tahoe’s deep blue stands out against surrounding snow.',
  },
  {
    name: 'Golden Gate & San Francisco Bay',
    category: 'Coastline',
    lat: 37.8199,
    lon: -122.4783,
    litAtNight: true,
    summary: 'Fog banks or bright blue Pacific surf sweep beneath the Golden Gate span and the Marin Headlands.',
    photographyTip: 'Best framed during climb-out or descent below 18,000 ft.',
  },
  {
    name: 'Cascade Volcanoes & Puget Sound',
    category: 'Volcano',
    lat: 46.8523,
    lon: -121.7603,
    litAtNight: false,
    summary: 'Glacier-cloaked Mount Rainier and Puget Sound’s emerald islands dominate the Pacific Northwest horizon.',
    photographyTip: 'Even above mid-level clouds, Mount Rainier’s summit cone pokes clean into sunlight.',
  },
  {
    name: 'Inside Passage Fjords & Glaciers',
    category: 'Glacier',
    lat: 57.6,
    lon: -134.8,
    litAtNight: false,
    summary: 'Tidewater glaciers, spruce-covered islands, and deep coastal fjords stretch endlessly beneath the Alaska corridor.',
    photographyTip: 'Watch for milky blue glacial meltwater rivers winding into dark seawater.',
  },
  {
    name: 'Aleutian Volcanic Arc',
    category: 'Volcano',
    lat: 53.89,
    lon: -166.54,
    litAtNight: false,
    summary: 'Snow-ringed volcanic cones curve across the Bering Sea edge along North Pacific flights.',
    photographyTip: 'On clear crossings, isolated smoking calderas stand out sharply above cloud decks.',
  },
  {
    name: 'Mount Fuji & Tokyo Bay',
    category: 'Volcano',
    lat: 35.3606,
    lon: 138.7274,
    litAtNight: false,
    summary: 'Japan’s iconic symmetrical cone rises above Suruga Bay just southwest of the Tokyo approach path.',
    photographyTip: 'Clear winter mornings give crystal-sharp views of Fuji’s snow cap.',
  },
  {
    name: 'Swiss Alps & Rhine Gorge',
    category: 'Mountain',
    lat: 46.8,
    lon: 8.4,
    litAtNight: false,
    summary: 'Jagged glaciated Alpine ridges, turquoise valleys, and snowy passes unfold before descending into Central Europe.',
    photographyTip: 'Sit forward of the wing edge to capture long valleys without wingtip blur.',
  },
  {
    name: 'Irish Sea & Southern Coastline',
    category: 'Coastline',
    lat: 51.85,
    lon: -4.9,
    litAtNight: false,
    summary: 'Green cliff headlands, tidal estuaries, and coastal villages announce landfall on North Atlantic crossings.',
    photographyTip: 'Look early during descent when breaks open through Atlantic cloud layers.',
  },
  {
    name: 'Florida Keys & Turquoise Shallows',
    category: 'Island',
    lat: 24.71,
    lon: -81.09,
    litAtNight: false,
    summary: 'Shallow turquoise coral banks and slender island bridges arc southwestward from Biscayne Bay.',
    photographyTip: 'Midday sunlight makes coral channels glow bright aquamarine.',
  },
  {
    name: 'Gateway Arch & Mississippi Riverfront',
    category: 'Monument',
    lat: 38.6247,
    lon: -90.1848,
    litAtNight: true,
    summary: 'The 630-ft stainless steel Gateway Arch and Busch Stadium gleam along the Mississippi River curve in downtown St. Louis.',
    photographyTip: 'Look for the bright metallic glint and long shadow cast across the riverfront park.',
  },
  {
    name: 'Citi Field & Arthur Ashe Stadium',
    category: 'Monument',
    lat: 40.7536,
    lon: -73.8458,
    litAtNight: true,
    summary: 'On LaGuardia climb-outs and approaches, Citi Field, Arthur Ashe Stadium, and the Flushing Meadows Unisphere sit directly below the wing.',
    photographyTip: 'Keep your camera ready right below 2,500 ft — the green diamond and blue tennis courts pop instantly.',
  },
  {
    name: 'SoFi Stadium & Santa Monica Coast',
    category: 'Monument',
    lat: 33.9535,
    lon: -118.339,
    litAtNight: true,
    summary: 'Approaching LAX passes directly beside SoFi Stadium’s sweeping white canopy roof with the Pacific shoreline just ahead.',
    photographyTip: 'On final descent into LAX, look down-angle just 2 minutes before touchdown.',
  },
  {
    name: 'Wrigley Field & Chicago Lakefront',
    category: 'Monument',
    lat: 41.9484,
    lon: -87.6553,
    litAtNight: true,
    summary: 'Iconic Wrigley Field, Navy Pier, and the emerald Lake Michigan shoreline line up beneath Chicago arrivals and departures.',
    photographyTip: 'Evening approaches light up the ballpark and Lake Shore Drive in crisp grid symmetry.',
  },
  // Showcase Route Landmarks: Norway (BOO -> SVJ), New Zealand (AKL -> ZQN), Hawaii (HNL -> LIH)
  {
    name: 'Saltfjorden & Bodø Harbor',
    category: 'Coastline',
    lat: 67.288,
    lon: 14.32,
    litAtNight: true,
    summary: 'Deep blue Arctic fjord waters and Bodø’s harbor breakwater unfold immediately on the initial climb-out bank.',
    photographyTip: 'Look down-left immediately after wheels-up over Saltfjorden.',
  },
  {
    name: 'Saltstraumen & Børvasstindan Range',
    category: 'Mountain',
    lat: 67.205,
    lon: 14.68,
    litAtNight: false,
    summary: 'Sharp snow-dusted alpine ridges rise inland from Saltstraumen’s swirling tidal maelstrom on the mainland side.',
    photographyTip: 'Look immediately after takeoff for the jagged Børvasstindan alpine wall.',
  },
  {
    name: 'Landegode Island & Lighthouse',
    category: 'Island',
    lat: 67.425,
    lon: 14.375,
    litAtNight: false,
    summary: 'A dramatic craggy Arctic pyramid island and lighthouse rise straight out of Vestfjorden north of Bodø.',
    photographyTip: 'Watch for Landegode island framed cleanly over open Arctic water.',
  },
  {
    name: 'Steigen Coast & Hamarøyskaftet Peak',
    category: 'Mountain',
    lat: 67.92,
    lon: 15.32,
    litAtNight: false,
    summary: 'Rugged mainland fjords and the pointed granite spire of Hamarøyskaftet line the eastern horizon across Vestfjorden.',
    photographyTip: 'Clear Arctic days reveal Hamarøyskaftet’s unmistakable granite horn on the right.',
  },
  {
    name: 'Reine & Hamnøy Fishing Villages',
    category: 'Coastline',
    lat: 67.932,
    lon: 13.089,
    litAtNight: true,
    summary: 'Iconic red rorbuer fishing cabins perch on rocky islets beneath sheer granite spires along southern Lofoten.',
    photographyTip: 'Scan left across Vestfjorden for the jagged silhouette of Olstinden and Reinebringen.',
  },
  {
    name: 'Henningsvær Village & Lofoten Wall',
    category: 'Mountain',
    lat: 68.153,
    lon: 14.203,
    litAtNight: true,
    summary: 'Sheer 3,000-ft granite spires of the Lofoten Wall rise vertically above Henningsvær’s island fishing harbor and soccer pitch.',
    photographyTip: 'Keep your camera ready for uninterrupted views of the jagged Arctic sea wall.',
  },
  {
    name: 'Vågakallen Peak & Kabelvåg',
    category: 'Mountain',
    lat: 68.215,
    lon: 14.43,
    litAtNight: true,
    summary: 'The towering King of Lofoten peak rises directly above Kabelvåg’s wooden cathedral and sheltered fjord coves.',
    photographyTip: 'Stay ready below 3,000 ft on the Left as Vågakallen fills the window.',
  },
  {
    name: 'Svolvær Harbor & Svolværgeita',
    category: 'Coastline',
    lat: 68.248,
    lon: 14.565,
    litAtNight: true,
    summary: 'Tight fishing harbors, red rorbuer cabins, and the twin-horned Svolvær Goat pinnacle frame final descent into Helle.',
    photographyTip: 'Final approach skims past granite walls and turquoise channels seconds before touchdown.',
  },
  {
    name: 'Manukau Harbour & Rangitoto Island',
    category: 'Coastline',
    lat: -37.04,
    lon: 174.66,
    litAtNight: true,
    summary: 'Departing Auckland reveals Manukau Harbour’s turquoise tidal flats, volcanic cones, and downtown’s Sky Tower.',
    photographyTip: 'Look out immediately after liftoff before climbing south along the coast.',
  },
  {
    name: 'Waikato River Mouth & Black-Sand Coast',
    category: 'Waterway',
    lat: -37.38,
    lon: 174.71,
    litAtNight: false,
    summary: 'Winding river bends carve into dramatic iron-rich black-sand Tasman surf beaches along the North Island west coast.',
    photographyTip: 'Watch the striking aerial contrast between braided river silt and dark sand.',
  },
  {
    name: 'Mount Taranaki Volcanic Cone',
    category: 'Volcano',
    lat: -39.2968,
    lon: 174.0634,
    litAtNight: false,
    summary: 'New Zealand’s textbook symmetrical snow-dusted volcanic cone rises dramatically out of a circular green rainforest ring.',
    photographyTip: 'Look left out the A window as you track south down the North Island.',
  },
  {
    name: 'Tongariro Volcanic Plateau',
    category: 'Volcano',
    lat: -39.28,
    lon: 175.56,
    litAtNight: false,
    summary: 'Mounts Ruapehu, Ngauruhoe, and Tongariro form a dramatic snow-capped volcanic trio inland across the central plateau.',
    photographyTip: 'On clear crossings, all three volcanic cones align cleanly on the horizon.',
  },
  {
    name: 'Cook Strait & Marlborough Sounds',
    category: 'Coastline',
    lat: -41.15,
    lon: 174.05,
    litAtNight: false,
    summary: 'Drowned emerald fjord valleys and bright turquoise islands mark the crossing from the North to the South Island.',
    photographyTip: 'Branching sea-valleys make this one of New Zealand’s most photogenic cruise stretches.',
  },
  {
    name: 'Farewell Spit & Golden Bay',
    category: 'Coastline',
    lat: -40.54,
    lon: 172.92,
    litAtNight: false,
    summary: 'A 20-mile curving golden sandbar hooks gracefully into the Tasman Sea at the northwestern tip of the South Island.',
    photographyTip: 'Scan along the coastline to catch the entire sweeping sand arc.',
  },
  {
    name: 'Lake Tekapo & Lake Pukaki',
    category: 'Waterway',
    lat: -44.08,
    lon: 170.21,
    litAtNight: false,
    summary: 'Intense milky-turquoise glacial lakes fed by alpine rock flour glow brilliantly along the Southern Alps foothills.',
    photographyTip: 'Notice the surreal electric-cyan glacial water against dry golden tussock.',
  },
  {
    name: 'Aoraki / Mount Cook & Tasman Glacier',
    category: 'Glacier',
    lat: -43.595,
    lon: 170.142,
    litAtNight: false,
    summary: 'New Zealand’s highest peak (12,218 ft) towers over the 17-mile Tasman Glacier and braided alpine rivers.',
    photographyTip: 'Front-lit afternoon sun makes snowfields and glacial ice ridges pop sharply.',
  },
  {
    name: 'Franz Josef & Fox Glaciers',
    category: 'Glacier',
    lat: -43.465,
    lon: 170.185,
    litAtNight: false,
    summary: 'Twin rivers of blue glacial ice descend steeply from the Southern Alps straight toward emerald West Coast rainforest.',
    photographyTip: 'Look directly down the steep glacial icefalls toward the Tasman Sea.',
  },
  {
    name: 'Milford Sound & Mount Aspiring',
    category: 'Glacier',
    lat: -44.52,
    lon: 168.45,
    litAtNight: false,
    summary: 'Sharp Matterhorn-like Mount Aspiring and sheer Fiordland walls slice toward Milford Sound off the western horizon.',
    photographyTip: 'Look across Mount Aspiring and glacial lakes Wānaka and Hāwea during descent.',
  },
  {
    name: 'The Remarkables & Lake Wakatipu',
    category: 'Mountain',
    lat: -45.055,
    lon: 168.81,
    litAtNight: false,
    summary: 'Queenstown’s famous approach weaves through narrow alpine canyons past turquoise Lake Wakatipu and jagged Remarkables peaks.',
    photographyTip: 'Keep your camera out for the final 10 minutes — ridges rise right beside the wingtips.',
  },
  {
    name: 'Pearl Harbor & Ko Olina Lagoons',
    category: 'Coastline',
    lat: 21.355,
    lon: -158.02,
    litAtNight: true,
    summary: 'Departing Honolulu frames Pearl Harbor’s historic channels, Ford Island, and Ko Olina’s man-made turquoise coves.',
    photographyTip: 'Look left immediately after takeoff for the USS Arizona Memorial and reef shelves.',
  },
  {
    name: 'Waiʻanae Range & Mākaha Coast',
    category: 'Mountain',
    lat: 21.485,
    lon: -158.18,
    litAtNight: false,
    summary: 'Steep fluted green volcanic ridges rise dramatically behind white-sand beaches along Oʻahu’s leeward coast.',
    photographyTip: 'Morning light illuminates the emerald valleys and cobalt Pacific surf lines.',
  },
  {
    name: 'Kaʻena Point & North Shore Reefs',
    category: 'Coastline',
    lat: 21.575,
    lon: -158.28,
    litAtNight: false,
    summary: 'Oʻahu’s rugged westernmost tip sends north and south Pacific swells colliding across remote lava benches.',
    photographyTip: 'Marks the scenic exit from Oʻahu before crossing the deep Kauaʻi Channel.',
  },
  {
    name: 'Poʻipū & Kīpū Kai South Shore',
    category: 'Coastline',
    lat: 21.885,
    lon: -159.43,
    litAtNight: false,
    summary: 'Sun-drenched golden coves, secluded Kīpū Kai beaches, and rugged sea cliffs trace Kauaʻi’s southern coastline.',
    photographyTip: 'Watch Poʻipū’s bright turquoise reefs on southern approaches into Līhuʻe.',
  },
  {
    name: 'Hāʻupu Range & Nāwiliwili Harbor',
    category: 'Coastline',
    lat: 21.935,
    lon: -159.37,
    litAtNight: true,
    summary: 'Jagged emerald peaks of the Hāʻupu range frame Kalapakī Beach, Nāwiliwili breakwater, and cruise harbor on final.',
    photographyTip: 'Keep your lens ready on final approach for Kauaʻi’s emerald sea cliffs.',
  },
  {
    name: 'Mount Waiʻaleʻale & Wailua Falls',
    category: 'Mountain',
    lat: 22.055,
    lon: -159.455,
    litAtNight: false,
    summary: 'Clouds hug Kauaʻi’s emerald central volcanic crater and waterfall-streaked valleys inland behind Līhuʻe.',
    photographyTip: 'Look slightly forward on final descent into LIH for misty ribbons of waterfalls.',
  },
];

function pointToGreatCircleSide(
  oLat: number,
  oLon: number,
  dLat: number,
  dLon: number,
  pLat: number,
  pLon: number,
  trackCoords?: Array<[number, number]>
): { side: 'LEFT' | 'RIGHT' | 'BOTH'; progressPct: number; distMiles: number } {
  const coords =
    trackCoords && trackCoords.length >= 2
      ? trackCoords
      : Array.from({ length: 161 }, (_, i) =>
          slerpGreatCirclePoint([oLon, oLat], [dLon, dLat], i / 160)
        );
  const res = classifySideOverPass(coords, pLat, pLon);
  return {
    side: res.side,
    progressPct: res.progressPct,
    distMiles: Math.max(2, Math.round(res.distMiles)),
  };
}

/**
 * Exact downtown / skyline reference coordinates for major aviation hubs so departure & arrival
 * window sides are computed via true spherical cross-track geometry (never hardcoded guesses!).
 */
const HUB_DOWNTOWN_COORDS: Record<string, { lat: number; lon: number; landmarkLabel?: string }> = {
  JFK: { lat: 40.7484, lon: -73.9857, landmarkLabel: 'Manhattan Skyline' },
  LGA: { lat: 40.7549, lon: -73.9840, landmarkLabel: 'Midtown Manhattan Skyline' },
  EWR: { lat: 40.7128, lon: -74.0060, landmarkLabel: 'Lower Manhattan Skyline' },
  MKE: { lat: 43.0389, lon: -87.8980, landmarkLabel: 'Milwaukee Lakefront & Hoan Bridge' },
  ORD: { lat: 41.8781, lon: -87.6298, landmarkLabel: 'Chicago Loop Skyline' },
  MDW: { lat: 41.8781, lon: -87.6298, landmarkLabel: 'Chicago Loop Skyline' },
  SFO: { lat: 37.8199, lon: -122.4783, landmarkLabel: 'Golden Gate Bridge' },
  LAX: { lat: 34.0522, lon: -118.2437, landmarkLabel: 'Santa Monica Bay & LA Skyline' },
  SEA: { lat: 47.6062, lon: -122.3321, landmarkLabel: 'Puget Sound & Seattle Skyline' },
  HNL: { lat: 21.2619, lon: -157.8059, landmarkLabel: 'Diamond Head & Waikīkī' },
  OGG: { lat: 20.7097, lon: -156.2533, landmarkLabel: 'Haleakalā Slopes & Maui North Shore' },
  KOA: { lat: 19.8207, lon: -155.4681, landmarkLabel: 'Kona Lava Flows & Kohala Coast' },
  ITO: { lat: 19.7297, lon: -155.0900, landmarkLabel: 'Hilo Bay & Mauna Kea Slopes' },
  LIH: { lat: 22.0964, lon: -159.5261, landmarkLabel: 'Nā Pali Coast & Kauaʻi Ridges' },
  MIA: { lat: 25.7825, lon: -80.1304, landmarkLabel: 'Biscayne Bay & Miami Skyline' },
  BOS: { lat: 42.3601, lon: -71.0589, landmarkLabel: 'Boston Harbor & Back Bay Skyline' },
  DCA: { lat: 38.8893, lon: -77.0502, landmarkLabel: 'National Mall & Potomac River' },
  DEN: { lat: 39.7392, lon: -104.9903, landmarkLabel: 'Front Range & Denver Skyline' },
  SLC: { lat: 40.7608, lon: -111.8910, landmarkLabel: 'Wasatch Range & Great Salt Lake' },
  SAN: { lat: 32.7157, lon: -117.1611, landmarkLabel: 'Coronado Bridge & San Diego Bay' },
  LAS: { lat: 36.1147, lon: -115.1728, landmarkLabel: 'Las Vegas Strip & Red Rock Canyon' },
  ANC: { lat: 61.2181, lon: -149.9003, landmarkLabel: 'Cook Inlet & Chugach Peaks' },
  YVR: { lat: 49.2827, lon: -123.1207, landmarkLabel: 'Stanley Park & North Shore Peaks' },
  YYZ: { lat: 43.6426, lon: -79.3871, landmarkLabel: 'CN Tower & Toronto Skyline' },
  LHR: { lat: 51.5074, lon: -0.1278, landmarkLabel: 'River Thames & Central London' },
  CDG: { lat: 48.8584, lon: 2.2945, landmarkLabel: 'Eiffel Tower & Paris Skyline' },
  AMS: { lat: 52.3676, lon: 4.9041, landmarkLabel: 'Amsterdam Canals & North Sea' },
  ZRH: { lat: 47.3769, lon: 8.5417, landmarkLabel: 'Lake Zurich & Swiss Alps' },
  KEF: { lat: 64.1466, lon: -21.9426, landmarkLabel: 'Reykjanes Lava Fields' },
  BOO: { lat: 67.2804, lon: 14.4049, landmarkLabel: 'Bodø Harbor & Saltfjorden' },
  SVJ: { lat: 68.2342, lon: 14.5683, landmarkLabel: 'Svolvær Harbor & Lofoten Peaks' },
  HND: { lat: 35.6329, lon: 139.7753, landmarkLabel: 'Tokyo Bay & Rainbow Bridge' },
  NRT: { lat: 35.4437, lon: 139.8800, landmarkLabel: 'Bōsō Coastline & Tokyo Bay' },
  SYD: { lat: -33.8568, lon: 151.2153, landmarkLabel: 'Sydney Opera House' },
  AKL: { lat: -36.8485, lon: 174.7633, landmarkLabel: 'Auckland Harbour & Rangitoto' },
  ZQN: { lat: -45.0312, lon: 168.6626, landmarkLabel: 'The Remarkables & Lake Wakatipu' },
  GVA: { lat: 46.2088, lon: 6.1559, landmarkLabel: 'Lake Geneva' },
  MXP: { lat: 45.8835, lon: 8.5364, landmarkLabel: 'Lake Maggiore' },
  VCE: { lat: 45.4342, lon: 12.3388, landmarkLabel: 'Venice Lagoon & Grand Canal' },
  SCL: { lat: -33.4172, lon: -70.6067, landmarkLabel: 'Santiago Skyline & High Andes' },
  FTE: { lat: -50.3380, lon: -72.2648, landmarkLabel: 'Lago Argentino & Patagonia Basin' },
  NP: { lat: 82.5018, lon: -62.3481, landmarkLabel: 'Polar Ice Cap & Santa’s Sleigh Launch' },
  WIN: { lat: 42.1081, lon: -87.7359, landmarkLabel: 'Winnetka & McCallister Rooftop (Home Alone)' },
};

/** Computes true spherical LEFT / RIGHT window side for a hub's downtown/landmark along flight bearing. */
function computeHubLandmarkSide(
  airport: AirportInfo,
  flightBearingDeg: number,
  fallbackSide: 'LEFT' | 'RIGHT'
): 'LEFT' | 'RIGHT' {
  const hub = HUB_DOWNTOWN_COORDS[airport.iata];
  if (!hub) return fallbackSide;
  const toCityBearing = initialBearingDeg(airport.lat, airport.lon, hub.lat, hub.lon);
  let rel = ((toCityBearing - flightBearingDeg + 540) % 360) - 180;
  if (rel < -180) rel += 360;
  return rel >= 0 ? 'RIGHT' : 'LEFT';
}

function describeDepartureView(origin: AirportInfo, dest: AirportInfo, bearingDeg: number): {
  name: string;
  category: ScenicPOI['category'];
  side: 'LEFT' | 'RIGHT' | 'BOTH';
  litAtNight: boolean;
  summary: string;
  photographyTip: string;
} {
  if (origin.iata === 'NP') {
    return {
      name: 'Polar Ice Cap & Santa’s Sleigh Launch',
      category: 'Aurora',
      side: 'BOTH',
      litAtNight: true,
      summary:
        'Lifting off Reindeer Runway 12-25 across the frozen Arctic ice shelf reveals starlit sea-ice ridges and glowing emerald aurora overhead.',
      photographyTip: 'Look straight ahead for Rudolph’s beacon cutting through the polar night.',
    };
  }
  if (origin.iata === 'JFK') {
    const side = computeHubLandmarkSide(origin, bearingDeg, 'RIGHT');
    return {
      name: 'Manhattan Skyline',
      category: 'Skyline',
      side,
      litAtNight: true,
      summary: `Climbing out of JFK opens sweeping views of Midtown and Lower Manhattan towers across New York Harbor off the ${side.toLowerCase()} wing.`,
      photographyTip: 'Sit ahead of the wing right after liftoff for crisp skyline silhouettes.',
    };
  }
  if (origin.iata === 'LGA') {
    const side = computeHubLandmarkSide(origin, bearingDeg, 'LEFT');
    return {
      name: 'Midtown Manhattan & Hudson River Climb-Out',
      category: 'Skyline',
      side,
      litAtNight: true,
      summary: `Departing LaGuardia quickly puts Central Park, Midtown’s skyscraper spine, and the Hudson River bridges in sharp relief off the ${side.toLowerCase()} window.`,
      photographyTip: 'Keep your camera ready within 90 seconds of wheels-up while banking past Manhattan.',
    };
  }
  if (origin.iata === 'EWR') {
    const side = computeHubLandmarkSide(origin, bearingDeg, 'LEFT');
    return {
      name: 'New York Harbor & Lower Manhattan Climb-Out',
      category: 'Skyline',
      side,
      litAtNight: true,
      summary: `Climbing off Newark frames Newark Bay, the Statue of Liberty, and Lower Manhattan’s tower cluster across the Hudson off the ${side.toLowerCase()} side.`,
      photographyTip: 'Look out immediately after initial climb turns before crossing above coastal haze.',
    };
  }
  if (['HNL', 'OGG', 'KOA', 'ITO', 'LIH'].includes(origin.iata)) {
    const side = computeHubLandmarkSide(origin, bearingDeg, bearingDeg < 180 ? 'RIGHT' : 'LEFT');
    const hubLabel = HUB_DOWNTOWN_COORDS[origin.iata]?.landmarkLabel ?? `${origin.city} Coastline & Volcanic Ridges`;
    return {
      name: hubLabel,
      category: 'Coastline',
      side,
      litAtNight: false,
      summary: `Departing ${origin.city} reveals bright turquoise reef shelves, volcanic headlands, and white surf breaking below the ${side.toLowerCase()} wing.`,
      photographyTip: 'Cup your lens close to the window glass to cut reflections off the sunlit ocean.',
    };
  }
  const coastalCities = [
    'San Francisco',
    'Seattle',
    'Miami',
    'San Diego',
    'Boston',
    'Vancouver',
    'Sydney',
    'Reykjavik',
    'Bodø',
    'Svolvær',
    'Auckland',
    'Līhuʻe',
    'Honolulu',
  ];
  const isCoastal = coastalCities.includes(origin.city);
  const side = computeHubLandmarkSide(origin, bearingDeg, bearingDeg >= 180 ? 'LEFT' : 'RIGHT');
  const hubLabel = HUB_DOWNTOWN_COORDS[origin.iata]?.landmarkLabel;
  return {
    name: hubLabel ?? (isCoastal ? `${origin.city} Waterfront & Bay Climb-Out` : `${origin.city} Skyline Climb-Out`),
    category: isCoastal ? 'Coastline' : 'Skyline',
    side,
    litAtNight: !isCoastal || ['San Francisco', 'Seattle', 'Miami', 'Boston', 'Sydney', 'San Diego'].includes(origin.city),
    summary: `Initial climb above ${origin.city} (${origin.iata}) opens clear low-altitude views over downtown and the surrounding ${isCoastal ? 'harbor and coastline' : 'river and metro grid'} off the ${side.toLowerCase()} wing.`,
    photographyTip: 'Best framed in the first 6 minutes after wheels-up while climbing below 14,000 ft.',
  };
}

function describeArrivalView(origin: AirportInfo, dest: AirportInfo, bearingDeg: number): {
  name: string;
  category: ScenicPOI['category'];
  side: 'LEFT' | 'RIGHT' | 'BOTH';
  litAtNight: boolean;
  summary: string;
  photographyTip: string;
} {
  // Approach bearing near destination (slightly adjusted for great-circle curvature)
  const arrivalHeading = initialBearingDeg(
    slerpGreatCirclePoint([origin.lon, origin.lat], [dest.lon, dest.lat], 0.92)[1],
    slerpGreatCirclePoint([origin.lon, origin.lat], [dest.lon, dest.lat], 0.92)[0],
    dest.lat,
    dest.lon
  );
  if (origin.iata === 'NP' && (dest.iata === 'ORD' || dest.iata === 'WIN')) {
    return {
      name: 'Chicago & North Shore Rooftops · First Stop of Many!',
      category: 'Skyline',
      side: 'BOTH',
      litAtNight: true,
      summary:
        'Gliding south along snow-dusted Lake Michigan past Winnetka’s Home Alone house on Lincoln Avenue into Chicago’s glowing skyline — the first stop of many on Christmas Eve!',
      photographyTip: 'Watch the snowy Lake Michigan bluffs and glowing holiday lights across Chicago before liftoff to the next city.',
    };
  }
  if (dest.iata === 'WIN') {
    return {
      name: 'Winnetka & McCallister Rooftop (Home Alone)',
      category: 'Skyline',
      side: 'BOTH',
      litAtNight: true,
      summary:
        'Gliding south along Lake Michigan’s snow-dusted North Shore brings Winnetka’s glowing holiday streets and the McCallister house on Lincoln Avenue right beneath the sleigh.',
      photographyTip: 'Watch the snowy Lake Michigan bluffs just before touchdown on Lincoln Avenue.',
    };
  }
  if (dest.iata === 'MKE') {
    const side = computeHubLandmarkSide(dest, arrivalHeading, 'RIGHT');
    return {
      name: 'Milwaukee Lakefront & Hoan Bridge Approach',
      category: 'Coastline',
      side,
      litAtNight: true,
      summary: `Descending into Milwaukee sweeps past Lake Michigan’s shoreline, the Art Museum wings, downtown towers, and the Hoan Bridge off the ${side.toLowerCase()} window.`,
      photographyTip: 'Sit ahead of the wing on final descent for crisp lakefront and bridge perspectives.',
    };
  }
  if (dest.iata === 'LGA') {
    const side = computeHubLandmarkSide(dest, arrivalHeading, bearingDeg < 180 ? 'LEFT' : 'RIGHT');
    return {
      name: 'Midtown Manhattan, Citi Field & Flushing Meadows Approach',
      category: 'Skyline',
      side,
      litAtNight: true,
      summary: `Descending into LaGuardia sweeps past Midtown Manhattan, the East River bridges, Arthur Ashe Stadium, and Citi Field seconds before touchdown.`,
      photographyTip: 'Have your camera ready below 3,500 ft — the stadium roofs and skyline fill the frame.',
    };
  }
  if (dest.iata === 'JFK') {
    const side = computeHubLandmarkSide(dest, arrivalHeading, bearingDeg < 180 ? 'LEFT' : 'RIGHT');
    return {
      name: 'South Shore Coastline, Rockaway & NYC Skyline',
      category: 'Coastline',
      side,
      litAtNight: true,
      summary: `Approaching JFK traces Long Island’s barrier beaches, Jamaica Bay wildlife refuge, and the distant Manhattan skyline across New York Harbor.`,
      photographyTip: 'Watch for bright Atlantic surf lines along Jones Beach and Rockaway before turning final.',
    };
  }
  if (dest.iata === 'EWR') {
    const side = computeHubLandmarkSide(dest, arrivalHeading, bearingDeg < 180 ? 'LEFT' : 'RIGHT');
    return {
      name: 'Statue of Liberty & Lower Manhattan Approach',
      category: 'Skyline',
      side,
      litAtNight: true,
      summary: `Descending into Newark frames New York Harbor, the Statue of Liberty, and Lower Manhattan’s towers right across the Hudson.`,
      photographyTip: 'Keep your camera ready for final runway alignment turns below 6,000 ft.',
    };
  }
  const lakeOrCoastal = ['Chicago', 'San Francisco', 'Seattle', 'Boston', 'Miami', 'Honolulu', 'Toronto', 'Tokyo', 'Sydney', 'San Diego'];
  const waterApproach = lakeOrCoastal.includes(dest.city);
  const side = computeHubLandmarkSide(dest, arrivalHeading, bearingDeg >= 180 ? 'RIGHT' : 'LEFT');
  const hubLabel = HUB_DOWNTOWN_COORDS[dest.iata]?.landmarkLabel;
  return {
    name: hubLabel ?? (waterApproach ? `${dest.city} Shoreline & City Approach` : `${dest.city} Skyline & Final Approach`),
    category: waterApproach ? 'Coastline' : 'Skyline',
    side,
    litAtNight: true,
    summary: `Descending into ${dest.city} (${dest.iata}) reveals ${waterApproach ? 'harbors, shorelines, and' : 'regional ridgelines and'} downtown landmarks off the ${side.toLowerCase()} window before touchdown.`,
    photographyTip: 'Views sharpen below 12,000 ft during the final 10 minutes before landing.',
  };
}

/**
 * Physics-based aerial window visibility radius (miles) based on aircraft altitude & landmark scale.
 * Prevents calling out beaches/cliffs on the far side of an island or distant landmarks lost in haze.
 */
export function computeMaxVisibleDistanceMiles(
  category: ScenicPOI['category'],
  altitudeFt: number
): number {
  const alt = Math.max(3000, altitudeFt);
  if (category === 'Mountain' || category === 'Volcano') {
    // High-prominence peaks stay visible from at least 45 miles (up to ~62 mi at cruise)
    return Math.min(62, Math.max(45, alt / 560));
  }
  if (category === 'Glacier' || category === 'Canyon') {
    // High-prominence macro relief: ~22 mi on scenic climb up to ~58 mi at high cruise
    return Math.min(58, Math.max(22, alt / 560));
  }
  if (category === 'Skyline' || category === 'Monument') {
    // Urban & architectural detail: ~8 mi on climb/approach up to ~22 mi at cruise
    return Math.min(22, Math.max(8, alt / 1100));
  }
  // Coastlines, reefs, waterfalls, islands, waterways: ~14 mi on climb up to ~38 mi at cruise
  return Math.min(38, Math.max(14, alt / 820));
}

function estimateCorridorAltitudeFt(
  cruiseAltFt: number,
  progressPct: number,
  durationMinutes: number,
  distanceMiles: number
): number {
  return estimateFlightAltitude(
    { cruiseAltitudeFt: cruiseAltFt, durationMinutes, distanceMiles },
    progressPct
  ).altitudeFt;
}

export type RouteLookupErrorCode =
  | 'UNKNOWN_ORIGIN'
  | 'UNKNOWN_DESTINATION'
  | 'IDENTICAL_AIRPORTS';

export class RouteLookupError extends Error {
  readonly code: RouteLookupErrorCode;

  constructor(code: RouteLookupErrorCode, message: string) {
    super(message);
    this.name = 'RouteLookupError';
    this.code = code;
  }
}

export interface BuildRouteGuideParams {
  flightNumber?: string;
  originQuery: string;
  destinationQuery: string;
  departureDate?: string;
  departureTime?: string;
  seatCode?: string;
  bookingCode?: string;
  aircraftType?: string;
  aircraftCode?: string;
  airlineName?: string;
  routeSourceLabel?: string;
  howWeKnow?: string;
  isRoutePreview?: boolean;
  initialStatus?: FlightRecord['status'];
}

export type RouteGuideBuildResult =
  | { ok: true; flight: FlightRecord; error?: undefined; code?: undefined }
  | { ok: false; flight?: undefined; error: string; code: RouteLookupErrorCode };

export function tryBuildRouteGuideFlight(
  params: BuildRouteGuideParams
): RouteGuideBuildResult {
  try {
    return { ok: true, flight: buildRouteGuideFlight(params) };
  } catch (err: unknown) {
    if (err instanceof RouteLookupError) {
      return { ok: false, error: err.message, code: err.code };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to build route guide.',
      code: 'UNKNOWN_ORIGIN',
    };
  }
}

function formatDepartureLocalLabel(time24: string): string {
  const m = time24.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return time24;
  const h24 = Number(m[1]);
  const min = m[2];
  if (!Number.isFinite(h24) || h24 < 0 || h24 > 23) return time24;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${ampm}`;
}

export function buildRouteGuideFlight(params: BuildRouteGuideParams): FlightRecord {
  const originTrimmed = (params.originQuery || '').trim();
  const destTrimmed = (params.destinationQuery || '').trim();
  const o = findAirport(originTrimmed);
  if (!o) {
    throw new RouteLookupError(
      'UNKNOWN_ORIGIN',
      originTrimmed
        ? `Could not find departure airport "${originTrimmed}". Try a 3-letter IATA code like JFK or SEA.`
        : 'Enter a departure airport (for example, JFK or Seattle).'
    );
  }
  const d = findAirport(destTrimmed);
  if (!d) {
    throw new RouteLookupError(
      'UNKNOWN_DESTINATION',
      destTrimmed
        ? `Could not find arrival airport "${destTrimmed}". Try a 3-letter IATA code like SEA or LHR.`
        : 'Enter a destination airport (for example, SEA or London).'
    );
  }
  if (o.iata.toUpperCase() === d.iata.toUpperCase()) {
    throw new RouteLookupError(
      'IDENTICAL_AIRPORTS',
      `Departure and arrival cannot both be ${o.iata}. Choose two different airports.`
    );
  }

  const trimmedFlightNo = (params.flightNumber || '').trim().toUpperCase();
  const hasRealNo = Boolean(trimmedFlightNo);
  const dateToUse = params.departureDate?.trim() || formatLocalDateISO();
  const timeToUse = params.departureTime?.trim() || '10:30';
  const originTz = resolveAirportTimezone(o.lat, o.lon, o.timezone);
  const destTz = resolveAirportTimezone(d.lat, d.lon, d.timezone);
  const depMs =
    parseFlightIsoTimestamp(`${dateToUse}T${timeToUse}:00`, { ...o, timezone: originTz }) ??
    Date.now();
  const userBookingCode = params.bookingCode?.trim() || undefined;
  const airlineCode = hasRealNo ? trimmedFlightNo.slice(0, 2).toUpperCase() : 'WS';
  const matchedAirline = hasRealNo ? getAirlineByCode(airlineCode) : undefined;

  // Reuse curated corridor waypoints & POIs for matching (origin, destination) pairs (e.g. any KOA->HNL or LGA->MKE flight),
  // while ALWAYS honoring the user's own flight number, airline, date, time, seat, booking code, and aircraft!
  const matchingPreset =
    PRESET_FLIGHTS.find(
      (p) =>
        p.origin.iata === o.iata &&
        p.destination.iata === d.iata &&
        (!hasRealNo || p.flightNumber.replace(/\s+/g, '').toUpperCase() === trimmedFlightNo.replace(/\s+/g, ''))
    ) ??
    PRESET_FLIGHTS.find((p) => p.origin.iata === o.iata && p.destination.iata === d.iata);
  const exactPresetFlightMatch = Boolean(
    matchingPreset &&
      hasRealNo &&
      matchingPreset.flightNumber.replace(/\s+/g, '').toUpperCase() ===
        trimmedFlightNo.replace(/\s+/g, '')
  );
  const resolvedAcCode =
    params.aircraftCode || (exactPresetFlightMatch ? matchingPreset?.aircraftCode : undefined);
  const resolvedAcType =
    params.aircraftType || (exactPresetFlightMatch ? matchingPreset?.aircraftType : undefined);
  const userSeat = parseSeatCode(params.seatCode || '', resolvedAcCode, resolvedAcType);

  if (matchingPreset) {
    const presetArrMs = depMs + matchingPreset.durationMinutes * 60_000;
    const departureTimeISO = formatIsoInTimezone(depMs, originTz);
    const arrivalTimeISO = formatIsoInTimezone(presetArrMs, destTz);
    const arrivalLocalLabel = formatLocalTimeEstimate(presetArrMs, destTz, dateToUse);
    const departureLocalLabel = params.departureTime?.trim()
      ? formatDepartureLocalLabel(timeToUse)
      : params.departureDate?.trim()
      ? 'Anytime'
      : 'Today';
    const daysUntil = Math.max(0, Math.round((depMs - Date.now()) / 86_400_000));

    if (hasRealNo) {
      return {
        ...matchingPreset,
        id: `route-${Date.now()}`,
        flightNumber: trimmedFlightNo,
        airlineName:
          params.airlineName ||
          matchedAirline?.name ||
          (exactPresetFlightMatch ? matchingPreset.airlineName : `${o.iata} → ${d.iata}`),
        airlineCode,
        brandColor: matchedAirline?.color ?? (exactPresetFlightMatch ? matchingPreset.brandColor : '#38BDF8'),
        aircraftType:
          params.aircraftType || (exactPresetFlightMatch ? matchingPreset.aircraftType : '') || '',
        aircraftCode:
          params.aircraftCode || (exactPresetFlightMatch ? matchingPreset.aircraftCode : '') || '',
        registration: undefined,
        origin: o,
        destination: d,
        departureTimeISO,
        arrivalTimeISO,
        departureLocalLabel,
        arrivalLocalLabel,
        dateLabel: params.departureDate?.trim() || formatLocalDateISO(),
        daysUntil,
        bookingCode: userBookingCode,
        status: params.initialStatus ?? 'Scheduled',
        howWeKnow: params.howWeKnow,
        delayIndex: undefined,
        seat: userSeat,
        isRoutePreview: params.isRoutePreview ?? false,
      };
    }
    return {
      ...matchingPreset,
      id: `preview-${Date.now()}`,
      flightNumber: '',
      airlineName: 'Route Preview',
      airlineCode: 'WS',
      brandColor: '#FACC15',
      aircraftType: params.aircraftType || '',
      aircraftCode: params.aircraftCode || '',
      origin: o,
      destination: d,
      departureTimeISO,
      arrivalTimeISO,
      departureLocalLabel,
      arrivalLocalLabel,
      dateLabel: params.departureDate?.trim() || 'Route Preview',
      daysUntil,
      isRoutePreview: true,
      registration: undefined,
      bookingCode: userBookingCode,
      delayIndex: undefined,
      seat: userSeat,
    };
  }

  const miles = Math.max(45, haversineMiles(o.lat, o.lon, d.lat, d.lon));
  const mins = Math.max(40, Math.round((miles / 490) * 60 + 22));
  const cruiseAlt = miles < 250 ? 18000 : miles < 700 ? 31000 : 37000;
  const bearing = initialBearingDeg(o.lat, o.lon, d.lat, d.lon);

  const climbSpec = describeDepartureView(o, d, bearing);
  const arrivalSpec = describeArrivalView(o, d, bearing);

  const trackCoords = buildFlightTrackCoords({
    origin: o,
    destination: d,
    waypoints: [
      { lat: o.lat, lon: o.lon, label: o.iata },
      { lat: d.lat, lon: d.lon, label: d.iata },
    ],
  } as FlightRecord);

  // Find up to 9 real-world landmarks strictly within altitude- & scale-aware aerial line-of-sight.
  // Allow dense iconic hubs (like NYC or Sydney) to surface 2-3 individual sights (e.g. Statue of Liberty + Manhattan Skyline)
  // rather than collapsing everything into one bundled label!
  const climbBaseName = climbSpec.name.toLowerCase();
  const arrivalBaseName = arrivalSpec.name.toLowerCase();
  const corridorCandidates = KNOWN_LANDMARKS.map((lm) => {
    const geom = pointToGreatCircleSide(o.lat, o.lon, d.lat, d.lon, lm.lat, lm.lon, trackCoords);
    const altAtAbeam = estimateCorridorAltitudeFt(cruiseAlt, geom.progressPct, mins, miles);
    const maxVisibleMiles = computeMaxVisibleDistanceMiles(lm.category, altAtAbeam);
    return { lm, ...geom, maxVisibleMiles };
  })
    .filter((item) => {
      const lmLower = item.lm.name.toLowerCase();
      const dupTerminal =
        lmLower.includes(climbBaseName) ||
        climbBaseName.includes(lmLower.split('&')[0].trim()) ||
        lmLower.includes(arrivalBaseName) ||
        arrivalBaseName.includes(lmLower.split('&')[0].trim());
      return (
        item.distMiles <= item.maxVisibleMiles &&
        item.progressPct >= 0.4 &&
        item.progressPct <= 99.6 &&
        !dupTerminal
      );
    })
    .sort((a, b) => a.distMiles / a.maxVisibleMiles - b.distMiles / b.maxVisibleMiles);

  const corridorHits: typeof corridorCandidates = [];
  for (const cand of corridorCandidates) {
    if (corridorHits.length >= 9) break;
    const isNearHub = cand.progressPct <= 14 || cand.progressPct >= 86;
    const minSpacingMi = isNearHub ? 2.0 : miles < 140 ? 4 : 12;
    const tooClose = corridorHits.some(
      (ex) => haversineMiles(ex.lm.lat, ex.lm.lon, cand.lm.lat, cand.lm.lon) < minSpacingMi
    );
    if (!tooClose) corridorHits.push(cand);
  }

  const [midLon, midLat] = slerpGreatCirclePoint([o.lon, o.lat], [d.lon, d.lat], 0.5);

  const enroutePois: ScenicPOI[] =
    corridorHits.length > 0
      ? corridorHits
          .sort((a, b) => a.progressPct - b.progressPct)
          .map((hit, idx) => ({
            id: `poi-enroute-${idx}-${Date.now()}`,
            name: hit.lm.name,
            category: hit.lm.category,
            side: hit.side,
            lat: hit.lm.lat,
            lon: hit.lm.lon,
            progressPct: hit.progressPct,
            etaMinutes: Math.max(8, Math.round((mins * hit.progressPct) / 100)),
            visibilityWindowMin: 6,
            distanceNm: Math.max(4, Math.round(hit.distMiles * 0.87)),
            litAtNight: hit.lm.litAtNight,
            summary: hit.lm.summary,
            photographyTip: hit.lm.photographyTip,
            sourceTag: 'Corridor Analysis' as const,
          }))
      : [
          {
            id: `poi-enroute-mid-${Date.now()}`,
            name: `${o.city} to ${d.city} Mid-Route Crossing`,
            category: Math.abs(midLat) > 55 ? 'Glacier' : 'Mountain',
            side: bearing >= 180 ? 'RIGHT' : 'LEFT',
            lat: midLat,
            lon: midLon,
            progressPct: 50,
            etaMinutes: Math.round(mins * 0.5),
            visibilityWindowMin: 8,
            distanceNm: 15,
            litAtNight: false,
            summary: `Midway across this ${miles.toLocaleString()}-mile flight, cruise altitude near ${cruiseAlt.toLocaleString()} ft opens wide views across cloud layers and regional terrain.`,
            photographyTip: 'Use seats ahead of the wing edge for wide, glare-free views toward the horizon.',
            sourceTag: 'Corridor Analysis',
          },
        ];

  const climbFrac = Math.min(0.08, Math.max(0.008, 12 / Math.max(25, miles)));
  const arrivalFrac = Math.max(0.92, Math.min(0.992, 1 - 12 / Math.max(25, miles)));
  const [fallbackClimbLon, fallbackClimbLat] = slerpGreatCirclePoint([o.lon, o.lat], [d.lon, d.lat], climbFrac);
  const [fallbackArrLon, fallbackArrLat] = slerpGreatCirclePoint([o.lon, o.lat], [d.lon, d.lat], arrivalFrac);

  // Anchor departure & arrival POI pins directly onto real-world downtown/coastline landmark coordinates
  // and project those exact coordinates onto the route so the aircraft is positioned RIGHT BEFORE each landmark!
  const originHub = HUB_DOWNTOWN_COORDS[o.iata];
  const destHub = HUB_DOWNTOWN_COORDS[d.iata];
  const climbLat = originHub ? originHub.lat : fallbackClimbLat;
  const climbLon = originHub ? originHub.lon : fallbackClimbLon;
  const arrLat = destHub ? destHub.lat : fallbackArrLat;
  const arrLon = destHub ? destHub.lon : fallbackArrLon;

  const climbProj = originHub
    ? pointToGreatCircleSide(o.lat, o.lon, d.lat, d.lon, climbLat, climbLon, trackCoords)
    : null;
  const arrProj = destHub
    ? pointToGreatCircleSide(o.lat, o.lon, d.lat, d.lon, arrLat, arrLon, trackCoords)
    : null;

  const climbPct = climbProj
    ? Number(Math.max(1.2, Math.min(9.5, climbProj.progressPct)).toFixed(1))
    : Number(Math.max(1.5, climbFrac * 100).toFixed(1));
  const arrivalPct = arrProj
    ? Number(Math.min(99.3, Math.max(91.0, arrProj.progressPct >= 97 ? Math.max(98.8, arrProj.progressPct) : arrProj.progressPct)).toFixed(1))
    : Number(Math.min(99.0, arrivalFrac * 100).toFixed(1));

  const climbPoi: ScenicPOI = {
    id: `poi-climb-${Date.now()}`,
    name: climbSpec.name,
    category: climbSpec.category,
    side: climbSpec.side,
    lat: climbLat,
    lon: climbLon,
    progressPct: climbPct,
    etaMinutes: Math.max(1, Math.round((mins * climbPct) / 100)),
    visibilityWindowMin: 5,
    distanceNm: climbProj ? Math.max(2, Math.round(climbProj.distMiles * 0.87)) : 6,
    litAtNight: climbSpec.litAtNight,
    summary: climbSpec.summary,
    photographyTip: climbSpec.photographyTip,
    sourceTag: 'Flighty Terrain',
  };

  const arrivalPoi: ScenicPOI = {
    id: `poi-arrival-${Date.now()}`,
    name: arrivalSpec.name,
    category: arrivalSpec.category,
    side: arrivalSpec.side,
    lat: arrLat,
    lon: arrLon,
    progressPct: arrivalPct,
    etaMinutes: Math.max(8, Math.round((mins * arrivalPct) / 100)),
    visibilityWindowMin: 5,
    distanceNm: arrProj ? Math.max(2, Math.round(arrProj.distMiles * 0.87)) : 5,
    litAtNight: arrivalSpec.litAtNight,
    summary: arrivalSpec.summary,
    photographyTip: arrivalSpec.photographyTip,
    sourceTag: 'Flight Deck Scenic',
  };

  const pois: ScenicPOI[] = [climbPoi, ...enroutePois, arrivalPoi].sort(
    (a, b) => a.progressPct - b.progressPct
  );

  // Be optimistic: ensure both Left and Right sides always highlight at least one real takeoff/approach view
  const hasLeftPoi = pois.some((p) => p.side === 'LEFT' || p.side === 'BOTH');
  const hasRightPoi = pois.some((p) => p.side === 'RIGHT' || p.side === 'BOTH');
  if (!hasLeftPoi || !hasRightPoi) {
    const missingSide: 'LEFT' | 'RIGHT' = !hasLeftPoi ? 'LEFT' : 'RIGHT';
    // Anchor on the destination airport's coastal/urban approach point (not offshore ocean!)
    const oppLat = destHub ? (destHub.lat + d.lat) * 0.5 : d.lat;
    const oppLon = destHub ? (destHub.lon + d.lon) * 0.5 : d.lon;
    pois.push({
      id: `poi-approach-opp-${Date.now()}`,
      name: `${d.city} Coastline & Regional Approach`,
      category: 'Coastline',
      side: missingSide,
      lat: oppLat,
      lon: oppLon,
      progressPct: Math.min(96, arrivalPct),
      etaMinutes: Math.max(8, Math.round(mins * Math.min(0.96, arrivalFrac))),
      visibilityWindowMin: 4,
      distanceNm: 6,
      litAtNight: true,
      summary: `Even from the ${missingSide.toLowerCase()} window, descending below 8,000 ft into ${d.city} opens crisp views of surrounding shorelines, neighborhoods, and runway approach turns.`,
      photographyTip: 'Look down-angle during final alignment turns below 5,000 ft.',
      sourceTag: 'Corridor Analysis',
    });
    pois.sort((a, b) => a.progressPct - b.progressPct);
  }

  // Actionable Side Recommendation based on landmark distribution + glare geometry
  const leftCount = pois.filter((p) => p.side === 'LEFT' || p.side === 'BOTH').length;
  const rightCount = pois.filter((p) => p.side === 'RIGHT' || p.side === 'BOTH').length;
  const northernHemisphere = (o.lat + d.lat) / 2 >= 15;
  const westbound = bearing > 200 && bearing < 340;
  const eastbound = bearing > 20 && bearing < 160;

  let recommendedSide: 'LEFT' | 'RIGHT';
  let sunlightNote: string;
  let recommendationReason: string;

  if (rightCount > leftCount) {
    recommendedSide = 'RIGHT';
  } else if (leftCount > rightCount) {
    recommendedSide = 'LEFT';
  } else {
    recommendedSide = northernHemisphere && westbound ? 'RIGHT' : 'LEFT';
  }

  if (northernHemisphere && westbound) {
    sunlightNote =
      'Heading west in the northern hemisphere keeps direct sun off the Right windows while lighting up scenery ahead and north.';
  } else if (northernHemisphere && eastbound) {
    sunlightNote =
      'Heading east in the northern hemisphere puts direct daytime glare on Right windows, leaving Left windows calmer and sharper.';
  } else {
    sunlightNote =
      'Low sun angles shift along north-south headings — morning departures favor West-facing windows, while late afternoon favors East-facing seats.';
  }

  const bestSidePois = pois
    .filter((p) => p.side === recommendedSide || p.side === 'BOTH')
    .map((p) => p.name);

  if (recommendedSide === 'RIGHT') {
    recommendationReason = `${
      bestSidePois.length > 0 ? bestSidePois.slice(0, 2).join(' and ') + ' line up on the right side' : 'More route sights face the right side'
    }${westbound && northernHemisphere ? ', with softer northern lighting and less window glare.' : ', giving clearer approach angles.'}`;
  } else {
    recommendationReason = `${
      bestSidePois.length > 0 ? bestSidePois.slice(0, 2).join(' and ') + ' favor the left side' : 'More route sights face the left side'
    }${eastbound && northernHemisphere ? ', avoiding direct southern sun glare across the cabin.' : ', with cleaner sightlines from takeoff to approach.'}`;
  }

  const depHour = parseInt((params.departureTime?.trim() || '10:30').split(':')[0] || '10', 10);
  const isNightDeparture = depHour >= 20 || depHour < 5;

  const scoreSide = (side: 'LEFT' | 'RIGHT'): number => {
    let pts = 3.2;
    let cruiseCount = 0;
    let termBonus = 0;
    const oppSide = side === 'LEFT' ? 'RIGHT' : 'LEFT';
    const oppCruiseCount = pois.filter(
      (p) => p.side === oppSide && p.progressPct > 16 && p.progressPct < 84
    ).length;

    for (const p of pois) {
      const isTerm = p.progressPct <= 16 || p.progressPct >= 84;
      const isCruise = !isTerm && cruiseAlt >= 25000;
      const catW =
        p.category === 'Skyline'
          ? isTerm
            ? 1.65
            : 1.15
          : p.category === 'Volcano' || p.category === 'Glacier' || p.category === 'Canyon'
          ? 1.4
          : p.category === 'Mountain' || p.category === 'Coastline' || p.category === 'Island'
          ? 1.2
          : 0.95;

      let realismW = 1.0;
      if (isNightDeparture) {
        if (!p.litAtNight) realismW = isCruise ? 0.15 : 0.35;
        else if (isCruise && p.category !== 'Skyline') realismW = 0.45;
        else if (isTerm && p.category === 'Skyline') realismW = 1.28;
      } else if (isCruise && (p.category === 'Waterway' || p.category === 'Monument')) {
        realismW = 0.65;
      } else if (isTerm && (p.category === 'Skyline' || p.category === 'Coastline' || p.category === 'Volcano')) {
        realismW = 1.18;
      }

      const proxW = p.distanceNm <= 8 ? 1.05 : p.distanceNm <= 14 ? 0.85 : 0.68;
      const eff = catW * realismW * proxW;
      const isMarqueeTerm =
        isTerm &&
        (p.category === 'Skyline' || p.category === 'Volcano' || p.category === 'Coastline') &&
        (!isNightDeparture || p.litAtNight);

      if (p.side === side) {
        if (isTerm && !isMarqueeTerm) {
          termBonus = Math.min(1.5, termBonus + Math.min(0.8, eff * 0.72));
        } else if (isMarqueeTerm) {
          termBonus = Math.min(2.3, termBonus + Math.min(1.85, eff * 0.95));
          cruiseCount += 0.75;
        } else {
          if (!isNightDeparture || p.litAtNight) cruiseCount += 1;
          pts += eff;
        }
      } else if (p.side === 'BOTH') {
        pts += isTerm ? 0.35 : eff * 0.35;
        if (!isTerm && (!isNightDeparture || p.litAtNight)) cruiseCount += 0.5;
      }
    }
    pts += termBonus;
    if (cruiseCount === 0) pts -= 0.65;
    if (cruiseCount <= 1 && oppCruiseCount >= 3) pts -= 0.55;
    if (!isNightDeparture && northernHemisphere && westbound && side === 'RIGHT') pts += 0.35;
    if (!isNightDeparture && northernHemisphere && eastbound && side === 'LEFT') pts += 0.35;
    return Number(Math.max(2.8, Math.min(9.7, pts)).toFixed(1));
  };

  let leftRating = scoreSide('LEFT');
  let rightRating = scoreSide('RIGHT');
  if (leftRating === rightRating) {
    if (recommendedSide === 'LEFT') leftRating = Number(Math.min(9.7, leftRating + 0.3).toFixed(1));
    else rightRating = Number(Math.min(9.7, rightRating + 0.3).toFixed(1));
  }
  recommendedSide = leftRating >= rightRating ? 'LEFT' : 'RIGHT';

  const shorten = (p: ScenicPOI) =>
    p.name.replace(/\s*\([^)]*\)/g, '').split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0].trim();
  const joinNice = (arr: string[]) =>
    arr.length <= 1
      ? arr[0] || ''
      : arr.length === 2
      ? `${arr[0]} and ${arr[1]}`
      : `${arr.slice(0, -1).join(', ')}, and ${arr[arr.length - 1]}`;

  const composePhaseSummary = (side: 'LEFT' | 'RIGHT', tailNote: string, fallback: string) => {
    const sidePois = pois
      .filter((p) => p.side === side || p.side === 'BOTH')
      .sort((a, b) => a.progressPct - b.progressPct);
    const takeoff = sidePois.find((p) => p.progressPct <= 22);
    const landing = [...sidePois].reverse().find((p) => p.progressPct >= 78 && p.id !== takeoff?.id);
    const cruise = sidePois.find(
      (p) => p.progressPct > 22 && p.progressPct < 78 && p.id !== takeoff?.id && p.id !== landing?.id
    );
    const parts: string[] = [];
    if (takeoff) parts.push(`${shorten(takeoff)} on takeoff`);
    if (cruise) parts.push(`${shorten(cruise)} mid-flight`);
    if (landing) parts.push(`${shorten(landing)} on touchdown`);
    const label = side === 'LEFT' ? 'Left windows' : 'Right windows';
    if (parts.length >= 2) {
      return `${label} frame ${joinNice(parts)} ${tailNote}`;
    }
    const top = sidePois.slice(0, 3).map(shorten);
    return top.length > 0 ? `${label} sweep past ${joinNice(top)} ${tailNote}` : fallback;
  };

  const leftSideSummary = composePhaseSummary(
    'LEFT',
    eastbound && northernHemisphere ? 'in cooler shaded light.' : 'from climb to touchdown.',
    `Left windows open wide horizon views departing ${o.city} toward ${d.city}.`
  );

  const rightSideSummary = composePhaseSummary(
    'RIGHT',
    westbound && northernHemisphere ? 'in cooler shaded light.' : 'from climb to touchdown.',
    `Right windows open wide coastal horizons arriving into ${d.city}.`
  );

  // Clean spherical great-circle flight path (never zig-zag sideways onto off-wing POIs)
  const waypoints = [
    { lat: o.lat, lon: o.lon, label: o.iata },
    { lat: d.lat, lon: d.lon, label: d.iata },
  ];

  const durationLabel = `${Math.floor(mins / 60)}h ${mins % 60}m`;
  const arrMs = depMs + mins * 60_000;
  const departureTimeISO = formatIsoInTimezone(depMs, originTz);
  const arrivalTimeISO = formatIsoInTimezone(arrMs, destTz);
  const arrivalLocalLabel = formatLocalTimeEstimate(arrMs, destTz, dateToUse);
  const daysUntil = Math.max(0, Math.round((depMs - Date.now()) / 86_400_000));

  const flightSlug = hasRealNo ? trimmedFlightNo.replace(/\s+/g, '') : '';
  const trustedSources = [
    {
      title: hasRealNo
        ? `FlightAware · ${trimmedFlightNo} (${o.icao}–${d.icao})`
        : `FlightAware · ${o.iata} → ${d.iata} Routes`,
      url: hasRealNo
        ? `https://www.flightaware.com/live/flight/${encodeURIComponent(flightSlug)}`
        : `https://www.flightaware.com/live/findflight?origin=${encodeURIComponent(o.icao)}&destination=${encodeURIComponent(d.icao)}`,
    },
    {
      title: hasRealNo
        ? `Flightradar24 · ${trimmedFlightNo} History`
        : `Flightradar24 · ${o.iata} Routes`,
      url: hasRealNo
        ? `https://www.flightradar24.com/data/flights/${encodeURIComponent(flightSlug.toLowerCase())}`
        : `https://www.flightradar24.com/data/airports/${encodeURIComponent(o.iata.toLowerCase())}/routes`,
    },
    {
      title: `Google · ${o.iata} to ${d.iata} Best Side`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`${o.iata} to ${d.iata} best side of plane scenic flight path`)}`,
    },
  ];

  return {
    id: `${hasRealNo ? 'flight' : 'preview'}-${Date.now()}`,
    flightNumber: hasRealNo ? trimmedFlightNo : '',
    airlineName: hasRealNo ? params.airlineName || matchedAirline?.name || `${airlineCode} Airlines` : 'Route Preview',
    airlineCode,
    brandColor: hasRealNo ? matchedAirline?.color ?? '#0A84FF' : '#FACC15',
    aircraftType: params.aircraftType || '',
    aircraftCode: params.aircraftCode || '',
    isRoutePreview: params.isRoutePreview ?? !hasRealNo,
    origin: o,
    destination: d,
    departureTimeISO,
    arrivalTimeISO,
    departureLocalLabel: params.departureTime?.trim()
      ? formatDepartureLocalLabel(timeToUse)
      : params.departureDate?.trim()
      ? 'Anytime'
      : 'Today',
    arrivalLocalLabel,
    dateLabel: params.departureDate?.trim() || 'Route Preview',
    daysUntil,
    durationMinutes: mins,
    distanceMiles: miles,
    cruiseAltitudeFt: cruiseAlt,
    cruiseSpeedMph: 515,
    bookingCode: userBookingCode,
    status: params.initialStatus ?? 'Scheduled',
    howWeKnow: params.howWeKnow,
    airwaySummary: `${o.iata} → ${d.iata} · ${miles.toLocaleString()} mi`,
    trustedSources,
    seat: userSeat,
    waypoints,
    pois,
    aiOverview: {
      generalSummary: `This ${durationLabel} flight covers ${miles.toLocaleString()} miles between ${o.city} (${o.iata}) and ${d.city} (${d.iata}) along a ${bearing > 180 ? 'westbound' : 'eastbound'} path.`,
      leftSideSummary,
      rightSideSummary,
      leftRating,
      rightRating,
      recommendedSide,
      recommendationReason,
      sunlightNote,
      bestMomentTitle: pois[pois.length - 1]?.name || `${d.city} Approach`,
      generatedAt: new Date().toISOString(),
    },
    offlinePackDownloaded: true,
    alertsEnabled: true,
  };
}
