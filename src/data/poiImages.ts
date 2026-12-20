import type { ScenicPOI } from '../types/flight';

// Serve POI thumbnails on-demand as lazy image URLs instead of 18 eager ES imports
// so initial app startup does not trigger a burst of 18 module requests.
// Vite copies src/assets -> dist/src/assets during production builds via copy-unbundled-src-assets.
const PRESET_POI_THUMBNAILS: Record<string, string> = {
  // AS 1129 (OGG -> ITO)
  'haleakala-crater': '/src/assets/images/poi_haleakala_crater_1797495043574.jpg',
  'hana-sea-cliffs': '/src/assets/images/poi_hana_cliffs_1797495042033.jpg',
  'alenuiahaha-channel': '/src/assets/images/poi_alenuihaha_channel_1797495065118.jpg',
  'kohala-valleys': '/src/assets/images/poi_waipio_cliffs_1797495043432.jpg',
  'mauna-kea-approach': '/src/assets/images/poi_mauna_kea_1797495041707.jpg',

  // AS 1067 (KOA -> HNL)
  'koa-kohala-coast': '/src/assets/images/poi_kohala_lava_1797495065174.jpg',
  'koa-haleakala-maui': '/src/assets/images/poi_molokini_maui_1797495065516.jpg',
  'koa-lanai-channel': '/src/assets/images/poi_lanai_channel_1797495064987.jpg',
  'koa-diamond-head': '/src/assets/images/poi_diamond_head_1797495041947.jpg',

  // DL 650 (HNL -> JFK)
  'dl650-diamond-head': '/src/assets/images/poi_waikiki_dusk_1797495065284.jpg',
  'dl650-golden-gate': '/src/assets/images/poi_golden_gate_1797495043511.jpg',
  'dl650-lake-tahoe': '/src/assets/images/poi_lake_tahoe_1797495069117.jpg',
  'dl650-chicago-lake': '/src/assets/images/poi_chicago_sunrise_1797495089601.jpg',
  'dl650-manhattan': '/src/assets/images/poi_manhattan_harbor_1797495092706.jpg',

  // DL 5780 (LGA -> MKE)
  'dl5780-midtown-nyc': '/src/assets/images/poi_midtown_night_1797495088038.jpg',
  'dl5780-niagara': '/src/assets/images/poi_niagara_night_1797495091872.jpg',
  'dl5780-detroit-river': '/src/assets/images/poi_detroit_river_1797495091895.jpg',
  'dl5780-milwaukee-harbor': '/src/assets/images/poi_milwaukee_harbor_1797495089252.jpg',
};

const BASE = import.meta.env.BASE_URL || '/';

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

export function getPoiThumbnailUrl(
  poi: Pick<ScenicPOI, 'id' | 'thumbnailUrl'> & Partial<Pick<ScenicPOI, 'lat' | 'lon'>>
): string | undefined {
  const raw = poi.thumbnailUrl || PRESET_POI_THUMBNAILS[poi.id];
  if (raw) {
    return raw.startsWith('/') ? `${BASE}${raw.slice(1)}` : raw;
  }
  if (typeof poi.lat === 'number' && typeof poi.lon === 'number') {
    return buildSatelliteAerialTileUrl(poi.lat, poi.lon, 11);
  }
  return undefined;
}
