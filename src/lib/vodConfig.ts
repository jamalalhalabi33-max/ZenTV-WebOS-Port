/**
 * Dedicated VOD (Movies) player configuration — strictly separated from Live TV.
 * Values mirror ZenTV Android `VodExoPlayerEngine.kt` & `VodPlayerUiController.kt`.
 */

export const VOD_PLAYER_CONFIG = {
  /** Controls auto-hide delay after user inactivity (ms) */
  controlsHideMs: 4200,
  /** Standard skip step for -10s / +10s transport buttons and remote REW/FFWD (sec) */
  seekStepSec: 10,
  /** Larger skip step when user holds Left/Right repeatedly on scrubber bar (sec) */
  seekAccelStepSec: 30,
  /** Minimum watched seconds before auto-resuming saved position */
  resumeMinPosSec: 10,
  /** Minimum duration before tracking/saving watch progress */
  resumeMinDurationSec: 30,
  /** Watch progress save interval while playing (sec) */
  progressSaveIntervalSec: 8,
  /** Consider title finished when past this ratio of duration */
  completedRatioThreshold: 0.96,
  /** Stall watchdog timeout before attempting soft recovery / token refresh (ms) */
  stallWatchdogMs: 18_000,
  /** Dedicated VOD hls.js settings (NOT low-latency; prioritizes smooth long-form buffering) */
  hlsConfig: {
    lowLatencyMode: false,
    backBufferLength: 30,
    maxBufferLength: 60,
    maxMaxBufferLength: 90,
    manifestLoadingMaxRetry: 5,
    levelLoadingMaxRetry: 5,
    fragLoadingMaxRetry: 6,
    startLevel: -1,
  },
} as const;

export function formatVodTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function clampVodSeekTime(targetSec: number, durationSec: number): number {
  const safeTarget = Number.isFinite(targetSec) ? targetSec : 0;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return Math.max(0, safeTarget);
  }
  return Math.max(0, Math.min(Math.max(0, durationSec - 1), safeTarget));
}
