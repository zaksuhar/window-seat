import React, { useEffect, useState } from 'react';
import type { ScenicPOI } from '../types/flight';

interface PoiThumbnailProps {
  src?: string;
  alt: string;
  category?: ScenicPOI['category'];
  onExpand?: () => void;
}

export const PoiThumbnail: React.FC<PoiThumbnailProps> = ({ src, alt, onExpand }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return null;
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
        className="w-[60px] h-[60px] rounded-xl overflow-hidden border border-white/15 bg-white/[0.04] shrink-0 active:scale-95 hover:border-white/40 transition cursor-zoom-in"
      >
        <img
          src={src}
          alt={alt}
          width={60}
          height={60}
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
      width={60}
      height={60}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      onError={() => setFailed(true)}
      className="w-[60px] h-[60px] rounded-xl object-cover border border-white/15 bg-white/[0.04] shrink-0"
    />
  );
};
