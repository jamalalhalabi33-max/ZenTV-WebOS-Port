import type { StalkerMediaItem, StalkerMediaType, StalkerPortal } from '../types';
import { fetchAllCategoryList, fetchOrderedList } from './api';

const MAX_AUTO_PAGES = 180;
const AUTO_PAGE_BATCH = 8;

export interface FetchAllPagesOptions {
  portal: StalkerPortal;
  mediaType: StalkerMediaType;
  categoryId: string;
  search?: string;
  movieId?: string;
  forceRefresh?: boolean;
  isCancelled: () => boolean;
  onProgress: (items: StalkerMediaItem[], totalItems: number, portal: StalkerPortal) => void;
}

export interface FetchAllPagesResult {
  items: StalkerMediaItem[];
  totalItems: number;
  portal: StalkerPortal;
  complete: boolean;
}

/**
 * Loads an entire category ultra-fast via `/api/stalker/list-all` (uses Stalker `get_all_channels`
 * for Live TV so 1k–10k+ channels arrive in ONE request, and server-side 10x concurrent paging
 * for Movies). Falls back cleanly to high-concurrency paged loading if unavailable.
 */
export async function fetchAllCategoryItems(
  opts: FetchAllPagesOptions
): Promise<FetchAllPagesResult | null> {
  const {
    portal,
    mediaType,
    categoryId,
    search = '',
    movieId,
    forceRefresh = false,
    isCancelled,
    onProgress,
  } = opts;

  const seen = new Set<string>();
  const merged: StalkerMediaItem[] = [];
  let latestPortal = portal;
  let totalItems = 0;

  const addItems = (incoming: StalkerMediaItem[]): number => {
    let added = 0;
    for (let i = 0; i < incoming.length; i++) {
      const it = incoming[i];
      const key = `${it.id}:${it.cmd}:${it.seriesNumber || 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(it);
        added++;
      }
    }
    return added;
  };

  // Fast-path: single server round-trip (milliseconds when server cached)
  if (!search) {
    try {
      const bulk = await fetchAllCategoryList({
        portal: latestPortal,
        mediaType,
        categoryId,
        movieId,
        forceRefresh,
      });
      if (isCancelled()) return null;
      if (bulk && bulk.result && Array.isArray(bulk.result.items) && bulk.result.items.length > 0) {
        latestPortal = bulk.portal;
        addItems(bulk.result.items);
        totalItems = Math.max(bulk.result.totalItems || 0, merged.length);
        onProgress(merged.slice(), totalItems, latestPortal);
        return {
          items: merged,
          totalItems,
          portal: latestPortal,
          complete: !bulk.result.hasMore,
        };
      }
    } catch {
      // Fall back to parallel paged fetching below
      if (isCancelled()) return null;
    }
  }

  // Fallback: page 1 first for instant paint, then 8x parallel batches
  const first = await fetchOrderedList({
    portal: latestPortal,
    mediaType,
    categoryId,
    page: 1,
    search,
    movieId,
  });
  if (isCancelled()) return null;

  latestPortal = first.portal;
  addItems(first.result.items);
  totalItems = first.result.totalItems || merged.length;
  onProgress(merged.slice(), totalItems, latestPortal);

  let hasMore = Boolean(first.result.hasMore);
  let nextPage = 2;

  while (hasMore && nextPage <= MAX_AUTO_PAGES && !isCancelled()) {
    const pages: number[] = [];
    for (let i = 0; i < AUTO_PAGE_BATCH && nextPage + i <= MAX_AUTO_PAGES; i++) {
      pages.push(nextPage + i);
    }

    const batchResponses = await Promise.all(
      pages.map((p) =>
        fetchOrderedList({
          portal: latestPortal,
          mediaType,
          categoryId,
          page: p,
          search,
          movieId,
        })
      )
    );
    if (isCancelled()) return null;

    let addedInBatch = 0;
    let batchHasMore = false;
    for (let i = 0; i < batchResponses.length; i++) {
      const r = batchResponses[i];
      latestPortal = r.portal;
      addedInBatch += addItems(r.result.items);
      if (r.result.totalItems > totalItems) {
        totalItems = r.result.totalItems;
      }
      batchHasMore = Boolean(r.result.hasMore);
      if (!batchHasMore) break;
    }

    nextPage += pages.length;
    hasMore = batchHasMore && addedInBatch > 0;
    if (addedInBatch > 0) {
      onProgress(merged.slice(), Math.max(totalItems, merged.length), latestPortal);
    }
  }

  return {
    items: merged,
    totalItems: Math.max(totalItems, merged.length),
    portal: latestPortal,
    complete: !hasMore,
  };
}
