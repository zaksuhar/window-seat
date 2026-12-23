import type { FlightRecord, RouteOverview, ScenicPOI, WindowSide } from '../types/flight';
import { SCENIC_WEIGHTS } from '../config/scenicWeights';
import { estimateFlightAltitude } from './altitude';
import {
  buildFlightTrackCoords,
  classifySideOverPass,
  computeBearingDeg,
  getPlanePosition,
} from './flightTrack';
import {
  computeContinuousTerrainRelief,
  findTerrainOccludedPoiIds,
  predictWindDrivenApproachGlobal,
  type ContinuousTerrainRelief,
  type WindApproachPrediction,
} from './aerialPhysics';
import { queryCorridorGeodata, type CorridorGeodataResult } from './geoDataLoader';
import { computeMaxVisibleDistanceMiles, haversineMiles } from './routePlanner';
import {
  computeRouteSunGlare,
  computeSunElevationDeg,
  evaluatePoiVisibility,
  fetchRouteWeather,
  getCrossingTimestampMs,
  type RouteWeatherReport,
} from './visibility';
import { fetchAirportMetar, type AuroraForecast } from './liveTelemetry';
import { BAD_AERIAL_IMAGE_RX, cleanAerialDisplayTitle } from './aerialCuration';

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const LIVE_CACHE_PREFIX = 'ws_live_intel_v7_';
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
  /\b(war memorial|soldiers monument|flag monument|veterans memorial|confederate|memorial park|memorial statue|cenotaph|obelisk|plaque|bust of|statue of)\b/i,
  /\b(bridge \d+|bridge no\.|covered bridge|footbridge|pedestrian bridge|railroad bridge|railway bridge|swing bridge|lift bridge|bascule|trestle|viaduct|overpass|underpass|canal lock|lock \d+)\b/i,
  /\b(creek|brook|branch|run|ditch|drain|pond|swamp|marsh|bog|slough|tributary|county park|city park|state park|academy park|main street)\b/i,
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

function classifyScenicArticle(title: string, extract: string): ScenicClassification | null {
  // Reject "Town, State" titles (e.g. "Volcano, California", "Mountain View, California")
  if (/,\s*[A-Z][a-z]+/.test(title)) return null;
  // Reject numbered/parenthetical minor infrastructure or disambiguated local creeks (e.g. "Sydenham River (Lake St. Clair)")
  if (/\bbridge\s+\d+\b|\block\s+\d+\b|\bunit\s+\d+\b/i.test(title)) return null;

  for (const rx of BLOCKLIST_PATTERNS) {
    if (rx.test(title)) return null;
  }

  const intro = extract.slice(0, 320);
  for (const rx of EXTRACT_REJECT_PATTERNS) {
    if (rx.test(intro)) return null;
  }

  // Require the intro extract to confirm a real aerial-scale geographic feature or iconic landmark
  const confirmsFeature =
    /\b(volcano|caldera|crater|glacier|fjord|waterfall|canyon|gorge|mesa|butte|mountain|peak|summit|ridge|range|national park|national monument|stadium|ballpark|arena|coliseum|speedway|lighthouse|suspension bridge|cable-stayed bridge|skyline|bay|harbor|harbour|cape|peninsula|cliff|headland|coastline|reef|strait|sound|island|atoll|archipelago|lake|reservoir|dam|delta|lagoon|estuary|falls)\b/i.test(
      intro
    );
  if (!confirmsFeature) return null;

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
  targetLon: number
): { side: WindowSide; distMiles: number; abeamPct: number } {
  const res = classifySideOverPass(coords, targetLat, targetLon);
  return {
    side: res.side,
    distMiles: res.distMiles,
    abeamPct: Math.round(res.progressPct),
  };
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
  isOffline: boolean
): Promise<ScenicPOI[]> {
  if (isOffline) return [];

  const cacheKey = `${flight.origin.iata}-${flight.destination.iata}`;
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

  const coords = buildFlightTrackCoords(flight);
  if (coords.length < 2) return [];

  const miles = Math.max(40, flight.distanceMiles);
  const climbPct = Math.max(2, Math.min(10, Math.round((10 / miles) * 100)));
  const approachPct = Math.min(98, Math.max(90, 100 - climbPct));

  const samplePcts =
    miles < 180
      ? [climbPct, 28, 52, 74, approachPct]
      : [climbPct, 14, 30, 48, 66, 84, approachPct];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);

  try {
    const results = await Promise.all(
      samplePcts.map(async (pct) => {
        const { pos } = getPlanePosition(coords, pct);
        try {
          const pages = await queryWikiGeoPoint(pos[1], pos[0], 10000, controller.signal);
          return { pct, pages };
        } catch {
          return { pct, pages: [] as WikiGeoPage[] };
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
        if (!hasPhoto && cls.score < 9.2) continue;

        seenTitles.add(normTitle);
        const { side, distMiles, abeamPct } = computeWindowSideForPoint(coords, pct, coord.lat, coord.lon);
        // Physics-based altitude & scale filter:
        // Micro-scale landmarks (monuments, stadiums, local bridges, small canyons) are NEVER visible at cruise (> 15,000 ft)!
        const altAtAbeam = estimateFlightAltitude(flight, abeamPct).altitudeFt;
        const isTerminalPhase = abeamPct <= 18 || abeamPct >= 82;
        if (!cls.macroScale && (altAtAbeam > 15000 || !isTerminalPhase)) {
          continue;
        }
        // Global night-leg filter: skip unlit dark-terrain Wikipedia discoveries during night crossings
        const crossingTs = getCrossingTimestampMs(flight, abeamPct);
        const sunElevAtCrossing = computeSunElevationDeg(coord.lat, coord.lon, crossingTs);
        if (sunElevAtCrossing < -4 && !cls.litAtNight) {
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
          distanceNm: Math.max(2, Math.round(distMiles * 0.87)),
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

    // Pick top 6 geographically spaced discoveries
    candidates.sort((a, b) => b.rankScore - a.rankScore);
    const picked: ScenicPOI[] = [];
    for (const c of candidates) {
      if (picked.length >= 6) break;
      const tooClose = picked.some(
        (existing) => haversineMiles(existing.lat, existing.lon, c.poi.lat, c.poi.lon) < 12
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

/**
 * Merges curated/existing POIs with live-discovered Wikipedia landmarks,
 * deduplicating by proximity & name similarity and preserving chronological order.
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
  const merged: ScenicPOI[] = [...base];

  for (const live of livePois) {
    if (merged.length >= 10) break;
    const duplicate = merged.some((ex) => {
      const sameName =
        ex.name.toLowerCase().includes(live.name.toLowerCase()) ||
        live.name.toLowerCase().includes(ex.name.toLowerCase());
      const near = haversineMiles(ex.lat, ex.lon, live.lat, live.lon) < 10;
      return sameName || near;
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
        label: poi.name.split(/\s*[&–—,]\s*/)[0].trim(),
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
        label: poi.name.split(/\s*[&–—,]\s*/)[0].trim(),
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

  // Open-ocean / empty-cruise realism penalty (W.emptyCruisePenalty & W.relativeCruiseGapPenalty are negative):
  if (leftCruiseCount === 0) leftPoints += W.emptyCruisePenalty;
  if (rightCruiseCount === 0) rightPoints += W.emptyCruisePenalty;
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
  const avgCloud = Math.round(
    (weather.origin.cloudCoverPct + weather.midpoint.cloudCoverPct + weather.destination.cloudCoverPct) / 3
  );
  const skySummary =
    avgCloud <= 25
      ? 'clear skies along the corridor'
      : avgCloud <= 60
      ? 'partly cloudy skies with scenic breaks'
      : 'cloud decks favoring low-altitude climb & approach views';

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

  const shortenPoi = (p: ScenicPOI) => p.name.split(/\s*[&–—,]\s*/)[0].trim();

  // Build phase-balanced highlights for each side: Takeoff + Mid-Flight Cruise + Touchdown!
  const buildSidePhaseHighlights = (side: 'LEFT' | 'RIGHT'): {
    takeoff?: string;
    cruise?: string;
    landing?: string;
    all: string[];
  } => {
    const sidePois = pois
      .filter((p) => p.side === side || p.side === 'BOTH')
      .sort((a, b) => a.progressPct - b.progressPct);
    const takeoffPoi = sidePois.find((p) => p.progressPct <= 22);
    const landingPoi = [...sidePois].reverse().find((p) => p.progressPct >= 78 && p.id !== takeoffPoi?.id);
    const cruisePoi = sidePois.find(
      (p) => p.progressPct > 22 && p.progressPct < 78 && p.id !== takeoffPoi?.id && p.id !== landingPoi?.id
    );
    const picked = [takeoffPoi, cruisePoi, landingPoi].filter(Boolean) as ScenicPOI[];
    for (const p of sidePois) {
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

  const hasCuratedLeft =
    !flight.isRoutePreview &&
    flight.aiOverview.leftSideSummary.length > 48 &&
    !flight.aiOverview.leftSideSummary.includes('·');
  const hasCuratedRight =
    !flight.isRoutePreview &&
    flight.aiOverview.rightSideSummary.length > 48 &&
    !flight.aiOverview.rightSideSummary.includes('·');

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
  return `${flight.origin.iata}-${flight.destination.iata}-${timeBucket}-${flight.pois.length}-${kpBucket}-${isOffline ? 'off' : 'on'}`;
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
        flight.pois.length < 6 ||
        flight.pois.some((p) => p.id.startsWith('poi-enroute-mid-')));

    const [weather, liveWikiPois, destMetar, corridorGeo, terrainRelief] = await Promise.all([
      fetchRouteWeather(flight, isOffline),
      shouldDiscoverWiki ? discoverLiveCorridorPois(flight, isOffline) : Promise.resolve([]),
      fetchAirportMetar(
        flight.destination.iata,
        flight.destination.lat,
        flight.destination.lon,
        30,
        16093,
        isOffline
      ),
      queryCorridorGeodata(flight).catch(() => null),
      computeContinuousTerrainRelief(flight, isOffline).catch(() => null),
    ]);

    const windApproach = await predictWindDrivenApproachGlobal(
      flight,
      destMetar.windDirDeg,
      destMetar.windSpeedKt,
      isOffline ? 'offline' : destMetar.source
    ).catch(() => null);

    const geodataPois = corridorGeo?.landmarks ?? [];
    let mergedPois = mergeLivePois(
      flight.pois,
      [...geodataPois, ...liveWikiPois],
      flight.durationMinutes
    );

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

    if (windApproach?.didFlipFromDefault) {
      mergedPois = mergedPois.map((p) => {
        const distToDestMi = haversineMiles(
          p.lat,
          p.lon,
          flight.destination.lat,
          flight.destination.lon
        );
        const isImmediateArrivalLandmark =
          p.progressPct >= 90 &&
          distToDestMi <= 14 &&
          p.category !== 'Mountain' &&
          p.category !== 'Volcano' &&
          p.category !== 'Glacier';
        return isImmediateArrivalLandmark
          ? {
              ...p,
              side: windApproach.preferredArrivalSide,
            }
          : p;
      });
    }

    const limitedData =
      weather.origin.source === 'offline-fallback' ||
      (isOffline && destMetar.source === 'open-meteo-fallback');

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
