/**
 * Pure, zero-dependency VOD redirect, extension hint, validation, and byte-sniffing helpers.
 * Mirrors ZenTV Android's `VodStreamProxy.kt` & `StalkerPortalClient.kt` VOD handling so
 * Stalker/XUI redirects like:
 *   http://portal/play/movie.php?mac=...&stream=2555715.mkv&play_token=...&type=movie
 *     -> 302 http://cdn-ip/live/play/<base64>/2555715
 * resolve cleanly with the true container MIME type, zero socket leaks, and zero mixed content.
 */

const ALLOWED_EXTS = new Set(['mkv', 'mp4', 'webm', 'avi', 'mov', 'ts', 'm3u8', 'm3u', 'mpd']);

export function isPlayPhpUrl(rawUrl: string): boolean {
  const lower = (rawUrl || '').toLowerCase();
  return (
    lower.includes('/play/live.php') ||
    lower.includes('/play/movie.php') ||
    lower.includes('/play/series.php') ||
    (lower.includes('/play/') && lower.includes('.php'))
  );
}

/**
 * Validates that a candidate playback URL returned by Stalker `create_link` is usable:
 * - Must be http(s)://
 * - Must not be placeholder localhost/127.0.0.1 (some portals return `ffrt http://localhost/...` until 2-step lookup)
 * - Must not be a /play/*.php endpoint with an empty `play_token=` or empty `stream=`
 */
export function isValidResolvedVodUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      return false;
    }
    if (isPlayPhpUrl(trimmed)) {
      const hasEmptyToken = /[?&]play_token=(?:&|$)/i.test(trimmed);
      const hasEmptyStream = /[?&]stream=(?:&|$)/i.test(trimmed);
      if (hasEmptyToken || hasEmptyStream) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds fallback Stalker/XUI command strings (2-step /media/file_<id>.mpg, /media/<id>.mpg,
 * ffrt localhost, and XUI base64 JSON payload) matching `StalkerPortalClient.kt`.
 */
export function buildVodSyntheticCmdCandidates(params: {
  mediaType?: 'vod';
  idCandidates: Array<string | undefined>;
  containerExtension?: string;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const t = val.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  };

  const ext = (params.containerExtension || 'mp4').trim().replace(/^\./, '') || 'mp4';

  for (const rawId of params.idCandidates) {
    const cleanId = (rawId || '').trim();
    if (!cleanId || cleanId.startsWith('row_') || cleanId.includes('://')) {
      continue;
    }
    add(`/media/file_${cleanId}.mpg`);
    add(`/media/${cleanId}.mpg`);
    add(`ffrt http://localhost/movie/${cleanId}`);

    // XUI / Ministra base64 JSON command format
    const numericOrStr = /^\d+$/.test(cleanId) ? Number(cleanId) : cleanId;
    const xuiPayload = JSON.stringify({
      type: 'movie',
      stream_id: numericOrStr,
      stream_source: null,
      target_container: [ext],
    });
    add(Buffer.from(xuiPayload, 'utf8').toString('base64'));
  }

  return out;
}

/**
 * Identifies small bounded Range probes (e.g. `bytes=0-65535` or small MOOV/Cue reads <= 2 MB)
 * so concurrent Chromium metadata reads are never treated as full-stream seeks.
 */
export function isSmallBoundedRange(rangeHeader: string | undefined): boolean {
  if (!rangeHeader) return false;
  const m = rangeHeader.match(/bytes\s*=\s*(\d+)\s*-\s*(\d+)/i);
  if (!m) return false;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return false;
  return end - start + 1 <= 2 * 1024 * 1024;
}

export function extractExtFromPath(value: string): string {
  const clean = (value || '').split('?')[0].split('#')[0].trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot >= clean.length - 1) return '';
  const ext = clean.slice(dot + 1).replace(/[^a-z0-9]/g, '');
  return ALLOWED_EXTS.has(ext) ? ext : '';
}

export function extractVodExtension(
  rawUrl: string,
  fallbackExt?: string,
  secondaryUrl?: string
): string {
  // 1. Explicit containerExtension metadata if valid
  if (fallbackExt) {
    const cleaned = fallbackExt.trim().toLowerCase().replace(/^\./, '');
    if (ALLOWED_EXTS.has(cleaned)) return cleaned;
  }

  // 2. Check path and query params (e.g. stream=2555715.mkv) on primary then secondary URL
  const urls = [rawUrl, secondaryUrl || ''];
  for (const candidate of urls) {
    if (!candidate) continue;
    const pathExt = extractExtFromPath(candidate);
    if (pathExt) return pathExt;
    try {
      const parsed = new URL(candidate);
      for (const key of ['stream', 'file', 'name', 'extension', 'ext', 'container_extension', 'format']) {
        const val = parsed.searchParams.get(key);
        if (!val) continue;
        const lowerVal = val.trim().toLowerCase().replace(/^\./, '');
        if (ALLOWED_EXTS.has(lowerVal)) return lowerVal;
        const qExt = extractExtFromPath(val);
        if (qExt) return qExt;
      }
    } catch {
      const m = candidate.match(/[?&](?:stream|file|extension|ext|format)=[^&#]*?\.([a-z0-9]{2,4})(?:[&#]|$)/i);
      if (m && ALLOWED_EXTS.has(m[1].toLowerCase())) {
        return m[1].toLowerCase();
      }
    }
  }

  return '';
}

export function mimeForVodExtension(ext: string): string {
  const e = (ext || '').toLowerCase().replace(/^\./, '');
  if (e === 'm3u8' || e === 'm3u') return 'application/vnd.apple.mpegurl';
  if (e === 'mkv') return 'video/x-matroska';
  if (e === 'webm') return 'video/webm';
  if (e === 'avi') return 'video/x-msvideo';
  if (e === 'mov') return 'video/quicktime';
  if (e === 'ts') return 'video/mp2t';
  if (e === 'mpd') return 'application/dash+xml';
  return 'video/mp4';
}

export function isGenericVodContentType(rawContentType: string | null | undefined): boolean {
  const ct = (rawContentType || '').split(';')[0].trim().toLowerCase();
  if (!ct) return true;
  return (
    ct === 'application/octet-stream' ||
    ct === 'binary/octet-stream' ||
    ct === 'application/force-download' ||
    ct === 'application/x-download' ||
    ct === 'text/plain'
  );
}

/**
 * Inspects the first bytes of a VOD response buffer to determine its real container MIME type
 * when an extensionless CDN URL (like /live/play/<token>/2555715) returns a generic Content-Type.
 */
export function sniffVodMimeFromBytes(chunk: Uint8Array | Buffer | null | undefined, fallbackMime: string): string {
  if (!chunk || chunk.length < 4) return fallbackMime;

  // EBML header: MKV / WebM (0x1A 0x45 0xDF 0xA3)
  if (chunk[0] === 0x1a && chunk[1] === 0x45 && chunk[2] === 0xdf && chunk[3] === 0xa3) {
    const sampleLen = Math.min(chunk.length, 64);
    let ascii = '';
    for (let i = 0; i < sampleLen; i++) {
      const b = chunk[i];
      if (b >= 0x20 && b <= 0x7e) ascii += String.fromCharCode(b);
    }
    return ascii.toLowerCase().includes('webm') ? 'video/webm' : 'video/x-matroska';
  }

  // ISO BMFF / MP4 / MOV: 'ftyp' at bytes 4..7
  if (
    chunk.length >= 8 &&
    chunk[4] === 0x66 &&
    chunk[5] === 0x74 &&
    chunk[6] === 0x79 &&
    chunk[7] === 0x70
  ) {
    return 'video/mp4';
  }

  // AVI: 'RIFF' at 0..3 and 'AVI ' at 8..11
  if (
    chunk.length >= 12 &&
    chunk[0] === 0x52 &&
    chunk[1] === 0x49 &&
    chunk[2] === 0x46 &&
    chunk[3] === 0x46 &&
    chunk[8] === 0x41 &&
    chunk[9] === 0x56 &&
    chunk[10] === 0x49 &&
    chunk[11] === 0x20
  ) {
    return 'video/x-msvideo';
  }

  // HLS playlist: '#EXTM3U' (allow optional UTF-8 BOM / leading whitespace)
  const textHead = Buffer.from(chunk.subarray(0, Math.min(chunk.length, 32)))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (textHead.toUpperCase().startsWith('#EXTM3U')) {
    return 'application/vnd.apple.mpegurl';
  }

  // MPEG-TS: sync byte 0x47 at 0 (and at 188 if enough bytes)
  if (chunk[0] === 0x47 && (chunk.length < 189 || chunk[188] === 0x47)) {
    return 'video/mp2t';
  }

  return fallbackMime;
}

export function inferVodMediaPath(
  sessionId: string,
  streamKind: 'file' | 'hls',
  upstreamUrl: string,
  containerExtension?: string
): string {
  if (streamKind === 'hls') {
    return `/api/vod/stream/${sessionId}/index.m3u8`;
  }
  const ext = extractVodExtension(upstreamUrl, containerExtension) || 'mp4';
  const safeExt = ext === 'm3u8' || ext === 'm3u' ? 'mp4' : ext;
  return `/api/vod/stream/${sessionId}/media.${safeExt}`;
}

