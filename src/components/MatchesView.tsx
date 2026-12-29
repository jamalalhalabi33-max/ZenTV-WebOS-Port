import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  FavoriteCategory,
  ResolvedBeinServer,
  SportMatch,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { fetchMatches, fetchMatchStatuses, getMatchLogoUrl } from '../lib/api';
import { getEffectiveBeinCategoryIds, resolveBeinServersForChannel } from '../lib/beinResolver';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import {
  applyEspnStatusesToMatches,
  formatMatchLocalTime,
  getNextDaily2amCutoffMs,
  getNextMatchRefreshDelayMs,
  hasMatchInEndgameWindow,
  isMatchEndedOrExpired,
  isMatchLiveNow,
} from '../lib/matchesSchedule';
import {
  clearTeamLogosAndMatchesIfPast2am,
  getCachedMatches,
  getCachedPolishedTeamLogoSync,
  hydrateCachedLogos,
  resolveAndCachePolishedTeamLogo,
  saveCachedMatchesDaily,
} from '../lib/persistentCache';
import { MatchServerPickerModal } from './MatchServerPickerModal';
import { ZenMatchesIcon, ZenRefreshIcon } from './ZenIcons';
import { ZenMatchesLoading } from './ZenLoading';

const ENDGAME_POLL_INTERVAL_MS = 2 * 60_000;

type LogoStatus = 'loading' | 'ready' | 'failed';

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
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  // Keyed by raw logo URL -> polished PNG data URL (or status)
  const [logoSrcMap, setLogoSrcMap] = useState<Record<string, string>>({});
  const [logoStatusMap, setLogoStatusMap] = useState<Record<string, LogoStatus>>({});
  const [logosHydrated, setLogosHydrated] = useState(false);

  const [serverPicker, setServerPicker] = useState<{
    matchId: string;
    channelNumber: number;
    servers: ResolvedBeinServer[];
  } | null>(null);

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const kickoffTimerRef = useRef<number | null>(null);
  const endgameTimerRef = useRef<number | null>(null);
  const epgCutoffTimerRef = useRef<number | null>(null);
  const logoAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    onModalActiveChange?.(Boolean(serverPicker));
  }, [serverPicker, onModalActiveChange]);

  const ensureLogosPolished = useCallback((list: SportMatch[]) => {
    const urlsToFetch: string[] = [];
    const syncHits: Record<string, string> = {};
    const syncStatuses: Record<string, LogoStatus> = {};

    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      const pair = [m.homeLogo, m.awayLogo];
      for (let j = 0; j < pair.length; j++) {
        const raw = (pair[j] || '').trim();
        if (!raw) continue;
        const cached = getCachedPolishedTeamLogoSync(raw);
        if (cached) {
          syncHits[raw] = cached;
          syncStatuses[raw] = 'ready';
          logoAttemptedRef.current.add(raw);
        } else if (!logoAttemptedRef.current.has(raw)) {
          logoAttemptedRef.current.add(raw);
          syncStatuses[raw] = 'loading';
          urlsToFetch.push(raw);
        }
      }
    }

    if (Object.keys(syncHits).length > 0) {
      setLogoSrcMap((prev) => ({ ...prev, ...syncHits }));
    }
    if (Object.keys(syncStatuses).length > 0) {
      setLogoStatusMap((prev) => ({ ...prev, ...syncStatuses }));
    }

    if (!urlsToFetch.length) return;

    let idx = 0;
    const concurrency = Math.min(4, urlsToFetch.length);
    for (let w = 0; w < concurrency; w++) {
      const runNext = () => {
        if (!mountedRef.current || idx >= urlsToFetch.length) return;
        const raw = urlsToFetch[idx++];
        const proxied = getMatchLogoUrl(raw);
        if (!proxied) {
          if (mountedRef.current) {
            setLogoStatusMap((prev) => ({ ...prev, [raw]: 'failed' }));
          }
          runNext();
          return;
        }
        void resolveAndCachePolishedTeamLogo(proxied, raw)
          .then((dataUrl) => {
            if (!mountedRef.current) return;
            if (dataUrl) {
              setLogoSrcMap((prev) => ({ ...prev, [raw]: dataUrl }));
              setLogoStatusMap((prev) => ({ ...prev, [raw]: 'ready' }));
            } else {
              setLogoStatusMap((prev) => ({ ...prev, [raw]: 'failed' }));
            }
          })
          .finally(runNext);
      };
      runNext();
    }
  }, []);

  const loadMatches = useCallback(
    async (forceRefresh = false) => {
      if (!hasLoadedRef.current) setLoading(true);
      try {
        const data = await fetchMatches(forceRefresh);
        if (!mountedRef.current) return;
        const freshList = data.matches || [];
        const now = Date.now();
        setMatches(freshList);
        setNowMs(now);
        setError(null);
        hasLoadedRef.current = true;
        if (forceRefresh) {
          logoAttemptedRef.current.clear();
        }
        ensureLogosPolished(freshList);
        await saveCachedMatchesDaily(freshList, 'bein_ar', now);
      } catch (err) {
        if (!mountedRef.current) return;
        if (!hasLoadedRef.current) {
          setError(err instanceof Error ? err.message : 'Unable to load matches.');
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [ensureLogosPolished]
  );

  // Initial load: enforce daily 02:00 AM purge for matches + polished team logos, hydrate cache first
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const bootstrapMatches = async () => {
      const now = Date.now();
      const clearedFor2am = await clearTeamLogosAndMatchesIfPast2am(now);
      if (cancelled || !mountedRef.current) return;

      await hydrateCachedLogos('team');
      if (cancelled || !mountedRef.current) return;
      setLogosHydrated(true);

      if (!clearedFor2am) {
        const cached = await getCachedMatches();
        if (cancelled || !mountedRef.current) return;
        if (
          cached &&
          cached.sourceMode === 'bein_ar' &&
          cached.matches.length > 0 &&
          cached.matches.every((m) => Boolean(m.beinChannelNumber && m.beinChannelNumber >= 1 && m.beinChannelNumber <= 9))
        ) {
          setMatches(cached.matches);
          setNowMs(Date.now());
          setError(null);
          hasLoadedRef.current = true;
          ensureLogosPolished(cached.matches);
          setLoading(false);
          return;
        }
      }

      hasLoadedRef.current = false;
      await loadMatches(clearedFor2am);
    };

    void bootstrapMatches();

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      setNowMs(now);
      void clearTeamLogosAndMatchesIfPast2am(now).then((cleared) => {
        if (!mountedRef.current || !cleared) return;
        logoAttemptedRef.current.clear();
        setLogoSrcMap({});
        setLogoStatusMap({});
        hasLoadedRef.current = false;
        setMatches([]);
        void loadMatches(true);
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
      if (endgameTimerRef.current) {
        window.clearInterval(endgameTimerRef.current);
        endgameTimerRef.current = null;
      }
      if (epgCutoffTimerRef.current) {
        window.clearTimeout(epgCutoffTimerRef.current);
        epgCutoffTimerRef.current = null;
      }
    };
  }, [loadMatches, ensureLogosPolished]);

  // Schedule ONE exact timer for the next match state transition:
  // kickoff - 90s (turn red LIVE), kickoff + 95m (begin ESPN whistle checks), or stop cutoff (disappear)
  useEffect(() => {
    if (kickoffTimerRef.current) {
      window.clearTimeout(kickoffTimerRef.current);
      kickoffTimerRef.current = null;
    }
    if (!matches.length) return;
    const delayMs = getNextMatchRefreshDelayMs(matches, nowMs);
    if (delayMs === null) return;
    kickoffTimerRef.current = window.setTimeout(() => {
      kickoffTimerRef.current = null;
      if (mountedRef.current) {
        setNowMs(Date.now());
      }
    }, delayMs);
    return () => {
      if (kickoffTimerRef.current) {
        window.clearTimeout(kickoffTimerRef.current);
        kickoffTimerRef.current = null;
      }
    };
  }, [matches, nowMs]);

  // Real-time whistle detection ONLY while at least one live match is past minute 95
  useEffect(() => {
    if (endgameTimerRef.current) {
      window.clearInterval(endgameTimerRef.current);
      endgameTimerRef.current = null;
    }
    if (!hasMatchInEndgameWindow(matches, nowMs)) return;

    const checkWhistle = () => {
      if (!mountedRef.current || document.visibilityState !== 'visible') return;
      void fetchMatchStatuses()
        .then((res) => {
          if (!mountedRef.current || !res.statuses || !res.statuses.length) return;
          setMatches((prev) => {
            const updated = applyEspnStatusesToMatches(prev, res.statuses);
            if (updated.changed) {
              void saveCachedMatchesDaily(updated.matches, 'bein_ar', Date.now());
            }
            return updated.matches;
          });
          setNowMs(Date.now());
        })
        .catch(() => {
          // Non-fatal: hard stopEpochMs fallback automatically hides ended matches
        });
    };

    checkWhistle();
    endgameTimerRef.current = window.setInterval(checkWhistle, ENDGAME_POLL_INTERVAL_MS);
    return () => {
      if (endgameTimerRef.current) {
        window.clearInterval(endgameTimerRef.current);
        endgameTimerRef.current = null;
      }
    };
  }, [matches, nowMs]);

  // Schedule next local 02:00 AM purge & refresh boundary while app stays open
  useEffect(() => {
    const now = Date.now();
    const next2am = getNextDaily2amCutoffMs(now);
    const delay = Math.min(2_147_483_647, Math.max(1_000, next2am - now + 1_000));
    epgCutoffTimerRef.current = window.setTimeout(() => {
      epgCutoffTimerRef.current = null;
      void clearTeamLogosAndMatchesIfPast2am(Date.now()).then((cleared) => {
        if (cleared && mountedRef.current) {
          logoAttemptedRef.current.clear();
          setLogoSrcMap({});
          setLogoStatusMap({});
          hasLoadedRef.current = false;
          setMatches([]);
          void loadMatches(true);
        }
      });
    }, delay);
    return () => {
      if (epgCutoffTimerRef.current) {
        window.clearTimeout(epgCutoffTimerRef.current);
        epgCutoffTimerRef.current = null;
      }
    };
  }, [nowMs, loadMatches]);

  const handleOpenMatch = useCallback(
    async (match: SportMatch) => {
      if (resolvingId) return;
      rememberFocus('matches', `match:${match.id}`);
      const chNum =
        match.beinChannelNumber && match.beinChannelNumber >= 1 && match.beinChannelNumber <= 9
          ? match.beinChannelNumber
          : 0;
      if (!chNum) {
        onNotify('Channel unavailable for this match.');
        return;
      }
      const beinCatIds = getEffectiveBeinCategoryIds(settings);
      if (beinCatIds.length === 0) {
        onNotify('Select your beIN SPORTS category in Settings > Match source.');
        return;
      }

      setResolvingId(match.id);
      try {
        const servers = await resolveBeinServersForChannel({
          selectedCategoryIds: beinCatIds,
          channelNumber: chNum,
          favoriteCategories,
          portals,
        });
        if (!mountedRef.current) return;
        if (servers.length === 1) {
          const s = servers[0];
          onPlayStalkerChannel(s.portal, s.item, s.playlist);
          return;
        }
        if (servers.length > 1) {
          setServerPicker({ matchId: match.id, channelNumber: chNum, servers });
          return;
        }
        onNotify(`beIN SPORTS ${chNum} was not found in your selected categories.`);
      } catch {
        onNotify(`Unable to load beIN SPORTS ${chNum}.`);
      } finally {
        if (mountedRef.current) setResolvingId(null);
      }
    },
    [resolvingId, settings, favoriteCategories, portals, onPlayStalkerChannel, onNotify]
  );

  // Hide any match that has ended (ESPN whistle or safety stop cutoff) or lacks either resolved logo
  const visibleMatches = useMemo(() => {
    if (!logosHydrated) return [];
    return matches.filter((m) => {
      if (isMatchEndedOrExpired(m, nowMs)) return false;
      const hRaw = (m.homeLogo || '').trim();
      const aRaw = (m.awayLogo || '').trim();
      if (!hRaw || !aRaw) return false;
      const hStatus = logoStatusMap[hRaw];
      const aStatus = logoStatusMap[aRaw];
      return hStatus === 'ready' && aStatus === 'ready' && Boolean(logoSrcMap[hRaw]) && Boolean(logoSrcMap[aRaw]);
    });
  }, [matches, logoStatusMap, logoSrcMap, logosHydrated, nowMs]);

  const anyLogosStillLoading = useMemo(() => {
    if (!matches.length) return false;
    return matches.some((m) => {
      if (isMatchEndedOrExpired(m, nowMs)) return false;
      const hRaw = (m.homeLogo || '').trim();
      const aRaw = (m.awayLogo || '').trim();
      if (!hRaw || !aRaw) return false;
      const hs = logoStatusMap[hRaw];
      const as = logoStatusMap[aRaw];
      return !hs || hs === 'loading' || !as || as === 'loading';
    });
  }, [matches, logoStatusMap, nowMs]);

  return (
    <div className="flex h-full flex-col overflow-hidden px-[0.75rem] pt-[0.875rem]">
      {/* 1:1 Android Top Bar (minHeight 46dp = 2.875rem) — automatic live/endgame lifecycle, no manual refresh button needed */}
      <div className="mb-[0.375rem] flex min-h-[2.875rem] shrink-0 items-center justify-between px-[0.375rem]">
        <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
          Matches
        </h1>
      </div>

      <div className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
        {loading || (visibleMatches.length === 0 && anyLogosStillLoading && !error) ? (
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
              onClick={() => void loadMatches(true)}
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
              No matches today
            </p>
            <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
              Check back closer to kickoff for live beIN SPORTS games.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-[0.625rem]">
            {visibleMatches.map((match, idx) => {
              const live = isMatchLiveNow(match, nowMs);
              const localKickoff = formatMatchLocalTime(match);
              const isResolving = resolvingId === match.id;
              const homeSrc = logoSrcMap[match.homeLogo];
              const awaySrc = logoSrcMap[match.awayLogo];

              const cardClass = live
                ? 'border-2 border-[#E54856]/70 bg-gradient-to-br from-[#541923] to-[#300E14]'
                : 'border-[1.5px] border-[#D4AF37]/55 bg-gradient-to-br from-[#423514] to-[#28200C]';

              return (
                <button
                  key={match.id}
                  type="button"
                  data-focusable="true"
                  data-focus-key={`match:${match.id}`}
                  data-focus-default={idx === 0 ? 'true' : undefined}
                  data-focus-scale="none"
                  data-card-variant={live ? 'live' : 'upcoming'}
                  aria-label={`${match.homeName} vs ${match.awayName}`}
                  onClick={() => {
                    if (live) {
                      void handleOpenMatch(match);
                    } else {
                      onNotify(localKickoff);
                    }
                  }}
                  className={`relative flex min-h-[8.5rem] w-full items-center justify-between rounded-[0.875rem] px-[0.625rem] py-[0.625rem] text-center transition-colors ${cardClass}`}
                >
                  <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden">
                    <img
                      src={homeSrc}
                      alt={match.homeName}
                      onError={() =>
                        setLogoStatusMap((prev) => ({ ...prev, [match.homeLogo]: 'failed' }))
                      }
                      draggable={false}
                      className="h-[6rem] w-[6rem] select-none object-contain p-[0.25rem] opacity-100"
                    />
                  </div>

                  <div className="flex w-[4rem] shrink-0 flex-col items-center justify-center">
                    {isResolving ? (
                      <ZenMatchesIcon className="zen-matches-ball-spin h-[1.75rem] w-[1.75rem] text-[#D4AF37]" />
                    ) : live ? (
                      <span className="text-[1.25rem] font-bold tracking-[0.04em] text-[#F4F1EA]">
                        VS
                      </span>
                    ) : (
                      <>
                        <span className="text-[0.84375rem] font-bold tracking-[0.04em] text-[#D4AF37]">
                          VS
                        </span>
                        <span className="mt-[0.125rem] text-[1rem] font-bold tabular-nums text-[#F4F1EA]">
                          {localKickoff}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden">
                    <img
                      src={awaySrc}
                      alt={match.awayName}
                      onError={() =>
                        setLogoStatusMap((prev) => ({ ...prev, [match.awayLogo]: 'failed' }))
                      }
                      draggable={false}
                      className="h-[6rem] w-[6rem] select-none object-contain p-[0.25rem] opacity-100"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <MatchServerPickerModal
        open={Boolean(serverPicker)}
        channelNumber={serverPicker?.channelNumber ?? null}
        servers={serverPicker?.servers ?? []}
        onSelect={(server) => {
          setServerPicker(null);
          onPlayStalkerChannel(server.portal, server.item, server.playlist);
        }}
        onClose={() => {
          const returnId = serverPicker?.matchId;
          setServerPicker(null);
          waitAndFocus({
            focusKey: returnId ? `match:${returnId}` : recallFocus('matches'),
            selector: 'main [data-focus-default="true"]',
          });
        }}
      />
    </div>
  );
};
