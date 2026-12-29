import type Hls from 'hls.js';

export interface HlsLevelStatsLike {
  width?: number;
  height?: number;
  frameRate?: number;
  bitrate?: number;
  iframes?: boolean;
}

/**
 * Shared HLS.js configuration flags that prevent automatic quality caps on
 * 4K / 1080p50 LG webOS TVs (whose browser UI viewport is 1920x1080) and
 * avoid starting at the lowest 500 kbps variant.
 */
export const HIGH_QUALITY_HLS_OPTIONS = {
  capLevelToPlayerSize: false,
  abrEwmaDefaultEstimate: 50_000_000,
  abrBandWidthFactor: 0.95,
  abrBandWidthUpFactor: 0.7,
} as const;

/**
 * Selects the variant index offering the highest video stats:
 * 1) Highest pixel area (width * height, or height^2 when width is absent)
 * 2) Highest frame rate (e.g. 50/60 fps over 25/30 fps at the same resolution)
 * 3) Highest bitrate
 */
export function selectHighestHlsLevel(levels: ReadonlyArray<HlsLevelStatsLike> | null | undefined): number {
  if (!levels || levels.length === 0) return -1;
  let bestIdx = -1;
  let bestArea = -1;
  let bestHeight = -1;
  let bestFps = -1;
  let bestBitrate = -1;

  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i];
    if (!lvl || lvl.iframes) continue;
    const w = typeof lvl.width === 'number' && lvl.width > 0 ? lvl.width : 0;
    const h = typeof lvl.height === 'number' && lvl.height > 0 ? lvl.height : 0;
    const area = w > 0 && h > 0 ? w * h : h > 0 ? h * h : 0;
    const fps = typeof lvl.frameRate === 'number' && Number.isFinite(lvl.frameRate) ? lvl.frameRate : 0;
    const bitrate = typeof lvl.bitrate === 'number' && Number.isFinite(lvl.bitrate) ? lvl.bitrate : 0;

    if (
      bestIdx === -1 ||
      area > bestArea ||
      (area === bestArea && h > bestHeight) ||
      (area === bestArea && h === bestHeight && fps > bestFps) ||
      (area === bestArea && h === bestHeight && fps === bestFps && bitrate > bestBitrate)
    ) {
      bestIdx = i;
      bestArea = area;
      bestHeight = h;
      bestFps = fps;
      bestBitrate = bitrate;
    }
  }

  return bestIdx;
}

/**
 * Locks a freshly parsed HLS.js instance onto the highest quality level
 * offered by the upstream manifest when multiple variants exist.
 */
export function applyHighestHlsQuality(hls: Hls | null | undefined): number {
  if (!hls || !Array.isArray(hls.levels) || hls.levels.length <= 1) return -1;
  const highestIdx = selectHighestHlsLevel(hls.levels);
  if (highestIdx >= 0) {
    hls.startLevel = highestIdx;
    hls.nextLevel = highestIdx;
    hls.currentLevel = highestIdx;
  }
  return highestIdx;
}
