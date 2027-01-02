import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import type {
  AppSettings,
  FavoriteCategory,
  M3uPlaylist,
  ResolvedBeinServer,
  StalkerCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerMediaType,
  StalkerPortal,
} from './types';
import { connectPortal, ensureWebOsProxyService, getProxiedImageUrl, resolveStream } from './lib/api';
import { getLockedCategoryIds, removeCategoryPin } from './lib/categoryLock';
import { copyTextSafe } from './lib/clipboard';
import {
  getDirectionFromEvent,
  handleGlobalOkKey,
  isBackEvent,
  moveSpatialFocus,
  recallFocus,
  rememberFocus,
  setSpatialFocus,
  waitAndFocus,
} from './lib/dpad';
import { containsArabic, resolveFavoriteColorPreset } from './lib/favoritePalette';
import { sortFavoriteCategories } from './lib/favoriteSort';
import { filterAndRank } from './lib/searchMatcher';
import { buildIosSquirclePath } from './lib/squircle';
import {
  clearBeinEpgCacheIfPast2am,
  clearTeamLogosAndMatchesIfPast2pm,
  deleteCachedList,
  deleteCachedStreamUrl,
  hydrateCachedLogos,
  hydrateCachedStreams,
  isCacheableUpstreamUrl,
  makeFavoriteCategoryCacheKey,
  makeStreamCacheKey,
  prefetchLogos,
  saveCachedStreamUrl,
} from './lib/persistentCache';
import { formatPortalOptionsSubtitle, isPlayPhpEndpoint } from './lib/stalkerCompat';
import {
  resolveFavoriteArtworkUrl,
  warmAllFavoriteCategories,
  warmFavoriteCategoryCache,
} from './lib/favoritesCache';
import {
  calcFocusPillDurationMs,
  calcSlidingPillDurationMs,
  easeOutInterpolator,
  NAV_PILL_TIMINGS,
  prefersReducedMotion,
  SPRING_APPLE_PILL,
  SPRING_SNAPPY,
} from './lib/zenMotion';
import {
  loadFavoriteCategories,
  loadFavorites,
  loadPlaylists,
  loadPortals,
  loadSettings,
  saveFavoriteCategories,
  saveFavorites,
  savePlaylists,
  savePortals,
  saveSettings,
  setSavedMatchServerKey,
} from './lib/storage';
import { useLongPress } from './hooks/useLongPress';
import { AddPlaylistModal } from './components/AddPlaylistModal';
import { AddPortalModal } from './components/AddPortalModal';
import { AddSourceTypeModal } from './components/AddSourceTypeModal';
import { CategoryPinModal, type CategoryPinMode } from './components/CategoryPinModal';
import {
  CategoryColorModal,
  ChangeImageModal,
  ChangeStreamUrlModal,
  FavCategoryOptionsModal,
  FavItemOptionsModal,
  RenameModal,
} from './components/FavoriteOptionsModal';
import { FavoritesCategoryView } from './components/FavoritesCategoryView';
import { MatchesIcon } from './components/MatchesIcon';
import { MatchesView } from './components/MatchesView';
import { MediaImage } from './components/MediaImage';
import { PlaylistBrowserView } from './components/PlaylistBrowserView';
import { PortalBrowserView } from './components/PortalBrowserView';
import { SettingsView } from './components/SettingsView';
import { SourceOptionsModal } from './components/SourceOptionsModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { VodPlayerModal } from './components/VodPlayerModal';
import {
  ZenAddIcon,
  ZenCloseIcon,
  ZenFavoritesIcon,
  ZenHomeIcon,
  ZenPlaylistsPngIcon,
  ZenSearchIcon,
  ZenSettingsIcon,
  ZenStalkerIcon,
  ZenStarFilledIcon,
} from './components/ZenIcons';

type NavTab = 'home' | 'favorites' | 'matches' | 'settings';
type PlaybackOrigin = 'favorites' | 'favorites-cat' | 'matches' | 'portal' | 'playlist';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  // 1:1 original ZenTV sidebar order
  { id: 'home', label: 'Home', icon: ZenHomeIcon },
  { id: 'favorites', label: 'Favorites', icon: ZenFavoritesIcon },
  { id: 'matches', label: 'Matches', icon: MatchesIcon },
  { id: 'settings', label: 'Settings', icon: ZenSettingsIcon },
];

// 1:1 item_nav.xml: 48dp (3rem) height + 6dp (0.375rem) marginBottom
const NAV_ITEM_HEIGHT_REM = 3;
const NAV_ITEM_GAP_REM = 0.375;

interface HomeSourceCardProps {
  id: string;
  name: string;
  kind: 'portal' | 'playlist';
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}

/** 1:1 item_stalker_portal_card.xml / item_playlist_card.xml */
const HomeSourceCard: React.FC<HomeSourceCardProps> = React.memo(({
  id,
  name,
  kind,
  isDefault,
  onOpen,
  onLongPress,
}) => {
  const handlers = useLongPress(onOpen, onLongPress);
  const focusKey = kind === 'playlist' ? `playlist:${id}` : `portal:${id}`;

  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-focus-scale="subtle"
      {...handlers}
      className="flex min-h-[4.75rem] w-full items-center rounded-[1.25rem] border border-[#2C2C2C] bg-[#1E1E1E] px-[1.125rem] py-[0.875rem] text-left"
    >
      <div className="zen-logo-vignette flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center p-[0.625rem] text-[#D4AF37]">
        {kind === 'playlist' ? (
          <ZenPlaylistsPngIcon className="h-[1.5rem] w-[1.5rem]" />
        ) : (
          <ZenStalkerIcon className="h-[1.5rem] w-[1.5rem]" />
        )}
      </div>
      <div className="ml-[0.875rem] min-w-0 flex-1">
        <div className="font-arabic line-clamp-2 text-[1rem] font-bold leading-snug text-[#F4F1EA]">
          {name}
        </div>
        {kind === 'playlist' && (
          <div className="mt-[0.125rem] text-[0.75rem] font-medium text-[#9E9B93]">M3U Playlist</div>
        )}
      </div>
    </button>
  );
});

interface FavItemCardProps {
  fav: StalkerFavorite;
  imgUrl: string | null;
  isDefault: boolean;
  onOpen: () => void;
  onOptions: () => void;
}

/** 1:1 item_favorite_channel_card.xml: clean 108dp squircle logo, centered 2-line name, gold star top-right */
const FavItemCard: React.FC<FavItemCardProps> = React.memo(({ fav, imgUrl, isDefault, onOpen, onOptions }) => {
  const handlers = useLongPress(onOpen, onOptions);
  const displayName = fav.customName || fav.item.name;

  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={`favitem:${fav.id}`}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant="gold"
      data-fav-item-card="true"
      {...handlers}
      className="relative flex min-h-[12rem] w-full flex-col items-center justify-center rounded-[1.25rem] border border-[#5C4A21] bg-[#1E1E1E] px-[0.75rem] py-[0.875rem] text-center"
    >
      <div
        data-logo-stage="true"
        className="flex h-[6.75rem] w-[6.75rem] shrink-0 items-center justify-center overflow-hidden rounded-[1.125rem] border border-[#2C2C2C] bg-[#141311] p-[0.5rem]"
      >
        <MediaImage
          src={imgUrl}
          alt={displayName}
          mediaType={fav.mediaType}
          fit="contain"
          cacheScope="channel"
        />
      </div>
      <div className="font-arabic mt-[0.625rem] line-clamp-2 min-h-[2.3rem] text-center text-[0.9375rem] font-bold leading-[1.18] text-[#F4F1EA]">
        {displayName}
      </div>
      <span
        aria-hidden="true"
        className="absolute right-[0.625rem] top-[0.625rem] flex h-[1.5rem] w-[1.5rem] items-center justify-center rounded-[0.4375rem] border border-[#D4AF37] bg-[#262215]"
      >
        <ZenStarFilledIcon className="h-[0.9375rem] w-[0.9375rem] text-[#D4AF37]" />
      </span>
    </button>
  );
});

interface FavCatCardProps {
  favCat: FavoriteCategory;
  isLocked?: boolean;
  isDefault: boolean;
  onOpen: () => void;
  onOptions: () => void;
}

/** 1:1 item_favorite_category_card.xml + IosSquircleDrawable (76dp minHeight, Space Grotesk 19.5sp) */
const FavCatCard: React.FC<FavCatCardProps> = React.memo(({ favCat, isLocked = false, isDefault, onOpen, onOptions }) => {
  const handlers = useLongPress(onOpen, onOptions);
  const preset = resolveFavoriteColorPreset(favCat.colorKey);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [geom, setGeom] = useState<{ w: number; h: number; dp: number } | null>(null);

  const measure = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return;
    const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 32;
    const dp = rootPx / 16;
    const w = Math.round(rect.width * 10) / 10;
    const h = Math.round(rect.height * 10) / 10;
    setGeom((prev) => (prev && prev.w === w && prev.h === h && prev.dp === dp ? prev : { w, h, dp }));
  }, []);

  useLayoutEffect(() => {
    measure();
    if (typeof window === 'undefined') return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && btnRef.current) {
      ro = new ResizeObserver(() => measure());
      ro.observe(btnRef.current);
    }
    window.addEventListener('resize', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, favCat.title]);

  const isArabic = containsArabic(favCat.title);

  const paths = useMemo(() => {
    if (!geom) return null;
    const { w, h, dp } = geom;
    const restStroke = 3.2 * dp;
    const focusStroke = 5.0 * dp;
    const radius = 20 * dp;
    const restInset = restStroke * 0.5;
    const focusInset = focusStroke * 0.5;
    return {
      restStroke,
      focusStroke,
      restD: buildIosSquirclePath(
        restInset,
        restInset,
        w - restInset,
        h - restInset,
        Math.max(0, radius - restInset)
      ),
      focusD: buildIosSquirclePath(
        focusInset,
        focusInset,
        w - focusInset,
        h - focusInset,
        Math.max(0, radius - focusInset)
      ),
    };
  }, [geom]);

  return (
    <button
      ref={btnRef}
      type="button"
      data-focusable="true"
      data-focus-key={`favcat:${favCat.id}`}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant="squircle"
      aria-label={favCat.title}
      {...handlers}
      className="zen-fav-cat-bar flex min-h-[4.75rem] w-full items-center justify-center rounded-[1.25rem] px-[1.125rem] py-[0.875rem] text-center"
    >
      {geom && paths ? (
        <svg
          aria-hidden="true"
          width={geom.w}
          height={geom.h}
          viewBox={`0 0 ${geom.w} ${geom.h}`}
          className="pointer-events-none absolute left-0 top-0 h-full w-full"
        >
          <path
            className="zen-fav-cat-svg-rest"
            d={paths.restD}
            fill={preset.cardFillColor}
            stroke={preset.cardStrokeColor}
            strokeWidth={paths.restStroke}
            strokeLinejoin="round"
          />
          <path
            className="zen-fav-cat-svg-focus"
            d={paths.focusD}
            fill={preset.cardFocusedFillColor}
            stroke={preset.cardFocusBorderColor}
            strokeWidth={paths.focusStroke}
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 h-full w-full rounded-[1.25rem] border-[0.2rem]"
          style={{
            backgroundColor: preset.cardFillColor,
            borderColor: preset.cardStrokeColor,
          }}
        />
      )}
      <span
        className={`zen-fav-cat-label relative z-10 line-clamp-2 max-w-full text-[1.21875rem] font-bold leading-[1.08] ${
          isArabic ? 'font-arabic' : ''
        }`}
        style={{ color: preset.titleTextColor }}
      >
        {favCat.title}
      </span>
      {isLocked && (
        <span
          aria-label="Locked"
          className="pointer-events-none absolute right-[1rem] top-1/2 z-10 flex h-[1.75rem] w-[1.75rem] -translate-y-1/2 items-center justify-center rounded-[0.4375rem] border border-[#D4AF37]/50 bg-[#181612]/90 text-[#D4AF37]"
        >
          <Lock className="h-[0.9375rem] w-[0.9375rem]" />
        </span>
      )}
    </button>
  );
});

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [portals, setPortals] = useState<StalkerPortal[]>(() => loadPortals());
  const [playlists, setPlaylists] = useState<M3uPlaylist[]>(() => loadPlaylists());
  const [favorites, setFavorites] = useState<StalkerFavorite[]>(() => loadFavorites());
  const [favoriteCategories, setFavoriteCategories] = useState<FavoriteCategory[]>(() =>
    loadFavoriteCategories()
  );

  // Honor user's configured Start screen on boot (default: home)
  const [activeTab, setActiveTab] = useState<NavTab>(() => loadSettings().starterTab || 'home');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const prevTabIdxRef = useRef<number>(
    Math.max(
      0,
      NAV_ITEMS.findIndex((n) => n.id === (loadSettings().starterTab || 'home'))
    )
  );
  const [tabSlideDir, setTabSlideDir] = useState<'down' | 'up'>('down');

  // 1:1 MainActivity.kt sidebar pill refs & animation state (zero re-renders per frame)
  const navBtnRefs = useRef<Record<NavTab, HTMLButtonElement | null>>({
    home: null,
    favorites: null,
    matches: null,
    settings: null,
  });
  const navIconRefs = useRef<Record<NavTab, HTMLSpanElement | null>>({
    home: null,
    favorites: null,
    matches: null,
    settings: null,
  });
  const slidingPillRef = useRef<HTMLDivElement | null>(null);
  const focusPillRef = useRef<HTMLDivElement | null>(null);
  const slidingPillStateRef = useRef<{
    y: number;
    h: number;
    visible: boolean;
    raf: number;
    tab: NavTab | null;
  }>({ y: 0, h: 0, visible: false, raf: 0, tab: null });
  const focusPillStateRef = useRef<{
    y: number;
    h: number;
    alpha: number;
    visible: boolean;
    raf: number;
    hideTimer: number;
    tab: NavTab | null;
  }>({ y: 0, h: 0, alpha: 0, visible: false, raf: 0, hideTimer: 0, tab: null });
  const iconNudgeStateRef = useRef<{ raf: number; tab: NavTab | null }>({
    raf: 0,
    tab: null,
  });
  const activeNavTabRef = useRef<NavTab | null>(loadSettings().starterTab || 'home');
  const focusedNavTabRef = useRef<NavTab | null>(null);

  useEffect(() => {
    const trimmed = searchQuery;
    if (!trimmed) {
      setDebouncedSearchQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(trimmed);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Active source browsing state
  const [activePortalId, setActivePortalId] = useState<string | null>(null);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<StalkerMediaType | null>(null);
  const [activeFavCategoryId, setActiveFavCategoryId] = useState<string | null>(null);

  // Source modals
  const [sourceTypeModalOpen, setSourceTypeModalOpen] = useState(false);
  const [portalModalOpen, setPortalModalOpen] = useState(false);
  const [editingPortal, setEditingPortal] = useState<StalkerPortal | null>(null);
  const [portalFocusField, setPortalFocusField] = useState<'url' | 'mac'>('url');
  const [playlistModalOpen, setPlaylistModalOpen] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<M3uPlaylist | null>(null);
  const [sourceOptionsTarget, setSourceOptionsTarget] = useState<
    | { kind: 'portal'; portal: StalkerPortal }
    | { kind: 'playlist'; playlist: M3uPlaylist }
    | null
  >(null);
  const [renameSourceTarget, setRenameSourceTarget] = useState<
    | { kind: 'portal'; portal: StalkerPortal }
    | { kind: 'playlist'; playlist: M3uPlaylist }
    | null
  >(null);

  // Favorite management dialogs (1:1 original ZenTV)
  const [favCatMenuTarget, setFavCatMenuTarget] = useState<FavoriteCategory | null>(null);
  const [favItemMenuTarget, setFavItemMenuTarget] = useState<StalkerFavorite | null>(null);
  const [renameFavCatTarget, setRenameFavCatTarget] = useState<FavoriteCategory | null>(null);
  const [colorFavCatTarget, setColorFavCatTarget] = useState<FavoriteCategory | null>(null);
  const [renameFavItemTarget, setRenameFavItemTarget] = useState<StalkerFavorite | null>(null);
  const [imageFavItemTarget, setImageFavItemTarget] = useState<StalkerFavorite | null>(null);
  const [changeUrlFavItemTarget, setChangeUrlFavItemTarget] = useState<StalkerFavorite | null>(null);
  const [lockedCatIds, setLockedCatIds] = useState<Set<string>>(() => getLockedCategoryIds());
  const [pinModalState, setPinModalState] = useState<{
    mode: CategoryPinMode;
    category: FavoriteCategory;
  } | null>(null);

  // Playback state
  const [playback, setPlayback] = useState<{
    portal: StalkerPortal;
    item: StalkerMediaItem;
    playlist: StalkerMediaItem[];
    origin: PlaybackOrigin;
    originFocusKey?: string;
    matchChannelNumber?: number;
    matchServers?: ResolvedBeinServer[];
    activeMatchServerKey?: string;
  } | null>(null);
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  // Toast notification (1:1 bg_zen_toast.xml)
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  const activePortal = portals.find((p) => p.id === activePortalId) || null;
  const activePlaylist = playlists.find((p) => p.id === activePlaylistId) || null;
  const activeFavCategory = favoriteCategories.find((c) => c.id === activeFavCategoryId) || null;
  const activeFavCatPortal = activeFavCategory
    ? portals.find((p) => p.id === activeFavCategory.portalId) || null
    : null;

  const anyAppModalOpen = Boolean(
    sourceTypeModalOpen ||
      portalModalOpen ||
      playlistModalOpen ||
      sourceOptionsTarget ||
      renameSourceTarget ||
      favCatMenuTarget ||
      favItemMenuTarget ||
      renameFavCatTarget ||
      colorFavCatTarget ||
      renameFavItemTarget ||
      imageFavItemTarget ||
      changeUrlFavItemTarget ||
      pinModalState ||
      settingsModalOpen ||
      matchModalOpen
  );

  const getNavPillMetrics = useCallback((tab: NavTab) => {
    const btn = navBtnRefs.current[tab];
    if (!btn || btn.offsetHeight <= 0) return null;
    const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize || '16') || 16;
    // 1:1 bg_nav_sliding_pill.xml / bg_nav_focus_pill.xml inset="1.5dp"
    const insetPx = rootPx * 0.09375;
    return {
      y: btn.offsetTop + insetPx,
      h: Math.max(0, btn.offsetHeight - insetPx * 2),
      pitch: btn.offsetHeight,
    };
  }, []);

  const updateSlidingPill = useCallback(
    (tab: NavTab | null, animate: boolean) => {
      const el = slidingPillRef.current;
      const st = slidingPillStateRef.current;
      if (!el) return;
      if (st.raf) {
        window.cancelAnimationFrame(st.raf);
        st.raf = 0;
      }
      if (!tab) {
        st.visible = false;
        st.tab = null;
        el.style.opacity = '0';
        return;
      }
      const metrics = getNavPillMetrics(tab);
      if (!metrics) return;
      const { y: targetY, h: targetH, pitch } = metrics;
      st.tab = tab;
      if (Math.abs(st.h - targetH) > 0.25) {
        st.h = targetH;
        el.style.height = `${targetH}px`;
      }
      const wasVisible = st.visible;
      const startY = st.y;
      const distPx = Math.abs(targetY - startY);
      const shouldAnimate =
        wasVisible && animate && !prefersReducedMotion() && distPx > 0.5;
      if (!shouldAnimate) {
        st.y = targetY;
        st.visible = true;
        el.style.transform = `translate3d(0, ${targetY}px, 0)`;
        el.style.opacity = '1';
        return;
      }
      st.visible = true;
      el.style.opacity = '1';
      const durMs = calcSlidingPillDurationMs(distPx, pitch);
      const startTime = performance.now();
      const step = (now: number) => {
        const rawT = Math.min(1, Math.max(0, (now - startTime) / durMs));
        if (rawT >= 1) {
          st.raf = 0;
          st.y = targetY;
          el.style.transform = `translate3d(0, ${targetY}px, 0)`;
          return;
        }
        const p = SPRING_APPLE_PILL.getInterpolation(rawT);
        const curY = startY + (targetY - startY) * p;
        st.y = curY;
        el.style.transform = `translate3d(0, ${curY}px, 0)`;
        st.raf = window.requestAnimationFrame(step);
      };
      st.raf = window.requestAnimationFrame(step);
    },
    [getNavPillMetrics]
  );

  const updateFocusPill = useCallback(
    (tab: NavTab | null, animate: boolean) => {
      const el = focusPillRef.current;
      const st = focusPillStateRef.current;
      if (!el) return;
      if (st.hideTimer) {
        window.clearTimeout(st.hideTimer);
        st.hideTimer = 0;
      }
      if (st.raf) {
        window.cancelAnimationFrame(st.raf);
        st.raf = 0;
      }
      // Strict invariant: gray focus pill NEVER appears on top of or under the active gold tab
      const effectiveTab = tab && tab !== activeNavTabRef.current ? tab : null;
      if (!effectiveTab) {
        if (!st.visible) return;
        st.tab = null;
        if (!animate || prefersReducedMotion()) {
          st.visible = false;
          st.alpha = 0;
          el.style.opacity = '0';
          return;
        }
        const startAlpha = st.alpha;
        const startTime = performance.now();
        const durMs = 100;
        const fadeOut = (now: number) => {
          const rawT = Math.min(1, Math.max(0, (now - startTime) / durMs));
          if (rawT >= 1) {
            st.raf = 0;
            st.visible = false;
            st.alpha = 0;
            el.style.opacity = '0';
            return;
          }
          const p = easeOutInterpolator(rawT);
          const a = startAlpha * (1 - p);
          st.alpha = a;
          el.style.opacity = `${a}`;
          st.raf = window.requestAnimationFrame(fadeOut);
        };
        st.raf = window.requestAnimationFrame(fadeOut);
        return;
      }

      const metrics = getNavPillMetrics(effectiveTab);
      if (!metrics) return;
      const { y: targetY, h: targetH, pitch } = metrics;
      st.tab = effectiveTab;
      if (Math.abs(st.h - targetH) > 0.25) {
        st.h = targetH;
        el.style.height = `${targetH}px`;
      }
      const wasVisible = st.visible;
      if (!wasVisible) {
        // Snap immediately to targetY — never slide out from behind the yellow active pill
        st.y = targetY;
        st.visible = true;
        el.style.transform = `translate3d(0, ${targetY}px, 0)`;
        if (!animate || prefersReducedMotion()) {
          st.alpha = 1;
          el.style.opacity = '1';
          return;
        }
        st.alpha = 0;
        el.style.opacity = '0';
        const startTime = performance.now();
        const durMs = 120;
        const fadeIn = (now: number) => {
          const rawT = Math.min(1, Math.max(0, (now - startTime) / durMs));
          if (rawT >= 1) {
            st.raf = 0;
            st.alpha = 1;
            el.style.opacity = '1';
            return;
          }
          const p = easeOutInterpolator(rawT);
          const a = Math.min(1, Math.max(0, p));
          st.alpha = a;
          el.style.opacity = `${a}`;
          st.raf = window.requestAnimationFrame(fadeIn);
        };
        st.raf = window.requestAnimationFrame(fadeIn);
        return;
      }

      const startY = st.y;
      const startAlpha = st.alpha;
      const distPx = Math.abs(targetY - startY);
      if (!animate || prefersReducedMotion() || (distPx <= 0.5 && startAlpha >= 0.99)) {
        st.y = targetY;
        st.alpha = 1;
        el.style.transform = `translate3d(0, ${targetY}px, 0)`;
        el.style.opacity = '1';
        return;
      }
      const durMs = calcFocusPillDurationMs(distPx, pitch);
      const startTime = performance.now();
      const glide = (now: number) => {
        const rawT = Math.min(1, Math.max(0, (now - startTime) / durMs));
        if (rawT >= 1) {
          st.raf = 0;
          st.y = targetY;
          st.alpha = 1;
          el.style.transform = `translate3d(0, ${targetY}px, 0)`;
          el.style.opacity = '1';
          return;
        }
        const p = SPRING_APPLE_PILL.getInterpolation(rawT);
        const curY = startY + (targetY - startY) * p;
        st.y = curY;
        el.style.transform = `translate3d(0, ${curY}px, 0)`;
        if (startAlpha < 0.99) {
          const a = Math.min(1, Math.max(0, startAlpha + (1 - startAlpha) * p));
          st.alpha = a;
          el.style.opacity = `${a}`;
        }
        st.raf = window.requestAnimationFrame(glide);
      };
      st.raf = window.requestAnimationFrame(glide);
    },
    [getNavPillMetrics]
  );

  const triggerNavIconNudge = useCallback((tab: NavTab) => {
    const nudge = iconNudgeStateRef.current;
    if (nudge.raf) {
      window.cancelAnimationFrame(nudge.raf);
      nudge.raf = 0;
    }
    if (nudge.tab && navIconRefs.current[nudge.tab]) {
      navIconRefs.current[nudge.tab]!.style.transform = '';
    }
    nudge.tab = tab;
    const iconEl = navIconRefs.current[tab];
    if (!iconEl || prefersReducedMotion()) return;
    const startScale = NAV_PILL_TIMINGS.ICON_NUDGE_START_SCALE;
    const durMs = NAV_PILL_TIMINGS.ICON_NUDGE_MS;
    const startTime = performance.now();
    iconEl.style.transform = `scale3d(${startScale}, ${startScale}, 1)`;
    const tick = (now: number) => {
      const rawT = Math.min(1, Math.max(0, (now - startTime) / durMs));
      if (rawT >= 1) {
        nudge.raf = 0;
        iconEl.style.transform = '';
        return;
      }
      const p = SPRING_SNAPPY.getInterpolation(rawT);
      const s = startScale + (1 - startScale) * p;
      iconEl.style.transform = `scale3d(${s}, ${s}, 1)`;
      nudge.raf = window.requestAnimationFrame(tick);
    };
    nudge.raf = window.requestAnimationFrame(tick);
  }, []);

  // Sync gold active pill position whenever activeTab or portal view changes
  const pillActiveTab: NavTab | null = !activePortal && !activePlaylist ? activeTab : null;
  useLayoutEffect(() => {
    activeNavTabRef.current = pillActiveTab;
    updateSlidingPill(pillActiveTab, true);
    if (focusedNavTabRef.current && focusedNavTabRef.current === pillActiveTab) {
      updateFocusPill(null, false);
    }
  }, [pillActiveTab, updateSlidingPill, updateFocusPill]);

  // Keep pill geometry exact across viewport / 1080p <-> 4K font-size resizes
  useEffect(() => {
    const onResize = () => {
      if (activeNavTabRef.current) {
        updateSlidingPill(activeNavTabRef.current, false);
      }
      if (focusedNavTabRef.current && focusedNavTabRef.current !== activeNavTabRef.current) {
        updateFocusPill(focusedNavTabRef.current, false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [updateSlidingPill, updateFocusPill]);

  // Clean up any running nav pill animations on unmount
  useEffect(() => {
    return () => {
      const sl = slidingPillStateRef.current;
      const fc = focusPillStateRef.current;
      const nd = iconNudgeStateRef.current;
      if (sl.raf) window.cancelAnimationFrame(sl.raf);
      if (fc.raf) window.cancelAnimationFrame(fc.raf);
      if (fc.hideTimer) window.clearTimeout(fc.hideTimer);
      if (nd.raf) window.cancelAnimationFrame(nd.raf);
    };
  }, []);

  useEffect(() => {
    // 1:1 MainActivity.kt boot behavior: land focus on active sidebar tab (user presses Right to enter)
    const initialTab = loadSettings().starterTab || 'home';
    waitAndFocus({
      focusKey: `nav:${initialTab}`,
      selector: '[data-nav-active="true"]',
      timeoutMs: 800,
    });
    // Hydrate persistent caches & enforce daily 2:00 AM (beIN EPG) and 2:00 PM (matches/logos) cleanup on app enter
    void (async () => {
      const now = Date.now();
      await Promise.all([
        clearTeamLogosAndMatchesIfPast2pm(now),
        clearBeinEpgCacheIfPast2am(now),
      ]);
      await Promise.all([
        hydrateCachedLogos('channel'),
        hydrateCachedLogos('team'),
        hydrateCachedStreams(),
      ]);
    })();
    // Delay local proxy service handshake slightly so first frame paints & input stays instant on cold TV boot
    const bootTimer = window.setTimeout(() => {
      void ensureWebOsProxyService();
    }, 120);
    return () => window.clearTimeout(bootTimer);
  }, []);

  // Persistently pre-cache artwork & direct stream URLs for ALL saved favorite channels & movies after IDB hydration
  useEffect(() => {
    if (favorites.length === 0) return;
    let cancelled = false;
    void hydrateCachedLogos('channel').then(() => {
      if (cancelled) return;
      const urls: string[] = [];
      for (let i = 0; i < favorites.length; i++) {
        const f = favorites[i];
        const isM3u = f.sourceKind === 'm3u' || Boolean(f.item.isDirectStream);
        const raw = f.customLogoUrl !== undefined ? f.customLogoUrl : f.item.logoUrl;
        const portal = isM3u ? undefined : portals.find((p) => p.id === f.portalId);
        const resolved = resolveFavoriteArtworkUrl(raw, portal, isM3u, f.mediaType);
        if (resolved) urls.push(resolved);
        if (isCacheableUpstreamUrl(f.item.cmd)) {
          const cleanCmd = f.item.cmd.trim();
          const isHls = /\.m3u8?(\?|$)/i.test(cleanCmd);
          const isFile = /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(cleanCmd);
          saveCachedStreamUrl({
            key: makeStreamCacheKey(f.portalId, f.mediaType, f.item.movieId || f.item.id, f.item.seriesNumber),
            upstreamUrl: cleanCmd,
            streamKind: isHls ? 'hls' : isFile ? 'file' : 'mpegts',
            cmd: cleanCmd,
          });
        }
      }
      if (urls.length > 0) {
        prefetchLogos(urls, 'channel');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [favorites, portals]);

  // Gently warm all saved favorite category lists & channel logos so Favorites opens instantly offline/online
  useEffect(() => {
    if (favoriteCategories.length === 0 || portals.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void warmAllFavoriteCategories(favoriteCategories, portals, () => cancelled, (updated) => {
        setPortals((prev) => {
          const next = prev.map((p) => (p.id === updated.id ? updated : p));
          savePortals(next);
          return next;
        });
      });
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [favoriteCategories, portals]);

  const handleSettingsChange = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const handleSavePortal = useCallback((saved: StalkerPortal) => {
    setPortals((prev) => {
      const idx = prev.findIndex((p) => p.id === saved.id);
      const next = idx >= 0 ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
      savePortals(next);
      return next;
    });
  }, []);

  // Silently fetch missing expirationDate when opening a portal's options menu (1:1 Android SourceMenuDialogs)
  const expRefreshIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sourceOptionsTarget || sourceOptionsTarget.kind !== 'portal') {
      expRefreshIdRef.current = null;
      return;
    }
    const targetPortal = sourceOptionsTarget.portal;
    if (targetPortal.expirationDate || expRefreshIdRef.current === targetPortal.id) return;
    expRefreshIdRef.current = targetPortal.id;
    let cancelled = false;
    void connectPortal(targetPortal)
      .then((res) => {
        if (cancelled || !res.portal.expirationDate) return;
        const merged: StalkerPortal = {
          ...targetPortal,
          endpointUrl: res.portal.endpointUrl || targetPortal.endpointUrl,
          lastToken: res.portal.lastToken || targetPortal.lastToken,
          expirationDate: res.portal.expirationDate,
        };
        handleSavePortal(merged);
        setSourceOptionsTarget((prev) =>
          prev && prev.kind === 'portal' && prev.portal.id === merged.id
            ? { kind: 'portal', portal: merged }
            : prev
        );
      })
      .catch(() => {
        // Keep options menu showing host • MAC cleanly if portal is offline
      });
    return () => {
      cancelled = true;
    };
  }, [sourceOptionsTarget, handleSavePortal]);

  const handleSavePlaylist = useCallback((saved: M3uPlaylist) => {
    setPlaylists((prev) => {
      const idx = prev.findIndex((p) => p.id === saved.id);
      const next = idx >= 0 ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
      savePlaylists(next);
      return next;
    });
  }, []);

  const handleUpdatePlaylistCount = useCallback((playlistId: string, count: number) => {
    setPlaylists((prev) => {
      const next = prev.map((p) => (p.id === playlistId ? { ...p, channelCount: count } : p));
      savePlaylists(next);
      return next;
    });
  }, []);

  const handleDeletePortal = useCallback(
    (portalId: string) => {
      setPortals((prev) => {
        const next = prev.filter((p) => p.id !== portalId);
        savePortals(next);
        return next;
      });
      setFavorites((prev) => {
        const next = prev.filter((f) => f.portalId !== portalId);
        saveFavorites(next);
        return next;
      });
      setFavoriteCategories((prev) => {
        const removed = prev.filter((c) => c.portalId === portalId);
        for (let i = 0; i < removed.length; i++) {
          removeCategoryPin(removed[i].id);
        }
        if (removed.length > 0) setLockedCatIds(getLockedCategoryIds());
        const next = prev.filter((c) => c.portalId !== portalId);
        saveFavoriteCategories(next);
        return next;
      });
      if (activePortalId === portalId) {
        setActivePortalId(null);
        setActiveSection(null);
      }
      if (activeFavCategory?.portalId === portalId) {
        setActiveFavCategoryId(null);
      }
      showToast('Portal removed');
    },
    [activePortalId, activeFavCategory, showToast]
  );

  const handleDeletePlaylist = useCallback(
    (playlistId: string) => {
      setPlaylists((prev) => {
        const next = prev.filter((p) => p.id !== playlistId);
        savePlaylists(next);
        return next;
      });
      setFavorites((prev) => {
        const next = prev.filter((f) => f.portalId !== playlistId);
        saveFavorites(next);
        return next;
      });
      if (activePlaylistId === playlistId) {
        setActivePlaylistId(null);
      }
      showToast('Playlist removed');
    },
    [activePlaylistId, showToast]
  );

  const handleToggleFavorite = useCallback(
    (portal: StalkerPortal, item: StalkerMediaItem, sourceKind: 'stalker' | 'm3u' = 'stalker') => {
      setFavorites((prev) => {
        const exists = prev.some(
          (f) =>
            f.portalId === portal.id && f.item.id === item.id && f.item.mediaType === item.mediaType
        );
        const next = exists
          ? prev.filter(
              (f) =>
                !(
                  f.portalId === portal.id &&
                  f.item.id === item.id &&
                  f.item.mediaType === item.mediaType
                )
            )
          : [
              {
                id: `${portal.id}_${item.mediaType}_${item.id}`,
                portalId: portal.id,
                portalName: portal.name,
                mediaType: item.mediaType,
                item,
                createdAt: Date.now(),
                sourceKind,
              },
              ...prev,
            ];
        saveFavorites(next);
        showToast(exists ? `Removed ${item.name}` : `Added ${item.name} to Favorites`);
        return next;
      });
    },
    [showToast]
  );

  const handleToggleFavoriteCategory = useCallback(
    (portal: StalkerPortal, category: StalkerCategory) => {
      if (category.isAllCategory) return;
      const favCatId = `${portal.id}_${category.mediaType}_${category.id}`;
      const exists = favoriteCategories.some(
        (c) =>
          c.portalId === portal.id &&
          c.mediaType === category.mediaType &&
          c.categoryId === category.id
      );
      const created: FavoriteCategory = {
        id: favCatId,
        portalId: portal.id,
        portalName: portal.name,
        mediaType: category.mediaType,
        categoryId: category.id,
        title: category.title,
        createdAt: Date.now(),
      };
      setFavoriteCategories((prev) => {
        const alreadyInPrev = prev.some(
          (c) =>
            c.portalId === portal.id &&
            c.mediaType === category.mediaType &&
            c.categoryId === category.id
        );
        const next = alreadyInPrev
          ? prev.filter(
              (c) =>
                !(
                  c.portalId === portal.id &&
                  c.mediaType === category.mediaType &&
                  c.categoryId === category.id
                )
            )
          : [created, ...prev];
        saveFavoriteCategories(next);
        return next;
      });
      if (exists && activeFavCategoryId === favCatId) {
        setActiveFavCategoryId(null);
      }
      showToast(
        exists ? `Removed ${category.title}` : `Saved ${category.title} to Favorites`
      );
      if (exists) {
        deleteCachedList(makeFavoriteCategoryCacheKey(favCatId));
        removeCategoryPin(favCatId);
        setLockedCatIds(getLockedCategoryIds());
      } else {
        void warmFavoriteCategoryCache(created, portal, handleSavePortal);
      }
    },
    [favoriteCategories, activeFavCategoryId, handleSavePortal, showToast]
  );

  const updateFavoriteCategory = useCallback(
    (id: string, patch: Partial<FavoriteCategory>) => {
      setFavoriteCategories((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
        saveFavoriteCategories(next);
        return next;
      });
    },
    []
  );

  const updateFavoriteItem = useCallback((id: string, patch: Partial<StalkerFavorite>) => {
    setFavorites((prev) => {
      const next = prev.map((f) => (f.id === id ? { ...f, ...patch } : f));
      saveFavorites(next);
      return next;
    });
  }, []);

  const handleCopyFavoriteLink = useCallback(
    async (fav: StalkerFavorite) => {
      try {
        let linkToCopy = fav.item.cmd;
        if (!fav.item.isDirectStream) {
          const portal = portals.find((p) => p.id === fav.portalId);
          if (portal) {
            const resolved = await resolveStream(
              {
                portal,
                mediaType: fav.mediaType,
                cmd: fav.item.cmd,
                seriesNumber: fav.item.seriesNumber,
                streamId: fav.item.streamId,
              },
              { hlsModeEnabled: false, stalkerhekEnabled: false }
            );
            linkToCopy = resolved.upstreamUrl || resolved.playUrl;
          }
        }
        const ok = await copyTextSafe(linkToCopy);
        showToast(ok ? 'Channel link copied' : 'Could not copy link');
      } catch {
        const ok = await copyTextSafe(fav.item.cmd);
        showToast(ok ? 'Channel cmd copied' : 'Could not copy link');
      }
    },
    [portals, showToast]
  );

  const handleClosePlayer = useCallback(() => {
    const closing = playback;
    setPlayback(null);
    if (!closing) return;

    if (closing.origin === 'favorites') {
      setActivePortalId(null);
      setActivePlaylistId(null);
      setActiveSection(null);
      setActiveFavCategoryId(null);
      setActiveTab('favorites');
      const switchedFavKey = `favitem:${closing.portal.id}_${closing.item.mediaType}_${closing.item.id}`;
      waitAndFocus({
        focusKey: switchedFavKey,
        selector: `[data-focus-key="${closing.originFocusKey || ''}"], main [data-focus-default="true"]`,
      });
      return;
    }

    if (closing.origin === 'favorites-cat') {
      activeNavTabRef.current = 'favorites';
      setActivePortalId(null);
      setActivePlaylistId(null);
      setActiveSection(null);
      setActiveTab('favorites');
      const switchedCatItemKey = `favcat-item:${closing.item.id}:${closing.item.seriesNumber || 0}`;
      waitAndFocus({
        focusKey: switchedCatItemKey,
        selector: `[data-focus-key="${closing.originFocusKey || ''}"], main [data-focus-default="true"]`,
      });
      return;
    }

    if (closing.origin === 'matches') {
      setActivePortalId(null);
      setActivePlaylistId(null);
      setActiveSection(null);
      setActiveFavCategoryId(null);
      setActiveTab('matches');
      waitAndFocus({
        focusKey: closing.originFocusKey || recallFocus('matches'),
        selector: 'main [data-focus-default="true"]',
      });
      return;
    }

    if (closing.origin === 'playlist') {
      waitAndFocus({
        focusKey: `m3uitem:${closing.item.id}`,
        selector: `[data-focus-key="${closing.originFocusKey || ''}"], main [data-focus-default="true"]`,
      });
      return;
    }

    const exactKey = `item:${closing.item.id}:${closing.item.seriesNumber || 0}`;
    waitAndFocus({
      focusKey: exactKey,
      selector: `[data-focus-key="${closing.originFocusKey || ''}"], main [data-focus-default="true"]`,
    });
  }, [playback]);

  // Global LG webOS TV D-pad, OK, & Back button controller
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (playback || matchModalOpen) return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      // Guarantee OK/Enter activates inputs (opens webOS keyboard) and every button inside app & modals
      if (handleGlobalOkKey(e)) {
        return;
      }

      if (isBackEvent(e)) {
        if (anyAppModalOpen) return;
        e.preventDefault();
        // If typing in a text input, Back dismisses the on-screen keyboard first while keeping focus on it
        if (isTextInput && target) {
          try {
            target.blur();
          } catch {
            // Ignore blur errors
          }
          target.setAttribute('data-focused', 'true');
          return;
        }
        if (activePortal || activePlaylist) {
          const stepEvt = new CustomEvent('zentv:step-back', { cancelable: true });
          window.dispatchEvent(stepEvt);
          if (stepEvt.defaultPrevented) return;
          const prevKey =
            recallFocus('home') ||
            (activePortal ? `portal:${activePortal.id}` : `playlist:${activePlaylist?.id}`);
          setActivePortalId(null);
          setActivePlaylistId(null);
          setActiveSection(null);
          waitAndFocus({ focusKey: prevKey, selector: 'main [data-focus-default="true"]' });
          return;
        }
        if (activeTab === 'favorites' && activeFavCategoryId) {
          if (activeFavCategory && activeFavCatPortal) {
            const favCatEvt = new CustomEvent('zentv:favcat-back', { cancelable: true });
            window.dispatchEvent(favCatEvt);
            if (favCatEvt.defaultPrevented) return;
          }
          const prevFavCat = `favcat:${activeFavCategoryId}`;
          activeNavTabRef.current = 'favorites';
          setActivePortalId(null);
          setActivePlaylistId(null);
          setActiveSection(null);
          setActiveFavCategoryId(null);
          setActiveTab('favorites');
          waitAndFocus({ focusKey: prevFavCat, selector: 'main [data-focus-default="true"]' });
          return;
        }
        if (activeTab !== 'home') {
          setActiveFavCategoryId(null);
          setActiveTab('home');
          waitAndFocus({ focusKey: 'nav:home', selector: '[data-focus-key="nav:home"]' });
        }
        return;
      }

      const dir = getDirectionFromEvent(e);
      if (dir) {
        if (isTextInput && (dir === 'left' || dir === 'right')) {
          return;
        }
        e.preventDefault();
        moveSpatialFocus(dir);
      }
    };

    let lastPointerX = -1;
    let lastPointerY = -1;
    let lastPointerMovedAt = 0;
    let lastWheelAt = 0;

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      if (lastPointerX < 0 || dx * dx + dy * dy >= 20) {
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        lastPointerMovedAt = Date.now();
      }
    };

    const onWheel = () => {
      lastWheelAt = Date.now();
    };

    const onPointerOver = (e: PointerEvent) => {
      const now = Date.now();
      // Ignore gyro micro-tremors & wheel-scrolling pass-overs so D-pad and scroll stay glitch-free
      if (now - lastWheelAt < 200) return;
      if (e.pointerType === 'mouse' && now - lastPointerMovedAt > 700) return;

      // Never blur an active keyboard input just because cursor drifted over a nearby element
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        return;
      }

      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-focusable="true"]');
      if (el) {
        setSpatialFocus(el, false);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-focusable="true"]');
      if (el) {
        setSpatialFocus(el, false);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-focusable="true"]');
      if (el && el.getAttribute('data-focused') !== 'true') {
        setSpatialFocus(el, false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('pointerover', onPointerOver);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerover', onPointerOver);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn);
    };
  }, [playback, anyAppModalOpen, activePortal, activePlaylist, activeTab, activeFavCategoryId, activeFavCategory, activeFavCatPortal]);

  // Rank sources and favorites with ZenTV SearchMatcher (debounced for zero frame drops)
  const filteredPortals = useMemo(
    () => filterAndRank(portals, debouncedSearchQuery, (p) => `${p.name} ${p.portalUrl} ${p.macAddress}`),
    [portals, debouncedSearchQuery]
  );

  const filteredPlaylists = useMemo(
    () => filterAndRank(playlists, debouncedSearchQuery, (p) => `${p.name} ${p.url}`),
    [playlists, debouncedSearchQuery]
  );

  const filteredFavorites = useMemo(
    () =>
      filterAndRank(
        favorites,
        debouncedSearchQuery,
        (f) => `${f.customName || f.item.name} ${f.portalName}`
      ),
    [favorites, debouncedSearchQuery]
  );

  const filteredFavCats = useMemo(() => {
    const trimmed = debouncedSearchQuery.trim();
    if (!trimmed) {
      return sortFavoriteCategories(favoriteCategories);
    }
    return filterAndRank(favoriteCategories, trimmed, (c) => `${c.title} ${c.portalName}`);
  }, [favoriteCategories, debouncedSearchQuery]);

  const tabAnimClass = tabSlideDir === 'up' ? 'zen-tab-enter-up' : 'zen-tab-enter-down';

  const makeVirtualPlaylistPortal = (pl: M3uPlaylist): StalkerPortal => ({
    id: pl.id,
    name: pl.name,
    portalUrl: pl.url,
    endpointUrl: null,
    macAddress: '00:1A:79:00:00:00',
    serialNumber: '',
    deviceId: '',
    lastToken: null,
    createdAt: pl.createdAt,
  });

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#131210] text-[#F4F1EA]">
      {/* Authentic 1:1 ZenTV Obsidian Gold Left Navigation Rail (222dp = 13.875rem) */}
      <aside className="zen-nav-rail flex w-[13.875rem] shrink-0 flex-col px-[0.75rem] pb-[1rem]">
        <div className="flex-1" />

        <div className="flex items-center justify-center">
          <img
            src="./brand/zentv-logo.png"
            alt="ZenTV"
            className="h-[5.625rem] w-[10rem] select-none object-contain"
            draggable={false}
          />
        </div>

        <div className="flex-1" />

        {/* Search Rail Input (42dp = 2.625rem tall, 22dp = 1.375rem bottom margin) */}
        <div className="relative mb-[1.375rem]">
          <ZenSearchIcon className="pointer-events-none absolute left-[0.875rem] top-1/2 h-[1.25rem] w-[1.25rem] -translate-y-1/2 text-[#D4AF37]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search…"
            data-focusable="true"
            data-sidebar-search="true"
            className="h-[2.625rem] w-full rounded-[0.625rem] border border-[#2C2C2C] bg-[#131210] pl-[2.625rem] pr-[2.25rem] text-[0.84375rem] font-medium text-[#F4F1EA] placeholder-[#7A7872]"
          />
          {searchQuery && (
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-[0.375rem] top-1/2 flex h-[1.875rem] w-[1.875rem] -translate-y-1/2 items-center justify-center rounded-[0.4375rem] text-[#9E9B93] hover:text-[#F4F1EA]"
            >
              <ZenCloseIcon className="h-[1rem] w-[1rem]" />
            </button>
          )}
        </div>

        {/* 1:1 MainActivity.kt Dual Gliding Pill Navigation (v_nav_focus_pill behind v_nav_sliding_pill) */}
        <nav className="relative flex flex-col">
          <div
            ref={focusPillRef}
            aria-hidden="true"
            className="zen-nav-focus-pill pointer-events-none absolute left-[0.09375rem] right-[0.09375rem] top-0"
            style={{ opacity: 0 }}
          />

          <div
            ref={slidingPillRef}
            aria-hidden="true"
            className="zen-nav-pill pointer-events-none absolute left-[0.09375rem] right-[0.09375rem] top-0"
            style={{ opacity: 0 }}
          />

          {NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const active = activeTab === item.id && !activePortal && !activePlaylist;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  navBtnRefs.current[item.id] = el;
                }}
                type="button"
                data-focusable="true"
                data-nav-item="true"
                data-nav-active={active ? 'true' : undefined}
                data-focus-key={`nav:${item.id}`}
                onFocus={() => {
                  focusedNavTabRef.current = item.id;
                  const fc = focusPillStateRef.current;
                  if (fc.hideTimer) {
                    window.clearTimeout(fc.hideTimer);
                    fc.hideTimer = 0;
                  }
                  updateFocusPill(item.id, true);
                }}
                onBlur={() => {
                  const fc = focusPillStateRef.current;
                  if (fc.hideTimer) window.clearTimeout(fc.hideTimer);
                  fc.hideTimer = window.setTimeout(() => {
                    fc.hideTimer = 0;
                    const activeEl = document.activeElement as HTMLElement | null;
                    const stillOnNav = Boolean(
                      activeEl && activeEl.getAttribute('data-nav-item') === 'true'
                    );
                    if (!stillOnNav) {
                      focusedNavTabRef.current = null;
                      updateFocusPill(null, true);
                    }
                  }, 0);
                }}
                onClick={() => {
                  const nextIdx = NAV_ITEMS.findIndex((n) => n.id === item.id);
                  if (nextIdx >= 0 && prevTabIdxRef.current !== nextIdx) {
                    setTabSlideDir(nextIdx > prevTabIdxRef.current ? 'down' : 'up');
                    prevTabIdxRef.current = nextIdx;
                  }
                  const tabChanged = activeTab !== item.id || Boolean(activePortal) || Boolean(activePlaylist);
                  // Immediately clear the gray focus pill before sliding the gold pill so only one bar moves
                  activeNavTabRef.current = item.id;
                  updateFocusPill(null, false);
                  setActiveTab(item.id);
                  setActivePortalId(null);
                  setActivePlaylistId(null);
                  setActiveSection(null);
                  setActiveFavCategoryId(null);
                  if (tabChanged) {
                    triggerNavIconNudge(item.id);
                  }
                  // Stay on the sidebar tab so user presses Right to enter content.
                }}
                style={{
                  height: `${NAV_ITEM_HEIGHT_REM}rem`,
                  marginTop: idx === 0 ? 0 : `${NAV_ITEM_GAP_REM}rem`,
                }}
                className="relative z-10 flex w-full items-center whitespace-nowrap rounded-[0.6875rem] border border-transparent px-[0.875rem] text-left text-[0.84375rem] font-bold text-[#F4F1EA]"
              >
                <span
                  ref={(el) => {
                    navIconRefs.current[item.id] = el;
                  }}
                  className="flex shrink-0"
                >
                  <Icon
                    className={`h-[1.5625rem] w-[1.5625rem] transition-colors duration-150 ${
                      active ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'
                    }`}
                  />
                </span>
                <span className="ml-[0.75rem]">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex-[2]" />
      </aside>

      {/* Main Content Canvas (#131210) */}
      <main className="zen-scroll relative h-full flex-1 overflow-x-hidden bg-[#131210]">
        {activePortal ? (
          <PortalBrowserView
            portal={activePortal}
            section={activeSection}
            searchQuery={debouncedSearchQuery}
            favorites={favorites}
            favoriteCategories={favoriteCategories}
            onSelectSection={setActiveSection}
            onClearInitialCategory={() => {}}
            onUpdatePortal={handleSavePortal}
            onPlayItem={(item, playlist) =>
              setPlayback({
                portal: activePortal,
                item,
                playlist,
                origin: 'portal',
                originFocusKey: `item:${item.id}:${item.seriesNumber || 0}`,
              })
            }
            onToggleFavorite={(p, item) => handleToggleFavorite(p, item, 'stalker')}
            onToggleFavoriteCategory={handleToggleFavoriteCategory}
            onNotify={showToast}
            onBackToHome={() => {
              const prevPortal = recallFocus('home') || `portal:${activePortal.id}`;
              setActivePortalId(null);
              setActiveSection(null);
              waitAndFocus({ focusKey: prevPortal, selector: 'main [data-focus-default="true"]' });
            }}
          />
        ) : activePlaylist ? (
          <PlaylistBrowserView
            playlist={activePlaylist}
            searchQuery={debouncedSearchQuery}
            favorites={favorites}
            onUpdatePlaylistCount={handleUpdatePlaylistCount}
            onPlayItem={(item, listContext) =>
              setPlayback({
                portal: makeVirtualPlaylistPortal(activePlaylist),
                item,
                playlist: listContext,
                origin: 'playlist',
                originFocusKey: `m3uitem:${item.id}`,
              })
            }
            onToggleFavorite={(item) =>
              handleToggleFavorite(makeVirtualPlaylistPortal(activePlaylist), item, 'm3u')
            }
            onBackToHome={() => {
              const prevKey = recallFocus('home') || `playlist:${activePlaylist.id}`;
              setActivePlaylistId(null);
              waitAndFocus({ focusKey: prevKey, selector: 'main [data-focus-default="true"]' });
            }}
          />
        ) : activeTab === 'matches' ? (
          <div key="tab-matches" className={`${tabAnimClass} h-full`}>
            <MatchesView
              settings={settings}
              portals={portals}
              favoriteCategories={favoriteCategories}
              onPlayStalkerChannel={(portal, item, playlist, matchContext) => {
                setActivePortalId(null);
                setActivePlaylistId(null);
                setActiveSection(null);
                setActiveFavCategoryId(null);
                setPlayback({
                  portal,
                  item,
                  playlist,
                  origin: 'matches',
                  originFocusKey: recallFocus('matches') || undefined,
                  matchChannelNumber: matchContext?.channelNumber,
                  matchServers: matchContext?.servers,
                  activeMatchServerKey: matchContext?.activeServerKey,
                });
              }}
              onNotify={showToast}
              onModalActiveChange={setMatchModalOpen}
            />
          </div>
        ) : activeTab === 'settings' ? (
          <div key="tab-settings" className={`${tabAnimClass} h-full`}>
            <SettingsView
              settings={settings}
              favoriteCategories={favoriteCategories}
              onChange={handleSettingsChange}
              onModalActiveChange={setSettingsModalOpen}
            />
          </div>
        ) : activeTab === 'favorites' && activeFavCategory && activeFavCatPortal ? (
          <FavoritesCategoryView
            key={activeFavCategory.id}
            favCategory={activeFavCategory}
            portal={activeFavCatPortal}
            searchQuery={debouncedSearchQuery}
            favorites={favorites}
            onUpdatePortal={handleSavePortal}
            onPlayItem={(item, playlist) => {
              setActivePortalId(null);
              setActivePlaylistId(null);
              setActiveSection(null);
              setPlayback({
                portal: activeFavCatPortal,
                item,
                playlist,
                origin: 'favorites-cat',
                originFocusKey: `favcat-item:${item.id}:${item.seriesNumber || 0}`,
              });
            }}
            onToggleFavorite={(p, item) => handleToggleFavorite(p, item, 'stalker')}
            onNotify={showToast}
            onBackToFavorites={() => {
              const prevFavCat = `favcat:${activeFavCategory.id}`;
              activeNavTabRef.current = 'favorites';
              setActivePortalId(null);
              setActivePlaylistId(null);
              setActiveSection(null);
              setActiveTab('favorites');
              setActiveFavCategoryId(null);
              waitAndFocus({ focusKey: prevFavCat, selector: 'main [data-focus-default="true"]' });
            }}
          />
        ) : activeTab === 'favorites' ? (
          <div
            key="tab-favorites"
            className={`${tabAnimClass} flex min-h-full flex-col px-[1.125rem] pb-[1.5rem] pt-[0.875rem]`}
          >
            <div className="mb-[0.625rem] flex min-h-[2.875rem] items-center">
              <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
                Favorites
              </h1>
            </div>

            {filteredFavCats.length === 0 && filteredFavorites.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-[1.5rem] py-[2rem] text-center">
                <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.4375rem] text-[#D4AF37]">
                  <ZenFavoritesIcon className="h-[2.375rem] w-[2.375rem]" />
                </div>
                <p className="font-display mt-[1rem] text-[1rem] font-bold text-[#F4F1EA]">
                  No favorites yet
                </p>
                <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
                  Hold any channel or category to save it here.
                </p>
              </div>
            ) : (
              <div className="px-[0.375rem] pt-[0.25rem]">
                {filteredFavCats.length > 0 && (
                  <section className="mb-[1.25rem]">
                    <div className="mb-[0.625rem] flex items-center px-[0.125rem]">
                      <h2 className="font-display shrink-0 text-[0.75rem] font-bold tracking-[0.04em] text-[#9E9B93]">
                        Categories
                      </h2>
                      <span aria-hidden="true" className="ml-[0.75rem] h-[1px] flex-1 bg-[#2C2C2C]" />
                    </div>
                    <div className="grid grid-cols-2 gap-[0.625rem]">
                      {filteredFavCats.map((favCat, idx) => (
                        <FavCatCard
                          key={favCat.id}
                          favCat={favCat}
                          isLocked={lockedCatIds.has(favCat.id)}
                          isDefault={idx === 0}
                          onOpen={() => {
                            const portal = portals.find((p) => p.id === favCat.portalId);
                            if (!portal) return;
                            rememberFocus('favorites', `favcat:${favCat.id}`);
                            if (lockedCatIds.has(favCat.id)) {
                              setPinModalState({ mode: 'verify-open', category: favCat });
                              return;
                            }
                            setActivePortalId(null);
                            setActivePlaylistId(null);
                            setActiveSection(null);
                            setActiveFavCategoryId(favCat.id);
                          }}
                          onOptions={() => setFavCatMenuTarget(favCat)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {filteredFavorites.length > 0 && (
                  <section>
                    <div className="mb-[0.625rem] flex items-center px-[0.125rem]">
                      <h2 className="font-display shrink-0 text-[0.75rem] font-bold tracking-[0.04em] text-[#9E9B93]">
                        Channels &amp; Movies
                      </h2>
                      <span aria-hidden="true" className="ml-[0.75rem] h-[1px] flex-1 bg-[#2C2C2C]" />
                    </div>
                    <div className="grid grid-cols-3 gap-[0.75rem]">
                      {filteredFavorites.map((fav, idx) => {
                        const isM3u = fav.sourceKind === 'm3u' || fav.item.isDirectStream;
                        const portal = isM3u
                          ? (() => {
                              const pl = playlists.find((x) => x.id === fav.portalId);
                              return pl
                                ? makeVirtualPlaylistPortal(pl)
                                : {
                                    id: fav.portalId,
                                    name: fav.portalName,
                                    portalUrl: fav.item.cmd,
                                    endpointUrl: null,
                                    macAddress: '00:1A:79:00:00:00',
                                    serialNumber: '',
                                    deviceId: '',
                                    lastToken: null,
                                    createdAt: fav.createdAt,
                                  };
                            })()
                          : portals.find((p) => p.id === fav.portalId);
                        if (!portal) return null;
                        const rawImg =
                          fav.customLogoUrl !== undefined ? fav.customLogoUrl : fav.item.logoUrl;
                        return (
                          <FavItemCard
                            key={fav.id}
                            fav={fav}
                            imgUrl={resolveFavoriteArtworkUrl(rawImg, portal, Boolean(isM3u), fav.mediaType)}
                            isDefault={filteredFavCats.length === 0 && idx === 0}
                            onOpen={() => {
                              rememberFocus('favorites', `favitem:${fav.id}`);
                              setActivePortalId(null);
                              setActivePlaylistId(null);
                              setActiveSection(null);
                              setActiveFavCategoryId(null);
                              setPlayback({
                                portal,
                                item: fav.item,
                                playlist: filteredFavorites
                                  .filter((x) => x.mediaType === 'itv' && x.portalId === portal.id)
                                  .map((x) => x.item),
                                origin: 'favorites',
                                originFocusKey: `favitem:${fav.id}`,
                              });
                            }}
                            onOptions={() => setFavItemMenuTarget(fav)}
                          />
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        ) : (
          /* 1:1 Home Screen (fragment_home.xml): compact 46dp '+' square + 2-column source cards */
          <div
            key="tab-home"
            className={`${tabAnimClass} flex min-h-full flex-col px-[1.125rem] pb-[1.5rem] pt-[0.875rem]`}
          >
            <div className="mb-[0.625rem] flex min-h-[2.875rem] items-center justify-between">
              <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
                Home
              </h1>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                data-focus-default={
                  filteredPortals.length === 0 && filteredPlaylists.length === 0 ? 'true' : undefined
                }
                aria-label="Add source"
                onClick={() => setSourceTypeModalOpen(true)}
                className="zen-add-square flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
              >
                <ZenAddIcon className="h-[1.5rem] w-[1.5rem]" />
              </button>
            </div>

            {filteredPortals.length === 0 && filteredPlaylists.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-[1.5rem] py-[2rem] text-center">
                <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.4375rem] text-[#D4AF37]">
                  <ZenStalkerIcon className="h-[2.375rem] w-[2.375rem]" />
                </div>
                <p className="font-display mt-[1rem] text-[1rem] font-bold text-[#F4F1EA]">
                  No sources yet
                </p>
                <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
                  Select + to add a playlist or Stalker portal.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-[0.625rem]">
                {filteredPortals.map((portal, idx) => (
                  <HomeSourceCard
                    key={portal.id}
                    id={portal.id}
                    name={portal.name}
                    kind="portal"
                    isDefault={idx === 0}
                    onOpen={() => {
                      rememberFocus('home', `portal:${portal.id}`);
                      setActiveFavCategoryId(null);
                      setActivePlaylistId(null);
                      setActivePortalId(portal.id);
                      setActiveSection(null);
                    }}
                    onLongPress={() => setSourceOptionsTarget({ kind: 'portal', portal })}
                  />
                ))}

                {filteredPlaylists.map((pl, idx) => (
                  <HomeSourceCard
                    key={pl.id}
                    id={pl.id}
                    name={pl.name}
                    kind="playlist"
                    isDefault={filteredPortals.length === 0 && idx === 0}
                    onOpen={() => {
                      rememberFocus('home', `playlist:${pl.id}`);
                      setActiveFavCategoryId(null);
                      setActivePortalId(null);
                      setActivePlaylistId(pl.id);
                    }}
                    onLongPress={() => setSourceOptionsTarget({ kind: 'playlist', playlist: pl })}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Non-intrusive Obsidian Gold Toast (1:1 bg_zen_toast.xml) */}
      {toast && (
        <div
          role="status"
          className="zen-fade-in pointer-events-none fixed bottom-[2rem] left-1/2 z-40 -translate-x-1/2 rounded-[0.875rem] border border-[#D4AF37]/30 bg-[#141414]/95 px-[1.25rem] py-[0.625rem] text-[0.84375rem] font-semibold text-[#F4F1EA] shadow-2xl"
        >
          {toast}
        </div>
      )}

      {/* Source Modals */}
      <AddSourceTypeModal
        open={sourceTypeModalOpen}
        onChoosePortal={() => {
          setSourceTypeModalOpen(false);
          setEditingPortal(null);
          setPortalFocusField('url');
          setPortalModalOpen(true);
        }}
        onChoosePlaylist={() => {
          setSourceTypeModalOpen(false);
          setEditingPlaylist(null);
          setPlaylistModalOpen(true);
        }}
        onClose={() => {
          setSourceTypeModalOpen(false);
          waitAndFocus({ focusKey: recallFocus('home'), selector: 'main [data-focus-default="true"]' });
        }}
      />

      <AddPortalModal
        open={portalModalOpen}
        editingPortal={editingPortal}
        initialFocusField={portalFocusField}
        onClose={() => {
          setPortalModalOpen(false);
          setEditingPortal(null);
          waitAndFocus({ focusKey: recallFocus('home'), selector: 'main [data-focus-default="true"]' });
        }}
        onSave={(saved) => {
          handleSavePortal(saved);
          showToast(editingPortal ? 'Portal updated' : 'Portal added');
        }}
      />

      <AddPlaylistModal
        open={playlistModalOpen}
        editingPlaylist={editingPlaylist}
        onClose={() => {
          setPlaylistModalOpen(false);
          setEditingPlaylist(null);
          waitAndFocus({ focusKey: recallFocus('home'), selector: 'main [data-focus-default="true"]' });
        }}
        onSave={(saved) => {
          handleSavePlaylist(saved);
          showToast(editingPlaylist ? 'Playlist updated' : `Added ${saved.channelCount} channels`);
        }}
      />

      <SourceOptionsModal
        open={Boolean(sourceOptionsTarget)}
        sourceName={
          sourceOptionsTarget?.kind === 'portal'
            ? sourceOptionsTarget.portal.name
            : sourceOptionsTarget?.playlist.name || ''
        }
        sourceTypeLabel={
          sourceOptionsTarget?.kind === 'playlist'
            ? 'M3U Playlist'
            : sourceOptionsTarget?.kind === 'portal'
              ? formatPortalOptionsSubtitle(sourceOptionsTarget.portal) || 'Stalker Portal'
              : 'Stalker Portal'
        }
        isPortal={sourceOptionsTarget?.kind === 'portal'}
        allowSubtitleWrap={sourceOptionsTarget?.kind === 'portal'}
        onRename={() => {
          setRenameSourceTarget(sourceOptionsTarget);
          setSourceOptionsTarget(null);
        }}
        onEdit={() => {
          const target = sourceOptionsTarget;
          setSourceOptionsTarget(null);
          if (target?.kind === 'portal') {
            setPortalFocusField('url');
            setEditingPortal(target.portal);
            setPortalModalOpen(true);
          } else if (target?.kind === 'playlist') {
            setEditingPlaylist(target.playlist);
            setPlaylistModalOpen(true);
          }
        }}
        onEditUrl={() => {
          const target = sourceOptionsTarget;
          setSourceOptionsTarget(null);
          if (target?.kind === 'portal') {
            setPortalFocusField('url');
            setEditingPortal(target.portal);
            setPortalModalOpen(true);
          }
        }}
        onEditMac={() => {
          const target = sourceOptionsTarget;
          setSourceOptionsTarget(null);
          if (target?.kind === 'portal') {
            setPortalFocusField('mac');
            setEditingPortal(target.portal);
            setPortalModalOpen(true);
          }
        }}
        onDelete={() => {
          const target = sourceOptionsTarget;
          setSourceOptionsTarget(null);
          if (target?.kind === 'portal') handleDeletePortal(target.portal.id);
          else if (target?.kind === 'playlist') handleDeletePlaylist(target.playlist.id);
        }}
        onClose={() => {
          setSourceOptionsTarget(null);
          waitAndFocus({ focusKey: recallFocus('home'), selector: 'main [data-focus-default="true"]' });
        }}
      />

      <RenameModal
        open={Boolean(renameSourceTarget)}
        title="Rename source"
        initialValue={
          renameSourceTarget?.kind === 'portal'
            ? renameSourceTarget.portal.name
            : renameSourceTarget?.playlist.name || ''
        }
        onSave={(newName) => {
          if (renameSourceTarget?.kind === 'portal') {
            handleSavePortal({ ...renameSourceTarget.portal, name: newName });
          } else if (renameSourceTarget?.kind === 'playlist') {
            handleSavePlaylist({ ...renameSourceTarget.playlist, name: newName });
          }
          setRenameSourceTarget(null);
          showToast('Renamed');
        }}
        onClose={() => setRenameSourceTarget(null)}
      />

      {/* Favorite Options & Sub-Dialogs (1:1 ZenTV) */}
      <FavCategoryOptionsModal
        open={Boolean(favCatMenuTarget)}
        category={favCatMenuTarget}
        isLocked={Boolean(favCatMenuTarget && lockedCatIds.has(favCatMenuTarget.id))}
        onRename={() => {
          setRenameFavCatTarget(favCatMenuTarget);
          setFavCatMenuTarget(null);
        }}
        onChangeColor={() => {
          setColorFavCatTarget(favCatMenuTarget);
          setFavCatMenuTarget(null);
        }}
        onToggleHide4k8k={() => {
          if (favCatMenuTarget) {
            const nextHide = !favCatMenuTarget.hide4k8k;
            updateFavoriteCategory(favCatMenuTarget.id, { hide4k8k: nextHide });
            showToast(nextHide ? '4K & 8K channels hidden' : 'Showing all channels');
          }
          setFavCatMenuTarget(null);
        }}
        onToggleLock={() => {
          if (favCatMenuTarget) {
            const isLocked = lockedCatIds.has(favCatMenuTarget.id);
            setPinModalState({
              mode: isLocked ? 'verify-unlock' : 'set-new',
              category: favCatMenuTarget,
            });
          }
          setFavCatMenuTarget(null);
        }}
        onRemove={() => {
          if (favCatMenuTarget) {
            const portal = portals.find((p) => p.id === favCatMenuTarget.portalId);
            if (portal) {
              handleToggleFavoriteCategory(portal, {
                id: favCatMenuTarget.categoryId,
                title: favCatMenuTarget.title,
                mediaType: favCatMenuTarget.mediaType,
              });
            }
          }
          setFavCatMenuTarget(null);
        }}
        onClose={() => setFavCatMenuTarget(null)}
      />

      <CategoryPinModal
        open={Boolean(pinModalState)}
        mode={pinModalState?.mode || 'verify-open'}
        categoryId={pinModalState?.category.id || ''}
        categoryTitle={pinModalState?.category.title || ''}
        onSuccess={() => {
          const current = pinModalState;
          setPinModalState(null);
          if (!current) return;
          if (current.mode === 'verify-open') {
            setActivePortalId(null);
            setActivePlaylistId(null);
            setActiveSection(null);
            setActiveFavCategoryId(current.category.id);
          } else if (current.mode === 'set-new') {
            setLockedCatIds(getLockedCategoryIds());
            showToast('Category locked');
            waitAndFocus({ focusKey: `favcat:${current.category.id}`, selector: 'main [data-focus-default="true"]' });
          } else if (current.mode === 'verify-unlock') {
            removeCategoryPin(current.category.id);
            setLockedCatIds(getLockedCategoryIds());
            showToast('Category unlocked');
            waitAndFocus({ focusKey: `favcat:${current.category.id}`, selector: 'main [data-focus-default="true"]' });
          }
        }}
        onClose={() => {
          const returnId = pinModalState?.category.id;
          setPinModalState(null);
          waitAndFocus({
            focusKey: returnId ? `favcat:${returnId}` : recallFocus('favorites'),
            selector: 'main [data-focus-default="true"]',
          });
        }}
      />

      <RenameModal
        open={Boolean(renameFavCatTarget)}
        title="Rename category"
        initialValue={renameFavCatTarget?.title || ''}
        onSave={(newName) => {
          if (renameFavCatTarget) {
            updateFavoriteCategory(renameFavCatTarget.id, { title: newName });
            showToast('Category renamed');
          }
          setRenameFavCatTarget(null);
        }}
        onClose={() => setRenameFavCatTarget(null)}
      />

      <CategoryColorModal
        open={Boolean(colorFavCatTarget)}
        categoryTitle={colorFavCatTarget?.title || ''}
        currentColorKey={colorFavCatTarget?.colorKey}
        onSelect={(colorKey) => {
          if (colorFavCatTarget) {
            updateFavoriteCategory(colorFavCatTarget.id, { colorKey });
            showToast('Category color updated');
          }
          setColorFavCatTarget(null);
        }}
        onClose={() => setColorFavCatTarget(null)}
      />

      <FavItemOptionsModal
        open={Boolean(favItemMenuTarget)}
        favorite={favItemMenuTarget}
        availableFolders={favoriteCategories}
        onChangeImage={() => {
          setImageFavItemTarget(favItemMenuTarget);
          setFavItemMenuTarget(null);
        }}
        onChangeUrl={() => {
          setChangeUrlFavItemTarget(favItemMenuTarget);
          setFavItemMenuTarget(null);
        }}
        onRename={() => {
          setRenameFavItemTarget(favItemMenuTarget);
          setFavItemMenuTarget(null);
        }}
        onCopyLink={() => {
          if (favItemMenuTarget) void handleCopyFavoriteLink(favItemMenuTarget);
          setFavItemMenuTarget(null);
        }}
        onMoveToFolder={(folderId) => {
          if (favItemMenuTarget) {
            updateFavoriteItem(favItemMenuTarget.id, { folderId });
            showToast(folderId ? 'Moved to folder' : 'Moved out to Favorites');
          }
          setFavItemMenuTarget(null);
        }}
        onRemove={() => {
          if (favItemMenuTarget) {
            const p: StalkerPortal =
              portals.find((x) => x.id === favItemMenuTarget.portalId) || {
                id: favItemMenuTarget.portalId,
                name: favItemMenuTarget.portalName,
                portalUrl: favItemMenuTarget.item.cmd,
                endpointUrl: null,
                macAddress: '00:1A:79:00:00:00',
                serialNumber: '',
                deviceId: '',
                lastToken: null,
                createdAt: favItemMenuTarget.createdAt,
              };
            handleToggleFavorite(p, favItemMenuTarget.item);
          }
          setFavItemMenuTarget(null);
        }}
        onClose={() => setFavItemMenuTarget(null)}
      />

      <RenameModal
        open={Boolean(renameFavItemTarget)}
        title="Rename channel"
        initialValue={renameFavItemTarget?.customName || renameFavItemTarget?.item.name || ''}
        onSave={(newName) => {
          if (renameFavItemTarget) {
            updateFavoriteItem(renameFavItemTarget.id, { customName: newName });
            showToast('Channel renamed');
          }
          setRenameFavItemTarget(null);
        }}
        onClose={() => setRenameFavItemTarget(null)}
      />

      <ChangeImageModal
        open={Boolean(imageFavItemTarget)}
        itemName={imageFavItemTarget?.customName || imageFavItemTarget?.item.name || ''}
        initialUrl={imageFavItemTarget?.customLogoUrl || imageFavItemTarget?.item.logoUrl || ''}
        onSave={(url) => {
          if (imageFavItemTarget) {
            updateFavoriteItem(imageFavItemTarget.id, { customLogoUrl: url });
            showToast(url ? 'Channel image updated' : 'Channel image reset');
          }
          setImageFavItemTarget(null);
        }}
        onClose={() => setImageFavItemTarget(null)}
      />

      <ChangeStreamUrlModal
        open={Boolean(changeUrlFavItemTarget)}
        itemName={changeUrlFavItemTarget?.customName || changeUrlFavItemTarget?.item.name || ''}
        initialUrl={changeUrlFavItemTarget?.item.cmd || ''}
        onSave={(cleanedUrl) => {
          if (changeUrlFavItemTarget) {
            const isPlayPhp = isPlayPhpEndpoint(cleanedUrl);
            updateFavoriteItem(changeUrlFavItemTarget.id, {
              item: {
                ...changeUrlFavItemTarget.item,
                cmd: cleanedUrl,
                isDirectStream: !isPlayPhp,
              },
            });
            deleteCachedStreamUrl(
              makeStreamCacheKey(
                changeUrlFavItemTarget.portalId,
                changeUrlFavItemTarget.mediaType,
                changeUrlFavItemTarget.item.id,
                changeUrlFavItemTarget.item.seriesNumber
              )
            );
            if (
              changeUrlFavItemTarget.item.movieId &&
              changeUrlFavItemTarget.item.movieId !== changeUrlFavItemTarget.item.id
            ) {
              deleteCachedStreamUrl(
                makeStreamCacheKey(
                  changeUrlFavItemTarget.portalId,
                  changeUrlFavItemTarget.mediaType,
                  changeUrlFavItemTarget.item.movieId,
                  changeUrlFavItemTarget.item.seriesNumber
                )
              );
            }
            showToast('Stream URL updated');
          }
          setChangeUrlFavItemTarget(null);
        }}
        onClose={() => setChangeUrlFavItemTarget(null)}
      />

      {playback && (
        playback.item.mediaType === 'itv' ? (
          <VideoPlayerModal
            portal={playback.portal}
            item={playback.item}
            playlist={playback.playlist}
            settings={settings}
            matchServers={playback.matchServers}
            activeMatchServerKey={playback.activeMatchServerKey}
            onSelectMatchServer={(server) => {
              setPlayback((prev) => {
                if (!prev) return null;
                if (prev.matchChannelNumber) {
                  setSavedMatchServerKey(prev.matchChannelNumber, server.id);
                }
                return {
                  ...prev,
                  portal: server.portal,
                  item: server.item,
                  playlist: server.playlist,
                  activeMatchServerKey: server.id,
                };
              });
            }}
            onUpdatePortal={handleSavePortal}
            onSwitchItem={(nextItem) =>
              setPlayback((prev) => (prev ? { ...prev, item: nextItem } : null))
            }
            onClose={handleClosePlayer}
          />
        ) : (
          <VodPlayerModal
            portal={playback.portal}
            item={playback.item}
            onUpdatePortal={handleSavePortal}
            onClose={handleClosePlayer}
          />
        )
      )}
    </div>
  );
}
