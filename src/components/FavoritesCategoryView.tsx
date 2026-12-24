import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { ZenInlineDots, ZenProgressBar, ZenSkeletonCards } from './ZenLoading';
import type {
  FavoriteCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { fetchOrderedList, getProxiedImageUrl } from '../lib/api';
import { filterOut4kAnd8k } from '../lib/channelFilter';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { resolveFavoriteColorPreset } from '../lib/favoritePalette';
import { filterAndRank } from '../lib/searchMatcher';
import { useLongPress } from '../hooks/useLongPress';
import { MediaImage } from './MediaImage';
import { VirtualGrid } from './VirtualGrid';
import { ZenBackIcon, ZenRefreshIcon, ZenStarFilledIcon } from './ZenIcons';

interface FavoritesCategoryViewProps {
  favCategory: FavoriteCategory;
  portal: StalkerPortal;
  searchQuery: string;
  favorites: StalkerFavorite[];
  onUpdatePortal: (portal: StalkerPortal) => void;
  onPlayItem: (item: StalkerMediaItem, playlist: StalkerMediaItem[]) => void;
  onToggleFavorite: (portal: StalkerPortal, item: StalkerMediaItem) => void;
  onBackToFavorites: () => void;
}

const favCatListCache = new Map<
  string,
  { items: StalkerMediaItem[]; page: number; hasMore: boolean; totalItems: number }
>();

const FavCatChannelCard: React.FC<{
  item: StalkerMediaItem;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}> = React.memo(({ item, isFav, focusKey, isDefault, onOpen, onLongPress }) => {
  const handlers = useLongPress(onOpen, onLongPress);
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={isFav ? 'gold' : undefined}
      {...handlers}
      onContextMenu={(e) => {
        e.preventDefault();
        onLongPress();
      }}
      className={`relative flex h-[4.25rem] w-full items-center justify-center rounded-[1.25rem] border px-[0.875rem] py-[0.75rem] text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="font-arabic line-clamp-2 w-full px-[0.5rem] text-center text-[0.84375rem] font-bold leading-[1.15] text-[#F4F1EA]">
        {item.name}
      </div>
      {isFav && (
        <span aria-hidden="true" className="absolute right-[0.625rem] top-[0.5rem]">
          <ZenStarFilledIcon className="h-[0.875rem] w-[0.875rem] text-[#D4AF37]" />
        </span>
      )}
    </button>
  );
});

const FavCatPosterCard: React.FC<{
  item: StalkerMediaItem;
  mediaType: FavoriteCategory['mediaType'];
  imgUrl: string | null;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}> = React.memo(({ item, mediaType, imgUrl, isFav, focusKey, isDefault, onOpen, onLongPress }) => {
  const handlers = useLongPress(onOpen, onLongPress);
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={isFav ? 'gold' : undefined}
      {...handlers}
      onContextMenu={(e) => {
        e.preventDefault();
        onLongPress();
      }}
      className={`relative flex h-[15.5rem] w-full flex-col items-center rounded-[1.25rem] border px-[0.5rem] pb-[0.625rem] pt-[0.5rem] text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="zen-logo-vignette flex h-[10.875rem] w-full shrink-0 items-center justify-center overflow-hidden p-[0.125rem]">
        <MediaImage src={imgUrl} alt={item.name} mediaType={mediaType} fit="contain" />
      </div>
      <div className="mt-[0.5rem] flex w-full flex-1 flex-col justify-center px-[0.25rem]">
        <div className="font-arabic line-clamp-2 text-center text-[0.8125rem] font-bold leading-[1.12] text-[#F4F1EA]">
          {item.name}
        </div>
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-[0.625rem] top-[0.625rem] flex h-[1.375rem] w-[1.375rem] items-center justify-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215]"
        >
          <ZenStarFilledIcon className="h-[0.875rem] w-[0.875rem] text-[#D4AF37]" />
        </span>
      )}
    </button>
  );
});

export const FavoritesCategoryView: React.FC<FavoritesCategoryViewProps> = ({
  favCategory,
  portal,
  searchQuery,
  favorites,
  onUpdatePortal,
  onPlayItem,
  onToggleFavorite,
  onBackToFavorites,
}) => {
  const [items, setItems] = useState<StalkerMediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeShow, setActiveShow] = useState<StalkerMediaItem | null>(null);
  const [activeSeason, setActiveSeason] = useState<StalkerMediaItem | null>(null);

  const reqIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scopeKey = `favcat-view:${favCategory.id}:${activeShow?.id || ''}:${activeSeason?.id || ''}`;

  const favItemKeys = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < favorites.length; i++) {
      const f = favorites[i];
      if (f.portalId === portal.id) {
        set.add(`${f.item.mediaType}|${f.item.id}`);
      }
    }
    return set;
  }, [favorites, portal.id]);

  const loadList = useCallback(
    async (targetPage: number, append: boolean, forceRefresh = false) => {
      const myReq = ++reqIdRef.current;
      const trimmedSearch = activeShow ? '' : searchQuery.trim();
      const cacheKey = `${favCategory.id}:${activeShow?.id || ''}:${activeSeason?.id || ''}`;

      if (!trimmedSearch && !append && !forceRefresh) {
        const cached = favCatListCache.get(cacheKey);
        if (cached && cached.items.length > 0) {
          setItems(cached.items);
          setPage(cached.page);
          setHasMore(cached.hasMore);
          setTotalItems(cached.totalItems);
          setLoading(false);
          waitAndFocus({ focusKey: recallFocus(scopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
      }

      setLoading(true);
      setError(null);

      try {
        const pagesToFetch = trimmedSearch && !append && targetPage === 1 ? [1, 2, 3] : [targetPage];
        const responses = await Promise.all(
          pagesToFetch.map((p) =>
            fetchOrderedList({
              portal,
              mediaType: favCategory.mediaType,
              categoryId: activeShow ? '*' : favCategory.categoryId,
              page: p,
              search: trimmedSearch,
              movieId: activeShow?.movieId || activeShow?.id,
              seasonId: activeSeason?.seasonId || activeSeason?.id,
            })
          )
        );
        if (myReq !== reqIdRef.current) return;

        const seen = new Set<string>();
        const merged: StalkerMediaItem[] = [];
        for (const r of responses) {
          for (const it of r.result.items) {
            const key = `${it.id}:${it.cmd}:${it.seriesNumber || 0}`;
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(it);
            }
          }
        }

        let nextItems = merged;
        if (
          activeShow &&
          activeShow.seriesNumbers &&
          activeShow.seriesNumbers.length > 0 &&
          nextItems.length === 0
        ) {
          nextItems = activeShow.seriesNumbers.map((epNum) => ({
            ...activeShow,
            id: `${activeShow.id}_ep_${epNum}`,
            kind: 'episode' as const,
            name: `Episode ${epNum}`,
            seriesNumber: epNum,
          }));
        }

        const lastRes = responses[responses.length - 1];
        const finalPage = lastRes.result.page;
        const finalHasMore = lastRes.result.hasMore;
        const finalTotal = lastRes.result.totalItems || nextItems.length;

        setItems((prev) => {
          const updated = append ? [...prev, ...nextItems] : nextItems;
          if (!trimmedSearch) {
            favCatListCache.set(cacheKey, {
              items: updated,
              page: finalPage,
              hasMore: finalHasMore,
              totalItems: finalTotal,
            });
          }
          return updated;
        });
        setPage(finalPage);
        setHasMore(finalHasMore);
        setTotalItems(finalTotal);

        if (lastRes.portal.lastToken !== portal.lastToken || lastRes.portal.endpointUrl !== portal.endpointUrl) {
          onUpdatePortal(lastRes.portal);
        }

        if (!append) {
          waitAndFocus({ focusKey: recallFocus(scopeKey), selector: '[data-focus-default="true"]' });
        }
      } catch (err) {
        if (myReq === reqIdRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load favorite category.');
        }
      } finally {
        if (myReq === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [favCategory.id, favCategory.categoryId, favCategory.mediaType, portal.id, portal.lastToken, portal.endpointUrl, activeShow?.id, activeSeason?.id, searchQuery]
  );

  useEffect(() => {
    setActiveShow(null);
    setActiveSeason(null);
  }, [favCategory.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadList(1, false);
    }, searchQuery.trim() ? 240 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favCategory.id, activeShow?.id, activeSeason?.id, searchQuery]);

  const { visibleItems } = useMemo(() => {
    let base = items;
    if (searchQuery.trim() && !activeShow) {
      const cached = favCatListCache.get(`${favCategory.id}::`);
      if (!cached || cached.items.length === 0) {
        base = filterAndRank(items, searchQuery, (it) => it.name);
      } else {
        const seen = new Set<string>();
        const combined: StalkerMediaItem[] = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const k = `${it.id}:${it.cmd}:${it.seriesNumber || 0}`;
          if (!seen.has(k)) {
            seen.add(k);
            combined.push(it);
          }
        }
        for (let i = 0; i < cached.items.length; i++) {
          const it = cached.items[i];
          const k = `${it.id}:${it.cmd}:${it.seriesNumber || 0}`;
          if (!seen.has(k)) {
            seen.add(k);
            combined.push(it);
          }
        }
        base = filterAndRank(combined, searchQuery, (it) => it.name);
      }
    }
    if (favCategory.hide4k8k && favCategory.mediaType === 'itv' && !activeShow) {
      const filtered = filterOut4kAnd8k(base);
      return { visibleItems: filtered.kept };
    }
    return { visibleItems: base };
  }, [items, searchQuery, activeShow, favCategory.id, favCategory.hide4k8k, favCategory.mediaType]);

  const handleBack = useCallback(() => {
    if (activeSeason) {
      setActiveSeason(null);
      return;
    }
    if (activeShow) {
      setActiveShow(null);
      return;
    }
    onBackToFavorites();
  }, [activeSeason, activeShow, onBackToFavorites]);

  useEffect(() => {
    const onFavCatBack = (e: Event) => {
      e.preventDefault();
      handleBack();
    };
    window.addEventListener('zentv:favcat-back', onFavCatBack);
    return () => window.removeEventListener('zentv:favcat-back', onFavCatBack);
  }, [handleBack]);

  const handleActivate = useCallback(
    (item: StalkerMediaItem, listContext: StalkerMediaItem[]) => {
      rememberFocus(scopeKey, `favcat-item:${item.id}:${item.seriesNumber || 0}`);
      if (item.kind === 'show') {
        setActiveShow(item);
        setActiveSeason(null);
        return;
      }
      if (item.kind === 'folder') {
        setActiveSeason(item);
        return;
      }
      onPlayItem(item, listContext);
    },
    [scopeKey, onPlayItem]
  );

  const heading = activeSeason
    ? activeSeason.name
    : activeShow
      ? activeShow.name
      : favCategory.title;

  const colorPreset = resolveFavoriteColorPreset(favCategory.colorKey);
  const hasCustomColor = Boolean(favCategory.colorKey);

  return (
    <div
      key={`favcat-view-${favCategory.id}-${activeShow?.id || 'root'}-${activeSeason?.id || '0'}`}
      className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]"
    >
      <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center justify-between">
        <div className="flex min-w-0 flex-1 items-center">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleBack}
            aria-label="Back"
            className="zen-btn-secondary zen-back-pop-in mr-[0.75rem] flex h-[2.375rem] shrink-0 items-center px-[0.875rem]"
          >
            <ZenBackIcon className="h-[1rem] w-[1rem]" />
            <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">Favorites</span>
          </button>
          <h1
            className="font-arabic min-w-0 flex-1 truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]"
            style={hasCustomColor ? { color: colorPreset.titleTextColor } : undefined}
          >
            {heading}
          </h1>
          {totalItems > 0 && (
            <span className="ml-[0.625rem] flex h-[1.375rem] shrink-0 items-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215] px-[0.5625rem] text-[0.6875rem] font-bold tabular-nums text-[#D4AF37]">
              {visibleItems.length.toLocaleString()}
            </span>
          )}
        </div>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          aria-label="Refresh"
          onClick={() => void loadList(1, false, true)}
          className="zen-add-square ml-[0.75rem] flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
        >
          <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <ZenProgressBar active={loading} className="mb-[0.375rem]" />

      <div ref={scrollRef} className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
        {error && (
          <div className="mb-[0.875rem] rounded-[0.75rem] border border-[#E05353]/40 bg-[#2D1818] px-[1rem] py-[0.75rem] text-[0.8125rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loading && visibleItems.length === 0 ? (
          <ZenSkeletonCards
            count={favCategory.mediaType === 'itv' ? 12 : 8}
            columnsClass={favCategory.mediaType === 'itv' ? 'grid-cols-3' : 'grid-cols-4'}
            heightClass={favCategory.mediaType === 'itv' ? 'h-[4.25rem]' : 'h-[14rem]'}
            gapClass={favCategory.mediaType === 'itv' ? 'gap-[0.5rem]' : 'gap-[0.75rem]'}
            label={`Loading ${heading}`}
          />
        ) : visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center text-center">
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">No channels here</p>
          </div>
        ) : favCategory.mediaType === 'itv' ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={4.25}
            gapRem={0.5}
            scrollContainerRef={scrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 3 : (dp ?? 738) >= 400 ? 2 : 1)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `favcat-item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(scopeKey)}
            renderItem={(item, idx) => (
              <FavCatChannelCard
                item={item}
                isFav={favItemKeys.has(`${item.mediaType}|${item.id}`)}
                focusKey={`favcat-item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleActivate(item, visibleItems)}
                onLongPress={() => onToggleFavorite(portal, item)}
              />
            )}
          />
        ) : activeShow && (activeSeason || activeShow.seriesNumbers?.length) ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={4.25}
            gapRem={0.5}
            scrollContainerRef={scrollRef}
            getColumns={() => 1}
            getItemKey={(item) => `${item.id}_${item.seriesNumber || 0}`}
            getFocusKey={(item) => `favcat-item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(scopeKey)}
            renderItem={(item, idx) => (
              <button
                type="button"
                data-focusable="true"
                data-focus-key={`favcat-item:${item.id}:${item.seriesNumber || 0}`}
                data-focus-default={idx === 0 ? 'true' : undefined}
                data-focus-scale="subtle"
                onClick={() => handleActivate(item, visibleItems)}
                className="flex h-[4.25rem] w-full items-center justify-between rounded-[1.25rem] border border-[#2C2C2C] bg-[#1E1E1E] px-[1rem] text-left"
              >
                <div className="flex min-w-0 flex-1 items-center">
                  <div className="zen-icon-chip flex h-[2.375rem] w-[2.375rem] shrink-0 items-center justify-center text-[#D4AF37]">
                    <Play className="h-[1rem] w-[1rem]" />
                  </div>
                  <div className="ml-[0.875rem] min-w-0 flex-1">
                    <div className="font-arabic truncate text-[0.875rem] font-bold text-[#F4F1EA]">
                      {item.name}
                    </div>
                    {item.year && <div className="text-[0.75rem] text-[#9E9B93]">{item.year}</div>}
                  </div>
                </div>
                <span className="ml-[0.75rem] shrink-0 text-[0.8125rem] font-bold text-[#D4AF37]">
                  Play
                </span>
              </button>
            )}
          />
        ) : (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={15.5}
            gapRem={0.75}
            scrollContainerRef={scrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 4 : (dp ?? 738) >= 460 ? 3 : 2)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `favcat-item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(scopeKey)}
            renderItem={(item, idx) => (
              <FavCatPosterCard
                item={item}
                mediaType={favCategory.mediaType}
                imgUrl={getProxiedImageUrl(item.logoUrl, portal)}
                isFav={favItemKeys.has(`${item.mediaType}|${item.id}`)}
                focusKey={`favcat-item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleActivate(item, visibleItems)}
                onLongPress={() => onToggleFavorite(portal, item)}
              />
            )}
          />
        )}

        {hasMore && !activeShow && (
          <div className="mt-[1.25rem] flex justify-center">
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              disabled={loading}
              onClick={() => void loadList(page + 1, true)}
              className="flex h-[2.75rem] items-center rounded-[0.625rem] border border-[#D4AF37] bg-[#262215] px-[1.5rem] text-[0.875rem] font-bold text-[#D4AF37] disabled:opacity-50"
            >
              {loading && <ZenInlineDots className="mr-[0.5rem]" />}
              Load More
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
