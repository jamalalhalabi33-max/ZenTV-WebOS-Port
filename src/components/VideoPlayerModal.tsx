import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Cpu,
  Globe,
  Loader2,
  Maximize2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ZenBackIcon,
  ZenFfwd10Icon,
  ZenPauseIcon,
  ZenPlayIcon,
  ZenRefreshIcon,
  ZenRew10Icon,
} from './ZenIcons';
import type {
  AppSettings,
  PlayerEngine,
  ResolvedStreamInfo,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { destroyProxySession, resolveStream } from '../lib/api';
import {
  focusFirstInScope,
  getDirectionFromEvent,
  handleGlobalOkKey,
  isBackEvent,
  isOkEvent,
  moveSpatialFocus,
  WEBOS_KEYCODES,
} from '../lib/dpad';
import { exitFullscreenSafe, getFullscreenElement, requestFullscreenSafe } from '../lib/fullscreen';
import {
  isWebOsRuntime,
  loadWatchProgressMap,
  makeWatchProgressKey,
  saveWatchProgress,
} from '../lib/storage';
import { buildLgMediaSourceCandidates } from '../lib/webosMedia';

interface VideoPlayerModalProps {
  portal: StalkerPortal;
  item: StalkerMediaItem;
  playlist?: StalkerMediaItem[];
  settings: AppSettings;
  onUpdatePortal: (portal: StalkerPortal) => void;
  onSwitchItem: (item: StalkerMediaItem) => void;
  onSwitchEngine: (engine: PlayerEngine) => void;
  onClose: () => void;
}

type VideoFitMode = 'contain' | 'cover' | 'fill';

const FIT_ORDER: VideoFitMode[] = ['contain', 'cover', 'fill'];
const FIT_LABELS: Record<VideoFitMode, string> = {
  contain: 'Fit',
  cover: 'Zoom',
  fill: 'Stretch',
};

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  portal,
  item,
  playlist = [],
  settings,
  onUpdatePortal,
  onSwitchItem,
  onSwitchEngine,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const zapTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<string | undefined>(undefined);
  const hasAttachedStreamRef = useRef(false);
  const playbackGenRef = useRef(0);
  const resumeAppliedRef = useRef(false);
  const lastSavedSecRef = useRef(0);
  const lgAdvanceCandidateRef = useRef<(() => boolean) | null>(null);

  const [activeEngine, setActiveEngine] = useState<PlayerEngine>(settings.playerEngine);
  const [streamInfo, setStreamInfo] = useState<ResolvedStreamInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [attemptSeq, setAttemptSeq] = useState(0);
  const [fitMode, setFitMode] = useState<VideoFitMode>('contain');
  const [zapOsd, setZapOsd] = useState<{ name: string; number?: string } | null>(null);

  const isLive = item.mediaType === 'itv';
  const progressKey = makeWatchProgressKey(portal.id, item.id, item.seriesNumber);
  const currentIdx = playlist.findIndex((p) => p.id === item.id && p.cmd === item.cmd);
  const canSwitchPrev = isLive && currentIdx > 0;
  const canSwitchNext = isLive && currentIdx >= 0 && currentIdx < playlist.length - 1;

  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, isLive ? 2200 : 3200);
  }, [isLive]);

  const showZapOsd = useCallback((nextItem: StalkerMediaItem) => {
    if (zapTimerRef.current) window.clearTimeout(zapTimerRef.current);
    setZapOsd({ name: nextItem.name, number: nextItem.number });
    zapTimerRef.current = window.setTimeout(() => {
      setZapOsd(null);
    }, 2400);
  }, []);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const cleanupPlayback = useCallback(async () => {
    clearStallTimer();
    hasAttachedStreamRef.current = false;
    lgAdvanceCandidateRef.current = null;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // Ignore teardown errors
      }
      hlsRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
        while (video.firstChild) video.removeChild(video.firstChild);
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore older webOS media teardown exceptions
      }
    }
    if (activeSessionRef.current) {
      const sid = activeSessionRef.current;
      activeSessionRef.current = undefined;
      await destroyProxySession(sid);
    }
  }, [clearStallTimer]);

  // Sync engine toggle from Settings if updated
  useEffect(() => {
    setActiveEngine(settings.playerEngine);
  }, [settings.playerEngine]);

  // Reset resume state when item changes
  useEffect(() => {
    resumeAppliedRef.current = false;
    lastSavedSecRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    if (isLive) {
      showZapOsd(item);
    } else {
      setZapOsd(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.cmd, item.seriesNumber]);

  // Resolve stream link through StalkerHek / HLS Mode backend (or bypass directly for M3U items)
  useEffect(() => {
    const myGen = ++playbackGenRef.current;
    setLoading(true);
    setError(null);
    setStreamInfo(null);

    const run = async () => {
      await cleanupPlayback();
      if (myGen !== playbackGenRef.current) return;

      if (item.isDirectStream) {
        const directUrl = item.cmd;
        const isHls = /\.m3u8?(\?|$)/i.test(directUrl);
        const isFile = /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(directUrl);
        setStreamInfo({
          playUrl: directUrl,
          streamKind: isHls ? 'hls' : isFile ? 'file' : 'mpegts',
          upstreamUrl: directUrl,
          usedStalkerhek: false,
          usedHlsMode: isHls,
          hlsStrategy: 'direct-m3u',
        });
        return;
      }

      try {
        const resolved = await resolveStream(
          {
            portal,
            mediaType: item.mediaType,
            cmd: item.cmd,
            seriesNumber: item.seriesNumber,
            streamId: item.streamId,
          },
          settings
        );
        if (myGen !== playbackGenRef.current) {
          await destroyProxySession(resolved.sessionId);
          return;
        }
        activeSessionRef.current = resolved.sessionId;
        setStreamInfo(resolved);
        if (resolved.portalToken && resolved.portalToken !== portal.lastToken) {
          onUpdatePortal({ ...portal, lastToken: resolved.portalToken });
        }
      } catch (err) {
        if (myGen === playbackGenRef.current) {
          setError(err instanceof Error ? err.message : 'Unable to resolve stream link.');
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      playbackGenRef.current++;
      void cleanupPlayback();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.cmd, item.seriesNumber, item.isDirectStream, attemptSeq, settings.stalkerhekEnabled, settings.hlsModeEnabled]);

  // Attach resolved URL to Web Player (hls.js) OR LG Hardware Player (native webOS mediaOption)
  useEffect(() => {
    if (!streamInfo || !videoRef.current) return;
    const video = videoRef.current;
    let cancelled = false;

    const armStallWatchdog = () => {
      clearStallTimer();
      stallTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        if (activeEngine === 'lg-hardware' && lgAdvanceCandidateRef.current?.()) {
          armStallWatchdog();
          return;
        }
        if (hlsRef.current) {
          try {
            hlsRef.current.startLoad();
          } catch {
            // Ignore reload error
          }
        }
      }, 15000);
    };

    const attach = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      hasAttachedStreamRef.current = false;
      while (video.firstChild) video.removeChild(video.firstChild);
      video.removeAttribute('src');

      setError(null);
      setBuffering(true);
      hasAttachedStreamRef.current = true;

      const url = streamInfo.playUrl;
      const isHls = streamInfo.streamKind === 'hls' || /\.m3u8?(\?|$)/i.test(url);

      const safePlay = (): Promise<void> => {
        try {
          return Promise.resolve(video.play());
        } catch (err) {
          return Promise.reject(err);
        }
      };

      const applySavedResumeIfNeeded = () => {
        if (isLive || resumeAppliedRef.current) return;
        resumeAppliedRef.current = true;
        const saved = loadWatchProgressMap()[progressKey];
        if (saved && saved.positionSec > 10 && saved.durationSec > 30) {
          try {
            video.currentTime = saved.positionSec;
          } catch {
            // Wait until seekable metadata arrives
          }
        }
      };

      const tryAutoplayVideo = (isLgHw: boolean, onFail?: () => boolean) => {
        void safePlay()
          .then(() => {
            if (!cancelled) {
              clearStallTimer();
              applySavedResumeIfNeeded();
              setLoading(false);
              setBuffering(false);
              setIsPlaying(true);
            }
          })
          .catch(() => {
            if (cancelled) return;
            video.muted = true;
            setIsMuted(true);
            void safePlay()
              .then(() => {
                if (!cancelled) {
                  clearStallTimer();
                  applySavedResumeIfNeeded();
                  setLoading(false);
                  setBuffering(false);
                  setIsPlaying(true);
                }
              })
              .catch(() => {
                if (cancelled) return;
                if (onFail && onFail()) return;
                clearStallTimer();
                setLoading(false);
                setBuffering(false);
                if (isLgHw && isHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
                  setError('Switch to Web Player.');
                } else if (!isLgHw) {
                  setError('Enable HLS mode or switch to LG Hardware.');
                } else {
                  setError('Could not start stream on LG Hardware. Try Web Player.');
                }
              });
          });
      };

      armStallWatchdog();

      if (activeEngine === 'lg-hardware') {
        const candidates = buildLgMediaSourceCandidates({
          url,
          streamKind: isHls ? 'hls' : streamInfo.streamKind === 'mpegts' ? 'mpegts' : 'file',
          upstreamUrl: streamInfo.upstreamUrl || url,
          isLive,
        });
        let candIdx = 0;

        const attachLgCandidate = (idx: number): boolean => {
          if (cancelled || idx >= candidates.length) {
            return false;
          }
          candIdx = idx;
          let advanced = false;
          const advance = (): boolean => {
            if (advanced || cancelled || !hasAttachedStreamRef.current) return false;
            advanced = true;
            return attachLgCandidate(idx + 1);
          };

          while (video.firstChild) video.removeChild(video.firstChild);
          video.removeAttribute('src');

          const candidate = candidates[idx];
          const sourceEl = document.createElement('source');
          sourceEl.src = candidate.src;
          sourceEl.type = candidate.type;
          sourceEl.addEventListener('error', () => {
            if (cancelled || !hasAttachedStreamRef.current || advanced) return;
            if (!advance()) {
              clearStallTimer();
              setLoading(false);
              setBuffering(false);
              setError('Could not load stream in LG Hardware player. Try Web Player.');
            }
          });
          video.appendChild(sourceEl);
          video.load();
          tryAutoplayVideo(true, advance);
          return true;
        };

        lgAdvanceCandidateRef.current = () => attachLgCandidate(candIdx + 1);
        attachLgCandidate(0);
        return;
      }

      lgAdvanceCandidateRef.current = null;

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: !isWebOsRuntime(),
          lowLatencyMode: isLive,
          backBufferLength: isLive ? 30 : 90,
          maxBufferLength: isLive ? 18 : 45,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
          fragLoadingMaxRetry: 6,
          startLevel: -1,
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setLoading(false);
          tryAutoplayVideo(false);
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            clearStallTimer();
            setError('Playback interrupted. Retry or switch player engine.');
            setLoading(false);
            setBuffering(false);
          }
        });
      } else {
        video.src = url;
        video.load();
        tryAutoplayVideo(false);
      }
    };

    attach();
    return () => {
      cancelled = true;
      clearStallTimer();
      lgAdvanceCandidateRef.current = null;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [streamInfo, activeEngine, isLive, progressKey, clearStallTimer]);

  const durationRef = useRef(0);
  durationRef.current = duration;

  // Persist watch progress on unmount / close for VOD
  useEffect(() => {
    return () => {
      if (!isLive && videoRef.current) {
        saveWatchProgress(
          progressKey,
          videoRef.current.currentTime || 0,
          videoRef.current.duration || durationRef.current || 0
        );
      }
    };
  }, [isLive, progressKey]);

  // Enter fullscreen safely on mount (skip on LG webOS TV which is already fullscreen)
  useEffect(() => {
    const el = containerRef.current;
    let enteredFs = false;
    let disposed = false;

    if (!isWebOsRuntime()) {
      void requestFullscreenSafe(el).then((didEnter) => {
        if (disposed) {
          if (didEnter) void exitFullscreenSafe();
          return;
        }
        enteredFs = didEnter || Boolean(getFullscreenElement());
      });
    }

    return () => {
      disposed = true;
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (zapTimerRef.current) window.clearTimeout(zapTimerRef.current);
      clearStallTimer();
      if (enteredFs) {
        void exitFullscreenSafe();
      }
    };
  }, [clearStallTimer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const video = videoRef.current;
      if (video && video.muted && !e.metaKey && !e.ctrlKey && !e.altKey) {
        video.muted = false;
        setIsMuted(false);
      }
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.keyCode === WEBOS_KEYCODES.PLAY || e.keyCode === WEBOS_KEYCODES.PAUSE || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (!video) return;
        scheduleHideControls();
        if (video.paused) {
          void video.play().catch(() => {});
        } else {
          video.pause();
        }
        return;
      }
      if (e.keyCode === WEBOS_KEYCODES.REWIND && !isLive && video) {
        e.preventDefault();
        e.stopPropagation();
        scheduleHideControls();
        video.currentTime = Math.max(0, video.currentTime - 10);
        return;
      }
      if (e.keyCode === WEBOS_KEYCODES.FAST_FORWARD && !isLive && video) {
        e.preventDefault();
        e.stopPropagation();
        scheduleHideControls();
        video.currentTime = Math.min(durationRef.current || 999999, video.currentTime + 10);
        return;
      }
      if ((e.keyCode === WEBOS_KEYCODES.CH_UP || e.key === 'PageUp') && canSwitchPrev) {
        e.preventDefault();
        e.stopPropagation();
        const nextItem = playlist[currentIdx - 1];
        showZapOsd(nextItem);
        onSwitchItem(nextItem);
        return;
      }
      if ((e.keyCode === WEBOS_KEYCODES.CH_DOWN || e.key === 'PageDown') && canSwitchNext) {
        e.preventDefault();
        e.stopPropagation();
        const nextItem = playlist[currentIdx + 1];
        showZapOsd(nextItem);
        onSwitchItem(nextItem);
        return;
      }

      const dir = getDirectionFromEvent(e);
      if (controlsVisible || error) {
        if (dir) {
          e.preventDefault();
          e.stopPropagation();
          moveSpatialFocus(dir);
          if (!error) scheduleHideControls();
          return;
        }
        if (handleGlobalOkKey(e)) {
          e.stopPropagation();
          if (!error) scheduleHideControls();
          return;
        }
      } else if (dir || isOkEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        scheduleHideControls();
        return;
      }

      scheduleHideControls();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [scheduleHideControls, showZapOsd, onClose, isLive, canSwitchPrev, canSwitchNext, playlist, currentIdx, onSwitchItem, controlsVisible, error]);

  useEffect(() => {
    if (error) {
      const id = window.setTimeout(() => focusFirstInScope('[data-player-retry="true"]'), 40);
      return () => window.clearTimeout(id);
    }
    if (controlsVisible) {
      const id = window.setTimeout(() => focusFirstInScope('[data-player-primary="true"]'), 40);
      return () => window.clearTimeout(id);
    }
  }, [controlsVisible, error]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
    scheduleHideControls();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    scheduleHideControls();
  };

  const seekBy = (delta: number) => {
    const video = videoRef.current;
    if (!video || isLive) return;
    video.currentTime = Math.max(0, Math.min(duration || Infinity, video.currentTime + delta));
    scheduleHideControls();
  };

  const handleSeekBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video || isLive || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    video.currentTime = ratio * duration;
    scheduleHideControls();
  };

  const cycleFitMode = () => {
    setFitMode((prev) => FIT_ORDER[(FIT_ORDER.indexOf(prev) + 1) % FIT_ORDER.length]);
    scheduleHideControls();
  };

  const handleEngineSwap = () => {
    const next: PlayerEngine = activeEngine === 'web' ? 'lg-hardware' : 'web';
    setActiveEngine(next);
    onSwitchEngine(next);
    setError(null);
    scheduleHideControls();
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const videoFitClass =
    fitMode === 'cover' ? 'object-cover' : fitMode === 'fill' ? 'object-fill' : 'object-contain';

  return (
    <div
      ref={containerRef}
      data-focus-scope="modal"
      className="fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-black text-[#F4F1EA]"
      onMouseMove={isLive ? undefined : scheduleHideControls}
      onClick={() => {
        const v = videoRef.current;
        if (v && v.muted) {
          v.muted = false;
          setIsMuted(false);
        }
        scheduleHideControls();
      }}
    >
      <video
        ref={videoRef}
        playsInline
        autoPlay
        className={`fixed inset-0 h-screen w-screen bg-black ${videoFitClass}`}
        onPlay={() => {
          clearStallTimer();
          setIsPlaying(true);
          setBuffering(false);
          setLoading(false);
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => {
          clearStallTimer();
          setBuffering(false);
          setLoading(false);
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          const d = e.currentTarget.duration || 0;
          setCurrentTime(t);
          if (!isLive && d > 30 && Math.abs(t - lastSavedSecRef.current) >= 10) {
            lastSavedSecRef.current = t;
            saveWatchProgress(progressKey, t, d);
          }
        }}
        onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
        onError={() => {
          if (hasAttachedStreamRef.current) {
            if (activeEngine === 'lg-hardware' && lgAdvanceCandidateRef.current?.()) {
              return;
            }
            clearStallTimer();
            setLoading(false);
            setBuffering(false);
            setError('Could not play this stream with the active player engine.');
          }
        }}
      />

      {/* Ephemeral Live TV Channel Zap OSD */}
      {isLive && zapOsd && !error && (
        <div className="zen-fade-in pointer-events-none fixed bottom-[2rem] left-[2rem] z-20 flex items-center rounded-[0.875rem] border border-[#3A352D] bg-[#141414]/92 px-[1.125rem] py-[0.75rem] shadow-2xl">
          {zapOsd.number && (
            <span className="font-display mr-[0.75rem] text-[0.9375rem] font-bold tabular-nums text-[#D4AF37]">
              {zapOsd.number}
            </span>
          )}
          <span className="font-arabic max-w-[22rem] truncate text-[0.9375rem] font-bold text-[#F4F1EA]">
            {zapOsd.name}
          </span>
        </div>
      )}

      {/* Loading / Buffering Overlay */}
      {(loading || buffering) && !error && (
        <div className="pointer-events-none fixed inset-0 flex flex-col items-center justify-center bg-black/30">
          <div className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[1.125rem] border border-[#D4AF37]/35 bg-[#181612]/92">
            <Loader2 className="h-[2.125rem] w-[2.125rem] animate-spin text-[#D4AF37]" />
          </div>
          <p className="mt-[1rem] text-[0.9375rem] font-semibold text-[#F4F1EA]">
            {loading ? 'Loading…' : 'Buffering…'}
          </p>
        </div>
      )}

      {/* Error Overlay */}
      {error && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/80 p-[2rem]">
          <div className="zen-dialog-shell w-full max-w-[30rem] p-[1.5rem] text-center">
            <p className="font-display text-[1.125rem] font-bold text-[#D4AF37]">
              Couldn&apos;t play this stream
            </p>
            <p className="mt-[0.5rem] text-[0.875rem] leading-relaxed text-[#9E9B93]">{error}</p>
            <div className="mt-[1.25rem] flex flex-wrap items-center justify-center">
              <button
                type="button"
                data-focusable="true"
                data-player-retry="true"
                data-focus-scale="subtle"
                onClick={() => setAttemptSeq((n) => n + 1)}
                className="zen-btn-primary m-[0.375rem] flex h-[2.75rem] items-center px-[1.25rem] text-[0.875rem] font-bold"
              >
                <ZenRefreshIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={handleEngineSwap}
                className="zen-btn-secondary m-[0.375rem] flex h-[2.75rem] items-center px-[1.25rem] text-[0.875rem] font-semibold"
              >
                {activeEngine === 'web' ? (
                  <Cpu className="mr-[0.5rem] h-[1.0625rem] w-[1.0625rem] text-[#D4AF37]" />
                ) : (
                  <Globe className="mr-[0.5rem] h-[1.0625rem] w-[1.0625rem] text-[#D4AF37]" />
                )}
                <span>Use {activeEngine === 'web' ? 'LG Hardware' : 'Web Player'}</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={onClose}
                className="zen-btn-secondary m-[0.375rem] h-[2.75rem] px-[1.25rem] text-[0.875rem] font-semibold text-[#9E9B93]"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {isLive ? (
        <div
          className={`fixed left-[2rem] top-[2rem] z-20 flex items-center transition-opacity duration-150 ${
            controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <button
            type="button"
            data-focusable="true"
            data-player-primary="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Back"
            className="zen-vod-pill flex h-[3rem] items-center px-[1.125rem] text-[0.875rem] font-semibold text-[#F4F1EA]"
          >
            <ZenBackIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
            <span>Back</span>
          </button>
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              cycleFitMode();
            }}
            className="zen-vod-pill ml-[0.75rem] flex h-[3rem] items-center px-[1.125rem] text-[0.84375rem] font-semibold text-[#F4F1EA]"
          >
            <Maximize2 className="mr-[0.45rem] h-[1.0625rem] w-[1.0625rem] text-[#D4AF37]" />
            <span>{FIT_LABELS[fitMode]}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Movies & Shows: Top Scrim & Bar */}
          <div
            className={`fixed inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/90 via-black/55 to-transparent px-[2.5rem] pb-[3rem] pt-[2rem] transition-opacity duration-150 ${
              controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="flex min-w-0 items-center">
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                aria-label="Back"
                className="zen-vod-pill flex h-[3rem] w-[3rem] shrink-0 items-center justify-center text-[#F4F1EA]"
              >
                <ZenBackIcon className="h-[1.25rem] w-[1.25rem]" />
              </button>
              <div className="ml-[1rem] min-w-0">
                <h1 className="font-arabic truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]">
                  {item.name}
                </h1>
                <div className="mt-[0.125rem] flex items-center text-[0.78125rem] text-[#9E9B93]">
                  <span>{portal.name}</span>
                  <span className="mx-[0.375rem]" aria-hidden="true">·</span>
                  <span>{item.mediaType === 'vod' ? 'Movie' : 'Show'}</span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center">
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  cycleFitMode();
                }}
                className="zen-vod-pill flex h-[3rem] items-center px-[1rem] text-[0.8125rem] font-semibold text-[#F4F1EA]"
              >
                <Maximize2 className="mr-[0.45rem] h-[1rem] w-[1rem] text-[#D4AF37]" />
                <span>{FIT_LABELS[fitMode]}</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEngineSwap();
                }}
                className="zen-vod-pill ml-[0.625rem] flex h-[3rem] items-center px-[1rem] text-[0.8125rem] font-semibold text-[#F4F1EA]"
              >
                {activeEngine === 'lg-hardware' ? (
                  <Cpu className="mr-[0.45rem] h-[1rem] w-[1rem] text-[#D4AF37]" />
                ) : (
                  <Globe className="mr-[0.45rem] h-[1rem] w-[1rem] text-[#D4AF37]" />
                )}
                <span>{activeEngine === 'lg-hardware' ? 'LG Hardware' : 'Web Player'}</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  setAttemptSeq((n) => n + 1);
                }}
                aria-label="Reload stream"
                className="zen-vod-pill ml-[0.625rem] flex h-[3rem] w-[3rem] items-center justify-center text-[#F4F1EA]"
              >
                <ZenRefreshIcon className="h-[1.25rem] w-[1.25rem]" />
              </button>
            </div>
          </div>

          {/* 1:1 ZenTV view_vod_controller Center Transport Cluster (-10s | Play/Pause | +10s) */}
          <div
            className={`fixed inset-0 z-10 flex items-center justify-center transition-opacity duration-150 ${
              controlsVisible && !error ? 'pointer-events-none opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={(e) => {
                e.stopPropagation();
                seekBy(-10);
              }}
              aria-label="Rewind 10 seconds"
              className={`zen-vod-pill flex h-[3.75rem] w-[3.75rem] items-center justify-center text-[#F4F1EA] ${
                controlsVisible && !error ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <ZenRew10Icon className="h-[1.75rem] w-[1.75rem]" />
            </button>

            <button
              type="button"
              data-focusable="true"
              data-player-primary="true"
              data-focus-scale="subtle"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className={`mx-[2rem] flex h-[4.75rem] w-[4.75rem] items-center justify-center rounded-full border-2 border-[#FFE074] bg-[#D4AF37] text-[#121212] shadow-2xl ${
                controlsVisible && !error ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {isPlaying ? (
                <ZenPauseIcon className="h-[2rem] w-[2rem]" />
              ) : (
                <ZenPlayIcon className="h-[2rem] w-[2rem] translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={(e) => {
                e.stopPropagation();
                seekBy(10);
              }}
              aria-label="Forward 10 seconds"
              className={`zen-vod-pill flex h-[3.75rem] w-[3.75rem] items-center justify-center text-[#F4F1EA] ${
                controlsVisible && !error ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <ZenFfwd10Icon className="h-[1.75rem] w-[1.75rem]" />
            </button>
          </div>

          {/* Bottom Timeline Scrubber & Mute */}
          <div
            className={`fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/92 via-black/60 to-transparent px-[2.5rem] pb-[2rem] pt-[3.5rem] transition-opacity duration-150 ${
              controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="flex items-center">
              <span className="mr-[1rem] w-[4.25rem] text-right font-mono text-[0.8125rem] tabular-nums text-[#F4F1EA]">
                {formatTime(currentTime)}
              </span>
              <div
                onClick={handleSeekBarClick}
                className="relative flex h-[1.75rem] flex-1 cursor-pointer items-center"
              >
                <div className="h-[0.375rem] w-full overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full bg-[#D4AF37]"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 h-[0.9375rem] w-[0.9375rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#FFE074] shadow-md"
                  style={{ left: `${progressPct}%` }}
                />
              </div>
              <span className="ml-[1rem] w-[4.25rem] font-mono text-[0.8125rem] tabular-nums text-[#9E9B93]">
                {formatTime(duration)}
              </span>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMute();
                }}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="zen-vod-pill ml-[1rem] flex h-[3rem] w-[3rem] shrink-0 items-center justify-center text-[#F4F1EA]"
              >
                {isMuted ? (
                  <VolumeX className="h-[1.125rem] w-[1.125rem] text-[#E05353]" />
                ) : (
                  <Volume2 className="h-[1.125rem] w-[1.125rem]" />
                )}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
