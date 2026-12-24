import React, { useEffect, useState } from 'react';
import { Tv, Film } from 'lucide-react';
import type { StalkerMediaType } from '../types';
import {
  getCachedLogoSync,
  resolveAndCacheLogo,
  type LogoScope,
} from '../lib/persistentCache';
import { isImageRecentlyFailed, markImageFailed } from '../lib/posterOptimizer';

export type MediaImageCacheScope = LogoScope | 'poster';

interface MediaImageProps {
  src: string | null | undefined;
  alt: string;
  mediaType?: StalkerMediaType;
  className?: string;
  fit?: 'contain' | 'cover';
  cacheScope?: MediaImageCacheScope;
}

export const MediaImage: React.FC<MediaImageProps> = React.memo(({
  src,
  alt,
  mediaType = 'itv',
  className = '',
  fit = 'contain',
  cacheScope = 'channel',
}) => {
  const isPoster = cacheScope === 'poster';

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!src || isImageRecentlyFailed(src)) return null;
    if (isPoster) return src;
    return getCachedLogoSync(src, cacheScope) || null;
  });
  const [failed, setFailed] = useState(() => Boolean(src && isImageRecentlyFailed(src)));

  useEffect(() => {
    let active = true;
    if (!src || isImageRecentlyFailed(src)) {
      setResolvedSrc(null);
      setFailed(Boolean(src));
      return;
    }
    setFailed(false);

    // Lightweight fast path for VOD/Series posters:
    // Let the server LRU cache + browser HTTP cache (immutable 7d + ETag) serve compressed images
    // directly with zero duplicate fetch() and zero IndexedDB base64 bloat.
    if (isPoster) {
      setResolvedSrc(src);
      return;
    }

    // Persistent IndexedDB path for channel & team logos (single fetch — no duplicate <img> + fetch!)
    const syncHit = getCachedLogoSync(src, cacheScope);
    if (syncHit) {
      setResolvedSrc(syncHit);
      return;
    }
    setResolvedSrc(null);
    void resolveAndCacheLogo(src, cacheScope).then((dataUrl) => {
      if (!active) return;
      if (dataUrl) {
        setResolvedSrc(dataUrl);
      } else {
        // Fallback to direct src once if IndexedDB/blob fetch was skipped (e.g. >2MB or opaque CORS)
        setResolvedSrc(src);
      }
    });
    return () => {
      active = false;
    };
  }, [src, cacheScope, isPoster]);

  if (!resolvedSrc || failed) {
    const FallbackIcon = mediaType === 'vod' ? Film : Tv;
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#23201A] via-[#1A1815] to-[#131210] text-[#7A7872] ${className}`}
      >
        <FallbackIcon className="h-[2rem] w-[2rem] text-[#8C6D33]/75" strokeWidth={1.6} />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding="async"
      draggable={false}
      onError={() => {
        if (src) markImageFailed(src);
        setFailed(true);
      }}
      className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'} ${className}`}
    />
  );
});
