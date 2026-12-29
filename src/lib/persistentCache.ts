import type {
  BeinScheduleEntry,
  MatchSourceMode,
  SportMatch,
  StalkerCategory,
  StalkerMediaItem,
} from '../types';
import {
  getLatestDaily2amCutoffMs,
  getLatestDaily2pmCutoffMs,
  shouldClearBeinEpgFor2amCutoff,
  shouldClearMatchesFor2pmCutoff,
} from './matchesSchedule';
import {
  MATCH_LOGO_CACHE_KEY_SUFFIX,
  isTransparentMatchLogoUrl,
  polishLogoBlobToDataUrl,
} from './matchLogoPolish';

const DB_NAME = 'zentv_cache_v1';
const DB_VERSION = 2;
const STORE_CATEGORIES = 'categories';
const STORE_LISTS = 'lists';
const STORE_MATCHES = 'matches';
const STORE_LOGOS = 'logos';
const STORE_STREAMS = 'streams';
const CLEANUP_CUTOFF_LS_KEY = 'zentv_matches_cleanup_cutoff_v1';
const BEIN_EPG_CUTOFF_LS_KEY = 'zentv_bein_epg_cleanup_cutoff_v1';
const MATCHES_RECORD_KEY = 'daily';
const MAX_LOGO_PREFETCH_CONCURRENCY = 4;

export type LogoScope = 'channel' | 'team';

export interface CachedListEntry {
  items: StalkerMediaItem[];
  totalItems: number;
  updatedAt: number;
}

export interface CachedMatchesEntry {
  matches: SportMatch[];
  fetchedAt: number;
  lastCleanupCutoffMs: number;
  sourceMode: MatchSourceMode;
}

interface StoredLogoRecord {
  key: string;
  scope: LogoScope;
  url: string;
  dataUrl: string;
  updatedAt: number;
}

export interface CachedStreamEntry {
  key: string;
  upstreamUrl: string;
  streamKind: 'hls' | 'mpegts' | 'file';
  cmd: string;
  updatedAt: number;
}

// Synchronous hot in-memory mirrors so cached categories/lists/logos/streams render & resolve on frame 0
const memCategories = new Map<string, StalkerCategory[]>();
const memLists = new Map<string, CachedListEntry>();
const memChannelLogos = new Map<string, string>();
const memTeamLogos = new Map<string, string>();
const memStreams = new Map<string, CachedStreamEntry>();
const inflightLogos = new Map<string, Promise<string | null>>();

let dbPromise: Promise<IDBDatabase | null> | null = null;
let hydratedChannel = false;
let hydratedTeam = false;
let hydratedStreams = false;

function getLogoMap(scope: LogoScope): Map<string, string> {
  return scope === 'team' ? memTeamLogos : memChannelLogos;
}

function makeLogoKey(scope: LogoScope, url: string): string {
  return `${scope}|${url}`;
}

function readLsCutoff(): number | null {
  try {
    const raw = localStorage.getItem(CLEANUP_CUTOFF_LS_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeLsCutoff(cutoffMs: number): void {
  try {
    localStorage.setItem(CLEANUP_CUTOFF_LS_KEY, String(cutoffMs));
  } catch {
    // Ignore storage quota errors
  }
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CATEGORIES)) {
          db.createObjectStore(STORE_CATEGORIES);
        }
        if (!db.objectStoreNames.contains(STORE_LISTS)) {
          db.createObjectStore(STORE_LISTS);
        }
        if (!db.objectStoreNames.contains(STORE_MATCHES)) {
          db.createObjectStore(STORE_MATCHES);
        }
        if (!db.objectStoreNames.contains(STORE_LOGOS)) {
          db.createObjectStore(STORE_LOGOS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_STREAMS)) {
          db.createObjectStore(STORE_STREAMS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  return openCacheDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve((req.result as T) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

function idbPut(storeName: string, key: string | null, value: unknown): Promise<void> {
  return openCacheDb().then((db) => {
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        if (key === null) {
          store.put(value);
        } else {
          store.put(value, key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

function idbDelete(storeName: string, key: string): Promise<void> {
  return openCacheDb().then((db) => {
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Categories Cache
// ---------------------------------------------------------------------------

export function getCachedCategoriesSync(key: string): StalkerCategory[] | null {
  return memCategories.get(key) || null;
}

export async function getCachedCategories(key: string): Promise<StalkerCategory[] | null> {
  const mem = memCategories.get(key);
  if (mem && mem.length > 0) return mem;
  const stored = await idbGet<{ categories: StalkerCategory[]; updatedAt: number }>(
    STORE_CATEGORIES,
    key
  );
  if (stored && Array.isArray(stored.categories) && stored.categories.length > 0) {
    memCategories.set(key, stored.categories);
    return stored.categories;
  }
  return null;
}

export function saveCachedCategories(key: string, categories: StalkerCategory[]): void {
  if (!categories || categories.length === 0) return;
  memCategories.set(key, categories);
  void idbPut(STORE_CATEGORIES, key, { categories, updatedAt: Date.now() });
}

// ---------------------------------------------------------------------------
// Full Category Lists Cache
// ---------------------------------------------------------------------------

export function makePortalCategoryCacheKey(
  portalId: string,
  mediaType: string,
  categoryId: string
): string {
  return `portal:${portalId}:${mediaType}:${categoryId}`;
}

export function makeFavoriteCategoryCacheKey(favCategoryId: string): string {
  return `favcat:${favCategoryId}`;
}

export function getCachedListSync(key: string): CachedListEntry | null {
  return memLists.get(key) || null;
}

export async function getCachedList(key: string): Promise<CachedListEntry | null> {
  const mem = memLists.get(key);
  if (mem && mem.items.length > 0) return mem;
  const stored = await idbGet<CachedListEntry>(STORE_LISTS, key);
  if (stored && Array.isArray(stored.items) && stored.items.length > 0) {
    memLists.set(key, stored);
    return stored;
  }
  return null;
}

export function saveCachedList(key: string, items: StalkerMediaItem[], totalItems: number): void {
  const entry: CachedListEntry = {
    items,
    totalItems: Math.max(totalItems, items.length),
    updatedAt: Date.now(),
  };
  memLists.set(key, entry);
  void idbPut(STORE_LISTS, key, entry);
}

export function deleteCachedList(key: string): void {
  memLists.delete(key);
  void idbDelete(STORE_LISTS, key);
}

// ---------------------------------------------------------------------------
// Persistent Stream URL Cache (original upstream URLs — proxy/HLS still wrap them!)
// ---------------------------------------------------------------------------

export function makeStreamCacheKey(
  portalId: string,
  mediaType: string,
  itemId: string,
  seriesNumber?: number
): string {
  return `${portalId}|${mediaType}|${itemId}|${seriesNumber || 0}`;
}

/**
 * Pure check ensuring only real external HTTP(S) upstream stream URLs are cached —
 * never ephemeral localhost proxy URLs or relative `/api/...` session routes.
 */
export function isCacheableUpstreamUrl(url: string | null | undefined): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (!/^https?:\/\//i.test(clean)) return false;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|\/|$)/i.test(clean)) return false;
  return true;
}

export async function hydrateCachedStreams(): Promise<void> {
  if (hydratedStreams) return;
  hydratedStreams = true;
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_STREAMS, 'readonly');
      const req = tx.objectStore(STORE_STREAMS).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as CachedStreamEntry | undefined;
        if (val && val.key && isCacheableUpstreamUrl(val.upstreamUrl)) {
          memStreams.set(val.key, val);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getCachedStreamUrlSync(key: string): CachedStreamEntry | null {
  return memStreams.get(key) || null;
}

export async function getCachedStreamUrl(key: string): Promise<CachedStreamEntry | null> {
  const mem = memStreams.get(key);
  if (mem && isCacheableUpstreamUrl(mem.upstreamUrl)) return mem;
  const stored = await idbGet<CachedStreamEntry>(STORE_STREAMS, key);
  if (stored && isCacheableUpstreamUrl(stored.upstreamUrl)) {
    memStreams.set(key, stored);
    return stored;
  }
  return null;
}

export function saveCachedStreamUrl(params: {
  key: string;
  upstreamUrl: string | null | undefined;
  streamKind: 'hls' | 'mpegts' | 'file';
  cmd: string;
}): void {
  const clean = String(params.upstreamUrl || '').trim();
  if (!isCacheableUpstreamUrl(clean)) return;
  const entry: CachedStreamEntry = {
    key: params.key,
    upstreamUrl: clean,
    streamKind: params.streamKind,
    cmd: params.cmd,
    updatedAt: Date.now(),
  };
  memStreams.set(params.key, entry);
  void idbPut(STORE_STREAMS, null, entry);
}

export function deleteCachedStreamUrl(key: string): void {
  memStreams.delete(key);
  void idbDelete(STORE_STREAMS, key);
}

// ---------------------------------------------------------------------------
// Persistent Logos Cache (channel & team scopes)
// ---------------------------------------------------------------------------

export function getCachedLogoSync(
  url: string | null | undefined,
  scope: LogoScope = 'channel'
): string | null {
  if (!url) return null;
  if (url.startsWith('data:') || url.startsWith('./')) return url;
  return getLogoMap(scope).get(url) || null;
}

/**
 * Loads all persisted logos for the given scope into the synchronous in-memory Map
 * so rendering frames never re-download images or flash placeholders.
 */
export async function hydrateCachedLogos(scope: LogoScope): Promise<void> {
  if (scope === 'channel' && hydratedChannel) return;
  if (scope === 'team' && hydratedTeam) return;
  if (scope === 'channel') hydratedChannel = true;
  else hydratedTeam = true;

  const db = await openCacheDb();
  if (!db) return;
  const map = getLogoMap(scope);

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_LOGOS, 'readonly');
      const req = tx.objectStore(STORE_LOGOS).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as StoredLogoRecord | undefined;
        if (val && val.scope === scope && val.url && val.dataUrl) {
          map.set(val.url, val.dataUrl);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(typeof reader.result === 'string' ? reader.result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Resolves a logo URL from memory/IndexedDB first; downloads & caches it ONCE if absent.
 * Never re-downloads an already cached logo URL.
 */
export function resolveAndCacheLogo(
  url: string | null | undefined,
  scope: LogoScope = 'channel'
): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  if (url.startsWith('data:') || url.startsWith('./')) return Promise.resolve(url);

  const map = getLogoMap(scope);
  const mem = map.get(url);
  if (mem) return Promise.resolve(mem);

  const key = makeLogoKey(scope, url);
  const existing = inflightLogos.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    // 1. Check IndexedDB before touching the network
    const stored = await idbGet<StoredLogoRecord>(STORE_LOGOS, key);
    if (stored && stored.dataUrl) {
      map.set(url, stored.dataUrl);
      return stored.dataUrl;
    }

    // 2. Fetch once and persist as data URL (Chromium 68 safe)
    try {
      const res = await fetch(url, { method: 'GET' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size === 0 || blob.size > 2 * 1024 * 1024) return null;
      if (blob.type && blob.type.indexOf('image/') !== 0 && blob.type.indexOf('application/octet-stream') !== 0) {
        return null;
      }
      const dataUrl = await blobToDataUrl(blob);
      if (!dataUrl) return null;
      map.set(url, dataUrl);
      const record: StoredLogoRecord = {
        key,
        scope,
        url,
        dataUrl,
        updatedAt: Date.now(),
      };
      await idbPut(STORE_LOGOS, null, record);
      return dataUrl;
    } catch {
      return null;
    } finally {
      inflightLogos.delete(key);
    }
  })();

  inflightLogos.set(key, task);
  return task;
}

export function makePolishedTeamLogoKey(rawOrProxiedUrl: string): string {
  return `${rawOrProxiedUrl}${MATCH_LOGO_CACHE_KEY_SUFFIX}`;
}

export function getCachedPolishedTeamLogoSync(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('./')) return rawUrl;
  return memTeamLogos.get(makePolishedTeamLogoKey(rawUrl)) || null;
}

/**
 * Resolves a team crest from memory/IndexedDB under versioned `#zen_match_v3s` key;
 * downloads once, strips solid white boxes (when not from football-logos.cc),
 * adds white contour halo to dark/monochrome crests, and persists the processed PNG data URL.
 */
export function resolveAndCachePolishedTeamLogo(
  proxiedUrl: string | null | undefined,
  rawUrl: string | null | undefined
): Promise<string | null> {
  if (!proxiedUrl || !rawUrl) return Promise.resolve(null);
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('./')) return Promise.resolve(rawUrl);

  const versionedUrl = makePolishedTeamLogoKey(rawUrl);
  const mem = memTeamLogos.get(versionedUrl);
  if (mem) return Promise.resolve(mem);

  const key = makeLogoKey('team', versionedUrl);
  const existing = inflightLogos.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const stored = await idbGet<StoredLogoRecord>(STORE_LOGOS, key);
    if (stored && stored.dataUrl) {
      memTeamLogos.set(versionedUrl, stored.dataUrl);
      return stored.dataUrl;
    }

    try {
      const res = await fetch(proxiedUrl, { method: 'GET' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size === 0 || blob.size > 3 * 1024 * 1024) return null;
      if (
        blob.type &&
        blob.type.indexOf('image/') !== 0 &&
        blob.type.indexOf('application/octet-stream') !== 0
      ) {
        return null;
      }
      const stripWhiteBox = !isTransparentMatchLogoUrl(rawUrl);
      const dataUrl = await polishLogoBlobToDataUrl(blob, stripWhiteBox);
      if (!dataUrl) return null;
      memTeamLogos.set(versionedUrl, dataUrl);
      const record: StoredLogoRecord = {
        key,
        scope: 'team',
        url: versionedUrl,
        dataUrl,
        updatedAt: Date.now(),
      };
      await idbPut(STORE_LOGOS, null, record);
      return dataUrl;
    } catch {
      return null;
    } finally {
      inflightLogos.delete(key);
    }
  })();

  inflightLogos.set(key, task);
  return task;
}

/**
 * Background logo pre-cacher with strict concurrency cap so scrolling stays silky-smooth.
 * Automatically skips URLs already present in memory/IndexedDB.
 */
export function prefetchLogos(urls: Array<string | null | undefined>, scope: LogoScope): void {
  const map = getLogoMap(scope);
  const queue: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    if (!u || u.startsWith('data:') || u.startsWith('./')) continue;
    if (map.has(u) || seen.has(u)) continue;
    seen.add(u);
    queue.push(u);
  }
  if (queue.length === 0) return;

  let idx = 0;
  const workerCount = Math.min(MAX_LOGO_PREFETCH_CONCURRENCY, queue.length);
  for (let w = 0; w < workerCount; w++) {
    const runNext = () => {
      if (idx >= queue.length) return;
      const nextUrl = queue[idx++];
      void resolveAndCacheLogo(nextUrl, scope).finally(runNext);
    };
    runNext();
  }
}

// ---------------------------------------------------------------------------
// Matches Cache & Daily 2:00 PM Local-Time Cleanup
// ---------------------------------------------------------------------------

export async function getCachedMatches(): Promise<CachedMatchesEntry | null> {
  return idbGet<CachedMatchesEntry>(STORE_MATCHES, MATCHES_RECORD_KEY);
}

export async function saveCachedMatches(
  matches: SportMatch[],
  sourceMode: MatchSourceMode,
  nowMs = Date.now()
): Promise<void> {
  const cutoff = getLatestDaily2pmCutoffMs(nowMs);
  writeLsCutoff(cutoff);
  const entry: CachedMatchesEntry = {
    matches,
    fetchedAt: nowMs,
    lastCleanupCutoffMs: cutoff,
    sourceMode,
  };
  await idbPut(STORE_MATCHES, MATCHES_RECORD_KEY, entry);
}

async function clearTeamLogosOnly(): Promise<void> {
  memTeamLogos.clear();
  inflightLogos.forEach((_v, k) => {
    if (k.startsWith('team|')) inflightLogos.delete(k);
  });

  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_LOGOS, 'readwrite');
      const store = tx.objectStore(STORE_LOGOS);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const val = cursor.value as StoredLogoRecord | undefined;
        if (val && val.scope === 'team') {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveCachedMatchesDaily(
  matches: SportMatch[],
  sourceMode: MatchSourceMode = 'bein_ar',
  nowMs = Date.now()
): Promise<void> {
  const cutoff = getLatestDaily2amCutoffMs(nowMs);
  writeLsCutoff(cutoff);
  writeBeinEpgLsCutoff(cutoff);
  const entry: CachedMatchesEntry = {
    matches,
    fetchedAt: nowMs,
    lastCleanupCutoffMs: cutoff,
    sourceMode,
  };
  await idbPut(STORE_MATCHES, MATCHES_RECORD_KEY, entry);
}

/**
 * Checks whether local 2:00 AM has passed since the last cleanup.
 * When it has: deletes ONLY cached matches and polished team logos (leaving favorite channel logos intact),
 * updates the recorded cutoff, and returns `true` so callers fetch fresh matches & logos.
 */
export async function clearTeamLogosAndMatchesIfPast2am(nowMs = Date.now()): Promise<boolean> {
  const lsCutoff = Math.max(readLsCutoff() || 0, readBeinEpgLsCutoff() || 0);
  const stored = await getCachedMatches();
  const lastCutoff = Math.max(lsCutoff, stored?.lastCleanupCutoffMs || 0);

  if (!shouldClearBeinEpgFor2amCutoff(lastCutoff || null, nowMs)) {
    return false;
  }

  await clearTeamLogosOnly();
  await Promise.all([
    idbDelete(STORE_MATCHES, MATCHES_RECORD_KEY),
    idbDelete(STORE_MATCHES, BEIN_EPG_RECORD_KEY),
  ]);
  const newCutoff = getLatestDaily2amCutoffMs(nowMs);
  writeLsCutoff(newCutoff);
  writeBeinEpgLsCutoff(newCutoff);
  return true;
}

/**
 * Checks whether local 2:00 PM has passed since the last cleanup.
 * When it has: deletes ONLY cached matches and team logos (leaving favorite channel logos intact),
 * updates the recorded cutoff, and returns `true` so callers immediately fetch fresh matches & logos.
 */
export async function clearTeamLogosAndMatchesIfPast2pm(nowMs = Date.now()): Promise<boolean> {
  const lsCutoff = readLsCutoff();
  const stored = await getCachedMatches();
  const lastCutoff = stored?.lastCleanupCutoffMs || lsCutoff;

  if (!shouldClearMatchesFor2pmCutoff(lastCutoff, nowMs)) {
    return false;
  }

  await clearTeamLogosOnly();
  await idbDelete(STORE_MATCHES, MATCHES_RECORD_KEY);
  const newCutoff = getLatestDaily2pmCutoffMs(nowMs);
  writeLsCutoff(newCutoff);
  return true;
}

// ---------------------------------------------------------------------------
// beIN EPG Schedule & Match-to-Channel Map Cache (Daily 2:00 AM Local Expiry)
// ---------------------------------------------------------------------------

export interface CachedBeinEpgEntry {
  entries: BeinScheduleEntry[];
  channelMap: Record<string, number>;
  source?: string;
  fetchedAt: number;
  lastCleanupCutoffMs: number;
}

const BEIN_EPG_RECORD_KEY = 'bein_epg_daily';

function readBeinEpgLsCutoff(): number | null {
  try {
    const raw = localStorage.getItem(BEIN_EPG_CUTOFF_LS_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeBeinEpgLsCutoff(cutoffMs: number): void {
  try {
    localStorage.setItem(BEIN_EPG_CUTOFF_LS_KEY, String(cutoffMs));
  } catch {
    // Ignore storage quota errors
  }
}

export async function getCachedBeinEpg(): Promise<CachedBeinEpgEntry | null> {
  return idbGet<CachedBeinEpgEntry>(STORE_MATCHES, BEIN_EPG_RECORD_KEY);
}

export async function saveCachedBeinEpg(
  entries: BeinScheduleEntry[],
  channelMap: Record<string, number>,
  nowMs = Date.now(),
  source?: string
): Promise<void> {
  const cutoff = getLatestDaily2amCutoffMs(nowMs);
  writeBeinEpgLsCutoff(cutoff);
  const record: CachedBeinEpgEntry = {
    entries,
    channelMap,
    source,
    fetchedAt: nowMs,
    lastCleanupCutoffMs: cutoff,
  };
  await idbPut(STORE_MATCHES, BEIN_EPG_RECORD_KEY, record);
}

/**
 * Checks whether local 2:00 AM has passed since the last beIN EPG cleanup.
 * On LG webOS background processes are restricted, so callers run this on app open,
 * resume (visibilitychange), entering Matches, and via an in-session 2:00 AM timer.
 */
export async function clearBeinEpgCacheIfPast2am(nowMs = Date.now()): Promise<boolean> {
  const lsCutoff = readBeinEpgLsCutoff();
  const cached = await getCachedBeinEpg();
  const lastCutoff = Math.max(lsCutoff || 0, cached?.lastCleanupCutoffMs || 0);

  if (!shouldClearBeinEpgFor2amCutoff(lastCutoff || null, nowMs)) {
    return false;
  }

  await Promise.all([
    idbDelete(STORE_MATCHES, BEIN_EPG_RECORD_KEY),
    // Clean up legacy split cache keys if present from older builds
    idbDelete(STORE_MATCHES, 'bein_epg_standard'),
    idbDelete(STORE_MATCHES, 'bein_epg_alternative'),
  ]);
  writeBeinEpgLsCutoff(getLatestDaily2amCutoffMs(nowMs));
  return true;
}
