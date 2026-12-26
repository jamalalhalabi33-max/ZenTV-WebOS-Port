import type { FavoriteCategory, StalkerPortal } from '../types';
import { getProxiedImageUrl } from './api';
import { fetchAllCategoryItems } from './fetchAllCategoryItems';
import {
  getCachedList,
  hydrateCachedLogos,
  makeFavoriteCategoryCacheKey,
  makePortalCategoryCacheKey,
  prefetchLogos,
  saveCachedList,
} from './persistentCache';

/**
 * Pure helper ensuring Favorites card rendering and background prefetching
 * ALWAYS produce the exact same URL/cache key (including M3U vs Stalker and custom logos).
 */
export function resolveFavoriteArtworkUrl(
  rawImg: string | null | undefined,
  portal: StalkerPortal | undefined,
  isM3u: boolean,
  mediaType: 'itv' | 'vod'
): string | null {
  if (!rawImg) return null;
  if (rawImg.startsWith('data:') || rawImg.startsWith('./')) {
    return rawImg;
  }
  return getProxiedImageUrl(
    rawImg,
    isM3u ? undefined : portal,
    mediaType === 'vod' ? 'poster' : 'logo'
  );
}

const inflightFavCatWarms = new Map<string, Promise<void>>();

/**
 * Persistently caches a single favorite category's full item list and channel logos:
 * 1. Reuses existing `favcat:<id>` IndexedDB cache if already present.
 * 2. Otherwise instantly seeds from `portal:<portalId>:<mediaType>:<categoryId>` if browsed in Stalker.
 * 3. Otherwise fetches the category list once in the background and saves it persistently.
 * 4. Prefetches all channel logos into IndexedDB `'channel'` scope (never clears at 2 PM).
 */
export function warmFavoriteCategoryCache(
  favCat: FavoriteCategory,
  portal: StalkerPortal,
  onUpdatePortal?: (portal: StalkerPortal) => void
): Promise<void> {
  const existing = inflightFavCatWarms.get(favCat.id);
  if (existing) return existing;

  const task = (async () => {
    try {
      await hydrateCachedLogos('channel');
      const favKey = makeFavoriteCategoryCacheKey(favCat.id);
      let entry = await getCachedList(favKey);

      if (!entry || entry.items.length === 0) {
        const portalKey = makePortalCategoryCacheKey(
          favCat.portalId,
          favCat.mediaType,
          favCat.categoryId
        );
        const seeded = await getCachedList(portalKey);
        if (seeded && seeded.items.length > 0) {
          saveCachedList(favKey, seeded.items, seeded.totalItems);
          entry = seeded;
        }
      }

      if (!entry || entry.items.length === 0) {
        const result = await fetchAllCategoryItems({
          portal,
          mediaType: favCat.mediaType,
          categoryId: favCat.categoryId,
          search: '',
          forceRefresh: false,
          isCancelled: () => false,
          onProgress: () => {},
        });
        if (result && result.items.length > 0) {
          saveCachedList(favKey, result.items, Math.max(result.totalItems, result.items.length));
          entry = {
            items: result.items,
            totalItems: Math.max(result.totalItems, result.items.length),
            updatedAt: Date.now(),
          };
          const latest = result.portal;
          if (
            onUpdatePortal &&
            latest &&
            (latest.lastToken !== portal.lastToken || latest.endpointUrl !== portal.endpointUrl)
          ) {
            onUpdatePortal(latest);
          }
        }
      }

      if (entry && entry.items.length > 0) {
        const isVod = favCat.mediaType === 'vod';
        prefetchLogos(
          entry.items.map((it) => getProxiedImageUrl(it.logoUrl, portal, isVod ? 'poster' : 'logo')),
          'channel'
        );
      }
    } catch {
      // Non-fatal background cache warm; UI falls back to live fetch on open
    } finally {
      inflightFavCatWarms.delete(favCat.id);
    }
  })();

  inflightFavCatWarms.set(favCat.id, task);
  return task;
}

/**
 * Gently warms all saved favorite categories sequentially so every favorite category
 * and its channel logos are cached locally without stalling TV rendering.
 */
export async function warmAllFavoriteCategories(
  favoriteCategories: FavoriteCategory[],
  portals: StalkerPortal[],
  isCancelled: () => boolean,
  onUpdatePortal?: (portal: StalkerPortal) => void
): Promise<void> {
  if (favoriteCategories.length === 0 || portals.length === 0) return;
  await hydrateCachedLogos('channel');
  for (let i = 0; i < favoriteCategories.length; i++) {
    if (isCancelled()) return;
    const favCat = favoriteCategories[i];
    const portal = portals.find((p) => p.id === favCat.portalId);
    if (!portal) continue;
    await warmFavoriteCategoryCache(favCat, portal, onUpdatePortal);
  }
}
