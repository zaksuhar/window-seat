import type { FlightRecord, RouteOverview, ScenicPOI, WindowSide } from '../types/flight';
import { SCENIC_WEIGHTS } from '../config/scenicWeights';
import { estimateFlightAltitude } from './altitude';
import {
  buildFlightTrackCoords,
  classifySideOverPass,
  computeBearingDeg,
  destinationPointNm,
  getPlanePosition,
} from './flightTrack';
import {
  computeContinuousTerrainRelief,
  findTerrainOccludedPoiIds,
  predictWindDrivenApproachGlobal,
  type ContinuousTerrainRelief,
  type WindApproachPrediction,
} from './aerialPhysics';
import {
  predictGlobalRunwayView,
  queryCorridorGeodata,
  type CorridorGeodataResult,
  type GlobalRunwayPrediction,
} from './geoDataLoader';
import { computeMaxVisibleDistanceMiles, haversineMiles } from './routePlanner';
import {
  buildOfflineFallbackWeather,
  computeRouteSunGlare,
  computeSunElevationDeg,
  evaluatePoiVisibility,
  getCrossingTimestampMs,
  type RouteWeatherReport,
} from './visibility';
import { fetchOriginDestMetars, type AuroraForecast } from './liveTelemetry';
import { BAD_AERIAL_IMAGE_RX, cleanAerialDisplayTitle } from './aerialCuration';

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const LIVE_CACHE_PREFIX = 'ws_live_intel_v8_';
const memoryIntelCache = new Map<string, ScenicPOI[]>();

export const MIN_WIKI_PAGEVIEWS_14D = 300;

export function sumWikiPageviews(pageviews?: Record<string, number | null>): number {
  if (!pageviews) return 0;
  let total = 0;
  for (const views of Object.values(pageviews)) {
    if (typeof views === 'number' && Number.isFinite(views) && views > 0) {
      total += views;
    }
  }
  return total;
}

export function meetsWikiPageviewThreshold(
  pageviews?: Record<string, number | null>,
  minViews = MIN_WIKI_PAGEVIEWS_14D
): boolean {
  return sumWikiPageviews(pageviews) >= minViews;
}

interface WikiGeoPage {
  pageid: number;
  title: string;
  coordinates?: Array<{ lat: number; lon: number }>;
  thumbnail?: { source: string; width?: number; height?: number };
  extract?: string;
  pageviews?: Record<string, number | null>;
}

const BLOCKLIST_PATTERNS = [
  /\b(high school|middle school|elementary school|academy|prep school|preparatory)\b/i,
  /\b(church|cathedral of st|chapel|parish|synagogue|mosque|cemetery|graveyard)\b/i,
  /\b(hospital|medical center|clinic|prison|correctional|jail)\b/i,
  /\b(train station|bus station|depot|airport|airfield|heliport|post office|courthouse|city hall|library)\b/i,
  /\b(murder|shooting|massacre|crash|flight \d+|disaster|riot|battle of|election|census)\b/i,
  /\b(list of|unincorporated|township|precinct|ward \d+|district \d+|zip code|area code)\b/i,
  /\b(shopping|mall|plaza|hotel|motel|inn|resort|casino|golf course|country club|restaurant)\b/i,
  /\b(interstate \d+|u\.s\. route|state route|highway \d+|freeway|turnpike|exit \d+)\b/i,
  /\b(historic district|house|mansion|farm|ranch|barn|mill|factory|plant|warehouse)\b/i,
  // Reject street-level statues, war memorials, numbered/local bridges, canal locks, tiny creeks & town parks
  // (NOTE: never block "state park" — iconic scenic parks like Nā Pali Coast & Waimea Canyon are State Parks!)
  /\b(war memorial|soldiers monument|flag monument|veterans memorial|confederate|memorial park|memorial statue|cenotaph|obelisk|plaque|bust of|statue of)\b/i,
  /\b(bridge \d+|bridge no\.|covered bridge|footbridge|pedestrian bridge|railroad bridge|railway bridge|swing bridge|lift bridge|bascule|trestle|overpass|underpass|canal lock|lock \d+)\b/i,
  /\b(creek|brook|branch|run|ditch|drain|pond|swamp|marsh|bog|slough|tributary|county park|city park|neighborhood park|skate park|dog park|trailer park|industrial park|office park|academy park|main street)\b/i,
];

const EXTRACT_REJECT_PATTERNS = [
  /\bis (a|an) (small |former )?(unincorporated|census-designated place|cdp|town|village|hamlet|city|suburb|neighborhood|neighbourhood|borough|municipality|community|settlement|ghost town|county|parish|township|precinct)\b/i,
  /\bis (a|an) (historic )?(hotel|inn|motel|resort|building|house|mansion|church|elementary school|middle school|high school|academy|hospital|museum|restaurant|bar|store|mall|airport|train station)\b/i,
  /\bis (a|an) (historic )?(war memorial|memorial|monument|statue|sculpture|bronze|granite|marble|plaque|fountain|gazebo|bandstand|covered bridge|swing bridge|lift bridge|bascule bridge|truss bridge|vertical-lift bridge|railroad bridge|footbridge|small river|tributary|creek|stream|brook)\b/i,
  /\b\d+\s+(North|South|East|West)?\s*[A-Z][a-z]+\s+(Street|Avenue|Road|Boulevard|Lane|Drive)\b/,
  /\b(was born|was an american|is an american|politician|actor|singer|athlete|footballer|baseball)\b/i,
];

const ICONIC_BRIDGE_OR_MONUMENT_RX =
  /\b(golden gate|brooklyn bridge|verrazzano|george washington bridge|mackinac bridge|hoan bridge|ambassador bridge|chesapeake bay bridge|bay bridge|sydney harbour bridge|tower bridge|oresund|öresund|akashi|millau|forth bridge|sunshine skyway|seven mile bridge|statue of liberty|gateway arch|mount rushmore|monument valley|national monument|space needle|cn tower|eiffel tower|burj khalifa|empire state|one world trade|willis tower|hollywood sign)\b/i;

function isValidAerialPhotoUrl(url?: string): boolean {
  if (!url) return false;
  return !BAD_AERIAL_IMAGE_RX.test(url);
}

interface ScenicClassification {
  category: ScenicPOI['category'];
  score: number;
  litAtNight: boolean;
  macroScale: boolean; // True ONLY for features genuinely visible from 30,000+ ft cruise altitude
  tip: string;
}

export function classifyScenicArticle(title: string, extract: string): ScenicClassification | null {
  // Reject "Town, US-State" titles (e.g. "Volcano, California", "Mountain View, California") while keeping
  // true landmarks/bays that carry a comma suffix (e.g. "Marina Bay, Singapore", "Diamond Head, Hawaii")!
  const hasExplicitLandmarkNoun =
    /\b(bridge|lighthouse|bay|harbor|harbour|canyon|volcano|crater|park|island|dam|falls|waterfall|mountain|peak|reef|strait|peninsula|lagoon|skyline|causeway)\b/i.test(
      title
    );
  if (
    !hasExplicitLandmarkNoun &&
    /,\s*(Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)\b/i.test(
      title
    )
  ) {
    return null;
  }
  // Reject numbered/parenthetical minor infrastructure or disambiguated local creeks (e.g. "Sydenham River (Lake St. Clair)")
  if (/\bbridge\s+\d+\b|\block\s+\d+\b|\bunit\s+\d+\b/i.test(title)) return null;

  for (const rx of BLOCKLIST_PATTERNS) {
    if (rx.test(title)) return null;
  }

  const intro = extract.slice(0, 360);
  for (const rx of EXTRACT_REJECT_PATTERNS) {
    if (rx.test(intro)) return null;
  }

  // Require the intro extract to confirm a real aerial-scale geographic feature or iconic landmark
  const confirmsFeature =
    /\b(volcano|caldera|crater|glacier|fjord|waterfall|canyon|gorge|mesa|butte|mountain|peak|summit|ridge|range|national park|state park|wilderness park|national monument|stadium|ballpark|arena|coliseum|speedway|lighthouse|suspension bridge|cable-stayed bridge|arch bridge|cantilever bridge|causeway|bridge[-–]tunnel|viaduct|skyline|bay|harbor|harbour|cape|peninsula|cliff|headland|coastline|reef|strait|sound|island|atoll|archipelago|lake|reservoir|dam|delta|lagoon|estuary|falls)\b/i.test(
      `${title} ${intro}`
    );
  if (!confirmsFeature) return null;

  // Major suspension, cable-stayed, arch & water-crossing bridges + iconic coastal lighthouses
  if (
    /\b(suspension bridge|cable-stayed bridge|arch bridge|cantilever bridge|bridge[-–]tunnel|causeway|viaduct)\b/i.test(
      `${title} ${intro}`
    ) ||
    (/\bbridge\b/i.test(title) &&
      /\b(spans|crosses|connects|carrying)\b[\s\S]{0,90}\b(river|east river|strait|bay|sound|narrows|harbor|harbour|channel|estuary|lagoon|firth)\b/i.test(
        intro
      )) ||
    (/\b(lighthouse|light)\b/i.test(title) && /\blighthouse\b/i.test(intro))
  ) {
    return {
      category: 'Monument',
      score: 9.25,
      litAtNight: true,
      macroScale: false,
      tip: 'Major illuminated water spans and coastal beacons stand out sharply against dark water during climb-out and approach.',
    };
  }

  if (/\b(volcano|caldera|crater|cinder cone|lava|geyser)\b/i.test(intro)) {
    return {
      category: 'Volcano',
      score: 10,
      litAtNight: false,
      macroScale: true,
      tip: 'Look slightly downward for the summit rim and dark volcanic slopes contrasting with surrounding terrain.',
    };
  }
  if (/\b(natural area reserve|nature preserve|nature reserve|wildlife refuge|marine reserve|marine sanctuary|state park|wilderness park)\b/i.test(`${title} ${intro}`)) {
    return {
      category: 'Coastline',
      score: 9.4,
      litAtNight: false,
      macroScale: true,
      tip: 'Protected parks and preserves stand out as untouched stretches of coastline, lava, or forest from above.',
    };
  }
  if (/\b(glacier|icefield|ice sheet|fjord)\b/i.test(intro)) {
    return {
      category: 'Glacier',
      score: 9.8,
      litAtNight: false,
      macroScale: true,
      tip: 'Bright white glacial tongues and turquoise meltwater valleys stand out cleanly even from cruise altitude.',
    };
  }
  if (/\b(waterfall|falls|cascade|cataract)\b/i.test(title) && /\b(waterfall|falls|cascade)\b/i.test(intro)) {
    const isMegaFalls = /\b(niagara|victoria|iguazu|angel|yosemite|dettifoss|gullfoss)\b/i.test(title);
    return {
      category: 'Coastline',
      score: isMegaFalls ? 9.7 : 9.1,
      litAtNight: isMegaFalls,
      macroScale: isMegaFalls,
      tip: 'Best spotted at lower altitudes on climb-out or approach — recent rainfall makes the white ribbons pop.',
    };
  }
  if (/\b(canyon|gorge|mesa|butte|badlands|ravine|chasm)\b/i.test(intro)) {
    // Reject minor local rafting/kayaking river stretches (e.g. "9.8-mile stretch of...") at cruise altitude
    const isMajorCanyon =
      /\b(grand canyon|bryce|zion|antelope|waimea|columbia river gorge|copper canyon|fish river|canyonlands|black canyon|glenwood|royal gorge|badlands|monument valley|national park|national monument)\b/i.test(
        `${title} ${intro}`
      );
    const isMinorRiverStretch =
      /\b(stretch of|kayak|rafting|whitewater|access|put-in|boating|fishing|trailhead|mile-long|mile long)\b/i.test(
        intro
      );
    if (isMinorRiverStretch && !isMajorCanyon) return null;
    return {
      category: 'Canyon',
      score: isMajorCanyon ? 9.6 : 8.8,
      litAtNight: false,
      macroScale: isMajorCanyon,
      tip: 'Angled morning or late-afternoon sun carves deep dramatic shadows along the canyon walls.',
    };
  }
  if (
    /\b(stadium|swim stadium|aquatic center|ballpark|arena|field|coliseum|speedway|racetrack|university|campus)\b/i.test(title) &&
    /\b(stadium|swim|aquatic|ballpark|arena|baseball|football|tennis|soccer|racing|university|campus)\b/i.test(intro)
  ) {
    return {
      category: 'Monument',
      score: 9.0,
      litAtNight: true,
      macroScale: false, // Distinct geometric footprint best seen on low climb-out or final approach (< 15,000 ft)
      tip: 'Unmistakable geometric arena or campus layout from above — especially striking on climb-outs and final approaches.',
    };
  }
  if (/\b(channel|strait|sound|inlet|braided river|oxbow|salt flat|playa|evaporation pond|sand dunes?|river delta|estuary)\b/i.test(`${title} ${intro}`)) {
    return {
      category: 'Waterway',
      score: 9.3,
      litAtNight: false,
      macroScale: true,
      tip: 'High-contrast water channels, sediment plumes, and shoreline textures shine cleanly even from cruise altitude.',
    };
  }
  if (ICONIC_BRIDGE_OR_MONUMENT_RX.test(title) || /\bnational park\b/i.test(title)) {
    const isParkOrValley = /\b(national park|monument valley)\b/i.test(title);
    return {
      category: isParkOrValley ? 'Mountain' : 'Monument',
      score: 9.3,
      litAtNight: !isParkOrValley,
      macroScale: isParkOrValley,
      tip: isParkOrValley
        ? 'Sweeping protected terrain stands out sharply across clear corridors.'
        : 'Look down-angle on climb-out or final approach as the aircraft passes abeam.',
    };
  }
  if (/\b(mount |mt\.|peak|mountain|summit|ridge|range|alps|sierra|pass)\b/i.test(title)) {
    return {
      category: 'Mountain',
      score: 8.9,
      litAtNight: false,
      macroScale: true,
      tip: 'High-prominence peaks often poke above low cloud decks — scan slightly below the horizon.',
    };
  }
  if (/\b(bay|harbor|harbour|cape|peninsula|cliff|headland|coast|reef|strait|sound|inlet|point)\b/i.test(title)) {
    const isMajorCoast = /\b(bay|cape|peninsula|strait|sound|coast|reef|fjord)\b/i.test(title);
    return {
      category: 'Coastline',
      score: isMajorCoast ? 8.8 : 8.2,
      litAtNight: /\b(harbor|harbour|bay|waterfront)\b/i.test(title),
      macroScale: isMajorCoast,
      tip: 'Watch where shallow turquoise water meets the coastline and headland contours.',
    };
  }
  if (/\b(island|isle|atoll|archipelago|key|cay)\b/i.test(title)) {
    return {
      category: 'Island',
      score: 8.5,
      litAtNight: false,
      macroScale: true,
      tip: 'Islands and surrounding reefs create crisp high-contrast shapes against deeper open water.',
    };
  }
  if (/\b(lake|reservoir|dam|delta|lagoon|estuary)\b/i.test(title)) {
    const isMajorLake = /\b(lake|reservoir|delta|estuary|lagoon)\b/i.test(title);
    return {
      category: 'Waterway',
      score: 8.2,
      litAtNight: false,
      macroScale: isMajorLake,
      tip: 'Water surfaces catch sunlight cleanly, making shorelines and bends easy to trace from cruise altitude.',
    };
  }
  if (/\b(downtown|waterfront|skyline|financial district)\b/i.test(title)) {
    return {
      category: 'Skyline',
      score: 8.4,
      litAtNight: true,
      macroScale: false,
      tip: 'Crisp urban grid by day and bright illuminated skyline at dusk or night.',
    };
  }

  return null;
}

function computeWindowSideForPoint(
  coords: Array<[number, number]>,
  _fallbackPct: number,
  targetLat: number,
  targetLon: number,
  flight?: FlightRecord
): { side: WindowSide; distMiles: number; abeamPct: number; inCone: boolean } {
  const initial = classifySideOverPass(coords, targetLat, targetLon);
  const altFt = flight ? estimateFlightAltitude(flight, initial.progressPct).altitudeFt : undefined;
  const res = altFt !== undefined ? classifySideOverPass(coords, targetLat, targetLon, altFt) : initial;
  return {
    side: res.side,
    distMiles: res.distMiles,
    abeamPct: Math.round(res.progressPct),
    inCone: res.inCone,
  };
}

function computeTrackSignature(coords: Array<[number, number]>): string {
  if (coords.length < 2) return 'empty';
  const q1 = getPlanePosition(coords, 25).pos;
  const mid = getPlanePosition(coords, 50).pos;
  const q3 = getPlanePosition(coords, 75).pos;
  return `${q1[1].toFixed(1)},${q1[0].toFixed(1)}_${mid[1].toFixed(1)},${mid[0].toFixed(1)}_${q3[1].toFixed(1)},${q3[0].toFixed(1)}`;
}

function computeFlightSolarRegime(flight: FlightRecord): 'day' | 'twilight' | 'night' {
  const coords = buildFlightTrackCoords(flight);
  const mid = coords.length >= 2 ? getPlanePosition(coords, 50).pos : [flight.origin.lon, flight.origin.lat];
  const eOrig = computeSunElevationDeg(flight.origin.lat, flight.origin.lon, getCrossingTimestampMs(flight, 5));
  const eMid = computeSunElevationDeg(mid[1], mid[0], getCrossingTimestampMs(flight, 50));
  const eDest = computeSunElevationDeg(flight.destination.lat, flight.destination.lon, getCrossingTimestampMs(flight, 95));
  if (eOrig < -4.5 && eMid < -4.5 && eDest < -4.5) return 'night';
  if (eOrig > 0 && eMid > 0 && eDest > 0) return 'day';
  return 'twilight';
}

function cleanExtract(raw: string | undefined, fallbackTitle: string): string {
  if (!raw) return `${fallbackTitle} sits clearly along your flight corridor.`;
  const cleaned = raw.replace(/\s+/g, ' ').replace(/\([^)]*\)/g, '').trim();
  // Only accept complete sentences that end with terminal punctuation — NEVER allow trailing "..."
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15 && /[.!?]$/.test(s) && !s.endsWith('...') && !s.endsWith('…'));
  if (sentences.length === 0) {
    return `${fallbackTitle} sits clearly along your flight corridor.`;
  }
  const two = sentences.slice(0, 2).join(' ');
  if (two.length <= 210) return two;
  return sentences[0];
}

async function queryWikiGeoPoint(
  lat: number,
  lon: number,
  radiusMeters: number,
  signal: AbortSignal
): Promise<WikiGeoPage[]> {
  const url =
    `${WIKI_API}?action=query&generator=geosearch` +
    `&ggscoord=${lat.toFixed(4)}|${lon.toFixed(4)}` +
    `&ggsradius=${Math.min(10000, Math.max(2000, Math.round(radiusMeters)))}` +
    `&ggslimit=25&prop=coordinates|pageimages|extracts|pageviews&pvipdays=14` +
    `&piprop=thumbnail&pithumbsize=500&exintro=1&explaintext=1&exsentences=2` +
    `&format=json&origin=*`;

  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as { query?: { pages?: Record<string, WikiGeoPage> } };
  if (!data.query?.pages) return [];
  return Object.values(data.query.pages);
}

/**
 * Discovers real geographic landmarks with Wikimedia photos along ANY flight corridor
 * using the free, keyless Wikipedia GeoSearch API.
 */
export async function discoverLiveCorridorPois(
  flight: FlightRecord,
  isOffline: boolean,
  overrideCoords?: Array<[number, number]>
): Promise<ScenicPOI[]> {
  if (isOffline) return [];

  const coords = overrideCoords && overrideCoords.length >= 2 ? overrideCoords : buildFlightTrackCoords(flight);
  if (coords.length < 2) return [];

  const solarRegime = computeFlightSolarRegime(flight);
  const trackSig = computeTrackSignature(coords);
  const cacheKey = `${flight.origin.iata}-${flight.destination.iata}-${solarRegime}-${trackSig}`;
  const mem = memoryIntelCache.get(cacheKey);
  if (mem) return mem;

  try {
    const cachedRaw = sessionStorage.getItem(`${LIVE_CACHE_PREFIX}${cacheKey}`);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as ScenicPOI[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        memoryIntelCache.set(cacheKey, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }

  const miles = Math.max(40, flight.distanceMiles);
  const pctAtMi = (mi: number) => Math.max(1.5, Math.min(45, Number(((mi / miles) * 100).toFixed(1))));
  const dep1 = pctAtMi(4.5);
  const dep2 = pctAtMi(12);
  const arr1 = Number((100 - dep2).toFixed(1));
  const arr2 = Number((100 - dep1).toFixed(1));

  // Sample dense climb-out & approach terminal fixes plus mid-route & off-wing lateral points
  const queryPoints: Array<{ pct: number; lat: number; lon: number }> = [];
  const basePcts =
    miles < 180
      ? [dep1, dep2, 34, 52, 70, arr1, arr2]
      : [dep1, dep2, 22, 38, 54, 70, 84, arr1, arr2];

  for (const pct of basePcts) {
    const { pos, nextPos } = getPlanePosition(coords, pct);
    queryPoints.push({ pct, lat: pos[1], lon: pos[0] });
    // Add lateral off-wing search circles (±9 nm) at mid-climb & mid-approach so coastal craters/bays 8-14 mi off-wing aren't missed
    if (queryPoints.length < 11 && (pct === dep2 || pct === arr1)) {
      const hdg = computeBearingDeg(pos, nextPos);
      const leftPt = destinationPointNm(pos, (hdg + 270) % 360, 8.5);
      const rightPt = destinationPointNm(pos, (hdg + 90) % 360, 8.5);
      queryPoints.push({ pct, lat: leftPt[1], lon: leftPt[0] });
      queryPoints.push({ pct, lat: rightPt[1], lon: rightPt[0] });
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);

  try {
    const results = await Promise.all(
      queryPoints.slice(0, 11).map(async (qp) => {
        try {
          const pages = await queryWikiGeoPoint(qp.lat, qp.lon, 10000, controller.signal);
          return { pct: qp.pct, pages };
        } catch {
          return { pct: qp.pct, pages: [] as WikiGeoPage[] };
        }
      })
    );

    const candidates: Array<{ poi: ScenicPOI; rankScore: number }> = [];
    const seenTitles = new Set<string>();

    for (const { pct, pages } of results) {
      for (const page of pages) {
        const title = page.title?.trim();
        const coord = page.coordinates?.[0];
        if (!title || !coord) continue;
        const normTitle = title.toLowerCase();
        if (seenTitles.has(normTitle)) continue;

        const cls = classifyScenicArticle(title, page.extract ?? '');
        if (!cls) continue;
        if (!meetsWikiPageviewThreshold(page.pageviews)) continue;

        // Require a real photographic thumbnail (reject SVGs, flags, maps, seals)
        const photoUrl = isValidAerialPhotoUrl(page.thumbnail?.source)
          ? page.thumbnail?.source
          : undefined;
        const hasPhoto = Boolean(photoUrl);
        if (!hasPhoto && cls.score < 9.15) continue;

        seenTitles.add(normTitle);
        const { side, distMiles, abeamPct, inCone } = computeWindowSideForPoint(
          coords,
          pct,
          coord.lat,
          coord.lon,
          flight
        );
        if (!inCone) continue;

        // Physics-based altitude & scale filter:
        // Micro-scale landmarks (monuments, stadiums, bridges, small canyons) are NEVER visible at high cruise (> 16,000 ft)!
        const altAtAbeam = estimateFlightAltitude(flight, abeamPct).altitudeFt;
        const isTerminalPhase = abeamPct <= 18 || abeamPct >= 82 || altAtAbeam <= 16000;
        if (!cls.macroScale && (altAtAbeam > 16000 || !isTerminalPhase)) {
          continue;
        }
        // Global night-leg filter: skip unlit dark-terrain Wikipedia discoveries during night crossings
        const crossingTs = getCrossingTimestampMs(flight, abeamPct);
        const sunElevAtCrossing = computeSunElevationDeg(coord.lat, coord.lon, crossingTs);
        if (sunElevAtCrossing < -4.5 && !cls.litAtNight) {
          continue;
        }
        const maxLateralMiles = computeMaxVisibleDistanceMiles(cls.category, altAtAbeam);
        if (distMiles > maxLateralMiles) continue;

        const etaMinutes = Math.max(2, Math.round((flight.durationMinutes * abeamPct) / 100));

        const poi: ScenicPOI = {
          id: `wiki-${page.pageid}`,
          name: cleanAerialDisplayTitle(title),
          category: cls.category,
          side,
          lat: coord.lat,
          lon: coord.lon,
          progressPct: abeamPct,
          etaMinutes,
          visibilityWindowMin: abeamPct <= 12 || abeamPct >= 88 ? 4 : 6,
          distanceNm: Math.max(1, Math.round(distMiles * 0.87)),
          summary: cleanExtract(page.extract, title),
          photographyTip: cls.tip,
          thumbnailUrl: photoUrl,
          litAtNight: cls.litAtNight,
          sourceTag: 'Corridor Analysis',
        };

        const rankScore = cls.score + (hasPhoto ? 1.5 : 0) - Math.min(2, distMiles / 25);
        candidates.push({ poi, rankScore });
      }
    }

    // Pick top 8 geographically spaced discoveries with altitude-adaptive separation
    candidates.sort((a, b) => b.rankScore - a.rankScore);
    const picked: ScenicPOI[] = [];
    for (const c of candidates) {
      if (picked.length >= 8) break;
      const altFt = estimateFlightAltitude(flight, c.poi.progressPct).altitudeFt;
      const minSepMi = altFt < 10000 ? 1.25 : altFt < 22000 ? 5 : 11;
      const tooClose = picked.some(
        (existing) => haversineMiles(existing.lat, existing.lon, c.poi.lat, c.poi.lon) < minSepMi
      );
      if (!tooClose) picked.push(c.poi);
    }

    picked.sort((a, b) => a.progressPct - b.progressPct);
    memoryIntelCache.set(cacheKey, picked);
    try {
      sessionStorage.setItem(`${LIVE_CACHE_PREFIX}${cacheKey}`, JSON.stringify(picked));
    } catch {
      // ignore quota
    }
    return picked;
  } finally {
    clearTimeout(timeout);
  }
}

const GENERIC_POI_TOKENS = new Set([
  'the', 'and', 'of', 'at', 'in', 'to', 'on', 'bay', 'park', 'national', 'state',
  'coast', 'coastline', 'beach', 'skyline', 'island', 'islands', 'mountain', 'mountains',
  'mount', 'lake', 'river', 'harbor', 'harbour', 'bridge', 'canyon', 'crater', 'volcano',
  'reef', 'reefs', 'cliffs', 'lights', 'city', 'point', 'peninsula', 'valley', 'range',
  'downtown', 'midtown', 'north', 'south', 'east', 'west', 'upper', 'lower', 'new', 'san',
  'los', 'saint', 'fort', 'port', 'approach', 'climb', 'out', 'shore', 'lakefront', 'riverfront',
  'far', 'distance', 'illuminated',
]);

function extractDistinctPoiAnchorTokens(rawName: string): {
  norm: string;
  leadPair: string;
  distinctWords: string[];
} {
  const norm = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = norm.split(' ').filter((w) => w.length >= 3);
  const nonThe = words.filter((w) => w !== 'the' && w !== 'lights' && w !== 'of');
  const leadPair = nonThe.length >= 2 ? `${nonThe[0]} ${nonThe[1]}` : nonThe[0] || '';
  const distinctWords = nonThe.filter((w) => w.length >= 4 && !GENERIC_POI_TOKENS.has(w));
  return { norm, leadPair, distinctWords };
}

/**
 * Merges curated/existing POIs with live-discovered landmarks,
 * using altitude-adaptive deduplication & shared-anchor detection so sister bridges coexist
 * while duplicate labels ("Pearl Harbor & Ko Olina" vs "Pearl Harbor & Ford Island") merge cleanly.
 */
export function mergeLivePois(
  existingPois: ScenicPOI[],
  livePois: ScenicPOI[],
  durationMinutes?: number
): ScenicPOI[] {
  const base =
    livePois.length > 0
      ? existingPois.filter((p) => !p.id.startsWith('poi-enroute-mid-'))
      : [...existingPois];
  const merged: ScenicPOI[] = [];

  for (const live of [...base, ...livePois]) {
    if (merged.length >= 12) break;
    const isExistingBase = base.includes(live);
    const isDepCluster = live.progressPct <= 8;
    const isArrCluster = live.progressPct >= 92;
    if (!isExistingBase && isDepCluster) {
      const depSideCount = merged.filter((m) => m.progressPct <= 8 && m.side === live.side).length;
      if (depSideCount >= 3) continue;
    }
    if (!isExistingBase && isArrCluster) {
      const arrSideCount = merged.filter((m) => m.progressPct >= 92 && m.side === live.side).length;
      if (arrSideCount >= 3) continue;
    }

    const isTerminal = live.progressPct <= 14 || live.progressPct >= 86;
    const minSepMi = isTerminal ? 1.25 : live.progressPct <= 22 || live.progressPct >= 78 ? 5 : 10;
    const liveTok = extractDistinctPoiAnchorTokens(live.name);

    const duplicate = merged.some((ex) => {
      const distMi = haversineMiles(ex.lat, ex.lon, live.lat, live.lon);
      if (distMi < minSepMi) return true;
      const exTok = extractDistinctPoiAnchorTokens(ex.name);
      if (exTok.norm === liveTok.norm) return true;
      if (
        exTok.norm.length >= 8 &&
        liveTok.norm.length >= 8 &&
        (exTok.norm.includes(liveTok.norm) || liveTok.norm.includes(exTok.norm))
      ) {
        return true;
      }
      // Merge nearby same-side variants of the exact same place (e.g. "Manhattan Skyline & Central Park" vs "Midtown Manhattan", "Milwaukee Lakefront & Hoan Bridge" vs "Milwaukee Harbor & Hoan Bridge")
      const sameOrCloseSide = ex.side === live.side || distMi < 5.5;
      if (distMi < 18 && sameOrCloseSide) {
        if (exTok.leadPair.length >= 8 && exTok.leadPair === liveTok.leadPair) return true;
        if (liveTok.distinctWords.some((w) => exTok.distinctWords.includes(w))) return true;
      }
      return false;
    });
    if (!duplicate) {
      merged.push(live);
    }
  }

  merged.sort((a, b) => a.progressPct - b.progressPct);
  if (durationMinutes && durationMinutes > 0) {
    let prevEta = 0;
    return merged.map((p) => {
      const rawEta = Math.max(1, Math.min(durationMinutes, Math.round((p.progressPct / 100) * durationMinutes)));
      const monotonicEta = Math.max(prevEta, rawEta);
      prevEta = monotonicEta;
      return monotonicEta === p.etaMinutes ? p : { ...p, etaMinutes: monotonicEta };
    });
  }
  return merged;
}

/**
 * Builds runway-aligned track coordinates when no multi-waypoint observed corridor or live ADS-B track is present,
 * adding realistic 4.5 nm initial climb and 5.5 nm extended final-approach centerline legs.
 */
function buildRunwayAlignedTrackCoords(
  flight: FlightRecord,
  originRunway: GlobalRunwayPrediction | null,
  windApproach: WindApproachPrediction | null
): Array<[number, number]> {
  const base = buildFlightTrackCoords(flight);
  if ((flight.waypoints && flight.waypoints.length >= 5) || base.length < 2) {
    return base;
  }
  const pts: Array<[number, number]> = [[flight.origin.lon, flight.origin.lat]];
  if (originRunway && Number.isFinite(originRunway.runwayHeadingDeg) && flight.distanceMiles >= 50) {
    pts.push(
      destinationPointNm(
        [flight.origin.lon, flight.origin.lat],
        originRunway.runwayHeadingDeg,
        4.5
      )
    );
  }
  for (let pct = 18; pct <= 82; pct += 16) {
    pts.push(getPlanePosition(base, pct).pos);
  }
  if (windApproach && Number.isFinite(windApproach.landingHeadingDeg) && flight.distanceMiles >= 50) {
    const thresholdFix = destinationPointNm(
      [flight.destination.lon, flight.destination.lat],
      (windApproach.landingHeadingDeg + 180) % 360,
      5.5
    );
    pts.push(thresholdFix);
  }
  pts.push([flight.destination.lon, flight.destination.lat]);
  return buildFlightTrackCoords({
    ...flight,
    waypoints: pts.map(([lon, lat]) => ({ lat, lon })),
  });
}

/**
 * Re-projects and validates EVERY POI (including preset POIs!) against the active flight corridor / runway track.
 * Automatically removes off-corridor ghosts (e.g. Niagara Falls when LGA->MKE flies south via PA/OH/IN, or cities
 * past the landing runway threshold) and updates window side, progressPct, and distanceNm to match reality.
 */
export function reprojectAndValidatePoisOnTrack(
  flight: FlightRecord,
  trackCoords: Array<[number, number]>,
  pois: ScenicPOI[]
): ScenicPOI[] {
  if (trackCoords.length < 2) return pois;
  const out: ScenicPOI[] = [];
  for (const poi of pois) {
    if (poi.id.startsWith('ocean-crossing-')) {
      out.push(poi);
      continue;
    }
    const rough = classifySideOverPass(trackCoords, poi.lat, poi.lon);
    const altFt = estimateFlightAltitude(flight, rough.progressPct).altitudeFt;
    const proj = classifySideOverPass(trackCoords, poi.lat, poi.lon, altFt);
    if (!proj.inCone) continue;

    const crossingTs = getCrossingTimestampMs(flight, proj.progressPct);
    const sunElev = computeSunElevationDeg(poi.lat, poi.lon, crossingTs);
    if (sunElev < -5 && poi.litAtNight === false) continue;

    const nightCityCapMi =
      sunElev < -4.5 && poi.litAtNight && poi.category === 'Skyline' && altFt >= 18000 ? 45 : 16;
    const maxVisibleMi = computeMaxVisibleDistanceMiles(poi.category, altFt) * 1.35;
    if (proj.distMiles > Math.max(nightCityCapMi, maxVisibleMi)) continue;

    const etaMinutes = Math.max(
      1,
      Math.min(flight.durationMinutes, Math.round((proj.progressPct / 100) * flight.durationMinutes))
    );
    out.push({
      ...poi,
      side: proj.side,
      progressPct: Number(Math.max(0.5, Math.min(99.5, proj.progressPct)).toFixed(1)),
      distanceNm: Math.max(1, Math.round(proj.distNm)),
      etaMinutes,
    });
  }
  return out;
}

/**
 * Synthesizes honest, distance-calibrated Night City-Light Callouts (e.g. Fort Wayne distant cruise light cluster,
 * South Milwaukee / Oak Creek final-approach lights), daytime sparse-route natural geography highlights, and
 * open-ocean crossing pacing notes.
 */
function buildSupplementalCorridorPois(
  flight: FlightRecord,
  corridorGeo: CorridorGeodataResult | null,
  existingPois: ScenicPOI[]
): ScenicPOI[] {
  const extras: ScenicPOI[] = [];
  if (!corridorGeo) return extras;

  // 1. Night City-Light Callouts from GeoNames urban grid (calibrated honestly by lateral distance & altitude!)
  for (const city of corridorGeo.topCities) {
    if (extras.length >= 4) break;
    // Skip origin/destination core city names if right on top of the airport (< 2.5% or > 98.5%)
    if (city.progressPct < 2.5 || city.progressPct > 98.8) continue;
    if (
      city.progressPct > 92 &&
      city.name.toLowerCase() === flight.destination.city.toLowerCase() &&
      city.distNm < 4
    ) {
      continue;
    }

    const crossingTs = getCrossingTimestampMs(flight, city.progressPct);
    const sunElev = computeSunElevationDeg(city.lat, city.lon, crossingTs);
    if (sunElev >= -4.5) continue; // Only synthesize city-light cluster callouts on night segments

    const isTerminal = city.progressPct <= 16 || city.progressPct >= 84 || city.altitudeFt < 14000;
    const minSepMi = isTerminal ? 3.0 : 28;
    const alreadyCovered = [...existingPois, ...extras].some(
      (p) =>
        haversineMiles(p.lat, p.lon, city.lat, city.lon) < minSepMi ||
        (!isTerminal && Math.abs(p.progressPct - city.progressPct) < 13 && p.category === 'Skyline')
    );
    if (alreadyCovered) continue;

    const distMi = Math.max(1, Math.round(city.distNm * 1.15078));
    const etaMinutes = Math.max(2, Math.round((city.progressPct / 100) * flight.durationMinutes));
    const sideText =
      city.side === 'BOTH' ? 'beneath the aircraft' : `off the ${city.side.toLowerCase()} wing`;

    const isDistantCluster = city.distNm >= 14 || city.altitudeFt >= 22000;
    const displayName = isTerminal
      ? `Lights of ${city.name}`
      : `${city.name} City Lights`;
    const summary = isTerminal
      ? `Approach street grids, highway arteries, and neighborhood lights of ${city.name} (~${distMi} mi ${sideText}) rising cleanly below during ${
          city.progressPct >= 84 ? `final descent into ${flight.destination.city}` : `climb-out from ${flight.origin.city}`
        }.`
      : isDistantCluster
      ? `Distant cluster of amber and white city lights (~${distMi} mi ${sideText}) glowing across the night horizon at cruise altitude.`
      : `Illuminated urban street grid and highway corridors of ${city.name} (~${distMi} mi ${sideText}) glowing below in the dark.`;

    extras.push({
      id: `night-city-${city.name.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      name: displayName,
      category: 'Skyline',
      side: city.side,
      lat: city.lat,
      lon: city.lon,
      progressPct: Math.round(city.progressPct),
      etaMinutes,
      visibilityWindowMin: isTerminal ? 3 : 6,
      distanceNm: Math.max(1, Math.round(city.distNm)),
      litAtNight: true,
      summary,
      photographyTip: isDistantCluster
        ? 'Shield cabin reflections against the glass to spot the warm horizon light cluster.'
        : 'Cup your phone lens flush to the window pane during lower-altitude descent for sharp street-light lines.',
      sourceTag: 'Corridor Analysis',
    });
  }

  // 2. Daytime Sparse-Route Natural Geography Promotion (named bays, straits, mountain ranges, glaciers, lakes)
  if (existingPois.length + extras.length < 5) {
    for (const nat of corridorGeo.topNaturalHighlights) {
      if (existingPois.length + extras.length >= 6) break;
      const crossingTs = getCrossingTimestampMs(flight, nat.progressPct);
      if (computeSunElevationDeg(nat.lat, nat.lon, crossingTs) < -4) continue;
      const alreadyNear = [...existingPois, ...extras].some(
        (p) => haversineMiles(p.lat, p.lon, nat.lat, nat.lon) < 16
      );
      if (alreadyNear) continue;
      const cat: ScenicPOI['category'] =
        nat.kind === 'glacier'
          ? 'Glacier'
          : nat.kind === 'mountain'
          ? 'Mountain'
          : nat.kind === 'island'
          ? 'Island'
          : nat.kind === 'lake' || nat.kind === 'river'
          ? 'Waterway'
          : 'Coastline';
      const etaMinutes = Math.max(2, Math.round((nat.progressPct / 100) * flight.durationMinutes));
      extras.push({
        id: `nat-${nat.label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`,
        name: nat.label,
        category: cat,
        side: nat.side,
        lat: nat.lat,
        lon: nat.lon,
        progressPct: Math.round(nat.progressPct),
        etaMinutes,
        visibilityWindowMin: 7,
        distanceNm: Math.max(2, Math.round(nat.distNm)),
        litAtNight: false,
        summary: `Sweeping aerial perspective across ${nat.label} ${
          nat.side === 'BOTH' ? 'along your flight path' : `off the ${nat.side.toLowerCase()} wing`
        }.`,
        photographyTip: 'Use 1x wide lens slightly ahead of abeam for depth across the horizon.',
        sourceTag: 'Corridor Analysis',
      });
    }
  }

  // 3. Open-Ocean Crossing Pacing Note (for Mainland <-> Hawaii & transoceanic flights with >= 90m open water)
  if (flight.distanceMiles >= 1200 && flight.durationMinutes >= 180) {
    const allSoFar = [...existingPois, ...extras].sort((a, b) => a.progressPct - b.progressPct);
    const hasMidOceanLand =
      allSoFar.some((p) => p.progressPct >= 24 && p.progressPct <= 76) ||
      corridorGeo.topCities.some((c) => c.progressPct >= 24 && c.progressPct <= 76);
    if (!hasMidOceanLand) {
      const lastDep = [...allSoFar].reverse().find((p) => p.progressPct < 24);
      const firstArr = allSoFar.find((p) => p.progressPct > 76);
      const startPct = lastDep ? lastDep.progressPct : 12;
      const endPct = firstArr ? firstArr.progressPct : 88;
      const oceanMin = Math.round(((endPct - startPct) / 100) * flight.durationMinutes);
      if (oceanMin >= 90) {
        const midPct = Math.round((startPct + endPct) / 2);
        const coords = buildFlightTrackCoords(flight);
        const midPos = coords.length >= 2 ? getPlanePosition(coords, midPct).pos : [flight.origin.lon, flight.origin.lat];
        const hrs = Math.floor(oceanMin / 60);
        const mins = oceanMin % 60;
        const spanText = hrs > 0 ? `${hrs}h ${mins}m` : `${oceanMin}m`;
        const landReturnEta = Math.round((endPct / 100) * flight.durationMinutes);
        extras.push({
          id: `ocean-crossing-${flight.origin.iata}-${flight.destination.iata}`,
          name: 'Open Ocean Crossing',
          category: 'Coastline',
          side: 'BOTH',
          lat: midPos[1],
          lon: midPos[0],
          progressPct: midPct,
          etaMinutes: Math.round((midPct / 100) * flight.durationMinutes),
          visibilityWindowMin: oceanMin,
          distanceNm: 0,
          litAtNight: false,
          summary: `~${spanText} of open ocean horizon — ideal window to rest or dim the shade until ${
            firstArr ? firstArr.name : `${flight.destination.city} coastline`
          } appears around +${formatShortEta(landReturnEta)}.`,
          photographyTip: 'Look out again ~30 minutes before landing as coastal reefs, volcanic ridges, and islands emerge.',
          sourceTag: 'Corridor Analysis',
        });
      }
    }
  }

  return extras;
}

export interface LiveOptimizationContext {
  geodata?: CorridorGeodataResult | null;
  relief?: ContinuousTerrainRelief | null;
  windApproach?: WindApproachPrediction | null;
  limitedData?: boolean;
}

function formatShortEta(min: number): string {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

/**
 * Re-scores Left vs. Right window seats LIVE using actual corridor POIs,
 * static free geodata (Natural Earth + GeoNames + Wikidata fame), continuous DEM relief,
 * wind-based runway approach geometry, live Open-Meteo cloud cover, solar glare, and NOAA Aurora Kp.
 */
export function optimizeFlightOverviewLive(
  flight: FlightRecord,
  pois: ScenicPOI[],
  weather: RouteWeatherReport,
  aurora: AuroraForecast | null,
  ctx?: LiveOptimizationContext
): RouteOverview {
  const glare = computeRouteSunGlare(flight);
  const W = SCENIC_WEIGHTS;

  // Calibrated Scenic Rating Engine powered by centralized SCENIC_WEIGHTS:
  let leftPoints = W.baseline;
  let rightPoints = W.baseline;

  let leftCruiseCount = 0;
  let rightCruiseCount = 0;
  let leftTerminalBonus = 0;
  let rightTerminalBonus = 0;

  const leftHighlights: string[] = [];
  const rightHighlights: string[] = [];
  const scoredReasons: Array<{ label: string; timeLabel: string; side: 'LEFT' | 'RIGHT'; score: number }> = [];
  let topPoi: { poi: ScenicPOI; weight: number } | null = null;

  for (const poi of pois) {
    const vis = evaluatePoiVisibility(flight, poi, weather, 'auto', 'auto');
    const isTerminal = poi.progressPct <= 16 || poi.progressPct >= 84;
    const altFt = estimateFlightAltitude(flight, poi.progressPct).altitudeFt;
    const isLowAlt = altFt <= 16000 || isTerminal;
    const isHighCruise = altFt >= 25000 && !isTerminal;
    const isNightCrossing = vis.lighting === 'night';

    const isLowScenicFlight = (flight.cruiseAltitudeFt || 35000) <= 22000;
    const categoryWeight =
      poi.category === 'Skyline'
        ? isLowAlt
          ? 1.75
          : isNightCrossing
          ? 1.32
          : 1.1
        : poi.category === 'Volcano' || poi.category === 'Glacier' || poi.category === 'Canyon'
        ? 1.72
        : poi.category === 'Mountain' || poi.category === 'Coastline' || poi.category === 'Island'
        ? isLowScenicFlight
          ? 1.62
          : 1.42
        : 1.05;

    // Altitude & night realism:
    // - Iconic low-altitude climb/descent skylines & coasts fill the window vividly.
    // - Small non-skyline landmarks/waterfalls at 30,000+ ft cruise (especially at night) are far fainter.
    // - Unlit rural terrain/parks at cruise altitude at night contribute almost nothing.
    let altitudeRealism = 1.0;
    if (isNightCrossing) {
      if (!poi.litAtNight) {
        altitudeRealism = isHighCruise ? 0.15 : 0.35;
      } else if (isHighCruise && poi.category !== 'Skyline') {
        altitudeRealism = 0.45;
      } else if (isLowAlt && poi.category === 'Skyline') {
        altitudeRealism = 1.28;
      }
    } else if (isHighCruise && (poi.category === 'Waterway' || poi.category === 'Monument')) {
      altitudeRealism = 0.65;
    } else if (isLowAlt && (poi.category === 'Skyline' || poi.category === 'Coastline' || poi.category === 'Volcano')) {
      altitudeRealism = 1.18;
    }

    // Close-range sights fill the window; distant islands (>12nm) contribute less
    const proximityMultiplier =
      poi.distanceNm <= 8 ? 1.08 : poi.distanceNm <= 14 ? 0.86 : 0.68;

    const visMultiplier =
      vis.status === 'prime'
        ? W.cloudVisibility.prime
        : vis.status === 'fair'
        ? W.cloudVisibility.fair
        : W.cloudVisibility.dimmed;

    const rawEffective = categoryWeight * altitudeRealism * proximityMultiplier * visMultiplier;
    const isMarqueeTerminal =
      isTerminal && (poi.category === 'Skyline' || poi.category === 'Volcano' || poi.category === 'Coastline') && (!isNightCrossing || poi.litAtNight);

    if (!topPoi || rawEffective > topPoi.weight) {
      topPoi = { poi, weight: rawEffective };
    }

    if (poi.side === 'LEFT') {
      if (isTerminal && !isMarqueeTerminal) {
        const add = Math.min(W.terminalPoiCap, rawEffective * 0.72);
        leftTerminalBonus = Math.min(W.terminalTotalCap, leftTerminalBonus + add);
      } else if (isMarqueeTerminal) {
        const add = Math.min(1.85, rawEffective * 0.95);
        leftTerminalBonus = Math.min(2.3, leftTerminalBonus + add);
        leftCruiseCount += 0.75;
      } else {
        if (!isNightCrossing || poi.litAtNight) leftCruiseCount += 1;
        leftPoints += rawEffective;
      }
      if (leftHighlights.length < 3) leftHighlights.push(poi.name);
      scoredReasons.push({
        label: poi.name.replace(/\s*\([^)]*\)/g, '').split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0].trim(),
        timeLabel: formatShortEta(poi.etaMinutes),
        side: 'LEFT',
        score: rawEffective + (isMarqueeTerminal ? 0.45 : isTerminal ? 0.15 : 0.25),
      });
    } else if (poi.side === 'RIGHT') {
      if (isTerminal && !isMarqueeTerminal) {
        const add = Math.min(W.terminalPoiCap, rawEffective * 0.72);
        rightTerminalBonus = Math.min(W.terminalTotalCap, rightTerminalBonus + add);
      } else if (isMarqueeTerminal) {
        const add = Math.min(1.85, rawEffective * 0.95);
        rightTerminalBonus = Math.min(2.3, rightTerminalBonus + add);
        rightCruiseCount += 0.75;
      } else {
        if (!isNightCrossing || poi.litAtNight) rightCruiseCount += 1;
        rightPoints += rawEffective;
      }
      if (rightHighlights.length < 3) rightHighlights.push(poi.name);
      scoredReasons.push({
        label: poi.name.replace(/\s*\([^)]*\)/g, '').split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0].trim(),
        timeLabel: formatShortEta(poi.etaMinutes),
        side: 'RIGHT',
        score: rawEffective + (isMarqueeTerminal ? 0.45 : isTerminal ? 0.15 : 0.25),
      });
    } else {
      // 'BOTH' marquee sights (e.g. iconic islands, fjords, channels visible from both sides)
      const shared = isTerminal ? 0.55 : rawEffective * 0.58;
      leftPoints += shared;
      rightPoints += shared;
      if (!isTerminal && (!isNightCrossing || poi.litAtNight)) {
        leftCruiseCount += 0.65;
        rightCruiseCount += 0.65;
      }
    }
  }

  leftPoints += leftTerminalBonus;
  rightPoints += rightTerminalBonus;

  // Continuous Free Static Geodata (Natural Earth coastlines/lakes/glaciers + GeoNames daytime skylines / nighttime city lights)
  if (ctx?.geodata) {
    const g = ctx.geodata;
    leftPoints += Math.min(W.coastWaterMax * 0.7, g.leftCoastScore * 0.65);
    rightPoints += Math.min(W.coastWaterMax * 0.7, g.rightCoastScore * 0.65);

    if (glare.isFullNight) {
      leftPoints += Math.min(W.cityLightsNightMax * 0.75, g.leftCityNightScore * 0.72);
      rightPoints += Math.min(W.cityLightsNightMax * 0.75, g.rightCityNightScore * 0.72);
    } else {
      leftPoints += Math.min(W.citySkylineDayMax * 0.65, g.leftCityDayScore * 0.6);
      rightPoints += Math.min(W.citySkylineDayMax * 0.65, g.rightCityDayScore * 0.6);
    }
  }

  // Continuous Open-Meteo DEM Terrain Relief & Coastal Contrast (works even with zero named landmarks!)
  if (ctx?.relief && !glare.isFullNight) {
    const r = ctx.relief;
    leftPoints += Math.min(W.terrainReliefMax * 0.65, r.leftReliefScore * 0.5);
    rightPoints += Math.min(W.terrainReliefMax * 0.65, r.rightReliefScore * 0.5);
  }

  // Wind-driven runway departure/arrival view bonus (OurAirports + NOAA METAR)
  if (ctx?.windApproach) {
    const runwayAdd = ctx.windApproach.confidence === 'High' ? 0.45 : 0.28;
    if (ctx.windApproach.preferredArrivalSide === 'LEFT') leftPoints += runwayAdd;
    else rightPoints += runwayAdd;
    scoredReasons.push({
      label: ctx.windApproach.runwayLabel.split('(')[0].trim(),
      timeLabel: 'Arrival',
      side: ctx.windApproach.preferredArrivalSide,
      score: 1.05,
    });
  }

  // Open-ocean / empty-cruise realism penalty (halved on genuine transoceanic/Mainland<->Hawaii legs so vibrant coastal takeoff/approach sights aren't unfairly crushed):
  const isOverwaterCrossing =
    flight.distanceMiles >= 1200 && pois.some((p) => p.id.startsWith('ocean-crossing-'));
  const cruisePenalty = isOverwaterCrossing ? W.emptyCruisePenalty * 0.45 : W.emptyCruisePenalty;
  if (leftCruiseCount === 0) leftPoints += cruisePenalty;
  if (rightCruiseCount === 0) rightPoints += cruisePenalty;
  if (leftCruiseCount <= 1 && rightCruiseCount >= 3) leftPoints += W.relativeCruiseGapPenalty;
  if (rightCruiseCount <= 1 && leftCruiseCount >= 3) rightPoints += W.relativeCruiseGapPenalty;

  // Sun glare comfort & front-lit vivid photography physics
  if (!glare.isFullNight) {
    if (glare.leftSunPct >= 65 && glare.rightSunPct <= 40) {
      leftPoints += W.glarePenalty;
      rightPoints += W.frontLitShadeBonus;
      scoredReasons.push({
        label: `Front-lit shade (${glare.rightSunPct}% sun)`,
        timeLabel: 'Cruise',
        side: 'RIGHT',
        score: 0.92,
      });
    } else if (glare.rightSunPct >= 65 && glare.leftSunPct <= 40) {
      rightPoints += W.glarePenalty;
      leftPoints += W.frontLitShadeBonus;
      scoredReasons.push({
        label: `Front-lit shade (${glare.leftSunPct}% sun)`,
        timeLabel: 'Cruise',
        side: 'LEFT',
        score: 0.92,
      });
    }
  }

  // Golden hour / Sunrise / Sunset bonus
  const hasSolarEvent =
    !glare.isFullNight &&
    /sunrise|sunset|golden/i.test(glare.solarEventLabel);
  if (hasSolarEvent) {
    if (glare.sunSide === 'LEFT') leftPoints += W.goldenHourBonus;
    else rightPoints += W.goldenHourBonus;
    scoredReasons.push({
      label: glare.solarEventLabel.replace(/\s*·\s*\+/, ' · '),
      timeLabel: 'Solar',
      side: glare.sunSide,
      score: 1.12,
    });
  }

  // High-latitude night aurora bonus (poleward window side)
  const maxLat = Math.max(Math.abs(flight.origin.lat), Math.abs(flight.destination.lat));
  const heading = computeBearingDeg(
    [flight.origin.lon, flight.origin.lat],
    [flight.destination.lon, flight.destination.lat]
  );
  const polewardSide: 'LEFT' | 'RIGHT' =
    flight.origin.lat >= 0
      ? heading >= 0 && heading <= 180
        ? 'LEFT'
        : 'RIGHT'
      : heading >= 0 && heading <= 180
      ? 'RIGHT'
      : 'LEFT';

  const hasLiveAurora = Boolean(aurora && aurora.kpIndex >= 3.5 && maxLat >= 46 && glare.isFullNight);
  if (hasLiveAurora) {
    if (polewardSide === 'LEFT') leftPoints += W.auroraBonus;
    else rightPoints += W.auroraBonus;
    scoredReasons.push({
      label: `Aurora belt (Kp ${aurora?.kpIndex.toFixed(1)})`,
      timeLabel: 'Night',
      side: polewardSide,
      score: 1.35,
    });
  }

  const clampRating = (v: number) => Number(Math.max(2.8, Math.min(9.8, v)).toFixed(1));
  let leftRating = clampRating(leftPoints);
  let rightRating = clampRating(rightPoints);

  // Break exact ties cleanly in favor of the lower-glare side
  if (leftRating === rightRating) {
    if (glare.shadeSide === 'LEFT') leftRating = clampRating(leftRating + 0.3);
    else rightRating = clampRating(rightRating + 0.3);
  }

  const recommendedSide: 'LEFT' | 'RIGHT' = leftRating >= rightRating ? 'LEFT' : 'RIGHT';
  const topReasons = scoredReasons
    .filter((r) => r.side === recommendedSide)
    .sort((a, b) => b.score - a.score)
    .filter((r, idx, arr) => arr.findIndex((x) => x.label === r.label) === idx)
    .slice(0, 3)
    .map(({ label, timeLabel, side }) => ({ label, timeLabel, side }));
  const winnerHighlights = recommendedSide === 'LEFT' ? leftHighlights : rightHighlights;
  // Cloud cover intentionally omitted for deterministic, glare-and-terrain-focused scenic verdicts
  const skySummary = 'terrain-and-corridor-validated views';

  const winGlarePct = recommendedSide === 'LEFT' ? glare.leftSunPct : glare.rightSunPct;
  const glarePhrase = glare.isFullNight
    ? hasLiveAurora
      ? `plus poleward Aurora potential (Kp ${aurora?.kpIndex.toFixed(1)})`
      : 'with crisp night skyline & harbor lights'
    : winGlarePct <= 35
    ? `plus cooler shade (${winGlarePct}% direct sun)`
    : hasSolarEvent && glare.sunSide === recommendedSide
    ? `plus ${glare.solarEventLabel.toLowerCase()} views`
    : 'with the strongest scenic lineup';

  const formatList = (items: string[]): string => {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
  };

  const sideWord = recommendedSide === 'LEFT' ? 'Left window' : 'Right window';
  const topHighlightText =
    winnerHighlights.length > 0
      ? `featuring ${formatList(winnerHighlights.slice(0, 2))}`
      : `aligned for ${flight.origin.city} departure and ${flight.destination.city} arrival`;

  const recommendationReason = `${sideWord} is the stronger pick (${Math.max(leftRating, rightRating)} vs. ${Math.min(
    leftRating,
    rightRating
  )}), ${topHighlightText}, with ${skySummary} ${glarePhrase}.`;

  const shortenPoi = (p: ScenicPOI) =>
    p.name.replace(/\s*\([^)]*\)/g, '').split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0].trim();

  // Build phase-balanced highlights for each side: Takeoff + Mid-Flight Cruise + Touchdown!
  const rankPoiForNarrative = (p: ScenicPOI, side: 'LEFT' | 'RIGHT'): number => {
    let s = p.side === side ? 3.0 : 0.0;
    if (
      p.category === 'Skyline' ||
      p.category === 'Coastline' ||
      p.category === 'Volcano' ||
      p.category === 'Glacier' ||
      p.category === 'Canyon' ||
      p.category === 'Mountain' ||
      p.category === 'Island'
    ) {
      s += 1.6;
    }
    if (/\b(bridge|national park|observatory|lighthouse|falls|harbor|bay)\b/i.test(p.name)) {
      s += 1.2;
    }
    if (/\b(stadium|field|coliseum|arena|sports park|raceway)\b/i.test(p.name)) {
      s -= 1.4;
    }
    if (p.id.startsWith('night-city-')) {
      s -= 1.5;
    }
    s -= Math.min(1.5, p.distanceNm * 0.05);
    return s;
  };

  const pickBestPhasePoi = (
    candidates: ScenicPOI[],
    side: 'LEFT' | 'RIGHT'
  ): ScenicPOI | undefined => {
    if (candidates.length === 0) return undefined;
    return [...candidates].sort((a, b) => rankPoiForNarrative(b, side) - rankPoiForNarrative(a, side))[0];
  };

  const buildSidePhaseHighlights = (side: 'LEFT' | 'RIGHT'): {
    takeoff?: string;
    cruise?: string;
    landing?: string;
    all: string[];
  } => {
    const sidePois = pois
      .filter((p) => (p.side === side || p.side === 'BOTH') && !p.id.startsWith('ocean-crossing-'))
      .sort((a, b) => a.progressPct - b.progressPct);
    const takeoffPoi = pickBestPhasePoi(
      sidePois.filter((p) => p.progressPct <= 22),
      side
    );
    const landingPoi = pickBestPhasePoi(
      sidePois.filter((p) => p.progressPct >= 78 && p.id !== takeoffPoi?.id),
      side
    );
    const cruisePoi = pickBestPhasePoi(
      sidePois.filter(
        (p) => p.progressPct > 22 && p.progressPct < 78 && p.id !== takeoffPoi?.id && p.id !== landingPoi?.id
      ),
      side
    );
    const picked = [takeoffPoi, cruisePoi, landingPoi].filter(Boolean) as ScenicPOI[];
    const remainingRanked = [...sidePois].sort(
      (a, b) => rankPoiForNarrative(b, side) - rankPoiForNarrative(a, side)
    );
    for (const p of remainingRanked) {
      if (picked.length >= 3) break;
      if (!picked.some((ex) => ex.id === p.id)) picked.push(p);
    }
    const ordered = picked.sort((a, b) => a.progressPct - b.progressPct);
    return {
      takeoff: takeoffPoi ? shortenPoi(takeoffPoi) : undefined,
      cruise: cruisePoi ? shortenPoi(cruisePoi) : undefined,
      landing: landingPoi ? shortenPoi(landingPoi) : undefined,
      all: ordered.map(shortenPoi),
    };
  };

  const leftPhases = buildSidePhaseHighlights('LEFT');
  const rightPhases = buildSidePhaseHighlights('RIGHT');

  // Always compose live corridor-validated phase narratives whenever POIs have been re-projected or enriched
  const hasCuratedLeft = false;
  const hasCuratedRight = false;

  const leftSunPhrase = glare.isFullNight
    ? 'under crisp night skies.'
    : glare.leftSunPct <= 30
    ? `in cooler shaded light (${glare.leftSunPct}% sun).`
    : `with ${glare.leftSunPct}% direct sun exposure.`;

  const rightSunPhrase = glare.isFullNight
    ? 'under crisp night skies.'
    : glare.rightSunPct <= 30
    ? `in cooler shaded light (${glare.rightSunPct}% sun).`
    : `with ${glare.rightSunPct}% direct sun exposure.`;

  const composePhaseNarrative = (
    windowLabel: string,
    phases: { takeoff?: string; cruise?: string; landing?: string; all: string[] },
    sunPhrase: string,
    fallbackCity: string
  ): string => {
    const parts: string[] = [];
    if (phases.takeoff) parts.push(`${phases.takeoff} on takeoff`);
    if (phases.cruise) parts.push(`${phases.cruise} mid-flight`);
    if (phases.landing) parts.push(`${phases.landing} on touchdown`);
    if (parts.length >= 2) {
      return `${windowLabel} frame ${formatList(parts)} ${sunPhrase}`;
    }
    if (phases.all.length > 0) {
      return `${windowLabel} sweep past ${formatList(phases.all)} ${sunPhrase}`;
    }
    return `${windowLabel} open wide horizon views around ${fallbackCity} ${sunPhrase}`;
  };

  const leftSideSummary = hasCuratedLeft
    ? flight.aiOverview.leftSideSummary
    : composePhaseNarrative('Left windows', leftPhases, leftSunPhrase, flight.origin.city);

  const rightSideSummary = hasCuratedRight
    ? flight.aiOverview.rightSideSummary
    : composePhaseNarrative('Right windows', rightPhases, rightSunPhrase, flight.destination.city);

  const sunlightNote = glare.isFullNight
    ? hasLiveAurora
      ? `Night crossing with NOAA Kp ${aurora?.kpIndex.toFixed(1)} — look ${polewardSide.toLowerCase()} for potential aurora glow.`
      : 'Night flight — city skylines, coastal highways, and illuminated harbors stand out best on climb and approach.'
    : hasSolarEvent
    ? `${glare.solarEventLabel} (${glare.solarEventDetail}) · Shade favors ${glare.shadeSide === 'LEFT' ? 'Left' : 'Right'}.`
    : `Sun sits mostly on the ${glare.leftSunPct > glare.rightSunPct ? 'left' : 'right'} (${Math.max(
        glare.leftSunPct,
        glare.rightSunPct
      )}%) — ${glare.shadeSide === 'LEFT' ? 'Left' : 'Right'} stays cooler and glare-free.`;

  return {
    ...flight.aiOverview,
    leftRating,
    rightRating,
    recommendedSide,
    recommendationReason,
    leftSideSummary,
    rightSideSummary,
    sunlightNote,
    bestMomentTitle: topPoi?.poi.name ?? flight.aiOverview.bestMomentTitle,
    generatedAt: new Date().toISOString(),
    topReasons: topReasons.length > 0 ? topReasons : flight.aiOverview.topReasons,
    runwayNote: ctx?.windApproach?.runwayLabel ?? flight.aiOverview.runwayNote,
    runwayConfidence: ctx?.windApproach?.confidence ?? flight.aiOverview.runwayConfidence,
    limitedData: ctx?.limitedData ?? flight.aiOverview.limitedData,
  };
}

export function getRatingBadgeStyle(score: number): string {
  if (score >= 8.0) {
    return 'bg-[#30D158] text-[#051B0B]';
  }
  if (score >= 6.0) {
    return 'bg-[#FACC15] text-[#1A1400]';
  }
  return 'bg-white/[0.14] text-white/80';
}

export interface UnifiedFlightScoreResult {
  pois: ScenicPOI[];
  aiOverview: RouteOverview;
  weather: RouteWeatherReport;
  windApproach: WindApproachPrediction | null;
}

const unifiedScoreCache = new Map<string, UnifiedFlightScoreResult>();
const unifiedScoreInflight = new Map<string, Promise<UnifiedFlightScoreResult>>();

export function getUnifiedRouteScoreKey(
  flight: FlightRecord,
  isOffline: boolean,
  auroraForecast: AuroraForecast | null = null
): string {
  const timeBucket = (flight.departureTimeISO || '').slice(0, 16);
  const kpBucket = auroraForecast ? Math.round(auroraForecast.kpIndex * 2) : 0;
  const coords = buildFlightTrackCoords(flight);
  const trackSig = computeTrackSignature(coords);
  const solarRegime = computeFlightSolarRegime(flight);
  return `${flight.origin.iata}-${flight.destination.iata}-${timeBucket}-${solarRegime}-${trackSig}-${flight.pois.length}-${kpBucket}-${isOffline ? 'off' : 'on'}`;
}

/**
 * Single Source of Truth for Window Seat scoring used identically by BOTH Explore Routes (SearchFlightSheet)
 * and Opened Flights (App / FlightDetailSheet) so Left/Right ratings, Best Side, sight count, and timeline POIs
 * always match 1:1 with zero post-open jumps or side flips.
 */
export async function scoreFlightUnified(
  flight: FlightRecord,
  isOffline: boolean,
  auroraForecast: AuroraForecast | null = null,
  forceRefresh = false
): Promise<UnifiedFlightScoreResult> {
  const key = getUnifiedRouteScoreKey(flight, isOffline, auroraForecast);
  if (!forceRefresh) {
    const cached = unifiedScoreCache.get(key);
    if (cached) return cached;
    const inflight = unifiedScoreInflight.get(key);
    if (inflight) return inflight;
  }

  const run = (async (): Promise<UnifiedFlightScoreResult> => {
    const shouldDiscoverWiki =
      !isOffline &&
      (flight.isRoutePreview ||
        flight.pois.length < 8 ||
        flight.pois.some((p) => p.id.startsWith('poi-enroute-mid-')));

    // 1. Fetch batched Origin + Destination METAR winds & terrain relief (skip speculative cloud cover fetches)
    const weather = buildOfflineFallbackWeather(flight);
    const [metars, terrainRelief] = await Promise.all([
      fetchOriginDestMetars(flight.origin, flight.destination, isOffline),
      computeContinuousTerrainRelief(flight, isOffline).catch(() => null),
    ]);

    const routeBearing = computeBearingDeg(
      [flight.origin.lon, flight.origin.lat],
      [flight.destination.lon, flight.destination.lat]
    );
    const [originRunway, windApproach] = await Promise.all([
      predictGlobalRunwayView(
        flight.origin.iata,
        routeBearing,
        metars.originMetar.windDirDeg,
        metars.originMetar.windSpeedKt,
        isOffline ? 'offline' : metars.originMetar.source
      ).catch(() => null),
      predictWindDrivenApproachGlobal(
        flight,
        metars.destMetar.windDirDeg,
        metars.destMetar.windSpeedKt,
        isOffline ? 'offline' : metars.destMetar.source
      ).catch(() => null),
    ]);

    const effectiveCoords = buildRunwayAlignedTrackCoords(flight, originRunway, windApproach);

    const [liveWikiPois, corridorGeo] = await Promise.all([
      shouldDiscoverWiki
        ? discoverLiveCorridorPois(flight, isOffline, effectiveCoords)
        : Promise.resolve([]),
      queryCorridorGeodata(flight, effectiveCoords).catch(() => null),
    ]);

    // 2. Validate & re-project ALL existing/preset POIs against the actual corridor/runway track (prunes off-corridor ghosts!)
    const validatedExistingPois = reprojectAndValidatePoisOnTrack(
      flight,
      effectiveCoords,
      flight.pois
    );

    const geodataPois = corridorGeo?.landmarks ?? [];
    let mergedPois = mergeLivePois(
      validatedExistingPois,
      [...geodataPois, ...liveWikiPois],
      flight.durationMinutes
    );

    // 3. Add distance-calibrated Night City-Light Callouts, sparse-route Natural Geography, & Open-Ocean Crossing Notes
    const supplementalPois = buildSupplementalCorridorPois(flight, corridorGeo, mergedPois);
    if (supplementalPois.length > 0) {
      mergedPois = mergeLivePois(mergedPois, supplementalPois, flight.durationMinutes);
    }

    if (!isOffline) {
      const occludedIds = await findTerrainOccludedPoiIds(flight, mergedPois, isOffline).catch(
        () => new Set<string>()
      );
      if (occludedIds.size > 0) {
        const filtered = mergedPois.filter((p) => !occludedIds.has(p.id));
        if (filtered.length >= 2) {
          mergedPois = filtered;
        }
      }
    }

    const limitedData =
      weather.origin.source === 'offline-fallback' ||
      (isOffline && metars.destMetar.source === 'open-meteo-fallback');

    const aiOverview = optimizeFlightOverviewLive(flight, mergedPois, weather, auroraForecast, {
      geodata: corridorGeo,
      relief: terrainRelief,
      windApproach,
      limitedData,
    });

    const result: UnifiedFlightScoreResult = {
      pois: mergedPois,
      aiOverview,
      weather,
      windApproach,
    };
    unifiedScoreCache.set(key, result);
    if (unifiedScoreCache.size > 40) {
      const oldestKey = unifiedScoreCache.keys().next().value;
      if (oldestKey) unifiedScoreCache.delete(oldestKey);
    }
    return result;
  })();

  unifiedScoreInflight.set(key, run);
  try {
    return await run;
  } finally {
    unifiedScoreInflight.delete(key);
  }
}
