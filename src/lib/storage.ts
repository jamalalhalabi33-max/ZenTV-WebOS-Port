import type {
  AppSettings,
  FavoriteCategory,
  M3uPlaylist,
  StalkerFavorite,
  StalkerPortal,
  StarterTab,
  WatchProgressEntry,
} from '../types';

const KEYS = {
  portals: 'zentv_webos_portals_v1',
  playlists: 'zentv_webos_playlists_v1',
  favorites: 'zentv_webos_favorites_v1',
  favoriteCategories: 'zentv_webos_favorite_categories_v1',
  settings: 'zentv_webos_settings_v1',
  watchProgress: 'zentv_webos_watch_progress_v1',
};

const MAX_WATCH_PROGRESS_ENTRIES = 200;

export function isWebOsRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(
    w.webOS ||
      w.webOSSystem ||
      w.PalmSystem ||
      (window.location.protocol === 'file:' && /web0s|webos|smarttv/i.test(navigator.userAgent))
  );
}

export function getDefaultSettings(): AppSettings {
  return {
    playerEngine: 'web',
    stalkerhekEnabled: true,
    hlsModeEnabled: true,
    matchSourceMode: 'bein_ar',
    beinFavoriteCategoryId: '',
    beinFavoriteCategoryIds: [],
    beinFavoriteCategoryName: '',
    hideUnmatchedBeinMatches: false,
    starterTab: 'home',
  };
}

function normalizeStarterTab(raw: unknown): StarterTab {
  if (raw === 'favorites' || raw === 'matches' || raw === 'home') return raw;
  return 'home';
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(KEYS.settings);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const stalkerhekEnabled =
      typeof parsed.stalkerhekEnabled === 'boolean'
        ? parsed.stalkerhekEnabled
        : defaults.stalkerhekEnabled;
    const legacyId =
      typeof parsed.beinFavoriteCategoryId === 'string'
        ? parsed.beinFavoriteCategoryId.trim()
        : '';
    const seenIds = new Set<string>();
    const multiIds: string[] = [];
    if (Array.isArray(parsed.beinFavoriteCategoryIds)) {
      for (let i = 0; i < parsed.beinFavoriteCategoryIds.length; i++) {
        const id = String(parsed.beinFavoriteCategoryIds[i] || '').trim();
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          multiIds.push(id);
        }
      }
    }
    if (legacyId && !seenIds.has(legacyId)) {
      multiIds.push(legacyId);
    }
    return {
      playerEngine: 'web',
      stalkerhekEnabled,
      hlsModeEnabled:
        typeof parsed.hlsModeEnabled === 'boolean'
          ? parsed.hlsModeEnabled
          : defaults.hlsModeEnabled,
      matchSourceMode: 'bein_ar',
      beinFavoriteCategoryId: multiIds[0] || legacyId,
      beinFavoriteCategoryIds: multiIds,
      beinFavoriteCategoryName:
        typeof parsed.beinFavoriteCategoryName === 'string'
          ? parsed.beinFavoriteCategoryName.trim()
          : '',
      hideUnmatchedBeinMatches:
        typeof parsed.hideUnmatchedBeinMatches === 'boolean'
          ? parsed.hideUnmatchedBeinMatches
          : defaults.hideUnmatchedBeinMatches,
      starterTab: normalizeStarterTab(parsed.starterTab),
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues on older TV browsers
  }
}

export function loadPortals(): StalkerPortal[] {
  try {
    const raw = localStorage.getItem(KEYS.portals);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StalkerPortal[]) : [];
  } catch {
    return [];
  }
}

export function savePortals(portals: StalkerPortal[]): void {
  try {
    localStorage.setItem(KEYS.portals, JSON.stringify(portals));
  } catch {
    // Ignore storage errors
  }
}

export function loadPlaylists(): M3uPlaylist[] {
  try {
    const raw = localStorage.getItem(KEYS.playlists);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as M3uPlaylist[]) : [];
  } catch {
    return [];
  }
}

export function savePlaylists(playlists: M3uPlaylist[]): void {
  try {
    localStorage.setItem(KEYS.playlists, JSON.stringify(playlists));
  } catch {
    // Ignore storage errors
  }
}

export function loadFavorites(): StalkerFavorite[] {
  try {
    const raw = localStorage.getItem(KEYS.favorites);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as StalkerFavorite[]).filter(
      (f) => f && (f.mediaType === 'itv' || f.mediaType === 'vod') && f.item && (f.item.mediaType === 'itv' || f.item.mediaType === 'vod')
    );
  } catch {
    return [];
  }
}

export function saveFavorites(favorites: StalkerFavorite[]): void {
  try {
    localStorage.setItem(KEYS.favorites, JSON.stringify(favorites));
  } catch {
    // Ignore storage errors
  }
}

export function loadFavoriteCategories(): FavoriteCategory[] {
  try {
    const raw = localStorage.getItem(KEYS.favoriteCategories);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as FavoriteCategory[]).filter(
      (c) => c && (c.mediaType === 'itv' || c.mediaType === 'vod')
    );
  } catch {
    return [];
  }
}

export function saveFavoriteCategories(categories: FavoriteCategory[]): void {
  try {
    localStorage.setItem(KEYS.favoriteCategories, JSON.stringify(categories));
  } catch {
    // Ignore storage errors
  }
}

export function loadWatchProgressMap(): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(KEYS.watchProgress);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, WatchProgressEntry>) : {};
  } catch {
    return {};
  }
}

export function makeWatchProgressKey(portalId: string, itemId: string, seriesNumber?: number): string {
  return `${portalId}:${itemId}:${seriesNumber || 0}`;
}

export function saveWatchProgress(
  key: string,
  positionSec: number,
  durationSec: number
): void {
  if (!key || !Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 30) {
    return;
  }
  try {
    const map = loadWatchProgressMap();
    const ratio = positionSec / durationSec;
    if (positionSec < 10 || ratio >= 0.96) {
      delete map[key];
    } else {
      map[key] = {
        positionSec: Math.floor(positionSec),
        durationSec: Math.floor(durationSec),
        updatedAt: Date.now(),
      };
    }
    const keys = Object.keys(map);
    if (keys.length > MAX_WATCH_PROGRESS_ENTRIES) {
      keys
        .sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0))
        .slice(0, keys.length - MAX_WATCH_PROGRESS_ENTRIES)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(KEYS.watchProgress, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

const MATCH_SERVERS_STORAGE_KEY = 'zentv_webos_match_server_keys_v1';

export function loadSavedMatchServerKeys(): Record<string, string> {
  try {
    const raw = localStorage.getItem(MATCH_SERVERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function getSavedMatchServerKey(channelNumber: number): string | null {
  if (!Number.isFinite(channelNumber) || channelNumber < 1 || channelNumber > 9) return null;
  const map = loadSavedMatchServerKeys();
  const val = map[String(channelNumber)];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

export function setSavedMatchServerKey(channelNumber: number, stableKey: string): void {
  if (!Number.isFinite(channelNumber) || channelNumber < 1 || channelNumber > 9) return;
  const trimmed = String(stableKey || '').trim();
  if (!trimmed) return;
  try {
    const map = loadSavedMatchServerKeys();
    map[String(channelNumber)] = trimmed;
    localStorage.setItem(MATCH_SERVERS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues on older TV browsers
  }
}


