import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Server } from 'lucide-react';
import type {
  AppSettings,
  FavoriteCategory,
  MatchServer,
  PlayerEngine,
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
import { findBeinChannelInSchedule } from '../lib/beinMatcher';
import { resolveBeinChannelTarget } from '../lib/beinResolver';
import { isBackEvent, recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { MatchPlayerModal } from './MatchPlayerModal';
import { ZenCloseIcon, ZenMatchesIcon, ZenRefreshIcon } from './ZenIcons';

const AUTO_REFRESH_MS = 60_000;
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

/** 1:1 item_match_card.xml: 96dp x 96dp (6rem x 6rem) equidistant team logo inside flex-1 half */
const TeamLogoSlot: React.FC<TeamLogoSlotProps> = ({ logoUrl, teamName, ended }) => {
  const [failed, setFailed] = useState(false);
  const proxied = getMatchLogoUrl(logoUrl);

  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  return (
    <div className="flex flex-1 items-center justify-center">
      {proxied && !failed ? (
        <img
          src={proxied}
          alt={teamName}
          onError={() => setFailed(true)}
          draggable={false}
          className={`h-[6rem] w-[6rem] select-none object-contain p-[0.25rem] ${
            ended ? 'opacity-45 grayscale-[55%] brightness-75' : 'opacity-100'
          }`}
        />
      ) : (
        <div
          className={`flex h-[6rem] w-[6rem] flex-col items-center justify-center text-center ${
            ended ? 'opacity-45' : 'opacity-90'
          }`}
        >
          <ZenMatchesIcon className="h-[3rem] w-[3rem] text-[#D4AF37]/75" />
          {teamName && (
            <span className="font-arabic mt-[0.25rem] line-clamp-1 max-w-full text-[0.7rem] font-bold text-[#F4F1EA]">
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
  onSwitchEngine: (engine: PlayerEngine) => void;
  onNotify: (msg: string) => void;
  onModalActiveChange?: (active: boolean) => void;
}

export const MatchesView: React.FC<MatchesViewProps> = ({
  settings,
  portals,
  favoriteCategories,
  onPlayStalkerChannel,
  onSwitchEngine,
  onNotify,
  onModalActiveChange,
}) => {
  const [matches, setMatches] = useState<SportMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [sourcePicker, setSourcePicker] = useState<{
    match: SportMatch;
    sessionId?: string;
    servers: MatchServer[];
    embedUrl?: string | null;
    embedReferer?: string | null;
  } | null>(null);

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

  useEffect(() => {
    onModalActiveChange?.(Boolean(sourcePicker || activePlayback));
  }, [sourcePicker, activePlayback, onModalActiveChange]);

  const loadMatches = useCallback(
    async (isSilent: boolean) => {
      if (!isSilent && !hasLoadedRef.current) setLoading(true);
      if (isSilent) setRefreshing(true);
      try {
        const data = await fetchMatches(settings.matchSourceMode || 'default');
        if (!mountedRef.current) return;
        setMatches((prev) => preserveKnownKickoffTimes(data.matches || [], prev));
        setNowMs(Date.now());
        setError(null);
        hasLoadedRef.current = true;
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
    [settings.matchSourceMode]
  );

  useEffect(() => {
    mountedRef.current = true;
    void loadMatches(false);

    const pollId = window.setInterval(() => {
      void loadMatches(true);
    }, AUTO_REFRESH_MS);

    return () => {
      mountedRef.current = false;
      window.clearInterval(pollId);
    };
  }, [loadMatches]);

  useEffect(() => {
    if (!loading && matches.length > 0 && !activePlayback && !sourcePicker) {
      waitAndFocus({
        focusKey: recallFocus('matches'),
        selector: 'main [data-focus-default="true"]',
        timeoutMs: 600,
      });
    }
  }, [loading, matches.length, activePlayback, sourcePicker]);

  useEffect(() => {
    if (!sourcePicker) return;
    waitAndFocus({ selector: '[data-focus-picker-default="true"]', timeoutMs: 400 });
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        const sid = sourcePicker.sessionId;
        const mId = sourcePicker.match.id;
        setSourcePicker(null);
        void destroyMatchSession(sid);
        waitAndFocus({ focusKey: `match:${mId}`, selector: 'main [data-focus-default="true"]' });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [sourcePicker]);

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
        if (res.servers.length === 1) {
          setActivePlayback({
            match,
            sessionId: res.sessionId,
            servers: res.servers,
            initialServerIndex: 0,
            embedUrl: res.embedUrl,
            embedReferer: res.embedReferer,
          });
        } else if (res.servers.length > 1) {
          setSourcePicker({
            match,
            sessionId: res.sessionId,
            servers: res.servers,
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
              const scheduleData = await fetchBeinSchedule(false);
              chNum = findBeinChannelInSchedule(match, scheduleData.entries || []);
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

  const closePlayer = useCallback(() => {
    const returnId = activePlayback?.match.id;
    setActivePlayback(null);
    waitAndFocus({
      focusKey: returnId ? `match:${returnId}` : recallFocus('matches'),
      selector: 'main [data-focus-default="true"]',
    });
  }, [activePlayback]);

  return (
    <div className="zen-fade-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]">
      {/* 1:1 Android Top Bar (minHeight 46dp = 2.875rem, Refresh 46dp = 2.875rem) */}
      <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center justify-between">
        <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
          Matches
        </h1>
        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={() => void loadMatches(true)}
          aria-label="Refresh"
          className="zen-add-square flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
        >
          <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="zen-scroll min-h-0 flex-1 pb-[1.5rem]">
        {loading ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center text-center">
            <Loader2 className="h-[2.5rem] w-[2.5rem] animate-spin text-[#D4AF37]" />
            <span className="mt-[0.75rem] text-[0.875rem] font-medium text-[#9E9B93]">
              Loading matches…
            </span>
          </div>
        ) : error ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center p-[1.5rem] text-center">
            <div className="zen-icon-chip mb-[1rem] flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.75rem] text-[#D4AF37]">
              <ZenMatchesIcon className="h-[2.375rem] w-[2.375rem]" />
            </div>
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">{error}</p>
            <button
              type="button"
              data-focusable="true"
              data-focus-default="true"
              data-focus-scale="subtle"
              onClick={() => void loadMatches(false)}
              className="zen-btn-primary mt-[1rem] flex h-[2.625rem] items-center px-[1.25rem] text-[0.875rem] font-bold"
            >
              <ZenRefreshIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
              Retry
            </button>
          </div>
        ) : matches.length === 0 ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center px-[1.5rem] text-center">
            <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[0.75rem] text-[#D4AF37]">
              <ZenMatchesIcon className="h-[2.375rem] w-[2.375rem]" />
            </div>
            <p className="font-display mt-[1rem] text-[1rem] font-bold text-[#F4F1EA]">
              No matches today
            </p>
            <p className="mt-[0.375rem] text-[0.8125rem] text-[#9E9B93]">
              Check back closer to kickoff for live streams.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-[0.625rem]">
            {matches.map((match, idx) => {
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
                  data-focus-scale="subtle"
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
                  className={`relative flex min-h-[8.5rem] w-full items-center justify-between rounded-[0.875rem] px-[0.75rem] py-[0.875rem] text-center transition-colors ${cardClass}`}
                >
                  <TeamLogoSlot logoUrl={match.homeLogo} teamName={match.homeName} ended={ended} />

                  <div className="flex w-[4rem] shrink-0 flex-col items-center justify-center">
                    {isResolving ? (
                      <Loader2 className="h-[1.75rem] w-[1.75rem] animate-spin text-[#D4AF37]" />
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

      {/* 1:1 Obsidian Gold Server Picker Modal */}
      {sourcePicker && (
        <div
          data-focus-scope="modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-[1.25rem]"
        >
          <div className="zen-dialog-shell w-full max-w-[28.75rem] p-[1.125rem]">
            <div className="mb-[0.875rem] flex items-center justify-between">
              <div className="min-w-0 flex-1 pr-[0.75rem]">
                <h2 className="font-display text-[1.125rem] font-bold text-[#D4AF37]">
                  Select server
                </h2>
                {(sourcePicker.match.homeName || sourcePicker.match.awayName) && (
                  <p className="font-arabic mt-[0.25rem] truncate text-[0.75rem] text-[#9E9B93]">
                    {`${sourcePicker.match.homeName} vs ${sourcePicker.match.awayName}`}
                  </p>
                )}
              </div>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={() => {
                  const sid = sourcePicker.sessionId;
                  const mId = sourcePicker.match.id;
                  setSourcePicker(null);
                  void destroyMatchSession(sid);
                  waitAndFocus({ focusKey: `match:${mId}`, selector: 'main [data-focus-default="true"]' });
                }}
                aria-label="Close"
                className="flex h-[2.375rem] w-[2.375rem] shrink-0 items-center justify-center rounded-[0.625rem] border border-[#3A352D] bg-[#25231F] text-[#9E9B93]"
              >
                <ZenCloseIcon className="h-[1.125rem] w-[1.125rem]" />
              </button>
            </div>
            <div className="zen-scroll max-h-[20rem] space-y-[0.5rem] pr-[0.125rem]">
              {sourcePicker.servers.map((srv, idx) => (
                <button
                  key={`${srv.name}-${idx}`}
                  type="button"
                  data-focusable="true"
                  data-focus-picker-default={idx === 0 ? 'true' : undefined}
                  data-focus-scale="subtle"
                  onClick={() => {
                    const chosen = sourcePicker;
                    setSourcePicker(null);
                    setActivePlayback({
                      match: chosen.match,
                      sessionId: chosen.sessionId,
                      servers: chosen.servers,
                      initialServerIndex: idx,
                      embedUrl: chosen.embedUrl,
                      embedReferer: chosen.embedReferer,
                    });
                  }}
                  className="zen-dialog-row flex min-h-[3.375rem] w-full items-center px-[0.75rem] py-[0.625rem] text-left text-[0.90625rem] font-bold text-[#F4F1EA]"
                >
                  <span className="zen-icon-chip flex h-[2rem] w-[2rem] shrink-0 items-center justify-center text-[#D4AF37]">
                    <Server className="h-[1rem] w-[1rem]" />
                  </span>
                  <span className="ml-[0.75rem] truncate">{srv.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {activePlayback && (
        <MatchPlayerModal
          match={activePlayback.match}
          sessionId={activePlayback.sessionId}
          servers={activePlayback.servers}
          initialServerIndex={activePlayback.initialServerIndex}
          embedUrl={activePlayback.embedUrl}
          embedReferer={activePlayback.embedReferer}
          settings={settings}
          onSwitchEngine={onSwitchEngine}
          onClose={closePlayer}
        />
      )}
    </div>
  );
};
