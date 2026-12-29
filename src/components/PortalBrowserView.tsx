import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZenProgressBar, ZenSkeletonCards } from './ZenLoading';
import type {
  FavoriteCategory,
  StalkerCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerMediaType,
  StalkerPortal,
} from '../types';
import { fetchCategories, getProxiedImageUrl } from '../lib/api';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { fetchAllCategoryItems } from '../lib/fetchAllCategoryItems';
import {
  getCachedCategories,
  getCachedCategoriesSync,
  getCachedList,
  getCachedListSync,
  saveCachedCategories,
  saveCachedList,
} from '../lib/persistentCache';
import { filterAndRank } from '../lib/searchMatcher';
import { DISPLAY_WINDOW_SIZE, StalkerFastCatalog } from '../lib/stalkerFastCatalog';
import { useLongPress } from '../hooks/useLongPress';
import { MediaImage } from './MediaImage';
import { VirtualGrid } from './VirtualGrid';
import {
  ZenBackIcon,
  ZenPlaylistsPngIcon,
  ZenRefreshIcon,
  ZenStalkerLiveIcon,
  ZenStalkerMoviesIcon,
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
  onNotify?: (msg: string) => void;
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
];

const categoryCache = new Map<string, StalkerCategory[]>();
const fastCatalogCache = new Map<string, StalkerFastCatalog>();
const listCache = new Map<
  string,
  { items: StalkerMediaItem[]; totalItems: number }
>();

function getOrCreateFastCatalog(
  cacheKey: string,
  portalId: string,
  mediaType: StalkerMediaType,
  categoryId: string
): StalkerFastCatalog {
  const existing = fastCatalogCache.get(cacheKey);
  if (existing) return existing;
  const created = new StalkerFastCatalog({
    contextKey: cacheKey,
    portalId,
    mediaType,
    categoryId,
    isAllCategory: !categoryId || categoryId === '*' || categoryId === '0',
  });
  fastCatalogCache.set(cacheKey, created);
  return created;
}

interface CategoryCardProps {
  category: StalkerCategory;
  isFav: boolean;
  isAll: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

/** 1:1 Android item_category_card.xml + bg_card_category_all.xml */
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
  const typeBadge = category.mediaType === 'itv' ? 'LIVE' : 'MOVIES';

  if (isAll) {
    return (
      <button
        type="button"
        data-focusable="true"
        data-focus-key={focusKey}
        data-focus-default={isDefault ? 'true' : undefined}
        data-card-variant="gold"
        {...handlers}
        className="zen-cat-all flex h-[3.75rem] w-full items-center justify-center rounded-[1.25rem] border px-[1rem] py-[0.75rem] text-center"
      >
        <div className="font-arabic line-clamp-1 text-[1.09375rem] font-bold leading-[1.1] text-[#FBF7EB]">
          {category.title}
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={goldVariant ? 'gold' : undefined}
      {...handlers}
      className={`flex h-[3.75rem] w-full items-center rounded-[1.25rem] border px-[0.875rem] py-[0.75rem] text-left ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <ZenPlaylistsPngIcon className="h-[1.375rem] w-[1.375rem] shrink-0" />
      <div className="ml-[0.75rem] mr-[0.5rem] min-w-0 flex-1">
        <div className="font-arabic line-clamp-2 text-[0.875rem] font-bold leading-[1.05] text-[#F4F1EA]">
          {category.title}
        </div>
      </div>
      <span className="flex shrink-0 items-center">
        <span className="flex h-[1.375rem] items-center rounded-[0.375rem] border border-[#D4AF37]/60 bg-[#262215] px-[0.5rem] text-[0.625rem] font-bold tracking-[0.04em] text-[#D4AF37]">
          {typeBadge}
        </span>
        {isFav && (
          <ZenStarFilledIcon className="ml-[0.5rem] h-[1.0625rem] w-[1.0625rem] shrink-0 text-[#D4AF37]" />
        )}
      </span>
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

/** 1:1 Android f0a9d51 full-bleed edge-to-edge poster card: 248dp (15.5rem) tall, 20dp radius, 108dp bottom scrim */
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
  onNotify,
  onBackToHome,
}) => {
  const [categories, setCategories] = useState<StalkerCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<StalkerCategory | null>(null);
  const [items, setItems] = useState<StalkerMediaItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loadingCats, setLoadingCats] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [catalogRevision, setCatalogRevision] = useState(0);
  const sectionScopeKey = `portal:${portal.id}:sections`;
  const catsScopeKey = `portal:${portal.id}:${section}:cats`;
  const itemsScopeKey = `portal:${portal.id}:${section}:cat:${activeCategory?.id || 'none'}`;
  const reqIdRef = useRef(0);
  const activeCatalogRef = useRef<StalkerFastCatalog | null>(null);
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

  const { favCatKeys, favCatTitleByKey } = useMemo(() => {
    const keys = new Set<string>();
    const titles = new Map<string, string>();
    for (let i = 0; i < favoriteCategories.length; i++) {
      const c = favoriteCategories[i];
      if (c.portalId === portal.id) {
        const k = `${c.mediaType}|${c.categoryId}`;
        keys.add(k);
        titles.set(k, c.title);
      }
    }
    return { favCatKeys: keys, favCatTitleByKey: titles };
  }, [favoriteCategories, portal.id]);

  const getOwningFavCategoryTitle = useCallback(
    (item: StalkerMediaItem): string | null => {
      if (activeCategory && !activeCategory.isAllCategory) {
        const activeTitle = favCatTitleByKey.get(`${item.mediaType}|${activeCategory.id}`);
        if (activeTitle) return activeTitle;
      }
      if (item.categoryId) {
        const itemCatTitle = favCatTitleByKey.get(`${item.mediaType}|${item.categoryId}`);
        if (itemCatTitle) return itemCatTitle;
      }
      return null;
    },
    [activeCategory, favCatTitleByKey]
  );

  const handleItemLongPress = useCallback(
    (item: StalkerMediaItem) => {
      const isStandalone = favItemKeys.has(`${item.mediaType}|${item.id}`);
      const owningTitle = getOwningFavCategoryTitle(item);
      if (!isStandalone && owningTitle) {
        onNotify?.(`Already in Favorites (${owningTitle})`);
        return;
      }
      onToggleFavorite(portal, item);
    },
    [favItemKeys, getOwningFavCategoryTitle, onNotify, onToggleFavorite, portal]
  );

  useEffect(() => {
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
    const memCached = categoryCache.get(cacheKey) || getCachedCategoriesSync(cacheKey);
    if (memCached && memCached.length > 0) {
      categoryCache.set(cacheKey, memCached);
      setCategories(memCached);
      setLoadingCats(false);
      if (!initialCategoryId) {
        waitAndFocus({ focusKey: recallFocus(catsScopeKey), selector: '[data-focus-default="true"]' });
      }
      return;
    }

    let cancelled = false;
    setLoadingCats(true);
    setCategories([]);

    getCachedCategories(cacheKey)
      .then((persisted) => {
        if (cancelled) return null;
        if (persisted && persisted.length > 0) {
          categoryCache.set(cacheKey, persisted);
          setCategories(persisted);
          setLoadingCats(false);
          if (!initialCategoryId) {
            waitAndFocus({ focusKey: recallFocus(catsScopeKey), selector: '[data-focus-default="true"]' });
          }
          return null;
        }
        return fetchCategories(portal, section).then((res) => {
          if (cancelled) return;
          categoryCache.set(cacheKey, res.categories);
          saveCachedCategories(cacheKey, res.categories);
          setCategories(res.categories);
          if (res.portal.lastToken !== portal.lastToken || res.portal.endpointUrl !== portal.endpointUrl) {
            onUpdatePortal(res.portal);
          }
          if (!initialCategoryId) {
            waitAndFocus({ focusKey: recallFocus(catsScopeKey), selector: '[data-focus-default="true"]' });
          }
        });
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
    async (forceRefresh = false) => {
      if (!section || !activeCategory) return;
      const myReq = ++reqIdRef.current;
      const trimmedSearch = searchQuery.trim();
      const cacheKey = `portal:${portal.id}:${section}:${activeCategory.id}`;
      const catalog = getOrCreateFastCatalog(cacheKey, portal.id, section, activeCategory.id);
      activeCatalogRef.current = catalog;

      // Fast path 1: Already hydrated & complete in-memory StalkerFastCatalog (instant open & instant search!)
      if (!forceRefresh && catalog.size > 0 && (catalog.isComplete || !trimmedSearch)) {
        const view = trimmedSearch
          ? catalog.searchWindow(trimmedSearch, 0, Math.max(DISPLAY_WINDOW_SIZE, catalog.size))
          : { total: catalog.totalReported || catalog.size, items: catalog.getAllItems() };
        setItems(view.items);
        setTotalItems(view.total);
        setCatalogRevision((r) => r + 1);
        setLoadingItems(false);
        waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
        return;
      }

      if (!trimmedSearch && !forceRefresh) {
        const memCached = listCache.get(cacheKey) || getCachedListSync(cacheKey);
        if (memCached && memCached.items.length > 0) {
          listCache.set(cacheKey, memCached);
          catalog.ingestBatch(memCached.items);
          catalog.markCompleted(memCached.totalItems, 1);
          setItems(catalog.getAllItems());
          setTotalItems(Math.max(memCached.totalItems, catalog.size));
          setCatalogRevision((r) => r + 1);
          setLoadingItems(false);
          waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
        const persisted = await getCachedList(cacheKey);
        if (myReq !== reqIdRef.current) return;
        if (persisted && persisted.items.length > 0) {
          listCache.set(cacheKey, persisted);
          catalog.ingestBatch(persisted.items);
          catalog.markCompleted(persisted.totalItems, 1);
          setItems(catalog.getAllItems());
          setTotalItems(Math.max(persisted.totalItems, catalog.size));
          setCatalogRevision((r) => r + 1);
          setLoadingItems(false);
          waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
          return;
        }
      }

      setLoadingItems(true);
      setError(null);
      let focusedFirst = false;

      try {
        const result = await fetchAllCategoryItems({
          portal,
          mediaType: section,
          categoryId: activeCategory.id,
          search: trimmedSearch && !catalog.isComplete ? trimmedSearch : '',
          forceRefresh,
          catalog: trimmedSearch ? undefined : catalog,
          isCancelled: () => myReq !== reqIdRef.current,
          onProgress: ({ catalogSize, totalItems: partialTotal, portal: progPortal }) => {
            if (myReq !== reqIdRef.current) return;
            if (!trimmedSearch) {
              setItems(catalog.getAllItems().slice());
              setTotalItems(Math.max(partialTotal, catalogSize));
              setCatalogRevision((r) => r + 1);
            }
            if (!focusedFirst && catalogSize > 0) {
              focusedFirst = true;
              waitAndFocus({ focusKey: recallFocus(itemsScopeKey), selector: '[data-focus-default="true"]' });
            }
            if (progPortal.lastToken !== portal.lastToken || progPortal.endpointUrl !== portal.endpointUrl) {
              onUpdatePortal(progPortal);
            }
          },
        });
        if (!result || myReq !== reqIdRef.current) return;

        if (trimmedSearch) {
          catalog.ingestBatch(result.items);
          const searched = catalog.searchWindow(trimmedSearch, 0, Math.max(DISPLAY_WINDOW_SIZE, result.items.length));
          setItems(searched.items);
          setTotalItems(searched.total);
        } else {
          const nextItems = result.items;
          const finalTotal = Math.max(result.totalItems, nextItems.length);
          setItems(nextItems.slice());
          setTotalItems(finalTotal);
          listCache.set(cacheKey, { items: nextItems.slice(), totalItems: finalTotal });
          saveCachedList(cacheKey, nextItems, finalTotal);
        }
        setCatalogRevision((r) => r + 1);

        if (!focusedFirst) {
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
    [section, activeCategory?.id, portal.id, portal.lastToken, portal.endpointUrl, searchQuery]
  );

  useEffect(() => {
    if (!section || !activeCategory) return;
    const trimmed = searchQuery.trim();
    const cacheKey = `portal:${portal.id}:${section}:${activeCategory.id}`;
    const catalog = fastCatalogCache.get(cacheKey);
    if (!trimmed) {
      void loadList(false);
      return;
    }
    // Instant local search when StalkerFastCatalog is already populated (zero debounce lag / zero re-fetch!)
    if (catalog && catalog.size > 0 && catalog.isComplete) {
      return;
    }
    const timer = window.setTimeout(() => {
      void loadList(false);
    }, 220);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, activeCategory?.id, searchQuery]);

  const visibleCategories = useMemo(
    () => filterAndRank(categories, searchQuery, (c) => c.title),
    [categories, searchQuery]
  );

  const visibleItems = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return items;
    const cacheKey = `portal:${portal.id}:${section}:${activeCategory?.id}`;
    const catalog = fastCatalogCache.get(cacheKey);
    if (catalog && catalog.size > 0) {
      return catalog.searchWindow(trimmed, 0, Math.max(DISPLAY_WINDOW_SIZE, catalog.size)).items;
    }
    return filterAndRank(items, trimmed, (it) => it.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, searchQuery, portal.id, section, activeCategory?.id, catalogRevision]);

  const handleOpenCategory = useCallback(
    (cat: StalkerCategory) => {
      rememberFocus(catsScopeKey, `cat:${cat.id}`);
      const cacheKey = `portal:${portal.id}:${section}:${cat.id}`;
      const catalog = section ? fastCatalogCache.get(cacheKey) : undefined;
      const memCached = !searchQuery.trim() ? listCache.get(cacheKey) || getCachedListSync(cacheKey) : null;
      setError(null);
      if (catalog && catalog.size > 0) {
        activeCatalogRef.current = catalog;
        const trimmed = searchQuery.trim();
        const view = trimmed
          ? catalog.searchWindow(trimmed, 0, Math.max(DISPLAY_WINDOW_SIZE, catalog.size))
          : { total: catalog.totalReported || catalog.size, items: catalog.getAllItems() };
        setItems(view.items);
        setTotalItems(view.total);
        setLoadingItems(!catalog.isComplete && !trimmed);
      } else if (memCached && memCached.items.length > 0) {
        listCache.set(cacheKey, memCached);
        if (section) {
          const fc = getOrCreateFastCatalog(cacheKey, portal.id, section, cat.id);
          fc.ingestBatch(memCached.items);
          fc.markCompleted(memCached.totalItems, 1);
          activeCatalogRef.current = fc;
        }
        setItems(memCached.items);
        setTotalItems(memCached.totalItems);
        setLoadingItems(false);
      } else {
        setItems([]);
        setTotalItems(0);
        setLoadingItems(true);
      }
      setActiveCategory(cat);
    },
    [catsScopeKey, portal.id, section, searchQuery]
  );

  const handleItemActivate = useCallback(
    (item: StalkerMediaItem, listContext: StalkerMediaItem[]) => {
      rememberFocus(itemsScopeKey, `item:${item.id}:${item.seriesNumber || 0}`);
      onPlayItem(item, listContext);
    },
    [itemsScopeKey, onPlayItem]
  );

  const handleHeaderBack = useCallback(() => {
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
  }, [activeCategory, section, catsScopeKey, sectionScopeKey, onSelectSection, onBackToHome]);

  useEffect(() => {
    const onStepBack = (e: Event) => {
      if (activeCategory || section) {
        e.preventDefault();
        handleHeaderBack();
      }
    };
    window.addEventListener('zentv:step-back', onStepBack);
    return () => window.removeEventListener('zentv:step-back', onStepBack);
  }, [activeCategory, section, handleHeaderBack]);

  // === VIEW 1: Section Chooser (1:1 item_stalker_section_card.xml — Live TV & Movies) ===
  if (!section) {
    return (
      <div
        key={`section-chooser-${portal.id}`}
        className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]"
      >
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

        <div className="grid grid-cols-2 gap-[0.75rem] pt-[0.5rem]">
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

  const sectionLabel = section === 'itv' ? 'Live TV' : 'Movies';

  // === VIEW 2: Categories Screen (2 columns matching Android getPlaylistAndCategorySpanCount) ===
  if (!activeCategory) {
    return (
      <div
        key={`cats-${portal.id}-${section}`}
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
              <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">{portal.name}</span>
            </button>
            {categories.length > 0 && (
              <span className="flex h-[1.375rem] shrink-0 items-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215] px-[0.5625rem] text-[0.6875rem] font-bold tabular-nums text-[#D4AF37]">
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

        <ZenProgressBar active={loadingCats} className="mb-[0.375rem]" />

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

              {visibleCategories.length === 0 && (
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
  const heading = activeCategory.title;

  return (
    <div
      key={`cat-${activeCategory.id}`}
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
          onClick={() => void loadList(true)}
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
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">
              {section === 'itv' ? 'No channels here' : 'No movies here'}
            </p>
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
                isFav={
                  favItemKeys.has(`${item.mediaType}|${item.id}`) ||
                  Boolean(getOwningFavCategoryTitle(item))
                }
                focusKey={`item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleItemActivate(item, visibleItems)}
                onLongPress={() => handleItemLongPress(item)}
              />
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
            overscanRows={2}
            renderItem={(item, idx) => (
              <PosterCard
                item={item}
                mediaType={section}
                imgUrl={getProxiedImageUrl(item.logoUrl, portal, 'poster')}
                isFav={
                  favItemKeys.has(`${item.mediaType}|${item.id}`) ||
                  Boolean(getOwningFavCategoryTitle(item))
                }
                focusKey={`item:${item.id}:${item.seriesNumber || 0}`}
                isDefault={idx === 0}
                onOpen={() => handleItemActivate(item, visibleItems)}
                onLongPress={() => handleItemLongPress(item)}
              />
            )}
          />
        )}
      </div>
    </div>
  );
};
