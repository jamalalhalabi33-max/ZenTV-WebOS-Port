/**
 * Pure poster & logo optimization helpers (100% Chromium 68 & Node safe).
 * Mirrors ZenTV Android `TvImageLoader.kt` target sizing (280×380 posters, 216px logos)
 * to shrink network payloads and RAM usage with zero eye-visible quality loss on TV cards.
 */

export type ImageOptimizationKind = 'poster' | 'logo';

// Negative failed-URL cache (5-minute TTL) so broken URLs never re-stall fast scrolling
const FAILED_URL_TTL_MS = 5 * 60 * 1000;
const failedImageTimestamps = new Map<string, number>();

export function optimizePosterUrl(rawUrl: string, kind: ImageOptimizationKind = 'poster'): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';

  // TMDB CDN: downscale /original/, /w1280/, /w780/, /w500/ -> crisp /w342/ (poster) or /w185/ (logo)
  // Zero visible loss inside a 174dp card while cutting transfer bytes by 5x–12x!
  if (clean.indexOf('image.tmdb.org/t/p/') !== -1) {
    const targetSize = kind === 'logo' ? 'w185' : 'w342';
    return clean.replace(
      /(\/t\/p\/)(original|w1280|w780|w600|w500|w400)(\/)/i,
      `$1${targetSize}$3`
    );
  }

  // IMDb / Amazon Media poster CDN resize suffix (e.g. _V1_.jpg -> _V1_UX342_.jpg)
  if (clean.indexOf('media-amazon.com/images/') !== -1 || clean.indexOf('ssl-images-amazon.com/images/') !== -1) {
    if (clean.indexOf('_V1_.jpg') !== -1) {
      return clean.replace('_V1_.jpg', kind === 'logo' ? '_V1_UX185_.jpg' : '_V1_UX342_.jpg');
    }
    if (clean.indexOf('_V1_SX') !== -1 || clean.indexOf('_V1_UX') !== -1) {
      return clean.replace(/_V1_[SU]X\d+_/i, kind === 'logo' ? '_V1_UX185_' : '_V1_UX342_');
    }
  }

  return clean;
}

export function isImageRecentlyFailed(url: string | null | undefined, nowMs = Date.now()): boolean {
  if (!url) return false;
  const ts = failedImageTimestamps.get(url);
  if (!ts) return false;
  if (nowMs - ts > FAILED_URL_TTL_MS) {
    failedImageTimestamps.delete(url);
    return false;
  }
  return true;
}

export function markImageFailed(url: string | null | undefined, nowMs = Date.now()): void {
  if (!url) return;
  if (failedImageTimestamps.size > 600) {
    const oldest = failedImageTimestamps.keys().next().value;
    if (oldest) failedImageTimestamps.delete(oldest);
  }
  failedImageTimestamps.set(url, nowMs);
}

export function clearFailedImageCache(): void {
  failedImageTimestamps.clear();
}
