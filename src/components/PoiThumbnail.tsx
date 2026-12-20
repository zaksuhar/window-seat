import React, { useEffect, useState } from 'react';
import type { ScenicPOI } from '../types/flight';
import { isSatelliteTileFallbackUrl, resolveLivePoiPhoto } from '../data/poiImages';
import { PoiCategoryIcon } from './PoiCategoryIcon';

interface PoiThumbnailProps {
  src?: string;
  alt: string;
  category?: ScenicPOI['category'];
  onExpand?: (resolvedUrl: string) => void;
}

export const PoiThumbnail: React.FC<PoiThumbnailProps> = ({
  src,
  alt,
  category = 'Coastline',
  onExpand,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setFailed(false);

    // If no curated/Wikimedia photo was attached (e.g. falling back to a raw Esri tile),
    // automatically fetch a real high-res Wikipedia photograph for this landmark name.
    if (!src || isSatelliteTileFallbackUrl(src)) {
      let cancelled = false;
      resolveLivePoiPhoto(alt).then((wikiPhoto) => {
        if (!cancelled && wikiPhoto) {
          setResolvedSrc(wikiPhoto);
          setFailed(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [src, alt]);

  // Clean frosted category-icon tile fallback when offline or if image fails
  if (!resolvedSrc || failed) {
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
          onExpand(resolvedSrc);
        }}
        aria-label={`Expand photo of ${alt}`}
        title="Tap to expand photo"
        className="w-[68px] h-[68px] rounded-xl overflow-hidden border border-white/15 bg-white/[0.04] shrink-0 active:scale-95 hover:border-white/40 transition cursor-zoom-in"
      >
        <img
          src={resolvedSrc}
          alt={alt}
          width={68}
          height={68}
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onError={() => {
            // If Wikipedia photo fails to load, gracefully fall back to the satellite tile before icon
            if (src && resolvedSrc !== src) {
              setResolvedSrc(src);
            } else {
              setFailed(true);
            }
          }}
          className="w-full h-full object-cover"
        />
      </button>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      width={68}
      height={68}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      onError={() => {
        if (src && resolvedSrc !== src) {
          setResolvedSrc(src);
        } else {
          setFailed(true);
        }
      }}
      className="w-full h-full object-cover rounded-xl border border-white/15 bg-white/[0.04] shrink-0"
    />
  );
};
