/**
 * Converts verbose compound landmark titles into crisp, scannable 2-4 word names
 * (e.g. "Statue of Liberty & New York Harbor" -> "Statue of Liberty",
 * "Milwaukee Lakefront & Hoan Bridge Approach" -> "Milwaukee Lakefront")
 * while keeping full detail in the description.
 */
const EXACT_LANDMARK_RENAMES: Record<string, string> = {
  'New York Skyline & Harbor Climb-Out': 'Manhattan Skyline',
  'Empire State & Midtown Skyline': 'Empire State Building',
  'Statue of Liberty & New York Harbor': 'Statue of Liberty',
  'Delaware Water Gap & Pocono Ridges': 'Delaware Water Gap',
  'Detroit & Windsor Riverfront': 'Detroit Riverfront',
  'Milwaukee Lakefront & Hoan Bridge Approach': 'Milwaukee Lakefront',
  'Kahului Bay, Pāʻia & Hoʻokipa Coast': 'Hoʻokipa & North Shore',
  'Haleakalā Volcanic Crater': 'Haleakalā Crater',
  'Hāna Emerald Sea Cliffs': 'Hāna Sea Cliffs',
  'West Molokaʻi, Lāʻau Point & Pāpōhaku Beach': 'West Molokaʻi Cliffs',
  'Waikīkī Skyline & Diamond Head (Mid-Distance)': 'Waikīkī & Diamond Head',
  'West Maui Mountains (Mauna Kahālāwai)': 'West Maui Mountains',
  'Matterhorn & Pennine Alps': 'Matterhorn',
  'Mont Blanc Massif & Chamonix Glaciers': 'Mont Blanc',
  'Dolomites & Tre Cime di Lavaredo': 'Italian Dolomites',
  'Cerro Fitz Roy & Southern Patagonian Ice Field': 'Mount Fitz Roy',
  'Perito Moreno Glacier & Lago Argentino': 'Perito Moreno Glacier',
  'Mount Aconcagua & High Andes Spine': 'Mount Aconcagua',
  'Glacier National Park & Crown of the Continent': 'Glacier National Park',
  'Canadian Rockies & Bow Valley Peaks': 'Canadian Rockies',
  'Lake Superior & Whitefish Bay': 'Lake Superior',
  'Mount Rainier Summit': 'Mount Rainier',
};

export function simplifyLandmarkName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  if (EXACT_LANDMARK_RENAMES[trimmed]) {
    return EXACT_LANDMARK_RENAMES[trimmed];
  }

  // Strip trailing aviation suffixes & parentheticals like "(Mid-Distance)", "Climb-Out", "Approach"
  let cleaned = trimmed
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+(?:Climb-Out|Climbout|Final Approach|Approach|Overlook|Corridor)$/i, '')
    .trim();

  if (EXACT_LANDMARK_RENAMES[cleaned]) {
    return EXACT_LANDMARK_RENAMES[cleaned];
  }

  // If title chains multiple landmarks with " & " or ", " and exceeds 26 chars, keep the primary landmark
  if (cleaned.length > 26 && /\s+&\s+/.test(cleaned)) {
    const first = cleaned.split(/\s+&\s+/)[0].trim();
    if (first.length >= 6) {
      cleaned = first;
    }
  }
  if (cleaned.length > 28 && /,\s+/.test(cleaned)) {
    const first = cleaned.split(/,\s+/)[0].trim();
    if (first.length >= 6) {
      cleaned = first;
    }
  }

  return cleaned;
}
