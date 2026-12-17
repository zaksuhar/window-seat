import type { ScenicPOI } from '../types/flight';

export function getPoiGoogleSearchUrl(poi: Pick<ScenicPOI, 'name' | 'category'>): string {
  const cleanName = poi.name.trim();
  const categoryHint =
    poi.category && !cleanName.toLowerCase().includes(poi.category.toLowerCase())
      ? ` ${poi.category}`
      : '';
  const query = `${cleanName}${categoryHint} overview facts`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}
