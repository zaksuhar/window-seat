import React, { useEffect, useState } from 'react';
import type { ScenicPOI } from '../types/flight';
import { isSatelliteTileFallbackUrl, resolveLivePoiPhoto } from '../data/poiImages';
import { PoiCategoryIcon } from './PoiCategoryIcon';

interface PoiThumbnailProps {
  src?: string;
  alt: string;
  wikiTitle?: string;
  category?: ScenicPOI['category'];
  onExpand?: (resolvedUrl: string) => void;
}

export const PoiThumbnail: React.FC<PoiThumbnailProps> = ({
  src,
  alt,
  wikiTitle,
  category = 'Coastline',
  onExpand,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setFailed(false);

    // If no curated/Wikimedia photo was attached (e.g. falling back to a raw Esri tile),
    // automatically fetch a real high-res Wikipedia photograph in 1 batched route request.
    if (!src || isSatelliteTileFallbackUrl(src)) {
      let cancelled = false;
      resolveLivePoiPhoto(alt, wikiTitle).then((wikiPhoto) => {
        if (!cancelled && wikiPhoto) {
          setResolvedSrc(wikiPhoto);
          setFailed(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [src, alt, wikiTitle]);

  // Reject black-and-white / monochrome archival photos and white-background line-art maps automatically
  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (!resolvedSrc || resolvedSrc === src) return;
    try {
      const sample = document.createElement('canvas');
      sample.width = 16;
      sample.height = 16;
      const ctx = sample.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const { data } = ctx.getImageData(0, 0, 16, 16);
      let chromaSum = 0;
      let nearWhiteCount = 0;
      const total = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        chromaSum += max - min;
        if (r > 232 && g > 232 && b > 232) nearWhiteCount++;
      }
      const avgChroma = chromaSum / total;
      const whiteRatio = nearWhiteCount / total;
      // Reject pure grayscale archival photos (avgChroma < 4.5) & white-background line-art maps (whiteRatio > 0.72),
      // while preserving dark-blue ocean, twilight & volcanic coastal photos!
      if (avgChroma < 4.5 || whiteRatio > 0.72) {
        if (src) {
          setResolvedSrc(src);
        } else {
          setFailed(true);
        }
      }
    } catch {
      // If cross-origin pixel read is unavailable, keep the image as-is
    }
  };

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
          crossOrigin={isSatelliteTileFallbackUrl(resolvedSrc) ? undefined : 'anonymous'}
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onLoad={handleImageLoad}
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
      crossOrigin={isSatelliteTileFallbackUrl(resolvedSrc) ? undefined : 'anonymous'}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      onLoad={handleImageLoad}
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
