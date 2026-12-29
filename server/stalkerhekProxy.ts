import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import type { StalkerMediaType, StalkerPortal } from '../src/types.ts';
import {
  assertSafeExternalUrl,
  buildPortalHeaders,
  createStreamLink,
  sameRootDomain,
  sendWatchdogHeartbeat,
} from './stalkerEngine.ts';
import {
  createHttpsToHttpCache,
  isEligibleForHttpsFallback,
  rewriteHttpsToHttp,
  shouldFallbackHttpsToHttp,
} from '../src/lib/stalkerCompat.ts';
import { parseTsStreamCodecs, type TsCodecInfo } from '../src/lib/tsCodecSniff.ts';

const httpsFallbackCache = createHttpsToHttpCache();

let cachedFfmpegAvailable: boolean | null = null;
function isFfmpegAvailable(): boolean {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  const dirs = ['/usr/bin', '/usr/local/bin', '/bin'];
  for (const d of dirs) {
    if (fs.existsSync(path.join(d, 'ffmpeg'))) {
      cachedFfmpegAvailable = true;
      return true;
    }
  }
  cachedFfmpegAvailable = false;
  return false;
}

export interface StalkerHekSession {
  id: string;
  portal: StalkerPortal;
  mediaType: StalkerMediaType;
  cmd: string;
  seriesNumber?: number;
  streamId?: string;
  hlsMode: boolean;
  stalkerhekEnabled: boolean;
  upstreamUrl: string;
  streamKind: 'hls' | 'mpegts' | 'file';
  hlsStrategy: string;
  initialPlaylistText?: string;
  initialPlaylistUrl?: string;
  initialPlaylistExpiresAt?: number;
  lastActivityAt: number;
  lastLinkRefreshedAt: number;
  refreshPromise?: Promise<boolean>;
  watchdogTimer?: NodeJS.Timeout;
  videoCodec?: string | null;
  audioCodec?: string | null;
  useNativePlayer?: boolean;
  transcodeDir?: string;
  transcodeProcess?: ChildProcess;
  transcodeActive?: boolean;
  createdAt: number;
}

const sessions = new Map<string, StalkerHekSession>();
const hostStrategyCache = new Map<string, string>();
const SESSION_TTL_MS = 1000 * 60 * 60; // 1 hour idle cleanup
const LINK_REFRESH_COOLDOWN_MS = 2_000;
const TOKEN_EXPIRED_STATUSES = new Set([401, 403, 404, 410, 458]);

export function applyFreshTokenParams(targetUrl: string, freshUrl: string): string {
  try {
    const target = new URL(targetUrl);
    const fresh = new URL(freshUrl);
    if (!sameRootDomain(target.hostname, fresh.hostname)) return targetUrl;
    const tokenKeys = new Set([
      'token',
      'play_token',
      'sig',
      'signature',
      'exp',
      'expires',
      'key',
      'hash',
      'md5',
      'st',
      'e',
      'h',
      'auth',
      't',
    ]);
    let changed = false;
    fresh.searchParams.forEach((value, key) => {
      const lk = key.toLowerCase();
      if (tokenKeys.has(lk) || target.searchParams.has(key)) {
        if (target.searchParams.get(key) !== value) {
          target.searchParams.set(key, value);
          changed = true;
        }
      }
    });
    return changed ? target.toString() : targetUrl;
  } catch {
    return targetUrl;
  }
}

function cleanupTranscodeResources(session: StalkerHekSession): void {
  if (session.transcodeProcess) {
    try {
      session.transcodeProcess.kill('SIGKILL');
    } catch {
      // Process already exited
    }
    session.transcodeProcess = undefined;
  }
  session.transcodeActive = false;
  if (session.transcodeDir) {
    const dir = session.transcodeDir;
    session.transcodeDir = undefined;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastActivityAt > SESSION_TTL_MS) {
      if (session.watchdogTimer) clearInterval(session.watchdogTimer);
      cleanupTranscodeResources(session);
      sessions.delete(id);
    }
  }
}

function splitUrlParts(rawUrl: string) {
  const hashIdx = rawUrl.indexOf('#');
  const withoutFrag = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  const fragment = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
  const qIdx = withoutFrag.indexOf('?');
  const basePath = qIdx >= 0 ? withoutFrag.slice(0, qIdx) : withoutFrag;
  const query = qIdx >= 0 ? withoutFrag.slice(qIdx + 1) : '';
  return { basePath, query, fragment };
}

function parseQuery(query: string): Array<[string, string]> {
  if (!query) return [];
  return query
    .split('&')
    .filter(Boolean)
    .map((seg) => {
      const eq = seg.indexOf('=');
      return eq >= 0 ? [seg.slice(0, eq), seg.slice(eq + 1)] : [seg, ''];
    });
}

function setQueryParam(pairs: Array<[string, string]>, key: string, value: string): string {
  let replaced = false;
  const next = pairs.map(([k, v]) => {
    if (k.toLowerCase() === key.toLowerCase()) {
      replaced = true;
      return `${k}=${value}`;
    }
    return v ? `${k}=${v}` : k;
  });
  if (!replaced) next.push(`${key}=${value}`);
  return next.join('&');
}

export function buildHlsCandidates(rawUrl: string): Array<{ url: string; strategy: string }> {
  const { basePath, query, fragment } = splitUrlParts(rawUrl);
  const pairs = parseQuery(query);
  const out: Array<{ url: string; strategy: string }> = [];
  const seen = new Set<string>();

  const push = (url: string, strategy: string) => {
    if (!seen.has(url)) {
      seen.add(url);
      out.push({ url, strategy });
    }
  };

  push(rawUrl, 'original');

  const formatKeys = ['extension', 'output', 'format', 'type', 'container', 'mode', 'protocol'];
  for (const key of formatKeys) {
    if (pairs.some(([k]) => k.toLowerCase() === key)) {
      const values = ['type', 'mode', 'protocol'].includes(key) ? ['hls', 'm3u8'] : ['m3u8', 'hls'];
      for (const val of values) {
        push(`${basePath}?${setQueryParam(pairs, key, val)}${fragment}`, `replace:${key}=${val}`);
      }
    }
  }

  // .ts -> .m3u8 path swap
  if (/\.ts$/i.test(basePath)) {
    const qPart = query ? `?${query}` : '';
    push(`${basePath.replace(/\.ts$/i, '.m3u8')}${qPart}${fragment}`, 'path:.ts->.m3u8');
  } else if (!/\.m3u8?$/i.test(basePath) && !basePath.endsWith('/') && !/\.php$/i.test(basePath)) {
    const qPart = query ? `?${query}` : '';
    push(`${basePath}.m3u8${qPart}${fragment}`, 'path:+.m3u8');
  }

  // Common append parameters (extension, output, format, type)
  for (const [key, val] of [
    ['extension', 'm3u8'],
    ['output', 'm3u8'],
    ['format', 'm3u8'],
    ['type', 'hls'],
  ] as const) {
    push(`${basePath}?${setQueryParam(pairs, key, val)}${fragment}`, `append:${key}=${val}`);
  }

  return out;
}

function classifyBuffer(buf: Uint8Array): 'hls' | 'mpegts' | 'invalid' | 'unknown' {
  if (!buf.length) return 'unknown';
  // Raw MPEG-TS starts with sync byte 0x47 every 188 bytes
  if (buf[0] === 0x47 && (buf.length < 189 || buf[188] === 0x47)) {
    return 'mpegts';
  }
  const text = Buffer.from(buf.slice(0, Math.min(buf.length, 1024)))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (!text) return 'unknown';
  if (
    /^#EXTM3U/i.test(text) ||
    /#EXT-X-STREAM-INF/i.test(text) ||
    /#EXT-X-TARGETDURATION/i.test(text) ||
    /#EXTINF:/i.test(text)
  ) {
    return 'hls';
  }
  if (/^<!doctype|^<html|^\{/i.test(text)) {
    return 'invalid';
  }
  return 'unknown';
}

export async function fetchWithSafeRedirects(
  targetUrl: string,
  baseHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 20_000,
  maxRedirects = 5,
  externalSignal?: AbortSignal
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = targetUrl;
  let initialHost = new URL(targetUrl).hostname;
  let headers: Record<string, string> = {
    ...baseHeaders,
    ...extraHeaders,
    'Accept-Encoding': 'identity',
  };

  for (let i = 0; i <= maxRedirects; i++) {
    if (externalSignal?.aborted) {
      throw new Error('Request aborted');
    }
    await assertSafeExternalUrl(currentUrl);
    const parsedCur = new URL(currentUrl);
    const curHost = parsedCur.hostname.toLowerCase();
    const canFallback = isEligibleForHttpsFallback(currentUrl);
    let targetFetchUrl = currentUrl;
    let usingDowngraded = false;

    if (canFallback && httpsFallbackCache.isDowngraded(curHost)) {
      const httpUrl = rewriteHttpsToHttp(currentUrl);
      if (httpUrl) {
        targetFetchUrl = httpUrl;
        usingDowngraded = true;
      }
    }

    const doSingleFetch = async (urlToFetch: string, perAttemptTimeoutMs: number) => {
      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const timer = setTimeout(() => controller.abort(), perAttemptTimeoutMs);
      try {
        return await fetch(urlToFetch, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      }
    };

    let res: globalThis.Response;
    try {
      res = await doSingleFetch(
        targetFetchUrl,
        canFallback && !usingDowngraded ? Math.min(timeoutMs, 3500) : timeoutMs
      );
    } catch (err) {
      if (usingDowngraded) {
        // Cached HTTP failed — clear host and retry original HTTPS once
        httpsFallbackCache.clearHost(curHost);
        try {
          res = await doSingleFetch(currentUrl, timeoutMs);
          targetFetchUrl = currentUrl;
        } catch {
          throw err;
        }
      } else if (canFallback && shouldFallbackHttpsToHttp(err)) {
        const httpUrl = rewriteHttpsToHttp(currentUrl);
        if (!httpUrl) throw err;
        try {
          res = await doSingleFetch(httpUrl, Math.min(timeoutMs, 5000));
          targetFetchUrl = httpUrl;
          httpsFallbackCache.markDowngraded(curHost);
        } catch (httpErr) {
          if (!shouldFallbackHttpsToHttp(httpErr)) {
            httpsFallbackCache.markDowngraded(curHost);
            throw httpErr;
          }
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return { response: res, finalUrl: targetFetchUrl };
      const nextUrl = new URL(loc, targetFetchUrl).toString();
      const nextHost = new URL(nextUrl).hostname;
      if (!sameRootDomain(initialHost, nextHost)) {
        // Strip portal credentials on cross-domain CDN redirects (StalkerHek rule)
        const sanitized: Record<string, string> = {
          Accept: '*/*',
          'Accept-Encoding': 'identity',
        };
        if (headers['User-Agent']) sanitized['User-Agent'] = headers['User-Agent'];
        if (headers['X-User-Agent']) sanitized['X-User-Agent'] = headers['X-User-Agent'];
        if (headers.Range) sanitized.Range = headers.Range;
        headers = sanitized;
      }
      initialHost = nextHost;
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: targetFetchUrl };
  }

  throw new Error('Too many redirects while resolving stream.');
}

function revertToTsIfLivePlay(rawUrl: string): string {
  const lower = rawUrl.toLowerCase();
  if (!lower.includes('/play/live.php')) return rawUrl;
  const { basePath, query, fragment } = splitUrlParts(rawUrl);
  if (!query) return rawUrl;
  const pairs = parseQuery(query);
  let changed = false;
  const rebuilt = pairs.map(([k, v]) => {
    if (k.toLowerCase() === 'extension' && (v.toLowerCase() === 'm3u8' || v.toLowerCase() === 'hls')) {
      changed = true;
      return `${k}=ts`;
    }
    return v ? `${k}=${v}` : k;
  });
  return changed ? `${basePath}?${rebuilt.join('&')}${fragment}` : rawUrl;
}

const MAX_INITIAL_PLAYLIST_BYTES = 262_144;
const INITIAL_PLAYLIST_CACHE_TTL_MS = 10_000;

interface ProbeOutcome {
  kind: 'hls' | 'mpegts' | 'invalid' | 'unknown';
  finalUrl: string;
  strategy: string;
  status: number;
  tokenExpired: boolean;
  playlistText?: string;
}

export interface ResolvedBestStream {
  url: string;
  streamKind: 'hls' | 'mpegts' | 'file';
  strategy: string;
  initialPlaylistText?: string;
  initialPlaylistUrl?: string;
  tokenExpired?: boolean;
}

function isValidM3u8Text(text: string): boolean {
  const cleaned = text.replace(/^\uFEFF/, '').trimStart();
  return /^#EXTM3U/i.test(cleaned) || /#EXT-X-TARGETDURATION|#EXT-X-STREAM-INF|#EXTINF:/i.test(cleaned);
}

export async function readProbeOrPlaylist(
  response: globalThis.Response,
  timeoutMs = 3_500
): Promise<{ kind: 'hls' | 'mpegts' | 'invalid' | 'unknown'; playlistText?: string }> {
  if (!response.body) return { kind: 'unknown' };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let detectedKind: 'hls' | 'mpegts' | 'invalid' | 'unknown' | null = null;
  let completedPlaylist = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const readLoop = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          if (detectedKind === 'hls') completedPlaylist = true;
          break;
        }
        if (!value || !value.length) continue;
        chunks.push(value);
        total += value.length;

        if (!detectedKind) {
          if (total >= 189 && chunks[0][0] === 0x47) {
            detectedKind = 'mpegts';
            break;
          }
          const preview = Buffer.concat(chunks, Math.min(total, 1024));
          const cls = classifyBuffer(preview);
          if (cls === 'mpegts' || cls === 'invalid') {
            detectedKind = cls;
            break;
          }
          if (cls === 'hls') {
            detectedKind = 'hls';
            // Keep reading so small M3U8 playlists finish in 1 RTT without opening a second socket
            continue;
          }
          if (total >= 2048) {
            detectedKind = cls;
            break;
          }
        } else if (detectedKind === 'hls' && total >= MAX_INITIAL_PLAYLIST_BYTES) {
          break;
        }
      }
    })();

    const deadline = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        void reader.cancel().catch(() => {});
        reject(new Error('Probe read timed out'));
      }, timeoutMs);
    });

    await Promise.race([readLoop, deadline]);
  } catch {
    // Return partial sample classification if timed out
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    await reader.cancel().catch(() => {});
  }

  if (total <= 0) return { kind: 'unknown' };
  const fullBuf = Buffer.concat(chunks);
  const kind = detectedKind || classifyBuffer(fullBuf.subarray(0, Math.min(fullBuf.length, 2048)));
  if (kind === 'hls' && completedPlaylist && total < MAX_INITIAL_PLAYLIST_BYTES) {
    const fullText = fullBuf.toString('utf8');
    if (isValidM3u8Text(fullText)) {
      return { kind: 'hls', playlistText: fullText };
    }
  }
  return { kind };
}

async function probeHlsCandidate(
  candidate: { url: string; strategy: string },
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ProbeOutcome> {
  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(
      candidate.url,
      headers,
      {},
      timeoutMs,
      5,
      signal
    );
    if (TOKEN_EXPIRED_STATUSES.has(response.status)) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      return {
        kind: 'invalid',
        finalUrl,
        strategy: candidate.strategy,
        status: response.status,
        tokenExpired: true,
      };
    }
    if (!response.ok || !response.body) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      return {
        kind: 'invalid',
        finalUrl,
        strategy: candidate.strategy,
        status: response.status,
        tokenExpired: false,
      };
    }
    const sampled = await readProbeOrPlaylist(response, Math.min(timeoutMs, 3_200));
    return {
      kind: sampled.kind,
      finalUrl,
      strategy: candidate.strategy,
      status: response.status,
      tokenExpired: false,
      playlistText: sampled.playlistText,
    };
  } catch {
    return {
      kind: 'invalid',
      finalUrl: candidate.url,
      strategy: candidate.strategy,
      status: 0,
      tokenExpired: false,
    };
  }
}

async function raceFallbackHlsCandidates(
  candidates: Array<{ url: string; strategy: string }>,
  headers: Record<string, string>,
  timeoutMs = 4_500
): Promise<{ hlsWinner: ProbeOutcome | null; confirmedTsUrl: string | null }> {
  if (!candidates.length) return { hlsWinner: null, confirmedTsUrl: null };
  const batchController = new AbortController();
  return new Promise((resolve) => {
    let remaining = candidates.length;
    let settled = false;
    let confirmedTsUrl: string | null = null;

    candidates.forEach((candidate) => {
      void probeHlsCandidate(candidate, headers, timeoutMs, batchController.signal).then((out) => {
        if (settled) return;
        if (out.kind === 'hls') {
          settled = true;
          batchController.abort();
          resolve({ hlsWinner: out, confirmedTsUrl });
          return;
        }
        if (out.kind === 'mpegts' && !confirmedTsUrl) {
          confirmedTsUrl = out.finalUrl;
        }
        remaining--;
        if (remaining <= 0) {
          settled = true;
          resolve({ hlsWinner: null, confirmedTsUrl });
        }
      });
    });
  });
}

export async function resolveBestStreamUrl(
  rawUrl: string,
  portal: StalkerPortal,
  mediaType: StalkerMediaType,
  hlsMode: boolean
): Promise<ResolvedBestStream> {
  const lowerPath = rawUrl.split('?')[0].toLowerCase();
  if (mediaType !== 'itv' && /\.(mp4|mkv|avi|mov|webm)$/i.test(lowerPath)) {
    return { url: rawUrl, streamKind: 'file', strategy: 'direct-vod' };
  }

  if (/\.m3u8?(\?|$)/i.test(rawUrl) && !hlsMode) {
    return { url: rawUrl, streamKind: 'hls', strategy: 'native-m3u8' };
  }

  const headers = buildPortalHeaders(portal, portal.lastToken);
  if (!hlsMode || mediaType !== 'itv') {
    if (/\.m3u8?(\?|$)/i.test(rawUrl)) {
      return { url: rawUrl, streamKind: 'hls', strategy: 'direct-m3u8' };
    }
    return {
      url: rawUrl,
      streamKind: mediaType === 'itv' ? 'mpegts' : 'file',
      strategy: 'direct-ts',
    };
  }

  let parsedOrigin = '';
  try {
    parsedOrigin = new URL(rawUrl).origin;
  } catch {
    parsedOrigin = '';
  }
  const cachedStrategy = parsedOrigin ? hostStrategyCache.get(parsedOrigin) : undefined;
  let candidates = buildHlsCandidates(rawUrl);
  if (cachedStrategy) {
    const preferred = candidates.filter((c) => c.strategy === cachedStrategy);
    const rest = candidates.filter((c) => c.strategy !== cachedStrategy);
    candidates = [...preferred, ...rest];
  }
  candidates = candidates.slice(0, 6);

  let confirmedTsUrl: string | null = null;
  let sawTokenExpired = false;

  if (candidates.length > 0) {
    const primary = await probeHlsCandidate(candidates[0], headers, 4_500);
    if (primary.kind === 'hls') {
      if (parsedOrigin) hostStrategyCache.set(parsedOrigin, primary.strategy);
      return {
        url: primary.finalUrl,
        streamKind: 'hls',
        strategy: primary.strategy,
        initialPlaylistText: primary.playlistText,
        initialPlaylistUrl: primary.finalUrl,
      };
    }
    if (primary.kind === 'mpegts') {
      confirmedTsUrl = primary.finalUrl;
    }
    if (primary.tokenExpired) {
      sawTokenExpired = true;
      // Fast-fail auth/token expiration on primary candidate (401/403/410/458) so cachedHint refreshes immediately
      if (primary.status === 401 || primary.status === 403 || primary.status === 410 || primary.status === 458) {
        return {
          url: revertToTsIfLivePlay(rawUrl),
          streamKind: 'mpegts',
          strategy: 'fallback-mpegts',
          tokenExpired: true,
        };
      }
    }

    const rest = candidates.slice(1, 5);
    if (rest.length > 0) {
      const raced = await raceFallbackHlsCandidates(rest, headers, 4_500);
      if (raced.hlsWinner) {
        if (parsedOrigin) hostStrategyCache.set(parsedOrigin, raced.hlsWinner.strategy);
        return {
          url: raced.hlsWinner.finalUrl,
          streamKind: 'hls',
          strategy: raced.hlsWinner.strategy,
          initialPlaylistText: raced.hlsWinner.playlistText,
          initialPlaylistUrl: raced.hlsWinner.finalUrl,
        };
      }
      if (!confirmedTsUrl && raced.confirmedTsUrl) {
        confirmedTsUrl = raced.confirmedTsUrl;
      }
    }
  }

  // CRITICAL: if HLS probing failed, fall back to a working MPEG-TS URL rather than leaving extension=m3u8
  return {
    url: confirmedTsUrl || revertToTsIfLivePlay(rawUrl),
    streamKind: 'mpegts',
    strategy: confirmedTsUrl ? 'confirmed-mpegts' : 'fallback-mpegts',
    tokenExpired: sawTokenExpired && !confirmedTsUrl,
  };
}

export function rewriteM3u8Playlist(
  playlistText: string,
  basePlaylistUrl: string,
  proxySubPrefix: string,
  proxySegPrefix: string
): string {
  const lines = playlistText.split(/\r?\n/);
  const out: string[] = [];
  let expectVariantPlaylist = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      if (/^#EXT-X-STREAM-INF/i.test(trimmed)) {
        expectVariantPlaylist = true;
      }
      // Rewrite URI="..." attributes inside EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA, etc.
      const rewritten = trimmed.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
        try {
          const abs = new URL(rawUri, basePlaylistUrl).toString();
          const isPlaylist = /\.m3u8?(\?|$)/i.test(abs);
          const prefix = isPlaylist ? proxySubPrefix : proxySegPrefix;
          return `URI="${prefix}${encodeURIComponent(abs)}"`;
        } catch {
          return _match;
        }
      });
      out.push(rewritten);
      continue;
    }

    // Media segment or child playlist line
    try {
      const abs = new URL(trimmed, basePlaylistUrl).toString();
      const isPlaylist = expectVariantPlaylist || /\.m3u8?(\?|$)/i.test(abs);
      expectVariantPlaylist = false;
      const prefix = isPlaylist ? proxySubPrefix : proxySegPrefix;
      out.push(`${prefix}${encodeURIComponent(abs)}`);
    } catch {
      expectVariantPlaylist = false;
      out.push(line);
    }
  }

  return out.join('\n');
}

export async function createStalkerHekSession(params: {
  portal: StalkerPortal;
  mediaType: StalkerMediaType;
  cmd: string;
  seriesNumber?: number;
  streamId?: string;
  hlsMode: boolean;
  stalkerhekEnabled: boolean;
  cachedUpstreamUrl?: string;
}): Promise<StalkerHekSession> {
  cleanupExpiredSessions();

  const effectiveStalkerhek = Boolean(params.stalkerhekEnabled);
  const cachedHint = (params.cachedUpstreamUrl || '').trim();
  const canUseCached =
    /^https?:\/\//i.test(cachedHint) &&
    !/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|\/|$)/i.test(cachedHint);

  let updatedPortal = params.portal;
  let resolved: ResolvedBestStream;

  if (canUseCached) {
    const cachedResolved = await resolveBestStreamUrl(
      cachedHint,
      updatedPortal,
      params.mediaType,
      params.hlsMode
    );
    const shouldRefreshCached =
      cachedResolved.tokenExpired ||
      (cachedResolved.strategy === 'fallback-mpegts' && params.mediaType === 'itv');
    if (!shouldRefreshCached) {
      resolved = cachedResolved;
    } else {
      const linkRes = await createStreamLink({
        portal: params.portal,
        mediaType: params.mediaType,
        cmd: params.cmd,
        seriesNumber: params.seriesNumber,
        streamId: params.streamId,
        preferM3u8: params.hlsMode,
      });
      updatedPortal = linkRes.portal;
      resolved = await resolveBestStreamUrl(
        linkRes.url,
        updatedPortal,
        params.mediaType,
        params.hlsMode
      );
    }
  } else {
    const linkRes = await createStreamLink({
      portal: params.portal,
      mediaType: params.mediaType,
      cmd: params.cmd,
      seriesNumber: params.seriesNumber,
      streamId: params.streamId,
      preferM3u8: params.hlsMode,
    });
    updatedPortal = linkRes.portal;
    resolved = await resolveBestStreamUrl(
      linkRes.url,
      updatedPortal,
      params.mediaType,
      params.hlsMode
    );
  }

  const id = crypto.randomBytes(12).toString('hex');
  const session: StalkerHekSession = {
    id,
    portal: updatedPortal,
    mediaType: params.mediaType,
    cmd: params.cmd,
    seriesNumber: params.seriesNumber,
    streamId: params.streamId,
    hlsMode: params.hlsMode,
    stalkerhekEnabled: effectiveStalkerhek,
    upstreamUrl: resolved.url,
    streamKind: resolved.streamKind,
    hlsStrategy: resolved.strategy,
    initialPlaylistText: resolved.initialPlaylistText,
    initialPlaylistUrl: resolved.initialPlaylistUrl,
    initialPlaylistExpiresAt: resolved.initialPlaylistText
      ? Date.now() + INITIAL_PLAYLIST_CACHE_TTL_MS
      : undefined,
    lastActivityAt: Date.now(),
    lastLinkRefreshedAt: 0,
    createdAt: Date.now(),
  };

  if (effectiveStalkerhek) {
    // Active watchdog heartbeat every 15s using latest session.portal token;
    // proactively refreshes the stream link/token if the portal rejects the heartbeat.
    session.watchdogTimer = setInterval(() => {
      void sendWatchdogHeartbeat(session.portal).then((status) => {
        if (status !== null && (status === 401 || status === 403 || status === 458)) {
          void refreshSessionLinkIfNeeded(session);
        }
      });
    }, 15_000);
    session.watchdogTimer.unref?.();
  }

  sessions.set(id, session);

  // Fast PMT/audio-layer probe for live streams: catches HEVC/MP2/AC-3/MPEG-2 streams
  // that stall hls.js MSE forever and transparently transcodes via ffmpeg when available.
  if (params.mediaType === 'itv' && (resolved.streamKind === 'hls' || resolved.streamKind === 'mpegts')) {
    try {
      const codecInfo = await probeLiveStreamCodecs(session);
      if (codecInfo) {
        session.videoCodec = codecInfo.videoCodec;
        session.audioCodec = codecInfo.audioCodec;
        if (codecInfo.needsBrowserTranscode) {
          if (isFfmpegAvailable()) {
            const ok = await startFfmpegLiveTranscode(session, codecInfo);
            if (ok) {
              session.streamKind = 'hls';
              session.hlsStrategy = codecInfo.needsVideoTranscode ? 'ffmpeg-av-transcode' : 'ffmpeg-audio-remux';
              session.useNativePlayer = false;
            } else {
              session.useNativePlayer = true;
            }
          } else {
            session.useNativePlayer = true;
          }
        }
      }
    } catch {
      // Non-fatal: fall through to standard proxy path
    }
  }

  return session;
}

export function getStalkerHekSession(id: string): StalkerHekSession | undefined {
  return sessions.get(id);
}

export function destroyStalkerHekSession(id: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  if (session.watchdogTimer) clearInterval(session.watchdogTimer);
  cleanupTranscodeResources(session);
  sessions.delete(id);
  return true;
}

export function getStalkerHekStats() {
  cleanupExpiredSessions();
  return {
    activeSessions: sessions.size,
    cachedHostStrategies: hostStrategyCache.size,
  };
}

async function refreshSessionLinkIfNeeded(session: StalkerHekSession): Promise<boolean> {
  if (session.refreshPromise) {
    return session.refreshPromise;
  }
  if (session.lastLinkRefreshedAt > 0 && Date.now() - session.lastLinkRefreshedAt < LINK_REFRESH_COOLDOWN_MS) {
    return false;
  }
  session.refreshPromise = (async () => {
    try {
      const { url, portal } = await createStreamLink({
        portal: session.portal,
        mediaType: session.mediaType,
        cmd: session.cmd,
        seriesNumber: session.seriesNumber,
        streamId: session.streamId,
        preferM3u8: session.hlsMode,
      });
      const resolved = await resolveBestStreamUrl(url, portal, session.mediaType, session.hlsMode);
      session.portal = portal;
      session.upstreamUrl = resolved.url;
      session.streamKind = resolved.streamKind;
      session.hlsStrategy = resolved.strategy;
      session.initialPlaylistText = resolved.initialPlaylistText;
      session.initialPlaylistUrl = resolved.initialPlaylistUrl;
      session.initialPlaylistExpiresAt = resolved.initialPlaylistText
        ? Date.now() + INITIAL_PLAYLIST_CACHE_TTL_MS
        : undefined;
      session.lastLinkRefreshedAt = Date.now();
      return true;
    } catch {
      return false;
    } finally {
      session.refreshPromise = undefined;
    }
  })();
  return session.refreshPromise;
}

function getBasePrefix(req: Request, sessionId: string): { sub: string; seg: string } {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
  const origin = `${proto}://${host}`;
  return {
    sub: `${origin}/api/stalkerhek/live/${sessionId}/sub?url=`,
    seg: `${origin}/api/stalkerhek/live/${sessionId}/seg?url=`,
  };
}

export async function handleIndexPlaylist(req: Request, res: Response): Promise<void> {
  const session = getStalkerHekSession(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('StalkerHek session expired or not found');
    return;
  }

  // Fast path: serve the already-downloaded initial playlist captured during stream probing (eliminates 2nd upstream GET)
  if (
    session.initialPlaylistText &&
    session.initialPlaylistExpiresAt &&
    Date.now() <= session.initialPlaylistExpiresAt &&
    isValidM3u8Text(session.initialPlaylistText)
  ) {
    const cachedText = session.initialPlaylistText;
    const baseUrl = session.initialPlaylistUrl || session.upstreamUrl;
    session.initialPlaylistText = undefined;
    session.initialPlaylistUrl = undefined;
    session.initialPlaylistExpiresAt = undefined;
    session.lastActivityAt = Date.now();
    const { sub, seg } = getBasePrefix(req, session.id);
    const rewritten = rewriteM3u8Playlist(cachedText, baseUrl, sub, seg);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).send(rewritten);
    return;
  }
  session.initialPlaylistText = undefined;
  session.initialPlaylistUrl = undefined;
  session.initialPlaylistExpiresAt = undefined;

  let result: { response: globalThis.Response; finalUrl: string };
  let text = '';
  try {
    result = await fetchWithSafeRedirects(
      session.upstreamUrl,
      buildMediaHeadersForTarget(session, session.upstreamUrl)
    );
    if (result.response.ok) {
      text = await result.response.text();
    }
    if (!result.response.ok || !isValidM3u8Text(text)) {
      const shouldRefresh =
        TOKEN_EXPIRED_STATUSES.has(result.response.status) || !isValidM3u8Text(text);
      if (shouldRefresh) {
        const refreshed = await refreshSessionLinkIfNeeded(session);
        if (refreshed) {
          result = await fetchWithSafeRedirects(
            session.upstreamUrl,
            buildMediaHeadersForTarget(session, session.upstreamUrl)
          );
          if (result.response.ok) {
            text = await result.response.text();
          }
        }
      }
    }
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Upstream fetch failed');
    return;
  }

  if (!result.response.ok || !isValidM3u8Text(text)) {
    res.status(result.response.ok ? 502 : result.response.status).send('Upstream returned an invalid playlist');
    return;
  }

  session.lastActivityAt = Date.now();
  const { sub, seg } = getBasePrefix(req, session.id);
  const rewritten = rewriteM3u8Playlist(text, result.finalUrl, sub, seg);

  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).send(rewritten);
}

function buildMediaHeadersForTarget(
  session: StalkerHekSession,
  targetUrl: string,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  let samePortalHost = true;
  try {
    const portalHost = new URL(session.portal.endpointUrl || session.portal.portalUrl).hostname;
    const targetHost = new URL(targetUrl).hostname;
    if (portalHost && targetHost) {
      samePortalHost = sameRootDomain(portalHost, targetHost);
    }
  } catch {
    samePortalHost = false;
  }

  if (samePortalHost) {
    return {
      ...buildPortalHeaders(session.portal, session.portal.lastToken),
      ...extraHeaders,
    };
  }
  const portalHeaders = buildPortalHeaders(session.portal, session.portal.lastToken);
  return {
    'User-Agent': portalHeaders['User-Agent'],
    Accept: '*/*',
    ...extraHeaders,
  };
}

export async function handleSubPlaylist(req: Request, res: Response): Promise<void> {
  const session = getStalkerHekSession(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('Session not found');
    return;
  }
  const targetUrl = String(req.query.url || '');
  if (!targetUrl) {
    res.status(400).send('Missing url parameter');
    return;
  }

  try {
    let { response, finalUrl } = await fetchWithSafeRedirects(
      targetUrl,
      buildMediaHeadersForTarget(session, targetUrl)
    );
    let text = response.ok ? await response.text() : '';
    if (!response.ok || !isValidM3u8Text(text)) {
      const shouldRefresh = TOKEN_EXPIRED_STATUSES.has(response.status) || !isValidM3u8Text(text);
      if (shouldRefresh) {
        const refreshed = await refreshSessionLinkIfNeeded(session);
        if (refreshed) {
          const retryTarget = applyFreshTokenParams(targetUrl, session.upstreamUrl);
          ({ response, finalUrl } = await fetchWithSafeRedirects(
            retryTarget,
            buildMediaHeadersForTarget(session, retryTarget)
          ));
          text = response.ok ? await response.text() : '';
          if (!response.ok || !isValidM3u8Text(text)) {
            ({ response, finalUrl } = await fetchWithSafeRedirects(
              session.upstreamUrl,
              buildMediaHeadersForTarget(session, session.upstreamUrl)
            ));
            text = response.ok ? await response.text() : '';
          }
        }
      }
    }
    if (!response.ok) {
      res.status(response.status).send('Upstream sub-playlist error');
      return;
    }
    if (!isValidM3u8Text(text)) {
      res.status(502).send('Upstream returned invalid sub-playlist');
      return;
    }
    session.lastActivityAt = Date.now();
    const { sub, seg } = getBasePrefix(req, session.id);
    const rewritten = rewriteM3u8Playlist(text, finalUrl, sub, seg);

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).send(rewritten);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Sub-playlist proxy error');
  }
}

export async function handleMediaProxy(req: Request, res: Response, forceSessionUrl = false): Promise<void> {
  const session = getStalkerHekSession(String(req.params.sessionId || ''));
  if (!session) {
    res.status(404).send('Session not found');
    return;
  }
  const targetUrl = forceSessionUrl ? session.upstreamUrl : String(req.query.url || '');
  if (!targetUrl) {
    res.status(400).send('Missing url parameter');
    return;
  }

  const extraHeaders: Record<string, string> = {};
  if (req.headers.range) {
    extraHeaders.Range = String(req.headers.range);
  }

  try {
    let { response } = await fetchWithSafeRedirects(
      targetUrl,
      buildMediaHeadersForTarget(session, targetUrl),
      extraHeaders,
      30_000
    );
    if (TOKEN_EXPIRED_STATUSES.has(response.status)) {
      const refreshed = await refreshSessionLinkIfNeeded(session);
      const retryUrl = forceSessionUrl
        ? session.upstreamUrl
        : applyFreshTokenParams(targetUrl, session.upstreamUrl);
      if (refreshed || retryUrl !== targetUrl) {
        ({ response } = await fetchWithSafeRedirects(
          retryUrl,
          buildMediaHeadersForTarget(session, retryUrl),
          extraHeaders,
          30_000
        ));
      }
    }

    if (!response.ok || !response.body) {
      res.status(response.status || 502).send('Upstream media error');
      return;
    }

    session.lastActivityAt = Date.now();
    res.status(response.status);
    res.setHeader('Access-Control-Allow-Origin', '*');
    const contentType = response.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

    const nodeStream = Readable.fromWeb(response.body as unknown as import('stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send(err instanceof Error ? err.message : 'Media proxy error');
    }
  }
}

const MAX_CODEC_PROBE_BYTES = 131_072; // 128 KB is plenty for PAT + PMT + first audio PES frame

async function readFirstBytes(
  response: globalThis.Response,
  maxBytes: number,
  timeoutMs = 2_800
): Promise<Uint8Array | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const readWork = (async () => {
      while (total < maxBytes) {
        const { value, done } = await reader.read();
        if (done || !value || !value.length) break;
        const take = Math.min(value.length, maxBytes - total);
        chunks.push(take === value.length ? value : value.subarray(0, take));
        total += take;
      }
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('probe timeout')), timeoutMs);
    });
    await Promise.race([readWork, timeout]);
  } catch {
    // Return partial bytes collected so far
  } finally {
    if (timer) clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
  if (total < TS_MIN_SNIFF_BYTES) return null;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

const TS_MIN_SNIFF_BYTES = 376;

function extractFirstMediaSegmentUrl(playlistText: string, baseUrl: string): string | null {
  const lines = playlistText.split(/\r?\n/);
  let nextIsSubPlaylist = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (/^#EXT-X-STREAM-INF/i.test(line)) nextIsSubPlaylist = true;
      continue;
    }
    if (nextIsSubPlaylist || /\.m3u8?(\?|$)/i.test(line)) {
      nextIsSubPlaylist = false;
      continue;
    }
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

async function probeLiveStreamCodecs(session: StalkerHekSession): Promise<TsCodecInfo | null> {
  let probeUrl = session.upstreamUrl;
  if (session.streamKind === 'hls') {
    let text = session.initialPlaylistText || '';
    let baseUrl = session.initialPlaylistUrl || session.upstreamUrl;
    if (!text) {
      try {
        const fetched = await fetchWithSafeRedirects(
          session.upstreamUrl,
          buildMediaHeadersForTarget(session, session.upstreamUrl),
          {},
          3_500
        );
        if (fetched.response.ok) {
          text = await fetched.response.text();
          baseUrl = fetched.finalUrl;
          session.initialPlaylistText = text;
          session.initialPlaylistUrl = baseUrl;
          session.initialPlaylistExpiresAt = Date.now() + INITIAL_PLAYLIST_CACHE_TTL_MS;
        }
      } catch {
        return null;
      }
    }
    const segUrl = extractFirstMediaSegmentUrl(text, baseUrl);
    if (!segUrl) return null;
    probeUrl = segUrl;
  }

  try {
    const { response } = await fetchWithSafeRedirects(
      probeUrl,
      buildMediaHeadersForTarget(session, probeUrl),
      { Range: `bytes=0-${MAX_CODEC_PROBE_BYTES - 1}` },
      3_500
    );
    if (!response.ok) return null;
    const sample = await readFirstBytes(response, MAX_CODEC_PROBE_BYTES, 2_800);
    if (!sample) return null;
    const info = parseTsStreamCodecs(sample);
    if (!info.videoCodec && !info.audioCodec) return null;
    return info;
  } catch {
    return null;
  }
}

async function waitForFirstTranscodeSegment(playlistPath: string, timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(playlistPath)) {
        const content = fs.readFileSync(playlistPath, 'utf8');
        if (/#EXTINF:/i.test(content)) {
          return true;
        }
      }
    } catch {
      // Wait and retry
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return false;
}

async function startFfmpegLiveTranscode(
  session: StalkerHekSession,
  codecInfo: TsCodecInfo
): Promise<boolean> {
  try {
    await assertSafeExternalUrl(session.upstreamUrl);
  } catch {
    return false;
  }

  const outDir = path.join(os.tmpdir(), `zentv-tc-${session.id}`);
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch {
    return false;
  }
  const playlistPath = path.join(outDir, 'index.m3u8');
  const segPattern = path.join(outDir, 'seg_%04d.ts');

  const portalHeaders = buildPortalHeaders(session.portal, session.portal.lastToken);
  const ua = portalHeaders['User-Agent'] || 'Mozilla/5.0';

  const args: string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-user_agent',
    ua,
    '-reconnect',
    '1',
    '-reconnect_streamed',
    '1',
    '-reconnect_delay_max',
    '3',
    '-i',
    session.upstreamUrl,
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
  ];

  if (codecInfo.needsVideoTranscode) {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '18',
      '-g',
      '50',
      '-sc_threshold',
      '0'
    );
  } else {
    args.push('-c:v', 'copy');
  }

  if (codecInfo.audioCodec === 'aac') {
    args.push('-c:a', 'copy');
  } else {
    args.push(
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ac',
      '2',
      '-ar',
      '48000'
    );
  }

  args.push(
    '-f',
    'hls',
    '-hls_time',
    '2',
    '-hls_list_size',
    '6',
    '-hls_flags',
    'delete_segments+append_list+omit_endlist',
    '-hls_segment_filename',
    segPattern,
    playlistPath
  );

  let proc: ChildProcess;
  try {
    proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    try {
      fs.rmSync(outDir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
    return false;
  }

  session.transcodeDir = outDir;
  session.transcodeProcess = proc;
  session.transcodeActive = true;

  proc.on('exit', () => {
    if (session.transcodeProcess === proc) {
      session.transcodeProcess = undefined;
      session.transcodeActive = false;
    }
  });
  proc.on('error', () => {
    if (session.transcodeProcess === proc) {
      session.transcodeProcess = undefined;
      session.transcodeActive = false;
    }
  });

  const ready = await waitForFirstTranscodeSegment(playlistPath, 8_500);
  if (!ready || !sessions.has(session.id)) {
    cleanupTranscodeResources(session);
    return false;
  }
  return true;
}

export function handleTranscodePlaylist(req: Request, res: Response): void {
  const session = getStalkerHekSession(String(req.params.sessionId || ''));
  if (!session || !session.transcodeDir) {
    res.status(404).send('Transcode session not found');
    return;
  }
  const playlistPath = path.join(session.transcodeDir, 'index.m3u8');
  if (!fs.existsSync(playlistPath)) {
    res.status(503).send('Transcode playlist not ready');
    return;
  }
  session.lastActivityAt = Date.now();
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).send(fs.readFileSync(playlistPath, 'utf8'));
}

export function handleTranscodeSegment(req: Request, res: Response): void {
  const session = getStalkerHekSession(String(req.params.sessionId || ''));
  if (!session || !session.transcodeDir) {
    res.status(404).send('Transcode session not found');
    return;
  }
  const seg = String(req.params.seg || '');
  if (!/^[a-zA-Z0-9._-]+\.(ts|m4s|mp4)$/.test(seg)) {
    res.status(400).send('Invalid segment name');
    return;
  }
  const baseDir = path.resolve(session.transcodeDir);
  const fullPath = path.resolve(baseDir, seg);
  if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).send('Segment not found');
    return;
  }
  session.lastActivityAt = Date.now();
  res.setHeader('Content-Type', 'video/mp2t');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Access-Control-Allow-Origin', '*');
  fs.createReadStream(fullPath).pipe(res);
}
