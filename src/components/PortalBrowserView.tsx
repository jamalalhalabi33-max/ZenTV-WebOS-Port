import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clapperboard,
  Film,
  Folder,
  Loader2,
  Play,
  RefreshCw,
  Star,
  Tv,
} from 'lucide-react';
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
  icon: typeof Tv;
}> = [
  { type: 'itv', title: 'Live TV', icon: Tv },
  { type: 'vod', title: 'Movies', icon: Film },
  { type: 'series', title: 'Shows', icon: Clapperboard },
];

// Session cache for instant zero-flicker Back navigation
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
      className={`flex h-[4.35rem] w-full items-center gap-3 rounded-[0.9rem] border px-3.5 py-3 text-left ${
        isAll
          ? 'zen-cat-all'
          : isFav
            ? 'border-[#5C4A21] bg-[#1E1E1E]'
            : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div
        className={`flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center rounded-[0.55rem] ${
          isAll ? 'bg-[#141311]/55' : 'bg-[#141311]'
        }`}
      >
        {isAll ? (
          <Tv className="h-[1rem] w-[1rem] text-[#FFE88A]" strokeWidth={2} />
        ) : (
          <Folder
            className={`h-[1rem] w-[1rem] ${isFav ? 'text-[#D4AF37]' : 'text-[#9E9B93]'}`}
            strokeWidth={1.8}
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={`font-arabic line-clamp-2 text-[0.78rem] font-bold leading-snug ${
            isAll ? 'text-[#FFF7DE]' : 'text-[#F4F1EA]'
          }`}
        >
          {category.title}
        </div>
      </div>
      {isFav && (
        <Star
          aria-hidden="true"
          className="h-[0.95rem] w-[0.95rem] shrink-0 fill-[#D4AF37] text-[#D4AF37]"
        />
      )}
    </button>
  );
});

interface ChannelCardProps {
  item: StalkerMediaItem;
  imgUrl: string | null;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

const ChannelCard: React.FC<ChannelCardProps> = React.memo(({
  item,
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
      className={`relative flex h-[16.5rem] w-full flex-col rounded-[0.95rem] border p-2.5 text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      {/* 1:1 ZenTV item_stalker_media_card: un-cropped fitCenter poster frame */}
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

  // Series / Season drill-down stack
  const [activeShow, setActiveShow] = useState<StalkerMediaItem | null>(null);
  const [activeSeason, setActiveSeason] = useState<StalkerMediaItem | null>(null);

  // Deep search results shown right from Categories view when user types a query
  const [crossSearchItems, setCrossSearchItems] = useState<StalkerMediaItem[]>([]);
  const [searchingAcross, setSearchingAcross] = useState(false);

  const sectionScopeKey = `portal:${portal.id}:sections`;
  const catsScopeKey = `portal:${portal.id}:${section}:cats`;
  const itemsScopeKey = `portal:${portal.id}:${section}:cat:${activeCategory?.id || 'none'}`;
  const reqIdRef = useRef(0);
  const catScrollRef = useRef<HTMLDivElement | null>(null);
  const itemScrollRef = useRef<HTMLDivElement | null>(null);

  // O(1) Set lookups instead of O(N) array scan inside virtualized render loops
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

  // Reset drill-down when switching section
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

  // Load items (fetches up to 3 pages in parallel during search for deeper results)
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

  // Cross-section deep search when typing a query on Categories view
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

  // === VIEW 1: Section Chooser (Live TV / Movies / Shows) ===
  if (!section) {
    return (
      <div className="zen-fade-in px-8 py-6">
        <div className="mb-7 flex items-center gap-4">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={onBackToHome}
            aria-label="Back to Home"
            className="flex h-[2.65rem] w-[2.65rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
          >
            <ArrowLeft className="h-[1.2rem] w-[1.2rem]" />
          </button>
          <div className="min-w-0">
            <h1 className="font-arabic truncate font-display text-[1.5rem] font-bold tracking-tight text-[#F4F1EA]">
              {portal.name}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
              <span className="font-mono">{portal.macAddress}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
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
                className="flex h-[12rem] flex-col items-center justify-center rounded-[1rem] border border-[#2C2C2C] bg-[#1E1E1E] p-6 text-center"
              >
                <div className="zen-icon-chip flex h-[3.4rem] w-[3.4rem] items-center justify-center rounded-[0.85rem] text-[#D4AF37]">
                  <Icon className="h-[1.6rem] w-[1.6rem]" strokeWidth={1.8} />
                </div>
                <div className="mt-3.5 font-display text-[1.08rem] font-bold text-[#F4F1EA]">
                  {card.title}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const sectionLabel = section === 'itv' ? 'Live TV' : section === 'vod' ? 'Movies' : 'Shows';

  // === VIEW 2: Categories ONLY Screen ===
  if (!activeCategory) {
    return (
      <div className="zen-fade-in flex h-full flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#2B2823] px-8 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={handleHeaderBack}
              aria-label="Back"
              className="flex h-[2.6rem] w-[2.6rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
            >
              <ArrowLeft className="h-[1.15rem] w-[1.15rem]" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate font-display text-[1.35rem] font-bold text-[#F4F1EA]">
                {sectionLabel}
              </h1>
              <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
                <span className="truncate">{portal.name}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{categories.length.toLocaleString()}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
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
            className="flex h-[2.55rem] shrink-0 items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] px-4 text-[0.78rem] font-semibold text-[#F4F1EA]"
          >
            <RefreshCw className={`h-[0.95rem] w-[0.95rem] text-[#D4AF37] ${loadingCats ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div ref={catScrollRef} className="zen-scroll min-h-0 flex-1 px-8 py-5">
          {error && (
            <div className="mb-5 rounded-[0.9rem] border border-[#E05353]/40 bg-[#2D1818] px-5 py-4 text-[0.78rem] text-[#F4B4B4]">
              {error}
            </div>
          )}

          {loadingCats && categories.length === 0 ? (
            <div className="flex h-[15rem] flex-col items-center justify-center gap-3 text-[#9E9B93]">
              <Loader2 className="h-[2rem] w-[2rem] animate-spin text-[#D4AF37]" />
              <span className="text-[0.82rem]">Loading categories…</span>
            </div>
          ) : (
            <>
              {visibleCategories.length > 0 && (
                <VirtualGrid
                  items={visibleCategories}
                  rowHeightRem={4.35}
                  gapRem={0.85}
                  scrollContainerRef={catScrollRef}
                  getColumns={(w) => (w >= 980 ? 3 : w >= 620 ? 2 : 1)}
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

              {/* Cross-section deep search results when searching from Categories */}
              {searchQuery.trim() && (
                <div className="mt-7">
                  <div className="mb-3.5 flex items-center gap-2 text-[0.82rem] font-semibold text-[#F4F1EA]">
                    <span>Matching {sectionLabel}</span>
                    {searchingAcross && <Loader2 className="h-[0.95rem] w-[0.95rem] animate-spin text-[#D4AF37]" />}
                    {!searchingAcross && (
                      <span className="text-[0.72rem] font-normal text-[#9E9B93]">
                        {crossSearchItems.length} found
                      </span>
                    )}
                  </div>
                  {crossSearchItems.length > 0 && (
                    <VirtualGrid
                      items={crossSearchItems}
                      rowHeightRem={section === 'itv' ? 11.75 : 16.5}
                      gapRem={0.95}
                      scrollContainerRef={catScrollRef}
                      getColumns={(w) =>
                        section === 'itv'
                          ? w >= 980 ? 4 : w >= 700 ? 3 : 2
                          : w >= 1120 ? 5 : w >= 840 ? 4 : w >= 580 ? 3 : 2
                      }
                      getItemKey={(item) => `s_${item.id}_${item.seriesNumber || 0}`}
                      renderItem={(item) => {
                        const imgUrl = getProxiedImageUrl(item.logoUrl, portal);
                        const fk = `search:${item.id}:${item.seriesNumber || 0}`;
                        const isFav = favItemKeys.has(`${item.mediaType}|${item.id}`);
                        return section === 'itv' ? (
                          <ChannelCard
                            item={item}
                            imgUrl={imgUrl}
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
                <div className="flex h-[14rem] flex-col items-center justify-center rounded-[1rem] border border-[#2B2823] bg-[#1C1A17] text-center">
                  <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No results</p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // === VIEW 3: Inside Category (Channels / Movies / Shows / Episodes) ===
  const heading = activeSeason
    ? activeSeason.name
    : activeShow
      ? activeShow.name
      : activeCategory.title;

  return (
    <div className="zen-fade-in flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#2B2823] px-8 py-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleHeaderBack}
            aria-label="Back"
            className="flex h-[2.6rem] w-[2.6rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
          >
            <ArrowLeft className="h-[1.15rem] w-[1.15rem]" />
          </button>
          <div className="min-w-0">
            <h1 className="font-arabic truncate font-display text-[1.25rem] font-bold text-[#F4F1EA]">
              {heading}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
              <span>{sectionLabel}</span>
              {totalItems > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{visibleItems.length.toLocaleString()}</span>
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
          <RefreshCw className={`h-[0.95rem] w-[0.95rem] text-[#D4AF37] ${loadingItems ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div ref={itemScrollRef} className="zen-scroll min-h-0 flex-1 px-8 py-5">
        {error && (
          <div className="mb-5 rounded-[0.9rem] border border-[#E05353]/40 bg-[#2D1818] px-5 py-4 text-[0.78rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loadingItems && visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center gap-3 text-[#9E9B93]">
            <Loader2 className="h-[2rem] w-[2rem] animate-spin text-[#D4AF37]" />
            <span className="text-[0.82rem]">Loading {heading}…</span>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center rounded-[1rem] border border-[#2B2823] bg-[#1C1A17] text-center">
            <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No results</p>
          </div>
        ) : section === 'itv' ? (
          <VirtualGrid
            items={visibleItems}
            rowHeightRem={11.75}
            gapRem={0.95}
            scrollContainerRef={itemScrollRef}
            getColumns={(w) => (w >= 980 ? 4 : w >= 700 ? 3 : 2)}
            getItemKey={(item) => `${item.id}_${item.cmd}`}
            getFocusKey={(item) => `item:${item.id}:${item.seriesNumber || 0}`}
            initialFocusKey={recallFocus(itemsScopeKey)}
            renderItem={(item, idx) => (
              <ChannelCard
                item={item}
                imgUrl={getProxiedImageUrl(item.logoUrl, portal)}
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
            rowHeightRem={4.2}
            gapRem={0.65}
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
            scrollContainerRef={itemScrollRef}
            getColumns={(w) => (w >= 1120 ? 5 : w >= 840 ? 4 : w >= 580 ? 3 : 2)}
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
          <div className="mt-7 flex justify-center">
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              disabled={loadingItems}
              onClick={() => void loadList(page + 1, true)}
              className="flex items-center gap-2 rounded-[0.75rem] border border-[#D4AF37] bg-[#262215] px-6 py-2.5 text-[0.78rem] font-bold text-[#D4AF37] disabled:opacity-50"
            >
              {loadingItems && <Loader2 className="h-[0.95rem] w-[0.95rem] animate-spin" />}
              Load More
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
