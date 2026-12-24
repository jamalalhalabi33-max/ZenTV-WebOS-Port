import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { assertSafeExternalUrl, buildPortalHeaders } from './stalkerEngine.ts';
import { optimizePosterUrl } from '../src/lib/posterOptimizer.ts';

interface CachedImageEntry {
  buffer: Buffer;
  contentType: string;
  etag: string;
  cachedAt: number;
}

const MAX_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB bounded LRU RAM cache
const MAX_CACHE_ENTRIES = 450;
const MAX_SINGLE_IMAGE_BYTES = 3 * 1024 * 1024; // Skip caching huge >3 MB raw assets
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 min negative cache (1:1 TvImageLoader.kt)
const POSITIVE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min RAM TTL
const IMAGE_FETCH_TIMEOUT_MS = 5500;

const imageCache = new Map<string, CachedImageEntry>();
const failedCache = new Map<string, number>();
const inflightFetches = new Map<string, Promise<CachedImageEntry | null>>();
let totalCacheBytes = 0;

function evictIfNeeded(incomingBytes: number): void {
  while (
    imageCache.size >= MAX_CACHE_ENTRIES ||
    totalCacheBytes + incomingBytes > MAX_CACHE_BYTES
  ) {
    const oldestKey = imageCache.keys().next().value;
    if (!oldestKey) break;
    const entry = imageCache.get(oldestKey);
    if (entry) {
      totalCacheBytes -= entry.buffer.length;
    }
    imageCache.delete(oldestKey);
  }
}

function setCachedImage(key: string, entry: CachedImageEntry): void {
  if (entry.buffer.length > MAX_SINGLE_IMAGE_BYTES) return;
  const existing = imageCache.get(key);
  if (existing) {
    totalCacheBytes -= existing.buffer.length;
    imageCache.delete(key);
  }
  evictIfNeeded(entry.buffer.length);
  imageCache.set(key, entry);
  totalCacheBytes += entry.buffer.length;
}

function getCachedImage(key: string): CachedImageEntry | null {
  const entry = imageCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > POSITIVE_CACHE_TTL_MS) {
    totalCacheBytes -= entry.buffer.length;
    imageCache.delete(key);
    return null;
  }
  // Touch key for LRU freshness
  imageCache.delete(key);
  imageCache.set(key, entry);
  return entry;
}

function isRecentlyFailed(key: string): boolean {
  const ts = failedCache.get(key);
  if (!ts) return false;
  if (Date.now() - ts > NEGATIVE_CACHE_TTL_MS) {
    failedCache.delete(key);
    return false;
  }
  return true;
}

function markFailed(key: string): void {
  if (failedCache.size > 600) {
    const oldest = failedCache.keys().next().value;
    if (oldest) failedCache.delete(oldest);
  }
  failedCache.set(key, Date.now());
}

function isLikelyHtmlBytes(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const head = buf.subarray(0, Math.min(buf.length, 64)).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{"error');
}

function sendEntry(req: Request, res: Response, entry: CachedImageEntry): void {
  res.setHeader('Content-Type', entry.contentType);
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.setHeader('ETag', entry.etag);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.headers['if-none-match'] === entry.etag) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Length', String(entry.buffer.length));
  res.status(200).end(entry.buffer);
}

/**
 * Pure-Node, Chromium 68/webOS ARM-safe high-speed image proxy:
 * - Rewrites oversized CDN poster URLs (e.g. TMDB original/w780/w500 -> w342)
 * - Negotiates WebP when upstream supports it
 * - Bounded 48 MB LRU memory cache + ETag 304 support
 * - Deduplicates concurrent fetches for the same URL
 * - 5-minute negative cache prevents dead portal hosts from stalling scrolling
 */
export async function handleFastStalkerImageProxy(req: Request, res: Response): Promise<void> {
  const rawTargetUrl = String(req.query.url || '').trim();
  if (!rawTargetUrl) {
    res.status(400).end();
    return;
  }

  const kind = String(req.query.kind || 'poster') === 'logo' ? 'logo' : 'poster';
  const targetUrl = optimizePosterUrl(rawTargetUrl, kind);
  const cacheKey = targetUrl;

  const hit = getCachedImage(cacheKey);
  if (hit) {
    sendEntry(req, res, hit);
    return;
  }

  if (isRecentlyFailed(cacheKey)) {
    res.status(404).end();
    return;
  }

  let task = inflightFetches.get(cacheKey);
  if (!task) {
    task = (async (): Promise<CachedImageEntry | null> => {
      try {
        await assertSafeExternalUrl(targetUrl);
        const mac = String(req.query.mac || '00:1A:79:00:00:00');
        const baseHeaders = buildPortalHeaders({
          macAddress: mac,
          portalUrl: targetUrl,
          endpointUrl: null,
          lastToken: null,
          stbModel: 'MAG420',
        });
        baseHeaders.Accept = 'image/webp,image/apng,image/*,*/*;q=0.8';

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
        const upstream = await fetch(targetUrl, {
          headers: baseHeaders,
          redirect: 'follow',
          signal: controller.signal,
        }).finally(() => clearTimeout(timer));

        if (!upstream.ok) {
          markFailed(cacheKey);
          return null;
        }
        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (contentType && !contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
          markFailed(cacheKey);
          return null;
        }

        const rawArrayBuf = await upstream.arrayBuffer();
        const buffer = Buffer.from(rawArrayBuf);
        if (buffer.length === 0 || isLikelyHtmlBytes(buffer)) {
          markFailed(cacheKey);
          return null;
        }

        const resolvedType = contentType.startsWith('image/') ? contentType.split(';')[0] : 'image/jpeg';
        const etag = `"${crypto.createHash('md5').update(buffer).digest('hex').slice(0, 16)}"`;
        const entry: CachedImageEntry = {
          buffer,
          contentType: resolvedType,
          etag,
          cachedAt: Date.now(),
        };
        setCachedImage(cacheKey, entry);
        return entry;
      } catch {
        markFailed(cacheKey);
        return null;
      } finally {
        inflightFetches.delete(cacheKey);
      }
    })();
    inflightFetches.set(cacheKey, task);
  }

  const entry = await task;
  if (!entry) {
    if (!res.headersSent) res.status(404).end();
    return;
  }
  sendEntry(req, res, entry);
}
