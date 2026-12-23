import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Cpu,
  Globe,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Server,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppSettings,
  MatchServer,
  PlayerEngine,
  SportMatch,
} from '../types';
import { destroyMatchSession } from '../lib/api';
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
import { isWebOsRuntime } from '../lib/storage';
import { buildLgMediaSourceCandidates } from '../lib/webosMedia';

interface MatchPlayerModalProps {
  match: SportMatch;
  sessionId?: string;
  servers: MatchServer[];
  initialServerIndex?: number;
  embedUrl?: string | null;
  embedReferer?: string | null;
  settings: AppSettings;
  onSwitchEngine: (engine: PlayerEngine) => void;
  onClose: () => void;
}

function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const MatchPlayerModal: React.FC<MatchPlayerModalProps> = ({
  match,
  sessionId,
  servers,
  initialServerIndex = 0,
  embedUrl,
  settings,
  onSwitchEngine,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const lgAdvanceCandidateRef = useRef<(() => boolean) | null>(null);

  const [serverIdx, setServerIdx] = useState(
    Math.max(0, Math.min(initialServerIndex, Math.max(0, servers.length - 1)))
  );
  const [mirrorIdx, setMirrorIdx] = useState(0);
  const [activeEngine, setActiveEngine] = useState<PlayerEngine>(settings.playerEngine);
  const [loading, setLoading] = useState(servers.length > 0);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [attemptSeq, setAttemptSeq] = useState(0);

  const activeServer = servers[serverIdx] || null;
  const safeEmbedUrl = isSafeHttpUrl(embedUrl) ? embedUrl : null;
  const useEmbedOnly = !activeServer && Boolean(safeEmbedUrl);

  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
      setServerMenuOpen(false);
    }, 2600);
  }, []);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const destroyPlayback = useCallback(() => {
    clearStallTimer();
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
        // Ignore older webOS teardown errors
      }
    }
  }, [clearStallTimer]);

  useEffect(() => {
    return () => {
      destroyPlayback();
      void destroyMatchSession(sessionId);
    };
  }, [destroyPlayback, sessionId]);

  useEffect(() => {
    if (useEmbedOnly || !activeServer || !videoRef.current) return;
    const video = videoRef.current;
    let cancelled = false;

    destroyPlayback();
    setLoading(true);
    setBuffering(true);
    setError(null);

    const baseUrl = activeServer.playUrl || activeServer.streamUrl;
    const targetUrl =
      mirrorIdx > 0 && activeServer.playUrl
        ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}u=${mirrorIdx}`
        : baseUrl;

    const tryFallbackOrError = () => {
      if (cancelled) return;
      const totalMirrors = 1 + (activeServer.fallbackUrls?.length || 0);
      if (mirrorIdx + 1 < totalMirrors && activeServer.playUrl) {
        setMirrorIdx((m) => m + 1);
      } else {
        setLoading(false);
        setBuffering(false);
        setError('Stream unavailable.');
      }
    };

      const safePlay = (): Promise<void> => {
        try {
          return Promise.resolve(video.play());
        } catch (err) {
          return Promise.reject(err);
        }
      };

      const tryAutoplayVideo = (onFail?: () => boolean) => {
        void safePlay()
          .then(() => {
            if (!cancelled) {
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
                  setLoading(false);
                  setBuffering(false);
                  setIsPlaying(true);
                }
              })
              .catch(() => {
                if (cancelled) return;
                if (onFail && onFail()) return;
                if (activeEngine === 'lg-hardware' && !video.canPlayType('application/vnd.apple.mpegurl')) {
                  setLoading(false);
                  setBuffering(false);
                  setError('Switch to Web Player.');
                } else {
                  tryFallbackOrError();
                }
              });
          });
      };

    if (activeEngine === 'lg-hardware') {
      const candidates = buildLgMediaSourceCandidates({
        url: targetUrl,
        streamKind: 'hls',
        upstreamUrl: targetUrl,
        isLive: true,
      });
      let candIdx = 0;

      const attachLgCandidate = (idx: number): boolean => {
        if (cancelled || idx >= candidates.length) {
          return false;
        }
        candIdx = idx;
        let advanced = false;
        const advance = (): boolean => {
          if (advanced || cancelled) return false;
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
          if (cancelled || advanced) return;
          if (!advance()) {
            tryFallbackOrError();
          }
        });
        video.appendChild(sourceEl);
        video.load();
        tryAutoplayVideo(advance);
        return true;
      };

      lgAdvanceCandidateRef.current = () => attachLgCandidate(candIdx + 1);
      attachLgCandidate(0);
      return () => {
        cancelled = true;
        lgAdvanceCandidateRef.current = null;
      };
    }

    lgAdvanceCandidateRef.current = null;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: !isWebOsRuntime(),
        lowLatencyMode: true,
        backBufferLength: 30,
        maxBufferLength: 18,
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4,
        startLevel: -1,
      });
      hlsRef.current = hls;
      hls.loadSource(targetUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        setLoading(false);
        tryAutoplayVideo();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          tryFallbackOrError();
        }
      });
    } else {
      video.src = targetUrl;
      video.load();
      tryAutoplayVideo();
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeServer, mirrorIdx, activeEngine, useEmbedOnly, attemptSeq, destroyPlayback]);

  useEffect(() => {
    if (isWebOsRuntime()) return;
    const el = containerRef.current;
    let enteredFs = false;
    let disposed = false;

    void requestFullscreenSafe(el).then((didEnter) => {
      if (disposed) {
        if (didEnter) void exitFullscreenSafe();
        return;
      }
      enteredFs = didEnter || Boolean(getFullscreenElement());
    });

    return () => {
      disposed = true;
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (enteredFs) {
        void exitFullscreenSafe();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (serverMenuOpen) {
          setServerMenuOpen(false);
          return;
        }
        onClose();
        return;
      }
      if (useEmbedOnly) {
        return;
      }
      const video = videoRef.current;
      if (video && video.muted && !e.metaKey && !e.ctrlKey && !e.altKey) {
        video.muted = false;
        setIsMuted(false);
      }
      if (e.keyCode === WEBOS_KEYCODES.PLAY || e.keyCode === WEBOS_KEYCODES.PAUSE || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        scheduleHideControls();
        if (!video) return;
        if (video.paused) void video.play().catch(() => {});
        else video.pause();
        return;
      }

      const dir = getDirectionFromEvent(e);
      if (controlsVisible || error || serverMenuOpen) {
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
  }, [scheduleHideControls, serverMenuOpen, onClose, useEmbedOnly, controlsVisible, error]);

  useEffect(() => {
    if (error) {
      const id = window.setTimeout(() => focusFirstInScope('[data-player-retry="true"]'), 40);
      return () => window.clearTimeout(id);
    }
    if (controlsVisible && !useEmbedOnly) {
      const id = window.setTimeout(() => focusFirstInScope('[data-player-primary="true"]'), 40);
      return () => window.clearTimeout(id);
    }
  }, [controlsVisible, error, useEmbedOnly]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
    scheduleHideControls();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    scheduleHideControls();
  };

  const handleEngineSwap = () => {
    const next: PlayerEngine = activeEngine === 'web' ? 'lg-hardware' : 'web';
    setActiveEngine(next);
    onSwitchEngine(next);
    setError(null);
    scheduleHideControls();
  };

  const title =
    match.homeName && match.awayName ? `${match.homeName} vs ${match.awayName}` : 'Live Match';

  // Embed-only matches: ZERO overlay menus, ZERO back button, ZERO click interceptors.
  // User controls the embedded player's own UI directly and exits with the remote Back key.
  if (useEmbedOnly && safeEmbedUrl) {
    return (
      <div
        ref={containerRef}
        data-focus-scope="modal"
        className="fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-black"
      >
        <iframe
          src={safeEmbedUrl}
          title={title}
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="fixed inset-0 h-screen w-screen border-0 bg-black"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-focus-scope="modal"
      className="fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-black text-[#F4F1EA]"
      onMouseMove={scheduleHideControls}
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
          className="fixed inset-0 h-screen w-screen bg-black object-contain"
          onPlay={() => {
            setIsPlaying(true);
            setBuffering(false);
            setLoading(false);
          }}
          onPause={() => setIsPlaying(false)}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => {
            setBuffering(false);
            setLoading(false);
          }}
          onError={() => {
            if (activeEngine === 'lg-hardware' && lgAdvanceCandidateRef.current?.()) {
              return;
            }
            if (!loading) {
              setError('Stream unavailable.');
              setBuffering(false);
            }
          }}
        />

      {(loading || buffering) && !error && (
        <div className="pointer-events-none fixed inset-0 flex flex-col items-center justify-center gap-4 bg-black/30">
          <div className="flex h-[4.2rem] w-[4.2rem] items-center justify-center rounded-[1rem] border border-[#D4AF37]/30 bg-[#181612]/90">
            <Loader2 className="h-[2rem] w-[2rem] animate-spin text-[#D4AF37]" />
          </div>
          <p className="text-[0.82rem] font-semibold text-[#F4F1EA]">
            {loading ? 'Loading…' : 'Buffering…'}
          </p>
        </div>
      )}

      {error && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/80 p-8">
          <div className="zen-dialog-shell w-full max-w-[30rem] p-6 text-center">
            <p className="font-display text-[1.08rem] font-semibold text-[#F4F1EA]">{error}</p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                data-focusable="true"
                data-player-retry="true"
                data-focus-scale="subtle"
                onClick={() => {
                  setMirrorIdx(0);
                  setAttemptSeq((n) => n + 1);
                }}
                className="flex items-center gap-2 rounded-[0.65rem] border border-[#D4AF37] bg-[#D4AF37] px-5 py-2.5 text-[0.78rem] font-bold text-[#121212]"
              >
                <RefreshCw className="h-[0.95rem] w-[0.95rem]" />
                Retry
              </button>
              {servers.length > 1 && (
                <button
                  type="button"
                  data-focusable="true"
                  data-focus-scale="subtle"
                  onClick={() => {
                    setServerIdx((i) => (i + 1) % servers.length);
                    setMirrorIdx(0);
                    setError(null);
                  }}
                  className="flex items-center gap-2 rounded-[0.65rem] border border-[#2C2C2C] bg-[#1E1E1E] px-5 py-2.5 text-[0.78rem] font-medium text-[#F4F1EA]"
                >
                  <Server className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
                  Next Server
                </button>
              )}
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={handleEngineSwap}
                className="flex items-center gap-2 rounded-[0.65rem] border border-[#2C2C2C] bg-[#1E1E1E] px-5 py-2.5 text-[0.78rem] font-medium text-[#F4F1EA]"
              >
                {activeEngine === 'web' ? (
                  <Cpu className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
                ) : (
                  <Globe className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
                )}
                {activeEngine === 'web' ? 'LG Hardware' : 'Web Player'}
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={onClose}
                className="rounded-[0.65rem] border border-[#2C2C2C] bg-[#1E1E1E] px-5 py-2.5 text-[0.78rem] font-medium text-[#9E9B93]"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Scrim */}
      <div
        className={`fixed inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/90 via-black/55 to-transparent px-10 pb-12 pt-8 transition-opacity duration-150 ${
          controlsVisible ? 'pointer-events-none opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div
          className={`flex items-center gap-4 ${
            controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Back"
            className="flex h-[2.6rem] items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#191714]/95 px-4 text-[0.78rem] font-semibold text-[#F4F1EA] shadow-lg hover:border-[#D4AF37]"
          >
            <ArrowLeft className="h-[1.05rem] w-[1.05rem]" />
            <span>Back</span>
          </button>
          <div>
            <h1 className="font-arabic text-[1.12rem] font-semibold text-[#F4F1EA]">{title}</h1>
            <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
              <span className="font-semibold text-[#FF6675]">LIVE</span>
              {activeServer && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeServer.name}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div
          className={`flex items-center gap-3 ${
            controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {servers.length > 1 && (
            <div className="relative">
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={() => {
                  setServerMenuOpen((o) => !o);
                  scheduleHideControls();
                }}
                className="flex h-[2.55rem] items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#191714]/85 px-4 text-[0.76rem] font-medium text-[#F4F1EA]"
              >
                <Server className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
                <span>{activeServer?.name || 'Servers'}</span>
              </button>
              {serverMenuOpen && (
                <div className="zen-scroll absolute right-0 top-[3.1rem] z-30 max-h-[16rem] min-w-[11.5rem] rounded-[0.8rem] border border-[#2B2823] bg-[#191714] p-1.5 shadow-2xl">
                  {servers.map((srv, idx) => (
                    <button
                      key={`${srv.name}-${idx}`}
                      type="button"
                      data-focusable="true"
                      data-focus-scale="subtle"
                      onClick={() => {
                        setServerIdx(idx);
                        setMirrorIdx(0);
                        setServerMenuOpen(false);
                        scheduleHideControls();
                      }}
                      className={`flex w-full items-center justify-between rounded-[0.55rem] px-3.5 py-2.5 text-left text-[0.76rem] font-medium ${
                        idx === serverIdx
                          ? 'bg-[#262215] text-[#D4AF37]'
                          : 'text-[#F4F1EA] hover:bg-[#23201B]'
                      }`}
                    >
                      <span className="truncate">{srv.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleEngineSwap}
            className="flex h-[2.55rem] items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#191714]/85 px-4 text-[0.76rem] font-medium text-[#F4F1EA]"
          >
            {activeEngine === 'lg-hardware' ? (
              <Cpu className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
            ) : (
              <Globe className="h-[0.95rem] w-[0.95rem] text-[#D4AF37]" />
            )}
            <span>{activeEngine === 'lg-hardware' ? 'LG Hardware' : 'Web Player'}</span>
          </button>
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={() => {
              setMirrorIdx(0);
              setAttemptSeq((n) => n + 1);
            }}
            aria-label="Reload"
            className="flex h-[2.55rem] w-[2.55rem] items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#191714]/85 text-[#F4F1EA]"
          >
            <RefreshCw className="h-[0.95rem] w-[0.95rem]" />
          </button>
        </div>
      </div>

      {/* Bottom Scrim */}
      <div
        className={`fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-4 bg-gradient-to-t from-black/92 via-black/60 to-transparent px-10 pb-8 pt-14 transition-opacity duration-150 ${
          controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <button
          type="button"
          data-focusable="true"
          data-player-primary="true"
          data-focus-scale="subtle"
          onClick={togglePlay}
          className="flex h-[2.75rem] items-center gap-2 rounded-[0.75rem] border border-[#D4AF37] bg-[#D4AF37] px-6 text-[0.78rem] font-bold text-[#121212]"
        >
          {isPlaying ? <Pause className="h-[1rem] w-[1rem]" /> : <Play className="h-[1rem] w-[1rem]" />}
          <span>{isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={toggleMute}
          aria-label={isMuted ? 'Unmute' : 'Mute'}
          className="flex h-[2.75rem] w-[2.75rem] items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#191714]/85 text-[#F4F1EA]"
        >
          {isMuted ? (
            <VolumeX className="h-[1.1rem] w-[1.1rem] text-[#E05353]" />
          ) : (
            <Volume2 className="h-[1.1rem] w-[1.1rem]" />
          )}
        </button>
      </div>
    </div>
  );
};
