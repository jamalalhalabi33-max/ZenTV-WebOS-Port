import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { ZenInlineDots, ZenProgressBar, ZenSkeletonCards } from './ZenLoading';
import type {
  FavoriteCategory,
  StalkerCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerMediaType,
  StalkerPortal,
} from '../types';
import { fetchCategories, fetchOrderedList, getProxiedImageUrl } from '../lib/api';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { filterAndRank } from '../lib/searchMatcher';
import { useLongPress } from '../hooks/useLongPress';
import { MediaImage } from './MediaImage';
import { VirtualGrid } from './VirtualGrid';
import {
  ZenBackIcon,
  ZenPlaylistsPngIcon,
  ZenRefreshIcon,
  ZenStalkerLiveIcon,
  ZenStalkerMoviesIcon,
  ZenStalkerShowsIcon,
  ZenStarFilledIcon,
} from './ZenIcons';

interface PortalBrowserViewProps {
  portal: StalkerPortal;
  section: StalkerMediaType | null;
  initialCategoryId?: string | null;
  initialCategoryTitle?: string | null;
  searchQuery: string;
  favorites: StalkerFavorite[];
  favoriteCategories: FavoriteCategory[];
  onSelectSection: (section: StalkerMediaType | null) => void;
  onClearInitialCategory: () => void;
  onUpdatePortal: (portal: StalkerPortal) => void;
  onPlayItem: (item: StalkerMediaItem, playlist: StalkerMediaItem[]) => void;
  onToggleFavorite: (portal: StalkerPortal, item: StalkerMediaItem) => void;
  onToggleFavoriteCategory: (portal: StalkerPortal, category: StalkerCategory) => void;
  onBackToHome: () => void;
}

const SECTION_CARDS: Array<{
  type: StalkerMediaType;
  title: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { type: 'itv', title: 'Live TV', sub: 'TV Channels', icon: ZenStalkerLiveIcon },
  { type: 'vod', title: 'Movies', sub: 'VOD Library', icon: ZenStalkerMoviesIcon },
  { type: 'series', title: 'Shows', sub: 'TV Series', icon: ZenStalkerShowsIcon },
];

const categoryCache = new Map<string, StalkerCategory[]>();
const listCache = new Map<
  string,
  { items: StalkerMediaItem[]; page: number; hasMore: boolean; totalItems: number }
>();

interface CategoryCardProps {
  category: StalkerCategory;
  isFav: boolean;
  isAll: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

/** 1:1 Android item_category_card.xml: 60dp (3.75rem) minHeight, 20dp (1.25rem) radius, 14sp (0.875rem) bold */
const CategoryCard: React.FC<CategoryCardProps> = React.memo(({
  category,
  isFav,
  isAll,
  focusKey,
  isDefault,
  onOpen,
  onLongPress,
}) => {
  const handlers = useLongPress(onOpen, isAll ? undefined : onLongPress);
  const goldVariant = isAll || isFav;

  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={goldVariant ? 'gold' : undefined}
      {...handlers}
      onContextMenu={
        isAll
          ? undefined
          : (e) => {
              e.preventDefault();
              onLongPress();
            }
      }
      className={`flex h-[3.75rem] w-full items-center rounded-[1.25rem] border px-[0.875rem] py-[0.75rem] text-left ${
        isAll
          ? 'zen-cat-all'
          : isFav
            ? 'border-[#5C4A21] bg-[#1E1E1E]'
            : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <ZenPlaylistsPngIcon className="h-[1.375rem] w-[1.375rem] shrink-0" />
      <div className="ml-[0.75rem] mr-[0.5rem] min-w-0 flex-1">
        <div
          className={`font-arabic line-clamp-2 text-[0.875rem] font-bold leading-[1.05] ${
            isAll ? 'text-[#FFF7DE]' : 'text-[#F4F1EA]'
          }`}
        >
          {category.title}
        </div>
      </div>
      {isFav && (
        <ZenStarFilledIcon className="h-[1.125rem] w-[1.125rem] shrink-0 text-[#D4AF37]" />
      )}
    </button>
  );
});

interface ChannelRowProps {
  item: StalkerMediaItem;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

/** 1:1 Android item_channel_row.xml: centered text-only 68dp (4.25rem), 20dp (1.25rem) radius, 13.5sp (0.84375rem) bold */
const ChannelRowCard: React.FC<ChannelRowProps> = React.memo(({
  item,
  isFav,
  focusKey,
  isDefault,
  onOpen,
  onLongPress,
}) => {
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

interface PosterCardProps {
  item: StalkerMediaItem;
  mediaType: StalkerMediaType;
  imgUrl: string | null;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

/** 1:1 Android item_stalker_media_card.xml: 248dp (15.5rem) tall, 174dp (10.875rem) poster, 20dp radius */
const PosterCard: React.FC<PosterCardProps> = React.memo(({
  item,
  mediaType,
  imgUrl,
  isFav,
  focusKey,
  isDefault,
  onOpen,
  onLongPress,
}) => {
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

export const PortalBrowserView: React.FC<PortalBrowserViewProps> = ({
  portal,
  section,
  initialCategoryId,
  initialCategoryTitle,
  searchQuery,
  favorites,
  favoriteCategories,
  onSelectSection,
  onClearInitialCategory,
  onUpdatePortal,
  onPlayItem,
  onToggleFavorite,
  onToggleFavoriteCategory,
  onBackToHome,
}) => {
  const [categories, setCategories] = useState<StalkerCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<StalkerCategory | null>(null);
  const [items, setItems] = useState<StalkerMediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalItems, setTotalItems] = useState(0);
  const [loadingCats, setLoadingCats] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeShow, setActiveShow] = useState<StalkerMediaItem | null>(null);
  const [activeSeason, setActiveSeason] = useState<StalkerMediaItem | null>(null);

  const [crossSearchItems, setCrossSearchItems] = useState<StalkerMediaItem[]>([]);
  const [searchingAcross, setSearchingAcross] = useState(false);

  const sectionScopeKey = `portal:${portal.id}:sections`;
  const catsScopeKey = `portal:${portal.id}:${section}:cats`;
  const itemsScopeKey = `portal:${portal.id}:${section}:cat:${activeCategory?.id || 'none'}`;
  const reqIdRef = useRef(0);
  const catScrollRef = useRef<HTMLDivElement | null>(null);
  const itemScrollRef = useRef<HTMLDivElement | null>(null);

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

  const favCatKeys = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < favoriteCategories.length; i++) {
      const c = favoriteCategories[i];
      if (c.portalId === portal.id) {
        set.add(`${c.mediaType}|${c.categoryId}`);
      }
    }
    return set;
  }, [favoriteCategories, portal.id]);

  useEffect(() => {
    setActiveShow(null);
    setActiveSeason(null);
    setCrossSearchItems([]);
    setError(null);

    if (!section) {
      setActiveCategory(null);
      setCategories([]);
      setItems([]);
      waitAndFocus({ focusKey: recallFocus(sectionScopeKey), selector: '[data-focus-default="true"]' });
      return;
    }

    if (initialCategoryId) {
      setActiveCategory({
        id: initialCategoryId,
        title: initialCategoryTitle || 'Category',
        mediaType: section,
        isAllCategory: initialCategoryId === '*',
      });
      onClearInitialCategory();
    } else {
      setActiveCategory(null);
    }

    const cacheKey = `${portal.id}:${section}`;
    const cached = categoryCache.get(cacheKey);
    if (cached && cached.length > 0) {
      setCategories(cached);
      setLoadingCats(false);
      if (!initialCategoryId) {
        waitAndFocus({ focusKey: recallFocus(catsScopeKey), selector: '[data-focus-default="true"]' });
      }
      return;
    }

    let cancelled = false;
    setLoadingCats(true);
    setCategories([]);

    fetchCategories(portal, section)
      .then((res) => {
        if (cancelled) return;
        categoryCache.set(cacheKey, res.categories);
        setCategories(res.categories);
        if (res.portal.lastToken !== portal.lastToken || res.portal.endpointUrl !== portal.endpointUrl) {
          onUpdatePortal(res.portal);
        }
        if (!initialCategoryId) {
          waitAndFocus({ focusKey: recallFocus(catsScopeKey), selector: '[data-focus-default="true"]' });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load categories.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCats(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, portal.id]);

  const loadList = useCallback(
    async (targetPage: number, append: boolean, forceRefresh = false) => {
      if (!section || !activeCategory) return;
      const myReq = ++reqIdRef.current;
      const trimmedSearch = activeShow ? '' : searchQuery.trim();
      const cacheKey = `${portal.id}:${section}:${activeCategory.id}:${activeShow?.id || ''}:${activeSeason?.id || ''}`;

      if (!trimmedSearch && !append && !forceRefresh) {
        const cached = listCache.get(cacheKey);
        if (cached && cached.items.length > 0) {
          setItems(cached.items);
          setPage(cached.page);
          setHasMore(cached.hasMore);
          setTotalItems(cached.totalItems);
          setLoadingItems(false);
          waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
      }

      setLoadingItems(true);
      setError(null);

      try {
        const pagesToFetch = trimmedSearch && !append && targetPage === 1 ? [1, 2, 3] : [targetPage];
        const responses = await Promise.all(
          pagesToFetch.map((p) =>
            fetchOrderedList({
              portal,
              mediaType: section,
              categoryId: activeShow ? '*' : activeCategory.id,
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
            listCache.set(cacheKey, {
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
          waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
        }
      } catch (err) {
        if (myReq === reqIdRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load items from portal.');
        }
      } finally {
        if (myReq === reqIdRef.current) {
          setLoadingItems(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [section, activeCategory?.id, activeShow?.id, activeSeason?.id, portal.id, portal.lastToken, portal.endpointUrl, searchQuery]
  );

  useEffect(() => {
    if (!section || !activeCategory) return;
    const timer = window.setTimeout(() => {
      void loadList(1, false);
    }, searchQuery.trim() ? 260 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, activeCategory?.id, activeShow?.id, activeSeason?.id, searchQuery]);

  useEffect(() => {
    if (!section || activeCategory || !searchQuery.trim()) {
      setCrossSearchItems([]);
      setSearchingAcross(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingAcross(true);
      try {
        const res = await Promise.all([1, 2, 3].map((p) =>
          fetchOrderedList({
            portal,
            mediaType: section,
            categoryId: '*',
            page: p,
            search: searchQuery.trim(),
          })
        ));
        if (cancelled) return;
        const seen = new Set<string>();
        const merged: StalkerMediaItem[] = [];
        for (const r of res) {
          for (const it of r.result.items) {
            const k = `${it.id}:${it.cmd}`;
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(it);
            }
          }
        }
        setCrossSearchItems(filterAndRank(merged, searchQuery, (it) => it.name));
      } catch {
        if (!cancelled) setCrossSearchItems([]);
      } finally {
        if (!cancelled) setSearchingAcross(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, activeCategory?.id, searchQuery, portal.id]);

  const visibleCategories = useMemo(
    () => filterAndRank(categories, searchQuery, (c) => c.title),
    [categories, searchQuery]
  );

  const visibleItems = useMemo(() => {
    if (!searchQuery.trim() || activeShow) return items;
    const cached = listCache.get(`${portal.id}:${section}:${activeCategory?.id}::`);
    if (!cached || cached.items.length === 0) {
      return filterAndRank(items, searchQuery, (it) => it.name);
    }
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
    return filterAndRank(combined, searchQuery, (it) => it.name);
  }, [items, searchQuery, activeShow, portal.id, section, activeCategory?.id]);

  const handleOpenCategory = useCallback(
    (cat: StalkerCategory) => {
      rememberFocus(catsScopeKey, `cat:${cat.id}`);
      setActiveShow(null);
      setActiveSeason(null);
      setActiveCategory(cat);
    },
    [catsScopeKey]
  );

  const handleItemActivate = useCallback(
    (item: StalkerMediaItem, listContext: StalkerMediaItem[]) => {
      rememberFocus(itemsScopeKey, `item:${item.id}:${item.seriesNumber || 0}`);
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
    [itemsScopeKey, onPlayItem]
  );

  const handleHeaderBack = useCallback(() => {
    if (activeSeason) {
      setActiveSeason(null);
      return;
    }
    if (activeShow) {
      setActiveShow(null);
      return;
    }
    if (activeCategory) {
      const prevCatKey = recallFocus(catsScopeKey) || `cat:${activeCategory.id}`;
      setActiveCategory(null);
      setItems([]);
      waitAndFocus({ focusKey: prevCatKey, selector: '[data-focus-default="true"]' });
      return;
    }
    if (section) {
      const prevSecKey = recallFocus(sectionScopeKey) || `section:${section}`;
      onSelectSection(null);
      waitAndFocus({ focusKey: prevSecKey, selector: '[data-focus-default="true"]' });
      return;
    }
    onBackToHome();
  }, [activeSeason, activeShow, activeCategory, section, catsScopeKey, sectionScopeKey, onSelectSection, onBackToHome]);

  useEffect(() => {
    const onStepBack = (e: Event) => {
      if (activeSeason || activeShow || activeCategory || section) {
        e.preventDefault();
        handleHeaderBack();
      }
    };
    window.addEventListener('zentv:step-back', onStepBack);
    return () => window.removeEventListener('zentv:step-back', onStepBack);
  }, [activeSeason, activeShow, activeCategory, section, handleHeaderBack]);

  // === VIEW 1: Section Chooser (1:1 item_stalker_section_card.xml) ===
  if (!section) {
    return (
      <div className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]">
        <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={onBackToHome}
            aria-label="Back"
            className="zen-btn-secondary zen-back-pop-in mr-[0.75rem] flex h-[2.375rem] items-center px-[0.875rem]"
          >
            <ZenBackIcon className="h-[1rem] w-[1rem]" />
            <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">Home</span>
          </button>
          <h1 className="font-arabic min-w-0 flex-1 truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]">
            {portal.name}
          </h1>
        </div>

        <div className="grid grid-cols-3 gap-[0.75rem] pt-[0.5rem]">
          {SECTION_CARDS.map((card, idx) => {
            const Icon = card.icon;
            return (
              <button
                key={card.type}
                type="button"
                data-focusable="true"
                data-focus-key={`section:${card.type}`}
                data-focus-default={idx === 0 ? 'true' : undefined}
                onClick={() => {
                  rememberFocus(sectionScopeKey, `section:${card.type}`);
                  onSelectSection(card.type);
                }}
                className="flex min-h-[8.25rem] flex-col items-center justify-center rounded-[1.25rem] border border-[#2C2C2C] bg-[#1E1E1E] p-[1.125rem] text-center"
              >
                <div className="zen-logo-vignette flex h-[3.375rem] w-[3.375rem] items-center justify-center p-[0.75rem] text-[#D4AF37]">
                  <Icon className="h-full w-full" />
                </div>
                <div className="mt-[0.75rem] font-display text-[1rem] font-bold text-[#F4F1EA]">
                  {card.title}
                </div>
                <div className="mt-[0.25rem] text-[0.71875rem] text-[#9E9B93]">
                  {card.sub}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const sectionLabel = section === 'itv' ? 'Live TV' : section === 'vod' ? 'Movies' : 'Shows';

  // === VIEW 2: Categories Screen (2 columns matching Android getPlaylistAndCategorySpanCount) ===
  if (!activeCategory) {
    return (
      <div className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]">
        <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center justify-between">
          <div className="flex min-w-0 flex-1 items-center">
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={handleHeaderBack}
              aria-label="Back"
              className="zen-btn-secondary zen-back-pop-in mr-[0.75rem] flex h-[2.375rem] shrink-0 items-center px-[0.875rem]"
            >
              <ZenBackIcon className="h-[1rem] w-[1rem]" />
              <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">{portal.name}</span>
            </button>
            <h1 className="truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]">
              {sectionLabel}
            </h1>
            {categories.length > 0 && (
              <span className="ml-[0.625rem] flex h-[1.375rem] shrink-0 items-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215] px-[0.5625rem] text-[0.6875rem] font-bold tabular-nums text-[#D4AF37]">
                {categories.length.toLocaleString()}
              </span>
            )}
          </div>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            aria-label="Refresh"
            onClick={() => {
              categoryCache.delete(`${portal.id}:${section}`);
              setCategories([]);
              setLoadingCats(true);
              fetchCategories(portal, section)
                .then((res) => {
                  categoryCache.set(`${portal.id}:${section}`, res.categories);
                  setCategories(res.categories);
                  waitAndFocus({ selector: '[data-focus-default="true"]' });
                })
                .catch((err) => setError(err instanceof Error ? err.message : 'Failed to refresh categories.'))
                .finally(() => setLoadingCats(false));
            }}
            className="zen-add-square ml-[0.75rem] flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
          >
            <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${loadingCats ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <ZenProgressBar active={loadingCats || searchingAcross} className="mb-[0.375rem]" />

        <div ref={catScrollRef} className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
          {error && (
            <div className="mb-[0.875rem] rounded-[0.75rem] border border-[#E05353]/40 bg-[#2D1818] px-[1rem] py-[0.75rem] text-[0.8125rem] text-[#F4B4B4]">
              {error}
            </div>
          )}

          {loadingCats && categories.length === 0 ? (
            <ZenSkeletonCards
              count={8}
              columnsClass="grid-cols-2"
              heightClass="h-[3.75rem]"
              gapClass="gap-[0.625rem]"
              label="Loading categories"
            />
          ) : (
            <>
              {visibleCategories.length > 0 && (
                <VirtualGrid
                  items={visibleCategories}
                  rowHeightRem={3.75}
                  gapRem={0.625}
                  scrollContainerRef={catScrollRef}
                  getColumns={(_px, dp) => ((dp ?? 738) >= 520 ? 2 : 1)}
                  getItemKey={(cat) => cat.id}
                  getFocusKey={(cat) => `cat:${cat.id}`}
                  initialFocusKey={recallFocus(catsScopeKey)}
                  renderItem={(cat, idx) => (
                    <CategoryCard
                      category={cat}
                      isFav={favCatKeys.has(`${cat.mediaType}|${cat.id}`)}
                      isAll={Boolean(cat.isAllCategory)}
                      focusKey={`cat:${cat.id}`}
                      isDefault={idx === 0}
                      onOpen={() => handleOpenCategory(cat)}
                      onLongPress={() => onToggleFavoriteCategory(portal, cat)}
                    />
                  )}
                />
              )}

              {searchQuery.trim() && (
                <div className="mt-[1.25rem]">
                  <div className="mb-[0.75rem] flex items-center text-[0.875rem] font-bold text-[#F4F1EA]">
                    <span>Matching {sectionLabel}</span>
                    {searchingAcross && (
                      <ZenInlineDots className="ml-[0.5rem] text-[#D4AF37]" />
                    )}
                    {!searchingAcross && (
                      <span className="ml-[0.5rem] text-[0.75rem] font-normal text-[#9E9B93]">
                        {crossSearchItems.length} found
                      </span>
                    )}
                  </div>
                  {crossSearchItems.length > 0 && (
                    <VirtualGrid
                      items={crossSearchItems}
                      rowHeightRem={section === 'itv' ? 4.25 : 15.5}
                      gapRem={section === 'itv' ? 0.5 : 0.75}
                      scrollContainerRef={catScrollRef}
                      getColumns={(_px, dp) => {
                        const w = dp ?? 738;
                        return section === 'itv'
                          ? w >= 680 ? 3 : w >= 400 ? 2 : 1
                          : w >= 680 ? 4 : w >= 460 ? 3 : 2;
                      }}
                      getItemKey={(item) => `s_${item.id}_${item.seriesNumber || 0}`}
                      renderItem={(item) => {
                        const imgUrl = getProxiedImageUrl(item.logoUrl, portal);
                        const fk = `search:${item.id}:${item.seriesNumber || 0}`;
                        const isFav = favItemKeys.has(`${item.mediaType}|${item.id}`);
                        return section === 'itv' ? (
                          <ChannelRowCard
                            item={item}
                            isFav={isFav}
                            focusKey={fk}
                            isDefault={false}
                            onOpen={() => handleItemActivate(item, crossSearchItems)}
                            onLongPress={() => onToggleFavorite(portal, item)}
                          />
                        ) : (
                          <PosterCard
                            item={item}
                            mediaType={section}
                            imgUrl={imgUrl}
                            isFav={isFav}
                            focusKey={fk}
                            isDefault={false}
                            onOpen={() => handleItemActivate(item, crossSearchItems)}
                            onLongPress={() => onToggleFavorite(portal, item)}
                          />
                        );
                      }}
                    />
                  )}
                </div>
              )}

              {visibleCategories.length === 0 && !searchingAcross && crossSearchItems.length === 0 && (
                <div className="flex h-[14rem] flex-col items-center justify-center text-center">
                  <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">
                    Nothing matched your search
                  </p>
                  <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
                    Try another search or clear the filter.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // === VIEW 3: Inside Category ===
  const heading = activeSeason
    ? activeSeason.name
    : activeShow
      ? activeShow.name
      : activeCategory.title;

  return (
    <div
      key={`cat-${activeCategory.id}-${activeShow?.id || 'root'}-${activeSeason?.id || '0'}`}
      className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]"
    >
      <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center justify-between">
        <div className="flex min-w-0 flex-1 items-center">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleHeaderBack}
            aria-label="Back"
            className="zen-btn-secondary zen-back-pop-in mr-[0.75rem] flex h-[2.375rem] shrink-0 items-center px-[0.875rem]"
          >
            <ZenBackIcon className="h-[1rem] w-[1rem]" />
            <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">{sectionLabel}</span>
          </button>
          <h1 className="font-arabic min-w-0 flex-1 truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]">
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
          <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${loadingItems ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <ZenProgressBar active={loadingItems} className="mb-[0.375rem]" />

      <div ref={itemScrollRef} className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
        {error && (
          <div className="mb-[0.875rem] rounded-[0.75rem] border border-[#E05353]/40 bg-[#2D1818] px-[1rem] py-[0.75rem] text-[0.8125rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loadingItems && visibleItems.length === 0 ? (
          <ZenSkeletonCards
            count={section === 'itv' ? 12 : 8}
            columnsClass={section === 'itv' ? 'grid-cols-3' : 'grid-cols-4'}
            heightClass={section === 'itv' ? 'h-[4.25rem]' : 'h-[14rem]'}
            gapClass={section === 'itv' ? 'gap-[0.5rem]' : 'gap-[0.75rem]'}
            label={`Loading ${heading}`}
          />
        ) : visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center text-center">
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">No channels here</p>
          </div>
        ) : section === 'itv' ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={4.25}
            gapRem={0.5}
            scrollContainerRef={itemScrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 3 : (dp ?? 738) >= 400 ? 2 : 1)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(itemsScopeKey)}
            renderItem={(item, idx) => (
              <ChannelRowCard
                item={item}
                isFav={favItemKeys.has(`${item.mediaType}|${item.id}`)}
                focusKey={`item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleItemActivate(item, visibleItems)}
                onLongPress={() => onToggleFavorite(portal, item)}
              />
            )}
          />
        ) : activeShow && (activeSeason || activeShow.seriesNumbers?.length) ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={4.25}
            gapRem={0.5}
            scrollContainerRef={itemScrollRef}
            getColumns={() => 1}
            getItemKey={(item) => `${item.id}_${item.seriesNumber || 0}`}
            getFocusKey={(item) => `item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(itemsScopeKey)}
            renderItem={(item, idx) => (
              <button
                type="button"
                data-focusable="true"
                data-focus-key={`item:${item.id}:${item.seriesNumber || 0}`}
                data-focus-default={idx === 0 ? 'true' : undefined}
                data-focus-scale="subtle"
                onClick={() => handleItemActivate(item, visibleItems)}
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
            scrollContainerRef={itemScrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 4 : (dp ?? 738) >= 460 ? 3 : 2)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(itemsScopeKey)}
            renderItem={(item, idx) => (
              <PosterCard
                item={item}
                mediaType={section}
                imgUrl={getProxiedImageUrl(item.logoUrl, portal)}
                isFav={favItemKeys.has(`${item.mediaType}|${item.id}`)}
                focusKey={`item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleItemActivate(item, visibleItems)}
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
              disabled={loadingItems}
              onClick={() => void loadList(page + 1, true)}
              className="flex h-[2.75rem] items-center rounded-[0.625rem] border border-[#D4AF37] bg-[#262215] px-[1.5rem] text-[0.875rem] font-bold text-[#D4AF37] disabled:opacity-50"
            >
              {loadingItems && <ZenInlineDots className="mr-[0.5rem]" />}
              Load More
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
