import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EyeOff,
  Folder,
  Heart,
  Home,
  ListVideo,
  Plus,
  Search,
  Server,
  Settings,
  Star,
  Trash2,
} from 'lucide-react';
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

type NavTab = 'home' | 'favorites' | 'matches' | 'settings';
type PlaybackOrigin = 'favorites' | 'favorites-cat' | 'matches' | 'portal' | 'playlist';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  // 1:1 original ZenTV sidebar order
  { id: 'home', label: 'Home', icon: Home },
  { id: 'favorites', label: 'Favorites', icon: Heart },
  { id: 'matches', label: 'Matches', icon: MatchesIcon },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const NAV_ITEM_HEIGHT_REM = 2.75;
const NAV_ITEM_GAP_REM = 0.35;

interface HomeSourceCardProps {
  id: string;
  name: string;
  kind: 'portal' | 'playlist';
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
  onDelete: () => void;
}

const HomeSourceCard: React.FC<HomeSourceCardProps> = React.memo(({
  id,
  name,
  kind,
  isDefault,
  onOpen,
  onLongPress,
  onDelete,
}) => {
  const handlers = useLongPress(onOpen, onLongPress);
  const Icon = kind === 'playlist' ? ListVideo : Server;
  const focusKey = kind === 'playlist' ? `playlist:${id}` : `portal:${id}`;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        data-focusable="true"
        data-focus-key={focusKey}
        data-focus-default={isDefault ? 'true' : undefined}
        data-focus-scale="subtle"
        {...handlers}
        className="flex h-[4.4rem] flex-1 items-center gap-3 rounded-[0.95rem] border border-[#2C2C2C] bg-[#1E1E1E] px-3.5 py-2.5 text-left"
      >
        <div className="zen-icon-chip flex h-[2.6rem] w-[2.6rem] shrink-0 items-center justify-center text-[#D4AF37]">
          <Icon className="h-[1.2rem] w-[1.2rem]" strokeWidth={1.8} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-arabic line-clamp-2 text-[0.82rem] font-bold leading-snug text-[#F4F1EA]">
            {name}
          </div>
          {kind === 'playlist' && (
            <div className="mt-0.5 text-[0.64rem] font-medium text-[#9E9B93]">M3U Playlist</div>
          )}
        </div>
      </button>

      <button
        type="button"
        data-focusable="true"
        data-focus-scale="subtle"
        data-card-variant="danger"
        onClick={onDelete}
        aria-label={`Remove ${name}`}
        className="flex h-[4.4rem] w-[3rem] shrink-0 items-center justify-center rounded-[0.95rem] border border-[#4B2323] bg-[#241616] text-[#E05353] hover:border-[#E05353]"
      >
        <Trash2 className="h-[1rem] w-[1rem]" strokeWidth={2} />
      </button>
    </div>
  );
});

interface FavItemCardProps {
  fav: StalkerFavorite;
  imgUrl: string | null;
  isDefault: boolean;
  onOpen: () => void;
  onOptions: () => void;
}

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
      className="relative flex flex-col rounded-[0.95rem] border border-[#5C4A21] bg-[#1E1E1E] p-3 text-left"
    >
      <div className="mb-2.5 flex h-[6rem] w-full items-center justify-center overflow-hidden rounded-[0.75rem] bg-[#141311] p-2">
        <MediaImage src={imgUrl} alt={displayName} mediaType={fav.mediaType} fit="contain" />
      </div>
      <div className="font-arabic line-clamp-2 min-h-[2.2rem] text-center text-[0.78rem] font-bold leading-snug text-[#F4F1EA]">
        {displayName}
      </div>
      <div className="mt-1 flex items-center justify-center gap-1.5 text-[0.62rem] text-[#9E9B93]">
        <span className="truncate">{fav.portalName}</span>
        <span aria-hidden="true">·</span>
        <span>
          {fav.mediaType === 'itv' ? 'Live' : fav.mediaType === 'vod' ? 'Movie' : 'Show'}
        </span>
      </div>
      <span
        aria-hidden="true"
        className="absolute right-2.5 top-2.5 flex h-[1.45rem] w-[1.45rem] items-center justify-center rounded-full bg-[#121212]/85"
      >
        <Star className="h-[0.8rem] w-[0.8rem] fill-[#D4AF37] text-[#D4AF37]" />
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
      className={`flex min-h-[4.3rem] w-full items-center gap-3 rounded-[0.95rem] border px-3.5 py-3 text-left ${
        hasCustom ? '' : 'border-[#5C4A21] bg-gradient-to-br from-[#241F14] to-[#1B1915]'
      }`}
    >
      <div
        className="flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center rounded-[0.55rem]"
        style={{
          backgroundColor: hasCustom ? preset.badgeBgColor : '#141311',
          color: hasCustom ? preset.badgeTextColor : '#D4AF37',
        }}
      >
        <Folder className="h-[1rem] w-[1rem]" strokeWidth={2} />
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="font-arabic truncate text-[0.8rem] font-bold"
          style={{ color: preset.titleTextColor }}
        >
          {favCat.title}
        </div>
        <div
          className="mt-0.5 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[0.62rem]"
          style={{ color: hasCustom ? preset.titleTextColor : '#9E9B93', opacity: hasCustom ? 0.85 : 1 }}
        >
          <span className="truncate">{favCat.portalName}</span>
          <span aria-hidden="true" className="shrink-0">·</span>
          <span className="shrink-0">
            {favCat.mediaType === 'itv' ? 'Live TV' : favCat.mediaType === 'vod' ? 'Movies' : 'Shows'}
          </span>
          {favCat.hide4k8k && (
            <>
              <span aria-hidden="true" className="shrink-0">·</span>
              <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
                <EyeOff className="h-[0.75rem] w-[0.75rem] shrink-0" />
                No 4K
              </span>
            </>
          )}
        </div>
      </div>
      <Star
        aria-hidden="true"
        className="h-[1rem] w-[1rem] shrink-0"
        style={{ fill: preset.iconTintColor, color: preset.iconTintColor }}
      />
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
    <div className="flex h-full w-full overflow-hidden bg-[#121212] text-[#F4F1EA]">
      {/* Authentic 1:1 ZenTV Obsidian Gold Left Navigation Rail */}
      <aside className="flex w-[12.25rem] shrink-0 flex-col border-r border-[#2B2823] bg-[#1C1A17] px-4 py-6">
        <div className="mb-6 flex items-center px-1.5">
          <img
            src="./brand/zentv-logo.png"
            alt="ZenTV"
            className="h-[2.3rem] w-auto select-none object-contain"
            draggable={false}
          />
        </div>

        {/* Search Rail Input (data-sidebar-search prevents accidental auto-focus; OK opens keyboard) */}
        <div className="relative mb-5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-[0.95rem] w-[0.95rem] -translate-y-1/2 text-[#D4AF37]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search…"
            data-focusable="true"
            data-sidebar-search="true"
            className="h-[2.5rem] w-full rounded-[0.7rem] border border-[#2B2823] bg-[#131210] pl-[2.25rem] pr-3 text-[0.74rem] text-[#F4F1EA] placeholder-[#7A7872]"
          />
        </div>

        {/* Gliding Gold Sliding Active Pill Navigation */}
        <nav className="relative flex flex-1 flex-col">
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
                className={`relative z-10 flex w-full items-center gap-3 whitespace-nowrap rounded-[0.65rem] border border-transparent px-3.5 text-left text-[0.8rem] font-semibold ${
                  active ? 'text-[#F4F1EA]' : 'text-[#9E9B93] hover:text-[#F4F1EA]'
                }`}
              >
                <span
                  key={active ? `nudge-${navNudgeKey}` : 'idle'}
                  className={active ? 'zen-nav-icon-nudge flex shrink-0' : 'flex shrink-0'}
                >
                  <Icon
                    className={`h-[1.05rem] w-[1.05rem] ${active ? 'text-[#D4AF37]' : 'text-[#9E9B93]'}`}
                    strokeWidth={2}
                  />
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Canvas */}
      <main className="zen-scroll relative h-full flex-1 overflow-x-hidden bg-[#121212]">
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
          <div className="zen-fade-in px-8 py-6">
            <div className="mb-6">
              <h1 className="font-display text-[1.55rem] font-bold tracking-tight text-[#F4F1EA]">
                Favorites
              </h1>
            </div>

            {filteredFavCats.length === 0 && filteredFavorites.length === 0 ? (
              <div className="flex h-[15rem] flex-col items-center justify-center rounded-[1rem] border border-[#2B2823] bg-[#1C1A17] text-center">
                <Heart className="mb-3 h-[2.2rem] w-[2.2rem] text-[#8C6D33]" />
                <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No favorites</p>
              </div>
            ) : (
              <div className="space-y-7">
                {filteredFavCats.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[0.76rem] font-semibold text-[#9E9B93]">Categories</h2>
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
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
                    <h2 className="mb-3 text-[0.76rem] font-semibold text-[#9E9B93]">
                      Channels, Movies &amp; Shows
                    </h2>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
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
          /* 1:1 Home Screen: compact square '+' button + clean 2-column horizontal source cards */
          <div className="zen-fade-in px-8 py-6">
            <div className="mb-6 flex items-center justify-between gap-4">
              <h1 className="font-display text-[1.55rem] font-bold tracking-tight text-[#F4F1EA]">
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
                className="flex h-[2.7rem] w-[2.7rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#D4AF37]/35 bg-[#1F1C17] text-[#D4AF37] hover:border-[#D4AF37]"
              >
                <Plus className="h-[1.3rem] w-[1.3rem]" strokeWidth={2.5} />
              </button>
            </div>

            {filteredPortals.length === 0 && filteredPlaylists.length === 0 ? (
              <div className="flex h-[15rem] flex-col items-center justify-center gap-3 rounded-[1rem] border border-[#2B2823] bg-[#1A1916] px-6 text-center">
                <Server className="h-[2.2rem] w-[2.2rem] text-[#8C6D33]" strokeWidth={1.8} />
                <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No sources yet</p>
                <p className="text-[0.72rem] text-[#9E9B93]">
                  Press the + button to add a Stalker Portal or M3U Playlist
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
                    onDelete={() => handleDeletePortal(portal.id)}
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
                    onDelete={() => handleDeletePlaylist(pl.id)}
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
          className="zen-fade-in pointer-events-none fixed bottom-8 left-1/2 z-40 -translate-x-1/2 rounded-[0.8rem] border border-[#D4AF37]/30 bg-[#141414]/95 px-5 py-2.5 text-[0.78rem] font-semibold text-[#F4F1EA] shadow-2xl"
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
