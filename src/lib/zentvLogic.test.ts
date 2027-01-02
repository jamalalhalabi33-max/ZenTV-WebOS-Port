import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseTsStreamCodecs } from './tsCodecSniff';
import { selectHighestHlsLevel } from './hlsQuality';
import {
  applyEspnStatusesToMatches,
  formatMatchLocalTime,
  getNextMatchRefreshDelayMs as getNextMatchLifecycleDelayMs,
  hasMatchInEndgameWindow,
  isMatchEndedOrExpired,
  isMatchLiveNow,
} from './matchesSchedule';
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
import {
  createHttpsToHttpCache,
  decodeCustomStreamUrl,
  encodeCustomStreamUrl,
  extractAjaxLoaderFromJs,
  extractExpirationFromJson,
  formatExpirationDate,
  formatPortalOptionsSubtitle,
  isDeviceProfileRejectedBody,
  isEligibleForHttpsFallback,
  isHostUnreachableError,
  isPlayableStreamUrl,
  isPlayPhpEndpoint,
  parseRetryAfterMs,
  rewriteHttpsToHttp,
  shouldFallbackHttpsToHttp,
} from './stalkerCompat';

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
    assert.equal(getNextMatchRefreshDelayMs(sample, now), 30 * 60_000 - 90_000 + 500);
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

describe('stalkerCompat (1:1 Android ZenTV sync helpers)', () => {
  it('identifies /play/*.php endpoints accurately', () => {
    const liveTs =
      'http://portal.example.com:8080/play/live.php?mac=00:1A:79:11:22:33&stream=12345&extension=ts&play_token=SECRET';
    assert.equal(isPlayPhpEndpoint(liveTs), true);
    assert.equal(isPlayPhpEndpoint('http://portal.example.com/play/movie.php?mac=00:1A:79:11:22:33&stream=777.mkv'), true);
    assert.equal(isPlayPhpEndpoint('http://cdn.example.com/live/123.m3u8?token=KEEP_ME'), false);
  });

  it('formats expiration dates across unix, ISO, month names, and DMY/MDY while rejecting invalid sentinels', () => {
    assert.equal(formatExpirationDate(1735689600), '01/01/2025');
    assert.equal(formatExpirationDate(1735689600000), '01/01/2025');
    assert.equal(formatExpirationDate('2026-08-19 23:59:59'), '19/08/2026');
    assert.equal(formatExpirationDate('August 19, 2026'), '19/08/2026');
    assert.equal(formatExpirationDate('19 Aug 2026'), '19/08/2026');
    assert.equal(formatExpirationDate('19/08/2026'), '19/08/2026');
    assert.equal(formatExpirationDate('08/19/2026'), '19/08/2026');

    for (const invalid of ['0', '', null, undefined, 'unlimited', 'never', '0000-00-00 00:00:00', '1970-01-01']) {
      assert.equal(formatExpirationDate(invalid), null);
    }

    assert.equal(
      extractExpirationFromJson({ phone: '2027-03-14', other: 'x' }),
      '14/03/2027'
    );
    assert.equal(
      formatPortalOptionsSubtitle({
        portalUrl: 'http://main.example.com:8080/c/',
        endpointUrl: 'http://main.example.com:8080/portal.php',
        macAddress: '00:1A:79:AA:BB:CC',
        expirationDate: '2027-03-14',
      }),
      'main.example.com\u00A0• 00:1A:79:AA:BB:CC\u00A0• 14/03/2027'
    );
  });

  it('validates and round-trips custom stream URLs', () => {
    assert.equal(isPlayableStreamUrl('https://cdn.example.com/live/1.m3u8'), true);
    assert.equal(isPlayableStreamUrl('ffmpeg http://cdn.example.com/live/1.ts'), true);
    assert.equal(isPlayableStreamUrl('rtsp://cam.example.com/stream'), true);
    assert.equal(isPlayableStreamUrl('not-a-url'), false);
    assert.equal(isPlayableStreamUrl(''), false);

    const encoded = encodeCustomStreamUrl('  https://cdn.example.com/live/1.m3u8  ');
    assert.equal(decodeCustomStreamUrl(encoded), 'https://cdn.example.com/live/1.m3u8');
    assert.equal(decodeCustomStreamUrl('https://plain.example.com/1.ts'), null);
  });

  it('parses Retry-After seconds clamped safely and handles HTTPS->HTTP downgrade eligibility & cache TTL', () => {
    assert.equal(parseRetryAfterMs('2'), 2000);
    assert.equal(parseRetryAfterMs('0.2'), 500);
    assert.equal(parseRetryAfterMs('10'), 4000);
    assert.equal(parseRetryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT'), 0);
    assert.equal(parseRetryAfterMs(''), 0);

    assert.equal(isEligibleForHttpsFallback('https://portal.example.com/c/'), true);
    assert.equal(isEligibleForHttpsFallback('https://portal.example.com:443/c/'), true);
    assert.equal(isEligibleForHttpsFallback('https://portal.example.com:8443/c/'), false);
    assert.equal(isEligibleForHttpsFallback('https://127.0.0.1/c/'), false);
    assert.equal(isEligibleForHttpsFallback('http://portal.example.com/c/'), false);
    assert.equal(rewriteHttpsToHttp('https://portal.example.com:443/portal.php?a=1'), 'http://portal.example.com/portal.php?a=1');
    assert.equal(rewriteHttpsToHttp('https://portal.example.com:8443/portal.php'), null);

    assert.equal(shouldFallbackHttpsToHttp({ code: 'ECONNREFUSED' }), true);
    assert.equal(shouldFallbackHttpsToHttp(new Error('wrong version number')), true);
    assert.equal(shouldFallbackHttpsToHttp(new Error('HTTP 404')), false);

    let now = 1000;
    const cache = createHttpsToHttpCache(5000, 2, () => now);
    cache.markDowngraded('portal.example.com');
    assert.equal(cache.isDowngraded('PORTAL.EXAMPLE.COM'), true);
    now = 5999;
    assert.equal(cache.isDowngraded('portal.example.com'), true);
    now = 6000;
    assert.equal(cache.isDowngraded('portal.example.com'), false);
    cache.markDowngraded('a.example.com');
    cache.markDowngraded('b.example.com');
    cache.markDowngraded('c.example.com');
    assert.equal(cache.size(), 1);
  });

  it('detects host-unreachable errors, distinguishes real stb_type rejections from valid profiles, and extracts ajax_loader from JS', () => {
    assert.equal(isHostUnreachableError({ code: 'ENOTFOUND' }), true);
    assert.equal(isHostUnreachableError({ cause: { code: 'ECONNREFUSED' } }), true);
    assert.equal(isHostUnreachableError(new Error('HTTP 403 Forbidden')), false);

    // Valid get_profile JSON simply echoing stb_type MUST NOT be treated as rejected
    assert.equal(
      isDeviceProfileRejectedBody(JSON.stringify({ js: { id: '1', stb_type: 'MAG420', status: 0 } })),
      false
    );
    // Error envelope mentioning stb_type MUST be treated as rejected
    assert.equal(
      isDeviceProfileRejectedBody(JSON.stringify({ js: null, error: 'Invalid stb_type' })),
      true
    );
    assert.equal(isDeviceProfileRejectedBody('Unsupported device profile'), true);

    const js = `
      var portal_path = 'stalker_portal';
      var ajax_loader = portal_protocol + '://' + portal_ip + '/' + portal_path + '/server/load.php';
    `;
    assert.equal(
      extractAjaxLoaderFromJs(js, 'http://tv.example.com:8080/c/'),
      'http://tv.example.com:8080/stalker_portal/server/load.php'
    );
    assert.equal(
      extractAjaxLoaderFromJs("var ajax_loader = 'http://evil.other/server/load.php';", 'http://tv.example.com/c/'),
      null
    );
  });
});

describe('storage settings schema sanitization', () => {
  it('loads default and persisted settings cleanly while ignoring deprecated keys', async () => {
    const store = new Map<string, string>();
    const prevLS = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    try {
      const { getDefaultSettings, loadSettings } = await import('./storage');
      const defaults = getDefaultSettings();
      assert.equal('tokenlessPlaybackEnabled' in defaults, false);
      store.set(
        'zentv_webos_settings_v1',
        JSON.stringify({ tokenlessPlaybackEnabled: true, stalkerhekEnabled: true, hideUnmatchedBeinMatches: true })
      );
      const loaded = loadSettings();
      assert.equal('tokenlessPlaybackEnabled' in loaded, false);
      assert.equal(loaded.stalkerhekEnabled, true);
      assert.equal(loaded.hideUnmatchedBeinMatches, true);
    } finally {
      if (prevLS === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLS;
    }
  });
});

describe('matchEmbedCleaner (1:1 Android MatchWebEmbedViewManager & MatchPlayerUiController rules)', () => {
  it('blocks ad, analytics, and Telegram promo hosts plus non-essential static assets', async () => {
    const {
      isBlockedAdOrPromoHost,
      isNonEssentialStaticAsset,
      extractRegistrableDomain,
      getEmbedIframeSandbox,
    } = await import('./matchEmbedCleaner');

    assert.equal(isBlockedAdOrPromoHost('t.me'), true);
    assert.equal(isBlockedAdOrPromoHost('sub.doubleclick.net'), true);
    assert.equal(isBlockedAdOrPromoHost('cdn.propellerads.com'), true);
    assert.equal(isBlockedAdOrPromoHost('fonts.googleapis.com'), true);
    assert.equal(isBlockedAdOrPromoHost('stream.example.com'), false);

    assert.equal(isNonEssentialStaticAsset('https://cdn.example.com/favicon.ico'), true);
    assert.equal(isNonEssentialStaticAsset('https://cdn.example.com/font.woff2?v=1'), true);
    assert.equal(isNonEssentialStaticAsset('https://cdn.example.com/live/index.m3u8'), false);

    assert.equal(extractRegistrableDomain('a.b.example.com'), 'example.com');
    assert.equal(extractRegistrableDomain('example.com'), 'example.com');

    const sandbox = getEmbedIframeSandbox();
    assert.equal(sandbox.includes('allow-popups'), false);
    assert.equal(sandbox.includes('allow-top-navigation'), false);
    assert.equal(sandbox.includes('allow-modals'), false);
  });

  it('enforces registrable-domain navigation guard and forbids live match pause/seek keys', async () => {
    const {
      isAllowedEmbedNavigation,
      isForbiddenLiveMatchMediaKey,
      REVEAL_FAILSAFE_MS,
      LIVE_MATCH_HUD_TIMEOUT_MS,
    } = await import('./matchEmbedCleaner');

    assert.equal(REVEAL_FAILSAFE_MS, 1000);
    assert.equal(LIVE_MATCH_HUD_TIMEOUT_MS, 4500);

    assert.equal(isAllowedEmbedNavigation('javascript:alert(1)', 'example.com', false), false);
    assert.equal(isAllowedEmbedNavigation('https://t.me/promo', 'example.com', false), false);
    assert.equal(isAllowedEmbedNavigation('https://evil-ad.net/offer', 'example.com', true), false);
    assert.equal(isAllowedEmbedNavigation('https://sub.example.com/live', 'example.com', true), true);
    assert.equal(isAllowedEmbedNavigation('https://other.net/player/1', 'example.com', true), true);
    assert.equal(isAllowedEmbedNavigation('https://other.net/page', 'example.com', false), true);

    assert.equal(isForbiddenLiveMatchMediaKey(' ', 32), true);
    assert.equal(isForbiddenLiveMatchMediaKey('MediaPause', 19), true);
    assert.equal(isForbiddenLiveMatchMediaKey(undefined, 412), true); // webOS Rewind
    assert.equal(isForbiddenLiveMatchMediaKey(undefined, 417), true); // webOS Fast-Forward
    assert.equal(isForbiddenLiveMatchMediaKey('ArrowRight', 39), false);
    assert.equal(isForbiddenLiveMatchMediaKey('Enter', 13), false);
  });

  it('strips only blocked ad/promo external tags and emits Chromium 68 safe enhancer JS', async () => {
    const { stripBlockedAdAndPromoTags, buildEmbedUiEnhancerJs } = await import('./matchEmbedCleaner');

    const input = [
      '<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<script src="https://cdn.example.com/hls.min.js"></script>',
      '<iframe src="https://t.me/joinchat/abc"></iframe>',
      '<img src="/favicon.ico" />',
      '<script>window.playerInit=1;</script>',
    ].join('');

    const cleaned = stripBlockedAdAndPromoTags(input);
    assert.equal(cleaned.includes('googlesyndication'), false);
    assert.equal(cleaned.includes('fonts.googleapis.com'), false);
    assert.equal(cleaned.includes('t.me/joinchat'), false);
    assert.equal(cleaned.includes('favicon.ico'), false);
    assert.equal(cleaned.includes('https://cdn.example.com/hls.min.js'), true);
    assert.equal(cleaned.includes('window.playerInit=1;'), true);

    const js = buildEmbedUiEnhancerJs();
    assert.equal(js.includes('zen-embed-ui-style'), true);
    assert.equal(js.includes('zen-fs-player'), true);
    assert.equal(js.includes('?.'), false);
    assert.equal(js.includes('??'), false);
    assert.equal(/\binset\s*:/.test(js), false);
    assert.doesNotThrow(() => new Function(js));
  });
});

describe('Default XMLTV beIN EPG (2 AM cutoff, AFC/XTRA skip, Arabic↔English matching)', () => {
  it('computes daily 2:00 AM local cutoffs and detects expired beIN EPG caches', async () => {
    const {
      getLatestDaily2amCutoffMs,
      getNextDaily2amCutoffMs,
      shouldClearBeinEpgFor2amCutoff,
    } = await import('./matchesSchedule');

    const before2am = new Date(2026, 11, 27, 1, 30, 0, 0).getTime();
    const after2am = new Date(2026, 11, 27, 2, 5, 0, 0).getTime();
    const prev2am = new Date(2026, 11, 26, 2, 0, 0, 0).getTime();
    const today2am = new Date(2026, 11, 27, 2, 0, 0, 0).getTime();
    const next2am = new Date(2026, 11, 28, 2, 0, 0, 0).getTime();

    assert.equal(getLatestDaily2amCutoffMs(before2am), prev2am);
    assert.equal(getNextDaily2amCutoffMs(before2am), today2am);
    assert.equal(getLatestDaily2amCutoffMs(after2am), today2am);
    assert.equal(getNextDaily2amCutoffMs(after2am), next2am);

    assert.equal(shouldClearBeinEpgFor2amCutoff(prev2am, before2am), false);
    assert.equal(shouldClearBeinEpgFor2amCutoff(prev2am, after2am), true);
    assert.equal(shouldClearBeinEpgFor2amCutoff(today2am, after2am), false);
    assert.equal(shouldClearBeinEpgFor2amCutoff(null, after2am), true);
  });

  it('filters out AFC, XTRA, MAX, News, Alkass, 4K, FTA, and non-Arabic channels while keeping beIN SPORTS 1-9 Arabic', async () => {
    const { resolveArabicBeinChannel1To9 } = await import('../../server/beinSchedule');

    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS1_DIGITAL_Mono_AR.bein', ['beIN SPORTS 1']), 1);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS6_DIGITAL_Mono-d-1_AR.bein', ['beIN SPORTS 6']), 6);
    assert.equal(resolveArabicBeinChannel1To9('logos-_beINSPORTS8_AR.bein', ['beIN SPORTS 8']), 8);
    assert.equal(resolveArabicBeinChannel1To9('logos-_beINSPORTS9_AR.bein', ['beIN SPORTS 9']), 9);

    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS_AFC_AR.bein', ['beIN SPORTS AFC']), null);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS_XTRA1_Digital_Mono_AR.bein', ['beIN SPORTS XTRA 1']), null);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS_MAX1_DIGITAL_Mono_AR.bein', ['beIN SPORTS MAX 1']), null);
    assert.equal(resolveArabicBeinChannel1To9('beinNEWS_DIGITAL_Mono_AR.bein', ['beIN SPORTS NEWS']), null);
    assert.equal(resolveArabicBeinChannel1To9('bein_SPORTS_FTA_DIGITAL_Mono_AR.bein', ['beIN SPORTS FTA']), null);
    assert.equal(resolveArabicBeinChannel1To9('4k_DIGITAL_Mono_AR.bein', ['beIN 4K']), null);
    assert.equal(resolveArabicBeinChannel1To9('Alkass_1_AR.bein', ['Alkass 1']), null);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS2_ENGLISH_Digital_Mono_AR.bein', ['beIN SPORTS 2 EN']), null);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS2_FRENCH_Digital_Mono_AR.bein', ['beIN SPORTS 2 FR']), null);
    assert.equal(resolveArabicBeinChannel1To9('beIN_SPORTS1_DIGITAL_Mono_EN.bein', ['beIN SPORTS 1']), null);
  });

  it('skips short previews/replays and AFC/XTRA channels in XMLTV parsing and keeps live matches', async () => {
    const { parseXmltvBeinSchedule } = await import('../../server/beinSchedule');
    const xml = `
      <tv>
        <channel id="beIN_SPORTS1_DIGITAL_Mono_AR.bein"><display-name>beIN SPORTS 1</display-name></channel>
        <channel id="beIN_SPORTS2_DIGITAL_Mono_AR.bein"><display-name>beIN SPORTS 2</display-name></channel>
        <channel id="beIN_SPORTS_XTRA1_Digital_Mono_AR.bein"><display-name>beIN SPORTS XTRA 1</display-name></channel>
        <channel id="beIN_SPORTS_AFC_AR.bein"><display-name>beIN SPORTS AFC</display-name></channel>
        <programme start="20261227123000 +0100" stop="20261227130000 +0100" channel="beIN_SPORTS1_DIGITAL_Mono_AR.bein">
          <title>Al Nassr Club (KSA) vs Al Wasl FC (UAE)</title><sub-title>MD 3</sub-title>
        </programme>
        <programme start="20261227183000 +0100" stop="20261227213000 +0100" channel="beIN_SPORTS2_DIGITAL_Mono_AR.bein">
          <title>Al Nassr Club (KSA) vs Al Wasl FC (UAE)</title><sub-title>MD 3</sub-title>
        </programme>
        <programme start="20261227154500 +0100" stop="20261227181500 +0100" channel="beIN_SPORTS1_DIGITAL_Mono_AR.bein">
          <title>Manchester United vs Nottingham Forest</title><sub-title>Week 17</sub-title>
        </programme>
        <programme start="20261227190000 +0100" stop="20261227213000 +0100" channel="beIN_SPORTS_XTRA1_Digital_Mono_AR.bein">
          <title>Chelsea vs Arsenal</title>
        </programme>
        <programme start="20261227190000 +0100" stop="20261227213000 +0100" channel="beIN_SPORTS_AFC_AR.bein">
          <title>Al Hilal vs Al Ain</title>
        </programme>
      </tv>
    `;
    const nowMs = Date.parse('2026-12-27T16:00:00Z');
    const entries = parseXmltvBeinSchedule(xml, nowMs);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].channelNumber, 2);
    assert.equal(entries[1].channelNumber, 1);
  });

  it('matches Arabic and English team names accurately without single-team or sub-club false positives', async () => {
    const { isSameTeam, findBeinChannelInSchedule, annotateMatchesWithSchedule } = await import('./beinMatcher');

    assert.equal(isSameTeam('النصر', 'Al Nassr Club (KSA)'), true);
    assert.equal(isSameTeam('الوصل', 'Al Wasl FC (UAE)'), true);
    assert.equal(isSameTeam('نوتنجهام فورست', 'Nottingham Forest'), true);
    assert.equal(isSameTeam('كوفنتري سيتي', 'Coventry City'), true);
    assert.equal(isSameTeam('كريستال بالاس', 'Crystal Palace'), true);
    assert.equal(isSameTeam('الرجاء البيضاوي', 'Raja CA (MAR)'), true);
    assert.equal(isSameTeam('الوداد الرياضي تمارة', 'الوداد الرياضي'), false);
    assert.equal(isSameTeam('Al Ahly FC (EGY)', 'Al Ahly Tripoli (LBY)'), false);

    const schedule = [
      {
        homeName: 'Al Nassr Club (KSA)',
        awayName: 'Al Wasl FC (UAE)',
        channelNumber: 2,
        startEpochMs: Date.parse('2026-12-27T17:30:00Z'),
        stopEpochMs: Date.parse('2026-12-27T20:30:00Z'),
      },
      {
        homeName: 'Al Nassr Club (KSA)',
        awayName: 'PFC Neftchi (UZB)',
        channelNumber: 5,
        startEpochMs: Date.parse('2026-12-27T16:00:00Z'),
        stopEpochMs: Date.parse('2026-12-27T17:45:00Z'),
      },
      {
        homeName: 'Manchester United',
        awayName: 'Nottingham Forest',
        channelNumber: 1,
        startEpochMs: Date.parse('2026-12-27T14:45:00Z'),
        stopEpochMs: Date.parse('2026-12-27T17:15:00Z'),
      },
      {
        homeName: 'Wydad AC',
        awayName: 'Hassania Agadir',
        channelNumber: 4,
        startEpochMs: Date.parse('2026-12-27T18:00:00Z'),
        stopEpochMs: Date.parse('2026-12-27T20:00:00Z'),
      },
    ];

    assert.equal(
      findBeinChannelInSchedule(
        { homeName: 'النصر', awayName: 'الوصل', startEpochMs: Date.parse('2026-12-27T16:00:00Z') },
        schedule
      ),
      2
    );
    assert.equal(
      findBeinChannelInSchedule(
        { homeName: 'مانشستر يونايتد', awayName: 'نوتنجهام فورست', startEpochMs: Date.parse('2026-12-27T16:30:00Z') },
        schedule
      ),
      1
    );
    // Single-team overlap (النصر vs فريق آخر) must NOT falsely map to beIN 2 or beIN 5
    assert.equal(
      findBeinChannelInSchedule(
        { homeName: 'النصر', awayName: 'الشباب', startEpochMs: Date.parse('2026-12-27T16:00:00Z') },
        schedule
      ),
      null
    );
    // Distinct city club (الوداد الرياضي تمارة) must NOT collide with Wydad AC
    assert.equal(
      findBeinChannelInSchedule(
        { homeName: 'الوداد الرياضي تمارة', awayName: 'اتحاد طنجة', startEpochMs: Date.parse('2026-12-27T18:00:00Z') },
        schedule
      ),
      null
    );

    const { matches: annotated, channelMap } = annotateMatchesWithSchedule(
      [
        {
          id: 'm-1',
          externalMatchId: '1',
          homeName: 'النصر',
          awayName: 'الوصل',
          homeLogo: '',
          awayLogo: '',
          rawTimeText: '17:00',
          startEpochMs: Date.parse('2026-12-27T16:00:00Z'),
          localTimeText: '16:00',
          status: 'live',
          watchUrl: 'https://example.com',
        },
        {
          id: 'm-2',
          externalMatchId: '2',
          homeName: 'الوداد الرياضي تمارة',
          awayName: 'اتحاد طنجة',
          homeLogo: '',
          awayLogo: '',
          rawTimeText: '19:00',
          startEpochMs: Date.parse('2026-12-27T18:00:00Z'),
          localTimeText: '18:00',
          status: 'not_started',
          watchUrl: 'https://example.com',
        },
      ],
      schedule
    );
    assert.equal(annotated[0].beinChannelNumber, 2);
    assert.equal(annotated[0].channelLabel, 'beIN SPORTS 2');
    assert.equal(annotated[1].beinChannelNumber ?? null, null);
    assert.deepEqual(channelMap, { 'm-1': 2 });
  });
});

describe('Base64 stream command decoding & live startup probe optimizations', () => {
  it('decodes base64 plain URL and JSON stream commands while ignoring invalid input', async () => {
    const { tryDecodeBase64Command } = await import('./stalkerCompat');

    const rawUrl = 'http://portal.example.com/play/live.php?mac=00:1A:79:11:22:33&stream=42&play_token=abc';
    const b64Url = Buffer.from(rawUrl, 'utf8').toString('base64');
    assert.equal(tryDecodeBase64Command(b64Url), rawUrl);

    const b64UrlSafe = Buffer.from(rawUrl, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    assert.equal(tryDecodeBase64Command(b64UrlSafe), rawUrl);

    const jsonCmd = JSON.stringify({ cmd: 'ffrt http://portal.example.com/play/movie.php?stream=99&token=xyz' });
    assert.equal(
      tryDecodeBase64Command(Buffer.from(jsonCmd, 'utf8').toString('base64')),
      'ffrt http://portal.example.com/play/movie.php?stream=99&token=xyz'
    );

    assert.equal(tryDecodeBase64Command('http://already-a-url.example/stream.m3u8'), null);
    assert.equal(tryDecodeBase64Command('short'), null);
    assert.equal(tryDecodeBase64Command('not base64 with spaces'), null);
  });

  it('captures complete small HLS playlists in 1 RTT, detects MPEG-TS sync bytes, and rejects HTML errors', async () => {
    const { buildHlsCandidates, readProbeOrPlaylist, rewriteM3u8Playlist } = await import(
      '../../server/stalkerhekProxy'
    );

    const m3u8Body = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:4',
      '#EXTINF:4.0,',
      'seg1.ts?token=abc',
    ].join('\n');
    const hlsRes = new Response(m3u8Body, { status: 200 });
    const probedHls = await readProbeOrPlaylist(hlsRes, 1_500);
    assert.equal(probedHls.kind, 'hls');
    assert.equal(probedHls.playlistText, m3u8Body);

    const rewritten = rewriteM3u8Playlist(
      probedHls.playlistText!,
      'http://cdn.example.com/live/42/index.m3u8',
      'http://127.0.0.1:3000/api/stalkerhek/live/s1/sub?url=',
      'http://127.0.0.1:3000/api/stalkerhek/live/s1/seg?url='
    );
    assert.ok(rewritten.includes('http://127.0.0.1:3000/api/stalkerhek/live/s1/seg?url=http%3A%2F%2Fcdn.example.com%2Flive%2F42%2Fseg1.ts%3Ftoken%3Dabc'));

    const tsBuf = new Uint8Array(376);
    tsBuf[0] = 0x47;
    tsBuf[188] = 0x47;
    const probedTs = await readProbeOrPlaylist(new Response(tsBuf, { status: 200 }), 1_500);
    assert.equal(probedTs.kind, 'mpegts');
    assert.equal(probedTs.playlistText, undefined);

    const htmlErr = await readProbeOrPlaylist(new Response('<html><body>403</body></html>', { status: 200 }), 1_500);
    assert.equal(htmlErr.kind, 'invalid');

    const cands = buildHlsCandidates('http://portal.example.com/play/live.php?mac=00:1A:79:11:22:33&stream=5&extension=ts');
    assert.equal(cands[0].strategy, 'original');
    assert.ok(cands.some((c) => c.strategy === 'replace:extension=m3u8'));
  });
});

describe('dpad isBackEvent (LG webOS Back, Exit, Escape, & Backspace)', () => {
  it('recognizes webOS Back (461), Exit (10182), Escape, GoBack, and Backspace outside text inputs', async () => {
    const { isBackEvent } = await import('./dpad');
    assert.equal(isBackEvent({ key: '', keyCode: 461 } as KeyboardEvent), true);
    assert.equal(isBackEvent({ key: '', keyCode: 10182 } as KeyboardEvent), true);
    assert.equal(isBackEvent({ key: 'Escape', keyCode: 27 } as KeyboardEvent), true);
    assert.equal(isBackEvent({ key: 'GoBack', keyCode: 0 } as KeyboardEvent), true);
    assert.equal(isBackEvent({ key: 'Exit', keyCode: 0 } as KeyboardEvent), true);
    assert.equal(isBackEvent({ key: 'Backspace', keyCode: 8, target: null } as unknown as KeyboardEvent), true);
    assert.equal(
      isBackEvent({ key: 'Backspace', keyCode: 8, target: { tagName: 'INPUT' } } as unknown as KeyboardEvent),
      false
    );
  });
});

describe('categoryLock (1:1 CategoryLockManager port)', () => {
  it('sets, verifies, rejects wrong PINs, and removes locks cleanly with salted hashing', async () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: (i: number) => Array.from(store.keys())[i] || null,
      get length() { return store.size; },
    } as Storage;

    try {
      const {
        hashCategoryPin,
        getLockedCategoryIds,
        isCategoryLocked,
        setCategoryPin,
        verifyCategoryPin,
        removeCategoryPin,
      } = await import('./categoryLock');

      assert.notEqual(hashCategoryPin('1234', 'salt-a'), hashCategoryPin('1234', 'salt-b'));
      assert.equal(setCategoryPin('cat_1', '123'), false);
      assert.equal(setCategoryPin('cat_1', 'abcd'), false);
      assert.equal(setCategoryPin('cat_1', '2580'), true);
      assert.equal(isCategoryLocked('cat_1'), true);
      assert.equal(getLockedCategoryIds().has('cat_1'), true);
      assert.equal(verifyCategoryPin('cat_1', '2580'), true);
      assert.equal(verifyCategoryPin('cat_1', '0000'), false);
      removeCategoryPin('cat_1');
      assert.equal(isCategoryLocked('cat_1'), false);
      assert.equal(verifyCategoryPin('cat_1', '2580'), false);
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });
});

describe('favoriteSort (1:1 FavoriteCategorySort port)', () => {
  it('orders Arabic titles before Latin titles and numeric-only titles last', async () => {
    const { sortFavoriteCategories, scriptTier } = await import('./favoriteSort');
    assert.equal(scriptTier('رياضة'), 0);
    assert.equal(scriptTier('1. أخبار'), 0);
    assert.equal(scriptTier('beIN SPORTS'), 1);
    assert.equal(scriptTier('12345'), 2);

    const sorted = sortFavoriteCategories([
      { title: '999' },
      { title: 'Sports HD' },
      { title: 'أخبار' },
      { title: 'Apple' },
      { title: 'رياضة' },
    ]).map((x) => x.title);

    assert.equal(sorted[0], 'أخبار');
    assert.equal(sorted[1], 'رياضة');
    assert.equal(sorted[2], 'Apple');
    assert.equal(sorted[3], 'Sports HD');
    assert.equal(sorted[4], '999');
  });
});

describe('getEffectiveBeinCategoryIds (multi-category migration)', () => {
  it('deduplicates array IDs and merges legacy single beinFavoriteCategoryId', async () => {
    const { getEffectiveBeinCategoryIds } = await import('./beinResolver');
    assert.deepEqual(
      getEffectiveBeinCategoryIds({
        beinFavoriteCategoryIds: ['cat_a', 'cat_b', 'cat_a', '  '],
        beinFavoriteCategoryId: 'cat_c',
      }),
      ['cat_a', 'cat_b', 'cat_c']
    );
    assert.deepEqual(
      getEffectiveBeinCategoryIds({ beinFavoriteCategoryId: 'legacy_1' }),
      ['legacy_1']
    );
    assert.deepEqual(getEffectiveBeinCategoryIds({}), []);
  });
});

describe('StalkerFastCatalog (1:1 StalkerFastCatalog.kt port)', () => {
  it('deduplicates batches, slices windows, caches search hits, and invalidates on new ingest', async () => {
    const { StalkerFastCatalog } = await import('./stalkerFastCatalog');
    const cat = new StalkerFastCatalog({
      contextKey: 'p1:itv:*',
      portalId: 'p1',
      mediaType: 'itv',
      categoryId: '*',
      isAllCategory: true,
    });
    const mk = (id: string, name: string, categoryId = '10') => ({
      id,
      portalId: 'p1',
      name,
      cmd: `cmd://${id}`,
      mediaType: 'itv' as const,
      kind: 'channel' as const,
      categoryId,
    });
    const added1 = cat.ingestBatch([
      mk('1', 'beIN SPORTS 1 HD', '10'),
      mk('2', 'beIN SPORTS 2 HD', '10'),
      mk('1', 'beIN SPORTS 1 HD dup', '10'),
      mk('3', 'Sky Sports Main Event', '20'),
    ]);
    assert.equal(added1.length, 3);
    assert.equal(cat.size, 3);
    assert.deepEqual(cat.getWindow(0, 2).map((x) => x.id), ['1', '2']);
    assert.deepEqual(Array.from(cat.distinctCategoryIds()).sort(), ['10', '20']);

    const r1 = cat.searchWindow('bein', 0, 10);
    assert.equal(r1.total, 2);
    assert.equal(r1.items.length, 2);

    // Repeat query hits cache cleanly
    const r2 = cat.searchWindow('bein', 0, 10);
    assert.equal(r2.total, 2);

    // New batch invalidates queryIndexCache
    cat.ingestBatch([mk('4', 'beIN SPORTS 3 HD', '10')]);
    const r3 = cat.searchWindow('bein', 0, 10);
    assert.equal(r3.total, 3);
  });
});

describe('footballLogosCc (1:1 FootballLogosCcRepository.kt port)', () => {
  it('resolves aliases, enforces country/region guards, and builds exact asset URLs', async () => {
    const {
      loadFootballLogosCatalogFromJson,
      resolveFootballLogoUrl,
      jaroWinkler,
    } = await import('./footballLogosCc');

    const mockCatalog = JSON.stringify({
      assetBase: 'https://assets.football-logos.cc/logos',
      countries: {
        england: {
          iso2: 'gb',
          clubs: {
            tottenham: { name: 'Tottenham Hotspur', hash: 'h1', league: 'Premier League' },
            brighton: { name: 'Brighton & Hove Albion', hash: 'h2', league: 'Premier League' },
            'hull-city': { name: 'Hull City', hash: 'h3', league: 'Championship' },
            'leeds-united': { name: 'Leeds United', hash: 'h4', league: 'Championship' },
            everton: { name: 'Everton', hash: 'h5', league: 'Premier League' },
            'manchester-city': { name: 'Manchester City', hash: 'h6', league: 'Premier League' },
            'manchester-united': { name: 'Manchester United', hash: 'h7', league: 'Premier League' },
            wrexham: { name: 'Wrexham', hash: 'h8', league: 'Championship' },
            southampton: { name: 'Southampton', hash: 'h9', league: 'Championship' },
            'west-ham': { name: 'West Ham United', hash: 'h10', league: 'Premier League' },
          },
        },
        'saudi-arabia': {
          iso2: 'sa',
          clubs: {
            'al-hilal': { name: 'Al-Hilal SFC', hash: 'ksa1', league: 'Saudi Pro League' },
          },
        },
        sudan: {
          iso2: 'sd',
          clubs: {
            'al-hilal': { name: 'Al-Hilal Omdurman', hash: 'sud1', league: 'Sudan Premier League' },
          },
        },
      },
    });

    const idx = loadFootballLogosCatalogFromJson(mockCatalog);
    assert.equal(idx.totalEntries, 12);
    assert.equal(
      resolveFootballLogoUrl(idx, 'Tottenham Hotspur', 'English Premier League'),
      'https://assets.football-logos.cc/logos/england/512x512/tottenham.h1.png'
    );
    assert.equal(
      resolveFootballLogoUrl(idx, 'Man City', 'English Premier League'),
      'https://assets.football-logos.cc/logos/england/512x512/manchester-city.h6.png'
    );
    assert.equal(
      resolveFootballLogoUrl(idx, 'Wrexham AFC', 'EFL Championship'),
      'https://assets.football-logos.cc/logos/england/512x512/wrexham.h8.png'
    );
    // Country-code & region guards
    assert.equal(
      resolveFootballLogoUrl(idx, 'Al Hilal (KSA)', 'AFC Champions League'),
      'https://assets.football-logos.cc/logos/saudi-arabia/512x512/al-hilal.ksa1.png'
    );
    assert.equal(
      resolveFootballLogoUrl(idx, 'Al Hilal SC', 'CAF Champions League'),
      'https://assets.football-logos.cc/logos/sudan/512x512/al-hilal.sud1.png'
    );
    // Exact City vs United conflict guard
    assert.ok(jaroWinkler('manchester city', 'manchester united') < 0.96);
    assert.equal(resolveFootballLogoUrl(idx, 'Manchester Nonexistent', 'English Premier League'), '');
  });
});

describe('matchLogoPolish (1:1 TvImageLoader.kt MatchLogoPolishTransformation pixel pipeline)', () => {
  it('identifies transparent football-logos.cc URLs, removes white boxes, detects dark crests, and adds white outer halo', async () => {
    const {
      isTransparentMatchLogoUrl,
      removeSolidWhiteBackgroundPixels,
      needsLightContourStrokePixels,
      addWhiteOuterStrokePixels,
    } = await import('./matchLogoPolish');

    assert.equal(isTransparentMatchLogoUrl('https://assets.football-logos.cc/logos/england/512x512/tottenham.abc.png'), true);
    assert.equal(isTransparentMatchLogoUrl('https://siretv.net/uploads/arsenal.png'), false);

    // 20x20 white box with dark crest in center
    const w = 20;
    const h = 20;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const inCrest = x >= 6 && x <= 13 && y >= 6 && y <= 13;
        buf[o] = inCrest ? 18 : 255;
        buf[o + 1] = inCrest ? 24 : 255;
        buf[o + 2] = inCrest ? 48 : 255;
        buf[o + 3] = 255;
      }
    }
    const stripped = removeSolidWhiteBackgroundPixels(buf, w, h);
    assert.equal(stripped.data[3], 0); // corner cleared
    assert.equal(stripped.data[(10 * w + 10) * 4 + 3], 255); // center preserved

    // Dark crest on transparent background -> needs white outer stroke
    assert.equal(needsLightContourStrokePixels(stripped.data, w, h), true);

    // Bright crest on transparent background -> no white stroke needed
    const bright = new Uint8ClampedArray(stripped.data);
    for (let i = 0; i < w * h; i++) {
      if (bright[i * 4 + 3] > 0) {
        bright[i * 4] = 240;
        bright[i * 4 + 1] = 220;
        bright[i * 4 + 2] = 60;
      }
    }
    assert.equal(needsLightContourStrokePixels(bright, w, h), false);

    // Stroke expands canvas by pad*2 and places white halo pixels outside dark crest edge
    const stroked = addWhiteOuterStrokePixels(stripped.data, w, h);
    assert.ok(stroked.width > w && stroked.height > h);
    const pad = (stroked.width - w) / 2;
    const haloIdx = ((6 + pad - 1) * stroked.width + (10 + pad)) * 4;
    assert.ok(stroked.data[haloIdx + 3] > 180);
    assert.ok(stroked.data[haloIdx] > 230 && stroked.data[haloIdx + 1] > 230 && stroked.data[haloIdx + 2] > 230);
  });
});

describe('directBeinMatches parsers (beIN Opta API + ESPN verification)', () => {
  it('parses channel IDs, live football events only, ESPN fixtures, and extracts teams/league cleanly', async () => {
    const {
      parseDirectOptaChannelIdsJson,
      parseDirectOptaEventsJson,
      parseEspnScoreboardJson,
      refineDirectEntriesWithEspn,
      extractDirectTeamsAndLeague,
    } = await import('../../server/directBeinMatches');

    const chIds = parseDirectOptaChannelIdsJson(JSON.stringify({
      rows: [
        { name: 'beIN SPORTS 1', id: 'ch1' },
        { name: 'beIN SPORTS 5', id: 'ch5' },
        { name: 'beIN SPORTS XTRA 1', id: 'x1' },
        { name: 'beIN SPORTS MAX 1', id: 'm1' },
      ],
    }));
    assert.equal(chIds.size, 2);
    assert.equal(chIds.get(1), 'ch1');
    assert.equal(chIds.get(5), 'ch5');

    const dayStart = Date.parse('2026-12-29T00:00:00Z');
    const dayEnd = dayStart + 24 * 3600_000;
    const now = Date.parse('2026-12-29T17:00:00Z');
    const events = parseDirectOptaEventsJson(JSON.stringify({
      rows: [
        {
          live: true,
          replay: false,
          sportType: { name: 'Football' },
          title: 'Everton vs Manchester City - English Premier League',
          startDate: '2026-12-29T20:15:00Z',
          endDate: '2026-12-29T22:45:00Z',
        },
        {
          live: true,
          replay: false,
          sportType: { name: 'Basketball' },
          title: 'Minnesota vs Denver - NBA',
          startDate: '2026-12-29T21:00:00Z',
          endDate: '2026-12-29T23:30:00Z',
        },
        {
          live: true,
          replay: true,
          sportType: { name: 'Football' },
          title: 'Chelsea vs Arsenal - Premier League',
          startDate: '2026-12-29T18:00:00Z',
          endDate: '2026-12-29T20:00:00Z',
        },
      ],
    }), 1, dayStart, dayEnd, now);
    assert.equal(events.length, 1);
    assert.equal(events[0].homeName, 'Everton');
    assert.equal(events[0].awayName, 'Manchester City');
    assert.equal(events[0].channelNumber, 1);

    const espn = parseEspnScoreboardJson(JSON.stringify({
      events: [
        {
          date: '2026-12-29T20:00:00Z',
          competitions: [{ competitors: [
            { homeAway: 'home', team: { displayName: 'Everton' } },
            { homeAway: 'away', team: { displayName: 'Manchester City' } },
          ] }],
          status: { type: { state: 'pre', name: 'STATUS_SCHEDULED', description: 'Scheduled' } },
        },
      ],
    }));
    const refined = refineDirectEntriesWithEspn(events, espn, true, dayStart, dayEnd, now);
    assert.equal(refined.length, 1);
    assert.equal(refined[0].startEpochMs, Date.parse('2026-12-29T20:00:00Z'));

    const parsedTeams = extractDirectTeamsAndLeague('Wrexham vs Blackburn Rovers - EFL Championship');
    assert.deepEqual(parsedTeams, {
      cleanHome: 'Wrexham',
      cleanAway: 'Blackburn Rovers',
      rawHome: 'Wrexham',
      rawAway: 'Blackburn Rovers',
      league: 'EFL Championship',
    });
  });
});

describe('beinResolver pickAllChannelsForNumber (server tags & global exclusion)', () => {
  it('ignores Server/Backup suffixes, excludes global variants, and returns all matching servers in best tier', async () => {
    const { pickAllChannelsForNumber, extractExplicitChannelNumber } = await import('./beinResolver');

    assert.equal(extractExplicitChannelNumber('beIN SPORTS 2 FHD Server 4'), 2);
    assert.equal(extractExplicitChannelNumber('beIN SPORTS 5 Backup 1'), 5);
    assert.equal(extractExplicitChannelNumber('beIN SPORTS 3 S2'), 3);

    const channels = [
      { name: 'beIN SPORTS 2 HD S1' },
      { name: 'beIN SPORTS 2 FHD Server 2' },
      { name: 'beIN SPORTS 2 Global HD' },
      { name: 'beIN SPORTS 2 EN' },
      { name: 'beIN SPORTS 1 HD' },
    ];
    const picked = pickAllChannelsForNumber(channels, 2, (c) => c.name);
    assert.deepEqual(picked.map((c) => c.name), [
      'beIN SPORTS 2 HD S1',
      'beIN SPORTS 2 FHD Server 2',
    ]);
  });
});

describe('matches lifecycle, local time, and ESPN whistle detection', () => {
  const makeMatch = (overrides: Record<string, unknown> = {}) => ({
    id: 'm1',
    externalMatchId: 'bein_ch_1',
    homeName: 'Everton',
    awayName: 'Manchester City',
    homeLogo: 'https://assets.football-logos.cc/ev.png',
    awayLogo: 'https://assets.football-logos.cc/mc.png',
    rawTimeText: '20:15',
    startEpochMs: Date.UTC(2026, 11, 29, 20, 15, 0),
    stopEpochMs: Date.UTC(2026, 11, 29, 22, 20, 0),
    localTimeText: '20:15',
    status: 'not_started' as const,
    watchUrl: 'bein://channel/1',
    beinChannelNumber: 1,
    ...overrides,
  });

  it('formats kickoff time strictly in device local timezone from startEpochMs', () => {
    const m = makeMatch({ localTimeText: '00:00' });
    const d = new Date(m.startEpochMs);
    const expected = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    assert.equal(formatMatchLocalTime(m), expected);
  });

  it('transitions upcoming -> red live 90s early -> endgame check at +95m -> expired at stopEpochMs', () => {
    const m = makeMatch();
    assert.equal(isMatchLiveNow(m, m.startEpochMs - 10 * 60_000), false);
    assert.equal(isMatchLiveNow(m, m.startEpochMs - 60_000), true);
    assert.equal(hasMatchInEndgameWindow([m], m.startEpochMs + 40 * 60_000), false);
    assert.equal(hasMatchInEndgameWindow([m], m.startEpochMs + 96 * 60_000), true);
    assert.equal(isMatchEndedOrExpired(m, m.stopEpochMs! + 1_000), true);
    const delay = getNextMatchLifecycleDelayMs([m], m.startEpochMs - 10 * 60_000);
    assert.ok(delay !== null && delay > 8 * 60_000 && delay < 9 * 60_000);
  });

  it('applies ESPN full-time whistle snapshot to mark match finished and hide it', () => {
    const m = makeMatch({ status: 'live' });
    const res = applyEspnStatusesToMatches([m], [
      {
        homeName: 'Everton',
        awayName: 'Man City',
        kickoffMs: m.startEpochMs,
        state: 'post',
        isFinished: true,
        homeScore: '1',
        awayScore: '2',
      },
    ]);
    assert.equal(res.changed, true);
    assert.equal(res.matches[0].status, 'finished');
    assert.equal(res.matches[0].homeScore, '1');
    assert.equal(res.matches[0].awayScore, '2');
    assert.equal(isMatchEndedOrExpired(res.matches[0], m.startEpochMs + 100 * 60_000), true);
  });
});

describe('tsCodecSniff MPEG-TS PAT/PMT & audio layer detection', () => {
  function buildTsPacket(pid: number, pusi: boolean, payload: number[]): Uint8Array {
    const pkt = new Uint8Array(188);
    pkt.fill(0xff);
    pkt[0] = 0x47;
    pkt[1] = (pusi ? 0x40 : 0x00) | ((pid >> 8) & 0x1f);
    pkt[2] = pid & 0xff;
    pkt[3] = 0x10; // payload only
    for (let i = 0; i < payload.length && 4 + i < 188; i++) pkt[4 + i] = payload[i];
    return pkt;
  }

  function makeStream(videoType: number, audioType: number, mpegLayerBits?: number): Uint8Array {
    const pat = buildTsPacket(0x0000, true, [
      0x00, // pointer_field
      0x00, 0xb0, 0x0d, 0x00, 0x01, 0xc1, 0x00, 0x00,
      0x00, 0x01, 0xf0, 0x00, // program 1 -> PMT PID 0x1000
      0x00, 0x00, 0x00, 0x00, // CRC placeholder
    ]);
    const pmt = buildTsPacket(0x1000, true, [
      0x00, // pointer_field
      0x02, 0xb0, 0x17, 0x00, 0x01, 0xc1, 0x00, 0x00,
      0xe1, 0x00, 0xf0, 0x00,
      videoType, 0xe1, 0x00, 0xf0, 0x00, // video PID 0x0100
      audioType, 0xe1, 0x01, 0xf0, 0x00, // audio PID 0x0101
      0x00, 0x00, 0x00, 0x00, // CRC placeholder
    ]);
    const pes: Uint8Array[] = [pat, pmt];
    if (mpegLayerBits !== undefined) {
      // MPEG-1 (version bits = 11 -> 0x18), layer bits << 1
      const hdr1 = 0xe0 | 0x18 | ((mpegLayerBits & 0x03) << 1);
      pes.push(
        buildTsPacket(0x0101, true, [
          0x00, 0x00, 0x01, 0xc0, 0x00, 0x20, 0x80, 0x00, 0x00,
          0xff, hdr1, 0x80, 0x00,
        ])
      );
    }
    const out = new Uint8Array(pes.length * 188);
    pes.forEach((p, idx) => out.set(p, idx * 188));
    return out;
  }

  it('classifies H.264 + AAC as directly browser playable', () => {
    const info = parseTsStreamCodecs(makeStream(0x1b, 0x0f));
    assert.equal(info.videoCodec, 'h264');
    assert.equal(info.audioCodec, 'aac');
    assert.equal(info.needsBrowserTranscode, false);
    assert.equal(info.preferNativePlayer, false);
  });

  it('detects HEVC + MP2 Layer II as needing transcode / native player', () => {
    const info = parseTsStreamCodecs(makeStream(0x24, 0x03, 0x02));
    assert.equal(info.videoCodec, 'hevc');
    assert.equal(info.audioCodec, 'mp2');
    assert.equal(info.hasHevc, true);
    assert.equal(info.needsVideoTranscode, true);
    assert.equal(info.needsAudioTranscode, true);
    assert.equal(info.needsBrowserTranscode, true);
    assert.equal(info.preferNativePlayer, true);
  });

  it('distinguishes H.264 + MP3 Layer III from MP2', () => {
    const info = parseTsStreamCodecs(makeStream(0x1b, 0x03, 0x01));
    assert.equal(info.videoCodec, 'h264');
    assert.equal(info.audioCodec, 'mp3');
    assert.equal(info.needsBrowserTranscode, false);
  });

  it('flags AC-3 audio streams for transcode / native player', () => {
    const info = parseTsStreamCodecs(makeStream(0x1b, 0x81));
    assert.equal(info.audioCodec, 'ac3');
    assert.equal(info.needsVideoTranscode, false);
    assert.equal(info.needsAudioTranscode, true);
    assert.equal(info.needsBrowserTranscode, true);
  });
});

describe('selectHighestHlsLevel', () => {
  it('picks 4K over 1080p and 720p regardless of manifest order', () => {
    const idx = selectHighestHlsLevel([
      { width: 1280, height: 720, frameRate: 50, bitrate: 3_500_000 },
      { width: 3840, height: 2160, frameRate: 50, bitrate: 18_000_000 },
      { width: 1920, height: 1080, frameRate: 50, bitrate: 8_000_000 },
    ]);
    assert.equal(idx, 1);
  });

  it('prefers higher frame rate and then higher bitrate at matching resolution', () => {
    const idx = selectHighestHlsLevel([
      { width: 1920, height: 1080, frameRate: 25, bitrate: 10_000_000 },
      { width: 1920, height: 1080, frameRate: 50, bitrate: 7_500_000 },
      { width: 1920, height: 1080, frameRate: 50, bitrate: 9_500_000 },
    ]);
    assert.equal(idx, 2);
  });

  it('ignores iframe-only variants and handles empty/single-level manifests', () => {
    assert.equal(selectHighestHlsLevel([]), -1);
    assert.equal(selectHighestHlsLevel([{ width: 1920, height: 1080, bitrate: 6_000_000 }]), 0);
    assert.equal(
      selectHighestHlsLevel([
        { width: 1920, height: 1080, bitrate: 6_000_000 },
        { width: 3840, height: 2160, bitrate: 20_000_000, iframes: true },
      ]),
      0
    );
  });
});

describe('evalDampedSpring & MatchServerOverlayController math (1:1 ZenMotion.kt)', () => {
  it('solves underdamped opening spring with overshoot and converges to target', async () => {
    const { evalDampedSpring, decelerateInterpolator, smoothstep01, MATCH_SERVER_OVERLAY_MOTION } =
      await import('./zenMotion');

    const start = evalDampedSpring(
      0,
      0,
      1,
      MATCH_SERVER_OVERLAY_MOTION.OPEN_ANGULAR_FREQ,
      MATCH_SERVER_OVERLAY_MOTION.OPEN_DAMPING_RATIO,
      0
    );
    assert.equal(start.value, 0);
    assert.equal(start.velocity, 0);

    let peak = 0;
    for (let i = 1; i <= 40; i++) {
      const s = evalDampedSpring(
        0,
        0,
        1,
        MATCH_SERVER_OVERLAY_MOTION.OPEN_ANGULAR_FREQ,
        MATCH_SERVER_OVERLAY_MOTION.OPEN_DAMPING_RATIO,
        (i / 40) * 0.4
      );
      if (s.value > peak) peak = s.value;
    }
    assert.ok(peak > 1.0 && peak <= 1.06);

    const end = evalDampedSpring(
      0,
      0,
      1,
      MATCH_SERVER_OVERLAY_MOTION.OPEN_ANGULAR_FREQ,
      MATCH_SERVER_OVERLAY_MOTION.OPEN_DAMPING_RATIO,
      2.0
    );
    assert.ok(Math.abs(end.value - 1) < 0.001);

    // Mid-flight interruption preserves live position & velocity
    const mid = evalDampedSpring(0, 0, 1, 15.8, 0.74, 0.12);
    const interrupted = evalDampedSpring(mid.value, mid.velocity, 0, 19.5, 0.85, 0);
    assert.ok(Math.abs(interrupted.value - mid.value) < 1e-6);
    assert.ok(Math.abs(interrupted.velocity - mid.velocity) < 1e-6);

    // Decelerate and smoothstep helpers
    assert.equal(decelerateInterpolator(0), 0);
    assert.equal(decelerateInterpolator(1), 1);
    assert.equal(decelerateInterpolator(0.5), 0.75);
    assert.equal(smoothstep01(-1), 0);
    assert.equal(smoothstep01(0.5), 0.5);
    assert.equal(smoothstep01(2), 1);
  });
});

describe('buildContinuousRoundedRectPath (1:1 FavoriteCategoryPalette.kt)', () => {
  it('interpolates smoothing cleanly between 0, 0.2, and 1.0', async () => {
    const { buildContinuousRoundedRectPath, buildIosSquirclePath, MATCH_CARD_CORNER_SMOOTHING } =
      await import('./squircle');

    assert.equal(MATCH_CARD_CORNER_SMOOTHING, 0.2);
    const p0 = buildContinuousRoundedRectPath(1, 1, 200, 100, 17, 0);
    const pMatch = buildContinuousRoundedRectPath(1, 1, 200, 100, 17, 0.2);
    const p1 = buildContinuousRoundedRectPath(1, 1, 200, 100, 17, 1);
    const pSquircle = buildIosSquirclePath(1, 1, 200, 100, 17);

    assert.ok(p0.startsWith('M18.00 1.00'));
    assert.notEqual(p0, pMatch);
    assert.notEqual(pMatch, p1);
    assert.equal(p1, pSquircle);
    assert.equal(buildContinuousRoundedRectPath(0, 0, 0, 0, 17, 0.2), '');
  });
});

describe('beinResolver UI formatting & server selection helpers', () => {
  it('formats channel and category labels cleanly without altering matching keys', async () => {
    const { formatDisplayNameForUi, sanitizeCategorySubtitle, isExcludedLanguage, selectInitialMatchServer } =
      await import('./beinResolver');

    assert.equal(formatDisplayNameForUi('AR | beIN SPORTS 1 HD'), 'beIN SPORTS 1 HD');
    assert.equal(formatDisplayNameForUi('TR: beIN Sports 2'), 'beIN Sports 2');
    assert.equal(formatDisplayNameForUi('VIP / Sports - UK'), 'VIP Sports');
    assert.equal(formatDisplayNameForUi('beIN SPORTS 1'), 'beIN SPORTS 1');

    assert.equal(sanitizeCategorySubtitle('http://example.com:8080/live'), '');
    assert.equal(sanitizeCategorySubtitle('192.168.1.1:8000'), '');
    assert.equal(sanitizeCategorySubtitle('Main Portal'), 'Main Portal');

    assert.equal(isExcludedLanguage('beIN SPORTS 1 EN'), true);
    assert.equal(isExcludedLanguage('beIN SPORTS 2 French'), true);
    assert.equal(isExcludedLanguage('beIN SPORTS TR'), true);
    assert.equal(isExcludedLanguage('beIN SPORTS 1 AR HD'), false);

    const servers = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
    assert.deepEqual(
      selectInitialMatchServer(servers, 's2', (s) => s.id, () => 0.9),
      { item: { id: 's2' }, shouldPersist: false }
    );
    assert.deepEqual(
      selectInitialMatchServer(servers, 'missing', (s) => s.id, () => 0.5),
      { item: { id: 's2' }, shouldPersist: true }
    );
    assert.equal(selectInitialMatchServer([], null, (s: { id: string }) => s.id), null);
  });
});

describe('centerAndTrimLogoPixels (1:1 TvImageLoader.kt)', () => {
  it('trims asymmetric transparent padding and centers logo on a square canvas', async () => {
    const { centerAndTrimLogoPixels } = await import('./matchLogoPolish');

    // 40x40 canvas with a 10x10 opaque emblem pushed near the top-left corner
    const w = 40;
    const h = 40;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 2; y < 12; y++) {
      for (let x = 2; x < 12; x++) {
        const o = (y * w + x) * 4;
        src[o] = 255;
        src[o + 1] = 215;
        src[o + 2] = 0;
        src[o + 3] = 255;
      }
    }
    const res = centerAndTrimLogoPixels(src, w, h);
    assert.equal(res.width, res.height);
    assert.ok(res.width < w);

    // Measure resulting left vs right transparent margin -> must be balanced
    let minX = res.width;
    let maxX = -1;
    for (let y = 0; y < res.height; y++) {
      for (let x = 0; x < res.width; x++) {
        if (res.data[(y * res.width + x) * 4 + 3] >= 24) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    const leftPad = minX;
    const rightPad = res.width - 1 - maxX;
    assert.ok(Math.abs(leftPad - rightPad) <= 1);
  });

  it('leaves an already well-centered tight logo untouched', async () => {
    const { centerAndTrimLogoPixels } = await import('./matchLogoPolish');
    const w = 32;
    const h = 32;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const o = (y * w + x) * 4;
        src[o] = 200;
        src[o + 1] = 100;
        src[o + 2] = 50;
        src[o + 3] = 255;
      }
    }
    const res = centerAndTrimLogoPixels(src, w, h);
    assert.equal(res.data, src);
    assert.equal(res.width, w);
    assert.equal(res.height, h);
  });
});

