import React, { useEffect, useState } from 'react';
import type { ScenicPOI } from '../types/flight';
import { PoiCategoryIcon } from './PoiCategoryIcon';

interface PoiThumbnailProps {
  src?: string;
  alt: string;
  category?: ScenicPOI['category'];
  onExpand?: () => void;
}

export const PoiThumbnail: React.FC<PoiThumbnailProps> = ({
  src,
  alt,
  category = 'Coastline',
  onExpand,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  // Clean frosted category-icon tile fallback when offline or if image fails
  if (!src || failed) {
    return (
      <div
        aria-label={alt}
        className="w-[68px] h-[68px] rounded-xl border border-white/12 bg-gradient-to-br from-white/[0.09] to-white/[0.02] flex items-center justify-center shrink-0"
      >
        <PoiCategoryIcon category={category} className="w-6 h-6 opacity-85" />
      </div>
    );
  }

  if (onExpand) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onExpand();
        }}
        aria-label={`Expand photo of ${alt}`}
        title="Tap to expand photo"
        className="w-[68px] h-[68px] rounded-xl overflow-hidden border border-white/15 bg-white/[0.04] shrink-0 active:scale-95 hover:border-white/40 transition cursor-zoom-in"
      >
        <img
          src={src}
          alt={alt}
          width={68}
          height={68}
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      </button>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={68}
      height={68}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      onError={() => setFailed(true)}
      className="w-[68px] h-[68px] rounded-xl object-cover border border-white/15 bg-white/[0.04] shrink-0"
    />
  );
};
