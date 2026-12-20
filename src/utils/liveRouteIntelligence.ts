import type { FlightRecord, RouteOverview, ScenicPOI, WindowSide } from '../types/flight';
import { estimateFlightAltitude } from './altitude';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from './flightTrack';
import { computeMaxVisibleDistanceMiles, haversineMiles } from './routePlanner';
import {
  computeRouteSunGlare,
  evaluatePoiVisibility,
  type RouteWeatherReport,
} from './visibility';
import type { AuroraForecast } from './liveTelemetry';

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const LIVE_CACHE_PREFIX = 'ws_live_intel_v2_';
const memoryIntelCache = new Map<string, ScenicPOI[]>();

interface WikiGeoPage {
  pageid: number;
  title: string;
  coordinates?: Array<{ lat: number; lon: number }>;
  thumbnail?: { source: string; width?: number; height?: number };
  extract?: string;
}

const BLOCKLIST_PATTERNS = [
  /\b(high school|middle school|elementary school|academy|college|university|campus)\b/i,
  /\b(church|cathedral of st|chapel|parish|synagogue|mosque|cemetery|graveyard)\b/i,
  /\b(hospital|medical center|clinic|prison|correctional|jail)\b/i,
  /\b(station|depot|airport|airfield|heliport|post office|courthouse|city hall|library)\b/i,
  /\b(murder|shooting|massacre|crash|flight \d+|disaster|riot|battle of|election|census)\b/i,
  /\b(list of|unincorporated|township|precinct|ward \d+|district \d+|zip code|area code)\b/i,
  /\b(shopping|mall|plaza|hotel|motel|inn|resort|casino|golf course|country club|restaurant)\b/i,
  /\b(interstate \d+|u\.s\. route|state route|highway \d+|freeway|turnpike|exit \d+)\b/i,
  /\b(historic district|house|mansion|farm|ranch|barn|mill|factory|plant|warehouse)\b/i,
];

const EXTRACT_REJECT_PATTERNS = [
  /\bis (a|an) (small |former )?(unincorporated|census-designated place|cdp|town|village|hamlet|city|suburb|neighborhood|neighbourhood|borough|municipality|community|settlement|ghost town|county|parish|township|precinct)\b/i,
  /\bis (a|an) (historic )?(hotel|inn|motel|resort|building|house|mansion|church|school|college|university|hospital|museum|restaurant|bar|store|mall|airport|station)\b/i,
  /\b(was born|was an american|is an american|politician|actor|singer|athlete|footballer|baseball)\b/i,
];

const BAD_IMAGE_PATTERNS = [
  /\.svg(\?|$)/i,
  /(flag_of_|seal_of_|coat_of_arms|locator_map|location_map|blank_map|map_of_|diagram|logo|emblem|icon)/i,
];

function isValidAerialPhotoUrl(url?: string): boolean {
  if (!url) return false;
  return !BAD_IMAGE_PATTERNS.some((rx) => rx.test(url));
}

interface ScenicClassification {
  category: ScenicPOI['category'];
  score: number;
  litAtNight: boolean;
  tip: string;
}

function classifyScenicArticle(title: string, extract: string): ScenicClassification | null {
  // Reject "Town, State" titles (e.g. "Volcano, California", "Mountain View, California")
  if (/,\s*[A-Z][a-z]+/.test(title)) return null;

  for (const rx of BLOCKLIST_PATTERNS) {
    if (rx.test(title)) return null;
  }

  const intro = extract.slice(0, 260);
  for (const rx of EXTRACT_REJECT_PATTERNS) {
    if (rx.test(intro)) return null;
  }

  // Require the intro extract to confirm an actual physical/geographic feature, iconic monument, or major stadium
  const confirmsFeature =
    /\b(volcano|caldera|crater|glacier|fjord|waterfall|canyon|gorge|mesa|butte|mountain|peak|summit|ridge|range|national park|state park|monument|statue|arch|unisphere|stadium|ballpark|arena|coliseum|speedway|racetrack|castle|fortress|palace|lighthouse|bridge|observatory|skyscraper|tower|skyline|bay|harbor|harbour|cape|peninsula|cliff|headland|coastline|beach|cove|reef|strait|sound|island|atoll|archipelago|lake|river|reservoir|dam|delta|lagoon|estuary)\b/i.test(
      intro
    );
  if (!confirmsFeature) return null;

  if (/\b(volcano|caldera|crater|lava|geyser)\b/i.test(intro)) {
    return {
      category: 'Volcano',
      score: 10,
      litAtNight: false,
      tip: 'Look slightly downward for the summit rim and dark volcanic slopes contrasting with surrounding terrain.',
    };
  }
  if (/\b(glacier|icefield|ice sheet|fjord)\b/i.test(intro)) {
    return {
      category: 'Glacier',
      score: 9.8,
      litAtNight: false,
      tip: 'Bright white glacial tongues and turquoise meltwater valleys stand out cleanly even from cruise altitude.',
    };
  }
  if (/\b(waterfall|falls|cascade|cataract)\b/i.test(title) && /\b(waterfall|falls|cascade)\b/i.test(intro)) {
    return {
      category: 'Coastline',
      score: 9.6,
      litAtNight: false,
      tip: 'Best spotted at lower altitudes on climb-out or approach — recent rainfall makes the white ribbons pop.',
    };
  }
  if (/\b(canyon|gorge|mesa|butte|badlands|ravine|chasm)\b/i.test(intro)) {
    return {
      category: 'Canyon',
      score: 9.4,
      litAtNight: false,
      tip: 'Angled morning or late-afternoon sun carves deep dramatic shadows along the canyon walls.',
    };
  }
  if (/\b(stadium|ballpark|arena|field|coliseum|speedway|racetrack)\b/i.test(title) && /\b(stadium|ballpark|arena|baseball|football|tennis|soccer|racing)\b/i.test(intro)) {
    return {
      category: 'Monument',
      score: 9.1,
      litAtNight: true,
      tip: 'Unmistakable bowl and bright field turf from above — especially glowing on evening climb-outs and final approaches.',
    };
  }
  if (/\b(national park|state park|monument|statue|arch|unisphere|castle|fortress|palace|lighthouse|bridge|observatory|tower|skyline)\b/i.test(title)) {
    const isMonument = /\b(statue|monument|arch|unisphere|castle|fortress|palace|tower|memorial|bridge)\b/i.test(title);
    return {
      category: isMonument ? 'Monument' : 'Skyline',
      score: 9.1,
      litAtNight: /\b(statue|arch|tower|bridge|skyline|monument|observatory|lighthouse)\b/i.test(title),
      tip: 'Look down-angle as the aircraft passes abeam; sits cleanly in frame ahead of the wing.',
    };
  }
  if (/\b(mount |mt\.|peak|mountain|summit|ridge|range|alps|sierra|pass)\b/i.test(title)) {
    return {
      category: 'Mountain',
      score: 8.9,
      litAtNight: false,
      tip: 'High-prominence peaks often poke above low cloud decks — scan slightly below the horizon.',
    };
  }
  if (/\b(bay|harbor|harbour|cape|peninsula|cliff|headland|coast|beach|cove|reef|strait|sound|inlet|point)\b/i.test(title)) {
    return {
      category: 'Coastline',
      score: 8.6,
      litAtNight: /\b(harbor|harbour|bay|beach|waterfront)\b/i.test(title),
      tip: 'Watch where shallow turquoise water meets the coastline and headland contours.',
    };
  }
  if (/\b(island|isle|atoll|archipelago|key|cay)\b/i.test(title)) {
    return {
      category: 'Island',
      score: 8.4,
      litAtNight: false,
      tip: 'Islands and surrounding reefs create crisp high-contrast shapes against deeper open water.',
    };
  }
  if (/\b(lake|river|reservoir|dam|delta|canal|lagoon|estuary)\b/i.test(title)) {
    return {
      category: 'Waterway',
      score: 7.9,
      litAtNight: false,
      tip: 'Water surfaces catch sunlight cleanly, making shorelines and bends easy to trace from cruise altitude.',
    };
  }
  if (/\b(downtown|waterfront|pier|skyline|financial district|stadium)\b/i.test(title)) {
    return {
      category: 'Skyline',
      score: 8.2,
      litAtNight: true,
      tip: 'Crisp urban grid by day and bright illuminated skyline at dusk or night.',
    };
  }

  return null;
}

function computeWindowSideForPoint(
  coords: Array<[number, number]>,
  fallbackPct: number,
  targetLat: number,
  targetLon: number
): { side: WindowSide; distMiles: number; abeamPct: number } {
  // Snap to the exact closest point along the flight corridor (true abeam geometry)
  let bestPct = fallbackPct;
  let bestDist = Infinity;
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const testPct = (i / steps) * 100;
    const { pos } = getPlanePosition(coords, testPct);
    const d = haversineMiles(pos[1], pos[0], targetLat, targetLon);
    if (d < bestDist) {
      bestDist = d;
      bestPct = testPct;
    }
  }
  const { pos, nextPos } = getPlanePosition(coords, bestPct);
  const heading = computeBearingDeg(pos, nextPos);
  const bearingToPoi = computeBearingDeg(pos, [targetLon, targetLat]);
  const rel = ((bearingToPoi - heading + 540) % 360) - 180; // -180..+180 (+ right, - left)

  if (bestDist <= 2.5 || Math.abs(rel) < 12 || Math.abs(rel) > 168) {
    return { side: 'BOTH', distMiles: bestDist, abeamPct: Math.round(bestPct) };
  }
  return { side: rel > 0 ? 'RIGHT' : 'LEFT', distMiles: bestDist, abeamPct: Math.round(bestPct) };
}

function cleanExtract(raw: string | undefined, fallbackTitle: string): string {
  if (!raw) return `${fallbackTitle} sits directly along your flight corridor.`;
  const cleaned = raw.replace(/\s+/g, ' ').replace(/\([^)]*\)/g, '').trim();
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const two = sentences.slice(0, 2).join(' ');
  if (two.length <= 220) return two;
  return sentences[0] || `${fallbackTitle} sits directly along your flight corridor.`;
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
    `&ggslimit=10&prop=coordinates|pageimages|extracts` +
    `&piprop=thumbnail&pithumbsize=180&exintro=1&explaintext=1&exsentences=2` +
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

        // Require a real photographic thumbnail (reject SVGs, flags, maps, seals)
        const photoUrl = isValidAerialPhotoUrl(page.thumbnail?.source)
          ? page.thumbnail?.source
          : undefined;
        const hasPhoto = Boolean(photoUrl);
        if (!hasPhoto && cls.score < 9.2) continue;

        seenTitles.add(normTitle);
        const { side, distMiles, abeamPct } = computeWindowSideForPoint(coords, pct, coord.lat, coord.lon);
        // Physics-based altitude & category viewing cone: never call out sights too far off-axis or hidden across ridges
        const altAtAbeam = estimateFlightAltitude(flight, abeamPct).altitudeFt;
        const maxLateralMiles = computeMaxVisibleDistanceMiles(cls.category, altAtAbeam);
        if (distMiles > maxLateralMiles) continue;

        const etaMinutes = Math.max(2, Math.round((flight.durationMinutes * abeamPct) / 100));

        const poi: ScenicPOI = {
          id: `wiki-${page.pageid}`,
          name: title,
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
export function mergeLivePois(existingPois: ScenicPOI[], livePois: ScenicPOI[]): ScenicPOI[] {
  if (livePois.length === 0) return existingPois;

  // Drop generic placeholder mid-route crossing when we have real live landmarks
  const base = existingPois.filter((p) => !p.id.startsWith('poi-enroute-mid-'));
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

  return merged.sort((a, b) => a.progressPct - b.progressPct);
}

/**
 * Re-scores Left vs. Right window seats LIVE using actual corridor POIs,
 * live Open-Meteo cloud cover & rainfall, solar glare geometry, and NOAA Aurora Kp.
 */
export function optimizeFlightOverviewLive(
  flight: FlightRecord,
  pois: ScenicPOI[],
  weather: RouteWeatherReport,
  aurora: AuroraForecast | null
): RouteOverview {
  const glare = computeRouteSunGlare(flight);
  let leftPoints = 5.4;
  let rightPoints = 5.4;

  const leftHighlights: string[] = [];
  const rightHighlights: string[] = [];
  let topPoi: { poi: ScenicPOI; weight: number } | null = null;

  for (const poi of pois) {
    const vis = evaluatePoiVisibility(flight, poi, weather, 'auto', 'auto');
    const baseWeight =
      poi.category === 'Volcano' || poi.category === 'Glacier' || poi.category === 'Canyon'
        ? 1.5
        : poi.category === 'Mountain' || poi.category === 'Coastline' || poi.category === 'Monument'
        ? 1.25
        : 1.0;

    // Live visibility multiplier: clear skies & waterfall rain boost score; heavy cloud/night dims it
    const visMultiplier =
      vis.status === 'prime'
        ? 1.25
        : vis.status === 'fair'
        ? 0.9
        : 0.38;

    const effective = baseWeight * visMultiplier;

    if (!topPoi || effective > topPoi.weight) {
      topPoi = { poi, weight: effective };
    }

    if (poi.side === 'LEFT') {
      leftPoints += effective;
      if (leftHighlights.length < 3) leftHighlights.push(poi.name);
    } else if (poi.side === 'RIGHT') {
      rightPoints += effective;
      if (rightHighlights.length < 3) rightHighlights.push(poi.name);
    } else {
      leftPoints += effective * 0.45;
      rightPoints += effective * 0.45;
    }
  }

  // Sun glare comfort factor (harsh direct glare gently penalizes that cabin side)
  if (!glare.isFullNight) {
    if (glare.leftSunPct >= 65 && glare.rightSunPct <= 40) {
      leftPoints -= 0.7;
      rightPoints += 0.4;
    } else if (glare.rightSunPct >= 65 && glare.leftSunPct <= 40) {
      rightPoints -= 0.7;
      leftPoints += 0.4;
    }
  }

  // Golden hour / Sunrise / Sunset bonus
  const hasSolarEvent =
    !glare.isFullNight &&
    /sunrise|sunset|golden/i.test(glare.solarEventLabel);
  if (hasSolarEvent) {
    if (glare.sunSide === 'LEFT') leftPoints += 0.65;
    else rightPoints += 0.65;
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
    if (polewardSide === 'LEFT') leftPoints += 1.1;
    else rightPoints += 1.1;
  }

  const clampRating = (v: number) => Number(Math.max(4.8, Math.min(9.8, v)).toFixed(1));
  let leftRating = clampRating(leftPoints);
  let rightRating = clampRating(rightPoints);

  // Break exact ties cleanly in favor of the lower-glare side
  if (leftRating === rightRating) {
    if (glare.shadeSide === 'LEFT') leftRating = clampRating(leftRating + 0.3);
    else rightRating = clampRating(rightRating + 0.3);
  }

  const recommendedSide: 'LEFT' | 'RIGHT' = leftRating >= rightRating ? 'LEFT' : 'RIGHT';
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

  const sideWord = recommendedSide === 'LEFT' ? 'Left window (A)' : 'Right window (F)';
  const topHighlightText =
    winnerHighlights.length > 0
      ? `featuring ${formatList(winnerHighlights.slice(0, 2))}`
      : `aligned for ${flight.origin.city} departure and ${flight.destination.city} arrival`;

  const recommendationReason = `${sideWord} is the stronger pick (${Math.max(leftRating, rightRating)} vs. ${Math.min(
    leftRating,
    rightRating
  )}), ${topHighlightText}, with ${skySummary} ${glarePhrase}.`;

  const leftNames = pois
    .filter((p) => p.side === 'LEFT' || p.side === 'BOTH')
    .map((p) => p.name.split(/\s*[&–—,]\s*/)[0].trim())
    .slice(0, 3);
  const rightNames = pois
    .filter((p) => p.side === 'RIGHT' || p.side === 'BOTH')
    .map((p) => p.name.split(/\s*[&–—,]\s*/)[0].trim())
    .slice(0, 3);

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

  const leftSideSummary = hasCuratedLeft
    ? flight.aiOverview.leftSideSummary
    : leftNames.length > 0
    ? `Left windows (A) sweep past ${formatList(leftNames)} ${leftSunPhrase}`
    : `Left windows (A) look across open horizons and ${flight.origin.city} departure turns ${leftSunPhrase}`;

  const rightSideSummary = hasCuratedRight
    ? flight.aiOverview.rightSideSummary
    : rightNames.length > 0
    ? `Right windows (F) frame ${formatList(rightNames)} ${rightSunPhrase}`
    : `Right windows (F) look across wide coastal horizons arriving into ${flight.destination.city} ${rightSunPhrase}`;

  const sunlightNote = glare.isFullNight
    ? hasLiveAurora
      ? `Night crossing with NOAA Kp ${aurora?.kpIndex.toFixed(1)} — look ${polewardSide.toLowerCase()} for potential aurora glow.`
      : 'Night flight — city skylines, coastal highways, and illuminated harbors stand out best on climb and approach.'
    : hasSolarEvent
    ? `${glare.solarEventLabel} (${glare.solarEventDetail}) · Shade favors ${glare.shadeSide === 'LEFT' ? 'Left (A)' : 'Right (F)'}.`
    : `Sun sits mostly on the ${glare.leftSunPct > glare.rightSunPct ? 'left' : 'right'} (${Math.max(
        glare.leftSunPct,
        glare.rightSunPct
      )}%) — ${glare.shadeSide === 'LEFT' ? 'Left (A)' : 'Right (F)'} stays cooler and glare-free.`;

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
  };
}
