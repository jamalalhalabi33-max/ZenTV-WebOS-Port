import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Play, RefreshCw, Star } from 'lucide-react';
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
  imgUrl: string | null;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}> = React.memo(({ item, imgUrl, isFav, focusKey, isDefault, onOpen, onLongPress }) => {
  const handlers = useLongPress(onOpen, onLongPress);
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={isFav ? 'gold' : undefined}
      {...handlers}
      className={`relative flex h-[11.75rem] w-full flex-col rounded-[0.95rem] border p-3 text-left ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="mb-2.5 flex h-[5.75rem] w-full shrink-0 items-center justify-center overflow-hidden rounded-[0.75rem] bg-[#141311] p-2.5">
        <MediaImage src={imgUrl} alt={item.name} mediaType="itv" fit="contain" />
      </div>
      <div className="font-arabic line-clamp-2 min-h-[2.15rem] text-center text-[0.76rem] font-bold leading-snug text-[#F4F1EA]">
        {item.name}
      </div>
      <div className="mt-auto pt-1 text-center text-[0.62rem] tabular-nums text-[#7A7872]">
        {item.number ? `CH ${item.number}` : 'Live TV'}
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-2.5 top-2.5 flex h-[1.45rem] w-[1.45rem] items-center justify-center rounded-full bg-[#121212]/85"
        >
          <Star className="h-[0.8rem] w-[0.8rem] fill-[#D4AF37] text-[#D4AF37]" />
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
      className={`relative flex h-[16.5rem] w-full flex-col rounded-[0.95rem] border p-2.5 text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="flex h-[11.2rem] w-full shrink-0 items-center justify-center overflow-hidden rounded-[0.75rem] bg-[#141311] p-1.5">
        <MediaImage src={imgUrl} alt={item.name} mediaType={mediaType} fit="contain" />
      </div>
      <div className="mt-2 flex flex-1 flex-col justify-between px-1 pb-0.5">
        <div className="font-arabic line-clamp-2 min-h-[2.1rem] text-[0.74rem] font-bold leading-snug text-[#F4F1EA]">
          {item.name}
        </div>
        {(item.year || item.rating) && (
          <div className="mt-0.5 flex items-center justify-center gap-1.5 text-[0.62rem] tabular-nums text-[#9E9B93]">
            {item.year && <span>{item.year}</span>}
            {item.year && item.rating && <span aria-hidden="true">·</span>}
            {item.rating && <span className="text-[#D4AF37]">{item.rating}</span>}
          </div>
        )}
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-3 top-3 flex h-[1.45rem] w-[1.45rem] items-center justify-center rounded-full bg-[#121212]/85"
        >
          <Star className="h-[0.8rem] w-[0.8rem] fill-[#D4AF37] text-[#D4AF37]" />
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

  const { visibleItems, hiddenUltraHdCount } = useMemo(() => {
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
      return { visibleItems: filtered.kept, hiddenUltraHdCount: filtered.removedCount };
    }
    return { visibleItems: base, hiddenUltraHdCount: 0 };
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
    <div className="zen-fade-in flex h-full flex-col overflow-hidden">
      <div
        className="flex shrink-0 items-center justify-between gap-4 border-b border-[#2B2823] px-8 py-4"
        style={
          hasCustomColor
            ? { borderBottomColor: colorPreset.cardStrokeColor }
            : undefined
        }
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleBack}
            aria-label="Back to Favorites"
            className="flex h-[2.6rem] w-[2.6rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
          >
            <ArrowLeft className="h-[1.15rem] w-[1.15rem]" />
          </button>
          <div className="min-w-0">
            <h1 className="font-arabic truncate font-display text-[1.25rem] font-bold text-[#F4F1EA]">
              {heading}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
              <span>Favorites</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{favCategory.portalName}</span>
              {totalItems > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{visibleItems.length.toLocaleString()}</span>
                </>
              )}
              {hiddenUltraHdCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#D4AF37]">{hiddenUltraHdCount} 4K/8K hidden</span>
                </>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={() => void loadList(1, false, true)}
          className="flex h-[2.55rem] shrink-0 items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] px-4 text-[0.78rem] font-semibold text-[#F4F1EA]"
        >
          <RefreshCw className={`h-[0.95rem] w-[0.95rem] text-[#D4AF37] ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div ref={scrollRef} className="zen-scroll min-h-0 flex-1 px-8 py-5">
        {error && (
          <div className="mb-5 rounded-[0.9rem] border border-[#E05353]/40 bg-[#2D1818] px-5 py-4 text-[0.78rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loading && visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center gap-3 text-[#9E9B93]">
            <Loader2 className="h-[2rem] w-[2rem] animate-spin text-[#D4AF37]" />
            <span className="text-[0.82rem]">Loading {heading}…</span>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center rounded-[1rem] border border-[#2B2823] bg-[#1C1A17] text-center">
            <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No results</p>
          </div>
        ) : favCategory.mediaType === 'itv' ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={11.75}
            gapRem={0.95}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 980 ? 4 : w >= 700 ? 3 : 2)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `favcat-item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(scopeKey)}
            renderItem={(item, idx) => (
              <FavCatChannelCard
                item={item}
                imgUrl={getProxiedImageUrl(item.logoUrl, portal)}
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
            rowHeightRem={4.2}
            gapRem={0.65}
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
                className="flex h-[4.2rem] w-full items-center justify-between gap-4 rounded-[0.85rem] border border-[#2C2C2C] bg-[#1E1E1E] px-4 text-left"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center rounded-[0.55rem] text-[#D4AF37]">
                    <Play className="h-[1rem] w-[1rem]" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-arabic truncate text-[0.82rem] font-semibold text-[#F4F1EA]">
                      {item.name}
                    </div>
                    {item.year && <div className="text-[0.65rem] text-[#9E9B93]">{item.year}</div>}
                  </div>
                </div>
                <span className="shrink-0 text-[0.72rem] font-bold text-[#D4AF37]">Play</span>
              </button>
            )}
          />
        ) : (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={16.5}
            gapRem={0.95}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 1120 ? 5 : w >= 840 ? 4 : w >= 580 ? 3 : 2)}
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
          <div className="mt-7 flex justify-center">
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              disabled={loading}
              onClick={() => void loadList(page + 1, true)}
              className="flex items-center gap-2 rounded-[0.75rem] border border-[#D4AF37] bg-[#262215] px-6 py-2.5 text-[0.78rem] font-bold text-[#D4AF37] disabled:opacity-50"
            >
              {loading && <Loader2 className="h-[0.95rem] w-[0.95rem] animate-spin" />}
              Load More
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
