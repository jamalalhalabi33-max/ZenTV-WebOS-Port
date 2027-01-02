import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  FavoriteCategory,
  ResolvedBeinServer,
  SportMatch,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { fetchMatches, fetchMatchStatuses, getMatchLogoUrl } from '../lib/api';
import {
  getEffectiveBeinCategoryIds,
  resolveBeinServersForChannel,
  selectInitialMatchServer,
} from '../lib/beinResolver';
import { rememberFocus } from '../lib/dpad';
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
import {
  buildContinuousRoundedRectPath,
  MATCH_CARD_CORNER_SMOOTHING,
  MATCH_CARD_RADIUS_TV_DP,
} from '../lib/squircle';
import { getSavedMatchServerKey, setSavedMatchServerKey } from '../lib/storage';
import { ZenMatchesIcon, ZenRefreshIcon } from './ZenIcons';
import { ZenMatchesLoading } from './ZenLoading';

const ENDGAME_POLL_INTERVAL_MS = 2 * 60_000;

type LogoStatus = 'loading' | 'ready' | 'failed';

export interface MatchPlaybackContext {
  channelNumber: number;
  servers: ResolvedBeinServer[];
  activeServerKey: string;
}

interface MatchesViewProps {
  settings: AppSettings;
  portals: StalkerPortal[];
  favoriteCategories: FavoriteCategory[];
  onPlayStalkerChannel: (
    portal: StalkerPortal,
    item: StalkerMediaItem,
    playlist: StalkerMediaItem[],
    matchContext?: MatchPlaybackContext
  ) => void;
  onNotify: (msg: string) => void;
  onModalActiveChange?: (active: boolean) => void;
}

interface MatchCardProps {
  match: SportMatch;
  live: boolean;
  localKickoff: string;
  isResolving: boolean;
  homeSrc: string;
  awaySrc: string;
  isDefault: boolean;
  onLogoError: (rawUrl: string) => void;
  onClick: () => void;
}

const MatchCard: React.FC<MatchCardProps> = React.memo(({
  match,
  live,
  localKickoff,
  isResolving,
  homeSrc,
  awaySrc,
  isDefault,
  onLogoError,
  onClick,
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [geom, setGeom] = useState<{ w: number; h: number; dp: number } | null>(null);

  const measure = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return;
    const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 32;
    const dp = rootPx / 16;
    const w = Math.round(rect.width * 10) / 10;
    const h = Math.round(rect.height * 10) / 10;
    setGeom((prev) => (prev && prev.w === w && prev.h === h && prev.dp === dp ? prev : { w, h, dp }));
  }, []);

  useLayoutEffect(() => {
    measure();
    if (typeof window === 'undefined') return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && btnRef.current) {
      ro = new ResizeObserver(() => measure());
      ro.observe(btnRef.current);
    }
    window.addEventListener('resize', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const gradId = useMemo(() => `zen-match-grad-${match.id.replace(/[^a-zA-Z0-9_-]/g, '')}`, [match.id]);

  const paths = useMemo(() => {
    if (!geom) return null;
    const { w, h, dp } = geom;
    const restStroke = (live ? 2.0 : 1.5) * dp;
    const focusStroke = (live ? 2.5 : 1.5) * dp;
    const radius = MATCH_CARD_RADIUS_TV_DP * dp;
    const restInset = restStroke * 0.5;
    const focusInset = focusStroke * 0.5;
    return {
      restStroke,
      focusStroke,
      restD: buildContinuousRoundedRectPath(
        restInset,
        restInset,
        w - restInset,
        h - restInset,
        Math.max(0, radius - restInset),
        MATCH_CARD_CORNER_SMOOTHING
      ),
      focusD: buildContinuousRoundedRectPath(
        focusInset,
        focusInset,
        w - focusInset,
        h - focusInset,
        Math.max(0, radius - focusInset),
        MATCH_CARD_CORNER_SMOOTHING
      ),
    };
  }, [geom, live]);

  return (
    <button
      ref={btnRef}
      type="button"
      data-focusable="true"
      data-focus-key={`match:${match.id}`}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={live ? 'live' : 'upcoming'}
      aria-label={`${match.homeName} vs ${match.awayName}`}
      onClick={onClick}
      className="zen-match-card relative flex min-h-[8.5rem] w-full items-center justify-between px-[0.625rem] py-[0.625rem] text-center"
    >
      {geom && paths ? (
        <svg
          aria-hidden="true"
          width={geom.w}
          height={geom.h}
          viewBox={`0 0 ${geom.w} ${geom.h}`}
          className="pointer-events-none absolute left-0 top-0 h-full w-full"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={live ? '#541923' : '#423514'} />
              <stop offset="100%" stopColor={live ? '#300E14' : '#28200C'} />
            </linearGradient>
          </defs>
          <path
            className="zen-match-card-svg-rest"
            d={paths.restD}
            fill={`url(#${gradId})`}
            stroke={live ? 'rgba(229, 72, 86, 0.70)' : 'rgba(212, 175, 55, 0.55)'}
            strokeWidth={paths.restStroke}
            strokeLinejoin="round"
          />
          <path
            className="zen-match-card-svg-focus"
            d={paths.focusD}
            fill={live ? '#661E2B' : '#4D3E17'}
            stroke={live ? '#FF6675' : 'rgba(212, 175, 55, 0.70)'}
            strokeWidth={paths.focusStroke}
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-0 h-full w-full rounded-[1.0625rem] ${
            live
              ? 'border-2 border-[#E54856]/70 bg-gradient-to-br from-[#541923] to-[#300E14]'
              : 'border-[1.5px] border-[#D4AF37]/55 bg-gradient-to-br from-[#423514] to-[#28200C]'
          }`}
        />
      )}

      <div className="relative z-10 flex min-w-0 flex-1 items-center justify-center overflow-hidden">
        <img
          src={homeSrc}
          alt={match.homeName}
          onError={() => onLogoError(match.homeLogo)}
          draggable={false}
          className="h-[6rem] w-[6rem] select-none object-contain p-[0.25rem] opacity-100"
        />
      </div>

      <div className="relative z-10 flex w-[4rem] shrink-0 flex-col items-center justify-center">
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

      <div className="relative z-10 flex min-w-0 flex-1 items-center justify-center overflow-hidden">
        <img
          src={awaySrc}
          alt={match.awayName}
          onError={() => onLogoError(match.awayLogo)}
          draggable={false}
          className="h-[6rem] w-[6rem] select-none object-contain p-[0.25rem] opacity-100"
        />
      </div>
    </button>
  );
});

MatchCard.displayName = 'MatchCard';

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

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const kickoffTimerRef = useRef<number | null>(null);
  const endgameTimerRef = useRef<number | null>(null);
  const epgCutoffTimerRef = useRef<number | null>(null);
  const logoAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    onModalActiveChange?.(false);
  }, [onModalActiveChange]);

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

  // Schedule ONE exact timer for the next match state transition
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
        const picked = selectInitialMatchServer(
          servers,
          getSavedMatchServerKey(chNum),
          (s) => s.id
        );
        if (picked) {
          if (picked.shouldPersist) {
            setSavedMatchServerKey(chNum, picked.item.id);
          }
          onPlayStalkerChannel(picked.item.portal, picked.item.item, picked.item.playlist, {
            channelNumber: chNum,
            servers,
            activeServerKey: picked.item.id,
          });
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

  const handleLogoError = useCallback((rawUrl: string) => {
    setLogoStatusMap((prev) => ({ ...prev, [rawUrl]: 'failed' }));
  }, []);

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
      <div className="mb-[0.375rem] flex min-h-[2.875rem] shrink-0 items-center justify-between px-[0.375rem]">
        <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
          Matches
        </h1>
      </div>

      <div className="zen-scroll zen-top-clip min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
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
              return (
                <MatchCard
                  key={match.id}
                  match={match}
                  live={live}
                  localKickoff={localKickoff}
                  isResolving={resolvingId === match.id}
                  homeSrc={logoSrcMap[match.homeLogo]}
                  awaySrc={logoSrcMap[match.awayLogo]}
                  isDefault={idx === 0}
                  onLogoError={handleLogoError}
                  onClick={() => {
                    if (live) {
                      void handleOpenMatch(match);
                    } else {
                      onNotify(localKickoff);
                    }
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

