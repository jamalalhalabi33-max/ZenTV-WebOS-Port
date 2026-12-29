import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZenProgressBar, ZenSkeletonCards } from './ZenLoading';
import type {
  FavoriteCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { getProxiedImageUrl } from '../lib/api';
import { filterOut4kAnd8k } from '../lib/channelFilter';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { resolveFavoriteColorPreset } from '../lib/favoritePalette';
import { fetchAllCategoryItems } from '../lib/fetchAllCategoryItems';
import { StalkerFastCatalog } from '../lib/stalkerFastCatalog';
import {
  getCachedList,
  getCachedListSync,
  makeFavoriteCategoryCacheKey,
  prefetchLogos,
  saveCachedList,
} from '../lib/persistentCache';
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
  onNotify?: (msg: string) => void;
  onBackToFavorites: () => void;
}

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
      data-favcat-channel-card="true"
      {...handlers}
      className={`relative flex h-[11.5rem] w-full flex-col items-center rounded-[1.25rem] border px-[0.625rem] pb-[0.625rem] pt-[0.625rem] text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div
        data-logo-stage="true"
        className="flex h-[7.25rem] w-full shrink-0 items-center justify-center overflow-hidden rounded-[0.875rem] border border-[#2C2C2C] bg-[#141311] p-[0.5rem]"
      >
        <MediaImage src={imgUrl} alt={item.name} mediaType="itv" fit="contain" cacheScope="channel" />
      </div>
      <div className="mt-[0.5rem] flex w-full flex-1 items-center justify-center px-[0.25rem]">
        <div className="font-arabic line-clamp-2 text-center text-[0.9375rem] font-bold leading-[1.18] text-[#F4F1EA]">
          {item.name}
        </div>
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-[0.625rem] top-[0.625rem] flex h-[1.5rem] w-[1.5rem] items-center justify-center rounded-[0.4375rem] border border-[#D4AF37] bg-[#262215]"
        >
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
      className={`relative block h-[15.5rem] w-full overflow-hidden rounded-[1.25rem] border p-0 text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="absolute bottom-0 left-0 right-0 top-0">
        <MediaImage src={imgUrl} alt={item.name} mediaType={mediaType} fit="cover" cacheScope="poster" />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 right-0 h-[6.75rem]"
        style={{
          background:
            'linear-gradient(to top, rgba(0, 0, 0, 0.94) 0%, rgba(0, 0, 0, 0.6) 50%, rgba(0, 0, 0, 0) 100%)',
        }}
      />
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 px-[0.625rem] pb-[0.75rem] pt-[0.5rem]">
        <div className="font-arabic line-clamp-2 text-center text-[0.8125rem] font-bold leading-[1.15] text-[#F4F1EA]">
          {item.name}
        </div>
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-[0.625rem] top-[0.625rem] flex h-[1.375rem] w-[1.375rem] items-center justify-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215]/95"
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
  onNotify,
  onBackToFavorites,
}) => {
  const initialCache = useMemo(() => {
    if (searchQuery.trim()) return null;
    return getCachedListSync(makeFavoriteCategoryCacheKey(favCategory.id));
  }, [favCategory.id, searchQuery]);

  const [items, setItems] = useState<StalkerMediaItem[]>(() =>
    initialCache && initialCache.items.length > 0 ? initialCache.items : []
  );
  const [totalItems, setTotalItems] = useState<number>(() =>
    initialCache && initialCache.items.length > 0 ? initialCache.totalItems : 0
  );
  const [loading, setLoading] = useState<boolean>(
    () => !(initialCache && initialCache.items.length > 0)
  );
  const [error, setError] = useState<string | null>(null);

  const reqIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scopeKey = `favcat-view:${favCategory.id}`;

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
    async (forceRefresh = false) => {
      const myReq = ++reqIdRef.current;
      const trimmedSearch = searchQuery.trim();
      const cacheKey = makeFavoriteCategoryCacheKey(favCategory.id);

      const imgKind = favCategory.mediaType === 'vod' ? 'poster' : 'logo';

      if (!trimmedSearch && !forceRefresh) {
        const memCached = getCachedListSync(cacheKey);
        if (memCached && memCached.items.length > 0) {
          setItems(memCached.items);
          setTotalItems(memCached.totalItems);
          setLoading(false);
          prefetchLogos(memCached.items.map((it) => getProxiedImageUrl(it.logoUrl, portal, imgKind)), 'channel');
          waitAndFocus({ focusKey: recallFocus(scopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
        const persisted = await getCachedList(cacheKey);
        if (myReq !== reqIdRef.current) return;
        if (persisted && persisted.items.length > 0) {
          setItems(persisted.items);
          setTotalItems(persisted.totalItems);
          setLoading(false);
          prefetchLogos(persisted.items.map((it) => getProxiedImageUrl(it.logoUrl, portal, imgKind)), 'channel');
          waitAndFocus({ focusKey: recallFocus(scopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
      }

      setLoading(true);
      setError(null);
      let focusedFirst = false;

      const catalog = new StalkerFastCatalog({
        contextKey: `fav:${favCategory.id}`,
        portalId: portal.id,
        mediaType: favCategory.mediaType,
        categoryId: favCategory.categoryId,
        isAllCategory: !favCategory.categoryId || favCategory.categoryId === '*' || favCategory.categoryId === '0',
      });

      try {
        const result = await fetchAllCategoryItems({
          portal,
          mediaType: favCategory.mediaType,
          categoryId: favCategory.categoryId,
          search: trimmedSearch,
          forceRefresh,
          catalog,
          isCancelled: () => myReq !== reqIdRef.current,
          onProgress: (info) => {
            if (myReq !== reqIdRef.current) return;
            const snapshot = catalog.getAllItems().slice();
            setItems(snapshot);
            setTotalItems(info.totalItems);
            if (!focusedFirst && snapshot.length > 0) {
              focusedFirst = true;
              waitAndFocus({ focusKey: recallFocus(scopeKey), selector: '[data-focus-default="true"]' });
            }
            if (info.portal.lastToken !== portal.lastToken || info.portal.endpointUrl !== portal.endpointUrl) {
              onUpdatePortal(info.portal);
            }
          },
        });
        if (!result || myReq !== reqIdRef.current) return;

        const nextItems = result.items;
        const finalTotal = Math.max(result.totalItems, nextItems.length);
        setItems(nextItems);
        setTotalItems(finalTotal);

        if (!trimmedSearch) {
          saveCachedList(cacheKey, nextItems, finalTotal);
          prefetchLogos(nextItems.map((it) => getProxiedImageUrl(it.logoUrl, portal, imgKind)), 'channel');
        }

        if (!focusedFirst) {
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
    [favCategory.id, favCategory.categoryId, favCategory.mediaType, portal.id, portal.lastToken, portal.endpointUrl, searchQuery]
  );

  useEffect(() => {
    if (!searchQuery.trim()) {
      void loadList(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void loadList(false);
    }, 240);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favCategory.id, searchQuery]);

  const { visibleItems } = useMemo(() => {
    let base = items;
    if (searchQuery.trim()) {
      const cached = getCachedListSync(makeFavoriteCategoryCacheKey(favCategory.id));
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
    if (favCategory.hide4k8k && favCategory.mediaType === 'itv') {
      const filtered = filterOut4kAnd8k(base);
      return { visibleItems: filtered.kept };
    }
    return { visibleItems: base };
  }, [items, searchQuery, favCategory.id, favCategory.hide4k8k, favCategory.mediaType]);

  const handleBack = useCallback(() => {
    onBackToFavorites();
  }, [onBackToFavorites]);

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
      onPlayItem(item, listContext);
    },
    [scopeKey, onPlayItem]
  );

  const heading = favCategory.title;

  const colorPreset = resolveFavoriteColorPreset(favCategory.colorKey);
  const hasCustomColor = Boolean(favCategory.colorKey);

  return (
    <div
      key={`favcat-view-${favCategory.id}`}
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
          onClick={() => void loadList(true)}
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
            count={favCategory.mediaType === 'itv' ? 6 : 8}
            columnsClass={favCategory.mediaType === 'itv' ? 'grid-cols-3' : 'grid-cols-4'}
            heightClass={favCategory.mediaType === 'itv' ? 'h-[11.5rem]' : 'h-[14rem]'}
            gapClass="gap-[0.75rem]"
            label={`Loading ${heading}`}
          />
        ) : visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center text-center">
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">No channels here</p>
          </div>
        ) : favCategory.mediaType === 'itv' ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={11.5}
            gapRem={0.75}
            scrollContainerRef={scrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 3 : (dp ?? 738) >= 420 ? 2 : 1)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `favcat-item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(scopeKey)}
            renderItem={(item, idx) => {
              const isStandalone = favItemKeys.has(`${item.mediaType}|${item.id}`);
              return (
                <FavCatChannelCard
                  item={item}
                  imgUrl={getProxiedImageUrl(item.logoUrl, portal, 'logo')}
                  isFav={true}
                  focusKey={`favcat-item:${item.id}:${item.seriesNumber || 0}`}
                  isDefault={idx === 0}
                  onOpen={() => handleActivate(item, visibleItems)}
                  onLongPress={() => {
                    if (isStandalone) {
                      onToggleFavorite(portal, item);
                    } else {
                      onNotify?.(`Already in Favorites (${favCategory.title})`);
                    }
                  }}
                />
              );
            }}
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
            overscanRows={2}
            renderItem={(item, idx) => {
              const isStandalone = favItemKeys.has(`${item.mediaType}|${item.id}`);
              return (
                <FavCatPosterCard
                  item={item}
                  mediaType={favCategory.mediaType}
                  imgUrl={getProxiedImageUrl(item.logoUrl, portal, 'poster')}
                  isFav={true}
                  focusKey={`favcat-item:${item.id}:${item.seriesNumber || 0}`}
                  isDefault={idx === 0}
                  onOpen={() => handleActivate(item, visibleItems)}
                  onLongPress={() => {
                    if (isStandalone) {
                      onToggleFavorite(portal, item);
                    } else {
                      onNotify?.(`Already in Favorites (${favCategory.title})`);
                    }
                  }}
                />
              );
            }}
          />
        )}
      </div>
    </div>
  );
};
