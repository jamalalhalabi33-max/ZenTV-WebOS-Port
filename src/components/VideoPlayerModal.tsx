import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ZenInlineDots } from './ZenLoading';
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
  ResolvedBeinServer,
  ResolvedStreamInfo,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { MatchServerOverlay, type MatchServerOverlayHandle } from './MatchServerOverlay';
import { destroyProxySession, resolveStream } from '../lib/api';
import { applyHighestHlsQuality, HIGH_QUALITY_HLS_OPTIONS } from '../lib/hlsQuality';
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
  getCachedStreamUrl,
  makeStreamCacheKey,
  saveCachedStreamUrl,
} from '../lib/persistentCache';
import {
  isWebOsRuntime,
  loadWatchProgressMap,
  makeWatchProgressKey,
  saveWatchProgress,
} from '../lib/storage';

interface VideoPlayerModalProps {
  portal: StalkerPortal;
  item: StalkerMediaItem;
  playlist?: StalkerMediaItem[];
  settings: AppSettings;
  matchServers?: ResolvedBeinServer[];
  activeMatchServerKey?: string;
  onSelectMatchServer?: (server: ResolvedBeinServer) => void;
  onUpdatePortal: (portal: StalkerPortal) => void;
  onSwitchItem: (item: StalkerMediaItem) => void;
  onClose: () => void;
}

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
  matchServers,
  activeMatchServerKey,
  onSelectMatchServer,
  onUpdatePortal,
  onSwitchItem,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<MatchServerOverlayHandle | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const zapTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const frameRevealTimerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<string | undefined>(undefined);
  const hasAttachedStreamRef = useRef(false);
  const playbackGenRef = useRef(0);
  const resumeAppliedRef = useRef(false);
  const lastSavedSecRef = useRef(0);
  const [streamInfo, setStreamInfo] = useState<ResolvedStreamInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [attemptSeq, setAttemptSeq] = useState(0);
  const [zapOsd, setZapOsd] = useState<{ name: string; number?: string } | null>(null);

  const isLive = item.mediaType === 'itv';
  const hasMatchServers = Boolean(isLive && matchServers && matchServers.length > 1 && onSelectMatchServer);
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

  const clearFrameRevealTimer = useCallback(() => {
    if (frameRevealTimerRef.current !== null) {
      window.clearTimeout(frameRevealTimerRef.current);
      frameRevealTimerRef.current = null;
    }
  }, []);

  const scheduleFrameRevealFailsafe = useCallback(() => {
    clearFrameRevealTimer();
    frameRevealTimerRef.current = window.setTimeout(() => {
      frameRevealTimerRef.current = null;
      setHasVideoFrame(true);
    }, 1000);
  }, [clearFrameRevealTimer]);

  const cleanupPlayback = useCallback(() => {
    clearStallTimer();
    clearFrameRevealTimer();
    hasAttachedStreamRef.current = false;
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
      void destroyProxySession(sid);
    }
  }, [clearStallTimer, clearFrameRevealTimer]);

  // Reset resume state when item changes
  useEffect(() => {
    resumeAppliedRef.current = false;
    lastSavedSecRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    setHasVideoFrame(false);
    if (isLive && !hasMatchServers) {
      showZapOsd(item);
    } else {
      setZapOsd(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.cmd, item.seriesNumber, hasMatchServers]);

  // Resolve stream link through StalkerHek / HLS Mode backend (or bypass directly for M3U items)
  useEffect(() => {
    const myGen = ++playbackGenRef.current;
    setLoading(true);
    setHasVideoFrame(false);
    setError(null);
    setStreamInfo(null);

    const run = async () => {
      cleanupPlayback();
      if (myGen !== playbackGenRef.current) return;

      const streamKey = makeStreamCacheKey(portal.id, item.mediaType, item.id, item.seriesNumber);

      if (item.isDirectStream) {
        const directUrl = item.cmd;
        const isHls = /\.m3u8?(\?|$)/i.test(directUrl);
        const isFile = /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(directUrl);
        const streamKind = isHls ? 'hls' : isFile ? 'file' : 'mpegts';
        saveCachedStreamUrl({
          key: streamKey,
          upstreamUrl: directUrl,
          streamKind,
          cmd: directUrl,
        });
        setStreamInfo({
          playUrl: directUrl,
          streamKind,
          upstreamUrl: directUrl,
          usedStalkerhek: false,
          usedHlsMode: isHls,
          hlsStrategy: 'direct-m3u',
        });
        return;
      }

      try {
        const cachedEntry = attemptSeq === 0 ? await getCachedStreamUrl(streamKey) : null;
        if (myGen !== playbackGenRef.current) return;
        const resolved = await resolveStream(
          {
            portal,
            mediaType: item.mediaType,
            cmd: item.cmd,
            seriesNumber: item.seriesNumber,
            streamId: item.streamId,
            cachedUpstreamUrl: cachedEntry?.upstreamUrl,
          },
          settings
        );
        if (myGen !== playbackGenRef.current) {
          void destroyProxySession(resolved.sessionId);
          return;
        }
        saveCachedStreamUrl({
          key: streamKey,
          upstreamUrl: resolved.upstreamUrl,
          streamKind: resolved.streamKind,
          cmd: item.cmd,
        });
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
      cleanupPlayback();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.cmd, item.seriesNumber, item.isDirectStream, attemptSeq, settings.stalkerhekEnabled, settings.hlsModeEnabled]);

  // Attach resolved URL to Web Player (hls.js)
  useEffect(() => {
    if (!streamInfo || !videoRef.current) return;
    const video = videoRef.current;
    let cancelled = false;

    const armStallWatchdog = () => {
      clearStallTimer();
      stallTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        const stalledAtStart = video.readyState < 2 && video.currentTime === 0;
        if (hlsRef.current) {
          if (stalledAtStart && isWebOsRuntime()) {
            // On LG webOS 5.x, hand stalled MSE streams directly to native hardware <video>
            try {
              hlsRef.current.destroy();
            } catch {
              // Ignore destroy errors
            }
            hlsRef.current = null;
            const fallbackUrl = streamInfo.upstreamUrl || streamInfo.playUrl;
            video.src = fallbackUrl;
            video.load();
            void Promise.resolve(video.play()).catch(() => {});
            return;
          }
          if (stalledAtStart) {
            setError('Stream could not start (unsupported video/audio codec or source stalled).');
            setLoading(false);
            setBuffering(false);
            return;
          }
          if (hlsRef.current.manualLevel !== -1 && hlsRef.current.levels.length > 1) {
            hlsRef.current.currentLevel = -1;
          }
          try {
            hlsRef.current.startLoad();
          } catch {
            // Ignore reload error
          }
        } else if (stalledAtStart) {
          setError('Stream timed out while buffering. Press Retry or try another quality.');
          setLoading(false);
          setBuffering(false);
        }
      }, 14000);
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
      const preferNative = Boolean(streamInfo.useNativePlayer);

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

      const tryAutoplayVideo = () => {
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
                clearStallTimer();
                setLoading(false);
                setBuffering(false);
                setError('Could not start stream. Enable HLS mode or press Retry.');
              });
          });
      };

      armStallWatchdog();

      if (!preferNative && isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: !isWebOsRuntime(),
          lowLatencyMode: false,
          startFragPrefetch: true,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 8,
          backBufferLength: isLive ? 15 : 90,
          maxBufferLength: isLive ? 12 : 45,
          maxMaxBufferLength: isLive ? 24 : 90,
          maxBufferSize: 60 * 1000 * 1000,
          maxBufferHole: 0.5,
          highBufferWatchdogPeriod: 2,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 5,
          testBandwidth: false,
          progressive: true,
          ...HIGH_QUALITY_HLS_OPTIONS,
          manifestLoadingTimeOut: 8000,
          levelLoadingTimeOut: 8000,
          fragLoadingTimeOut: 12000,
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
          applyHighestHlsQuality(hls);
          setLoading(false);
          tryAutoplayVideo();
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (hls.manualLevel !== -1 && hls.levels.length > 1) {
              hls.currentLevel = -1;
            }
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            clearStallTimer();
            setError('Playback interrupted. Press Retry to reconnect.');
            setLoading(false);
            setBuffering(false);
          }
        });
      } else {
        video.src = url;
        video.load();
        tryAutoplayVideo();
      }
    };

    attach();
    return () => {
      cancelled = true;
      clearStallTimer();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [streamInfo, isLive, progressKey, clearStallTimer]);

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
      clearFrameRevealTimer();
      if (enteredFs) {
        void exitFullscreenSafe();
      }
    };
  }, [clearStallTimer, clearFrameRevealTimer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const video = videoRef.current;
      if (video && video.muted && !e.metaKey && !e.ctrlKey && !e.altKey) {
        video.muted = false;
        setIsMuted(false);
      }

      // Let MatchServerOverlay consume D-pad / OK / Back when active & no fatal player error
      if (hasMatchServers && !error && overlayRef.current) {
        if (overlayRef.current.handleKeyDown(e)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (overlayRef.current && overlayRef.current.handleBack()) {
          return;
        }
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
        if (!hasMatchServers) showZapOsd(nextItem);
        onSwitchItem(nextItem);
        return;
      }
      if ((e.keyCode === WEBOS_KEYCODES.CH_DOWN || e.key === 'PageDown') && canSwitchNext) {
        e.preventDefault();
        e.stopPropagation();
        const nextItem = playlist[currentIdx + 1];
        if (!hasMatchServers) showZapOsd(nextItem);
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
  }, [scheduleHideControls, showZapOsd, onClose, isLive, hasMatchServers, canSwitchPrev, canSwitchNext, playlist, currentIdx, onSwitchItem, controlsVisible, error]);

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

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      data-focus-scope="modal"
      className="fixed bottom-0 left-0 right-0 top-0 z-50 h-screen w-screen overflow-hidden bg-black text-[#F4F1EA]"
      onMouseMove={isLive ? undefined : scheduleHideControls}
      onClick={() => {
        const v = videoRef.current;
        if (v && v.muted) {
          v.muted = false;
          setIsMuted(false);
        }
        if (hasMatchServers && overlayRef.current) {
          overlayRef.current.handleOutsideTap();
          return;
        }
        scheduleHideControls();
      }}
    >
      <video
        ref={videoRef}
        playsInline
        autoPlay
        className="fixed bottom-0 left-0 right-0 top-0 h-screen w-screen bg-black object-contain"
        style={{
          opacity: hasVideoFrame ? 1 : 0,
          transition: 'opacity 120ms ease-out',
        }}
        onLoadedData={() => {
          clearFrameRevealTimer();
          setHasVideoFrame(true);
        }}
        onPlay={() => {
          clearStallTimer();
          setIsPlaying(true);
          setBuffering(false);
          setLoading(false);
          scheduleFrameRevealFailsafe();
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => {
          setBuffering(false);
          setLoading(false);
          scheduleFrameRevealFailsafe();
        }}
        onPlaying={() => {
          clearStallTimer();
          clearFrameRevealTimer();
          setHasVideoFrame(true);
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
            clearStallTimer();
            clearFrameRevealTimer();
            setLoading(false);
            setBuffering(false);
            setError('Could not play this stream.');
          }
        }}
      />

      {/* Ephemeral Live TV Channel Zap OSD (suppressed when bottom-left MatchServerOverlay is active) */}
      {isLive && !hasMatchServers && zapOsd && !error && (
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

      {/* 1:1 Android Liquid-Morph In-Player Match Server Switcher */}
      {hasMatchServers && matchServers && onSelectMatchServer && (
        <MatchServerOverlay
          ref={overlayRef}
          servers={matchServers}
          activeServerKey={activeMatchServerKey}
          onSelectServer={onSelectMatchServer}
        />
      )}

      {/* Loading / Buffering Dots (never overlaps transport buttons) */}
      {(loading || buffering) && !error && (
        <div className="pointer-events-none fixed bottom-0 left-0 right-0 top-0 z-10 flex items-center justify-center">
          <ZenInlineDots className="text-[#D4AF37]" />
        </div>
      )}

      {/* Error Overlay */}
      {error && (
        <div
          className="fixed bottom-0 left-0 right-0 top-0 z-20 flex items-center justify-center p-[2rem]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.8)' }}
        >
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
          className={`fixed left-[1rem] top-[1rem] z-20 flex items-center transition-opacity duration-150 sm:left-[2rem] sm:top-[2rem] ${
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
            className="zen-vod-icon-btn flex h-[2.75rem] w-[2.75rem] items-center justify-center text-[#F4F1EA]"
          >
            <ZenBackIcon className="h-[1.1875rem] w-[1.1875rem]" />
          </button>
        </div>
      ) : (
        <>
          {/* Minimal Top Scrim & Bar */}
          <div
            className={`fixed left-0 right-0 top-0 z-20 flex items-center justify-between px-[1rem] pb-[2rem] pt-[1rem] transition-opacity duration-150 sm:px-[2.5rem] sm:pb-[2.5rem] sm:pt-[1.5rem] ${
              controlsVisible && !error ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
            style={{
              background: 'linear-gradient(to bottom, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.45) 60%, rgba(0,0,0,0) 100%)',
            }}
          >
            <div className="flex min-w-0 flex-1 items-center pr-[0.5rem]">
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                aria-label="Back"
                className="zen-vod-icon-btn flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center text-[#F4F1EA]"
              >
                <ZenBackIcon className="h-[1.1875rem] w-[1.1875rem]" />
              </button>
              <h1 className="font-arabic ml-[0.75rem] min-w-0 flex-1 truncate font-display text-[1rem] font-bold text-[#F4F1EA] sm:ml-[1rem] sm:text-[1.125rem]">
                {item.name}
              </h1>
            </div>

            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={(e) => {
                e.stopPropagation();
                setAttemptSeq((n) => n + 1);
              }}
              aria-label="Reload stream"
              className="zen-vod-icon-btn ml-[0.5rem] flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center text-[#F4F1EA]"
            >
              <ZenRefreshIcon className="h-[1.125rem] w-[1.125rem]" />
            </button>
          </div>

          {/* Center Transport Cluster (-10s | Play/Pause | +10s) — never overlaps loading dots */}
          <div
            className={`pointer-events-none fixed bottom-0 left-0 right-0 top-0 z-10 flex items-center justify-center transition-opacity duration-150 ${
              controlsVisible && !error && !loading && !buffering ? 'opacity-100' : 'opacity-0'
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
              className={`zen-vod-icon-btn flex h-[3.5rem] w-[3.5rem] items-center justify-center text-[#F4F1EA] sm:h-[3.75rem] sm:w-[3.75rem] ${
                controlsVisible && !error && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <ZenRew10Icon className="h-[1.625rem] w-[1.625rem] sm:h-[1.75rem] sm:w-[1.75rem]" />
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
              className={`zen-vod-play-btn mx-[1.5rem] flex h-[4.5rem] w-[4.5rem] items-center justify-center sm:mx-[2rem] sm:h-[4.75rem] sm:w-[4.75rem] ${
                controlsVisible && !error && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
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
              className={`zen-vod-icon-btn flex h-[3.5rem] w-[3.5rem] items-center justify-center text-[#F4F1EA] sm:h-[3.75rem] sm:w-[3.75rem] ${
                controlsVisible && !error && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <ZenFfwd10Icon className="h-[1.625rem] w-[1.625rem] sm:h-[1.75rem] sm:w-[1.75rem]" />
            </button>
          </div>

          {/* Bottom Timeline Scrubber & Mute */}
          <div
            className={`fixed bottom-0 left-0 right-0 z-20 px-[1rem] pb-[1.5rem] pt-[3rem] transition-opacity duration-150 sm:px-[2.5rem] sm:pb-[2rem] sm:pt-[3.5rem] ${
              controlsVisible && !error ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
            style={{
              background: 'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.52) 60%, rgba(0,0,0,0) 100%)',
            }}
          >
            <div className="flex items-center">
              <span className="mr-[0.625rem] w-[3.25rem] shrink-0 text-right font-mono text-[0.78125rem] tabular-nums text-[#F4F1EA] sm:mr-[1rem] sm:w-[4.25rem] sm:text-[0.8125rem]">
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
                  className="pointer-events-none absolute top-1/2 h-[0.9375rem] w-[0.9375rem] rounded-full bg-[#FFE074]"
                  style={{ left: `${progressPct}%`, transform: 'translate(-50%, -50%)' }}
                />
              </div>
              <span className="ml-[0.625rem] w-[3.25rem] shrink-0 font-mono text-[0.78125rem] tabular-nums text-[#9E9B93] sm:ml-[1rem] sm:w-[4.25rem] sm:text-[0.8125rem]">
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
                className="zen-vod-icon-btn ml-[0.75rem] flex h-[2.625rem] w-[2.625rem] shrink-0 items-center justify-center text-[#F4F1EA] sm:ml-[1rem]"
              >
                {isMuted ? (
                  <VolumeX className="h-[1.0625rem] w-[1.0625rem] text-[#E05353]" />
                ) : (
                  <Volume2 className="h-[1.0625rem] w-[1.0625rem]" />
                )}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
