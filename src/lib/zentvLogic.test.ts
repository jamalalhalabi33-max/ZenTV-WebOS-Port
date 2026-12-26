import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LONG_PRESS_TIMEOUT_MS,
  resolveKeyRelease,
  shouldFireLongPress,
} from '../hooks/useLongPress';
import {
  isOkEvent,
  LONG_PRESS_TAIL_GUARD_MS,
  shouldSuppressOkAction,
} from './dpad';
import {
  isCacheableUpstreamUrl,
  makeFavoriteCategoryCacheKey,
  makePortalCategoryCacheKey,
  makeStreamCacheKey,
} from './persistentCache';
import { resolveFavoriteArtworkUrl } from './favoritesCache';
import {
  applyFreshTokenParamsToUrl,
  buildVodSyntheticCmdCandidates,
  computeRangeResumeAction,
  createGenerationCoalescer,
  extractVodExtension,
  inferVodMediaPath,
  isGenericVodContentType,
  isPlayPhpUrl,
  isPrematureVodEof,
  isRecoverableVodStatus,
  isSmallBoundedRange,
  isValidResolvedVodUrl,
  RECOVERABLE_VOD_STATUS_CODES,
  sniffVodMimeFromBytes,
} from '../../server/vodHelpers';
import {
  DEFAULT_FAVORITE_COLOR,
  FAVORITE_COLOR_PRESETS,
  contrastRatio,
  makeCustomColorKey,
  normalizeCustomHex,
  resolveFavoriteColorPreset,
} from './favoritePalette';
import { parseM3uPlaylist } from './m3uParser';
import { filterOut4kAnd8k, is4kOr8kChannel } from './channelFilter';
import { filterAndRank } from './searchMatcher';
import {
  calcFocusPillDurationMs,
  calcSlidingPillDurationMs,
  easeOutInterpolator,
  SPRING_APPLE_PILL,
  SPRING_SNAPPY,
} from './zenMotion';
import {
  collectMatchLogoUrls,
  getLatestDaily2pmCutoffMs,
  getNextDaily2pmCutoffMs,
  getNextMatchRefreshDelayMs,
  shouldClearMatchesFor2pmCutoff,
} from './matchesSchedule';
import {
  clearFailedImageCache,
  isImageRecentlyFailed,
  markImageFailed,
  optimizePosterUrl,
} from './posterOptimizer';
import {
  clampVodSeekTime,
  formatVodTime,
  VOD_PLAYER_CONFIG,
} from './vodConfig';

describe('favoritePalette (1:1 ZenTV FavoriteCategoryPalette)', () => {
  it('exposes exactly 16 named presets plus default', () => {
    assert.equal(FAVORITE_COLOR_PRESETS.length, 16);
    assert.equal(DEFAULT_FAVORITE_COLOR.key, null);
  });

  it('resolves warm_sand as dark text with WCAG AA contrast', () => {
    const sand = resolveFavoriteColorPreset('warm_sand');
    assert.equal(sand.isDarkText, true);
    assert.ok(contrastRatio(sand.titleTextColor, sand.cardFillColor) >= 4.5);
  });

  it('normalizes and builds custom hex presets with readable text', () => {
    assert.equal(normalizeCustomHex('#f0a'), '#FF00AA');
    assert.equal(normalizeCustomHex('custom:d4af37'), '#D4AF37');
    assert.equal(normalizeCustomHex('not-a-color'), null);

    const key = makeCustomColorKey('#F5E6C4');
    assert.equal(key, 'custom:#F5E6C4');
    const custom = resolveFavoriteColorPreset(key);
    assert.equal(custom.cardFillColor, '#F5E6C4');
    assert.equal(custom.isDarkText, true);
    assert.ok(contrastRatio(custom.titleTextColor, custom.cardFillColor) >= 4.5);
  });

  it('falls back to default for unknown keys', () => {
    assert.equal(resolveFavoriteColorPreset('unknown_key').key, null);
    assert.equal(resolveFavoriteColorPreset(undefined).key, null);
  });
});

describe('m3uParser', () => {
  it('parses EXTINF metadata, groups, logos, and skips duplicate URLs', () => {
    const sample = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="bein1" tvg-logo="https://cdn.example.com/b1.png" group-title="Sports",beIN Sports 1',
      'https://stream.example.com/bein1/index.m3u8',
      '#EXTINF:-1 group-title="Sports",beIN Sports 1 Duplicate',
      'https://stream.example.com/bein1/index.m3u8',
      '#EXTINF:-1 group-title="News",Al Jazeera HD',
      'http://stream.example.com/aljazeera.ts',
    ].join('\n');

    const parsed = parseM3uPlaylist(sample);
    assert.equal(parsed.entries.length, 2);
    assert.deepEqual(parsed.groups, ['Sports', 'News']);
    assert.equal(parsed.entries[0].name, 'beIN Sports 1');
    assert.equal(parsed.entries[0].logoUrl, 'https://cdn.example.com/b1.png');
    assert.equal(parsed.entries[0].tvgId, 'bein1');
    assert.equal(parsed.entries[1].groupTitle, 'News');
  });
});

describe('channelFilter (Remove 4K & 8K channels)', () => {
  it('detects 4K/8K/UHD/2160p channels without false positives', () => {
    assert.equal(is4kOr8kChannel('beIN SPORTS 1 4K'), true);
    assert.equal(is4kOr8kChannel('SSC 1 UHD'), true);
    assert.equal(is4kOr8kChannel('Nature [8K]'), true);
    assert.equal(is4kOr8kChannel('Cinema 2160p'), true);
    assert.equal(is4kOr8kChannel('beIN SPORTS 1 HD'), false);
    assert.equal(is4kOr8kChannel('MBC 4'), false);
  });

  it('filters out 4K/8K entries and reports removed count', () => {
    const items = [
      { name: 'beIN 1 HD' },
      { name: 'beIN 1 4K' },
      { name: 'Sky Sports UHD' },
      { name: 'Al Jazeera' },
    ];
    const res = filterOut4kAnd8k(items);
    assert.equal(res.kept.length, 2);
    assert.equal(res.removedCount, 2);
  });
});

describe('searchMatcher', () => {
  it('ranks exact/prefix matches above substring matches', () => {
    const pool = [
      { name: 'Movies Action' },
      { name: 'beIN Sports 1' },
      { name: 'AR beIN Sports 2' },
    ];
    const out = filterAndRank(pool, 'bein', (x) => x.name);
    assert.equal(out.length, 2);
    assert.equal(out[0].name, 'beIN Sports 1');
  });
});

describe('dpad isOkEvent (LG webOS remote OK & D-pad center)', () => {
  it('accepts Enter, OK, Select, keyCode/which 13, and DPAD_CENTER 23', () => {
    assert.equal(isOkEvent({ key: 'Enter' }), true);
    assert.equal(isOkEvent({ key: 'OK' }), true);
    assert.equal(isOkEvent({ key: 'Select' }), true);
    assert.equal(isOkEvent({ key: '', keyCode: 13 }), true);
    assert.equal(isOkEvent({ key: '', which: 13 }), true);
    assert.equal(isOkEvent({ key: '', keyCode: 23 }), true);
    assert.equal(isOkEvent({ key: 'ArrowRight', keyCode: 39 }), false);
    assert.equal(isOkEvent({ key: 'Escape', keyCode: 27 }), false);
  });
});

describe('zenMotion (1:1 ZenTV ZenMotion.kt damped springs & TV pill timings)', () => {
  it('starts at 0, ends at 1, and includes subtle damped overshoot for SPRING_APPLE_PILL', () => {
    assert.equal(SPRING_APPLE_PILL.getInterpolation(0), 0);
    assert.equal(SPRING_APPLE_PILL.getInterpolation(1), 1);
    assert.equal(SPRING_SNAPPY.getInterpolation(0), 0);
    assert.equal(SPRING_SNAPPY.getInterpolation(1), 1);
    let maxApple = 0;
    for (let i = 1; i < 100; i++) {
      const v = SPRING_APPLE_PILL.getInterpolation(i / 100);
      if (v > maxApple) maxApple = v;
    }
    assert.ok(maxApple > 1.0 && maxApple <= 1.04);
  });

  it('computes exact MainActivity.kt TV sliding and focus pill durations', () => {
    assert.equal(calcSlidingPillDurationMs(96, 96), 245);
    assert.equal(calcSlidingPillDurationMs(192, 96), 283);
    assert.equal(calcSlidingPillDurationMs(288, 96), 321);
    assert.equal(calcFocusPillDurationMs(96, 96), 255);
    assert.equal(calcFocusPillDurationMs(192, 96), 290);
    assert.equal(calcFocusPillDurationMs(288, 96), 325);
  });

  it('evaluates easeOutInterpolator monotonically from 0 to 1', () => {
    assert.equal(easeOutInterpolator(0), 0);
    assert.equal(easeOutInterpolator(1), 1);
    assert.ok(easeOutInterpolator(0.5) > 0.65 && easeOutInterpolator(0.5) < 0.85);
  });
});

describe('matchesSchedule (2:00 PM daily cleanup & match-time refresh)', () => {
  it('computes local 2:00 PM cutoff before and after 14:00', () => {
    const before2pm = new Date(2026, 5, 10, 13, 30, 0, 0).getTime();
    const expectedPrevDay2pm = new Date(2026, 5, 9, 14, 0, 0, 0).getTime();
    const expectedSameDay2pm = new Date(2026, 5, 10, 14, 0, 0, 0).getTime();
    assert.equal(getLatestDaily2pmCutoffMs(before2pm), expectedPrevDay2pm);
    assert.equal(getNextDaily2pmCutoffMs(before2pm), expectedSameDay2pm);

    const after2pm = new Date(2026, 5, 10, 15, 5, 0, 0).getTime();
    const expectedNextDay2pm = new Date(2026, 5, 11, 14, 0, 0, 0).getTime();
    assert.equal(getLatestDaily2pmCutoffMs(after2pm), expectedSameDay2pm);
    assert.equal(getNextDaily2pmCutoffMs(after2pm), expectedNextDay2pm);
  });

  it('clears cached matches/team logos only when local 2:00 PM has passed since last cleanup', () => {
    const day1Cutoff = new Date(2026, 5, 9, 14, 0, 0, 0).getTime();
    const day2Before2pm = new Date(2026, 5, 10, 13, 59, 0, 0).getTime();
    const day2After2pm = new Date(2026, 5, 10, 14, 1, 0, 0).getTime();
    const day2Evening = new Date(2026, 5, 10, 20, 0, 0, 0).getTime();
    const day2Cutoff = new Date(2026, 5, 10, 14, 0, 0, 0).getTime();

    assert.equal(shouldClearMatchesFor2pmCutoff(null, day2Before2pm), true);
    assert.equal(shouldClearMatchesFor2pmCutoff(day1Cutoff, day2Before2pm), false);
    assert.equal(shouldClearMatchesFor2pmCutoff(day1Cutoff, day2After2pm), true);
    assert.equal(shouldClearMatchesFor2pmCutoff(day2Cutoff, day2Evening), false);
  });

  it('schedules refresh only for the earliest upcoming match kickoff time', () => {
    const now = new Date(2026, 5, 10, 15, 0, 0, 0).getTime();
    const past = now - 60_000;
    const nextMatch = now + 30 * 60_000;
    const laterMatch = now + 120 * 60_000;

    const sample = [
      { id: '1', externalMatchId: '1', homeName: 'A', awayName: 'B', homeLogo: 'https://a/1.png', awayLogo: 'https://a/2.png', rawTimeText: '', startEpochMs: past, localTimeText: '14:59', status: 'live' as const, watchUrl: '' },
      { id: '2', externalMatchId: '2', homeName: 'C', awayName: 'D', homeLogo: 'https://a/1.png', awayLogo: 'https://a/3.png', rawTimeText: '', startEpochMs: laterMatch, localTimeText: '17:00', status: 'not_started' as const, watchUrl: '' },
      { id: '3', externalMatchId: '3', homeName: 'E', awayName: 'F', homeLogo: 'https://a/4.png', awayLogo: '', rawTimeText: '', startEpochMs: nextMatch, localTimeText: '15:30', status: 'not_started' as const, watchUrl: '' },
    ];
    assert.equal(getNextMatchRefreshDelayMs(sample, now), 30 * 60_000 + 2_500);
    assert.deepEqual(collectMatchLogoUrls(sample), [
      'https://a/1.png',
      'https://a/2.png',
      'https://a/3.png',
      'https://a/4.png',
    ]);
  });
});

describe('posterOptimizer (fast poster downscaling & negative cache)', () => {
  it('downscales oversized TMDB and IMDb/Amazon poster URLs while preserving small/unknown URLs', () => {
    assert.equal(
      optimizePosterUrl('https://image.tmdb.org/t/p/original/abc123.jpg', 'poster'),
      'https://image.tmdb.org/t/p/w342/abc123.jpg'
    );
    assert.equal(
      optimizePosterUrl('https://image.tmdb.org/t/p/w780/abc123.jpg', 'logo'),
      'https://image.tmdb.org/t/p/w185/abc123.jpg'
    );
    assert.equal(
      optimizePosterUrl('https://m.media-amazon.com/images/M/MV5B_V1_.jpg', 'poster'),
      'https://m.media-amazon.com/images/M/MV5B_V1_UX342_.jpg'
    );
    assert.equal(
      optimizePosterUrl('https://cdn.example.com/custom-poster.png', 'poster'),
      'https://cdn.example.com/custom-poster.png'
    );
  });

  it('tracks failed URLs for 5 minutes and clears cleanly after expiry', () => {
    clearFailedImageCache();
    const t0 = 1_000_000;
    const url = 'https://cdn.example.com/missing.jpg';
    assert.equal(isImageRecentlyFailed(url, t0), false);
    markImageFailed(url, t0);
    assert.equal(isImageRecentlyFailed(url, t0 + 60_000), true);
    assert.equal(isImageRecentlyFailed(url, t0 + 6 * 60_000), false);
  });
});

describe('vodConfig (isolated VOD player settings & helpers)', () => {
  it('uses non-low-latency buffering config separate from Live TV', () => {
    assert.equal(VOD_PLAYER_CONFIG.hlsConfig.lowLatencyMode, false);
    assert.ok(VOD_PLAYER_CONFIG.hlsConfig.maxBufferLength >= 45);
    assert.equal(VOD_PLAYER_CONFIG.seekStepSec, 10);
    assert.equal(VOD_PLAYER_CONFIG.seekAccelStepSec, 30);
  });

  it('formats VOD timestamps and clamps seeks safely within duration', () => {
    assert.equal(formatVodTime(0), '00:00');
    assert.equal(formatVodTime(125), '02:05');
    assert.equal(formatVodTime(3723), '1:02:03');
    assert.equal(formatVodTime(-5), '00:00');
    assert.equal(clampVodSeekTime(-10, 600), 0);
    assert.equal(clampVodSeekTime(700, 600), 599);
    assert.equal(clampVodSeekTime(120, 600), 120);
  });
});

describe('useLongPress (700ms TV-remote timeout, one-hold-one-action & anti-spam guard)', () => {
  it('uses a comfortable 700ms hold threshold so firm OK taps never misfire', () => {
    assert.equal(LONG_PRESS_TIMEOUT_MS, 700);
  });

  it('suppresses key repeats, active long-press holds, and post-release tail events', () => {
    assert.equal(LONG_PRESS_TAIL_GUARD_MS, 400);
    // Repeat keydown while holding OK -> always suppressed
    assert.equal(
      shouldSuppressOkAction({
        repeat: true,
        holdActive: false,
        now: 10_000,
        lastLongPressAt: 0,
        lastReleasedAt: 0,
      }),
      true
    );
    // Hold still down even 60s later -> always suppressed
    assert.equal(
      shouldSuppressOkAction({
        repeat: false,
        holdActive: true,
        now: 61_000,
        lastLongPressAt: 1_000,
        lastReleasedAt: 0,
      }),
      true
    );
    // Immediately after release (inside 400ms tail guard) -> suppressed
    assert.equal(
      shouldSuppressOkAction({
        repeat: false,
        holdActive: false,
        now: 1_250,
        lastLongPressAt: 1_000,
        lastReleasedAt: 1_100,
      }),
      true
    );
    // Fresh deliberate tap after release & cooldown -> allowed
    assert.equal(
      shouldSuppressOkAction({
        repeat: false,
        holdActive: false,
        now: 1_700,
        lastLongPressAt: 1_000,
        lastReleasedAt: 1_100,
      }),
      false
    );
  });

  it('never fires more than once while held even after an hour, and blocks rapid duplicate triggers', () => {
    assert.equal(
      shouldFireLongPress({ hasCallback: true, firedForHold: false, lastFiredAt: 0, now: 1_000 }),
      true
    );
    // Still holding 1 hour later -> must NOT fire again
    assert.equal(
      shouldFireLongPress({
        hasCallback: true,
        firedForHold: true,
        lastFiredAt: 1_000,
        now: 1_000 + 3_600_000,
      }),
      false
    );
    // Duplicate contextmenu/event right after timer fired -> must NOT fire again
    assert.equal(
      shouldFireLongPress({ hasCallback: true, firedForHold: false, lastFiredAt: 1_000, now: 1_200 }),
      false
    );
    // After release & cooldown -> next fresh press can fire once
    assert.equal(
      shouldFireLongPress({ hasCallback: true, firedForHold: false, lastFiredAt: 1_000, now: 2_000 }),
      true
    );
    // Missing callback -> never fires
    assert.equal(
      shouldFireLongPress({ hasCallback: false, firedForHold: false, lastFiredAt: 0, now: 2_000 }),
      false
    );
  });

  it('resolves key release atomically so short tap activates once and long press never activates', () => {
    assert.deepEqual(
      resolveKeyRelease({ hadKeyDown: true, firedLong: false, pointerHeld: false }),
      { shouldActivate: true, nextFiredForHold: false }
    );
    assert.deepEqual(
      resolveKeyRelease({ hadKeyDown: true, firedLong: true, pointerHeld: false }),
      { shouldActivate: false, nextFiredForHold: false }
    );
    assert.deepEqual(
      resolveKeyRelease({ hadKeyDown: true, firedLong: true, pointerHeld: true }),
      { shouldActivate: false, nextFiredForHold: true }
    );
  });
});

describe('vodHelpers (play/movie.php redirect & extensionless CDN MIME detection)', () => {
  const samplePlayPhp =
    'http://main.light-ott.net:80/play/movie.php?mac=00:1A:79:A0:E1:74&stream=2555715.mkv&play_token=MGknyoTEA8&type=movie';
  const sampleRedirected =
    'http://50.7.220.82/live/play/TTNsWFUydFJia1JoWjFoWFpEaFRkakJQYjI5TVJXUmxjamxoY1ZKWGFGSkpiMUJ0Y25Ga1ZXOVNNRDA9/2555715';

  it('distinguishes play/movie.php endpoints from post-redirect CDN URLs', () => {
    assert.equal(isPlayPhpUrl(samplePlayPhp), true);
    assert.equal(isPlayPhpUrl(sampleRedirected), false);
  });

  it('extracts .mkv from stream= query param even when redirected URL has no extension', () => {
    assert.equal(extractVodExtension(sampleRedirected, undefined, samplePlayPhp), 'mkv');
    assert.equal(inferVodMediaPath('abc123', 'file', samplePlayPhp), '/api/vod/stream/abc123/media.mkv');
    assert.equal(inferVodMediaPath('abc123', 'hls', samplePlayPhp), '/api/vod/stream/abc123/index.m3u8');
  });

  it('sniffs real container MIME types from first bytes when CDN sends generic Content-Type', () => {
    assert.equal(isGenericVodContentType('application/octet-stream'), true);
    assert.equal(isGenericVodContentType(''), true);
    assert.equal(isGenericVodContentType('video/mp4'), false);

    // MKV EBML
    const mkv = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00, 0x6d, 0x61, 0x74, 0x72, 0x6f, 0x73, 0x6b, 0x61]);
    assert.equal(sniffVodMimeFromBytes(mkv, 'video/mp4'), 'video/x-matroska');
    // WebM EBML
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
    assert.equal(sniffVodMimeFromBytes(webm, 'video/mp4'), 'video/webm');
    // MP4 ftyp
    const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    assert.equal(sniffVodMimeFromBytes(mp4, 'application/octet-stream'), 'video/mp4');
    // AVI RIFF
    const avi = Buffer.from('RIFF\x00\x00\x00\x00AVI ', 'latin1');
    assert.equal(sniffVodMimeFromBytes(avi, 'video/mp4'), 'video/x-msvideo');
    // HLS
    assert.equal(sniffVodMimeFromBytes(Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n'), 'video/mp4'), 'application/vnd.apple.mpegurl');
    // MPEG-TS
    const ts = Buffer.alloc(192);
    ts[0] = 0x47;
    ts[188] = 0x47;
    assert.equal(sniffVodMimeFromBytes(ts, 'video/mp4'), 'video/mp2t');
  });

  it('rejects localhost placeholders and empty play_token/stream URLs in isValidResolvedVodUrl', () => {
    assert.equal(isValidResolvedVodUrl(samplePlayPhp), true);
    assert.equal(isValidResolvedVodUrl(sampleRedirected), true);
    assert.equal(isValidResolvedVodUrl('http://localhost/movie/123'), false);
    assert.equal(isValidResolvedVodUrl('http://127.0.0.1:8080/live/1.mkv'), false);
    assert.equal(
      isValidResolvedVodUrl('http://portal.example.com/play/movie.php?mac=00:1A:79:00:00:01&stream=&play_token=ABC'),
      false
    );
    assert.equal(
      isValidResolvedVodUrl('http://portal.example.com/play/movie.php?mac=00:1A:79:00:00:01&stream=123.mkv&play_token='),
      false
    );
  });

  it('builds synthetic Stalker /media/file_<id>.mpg and XUI base64 JSON candidates', () => {
    const cands = buildVodSyntheticCmdCandidates({
      mediaType: 'vod',
      idCandidates: ['2555715', 'row_skip', '100_ep_1'],
      containerExtension: 'mkv',
    });
    assert.ok(cands.includes('/media/file_2555715.mpg'));
    assert.ok(cands.includes('/media/2555715.mpg'));
    assert.ok(cands.includes('ffrt http://localhost/movie/2555715'));
    const b64Entry = cands.find((c) => c !== '/media/file_2555715.mpg' && !c.startsWith('/') && !c.startsWith('ffrt '));
    assert.ok(b64Entry);
    const parsed = JSON.parse(Buffer.from(b64Entry, 'base64').toString('utf8'));
    assert.equal(parsed.stream_id, 2555715);
    assert.equal(parsed.type, 'movie');
    assert.deepEqual(parsed.target_container, ['mkv']);
  });

  it('distinguishes small bounded Range probes (<= 2 MB) from open-ended streams', () => {
    assert.equal(isSmallBoundedRange('bytes=0-65535'), true);
    assert.equal(isSmallBoundedRange('bytes=1680000-1701000'), true);
    assert.equal(isSmallBoundedRange('bytes=0-'), false);
    assert.equal(isSmallBoundedRange('bytes=32768-'), false);
    assert.equal(isSmallBoundedRange(undefined), false);
  });
});

describe('VOD silent token recovery helpers', () => {
  it('recognizes all 8 recoverable HTTP token/drop status codes only', () => {
    assert.deepEqual(Array.from(RECOVERABLE_VOD_STATUS_CODES), [401, 403, 404, 410, 456, 458, 461, 462]);
    for (const code of [401, 403, 404, 410, 456, 458, 461, 462]) {
      assert.equal(isRecoverableVodStatus(code), true);
    }
    assert.equal(isRecoverableVodStatus(200), false);
    assert.equal(isRecoverableVodStatus(500), false);
  });

  it('coalesces concurrent dead-generation refreshes, skips stale refreshes, and leaves gen unchanged on failure', async () => {
    const coalescer = createGenerationCoalescer();
    assert.equal(coalescer.getGeneration(), 0);
    let calls = 0;
    const slowRefresh = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return true;
    };
    const [r1, r2] = await Promise.all([
      coalescer.runForDeadGeneration(0, slowRefresh),
      coalescer.runForDeadGeneration(0, slowRefresh),
    ]);
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(calls, 1);
    assert.equal(coalescer.getGeneration(), 1);

    // Stale caller observing gen 0 immediately reuses gen 1 token without refreshing
    const stale = await coalescer.runForDeadGeneration(0, slowRefresh);
    assert.equal(stale, true);
    assert.equal(calls, 1);
    assert.equal(coalescer.getGeneration(), 1);

    // Failed refresh does not bump generation
    const failRes = await coalescer.runForDeadGeneration(1, async () => false);
    assert.equal(failRes, false);
    assert.equal(coalescer.getGeneration(), 1);
  });

  it('validates Range resume headers and computes exact skipBytes for overlapping prefixes', () => {
    assert.deepEqual(computeRangeResumeAction({ nextOffset: 0, upstreamStatus: 200, contentRange: undefined }), { valid: true, skipBytes: 0 });
    assert.deepEqual(computeRangeResumeAction({ nextOffset: 1000, upstreamStatus: 200, contentRange: undefined }), { valid: false, skipBytes: 0 });
    assert.deepEqual(
      computeRangeResumeAction({ nextOffset: 1000, upstreamStatus: 206, contentRange: 'bytes 1000-1999/5000' }),
      { valid: true, skipBytes: 0 }
    );
    assert.deepEqual(
      computeRangeResumeAction({ nextOffset: 1000, upstreamStatus: 206, contentRange: 'bytes 900-1999/5000' }),
      { valid: true, skipBytes: 100 }
    );
    assert.deepEqual(
      computeRangeResumeAction({ nextOffset: 1000, upstreamStatus: 206, contentRange: 'bytes 1200-1999/5000' }),
      { valid: false, skipBytes: 0 }
    );
  });

  it('detects premature EOF even on chunked responses when knownFileTotal exceeds streamed position', () => {
    assert.equal(
      isPrematureVodEof({ streamedBytes: 500, startOffset: 0, expectedTotalBytes: -1, knownFileTotal: 2000, streamErrored: false }),
      true
    );
    assert.equal(
      isPrematureVodEof({ streamedBytes: 500, startOffset: 1500, expectedTotalBytes: -1, knownFileTotal: 2000, streamErrored: false }),
      false
    );
    assert.equal(
      isPrematureVodEof({ streamedBytes: 400, startOffset: 0, expectedTotalBytes: 1000, knownFileTotal: 1000, streamErrored: false }),
      true
    );
    assert.equal(
      isPrematureVodEof({ streamedBytes: 1000, startOffset: 0, expectedTotalBytes: 1000, knownFileTotal: 1000, streamErrored: true }),
      false
    );
    assert.equal(
      isPrematureVodEof({ streamedBytes: 200, startOffset: 0, expectedTotalBytes: -1, knownFileTotal: -1, streamErrored: true }),
      true
    );
  });

  it('updates token query parameters only on matching hosts for HLS movie segments', () => {
    const oldSeg = 'http://cdn.example.com/hls/seg_1.ts?play_token=OLD&exp=111&keep=1';
    const fresh = 'http://cdn.example.com/hls/index.m3u8?play_token=NEW&exp=222';
    const updated = applyFreshTokenParamsToUrl(oldSeg, fresh);
    assert.ok(updated.includes('play_token=NEW'));
    assert.ok(updated.includes('exp=222'));
    assert.ok(updated.includes('keep=1'));

    const otherHost = 'http://other.net/hls/seg_1.ts?play_token=OLD';
    assert.equal(applyFreshTokenParamsToUrl(otherHost, fresh), otherHost);
  });
});

describe('favoritesCache (canonical cache keys & artwork URL parity)', () => {
  it('generates consistent portal and favorite category cache keys', () => {
    assert.equal(makePortalCategoryCacheKey('p1', 'itv', 'cat7'), 'portal:p1:itv:cat7');
    assert.equal(makeFavoriteCategoryCacheKey('p1_itv_cat7'), 'favcat:p1_itv_cat7');
  });

  it('resolves favorite artwork URLs identically for rendering and prefetching', () => {
    const portal = {
      id: 'p1',
      name: 'Demo',
      portalUrl: 'http://example.com/c/',
      endpointUrl: 'http://example.com/portal.php',
      macAddress: '00:1A:79:11:22:33',
      serialNumber: '',
      deviceId: '',
      lastToken: null,
      createdAt: 1,
    };
    const inlineSvg = 'data:image/svg+xml,%3Csvg/%3E';
    assert.equal(resolveFavoriteArtworkUrl(inlineSvg, portal, false, 'itv'), inlineSvg);
    assert.equal(resolveFavoriteArtworkUrl('./brand/logo.png', portal, false, 'itv'), './brand/logo.png');
    assert.equal(resolveFavoriteArtworkUrl(null, portal, false, 'itv'), null);

    const stalkerLogo = resolveFavoriteArtworkUrl('http://cdn.example.com/ch1.png', portal, false, 'itv');
    assert.ok(stalkerLogo && stalkerLogo.includes('00%3A1A%3A79%3A11%3A22%3A33'));

    const m3uLogo = resolveFavoriteArtworkUrl('http://cdn.example.com/ch2.png', portal, true, 'itv');
    assert.ok(m3uLogo && m3uLogo.includes('00%3A1A%3A79%3A00%3A00%3A00'));

    const vodPoster = resolveFavoriteArtworkUrl('http://cdn.example.com/m1.jpg', portal, false, 'vod');
    assert.ok(vodPoster && vodPoster.includes('kind=poster'));
  });

  it('generates canonical stream cache keys and accepts only external http(s) upstream URLs', () => {
    assert.equal(makeStreamCacheKey('p1', 'itv', 'ch42'), 'p1|itv|ch42|0');
    assert.equal(makeStreamCacheKey('p1', 'vod', 'm99', 2), 'p1|vod|m99|2');

    assert.equal(isCacheableUpstreamUrl('http://cdn.example.com/live/42.m3u8'), true);
    assert.equal(isCacheableUpstreamUrl('https://stream.example.org/movie/99.mkv?play_token=abc'), true);
    assert.equal(isCacheableUpstreamUrl('http://localhost:3000/api/stalker/stream/abc/index.m3u8'), false);
    assert.equal(isCacheableUpstreamUrl('http://127.0.0.1:8080/api/vod/stream/abc/media.mkv'), false);
    assert.equal(isCacheableUpstreamUrl('http://0.0.0.0/stream.ts'), false);
    assert.equal(isCacheableUpstreamUrl('/api/stalker/stream/abc/index.m3u8'), false);
    assert.equal(isCacheableUpstreamUrl(''), false);
    assert.equal(isCacheableUpstreamUrl(null), false);
    assert.equal(isCacheableUpstreamUrl(undefined), false);
  });
});



