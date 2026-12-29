import type { MatchLiveStatusSnapshot, SportMatch } from '../src/types.ts';
import {
  FOOTBALL_LOGOS_CATALOG_URLS,
  type FootballLogoCatalogIndex,
  loadFootballLogosCatalogFromJson,
  normalizeLogoTeamText,
  resolveFootballLogoUrl,
} from '../src/lib/footballLogosCc.ts';
import { computeNext02AmLocalMs } from './beinSchedule.ts';

export const BEIN_OPTA_CHANNELS_URL =
  'https://www.beinsports.com/api/opta/tv-channel?region=en-mena';
export const BEIN_OPTA_EVENTS_URL = 'https://www.beinsports.com/api/opta/tv-event';
export const ESPN_SCOREBOARD_URL =
  'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard';
export const PRIMARY_XMLTV_URLS = [
  'https://al7omed.github.io/bein-epg/guide.xml',
  'https://raw.githubusercontent.com/al7omed/bein-epg/main/docs/guide.xml',
];

const DIRECT_OPTA_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DIRECT_MIN_FULL_MATCH_MINUTES = 90;
const DIRECT_MAX_FULL_MATCH_MINUTES = 420;
const EMPTY_DIRECT_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const KICKOFF_MATCH_BEFORE_MS = 20 * 60_000;
const KICKOFF_MATCH_AFTER_MS = 90 * 60_000;
const EARLY_LIVE_WINDOW_MS = 90_000;
const LIVE_WINDOW_MS = 130 * 60_000;

const NON_FOOTBALL_KEYWORDS = [
  'studio', 'highlights', 'highlight', 'magazine', 'preview', 'review', 'replay', 'rerun',
  'documentary', 'special', 'press conference', 'news', 'top 10', 'goals of', 'show',
  'tennis', 'wta', 'atp', 'open 202', 'basketball', 'nba', 'euroleague', 'formula 1', 'f1',
  'nfl', 'american football', 'rugby', 'handball', 'volleyball', 'snooker', 'golf', 'pga',
  'cycling', 'motogp', 'darts', 'swimming', 'boxing', 'ufc', 'mma', 'cricket', 'nhl',
  'hockey', 'baseball', 'mlb', 'squash', 'badminton', 'table tennis',
  'practice 1', 'practice 2', 'practice 3', 'qualifying',
  'sabalenka', 'alcaraz', 'djokovic', 'rybakina', 'zverev', 'shelton', 'sinner', 'swiatek',
];

const PRIMARY_TEAM_SPLIT_PATTERNS = [
  /\s+(?:ضد|أمام|امام|في مواجهة|x|vs\.?|v\.?)\s+/i,
  /\s*×\s*/,
];

const TEAM_LIVE_PREFIX_RE = /^(?:بث مباشر|مباشر|مباراة|match|live)\s*[:\-–—|]*\s*/i;
const TEAM_COLON_PREFIX_RE = /^[^:|\-–—]{2,48}[:|]\s*(.+)$/;
const JAMMED_LEAGUE_SPLIT_RE = /\s+-(?=[A-Za-z])/;
const TRAILING_COMP_SPLIT_RE = /\s+(?:[-–—|])\s+/;

export interface DirectBeinEntry {
  homeName: string;
  awayName: string;
  rawHomeName: string;
  rawAwayName: string;
  channelNumber: number;
  startEpochMs: number;
  stopEpochMs: number;
  rawTitle: string;
  leagueName: string;
  espnState?: string;
  homeScore?: string | null;
  awayScore?: string | null;
}

export interface EspnFixture {
  homeName: string;
  awayName: string;
  kickoffMs: number;
  state: string;
  isPostponedOrCanceled: boolean;
  homeScore?: string | null;
  awayScore?: string | null;
}

let cachedCatalog: FootballLogoCatalogIndex | null = null;
let cachedCatalogExpMs = 0;
let inflightCatalog: Promise<FootballLogoCatalogIndex | null> | null = null;

let cachedChannelIds: Map<number, string> = new Map();
let cachedDirectMatches: SportMatch[] = [];
let cachedDirectFetchedAt = 0;
let cachedDirectExpMs = 0;
let inflightDirect: Promise<{ matches: SportMatch[]; fetchedAt: number }> | null = null;

function isNonFootballOrNonMatch(title: string, category: string, desc: string): boolean {
  const combined = `${title} ${category} ${desc}`.toLowerCase();
  for (let i = 0; i < NON_FOOTBALL_KEYWORDS.length; i++) {
    if (combined.includes(NON_FOOTBALL_KEYWORDS[i])) return true;
  }
  return false;
}

function trimJammedLeagueSuffix(chunk: string): string {
  const m = JAMMED_LEAGUE_SPLIT_RE.exec(chunk);
  if (!m) return chunk.trim();
  const tail = chunk.slice(m.index + m[0].length).toLowerCase();
  if (
    tail.includes('ligue') || tail.includes('league') || tail.includes('cup') ||
    tail.includes('laliga') || tail.includes('championship') || tail.includes('efl')
  ) {
    return chunk.slice(0, m.index).trim();
  }
  return chunk.trim();
}

function isLeagueSegment(seg: string): boolean {
  const l = seg.toLowerCase();
  return (
    l.includes('league') || l.includes('laliga') || l.includes('cup') ||
    l.includes('championship') || l.includes('efl') || l.includes('bundesliga') ||
    l.includes('serie') || l.includes('ligue') || l.includes('final') ||
    l.includes('week') || l.includes('md') || l.includes('super') ||
    l.includes('202') || l.includes('fifa') || l.includes('uefa') ||
    l.includes('caf') || l.includes('afc')
  );
}

function splitDirectTeamFromPrefix(rawLeft: string): string {
  const beforePipe = rawLeft.split('|')[0].trim();
  const segments = beforePipe.split(TRAILING_COMP_SPLIT_RE);
  if (segments.length >= 2 && isLeagueSegment(segments[0])) {
    return segments.slice(1).join(' - ').trim();
  }
  return beforePipe;
}

function splitDirectRightAndLeague(rawRight: string): [string, string] {
  const beforePipe = rawRight.split('|')[0];
  const segments = beforePipe.split(TRAILING_COMP_SPLIT_RE);
  if (segments.length >= 2) {
    let leagueIdx = 1;
    for (let i = 1; i < segments.length; i++) {
      if (isLeagueSegment(segments[i])) {
        leagueIdx = i;
        break;
      }
    }
    const teamPart = segments.slice(0, leagueIdx).join(' - ').trim();
    const leaguePart = segments.slice(leagueIdx).join(' - ').trim();
    return [trimJammedLeagueSuffix(teamPart), leaguePart];
  }
  const m = JAMMED_LEAGUE_SPLIT_RE.exec(beforePipe);
  if (m) {
    return [beforePipe.slice(0, m.index).trim(), beforePipe.slice(m.index + m[0].length).trim()];
  }
  return [beforePipe.trim(), ''];
}

export function extractDirectTeamsAndLeague(
  title: string,
  subTitle = ''
): { cleanHome: string; cleanAway: string; rawHome: string; rawAway: string; league: string } | null {
  const sources = [title, subTitle].filter((s) => s && s.trim());
  for (let si = 0; si < sources.length; si++) {
    let cleaned = sources[si].trim().replace(TEAM_LIVE_PREFIX_RE, '');
    const prefixed = cleaned.match(TEAM_COLON_PREFIX_RE);
    if (prefixed && PRIMARY_TEAM_SPLIT_PATTERNS.some((re) => re.test(prefixed[1]))) {
      cleaned = prefixed[1].trim();
    }
    for (let pi = 0; pi < PRIMARY_TEAM_SPLIT_PATTERNS.length; pi++) {
      const pat = PRIMARY_TEAM_SPLIT_PATTERNS[pi];
      const m = pat.exec(cleaned);
      if (!m) continue;
      const left = cleaned.slice(0, m.index);
      const right = cleaned.slice(m.index + m[0].length);
      const rawHome = trimJammedLeagueSuffix(splitDirectTeamFromPrefix(left));
      const [rawAway, league] = splitDirectRightAndLeague(right);
      const cleanHome = rawHome.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      const cleanAway = rawAway.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleanHome.length >= 2 && cleanAway.length >= 2) {
        return { cleanHome, cleanAway, rawHome, rawAway, league };
      }
    }
  }
  return null;
}

function isSameTeam(a: string, b: string): boolean {
  const na = normalizeLogoTeamText(a);
  const nb = normalizeLogoTeamText(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
  const tokA = na.split(' ').filter((t) => t.length >= 3 && t !== 'fc' && t !== 'afc' && t !== 'city' && t !== 'united');
  const tokB = nb.split(' ').filter((t) => t.length >= 3 && t !== 'fc' && t !== 'afc' && t !== 'city' && t !== 'united');
  if (tokA.length > 0 && tokB.length > 0 && tokA[0] === tokB[0]) {
    if (
      (na.includes('city') && nb.includes('united')) ||
      (na.includes('united') && nb.includes('city')) ||
      (na.includes('wednesday') && nb.includes('united'))
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function formatClock24h(epochMs: number): string {
  try {
    const d = new Date(epochMs);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  } catch {
    return 'TBD';
  }
}

function simpleHashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return h;
}

export function deduplicateDirectEntries(candidates: DirectBeinEntry[]): DirectBeinEntry[] {
  const sorted = candidates.slice().sort((a, b) => a.startEpochMs - b.startEpochMs);
  const byPair = new Map<string, DirectBeinEntry>();
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    const hKey = normalizeLogoTeamText(e.homeName);
    const aKey = normalizeLogoTeamText(e.awayName);
    const pairKey = hKey <= aKey ? `${hKey}|${aKey}` : `${aKey}|${hKey}`;
    if (!byPair.has(pairKey)) byPair.set(pairKey, e);
  }
  return Array.from(byPair.values());
}

export function parseDirectOptaChannelIdsJson(jsonText: string): Map<number, string> {
  const out = new Map<number, string>();
  try {
    const root = JSON.parse(jsonText) as { rows?: Array<{ name?: string; id?: string }> };
    const rows = root.rows || [];
    const exactRe = /^beIN SPORTS ([1-9])$/i;
    for (let i = 0; i < rows.length; i++) {
      const name = String(rows[i]?.name || '').trim();
      const id = String(rows[i]?.id || '').trim();
      const m = exactRe.exec(name);
      if (!m || !id) continue;
      const num = Number(m[1]);
      if (num >= 1 && num <= 9 && !out.has(num)) {
        out.set(num, id);
      }
    }
  } catch {
    // Ignore malformed JSON
  }
  return out;
}

export function parseDirectOptaEventsJson(
  jsonText: string,
  channelNumber: number,
  dayStartMs: number,
  dayEndMs: number,
  nowMs: number
): DirectBeinEntry[] {
  if (channelNumber < 1 || channelNumber > 9) return [];
  const out: DirectBeinEntry[] = [];
  try {
    const root = JSON.parse(jsonText) as {
      rows?: Array<{
        live?: boolean;
        replay?: boolean;
        data?: { Live?: string };
        sportType?: { name?: string };
        title?: string;
        category?: string;
        startDate?: string;
        endDate?: string;
      }>;
    };
    const rows = root.rows || [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      const isLive = row.live === true || String(row.data?.Live || '').toLowerCase() === 'true';
      if (!isLive || row.replay === true) continue;
      const sportName = String(row.sportType?.name || '').trim();
      if (sportName && sportName.toLowerCase() !== 'football') continue;
      const title = String(row.title || '').trim();
      const category = String(row.category || '').trim();
      if (!title || isNonFootballOrNonMatch(title, category, '')) continue;
      const startMs = Date.parse(String(row.startDate || ''));
      if (!Number.isFinite(startMs) || startMs <= 0) continue;
      const rawStopMs = Date.parse(String(row.endDate || ''));
      const hasExplicitStop = Number.isFinite(rawStopMs) && rawStopMs > startMs;
      const stopMs = hasExplicitStop ? rawStopMs : startMs + 115 * 60_000;
      const durMin = hasExplicitStop ? (rawStopMs - startMs) / 60_000 : 115;
      const inToday =
        (startMs >= dayStartMs && startMs < dayEndMs) ||
        (startMs >= dayStartMs - 4 * 3600_000 && startMs < dayStartMs && stopMs > nowMs);
      if (!inToday || durMin < DIRECT_MIN_FULL_MATCH_MINUTES || durMin > DIRECT_MAX_FULL_MATCH_MINUTES) continue;
      const parsed = extractDirectTeamsAndLeague(title, '');
      if (!parsed) continue;
      out.push({
        homeName: parsed.cleanHome,
        awayName: parsed.cleanAway,
        rawHomeName: parsed.rawHome,
        rawAwayName: parsed.rawAway,
        channelNumber,
        startEpochMs: startMs,
        stopEpochMs: stopMs,
        rawTitle: title,
        leagueName: parsed.league || category,
      });
    }
  } catch {
    // Ignore malformed JSON
  }
  return out;
}

export function parseEspnScoreboardJson(jsonText: string): EspnFixture[] {
  const out: EspnFixture[] = [];
  try {
    const root = JSON.parse(jsonText) as {
      events?: Array<{
        date?: string;
        competitions?: Array<{
          competitors?: Array<{
            homeAway?: string;
            score?: string;
            team?: { displayName?: string; name?: string };
          }>;
        }>;
        status?: { type?: { state?: string; name?: string; description?: string; completed?: boolean } };
      }>;
    };
    const events = root.events || [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const kickoffMs = Date.parse(String(ev.date || ''));
      if (!Number.isFinite(kickoffMs) || kickoffMs <= 0) continue;
      const competitors = ev.competitions?.[0]?.competitors || [];
      let home = '';
      let away = '';
      let homeScore: string | null = null;
      let awayScore: string | null = null;
      for (let j = 0; j < competitors.length; j++) {
        const c = competitors[j];
        const nm = String(c.team?.displayName || c.team?.name || '').trim();
        const sc = c.score !== undefined && c.score !== null && String(c.score).trim() !== '' ? String(c.score).trim() : null;
        if (c.homeAway === 'home') {
          home = nm;
          homeScore = sc;
        } else if (c.homeAway === 'away') {
          away = nm;
          awayScore = sc;
        }
      }
      if (!home || !away) continue;
      const t = ev.status?.type;
      const rawState = String(t?.state || '').toLowerCase();
      const state = t?.completed === true ? 'post' : rawState;
      const sName = String(t?.name || '').toUpperCase();
      const desc = String(t?.description || '').toUpperCase();
      const postponedOrCanceled =
        sName.includes('POSTPONE') || sName.includes('CANCEL') ||
        desc.includes('POSTPONE') || desc.includes('CANCEL');
      out.push({
        homeName: home,
        awayName: away,
        kickoffMs,
        state,
        isPostponedOrCanceled: postponedOrCanceled,
        homeScore,
        awayScore,
      });
    }
  } catch {
    // Ignore malformed JSON
  }
  return out;
}

export function refineDirectEntriesWithEspn(
  entries: DirectBeinEntry[],
  espnFixtures: EspnFixture[],
  requireEspnMatch: boolean,
  dayStartMs: number,
  dayEndMs: number,
  nowMs: number
): DirectBeinEntry[] {
  const out: DirectBeinEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const matched = espnFixtures.find((fx) => {
      const sameTeams =
        (isSameTeam(entry.homeName, fx.homeName) && isSameTeam(entry.awayName, fx.awayName)) ||
        (isSameTeam(entry.homeName, fx.awayName) && isSameTeam(entry.awayName, fx.homeName));
      if (!sameTeams) return false;
      return (
        fx.kickoffMs >= entry.startEpochMs - KICKOFF_MATCH_BEFORE_MS &&
        fx.kickoffMs <= entry.startEpochMs + KICKOFF_MATCH_AFTER_MS
      );
    });
    if (matched) {
      if (matched.isPostponedOrCanceled) continue;
      const isSwapped = !isSameTeam(entry.homeName, matched.homeName);
      const refinedStopMs = Math.max(entry.stopEpochMs, matched.kickoffMs + 125 * 60_000);
      const inToday =
        (matched.kickoffMs >= dayStartMs && matched.kickoffMs < dayEndMs) ||
        (matched.kickoffMs >= dayStartMs - 4 * 3600_000 && matched.kickoffMs < dayStartMs && refinedStopMs > nowMs);
      if (!inToday) continue;
      out.push({
        ...entry,
        startEpochMs: matched.kickoffMs,
        stopEpochMs: refinedStopMs,
        espnState: matched.state,
        homeScore: isSwapped ? matched.awayScore : matched.homeScore,
        awayScore: isSwapped ? matched.homeScore : matched.awayScore,
      });
    } else if (!requireEspnMatch) {
      out.push(entry);
    }
  }
  return deduplicateDirectEntries(out);
}

export function buildDirectSportMatches(
  entries: DirectBeinEntry[],
  logoIndex: FootballLogoCatalogIndex | null,
  nowMs: number
): SportMatch[] {
  const matches: SportMatch[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const homeLogo = resolveFootballLogoUrl(logoIndex, e.rawHomeName, e.leagueName);
    const awayLogo = resolveFootballLogoUrl(logoIndex, e.rawAwayName, e.leagueName);
    // Strict upstream parity: hide any match that has even ONE missing logo
    if (!homeLogo || !awayLogo) continue;

    const effectiveStopMs =
      e.stopEpochMs > e.startEpochMs
        ? Math.min(e.startEpochMs + 165 * 60_000, Math.max(e.startEpochMs + 105 * 60_000, e.stopEpochMs))
        : e.startEpochMs + LIVE_WINDOW_MS;
    const status: SportMatch['status'] =
      e.espnState === 'post'
        ? 'finished'
        : e.espnState === 'in'
          ? 'live'
          : nowMs >= effectiveStopMs
            ? 'finished'
            : nowMs >= e.startEpochMs - EARLY_LIVE_WINDOW_MS && nowMs < effectiveStopMs
              ? 'live'
              : 'not_started';
    const localTimeText = formatClock24h(e.startEpochMs);
    matches.push({
      id: `bein_direct_${e.channelNumber}_${e.startEpochMs}_${simpleHashCode(e.homeName)}_${simpleHashCode(e.awayName)}`,
      externalMatchId: `bein_ch_${e.channelNumber}`,
      homeName: e.homeName,
      awayName: e.awayName,
      homeLogo,
      awayLogo,
      homeScore: e.homeScore ?? null,
      awayScore: e.awayScore ?? null,
      rawTimeText: localTimeText,
      startEpochMs: e.startEpochMs,
      stopEpochMs: effectiveStopMs,
      localTimeText,
      status,
      watchUrl: `bein://channel/${e.channelNumber}`,
      beinChannelNumber: e.channelNumber,
      channelLabel: `beIN SPORTS ${e.channelNumber}`,
      leagueName: e.leagueName,
    });
  }

  matches.sort((a, b) => {
    const rank = (m: SportMatch) => (m.status === 'live' ? 0 : m.status === 'finished' ? 2 : 1);
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (a.startEpochMs !== b.startEpochMs) return a.startEpochMs - b.startEpochMs;
    return (a.beinChannelNumber || 0) - (b.beinChannelNumber || 0);
  });
  return matches;
}

async function fetchText(url: string, timeoutMs = 12_000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': DIRECT_OPTA_BROWSER_UA,
        Accept: 'application/json, application/xml, text/xml, */*',
        'Cache-Control': 'no-cache',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureFootballLogosCatalog(
  nowMs = Date.now(),
  forceRefresh = false
): Promise<FootballLogoCatalogIndex | null> {
  if (!forceRefresh && cachedCatalog && nowMs < cachedCatalogExpMs) {
    return cachedCatalog;
  }
  if (!inflightCatalog) {
    inflightCatalog = (async () => {
      for (let i = 0; i < FOOTBALL_LOGOS_CATALOG_URLS.length; i++) {
        const text = await fetchText(FOOTBALL_LOGOS_CATALOG_URLS[i], 14_000);
        if (!text) continue;
        try {
          const parsed = loadFootballLogosCatalogFromJson(text);
          if (parsed.totalEntries > 100) {
            cachedCatalog = parsed;
            cachedCatalogExpMs = computeNext02AmLocalMs(Date.now());
            return parsed;
          }
        } catch {
          // Try next CDN mirror
        }
      }
      return cachedCatalog;
    })().finally(() => {
      inflightCatalog = null;
    });
  }
  return inflightCatalog;
}

async function fetchEspnFixtures(dayStartMs: number, dayEndMs: number): Promise<EspnFixture[] | null> {
  const fmtDate = (ms: number) => {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  const dateKeys = Array.from(
    new Set([fmtDate(dayStartMs - 4 * 3600_000), fmtDate(dayStartMs), fmtDate(Math.max(dayStartMs, dayEndMs - 1))])
  );
  const results = await Promise.all(
    dateKeys.map(async (dk) => {
      const txt = await fetchText(`${ESPN_SCOREBOARD_URL}?dates=${dk}`, 10_000);
      return txt ? parseEspnScoreboardJson(txt) : null;
    })
  );
  const ok = results.filter((x): x is EspnFixture[] => x !== null);
  return ok.length > 0 ? ok.flat() : null;
}

async function fetchDirectOptaEntries(
  dayStartMs: number,
  dayEndMs: number,
  nowMs: number
): Promise<DirectBeinEntry[] | null> {
  if (cachedChannelIds.size < 9) {
    const chTxt = await fetchText(BEIN_OPTA_CHANNELS_URL, 10_000);
    if (chTxt) {
      const parsed = parseDirectOptaChannelIdsJson(chTxt);
      if (parsed.size > 0) cachedChannelIds = parsed;
    }
  }
  if (cachedChannelIds.size === 0) return null;

  const endAfterIso = new Date(dayStartMs - 4 * 3600_000).toISOString();
  const startBeforeIso = new Date(dayEndMs + 3600_000).toISOString();
  const entriesList = Array.from(cachedChannelIds.entries());
  const results = await Promise.all(
    entriesList.map(async ([chNum, chId]) => {
      const url = `${BEIN_OPTA_EVENTS_URL}?startBefore=${encodeURIComponent(startBeforeIso)}&endAfter=${encodeURIComponent(endAfterIso)}&channelIds=${encodeURIComponent(chId)}`;
      const txt = await fetchText(url, 10_000);
      if (!txt) return null;
      return parseDirectOptaEventsJson(txt, chNum, dayStartMs, dayEndMs, nowMs);
    })
  );
  const succeeded = results.filter((x): x is DirectBeinEntry[] => x !== null);
  const minRequired = cachedChannelIds.size >= 6 ? 6 : cachedChannelIds.size;
  if (succeeded.length < minRequired) return null;
  return deduplicateDirectEntries(succeeded.flat());
}

function parseXmltvTimestamp(raw: string): number {
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{2}:?\d{2})?/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s = '00', tz] = m;
  const offset = tz ? (tz.includes(':') ? tz : `${tz.slice(0, 3)}:${tz.slice(3)}`) : '+00:00';
  const ms = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`);
  return Number.isFinite(ms) ? ms : 0;
}

function parseDirectXmltvFallback(xml: string, dayStartMs: number, dayEndMs: number, nowMs: number): DirectBeinEntry[] {
  const channelMap = new Map<string, number>();
  const chRe = /<channel\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = chRe.exec(xml)) !== null) {
    const id = cm[1];
    const body = cm[2];
    const names = Array.from(body.matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi)).map((m) => m[1].trim());
    const joined = `${id} ${names.join(' ')}`.toLowerCase();
    if (!joined.includes('bein') || /afc|xtra|extra|max|news|nba|english|french|turk/.test(joined)) continue;
    const chNumMatch = /(?:bein[_\s-]*(?:sports)?[_\s-]*(?:hd|uhd|4k)?[_\s-]*)([1-9])(?![0-9])/i.exec(joined);
    if (chNumMatch) channelMap.set(id, Number(chNumMatch[1]));
  }
  if (!channelMap.size) return [];

  const out: DirectBeinEntry[] = [];
  const progRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = progRe.exec(xml)) !== null) {
    const attrs = pm[1];
    const body = pm[2];
    const chId = /channel="([^"]+)"/i.exec(attrs)?.[1] || '';
    const chNum = channelMap.get(chId);
    if (!chNum) continue;
    const startMs = parseXmltvTimestamp(/start="([^"]+)"/i.exec(attrs)?.[1] || '');
    const stopMs = parseXmltvTimestamp(/stop="([^"]+)"/i.exec(attrs)?.[1] || '');
    if (!startMs || stopMs <= startMs) continue;
    const durMin = (stopMs - startMs) / 60_000;
    const inToday =
      (startMs >= dayStartMs && startMs < dayEndMs) ||
      (startMs >= dayStartMs - 4 * 3600_000 && startMs < dayStartMs && stopMs > nowMs);
    if (!inToday || durMin < DIRECT_MIN_FULL_MATCH_MINUTES || durMin > DIRECT_MAX_FULL_MATCH_MINUTES) continue;
    const title = (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] || '').replace(/<[^>]*>/g, ' ').trim();
    const desc = (/<desc\b[^>]*>([\s\S]*?)<\/desc>/i.exec(body)?.[1] || '').replace(/<[^>]*>/g, ' ').trim();
    if (!title || isNonFootballOrNonMatch(title, '', desc)) continue;
    const parsed = extractDirectTeamsAndLeague(title, '');
    if (!parsed) continue;
    out.push({
      homeName: parsed.cleanHome,
      awayName: parsed.cleanAway,
      rawHomeName: parsed.rawHome,
      rawAwayName: parsed.rawAway,
      channelNumber: chNum,
      startEpochMs: startMs,
      stopEpochMs: stopMs,
      rawTitle: title,
      leagueName: parsed.league,
    });
  }
  return out;
}

export async function fetchDirectBeinTodayMatches(forceRefresh = false): Promise<{
  matches: SportMatch[];
  fetchedAt: number;
}> {
  const nowMs = Date.now();
  const isExpired =
    cachedDirectFetchedAt <= 0 ||
    nowMs >= cachedDirectExpMs ||
    nowMs - cachedDirectFetchedAt >= CACHE_TTL_MS ||
    (cachedDirectMatches.length === 0 && nowMs - cachedDirectFetchedAt >= EMPTY_DIRECT_CACHE_TTL_MS);

  if (!forceRefresh && !isExpired) {
    return { matches: cachedDirectMatches, fetchedAt: cachedDirectFetchedAt };
  }

  if (!inflightDirect) {
    inflightDirect = (async () => {
      const startOfDay = new Date(nowMs);
      startOfDay.setHours(0, 0, 0, 0);
      const dayStartMs = startOfDay.getTime();
      const dayEndMs = dayStartMs + 24 * 3600_000;

      const [logoIndex, espnFixtures, optaLive] = await Promise.all([
        ensureFootballLogosCatalog(nowMs, false),
        fetchEspnFixtures(dayStartMs, dayEndMs),
        fetchDirectOptaEntries(dayStartMs, dayEndMs, nowMs),
      ]);

      let entries: DirectBeinEntry[] | null = null;
      if (optaLive !== null) {
        entries =
          espnFixtures && espnFixtures.length > 0
            ? refineDirectEntriesWithEspn(optaLive, espnFixtures, false, dayStartMs, dayEndMs, nowMs)
            : optaLive;
      } else if (espnFixtures && espnFixtures.length > 0) {
        // Fallback: XMLTV guide.xml strictly verified against real ESPN fixtures (zero replays!)
        for (let i = 0; i < PRIMARY_XMLTV_URLS.length; i++) {
          const xml = await fetchText(PRIMARY_XMLTV_URLS[i], 14_000);
          if (!xml) continue;
          const xmlEntries = parseDirectXmltvFallback(xml, dayStartMs, dayEndMs, nowMs);
          if (xmlEntries.length > 0) {
            entries = refineDirectEntriesWithEspn(xmlEntries, espnFixtures, true, dayStartMs, dayEndMs, nowMs);
            break;
          }
        }
      }

      if (entries !== null) {
        const built = buildDirectSportMatches(entries, logoIndex, nowMs);
        cachedDirectMatches = built;
        cachedDirectFetchedAt = Date.now();
        cachedDirectExpMs =
          built.length === 0
            ? Math.min(computeNext02AmLocalMs(cachedDirectFetchedAt), cachedDirectFetchedAt + EMPTY_DIRECT_CACHE_TTL_MS)
            : computeNext02AmLocalMs(cachedDirectFetchedAt);
      }

      return { matches: cachedDirectMatches, fetchedAt: cachedDirectFetchedAt || Date.now() };
    })().finally(() => {
      inflightDirect = null;
    });
  }

  return inflightDirect;
}

let cachedStatusResp: { statuses: MatchLiveStatusSnapshot[]; checkedAt: number } = {
  statuses: [],
  checkedAt: 0,
};
let inflightStatus: Promise<{ statuses: MatchLiveStatusSnapshot[]; checkedAt: number }> | null = null;
const STATUS_CACHE_TTL_MS = 45_000;

/**
 * Lightweight live status endpoint backed solely by ESPN scoreboard JSON.
 * Used during a match's endgame window (>= kickoff + 95m) so finished games
 * disappear promptly after full-time whistle without reloading logos or Opta schedules.
 */
export async function fetchLiveMatchStatuses(): Promise<{
  statuses: MatchLiveStatusSnapshot[];
  checkedAt: number;
}> {
  const nowMs = Date.now();
  if (cachedStatusResp.checkedAt > 0 && nowMs - cachedStatusResp.checkedAt < STATUS_CACHE_TTL_MS) {
    return cachedStatusResp;
  }
  if (!inflightStatus) {
    inflightStatus = (async () => {
      const startOfDay = new Date(nowMs);
      startOfDay.setHours(0, 0, 0, 0);
      const dayStartMs = startOfDay.getTime();
      const dayEndMs = dayStartMs + 24 * 3600_000;
      const fixtures = await fetchEspnFixtures(dayStartMs, dayEndMs);
      if (fixtures && fixtures.length > 0) {
        cachedStatusResp = {
          statuses: fixtures.map((fx) => ({
            homeName: fx.homeName,
            awayName: fx.awayName,
            kickoffMs: fx.kickoffMs,
            state: fx.state,
            isFinished: fx.state === 'post',
            homeScore: fx.homeScore ?? null,
            awayScore: fx.awayScore ?? null,
          })),
          checkedAt: Date.now(),
        };
      }
      return cachedStatusResp;
    })().finally(() => {
      inflightStatus = null;
    });
  }
  return inflightStatus;
}
