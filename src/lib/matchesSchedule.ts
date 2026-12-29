import type { MatchLiveStatusSnapshot, SportMatch } from '../types';
import { normalizeLogoTeamText } from './footballLogosCc';

const MAX_TIMEOUT_MS = 2_147_483_647;
export const MATCH_EARLY_LIVE_WINDOW_MS = 90_000;
export const MATCH_ENDGAME_CHECK_AFTER_MS = 95 * 60_000;
export const MATCH_DEFAULT_DURATION_MS = 125 * 60_000;
export const MATCH_MAX_HARD_CAP_MS = 165 * 60_000;
const STATUS_POLL_SETTLE_MS = 500;
const MATCH_KICKOFF_TOLERANCE_BEFORE_MS = 20 * 60_000;
const MATCH_KICKOFF_TOLERANCE_AFTER_MS = 90 * 60_000;

/**
 * Returns the most recent local 2:00 PM (14:00:00.000) timestamp <= nowMs.
 * Used as the daily cutoff for clearing cached matches and team logos.
 */
export function getLatestDaily2pmCutoffMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(14, 0, 0, 0);
  if (d.getTime() > nowMs) {
    d.setDate(d.getDate() - 1);
  }
  return d.getTime();
}

/**
 * Returns the next upcoming local 2:00 PM (14:00:00.000) timestamp strictly > nowMs.
 */
export function getNextDaily2pmCutoffMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(14, 0, 0, 0);
  if (d.getTime() <= nowMs) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

/**
 * True when local 2:00 PM has passed since the last recorded cleanup cutoff.
 */
export function shouldClearMatchesFor2pmCutoff(
  lastCleanupCutoffMs: number | null | undefined,
  nowMs: number
): boolean {
  if (!lastCleanupCutoffMs || !Number.isFinite(lastCleanupCutoffMs)) return true;
  return lastCleanupCutoffMs < getLatestDaily2pmCutoffMs(nowMs);
}

/**
 * Returns the most recent local 2:00 AM (02:00:00.000) timestamp <= nowMs.
 * Used as the daily cutoff for clearing and renewing cached beIN EPG matching data.
 */
export function getLatestDaily2amCutoffMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(2, 0, 0, 0);
  if (d.getTime() > nowMs) {
    d.setDate(d.getDate() - 1);
  }
  return d.getTime();
}

/**
 * Returns the next upcoming local 2:00 AM (02:00:00.000) timestamp strictly > nowMs.
 */
export function getNextDaily2amCutoffMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(2, 0, 0, 0);
  if (d.getTime() <= nowMs) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

/**
 * True when local 2:00 AM has passed since the last recorded beIN EPG cutoff.
 */
export function shouldClearBeinEpgFor2amCutoff(
  lastCleanupCutoffMs: number | null | undefined,
  nowMs: number
): boolean {
  if (!lastCleanupCutoffMs || !Number.isFinite(lastCleanupCutoffMs)) return true;
  return lastCleanupCutoffMs < getLatestDaily2amCutoffMs(nowMs);
}

/**
 * Parses a match's kickoff timestamp in local epoch ms.
 * Prefers `startEpochMs`; falls back to parsing `HH:MM` from `localTimeText` on today's local date.
 */
export function parseMatchKickoffMs(match: SportMatch, nowMs: number): number | null {
  if (match.startEpochMs && match.startEpochMs > 0 && Number.isFinite(match.startEpochMs)) {
    return match.startEpochMs;
  }
  const raw = (match.localTimeText || '').trim();
  const m = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const d = new Date(nowMs);
  d.setHours(hh, mm, 0, 0);
  return d.getTime();
}

/**
 * Formats kickoff time in the user's OWN device local timezone (24h HH:mm),
 * ignoring any server-side UTC string when `startEpochMs` is available.
 */
export function formatMatchLocalTime(match: SportMatch): string {
  if (match.startEpochMs && match.startEpochMs > 0 && Number.isFinite(match.startEpochMs)) {
    const d = new Date(match.startEpochMs);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    }
  }
  return (match.localTimeText || '').trim() || 'TBD';
}

/**
 * Effective safety end timestamp for a match (used when live status feed is unavailable).
 * Caps unreasonably long broadcast studio windows so ended matches don't linger all night.
 */
export function getMatchStopMs(match: SportMatch): number | null {
  if (!match.startEpochMs || !Number.isFinite(match.startEpochMs) || match.startEpochMs <= 0) {
    return null;
  }
  const fallback = match.startEpochMs + MATCH_DEFAULT_DURATION_MS;
  const hardCap = match.startEpochMs + MATCH_MAX_HARD_CAP_MS;
  if (match.stopEpochMs && Number.isFinite(match.stopEpochMs) && match.stopEpochMs > match.startEpochMs) {
    return Math.min(hardCap, Math.max(match.startEpochMs + 105 * 60_000, match.stopEpochMs));
  }
  return fallback;
}

/**
 * True when a match has finished (explicitly via ESPN whistle) OR passed its safety stop cutoff.
 */
export function isMatchEndedOrExpired(match: SportMatch, nowMs: number): boolean {
  if (match.status === 'finished') return true;
  const stopMs = getMatchStopMs(match);
  if (stopMs !== null && nowMs >= stopMs) {
    // Allow slightly past stopMs only if ESPN explicitly confirmed the match is still in play
    if (match.status === 'live' && nowMs < match.startEpochMs + MATCH_MAX_HARD_CAP_MS) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * True when a match should display in the red LIVE state right now.
 */
export function isMatchLiveNow(match: SportMatch, nowMs: number): boolean {
  if (isMatchEndedOrExpired(match, nowMs)) return false;
  if (match.status === 'live') return true;
  if (match.startEpochMs > 0) {
    const start = match.startEpochMs - MATCH_EARLY_LIVE_WINDOW_MS;
    const stop = getMatchStopMs(match) ?? match.startEpochMs + MATCH_DEFAULT_DURATION_MS;
    return nowMs >= start && nowMs < stop;
  }
  return false;
}

/**
 * True when at least one active (not yet finished) match has entered the endgame window
 * (>= kickoff + 95 min), where full-time whistle checks should run against ESPN.
 */
export function hasMatchInEndgameWindow(matches: SportMatch[], nowMs: number): boolean {
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (isMatchEndedOrExpired(m, nowMs)) continue;
    const kickoff = parseMatchKickoffMs(m, nowMs);
    if (kickoff === null) continue;
    const endgameStart = kickoff + MATCH_ENDGAME_CHECK_AFTER_MS;
    const stop = getMatchStopMs(m) ?? kickoff + MATCH_MAX_HARD_CAP_MS;
    if (nowMs >= endgameStart && nowMs < stop) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the delay (ms) until the very next match state transition:
 *   - Upcoming -> LIVE (red card) at `kickoff - 90s`
 *   - LIVE -> Endgame polling window at `kickoff + 95m`
 *   - LIVE -> Auto-disappear safety cutoff at `stopEpochMs`
 * Returns null if no future transitions exist.
 */
export function getNextMatchRefreshDelayMs(
  matches: SportMatch[],
  nowMs: number
): number | null {
  let earliest = Infinity;
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (isMatchEndedOrExpired(match, nowMs)) continue;
    const kickoff = parseMatchKickoffMs(match, nowMs);
    if (kickoff === null) continue;

    const liveStart = kickoff - MATCH_EARLY_LIVE_WINDOW_MS + STATUS_POLL_SETTLE_MS;
    const endgameStart = kickoff + MATCH_ENDGAME_CHECK_AFTER_MS + STATUS_POLL_SETTLE_MS;
    const stopAt = (getMatchStopMs(match) ?? kickoff + MATCH_DEFAULT_DURATION_MS) + STATUS_POLL_SETTLE_MS;

    const boundaries = [liveStart, endgameStart, stopAt];
    for (let b = 0; b < boundaries.length; b++) {
      const target = boundaries[b];
      if (target > nowMs && target < earliest) {
        earliest = target;
      }
    }
  }
  if (!Number.isFinite(earliest)) return null;
  return Math.min(MAX_TIMEOUT_MS, Math.max(1_000, earliest - nowMs));
}

function expandCommonClubAbbr(raw: string): string {
  return normalizeLogoTeamText(raw)
    .replace(/\bman\s+city\b/g, 'manchester city')
    .replace(/\bman\s+utd\b|\bman\s+united\b/g, 'manchester united')
    .replace(/\bspurs\b/g, 'tottenham hotspur')
    .replace(/\bwolves\b/g, 'wolverhampton wanderers')
    .replace(/\b(fc|afc|sc|cf|ac)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function statusTeamMatches(a: string, b: string): boolean {
  const na = expandCommonClubAbbr(a);
  const nb = expandCommonClubAbbr(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
  const tokA = na.split(' ').filter((t) => t.length >= 3 && t !== 'city' && t !== 'united');
  const tokB = nb.split(' ').filter((t) => t.length >= 3 && t !== 'city' && t !== 'united');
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

/**
 * Applies live ESPN scoreboard status snapshots onto our active matches list.
 * Returns a new array only when at least one match status/score changed.
 */
export function applyEspnStatusesToMatches(
  matches: SportMatch[],
  statuses: MatchLiveStatusSnapshot[]
): { matches: SportMatch[]; changed: boolean } {
  if (!matches.length || !statuses.length) return { matches, changed: false };
  let changed = false;
  const next = matches.map((m) => {
    const matched = statuses.find((st) => {
      const samePair =
        (statusTeamMatches(m.homeName, st.homeName) && statusTeamMatches(m.awayName, st.awayName)) ||
        (statusTeamMatches(m.homeName, st.awayName) && statusTeamMatches(m.awayName, st.homeName));
      if (!samePair) return false;
      if (m.startEpochMs > 0 && st.kickoffMs > 0) {
        return (
          st.kickoffMs >= m.startEpochMs - MATCH_KICKOFF_TOLERANCE_BEFORE_MS &&
          st.kickoffMs <= m.startEpochMs + MATCH_KICKOFF_TOLERANCE_AFTER_MS
        );
      }
      return true;
    });
    if (!matched) return m;
    const nextStatus: SportMatch['status'] =
      matched.isFinished || matched.state === 'post'
        ? 'finished'
        : matched.state === 'in'
          ? 'live'
          : m.status === 'finished'
            ? 'finished'
            : 'not_started';
    const nextHomeScore = matched.homeScore ?? m.homeScore;
    const nextAwayScore = matched.awayScore ?? m.awayScore;
    if (
      nextStatus !== m.status ||
      nextHomeScore !== m.homeScore ||
      nextAwayScore !== m.awayScore
    ) {
      changed = true;
      return {
        ...m,
        status: nextStatus,
        homeScore: nextHomeScore,
        awayScore: nextAwayScore,
      };
    }
    return m;
  });
  return { matches: changed ? next : matches, changed };
}

/**
 * Collects unique non-empty team logo URLs from a match list.
 */
export function collectMatchLogoUrls(matches: SportMatch[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const candidates = [m.homeLogo, m.awayLogo];
    for (let j = 0; j < candidates.length; j++) {
      const u = (candidates[j] || '').trim();
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    }
  }
  return out;
}
