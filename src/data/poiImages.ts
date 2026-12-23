import type { ScenicPOI } from '../types/flight';
import { BAD_AERIAL_IMAGE_RX } from '../utils/aerialCuration';

// Serve POI thumbnails on-demand as lazy image URLs instead of 18 eager ES imports
// so initial app startup does not trigger a burst of 18 module requests.
// Vite copies src/assets -> dist/src/assets during production builds via copy-unbundled-src-assets.
const PRESET_POI_THUMBNAILS: Record<string, string> = {
  // AS 1129 (OGG -> ITO)
  'haleakala-crater': '/src/assets/images/poi_haleakala_crater_1797495043574.webp',
  'hana-sea-cliffs': '/src/assets/images/poi_hana_cliffs_1797495042033.webp',
  'alenuiahaha-channel': '/src/assets/images/poi_alenuihaha_channel_1797495065118.webp',
  'kohala-valleys': '/src/assets/images/poi_waipio_cliffs_1797495043432.webp',
  'mauna-kea-approach': '/src/assets/images/poi_mauna_kea_1797495041707.webp',

  // AS 1067 (KOA -> HNL)
  'koa-kohala-coast': '/src/assets/images/poi_kohala_lava_1797495065174.webp',
  'koa-molokini-makena': '/src/assets/images/poi_molokini_maui_1797495065516.webp',
  'koa-haleakala-crater': '/src/assets/images/poi_haleakala_crater_1797495043574.webp',
  'koa-haleakala-maui': '/src/assets/images/poi_molokini_maui_1797495065516.webp',
  'koa-lanai-channel': '/src/assets/images/poi_lanai_channel_1797495064987.webp',
  'koa-diamond-head': '/src/assets/images/poi_diamond_head_1797495041947.webp',

  // DL 650 (HNL -> JFK)
  'dl650-diamond-head': '/src/assets/images/poi_waikiki_dusk_1797495065284.webp',
  'dl650-golden-gate': '/src/assets/images/poi_golden_gate_1797495043511.webp',
  'dl650-lake-tahoe': '/src/assets/images/poi_lake_tahoe_1797495069117.webp',
  'dl650-chicago-lake': '/src/assets/images/poi_chicago_sunrise_1797495089601.webp',
  'dl650-manhattan': '/src/assets/images/poi_manhattan_harbor_1797495092706.webp',

  // DL 5780 (LGA -> MKE)
  'dl5780-midtown-nyc': '/src/assets/images/poi_midtown_night_1797495088038.webp',
  'dl5780-niagara': '/src/assets/images/poi_niagara_night_1797495091872.webp',
  'dl5780-detroit-river': '/src/assets/images/poi_detroit_river_1797495091895.webp',
  'dl5780-milwaukee-harbor': '/src/assets/images/poi_milwaukee_harbor_1797495089252.webp',
};

const BASE = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';

/**
 * Computes a free, keyless Esri World Imagery aerial satellite tile URL centered on a POI's coordinates.
 * Guarantees every landmark on Earth has a real aerial photo even when no Wikipedia/curated photo exists.
 */
function buildSatelliteAerialTileUrl(lat: number, lon: number, zoom = 11): string {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`;
}

const WIKI_PHOTO_CACHE_PREFIX = 'ws_wiki_photo_v8_';
const memoryPhotoCache = new Map<string, string | null>();
const photoAttributionByUrl = new Map<string, PhotoAttribution>();

export interface PhotoAttribution {
  label: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  sourceUrl?: string;
}

function stripHtmlTags(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function getPhotoAttribution(url?: string): PhotoAttribution | null {
  if (!url) return null;
  const cached = photoAttributionByUrl.get(url);
  if (cached) return cached;
  if (isSatelliteTileFallbackUrl(url)) {
    return {
      label: 'Aerial imagery © Esri World Imagery',
      license: 'Esri World Imagery',
    };
  }
  if (url.includes('/assets/images/poi_') && url.endsWith('.webp')) {
    return {
      label: 'Window Seat aerial preview artwork',
      license: 'Window Seat',
    };
  }
  if (url.includes('wikimedia.org') || url.includes('wikipedia.org')) {
    return {
      label: 'Photo via Wikimedia Commons (license details loading)',
      sourceUrl: 'https://commons.wikimedia.org/',
    };
  }
  return null;
}

/**
 * Fetches exact author & license metadata from Wikimedia Commons for a resolved photo URL.
 */
export async function resolvePhotoAttribution(url?: string): Promise<PhotoAttribution | null> {
  if (!url) return null;
  const existing = photoAttributionByUrl.get(url);
  if (existing && existing.license) return existing;

  const fallback = getPhotoAttribution(url);
  if (!url.includes('upload.wikimedia.org')) return fallback;

  // Extract Commons filename from thumb URL: .../thumb/a/ab/File_Name.jpg/500px-File_Name.jpg
  let fileName = '';
  const thumbMatch = url.match(/\/thumb\/[^/]+\/[^/]+\/([^/]+)\//);
  if (thumbMatch) {
    fileName = decodeURIComponent(thumbMatch[1]);
  } else {
    const directMatch = url.match(/\/([^/?#]+)(?:\?|$)/);
    if (directMatch) fileName = decodeURIComponent(directMatch[1]);
  }
  if (!fileName) return fallback;

  try {
    const metaUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(`File:${fileName}`)}` +
      `&prop=imageinfo&iiprop=extmetadata|url&format=json&origin=*`;
    const res = await fetch(metaUrl);
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            imageinfo?: Array<{
              descriptionurl?: string;
              extmetadata?: {
                Artist?: { value?: string };
                LicenseShortName?: { value?: string };
                LicenseUrl?: { value?: string };
              };
            }>;
          }
        >;
      };
    };
    const pages = json.query?.pages ? Object.values(json.query.pages) : [];
    const info = pages[0]?.imageinfo?.[0];
    if (!info) return fallback;
    const author = stripHtmlTags(info.extmetadata?.Artist?.value).slice(0, 64);
    const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value);
    const licenseUrl = info.extmetadata?.LicenseUrl?.value;
    const sourceUrl = info.descriptionurl;
    const parts = [
      author ? `Photo: ${author}` : 'Wikimedia Commons',
      license || 'See Commons license',
    ];
    const attr: PhotoAttribution = {
      label: parts.join(' · '),
      author: author || undefined,
      license: license || undefined,
      licenseUrl: licenseUrl || undefined,
      sourceUrl: sourceUrl || undefined,
    };
    photoAttributionByUrl.set(url, attr);
    return attr;
  } catch {
    return fallback;
  }
}
const BAD_PHOTO_RX = BAD_AERIAL_IMAGE_RX;
const REAL_PHOTO_EXT_RX = /\.(jpe?g|webp)(\?|$)/i;
const WRONG_TOPIC_TITLE_RX = /\b(mars|martian|jupiter|saturn|pluto|moon|lunar|exoplanet|camp randall|badgers|football|politician|minister|emperor|king|queen|archduke|biography|actor|singer|player)\b/i;
const PORTRAIT_FILE_RX = /(portrait|headshot|official_photo|bundesarchiv|minister|emperor|kaiser|franz_josef_i|strauss|person|profile_pic)/i;

export function isSatelliteTileFallbackUrl(url?: string): boolean {
  return Boolean(url && url.includes('arcgisonline.com/ArcGIS/rest/services/World_Imagery'));
}

function isValidWikiThumb(thumb?: { source?: string; width?: number; height?: number }): string | null {
  const src = thumb?.source;
  if (!src || !REAL_PHOTO_EXT_RX.test(src) || BAD_PHOTO_RX.test(src) || PORTRAIT_FILE_RX.test(src)) {
    return null;
  }
  const w = thumb?.width ?? 0;
  const h = thumb?.height ?? 0;
  // Require landscape-leaning scenic ratio (>= 0.92) so vertical human portraits are rejected
  const isGoodAspect = w === 0 || h === 0 || (w / Math.max(1, h) >= 0.92 && w / Math.max(1, h) <= 2.6);
  return isGoodAspect ? src : null;
}

function buildCleanWikiQuery(name: string): string {
  const stripped = name
    .replace(/\b(Climb-Out|Approach|Metro|Volcanic Cone|Granite Peaks|Fishing Villages?|& Pitch)\b/gi, '')
    .trim();
  const parts = stripped.split(/\s*[&–—,/(]\s*/).map((s) => s.trim()).filter(Boolean);
  const first = parts[0] || stripped;
  const second = parts[1] || '';
  // Preserve shared geographic nouns across "&" (e.g. "Franz Josef & Fox Glaciers" -> "Franz Josef Glacier")
  const geoSuffix = second.match(/\b(Glaciers?|Mountains?|Peaks?|Lakes?|Falls|Islands?|Cliffs?|Fjords?|Canyons?|Volcanoes?|Crater|Harbour|Harbor|Bay|Reef|National Park)\b/i);
  if (geoSuffix && !new RegExp(geoSuffix[1].replace(/s$/i, ''), 'i').test(first)) {
    const singular = geoSuffix[1].replace(/s$/i, '');
    return `${first} ${singular}`.trim();
  }
  return first;
}

function sharesTopicTokens(queryName: string, candidateTitle?: string): boolean {
  if (!candidateTitle) return false;
  if (WRONG_TOPIC_TITLE_RX.test(candidateTitle) && !WRONG_TOPIC_TITLE_RX.test(queryName)) {
    return false;
  }
  const stop = new Set(['the', 'of', 'and', 'in', 'at', 'on', 'bay', 'park', 'lake', 'mount', 'mt', 'island', 'view', 'skyline', 'coast', 'coastline', 'harbor', 'river']);
  const qTokens = queryName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  if (qTokens.length === 0) return true;
  const cLower = candidateTitle.toLowerCase();
  const matches = qTokens.filter((t) => cLower.includes(t)).length;
  return matches >= Math.min(2, qTokens.length);
}

/**
 * Fetches a real, high-resolution Wikimedia/Wikipedia photograph for any landmark name on Earth
 * (100% free, keyless, CORS-open, cached in memory + sessionStorage).
 * Tries exact Wikipedia page-title match FIRST before fallback search so landmarks like
 * "American Family Field" or "Arctic Polar Ice Cap" never get mismatched to wrong stadiums or planets!
 */
export async function resolveLivePoiPhoto(name: string): Promise<string | null> {
  const cleanName = buildCleanWikiQuery(name);
  if (!cleanName || cleanName.length < 3) return null;

  const key = cleanName.toLowerCase();
  if (memoryPhotoCache.has(key)) {
    return memoryPhotoCache.get(key) ?? null;
  }
  try {
    const stored = sessionStorage.getItem(`${WIKI_PHOTO_CACHE_PREFIX}${key}`);
    if (stored !== null) {
      const val = stored === '__none__' ? null : stored;
      memoryPhotoCache.set(key, val);
      return val;
    }
  } catch {
    // ignore storage errors
  }

  const cacheAndReturn = (src: string) => {
    memoryPhotoCache.set(key, src);
    try {
      sessionStorage.setItem(`${WIKI_PHOTO_CACHE_PREFIX}${key}`, src);
    } catch {
      // ignore
    }
    return src;
  };

  try {
    // Pass 1: Direct exact Wikipedia page-title lookup (with redirects)
    const exactUrl =
      `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(cleanName)}` +
      `&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=500&format=json&origin=*`;
    const exactRes = await fetch(exactUrl);
    if (exactRes.ok) {
      const exactJson = (await exactRes.json()) as {
        query?: { pages?: Record<string, { title?: string; missing?: string; thumbnail?: { source?: string; width?: number; height?: number } }> };
      };
      const exactPages = exactJson.query?.pages ? Object.values(exactJson.query.pages) : [];
      for (const p of exactPages) {
        if (p.missing !== undefined) continue;
        if (WRONG_TOPIC_TITLE_RX.test(p.title || '') && !WRONG_TOPIC_TITLE_RX.test(cleanName)) continue;
        const src = isValidWikiThumb(p.thumbnail);
        if (src) return cacheAndReturn(src);
      }
    }

    // Pass 2: Clean title-focused search fallback with strict topic-overlap validation
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&generator=search` +
      `&gsrsearch=${encodeURIComponent(cleanName)}&gsrlimit=6` +
      `&prop=pageimages&piprop=thumbnail&pithumbsize=500&format=json&origin=*`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      query?: { pages?: Record<string, { index?: number; title?: string; thumbnail?: { source?: string; width?: number; height?: number } }> };
    };
    const pages = json.query?.pages ? Object.values(json.query.pages) : [];
    pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
    for (const p of pages) {
      if (!sharesTopicTokens(cleanName, p.title)) continue;
      const src = isValidWikiThumb(p.thumbnail);
      if (src) return cacheAndReturn(src);
    }
  } catch {
    // offline or transient failure
  }

  memoryPhotoCache.set(key, null);
  try {
    sessionStorage.setItem(`${WIKI_PHOTO_CACHE_PREFIX}${key}`, '__none__');
  } catch {
    // ignore
  }
  return null;
}

export function getPoiThumbnailUrl(
  poi: Pick<ScenicPOI, 'id' | 'thumbnailUrl'> & Partial<Pick<ScenicPOI, 'lat' | 'lon'>>
): string | undefined {
  const safeThumb =
    poi.thumbnailUrl &&
    REAL_PHOTO_EXT_RX.test(poi.thumbnailUrl) &&
    !BAD_PHOTO_RX.test(poi.thumbnailUrl)
      ? poi.thumbnailUrl
      : undefined;
  const raw = safeThumb || PRESET_POI_THUMBNAILS[poi.id];
  if (raw) {
    return raw.startsWith('/') ? `${BASE}${raw.slice(1)}` : raw;
  }
  if (typeof poi.lat === 'number' && typeof poi.lon === 'number') {
    return buildSatelliteAerialTileUrl(poi.lat, poi.lon, 13);
  }
  return undefined;
}
