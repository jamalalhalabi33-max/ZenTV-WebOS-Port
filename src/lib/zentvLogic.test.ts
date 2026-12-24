import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
import { buildLgMediaSourceCandidates } from './webosMedia';
import {
  calcFocusPillDurationMs,
  calcSlidingPillDurationMs,
  easeOutInterpolator,
  SPRING_APPLE_PILL,
  SPRING_SNAPPY,
} from './zenMotion';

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

describe('webosMedia (LG webOS 5 / OLED55CX6LA)', () => {
  it('generates ordered HLS mediaOption candidates for LG Hardware player', () => {
    const cands = buildLgMediaSourceCandidates({
      url: 'http://127.0.0.1:17788/api/stalkerhek/live/abc/index.m3u8',
      streamKind: 'hls',
      upstreamUrl: 'http://portal.example.com/live/1.ts',
      isLive: true,
    });
    assert.ok(cands.length >= 2);
    assert.match(cands[0].type, /mpegurl/i);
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

