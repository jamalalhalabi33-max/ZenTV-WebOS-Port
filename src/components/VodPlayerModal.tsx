import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Check, Cpu, Globe, Volume2, VolumeX } from 'lucide-react';
import { ZenInlineDots } from './ZenLoading';
import {
  ZenAudioTrackIcon,
  ZenBackIcon,
  ZenCloseIcon,
  ZenFfwd10Icon,
  ZenPauseIcon,
  ZenPlayIcon,
  ZenRefreshIcon,
  ZenRew10Icon,
  ZenSubtitlesIcon,
} from './ZenIcons';
import type {
  AppSettings,
  PlayerEngine,
  ResolvedStreamInfo,
  StalkerMediaItem,
  StalkerPortal,
} from '../types';
import { destroyVodSession, resolveVodStream } from '../lib/api';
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
import { clampVodSeekTime, formatVodTime, VOD_PLAYER_CONFIG } from '../lib/vodConfig';
import { buildLgMediaSourceCandidates } from '../lib/webosMedia';

interface TrackOption {
  id: string;
  label: string;
  source: 'hls' | 'native' | 'external' | 'off';
  index: number;
}

interface NativeAudioTrack {
  id?: string;
  label?: string;
  language?: string;
  enabled: boolean;
}

interface NativeAudioTrackList {
  length: number;
  [index: number]: NativeAudioTrack;
}

interface VodPlayerModalProps {
  portal: StalkerPortal;
  item: StalkerMediaItem;
  settings: AppSettings;
  onUpdatePortal: (portal: StalkerPortal) => void;
  onSwitchEngine: (engine: PlayerEngine) => void;
  onClose: () => void;
}

export const VodPlayerModal: React.FC<VodPlayerModalProps> = ({
  portal,
  item,
  settings,
  onUpdatePortal,
  onSwitchEngine,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<string | undefined>(undefined);
  const playbackGenRef = useRef(0);
  const resumeAppliedRef = useRef(false);
  const lastSavedSecRef = useRef(0);
  const seekBurstRef = useRef<{ dir: number; count: number; lastAt: number }>({
    dir: 0,
    count: 0,
    lastAt: 0,
  });
  const autoRetriedFreshRef = useRef(false);
  const compatTriedRef = useRef(false);
  const autoMutedRef = useRef(false);
  const activeInfoRef = useRef<ResolvedStreamInfo | null>(null);
  const lgAdvanceCandidateRef = useRef<(() => boolean) | null>(null);

  const [activeEngine, setActiveEngine] = useState<PlayerEngine>(settings.playerEngine);
  const [streamInfo, setStreamInfo] = useState<ResolvedStreamInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [autoMutedHint, setAutoMutedHint] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [attemptSeq, setAttemptSeq] = useState(0);
  const [forceFreshNext, setForceFreshNext] = useState(false);

  const [audioTracks, setAudioTracks] = useState<TrackOption[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [subtitleTracks, setSubtitleTracks] = useState<TrackOption[]>([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [trackDialog, setTrackDialog] = useState<'audio' | 'subtitles' | null>(null);

  const progressKey = makeWatchProgressKey(portal.id, item.id, item.seriesNumber);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    setControlsVisible(true);
    if (trackDialog || error) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, VOD_PLAYER_CONFIG.controlsHideMs);
  }, [clearHideTimer, trackDialog, error]);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const refreshTracks = useCallback(
    (info: ResolvedStreamInfo | null) => {
      const nextAudio: TrackOption[] = [];
      let nextSelectedAudio = '';
      const hls = hlsRef.current;
      const video = videoRef.current as (HTMLVideoElement & { audioTracks?: NativeAudioTrackList }) | null;

      if (hls && Array.isArray(hls.audioTracks) && hls.audioTracks.length > 0) {
        hls.audioTracks.forEach((tr, idx) => {
          const id = `hls-a-${idx}`;
          nextAudio.push({
            id,
            label: tr.name || tr.lang || `Audio ${idx + 1}`,
            source: 'hls',
            index: idx,
          });
          if (idx === hls.audioTrack) nextSelectedAudio = id;
        });
      } else if (video && video.audioTracks && video.audioTracks.length > 0) {
        for (let i = 0; i < video.audioTracks.length; i++) {
          const tr = video.audioTracks[i];
          const id = `nat-a-${i}`;
          nextAudio.push({
            id,
            label: tr.label || tr.language || `Audio ${i + 1}`,
            source: 'native',
            index: i,
          });
          if (tr.enabled) nextSelectedAudio = id;
        }
      }
      setAudioTracks(nextAudio);
      if (nextSelectedAudio) setSelectedAudioId(nextSelectedAudio);

      const nextSubs: TrackOption[] = [
        { id: 'off', label: 'Off', source: 'off', index: -1 },
      ];
      let nextSelectedSub = 'off';

      if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
        hls.subtitleTracks.forEach((tr, idx) => {
          const id = `hls-s-${idx}`;
          nextSubs.push({
            id,
            label: tr.name || tr.lang || `Subtitle ${idx + 1}`,
            source: 'hls',
            index: idx,
          });
          if (idx === hls.subtitleTrack) nextSelectedSub = id;
        });
      } else if (video && video.textTracks && video.textTracks.length > 0) {
        for (let i = 0; i < video.textTracks.length; i++) {
          const tr = video.textTracks[i];
          const id = `nat-s-${i}`;
          nextSubs.push({
            id,
            label: tr.label || tr.language || `Subtitle ${i + 1}`,
            source: info?.subtitleUrl && i === 0 ? 'external' : 'native',
            index: i,
          });
          if (tr.mode === 'showing') nextSelectedSub = id;
        }
      }
      setSubtitleTracks(nextSubs);
      setSelectedSubtitleId(nextSelectedSub);
    },
    []
  );

  const cleanupPlayback = useCallback(async () => {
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
        // Ignore legacy media teardown errors
      }
    }
    if (activeSessionRef.current) {
      const sid = activeSessionRef.current;
      activeSessionRef.current = undefined;
      await destroyVodSession(sid);
    }
  }, [clearStallTimer]);

  // Enter fullscreen cleanly on mount on webOS TV
  useEffect(() => {
    if (isWebOsRuntime() && containerRef.current && !getFullscreenElement()) {
      void requestFullscreenSafe(containerRef.current);
    }
    return () => {
      clearHideTimer();
      clearStallTimer();
      if (getFullscreenElement()) {
        void exitFullscreenSafe();
      }
    };
  }, [clearHideTimer, clearStallTimer]);

  // Keep local engine synced with prop
  useEffect(() => {
    setActiveEngine(settings.playerEngine);
  }, [settings.playerEngine]);

  // Main dedicated VOD resolve + attach pipeline (isolated from Live TV!)
  useEffect(() => {
    const myGen = ++playbackGenRef.current;
    let cancelled = false;
    resumeAppliedRef.current = false;
    lastSavedSecRef.current = 0;

    const run = async () => {
      await cleanupPlayback();
      if (cancelled || myGen !== playbackGenRef.current) return;

      compatTriedRef.current = false;
      autoMutedRef.current = false;
      activeInfoRef.current = null;
      setAutoMutedHint(false);
      setLoading(true);
      setBuffering(true);
      setError(null);
      setStreamInfo(null);
      setAudioTracks([]);
      setSubtitleTracks([{ id: 'off', label: 'Off', source: 'off', index: -1 }]);
      setSelectedAudioId('');
      setSelectedSubtitleId('off');
      setCurrentTime(0);
      setBufferedTime(0);
      setDuration(0);
      scheduleHideControls();

      let info: ResolvedStreamInfo;
      try {
        if (item.isDirectStream && item.cmd) {
          const directCmd = item.cmd
            .trim()
            .replace(/^(?:ffmpeg|ffrt\d*|auto)\s+/i, '')
            .trim();
          const isHttp = /^https?:\/\//i.test(directCmd);
          if (isHttp) {
            info = await resolveVodStream({
              portal,
              mediaType: item.mediaType,
              cmd: directCmd,
              directUrl: directCmd,
              containerExtension: item.containerExtension,
              forceFresh: forceFreshNext,
            });
          } else {
            const isHls = directCmd.toLowerCase().includes('.m3u8');
            info = {
              playUrl: directCmd,
              streamKind: isHls ? 'hls' : 'file',
              upstreamUrl: directCmd,
              usedStalkerhek: false,
              usedHlsMode: isHls,
            };
          }
        } else {
          info = await resolveVodStream({
            portal,
            mediaType: item.mediaType,
            cmd: item.cmd || item.parentCmd || '',
            movieId: item.movieId || item.id,
            seriesNumber: item.seriesNumber,
            streamId: item.streamId,
            containerExtension: item.containerExtension,
            categoryId: item.categoryId,
            forceFresh: forceFreshNext,
          });
        }
      } catch (err) {
        if (cancelled || myGen !== playbackGenRef.current) return;
        setLoading(false);
        setBuffering(false);
        setError(err instanceof Error ? err.message : 'Unable to resolve video stream.');
        setControlsVisible(true);
        return;
      }

      if (cancelled || myGen !== playbackGenRef.current) {
        if (info.sessionId) void destroyVodSession(info.sessionId);
        return;
      }

      setForceFreshNext(false);
      activeSessionRef.current = info.sessionId;
      activeInfoRef.current = info;
      setStreamInfo(info);

      if (info.portalToken && info.portalToken !== portal.lastToken) {
        onUpdatePortal({ ...portal, lastToken: info.portalToken });
      }

      const video = videoRef.current;
      if (!video) {
        setLoading(false);
        return;
      }

      // Attach external WebVTT subtitle track if portal provided one
      const attachExternalSub = () => {
        if (!info.subtitleUrl) return;
        try {
          const trackEl = document.createElement('track');
          trackEl.kind = 'subtitles';
          trackEl.label = 'Subtitles';
          trackEl.srclang = 'en';
          trackEl.src = info.subtitleUrl;
          trackEl.default = false;
          video.appendChild(trackEl);
        } catch {
          // Ignore subtitle track errors
        }
      };

      const startStallWatchdog = () => {
        clearStallTimer();
        stallTimerRef.current = window.setTimeout(() => {
          if (cancelled || myGen !== playbackGenRef.current) return;
          if (!autoRetriedFreshRef.current && !item.isDirectStream) {
            autoRetriedFreshRef.current = true;
            setForceFreshNext(true);
            setAttemptSeq((n) => n + 1);
            return;
          }
          setBuffering(false);
          setLoading(false);
          setError('Playback stalled while buffering this video. Press Retry to reconnect.');
          setControlsVisible(true);
        }, VOD_PLAYER_CONFIG.stallWatchdogMs);
      };

      const tryAutoplayVod = (onPlayFail?: () => boolean) => {
        const playRes = video.play();
        if (!playRes || typeof playRes.then !== 'function') return;
        playRes
          .then(() => {
            if (cancelled || myGen !== playbackGenRef.current) return;
            clearStallTimer();
            setLoading(false);
            setBuffering(false);
            setIsPlaying(true);
          })
          .catch(() => {
            if (cancelled || myGen !== playbackGenRef.current) return;
            // Mobile Chrome / Safari blocks unmuted autoplay after async resolve: retry muted
            autoMutedRef.current = true;
            setAutoMutedHint(true);
            video.muted = true;
            setIsMuted(true);
            const mutedRes = video.play();
            if (!mutedRes || typeof mutedRes.then !== 'function') return;
            mutedRes
              .then(() => {
                if (cancelled || myGen !== playbackGenRef.current) return;
                clearStallTimer();
                setLoading(false);
                setBuffering(false);
                setIsPlaying(true);
              })
              .catch(() => {
                if (cancelled || myGen !== playbackGenRef.current) return;
                if (onPlayFail && onPlayFail()) return;
                // Wait for user Play tap cleanly without false stall error
                clearStallTimer();
                setLoading(false);
                setBuffering(false);
                setIsPlaying(false);
                setControlsVisible(true);
              });
          });
      };

      // Mode 1: LG Hardware decoder pipeline (<source type="...;mediaOption=...">)
      if (activeEngine === 'lg-hardware') {
        const candidates = buildLgMediaSourceCandidates({
          url: info.playUrl,
          streamKind: info.streamKind,
          upstreamUrl: info.upstreamUrl,
          isLive: false,
        });
        let candIdx = 0;

        const attachCandidate = (idx: number) => {
          const cand = candidates[idx];
          if (!cand) {
            setLoading(false);
            setBuffering(false);
            setError('Could not start hardware playback for this video.');
            setControlsVisible(true);
            return;
          }
          try {
            while (video.firstChild) video.removeChild(video.firstChild);
            video.removeAttribute('src');
            const sourceEl = document.createElement('source');
            sourceEl.src = cand.src;
            sourceEl.type = cand.type;
            sourceEl.onerror = () => {
              if (cancelled || myGen !== playbackGenRef.current) return;
              if (candIdx + 1 < candidates.length) {
                candIdx += 1;
                attachCandidate(candIdx);
              } else {
                setLoading(false);
                setBuffering(false);
                setError('Could not decode this video format on LG Hardware player.');
                setControlsVisible(true);
              }
            };
            video.appendChild(sourceEl);
            attachExternalSub();
            video.load();
            startStallWatchdog();
            tryAutoplayVod();
          } catch {
            if (candIdx + 1 < candidates.length) {
              candIdx += 1;
              attachCandidate(candIdx);
            }
          }
        };

        lgAdvanceCandidateRef.current = () => {
          if (candIdx + 1 < candidates.length) {
            candIdx += 1;
            attachCandidate(candIdx);
            return true;
          }
          return false;
        };

        attachCandidate(0);
        return;
      }

      // Mode 2: Web Player — Dedicated VOD HLS config (non-lowLatency, large buffer)
      if (info.streamKind === 'hls' && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: !isWebOsRuntime(),
          lowLatencyMode: VOD_PLAYER_CONFIG.hlsConfig.lowLatencyMode,
          backBufferLength: VOD_PLAYER_CONFIG.hlsConfig.backBufferLength,
          maxBufferLength: VOD_PLAYER_CONFIG.hlsConfig.maxBufferLength,
          maxMaxBufferLength: VOD_PLAYER_CONFIG.hlsConfig.maxMaxBufferLength,
          manifestLoadingMaxRetry: VOD_PLAYER_CONFIG.hlsConfig.manifestLoadingMaxRetry,
          levelLoadingMaxRetry: VOD_PLAYER_CONFIG.hlsConfig.levelLoadingMaxRetry,
          fragLoadingMaxRetry: VOD_PLAYER_CONFIG.hlsConfig.fragLoadingMaxRetry,
          startLevel: VOD_PLAYER_CONFIG.hlsConfig.startLevel,
        });
        hlsRef.current = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || myGen !== playbackGenRef.current) return;
          refreshTracks(info);
          tryAutoplayVod();
        });
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
          if (!cancelled) refreshTracks(info);
        });
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
          if (!cancelled) refreshTracks(info);
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || myGen !== playbackGenRef.current || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (!autoRetriedFreshRef.current && !item.isDirectStream) {
              autoRetriedFreshRef.current = true;
              setForceFreshNext(true);
              setAttemptSeq((n) => n + 1);
              return;
            }
            hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          setLoading(false);
          setBuffering(false);
          setError('Playback failed while decoding this HLS stream.');
          setControlsVisible(true);
        });

        hls.loadSource(info.playUrl);
        hls.attachMedia(video);
        attachExternalSub();
        startStallWatchdog();
        return;
      }

      // Mode 2 (progressive MP4/MKV/AVI/MOV/native HLS): direct proxied Range-capable URL
      try {
        while (video.firstChild) video.removeChild(video.firstChild);
        video.src = info.playUrl;
        attachExternalSub();
        video.load();
        startStallWatchdog();
        tryAutoplayVod();
      } catch (err) {
        setLoading(false);
        setBuffering(false);
        setError(err instanceof Error ? err.message : 'Unable to start video playback.');
        setControlsVisible(true);
      }
    };

    void run();

    return () => {
      cancelled = true;
      void cleanupPlayback();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal.id, item.id, item.cmd, item.seriesNumber, activeEngine, attemptSeq]);

  const persistProgress = useCallback(
    (posSec: number, durSec: number, force = false) => {
      if (!Number.isFinite(durSec) || durSec < VOD_PLAYER_CONFIG.resumeMinDurationSec) return;
      if (!Number.isFinite(posSec) || posSec < 0) return;
      if (!force && Math.abs(posSec - lastSavedSecRef.current) < VOD_PLAYER_CONFIG.progressSaveIntervalSec) {
        return;
      }
      lastSavedSecRef.current = posSec;
      const ratio = posSec / durSec;
      const storedPos = ratio >= VOD_PLAYER_CONFIG.completedRatioThreshold ? 0 : posSec;
      saveWatchProgress(progressKey, storedPos, durSec);
    },
    [progressKey]
  );

  // Transport controls
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (autoMutedRef.current && video.muted) {
        video.muted = false;
        setIsMuted(false);
        autoMutedRef.current = false;
        setAutoMutedHint(false);
      }
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else {
      video.pause();
    }
    scheduleHideControls();
  }, [scheduleHideControls]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    autoMutedRef.current = false;
    setAutoMutedHint(false);
    video.muted = !video.muted;
    setIsMuted(video.muted);
    scheduleHideControls();
  }, [scheduleHideControls]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      if (!video) return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      const target = clampVodSeekTime(video.currentTime + deltaSec, dur);
      try {
        video.currentTime = target;
        setCurrentTime(target);
      } catch {
        // Ignore unseekable media exceptions
      }
      scheduleHideControls();
    },
    [duration, scheduleHideControls]
  );

  const handleEngineSwap = useCallback(() => {
    const next: PlayerEngine = activeEngine === 'web' ? 'lg-hardware' : 'web';
    setActiveEngine(next);
    onSwitchEngine(next);
    autoRetriedFreshRef.current = false;
  }, [activeEngine, onSwitchEngine]);

  const handleRetry = useCallback(() => {
    autoRetriedFreshRef.current = false;
    setForceFreshNext(true);
    setAttemptSeq((n) => n + 1);
  }, []);

  const handleSelectAudio = useCallback((opt: TrackOption) => {
    const hls = hlsRef.current;
    const video = videoRef.current as (HTMLVideoElement & { audioTracks?: NativeAudioTrackList }) | null;
    if (opt.source === 'hls' && hls) {
      hls.audioTrack = opt.index;
    } else if (opt.source === 'native' && video && video.audioTracks) {
      for (let i = 0; i < video.audioTracks.length; i++) {
        video.audioTracks[i].enabled = i === opt.index;
      }
    }
    setSelectedAudioId(opt.id);
    setTrackDialog(null);
    scheduleHideControls();
  }, [scheduleHideControls]);

  const handleSelectSubtitle = useCallback((opt: TrackOption) => {
    const hls = hlsRef.current;
    const video = videoRef.current;
    if (opt.source === 'off') {
      if (hls) hls.subtitleTrack = -1;
      if (video && video.textTracks) {
        for (let i = 0; i < video.textTracks.length; i++) {
          video.textTracks[i].mode = 'disabled';
        }
      }
    } else if (opt.source === 'hls' && hls) {
      hls.subtitleTrack = opt.index;
    } else if (video && video.textTracks) {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode = i === opt.index ? 'showing' : 'disabled';
      }
    }
    setSelectedSubtitleId(opt.id);
    setTrackDialog(null);
    scheduleHideControls();
  }, [scheduleHideControls]);

  const handleScrubberClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const video = videoRef.current;
      if (!video || !duration || duration <= 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const target = clampVodSeekTime(pct * duration, duration);
      try {
        video.currentTime = target;
        setCurrentTime(target);
      } catch {
        // Ignore
      }
      scheduleHideControls();
    },
    [duration, scheduleHideControls]
  );

  // Focus primary Play/Pause button when controls or dialogs open
  useEffect(() => {
    if (trackDialog) {
      const t = window.setTimeout(() => {
        focusFirstInScope('[data-vod-track-active="true"], [data-vod-track-option="true"]');
      }, 40);
      return () => window.clearTimeout(t);
    }
    if (error) {
      const t = window.setTimeout(() => {
        focusFirstInScope('[data-player-retry="true"]');
      }, 40);
      return () => window.clearTimeout(t);
    }
    if (controlsVisible) {
      const active = document.activeElement as HTMLElement | null;
      if (!active || !containerRef.current?.contains(active)) {
        focusFirstInScope('[data-player-primary="true"]');
      }
    }
  }, [trackDialog, error, controlsVisible]);

  // Dedicated VOD remote/D-pad controller
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.keyCode || e.which;

      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (trackDialog) {
          setTrackDialog(null);
          scheduleHideControls();
          return;
        }
        const video = videoRef.current;
        if (video) persistProgress(video.currentTime, video.duration, true);
        onClose();
        return;
      }

      // Track picker dialog owns D-pad navigation when open
      if (trackDialog) {
        if (handleGlobalOkKey(e)) return;
        const dir = getDirectionFromEvent(e);
        if (dir) {
          e.preventDefault();
          moveSpatialFocus(dir);
        }
        return;
      }

      // LG Magic Remote dedicated transport keys
      if (code === WEBOS_KEYCODES.PLAY) {
        e.preventDefault();
        const v = videoRef.current;
        if (v && v.paused) void v.play().catch(() => {});
        scheduleHideControls();
        return;
      }
      if (code === WEBOS_KEYCODES.PAUSE) {
        e.preventDefault();
        videoRef.current?.pause();
        scheduleHideControls();
        return;
      }
      if (code === WEBOS_KEYCODES.STOP) {
        e.preventDefault();
        const v = videoRef.current;
        if (v) persistProgress(v.currentTime, v.duration, true);
        onClose();
        return;
      }
      if (code === WEBOS_KEYCODES.REWIND) {
        e.preventDefault();
        seekBy(-VOD_PLAYER_CONFIG.seekStepSec);
        return;
      }
      if (code === WEBOS_KEYCODES.FAST_FORWARD) {
        e.preventDefault();
        seekBy(VOD_PLAYER_CONFIG.seekStepSec);
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const onScrubber = Boolean(active && active.getAttribute('data-vod-scrubber') === 'true');
      const dir = getDirectionFromEvent(e);

      // Left/Right on scrubber bar seeks smoothly with hold acceleration (10s -> 30s)
      if (onScrubber && (dir === 'left' || dir === 'right')) {
        e.preventDefault();
        const sign = dir === 'right' ? 1 : -1;
        const now = Date.now();
        const burst = seekBurstRef.current;
        if (burst.dir === sign && now - burst.lastAt < 650) {
          burst.count += 1;
        } else {
          burst.dir = sign;
          burst.count = 1;
        }
        burst.lastAt = now;
        const step =
          burst.count >= 4 ? VOD_PLAYER_CONFIG.seekAccelStepSec : VOD_PLAYER_CONFIG.seekStepSec;
        seekBy(sign * step);
        return;
      }

      // If HUD is hidden, any arrow or OK wakes HUD cleanly without accidentally clicking
      if (!controlsVisible && !error) {
        if (dir || isOkEvent(e)) {
          e.preventDefault();
          scheduleHideControls();
          focusFirstInScope('[data-player-primary="true"]');
          return;
        }
      }

      if (handleGlobalOkKey(e)) {
        scheduleHideControls();
        return;
      }

      if (dir) {
        e.preventDefault();
        scheduleHideControls();
        moveSpatialFocus(dir);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [trackDialog, controlsVisible, error, onClose, persistProgress, seekBy, scheduleHideControls]);

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(progressPct, (bufferedTime / duration) * 100)) : 0;

  return (
    <div
      ref={containerRef}
      data-vod-player="true"
      data-focus-scope="modal"
      onClick={() => {
        if (autoMutedRef.current && videoRef.current && videoRef.current.muted) {
          videoRef.current.muted = false;
          setIsMuted(false);
          autoMutedRef.current = false;
          setAutoMutedHint(false);
        }
        if (!trackDialog) scheduleHideControls();
      }}
      onMouseMove={() => {
        if (!trackDialog) scheduleHideControls();
      }}
      className="fixed bottom-0 left-0 right-0 top-0 z-50 overflow-hidden bg-black"
    >
      {/* Dedicated VOD <video> — ALWAYS locked to object-contain (no fit/zoom/stretch options) */}
      <video
        ref={videoRef}
        playsInline
        className="h-full w-full bg-black object-contain"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
          }
          if (!resumeAppliedRef.current && Number.isFinite(v.duration) && v.duration >= VOD_PLAYER_CONFIG.resumeMinDurationSec) {
            resumeAppliedRef.current = true;
            const saved = loadWatchProgressMap()[progressKey];
            if (
              saved &&
              saved.positionSec >= VOD_PLAYER_CONFIG.resumeMinPosSec &&
              saved.positionSec < v.duration * VOD_PLAYER_CONFIG.completedRatioThreshold
            ) {
              try {
                v.currentTime = saved.positionSec;
                setCurrentTime(saved.positionSec);
              } catch {
                // Ignore seek before ready
              }
            }
          }
          refreshTracks(streamInfo);
        }}
        onCanPlay={() => {
          clearStallTimer();
          setLoading(false);
          setBuffering(false);
          autoRetriedFreshRef.current = false;
        }}
        onPlaying={() => {
          clearStallTimer();
          setLoading(false);
          setBuffering(false);
          setIsPlaying(true);
          autoRetriedFreshRef.current = false;
        }}
        onPause={() => {
          setIsPlaying(false);
          const v = videoRef.current;
          if (v) persistProgress(v.currentTime, v.duration, true);
        }}
        onWaiting={() => {
          setBuffering(true);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setCurrentTime(v.currentTime);
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
          }
          if (v.buffered && v.buffered.length > 0) {
            try {
              setBufferedTime(v.buffered.end(v.buffered.length - 1));
            } catch {
              // Ignore
            }
          }
          persistProgress(v.currentTime, v.duration, false);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setControlsVisible(true);
          clearHideTimer();
          saveWatchProgress(progressKey, 0, duration);
        }}
        onError={(e) => {
          const v = e.currentTarget;
          if (!v.getAttribute('src') && !v.firstChild) return;
          if (activeEngine === 'lg-hardware' && lgAdvanceCandidateRef.current?.()) {
            return;
          }
          const mediaCode = v.error?.code;
          // Automatic fragmented-MP4 compat transmux fallback on MKV/HEVC/AC3/AVI decode failure in Web preview
          const compatUrl = activeInfoRef.current?.compatUrl;
          if (
            activeEngine === 'web' &&
            !isWebOsRuntime() &&
            !compatTriedRef.current &&
            compatUrl &&
            (mediaCode === 3 || mediaCode === 4)
          ) {
            compatTriedRef.current = true;
            clearStallTimer();
            setLoading(true);
            setBuffering(true);
            if (hlsRef.current) {
              try {
                hlsRef.current.destroy();
              } catch {
                // Ignore
              }
              hlsRef.current = null;
            }
            while (v.firstChild) v.removeChild(v.firstChild);
            v.src = compatUrl;
            v.load();
            stallTimerRef.current = window.setTimeout(() => {
              setBuffering(false);
              setLoading(false);
              setError('Playback stalled while buffering this video. Press Retry to reconnect.');
              setControlsVisible(true);
            }, VOD_PLAYER_CONFIG.stallWatchdogMs);
            const p = v.play();
            if (p && typeof p.catch === 'function') {
              p.catch(() => {
                autoMutedRef.current = true;
                setAutoMutedHint(true);
                v.muted = true;
                setIsMuted(true);
                void v.play().catch(() => {
                  clearStallTimer();
                  setLoading(false);
                  setBuffering(false);
                  setIsPlaying(false);
                  setControlsVisible(true);
                });
              });
            }
            return;
          }
          if (!autoRetriedFreshRef.current && !item.isDirectStream && streamInfo) {
            autoRetriedFreshRef.current = true;
            setForceFreshNext(true);
            setAttemptSeq((n) => n + 1);
            return;
          }
          clearStallTimer();
          setLoading(false);
          setBuffering(false);
          const msg =
            mediaCode === 4
              ? activeEngine === 'web'
                ? 'This video format (such as MKV/HEVC) is not supported by the Web player. Try switching to LG Hardware decoder.'
                : 'This video format is not supported by the decoder.'
              : mediaCode === 3
                ? 'A decoding error occurred while playing this video.'
                : mediaCode === 2
                  ? 'Network error while fetching the video stream. Press Retry to reconnect.'
                  : 'The stream could not be decoded or the portal rejected the request.';
          setError(msg);
          setControlsVisible(true);
        }}
      />

      {/* Minimal Center Loading / Buffering Dots (never shown alongside Play/Pause cluster) */}
      {(loading || buffering) && !error && (
        <div className="pointer-events-none fixed bottom-0 left-0 right-0 top-0 z-10 flex items-center justify-center">
          <ZenInlineDots className="text-[#D4AF37]" />
        </div>
      )}

      {/* One-tap unmute chip when mobile browser policy forces muted start */}
      {autoMutedHint && isMuted && !error && (
        <div className="pointer-events-none fixed left-0 right-0 top-[4.75rem] z-30 flex justify-center">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              if (videoRef.current) {
                videoRef.current.muted = false;
              }
              setIsMuted(false);
              autoMutedRef.current = false;
              setAutoMutedHint(false);
              scheduleHideControls();
            }}
            className="zen-vod-pill pointer-events-auto flex h-[2.25rem] items-center px-[0.875rem] text-[0.78125rem] font-semibold text-[#FFE27A]"
          >
            <VolumeX className="mr-[0.45rem] h-[0.9375rem] w-[0.9375rem] text-[#E05353]" />
            <span>Tap for sound</span>
          </button>
        </div>
      )}

      {/* Non-blocking Error Overlay (1:1 Android strings.xml) */}
      {error && (
        <div className="fixed bottom-0 left-0 right-0 top-0 z-30 flex items-center justify-center bg-[#0D0C0A] bg-opacity-90 px-[2rem]">
          <div className="zen-dialog-shell w-full max-w-[34rem] p-[1.75rem] text-center">
            <p className="font-display text-[1.125rem] font-bold text-[#F4F1EA]">
              Couldn&apos;t play this video
            </p>
            <p className="mt-[0.5rem] text-[0.875rem] leading-relaxed text-[#9E9B93]">{error}</p>
            <div className="mt-[1.25rem] flex flex-wrap items-center justify-center">
              <button
                type="button"
                data-focusable="true"
                data-player-retry="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRetry();
                }}
                className="zen-btn-primary m-[0.375rem] flex h-[2.75rem] items-center px-[1.25rem] text-[0.875rem] font-bold"
              >
                <ZenRefreshIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem]" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEngineSwap();
                }}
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
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="zen-btn-secondary m-[0.375rem] h-[2.75rem] px-[1.25rem] text-[0.875rem] font-semibold text-[#9E9B93]"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal Top Bar: Back + Title + Reload */}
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
              const v = videoRef.current;
              if (v) persistProgress(v.currentTime, v.duration, true);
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
            handleRetry();
          }}
          aria-label="Reload video"
          className="zen-vod-icon-btn ml-[0.5rem] flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center text-[#F4F1EA]"
        >
          <ZenRefreshIcon className="h-[1.125rem] w-[1.125rem]" />
        </button>
      </div>

      {/* Center Transport Cluster (-10s | Play/Pause | +10s) — never overlaps loading dots */}
      <div
        className={`pointer-events-none fixed bottom-0 left-0 right-0 top-0 z-10 flex items-center justify-center transition-opacity duration-150 ${
          controlsVisible && !error && !trackDialog && !loading && !buffering ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={(e) => {
            e.stopPropagation();
            seekBy(-VOD_PLAYER_CONFIG.seekStepSec);
          }}
          aria-label="Rewind 10 seconds"
          className={`zen-vod-icon-btn flex h-[3.5rem] w-[3.5rem] items-center justify-center text-[#F4F1EA] sm:h-[3.75rem] sm:w-[3.75rem] ${
            controlsVisible && !error && !trackDialog && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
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
            controlsVisible && !error && !trackDialog && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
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
            seekBy(VOD_PLAYER_CONFIG.seekStepSec);
          }}
          aria-label="Forward 10 seconds"
          className={`zen-vod-icon-btn flex h-[3.5rem] w-[3.5rem] items-center justify-center text-[#F4F1EA] sm:h-[3.75rem] sm:w-[3.75rem] ${
            controlsVisible && !error && !trackDialog && !loading && !buffering ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <ZenFfwd10Icon className="h-[1.625rem] w-[1.625rem] sm:h-[1.75rem] sm:w-[1.75rem]" />
        </button>
      </div>

      {/* Bottom Scrubber & Minimal Icon Actions */}
      <div
        className={`fixed bottom-0 left-0 right-0 z-20 px-[1rem] pb-[1.25rem] pt-[2.75rem] transition-opacity duration-150 sm:px-[2.5rem] sm:pb-[1.75rem] sm:pt-[3.25rem] ${
          controlsVisible && !error ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        style={{
          background: 'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.52) 60%, rgba(0,0,0,0) 100%)',
        }}
      >
        <div className="flex items-center">
          <span className="mr-[0.625rem] w-[3.25rem] shrink-0 text-right font-mono text-[0.78125rem] tabular-nums text-[#F4F1EA] sm:mr-[1rem] sm:w-[4.25rem] sm:text-[0.8125rem]">
            {formatVodTime(currentTime)}
          </span>

          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek timeline"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(currentTime)}
            data-focusable="true"
            data-vod-scrubber="true"
            data-focus-scale="none"
            onClick={handleScrubberClick}
            className="zen-vod-scrubber relative flex h-[2rem] flex-1 cursor-pointer items-center"
          >
            <div className="zen-vod-scrubber-track relative h-[0.375rem] w-full overflow-hidden rounded-full bg-[#3A352D]">
              <div
                className="absolute bottom-0 left-0 top-0 bg-[#7A6B45]"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute bottom-0 left-0 top-0 bg-[#D4AF37]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span
              aria-hidden="true"
              className="zen-vod-scrubber-thumb pointer-events-none absolute top-1/2 h-[0.9375rem] w-[0.9375rem] rounded-full bg-[#FFE27A]"
              style={{
                left: `${progressPct}%`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          </div>

          <span className="ml-[0.625rem] w-[3.25rem] shrink-0 font-mono text-[0.78125rem] tabular-nums text-[#9E9B93] sm:ml-[1rem] sm:w-[4.25rem] sm:text-[0.8125rem]">
            {formatVodTime(duration)}
          </span>
        </div>

        <div className="mt-[0.75rem] flex items-center justify-end">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            aria-label="Audio"
            onClick={(e) => {
              e.stopPropagation();
              refreshTracks(streamInfo);
              setTrackDialog('audio');
            }}
            className={`zen-vod-icon-btn flex h-[2.625rem] w-[2.625rem] items-center justify-center text-[#F4F1EA] ${
              audioTracks.length > 0 ? 'zen-vod-pill-selected' : ''
            }`}
          >
            <ZenAudioTrackIcon className="h-[1.0625rem] w-[1.0625rem] text-[#D4AF37]" />
          </button>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            aria-label="Subtitles"
            onClick={(e) => {
              e.stopPropagation();
              refreshTracks(streamInfo);
              setTrackDialog('subtitles');
            }}
            className={`zen-vod-icon-btn ml-[0.625rem] flex h-[2.625rem] w-[2.625rem] items-center justify-center text-[#F4F1EA] ${
              selectedSubtitleId !== 'off' ? 'zen-vod-pill-selected' : ''
            }`}
          >
            <ZenSubtitlesIcon className="h-[1.0625rem] w-[1.0625rem] text-[#D4AF37]" />
          </button>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={(e) => {
              e.stopPropagation();
              toggleMute();
            }}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            className="zen-vod-icon-btn ml-[0.625rem] flex h-[2.625rem] w-[2.625rem] shrink-0 items-center justify-center text-[#F4F1EA]"
          >
            {isMuted ? (
              <VolumeX className="h-[1.0625rem] w-[1.0625rem] text-[#E05353]" />
            ) : (
              <Volume2 className="h-[1.0625rem] w-[1.0625rem]" />
            )}
          </button>
        </div>
      </div>

      {/* Audio / Subtitles Track Picker Dialog */}
      {trackDialog && (
        <div
          data-focus-scope="modal"
          className="fixed bottom-0 left-0 right-0 top-0 z-40 flex items-center justify-center px-[1.5rem]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.7)' }}
          onClick={(e) => {
            e.stopPropagation();
            setTrackDialog(null);
            scheduleHideControls();
          }}
        >
          <div
            className="zen-dialog-shell w-full max-w-[26rem] p-[1.25rem]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-[0.875rem] flex items-center justify-between">
              <h2 className="font-display text-[1rem] font-bold text-[#F4F1EA]">
                {trackDialog === 'audio' ? 'Audio' : 'Subtitles'}
              </h2>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={() => {
                  setTrackDialog(null);
                  scheduleHideControls();
                }}
                aria-label="Close"
                className="zen-btn-secondary flex h-[2.125rem] w-[2.125rem] items-center justify-center text-[#9E9B93]"
              >
                <ZenCloseIcon className="h-[1rem] w-[1rem]" />
              </button>
            </div>

            {trackDialog === 'audio' ? (
              audioTracks.length === 0 ? (
                <p className="py-[0.75rem] text-[0.84375rem] text-[#9E9B93]">
                  Default audio track (no alternate tracks reported).
                </p>
              ) : (
                <div className="flex flex-col">
                  {audioTracks.map((opt) => {
                    const active = opt.id === selectedAudioId;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-focusable="true"
                        data-vod-track-option="true"
                        data-vod-track-active={active ? 'true' : undefined}
                        data-focus-scale="subtle"
                        onClick={() => handleSelectAudio(opt)}
                        className="zen-dialog-row mb-[0.5rem] flex h-[2.75rem] items-center justify-between px-[0.875rem] text-left text-[0.875rem] font-semibold text-[#F4F1EA]"
                      >
                        <span className="truncate">{opt.label}</span>
                        {active && <Check className="ml-[0.5rem] h-[1rem] w-[1rem] shrink-0 text-[#D4AF37]" />}
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="flex flex-col">
                {subtitleTracks.map((opt) => {
                  const active = opt.id === selectedSubtitleId;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-focusable="true"
                      data-vod-track-option="true"
                      data-vod-track-active={active ? 'true' : undefined}
                      data-focus-scale="subtle"
                      onClick={() => handleSelectSubtitle(opt)}
                      className="zen-dialog-row mb-[0.5rem] flex h-[2.75rem] items-center justify-between px-[0.875rem] text-left text-[0.875rem] font-semibold text-[#F4F1EA]"
                    >
                      <span className="truncate">{opt.label}</span>
                      {active && <Check className="ml-[0.5rem] h-[1rem] w-[1rem] shrink-0 text-[#D4AF37]" />}
                    </button>
                  );
                })}
                {subtitleTracks.length <= 1 && (
                  <p className="mt-[0.25rem] text-[0.78125rem] text-[#9E9B93]">
                    No subtitle tracks available for this video.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
