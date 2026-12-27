import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  BeinScheduleEntry,
  FavoriteCategory,
  MatchServer,
  SportMatch,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import {
  destroyMatchSession,
  fetchBeinSchedule,
  fetchMatches,
  getMatchLogoUrl,
  resolveMatchStreams,
} from '../lib/api';
import { annotateMatchesWithSchedule, findBeinChannelInSchedule } from '../lib/beinMatcher';
import { resolveBeinChannelTarget } from '../lib/beinResolver';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import {
  collectMatchLogoUrls,
  getNextDaily2amCutoffMs,
  getNextDaily2pmCutoffMs,
  getNextMatchRefreshDelayMs,
} from '../lib/matchesSchedule';
import {
  clearBeinEpgCacheIfPast2am,
  clearTeamLogosAndMatchesIfPast2pm,
  getCachedBeinEpg,
  getCachedLogoSync,
  getCachedMatches,
  hydrateCachedLogos,
  prefetchLogos,
  resolveAndCacheLogo,
  saveCachedBeinEpg,
  saveCachedMatches,
} from '../lib/persistentCache';
import { MatchPlayerModal } from './MatchPlayerModal';
import { ZenMatchesIcon, ZenRefreshIcon } from './ZenIcons';
import { ZenMatchesLoading } from './ZenLoading';

const EARLY_LIVE_WINDOW_MS = 90_000;
const LIVE_WINDOW_MS = 130 * 60_000;

function isMatchLiveNow(match: SportMatch, nowMs: number): boolean {
  if (match.status === 'finished') return false;
  if (match.status === 'live') return true;
  if (match.startEpochMs > 0) {
    const start = match.startEpochMs - EARLY_LIVE_WINDOW_MS;
    const end = match.startEpochMs + LIVE_WINDOW_MS;
    return nowMs >= start && nowMs <= end;
  }
  return false;
}

function preserveKnownKickoffTimes(
  freshMatches: SportMatch[],
  prevMatches: SportMatch[]
): SportMatch[] {
  if (!prevMatches.length) return freshMatches;
  const byId = new Map(prevMatches.map((m) => [m.id, m]));
  return freshMatches.map((m) => {
    if (m.startEpochMs > 0) return m;
    const prev = byId.get(m.id);
    if (!prev || prev.startEpochMs <= 0) return m;
    return {
      ...m,
      startEpochMs: prev.startEpochMs,
      localTimeText: m.localTimeText === 'TBD' ? prev.localTimeText : m.localTimeText,
    };
  });
}

interface TeamLogoSlotProps {
  logoUrl: string;
  teamName: string;
  ended: boolean;
}

/** Compact equidistant team crest slot (72dp = 4.5rem) inside flex-1 half */
const TeamLogoSlot: React.FC<TeamLogoSlotProps> = ({ logoUrl, teamName, ended }) => {
  const proxied = getMatchLogoUrl(logoUrl);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!proxied) return null;
    return getCachedLogoSync(proxied, 'team') || proxied;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (!proxied) {
      setResolvedSrc(null);
      return;
    }
    const cached = getCachedLogoSync(proxied, 'team');
    if (cached) {
      setResolvedSrc(cached);
      return;
    }
    setResolvedSrc(proxied);
    void resolveAndCacheLogo(proxied, 'team').then((dataUrl) => {
      if (active && dataUrl) {
        setResolvedSrc(dataUrl);
      }
    });
    return () => {
      active = false;
    };
  }, [proxied]);

  return (
    <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden">
      {resolvedSrc && !failed ? (
        <img
          src={resolvedSrc}
          alt={teamName}
          onError={() => setFailed(true)}
          draggable={false}
          className={`h-[4.5rem] w-[4.5rem] select-none object-contain p-[0.2rem] ${
            ended ? 'opacity-45 grayscale-[55%] brightness-75' : 'opacity-100'
          }`}
        />
      ) : (
        <div
          className={`flex h-[4.5rem] w-[4.5rem] flex-col items-center justify-center text-center ${
            ended ? 'opacity-45' : 'opacity-90'
          }`}
        >
          <ZenMatchesIcon className="h-[2.25rem] w-[2.25rem] text-[#D4AF37]/75" />
          {teamName && (
            <span className="font-arabic mt-[0.2rem] line-clamp-1 max-w-full text-[0.6875rem] font-bold text-[#F4F1EA]">
              {teamName}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

interface MatchesViewProps {
  settings: AppSettings;
  portals: StalkerPortal[];
  favoriteCategories: FavoriteCategory[];
  onPlayStalkerChannel: (
    portal: StalkerPortal,
    item: StalkerMediaItem,
    playlist: StalkerMediaItem[]
  ) => void;
  onNotify: (msg: string) => void;
  onModalActiveChange?: (active: boolean) => void;
}

export const MatchesView: React.FC<MatchesViewProps> = ({
  settings,
  portals,
  favoriteCategories,
  onPlayStalkerChannel,
  onNotify,
  onModalActiveChange,
}) => {
  const [matches, setMatches] = useState<SportMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [activePlayback, setActivePlayback] = useState<{
    match: SportMatch;
    sessionId?: string;
    servers: MatchServer[];
    initialServerIndex: number;
    embedUrl?: string | null;
    embedReferer?: string | null;
  } | null>(null);

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const matchesRef = useRef<SportMatch[]>([]);
  const beinScheduleRef = useRef<BeinScheduleEntry[]>([]);
  const kickoffTimerRef = useRef<number | null>(null);
  const dailyCutoffTimerRef = useRef<number | null>(null);
  const epgCutoffTimerRef = useRef<number | null>(null);
  const sourceMode = settings.matchSourceMode || 'default';

  useEffect(() => {
    matchesRef.current = matches;
  }, [matches]);

  useEffect(() => {
    onModalActiveChange?.(Boolean(activePlayback));
  }, [activePlayback, onModalActiveChange]);

  const applyBeinScheduleAndCache = useCallback(
    async (
      list: SportMatch[],
      forceRefreshEpg: boolean,
      nowMs: number
    ): Promise<SportMatch[]> => {
      if (sourceMode !== 'bein_ar' || !list.length) return list;

      let entries: BeinScheduleEntry[] = [];
      let source: string | undefined;
      let cachedFallback: BeinScheduleEntry[] = [];
      if (!forceRefreshEpg) {
        const cachedEpg = await getCachedBeinEpg();
        if (cachedEpg && cachedEpg.entries.length > 0) {
          if (cachedEpg.source === 'xmltv') {
            entries = cachedEpg.entries;
            source = cachedEpg.source;
          } else {
            cachedFallback = cachedEpg.entries;
          }
        }
      }

      if (!entries.length) {
        try {
          const sched = await fetchBeinSchedule(forceRefreshEpg);
          entries = sched.entries || [];
          source = sched.source;
        } catch {
          // Keep existing cached fallback if offline
        }
      }

      if (!entries.length && cachedFallback.length > 0) {
        entries = cachedFallback;
      }
      if (!entries.length) return list;
      beinScheduleRef.current = entries;
      const { matches: annotated, channelMap } = annotateMatchesWithSchedule(list, entries);
      await saveCachedBeinEpg(entries, channelMap, nowMs, source);
      return annotated;
    },
    [sourceMode]
  );

  const loadMatches = useCallback(
    async (isSilent: boolean, forceRefreshEpg = false) => {
      if (!isSilent && !hasLoadedRef.current) setLoading(true);
      if (isSilent) setRefreshing(true);
      try {
        const data = await fetchMatches(sourceMode);
        if (!mountedRef.current) return;
        const freshList = data.matches || [];
        const mergedList = preserveKnownKickoffTimes(freshList, matchesRef.current);
        const now = Date.now();
        const finalList =
          sourceMode === 'bein_ar'
            ? await applyBeinScheduleAndCache(mergedList, forceRefreshEpg, now)
            : mergedList;
        if (!mountedRef.current) return;
        matchesRef.current = finalList;
        setMatches(finalList);
        setNowMs(now);
        setError(null);
        hasLoadedRef.current = true;
        // Persist matches & only cache brand-new team logo URLs (existing cached logos stay untouched!)
        await saveCachedMatches(finalList, sourceMode, now);
        const logoUrls = collectMatchLogoUrls(finalList)
          .map((u) => getMatchLogoUrl(u))
          .filter((u): u is string => Boolean(u));
        prefetchLogos(logoUrls, 'team');
      } catch (err) {
        if (!mountedRef.current) return;
        if (!hasLoadedRef.current) {
          setError(err instanceof Error ? err.message : 'Unable to load matches.');
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [sourceMode, applyBeinScheduleAndCache]
  );

  // Initial load: enforce 2:00 AM beIN EPG & 2:00 PM matches/logos cutoffs, hydrate cache first
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const bootstrapMatches = async () => {
      beinScheduleRef.current = [];
      const now = Date.now();
      const [clearedFor2pm, clearedEpgFor2am] = await Promise.all([
        clearTeamLogosAndMatchesIfPast2pm(now),
        clearBeinEpgCacheIfPast2am(now),
      ]);
      if (cancelled || !mountedRef.current) return;

      await hydrateCachedLogos('team');
      if (cancelled || !mountedRef.current) return;

      if (!clearedFor2pm) {
        const cached = await getCachedMatches();
        if (cancelled || !mountedRef.current) return;
        if (cached && cached.matches.length > 0) {
          const hydratedList =
            sourceMode === 'bein_ar'
              ? await applyBeinScheduleAndCache(cached.matches, clearedEpgFor2am, Date.now())
              : cached.matches;
          if (cancelled || !mountedRef.current) return;
          matchesRef.current = hydratedList;
          setMatches(hydratedList);
          setNowMs(Date.now());
          setError(null);
          hasLoadedRef.current = true;
          setLoading(false);
          const logoUrls = collectMatchLogoUrls(hydratedList)
            .map((u) => getMatchLogoUrl(u))
            .filter((u): u is string => Boolean(u));
          prefetchLogos(logoUrls, 'team');
          return;
        }
      }

      hasLoadedRef.current = false;
      await loadMatches(false, clearedEpgFor2am);
    };

    void bootstrapMatches();

    // Check 2:00 AM beIN EPG & 2:00 PM matches cutoffs whenever user returns to the app/tab
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      void Promise.all([
        clearTeamLogosAndMatchesIfPast2pm(now),
        clearBeinEpgCacheIfPast2am(now),
      ]).then(([clearedMatches, clearedEpg]) => {
        if (!mountedRef.current) return;
        if (clearedMatches) {
          hasLoadedRef.current = false;
          setMatches([]);
          void loadMatches(false, clearedEpg);
        } else if (clearedEpg && sourceMode === 'bein_ar') {
          beinScheduleRef.current = [];
          void loadMatches(true, true);
        }
      });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mountedRef.current = false;
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (kickoffTimerRef.current) {
        window.clearTimeout(kickoffTimerRef.current);
        kickoffTimerRef.current = null;
      }
      if (dailyCutoffTimerRef.current) {
        window.clearTimeout(dailyCutoffTimerRef.current);
        dailyCutoffTimerRef.current = null;
      }
      if (epgCutoffTimerRef.current) {
        window.clearTimeout(epgCutoffTimerRef.current);
        epgCutoffTimerRef.current = null;
      }
    };
  }, [loadMatches, sourceMode, applyBeinScheduleAndCache]);

  // Schedule ONE exact refresh timer for the next upcoming match kickoff time (no blind 60s polling)
  useEffect(() => {
    if (kickoffTimerRef.current) {
      window.clearTimeout(kickoffTimerRef.current);
      kickoffTimerRef.current = null;
    }
    if (!matches.length) return;
    const delayMs = getNextMatchRefreshDelayMs(matches, Date.now());
    if (delayMs === null) return;
    kickoffTimerRef.current = window.setTimeout(() => {
      kickoffTimerRef.current = null;
      if (mountedRef.current) {
        void loadMatches(true);
      }
    }, delayMs);
    return () => {
      if (kickoffTimerRef.current) {
        window.clearTimeout(kickoffTimerRef.current);
        kickoffTimerRef.current = null;
      }
    };
  }, [matches, loadMatches]);

  // Schedule next local 2:00 PM matches/logos cleanup boundary while app stays open
  useEffect(() => {
    const now = Date.now();
    const next2pm = getNextDaily2pmCutoffMs(now);
    const delay = Math.min(2_147_483_647, Math.max(1_000, next2pm - now + 1_000));
    dailyCutoffTimerRef.current = window.setTimeout(() => {
      dailyCutoffTimerRef.current = null;
      void clearTeamLogosAndMatchesIfPast2pm(Date.now()).then((cleared) => {
        if (cleared && mountedRef.current) {
          hasLoadedRef.current = false;
          setMatches([]);
          void loadMatches(false);
        }
      });
    }, delay);
    return () => {
      if (dailyCutoffTimerRef.current) {
        window.clearTimeout(dailyCutoffTimerRef.current);
        dailyCutoffTimerRef.current = null;
      }
    };
  }, [nowMs, loadMatches]);

  // Schedule next local 2:00 AM beIN EPG cache expiry & renewal boundary while app stays open
  useEffect(() => {
    const now = Date.now();
    const next2am = getNextDaily2amCutoffMs(now);
    const delay = Math.min(2_147_483_647, Math.max(1_000, next2am - now + 1_000));
    epgCutoffTimerRef.current = window.setTimeout(() => {
      epgCutoffTimerRef.current = null;
      void clearBeinEpgCacheIfPast2am(Date.now()).then((cleared) => {
        if (cleared && mountedRef.current && sourceMode === 'bein_ar') {
          beinScheduleRef.current = [];
          void loadMatches(true, true);
        }
      });
    }, delay);
    return () => {
      if (epgCutoffTimerRef.current) {
        window.clearTimeout(epgCutoffTimerRef.current);
        epgCutoffTimerRef.current = null;
      }
    };
  }, [nowMs, sourceMode, loadMatches]);

  // Do not steal D-pad focus from the sidebar when matches finish loading;
  // user presses Right to enter the Matches tab (1:1 Android TV behavior).

  const launchDefaultMatch = useCallback(
    async (match: SportMatch) => {
      try {
        const res = await resolveMatchStreams({
          watchUrl: match.watchUrl,
          externalMatchId: match.externalMatchId,
          matchCardId: match.id,
        });
        if (!mountedRef.current) {
          void destroyMatchSession(res.sessionId);
          return;
        }
        if (res.servers.length > 0) {
          setActivePlayback({
            match,
            sessionId: res.sessionId,
            servers: res.servers,
            initialServerIndex: 0,
            embedUrl: res.embedUrl,
            embedReferer: res.embedReferer,
          });
        } else if (res.embedUrl) {
          setActivePlayback({
            match,
            servers: [],
            initialServerIndex: 0,
            embedUrl: res.embedUrl,
            embedReferer: res.embedReferer,
          });
        } else {
          onNotify(res.errorMessage || 'No stream available');
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Connection failed');
      }
    },
    [onNotify]
  );

  const handleOpenMatch = useCallback(
    async (match: SportMatch) => {
      if (resolvingId) return;
      rememberFocus('matches', `match:${match.id}`);
      setResolvingId(match.id);
      try {
        if (settings.matchSourceMode === 'bein_ar' && settings.beinFavoriteCategoryId) {
          try {
            let chNum: number | null =
              match.beinChannelNumber && match.beinChannelNumber >= 1 && match.beinChannelNumber <= 9
                ? match.beinChannelNumber
                : null;
            if (!chNum) {
              let scheduleEntries = beinScheduleRef.current;
              if (!scheduleEntries.length) {
                const cachedEpg = await getCachedBeinEpg();
                if (cachedEpg && cachedEpg.entries.length > 0) {
                  scheduleEntries = cachedEpg.entries;
                  beinScheduleRef.current = scheduleEntries;
                } else {
                  const scheduleData = await fetchBeinSchedule(false);
                  scheduleEntries = scheduleData.entries || [];
                  beinScheduleRef.current = scheduleEntries;
                }
              }
              chNum = findBeinChannelInSchedule(match, scheduleEntries);
            }
            if (chNum && chNum >= 1 && chNum <= 9) {
              const target = await resolveBeinChannelTarget({
                selectedCategoryId: settings.beinFavoriteCategoryId,
                channelNumber: chNum,
                favoriteCategories,
                portals,
              });
              if (target && mountedRef.current) {
                onPlayStalkerChannel(target.portal, target.item, target.playlist);
                return;
              }
            }
          } catch {
            // Fall back seamlessly to default match source
          }
        }
        await launchDefaultMatch(match);
      } finally {
        if (mountedRef.current) setResolvingId(null);
      }
    },
    [
      resolvingId,
      settings.matchSourceMode,
      settings.beinFavoriteCategoryId,
      favoriteCategories,
      portals,
      onPlayStalkerChannel,
      launchDefaultMatch,
    ]
  );

  const visibleMatches = useMemo(() => {
    if (sourceMode === 'bein_ar' && settings.hideUnmatchedBeinMatches) {
      return matches.filter(
        (m) => Boolean(m.beinChannelNumber && m.beinChannelNumber >= 1 && m.beinChannelNumber <= 9)
      );
    }
    return matches;
  }, [matches, sourceMode, settings.hideUnmatchedBeinMatches]);

  const closePlayer = useCallback(() => {
    const returnId = activePlayback?.match.id;
    setActivePlayback(null);
    waitAndFocus({
      focusKey: returnId ? `match:${returnId}` : recallFocus('matches'),
      selector: 'main [data-focus-default="true"]',
    });
  }, [activePlayback]);

  return (
    <div className="flex h-full flex-col overflow-hidden px-[0.75rem] pt-[0.875rem]">
      {/* 1:1 Android Top Bar (minHeight 46dp = 2.875rem, Refresh 46dp = 2.875rem) */}
      <div className="mb-[0.375rem] flex min-h-[2.875rem] shrink-0 items-center justify-between px-[0.375rem]">
        <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
          Matches
        </h1>
        <button
          type="button"
          data-focusable="true"
          data-focus-scale="none"
          onClick={() => void loadMatches(true, true)}
          aria-label="Refresh"
          className="zen-add-square flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
        >
          <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
        {loading ? (
          <ZenMatchesLoading />
        ) : error ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center p-[1.5rem] text-center">
            <div className="zen-icon-chip mb-[1rem] flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.4375rem] text-[#D4AF37]">
              <ZenMatchesIcon className="h-[2.375rem] w-[2.375rem]" />
            </div>
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">{error}</p>
            <button
              type="button"
              data-focusable="true"
              data-focus-default="true"
              data-focus-scale="none"
              onClick={() => void loadMatches(false)}
              className="zen-btn-primary mt-[1rem] flex h-[2.625rem] items-center px-[1.25rem] text-[0.875rem] font-bold"
            >
              <ZenRefreshIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
              Retry
            </button>
          </div>
        ) : visibleMatches.length === 0 ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center px-[1.5rem] text-center">
            <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.4375rem] text-[#D4AF37]">
              <ZenMatchesIcon className="h-[2.375rem] w-[2.375rem]" />
            </div>
            <p className="font-display mt-[1rem] text-[1rem] font-bold text-[#F4F1EA]">
              {sourceMode === 'bein_ar' && settings.hideUnmatchedBeinMatches && matches.length > 0
                ? 'No beIN matched games today'
                : 'No matches today'}
            </p>
            <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
              {sourceMode === 'bein_ar' && settings.hideUnmatchedBeinMatches && matches.length > 0
                ? 'Turn off "Hide unmatched matches" in Settings to view all games.'
                : 'Check back closer to kickoff for live streams.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-[0.625rem]">
            {visibleMatches.map((match, idx) => {
              const live = isMatchLiveNow(match, nowMs);
              const ended = match.status === 'finished';
              const hasScore = match.homeScore != null && match.awayScore != null;
              const finalScore = hasScore ? `${match.homeScore} - ${match.awayScore}` : '';
              const isResolving = resolvingId === match.id;

              const cardClass = live
                ? 'border-2 border-[#E54856]/70 bg-gradient-to-br from-[#541923] to-[#300E14]'
                : ended
                  ? 'border border-[#2C2C32] bg-gradient-to-br from-[#1A1A1E] to-[#121215]'
                  : 'border-[1.5px] border-[#D4AF37]/55 bg-gradient-to-br from-[#423514] to-[#28200C]';

              return (
                <button
                  key={match.id}
                  type="button"
                  data-focusable="true"
                  data-focus-key={`match:${match.id}`}
                  data-focus-default={idx === 0 ? 'true' : undefined}
                  data-focus-scale="none"
                  data-card-variant={live ? 'live' : ended ? 'ended' : 'upcoming'}
                  aria-label={`${match.homeName} vs ${match.awayName}`}
                  onClick={() => {
                    if (live) {
                      void handleOpenMatch(match);
                    } else if (ended) {
                      onNotify('FT');
                    } else {
                      onNotify(match.localTimeText || 'TBD');
                    }
                  }}
                  className={`relative flex min-h-[6.75rem] w-full items-center justify-between rounded-[0.875rem] px-[0.625rem] py-[0.625rem] text-center transition-colors ${cardClass}`}
                >
                  <TeamLogoSlot logoUrl={match.homeLogo} teamName={match.homeName} ended={ended} />

                  <div className="flex w-[3.75rem] shrink-0 flex-col items-center justify-center">
                    {isResolving ? (
                      <ZenMatchesIcon className="zen-matches-ball-spin h-[1.75rem] w-[1.75rem] text-[#D4AF37]" />
                    ) : live ? (
                      <span className="text-[1.1875rem] font-bold tracking-[0.04em] text-[#F4F1EA]">
                        VS
                      </span>
                    ) : ended ? (
                      <>
                        <span className="text-[1.1875rem] font-bold tabular-nums text-[#9E9B93]">
                          {hasScore ? finalScore : 'FT'}
                        </span>
                        {hasScore && (
                          <span className="mt-[0.125rem] text-[0.75rem] font-bold text-[#9E9B93]/75">
                            FT
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="text-[1.1875rem] font-bold tracking-[0.04em] text-[#F4F1EA]">
                          VS
                        </span>
                        <span className="mt-[0.25rem] text-[1rem] font-bold tabular-nums text-[#F4F1EA]">
                          {match.localTimeText || 'TBD'}
                        </span>
                      </>
                    )}
                    {settings.matchSourceMode === 'bein_ar' &&
                      match.beinChannelNumber &&
                      match.beinChannelNumber >= 1 &&
                      match.beinChannelNumber <= 9 && (
                        <span className="mt-[0.25rem] text-[0.6875rem] font-bold tracking-wide text-[#D4AF37]">
                          beIN {match.beinChannelNumber}
                        </span>
                      )}
                  </div>

                  <TeamLogoSlot logoUrl={match.awayLogo} teamName={match.awayName} ended={ended} />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {activePlayback && (
        <MatchPlayerModal
          match={activePlayback.match}
          sessionId={activePlayback.sessionId}
          servers={activePlayback.servers}
          initialServerIndex={activePlayback.initialServerIndex}
          embedUrl={activePlayback.embedUrl}
          embedReferer={activePlayback.embedReferer}
          onClose={closePlayer}
        />
      )}
    </div>
  );
};
