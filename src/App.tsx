import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff } from 'lucide-react';
import type {
  AppSettings,
  FavoriteCategory,
  M3uPlaylist,
  PlayerEngine,
  StalkerCategory,
  StalkerFavorite,
  StalkerMediaItem,
  StalkerMediaType,
  StalkerPortal,
} from './types';
import { ensureWebOsProxyService, getProxiedImageUrl, resolveStream } from './lib/api';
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
import { resolveFavoriteColorPreset } from './lib/favoritePalette';
import { filterAndRank } from './lib/searchMatcher';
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
} from './lib/storage';
import { useLongPress } from './hooks/useLongPress';
import { AddPlaylistModal } from './components/AddPlaylistModal';
import { AddPortalModal } from './components/AddPortalModal';
import { AddSourceTypeModal } from './components/AddSourceTypeModal';
import {
  CategoryColorModal,
  ChangeImageModal,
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

/** 1:1 item_favorite_channel_card.xml */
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
      {...handlers}
      className="relative flex min-h-[10.75rem] w-full flex-col items-center justify-center rounded-[1.25rem] border border-[#5C4A21] bg-[#1E1E1E] p-[0.875rem] text-center"
    >
      <div className="flex h-[6.75rem] w-[6.75rem] items-center justify-center overflow-hidden rounded-[0.75rem] bg-[#141311] p-[0.5rem]">
        <MediaImage src={imgUrl} alt={displayName} mediaType={fav.mediaType} fit="contain" />
      </div>
      <div className="font-arabic mt-[0.625rem] line-clamp-2 min-h-[2.4rem] text-center text-[0.875rem] font-bold leading-snug text-[#F4F1EA]">
        {displayName}
      </div>
      <div className="mt-[0.1875rem] max-w-full truncate text-[0.72rem] text-[#9E9B93]">
        <span>{fav.portalName}</span>
        <span className="mx-[0.3rem]" aria-hidden="true">·</span>
        <span>
          {fav.mediaType === 'itv' ? 'Live' : fav.mediaType === 'vod' ? 'Movie' : 'Show'}
        </span>
      </div>
      <span
        aria-hidden="true"
        className="absolute right-[0.625rem] top-[0.625rem] flex h-[1.5rem] w-[1.5rem] items-center justify-center rounded-full bg-[#121212]/85"
      >
        <ZenStarFilledIcon className="h-[1.125rem] w-[1.125rem] text-[#D4AF37]" />
      </span>
    </button>
  );
});

interface FavCatCardProps {
  favCat: FavoriteCategory;
  isDefault: boolean;
  onOpen: () => void;
  onOptions: () => void;
}

/** 1:1 item_favorite_category_card.xml */
const FavCatCard: React.FC<FavCatCardProps> = React.memo(({ favCat, isDefault, onOpen, onOptions }) => {
  const handlers = useLongPress(onOpen, onOptions);
  const preset = resolveFavoriteColorPreset(favCat.colorKey);
  const hasCustom = Boolean(favCat.colorKey);

  const customStyle: React.CSSProperties = hasCustom
    ? ({
        backgroundColor: preset.cardFillColor,
        borderColor: preset.cardStrokeColor,
        '--fav-focus-bg': preset.cardFocusedFillColor,
        '--fav-focus-border': preset.cardFocusBorderColor,
      } as React.CSSProperties)
    : {};

  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={`favcat:${favCat.id}`}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={hasCustom ? 'custom' : 'gold'}
      style={customStyle}
      {...handlers}
      className={`relative flex min-h-[4.25rem] w-full items-center justify-center rounded-[1.25rem] border px-[2.75rem] py-[0.875rem] text-center ${
        hasCustom ? '' : 'border-[#5C4A21] bg-gradient-to-br from-[#241F14] to-[#1B1915]'
      }`}
    >
      <div className="min-w-0 max-w-full">
        <div
          className="font-arabic truncate text-[1.125rem] font-bold leading-snug"
          style={{ color: preset.titleTextColor }}
        >
          {favCat.title}
        </div>
        <div
          className="mt-[0.125rem] flex items-center justify-center overflow-hidden whitespace-nowrap text-[0.72rem]"
          style={{ color: hasCustom ? preset.titleTextColor : '#9E9B93', opacity: hasCustom ? 0.85 : 1 }}
        >
          <span className="truncate">{favCat.portalName}</span>
          <span className="mx-[0.3rem] shrink-0" aria-hidden="true">·</span>
          <span className="shrink-0">
            {favCat.mediaType === 'itv' ? 'Live TV' : favCat.mediaType === 'vod' ? 'Movies' : 'Shows'}
          </span>
          {favCat.hide4k8k && (
            <span className="ml-[0.375rem] inline-flex shrink-0 items-center font-semibold">
              <EyeOff className="mr-[0.2rem] h-[0.75rem] w-[0.75rem] shrink-0" />
              No 4K
            </span>
          )}
        </div>
      </div>
      <span
        aria-hidden="true"
        className="absolute right-[1rem] top-1/2 -translate-y-1/2"
        style={{ color: preset.iconTintColor }}
      >
        <ZenStarFilledIcon className="h-[1.125rem] w-[1.125rem]" />
      </span>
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
  const [navFocusedId, setNavFocusedId] = useState<NavTab | null>(null);
  const [navNudgeKey, setNavNudgeKey] = useState(0);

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

  // Playback state
  const [playback, setPlayback] = useState<{
    portal: StalkerPortal;
    item: StalkerMediaItem;
    playlist: StalkerMediaItem[];
    origin: PlaybackOrigin;
    originFocusKey?: string;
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
      settingsModalOpen ||
      matchModalOpen
  );

  useEffect(() => {
    waitAndFocus({ selector: 'main [data-focus-default="true"]', timeoutMs: 800 });
    // Delay local proxy service handshake slightly so first frame paints & input stays instant on cold TV boot
    const bootTimer = window.setTimeout(() => {
      void ensureWebOsProxyService();
    }, 120);
    return () => window.clearTimeout(bootTimer);
  }, []);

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
      setFavoriteCategories((prev) => {
        const exists = prev.some(
          (c) =>
            c.portalId === portal.id &&
            c.mediaType === category.mediaType &&
            c.categoryId === category.id
        );
        const next = exists
          ? prev.filter(
              (c) =>
                !(
                  c.portalId === portal.id &&
                  c.mediaType === category.mediaType &&
                  c.categoryId === category.id
                )
            )
          : [
              {
                id: `${portal.id}_${category.mediaType}_${category.id}`,
                portalId: portal.id,
                portalName: portal.name,
                mediaType: category.mediaType,
                categoryId: category.id,
                title: category.title,
                createdAt: Date.now(),
              },
              ...prev,
            ];
        if (exists && activeFavCategoryId === `${portal.id}_${category.mediaType}_${category.id}`) {
          setActiveFavCategoryId(null);
        }
        saveFavoriteCategories(next);
        showToast(
          exists ? `Removed ${category.title}` : `Saved ${category.title} to Favorites`
        );
        return next;
      });
    },
    [activeFavCategoryId, showToast]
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

  const handleSwitchEngine = useCallback(
    (engine: PlayerEngine) => {
      handleSettingsChange({ ...settings, playerEngine: engine });
    },
    [settings, handleSettingsChange]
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
      if (playback) return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      // Guarantee OK/Enter activates inputs (opens webOS keyboard) and every button inside app & modals
      if (handleGlobalOkKey(e)) {
        return;
      }

      if (anyAppModalOpen) return;

      if (isBackEvent(e)) {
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
        if (activeTab === 'favorites' && activeFavCategory && activeFavCatPortal) {
          const favCatEvt = new CustomEvent('zentv:favcat-back', { cancelable: true });
          window.dispatchEvent(favCatEvt);
          if (favCatEvt.defaultPrevented) return;
          const prevFavCat = `favcat:${activeFavCategory.id}`;
          setActiveFavCategoryId(null);
          waitAndFocus({ focusKey: prevFavCat, selector: 'main [data-focus-default="true"]' });
          return;
        }
        if (activeTab !== 'home') {
          setActiveFavCategoryId(null);
          setActiveTab('home');
          waitAndFocus({ focusKey: recallFocus('home'), selector: 'main [data-focus-default="true"]' });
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

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('pointerover', onPointerOver);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerover', onPointerOver);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [playback, anyAppModalOpen, activePortal, activePlaylist, activeTab, activeFavCategory, activeFavCatPortal]);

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

  const filteredFavCats = useMemo(
    () => filterAndRank(favoriteCategories, debouncedSearchQuery, (c) => `${c.title} ${c.portalName}`),
    [favoriteCategories, debouncedSearchQuery]
  );

  const activeNavIdx = NAV_ITEMS.findIndex((n) => n.id === activeTab);
  const pillVisible = !activePortal && !activePlaylist && activeNavIdx >= 0;
  const pillYRem = activeNavIdx * (NAV_ITEM_HEIGHT_REM + NAV_ITEM_GAP_REM);
  const activeNavIsFocused = navFocusedId === activeTab;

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

        {/* Gliding Gold Sliding Active Pill Navigation */}
        <nav className="relative flex flex-col">
          <div
            aria-hidden="true"
            className={`zen-nav-pill pointer-events-none absolute left-0 right-0 top-0 ${
              activeNavIsFocused ? 'zen-nav-pill-focused' : ''
            }`}
            style={{
              height: `${NAV_ITEM_HEIGHT_REM}rem`,
              transform: `translateY(${pillYRem}rem)`,
              opacity: pillVisible ? 1 : 0,
            }}
          />

          {NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const active = activeTab === item.id && !activePortal && !activePlaylist;
            return (
              <button
                key={item.id}
                type="button"
                data-focusable="true"
                data-nav-item="true"
                data-nav-active={active ? 'true' : undefined}
                data-focus-key={`nav:${item.id}`}
                onFocus={() => setNavFocusedId(item.id)}
                onBlur={() => setNavFocusedId((prev) => (prev === item.id ? null : prev))}
                onClick={() => {
                  setActiveTab(item.id);
                  setActivePortalId(null);
                  setActivePlaylistId(null);
                  setActiveSection(null);
                  setActiveFavCategoryId(null);
                  setNavNudgeKey((n) => n + 1);
                  waitAndFocus({
                    selector: 'main [data-focus-default="true"]',
                    timeoutMs: 450,
                    allowFallback: false,
                  });
                }}
                style={{
                  height: `${NAV_ITEM_HEIGHT_REM}rem`,
                  marginTop: idx === 0 ? 0 : `${NAV_ITEM_GAP_REM}rem`,
                }}
                className="relative z-10 flex w-full items-center whitespace-nowrap rounded-[0.6875rem] border border-transparent px-[0.875rem] text-left text-[0.84375rem] font-bold text-[#F4F1EA]"
              >
                <span
                  key={active ? `nudge-${navNudgeKey}` : 'idle'}
                  className={active ? 'zen-nav-icon-nudge flex shrink-0' : 'flex shrink-0'}
                >
                  <Icon
                    className={`h-[1.5625rem] w-[1.5625rem] ${active ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'}`}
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
          <MatchesView
            settings={settings}
            portals={portals}
            favoriteCategories={favoriteCategories}
            onPlayStalkerChannel={(portal, item, playlist) => {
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
              });
            }}
            onSwitchEngine={handleSwitchEngine}
            onNotify={showToast}
            onModalActiveChange={setMatchModalOpen}
          />
        ) : activeTab === 'settings' ? (
          <SettingsView
            settings={settings}
            favoriteCategories={favoriteCategories}
            onChange={handleSettingsChange}
            onModalActiveChange={setSettingsModalOpen}
          />
        ) : activeTab === 'favorites' && activeFavCategory && activeFavCatPortal ? (
          <FavoritesCategoryView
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
            onBackToFavorites={() => {
              const prevFavCat = `favcat:${activeFavCategory.id}`;
              setActiveFavCategoryId(null);
              waitAndFocus({ focusKey: prevFavCat, selector: 'main [data-focus-default="true"]' });
            }}
          />
        ) : activeTab === 'favorites' ? (
          <div className="zen-fade-in flex min-h-full flex-col px-[1.125rem] pb-[1.5rem] pt-[0.875rem]">
            <div className="mb-[0.625rem] flex min-h-[2.875rem] items-center">
              <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
                Favorites
              </h1>
            </div>

            {filteredFavCats.length === 0 && filteredFavorites.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-[1.5rem] py-[2rem] text-center">
                <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.75rem] text-[#D4AF37]">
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
              <div>
                {filteredFavCats.length > 0 && (
                  <section className="mb-[1.25rem]">
                    <h2 className="px-[0.375rem] pb-[0.5rem] text-[0.8125rem] font-bold text-[#D4AF37]">
                      Categories
                    </h2>
                    <div className="grid grid-cols-2 gap-[0.625rem]">
                      {filteredFavCats.map((favCat, idx) => (
                        <FavCatCard
                          key={favCat.id}
                          favCat={favCat}
                          isDefault={idx === 0}
                          onOpen={() => {
                            const portal = portals.find((p) => p.id === favCat.portalId);
                            if (!portal) return;
                            rememberFocus('favorites', `favcat:${favCat.id}`);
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
                    <h2 className="px-[0.375rem] pb-[0.5rem] text-[0.8125rem] font-bold text-[#D4AF37]">
                      Channels, Movies &amp; Shows
                    </h2>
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
                            imgUrl={
                              rawImg && fav.customLogoUrl
                                ? rawImg
                                : getProxiedImageUrl(rawImg, isM3u ? undefined : portal)
                            }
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
          <div className="zen-fade-in flex min-h-full flex-col px-[1.125rem] pb-[1.5rem] pt-[0.875rem]">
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
                <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.75rem] text-[#D4AF37]">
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
          sourceOptionsTarget?.kind === 'playlist' ? 'M3U Playlist' : 'Stalker Portal'
        }
        isPortal={sourceOptionsTarget?.kind === 'portal'}
        onRename={() => {
          setRenameSourceTarget(sourceOptionsTarget);
          setSourceOptionsTarget(null);
        }}
        onEdit={() => {
          const target = sourceOptionsTarget;
          setSourceOptionsTarget(null);
          if (target?.kind === 'portal') {
            setEditingPortal(target.portal);
            setPortalModalOpen(true);
          } else if (target?.kind === 'playlist') {
            setEditingPlaylist(target.playlist);
            setPlaylistModalOpen(true);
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

      {playback && (
        <VideoPlayerModal
          portal={playback.portal}
          item={playback.item}
          playlist={playback.playlist}
          settings={settings}
          onUpdatePortal={handleSavePortal}
          onSwitchItem={(nextItem) =>
            setPlayback((prev) => (prev ? { ...prev, item: nextItem } : null))
          }
          onSwitchEngine={handleSwitchEngine}
          onClose={handleClosePlayer}
        />
      )}
    </div>
  );
}
