import type { StalkerMediaType, StalkerPortal } from '../types';

export const CUSTOM_STREAM_URL_PREFIX = '__ZEN_URL__:';
export const HTTPS_TO_HTTP_CACHE_TTL_MS = 10 * 60_000;
export const HTTPS_TO_HTTP_MAX_CACHED_HOSTS = 256;

const PLAY_PHP_HINT_RE = /\/play\/(?:live|movie|series)\.php|\/play\/[^?#]*\.php/i;
const UNIX_DIGITS_RE = /^\d{9,13}$/;
const ISO_DATE_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/;
const MONTH_NAME_FIRST_RE =
  /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:[T\s,].*)?$/;
const DAY_FIRST_MONTH_NAME_RE =
  /^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})(?:[T\s,].*)?$/;
const DMY_DATE_RE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/;
const PLAYABLE_SCHEME_RE = /^(?:https?|rtsp|rtmp|udp|rtp|mms):\/\/\S+/i;

const ENGLISH_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function isPlayPhpEndpoint(url: string): boolean {
  return PLAY_PHP_HINT_RE.test((url || '').trim());
}

/**
 * Strips `play_token` and `token` query parameters from Stalker `/play/live.php`,
 * `/play/movie.php`, and `/play/series.php` URLs while preserving `mac`, `stream`,
 * `type`, and all other non-token parameters.
 * For live `/play/live.php` URLs with `preferLiveM3u8 = true`, switches `ts`/`hls`/empty
 * `extension` to `m3u8`.
 */
export function toTokenlessPlayUrl(
  url: string,
  mediaType?: StalkerMediaType | null,
  preferLiveM3u8 = true
): string {
  const trimmed = (url || '').trim();
  if (!trimmed || !isPlayPhpEndpoint(trimmed)) return trimmed;
  const qIdx = trimmed.indexOf('?');
  if (qIdx < 0) return trimmed;

  const base = trimmed.slice(0, qIdx);
  const afterQ = trimmed.slice(qIdx + 1);
  const hashIdx = afterQ.indexOf('#');
  const rawQuery = hashIdx >= 0 ? afterQ.slice(0, hashIdx) : afterQ;
  const fragment = hashIdx >= 0 ? afterQ.slice(hashIdx) : '';

  const entries: Array<[string, string]> = [];
  const indexByKey = new Map<string, number>();

  if (rawQuery.trim()) {
    const pairs = rawQuery.split('&');
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const k = (eq >= 0 ? pair.slice(0, eq) : pair).trim();
      const v = (eq >= 0 ? pair.slice(eq + 1) : '').trim();
      if (!k) continue;
      const lk = k.toLowerCase();
      if (lk === 'play_token' || lk === 'token') continue;
      const existing = indexByKey.get(lk);
      if (existing !== undefined) {
        entries[existing] = [k, v];
      } else {
        indexByKey.set(lk, entries.length);
        entries.push([k, v]);
      }
    }
  }

  const isLivePlay = base.toLowerCase().includes('/play/live.php') || mediaType === 'itv';
  if (isLivePlay && preferLiveM3u8) {
    const extIdx = indexByKey.get('extension');
    const curExt = extIdx !== undefined ? entries[extIdx][1].toLowerCase() : '';
    if (!curExt || curExt === 'null' || curExt === 'undefined' || curExt === 'hls' || curExt === 'ts') {
      if (extIdx !== undefined) {
        entries[extIdx][1] = 'm3u8';
      } else {
        entries.push(['extension', 'm3u8']);
      }
    }
  }

  const rebuiltQuery = entries
    .map(([k, v]) => (k.toLowerCase() === 'mac' ? `${k}=${v}` : `${k}=${v.replace(/ /g, '%20')}`))
    .join('&');

  return rebuiltQuery ? `${base}?${rebuiltQuery}${fragment}` : `${base}${fragment}`;
}

export function cleanStreamCommandPrefix(raw: string): string {
  let s = (raw || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
  const prefixes = ['ffmpeg ', 'ffrt ', 'ffrt2 ', 'ffrt3 ', 'ffrt4 ', 'auto '];
  for (let i = 0; i < prefixes.length; i++) {
    const p = prefixes[i];
    if (s.toLowerCase().startsWith(p)) {
      s = s.slice(p.length).trimStart();
    }
  }
  const match = s.match(/(?:https?|rtsp|rtmp|udp|rtp|mms):\/\//i);
  if (match && typeof match.index === 'number') {
    const tail = s.slice(match.index).trim();
    return tail.split(/\s+/)[0] || tail;
  }
  return s.trim();
}

const STREAM_SCHEME_HINTS = ['http://', 'https://', 'rtsp://', 'rtmp://', 'udp://', 'rtp://', 'mms://'];
const BASE64_CMD_CHARS_RE = /^[A-Za-z0-9+/=_-]+$/;

function decodeBase64Utf8(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = padLen > 0 ? normalized + '='.repeat(padLen) : normalized;
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      let out = '';
      for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 1:1 port of Android StalkerPortalClient.tryDecodeBase64Command:
 * Decodes base64-encoded stream commands (plain URLs or JSON envelopes with cmd/url/stream_url/src/link/file).
 */
export function tryDecodeBase64Command(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (trimmed.length < 12 || trimmed.includes(' ') || trimmed.includes('://')) return null;
  if (!BASE64_CMD_CHARS_RE.test(trimmed)) return null;
  const decodedRaw = decodeBase64Utf8(trimmed);
  if (!decodedRaw) return null;
  const decoded = decodedRaw.trim();
  if (!decoded) return null;
  if (decoded.startsWith('{')) {
    try {
      const obj = JSON.parse(decoded) as Record<string, unknown>;
      const keys = ['cmd', 'url', 'stream_url', 'src', 'link', 'file'];
      for (let i = 0; i < keys.length; i++) {
        const val = obj[keys[i]];
        if (typeof val === 'string') {
          const clean = val.trim();
          if (clean && clean.toLowerCase() !== 'null') return clean;
        }
      }
      return null;
    } catch {
      return null;
    }
  }
  const lower = decoded.toLowerCase();
  if (
    STREAM_SCHEME_HINTS.some((scheme) => lower.includes(scheme)) ||
    decoded.startsWith('/')
  ) {
    return decoded;
  }
  return null;
}

/**
 * 1:1 port of Android StalkerPortalClient.buildStreamPlaybackHeaders(..., includeLiveSessionAuth = false):
 * Sends only STB User-Agent, X-User-Agent, Accept, and base `mac`/`stb_lang`/`timezone` Cookie on the exact portal host.
 * NEVER sends Authorization, Referer, or extra session cookies.
 */
export function buildTokenlessStreamHeaders(params: {
  userAgent: string;
  xUserAgent: string;
  macAddress: string;
  portalHost?: string;
  targetHost?: string;
  timezone?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': params.userAgent,
    'X-User-Agent': params.xUserAgent,
    Accept: '*/*',
  };
  const pHost = (params.portalHost || '').trim().toLowerCase().replace(/\.$/, '');
  const tHost = (params.targetHost || '').trim().toLowerCase().replace(/\.$/, '');
  const isSameHost = !pHost || !tHost || pHost === tHost;
  if (isSameHost && params.macAddress && params.macAddress.trim()) {
    const cleanMac = params.macAddress.replace(/[\r\n]/g, '').trim();
    const tz = (params.timezone || 'UTC').replace(/[\r\n]/g, '').trim() || 'UTC';
    headers.Cookie = `mac=${cleanMac}; stb_lang=en; timezone=${tz}`;
  }
  return headers;
}

export function encodeCustomStreamUrl(url: string): string {
  return `${CUSTOM_STREAM_URL_PREFIX}${url.trim()}`;
}

export function decodeCustomStreamUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith(CUSTOM_STREAM_URL_PREFIX)) return null;
  const trimmed = raw.slice(CUSTOM_STREAM_URL_PREFIX.length).trim();
  return trimmed || null;
}

export function isPlayableStreamUrl(raw: string | null | undefined): boolean {
  const cleaned = cleanStreamCommandPrefix(raw || '');
  return PLAYABLE_SCHEME_RE.test(cleaned);
}

function isValidCalendarDate(day: number, month: number, year: number): boolean {
  if (!Number.isInteger(year) || year < 2000 || year > 2150) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1) return false;
  let maxDay = 31;
  if (month === 2) {
    maxDay = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  } else if (month === 4 || month === 6 || month === 9 || month === 11) {
    maxDay = 30;
  }
  return day <= maxDay;
}

function formatDdMmYyyy(day: number, month: number, year: number): string | null {
  if (!isValidCalendarDate(day, month, year)) return null;
  const dd = day < 10 ? `0${day}` : String(day);
  const mm = month < 10 ? `0${month}` : String(month);
  return `${dd}/${mm}/${year}`;
}

export function formatExpirationDate(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (
    lower === '0' ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'unlimited' ||
    lower === 'never' ||
    lower === 'n/a' ||
    lower.startsWith('0000-00-00') ||
    lower.startsWith('1970-01-01') ||
    lower.startsWith('00/00/0000') ||
    lower.startsWith('00.00.0000')
  ) {
    return null;
  }

  if (UNIX_DIGITS_RE.test(s)) {
    const val = Number(s);
    if (!Number.isFinite(val) || val <= 0) return null;
    const millis = s.length <= 10 ? val * 1000 : val;
    const d = new Date(millis);
    if (Number.isNaN(d.getTime())) return null;
    return formatDdMmYyyy(d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear());
  }

  let m = s.match(ISO_DATE_RE);
  if (m) {
    return formatDdMmYyyy(Number(m[3]), Number(m[2]), Number(m[1]));
  }

  m = s.match(MONTH_NAME_FIRST_RE);
  if (m) {
    const mo = ENGLISH_MONTHS[m[1].toLowerCase()];
    if (mo) return formatDdMmYyyy(Number(m[2]), mo, Number(m[3]));
  }

  m = s.match(DAY_FIRST_MONTH_NAME_RE);
  if (m) {
    const mo = ENGLISH_MONTHS[m[2].toLowerCase()];
    if (mo) return formatDdMmYyyy(Number(m[1]), mo, Number(m[3]));
  }

  m = s.match(DMY_DATE_RE);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const y = Number(m[3]);
    if (p2 > 12 && p1 >= 1 && p1 <= 12) {
      return formatDdMmYyyy(p2, p1, y);
    }
    return formatDdMmYyyy(p1, p2, y);
  }

  return null;
}

const EXPIRATION_KEYS = [
  'expire_billing_date',
  'exp_date',
  'end_date',
  'tariff_expired_date',
  'expired_date',
  'expiry_date',
  'expiration_date',
  'expire_date',
  'account_expire',
  'expiry',
  'expiration',
  'phone',
];

export function extractExpirationFromJson(obj: Record<string, unknown> | null | undefined): string | null {
  if (!obj || typeof obj !== 'object') return null;
  for (let i = 0; i < EXPIRATION_KEYS.length; i++) {
    const key = EXPIRATION_KEYS[i];
    if (!(key in obj) || obj[key] === null || obj[key] === undefined) continue;
    const formatted = formatExpirationDate(obj[key] as string | number);
    if (formatted) return formatted;
  }
  return null;
}

export function extractHostFromUrl(rawUrl: string | null | undefined): string {
  const s = (rawUrl || '').trim();
  if (!s) return '';
  try {
    const withScheme = /^https?:\/\//i.test(s) ? s : `http://${s}`;
    return new URL(withScheme).hostname;
  } catch {
    return '';
  }
}

/**
 * 1:1 Android SourceMenuDialogs.formatPortalOptionsSubtitle:
 * `host • MAC • DD/MM/YYYY` with non-breaking spaces before bullets so wrapping stays clean.
 */
export function formatPortalOptionsSubtitle(
  portal: Pick<StalkerPortal, 'portalUrl' | 'endpointUrl' | 'macAddress' | 'expirationDate'>
): string {
  const host = extractHostFromUrl(portal.endpointUrl || portal.portalUrl);
  const exp =
    formatExpirationDate(portal.expirationDate) ||
    (portal.expirationDate && portal.expirationDate.trim()) ||
    '';
  const parts: string[] = [];
  if (host) parts.push(host);
  if (portal.macAddress && portal.macAddress.trim()) parts.push(portal.macAddress.trim());
  if (exp) parts.push(exp);
  return parts.join('\u00A0• ');
}

export function parseRetryAfterMs(headerValue: string | null | undefined, maxMs = 4000): number {
  const raw = (headerValue || '').trim();
  if (!raw) return 0;
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0 || !/^\d+(?:\.\d+)?$/.test(raw)) return 0;
  const ms = Math.round(sec * 1000);
  return Math.max(500, Math.min(maxMs, ms));
}

export function rewriteHttpsToHttp(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return null;
    if (u.port && u.port !== '443') return null;
    u.protocol = 'http:';
    u.port = '';
    return u.toString();
  } catch {
    return null;
  }
}

export function isEligibleForHttpsFallback(rawUrl: string, allowLoopbackForTest = false): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.port && u.port !== '443') return false;
    const host = u.hostname.toLowerCase();
    if (!host) return false;
    if (!allowLoopbackForTest && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function shouldFallbackHttpsToHttp(err: unknown): boolean {
  if (!err) return false;
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 6; depth++) {
    if (typeof cur === 'object') {
      const e = cur as { name?: string; code?: string; message?: string; cause?: unknown };
      if (e.code) parts.push(String(e.code));
      if (e.name) parts.push(String(e.name));
      if (e.message) parts.push(String(e.message));
      cur = e.cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  const msg = parts.join(' ').toLowerCase();
  return (
    msg.includes('econnrefused') ||
    msg.includes('ehostunreach') ||
    msg.includes('enetunreach') ||
    msg.includes('econnreset') ||
    msg.includes('ssl') ||
    msg.includes('tls') ||
    msg.includes('cert') ||
    msg.includes('wrong version number') ||
    msg.includes('handshake') ||
    msg.includes('connect timeout') ||
    msg.includes('connect timed out') ||
    msg.includes('etimedout') ||
    msg.includes('aborterror')
  );
}

export function createHttpsToHttpCache(
  ttlMs = HTTPS_TO_HTTP_CACHE_TTL_MS,
  maxHosts = HTTPS_TO_HTTP_MAX_CACHED_HOSTS,
  nowFn: () => number = () => Date.now()
) {
  const downgraded = new Map<string, number>();
  return {
    isDowngraded(host: string): boolean {
      const key = (host || '').trim().toLowerCase();
      if (!key) return false;
      const exp = downgraded.get(key);
      if (exp === undefined) return false;
      if (nowFn() >= exp) {
        downgraded.delete(key);
        return false;
      }
      return true;
    },
    markDowngraded(host: string): void {
      const key = (host || '').trim().toLowerCase();
      if (!key) return;
      const now = nowFn();
      if (downgraded.size >= maxHosts) {
        downgraded.forEach((exp, k) => {
          if (now >= exp) downgraded.delete(k);
        });
        if (downgraded.size >= maxHosts) downgraded.clear();
      }
      downgraded.set(key, now + ttlMs);
    },
    clearHost(host: string): void {
      downgraded.delete((host || '').trim().toLowerCase());
    },
    size(): number {
      return downgraded.size;
    },
  };
}

export function isHostUnreachableError(err: unknown): boolean {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 6; depth++) {
    if (typeof cur === 'object') {
      const e = cur as { code?: string; message?: string; cause?: unknown };
      if (e.code) parts.push(String(e.code));
      if (e.message) parts.push(String(e.message));
      cur = e.cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  const msg = parts.join(' ').toLowerCase();
  return (
    msg.includes('enotfound') ||
    msg.includes('eai_again') ||
    msg.includes('econnrefused') ||
    msg.includes('ehostunreach') ||
    msg.includes('enetunreach') ||
    msg.includes('failed to connect') ||
    msg.includes('connect timed out') ||
    msg.includes('connection timed out')
  );
}

/**
 * Only treat `stb_type` as a device-profile rejection when the response is an error envelope,
 * NOT when a valid `get_profile` JSON object simply echoes back `"stb_type": "MAG420"`.
 */
export function isDeviceProfileRejectedBody(body: string): boolean {
  const lower = (body || '').trim().toLowerCase();
  if (!lower) return false;
  if (
    lower.includes('wrong device') ||
    lower.includes('unsupported stb') ||
    lower.includes('unsupported device') ||
    lower.includes('stb not supported') ||
    lower.includes('device not supported') ||
    lower.includes('incorrect stb') ||
    lower.includes('invalid stb_type') ||
    lower.includes('wrong stb_type') ||
    lower.includes('stb_type not allowed') ||
    lower.includes('stb_type mismatch')
  ) {
    return true;
  }
  if (!lower.includes('stb_type')) return false;
  try {
    const root = JSON.parse(body) as Record<string, unknown>;
    const js = root.js;
    const hasError =
      (typeof root.error === 'string' && root.error.trim().length > 0) ||
      (Boolean(js) &&
        typeof js === 'object' &&
        typeof (js as Record<string, unknown>).error === 'string' &&
        String((js as Record<string, unknown>).error).trim().length > 0);
    const jsRejected =
      js === null || js === undefined || js === false || (typeof js === 'string' && !js.trim());
    return hasError || jsRejected;
  } catch {
    return true;
  }
}

export function extractAjaxLoaderFromJs(jsContent: string, pageUrl: string): string | null {
  if (!jsContent || !jsContent.trim()) return null;
  let page: URL;
  try {
    const withScheme = /^https?:\/\//i.test(pageUrl.trim()) ? pageUrl.trim() : `http://${pageUrl.trim()}`;
    page = new URL(withScheme);
  } catch {
    return null;
  }
  const scheme = page.protocol.replace(/:$/, '');
  const host = page.hostname;
  const portalIp = page.port ? `${host}:${page.port}` : host;
  const pagePath = page.pathname.replace(/^\/+|\/+$/g, '');
  const pageDir = pagePath.includes('.') ? pagePath.slice(0, pagePath.lastIndexOf('/')) : pagePath;

  const stripped = jsContent
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  const pathMatch = stripped.match(/portal_path\s*=\s*['"]([^'"]+)['"]/i);
  const portalPathHint = pathMatch ? pathMatch[1].trim().replace(/^\/+|\/+$/g, '') : '';

  const loaderRe = /ajax_loader\s*=\s*([^;\r\n]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = loaderRe.exec(stripped)) !== null) {
    const expr = (match[1] || '').trim();
    if (!expr || expr === "''" || expr === '""') continue;
    const parts = expr.split('+').map((s) => s.trim()).filter(Boolean);
    let built = '';
    let valid = true;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = part.toLowerCase();
      if (lower.endsWith('portal_protocol') || lower === 'protocol') {
        built += scheme;
      } else if (
        lower.endsWith('portal_ip') ||
        lower === 'host' ||
        lower === 'window.location.host'
      ) {
        built += portalIp;
      } else if (lower.endsWith('portal_path')) {
        if (portalPathHint) {
          built += portalPathHint;
        } else if (pageDir && pageDir.toLowerCase() !== 'c') {
          built += pageDir.replace(/\/c$/i, '').replace(/^\/+|\/+$/g, '');
        }
      } else {
        const lit = part.match(/['"]([^'"]*)['"]/);
        if (!lit) {
          valid = false;
          break;
        }
        built += lit[1];
      }
    }
    const candidate = built.trim();
    if (valid && candidate && /^https?:\/\//i.test(candidate) && /\.php/i.test(candidate)) {
      try {
        const resolved = new URL(candidate);
        if (resolved.hostname.toLowerCase() === host.toLowerCase()) {
          return resolved.toString();
        }
      } catch {
        // Skip invalid candidate
      }
    }
  }
  return null;
}
