import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import type { StalkerMediaType, StalkerPortal } from '../src/types.ts';
import {
  assertSafeExternalUrl,
  authenticatePortal,
  buildPortalHeaders,
  buildTokenlessHeadersForTarget,
  cleanCommandPrefix,
  extractPortalOrigin,
  getOrderedList,
  repairPlayEndpointUrl,
  sameRootDomain,
} from './stalkerEngine.ts';
import { rewriteM3u8Playlist } from './stalkerhekProxy.ts';
import {
  isPlayPhpEndpoint,
  toTokenlessPlayUrl,
  tryDecodeBase64Command,
} from '../src/lib/stalkerCompat.ts';
import {
  applyFreshTokenParamsToUrl,
  buildVodSyntheticCmdCandidates,
  computeRangeResumeAction,
  createGenerationCoalescer,
  extractVodExtension,
  isGenericVodContentType,
  isPlayPhpUrl,
  isPrematureVodEof,
  isRecoverableVodStatus,
  isSmallBoundedRange,
  isValidResolvedVodUrl,
  mimeForVodExtension,
  sniffVodMimeFromBytes,
} from './vodHelpers.ts';

/**
 * Dedicated VOD (Movies) Backend — 1:1 port of ZenTV Android's
 * `StalkerPortalClient` VOD 2-step resolver + `VodStreamProxy.kt`!
 *
 * Completely isolated from Live TV (`stalkerhekProxy.ts`):
 * - Zero live-TV watchdog heartbeats or MPEG-TS live probes.
 * - Shares hop-0 `/play/*.php` redirect resolution across concurrent Range probes so a
 *   single-use `play_token` is never consumed twice concurrently.
 * - Allows concurrent small bounded Range probes (MP4 `moov` / MKV `Cues`) + `HEAD`
 *   without HTTP 499 aborts, while cleanly handing off open-ended streams and recovering
 *   from strict 1-connection 462 limits.
 * - Sends `Connection: close` on hop 0 of `/play/*.php` and cancels 3xx bodies so redirect
 *   targets like `http://<cdn-ip>/live/play/<token>/<id>` never trigger slot exhaustion.
 * - Never caches raw `/play/*.php` URLs as resolved; caches post-redirect CDN URLs so seeks
 *   and reconnects never re-consume single-use `play_token` values.
 * - Automatic token expiry recovery on HTTP 401/403/404/410/456/458/461/462.
 * - Header profile fallback (clean browser UA <-> original portal STB headers).
 * - Non-destructive first-chunk magic-byte MIME sniffing for extensionless CDN URLs.
 * - On-demand `ffmpeg` fragmented-MP4 compat transmux (`compat.mp4`) for AC3/HEVC/AVI
 *   browser preview fallback for Web Player playback.
 */

export interface VodSession {
  id: string;
  portal: StalkerPortal;
  mediaType: Exclude<StalkerMediaType, 'itv'>;
  cmd: string;
  directOnly: boolean;
  tokenlessMode?: boolean;
  movieId?: string;
  seriesNumber?: number;
  streamId?: string;
  containerExtension?: string;
  categoryId?: string;
  initialUpstreamUrl: string;
  resolvedUpstreamUrl: string | null;
  resolveRedirectPromise: Promise<string | null> | null;
  streamKind: 'file' | 'hls';
  subtitleUrl: string | null;
  useOriginalHeaders: boolean;
  headerFallbackTried: boolean;
  lastContentType: string;
  lastTotalLength: number;
  refreshAttempts: number;
  tokenCoalescer: ReturnType<typeof createGenerationCoalescer>;
  openStreamSeq: number;
  openStreamSentHeaders: boolean;
  openAbortController: AbortController | null;
  lastActivityAt: number;
  createdAt: number;
}

const vodSessions = new Map<string, VodSession>();
const VOD_SESSION_TTL_MS = 1000 * 60 * 90; // 90 min (movies are long)
const MAX_REFRESH_ATTEMPTS = 6;
const MAX_SEAMLESS_RECONNECTS = 60;
const MAX_CONSECUTIVE_EMPTY_RECONNECTS = 5;
const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/68.0.3440.106 Safari/537.36 WebAppManager';

const TOKEN_EXPIRY_STATUSES = new Set([401, 403, 404, 410, 456, 458, 461, 462]);

function cleanupExpiredVodSessions(): void {
  const now = Date.now();
  for (const [id, session] of vodSessions.entries()) {
    if (now - session.lastActivityAt > VOD_SESSION_TTL_MS) {
      session.openAbortController?.abort();
      vodSessions.delete(id);
    }
  }
}

export function destroyVodSession(id: string): boolean {
  const session = vodSessions.get(id);
  if (!session) return false;
  session.openAbortController?.abort();
  vodSessions.delete(id);
  return true;
}

export function getVodStats() {
  cleanupExpiredVodSessions();
  return { activeVodSessions: vodSessions.size };
}

function inferVodContentType(url: string, fallbackExt?: string, secondaryUrl?: string): string {
  const ext = extractVodExtension(url, fallbackExt, secondaryUrl);
  return mimeForVodExtension(ext || 'mp4');
}

function parseByteRangeStart(rangeHeader: string | undefined): number {
  if (!rangeHeader) return 0;
  const m = rangeHeader.match(/bytes\s*=\s*(\d+)\s*-/i);
  return m ? Number(m[1]) || 0 : 0;
}

function parseContentRange(headerVal: string | null): { start: number; end: number; total: number } | null {
  if (!headerVal) return null;
  const m = headerVal.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? -1 : Number(m[3]),
  };
}

function extractSubtitleUrl(obj: Record<string, unknown>, origin: string): string | null {
  const raw = obj.subtitles || obj.subtitle || obj.subtitle_url;
  if (typeof raw === 'string' && raw.trim() && raw !== 'null') {
    const clean = raw.trim();
    if (/^https?:\/\//i.test(clean)) return clean;
    if (clean.startsWith('/') && origin) return `${origin}${clean}`;
  }
  if (Array.isArray(raw) && raw.length > 0) {
    const first = raw[0] as Record<string, unknown> | string;
    const u = typeof first === 'string' ? first : String(first?.url || first?.file || '');
    if (u && /^https?:\/\//i.test(u)) return u;
    if (u && u.startsWith('/') && origin) return `${origin}${u}`;
  }
  return null;
}

async function fetchJsonSafe(url: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  await assertSafeExternalUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = (await res.text()).trim();
    if (!text) throw new Error('Empty response');
    return JSON.parse(text) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

async function tryVodCreateLink(params: {
  portal: StalkerPortal;
  apiType: 'vod';
  cmd: string;
  seriesNumber: number;
  forcedStorage: string;
  streamId?: string;
}): Promise<{ url: string; subtitleUrl: string | null } | null> {
  const { portal, apiType, cmd, seriesNumber, forcedStorage, streamId } = params;
  if (!portal.endpointUrl || !cmd.trim()) return null;

  const qp = new URLSearchParams({
    type: apiType,
    action: 'create_link',
    cmd: cmd.trim(),
    forced_storage: forcedStorage,
    disable_ad: '0',
    download: '0',
    JsHttpRequest: '1-xml',
  });
  if (seriesNumber > 0) {
    qp.set('series', String(seriesNumber));
  }

  try {
    const parsed = await fetchJsonSafe(
      `${portal.endpointUrl}?${qp.toString()}`,
      buildPortalHeaders(portal, portal.lastToken)
    );
    const origin = extractPortalOrigin(portal.endpointUrl || portal.portalUrl);
    const jsVal = parsed.js;
    let rawLink = '';
    let playToken = '';
    let subtitleUrl: string | null = null;

    if (typeof jsVal === 'string') {
      rawLink = jsVal;
    } else if (jsVal && typeof jsVal === 'object') {
      const obj = jsVal as Record<string, unknown>;
      rawLink = String(obj.cmd || obj.url || obj.stream_url || obj.link || '').trim();
      playToken = String(obj.play_token || '').trim();
      subtitleUrl = extractSubtitleUrl(obj, origin);
    }
    if (!rawLink) {
      rawLink = String(parsed.cmd || parsed.url || '').trim();
    }
    if (!playToken) {
      playToken = String(parsed.play_token || '').trim();
    }
    if (!subtitleUrl) {
      subtitleUrl = extractSubtitleUrl(parsed, origin);
    }

    let cleaned = cleanCommandPrefix(rawLink);
    if (!cleaned) return null;

    // Decode base64 link if portal obfuscated it
    const b64 = tryDecodeBase64Command(cleaned);
    if (b64) {
      cleaned = cleanCommandPrefix(b64);
    }

    if (cleaned.startsWith('/') && origin) {
      cleaned = `${origin}${cleaned}`;
    }
    if (!/^https?:\/\//i.test(cleaned)) {
      return null;
    }
    if (playToken && !cleaned.toLowerCase().includes('play_token=')) {
      cleaned += (cleaned.includes('?') ? '&' : '?') + `play_token=${encodeURIComponent(playToken)}`;
    }
    // CRITICAL fix: repair play/movie.php & play/series.php mac, stream, and spaces!
    cleaned = repairPlayEndpointUrl(cleaned, portal.macAddress, streamId || '', false);
    if (!isValidResolvedVodUrl(cleaned)) return null;

    return { url: cleaned, subtitleUrl };
  } catch {
    return null;
  }
}

async function resolveVodTwoStepFileItems(params: {
  portal: StalkerPortal;
  categoryId?: string;
  movieId?: string;
  seriesNumber?: number;
}): Promise<{ portal: StalkerPortal; chosenCmd: string; chosenStreamId?: string }> {
  const { categoryId, movieId, seriesNumber } = params;
  let activePortal = params.portal;
  const targetMovieId = (movieId || '').trim();
  if (!targetMovieId || targetMovieId.startsWith('row_')) {
    return { portal: activePortal, chosenCmd: '' };
  }

  try {
    const { result, portal } = await getOrderedList({
      portal: activePortal,
      mediaType: 'vod',
      categoryId: categoryId || '*',
      page: 1,
      movieId: targetMovieId,
    });
    activePortal = portal;
    if (result.items.length > 0) {
      const list = result.items;
      const chosen =
        seriesNumber && seriesNumber > 0
          ? list.find((it) => it.seriesNumber === seriesNumber) || list[seriesNumber - 1] || list[0]
          : list[0];
      if (chosen) {
        const sid = chosen.streamId || chosen.id;
        const synthesized = chosen.cmd || (sid ? `/media/file_${sid}.mpg` : '');
        if (synthesized) {
          return {
            portal: activePortal,
            chosenCmd: synthesized,
            chosenStreamId: sid,
          };
        }
      }
    }
  } catch {
    // Fall through to synthetic cmd candidates
  }

  return { portal: activePortal, chosenCmd: '' };
}

/**
 * Resolves a Stalker movie URL using ZenTV's full candidate & 2-step logic.
 */
export async function resolveVodPlaybackUrl(params: {
  portal: StalkerPortal;
  mediaType: Exclude<StalkerMediaType, 'itv'>;
  cmd: string;
  movieId?: string;
  seriesNumber?: number;
  streamId?: string;
  containerExtension?: string;
  categoryId?: string;
  forceNewHandshake?: boolean;
}): Promise<{
  url: string;
  streamKind: 'file' | 'hls';
  subtitleUrl: string | null;
  portal: StalkerPortal;
}> {
  let activePortal = params.portal;
  if (params.forceNewHandshake || !activePortal.lastToken || !activePortal.endpointUrl) {
    const auth = await authenticatePortal(activePortal);
    activePortal = auth.portal;
  }

  const seriesNumber = Math.max(0, Number(params.seriesNumber || 0));
  const rawCmd = (params.cmd || '').trim();
  const candidates = new Set<string>();
  const triedCmds = new Set<string>();

  const addCmdCandidates = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    candidates.add(trimmed);
    const cleaned = cleanCommandPrefix(trimmed);
    if (cleaned) candidates.add(cleaned);
    const decoded = tryDecodeBase64Command(trimmed);
    if (decoded) {
      candidates.add(decoded);
      const decClean = cleanCommandPrefix(decoded);
      if (decClean) candidates.add(decClean);
    }
  };

  addCmdCandidates(rawCmd);

  const storageOrder = ['undefined', '0'];

  const attemptCandidates = async (p: StalkerPortal, cmdList: string[], sid?: string) => {
    for (const cand of cmdList) {
      triedCmds.add(cand);
      for (const forcedStorage of storageOrder) {
        const hit = await tryVodCreateLink({
          portal: p,
          apiType: 'vod',
          cmd: cand,
          seriesNumber,
          forcedStorage,
          streamId: sid,
        });
        if (hit && hit.url) return hit;
      }
    }
    return null;
  };

  // Step 1: Try direct cmd candidates
  let resolved = await attemptCandidates(activePortal, Array.from(candidates), params.streamId);

  // Step 2: Re-auth once and retry direct cmd candidates if needed
  if (!resolved && !params.forceNewHandshake) {
    try {
      const auth = await authenticatePortal(activePortal);
      activePortal = auth.portal;
      resolved = await attemptCandidates(activePortal, Array.from(candidates), params.streamId);
    } catch {
      // Proceed to 2-step lookup
    }
  }

  // Step 3: 2-step Movie file resolution via get_ordered_list(movie_id)
  let twoStepStreamId: string | undefined;
  if (!resolved) {
    const twoStep = await resolveVodTwoStepFileItems({
      portal: activePortal,
      categoryId: params.categoryId,
      movieId: params.movieId,
      seriesNumber,
    });
    activePortal = twoStep.portal;
    twoStepStreamId = twoStep.chosenStreamId;
    if (twoStep.chosenCmd) {
      const step2Cands = new Set<string>();
      step2Cands.add(twoStep.chosenCmd);
      const cleaned = cleanCommandPrefix(twoStep.chosenCmd);
      if (cleaned) step2Cands.add(cleaned);
      const decoded = tryDecodeBase64Command(twoStep.chosenCmd);
      if (decoded) {
        step2Cands.add(decoded);
        const decClean = cleanCommandPrefix(decoded);
        if (decClean) step2Cands.add(decClean);
      }
      resolved = await attemptCandidates(
        activePortal,
        Array.from(step2Cands),
        twoStepStreamId || params.streamId
      );
    }
  }

  // Step 3b: Synthetic Stalker/XUI command fallbacks (/media/file_<id>.mpg, base64 XUI JSON)
  if (!resolved) {
    const syntheticCands = buildVodSyntheticCmdCandidates({
      mediaType: 'vod',
      idCandidates: [twoStepStreamId, params.movieId, params.streamId],
      containerExtension: params.containerExtension,
    }).filter((c) => !triedCmds.has(c));

    if (syntheticCands.length > 0) {
      resolved = await attemptCandidates(
        activePortal,
        syntheticCands,
        twoStepStreamId || params.streamId
      );
    }
  }

  // Step 4: Final fallback — if raw cmd itself is a valid external HTTP(S) movie URL
  if (!resolved) {
    const stripped = cleanCommandPrefix(rawCmd);
    const repaired = repairPlayEndpointUrl(stripped, activePortal.macAddress, params.streamId || '', false);
    if (isValidResolvedVodUrl(repaired)) {
      resolved = {
        url: repaired,
        subtitleUrl: null,
      };
    }
  }

  if (!resolved || !resolved.url) {
    throw new Error('Portal did not return a playable VOD stream URL.');
  }

  const isHls = /\.m3u8?(\?|$)/i.test(resolved.url);
  return {
    url: resolved.url,
    streamKind: isHls ? 'hls' : 'file',
    subtitleUrl: resolved.subtitleUrl,
    portal: activePortal,
  };
}

export async function createVodSession(params: {
  portal: StalkerPortal;
  mediaType: Exclude<StalkerMediaType, 'itv'>;
  cmd: string;
  directUrl?: string;
  cachedUpstreamUrl?: string;
  movieId?: string;
  seriesNumber?: number;
  streamId?: string;
  containerExtension?: string;
  categoryId?: string;
  forceFresh?: boolean;
  tokenlessMode?: boolean;
}): Promise<VodSession> {
  cleanupExpiredVodSessions();

  const tokenlessMode = Boolean(params.tokenlessMode);
  const directClean = (params.directUrl || '').trim();
  const isDirect = Boolean(directClean && /^https?:\/\//i.test(directClean));
  const rawDecodedCmd = tokenlessMode
    ? tryDecodeBase64Command(params.cmd || '') || (params.cmd || '')
    : params.cmd || '';
  const rawCmdClean = cleanCommandPrefix(rawDecodedCmd);
  const isDirectTokenlessPlayPhp = Boolean(
    tokenlessMode &&
      !isDirect &&
      rawCmdClean &&
      isPlayPhpEndpoint(rawCmdClean) &&
      /^https?:\/\//i.test(rawCmdClean)
  );
  const cachedClean = (params.cachedUpstreamUrl || '').trim();
  const canUseCached = Boolean(
    !isDirect &&
      !tokenlessMode &&
      !params.forceFresh &&
      cachedClean &&
      isValidResolvedVodUrl(cachedClean)
  );

  let resolvedUrl: string;
  let streamKind: 'file' | 'hls';
  let subtitleUrl: string | null = null;
  let updatedPortal = params.portal;

  if (isDirect) {
    await assertSafeExternalUrl(directClean);
    resolvedUrl = repairPlayEndpointUrl(directClean, params.portal.macAddress || '', params.streamId || '', false);
    if (tokenlessMode) resolvedUrl = toTokenlessPlayUrl(resolvedUrl, params.mediaType, false);
    streamKind = /\.m3u8?(\?|$)/i.test(resolvedUrl) ? 'hls' : 'file';
  } else if (isDirectTokenlessPlayPhp) {
    await assertSafeExternalUrl(rawCmdClean);
    resolvedUrl = repairPlayEndpointUrl(rawCmdClean, params.portal.macAddress || '', params.streamId || '', false);
    resolvedUrl = toTokenlessPlayUrl(resolvedUrl, params.mediaType, false);
    streamKind = /\.m3u8?(\?|$)/i.test(resolvedUrl) ? 'hls' : 'file';
  } else if (canUseCached) {
    await assertSafeExternalUrl(cachedClean);
    resolvedUrl = repairPlayEndpointUrl(cachedClean, params.portal.macAddress || '', params.streamId || '', false);
    streamKind = /\.m3u8?(\?|$)/i.test(resolvedUrl) ? 'hls' : 'file';
  } else {
    const resolved = await resolveVodPlaybackUrl({
      portal: params.portal,
      mediaType: params.mediaType,
      cmd: params.cmd,
      movieId: params.movieId,
      seriesNumber: params.seriesNumber,
      streamId: params.streamId,
      containerExtension: params.containerExtension,
      categoryId: params.categoryId,
      forceNewHandshake: Boolean(params.forceFresh),
    });
    resolvedUrl = tokenlessMode ? toTokenlessPlayUrl(resolved.url, params.mediaType, false) : resolved.url;
    streamKind = /\.m3u8?(\?|$)/i.test(resolvedUrl) ? 'hls' : resolved.streamKind;
    subtitleUrl = resolved.subtitleUrl;
    updatedPortal = resolved.portal;
  }

  const inferredExt = extractVodExtension(resolvedUrl, params.containerExtension);
  const id = crypto.randomBytes(12).toString('hex');
  const session: VodSession = {
    id,
    portal: updatedPortal,
    mediaType: params.mediaType,
    cmd: params.cmd || directClean,
    directOnly: isDirect,
    tokenlessMode,
    movieId: params.movieId,
    seriesNumber: params.seriesNumber,
    streamId: params.streamId,
    containerExtension: inferredExt || params.containerExtension,
    categoryId: params.categoryId,
    initialUpstreamUrl: resolvedUrl,
    resolvedUpstreamUrl: null,
    resolveRedirectPromise: null,
    streamKind,
    subtitleUrl,
    useOriginalHeaders: false, // Match VodExoPlayerEngine: try clean browser headers first
    headerFallbackTried: false,
    lastContentType: mimeForVodExtension(inferredExt || 'mp4'),
    lastTotalLength: -1,
    refreshAttempts: 0,
    tokenCoalescer: createGenerationCoalescer(),
    openStreamSeq: 0,
    openStreamSentHeaders: false,
    openAbortController: null,
    lastActivityAt: Date.now(),
    createdAt: Date.now(),
  };

  vodSessions.set(id, session);
  return session;
}

function buildEffectiveVodHeaders(session: VodSession, targetUrl: string, rangeHeader?: string): Record<string, string> {
  let headers: Record<string, string>;
  if (session.tokenlessMode) {
    if (session.useOriginalHeaders && !session.directOnly) {
      headers = buildTokenlessHeadersForTarget(session.portal, targetUrl);
    } else {
      headers = {
        'User-Agent': DEFAULT_BROWSER_UA,
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      };
      if (!session.directOnly && session.portal.portalUrl) {
        const tokenless = buildTokenlessHeadersForTarget(session.portal, targetUrl);
        if (tokenless.Cookie) headers.Cookie = tokenless.Cookie;
      }
    }
  } else if (session.useOriginalHeaders && !session.directOnly) {
    headers = buildPortalHeaders(session.portal, session.portal.lastToken);
  } else {
    headers = {
      'User-Agent': DEFAULT_BROWSER_UA,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    if (!session.directOnly && session.portal.portalUrl) {
      try {
        const portalHost = new URL(session.portal.endpointUrl || session.portal.portalUrl).hostname;
        const targetHost = new URL(targetUrl).hostname;
        if (sameRootDomain(portalHost, targetHost)) {
          const portalHeaders = buildPortalHeaders(session.portal, session.portal.lastToken);
          if (portalHeaders.Referer) headers.Referer = portalHeaders.Referer;
          if (portalHeaders.Cookie) headers.Cookie = portalHeaders.Cookie;
        }
      } catch {
        // Keep clean browser headers
      }
    }
  }
  headers['Accept-Encoding'] = 'identity';
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }
  return headers;
}

async function fetchVodWithRedirects(
  startUrl: string,
  method: 'GET' | 'HEAD',
  session: VodSession,
  rangeHeader: string | undefined,
  isUsingCachedFinalUrl: boolean,
  signal: AbortSignal
): Promise<{ response: globalThis.Response; finalUrl: string; redirected: boolean }> {
  let currentUrl = startUrl;
  let initialHost = '';
  try {
    initialHost = new URL(startUrl).hostname;
  } catch {
    initialHost = '';
  }
  let baseHeaders = buildEffectiveVodHeaders(session, startUrl, rangeHeader);

  for (let hop = 0; hop <= 8; hop++) {
    await assertSafeExternalUrl(currentUrl);
    const isRedirectHop = hop > 0;
    const reqHeaders: Record<string, string> = { ...baseHeaders };

    // 1:1 VodStreamProxy.kt line 731:
    // Force Connection: close on hop 0 of /play/*.php so single-connection servers immediately free
    // the redirect slot before we connect to the post-redirect CDN IP (e.g. http://50.7.220.82/live/play/...).
    const hitPlayPhp = isPlayPhpUrl(currentUrl) || currentUrl.toLowerCase().includes('/play/');
    if (!isUsingCachedFinalUrl && !isRedirectHop && hitPlayPhp) {
      reqHeaders.Connection = 'close';
    } else {
      reqHeaders.Connection = 'keep-alive';
      reqHeaders['Cache-Control'] = 'no-cache';
      reqHeaders.Pragma = 'no-cache';
    }

    const res = await fetch(currentUrl, {
      method,
      headers: reqHeaders,
      redirect: 'manual',
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = (res.headers.get('location') || '').trim();
      // ALWAYS drain/cancel redirect body so the /play/movie.php socket closes immediately!
      try {
        await res.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      if (!loc) return { response: res, finalUrl: currentUrl, redirected: isRedirectHop };

      const nextUrl = new URL(loc, currentUrl).toString();
      const nextHost = new URL(nextUrl).hostname;
      if (initialHost && !sameRootDomain(initialHost, nextHost)) {
        // Strip portal credentials on cross-domain CDN redirects (e.g. main.light-ott.net -> 50.7.220.82)
        const stripped: Record<string, string> = {
          'User-Agent': baseHeaders['User-Agent'] || DEFAULT_BROWSER_UA,
          Accept: '*/*',
          'Accept-Language': baseHeaders['Accept-Language'] || 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
        };
        if (rangeHeader) stripped.Range = rangeHeader;
        baseHeaders = stripped;
      }
      initialHost = nextHost;
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: currentUrl, redirected: isRedirectHop };
  }
  throw new Error('Too many redirects while loading VOD stream.');
}

async function refreshVodSession(session: VodSession, failedGen?: number): Promise<boolean> {
  if (session.directOnly || session.tokenlessMode) return false;
  const targetGen = failedGen !== undefined ? failedGen : session.tokenCoalescer.getGeneration();

  return session.tokenCoalescer.runForDeadGeneration(targetGen, async () => {
    if (session.refreshAttempts >= MAX_REFRESH_ATTEMPTS) return false;
    session.refreshAttempts++;
    try {
      const resolved = await resolveVodPlaybackUrl({
        portal: session.portal,
        mediaType: session.mediaType,
        cmd: session.cmd,
        movieId: session.movieId,
        seriesNumber: session.seriesNumber,
        streamId: session.streamId,
        containerExtension: session.containerExtension,
        categoryId: session.categoryId,
        forceNewHandshake: session.refreshAttempts >= 2,
      });
      session.portal = resolved.portal;
      session.initialUpstreamUrl = resolved.url;
      session.resolvedUpstreamUrl = null;
      session.streamKind = resolved.streamKind;
      if (resolved.subtitleUrl) session.subtitleUrl = resolved.subtitleUrl;
      session.refreshAttempts = 0;
      return true;
    } catch {
      return false;
    }
  });
}

async function openVodUpstreamWithRecovery(
  session: VodSession,
  method: 'GET' | 'HEAD',
  rangeHeader: string | undefined,
  signal: AbortSignal,
  ownOpenController: AbortController | null,
  forceRefreshBeforeFirst = false
): Promise<{ response: globalThis.Response; finalUrl: string } | null> {
  let lastResult: { response: globalThis.Response; finalUrl: string } | null = null;
  let flippedOnCurrentAttempt = false;
  let didPreRefresh = false;

  for (let attempt = 1; attempt <= 6; attempt++) {
    if (signal.aborted) return null;

    if (forceRefreshBeforeFirst && !didPreRefresh && !session.directOnly && !session.tokenlessMode) {
      didPreRefresh = true;
      const deadGen = session.tokenCoalescer.getGeneration();
      await refreshVodSession(session, deadGen);
      if (signal.aborted) return null;
    }

    // Coordinate concurrent initial requests so single-use `/play/movie.php` tokens are consumed ONLY once.
    if (!session.resolvedUpstreamUrl && session.resolveRedirectPromise) {
      await session.resolveRedirectPromise.catch(() => null);
      if (signal.aborted) return null;
    }

    const gate: { release: ((url: string | null) => void) | null } = { release: null };
    if (!session.resolvedUpstreamUrl && !session.resolveRedirectPromise) {
      session.resolveRedirectPromise = new Promise<string | null>((resolve) => {
        gate.release = resolve;
      });
    }
    const clearGate = (url: string | null) => {
      if (gate.release) {
        gate.release(url);
        gate.release = null;
        session.resolveRedirectPromise = null;
      }
    };

    const seenGen = session.tokenCoalescer.getGeneration();
    const usingCached = Boolean(session.resolvedUpstreamUrl);
    const targetUrl = session.resolvedUpstreamUrl || session.initialUpstreamUrl;
    let out: { response: globalThis.Response; finalUrl: string; redirected: boolean };
    try {
      out = await fetchVodWithRedirects(targetUrl, method, session, rangeHeader, usingCached, signal);
    } catch {
      clearGate(null);
      if (signal.aborted) return null;
      if (session.resolvedUpstreamUrl && session.tokenCoalescer.getGeneration() === seenGen) {
        session.resolvedUpstreamUrl = null;
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      const didRefresh = await refreshVodSession(session, seenGen);
      if (didRefresh) continue;
      if (attempt < 6) {
        await new Promise((r) => setTimeout(r, 120 * attempt));
        continue;
      }
      return null;
    }

    const code = out.response.status;
    if ((code >= 200 && code < 300) || code === 416) {
      session.refreshAttempts = 0;
      // 1:1 VodStreamProxy.kt:
      // Cache post-redirect CDN URL (e.g. http://50.7.220.82/live/play/.../2555715) so seeks
      // NEVER re-hit play/movie.php. Never cache a raw /play/*.php endpoint as resolved.
      if (out.redirected || !isPlayPhpUrl(out.finalUrl)) {
        session.resolvedUpstreamUrl = out.finalUrl;
      }
      clearGate(session.resolvedUpstreamUrl);
      return { response: out.response, finalUrl: out.finalUrl };
    }

    clearGate(null);

    if (isRecoverableVodStatus(code) || code === 429 || code === 503) {
      lastResult = { response: out.response, finalUrl: out.finalUrl };
      try {
        await out.response.body?.cancel();
      } catch {
        // Ignore cancel errors
      }

      // If another caller already refreshed the token while we were waiting, immediately retry new token
      if (session.tokenCoalescer.getGeneration() > seenGen) {
        continue;
      }

      // If single-connection server rejected concurrent probe with 462/429/503, free any background open stream
      if (
        (code === 462 || code === 429 || code === 503) &&
        session.openAbortController &&
        session.openAbortController !== ownOpenController
      ) {
        session.openAbortController.abort();
        session.openAbortController = null;
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }

      // First: if portal rejects our UA profile (401/403) before we flipped headers,
      // flip browser UA <-> STB headers once so we don't spin through refreshes with the wrong UA!
      if (!flippedOnCurrentAttempt && !session.headerFallbackTried && !session.directOnly) {
        flippedOnCurrentAttempt = true;
        session.headerFallbackTried = true;
        session.useOriginalHeaders = !session.useOriginalHeaders;
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }

      // Next: drop stale cached CDN redirect URL and re-resolve via play/movie.php
      if (session.resolvedUpstreamUrl) {
        session.resolvedUpstreamUrl = null;
        await new Promise((r) => setTimeout(r, 80));
        continue;
      }

      // Next: silently refresh token (generation-coalesced) ONLY for dead-token statuses
      if (TOKEN_EXPIRY_STATUSES.has(code) || isRecoverableVodStatus(code)) {
        const refreshed = await refreshVodSession(session, seenGen);
        if (refreshed) {
          await new Promise((r) => setTimeout(r, 80));
          continue;
        }
      }
      return { response: out.response, finalUrl: out.finalUrl };
    }

    return { response: out.response, finalUrl: out.finalUrl };
  }

  return lastResult;
}

export async function handleVodMediaProxy(req: Request, res: Response): Promise<void> {
  const session = vodSessions.get(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('VOD session expired or not found');
    return;
  }

  const method: 'GET' | 'HEAD' = req.method === 'HEAD' ? 'HEAD' : 'GET';
  const reqRange = req.headers.range ? String(req.headers.range) : undefined;
  const reqStartOffset = parseByteRangeStart(reqRange);
  const isBoundedOrHead = method === 'HEAD' || isSmallBoundedRange(reqRange);

  const abortController = new AbortController();
  let myOpenSeq = -1;

  if (!isBoundedOrHead) {
    // Only abort a prior *already-streaming* open-ended socket cleanly so concurrent metadata
    // probes before headers never collide or emit spurious HTTP 499!
    if (session.openAbortController && session.openStreamSentHeaders) {
      session.openAbortController.abort();
      await new Promise((r) => setTimeout(r, session.resolvedUpstreamUrl ? 15 : 30));
    }
    myOpenSeq = ++session.openStreamSeq;
    session.openAbortController = abortController;
    session.openStreamSentHeaders = false;
  }

  let clientClosed = false;
  res.on('close', () => {
    clientClosed = true;
    if (!res.writableEnded) {
      abortController.abort();
    }
    if (!isBoundedOrHead && session.openAbortController === abortController) {
      session.openAbortController = null;
    }
  });

  if (clientClosed || abortController.signal.aborted) {
    return;
  }

  const initial = await openVodUpstreamWithRecovery(
    session,
    method,
    reqRange,
    abortController.signal,
    !isBoundedOrHead ? abortController : null
  );
  if (clientClosed || abortController.signal.aborted) {
    try {
      await initial?.response.body?.cancel();
    } catch {
      // Ignore
    }
    return;
  }
  if (!initial) {
    if (!res.headersSent) {
      res.status(502).send('Could not open VOD upstream stream');
    }
    return;
  }

  const { response: initResp, finalUrl } = initial;
  const code = initResp.status;
  const rawCt = initResp.headers.get('content-type') || '';
  const fallbackMime = inferVodContentType(finalUrl, session.containerExtension, session.initialUpstreamUrl);
  let contentType = isGenericVodContentType(rawCt) ? fallbackMime : rawCt;

  const contentRangeHdr = initResp.headers.get('content-range');
  const contentLengthHdr = initResp.headers.get('content-length');
  const acceptRangesHdr = initResp.headers.get('accept-ranges');

  // For GET 200/206 with a generic Content-Type (common on extensionless /live/play/<token>/<id> CDNs),
  // peek the very first chunk non-destructively to detect MKV / MP4 / AVI / HLS / MPEG-TS accurately.
  let firstChunk: Buffer | null = null;
  let initialReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  if (method === 'GET' && code >= 200 && code < 300 && initResp.body) {
    const isHtml = rawCt.toLowerCase().includes('text/html');
    if (isGenericVodContentType(rawCt) || isHtml) {
      try {
        initialReader = (initResp.body as unknown as ReadableStream<Uint8Array>).getReader();
        const peek = await initialReader.read();
        if (!peek.done && peek.value && peek.value.byteLength > 0) {
          firstChunk = Buffer.from(peek.value);
          if (isHtml) {
            const snippet = firstChunk.subarray(0, Math.min(firstChunk.length, 256)).toString('utf8').toLowerCase();
            if (snippet.includes('<html') || snippet.includes('<!doctype')) {
              try {
                await initialReader.cancel();
              } catch {
                // Ignore
              }
              if (!res.headersSent && !clientClosed) {
                res.status(502).send('Portal returned an HTML page instead of video data');
              }
              return;
            }
          }
          if (isGenericVodContentType(rawCt)) {
            contentType = sniffVodMimeFromBytes(firstChunk, fallbackMime);
          }
        }
      } catch {
        // Proceed with fallback MIME if peek fails
      }
    }
  }

  if (clientClosed || abortController.signal.aborted) {
    try {
      if (initialReader) await initialReader.cancel();
      else await initResp.body?.cancel();
    } catch {
      // Ignore
    }
    return;
  }

  if (code >= 200 && code < 300) {
    session.lastContentType = contentType;
    const parsedCr = parseContentRange(contentRangeHdr);
    if (parsedCr && parsedCr.total > 0) {
      session.lastTotalLength = parsedCr.total;
    } else if (code === 200 && contentLengthHdr) {
      const len = Number(contentLengthHdr);
      if (Number.isFinite(len) && len > 0) session.lastTotalLength = len;
    }
  }

  if (!isBoundedOrHead && session.openStreamSeq === myOpenSeq) {
    session.openStreamSentHeaders = true;
  }

  session.lastActivityAt = Date.now();
  res.status(code);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (contentLengthHdr) res.setHeader('Content-Length', contentLengthHdr);
  if (contentRangeHdr) res.setHeader('Content-Range', contentRangeHdr);
  if (acceptRangesHdr) {
    res.setHeader('Accept-Ranges', acceptRangesHdr);
  } else if (code === 206 || session.lastTotalLength > 0) {
    res.setHeader('Accept-Ranges', 'bytes');
  }

  if (method === 'HEAD' || code < 200 || code >= 300 || (!initResp.body && !firstChunk)) {
    try {
      if (initialReader) await initialReader.cancel();
      else await initResp.body?.cancel();
    } catch {
      // Ignore
    }
    res.end();
    return;
  }

  const initParsedCr = parseContentRange(contentRangeHdr);
  const startOffset = code === 206 ? (initParsedCr ? initParsedCr.start : reqStartOffset) : 0;
  const expectedTotalBytes = contentLengthHdr
    ? Number(contentLengthHdr)
    : initParsedCr && initParsedCr.end >= initParsedCr.start
      ? initParsedCr.end - initParsedCr.start + 1
      : -1;
  const canResume =
    code === 206 || session.lastTotalLength > 0 || (acceptRangesHdr || '').toLowerCase().includes('bytes');

  // Flush the peeked first chunk before pumping the remainder of the stream
  let streamedBytes = 0;
  if (firstChunk && firstChunk.length > 0 && !clientClosed && !abortController.signal.aborted) {
    streamedBytes += firstChunk.length;
    res.write(firstChunk);
  }

  // Pump remaining bytes from the initial reader (if peeked) before any reconnect loop
  if (initialReader) {
    let readerErrored = false;
    try {
      while (!clientClosed && !abortController.signal.aborted) {
        const { done, value } = await initialReader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = Buffer.from(value);
        streamedBytes += buf.length;
        session.lastActivityAt = Date.now();
        if (!res.write(buf)) {
          await new Promise<void>((resolve) => {
            res.once('drain', resolve);
            abortController.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }
      }
    } catch {
      readerErrored = true;
    } finally {
      try {
        initialReader.releaseLock();
      } catch {
        // Ignore
      }
    }

    if (
      !clientClosed &&
      !abortController.signal.aborted &&
      canResume &&
      isPrematureVodEof({
        streamedBytes,
        startOffset,
        expectedTotalBytes,
        knownFileTotal: session.lastTotalLength,
        streamErrored: readerErrored,
      })
    ) {
      // Fall through to seamless exact-byte reconnect loop below
    } else {
      if (!res.writableEnded) res.end();
      return;
    }
  }

  // Pipe stream with silent exact-byte resume + generation-coalesced token refresh on drop/premature EOF
  let currentResp: globalThis.Response | null = initialReader ? null : initResp;
  let currentSkipBytes = 0;
  let reconnects = 0;
  let consecutiveEmpty = 0;
  let lastLegBytes = streamedBytes;

  while (!clientClosed && !abortController.signal.aborted) {
    if (!currentResp || !currentResp.body) {
      if (expectedTotalBytes > 0 && streamedBytes >= expectedTotalBytes) break;
      if (!canResume || reconnects >= MAX_SEAMLESS_RECONNECTS || consecutiveEmpty >= MAX_CONSECUTIVE_EMPTY_RECONNECTS) {
        break;
      }
      reconnects++;
      const nextOffset = startOffset + streamedBytes;
      // Only force a fresh token if the previous reconnect attempt received zero bytes
      // (indicating the cached CDN URL/token is truly dead, not just a transient network reset).
      const forceFreshToken = lastLegBytes === 0 && reconnects > 1;
      const retry = await openVodUpstreamWithRecovery(
        session,
        'GET',
        `bytes=${nextOffset}-`,
        abortController.signal,
        !isBoundedOrHead ? abortController : null,
        forceFreshToken
      );
      if (!retry) {
        consecutiveEmpty++;
        lastLegBytes = 0;
        continue;
      }
      const resumeAction = computeRangeResumeAction({
        nextOffset,
        upstreamStatus: retry.response.status,
        contentRange: retry.response.headers.get('content-range'),
      });
      if (!resumeAction.valid) {
        try {
          await retry.response.body?.cancel();
        } catch {
          // Ignore
        }
        consecutiveEmpty++;
        lastLegBytes = 0;
        break;
      }
      currentResp = retry.response;
      currentSkipBytes = resumeAction.skipBytes;
    }

    const nodeStream = Readable.fromWeb(currentResp.body as unknown as import('stream/web').ReadableStream);
    let streamErrored = false;
    let bytesThisLeg = 0;
    let skipRemaining = currentSkipBytes;

    await new Promise<void>((resolve) => {
      const onData = (chunk: Buffer) => {
        let slice = chunk;
        if (skipRemaining > 0) {
          if (slice.length <= skipRemaining) {
            skipRemaining -= slice.length;
            return;
          }
          slice = slice.subarray(skipRemaining);
          skipRemaining = 0;
        }
        if (slice.length === 0) return;
        bytesThisLeg += slice.length;
        streamedBytes += slice.length;
        session.lastActivityAt = Date.now();
        if (!res.write(slice)) {
          nodeStream.pause();
          res.once('drain', () => nodeStream.resume());
        }
      };
      const onEnd = () => resolve();
      const onErr = () => {
        streamErrored = true;
        resolve();
      };
      nodeStream.on('data', onData);
      nodeStream.once('end', onEnd);
      nodeStream.once('error', onErr);
      abortController.signal.addEventListener(
        'abort',
        () => {
          nodeStream.destroy();
          resolve();
        },
        { once: true }
      );
    });

    currentResp = null;
    currentSkipBytes = 0;
    lastLegBytes = bytesThisLeg;
    if (bytesThisLeg > 0) {
      consecutiveEmpty = 0;
    } else {
      consecutiveEmpty++;
    }

    if (clientClosed || abortController.signal.aborted) break;
    if (expectedTotalBytes > 0 && streamedBytes >= expectedTotalBytes) break;
    if (
      !canResume ||
      !isPrematureVodEof({
        streamedBytes,
        startOffset,
        expectedTotalBytes,
        knownFileTotal: session.lastTotalLength,
        streamErrored,
      })
    ) {
      break;
    }
    if (reconnects >= MAX_SEAMLESS_RECONNECTS || consecutiveEmpty >= MAX_CONSECUTIVE_EMPTY_RECONNECTS) {
      break;
    }
  }

  if (!res.writableEnded) {
    res.end();
  }
}

function getVodBasePrefix(_req: Request, sessionId: string): { sub: string; seg: string } {
  // Always use root-relative paths so reverse-proxied HTTPS previews never hit mixed-content errors
  return {
    sub: `/api/vod/stream/${sessionId}/sub?url=`,
    seg: `/api/vod/stream/${sessionId}/seg?url=`,
  };
}

function probeLocalVodCodecs(inputUrl: string): Promise<{ vcodec: string; acodec: string }> {
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', inputUrl],
      { timeout: 8000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ vcodec: '', acodec: '' });
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            streams?: Array<{ codec_type?: string; codec_name?: string }>;
          };
          const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
          const v = streams.find((s) => s.codec_type === 'video')?.codec_name?.toLowerCase() || '';
          const a = streams.find((s) => s.codec_type === 'audio')?.codec_name?.toLowerCase() || '';
          resolve({ vcodec: v, acodec: a });
        } catch {
          resolve({ vcodec: '', acodec: '' });
        }
      }
    );
  });
}

/**
 * On-demand fragmented MP4 transmuxer/transcoder for web browser preview (Android Chrome / Desktop)
 * when native <video> cannot decode MKV/AVI/HEVC/AC3/EAC3 directly.
 * Uses local proxy loop (`127.0.0.1`) so tokens/redirects remain managed by the session.
 */
export async function handleVodCompatRemux(req: Request, res: Response): Promise<void> {
  const session = vodSessions.get(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('VOD session expired or not found');
    return;
  }

  const localPort = req.socket?.localPort || Number(process.env.PORT || 3000);
  const ext = (session.containerExtension || extractVodExtension(session.initialUpstreamUrl) || 'mp4').replace(
    /^\./,
    ''
  );
  const safeExt = ext === 'm3u8' || ext === 'm3u' ? 'mp4' : ext;
  const inputUrl = `http://127.0.0.1:${localPort}/api/vod/stream/${session.id}/media.${safeExt}`;
  const startSec = Math.max(0, Number(req.query.start || 0) || 0);

  let codecs = { vcodec: '', acodec: '' };
  try {
    codecs = await probeLocalVodCodecs(inputUrl);
  } catch {
    // Fallback to safe remux defaults
  }

  if (req.socket?.destroyed || res.writableEnded) return;

  const args: string[] = ['-hide_banner', '-loglevel', 'error'];
  if (startSec > 0) {
    args.push('-ss', String(startSec));
  }
  args.push('-i', inputUrl, '-map', '0:v:0', '-map', '0:a:0?');

  if (!codecs.vcodec || codecs.vcodec === 'h264') {
    args.push('-c:v', 'copy');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p');
  }

  if (codecs.acodec === 'aac') {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  }

  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

  session.lastActivityAt = Date.now();
  const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });

  let sentHeader = false;
  let closed = false;

  const killFfmpeg = () => {
    closed = true;
    try {
      if (!ff.killed) ff.kill('SIGKILL');
    } catch {
      // Ignore
    }
  };

  res.on('close', killFfmpeg);
  ff.stderr.on('data', () => {
    // Drain stderr so ffmpeg never blocks on pipe buffer
  });

  ff.stdout.on('data', (chunk: Buffer) => {
    if (closed) return;
    if (!sentHeader) {
      sentHeader = true;
      res.status(200);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    session.lastActivityAt = Date.now();
    if (!res.write(chunk)) {
      ff.stdout.pause();
      res.once('drain', () => {
        if (!closed) ff.stdout.resume();
      });
    }
  });

  ff.on('error', () => {
    if (!sentHeader && !res.headersSent) {
      res.status(502).send('Failed to start VOD compatibility stream');
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  ff.on('close', () => {
    if (!sentHeader && !res.headersSent && !closed) {
      res.status(502).send('Unable to remux VOD stream');
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

export async function handleVodHlsPlaylist(req: Request, res: Response, isIndex: boolean): Promise<void> {
  const session = vodSessions.get(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('VOD session expired');
    return;
  }
  const target = isIndex ? session.initialUpstreamUrl : String(req.query.url || '');
  if (!target) {
    res.status(400).send('Missing playlist url');
    return;
  }

  const controller = new AbortController();
  const seenGen = session.tokenCoalescer.getGeneration();
  try {
    let { response, finalUrl } = await fetchVodWithRedirects(
      target,
      'GET',
      session,
      undefined,
      false,
      controller.signal
    );
    let text = response.ok ? await response.text() : '';
    if ((!response.ok || !/^#EXTM3U/i.test(text.trim())) && isIndex) {
      const ok = await refreshVodSession(session, seenGen);
      if (ok) {
        ({ response, finalUrl } = await fetchVodWithRedirects(
          session.initialUpstreamUrl,
          'GET',
          session,
          undefined,
          false,
          controller.signal
        ));
        text = response.ok ? await response.text() : '';
      }
    }
    if (!response.ok || !/^#EXTM3U/i.test(text.trim())) {
      res.status(response.ok ? 502 : response.status).send('Invalid VOD playlist');
      return;
    }
    session.lastActivityAt = Date.now();
    const { sub, seg } = getVodBasePrefix(req, session.id);
    const rewritten = rewriteM3u8Playlist(text, finalUrl, sub, seg);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).send(rewritten);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'VOD HLS error');
  }
}

export async function handleVodHlsSegment(req: Request, res: Response): Promise<void> {
  const session = vodSessions.get(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('VOD session expired');
    return;
  }
  const target = String(req.query.url || '');
  if (!target) {
    res.status(400).send('Missing segment url');
    return;
  }
  const rangeHdr = req.headers.range ? String(req.headers.range) : undefined;
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    const seenGen = session.tokenCoalescer.getGeneration();
    let { response } = await fetchVodWithRedirects(
      target,
      'GET',
      session,
      rangeHdr,
      true,
      controller.signal
    );
    // Silent generation-coalesced token refresh for HLS movie segments on expiry
    if (!response.ok && isRecoverableVodStatus(response.status) && !controller.signal.aborted) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore
      }
      const refreshed = await refreshVodSession(session, seenGen);
      if (refreshed && !controller.signal.aborted) {
        const retriedUrl = applyFreshTokenParamsToUrl(target, session.initialUpstreamUrl);
        ({ response } = await fetchVodWithRedirects(
          retriedUrl,
          'GET',
          session,
          rangeHdr,
          false,
          controller.signal
        ));
      }
    }
    if (!response.ok || !response.body) {
      res.status(response.status || 502).end();
      return;
    }
    session.lastActivityAt = Date.now();
    res.status(response.status);
    res.setHeader('Access-Control-Allow-Origin', '*');
    const ct = response.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    const cl = response.headers.get('content-length');
    if (cl) res.setHeader('Content-Length', cl);
    Readable.fromWeb(response.body as unknown as import('stream/web').ReadableStream).pipe(res);
  } catch {
    if (!res.headersSent) res.status(502).end();
  }
}

export async function handleVodSubtitleProxy(req: Request, res: Response): Promise<void> {
  const session = vodSessions.get(String(req.params.sessionId || ''));
  const target = String(req.query.url || (session ? session.subtitleUrl || '' : '')).trim();
  if (!target) {
    res.status(404).end();
    return;
  }
  try {
    await assertSafeExternalUrl(target);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const upstream = await fetch(target, {
      headers: { 'User-Agent': DEFAULT_BROWSER_UA },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!upstream.ok) {
      res.status(upstream.status).end();
      return;
    }
    let body = await upstream.text();
    // Auto-convert SRT to WebVTT for native HTML5 <track> support in Chromium 68
    if (!body.trimStart().startsWith('WEBVTT')) {
      body =
        'WEBVTT\n\n' +
        body.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).send(body);
  } catch {
    res.status(502).end();
  }
}
