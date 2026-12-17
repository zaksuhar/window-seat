import React, { useEffect, useState } from 'react';
import type { ScenicPOI } from '../types/flight';

interface PoiThumbnailProps {
  src?: string;
  alt: string;
  category?: ScenicPOI['category'];
}

export const PoiThumbnail: React.FC<PoiThumbnailProps> = ({ src, alt }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return null;
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="w-[60px] h-[60px] rounded-xl object-cover border border-white/15 bg-white/[0.04] shrink-0"
    />
  );
};
