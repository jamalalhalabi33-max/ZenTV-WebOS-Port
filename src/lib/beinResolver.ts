import type {
  FavoriteCategory,
  ResolvedBeinServer,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { fetchOrderedList } from './api';
import { normalizeArabicDigits } from './beinMatcher';

const NOISE_TOKEN_RE =
  /\b(?:4k|8k|uhd|fhd|hd|sd|hevc|h264|h265|x264|x265|60fps|50fps|30fps|1080p|720p|2160p|raw|low)\b/gi;
const SERVER_SUFFIX_RE =
  /\b(?:server|backup|link|srv|feed|source|s)\s*[-_:#]?\s*[0-9]{1,2}\b/gi;
const BEIN_ANCHORED_NUM_RE =
  /(?:bein|بي\s*ان|بين|sports?|سبورت)\s*(?:sports?|سبورت)?\s*[-–:|#]*\s*([1-9][0-9]?)(?!\d)/i;
const EXPLICIT_NUM_RE = /(?:^|[^\d])([1-9][0-9]?)(?!\d)/g;
const EXCLUDED_LANG_WORD_RE = /\b(?:en|fr|tr)\b/i;

const CATEGORY_CACHE_TTL_MS = 10 * 60_000;
const categoryItemsCache = new Map<string, { items: StalkerMediaItem[]; fetchedAt: number }>();

export function invalidateBeinCategoryCache(favCategoryId?: string): void {
  if (favCategoryId) categoryItemsCache.delete(favCategoryId);
  else categoryItemsCache.clear();
}

function isBeinBrand(lower: string): boolean {
  return lower.includes('bein') || lower.includes('بي ان') || lower.includes('بين');
}

function isVariantOrNonMatch(lower: string, includeLangCheck: boolean): boolean {
  if (
    lower.includes('max') ||
    lower.includes('xtra') ||
    lower.includes('extra') ||
    lower.includes('news') ||
    lower.includes('global') ||
    lower.includes('afc') ||
    lower.includes('nba')
  ) {
    return true;
  }
  if (includeLangCheck) {
    if (
      lower.includes('english') ||
      lower.includes('french') ||
      lower.includes('turk') ||
      EXCLUDED_LANG_WORD_RE.test(lower)
    ) {
      return true;
    }
  }
  return false;
}

export function extractExplicitChannelNumber(rawName: string): number | null {
  if (!rawName || !rawName.trim()) return null;
  const normalized = normalizeArabicDigits(rawName);
  const withoutNoise = normalized.replace(NOISE_TOKEN_RE, ' ');
  // Strip trailing/inline server tags (S1, S2, Server 1, Backup 2, Link 3) so they never masquerade as channel numbers
  const cleaned = withoutNoise.replace(SERVER_SUFFIX_RE, ' ');

  const anchored = cleaned.match(BEIN_ANCHORED_NUM_RE)?.[1];
  if (anchored) {
    const n = Number(anchored);
    if (n >= 1 && n <= 25) return n;
  }

  const nums: number[] = [];
  EXPLICIT_NUM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EXPLICIT_NUM_RE.exec(cleaned)) !== null) {
    const n = Number(match[1]);
    if (n >= 1 && n <= 25) nums.push(n);
  }
  return nums.length > 0 ? nums[nums.length - 1] : null;
}

/**
 * 1:1 port of upstream BeinChannelResolver.kt `pickAllChannelsForNumber`.
 * Returns ALL channels/servers corresponding to `beIN SPORTS [channelNumber]` (1..9)
 * inside the best matching tier, preserving original list order.
 */
export function pickAllChannelsForNumber<T>(
  items: T[],
  channelNumber: number,
  nameProvider: (item: T) => string
): T[] {
  if (!items.length || channelNumber < 1 || channelNumber > 9) return [];

  const explicitMatches = items.filter((item) => {
    const rawName = nameProvider(item);
    return (
      !isVariantOrNonMatch(rawName.toLowerCase(), false) &&
      extractExplicitChannelNumber(rawName) === channelNumber
    );
  });

  if (explicitMatches.length > 0) {
    const tier1 = explicitMatches.filter((item) => {
      const lower = nameProvider(item).toLowerCase();
      return isBeinBrand(lower) && !isVariantOrNonMatch(lower, true);
    });
    if (tier1.length > 0) return tier1;

    const tier2 = explicitMatches.filter((item) =>
      isBeinBrand(nameProvider(item).toLowerCase())
    );
    if (tier2.length > 0) return tier2;

    return explicitMatches;
  }

  const targetIdx = channelNumber - 1;
  if (targetIdx >= 0 && targetIdx < items.length) {
    const positional = items[targetIdx];
    const rawName = nameProvider(positional);
    const explicit = extractExplicitChannelNumber(rawName);
    if (explicit === null && !isVariantOrNonMatch(rawName.toLowerCase(), false)) {
      return [positional];
    }
  }

  return [];
}

export function pickChannelForNumber<T>(
  items: T[],
  channelNumber: number,
  nameProvider: (item: T) => string
): T | null {
  return pickAllChannelsForNumber(items, channelNumber, nameProvider)[0] || null;
}

export function getEffectiveBeinCategoryIds(params: {
  beinFavoriteCategoryIds?: string[];
  beinFavoriteCategoryId?: string;
}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const rawList = Array.isArray(params.beinFavoriteCategoryIds)
    ? params.beinFavoriteCategoryIds
    : [];
  for (let i = 0; i < rawList.length; i++) {
    const id = String(rawList[i] || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  const single = String(params.beinFavoriteCategoryId || '').trim();
  if (single && !seen.has(single)) {
    out.push(single);
  }
  return out;
}

export async function loadFavoriteLiveCategoryChannels(
  favCategory: FavoriteCategory,
  portal: StalkerPortal
): Promise<{ items: StalkerMediaItem[]; updatedPortal: StalkerPortal }> {
  const cached = categoryItemsCache.get(favCategory.id);
  if (cached && Date.now() - cached.fetchedAt < CATEGORY_CACHE_TTL_MS && cached.items.length > 0) {
    return { items: cached.items, updatedPortal: portal };
  }

  const collected: StalkerMediaItem[] = [];
  const seen = new Set<string>();
  let currentPortal = portal;
  const maxPages = 5;

  for (let page = 1; page <= maxPages && collected.length < 400; page++) {
    const { result, portal: nextPortal } = await fetchOrderedList({
      portal: currentPortal,
      mediaType: 'itv',
      categoryId: favCategory.categoryId || '*',
      page,
    });
    currentPortal = nextPortal;
    if (!result.items.length) break;

    let added = 0;
    for (const item of result.items) {
      if (item.kind !== 'channel') continue;
      const key = `${item.id}:${item.cmd}`;
      if (!seen.has(key)) {
        seen.add(key);
        collected.push(item);
        added++;
      }
    }
    if (!result.hasMore || added === 0) break;
  }

  if (collected.length > 0) {
    categoryItemsCache.set(favCategory.id, { items: collected, fetchedAt: Date.now() });
  }
  return { items: collected, updatedPortal: currentPortal };
}

export async function resolveBeinServersForChannel(params: {
  selectedCategoryIds: string[];
  channelNumber: number;
  favoriteCategories: FavoriteCategory[];
  portals: StalkerPortal[];
}): Promise<ResolvedBeinServer[]> {
  const { selectedCategoryIds, channelNumber, favoriteCategories, portals } = params;
  if (!selectedCategoryIds.length || channelNumber < 1 || channelNumber > 9) return [];

  const matchedCats: Array<{ cat: FavoriteCategory; portal: StalkerPortal }> = [];
  for (let i = 0; i < selectedCategoryIds.length; i++) {
    const catId = selectedCategoryIds[i];
    const favCat = favoriteCategories.find(
      (c) => c.id === catId && c.mediaType === 'itv' && !c.isCustomFolder
    );
    if (!favCat) continue;
    const portal = portals.find((p) => p.id === favCat.portalId);
    if (!portal) continue;
    matchedCats.push({ cat: favCat, portal });
  }
  if (!matchedCats.length) return [];

  const loaded = await Promise.all(
    matchedCats.map(async ({ cat, portal }) => {
      try {
        const { items, updatedPortal } = await loadFavoriteLiveCategoryChannels(cat, portal);
        const pickedList = pickAllChannelsForNumber(items, channelNumber, (it) => it.name);
        if (!pickedList.length) return null;
        return { cat, updatedPortal, pickedList, items };
      } catch {
        return null;
      }
    })
  );

  const servers: ResolvedBeinServer[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < loaded.length; i++) {
    const entry = loaded[i];
    if (!entry) continue;
    for (let j = 0; j < entry.pickedList.length; j++) {
      const picked = entry.pickedList[j];
      const dedupeKey = `${entry.cat.id}|${picked.id}|${picked.cmd}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      const num = servers.length + 1;
      const baseLabel = entry.pickedList.length > 1
        ? `${entry.cat.title} • ${picked.name}`
        : entry.cat.title;
      servers.push({
        id: `${entry.cat.id}:${picked.id}`,
        label: `S${num} • ${baseLabel}`,
        categoryId: entry.cat.id,
        categoryTitle: entry.cat.title,
        portal: entry.updatedPortal,
        item: picked,
        playlist: entry.items,
      });
    }
  }
  return servers;
}

export async function resolveBeinChannelTarget(params: {
  selectedCategoryId: string;
  channelNumber: number;
  favoriteCategories: FavoriteCategory[];
  portals: StalkerPortal[];
}): Promise<{
  portal: StalkerPortal;
  item: StalkerMediaItem;
  playlist: StalkerMediaItem[];
} | null> {
  const servers = await resolveBeinServersForChannel({
    selectedCategoryIds: params.selectedCategoryId ? [params.selectedCategoryId] : [],
    channelNumber: params.channelNumber,
    favoriteCategories: params.favoriteCategories,
    portals: params.portals,
  });
  if (!servers.length) return null;
  const first = servers[0];
  return {
    portal: first.portal,
    item: first.item,
    playlist: first.playlist,
  };
}
