import React from 'react';
import {
  Anchor,
  Building2,
  Compass,
  Flame,
  Landmark,
  Mountain,
  Palmtree,
  Snowflake,
  Sparkles,
  TreePine,
  Trophy,
  Waves,
} from 'lucide-react';
import type { ScenicPOI } from '../types/flight';

interface PoiCategoryIconProps {
  category: ScenicPOI['category'];
  name?: string;
  badge?: boolean;
  className?: string;
}

/**
 * Expressive, name-aware aerial landmark icon system.
 * Recognizes specific feature subtypes (Stadiums/Fields, Bridges/Harbors, Parks/Forests,
 * Lakes/Rivers, Skylines, Snow Peaks, Volcanoes, Glaciers, Canyons, Islands, Monuments, Auroras)
 * and optionally wraps in a soft tinted rounded tile for instant scannability.
 */
export const PoiCategoryIcon: React.FC<PoiCategoryIconProps> = ({
  category,
  name = '',
  badge = false,
  className = 'w-4 h-4',
}) => {
  const lower = name.toLowerCase();

  let IconComp: React.ComponentType<{ className?: string }> = Mountain;
  let iconColor = 'text-[#38BDF8]';
  let tileBg = 'bg-[#38BDF8]/14 border-[#38BDF8]/25';

  if (/\b(stadium|field|arena|parkway|coliseum|speedway|circuit)\b/.test(lower)) {
    IconComp = Trophy;
    iconColor = 'text-[#FBBF24]';
    tileBg = 'bg-[#FBBF24]/14 border-[#FBBF24]/25';
  } else if (/\b(harbor|harbour|port|marina|bay|bridge|strait|canal)\b/.test(lower) && category !== 'Skyline') {
    IconComp = Anchor;
    iconColor = 'text-[#60A5FA]';
    tileBg = 'bg-[#60A5FA]/14 border-[#60A5FA]/25';
  } else if (/\b(forest|woods|national park|park|valley|meadow)\b/.test(lower) && category !== 'Glacier' && category !== 'Canyon') {
    IconComp = TreePine;
    iconColor = 'text-[#34D399]';
    tileBg = 'bg-[#34D399]/14 border-[#34D399]/25';
  } else {
    switch (category) {
      case 'Mountain':
        IconComp = Mountain;
        iconColor = 'text-[#7DD3FC]';
        tileBg = 'bg-[#38BDF8]/14 border-[#38BDF8]/25';
        break;
      case 'Volcano':
        IconComp = Flame;
        iconColor = 'text-[#FB923C]';
        tileBg = 'bg-[#FB923C]/15 border-[#FB923C]/28';
        break;
      case 'Coastline':
      case 'Waterway':
        IconComp = Waves;
        iconColor = 'text-[#22D3EE]';
        tileBg = 'bg-[#22D3EE]/14 border-[#22D3EE]/25';
        break;
      case 'Skyline':
        IconComp = Building2;
        iconColor = 'text-[#93C5FD]';
        tileBg = 'bg-[#60A5FA]/15 border-[#60A5FA]/28';
        break;
      case 'Glacier':
        IconComp = Snowflake;
        iconColor = 'text-[#BAE6FD]';
        tileBg = 'bg-[#BAE6FD]/14 border-[#BAE6FD]/25';
        break;
      case 'Canyon':
        IconComp = Compass;
        iconColor = 'text-[#F59E0B]';
        tileBg = 'bg-[#F59E0B]/15 border-[#F59E0B]/28';
        break;
      case 'Aurora':
        IconComp = Sparkles;
        iconColor = 'text-[#34D399]';
        tileBg = 'bg-[#34D399]/15 border-[#34D399]/28';
        break;
      case 'Island':
        IconComp = Palmtree;
        iconColor = 'text-[#34D399]';
        tileBg = 'bg-[#34D399]/14 border-[#34D399]/25';
        break;
      case 'Monument':
        IconComp = Landmark;
        iconColor = 'text-[#FCD34D]';
        tileBg = 'bg-[#FCD34D]/14 border-[#FCD34D]/25';
        break;
      default:
        IconComp = Mountain;
        iconColor = 'text-[#38BDF8]';
        tileBg = 'bg-[#38BDF8]/14 border-[#38BDF8]/25';
        break;
    }
  }

  if (badge) {
    return (
      <span
        className={`inline-flex items-center justify-center w-6 h-6 rounded-lg border shrink-0 ${tileBg}`}
      >
        <IconComp className={`w-3.5 h-3.5 ${iconColor}`} />
      </span>
    );
  }

  return <IconComp className={`${className} ${iconColor}`} />;
};
