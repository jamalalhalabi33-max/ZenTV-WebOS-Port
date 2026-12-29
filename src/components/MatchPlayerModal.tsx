import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ZenBackIcon,
  ZenMatchesIcon,
  ZenRefreshIcon,
} from './ZenIcons';
import type {
  MatchServer,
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
  setSpatialFocus,
} from '../lib/dpad';
import {
  getEmbedIframeSandbox,
  isForbiddenLiveMatchMediaKey,
  LIVE_MATCH_HUD_TIMEOUT_MS,
  REVEAL_FAILSAFE_MS,
} from '../lib/matchEmbedCleaner';
import { exitFullscreenSafe, getFullscreenElement, requestFullscreenSafe } from '../lib/fullscreen';
import { isWebOsRuntime } from '../lib/storage';
import { applyHighestHlsQuality, HIGH_QUALITY_HLS_OPTIONS } from '../lib/hlsQuality';

interface MatchPlayerModalProps {
  match: SportMatch;
  sessionId?: string;
  servers: MatchServer[];
  initialServerIndex?: number;
  embedUrl?: string | null;
  embedReferer?: string | null;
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
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const embedBackBtnRef = useRef<HTMLButtonElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);

  const [serverIdx, setServerIdx] = useState(
    Math.max(0, Math.min(initialServerIndex, Math.max(0, servers.length - 1)))
  );
  const [mirrorIdx, setMirrorIdx] = useState(0);
  const [loading, setLoading] = useState(servers.length > 0);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [embedRevealed, setEmbedRevealed] = useState(false);
  const [attemptSeq, setAttemptSeq] = useState(0);

  const activeServer = servers[serverIdx] || null;
  const safeEmbedUrl = isSafeHttpUrl(embedUrl) ? embedUrl : null;
  const useEmbedOnly = !activeServer && Boolean(safeEmbedUrl);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    setControlsVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
      hideTimerRef.current = null;
    }, LIVE_MATCH_HUD_TIMEOUT_MS);
  }, [clearHideTimer]);

  const destroyPlayback = useCallback(() => {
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
  }, []);

  useEffect(() => {
    return () => {
      clearHideTimer();
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      destroyPlayback();
      void destroyMatchSession(sessionId);
    };
  }, [clearHideTimer, destroyPlayback, sessionId]);

  // Match Android's REVEAL_FAILSAFE_MS (1000ms): keep embed hidden behind pure black
  // while initial chrome settles so nothing flashes during load.
  useEffect(() => {
    if (!useEmbedOnly || !safeEmbedUrl) {
      setEmbedRevealed(false);
      return;
    }
    setEmbedRevealed(false);
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
    }
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      setEmbedRevealed(true);
    }, REVEAL_FAILSAFE_MS);
    return () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [useEmbedOnly, safeEmbedUrl]);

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

    const tryAutoplayVideo = () => {
      void safePlay()
        .then(() => {
          if (!cancelled) {
            setLoading(false);
            setBuffering(false);
          }
        })
        .catch(() => {
          if (cancelled) return;
          video.muted = true;
          void safePlay()
            .then(() => {
              if (!cancelled) {
                setLoading(false);
                setBuffering(false);
              }
            })
            .catch(() => {
              if (!cancelled) {
                tryFallbackOrError();
              }
            });
        });
    };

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
        ...HIGH_QUALITY_HLS_OPTIONS,
      });
      hlsRef.current = hls;
      hls.loadSource(targetUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        applyHighestHlsQuality(hls);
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
  }, [activeServer, mirrorIdx, useEmbedOnly, attemptSeq, destroyPlayback]);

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
      clearHideTimer();
      if (enteredFs) {
        void exitFullscreenSafe();
      }
    };
  }, [clearHideTimer]);

  const focusEmbedBack = useCallback(() => {
    const btn = embedBackBtnRef.current;
    if (!btn) return;
    try {
      window.focus();
    } catch {
      // Ignore focus restriction
    }
    setSpatialFocus(btn, false);
  }, []);

  // In default embed match mode, never let the cross-origin iframe trap keyboard/remote focus
  // so D-pad OK and TV remote Back/Exit keys always exit cleanly.
  useEffect(() => {
    if (!useEmbedOnly || !safeEmbedUrl) return;
    const initialId = window.setTimeout(focusEmbedBack, 40);
    let blurTimer: number | null = null;
    const onWindowBlur = () => {
      if (document.activeElement === iframeRef.current) {
        if (blurTimer !== null) window.clearTimeout(blurTimer);
        blurTimer = window.setTimeout(() => {
          blurTimer = null;
          if (document.activeElement === iframeRef.current) {
            focusEmbedBack();
          }
        }, 160);
      }
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.clearTimeout(initialId);
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [useEmbedOnly, safeEmbedUrl, focusEmbedBack]);

  // 1:1 port of MatchPlayerUiController.kt key handling + guaranteed Back exit in embed mode:
  // - Back / Exit remote keys exit immediately in both embed and HLS modes.
  // - In embed mode, the single top-left Back button stays focused for D-pad/OK exit with zero player/server clutter.
  // - In HLS mode, pause/play-pause/space/rewind/fast-forward/next/prev are strictly blocked,
  //   and D-pad/OK/Menu reveal only the minimal top-left Back + server pills row.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (useEmbedOnly) {
        const dir = getDirectionFromEvent(e);
        if (dir) {
          e.preventDefault();
          e.stopPropagation();
          focusEmbedBack();
          return;
        }
        if (isOkEvent(e)) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          return;
        }
        return;
      }
      const video = videoRef.current;
      if (video && video.muted && !e.metaKey && !e.ctrlKey && !e.altKey) {
        video.muted = false;
      }
      if (isForbiddenLiveMatchMediaKey(e.key, e.keyCode)) {
        e.preventDefault();
        e.stopPropagation();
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
      } else if (dir || isOkEvent(e) || e.keyCode === 457 || e.key === 'ContextMenu') {
        e.preventDefault();
        e.stopPropagation();
        scheduleHideControls();
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [scheduleHideControls, onClose, useEmbedOnly, controlsVisible, error, focusEmbedBack]);

  useEffect(() => {
    if (error) {
      const id = window.setTimeout(() => focusFirstInScope('[data-player-retry="true"]'), 40);
      return () => window.clearTimeout(id);
    }
    if (controlsVisible && !useEmbedOnly) {
      const selector = servers.length > 0 ? '[data-match-server-active="true"]' : '[data-match-back="true"]';
      const id = window.setTimeout(() => focusFirstInScope(selector), 40);
      return () => window.clearTimeout(id);
    }
  }, [controlsVisible, error, useEmbedOnly, servers.length]);

  const title =
    match.homeName && match.awayName ? `${match.homeName} vs ${match.awayName}` : 'Live Match';

  // Embed-only matches:
  // - Zero player/server/ad clutter — fullscreen edge-to-edge playback with only a minimal Back button.
  // - Hidden at opacity 0 until onLoad or REVEAL_FAILSAFE_MS (1000ms) so initial chrome never flashes.
  // - Strictly sandboxed (no allow-popups, no allow-top-navigation, no allow-modals).
  if (useEmbedOnly && safeEmbedUrl) {
    return (
      <div
        ref={containerRef}
        data-focus-scope="modal"
        data-match-mode="embed"
        className="fixed bottom-0 left-0 right-0 top-0 z-50 h-screen w-screen overflow-hidden bg-black"
      >
        <iframe
          ref={iframeRef}
          tabIndex={-1}
          src={safeEmbedUrl}
          title={title}
          sandbox={getEmbedIframeSandbox()}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          scrolling="no"
          frameBorder={0}
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            if (revealTimerRef.current !== null) {
              window.clearTimeout(revealTimerRef.current);
              revealTimerRef.current = null;
            }
            setEmbedRevealed(true);
            window.setTimeout(focusEmbedBack, 80);
          }}
          className={`fixed bottom-0 left-0 right-0 top-0 h-screen w-screen border-0 bg-black transition-opacity duration-150 ${
            embedRevealed ? 'opacity-100' : 'opacity-0'
          }`}
        />

        <button
          ref={embedBackBtnRef}
          type="button"
          data-focusable="true"
          data-focus-default="true"
          data-match-back="true"
          data-focus-scale="subtle"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Back"
          className="zen-vod-icon-btn fixed left-[1rem] top-[1rem] z-30 flex h-[3rem] w-[3rem] items-center justify-center text-[#F4F1EA] opacity-85 hover:opacity-100 sm:left-[2rem] sm:top-[1.5rem]"
        >
          <ZenBackIcon className="h-[1.25rem] w-[1.25rem]" />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-focus-scope="modal"
      data-match-mode="hls"
      className="fixed bottom-0 left-0 right-0 top-0 z-50 h-screen w-screen overflow-hidden bg-black text-[#F4F1EA]"
      onMouseMove={scheduleHideControls}
      onClick={() => {
        const v = videoRef.current;
        if (v && v.muted) {
          v.muted = false;
        }
        if (controlsVisible) {
          clearHideTimer();
          setControlsVisible(false);
        } else {
          scheduleHideControls();
        }
      }}
    >
      <video
        ref={videoRef}
        playsInline
        autoPlay
        className="fixed bottom-0 left-0 right-0 top-0 h-screen w-screen bg-black object-contain"
        onPlay={() => {
          setBuffering(false);
          setLoading(false);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => {
          const v = videoRef.current;
          if (v && v.muted) {
            try {
              v.muted = false;
            } catch {
              // Ignore browser autoplay policy rejection
            }
          }
          setBuffering(false);
          setLoading(false);
        }}
        onError={() => {
          if (!loading) {
            setError('Stream unavailable.');
            setBuffering(false);
          }
        }}
      />

      {(loading || buffering) && !error && (
        <div className="pointer-events-none fixed bottom-0 left-0 right-0 top-0 flex items-center justify-center">
          <ZenMatchesIcon className="zen-matches-ball-spin h-[2.375rem] w-[2.375rem] text-[#D4AF37]" />
        </div>
      )}

      {error && (
        <div
          className="fixed bottom-0 left-0 right-0 top-0 z-20 flex items-center justify-center p-[2rem]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.8)' }}
        >
          <div className="zen-dialog-shell w-full max-w-[30rem] p-[1.5rem] text-center">
            <p className="font-display text-[1.125rem] font-semibold text-[#F4F1EA]">{error}</p>
            <div className="mt-[1.25rem] flex flex-wrap items-center justify-center">
              <button
                type="button"
                data-focusable="true"
                data-player-retry="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  setMirrorIdx(0);
                  setAttemptSeq((n) => n + 1);
                }}
                className="zen-btn-primary m-[0.375rem] flex h-[2.75rem] items-center px-[1.25rem] text-[0.875rem] font-bold"
              >
                <ZenRefreshIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
                <span>Retry</span>
              </button>
              {servers.length > 1 && (
                <button
                  type="button"
                  data-focusable="true"
                  data-focus-scale="subtle"
                  onClick={(e) => {
                    e.stopPropagation();
                    setServerIdx((i) => (i + 1) % servers.length);
                    setMirrorIdx(0);
                    setError(null);
                  }}
                  className="zen-btn-secondary m-[0.375rem] h-[2.75rem] px-[1.25rem] text-[0.875rem] font-medium"
                >
                  Next Server
                </button>
              )}
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="zen-btn-secondary m-[0.375rem] h-[2.75rem] px-[1.25rem] text-[0.875rem] font-medium text-[#9E9B93]"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal Top-Left Row (1:1 port of MatchPlayerUiController.kt):
          Back icon + horizontal server pills ONLY — no title, no bottom bar,
          no pause/mute/reload clutter. Hidden at opacity-0 until remote/pointer input. */}
      <div
        data-match-hud="true"
        className={`fixed left-0 right-0 top-0 z-20 flex items-center px-[1rem] pb-[2rem] pt-[1rem] transition-opacity duration-200 sm:px-[2rem] sm:pb-[2.5rem] sm:pt-[1.5rem] ${
          controlsVisible && !error ? 'pointer-events-none opacity-100' : 'pointer-events-none opacity-0'
        }`}
        style={{
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.35) 60%, rgba(0,0,0,0) 100%)',
        }}
      >
        <div
          className={`flex min-w-0 items-center ${
            controlsVisible && !error ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <button
            type="button"
            data-focusable="true"
            data-match-back="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Back"
            className="zen-vod-icon-btn mr-[0.75rem] flex h-[3rem] w-[3rem] shrink-0 items-center justify-center text-[#F4F1EA]"
          >
            <ZenBackIcon className="h-[1.25rem] w-[1.25rem]" />
          </button>

          {servers.length > 0 && (
            <div className="zen-scroll flex min-w-0 items-center overflow-x-auto py-[0.25rem]">
              {servers.map((srv, idx) => {
                const selected = idx === serverIdx;
                return (
                  <button
                    key={`${srv.name}-${idx}`}
                    type="button"
                    data-focusable="true"
                    data-match-server-active={selected ? 'true' : undefined}
                    data-focus-scale="subtle"
                    onClick={(e) => {
                      e.stopPropagation();
                      setServerIdx(idx);
                      setMirrorIdx(0);
                      setError(null);
                      scheduleHideControls();
                    }}
                    className={`zen-vod-pill flex h-[3rem] shrink-0 items-center whitespace-nowrap px-[1rem] text-[0.8125rem] font-bold ${
                      idx < servers.length - 1 ? 'mr-[0.5rem]' : ''
                    } ${selected ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'}`}
                  >
                    {srv.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
