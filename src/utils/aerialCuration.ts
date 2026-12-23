/**
 * Google Earth & Chris Burkard-Inspired Aerial Visual Worthiness Curation Engine.
 * Organizes aerial sights around the 5 high-contrast computer vision classes visible from
 * 2,000 ft approach up to 35,000 ft cruise:
 *  1. Hydrological & Water Features (channels, braided rivers, oxbows, deltas, atolls, reefs, waterfalls, salt flats, evaporation ponds)
 *  2. Geological & Volcanic Landforms (craters, calderas, cinder cones, lava flows, canyons, badlands, glaciers, dunes, impact craters)
 *  3. Protected Parks, Preserves & Marine Sanctuaries
 *  4. Distinctive Human-Made Aerial Geometry (universities, stadiums, swim arenas, iconic bridges, dams, skylines, ports, star forts, terraced hillsides)
 *  5. Notable Scenic Coastal, Island & Mountain Towns (cleanly formatted without redundant state suffixes)
 */

const HARD_REJECT_TITLE_RX =
  /\b(elementary school|middle school|high school|prep school|preparatory|academy|kindergarten|seminary|church|chapel|parish|synagogue|mosque|cemetery|graveyard|mortuary|hospital|medical center|clinic|prison|jail|correctional|courthouse|city hall|post office|fire station|police|library|theater|theatre|cinema|hotel|motel|inn|resort|lodge|condominium|condo|shopping|mall|strip mall|store|restaurant|cafe|bakery|bar|brewery|casino|bank|office|headquarters|warehouse|barn|ranch|train station|bus station|subway station|depot|airport|airfield|heliport|highway|interstate|freeway|turnpike|route \d+|exit \d+|street|avenue|boulevard|road|lane|drive|bridge \d+|bridge no\.|covered bridge|footbridge|swing bridge|lift bridge|bascule|lock \d+|war memorial|flag monument|soldiers monument|veterans memorial|historic district|house|mansion|apartment|subdivision|precinct|township|ward \d+|district \d+|zip code|area code|radio|television|newspaper|election|census|murder|shooting|massacre|crash|flight \d+|battle of|list of)\b/i;

const HARD_REJECT_EXTRACT_RX =
  /\b(is (a|an) (private |public |independent |coeducational |catholic |christian |charter |former |historic )?(elementary school|middle school|high school|academy|preparatory school|church|chapel|cemetery|hospital|hotel|resort|shopping|house|mansion|museum|library|restaurant|store|airport|railway station|train station|radio station|television station|war memorial|plaque|covered bridge|swing bridge|lift bridge|footbridge|railroad bridge)|k–12|grades? \d|was born|is an american|was an american|politician|actor|singer|athlete)\b/i;

const STREET_ADDRESS_RX =
  /\b\d+\s+(North|South|East|West)?\s*[A-Z][a-z]+\s+(Street|Avenue|Road|Boulevard|Lane|Drive|Way)\b/;

export const BAD_AERIAL_IMAGE_RX =
  /(\.svg\b|\.tif\b|\.gif\b|\.png(\?|$)|map|chart|outline|topo|usgs|diagram|sketch|locator|location|flag_of_|seal_of_|coat_of_arms|logo|wordmark|insignia|emblem|crest|badge|shield|icon|commons-logo|plan_of_|blueprint|coat-of-arms|habs|haer|historic|monochrome|grayscale|greyscale|black_and_white|b&w|sepia|contour|survey|relief_map|nps_map|nps-|wildlife_refuge|refuge_map|park_map|area_map|bay_map|harbor_map|basemap|openstreetmap|osm_|vector|modis|viirs|iss0|earth_from_space|satellite_view|nasa_worldview|globe_|_globe|blank_|_map|mars_|_mars|martian|planet_|jupiter|saturn|pluto|camp_randall|badger)/i;

export interface AerialExploreScore {
  cleanTitle: string;
  score: number;
  isTown: boolean;
}

/**
 * Strips redundant administrative state/region suffixes from display titles
 * (e.g. "Mākena, Hawaii" -> "Mākena", "Svolvær, Norway" -> "Svolvær").
 */
export function cleanAerialDisplayTitle(rawTitle: string): string {
  return rawTitle
    .replace(/,\s*(Hawaii|Hawaiʻi|California|New York|Alaska|Oregon|Washington|Colorado|Utah|Arizona|Montana|Wyoming|Nevada|Florida|Wisconsin|Michigan|Illinois|Norway|New Zealand|Iceland|Switzerland|Italy|France|Japan|United Kingdom|Scotland|England|Canada|Australia)$/i, '')
    .replace(/\s*\((CDP|census-designated place|unincorporated community|hamlet|village|town)\)$/i, '')
    .trim();
}

/**
 * Cleans Wikipedia extracts into 1 crisp complete sentence — never truncated with "...".
 */
export function cleanCompleteSentence(raw: string | undefined, fallbackTitle: string): string {
  if (!raw) return `${fallbackTitle} stands out cleanly in this aerial view.`;
  const cleaned = raw.replace(/\s+/g, ' ').replace(/\([^)]*\)/g, '').trim();
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 14 && /[.!?]$/.test(s) && !s.endsWith('...') && !s.endsWith('…'));
  return sentences[0] || `${fallbackTitle} stands out cleanly in this aerial view.`;
}

/**
 * Evaluates whether a Wikipedia GeoSearch article is visually compelling from above
 * for Google Earth-style grey discovery dots. Returns null if rejected.
 */
export function scoreAerialExploreCandidate(
  title: string,
  extract: string,
  hasPhoto: boolean
): AerialExploreScore | null {
  const trimmed = title.trim();
  if (!trimmed || trimmed.length < 3) return null;
  if (HARD_REJECT_TITLE_RX.test(trimmed)) return null;

  const intro = (extract || '').slice(0, 340);
  if (HARD_REJECT_EXTRACT_RX.test(intro) || STREET_ADDRESS_RX.test(intro)) {
    return null;
  }

  const combined = `${trimmed} ${intro}`;
  const cleanTitle = cleanAerialDisplayTitle(trimmed);

  // Tier 1: Geological, Volcanic & Iconic Hydrological Wonders (Chris Burkard aerial signature)
  if (
    /\b(volcano|stratovolcano|crater|impact crater|caldera|cinder cone|lava flow|lava field|geyser|glacier|icefield|fjord|canyon|badlands|mesa|butte|gorge|waterfall|falls|sea arch|sea stack|atoll|salt flat|playa|evaporation pond|sand dunes?|braided river|oxbow|river delta)\b/i.test(
      combined
    )
  ) {
    return { cleanTitle, score: 10 + (hasPhoto ? 1.0 : 0), isTown: false };
  }

  // Tier 2: Protected Parks, Nature Preserves, Marine Sanctuaries & Coral Reefs
  if (
    /\b(national park|state park|natural area reserve|nature preserve|nature reserve|wildlife refuge|marine reserve|marine sanctuary|wilderness|national monument|botanical garden|coral reef|barrier reef|reef)\b/i.test(
      combined
    )
  ) {
    return { cleanTitle, score: 9.4 + (hasPhoto ? 0.9 : 0), isTown: false };
  }

  // Tier 3: City Skylines, Dramatic Channels, Waterways, Mountains, Sea Cliffs, Beaches, Bays, Capes & Islands
  if (
    /\b(skyline|downtown|financial district|waterfront|skyscraper|channel|strait|sound|inlet|estuary|lagoon|mountain|mount |mt\.|puʻu|puu |peak|summit|ridge|range|valley|pali|sea cliff|cliff|headland|point|cape|peninsula|bay|beach|cove|harbor|harbour|island|islet|lighthouse)\b/i.test(
      combined
    )
  ) {
    return { cleanTitle, score: 9.0 + (hasPhoto ? 0.8 : 0), isTown: false };
  }

  // Tier 4: Recognizable Human-Made Aerial Geometry (Universities, Stadiums, Swim Arenas, Ports, Dams, Star Forts, Bridges, Skylines, Terraces)
  if (
    /\b(stadium|swim stadium|aquatic center|arena|ballpark|coliseum|speedway|racetrack|university|campus|dam|reservoir|lake|suspension bridge|cable-stayed bridge|causeway|container terminal|port of|star fort|walled city|fortress|castle|observatory|skyline|terraced|vineyard)\b/i.test(
      combined
    )
  ) {
    return { cleanTitle, score: 8.3 + (hasPhoto ? 0.7 : 0), isTown: false };
  }

  // Tier 5: Notable Scenic Coastal / Island / Mountain Towns & Villages (secondary to natural wonders)
  if (
    /\b(coastal|seaside|harbor|harbour|beach|island|mountain|alpine|fishing|resort|historic)\b/i.test(intro) &&
    /\b(town|village|community|census-designated place|settlement|city)\b/i.test(intro)
  ) {
    return { cleanTitle, score: 6.4 + (hasPhoto ? 0.5 : 0), isTown: true };
  }

  return null;
}
