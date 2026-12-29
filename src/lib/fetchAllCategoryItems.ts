import type { StalkerMediaItem, StalkerMediaType, StalkerPortal } from '../types';
import { fetchAllCategoryList, fetchOrderedList } from './api';
import { DISPLAY_WINDOW_SIZE, StalkerFastCatalog } from './stalkerFastCatalog';

const MAX_AUTO_PAGES = 180;
const AUTO_PAGE_BATCH = 6;
const HUGE_CATALOG_THRESHOLD = 2_000;

export interface FetchAllPagesOptions {
  portal: StalkerPortal;
  mediaType: StalkerMediaType;
  categoryId: string;
  search?: string;
  movieId?: string;
  forceRefresh?: boolean;
  catalog?: StalkerFastCatalog;
  isCancelled: () => boolean;
  onProgress: (info: {
    addedCount: number;
    catalogSize: number;
    totalItems: number;
    portal: StalkerPortal;
    isFirstBatch: boolean;
  }) => void;
}

export interface FetchAllPagesResult {
  items: StalkerMediaItem[];
  totalItems: number;
  portal: StalkerPortal;
  complete: boolean;
  catalog: StalkerFastCatalog;
}

/**
 * High-speed progressive catalog loader modelled after Android ZenTV's StalkerController +
 * StalkerFastCatalog pipeline:
 * - Ingests directly into StalkerFastCatalog (no repeated `merged.slice()` GC churn on TV RAM)
 * - For Live TV plain categories: fires `get_all_channels` bulk path via `/api/stalker/list-all`
 *   so 1k–10k+ channels arrive in ONE request
 * - For huge Movies ("All Movies") catalogs: paints Page 1 immediately while parallel batches
 *   or bulk endpoint hydrate the rest in the background without blocking navigation or focus!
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

  const isAllCategory = !categoryId || categoryId === '*' || categoryId === '0';
  const catalog =
    opts.catalog ||
    new StalkerFastCatalog({
      contextKey: `${portal.id}:${mediaType}:${categoryId}`,
      portalId: portal.id,
      mediaType,
      categoryId,
      isAllCategory,
    });

  if (forceRefresh) {
    catalog.clear();
  }

  let latestPortal = portal;
  let totalItems = catalog.totalReported || 0;

  // Fast-path 1: For plain categories on Live TV (uses single `get_all_channels` request)
  // OR smaller non-All VOD categories, use `/api/stalker/list-all` directly.
  if (!search && mediaType === 'itv') {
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
        const added = catalog.ingestBatch(bulk.result.items);
        totalItems = Math.max(bulk.result.totalItems || 0, catalog.size);
        catalog.markCompleted(totalItems, 1);
        onProgress({
          addedCount: added.length,
          catalogSize: catalog.size,
          totalItems,
          portal: latestPortal,
          isFirstBatch: true,
        });
        return {
          items: catalog.getAllItems(),
          totalItems,
          portal: latestPortal,
          complete: !bulk.result.hasMore,
          catalog,
        };
      }
    } catch {
      if (isCancelled()) return null;
    }
  }

  // Fast-path 2: Paint Page 1 IMMEDIATELY for zero-latency first frame on Movies ("All Movies")
  // and fallback Live TV portals!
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
  const firstAdded = catalog.ingestBatch(first.result.items);
  totalItems = Math.max(first.result.totalItems || 0, catalog.size);
  catalog.totalReported = totalItems;
  onProgress({
    addedCount: firstAdded.length,
    catalogSize: catalog.size,
    totalItems,
    portal: latestPortal,
    isFirstBatch: true,
  });

  if (!first.result.hasMore) {
    catalog.markCompleted(totalItems, 1);
    return {
      items: catalog.getAllItems(),
      totalItems,
      portal: latestPortal,
      complete: true,
      catalog,
    };
  }

  // For plain VOD categories, try server-side parallel bulk endpoint next while page 1 is already visible!
  if (!search && mediaType === 'vod' && totalItems <= HUGE_CATALOG_THRESHOLD * 3) {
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
        const added = catalog.ingestBatch(bulk.result.items);
        totalItems = Math.max(bulk.result.totalItems || 0, catalog.size);
        catalog.markCompleted(totalItems, Math.max(1, Math.ceil(totalItems / 14)));
        onProgress({
          addedCount: added.length,
          catalogSize: catalog.size,
          totalItems,
          portal: latestPortal,
          isFirstBatch: false,
        });
        return {
          items: catalog.getAllItems(),
          totalItems,
          portal: latestPortal,
          complete: !bulk.result.hasMore,
          catalog,
        };
      }
    } catch {
      if (isCancelled()) return null;
    }
  }

  // Progressive parallel paging with bounded concurrency & zero slice churn
  let hasMore = Boolean(first.result.hasMore);
  let nextPage = 2;
  let consecutiveFailedBatches = 0;
  let lastReportedSize = catalog.size;
  const maxPages =
    !search && mediaType === 'vod' && totalItems > HUGE_CATALOG_THRESHOLD
      ? Math.min(MAX_AUTO_PAGES, 60)
      : MAX_AUTO_PAGES;

  while (hasMore && nextPage <= maxPages && !isCancelled()) {
    const pages: number[] = [];
    for (let i = 0; i < AUTO_PAGE_BATCH && nextPage + i <= maxPages; i++) {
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
        }).catch(() => null)
      )
    );
    if (isCancelled()) return null;

    let addedInBatch = 0;
    let anySucceeded = false;
    let batchHasMore = false;
    for (let i = 0; i < batchResponses.length; i++) {
      const r = batchResponses[i];
      if (!r) continue;
      anySucceeded = true;
      latestPortal = r.portal;
      const added = catalog.ingestBatch(r.result.items);
      addedInBatch += added.length;
      if (r.result.totalItems > totalItems) {
        totalItems = r.result.totalItems;
      }
      batchHasMore = Boolean(r.result.hasMore);
      if (!batchHasMore) break;
    }

    if (!anySucceeded) {
      consecutiveFailedBatches++;
      if (consecutiveFailedBatches >= 2) break;
    } else {
      consecutiveFailedBatches = 0;
    }

    nextPage += pages.length;
    catalog.maxPage = Math.max(catalog.maxPage, nextPage - 1);
    catalog.totalReported = Math.max(totalItems, catalog.size);
    hasMore = batchHasMore && addedInBatch > 0;

    // Emit progress cleanly on meaningful milestones to avoid thrashing TV UI renders
    const delta = catalog.size - lastReportedSize;
    if (addedInBatch > 0 && (delta >= DISPLAY_WINDOW_SIZE || lastReportedSize < DISPLAY_WINDOW_SIZE || !hasMore)) {
      lastReportedSize = catalog.size;
      onProgress({
        addedCount: addedInBatch,
        catalogSize: catalog.size,
        totalItems: catalog.totalReported,
        portal: latestPortal,
        isFirstBatch: false,
      });
    }
  }

  if (!hasMore) {
    catalog.markCompleted(Math.max(totalItems, catalog.size), nextPage - 1);
  }

  return {
    items: catalog.getAllItems(),
    totalItems: Math.max(totalItems, catalog.size),
    portal: latestPortal,
    complete: !hasMore,
    catalog,
  };
}
