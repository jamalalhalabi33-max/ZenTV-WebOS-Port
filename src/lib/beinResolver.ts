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
const EXCLUDED_LANG_WORD_RE =
  /(?:^|[^a-zA-Z])(?:en|eng|english|fr|fra|fre|france|french|tr|turk|turkish)\d*(?:$|[^a-zA-Z])/i;

const URL_LIKE_SUBTITLE_RE =
  /(?:https?:\/\/|www\.|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/\S*)?|[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d{2,5}(?:\/\S*)?|[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*)/i;

const DISPLAY_SEPARATOR_RE = /[\u2013\u2014\u2015\u2212|¦_\u00B7\u2022/\\[\]{}()]+/g;
const DISPLAY_EDGE_PUNCT_RE = /^[-:.,;!?'`~*#]+|[-:.,;!?'`~*#]+$/g;
const DISPLAY_MULTI_SPACE_RE = /\s+/g;
const DISPLAY_STANDALONE_DASH_RE = /(^|\s)-+(?=\s|$)/g;
const DISPLAY_SEP_CHARS = '\u2013\u2014\u2015\u2212|¦_\u00B7\u2022/\\:-';

const ALWAYS_STRIP_DISPLAY_TOKENS = new Set([
  'tv', 'ucl', 'uel', 'uecl',
  'ar', 'ara', 'tr', 'tur', 'fr', 'fra', 'fre', 'en', 'eng', 'de', 'deu', 'ger',
  'es', 'spa', 'it', 'ita', 'pt', 'por', 'nl', 'nld', 'dut', 'ru', 'rus', 'pl', 'pol',
  'gr', 'ell', 'gre', 'uk', 'gb', 'us', 'sa', 'ae', 'eg', 'qa', 'ma', 'dz', 'tn',
  'kw', 'om', 'bh', 'jo', 'lb', 'iq', 'sy', 'ye', 'sd', 'ly', 'ps', 'ca', 'au',
  'br', 'mx', 'jp', 'kr', 'cn', 'se', 'dk', 'fi', 'ch', 'cz', 'sk', 'hu', 'ro',
  'bg', 'hr', 'rs', 'si', 'ua', 'kz', 'il', 'ir', 'pk', 'eu', 'int', 'ww', 'fa',
  'hi', 'ur', 'ku', 'sw', 'af', 'az', 'ka', 'hy', 'sr', 'bs', 'sq', 'mk', 'sl',
]);

const ALL_ISO_TWO_LETTER_CODES = new Set([
  'aa','ab','ad','ae','af','ag','ai','ak','al','am','an','ao','aq','ar','as','at','au','av','aw','ax','ay','az',
  'ba','bb','bd','be','bf','bg','bh','bi','bj','bl','bm','bn','bo','bq','br','bs','bt','bv','bw','by','bz',
  'ca','cc','cd','ce','cf','cg','ch','ci','ck','cl','cm','cn','co','cr','cs','cu','cv','cw','cx','cy','cz',
  'da','de','dj','dk','dm','do','dv','dz',
  'ec','ee','eg','eh','el','en','eo','er','es','et','eu',
  'fa','ff','fi','fj','fk','fm','fo','fr','fy',
  'ga','gb','gd','ge','gf','gg','gh','gi','gl','gm','gn','gp','gq','gr','gs','gt','gu','gw','gy',
  'ha','he','hi','hk','hm','hn','ho','hr','ht','hu','hy','hz',
  'ia','id','ie','ig','ii','ik','il','im','in','io','iq','ir','is','it','iu',
  'ja','je','jm','jo','jp','jv',
  'ka','ke','kg','kh','ki','kj','kk','kl','km','kn','ko','kp','kr','ks','ku','kv','kw','ky','kz',
  'la','lb','lc','lg','li','lk','ln','lo','lr','ls','lt','lu','lv','ly',
  'ma','mc','md','me','mf','mg','mh','mi','mk','ml','mm','mn','mo','mp','mq','mr','ms','mt','mu','mv','mw','mx','my','mz',
  'na','nb','nc','nd','ne','nf','ng','ni','nl','nn','no','np','nr','nu','nv','ny','nz',
  'oc','oj','om','or','os',
  'pa','pe','pf','pg','ph','pi','pk','pl','pm','pn','pr','ps','pt','pw','py',
  'qa','qu',
  're','rm','rn','ro','rs','ru','rw',
  'sa','sb','sc','sd','se','sg','sh','si','sj','sk','sl','sm','sn','so','sr','ss','st','su','sv','sw','sx','sy','sz',
  'ta','tc','td','te','tf','tg','th','ti','tj','tk','tl','tm','tn','to','tr','ts','tt','tv','tw','ty','tz',
  'ua','ug','uk','um','ur','us','uy','uz',
  'va','vc','ve','vg','vi','vn','vo','vu',
  'wa','wf','wo','ws','ww',
  'xh',
  'ye','yi','yo','yt',
  'za','zh','zm','zu','zw',
]);

export function sanitizeCategorySubtitle(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.indexOf('://') !== -1 || URL_LIKE_SUBTITLE_RE.test(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * 1:1 port of upstream BeinChannelResolver.kt `formatDisplayNameForUi`.
 * Produces a clean label strictly for frontend UI display (Match source picker &
 * in-player server list) without altering stored titles or backend matching keys.
 */
export function formatDisplayNameForUi(raw: string): string {
  const original = String(raw || '').trim();
  if (!original) return '';

  const borderedTokens = new Set<string>();
  const tokenRe = /[A-Za-z]{2,3}/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(original)) !== null) {
    const tok = m[0];
    if (tok.length !== 2) continue;
    const start = m.index;
    const end = start + tok.length;
    const leftChar = start > 0 ? original[start - 1] : ' ';
    const rightChar = end < original.length ? original[end] : ' ';
    const isLeftBound = start === 0 || DISPLAY_SEP_CHARS.indexOf(leftChar) !== -1 || /\s/.test(leftChar);
    const isRightBound = end === original.length || DISPLAY_SEP_CHARS.indexOf(rightChar) !== -1 || /\s/.test(rightChar);
    if (!isLeftBound || !isRightBound) continue;
    const leftSep = start === 0 || DISPLAY_SEP_CHARS.indexOf(leftChar) !== -1;
    const rightSep = end === original.length || DISPLAY_SEP_CHARS.indexOf(rightChar) !== -1;
    if (leftSep || rightSep) {
      borderedTokens.add(tok.toLowerCase());
    }
  }

  const replaced = original
    .replace(DISPLAY_SEPARATOR_RE, ' ')
    .replace(DISPLAY_STANDALONE_DASH_RE, '$1 ')
    .replace(/:/g, ' ');
  const cleanedNoSep = replaced
    .replace(DISPLAY_MULTI_SPACE_RE, ' ')
    .replace(DISPLAY_EDGE_PUNCT_RE, '')
    .trim();

  if (!cleanedNoSep) return original;

  const rawTokens = cleanedNoSep.split(' ').filter((t) => t.trim().length > 0);
  const kept: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const stripped = rawTokens[i].replace(DISPLAY_EDGE_PUNCT_RE, '');
    if (!stripped) continue;
    const lower = stripped.toLowerCase();
    const isUpperAscii = stripped.length === 2 && /^[A-Z]{2}$/.test(stripped);
    const shouldDrop =
      ALWAYS_STRIP_DISPLAY_TOKENS.has(lower) ||
      (lower.length === 2 && ALL_ISO_TWO_LETTER_CODES.has(lower) && (isUpperAscii || borderedTokens.has(lower)));
    if (!shouldDrop) {
      kept.push(stripped);
    }
  }

  const result = kept
    .join(' ')
    .replace(DISPLAY_MULTI_SPACE_RE, ' ')
    .replace(DISPLAY_EDGE_PUNCT_RE, '')
    .trim();

  return result || cleanedNoSep || original;
}

export function isExcludedLanguage(text: string): boolean {
  if (!text || !text.trim()) return false;
  const lower = text.toLowerCase();
  return (
    lower.indexOf('english') !== -1 ||
    lower.indexOf('french') !== -1 ||
    lower.indexOf('france') !== -1 ||
    lower.indexOf('turk') !== -1 ||
    EXCLUDED_LANG_WORD_RE.test(lower)
  );
}

/**
 * 1:1 port of MatchServerSpec.kt `selectInitialServer`.
 * Reuses the saved server key for this channel if still available; otherwise chooses
 * one randomly and signals the caller to persist it.
 */
export function selectInitialMatchServer<T>(
  servers: T[],
  savedStableKey: string | null | undefined,
  keyProvider: (item: T) => string,
  rng: () => number = Math.random
): { item: T; shouldPersist: boolean } | null {
  if (!servers || servers.length === 0) return null;
  const saved = String(savedStableKey || '').trim();
  if (saved) {
    for (let i = 0; i < servers.length; i++) {
      if (keyProvider(servers[i]) === saved) {
        return { item: servers[i], shouldPersist: false };
      }
    }
  }
  const picked =
    servers.length === 1
      ? servers[0]
      : servers[Math.min(servers.length - 1, Math.max(0, Math.floor(rng() * servers.length)))];
  return { item: picked, shouldPersist: true };
}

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
  if (includeLangCheck && isExcludedLanguage(lower)) {
    return true;
  }
  return false;
}

export function extractExplicitChannelNumber(rawName: string): number | null {
  if (!rawName || !rawName.trim()) return null;
  const normalized = normalizeArabicDigits(rawName);
  const withoutNoise = normalized.replace(NOISE_TOKEN_RE, ' ');
  // Strip trailing/inline server tags (S1, S2, Server 1, Backup 2, Link 3) so they never masquerade as channel numbers
  const cleaned = withoutNoise.replace(SERVER_SUFFIX_RE, ' ');

  const anchored = cleaned.match(BEIN_ANCHORED_NUMBER_MATCH)?.[1];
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

const BEIN_ANCHORED_NUMBER_MATCH = BEIN_ANCHORED_NUM_RE;

/**
 * 1:1 port of upstream BeinChannelResolver.kt `pickAllChannelsForNumber`.
 * Returns ALL channels/servers corresponding to `beIN SPORTS [channelNumber]` (1..9)
 * inside the best matching tier, preserving original list order and excluding EN/FR/TR channels.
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
      !isVariantOrNonMatch(rawName.toLowerCase(), true) &&
      extractExplicitChannelNumber(rawName) === channelNumber
    );
  });

  if (explicitMatches.length > 0) {
    const tier1 = explicitMatches.filter((item) =>
      isBeinBrand(nameProvider(item).toLowerCase())
    );
    if (tier1.length > 0) return tier1;
    return explicitMatches;
  }

  const targetIdx = channelNumber - 1;
  if (targetIdx >= 0 && targetIdx < items.length) {
    const positional = items[targetIdx];
    const rawName = nameProvider(positional);
    const explicit = extractExplicitChannelNumber(rawName);
    if (explicit === null && !isVariantOrNonMatch(rawName.toLowerCase(), true)) {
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
