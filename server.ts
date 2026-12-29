import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { StalkerMediaType, StalkerPortal } from './src/types.ts';
import {
  assertSafeExternalUrl,
  authenticatePortal,
  createStreamLink,
  getAllCategoryItemsFast,
  getCategories,
  getOrderedList,
} from './server/stalkerEngine.ts';
import {
  createStalkerHekSession,
  destroyStalkerHekSession,
  getStalkerHekStats,
  handleIndexPlaylist,
  handleMediaProxy,
  handleSubPlaylist,
  handleTranscodePlaylist,
  handleTranscodeSegment,
} from './server/stalkerhekProxy.ts';
import {
  createVodSession,
  destroyVodSession,
  getVodStats,
  handleVodCompatRemux,
  handleVodHlsPlaylist,
  handleVodHlsSegment,
  handleVodMediaProxy,
  handleVodSubtitleProxy,
} from './server/vodEngine.ts';
import { inferVodMediaPath } from './server/vodHelpers.ts';
import { handleFastStalkerImageProxy } from './server/imageCache.ts';
import {
  destroyMatchSession,
  handleMatchImageProxy,
  handleMatchIndexPlaylist,
  handleMatchSegmentProxy,
  handleMatchSubPlaylist,
  resolveMatchStreams,
} from './server/matchesEngine.ts';
import { getBeinSchedule } from './server/beinSchedule.ts';
import { fetchDirectBeinTodayMatches, fetchLiveMatchStatuses } from './server/directBeinMatches.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

function validatePortalBody(raw: unknown): StalkerPortal {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Missing portal configuration.');
  }
  const p = raw as Partial<StalkerPortal>;
  if (!p.portalUrl || typeof p.portalUrl !== 'string') {
    throw new Error('Portal URL is required.');
  }
  if (!p.macAddress || typeof p.macAddress !== 'string') {
    throw new Error('MAC address is required.');
  }
  return {
    id: String(p.id || 'temp'),
    name: String(p.name || 'Portal'),
    portalUrl: p.portalUrl.trim(),
    endpointUrl: p.endpointUrl ? String(p.endpointUrl).trim() : null,
    macAddress: p.macAddress.trim(),
    serialNumber: p.serialNumber ? String(p.serialNumber).trim() : '',
    deviceId: p.deviceId ? String(p.deviceId).trim() : '',
    lastToken: p.lastToken ? String(p.lastToken).trim() : null,
    stbModel: p.stbModel ? (String(p.stbModel) as StalkerPortal['stbModel']) : undefined,
    expirationDate: p.expirationDate ? String(p.expirationDate).trim() : null,
    createdAt: Number(p.createdAt || Date.now()),
  };
}

function getMediaType(raw: unknown): StalkerMediaType {
  if (raw === 'vod' || raw === 'itv') return raw;
  return 'itv';
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'ZenTV webOS Proxy',
    ...getStalkerHekStats(),
    ...getVodStats(),
  });
});

app.post('/api/stalker/connect', async (req, res) => {
  try {
    const portal = validatePortalBody(req.body?.portal);
    const result = await authenticatePortal(portal);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to connect portal.' });
  }
});

app.post('/api/stalker/categories', async (req, res) => {
  try {
    const portal = validatePortalBody(req.body?.portal);
    const mediaType = getMediaType(req.body?.mediaType);
    const data = await getCategories(portal, mediaType);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load categories.' });
  }
});

app.post('/api/stalker/list', async (req, res) => {
  try {
    const portal = validatePortalBody(req.body?.portal);
    const mediaType = getMediaType(req.body?.mediaType);
    const data = await getOrderedList({
      portal,
      mediaType,
      categoryId: req.body?.categoryId ? String(req.body.categoryId) : '*',
      page: Number(req.body?.page || 1),
      search: req.body?.search ? String(req.body.search) : '',
      movieId: req.body?.movieId ? String(req.body.movieId) : undefined,
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load content list.' });
  }
});

// Ultra-fast bulk category loader (uses Stalker get_all_channels for ITV + 10x parallel server batching)
app.post('/api/stalker/list-all', async (req, res) => {
  try {
    const portal = validatePortalBody(req.body?.portal);
    const mediaType = getMediaType(req.body?.mediaType);
    const data = await getAllCategoryItemsFast({
      portal,
      mediaType,
      categoryId: req.body?.categoryId ? String(req.body.categoryId) : '*',
      search: req.body?.search ? String(req.body.search) : '',
      movieId: req.body?.movieId ? String(req.body.movieId) : undefined,
      forceRefresh: Boolean(req.body?.forceRefresh),
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load full category.' });
  }
});

app.post('/api/stalker/resolve', async (req, res) => {
  try {
    const portal = validatePortalBody(req.body?.portal);
    const mediaType = getMediaType(req.body?.mediaType);
    const cmd = String(req.body?.cmd || '').trim();
    const hlsMode = Boolean(req.body?.hlsMode);
    const stalkerhekEnabled = Boolean(req.body?.stalkerhekEnabled);
    const seriesNumber = req.body?.seriesNumber ? Number(req.body.seriesNumber) : undefined;
    const streamId = req.body?.streamId ? String(req.body.streamId) : undefined;

    if (!cmd) {
      res.status(400).json({ error: 'Missing stream command.' });
      return;
    }

    if (stalkerhekEnabled || hlsMode) {
      const cachedUpstreamUrl = req.body?.cachedUpstreamUrl
        ? String(req.body.cachedUpstreamUrl).trim()
        : undefined;
      const session = await createStalkerHekSession({
        portal,
        mediaType,
        cmd,
        seriesNumber,
        streamId,
        hlsMode,
        stalkerhekEnabled,
        cachedUpstreamUrl,
      });

      const playPath = session.transcodeActive
        ? `/api/stalkerhek/live/${session.id}/transcode/index.m3u8`
        : session.streamKind === 'hls'
          ? `/api/stalkerhek/live/${session.id}/index.m3u8`
          : session.streamKind === 'file'
            ? `/api/stalkerhek/live/${session.id}/stream.mp4`
            : `/api/stalkerhek/live/${session.id}/stream.ts`;

      res.json({
        sessionId: session.id,
        playUrl: playPath,
        streamKind: session.streamKind,
        upstreamUrl: session.upstreamUrl,
        usedStalkerhek: stalkerhekEnabled,
        usedHlsMode: hlsMode,
        hlsStrategy: session.hlsStrategy,
        useNativePlayer: Boolean(session.useNativePlayer),
        videoCodec: session.videoCodec ?? null,
        audioCodec: session.audioCodec ?? null,
        portalToken: session.portal.lastToken,
      });
      return;
    }

    const { url, portal: updatedPortal } = await createStreamLink({
      portal,
      mediaType,
      cmd,
      seriesNumber,
      streamId,
      preferM3u8: false,
    });
    const isHls = /\.m3u8?(\?|$)/i.test(url);
    const isVodFile = mediaType !== 'itv' && /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(url);
    res.json({
      playUrl: url,
      streamKind: isHls ? 'hls' : isVodFile ? 'file' : 'mpegts',
      upstreamUrl: url,
      usedStalkerhek: false,
      usedHlsMode: false,
      hlsStrategy: 'direct',
      portalToken: updatedPortal.lastToken,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resolve stream link.' });
  }
});

// StalkerHek HLS & MPEG-TS Proxy Routes
app.get('/api/stalkerhek/live/:sessionId/index.m3u8', handleIndexPlaylist);
app.get('/api/stalkerhek/live/:sessionId/sub', handleSubPlaylist);
app.get('/api/stalkerhek/live/:sessionId/seg', (req, res) => handleMediaProxy(req, res, false));
app.get('/api/stalkerhek/live/:sessionId/stream.ts', (req, res) => handleMediaProxy(req, res, true));
app.get('/api/stalkerhek/live/:sessionId/stream.mp4', (req, res) => handleMediaProxy(req, res, true));
app.get('/api/stalkerhek/live/:sessionId/transcode/index.m3u8', handleTranscodePlaylist);
app.get('/api/stalkerhek/live/:sessionId/transcode/:seg', handleTranscodeSegment);
app.delete('/api/stalkerhek/session/:sessionId', (req, res) => {
  const removed = destroyStalkerHekSession(String(req.params.sessionId || ''));
  res.json({ ok: removed });
});

// Dedicated VOD (Movies) Backend Routes — fully separated from Live TV
app.post('/api/vod/resolve', async (req, res) => {
  try {
    const directUrl = req.body?.directUrl ? String(req.body.directUrl).trim() : '';
    const portal = directUrl
      ? ((req.body?.portal || {
          id: 'direct',
          name: 'Direct',
          portalUrl: '',
          macAddress: '00:1A:79:00:00:00',
        }) as ReturnType<typeof validatePortalBody>)
      : validatePortalBody(req.body?.portal);
    const mediaType = 'vod';
    const cmd = String(req.body?.cmd || '').trim();
    const movieId = req.body?.movieId ? String(req.body.movieId) : undefined;
    const seriesNumber = req.body?.seriesNumber ? Number(req.body.seriesNumber) : undefined;
    const streamId = req.body?.streamId ? String(req.body.streamId) : undefined;
    const containerExtension = req.body?.containerExtension
      ? String(req.body.containerExtension)
      : undefined;
    const categoryId = req.body?.categoryId ? String(req.body.categoryId) : undefined;

    if (!directUrl && !cmd && !movieId) {
      res.status(400).json({ error: 'Missing VOD command or movie ID.' });
      return;
    }

    const session = await createVodSession({
      portal,
      mediaType,
      cmd,
      directUrl: directUrl || undefined,
      cachedUpstreamUrl: req.body?.cachedUpstreamUrl
        ? String(req.body.cachedUpstreamUrl).trim()
        : undefined,
      movieId,
      seriesNumber,
      streamId,
      containerExtension,
      categoryId,
      forceFresh: Boolean(req.body?.forceFresh),
    });

    const playPath = inferVodMediaPath(
      session.id,
      session.streamKind,
      session.initialUpstreamUrl,
      session.containerExtension
    );

    res.json({
      sessionId: session.id,
      playUrl: playPath,
      compatUrl: session.streamKind === 'file' ? `/api/vod/stream/${session.id}/compat.mp4` : null,
      streamKind: session.streamKind,
      upstreamUrl: session.initialUpstreamUrl,
      subtitleUrl: session.subtitleUrl
        ? `/api/vod/stream/${session.id}/subtitle.vtt`
        : null,
      usedStalkerhek: false,
      usedHlsMode: session.streamKind === 'hls',
      hlsStrategy: session.streamKind === 'hls' ? 'vod-hls' : 'vod-range-proxy',
      portalToken: session.portal.lastToken,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resolve VOD stream.' });
  }
});

app.get('/api/vod/stream/:sessionId/media', handleVodMediaProxy);
app.head('/api/vod/stream/:sessionId/media', handleVodMediaProxy);
app.get('/api/vod/stream/:sessionId/media.:ext', handleVodMediaProxy);
app.head('/api/vod/stream/:sessionId/media.:ext', handleVodMediaProxy);
app.get('/api/vod/stream/:sessionId/compat.mp4', handleVodCompatRemux);
app.get('/api/vod/stream/:sessionId/index.m3u8', (req, res) => handleVodHlsPlaylist(req, res, true));
app.get('/api/vod/stream/:sessionId/sub', (req, res) => handleVodHlsPlaylist(req, res, false));
app.get('/api/vod/stream/:sessionId/seg', handleVodHlsSegment);
app.get('/api/vod/stream/:sessionId/subtitle.vtt', handleVodSubtitleProxy);
app.delete('/api/vod/session/:sessionId', (req, res) => {
  const removed = destroyVodSession(String(req.params.sessionId || ''));
  res.json({ ok: removed });
});

// High-speed cached image proxy for portal posters & logos (LRU RAM cache, ETag, WebP, CDN downscaling)
app.get('/api/stalker/image', handleFastStalkerImageProxy);

// Matches API (Direct beIN SPORTS 1-9 Opta API + ESPN verification + football-logos.cc crests)
app.get('/api/matches', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await fetchDirectBeinTodayMatches(refresh);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ matches: data.matches, fetchedAt: data.fetchedAt });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load matches.' });
  }
});

app.get('/api/matches/status', async (_req, res) => {
  try {
    const data = await fetchLiveMatchStatuses();
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load match statuses.' });
  }
});

app.get('/api/matches/bein-schedule', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await getBeinSchedule(refresh);
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    res
      .status(502)
      .json({ error: err instanceof Error ? err.message : 'Failed to load beIN schedule.' });
  }
});

app.post('/api/matches/resolve', async (req, res) => {
  try {
    const watchUrl = String(req.body?.watchUrl || '').trim();
    const externalMatchId = req.body?.externalMatchId ? String(req.body.externalMatchId) : '';
    const matchCardId = req.body?.matchCardId ? String(req.body.matchCardId) : '';
    if (!watchUrl) {
      res.status(400).json({ error: 'Missing watchUrl.' });
      return;
    }
    const result = await resolveMatchStreams({ watchUrl, externalMatchId, matchCardId });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resolve match streams.' });
  }
});

app.get('/api/matches/proxy/:sessionId/:serverIdx/index.m3u8', handleMatchIndexPlaylist);
app.get('/api/matches/proxy/:sessionId/:serverIdx/sub', handleMatchSubPlaylist);
app.get('/api/matches/proxy/:sessionId/:serverIdx/seg', handleMatchSegmentProxy);
app.get('/api/matches/image', handleMatchImageProxy);
app.delete('/api/matches/session/:sessionId', (req, res) => {
  const removed = destroyMatchSession(String(req.params.sessionId || ''));
  res.json({ ok: removed });
});

// CORS-free M3U/M3U8 playlist fetch proxy (15 MB cap, SSRF-guarded)
const MAX_M3U_BYTES = 15 * 1024 * 1024;
app.post('/api/m3u/fetch', async (req, res) => {
  const targetUrl = String(req.body?.url || '').trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    res.status(400).json({ error: 'Valid http:// or https:// playlist URL is required.' });
    return;
  }
  try {
    await assertSafeExternalUrl(targetUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
        Accept: '*/*',
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!upstream.ok) {
      res.status(502).json({ error: `Playlist request failed (${upstream.status}).` });
      return;
    }

    const declaredLen = Number(upstream.headers.get('content-length') || 0);
    if (declaredLen > MAX_M3U_BYTES) {
      res.status(413).json({ error: 'Playlist file is too large (max 15 MB).' });
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_M3U_BYTES) {
      res.status(413).json({ error: 'Playlist file is too large (max 15 MB).' });
      return;
    }
    res.json({ content: buf.toString('utf8') });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to fetch playlist.' });
  }
});

async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ZenTV webOS server listening on http://localhost:${PORT}`);
  });
}

void start();
