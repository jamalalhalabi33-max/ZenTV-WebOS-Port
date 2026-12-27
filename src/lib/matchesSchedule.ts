import type { SportMatch } from '../types';

const MAX_TIMEOUT_MS = 2_147_483_647;
const KICKOFF_REFRESH_SETTLE_MS = 2_500;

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
 * Computes the delay (ms) until the next upcoming match kickoff time strictly > nowMs.
 * Returns null if there are no upcoming match kickoffs left.
 */
export function getNextMatchRefreshDelayMs(
  matches: SportMatch[],
  nowMs: number
): number | null {
  let earliest = Infinity;
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (match.status === 'finished') continue;
    const kickoff = parseMatchKickoffMs(match, nowMs);
    if (kickoff === null) continue;
    const target = kickoff + KICKOFF_REFRESH_SETTLE_MS;
    if (target > nowMs && target < earliest) {
      earliest = target;
    }
  }
  if (!Number.isFinite(earliest)) return null;
  return Math.min(MAX_TIMEOUT_MS, Math.max(1_000, earliest - nowMs));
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
