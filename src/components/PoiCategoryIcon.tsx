import React from 'react';
import {
  Mountain,
  Waves,
  Building2,
  Snowflake,
  Flame,
  Compass,
  Sparkles,
  Palmtree,
  Navigation,
  Landmark,
} from 'lucide-react';
import type { ScenicPOI } from '../types/flight';

interface PoiCategoryIconProps {
  category: ScenicPOI['category'];
  className?: string;
}

export const PoiCategoryIcon: React.FC<PoiCategoryIconProps> = ({
  category,
  className = 'w-4 h-4',
}) => {
  switch (category) {
    case 'Mountain':
      return <Mountain className={`${className} text-sky-400`} />;
    case 'Volcano':
      return <Flame className={`${className} text-orange-400`} />;
    case 'Coastline':
      return <Waves className={`${className} text-cyan-400`} />;
    case 'Skyline':
      return <Building2 className={`${className} text-indigo-300`} />;
    case 'Glacier':
      return <Snowflake className={`${className} text-sky-200`} />;
    case 'Canyon':
      return <Compass className={`${className} text-amber-400`} />;
    case 'Aurora':
      return <Sparkles className={`${className} text-emerald-400`} />;
    case 'Island':
      return <Palmtree className={`${className} text-emerald-400`} />;
    case 'Waterway':
      return <Navigation className={`${className} text-blue-400`} />;
    case 'Monument':
      return <Landmark className={`${className} text-amber-300`} />;
    default:
      return <Mountain className={`${className} text-sky-400`} />;
  }
};
