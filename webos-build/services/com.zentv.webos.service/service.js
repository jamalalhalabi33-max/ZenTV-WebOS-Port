'use strict';

/**
 * ZenTV LG webOS Bundled Luna JS Service (com.zentv.webos.service)
 *
 * Pure zero-dependency Node.js implementation compatible with older and modern
 * LG webOS TV Node runtimes (webOS 4.x through webOS 24+).
 * Runs a local HTTP Stalker / StalkerHek / HLS Mode proxy on 127.0.0.1:17788
 * so BOTH the Web Player (hls.js) and the LG Hardware Player (<video> / mediaOption)
 * work seamlessly with Stalker portals, custom STB headers, cookies, watchdog heartbeats,
 * safe cross-origin redirects, and M3U8 playlist rewriting.
 */

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const urlMod = require('url');
const net = require('net');
const zlib = require('zlib');

const PROXY_PORT = 17788;
const REQUEST_TIMEOUT_MS = 18000;
const SESSION_TTL_MS = 60 * 60 * 1000;
const LINK_REFRESH_COOLDOWN_MS = 2000;
const INITIAL_PLAYLIST_CACHE_TTL_MS = 10000;
const MAX_INITIAL_PLAYLIST_BYTES = 262144;

const httpKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 24 });
const httpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 24, rejectUnauthorized: false });

function isTokenExpiredStatus(status) {
  return status === 401 || status === 403 || status === 404 || status === 410 || status === 458;
}

function applyFreshTokenParams(targetUrl, freshUrl) {
  try {
    const t = urlMod.parse(targetUrl, true);
    const f = urlMod.parse(freshUrl, true);
    if (!t.hostname || !f.hostname || !sameRootDomain(t.hostname, f.hostname)) return targetUrl;
    const tokenKeys = {
      token: true, play_token: true, sig: true, signature: true,
      exp: true, expires: true, key: true, hash: true, md5: true,
      st: true, e: true, h: true, auth: true, t: true,
    };
    const nextQuery = Object.assign({}, t.query || {});
    let changed = false;
    const freshQuery = f.query || {};
    Object.keys(freshQuery).forEach(function (k) {
      const lk = k.toLowerCase();
      if (tokenKeys[lk] || Object.prototype.hasOwnProperty.call(nextQuery, k)) {
        if (String(nextQuery[k]) !== String(freshQuery[k])) {
          nextQuery[k] = freshQuery[k];
          changed = true;
        }
      }
    });
    if (!changed) return targetUrl;
    delete t.search;
    t.query = nextQuery;
    return urlMod.format(t);
  } catch (_e) {
    return targetUrl;
  }
}

const STB_PROFILES = {
  MAG420: {
    model: 'MAG420',
    userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG420 stbapp ver: 7 rev: 572 Safari/533.3',
    xUserAgent: 'Model: MAG420; Link: WiFi',
    hwVersion: '1.7-BD-00',
    imageVersion: '220',
    apiSignature: '263',
    imageDescription: 'ImageDescription: 2.20.05-420-Generic; ImageDate: Thu Nov 19 15:24:10 EET 2020; PORTAL version: 5.5.0; API Version: JS API version: 343; STB API version: 146; Firmware: Generic; Vendor: Infomir; Player Engine version: 0x58c',
  },
  MAG424: {
    model: 'MAG424',
    userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG424 stbapp ver: 7 rev: 572 Safari/533.3',
    xUserAgent: 'Model: MAG424; Link: WiFi',
    hwVersion: '1.7-BD-00',
    imageVersion: '220',
    apiSignature: '263',
    imageDescription: 'ImageDescription: 2.20.05-424; ImageDate: Thu Nov 19 15:24:10 EET 2020; PORTAL version: 5.5.0; API Version: JS API version: 343; STB API version: 146; Player Engine version: 0x58c',
  },
  MAG322: {
    model: 'MAG322',
    userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG322 stbapp ver: 4 rev: 2721 Safari/533.3',
    xUserAgent: 'Model: MAG322; Link: WiFi',
    hwVersion: '1.16-BD-00',
    imageVersion: '218',
    apiSignature: '263',
    imageDescription: 'ImageDescription: 0.2.18-r23-pub-322; ImageDate: Tue Oct 16 14:30:22 EEST 2018; PORTAL version: 5.5.0; API Version: JS API version: 343; STB API version: 146; Player Engine version: 0x566',
  },
  MAG254: {
    model: 'MAG254',
    userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 4 rev: 2721 Mobile Safari/533.3',
    xUserAgent: 'Model: MAG254; Link: WiFi',
    hwVersion: '1.11-BD-00',
    imageVersion: '218',
    apiSignature: '262',
    imageDescription: 'ImageDescription: 0.2.18-r23-pub-254; ImageDate: Tue Oct 16 14:30:22 EEST 2018; PORTAL version: 5.5.0; API Version: JS API version: 328; STB API version: 134; Player Engine version: 0x566',
  },
  MAG250: {
    model: 'MAG250',
    userAgent: 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
    xUserAgent: 'Model: MAG250; Link: WiFi',
    hwVersion: '1.7-BD-00',
    imageVersion: '216',
    apiSignature: '262',
    imageDescription: 'ImageDescription: 0.2.18-r14-pub-250; ImageDate: Fri May 20 16:40:28 EEST 2016; PORTAL version: 5.1.0; API Version: JS API version: 328; STB API version: 134; Player Engine version: 0x506',
  },
};

const sessions = new Map();
const vodSessions = new Map();
const hostStrategyCache = new Map();
let httpServer = null;

// --- High-speed pure-Node LRU Image Cache (mirrored from server/imageCache.ts) ---
const IMG_MAX_BYTES = 48 * 1024 * 1024;
const IMG_MAX_ENTRIES = 450;
const IMG_MAX_SINGLE = 3 * 1024 * 1024;
const IMG_POS_TTL_MS = 30 * 60 * 1000;
const IMG_NEG_TTL_MS = 5 * 60 * 1000;
const imgCache = new Map();
const imgFailedCache = new Map();
const imgInflight = new Map();
let imgTotalBytes = 0;

function optimizePosterUrlWebOs(rawUrl, kind) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (clean.indexOf('image.tmdb.org/t/p/') !== -1) {
    const targetSize = kind === 'logo' ? 'w185' : 'w342';
    return clean.replace(/(\/t\/p\/)(original|w1280|w780|w600|w500|w400)(\/)/i, '$1' + targetSize + '$3');
  }
  if (clean.indexOf('media-amazon.com/images/') !== -1 || clean.indexOf('ssl-images-amazon.com/images/') !== -1) {
    if (clean.indexOf('_V1_.jpg') !== -1) {
      return clean.replace('_V1_.jpg', kind === 'logo' ? '_V1_UX185_.jpg' : '_V1_UX342_.jpg');
    }
    if (clean.indexOf('_V1_SX') !== -1 || clean.indexOf('_V1_UX') !== -1) {
      return clean.replace(/_V1_[SU]X\d+_/i, kind === 'logo' ? '_V1_UX185_' : '_V1_UX342_');
    }
  }
  return clean;
}

function imgEvictIfNeeded(incomingBytes) {
  while (imgCache.size >= IMG_MAX_ENTRIES || imgTotalBytes + incomingBytes > IMG_MAX_BYTES) {
    const oldest = imgCache.keys().next().value;
    if (!oldest) break;
    const entry = imgCache.get(oldest);
    if (entry) imgTotalBytes -= entry.buffer.length;
    imgCache.delete(oldest);
  }
}

function imgSetCached(key, entry) {
  if (!entry || entry.buffer.length > IMG_MAX_SINGLE) return;
  const prev = imgCache.get(key);
  if (prev) {
    imgTotalBytes -= prev.buffer.length;
    imgCache.delete(key);
  }
  imgEvictIfNeeded(entry.buffer.length);
  imgCache.set(key, entry);
  imgTotalBytes += entry.buffer.length;
}

function imgGetCached(key) {
  const entry = imgCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > IMG_POS_TTL_MS) {
    imgTotalBytes -= entry.buffer.length;
    imgCache.delete(key);
    return null;
  }
  imgCache.delete(key);
  imgCache.set(key, entry);
  return entry;
}

function imgIsRecentlyFailed(key) {
  const ts = imgFailedCache.get(key);
  if (!ts) return false;
  if (Date.now() - ts > IMG_NEG_TTL_MS) {
    imgFailedCache.delete(key);
    return false;
  }
  return true;
}

function imgMarkFailed(key) {
  if (imgFailedCache.size > 600) {
    const oldest = imgFailedCache.keys().next().value;
    if (oldest) imgFailedCache.delete(oldest);
  }
  imgFailedCache.set(key, Date.now());
}

function isLikelyHtmlBuf(buf) {
  if (!buf || buf.length < 4) return false;
  const head = buf.slice(0, Math.min(buf.length, 64)).toString('utf8').replace(/^\s+/, '').toLowerCase();
  return head.indexOf('<!doctype') === 0 || head.indexOf('<html') === 0 || head.indexOf('{"error') === 0;
}

function sendImgEntry(req, res, entry) {
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, {
      ETag: entry.etag,
      'Cache-Control': 'public, max-age=604800, immutable',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': entry.contentType,
    'Content-Length': String(entry.buffer.length),
    'Cache-Control': 'public, max-age=604800, immutable',
    ETag: entry.etag,
    'Access-Control-Allow-Origin': '*',
  });
  res.end(entry.buffer);
}

// --- Fast Bulk Category Loader (get_all_channels + 10x concurrent paging) ---
const BULK_CACHE_TTL_MS = 5 * 60 * 1000;
const BULK_PAGE_CONCURRENCY = 10;
const BULK_MAX_PAGES = 200;
const allItvChannelsCache = new Map();
const bulkCategoryCache = new Map();

function mapStalkerItem(obj, p, mediaType, movieId) {
  const rawLogo = String((obj && (obj.logo || obj.screenshot_uri || obj.cover)) || '').trim();
  const origin = extractOrigin(p.endpointUrl || p.portalUrl);
  let logoUrl = null;
  if (rawLogo) {
    logoUrl = /^https?:\/\//i.test(rawLogo)
      ? rawLogo
      : rawLogo.charAt(0) === '/'
        ? origin + rawLogo
        : mediaType === 'itv'
          ? origin + '/stalker_portal/misc/logos/320/' + rawLogo
          : origin + '/' + rawLogo;
  }
  const name = String((obj && (obj.name || obj.o_name || obj.title)) || 'Untitled');
  const id = String((obj && (obj.id || obj.name)) || '');
  const objCmd = String((obj && obj.cmd) || '').trim();
  const kind = mediaType === 'vod' ? 'movie' : 'channel';
  return {
    id: id,
    portalId: p.id,
    mediaType: mediaType,
    kind: kind,
    name: name,
    number: obj && obj.number ? String(obj.number) : undefined,
    cmd: objCmd,
    logoUrl: logoUrl,
    categoryId: obj && (obj.tv_genre_id || obj.category_id) ? String(obj.tv_genre_id || obj.category_id) : undefined,
    year: obj && obj.year ? String(obj.year) : undefined,
    rating: obj && obj.rating_imdb ? String(obj.rating_imdb) : obj && obj.rating ? String(obj.rating) : undefined,
    movieId: obj && obj.video_id ? String(obj.video_id) : movieId || (kind === 'movie' && obj ? String(obj.id) : undefined),
    streamId: String((obj && (obj.ch_id || obj.id)) || ''),
    containerExtension: obj && obj.container_extension ? String(obj.container_extension).trim() : undefined,
  };
}

function getOrderedListWebOs(portal, mediaType, categoryId, page, search, movieId) {
  const cat = categoryId && categoryId !== '*' ? categoryId : '*';
  let qp;
  if (movieId) {
    qp = [
      'type=' + mediaType,
      'action=get_ordered_list',
      'movie_id=' + encodeURIComponent(movieId),
      'season_id=0',
      'episode_id=0',
      'p=' + page,
      'JsHttpRequest=1-xml',
    ];
    if (search) qp.push('search=' + encodeURIComponent(search));
  } else {
    qp = [
      'type=' + mediaType,
      'action=get_ordered_list',
      'p=' + page,
      'sortby=' + (mediaType === 'itv' ? 'number' : 'added'),
      'fav=0&hd=0&JsHttpRequest=1-xml',
      (mediaType === 'itv' ? 'genre=' : 'category=') + encodeURIComponent(cat),
    ];
    if (search) qp.push('search=' + encodeURIComponent(search));
  }

  function load(p, mode) {
    let params = qp.slice();
    if (!movieId && mediaType === 'itv' && mode) {
      params = qp.filter(function (item) {
        return item.indexOf('genre=') !== 0 && item.indexOf('category=') !== 0;
      });
      params.push('category=' + encodeURIComponent(mode === 'category_zero' ? '0' : cat));
    }
    return fetchJson(p.endpointUrl + '?' + params.join('&'), buildPortalHeaders(p, p.lastToken))
      .then(function (json) { return { json: json, portal: p }; });
  }
  const ready = portal.lastToken && portal.endpointUrl ? Promise.resolve({ portal: portal }) : authenticatePortal(portal);
  return ready
    .then(function (auth) {
      return load(auth.portal, null).catch(function (err) {
        if (isHostUnreachableError(err)) throw err;
        return authenticatePortal(auth.portal).then(function (r) { return load(r.portal, null); });
      });
    })
    .then(function (out) {
      const p = out.portal;
      const js = (out.json && out.json.js) || {};
      const data = Array.isArray(js.data) ? js.data : [];
      if (mediaType === 'itv' && !movieId && data.length === 0 && cat === '*' && !search) {
        return load(p, 'category')
          .then(function (r1) {
            const d1 = r1.json && r1.json.js && Array.isArray(r1.json.js.data) ? r1.json.js.data : [];
            if (d1.length > 0) return r1;
            return load(p, 'category_zero').then(function (r2) {
              const d2 = r2.json && r2.json.js && Array.isArray(r2.json.js.data) ? r2.json.js.data : [];
              return d2.length > 0 ? r2 : out;
            }).catch(function () { return out; });
          })
          .catch(function () { return out; });
      }
      return out;
    })
    .then(function (out) {
      const p = out.portal;
      const js = (out.json && out.json.js) || {};
      const data = Array.isArray(js.data) ? js.data : [];
      const items = data
        .map(function (obj) {
          return mapStalkerItem(obj, p, mediaType, movieId);
        })
        .filter(Boolean);
      const total = Number(js.total_items || items.length);
      const perPage = Math.max(1, Number(js.max_page_items || data.length || 14));
      return {
        result: { items: items, totalItems: total, page: page, hasMore: page * perPage < total && data.length > 0 },
        portal: p,
        perPage: perPage,
      };
    });
}

function getAllCategoryItemsFastWebOs(opts) {
  const portal = opts.portal;
  const mediaType = opts.mediaType === 'vod' ? 'vod' : 'itv';
  const cat = opts.categoryId && opts.categoryId !== '*' ? String(opts.categoryId) : '*';
  const search = String(opts.search || '').trim();
  const movieId = opts.movieId ? String(opts.movieId) : '';
  const forceRefresh = Boolean(opts.forceRefresh);
  const portalKey = (portal.endpointUrl || portal.portalUrl || '') + '|' + (normalizeMac(portal.macAddress) || portal.macAddress || '');
  const catCacheKey = portalKey + '|' + mediaType + '|' + cat + '|' + movieId;

  function filterItv(allItems) {
    if (cat === '*') return allItems;
    return allItems.filter(function (it) { return String(it.categoryId || '') === cat; });
  }

  function tryItvAllChannels(p) {
    if (mediaType !== 'itv' || search || movieId) return Promise.resolve(null);
    const cached = !forceRefresh ? allItvChannelsCache.get(portalKey) : null;
    if (cached && Date.now() - cached.cachedAt < BULK_CACHE_TTL_MS && cached.items.length > 0) {
      const subset = filterItv(cached.items);
      return Promise.resolve({
        result: { items: subset, totalItems: subset.length, page: 1, hasMore: false },
        portal: p,
        source: 'get_all_channels_cache',
      });
    }
    const url = p.endpointUrl + '?type=itv&action=get_all_channels&force_ch_link_check=&JsHttpRequest=1-xml';
    return fetchJson(url, buildPortalHeaders(p, p.lastToken))
      .then(function (json) {
        const js = (json && json.js) || {};
        const data = Array.isArray(js.data) ? js.data : Array.isArray(js) ? js : [];
        if (data.length === 0) return null;
        const allItems = data.map(function (obj) { return mapStalkerItem(obj, p, 'itv', ''); });
        allItvChannelsCache.set(portalKey, { items: allItems, cachedAt: Date.now() });
        const subset = filterItv(allItems);
        return {
          result: { items: subset, totalItems: subset.length, page: 1, hasMore: false },
          portal: p,
          source: 'get_all_channels',
        };
      })
      .catch(function () { return null; });
  }

  if (!search && !forceRefresh) {
    const c = bulkCategoryCache.get(catCacheKey);
    if (c && Date.now() - c.cachedAt < BULK_CACHE_TTL_MS && c.items.length > 0) {
      return Promise.resolve({
        result: { items: c.items, totalItems: c.items.length, page: 1, hasMore: false },
        portal: portal,
        source: 'category_cache',
      });
    }
  }

  const ready = portal.lastToken && portal.endpointUrl ? Promise.resolve({ portal: portal }) : authenticatePortal(portal);
  return ready.then(function (auth) {
    return tryItvAllChannels(auth.portal).then(function (itvRes) {
      if (itvRes) return itvRes;

      return getOrderedListWebOs(auth.portal, mediaType, cat, 1, search, movieId)
        .then(function (first) {
        let activePortal = first.portal;
        const seen = {};
        const merged = [];
        function addAll(list) {
          let added = 0;
          for (let i = 0; i < list.length; i++) {
            const it = list[i];
            const k = it.id + ':' + it.cmd + ':' + (it.seriesNumber || 0);
            if (!seen[k]) { seen[k] = true; merged.push(it); added++; }
          }
          return added;
        }
        addAll(first.result.items);
        const totalItems = first.result.totalItems || merged.length;
        const perPage = Math.max(1, first.perPage || 14);
        const totalPages = first.result.hasMore
          ? Math.min(BULK_MAX_PAGES, Math.ceil(totalItems / perPage))
          : 1;

        if (totalPages <= 1) {
          if (!search && merged.length > 0) {
            bulkCategoryCache.set(catCacheKey, { items: merged, cachedAt: Date.now() });
          }
          return {
            result: { items: merged, totalItems: Math.max(totalItems, merged.length), page: 1, hasMore: false },
            portal: activePortal,
            source: 'single_page',
          };
        }

        let nextPage = 2;
        function runBatch() {
          if (nextPage > totalPages) {
            if (!search && merged.length > 0) {
              bulkCategoryCache.set(catCacheKey, { items: merged, cachedAt: Date.now() });
            }
            return Promise.resolve({
              result: { items: merged, totalItems: Math.max(totalItems, merged.length), page: 1, hasMore: false },
              portal: activePortal,
              source: 'parallel_pages',
            });
          }
          const batchPages = [];
          for (let i = 0; i < BULK_PAGE_CONCURRENCY && nextPage + i <= totalPages; i++) {
            batchPages.push(nextPage + i);
          }
          nextPage += batchPages.length;
          return Promise.all(batchPages.map(function (pg) {
            return getOrderedListWebOs(activePortal, mediaType, cat, pg, search, movieId)
              .catch(function () { return null; });
          })).then(function (results) {
            let addedInBatch = 0;
            let stop = false;
            for (let i = 0; i < results.length; i++) {
              const r = results[i];
              if (!r) continue;
              activePortal = r.portal;
              addedInBatch += addAll(r.result.items);
              if (!r.result.hasMore) stop = true;
            }
            if (stop || addedInBatch === 0) {
              if (!search && merged.length > 0) {
                bulkCategoryCache.set(catCacheKey, { items: merged, cachedAt: Date.now() });
              }
              return {
                result: { items: merged, totalItems: Math.max(totalItems, merged.length), page: 1, hasMore: false },
                portal: activePortal,
                source: 'parallel_pages',
              };
            }
            return runBatch();
          });
        }
        return runBatch();
      });
    });
  });
}

// --- Dedicated Isolated VOD Engine (mirrored from server/vodEngine.ts) ---
const VOD_SESSION_TTL_MS = 90 * 60 * 1000;
const VOD_MAX_REFRESH = 6;
const VOD_MAX_RECONNECTS = 60;
const VOD_MAX_EMPTY_RECONNECTS = 5;
const VOD_BROWSER_UA =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/68.0.3440.106 Safari/537.36 WebAppManager';

function isRecoverableVodStatus(code) {
  return code === 401 || code === 403 || code === 404 || code === 410 || code === 456 || code === 458 || code === 461 || code === 462;
}
function isVodTokenExpiryStatus(code) {
  return code === 401 || code === 403 || code === 410 || code === 462;
}
function computeRangeResumeActionWebOs(nextOffset, upstreamStatus, contentRange) {
  const safeOffset = Math.max(0, Number(nextOffset) || 0);
  if (safeOffset === 0) {
    if (upstreamStatus === 200 || upstreamStatus === 206) {
      return { valid: true, skipBytes: 0 };
    }
    return { valid: false, skipBytes: 0 };
  }
  if (upstreamStatus !== 206) {
    return { valid: false, skipBytes: 0 };
  }
  const pcr = parseContentRangeHdr(contentRange);
  if (!pcr) {
    return { valid: true, skipBytes: 0 };
  }
  if (pcr.start === safeOffset) {
    return { valid: true, skipBytes: 0 };
  }
  if (pcr.start < safeOffset && pcr.end >= safeOffset) {
    return { valid: true, skipBytes: safeOffset - pcr.start };
  }
  return { valid: false, skipBytes: 0 };
}
function isPrematureVodEofWebOs(streamedBytes, startOffset, expectedTotal, knownFileTotal, errored) {
  const absolutePos = startOffset + streamedBytes;
  if (expectedTotal > 0) {
    return streamedBytes < expectedTotal;
  }
  if (knownFileTotal > 0 && absolutePos < knownFileTotal) {
    return true;
  }
  return Boolean(errored);
}
function tryDecodeBase64Cmd(rawCmd) {
  const trimmed = String(rawCmd || '').trim();
  if (!trimmed || trimmed.indexOf('://') !== -1 || trimmed.charAt(0) === '/') return null;
  if (trimmed.length < 12 || !/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) return null;
  try {
    const norm = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(norm, 'base64').toString('utf8').trim();
    if (!decoded) return null;
    if (/^https?:\/\//i.test(decoded) || decoded.indexOf('/media/') === 0 || decoded.indexOf('ffmpeg ') !== -1 || decoded.indexOf('ffrt ') !== -1) {
      return decoded;
    }
    return null;
  } catch (_e) {
    return null;
  }
}
const VOD_ALLOWED_EXTS = { mkv: 1, mp4: 1, webm: 1, avi: 1, mov: 1, ts: 1, m3u8: 1, m3u: 1, mpd: 1 };
function isPlayPhpUrlWebOs(rawUrl) {
  const lower = String(rawUrl || '').toLowerCase();
  return (
    lower.indexOf('/play/live.php') !== -1 ||
    lower.indexOf('/play/movie.php') !== -1 ||
    lower.indexOf('/play/series.php') !== -1 ||
    (lower.indexOf('/play/') !== -1 && lower.indexOf('.php') !== -1)
  );
}
function isValidResolvedVodUrlWebOs(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = urlMod.parse(trimmed);
    const host = String(parsed.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return false;
    if (isPlayPhpUrlWebOs(trimmed)) {
      if (/[?&]play_token=(?:&|$)/i.test(trimmed) || /[?&]stream=(?:&|$)/i.test(trimmed)) return false;
    }
    return true;
  } catch (_e) {
    return false;
  }
}
function buildVodSyntheticCmdsWebOs(idCandidates, containerExt) {
  const out = [];
  const seen = {};
  function add(v) {
    const t = String(v || '').trim();
    if (t && !seen[t]) { seen[t] = true; out.push(t); }
  }
  const ext = String(containerExt || 'mp4').trim().replace(/^\./, '') || 'mp4';
  for (let i = 0; i < idCandidates.length; i++) {
    const cleanId = String(idCandidates[i] || '').trim();
    if (!cleanId || cleanId.indexOf('row_') === 0 || cleanId.indexOf('://') !== -1) {
      continue;
    }
    add('/media/file_' + cleanId + '.mpg');
    add('/media/' + cleanId + '.mpg');
    add('ffrt http://localhost/movie/' + cleanId);
    const numericOrStr = /^\d+$/.test(cleanId) ? Number(cleanId) : cleanId;
    const payload = JSON.stringify({
      type: 'movie',
      stream_id: numericOrStr,
      stream_source: null,
      target_container: [ext],
    });
    add(Buffer.from(payload, 'utf8').toString('base64'));
  }
  return out;
}
function isSmallBoundedRangeWebOs(rangeHdr) {
  if (!rangeHdr) return false;
  const m = String(rangeHdr).match(/bytes\s*=\s*(\d+)\s*-\s*(\d+)/i);
  if (!m) return false;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (!isFinite(start) || !isFinite(end) || end < start) return false;
  return (end - start + 1) <= 2 * 1024 * 1024;
}
function extractVodExtFromPathWebOs(val) {
  const clean = String(val || '').split('?')[0].split('#')[0].trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot >= clean.length - 1) return '';
  const ext = clean.slice(dot + 1).replace(/[^a-z0-9]/g, '');
  return VOD_ALLOWED_EXTS[ext] ? ext : '';
}
function extractVodExtWebOs(rawUrl, fallbackExt, secondaryUrl) {
  if (fallbackExt) {
    const cleaned = String(fallbackExt).trim().toLowerCase().replace(/^\./, '');
    if (VOD_ALLOWED_EXTS[cleaned]) return cleaned;
  }
  const urls = [rawUrl, secondaryUrl || ''];
  for (let i = 0; i < urls.length; i++) {
    const cand = String(urls[i] || '');
    if (!cand) continue;
    const pe = extractVodExtFromPathWebOs(cand);
    if (pe) return pe;
    const m = cand.match(/[?&](?:stream|file|name|extension|ext|container_extension|format)=([^&#]+)/ig);
    if (m) {
      for (let j = 0; j < m.length; j++) {
        const val = decodeURIComponent(m[j].slice(m[j].indexOf('=') + 1)).trim().toLowerCase().replace(/^\./, '');
        if (VOD_ALLOWED_EXTS[val]) return val;
        const qe = extractVodExtFromPathWebOs(val);
        if (qe) return qe;
      }
    }
  }
  return '';
}
function inferVodMime(targetUrl, fallbackExt, secondaryUrl) {
  const ext = extractVodExtWebOs(targetUrl, fallbackExt, secondaryUrl);
  if (ext === 'm3u8' || ext === 'm3u') return 'application/vnd.apple.mpegurl';
  if (ext === 'mkv') return 'video/x-matroska';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'avi') return 'video/x-msvideo';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'ts') return 'video/mp2t';
  if (ext === 'mpd') return 'application/dash+xml';
  return 'video/mp4';
}
function isGenericVodCtWebOs(rawCt) {
  const ct = String(rawCt || '').split(';')[0].trim().toLowerCase();
  return (
    !ct ||
    ct === 'application/octet-stream' ||
    ct === 'binary/octet-stream' ||
    ct === 'application/force-download' ||
    ct === 'application/x-download' ||
    ct === 'text/plain'
  );
}
function sniffVodMimeWebOs(chunk, fallbackMime) {
  if (!chunk || chunk.length < 4) return fallbackMime;
  if (chunk[0] === 0x1a && chunk[1] === 0x45 && chunk[2] === 0xdf && chunk[3] === 0xa3) {
    const sample = chunk.slice(0, Math.min(chunk.length, 64)).toString('latin1').toLowerCase();
    return sample.indexOf('webm') !== -1 ? 'video/webm' : 'video/x-matroska';
  }
  if (chunk.length >= 8 && chunk[4] === 0x66 && chunk[5] === 0x74 && chunk[6] === 0x79 && chunk[7] === 0x70) {
    return 'video/mp4';
  }
  if (
    chunk.length >= 12 &&
    chunk[0] === 0x52 && chunk[1] === 0x49 && chunk[2] === 0x46 && chunk[3] === 0x46 &&
    chunk[8] === 0x41 && chunk[9] === 0x56 && chunk[10] === 0x49 && chunk[11] === 0x20
  ) {
    return 'video/x-msvideo';
  }
  const head = chunk.slice(0, Math.min(chunk.length, 32)).toString('utf8').replace(/^\uFEFF/, '').trim().toUpperCase();
  if (head.indexOf('#EXTM3U') === 0) return 'application/vnd.apple.mpegurl';
  if (chunk[0] === 0x47 && (chunk.length < 189 || chunk[188] === 0x47)) return 'video/mp2t';
  return fallbackMime;
}
function inferVodMediaPathWebOs(sid, streamKind, upstreamUrl, containerExt) {
  if (streamKind === 'hls') return '/api/vod/stream/' + sid + '/index.m3u8';
  const ext = extractVodExtWebOs(upstreamUrl, containerExt) || 'mp4';
  const safeExt = ext === 'm3u8' || ext === 'm3u' ? 'mp4' : ext;
  return '/api/vod/stream/' + sid + '/media.' + safeExt;
}
function parseRangeStart(rangeHdr) {
  if (!rangeHdr) return 0;
  const m = String(rangeHdr).match(/bytes\s*=\s*(\d+)\s*-/i);
  return m ? (Number(m[1]) || 0) : 0;
}
function parseContentRangeHdr(val) {
  if (!val) return null;
  const m = String(val).match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? -1 : Number(m[3]) };
}
function extractVodSubtitleUrl(obj, origin) {
  if (!obj) return null;
  const raw = obj.subtitles || obj.subtitle || obj.subtitle_url;
  if (typeof raw === 'string' && raw.trim() && raw !== 'null') {
    const clean = raw.trim();
    if (/^https?:\/\//i.test(clean)) return clean;
    if (clean.charAt(0) === '/' && origin) return origin + clean;
  }
  if (Array.isArray(raw) && raw.length > 0) {
    const first = raw[0];
    const u = typeof first === 'string' ? first : String((first && (first.url || first.file)) || '');
    if (u && /^https?:\/\//i.test(u)) return u;
    if (u && u.charAt(0) === '/' && origin) return origin + u;
  }
  return null;
}
function isSyntheticEpId(id) {
  return Boolean(id && String(id).indexOf('_ep_') !== -1);
}
function tryVodCreateLinkWebOs(portal, apiType, cmd, seriesNumber, forcedStorage, streamId) {
  if (!portal.endpointUrl || !String(cmd || '').trim()) return Promise.resolve(null);
  const qp = [
    'type=' + encodeURIComponent(apiType),
    'action=create_link',
    'cmd=' + encodeURIComponent(String(cmd).trim()),
    'forced_storage=' + encodeURIComponent(forcedStorage),
    'disable_ad=0',
    'download=0',
    'JsHttpRequest=1-xml',
  ];
  if (seriesNumber > 0) qp.push('series=' + encodeURIComponent(String(seriesNumber)));
  return fetchJson(portal.endpointUrl + '?' + qp.join('&'), buildPortalHeaders(portal, portal.lastToken))
    .then(function (parsed) {
      const origin = extractOrigin(portal.endpointUrl || portal.portalUrl);
      const jsVal = parsed && parsed.js;
      let rawLink = '';
      let playToken = '';
      let subtitleUrl = null;
      if (typeof jsVal === 'string') rawLink = jsVal;
      else if (jsVal && typeof jsVal === 'object') {
        rawLink = String(jsVal.cmd || jsVal.url || jsVal.stream_url || jsVal.link || '').trim();
        playToken = String(jsVal.play_token || '').trim();
        subtitleUrl = extractVodSubtitleUrl(jsVal, origin);
      }
      if (!rawLink) rawLink = String((parsed && (parsed.cmd || parsed.url)) || '').trim();
      if (!playToken) playToken = String((parsed && parsed.play_token) || '').trim();
      if (!subtitleUrl) subtitleUrl = extractVodSubtitleUrl(parsed, origin);

      let cleaned = cleanCmd(rawLink);
      if (!cleaned) return null;
      const b64 = tryDecodeBase64Cmd(cleaned);
      if (b64) cleaned = cleanCmd(b64);
      if (cleaned.charAt(0) === '/' && origin) cleaned = origin + cleaned;
      if (!/^https?:\/\//i.test(cleaned)) return null;
      if (playToken && cleaned.toLowerCase().indexOf('play_token=') === -1) {
        cleaned += (cleaned.indexOf('?') !== -1 ? '&' : '?') + 'play_token=' + encodeURIComponent(playToken);
      }
      cleaned = repairPlayUrl(cleaned, portal.macAddress, streamId || '', false);
      if (!isValidResolvedVodUrlWebOs(cleaned)) return null;
      return { url: cleaned, subtitleUrl: subtitleUrl };
    })
    .catch(function () { return null; });
}

function collectVodCmdCandidates(rawCmd) {
  const out = [];
  function add(v) {
    const t = String(v || '').trim();
    if (t && out.indexOf(t) === -1) out.push(t);
  }
  add(rawCmd);
  const c = cleanCmd(rawCmd);
  if (c) add(c);
  const b = tryDecodeBase64Cmd(rawCmd);
  if (b) {
    add(b);
    const bc = cleanCmd(b);
    if (bc) add(bc);
  }
  return out;
}

function attemptVodCandidates(portal, cmdList, seriesNumber, streamId, triedMap) {
  const combos = [];
  for (let i = 0; i < cmdList.length; i++) {
    if (triedMap) triedMap[cmdList[i]] = true;
    combos.push({ cmd: cmdList[i], type: 'vod', fs: 'undefined' });
    combos.push({ cmd: cmdList[i], type: 'vod', fs: '0' });
  }
  let idx = 0;
  function next() {
    if (idx >= combos.length) return Promise.resolve(null);
    const c = combos[idx++];
    return tryVodCreateLinkWebOs(portal, c.type, c.cmd, seriesNumber, c.fs, streamId).then(function (hit) {
      return hit && hit.url ? hit : next();
    });
  }
  return next();
}

function resolveVodTwoStepWebOs(opts) {
  const targetMovieId = String(opts.movieId || '').trim();
  if (!targetMovieId || targetMovieId.indexOf('row_') === 0) {
    return Promise.resolve({ portal: opts.portal, chosenCmd: '', chosenStreamId: '' });
  }
  return getOrderedListWebOs(opts.portal, 'vod', opts.categoryId || '*', 1, '', targetMovieId)
    .then(function (r) {
      if (r.result.items.length > 0) {
        const list = r.result.items;
        const chosen = opts.seriesNumber > 0
          ? (list.filter(function (it) { return it.seriesNumber === opts.seriesNumber; })[0] || list[opts.seriesNumber - 1] || list[0])
          : list[0];
        if (chosen) {
          const sid = chosen.streamId || chosen.id;
          const synth = chosen.cmd || (sid ? '/media/file_' + sid + '.mpg' : '');
          if (synth) {
            return { portal: r.portal, chosenCmd: synth, chosenStreamId: sid };
          }
        }
      }
      return { portal: r.portal, chosenCmd: '', chosenStreamId: '' };
    })
    .catch(function () { return { portal: opts.portal, chosenCmd: '', chosenStreamId: '' }; });
}

function resolveVodPlaybackUrlWebOs(opts) {
  const seriesNumber = Math.max(0, Number(opts.seriesNumber || 0));
  const rawCmd = String(opts.cmd || '').trim();
  const cmdCands = collectVodCmdCandidates(rawCmd);
  const triedMap = {};
  const needAuth = opts.forceNewHandshake || !opts.portal.lastToken || !opts.portal.endpointUrl;
  const ready = needAuth ? authenticatePortal(opts.portal) : Promise.resolve({ portal: opts.portal });

  return ready.then(function (auth) {
    let activePortal = auth.portal;
    let twoStepSid = '';
    return attemptVodCandidates(activePortal, cmdCands, seriesNumber, opts.streamId, triedMap)
      .then(function (hit) {
        if (hit || opts.forceNewHandshake) return hit;
        return authenticatePortal(activePortal)
          .then(function (reauth) {
            activePortal = reauth.portal;
            return attemptVodCandidates(activePortal, cmdCands, seriesNumber, opts.streamId, triedMap);
          })
          .catch(function () { return null; });
      })
      .then(function (hit) {
        if (hit) return hit;
        return resolveVodTwoStepWebOs({
          portal: activePortal,
          categoryId: opts.categoryId,
          movieId: opts.movieId,
          seriesNumber: seriesNumber,
        }).then(function (two) {
          activePortal = two.portal;
          twoStepSid = two.chosenStreamId || '';
          if (!two.chosenCmd) return null;
          return attemptVodCandidates(
            activePortal,
            collectVodCmdCandidates(two.chosenCmd),
            seriesNumber,
            twoStepSid || opts.streamId,
            triedMap
          );
        });
      })
      .then(function (hit) {
        if (hit) return hit;
        const synthCands = buildVodSyntheticCmdsWebOs(
          [twoStepSid, opts.movieId, opts.streamId],
          opts.containerExtension
        ).filter(function (c) { return !triedMap[c]; });
        if (synthCands.length === 0) return null;
        return attemptVodCandidates(
          activePortal,
          synthCands,
          seriesNumber,
          twoStepSid || opts.streamId,
          triedMap
        );
      })
      .then(function (hit) {
        if (hit) return hit;
        const stripped = cleanCmd(rawCmd);
        const repaired = repairPlayUrl(stripped, activePortal.macAddress, opts.streamId || '', false);
        if (isValidResolvedVodUrlWebOs(repaired)) {
          return { url: repaired, subtitleUrl: null };
        }
        return null;
      })
      .then(function (hit) {
        if (!hit || !hit.url) throw new Error('Portal did not return a playable VOD stream URL.');
        const isHls = /\.m3u8?(\?|$)/i.test(hit.url);
        return {
          url: hit.url,
          streamKind: isHls ? 'hls' : 'file',
          subtitleUrl: hit.subtitleUrl || null,
          portal: activePortal,
        };
      });
  });
}

function buildEffectiveVodHeadersWebOs(session, targetUrl, rangeHdr) {
  let headers;
  if (session.useOriginalHeaders && !session.directOnly) {
    headers = buildPortalHeaders(session.portal, session.portal.lastToken);
  } else {
    headers = {
      'User-Agent': VOD_BROWSER_UA,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    if (!session.directOnly && session.portal && session.portal.portalUrl) {
      try {
        const pHost = urlMod.parse(session.portal.endpointUrl || session.portal.portalUrl || '').hostname;
        const tHost = urlMod.parse(targetUrl || '').hostname;
        if (pHost && tHost && sameRootDomain(pHost, tHost)) {
          const ph = buildPortalHeaders(session.portal, session.portal.lastToken);
          if (ph.Referer) headers.Referer = ph.Referer;
          if (ph.Cookie) headers.Cookie = ph.Cookie;
        }
      } catch (_e) {}
    }
  }
  headers['Accept-Encoding'] = 'identity';
  if (rangeHdr) headers.Range = rangeHdr;
  return headers;
}

function vodRawRequest(targetUrl, method, headers, timeoutMs, maxRedirects, onReqCreated, hop, isUsingCachedFinal) {
  const left = maxRedirects == null ? 8 : maxRedirects;
  const curHop = hop || 0;
  return new Promise(function (resolve, reject) {
    const parsed = urlMod.parse(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return reject(new Error('Unsupported URL scheme'));
    }
    const reqHeaders = Object.assign({}, headers);
    const hitPlay = isPlayPhpUrlWebOs(targetUrl) || String(targetUrl).toLowerCase().indexOf('/play/') !== -1;
    const forceClose = !isUsingCachedFinal && curHop === 0 && hitPlay;
    if (forceClose) {
      reqHeaders.Connection = 'close';
    } else {
      reqHeaders.Connection = 'keep-alive';
      reqHeaders['Cache-Control'] = 'no-cache';
      reqHeaders.Pragma = 'no-cache';
    }
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.path || '/',
        method: method || 'GET',
        headers: reqHeaders,
        agent: forceClose ? false : (parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent),
        timeout: timeoutMs || 25000,
        rejectUnauthorized: false,
      },
      function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && left > 0) {
          res.resume();
          const nextUrl = urlMod.resolve(targetUrl, String(res.headers.location).trim());
          const nextParsed = urlMod.parse(nextUrl);
          const nextHeaders = Object.assign({}, headers);
          if (!sameRootDomain(parsed.hostname, nextParsed.hostname)) {
            delete nextHeaders.Cookie;
            delete nextHeaders.Authorization;
            delete nextHeaders.Referer;
            delete nextHeaders['X-User-Agent'];
          }
          return vodRawRequest(nextUrl, method, nextHeaders, timeoutMs, left - 1, onReqCreated, curHop + 1, false).then(resolve, reject);
        }
        resolve({ res: res, finalUrl: targetUrl, redirected: curHop > 0 });
      }
    );
    if (typeof onReqCreated === 'function') onReqCreated(req);
    req.on('timeout', function () {
      req.destroy(new Error('VOD request timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

function refreshVodSessionForGenWebOs(session, failedGen) {
  if (session.directOnly) return Promise.resolve(false);
  const currentGen = Number(session.tokenGeneration || 0);
  if (failedGen < currentGen) {
    return Promise.resolve(true);
  }
  if (session.refreshPromise && session.refreshGen === failedGen) {
    return session.refreshPromise;
  }
  if (session.refreshAttempts >= VOD_MAX_REFRESH) return Promise.resolve(false);
  session.refreshAttempts++;
  session.refreshGen = failedGen;
  const p = resolveVodPlaybackUrlWebOs({
    portal: session.portal,
    mediaType: session.mediaType,
    cmd: session.cmd,
    movieId: session.movieId,
    seriesNumber: session.seriesNumber,
    streamId: session.streamId,
    containerExtension: session.containerExtension || '',
    categoryId: session.categoryId,
    forceNewHandshake: session.refreshAttempts >= 2,
  })
    .then(function (resolved) {
      session.portal = resolved.portal;
      session.initialUpstreamUrl = resolved.url;
      session.resolvedUpstreamUrl = null;
      session.streamKind = resolved.streamKind;
      if (resolved.subtitleUrl) session.subtitleUrl = resolved.subtitleUrl;
      session.tokenGeneration = Number(session.tokenGeneration || 0) + 1;
      session.refreshAttempts = 0;
      return true;
    })
    .catch(function () { return false; })
    .then(function (ok) {
      if (session.refreshPromise === p) {
        session.refreshPromise = null;
        session.refreshGen = null;
      }
      return ok;
    });
  session.refreshPromise = p;
  return p;
}

function openVodUpstreamWithRecoveryWebOs(session, method, rangeHdr, state, isOpenStream, forceRefreshBeforeFirst) {
  let attempt = 0;
  let lastResult = null;
  let flippedThisCall = false;
  let forcedRefreshDone = false;
  function step() {
    attempt++;
    if (state.aborted || attempt > 6) {
      return Promise.resolve(lastResult);
    }
    if (forceRefreshBeforeFirst && !forcedRefreshDone && !session.directOnly) {
      forcedRefreshDone = true;
      const genBefore = Number(session.tokenGeneration || 0);
      return refreshVodSessionForGenWebOs(session, genBefore).then(function (ok) {
        if (ok) return step();
        return step();
      });
    }
    if (!session.resolvedUpstreamUrl && session.resolveRedirectPromise) {
      return session.resolveRedirectPromise.then(step, step);
    }
    let releaseGate = null;
    if (!session.resolvedUpstreamUrl && !session.resolveRedirectPromise) {
      session.resolveRedirectPromise = new Promise(function (resolve) {
        releaseGate = resolve;
      });
    }
    function clearGate() {
      if (releaseGate) {
        releaseGate();
        releaseGate = null;
        session.resolveRedirectPromise = null;
      }
    }

    const seenGen = Number(session.tokenGeneration || 0);
    const usingCached = Boolean(session.resolvedUpstreamUrl);
    const targetUrl = session.resolvedUpstreamUrl || session.initialUpstreamUrl;
    const hdrs = buildEffectiveVodHeadersWebOs(session, targetUrl, rangeHdr);
    return vodRawRequest(targetUrl, method, hdrs, 30000, 8, function (r) {
      state.req = r;
      if (isOpenStream) session.openReq = r;
    }, 0, usingCached).then(function (out) {
      const code = out.res.statusCode || 0;
      if ((code >= 200 && code < 300) || code === 416) {
        session.refreshAttempts = 0;
        if (out.redirected || !isPlayPhpUrlWebOs(out.finalUrl)) {
          session.resolvedUpstreamUrl = out.finalUrl;
        }
        clearGate();
        return out;
      }
      clearGate();
      if (isRecoverableVodStatus(code) || code === 429 || code === 503) {
        lastResult = out;
        out.res.resume();
        if ((code === 462 || code === 429 || code === 503) && session.openReq && session.openReq !== state.req) {
          try { session.openReq.destroy(); } catch (_e) {}
          session.openReq = null;
          return new Promise(function (r) { setTimeout(r, 60); }).then(step);
        }
        if (Number(session.tokenGeneration || 0) > seenGen) {
          return step();
        }
        if (!flippedThisCall && !session.headerFallbackTried && !session.directOnly) {
          flippedThisCall = true;
          session.headerFallbackTried = true;
          session.useOriginalHeaders = !session.useOriginalHeaders;
          return new Promise(function (r) { setTimeout(r, 60); }).then(step);
        }
        if (session.resolvedUpstreamUrl) {
          session.resolvedUpstreamUrl = null;
          return new Promise(function (r) { setTimeout(r, 100); }).then(step);
        }
        return refreshVodSessionForGenWebOs(session, seenGen).then(function (ok) {
          if (ok) return new Promise(function (r) { setTimeout(r, 120); }).then(step);
          return out;
        });
      }
      return out;
    }).catch(function () {
      clearGate();
      if (state.aborted) return null;
      if (Number(session.tokenGeneration || 0) > seenGen) {
        return step();
      }
      if (session.resolvedUpstreamUrl) {
        session.resolvedUpstreamUrl = null;
        return new Promise(function (r) { setTimeout(r, 80); }).then(step);
      }
      return refreshVodSessionForGenWebOs(session, seenGen).then(function (ok) {
        if (ok) return step();
        if (attempt < 6) return new Promise(function (r) { setTimeout(r, 150 * attempt); }).then(step);
        return null;
      });
    });
  }
  return step();
}

function getStbProfile(model) {
  const clean = String(model || 'MAG420').trim().toUpperCase().replace(/[\s-]/g, '');
  return STB_PROFILES[clean] || STB_PROFILES.MAG420;
}

function normalizeMac(raw) {
  const hex = String(raw || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 12) return null;
  return hex.match(/.{2}/g).join(':');
}

function deriveSerial(mac) {
  return crypto.createHash('md5').update(mac.toUpperCase()).digest('hex').slice(0, 13).toUpperCase();
}

function deriveDeviceId(mac, salt) {
  return crypto.createHash('sha256').update(mac.toUpperCase() + (salt || '')).digest('hex').toUpperCase();
}

function normalizePortalInput(rawUrl) {
  let clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) clean = 'http://' + clean;
  return clean;
}

function extractOrigin(rawUrl) {
  const p = urlMod.parse(normalizePortalInput(rawUrl));
  if (!p.protocol || !p.host) return '';
  return p.protocol + '//' + p.host;
}

function buildEndpointCandidates(rawPortalUrl, cachedEndpoint) {
  const normalized = normalizePortalInput(rawPortalUrl);
  const out = [];
  const add = function (u) {
    if (u && out.indexOf(u) === -1) out.push(u);
  };
  if (cachedEndpoint && String(cachedEndpoint).trim()) add(String(cachedEndpoint).trim());

  const p = urlMod.parse(normalized);
  const origin = extractOrigin(normalized);
  if (!origin) return out;

  let pathname = (p.pathname || '').replace(/\/+$/, '');
  if (/\.php$/i.test(pathname)) add(origin + pathname);
  if (/\/index\.html$/i.test(pathname)) pathname = pathname.replace(/\/index\.html$/i, '');
  if (/\/c$/i.test(pathname)) pathname = pathname.slice(0, -2);
  else if (/\/server\/load\.php$/i.test(pathname)) pathname = pathname.slice(0, -16);
  else if (/\/portal\.php$/i.test(pathname)) pathname = pathname.slice(0, -11);
  pathname = pathname.replace(/\/+$/, '');

  if (pathname) {
    if (/\/stalker_portal$/i.test(pathname)) {
      add(origin + pathname + '/server/load.php');
      add(origin + pathname + '/portal.php');
    } else {
      add(origin + pathname + '/portal.php');
      add(origin + pathname + '/server/load.php');
      add(origin + pathname + '/stalker_portal/server/load.php');
    }
  }
  add(origin + '/portal.php');
  add(origin + '/server/load.php');
  add(origin + '/stalker_portal/server/load.php');
  add(origin + '/c/server/load.php');
  return out;
}

function sameRootDomain(hostA, hostB) {
  const a = String(hostA || '').toLowerCase().replace(/\.$/, '');
  const b = String(hostB || '').toLowerCase().replace(/\.$/, '');
  if (!a || !b) return false;
  if (a === b) return true;
  if (net.isIP(a) || net.isIP(b)) return a === b;
  const pa = a.split('.');
  const pb = b.split('.');
  if (pa.length < 2 || pb.length < 2) return a === b;
  return pa.slice(-2).join('.') === pb.slice(-2).join('.');
}

function buildPortalHeaders(portal, tokenOverride) {
  const profile = getStbProfile(portal.stbModel);
  const mac = normalizeMac(portal.macAddress) || String(portal.macAddress || '').trim();
  const token = String(tokenOverride != null ? tokenOverride : portal.lastToken || '').trim();
  const refBase = String(portal.endpointUrl || portal.portalUrl || '')
    .split('/server/load.php')[0]
    .split('/portal.php')[0]
    .replace(/\/+$/, '');

  const h = {
    'User-Agent': profile.userAgent,
    'X-User-Agent': profile.xUserAgent,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'identity',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    Cookie: 'mac=' + mac + '; stb_lang=en; timezone=UTC',
  };
  if (refBase) h.Referer = refBase.endsWith('/c') ? refBase + '/' : refBase + '/c/';
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}

function cleanCmd(raw) {
  let s = String(raw || '').trim().replace(/^["']|["']$/g, '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  ['ffmpeg ', 'ffrt ', 'ffrt2 ', 'ffrt3 ', 'ffrt4 ', 'auto '].forEach(function (prefix) {
    if (s.toLowerCase().indexOf(prefix) === 0) s = s.slice(prefix.length).trim();
  });
  const m = s.search(/https?:\/\//i);
  if (m >= 0) return s.slice(m).trim().split(/\s+/)[0];
  return s;
}

function repairPlayUrl(rawUrl, mac, streamId, preferM3u8) {
  const trimmed = String(rawUrl || '').trim();
  if (trimmed.toLowerCase().indexOf('/play/') === -1 || trimmed.toLowerCase().indexOf('.php') === -1) {
    return trimmed;
  }
  const qIdx = trimmed.indexOf('?');
  if (qIdx < 0) return trimmed;
  const base = trimmed.slice(0, qIdx);
  const query = trimmed.slice(qIdx + 1);
  const isLive = base.toLowerCase().indexOf('/play/live.php') !== -1;

  const rebuilt = query.split('&').filter(Boolean).map(function (seg) {
    const eq = seg.indexOf('=');
    const k = eq >= 0 ? seg.slice(0, eq) : seg;
    let v = eq >= 0 ? seg.slice(eq + 1) : '';
    const lk = k.toLowerCase();
    if (lk === 'mac' && mac && (!v || v.toLowerCase().indexOf('%3a') !== -1)) v = mac;
    else if (lk === 'stream' && !v && streamId) v = streamId;
    else if (lk === 'extension' && isLive) {
      const vl = v.toLowerCase();
      if (!vl || vl === 'null' || vl === 'hls' || (vl === 'ts' && preferM3u8) || (vl === 'm3u8' && !preferM3u8)) {
        v = preferM3u8 ? 'm3u8' : 'ts';
      }
    } else {
      v = v.replace(/ /g, '%20');
    }
    return k + '=' + v;
  });
  return base + '?' + rebuilt.join('&');
}

const ZEN_HTTPS_FALLBACK_TTL_MS = 10 * 60 * 1000;
const ZEN_HTTPS_FALLBACK_MAX = 256;
const zenDowngradedHosts = Object.create(null);
let zenDowngradedCount = 0;

const zenHostMinIntervalMs = Object.create(null);
const zenHostNextSlotMs = Object.create(null);

const ZEN_MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function zenOriginKey(rawUrl) {
  try {
    const p = urlMod.parse(String(rawUrl || ''));
    if (!p.protocol || !p.host) return '';
    return (p.protocol + '//' + p.host).toLowerCase();
  } catch (e) {
    return '';
  }
}

function parseRetryAfterMs(headerVal) {
  const raw = String(headerVal || '').trim();
  if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return 0;
  const sec = Number(raw);
  if (!isFinite(sec) || sec <= 0) return 0;
  return Math.max(500, Math.min(4000, Math.round(sec * 1000)));
}

function recordHostRateLimited(rawUrl, retryAfterMs) {
  const key = zenOriginKey(rawUrl);
  if (!key) return;
  const clamped = Math.max(1150, Math.min(3000, retryAfterMs || 1150));
  if (!zenHostMinIntervalMs[key] || clamped > zenHostMinIntervalMs[key]) {
    zenHostMinIntervalMs[key] = clamped;
  }
  const next = Date.now() + clamped;
  if (!zenHostNextSlotMs[key] || next > zenHostNextSlotMs[key]) {
    zenHostNextSlotMs[key] = next;
  }
}

function paceHostRequest(rawUrl) {
  const key = zenOriginKey(rawUrl);
  if (!key) return Promise.resolve();
  const interval = zenHostMinIntervalMs[key] || 0;
  if (interval <= 0) return Promise.resolve();
  const now = Date.now();
  const slot = zenHostNextSlotMs[key] || now;
  const scheduled = Math.max(now, slot);
  zenHostNextSlotMs[key] = scheduled + interval;
  const waitMs = scheduled - now;
  if (waitMs <= 0) return Promise.resolve();
  return new Promise(function (resolve) {
    setTimeout(resolve, Math.min(waitMs, 3500));
  });
}

function formatDdMmYyyy(day, month, year) {
  if (year < 2000 || year > 2150 || month < 1 || month > 12 || day < 1) return null;
  let maxDay = 31;
  if (month === 2) maxDay = ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 29 : 28;
  else if (month === 4 || month === 6 || month === 9 || month === 11) maxDay = 30;
  if (day > maxDay) return null;
  return (day < 10 ? '0' : '') + day + '/' + (month < 10 ? '0' : '') + month + '/' + year;
}

function formatExpirationDate(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === '0' || lower === 'null' || lower === 'none' || lower === 'unlimited' || lower === 'never' || lower === 'n/a' ||
      lower.indexOf('0000-00-00') === 0 || lower.indexOf('1970-01-01') === 0 ||
      lower.indexOf('00/00/0000') === 0 || lower.indexOf('00.00.0000') === 0) {
    return null;
  }
  if (/^\d{9,13}$/.test(s)) {
    const val = Number(s);
    if (!isFinite(val) || val <= 0) return null;
    const d = new Date(s.length <= 10 ? val * 1000 : val);
    if (isNaN(d.getTime())) return null;
    return formatDdMmYyyy(d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear());
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return formatDdMmYyyy(Number(m[3]), Number(m[2]), Number(m[1]));
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:[T\s,].*)?$/);
  if (m && ZEN_MONTHS[m[1].toLowerCase()]) return formatDdMmYyyy(Number(m[2]), ZEN_MONTHS[m[1].toLowerCase()], Number(m[3]));
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})(?:[T\s,].*)?$/);
  if (m && ZEN_MONTHS[m[2].toLowerCase()]) return formatDdMmYyyy(Number(m[1]), ZEN_MONTHS[m[2].toLowerCase()], Number(m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const y = Number(m[3]);
    return (p2 > 12 && p1 >= 1 && p1 <= 12) ? formatDdMmYyyy(p2, p1, y) : formatDdMmYyyy(p1, p2, y);
  }
  return null;
}

function extractExpirationFromJson(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const keys = [
    'expire_billing_date', 'exp_date', 'end_date', 'tariff_expired_date',
    'expired_date', 'expiry_date', 'expiration_date', 'expire_date',
    'account_expire', 'expiry', 'expiration', 'phone',
  ];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (obj[k] === null || obj[k] === undefined) continue;
    const formatted = formatExpirationDate(obj[k]);
    if (formatted) return formatted;
  }
  return null;
}

function isHostUnreachableError(err) {
  const msg = String((err && (err.code || '') + ' ' + (err.message || '')) || err || '').toLowerCase();
  return msg.indexOf('enotfound') !== -1 ||
    msg.indexOf('eai_again') !== -1 ||
    msg.indexOf('econnrefused') !== -1 ||
    msg.indexOf('ehostunreach') !== -1 ||
    msg.indexOf('enetunreach') !== -1 ||
    msg.indexOf('failed to connect') !== -1 ||
    msg.indexOf('connect timed out') !== -1;
}

function isDeviceProfileRejectedBody(body) {
  const lower = String(body || '').trim().toLowerCase();
  if (!lower) return false;
  if (lower.indexOf('wrong device') !== -1 || lower.indexOf('unsupported stb') !== -1 ||
      lower.indexOf('unsupported device') !== -1 || lower.indexOf('stb not supported') !== -1 ||
      lower.indexOf('device not supported') !== -1 || lower.indexOf('incorrect stb') !== -1 ||
      lower.indexOf('invalid stb_type') !== -1 || lower.indexOf('wrong stb_type') !== -1 ||
      lower.indexOf('stb_type not allowed') !== -1 || lower.indexOf('stb_type mismatch') !== -1) {
    return true;
  }
  if (lower.indexOf('stb_type') === -1) return false;
  try {
    const root = JSON.parse(body);
    const js = root && root.js;
    const hasErr = Boolean((root && typeof root.error === 'string' && root.error.trim()) ||
      (js && typeof js === 'object' && typeof js.error === 'string' && js.error.trim()));
    const jsRej = js === null || js === undefined || js === false || (typeof js === 'string' && !js.trim());
    return hasErr || jsRej;
  } catch (e) {
    return true;
  }
}

function isEligibleHttpsFallback(parsed) {
  if (!parsed || parsed.protocol !== 'https:') return false;
  if (parsed.port && String(parsed.port) !== '443') return false;
  const host = String(parsed.hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  return true;
}

function shouldFallbackHttpsError(err) {
  const msg = String((err && (err.code || '') + ' ' + (err.message || '')) || err || '').toLowerCase();
  return msg.indexOf('econnrefused') !== -1 || msg.indexOf('ehostunreach') !== -1 ||
    msg.indexOf('enetunreach') !== -1 || msg.indexOf('econnreset') !== -1 ||
    msg.indexOf('ssl') !== -1 || msg.indexOf('tls') !== -1 ||
    msg.indexOf('cert') !== -1 || msg.indexOf('wrong version') !== -1 ||
    msg.indexOf('handshake') !== -1 || msg.indexOf('etimedout') !== -1 ||
    msg.indexOf('timed out') !== -1;
}

function isHostHttpsDowngraded(host) {
  const key = String(host || '').toLowerCase();
  const exp = zenDowngradedHosts[key];
  if (!exp) return false;
  if (Date.now() >= exp) {
    delete zenDowngradedHosts[key];
    zenDowngradedCount = Math.max(0, zenDowngradedCount - 1);
    return false;
  }
  return true;
}

function markHostHttpsDowngraded(host) {
  const key = String(host || '').toLowerCase();
  if (!key) return;
  if (!zenDowngradedHosts[key]) {
    if (zenDowngradedCount >= ZEN_HTTPS_FALLBACK_MAX) {
      const keys = Object.keys(zenDowngradedHosts);
      for (let i = 0; i < keys.length; i++) delete zenDowngradedHosts[keys[i]];
      zenDowngradedCount = 0;
    }
    zenDowngradedCount++;
  }
  zenDowngradedHosts[key] = Date.now() + ZEN_HTTPS_FALLBACK_TTL_MS;
}

function clearHostHttpsDowngraded(host) {
  const key = String(host || '').toLowerCase();
  if (zenDowngradedHosts[key]) {
    delete zenDowngradedHosts[key];
    zenDowngradedCount = Math.max(0, zenDowngradedCount - 1);
  }
}

function rewriteHttpsToHttpUrl(rawUrl) {
  const p = urlMod.parse(rawUrl);
  if (p.protocol !== 'https:') return null;
  if (p.port && String(p.port) !== '443') return null;
  return 'http://' + p.hostname + (p.path || '/');
}

function singleRawRequest(targetUrl, headers, timeoutMs, onReqCreated) {
  return new Promise(function (resolve, reject) {
    const parsed = urlMod.parse(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return reject(new Error('Unsupported URL scheme'));
    }
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.path || '/',
        method: 'GET',
        headers: headers,
        agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : httpKeepAliveAgent,
        timeout: timeoutMs || REQUEST_TIMEOUT_MS,
        rejectUnauthorized: false,
      },
      function (res) {
        resolve({ res: res, parsed: parsed, finalUrl: targetUrl });
      }
    );
    if (typeof onReqCreated === 'function') onReqCreated(req);
    req.on('timeout', function () {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

function rawRequest(targetUrl, headers, timeoutMs, maxRedirects, onReqCreated) {
  const left = maxRedirects == null ? 5 : maxRedirects;
  const parsedOrig = urlMod.parse(targetUrl);
  const canFallback = isEligibleHttpsFallback(parsedOrig);
  const curHost = String(parsedOrig.hostname || '').toLowerCase();
  let usingDowngraded = false;
  let fetchUrl = targetUrl;

  if (canFallback && isHostHttpsDowngraded(curHost)) {
    const downgradedUrl = rewriteHttpsToHttpUrl(targetUrl);
    if (downgradedUrl) {
      fetchUrl = downgradedUrl;
      usingDowngraded = true;
    }
  }

  const firstTimeout = (canFallback && !usingDowngraded)
    ? Math.min(timeoutMs || REQUEST_TIMEOUT_MS, 3500)
    : (timeoutMs || REQUEST_TIMEOUT_MS);

  return singleRawRequest(fetchUrl, headers, firstTimeout, onReqCreated)
    .catch(function (err) {
      if (usingDowngraded) {
        clearHostHttpsDowngraded(curHost);
        return singleRawRequest(targetUrl, headers, timeoutMs || REQUEST_TIMEOUT_MS, onReqCreated).catch(function () {
          throw err;
        });
      }
      if (canFallback && shouldFallbackHttpsError(err)) {
        const httpUrl = rewriteHttpsToHttpUrl(targetUrl);
        if (!httpUrl) throw err;
        return singleRawRequest(httpUrl, headers, Math.min(timeoutMs || REQUEST_TIMEOUT_MS, 5000), onReqCreated)
          .then(function (okOut) {
            markHostHttpsDowngraded(curHost);
            return okOut;
          })
          .catch(function (httpErr) {
            if (!shouldFallbackHttpsError(httpErr)) {
              markHostHttpsDowngraded(curHost);
              throw httpErr;
            }
            throw err;
          });
      }
      throw err;
    })
    .then(function (out) {
      const res = out.res;
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && left > 0) {
        res.resume();
        const nextUrl = urlMod.resolve(out.finalUrl, res.headers.location);
        const nextParsed = urlMod.parse(nextUrl);
        const nextHeaders = Object.assign({}, headers);
        if (!sameRootDomain(out.parsed.hostname, nextParsed.hostname)) {
          delete nextHeaders.Cookie;
          delete nextHeaders.Authorization;
          delete nextHeaders.Referer;
        }
        return rawRequest(nextUrl, nextHeaders, timeoutMs, left - 1, onReqCreated);
      }
      return { res: res, finalUrl: out.finalUrl };
    });
}

function decompressBody(buf, contentEncoding) {
  return new Promise(function (resolve) {
    if (!buf || buf.length === 0) return resolve(Buffer.alloc(0));
    const enc = String(contentEncoding || '').toLowerCase();
    const looksGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
    if (enc.indexOf('gzip') !== -1 || looksGzip) {
      return zlib.gunzip(buf, function (err, decoded) {
        resolve(err ? buf : decoded);
      });
    }
    if (enc.indexOf('deflate') !== -1) {
      return zlib.inflate(buf, function (err, decoded) {
        if (!err) return resolve(decoded);
        zlib.inflateRaw(buf, function (rawErr, rawDecoded) {
          resolve(rawErr ? buf : rawDecoded);
        });
      });
    }
    resolve(buf);
  });
}

function fetchText(targetUrl, headers, timeoutMs) {
  return paceHostRequest(targetUrl).then(function () {
    return rawRequest(targetUrl, headers, timeoutMs || REQUEST_TIMEOUT_MS, 5);
  }).then(function (out) {
    return new Promise(function (resolve, reject) {
      const chunks = [];
      out.res.on('data', function (c) { chunks.push(c); });
      out.res.on('end', function () {
        const rawBuf = Buffer.concat(chunks);
        decompressBody(rawBuf, out.res.headers && out.res.headers['content-encoding']).then(function (decoded) {
          resolve({
            status: out.res.statusCode,
            headers: out.res.headers || {},
            finalUrl: out.finalUrl,
            text: decoded.toString('utf8'),
          });
        });
      });
      out.res.on('error', reject);
    });
  });
}

function fetchJson(targetUrl, headers) {
  return fetchText(targetUrl, headers, REQUEST_TIMEOUT_MS).then(function (r) {
    if (r.status < 200 || r.status >= 300) {
      if (r.status === 429) {
        recordHostRateLimited(targetUrl, parseRetryAfterMs(r.headers && r.headers['retry-after']));
      }
      if (r.status >= 400 && isDeviceProfileRejectedBody(r.text)) {
        throw new Error('Portal rejected STB profile (HTTP ' + r.status + ')');
      }
      throw new Error('Portal returned HTTP ' + r.status);
    }
    return JSON.parse(r.text.trim());
  });
}

const STB_MODEL_ORDER = ['MAG420', 'MAG424', 'MAG322', 'MAG254', 'MAG250'];

function getStbFallbackOrder(preferred) {
  const clean = String(preferred || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const list = [];
  if (clean && STB_PROFILES[clean]) list.push(STB_PROFILES[clean]);
  STB_MODEL_ORDER.forEach(function (m) {
    if (m !== clean && STB_PROFILES[m]) list.push(STB_PROFILES[m]);
  });
  return list;
}

function detectHintedModel(profJs) {
  const fields = [profJs.stb_type, profJs.default_stb_type, profJs.model, profJs.allowed_stb_types];
  for (let i = 0; i < fields.length; i++) {
    const raw = fields[i];
    const txt = Array.isArray(raw) ? raw.join(' ') : String(raw || '');
    const upper = txt.toUpperCase();
    for (let j = 0; j < STB_MODEL_ORDER.length; j++) {
      if (upper.indexOf(STB_MODEL_ORDER[j]) !== -1) return STB_MODEL_ORDER[j];
    }
  }
  return null;
}

function authenticatePortal(portal) {
  const mac = normalizeMac(portal.macAddress);
  if (!mac) return Promise.reject(new Error('Invalid MAC address'));
  const candidates = buildEndpointCandidates(portal.portalUrl, portal.endpointUrl);
  const serialNumber = portal.serialNumber || deriveSerial(mac);
  const deviceId = portal.deviceId || deriveDeviceId(mac);
  const profiles = getStbFallbackOrder(portal.stbModel);

  let epIdx = 0;
  let profIdx = 0;
  let endpointResponded = false;
  let fallbackResult = null;
  let lastError = new Error('Could not reach portal endpoint');

  function step() {
    if (epIdx >= candidates.length) {
      return fallbackResult ? Promise.resolve(fallbackResult) : Promise.reject(lastError);
    }
    if (profIdx >= profiles.length) {
      if (fallbackResult) return Promise.resolve(fallbackResult);
      epIdx++;
      profIdx = 0;
      endpointResponded = false;
      return step();
    }

    const endpoint = candidates[epIdx];
    const profile = profiles[profIdx++];
    const cand = Object.assign({}, portal, {
      endpointUrl: endpoint,
      macAddress: mac,
      serialNumber: serialNumber,
      deviceId: deviceId,
      stbModel: profile.model,
    });
    const hsUrl = endpoint + '?type=stb&action=handshake&token=' + encodeURIComponent(portal.lastToken || '') + '&JsHttpRequest=1-xml';

    return fetchJson(hsUrl, buildPortalHeaders(cand, portal.lastToken || ''))
      .then(function (hs) {
        endpointResponded = true;
        const token = String((hs && hs.js && hs.js.token) || portal.lastToken || '').trim();
        if (!token) {
          lastError = new Error('Portal returned empty token');
          return step();
        }
        cand.lastToken = token;

        const metrics = encodeURIComponent(JSON.stringify({
          mac: mac,
          sn: serialNumber,
          type: 'STB',
          model: profile.model,
          uid: '',
          random: crypto.randomBytes(8).toString('hex'),
        }));
        const profUrl =
          endpoint + '?type=stb&action=get_profile&hd=1&ver=' + encodeURIComponent(profile.imageDescription) +
          '&num_banks=2&sn=' + encodeURIComponent(serialNumber) + '&stb_type=' + profile.model +
          '&image_version=' + profile.imageVersion + '&video_out=hdmi&device_id=' + encodeURIComponent(deviceId) +
          '&device_id2=' + encodeURIComponent(deriveDeviceId(mac, '_2')) + '&signature=&auth_second_step=1' +
          '&hw_version=' + profile.hwVersion + '&not_valid_token=0&client_type=STB&hw_version_2=' + profile.hwVersion +
          '&timestamp=' + Math.floor(Date.now() / 1000) + '&api_signature=' + profile.apiSignature +
          '&metrics=' + metrics + '&JsHttpRequest=1-xml';

        return fetchJson(profUrl, buildPortalHeaders(cand, token))
          .then(function (profResp) {
            const profJs = (profResp && profResp.js && typeof profResp.js === 'object') ? profResp.js : {};
            const wt = Number(profJs.watchdog_timeout || 25);
            const watchdogTimeoutSec = (isFinite(wt) && wt >= 10 && wt <= 180) ? Math.round(wt) : 25;
            const hasData = Boolean(profJs.id || profJs.mac || profJs.watchdog_timeout || profJs.status === 0 || profJs.status === '0' || profJs.status === 1 || profJs.status === '1');
            const detected = (hasData && !profJs.msg && detectHintedModel(profJs)) || profile.model;
            cand.stbModel = detected;
            cand.expirationDate = extractExpirationFromJson(profJs) || portal.expirationDate || null;

            const finalizeExp = cand.expirationDate
              ? Promise.resolve(cand.expirationDate)
              : fetchJson(endpoint + '?type=account_info&action=get_main_info&JsHttpRequest=1-xml', buildPortalHeaders(cand, token))
                  .then(function (acct) { return extractExpirationFromJson(acct && acct.js); })
                  .catch(function () { return null; });

            return finalizeExp.then(function (exp) {
              if (exp) cand.expirationDate = exp;
              const resObj = { portal: cand, endpointUrl: endpoint, token: token, stbModel: detected, watchdogTimeoutSec: watchdogTimeoutSec };
              if (hasData && !profJs.msg) {
                return resObj;
              }
              if (!fallbackResult) fallbackResult = resObj;
              return step();
            });
          })
          .catch(function () {
            if (!fallbackResult) {
              fallbackResult = { portal: cand, endpointUrl: endpoint, token: token, stbModel: profile.model, watchdogTimeoutSec: 25 };
            }
            return step();
          });
      })
      .catch(function (err) {
        lastError = err || lastError;
        if (isHostUnreachableError(lastError)) {
          return Promise.reject(lastError);
        }
        if (!endpointResponded && /ENOTFOUND|ECONNREFUSED|timed out|HTTP 404|HTTP 405|Unexpected token/i.test(String(lastError.message || lastError))) {
          profIdx = profiles.length;
        }
        return step();
      });
  }

  return step();
}

function revertToTsIfLivePlay(rawUrl) {
  if (rawUrl.toLowerCase().indexOf('/play/live.php') === -1) return rawUrl;
  const qIdx = rawUrl.indexOf('?');
  if (qIdx < 0) return rawUrl;
  const base = rawUrl.slice(0, qIdx);
  const query = rawUrl.slice(qIdx + 1);
  let changed = false;
  const rebuilt = query.split('&').filter(Boolean).map(function (seg) {
    const eq = seg.indexOf('=');
    const k = eq >= 0 ? seg.slice(0, eq) : seg;
    const v = eq >= 0 ? seg.slice(eq + 1) : '';
    if (k.toLowerCase() === 'extension' && (v.toLowerCase() === 'm3u8' || v.toLowerCase() === 'hls')) {
      changed = true;
      return k + '=ts';
    }
    return seg;
  });
  return changed ? base + '?' + rebuilt.join('&') : rawUrl;
}

function isValidM3u8(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').trim();
  return /^#EXTM3U/i.test(cleaned) || /#EXT-X-TARGETDURATION|#EXT-X-STREAM-INF|#EXTINF:/i.test(cleaned);
}

function createStreamLink(portal, mediaType, cmd, seriesNumber, streamId, preferM3u8) {
  const rawCmd = String(cmd || '').trim();
  const directStripped = cleanCmd(rawCmd);

  function attempt(p, forcedStorage, includeChId) {
    const qp = [
      'type=' + encodeURIComponent(mediaType === 'vod' ? 'vod' : 'itv'),
      'action=create_link',
      'cmd=' + encodeURIComponent(rawCmd),
      'series=' + encodeURIComponent(String(seriesNumber || 0)),
      'forced_storage=' + encodeURIComponent(forcedStorage || 'undefined'),
      'disable_ad=0',
      'download=0',
      'JsHttpRequest=1-xml',
    ];
    if (includeChId && streamId && mediaType === 'itv') qp.push('ch_id=' + encodeURIComponent(streamId));

    return fetchJson(p.endpointUrl + '?' + qp.join('&'), buildPortalHeaders(p, p.lastToken)).then(function (parsed) {
      const js = parsed && parsed.js;
      let rawLink = typeof js === 'string' ? js : String((js && (js.cmd || js.url || js.stream_url || js.link)) || parsed.cmd || parsed.url || '');
      let playToken = String((js && js.play_token) || parsed.play_token || '').trim();
      let cleaned = cleanCmd(rawLink);
      if (!cleaned) throw new Error('Empty stream link from portal');
      if (cleaned.charAt(0) === '/') cleaned = extractOrigin(p.endpointUrl || p.portalUrl) + cleaned;
      if (playToken && cleaned.toLowerCase().indexOf('play_token=') === -1) {
        cleaned += (cleaned.indexOf('?') >= 0 ? '&' : '?') + 'play_token=' + encodeURIComponent(playToken);
      }
      if (mediaType === 'itv') cleaned = repairPlayUrl(cleaned, p.macAddress, streamId || '', Boolean(preferM3u8));
      return { url: cleaned, portal: p };
    });
  }

  const ready = portal.lastToken && portal.endpointUrl
    ? Promise.resolve({ portal: portal })
    : authenticatePortal(portal);

  return ready.then(function (auth) {
    return attempt(auth.portal, 'undefined', true).catch(function (firstErr) {
      return attempt(auth.portal, '0', false).catch(function () {
        return authenticatePortal(auth.portal).then(function (refreshed) {
          return attempt(refreshed.portal, 'undefined', true);
        }).catch(function () {
          if (/^https?:\/\//i.test(directStripped) && directStripped.indexOf('localhost/ch/') === -1) {
            const fallbackUrl = mediaType === 'itv'
              ? repairPlayUrl(directStripped, auth.portal.macAddress, streamId || '', Boolean(preferM3u8))
              : directStripped;
            return { url: fallbackUrl, portal: auth.portal };
          }
          throw firstErr;
        });
      });
    });
  });
}

function buildHlsCandidates(rawUrl) {
  const out = [];
  const seen = {};
  function push(url, strategy) {
    if (!seen[url]) {
      seen[url] = true;
      out.push({ url: url, strategy: strategy });
    }
  }
  push(rawUrl, 'original');
  const qIdx = rawUrl.indexOf('?');
  const basePath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  const query = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
  const pairs = query ? query.split('&').filter(Boolean) : [];

  function setParam(key, val) {
    let found = false;
    const next = pairs.map(function (seg) {
      const eq = seg.indexOf('=');
      const k = eq >= 0 ? seg.slice(0, eq) : seg;
      if (k.toLowerCase() === key.toLowerCase()) { found = true; return k + '=' + val; }
      return seg;
    });
    if (!found) next.push(key + '=' + val);
    return basePath + '?' + next.join('&');
  }

  ['extension', 'output', 'format', 'type', 'container', 'mode', 'protocol'].forEach(function (k) {
    const hasKey = pairs.some(function (seg) {
      const eq = seg.indexOf('=');
      return (eq >= 0 ? seg.slice(0, eq) : seg).toLowerCase() === k;
    });
    if (hasKey) {
      const vals = (k === 'type' || k === 'mode' || k === 'protocol') ? ['hls', 'm3u8'] : ['m3u8', 'hls'];
      vals.forEach(function (v) { push(setParam(k, v), 'replace:' + k + '=' + v); });
    }
  });
  if (/\.ts$/i.test(basePath)) {
    push(basePath.replace(/\.ts$/i, '.m3u8') + (query ? '?' + query : ''), 'path:.ts->.m3u8');
  } else if (!/\.m3u8?$/i.test(basePath) && basePath.charAt(basePath.length - 1) !== '/' && !/\.php$/i.test(basePath)) {
    push(basePath + '.m3u8' + (query ? '?' + query : ''), 'path:+.m3u8');
  }
  [['extension', 'm3u8'], ['output', 'm3u8'], ['format', 'm3u8'], ['type', 'hls']].forEach(function (kv) {
    push(setParam(kv[0], kv[1]), 'append:' + kv[0] + '=' + kv[1]);
  });
  return out;
}

function probeStreamKind(targetUrl, headers, maxTimeoutMs, cancelToken) {
  const reqTimeout = Math.max(1000, Math.min(4500, maxTimeoutMs || 4500));
  const readTimeout = Math.max(900, Math.min(3200, reqTimeout));
  if (cancelToken && cancelToken.aborted) {
    return Promise.resolve({ kind: 'invalid', status: 0, finalUrl: targetUrl, playlistText: null });
  }
  return rawRequest(targetUrl, headers, reqTimeout, 5, function (req) {
    if (cancelToken) {
      cancelToken.reqs.push(req);
      if (cancelToken.aborted) {
        try { req.destroy(); } catch (_e) {}
      }
    }
  }).then(function (out) {
    return new Promise(function (resolve) {
      const status = out.res.statusCode || 0;
      if (status < 200 || status >= 300 || (cancelToken && cancelToken.aborted)) {
        out.res.resume();
        return resolve({ kind: 'invalid', status: status, finalUrl: out.finalUrl, playlistText: null });
      }
      const enc = String((out.res.headers && out.res.headers['content-encoding']) || '').toLowerCase();
      const chunks = [];
      let total = 0;
      let done = false;
      let detectedHls = false;
      let endedNaturally = false;

      function finish(kind, playlistText) {
        if (done) return;
        done = true;
        clearTimeout(t);
        if (!endedNaturally) {
          try { out.res.destroy(); } catch (_e) {}
        }
        resolve({ kind: kind, status: status, finalUrl: out.finalUrl, playlistText: playlistText || null });
      }
      function classifyBuffer(buf) {
        if (buf.length > 0 && buf[0] === 0x47 && (buf.length < 189 || buf[188] === 0x47)) {
          return 'mpegts';
        }
        const txt = buf.slice(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trim();
        if (/^#EXTM3U|#EXT-X-STREAM-INF|#EXT-X-TARGETDURATION|#EXTINF:/i.test(txt)) {
          return 'hls';
        }
        if (/^<!doctype|^<html|^\{/i.test(txt)) return 'invalid';
        return 'unknown';
      }
      function isCompressed(buf) {
        const looksGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
        return enc.indexOf('gzip') !== -1 || enc.indexOf('deflate') !== -1 || looksGzip;
      }
      function finishWithDecode() {
        const buf = total > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
        if (!isCompressed(buf)) {
          const kind = detectedHls ? 'hls' : classifyBuffer(buf);
          let plText = null;
          if (kind === 'hls' && endedNaturally && total < MAX_INITIAL_PLAYLIST_BYTES) {
            const txt = buf.toString('utf8');
            if (isValidM3u8(txt)) plText = txt;
          }
          return finish(kind, plText);
        }
        decompressBody(buf, enc).then(function (decoded) {
          const kind = classifyBuffer(decoded);
          let plText = null;
          if (kind === 'hls' && endedNaturally && decoded.length < MAX_INITIAL_PLAYLIST_BYTES) {
            const txt = decoded.toString('utf8');
            if (isValidM3u8(txt)) plText = txt;
          }
          finish(kind, plText);
        });
      }
      const t = setTimeout(function () {
        finishWithDecode();
      }, readTimeout);

      out.res.on('data', function (chunk) {
        if (done) return;
        if (cancelToken && cancelToken.aborted) {
          return finish('invalid', null);
        }
        chunks.push(chunk);
        total += chunk.length;
        const buf = Buffer.concat(chunks);
        if (isCompressed(buf)) {
          if (total >= MAX_INITIAL_PLAYLIST_BYTES) finishWithDecode();
          return;
        }
        if (!detectedHls) {
          const k = classifyBuffer(buf);
          if (k === 'hls') {
            detectedHls = true;
            if (total >= MAX_INITIAL_PLAYLIST_BYTES) finish('hls', null);
            return;
          }
          if (k === 'mpegts' || k === 'invalid' || total >= 2048) {
            finish(k, null);
          }
        } else if (total >= MAX_INITIAL_PLAYLIST_BYTES) {
          finish('hls', null);
        }
      });
      out.res.on('end', function () {
        endedNaturally = true;
        finishWithDecode();
      });
      out.res.on('error', function () {
        finish('invalid', null);
      });
    });
  }).catch(function () {
    return { kind: 'invalid', status: 0, finalUrl: targetUrl, playlistText: null };
  });
}

function abortCancelToken(token) {
  if (!token || token.aborted) return;
  token.aborted = true;
  if (Array.isArray(token.reqs)) {
    for (let i = 0; i < token.reqs.length; i++) {
      try { token.reqs[i].destroy(); } catch (_e) {}
    }
  }
}

function raceFallbackHlsWebOs(candidates, headers, timeoutMs) {
  if (!candidates || !candidates.length) {
    return Promise.resolve({ hlsWinner: null, hlsStrategy: '', confirmedTsUrl: null, sawExpired: false });
  }
  const cancelToken = { aborted: false, reqs: [] };
  return new Promise(function (resolve) {
    let remaining = candidates.length;
    let settled = false;
    let confirmedTsUrl = null;
    let sawExpired = false;

    candidates.forEach(function (c) {
      probeStreamKind(c.url, headers, timeoutMs, cancelToken).then(function (r) {
        if (settled) return;
        if (r.kind === 'hls') {
          settled = true;
          abortCancelToken(cancelToken);
          resolve({ hlsWinner: r, hlsStrategy: c.strategy, confirmedTsUrl: confirmedTsUrl, sawExpired: sawExpired });
          return;
        }
        if (r.kind === 'mpegts' && !confirmedTsUrl) confirmedTsUrl = r.finalUrl;
        if (isTokenExpiredStatus(r.status)) sawExpired = true;
        remaining--;
        if (remaining <= 0) {
          settled = true;
          resolve({ hlsWinner: null, hlsStrategy: '', confirmedTsUrl: confirmedTsUrl, sawExpired: sawExpired });
        }
      });
    });
  });
}

function resolveBestStream(rawUrl, portal, mediaType, hlsMode) {
  const lower = rawUrl.split('?')[0].toLowerCase();
  if (mediaType !== 'itv' && /\.(mp4|mkv|avi|mov|webm)$/i.test(lower)) {
    return Promise.resolve({ url: rawUrl, streamKind: 'file', strategy: 'direct-vod' });
  }
  if (!hlsMode || mediaType !== 'itv') {
    const isHls = /\.m3u8?(\?|$)/i.test(rawUrl);
    return Promise.resolve({ url: rawUrl, streamKind: isHls ? 'hls' : mediaType === 'itv' ? 'mpegts' : 'file', strategy: isHls ? 'direct-m3u8' : 'direct-ts' });
  }
  const headers = buildPortalHeaders(portal, portal.lastToken);
  const origin = extractOrigin(rawUrl);
  const cached = origin ? hostStrategyCache.get(origin) : null;
  let candidates = buildHlsCandidates(rawUrl);
  if (cached) {
    candidates.sort(function (a, b) {
      return a.strategy === cached ? -1 : b.strategy === cached ? 1 : 0;
    });
  }
  candidates = candidates.slice(0, 5);
  if (!candidates.length) {
    return Promise.resolve({ url: revertToTsIfLivePlay(rawUrl), streamKind: 'mpegts', strategy: 'fallback-mpegts' });
  }

  let confirmedTsUrl = null;
  let sawExpired = false;
  const primary = candidates[0];
  return probeStreamKind(primary.url, headers, 4500, null).then(function (r0) {
    if (r0.kind === 'hls') {
      if (origin) hostStrategyCache.set(origin, primary.strategy);
      return {
        url: r0.finalUrl,
        streamKind: 'hls',
        strategy: primary.strategy,
        initialPlaylistText: r0.playlistText,
        initialPlaylistUrl: r0.finalUrl,
      };
    }
    if (r0.kind === 'mpegts') confirmedTsUrl = r0.finalUrl;
    if (r0.status === 401 || r0.status === 403 || r0.status === 410 || r0.status === 458) {
      return {
        url: revertToTsIfLivePlay(rawUrl),
        streamKind: 'mpegts',
        strategy: 'fallback-mpegts',
        tokenExpired: true,
      };
    }
    if (isTokenExpiredStatus(r0.status)) sawExpired = true;

    const rest = candidates.slice(1, 5);
    if (!rest.length) {
      return {
        url: confirmedTsUrl || revertToTsIfLivePlay(rawUrl),
        streamKind: 'mpegts',
        strategy: confirmedTsUrl ? 'confirmed-mpegts' : 'fallback-mpegts',
        tokenExpired: sawExpired && !confirmedTsUrl,
      };
    }
    return raceFallbackHlsWebOs(rest, headers, 4500).then(function (raced) {
      if (raced.hlsWinner) {
        if (origin) hostStrategyCache.set(origin, raced.hlsStrategy);
        return {
          url: raced.hlsWinner.finalUrl,
          streamKind: 'hls',
          strategy: raced.hlsStrategy,
          initialPlaylistText: raced.hlsWinner.playlistText,
          initialPlaylistUrl: raced.hlsWinner.finalUrl,
        };
      }
      const finalTs = confirmedTsUrl || raced.confirmedTsUrl;
      return {
        url: finalTs || revertToTsIfLivePlay(rawUrl),
        streamKind: 'mpegts',
        strategy: finalTs ? 'confirmed-mpegts' : 'fallback-mpegts',
        tokenExpired: (sawExpired || raced.sawExpired) && !finalTs,
      };
    });
  });
}

function rewriteM3u8(text, baseUrl, subPrefix, segPrefix) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let expectVariant = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) { out.push(lines[i]); continue; }
    if (trimmed.charAt(0) === '#') {
      if (/^#EXT-X-STREAM-INF/i.test(trimmed)) expectVariant = true;
      out.push(trimmed.replace(/URI="([^"]+)"/g, function (_m, rawUri) {
        const abs = urlMod.resolve(baseUrl, rawUri);
        return 'URI="' + (/\.m3u8?(\?|$)/i.test(abs) ? subPrefix : segPrefix) + encodeURIComponent(abs) + '"';
      }));
    } else {
      const abs = urlMod.resolve(baseUrl, trimmed);
      const isPl = expectVariant || /\.m3u8?(\?|$)/i.test(abs);
      expectVariant = false;
      out.push((isPl ? subPrefix : segPrefix) + encodeURIComponent(abs));
    }
  }
  return out.join('\n');
}

function refreshSessionLink(session) {
  if (session.refreshPromise) {
    return session.refreshPromise;
  }
  if (session.lastLinkRefreshedAt > 0 && Date.now() - session.lastLinkRefreshedAt < LINK_REFRESH_COOLDOWN_MS) {
    return Promise.resolve(false);
  }
  session.refreshPromise = createStreamLink(session.portal, session.mediaType, session.cmd, session.seriesNumber, session.streamId, session.hlsMode)
    .then(function (linkRes) {
      return resolveBestStream(linkRes.url, linkRes.portal, session.mediaType, session.hlsMode).then(function (best) {
        session.portal = linkRes.portal;
        session.upstreamUrl = best.url;
        session.streamKind = best.streamKind;
        session.initialPlaylistText = best.initialPlaylistText || null;
        session.initialPlaylistUrl = best.initialPlaylistUrl || null;
        session.initialPlaylistExpiresAt = best.initialPlaylistText ? (Date.now() + INITIAL_PLAYLIST_CACHE_TTL_MS) : 0;
        session.lastLinkRefreshedAt = Date.now();
        return true;
      });
    })
    .catch(function () { return false; })
    .then(function (result) {
      session.refreshPromise = null;
      return result;
    });
  return session.refreshPromise;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function sendCorsText(res, status, message) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(message || '');
}

function readJsonBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

let httpServerListening = false;
const startReadyCallbacks = [];

function startProxyServer(onReady) {
  if (httpServer) {
    if (httpServerListening) {
      if (typeof onReady === 'function') onReady();
    } else if (typeof onReady === 'function') {
      startReadyCallbacks.push(onReady);
    }
    return;
  }
  if (typeof onReady === 'function') startReadyCallbacks.push(onReady);

  function flushReady() {
    httpServerListening = true;
    while (startReadyCallbacks.length > 0) {
      const cb = startReadyCallbacks.shift();
      try { if (typeof cb === 'function') cb(); } catch (_e) {}
    }
  }

  httpServer = http.createServer(function (req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    const parsed = urlMod.parse(req.url || '/', true);
    const pathname = parsed.pathname || '/';

    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'ZenTV webOS Proxy Service',
        activeSessions: sessions.size + matchSessions.size,
        activeVodSessions: vodSessions.size,
      });
    }

    if (pathname === '/api/stalker/connect' && req.method === 'POST') {
      return readJsonBody(req)
        .then(function (b) {
          if (!b || !b.portal) throw new Error('Missing portal configuration');
          return authenticatePortal(b.portal);
        })
        .then(function (r) { sendJson(res, 200, r); })
        .catch(function (e) { sendJson(res, 400, { error: e.message }); });
    }

    if (pathname === '/api/stalker/categories' && req.method === 'POST') {
      return readJsonBody(req).then(function (b) {
        if (!b || !b.portal) throw new Error('Missing portal configuration');
        const portal = b.portal;
        const mediaType = b.mediaType === 'vod' ? 'vod' : 'itv';
        const action = mediaType === 'itv' ? 'get_genres' : 'get_categories';
        function load(p) {
          return fetchJson(p.endpointUrl + '?type=' + mediaType + '&action=' + action + '&JsHttpRequest=1-xml', buildPortalHeaders(p, p.lastToken))
            .then(function (json) { return { json: json, portal: p }; });
        }
        const ready = portal.lastToken && portal.endpointUrl ? Promise.resolve({ portal: portal }) : authenticatePortal(portal);
        return ready
          .then(function (auth) {
            return load(auth.portal).catch(function () {
              return authenticatePortal(auth.portal).then(function (r) { return load(r.portal); });
            });
          })
          .then(function (out) {
            const list = Array.isArray(out.json.js) ? out.json.js : [];
            const cats = [{ id: '*', title: mediaType === 'itv' ? 'All Channels' : 'All Movies', mediaType: mediaType, isAllCategory: true }];
            list.forEach(function (row) {
              if (row && row.id && row.title && row.id !== '*') {
                cats.push({ id: String(row.id), title: String(row.title), mediaType: mediaType });
              }
            });
            sendJson(res, 200, { categories: cats, portal: out.portal });
          });
      }).catch(function (e) { sendJson(res, 400, { error: e.message }); });
    }

    if (pathname === '/api/stalker/list' && req.method === 'POST') {
      return readJsonBody(req).then(function (b) {
        if (!b || !b.portal) throw new Error('Missing portal configuration');
        return getOrderedListWebOs(
          b.portal,
          b.mediaType === 'vod' ? 'vod' : 'itv',
          b.categoryId || '*',
          Math.max(1, Number(b.page || 1)),
          b.search || '',
          b.movieId || ''
        ).then(function (out) {
          sendJson(res, 200, { result: out.result, portal: out.portal });
        });
      }).catch(function (e) { sendJson(res, 400, { error: e.message }); });
    }

    if (pathname === '/api/stalker/list-all' && req.method === 'POST') {
      return readJsonBody(req).then(function (b) {
        if (!b || !b.portal) throw new Error('Missing portal configuration');
        return getAllCategoryItemsFastWebOs({
          portal: b.portal,
          mediaType: b.mediaType === 'vod' ? 'vod' : 'itv',
          categoryId: b.categoryId || '*',
          search: b.search || '',
          movieId: b.movieId || '',
          forceRefresh: Boolean(b.forceRefresh),
        });
      })
      .then(function (out) { sendJson(res, 200, out); })
      .catch(function (e) { sendJson(res, 400, { error: e.message || 'Failed to load full category' }); });
    }

    if (pathname === '/api/stalker/resolve' && req.method === 'POST') {
      return readJsonBody(req).then(function (b) {
        if (!b || !b.portal || !b.cmd) throw new Error('Missing portal or stream command');
        const mediaType = b.mediaType === 'vod' ? 'vod' : 'itv';
        const hlsMode = Boolean(b.hlsMode);
        const stalkerhek = Boolean(b.stalkerhekEnabled);
        const cachedHint = b.cachedUpstreamUrl ? String(b.cachedUpstreamUrl).trim() : '';
        const canUseCached =
          (stalkerhek || hlsMode) &&
          /^https?:\/\//i.test(cachedHint) &&
          !/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|\/|$)/i.test(cachedHint);
        const linkPromise = canUseCached
          ? Promise.resolve({ url: cachedHint, portal: b.portal })
          : createStreamLink(b.portal, mediaType, b.cmd, b.seriesNumber, b.streamId, hlsMode);
        return linkPromise.then(function (linkRes) {
          if (!stalkerhek && !hlsMode) {
            const isHls = /\.m3u8?(\?|$)/i.test(linkRes.url);
            return sendJson(res, 200, {
              playUrl: linkRes.url,
              streamKind: isHls ? 'hls' : mediaType === 'itv' ? 'mpegts' : 'file',
              upstreamUrl: linkRes.url,
              usedStalkerhek: false,
              usedHlsMode: false,
              hlsStrategy: 'direct',
              portalToken: linkRes.portal.lastToken,
            });
          }
          return resolveBestStream(linkRes.url, linkRes.portal, mediaType, hlsMode).then(function (best) {
            if (canUseCached && (best.tokenExpired || (mediaType === 'itv' && best.strategy === 'fallback-mpegts'))) {
              return createStreamLink(b.portal, mediaType, b.cmd, b.seriesNumber, b.streamId, hlsMode).then(function (freshLink) {
                return resolveBestStream(freshLink.url, freshLink.portal, mediaType, hlsMode).then(function (freshBest) {
                  return { linkRes: freshLink, best: freshBest };
                });
              });
            }
            return { linkRes: linkRes, best: best };
          }).then(function (pair) {
            const finalLinkRes = pair.linkRes;
            const best = pair.best;
            const sid = crypto.randomBytes(10).toString('hex');
            const session = {
              id: sid,
              portal: finalLinkRes.portal,
              mediaType: mediaType,
              cmd: b.cmd,
              seriesNumber: b.seriesNumber,
              streamId: b.streamId,
              hlsMode: hlsMode,
              upstreamUrl: best.url,
              streamKind: best.streamKind,
              initialPlaylistText: best.initialPlaylistText || null,
              initialPlaylistUrl: best.initialPlaylistUrl || null,
              initialPlaylistExpiresAt: best.initialPlaylistText ? (Date.now() + INITIAL_PLAYLIST_CACHE_TTL_MS) : 0,
              lastActivityAt: Date.now(),
              lastLinkRefreshedAt: 0,
              refreshPromise: null,
              watchdogTimer: null,
            };
            if (stalkerhek) {
              session.watchdogTimer = setInterval(function () {
                const p = session.portal;
                if (!p || !p.endpointUrl || !p.lastToken) return;
                const u = p.endpointUrl + '?action=get_events&event_active_id=0&init=0&type=watchdog&cur_play_type=1&JsHttpRequest=1-xml';
                rawRequest(u, buildPortalHeaders(p, p.lastToken), 6000, 2)
                  .then(function (o) {
                    const st = o.res.statusCode;
                    o.res.resume();
                    if (st === 401 || st === 403 || st === 458) {
                      refreshSessionLink(session);
                    }
                  })
                  .catch(function () {});
              }, 15000);
            }
            sessions.set(sid, session);
            const playPath = best.streamKind === 'hls'
              ? '/api/stalkerhek/live/' + sid + '/index.m3u8'
              : best.streamKind === 'file'
                ? '/api/stalkerhek/live/' + sid + '/stream.mp4'
                : '/api/stalkerhek/live/' + sid + '/stream.ts';
            sendJson(res, 200, {
              sessionId: sid,
              playUrl: playPath,
              streamKind: best.streamKind,
              upstreamUrl: best.url,
              usedStalkerhek: stalkerhek,
              usedHlsMode: hlsMode,
              hlsStrategy: best.strategy,
              portalToken: finalLinkRes.portal.lastToken,
            });
          });
        });
      }).catch(function (e) { sendJson(res, 400, { error: e.message }); });
    }

    const delMatch = pathname.match(/^\/api\/stalkerhek\/session\/([^/]+)$/);
    if (delMatch && req.method === 'DELETE') {
      const s = sessions.get(delMatch[1]);
      if (s && s.watchdogTimer) clearInterval(s.watchdogTimer);
      sessions.delete(delMatch[1]);
      return sendJson(res, 200, { ok: Boolean(s) });
    }

    function buildTargetMediaHeaders(session, targetUrl, rangeHeader) {
      let samePortalHost = true;
      try {
        const portalHost = urlMod.parse(session.portal.endpointUrl || session.portal.portalUrl || '').hostname;
        const targetHost = urlMod.parse(targetUrl || '').hostname;
        if (portalHost && targetHost) {
          samePortalHost = sameRootDomain(portalHost, targetHost);
        }
      } catch (_e) {
        samePortalHost = false;
      }
      const hdrs = samePortalHost
        ? buildPortalHeaders(session.portal, session.portal.lastToken)
        : {
            'User-Agent': getStbProfile(session.portal.stbModel).userAgent,
            Accept: '*/*',
            'Accept-Encoding': 'identity',
          };
      if (rangeHeader) hdrs.Range = rangeHeader;
      return hdrs;
    }

    const m3uMatch = pathname.match(/^\/api\/stalkerhek\/live\/([^/]+)\/(index\.m3u8|sub)$/);
    if (m3uMatch) {
      const s = sessions.get(m3uMatch[1]);
      if (!s) return sendCorsText(res, 404, 'Session expired');
      const isIndex = m3uMatch[2] === 'index.m3u8';
      if (
        isIndex &&
        s.initialPlaylistText &&
        s.initialPlaylistExpiresAt &&
        Date.now() <= s.initialPlaylistExpiresAt &&
        isValidM3u8(s.initialPlaylistText)
      ) {
        const cachedPl = s.initialPlaylistText;
        const cachedBaseUrl = s.initialPlaylistUrl || s.upstreamUrl;
        s.initialPlaylistText = null;
        s.initialPlaylistUrl = null;
        s.initialPlaylistExpiresAt = 0;
        const fastOrigin = 'http://127.0.0.1:' + PROXY_PORT;
        const fastRewritten = rewriteM3u8(
          cachedPl,
          cachedBaseUrl,
          fastOrigin + '/api/stalkerhek/live/' + s.id + '/sub?url=',
          fastOrigin + '/api/stalkerhek/live/' + s.id + '/seg?url='
        );
        s.lastActivityAt = Date.now();
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(fastRewritten);
      }
      if (isIndex) {
        s.initialPlaylistText = null;
        s.initialPlaylistUrl = null;
        s.initialPlaylistExpiresAt = 0;
      }
      const target = isIndex ? s.upstreamUrl : String(parsed.query.url || '');
      if (!target) return sendCorsText(res, 400, 'Missing url');
      return fetchText(target, buildTargetMediaHeaders(s, target, null), 20000)
        .then(function (out) {
          const invalid = out.status < 200 || out.status >= 300 || !isValidM3u8(out.text);
          if (invalid && (isIndex || isTokenExpiredStatus(out.status) || !isValidM3u8(out.text))) {
            return refreshSessionLink(s).then(function (ok) {
              if (!ok) return out;
              const retryTarget = isIndex ? s.upstreamUrl : applyFreshTokenParams(target, s.upstreamUrl);
              return fetchText(retryTarget, buildTargetMediaHeaders(s, retryTarget, null), 20000)
                .then(function (retryOut) {
                  if (!isIndex && (retryOut.status < 200 || retryOut.status >= 300 || !isValidM3u8(retryOut.text))) {
                    return fetchText(s.upstreamUrl, buildTargetMediaHeaders(s, s.upstreamUrl, null), 20000);
                  }
                  return retryOut;
                });
            });
          }
          return out;
        })
        .then(function (out) {
          if (out.status < 200 || out.status >= 300 || !isValidM3u8(out.text)) {
            return sendCorsText(res, out.status >= 400 ? out.status : 502, 'Invalid playlist');
          }
          const origin = 'http://127.0.0.1:' + PROXY_PORT;
          const rewritten = rewriteM3u8(
            out.text,
            out.finalUrl,
            origin + '/api/stalkerhek/live/' + s.id + '/sub?url=',
            origin + '/api/stalkerhek/live/' + s.id + '/seg?url='
          );
          s.lastActivityAt = Date.now();
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(rewritten);
        })
        .catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    const segMatch = pathname.match(/^\/api\/stalkerhek\/live\/([^/]+)\/(seg|stream\.ts|stream\.mp4)$/);
    if (segMatch) {
      const s = sessions.get(segMatch[1]);
      if (!s) return sendCorsText(res, 404, 'Session expired');
      const segKind = segMatch[2];
      const forceSession = segKind !== 'seg';
      const target = forceSession ? s.upstreamUrl : String(parsed.query.url || '');
      if (!target) return sendCorsText(res, 400, 'Missing url');
      function openMedia(u) {
        return rawRequest(u, buildTargetMediaHeaders(s, u, req.headers.range), 30000, 5);
      }
      return openMedia(target)
        .then(function (out) {
          if (isTokenExpiredStatus(out.res.statusCode)) {
            return refreshSessionLink(s).then(function (ok) {
              const retryUrl = forceSession ? s.upstreamUrl : applyFreshTokenParams(target, s.upstreamUrl);
              if (!ok && retryUrl === target) return out;
              out.res.resume();
              return openMedia(retryUrl);
            });
          }
          return out;
        })
        .then(function (out) {
          s.lastActivityAt = Date.now();
          const respHeaders = { 'Access-Control-Allow-Origin': '*' };
          ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(function (k) {
            if (out.res.headers[k]) respHeaders[k] = out.res.headers[k];
          });
          const rawCt = String(respHeaders['content-type'] || '').toLowerCase();
          const isGenericCt = !rawCt || rawCt.indexOf('octet-stream') !== -1;
          if (isGenericCt) {
            if (segKind === 'stream.ts' || (segKind === 'seg' && /\.ts(\?|$)/i.test(target))) {
              respHeaders['content-type'] = 'video/mp2t';
            } else if (segKind === 'stream.mp4') {
              respHeaders['content-type'] = 'video/mp4';
            }
          }
          res.writeHead(out.res.statusCode || 200, respHeaders);
          out.res.on('error', function () {
            if (!res.headersSent) sendCorsText(res, 502, '');
            else res.destroy();
          });
          res.on('close', function () {
            if (!(res.writableEnded || res.finished)) out.res.destroy();
          });
          out.res.pipe(res);
        })
        .catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    // --- Dedicated VOD (Movies) Proxy Routes (isolated from Live TV) ---
    if (pathname === '/api/vod/resolve' && req.method === 'POST') {
      return readJsonBody(req).then(function (b) {
        const directUrl = b && b.directUrl ? String(b.directUrl).trim() : '';
        const isDirect = Boolean(directUrl && /^https?:\/\//i.test(directUrl));
        const cachedHint = b && b.cachedUpstreamUrl ? String(b.cachedUpstreamUrl).trim() : '';
        const canUseCached =
          !isDirect &&
          !(b && b.forceFresh) &&
          /^https?:\/\//i.test(cachedHint) &&
          !/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|\/|$)/i.test(cachedHint);
        if (!isDirect && (!b || !b.portal)) throw new Error('Missing portal configuration');
        if (!isDirect && !b.cmd && !b.movieId) throw new Error('Missing VOD command or movie ID');
        const mediaType = 'vod';
        const portalObj = b.portal || { id: 'direct', name: 'Direct', portalUrl: '', macAddress: '00:1A:79:00:00:00' };
        const resolver = isDirect
          ? Promise.resolve({
              url: repairPlayUrl(directUrl, portalObj.macAddress || '', b.streamId || '', false),
              streamKind: /\.m3u8?(\?|$)/i.test(directUrl) ? 'hls' : 'file',
              subtitleUrl: null,
              portal: portalObj,
            })
          : canUseCached
            ? Promise.resolve({
                url: repairPlayUrl(cachedHint, portalObj.macAddress || '', b.streamId || '', false),
                streamKind: /\.m3u8?(\?|$)/i.test(cachedHint) ? 'hls' : 'file',
                subtitleUrl: null,
                portal: portalObj,
              })
            : resolveVodPlaybackUrlWebOs({
                portal: portalObj,
                mediaType: mediaType,
                cmd: b.cmd || '',
                movieId: b.movieId || '',
                seriesNumber: b.seriesNumber || 0,
                streamId: b.streamId || '',
                containerExtension: b.containerExtension ? String(b.containerExtension) : '',
                categoryId: b.categoryId || '',
                forceNewHandshake: Boolean(b.forceFresh),
              });
        return resolver.then(function (resolved) {
          const sid = crypto.randomBytes(12).toString('hex');
          const inferredExt = extractVodExtWebOs(resolved.url, b.containerExtension);
          const session = {
            id: sid,
            portal: resolved.portal,
            mediaType: mediaType,
            cmd: String(b.cmd || directUrl || ''),
            directOnly: isDirect,
            movieId: b.movieId ? String(b.movieId) : '',
            seriesNumber: Number(b.seriesNumber || 0),
            streamId: b.streamId ? String(b.streamId) : '',
            containerExtension: inferredExt || (b.containerExtension ? String(b.containerExtension) : ''),
            categoryId: b.categoryId ? String(b.categoryId) : '',
            initialUpstreamUrl: resolved.url,
            resolvedUpstreamUrl: null,
            resolveRedirectPromise: null,
            streamKind: resolved.streamKind,
            subtitleUrl: resolved.subtitleUrl || null,
            useOriginalHeaders: false,
            headerFallbackTried: false,
            lastContentType: inferVodMime(resolved.url, inferredExt),
            lastTotalLength: -1,
            tokenGeneration: 0,
            refreshAttempts: 0,
            refreshGen: null,
            refreshPromise: null,
            openStreamSeq: 0,
            openStreamSentHeaders: false,
            openReq: null,
            lastActivityAt: Date.now(),
          };
          vodSessions.set(sid, session);
          const playPath = inferVodMediaPathWebOs(sid, session.streamKind, session.initialUpstreamUrl, session.containerExtension);
          sendJson(res, 200, {
            sessionId: sid,
            playUrl: playPath,
            compatUrl: null,
            streamKind: session.streamKind,
            upstreamUrl: session.initialUpstreamUrl,
            subtitleUrl: session.subtitleUrl ? '/api/vod/stream/' + sid + '/subtitle.vtt' : null,
            usedStalkerhek: false,
            usedHlsMode: session.streamKind === 'hls',
            hlsStrategy: session.streamKind === 'hls' ? 'vod-hls' : 'vod-range-proxy',
            portalToken: session.portal.lastToken,
          });
        });
      }).catch(function (e) { sendJson(res, 400, { error: e.message || 'Failed to resolve VOD stream' }); });
    }

    const vodDelMatch = pathname.match(/^\/api\/vod\/session\/([^/]+)$/);
    if (vodDelMatch && req.method === 'DELETE') {
      const vs = vodSessions.get(vodDelMatch[1]);
      if (vs && vs.openReq) {
        try { vs.openReq.destroy(); } catch (_e) {}
      }
      vodSessions.delete(vodDelMatch[1]);
      return sendJson(res, 200, { ok: Boolean(vs) });
    }

    const vodMediaMatch = pathname.match(/^\/api\/vod\/stream\/([^/]+)\/media(?:\.[a-z0-9]+)?$/i);
    if (vodMediaMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      const vs = vodSessions.get(vodMediaMatch[1]);
      if (!vs) return sendCorsText(res, 404, 'VOD session expired');
      const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
      const reqRange = req.headers.range ? String(req.headers.range) : undefined;
      const reqStartOffset = parseRangeStart(reqRange);
      const isBoundedOrHead = method === 'HEAD' || isSmallBoundedRangeWebOs(reqRange);
      let myOpenSeq = -1;
      let preYieldPromise = Promise.resolve();

      if (!isBoundedOrHead) {
        if (vs.openReq && vs.openStreamSentHeaders) {
          try { vs.openReq.destroy(); } catch (_e) {}
          vs.openReq = null;
          preYieldPromise = new Promise(function (r) { setTimeout(r, vs.resolvedUpstreamUrl ? 15 : 30); });
        }
        myOpenSeq = ++vs.openStreamSeq;
        vs.openStreamSentHeaders = false;
      }

      const state = { aborted: false, req: null };
      res.on('close', function () {
        state.aborted = true;
        if (!(res.writableEnded || res.finished) && state.req) {
          try { state.req.destroy(); } catch (_e) {}
        }
        if (!isBoundedOrHead && vs.openReq === state.req) {
          vs.openReq = null;
        }
      });

      return preYieldPromise
        .then(function () {
          if (state.aborted) return null;
          return openVodUpstreamWithRecoveryWebOs(vs, method, reqRange, state, !isBoundedOrHead);
        })
        .then(function (initial) {
          if (state.aborted) {
            if (initial && initial.res) {
              try { initial.res.resume(); } catch (_e) {}
            }
            return;
          }
          if (!initial) return sendCorsText(res, 502, 'Could not open VOD upstream stream');
          const code = initial.res.statusCode || 200;
          const rawCt = String(initial.res.headers['content-type'] || '');
          const fallbackMime = inferVodMime(initial.finalUrl, vs.containerExtension, vs.initialUpstreamUrl);
          const isGenCt = isGenericVodCtWebOs(rawCt);
          const isHtmlCt = rawCt.toLowerCase().indexOf('text/html') !== -1;
          const cr = initial.res.headers['content-range'];
          const cl = initial.res.headers['content-length'];
          const ar = initial.res.headers['accept-ranges'];
          const initPcr = parseContentRangeHdr(cr);
          const startOffset = code === 206 ? (initPcr ? initPcr.start : reqStartOffset) : 0;
          const expectedTotal = cl
            ? Number(cl)
            : initPcr && initPcr.end >= initPcr.start
              ? initPcr.end - initPcr.start + 1
              : -1;
          const canResume = code === 206 || vs.lastTotalLength > 0 || String(ar || '').toLowerCase().indexOf('bytes') !== -1;

          function startResponse(ct, firstChunk) {
            if (state.aborted) {
              try { initial.res.resume(); } catch (_e) {}
              return;
            }
            if (code >= 200 && code < 300) {
              vs.lastContentType = ct;
              if (initPcr && initPcr.total > 0) vs.lastTotalLength = initPcr.total;
              else if (code === 200 && cl && Number(cl) > 0) vs.lastTotalLength = Number(cl);
            }
            if (!isBoundedOrHead && vs.openStreamSeq === myOpenSeq) {
              vs.openStreamSentHeaders = true;
            }
            vs.lastActivityAt = Date.now();
            const respHeaders = {
              'Content-Type': ct,
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              'Access-Control-Allow-Origin': '*',
            };
            if (cl) respHeaders['Content-Length'] = cl;
            if (cr) respHeaders['Content-Range'] = cr;
            if (ar) respHeaders['Accept-Ranges'] = ar;
            else if (code === 206 || vs.lastTotalLength > 0) respHeaders['Accept-Ranges'] = 'bytes';
            res.writeHead(code, respHeaders);
            if (method === 'HEAD' || code < 200 || code >= 300) {
              initial.res.resume();
              return res.end();
            }

            let streamedBytes = 0;
            let reconnects = 0;
            let consecutiveEmpty = 0;
            if (firstChunk && firstChunk.length > 0) {
              streamedBytes += firstChunk.length;
              res.write(firstChunk);
            }

            function pump(upstreamRes, initialLegBytes, skipBytes) {
              let errored = false;
              let finishedThis = false;
              let legBytes = initialLegBytes || 0;
              let skipRemaining = Math.max(0, skipBytes || 0);
              function onDone() {
                if (finishedThis) return;
                finishedThis = true;
                if (state.aborted) {
                  if (!(res.writableEnded || res.finished)) res.end();
                  return;
                }
                const premature = isPrematureVodEofWebOs(
                  streamedBytes,
                  startOffset,
                  expectedTotal,
                  vs.lastTotalLength,
                  errored
                );
                if (!premature) {
                  if (!(res.writableEnded || res.finished)) res.end();
                  return;
                }
                if (legBytes > 0) {
                  consecutiveEmpty = 0;
                } else {
                  consecutiveEmpty++;
                }
                if (!canResume || reconnects >= VOD_MAX_RECONNECTS || consecutiveEmpty >= VOD_MAX_EMPTY_RECONNECTS) {
                  if (!(res.writableEnded || res.finished)) res.end();
                  return;
                }
                reconnects++;
                const nextOffset = startOffset + streamedBytes;
                const forceRefresh = legBytes === 0;
                openVodUpstreamWithRecoveryWebOs(vs, 'GET', 'bytes=' + nextOffset + '-', state, !isBoundedOrHead, forceRefresh)
                  .then(function (retry) {
                    if (!retry) {
                      if (!(res.writableEnded || res.finished)) res.end();
                      return;
                    }
                    const resumeAction = computeRangeResumeActionWebOs(
                      nextOffset,
                      retry.res.statusCode || 0,
                      retry.res.headers['content-range']
                    );
                    if (!resumeAction.valid) {
                      try { retry.res.resume(); } catch (_e) {}
                      if (!(res.writableEnded || res.finished)) res.end();
                      return;
                    }
                    pump(retry.res, 0, resumeAction.skipBytes);
                  })
                  .catch(function () {
                    if (!(res.writableEnded || res.finished)) res.end();
                  });
              }
              upstreamRes.on('data', function (chunk) {
                let slice = chunk;
                if (skipRemaining > 0) {
                  if (slice.length <= skipRemaining) {
                    skipRemaining -= slice.length;
                    return;
                  }
                  slice = slice.slice(skipRemaining);
                  skipRemaining = 0;
                }
                streamedBytes += slice.length;
                legBytes += slice.length;
                vs.lastActivityAt = Date.now();
                if (!res.write(slice)) {
                  upstreamRes.pause();
                  res.once('drain', function () { upstreamRes.resume(); });
                }
              });
              upstreamRes.on('error', function () { errored = true; onDone(); });
              upstreamRes.once('end', onDone);
              upstreamRes.once('close', onDone);
            }
            pump(initial.res, streamedBytes, 0);
          }

          if (method === 'GET' && code >= 200 && code < 300 && (isGenCt || isHtmlCt)) {
            let peeked = false;
            function finishPeek(firstChunk) {
              if (peeked) return;
              peeked = true;
              initial.res.removeListener('data', onFirstData);
              initial.res.removeListener('end', onEarlyEnd);
              if (firstChunk && isHtmlCt) {
                const snip = firstChunk.slice(0, Math.min(firstChunk.length, 256)).toString('utf8').toLowerCase();
                if (snip.indexOf('<html') !== -1 || snip.indexOf('<!doctype') !== -1) {
                  initial.res.resume();
                  return sendCorsText(res, 502, 'Portal returned HTML instead of video data');
                }
              }
              const ct = isGenCt ? sniffVodMimeWebOs(firstChunk, fallbackMime) : rawCt;
              startResponse(ct, firstChunk);
            }
            function onFirstData(chunk) {
              initial.res.pause();
              finishPeek(chunk);
              initial.res.resume();
            }
            function onEarlyEnd() {
              finishPeek(null);
            }
            initial.res.once('data', onFirstData);
            initial.res.once('end', onEarlyEnd);
            return;
          }

          startResponse(isGenCt ? fallbackMime : rawCt, null);
        })
        .catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    const vodPlMatch = pathname.match(/^\/api\/vod\/stream\/([^/]+)\/(index\.m3u8|sub)$/);
    if (vodPlMatch) {
      const vs = vodSessions.get(vodPlMatch[1]);
      if (!vs) return sendCorsText(res, 404, 'VOD session expired');
      const isIndex = vodPlMatch[2] === 'index.m3u8';
      const target = isIndex ? vs.initialUpstreamUrl : String(parsed.query.url || '');
      if (!target) return sendCorsText(res, 400, 'Missing url');
      const seenGen = Number(vs.tokenGeneration || 0);
      return fetchText(target, buildEffectiveVodHeadersWebOs(vs, target, null), 20000)
        .then(function (out) {
          if ((out.status < 200 || out.status >= 300 || !isValidM3u8(out.text)) && isIndex) {
            return refreshVodSessionForGenWebOs(vs, seenGen).then(function (ok) {
              if (!ok) return out;
              return fetchText(vs.initialUpstreamUrl, buildEffectiveVodHeadersWebOs(vs, vs.initialUpstreamUrl, null), 20000);
            });
          }
          return out;
        })
        .then(function (out) {
          if (out.status < 200 || out.status >= 300 || !isValidM3u8(out.text)) {
            return sendCorsText(res, out.status >= 400 ? out.status : 502, 'Invalid VOD playlist');
          }
          vs.lastActivityAt = Date.now();
          const origin = 'http://127.0.0.1:' + PROXY_PORT;
          const rewritten = rewriteM3u8(
            out.text,
            out.finalUrl,
            origin + '/api/vod/stream/' + vs.id + '/sub?url=',
            origin + '/api/vod/stream/' + vs.id + '/seg?url='
          );
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(rewritten);
        })
        .catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    const vodSegMatch = pathname.match(/^\/api\/vod\/stream\/([^/]+)\/seg$/);
    if (vodSegMatch) {
      const vs = vodSessions.get(vodSegMatch[1]);
      if (!vs) return sendCorsText(res, 404, 'VOD session expired');
      const target = String(parsed.query.url || '');
      if (!target) return sendCorsText(res, 400, 'Missing url');
      const seenGen = Number(vs.tokenGeneration || 0);
      return vodRawRequest(target, 'GET', buildEffectiveVodHeadersWebOs(vs, target, req.headers.range), 25000, 6)
        .then(function (out) {
          const st = out.res.statusCode || 0;
          if (st >= 400 && isRecoverableVodStatus(st)) {
            return refreshVodSessionForGenWebOs(vs, seenGen).then(function (ok) {
              if (!ok) return out;
              out.res.resume();
              const retryUrl = applyFreshTokenParams(target, vs.initialUpstreamUrl);
              return vodRawRequest(retryUrl, 'GET', buildEffectiveVodHeadersWebOs(vs, retryUrl, req.headers.range), 25000, 6);
            });
          }
          return out;
        })
        .then(function (out) {
          vs.lastActivityAt = Date.now();
          const rh = { 'Access-Control-Allow-Origin': '*' };
          ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(function (k) {
            if (out.res.headers[k]) rh[k] = out.res.headers[k];
          });
          res.writeHead(out.res.statusCode || 200, rh);
          out.res.on('error', function () { res.destroy(); });
          res.on('close', function () { if (!(res.writableEnded || res.finished)) out.res.destroy(); });
          out.res.pipe(res);
        })
        .catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    const vodSubMatch = pathname.match(/^\/api\/vod\/stream\/([^/]+)\/subtitle\.vtt$/);
    if (vodSubMatch) {
      const vs = vodSessions.get(vodSubMatch[1]);
      const target = String(parsed.query.url || (vs && vs.subtitleUrl) || '').trim();
      if (!target) return sendCorsText(res, 404, '');
      return fetchText(target, { 'User-Agent': VOD_BROWSER_UA }, 10000)
        .then(function (out) {
          if (out.status < 200 || out.status >= 300) return sendCorsText(res, out.status || 404, '');
          let body = out.text || '';
          if (body.replace(/^\s+/, '').indexOf('WEBVTT') !== 0) {
            body = 'WEBVTT\n\n' + body.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
          }
          res.writeHead(200, {
            'Content-Type': 'text/vtt; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(body);
        })
        .catch(function () { sendCorsText(res, 502, ''); });
    }

    if (pathname === '/api/stalker/image') {
      const rawTarget = String(parsed.query.url || '').trim();
      if (!rawTarget) return sendCorsText(res, 400, '');
      const kind = String(parsed.query.kind || 'poster') === 'logo' ? 'logo' : 'poster';
      const target = optimizePosterUrlWebOs(rawTarget, kind);
      const hit = imgGetCached(target);
      if (hit) return sendImgEntry(req, res, hit);
      if (imgIsRecentlyFailed(target)) return sendCorsText(res, 404, '');

      let task = imgInflight.get(target);
      if (!task) {
        const hdrs = buildPortalHeaders({ macAddress: parsed.query.mac || '00:1A:79:00:00:00', portalUrl: target }, null);
        hdrs.Accept = 'image/webp,image/apng,image/*,*/*;q=0.8';
        task = rawRequest(target, hdrs, 5500, 3)
          .then(function (out) {
            return new Promise(function (resolve) {
              const status = out.res.statusCode || 0;
              if (status < 200 || status >= 300) {
                out.res.resume();
                imgMarkFailed(target);
                return resolve(null);
              }
              const ct = String(out.res.headers['content-type'] || '').toLowerCase();
              if (ct && ct.indexOf('image/') !== 0 && ct.indexOf('octet-stream') === -1) {
                out.res.resume();
                imgMarkFailed(target);
                return resolve(null);
              }
              const chunks = [];
              let size = 0;
              let aborted = false;
              out.res.on('data', function (c) {
                size += c.length;
                if (size > IMG_MAX_SINGLE * 2) {
                  aborted = true;
                  out.res.destroy();
                  imgMarkFailed(target);
                  resolve(null);
                  return;
                }
                chunks.push(c);
              });
              out.res.on('end', function () {
                if (aborted) return;
                const buf = Buffer.concat(chunks);
                if (buf.length === 0 || isLikelyHtmlBuf(buf)) {
                  imgMarkFailed(target);
                  return resolve(null);
                }
                const resolvedType = ct.indexOf('image/') === 0 ? ct.split(';')[0] : 'image/jpeg';
                const etag = '"' + crypto.createHash('md5').update(buf).digest('hex').slice(0, 16) + '"';
                const entry = { buffer: buf, contentType: resolvedType, etag: etag, cachedAt: Date.now() };
                imgSetCached(target, entry);
                resolve(entry);
              });
              out.res.on('error', function () {
                if (!aborted) {
                  imgMarkFailed(target);
                  resolve(null);
                }
              });
            });
          })
          .catch(function () {
            imgMarkFailed(target);
            return null;
          })
          .then(function (entry) {
            imgInflight.delete(target);
            return entry;
          });
        imgInflight.set(target, task);
      }
      return task.then(function (entry) {
        if (!entry) return sendCorsText(res, 404, '');
        sendImgEntry(req, res, entry);
      });
    }

    // --- Matches Tab API & Proxy Routes (fabor-tv.to/fabor5/) ---
    if (pathname === '/api/matches' && req.method === 'GET') {
      const mode = String((parsed.query && parsed.query.mode) || '');
      return fetchMatchesBoard()
        .then(function (data) {
          if (mode === 'bein_ar') {
            return annotateBeinMatchesWebOs(data.matches || []).then(function (annotated) {
              return { matches: annotated, fetchedAt: data.fetchedAt };
            });
          }
          return data;
        })
        .then(function (data) { sendJson(res, 200, data); })
        .catch(function (e) { sendJson(res, 502, { error: e.message || 'Failed to load matches' }); });
    }

    if (pathname === '/api/matches/bein-schedule' && req.method === 'GET') {
      const force = parsed.query && (parsed.query.refresh === '1' || parsed.query.refresh === 'true');
      return getBeinScheduleWebOs(force)
        .then(function (data) { sendJson(res, 200, data); })
        .catch(function (e) { sendJson(res, 502, { error: e.message || 'Failed to load beIN schedule' }); });
    }

    if (pathname === '/api/matches/resolve' && req.method === 'POST') {
      return readJsonBody(req)
        .then(function (b) {
          if (!b || !b.watchUrl) throw new Error('Missing watchUrl');
          return resolveMatchStreamsWebOs(String(b.watchUrl), String(b.externalMatchId || ''), String(b.matchCardId || ''));
        })
        .then(function (result) { sendJson(res, 200, result); })
        .catch(function (e) { sendJson(res, 400, { error: e.message || 'Failed to resolve match streams' }); });
    }

    const mDel = pathname.match(/^\/api\/matches\/session\/([^/]+)$/);
    if (mDel && req.method === 'DELETE') {
      const removed = matchSessions.delete(mDel[1]);
      return sendJson(res, 200, { ok: removed });
    }

    const mPl = pathname.match(/^\/api\/matches\/proxy\/([^/]+)\/(\d+)\/(index\.m3u8|sub)$/);
    if (mPl) {
      const sid = mPl[1];
      const sIdx = Number(mPl[2] || 0);
      const isIdx = mPl[3] === 'index.m3u8';
      const ms = matchSessions.get(sid);
      const srv = ms && ms.servers[sIdx];
      if (!ms || !srv) return sendCorsText(res, 404, 'Match session expired');
      const origin = 'http://127.0.0.1:' + PROXY_PORT;
      const subPre = origin + '/api/matches/proxy/' + sid + '/' + sIdx + '/sub?url=';
      const segPre = origin + '/api/matches/proxy/' + sid + '/' + sIdx + '/seg?url=';
      const hdrs = {
        'User-Agent': MATCHES_UA,
        Referer: srv.referer,
        Origin: srv.origin,
        Accept: '*/*',
        'Accept-Encoding': 'identity',
      };
      if (isIdx) {
        const candidates = [srv.streamUrl].concat(srv.fallbackUrls || []);
        const requested = parsed.query.u != null ? Number(parsed.query.u) : -1;
        const ordered = (requested >= 0 && requested < candidates.length)
          ? [candidates[requested]].concat(candidates.filter(function (_u, i) { return i !== requested; }))
          : candidates;
        let ci = 0;
        let lastCode = 502;
        const tryNext = function () {
          if (ci >= ordered.length) return sendCorsText(res, lastCode >= 400 ? lastCode : 502, 'Match server unavailable');
          const u = ordered[ci++];
          return fetchText(u, hdrs, 12000).then(function (out) {
            lastCode = out.status;
            if (out.status < 200 || out.status >= 300 || !isValidM3u8(out.text)) return tryNext();
            ms.lastUsedAt = Date.now();
            res.writeHead(200, {
              'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*',
            });
            res.end(rewriteM3u8(out.text, out.finalUrl, subPre, segPre));
          }).catch(tryNext);
        };
        return tryNext();
      } else {
        const t = String(parsed.query.url || '');
        if (!t) return sendCorsText(res, 400, 'Missing url');
        return fetchText(t, hdrs, 15000).then(function (out) {
          if (out.status < 200 || out.status >= 300 || !isValidM3u8(out.text)) {
            return sendCorsText(res, out.status >= 400 ? out.status : 502, 'Invalid sub-playlist');
          }
          ms.lastUsedAt = Date.now();
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(rewriteM3u8(out.text, out.finalUrl, subPre, segPre));
        }).catch(function (e) { sendCorsText(res, 502, e.message); });
      }
    }

    const mSeg = pathname.match(/^\/api\/matches\/proxy\/([^/]+)\/(\d+)\/seg$/);
    if (mSeg) {
      const sid = mSeg[1];
      const sIdx = Number(mSeg[2] || 0);
      const ms = matchSessions.get(sid);
      const srv = ms && ms.servers[sIdx];
      if (!ms || !srv) return sendCorsText(res, 404, 'Match session expired');
      const t = String(parsed.query.url || '');
      if (!t) return sendCorsText(res, 400, 'Missing url');
      const hdrs = {
        'User-Agent': MATCHES_UA,
        Referer: srv.referer,
        Origin: srv.origin,
        Accept: '*/*',
        'Accept-Encoding': 'identity',
      };
      if (req.headers.range) hdrs.Range = req.headers.range;
      return rawRequest(t, hdrs, 25000, 5).then(function (out) {
        ms.lastUsedAt = Date.now();
        const rh = { 'Access-Control-Allow-Origin': '*' };
        ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(function (k) {
          if (out.res.headers[k]) rh[k] = out.res.headers[k];
        });
        res.writeHead(out.res.statusCode || 200, rh);
        out.res.on('error', function () {
          if (!res.headersSent) sendCorsText(res, 502, '');
          else res.destroy();
        });
        res.on('close', function () { if (!(res.writableEnded || res.finished)) out.res.destroy(); });
        out.res.pipe(res);
      }).catch(function (e) { sendCorsText(res, 502, e.message); });
    }

    if (pathname === '/api/matches/image') {
      const t = String(parsed.query.url || '');
      if (!t) return sendCorsText(res, 400, '');
      const hdrs = {
        'User-Agent': MATCHES_UA,
        Referer: t.indexOf('siretv.net') !== -1 ? 'https://siretv.net/' : MATCHES_ORIGIN,
      };
      return rawRequest(t, hdrs, 8000, 3).then(function (out) {
        const ct = String(out.res.headers['content-type'] || '');
        if (ct && ct.indexOf('image/') !== 0) {
          out.res.resume();
          return sendCorsText(res, 415, '');
        }
        res.writeHead(out.res.statusCode || 200, {
          'Content-Type': ct || 'image/png',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
        });
        out.res.on('error', function () { res.destroy(); });
        res.on('close', function () { if (!(res.writableEnded || res.finished)) out.res.destroy(); });
        out.res.pipe(res);
      }).catch(function () { sendCorsText(res, 404, ''); });
    }

    if (pathname === '/api/m3u/fetch' && req.method === 'POST') {
      return readJsonBody(req).then(function (body) {
        const targetUrl = String((body && body.url) || '').trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          return sendJson(res, 400, { error: 'Valid http:// or https:// playlist URL is required.' });
        }
        const MAX_M3U_BYTES = 15 * 1024 * 1024;
        return rawRequest(targetUrl, {
          'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
          Accept: '*/*',
        }, 15000, 4).then(function (out) {
          const code = out.res.statusCode || 200;
          if (code < 200 || code >= 300) {
            out.res.resume();
            return sendJson(res, 502, { error: 'Playlist request failed (' + code + ').' });
          }
          const chunks = [];
          let total = 0;
          let aborted = false;
          out.res.on('data', function (chunk) {
            if (aborted) return;
            total += chunk.length;
            if (total > MAX_M3U_BYTES) {
              aborted = true;
              out.res.destroy();
              sendJson(res, 413, { error: 'Playlist file is too large (max 15 MB).' });
              return;
            }
            chunks.push(chunk);
          });
          out.res.on('error', function () {
            if (!aborted && !res.headersSent) sendJson(res, 502, { error: 'Unable to read playlist.' });
          });
          out.res.on('end', function () {
            if (aborted || res.headersSent) return;
            sendJson(res, 200, { content: Buffer.concat(chunks).toString('utf8') });
          });
        });
      }).catch(function (e) {
        if (!res.headersSent) sendJson(res, 502, { error: (e && e.message) || 'Unable to fetch playlist.' });
      });
    }

    sendCorsText(res, 404, 'Not found');
  });

  httpServer.on('error', function (err) {
    // Port already bound by existing service instance — still signal ready
    if (err && err.code === 'EADDRINUSE') {
      flushReady();
    }
  });

  httpServer.listen(PROXY_PORT, '127.0.0.1', function () {
    flushReady();
  });
}

// --- Zero-dependency Matches Engine (fabor-tv.to/fabor5/ + siretv fallback) ---
const MATCHES_URL = 'https://fabor-tv.to/fabor5/';
const MATCHES_ORIGIN = 'https://fabor-tv.to/';
const MATCHES_BOARD_API = 'https://siretv.net/api/board';
const MATCHES_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const DEFAULT_MATCH_DOMAINS = [
  'https://jqyjghfms1mu8zcd1.livekooravip.com/',
  'https://912ac5c8a38e08cd2.livekooravip.com/',
  'https://65ddcb63cafd3.livekooravip.com/',
];
const matchSessions = new Map();

function cleanMatchText(raw) {
  return String(raw || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#039;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#8211;|&ndash;/gi, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMatchImg(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (t.indexOf('//') === 0) return 'https:' + t;
  if (t.charAt(0) === '/') {
    const o = t.toLowerCase().indexOf('/uploads/teams/') === 0 ? 'https://siretv.net' : 'https://fabor-tv.to';
    return o + t;
  }
  return t;
}

function extractMatchLogo(html) {
  if (!html) return '';
  const ds = (html.match(/<img[^>]+?data-src=["']([^"']+)["']/i) || [])[1] || '';
  const sr = (html.match(/<img[^>]+?src=["']([^"']+)["']/i) || [])[1] || '';
  const fb = (html.match(/<img[^>]+?(?:data-src|src)=["']([^"']+)["']/i) || [])[1] || '';
  const chosen = (ds && ds.toLowerCase().indexOf('data:image/gif') !== 0)
    ? ds
    : (sr && sr.toLowerCase().indexOf('data:image/gif') !== 0) ? sr : fb;
  return normalizeMatchImg(chosen);
}

function extractExtMatchId(u) {
  if (!u) return null;
  const q = u.match(/[?&](?:m|match)=(\d+)/);
  if (q && q[1]) return q[1];
  const p = u.match(/\/(\d+)\/?(?:\?.*)?$/);
  return (p && p[1]) ? p[1] : null;
}

function parseMatchEpoch(rawIso) {
  const clean = String(rawIso || '').trim();
  if (!clean) return 0;
  let iso = clean.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, '$1T$2');
  iso = iso.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(iso);
  return (isFinite(ms) && ms > 0) ? ms : 0;
}

function formatHHMM(epochMs, rawText) {
  if (epochMs > 0) {
    const d = new Date(epochMs);
    if (!isNaN(d.getTime())) {
      return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }
  }
  const clean = String(rawText || '').trim();
  const m12 = clean.match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])$/);
  if (m12) {
    let h = Number(m12[1]);
    const pm = m12[3].toLowerCase() === 'pm';
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
    return ('0' + h).slice(-2) + ':' + m12[2];
  }
  return clean || 'TBD';
}

function parseMatchesHtml(html) {
  if (!html) return [];
  const parts = html.split('<div class="AY_Match');
  if (parts.length > 1) {
    const out = [];
    const seen = {};
    for (let i = 1; i < parts.length; i++) {
      const block = '<div class="AY_Match' + parts[i].split('<div class="AYa')[0];
      const hm = block.match(/<div class="AY_Match([^"]*)"([^>]*)>/);
      const clsStr = ((hm && hm[1]) || '').toLowerCase();
      const cls = {};
      clsStr.split(/\s+/).forEach(function (c) { if (c) cls[c] = true; });
      const attrs = (hm && hm[2]) || '';
      const idAttr = (attrs.match(/id="([^"]+)"/) || [])[1] || '';
      const startAttr = (attrs.match(/data-start="([^"]+)"/) || [])[1] || '';
      const tm1 = (block.match(/<div class=['"]MT_Team TM1['"]>([\s\S]*?)<div class=["']MT_Data["']>/) || [])[1] || '';
      const tm2 = (block.match(/<div class=['"]MT_Team TM2['"]>([\s\S]*?)(?:<div class=["']MT_Info["']|<a\s+href=)/) || [])[1] || '';
      const db = (block.match(/<div class=["']MT_Data["']>([\s\S]*?)<div class=['"]MT_Team TM2['"]>/) || [])[1] || '';
      const homeLogo = extractMatchLogo(tm1);
      const awayLogo = extractMatchLogo(tm2);
      const homeName = cleanMatchText((tm1.match(/<div class=['"]TM_Name['"]>([\s\S]*?)<\/div>/) || [])[1] || '');
      const awayName = cleanMatchText((tm2.match(/<div class=['"]TM_Name['"]>([\s\S]*?)<\/div>/) || [])[1] || '');
      const rawStat = cleanMatchText((db.match(/<div class=['"]MT_Stat['"]>([\s\S]*?)<\/div>/) || [])[1] || '');
      const goals = [];
      db.replace(/<span class=["'][^"']*\bRS-goals\b[^"']*["']>([\s\S]*?)<\/span>/g, function (_m, g) {
        goals.push(cleanMatchText(g));
        return '';
      });
      const startIso = (db.match(/<span class=['"]MT_Time['"][^>]*data-start=["']([^"']+)["']/) || [])[1] || startAttr;
      const rawTime = cleanMatchText((db.match(/<span class=['"]MT_Time['"][^>]*>([\s\S]*?)<\/span>/) || [])[1] || '');
      let status = 'not_started';
      if (cls.finished || cls.ended || rawStat.indexOf('انتهت') !== -1 || rawStat.toUpperCase() === 'FT' || rawStat.indexOf('ملغاة') !== -1) {
        status = 'finished';
      } else if (cls.live || cls.started || cls['match-break'] || rawStat.indexOf('مباشر') !== -1 || rawStat.indexOf('جاري') !== -1 || rawStat.indexOf('الشوط') !== -1) {
        status = 'live';
      } else if (cls['comming-soon'] || cls['coming-soon'] || rawStat.indexOf('قريباً') !== -1 || rawStat.indexOf('قريبا') !== -1) {
        status = 'coming_soon';
      }
      const hmHref = block.match(/<a\s+href=["']([^"']+)["']([^>]*)>\s*<div class=['"]MT_Mask['"]>/);
      let watchUrl = ((hmHref && hmHref[1]) || '').trim();
      if (watchUrl && !/^https?:\/\//i.test(watchUrl)) watchUrl = 'https://fabor-tv.to/' + watchUrl.replace(/^\/+/, '');
      if (!watchUrl || (!homeLogo && !awayLogo && !homeName)) continue;
      const extId = extractExtMatchId(watchUrl) || '';
      const stableId = idAttr || extId || ('match_' + i + '_' + crypto.createHash('md5').update(watchUrl).digest('hex').slice(0, 8));
      if (seen[stableId]) continue;
      seen[stableId] = true;
      const startMs = parseMatchEpoch(startIso);
      out.push({
        id: stableId,
        externalMatchId: extId,
        homeName: homeName,
        awayName: awayName,
        homeLogo: homeLogo,
        awayLogo: awayLogo,
        homeScore: (goals[0] && goals[0] !== '-') ? goals[0] : null,
        awayScore: (goals[1] && goals[1] !== '-') ? goals[1] : null,
        rawTimeText: rawTime,
        startEpochMs: startMs,
        localTimeText: formatHHMM(startMs, rawTime),
        status: status,
        watchUrl: watchUrl,
        leagueName: '',
      });
    }
    if (out.length > 0) return out;
  }
  return [];
}

function fetchMatchesBoard() {
  return fetchText(MATCHES_URL, {
    'User-Agent': MATCHES_UA,
    Accept: 'text/html,application/xhtml+xml,*/*',
    Referer: MATCHES_ORIGIN,
    'Cache-Control': 'no-cache',
  }, 15000).then(function (r) {
    if (r.status < 200 || r.status >= 300) throw new Error('Match source returned HTTP ' + r.status);
    return { matches: parseMatchesHtml(r.text), fetchedAt: Date.now() };
  });
}

function xorDecodeB64(b64, key) {
  const raw = Buffer.from(b64, 'base64');
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw[i] ^ key.charCodeAt(i % key.length);
  }
  return out.toString('utf8');
}

function buildMatchCandidateUrls(rawPath, secret, activeDomains, cfDomains, cfPools) {
  const sid = crypto.randomBytes(16).toString('hex');
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  const nb = crypto.randomBytes(10);
  for (let i = 0; i < 10; i++) nonce += chars.charAt(nb[i] % chars.length);
  const ts = Math.floor(Date.now() / 1000);
  const path = String(rawPath || '').replace(/^\/+/, '');
  function signDirect(u) {
    if (/cloudfront\.net/i.test(u) && u.indexOf('/kooora/') !== -1) {
      const clean = u.split('?')[0];
      const parsed = urlMod.parse(clean);
      let tp = (parsed.pathname || '').split('/').filter(Boolean).join('/');
      if (/\.m3u8$/i.test(tp)) tp = tp.slice(0, -5);
      const tok = crypto.createHash('md5').update(tp + sid + secret).digest('hex');
      return clean + '?ts=' + ts + '&nonce=' + nonce + '&token=' + tok + '&sid=' + sid;
    }
    return u;
  }
  const cfw = path.match(/^(cfw\d+)\/(.+)$/);
  if (cfw && cfPools[cfw[1]] && cfPools[cfw[1]].length > 0) {
    const suf = cfw[2].replace(/^\/+/, '');
    return cfPools[cfw[1]].map(function (b) {
      return signDirect(b.replace(/\/+$/, '') + '/kooora/' + suf);
    });
  }
  if (/^https?:\/\//i.test(path)) return [signDirect(path)];
  let stripped = path;
  if (stripped.indexOf('kooora/') === 0) stripped = stripped.slice(7);
  if (stripped.indexOf('lc/') === 0) stripped = 'loco/' + stripped.slice(3);
  let useCf = false;
  let rw = path;
  const map = [
    ['nmx/', '_nmx'], ['adx/', '_adx'], ['tvv/', '_tvv'], ['ttd/', '_ttd'],
    ['am/', '_hlv'], ['tw/', '_hlv'], ['mx/', '_mux'], ['bg/', '_bg'],
    ['kc/', '_kc'], ['loco/', '_loco'], ['sc/', '_sc'],
  ];
  let matched = false;
  for (let i = 0; i < map.length; i++) {
    if (stripped.indexOf(map[i][0]) === 0) {
      rw = 'kooora/' + stripped.slice(map[i][0].length) + map[i][1];
      matched = true;
      break;
    }
  }
  if (!matched && stripped.indexOf('cf/') === 0) {
    useCf = true;
    rw = 'kooora/' + stripped.slice(3);
  }
  rw = rw.replace(/^\/+/, '').replace(/\.m3u8$/i, '');
  if (rw.indexOf('snrt/') === 0) {
    return activeDomains.map(function (d) { return d + rw; });
  }
  const tp = rw.indexOf('kooora/') === 0 ? rw : 'kooora/' + rw;
  const token = crypto.createHash('md5').update(tp + sid + secret).digest('hex');
  const doms = (useCf && cfDomains.length > 0) ? cfDomains.concat(activeDomains) : activeDomains;
  return doms.map(function (d) { return d + rw + '?ts=' + ts + '&nonce=' + nonce + '&token=' + token + '&sid=' + sid; });
}

function extractMatchServers(html, referer, origin) {
  const m0x = html.match(/var\s+_0x\s*=\s*["']([^"']+)["']/);
  const me = html.match(/var\s+_e\s*=\s*["']([^"']+)["']/);
  if (!m0x || !me) return [];
  const key = (html.match(/var\s+k\s*=\s*["']([^"']+)["']/) || [])[1] || 'k9f2m7x1';
  const cfg = JSON.parse(xorDecodeB64(m0x[1], key));
  const secret = Buffer.from(me[1], 'base64').toString('utf8');
  const active = (cfg.activeDomains || []).filter(Boolean).map(function (d) { return d.endsWith('/') ? d : d + '/'; });
  if (active.length === 0) DEFAULT_MATCH_DOMAINS.forEach(function (d) { active.push(d); });
  const cfDoms = (cfg.cfDomains || []).filter(Boolean).map(function (d) { return d.endsWith('/') ? d : d + '/'; });
  const cfPools = cfg.cfPools || {};
  const tabs = Array.isArray(cfg.tabs) ? cfg.tabs : [];
  const out = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t) continue;
    const name = String(t.name || ('Server ' + (i + 1))).replace(/\[flag:[^\]]+\]/g, '').trim() || ('Server ' + (i + 1));
    const rp = String(t.mobile_path || t.path || '').trim();
    if (!rp) continue;
    const urls = buildMatchCandidateUrls(rp, secret, active, cfDoms, cfPools);
    if (urls.length === 0) continue;
    out.push({
      name: name,
      streamUrl: urls[0],
      fallbackUrls: urls.slice(1),
      referer: referer,
      origin: origin,
      isHls: urls[0].indexOf('/kooora/') !== -1 || /\.m3u8/i.test(urls[0]) || !/\.mp4/i.test(urls[0]),
    });
  }
  return out;
}

function resolveMatchWrapperUrl(watchUrl, html, extId) {
  if (html.indexOf('__playerSrc') !== -1) return null;
  const host = (html.match(/var\s+PLAYER_HOST\s*=\s*['"]([^'"]+)['"]/) || [])[1];
  if (!host) return null;
  const pid = (watchUrl.match(/[?&]p=([A-Za-z0-9]{1,32})/) || [])[1] || (html.match(/var\s+pid\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '87351';
  const m = extId || extractExtMatchId(watchUrl);
  if (!m) return null;
  const pre = (html.match(/location\.replace\(\s*['"]https?:\/\/['"]\s*\+\s*PLAYER_HOST\s*\+\s*['"]([^'"]+)['"]/) || [])[1] || '/hard/2908c7d4425d';
  const mid = (html.match(/\+\s*pid\s*\+\s*['"]([^'"]+)['"]\s*(?:\+\s*encodeURIComponent|\))/) || [])[1] || '.html?match=';
  return 'https://' + host + pre + pid + mid + encodeURIComponent(m);
}

function extractMatchPlayerSrc(html, extId, baseUrl) {
  const cm = html.match(/__playerSrc\s*=\s*['"]([^'"]+)['"]\s*\+\s*encodeURIComponent\([^)]+\)\s*\+\s*['"]([^'"]+)['"]/);
  if (cm && extId) return urlMod.resolve(baseUrl, cm[1] + encodeURIComponent(extId) + cm[2]);
  const dm = html.match(/__playerSrc\s*=\s*['"](https?:\/\/[^'"]+)['"]/);
  if (dm && dm[1]) return dm[1];
  const re = /<iframe[^>]+src=["']([^"']+)["']/gi;
  let m;
  let first = null;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw || /^(about:|javascript:|data:)/i.test(raw)) continue;
    const abs = urlMod.resolve(baseUrl, raw);
    const l = abs.toLowerCase();
    if (l.indexOf('googlesyndication') !== -1 || l.indexOf('doubleclick') !== -1 || l.indexOf('facebook.com/plugins') !== -1) continue;
    if (!first) first = abs;
    if (l.indexOf('player') !== -1 || l.indexOf('siiir') !== -1 || l.indexOf('siretv') !== -1 || l.indexOf('embed') !== -1 || l.indexOf('?match=') !== -1 || l.indexOf('?m=') !== -1) {
      return abs;
    }
  }
  return first;
}

function originRef(u) {
  const p = urlMod.parse(u);
  const o = (p.protocol || 'https:') + '//' + (p.host || '');
  return { origin: o, referer: o + '/' };
}

function resolveMatchStreamsWebOs(watchUrl, externalMatchId, matchCardId) {
  let effective = /^https?:\/\//i.test(watchUrl) ? watchUrl : ('https://fabor-tv.to/' + watchUrl.replace(/^\/+/, ''));
  const fetchHtml = function (u, ref) {
    return fetchText(u, { 'User-Agent': MATCHES_UA, Accept: 'text/html,*/*', Referer: ref || MATCHES_URL }, 15000);
  };
  const preCheck = (matchCardId && effective.toLowerCase().indexOf('fabor-tv.to/matches/') !== -1)
    ? fetchMatchesBoard().then(function (b) {
        const hit = b.matches.filter(function (x) { return x.id === matchCardId; })[0];
        if (hit && hit.watchUrl && hit.watchUrl.toLowerCase().indexOf('fabor-tv.to/matches/') === -1) effective = hit.watchUrl;
      }).catch(function () {})
    : Promise.resolve();

  return preCheck
    .then(function () { return fetchHtml(effective, effective.indexOf('siretv.net') !== -1 ? 'https://siretv.net/' : MATCHES_URL); })
    .then(function (hop1) {
      const mId = extractExtMatchId(hop1.finalUrl) || extractExtMatchId(effective) || externalMatchId || null;
      const wu = resolveMatchWrapperUrl(hop1.finalUrl, hop1.text, mId);
      const nextP = wu && wu !== hop1.finalUrl
        ? fetchHtml(wu, hop1.finalUrl).then(function (h2) { return { url: h2.finalUrl, html: h2.text, mId: mId }; })
        : Promise.resolve({ url: hop1.finalUrl, html: hop1.text, mId: mId });
      return nextP;
    })
    .then(function (state) {
      const or = originRef(state.url);
      let servers = extractMatchServers(state.html, or.referer, or.origin);
      if (servers.length > 0) return { servers: servers, embedUrl: null, embedReferer: null };
      const pSrc = extractMatchPlayerSrc(state.html, state.mId, state.url);
      if (!pSrc) {
        const dm = state.html.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
        if (dm) {
          return {
            servers: [{ name: 'Server 1', streamUrl: dm[1], fallbackUrls: [], referer: or.referer, origin: or.origin, isHls: true }],
            embedUrl: null,
            embedReferer: null,
          };
        }
        return { servers: [], embedUrl: null, embedReferer: null, errorMessage: 'No live stream available.' };
      }
      if (/siiir\.online|playerv5|playervv5/i.test(pSrc)) {
        return { servers: [], embedUrl: pSrc, embedReferer: state.url };
      }
      return fetchHtml(pSrc, state.url).then(function (pp) {
        const por = originRef(pp.finalUrl);
        let srvs = extractMatchServers(pp.text, por.referer, por.origin);
        if (srvs.length === 0) {
          const dm = pp.text.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
          if (dm) srvs = [{ name: 'Server 1', streamUrl: dm[1], fallbackUrls: [], referer: por.referer, origin: por.origin, isHls: true }];
        }
        return { servers: srvs, embedUrl: pp.finalUrl, embedReferer: state.url };
      });
    })
    .then(function (res) {
      if (!res.servers || res.servers.length === 0) {
        return { servers: [], watchUrl: effective, embedUrl: res.embedUrl, embedReferer: res.embedReferer, errorMessage: res.errorMessage || null };
      }
      const sid = crypto.randomBytes(10).toString('hex');
      const proxied = res.servers.map(function (srv, idx) {
        return Object.assign({}, srv, { playUrl: '/api/matches/proxy/' + sid + '/' + idx + '/index.m3u8' });
      });
      matchSessions.set(sid, { id: sid, servers: proxied, lastUsedAt: Date.now() });
      return { sessionId: sid, servers: proxied, watchUrl: effective, embedUrl: res.embedUrl, embedReferer: res.embedReferer };
    })
    .catch(function (e) {
      return { servers: [], watchUrl: effective, errorMessage: e.message || 'Unable to resolve live servers.' };
    });
}

// --- Zero-dependency Bein Mode Arabic EPG Engine ---
const BEIN_YK_URL = 'https://www.yallakora.com/match-center';
const BEIN_EPG_URLS = [
  'https://epgshare01.online/epgshare01/epg_ripper_BEIN1.xml.gz',
  'https://raw.githubusercontent.com/epgshare01/share01/master/epg_ripper_BEIN1.xml.gz',
];
const BEIN_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const BEIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const BEIN_FALLBACK_RETRY_MS = 5 * 60 * 1000;
const BEIN_MIN_XMLTV_DUR_MIN = 90;
const beinCache = { entries: [], source: 'none', fetchedAt: 0, expiresAt: 0, inflight: null };

function beinNormDigits(s) {
  return String(s || '')
    .replace(/٠/g, '0').replace(/١/g, '1').replace(/٢/g, '2').replace(/٣/g, '3').replace(/٤/g, '4')
    .replace(/٥/g, '5').replace(/٦/g, '6').replace(/٧/g, '7').replace(/٨/g, '8').replace(/٩/g, '9')
    .replace(/۰/g, '0').replace(/۱/g, '1').replace(/۲/g, '2').replace(/۳/g, '3').replace(/۴/g, '4')
    .replace(/۵/g, '5').replace(/۶/g, '6').replace(/۷/g, '7').replace(/۸/g, '8').replace(/۹/g, '9');
}

function beinNormTeam(raw) {
  if (!raw) return '';
  let s = String(raw).replace(/\([^)]*\)/g, ' ').toLowerCase();
  if (typeof s.normalize === 'function') s = s.normalize('NFD');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = ch.charCodeAt(0);
    if (ch === 'أ' || ch === 'إ' || ch === 'آ' || ch === 'ٱ') out += 'ا';
    else if (ch === 'ى' || ch === 'ی') out += 'ي';
    else if (ch === 'ة') out += 'ه';
    else if (ch === 'ؤ') out += 'و';
    else if (ch === 'ئ') out += 'ي';
    else if (ch === 'ک') out += 'ك';
    else if (ch === 'ı') out += 'i';
    else if (ch === 'ø') out += 'o';
    else if (ch === 'ł') out += 'l';
    else if (ch === 'æ') out += 'ae';
    else if (ch === 'œ') out += 'oe';
    else if (ch === 'ß') out += 'ss';
    else if (ch === 'đ') out += 'd';
    else if (ch === 'ـ') continue;
    else if ((code >= 0x064b && code <= 0x065f) || code === 0x0670) continue;
    else if (code >= 0x0300 && code <= 0x036f) continue;
    else out += ch;
  }
  let cleaned = out
    .replace(/[^a-z0-9\u0600-\u06ff\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 2; i++) {
    const next = cleaned
      .replace(/^(?:fc|cf|sc|ac|afc|sfc|as|ss|ssc|sv|vfb|vfl|rb|cd|ud|rcd|rc|sd|us|fsv|tsg|nk|fk|sk|bk|club|ca)\s+/i, '')
      .replace(/\s+(?:fc|cf|sc|ac|afc|sfc|fk|sk|bk|club|ca|ac|sc|cf)$/i, '')
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

function beinStripAl(norm) {
  if (!norm) return '';
  return norm.split(' ').map(function (t) {
    return t.length > 3 && t.indexOf('ال') === 0 ? t.slice(2) : t;
  }).join(' ').trim();
}

const BEIN_ALIAS_GROUPS = [
  ['arsenal', ['أرسنال', 'ارسنال', 'arsenal']],
  ['liverpool', ['ليفربول', 'liverpool']],
  ['mancity', ['مانشستر سيتي', 'مان سيتي', 'manchester city', 'man city']],
  ['manutd', ['مانشستر يونايتد', 'مان يونايتد', 'manchester united', 'man utd']],
  ['chelsea', ['تشيلسي', 'تشلسي', 'chelsea']],
  ['tottenham', ['توتنهام', 'توتنهام هوتسبير', 'tottenham', 'spurs', 'tottenham hotspur']],
  ['newcastle', ['نيوكاسل', 'نيوكاسل يونايتد', 'newcastle', 'newcastle united']],
  ['astonvilla', ['أستون فيلا', 'استون فيلا', 'aston villa']],
  ['westham', ['وست هام', 'وست هام يونايتد', 'west ham', 'west ham united']],
  ['brighton', ['برايتون', 'brighton']],
  ['everton', ['إيفرتون', 'ايفرتون', 'everton']],
  ['wolves', ['وولفرهامبتون', 'ولفرهامبتون', 'wolves', 'wolverhampton']],
  ['fulham', ['فولهام', 'fulham']],
  ['brentford', ['برينتفورد', 'brentford']],
  ['crystalpalace', ['كريستال بالاس', 'crystal palace']],
  ['nottingham', ['نوتنغهام فورست', 'نوتينغهام فورست', 'نوتنجهام فورست', 'نوتنجهام', 'نوتنغهام', 'nottingham forest', 'nottm forest', 'nottingham']],
  ['bournemouth', ['بورنموث', 'bournemouth']],
  ['leicester', ['ليستر سيتي', 'ليستر', 'leicester', 'leicester city']],
  ['coventry', ['كوفنتري سيتي', 'كوفنتري', 'coventry city', 'coventry']],
  ['hull', ['هال سيتي', 'هال', 'hull city', 'hull']],
  ['leeds', ['ليدز يونايتد', 'ليدز', 'leeds united', 'leeds']],
  ['ipswich', ['إيبسويتش تاون', 'ايبسويتش تاون', 'ايبسويتش', 'ipswich town', 'ipswich']],
  ['southampton', ['ساوثهامبتون', 'southampton']],
  ['burnley', ['بيرنلي', 'burnley']],
  ['sunderland', ['سندرلاند', 'sunderland']],
  ['sheffieldutd', ['شيفيلد يونايتد', 'sheffield united']],
  ['middlesbrough', ['ميدلزبره', 'middlesbrough']],
  ['blackburn', ['بلاكبيرن', 'بلاكبيرن روفرز', 'blackburn rovers', 'blackburn']],
  ['birmingham', ['برمنغهام', 'برمنجهام', 'birmingham city', 'birmingham']],
  ['norwich', ['نوريتش سيتي', 'نوريتش', 'norwich city', 'norwich']],
  ['watford', ['واتفورد', 'watford']],
  ['westbrom', ['وست بروميتش', 'west bromwich albion', 'west brom']],
  ['realmadrid', ['ريال مدريد', 'real madrid']],
  ['barcelona', ['برشلونة', 'برشلونه', 'برسا', 'barcelona', 'barca']],
  ['atleticomadrid', ['أتلتيكو مدريد', 'اتلتيكو مدريد', 'أتلتيكو', 'atletico madrid', 'atletico']],
  ['sevilla', ['إشبيلية', 'اشبيلية', 'إشبيليه', 'اشبيليه', 'sevilla']],
  ['valencia', ['فالنسيا', 'valencia']],
  ['villarreal', ['فياريال', 'villarreal']],
  ['realsociedad', ['ريال سوسيداد', 'سوسيداد', 'real sociedad']],
  ['athleticbilbao', ['أتلتيك بيلباو', 'اتلتيك بيلباو', 'بيلباو', 'athletic bilbao', 'athletic club']],
  ['realbetis', ['ريال بيتيس', 'بيتيس', 'real betis', 'betis']],
  ['girona', ['جيرونا', 'girona']],
  ['celta', ['سيلتا فيغو', 'سيلتا فيجو', 'سيلتا', 'celta vigo', 'celta']],
  ['mallorca', ['مايوركا', 'ريال مايوركا', 'mallorca']],
  ['osasuna', ['أوساسونا', 'اوساسونا', 'osasuna']],
  ['getafe', ['خيتافي', 'getafe']],
  ['alaves', ['ألافيس', 'الافيس', 'ديبورتيفو ألافيس', 'alaves', 'deportivo alaves']],
  ['elche', ['إلتشي', 'التشي', 'elche']],
  ['rayo', ['رايو فاليكانو', 'رايو فايكانو', 'rayo vallecano']],
  ['espanyol', ['إسبانيول', 'اسبانيول', 'espanyol']],
  ['laspalmas', ['لاس بالماس', 'las palmas']],
  ['leganes', ['ليغانيس', 'ليجانيس', 'leganes']],
  ['valladolid', ['بلد الوليد', 'ريال بلد الوليد', 'valladolid']],
  ['inter', ['إنتر ميلان', 'انتر ميلان', 'إنتر', 'انتر', 'inter milan', 'inter', 'internazionale']],
  ['acmilan', ['أي سي ميلان', 'اي سي ميلان', 'ميلان', 'ac milan', 'milan']],
  ['juventus', ['يوفنتوس', 'يوفي', 'juventus', 'juve']],
  ['napoli', ['نابولي', 'napoli']],
  ['roma', ['روما', 'إي إس روما', 'اي اس روما', 'roma', 'as roma']],
  ['lazio', ['لاتسيو', 'lazio', 'ss lazio']],
  ['atalanta', ['أتالانتا', 'اتالانتا', 'atalanta']],
  ['fiorentina', ['فيورنتينا', 'fiorentina']],
  ['bologna', ['بولونيا', 'bologna']],
  ['torino', ['تورينو', 'torino']],
  ['udinese', ['أودينيزي', 'اودينيزي', 'udinese']],
  ['como', ['كومو', 'como']],
  ['cagliari', ['كالياري', 'cagliari']],
  ['parma', ['بارما', 'parma']],
  ['monza', ['مونزا', 'monza']],
  ['genoa', ['جنوى', 'جنوة', 'genoa']],
  ['venezia', ['فينيزيا', 'venezia']],
  ['sassuolo', ['ساسولو', 'sassuolo']],
  ['verona', ['هيلاس فيرونا', 'فيرونا', 'verona', 'hellas verona']],
  ['lecce', ['ليتشي', 'lecce']],
  ['empoli', ['إمبولي', 'امبولي', 'empoli']],
  ['bayern', ['بايرن ميونخ', 'بايرن ميونيخ', 'البايرن', 'بايرن', 'bayern', 'bayern munich', 'bayern munchen']],
  ['dortmund', ['بروسيا دورتموند', 'بوروسيا دورتموند', 'دورتموند', 'dortmund', 'borussia dortmund']],
  ['leverkusen', ['باير ليفركوزن', 'ليفركوزن', 'leverkusen', 'bayer leverkusen']],
  ['leipzig', ['لايبزيغ', 'لايبزيج', 'ار بي لايبزيج', 'rb leipzig', 'leipzig']],
  ['stuttgart', ['شتوتغارت', 'شتوتجارت', 'stuttgart', 'vfb stuttgart']],
  ['frankfurt', ['آينتراخت فرانكفورت', 'اينتراخت فرانكفورت', 'فرانكفورت', 'eintracht frankfurt', 'frankfurt']],
  ['wolfsburg', ['فولفسبورغ', 'فولفسبورج', 'wolfsburg']],
  ['freiburg', ['فرايبورغ', 'فرايبورج', 'freiburg']],
  ['gladbach', ['بوروسيا مونشنغلادباخ', 'مونشنغلادباخ', 'مونشنجلادباخ', 'monchengladbach']],
  ['hoffenheim', ['هوفنهايم', 'hoffenheim']],
  ['bremen', ['فيردر بريمن', 'بريمن', 'werder bremen']],
  ['unionberlin', ['يونيون برلين', 'أونيون برلين', 'union berlin']],
  ['mainz', ['ماينز', 'ماينتس', 'mainz', 'mainz 05']],
  ['augsburg', ['أوغسبورغ', 'اوغسبورج', 'augsburg']],
  ['stpauli', ['سانت باولي', 'st pauli']],
  ['hsv', ['هامبورغ', 'هامبورج', 'hamburger sv', 'hsv']],
  ['koln', ['كولن', 'koln', 'fc koln']],
  ['psg', ['باريس سان جيرمان', 'باريس سانجيرمان', 'باريس', 'بي اس جي', 'psg', 'paris saint germain']],
  ['marseille', ['مارسيليا', 'أولمبيك مارسيليا', 'اولمبيك مارسيليا', 'marseille']],
  ['monaco', ['موناكو', 'monaco', 'as monaco']],
  ['lyon', ['ليون', 'أولمبيك ليون', 'اولمبيك ليون', 'lyon', 'olympique lyonnais']],
  ['lille', ['ليل', 'lille', 'losc']],
  ['nice', ['نيس', 'nice']],
  ['rennes', ['رين', 'ستاد رين', 'rennes']],
  ['lens', ['لانس', 'لنس', 'lens', 'rc lens']],
  ['brest', ['ستاد بريست', 'بريست', 'brest']],
  ['strasbourg', ['ستراسبورغ', 'ستراسبورج', 'strasbourg']],
  ['nantes', ['نانت', 'nantes']],
  ['toulouse', ['تولوز', 'toulouse']],
  ['ajax', ['أياكس', 'اياكس', 'أياكس أمستردام', 'ajax']],
  ['psv', ['أيندهوفن', 'ايندهوفن', 'بي إس في', 'psv', 'psv eindhoven']],
  ['feyenoord', ['فينورد', 'فاينورد', 'feyenoord']],
  ['alkmaar', ['ألكمار', 'الكمار', 'az alkmaar']],
  ['twente', ['تفينتي', 'twente']],
  ['benfica', ['بنفيكا', 'benfica']],
  ['porto', ['بورتو', 'porto', 'fc porto']],
  ['sportingcp', ['سبورتينغ لشبونة', 'سبورتنج لشبونة', 'sporting cp', 'sporting lisbon']],
  ['braga', ['سبورتينغ براغا', 'براغا', 'سبورتنج براجا', 'braga', 'sc braga']],
  ['galatasaray', ['غلطة سراي', 'جالطة سراي', 'جالاطا سراي', 'galatasaray']],
  ['fenerbahce', ['فنربخشة', 'فنربخشه', 'فنار بخشه', 'fenerbahce']],
  ['besiktas', ['بشكتاش', 'بشيكتاش', 'besiktas']],
  ['trabzonspor', ['طرابزون سبور', 'ترابزون سبور', 'trabzonspor']],
  ['basaksehir', ['باشاك شهير', 'إسطنبول باشاك شهير', 'basaksehir']],
  ['celtic', ['سيلتك', 'سلتيك', 'celtic']],
  ['rangers', ['رينجرز', 'جلاسكو رينجرز', 'rangers']],
  ['salzburg', ['ريد بول سالزبورغ', 'سالزبورغ', 'سالزبورج', 'salzburg']],
  ['shakhtar', ['شاختار دونيتسك', 'شاختار', 'shakhtar donetsk']],
  ['dynamokyiv', ['دينامو كييف', 'dynamo kyiv']],
  ['brugge', ['كلوب بروج', 'club brugge']],
  ['anderlecht', ['أندرلخت', 'اندرلخت', 'anderlecht']],
  ['olympiacos', ['أولمبياكوس', 'اولمبياكوس', 'olympiacos']],
  ['paok', ['باوك', 'paok']],
  ['panathinaikos', ['باناثينايكوس', 'panathinaikos']],
  ['crvenazvezda', ['النجم الأحمر', 'النجم الاحمر', 'crvena zvezda', 'red star belgrade']],
  ['dinamozagreb', ['دينامو زغرب', 'dinamo zagreb']],
  ['spartaprague', ['سبارتا براغ', 'sparta prague']],
  ['slaviaprague', ['سلافيا براغ', 'slavia prague']],
  ['youngboys', ['يانغ بويز', 'يونغ بويز', 'young boys']],
  ['copenhagen', ['كوبنهاغن', 'كوبنهاجن', 'copenhagen']],
  ['bodoglimt', ['بودو غليمت', 'بودو جليمت', 'bodo glimt']],
  ['intermiami', ['إنتر ميامي', 'انتر ميامي', 'inter miami']],
  ['flamengo', ['فلامينغو', 'فلامنجو', 'flamengo']],
  ['palmeiras', ['بالميراس', 'palmeiras']],
  ['botafogo', ['بوتافوغو', 'بوتافوجو', 'botafogo']],
  ['riverplate', ['ريفر بليت', 'river plate']],
  ['bocajuniors', ['بوكا جونيورز', 'boca juniors']],
  ['alhilal', ['الهلال', 'الهلال السعودي', 'al hilal', 'hilal']],
  ['alnassr', ['النصر', 'النصر السعودي', 'نصر', 'al nassr', 'al-nassr', 'nassr']],
  ['alwasl', ['الوصل', 'الوصل الاماراتي', 'وصل', 'al wasl', 'al-wasl', 'wasl']],
  ['alittihad', ['الاتحاد', 'الاتحاد السعودي', 'اتحاد جدة', 'al ittihad', 'ittihad']],
  ['alahly', ['الأهلي', 'الاهلي', 'الأهلي المصري', 'اهلي', 'al ahly', 'ahly']],
  ['alahlisa', ['الأهلي السعودي', 'اهلي جدة', 'al ahli saudi']],
  ['zamalek', ['الزمالك', 'zamalek']],
  ['pyramids', ['بيراميدز', 'pyramids']],
  ['esperance', ['الترجي', 'الترجي التونسي', 'ترجي', 'esperance', 'est']],
  ['wydad', ['الوداد', 'الوداد الرياضي', 'الوداد البيضاوي', 'وداد', 'wydad', 'wydad ac', 'wac']],
  ['wydadtemara', ['الوداد الرياضي تمارة', 'وداد تمارة', 'wydad temara', 'widad temara']],
  ['raja', ['الرجاء', 'الرجاء الرياضي', 'الرجاء البيضاوي', 'رجاء', 'raja', 'raja ca', 'rca']],
  ['rsberkane', ['نهضة بركان', 'بركان', 'rs berkane', 'berkane']],
  ['far', ['الجيش الملكي', 'as far', 'far rabat']],
  ['tanger', ['اتحاد طنجة', 'إتحاد طنجة', 'ittihad tanger', 'ir tanger']],
  ['hassania', ['حسنية أكادير', 'حسنية اكادير', 'hassania agadir', 'husa']],
  ['dhj', ['الدفاع الحسني الجديدي', 'دفاع الحسني الجديدي', 'difaa el jadida', 'dhj']],
  ['tiznit', ['اتحاد امل تيزنيت', 'إتحاد أمل تيزنيت', 'امل تيزنيت', 'amal tiznit']],
  ['clubafricain', ['النادي الافريقي', 'النادي الإفريقي', 'club africain']],
  ['mcalger', ['مولودية الجزائر', 'mc alger']],
  ['crb', ['شباب بلوزداد', 'belouizdad', 'cr belouizdad']],
  ['orlandopirates', ['أورلاندو بايرتس', 'اورلاندو بايرتس', 'orlando pirates']],
  ['alsadd', ['السد', 'السد القطري', 'al sadd']],
  ['alduhail', ['الدحيل', 'al duhail']],
  ['algharafa', ['الغرافة', 'al gharafa']],
  ['alain', ['العين', 'العين الاماراتي', 'al ain']],
  ['shababalahli', ['شباب الأهلي', 'شباب الاهلي', 'shabab al ahli']],
  ['mamelodi', ['صن داونز', 'ماميلودي صن داونز', 'sundowns', 'mamelodi sundowns']],
  ['alshabab', ['الشباب', 'الشباب السعودي', 'al shabab']],
  ['alettifaq', ['الاتفاق', 'al ettifaq']],
  ['alqadsiah', ['القادسية', 'al qadsiah']],
  ['esteghlal', ['استقلال', 'استقلال طهران', 'esteghlal']],
  ['alfaisaly', ['الفيصلي', 'al faisaly']],
  ['alnahda', ['النهضة', 'al nahda']],
  ['neftchi', ['نيفتشي', 'pfc neftchi', 'neftchi']],
];
const BEIN_ALIASES = new Map();
BEIN_ALIAS_GROUPS.forEach(function (g) {
  g[1].forEach(function (n) {
    const k = beinStripAl(beinNormTeam(n));
    if (k) BEIN_ALIASES.set(k, g[0]);
  });
});
const BEIN_IGNORED_TOKENS = {
  fc: 1, sc: 1, cf: 1, afc: 1, ac: 1, club: 1, team: 1, de: 1, del: 1, el: 1, al: 1, la: 1, le: 1,
  'نادي': 1, 'فريق': 1, 'سبورتينغ': 1, 'سبورتنج': 1, 'اتحاد': 1, 'اهلي': 1, 'اهلى': 1,
  'مدينه': 1, 'سيتي': 1, 'يونايتد': 1, 'رياضي': 1, 'رياضية': 1, 'ملكي': 1, 'شباب': 1, 'عربي': 1,
};

function beinJaroWinkler(s1, s2) {
  if (s1 === s2) return 1.0;
  if (!s1.length || !s2.length) return 0.0;
  const maxDist = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array(s1.length);
  const m2 = new Array(s2.length);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - maxDist);
    const end = Math.min(i + maxDist + 1, s2.length);
    for (let j = start; j < end; j++) {
      if (m2[j]) continue;
      if (s1[i] === s2[j]) { m1[i] = true; m2[j] = true; matches++; break; }
    }
  }
  if (!matches) return 0.0;
  let trans = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) trans++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - trans / 2.0) / matches) / 3.0;
  let prefix = 0;
  const maxP = Math.min(4, Math.min(s1.length, s2.length));
  for (let i = 0; i < maxP; i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }
  return jaro + prefix * 0.1 * (1.0 - jaro);
}

const BEIN_DISTINCT_MODIFIERS = {
  'تماره': 1, temara: 1, 'سلا': 1, sale: 1, 'طرابلس': 1, tripoli: 1,
  youth: 1, u19: 1, u20: 1, u21: 1, u23: 1, women: 1, feminin: 1, ladies: 1, reserves: 1, castilla: 1,
};

function beinHasConflictingMod(rawA, rawB) {
  const sA = {};
  const sB = {};
  for (let i = 0; i < rawA.length; i++) sA[rawA[i]] = 1;
  for (let j = 0; j < rawB.length; j++) sB[rawB[j]] = 1;
  const keys = Object.keys(BEIN_DISTINCT_MODIFIERS);
  for (let k = 0; k < keys.length; k++) {
    const mod = keys[k];
    if (Boolean(sA[mod]) !== Boolean(sB[mod])) return true;
  }
  return false;
}

function beinSameTeam(a, b) {
  if (!a || !b) return false;
  const na = beinNormTeam(a);
  const nb = beinNormTeam(b);
  if (na && na === nb) return true;
  const aa = beinStripAl(na);
  const ab = beinStripAl(nb);
  if (aa && aa === ab) return true;
  const alA = BEIN_ALIASES.get(aa) || '';
  const alB = BEIN_ALIASES.get(ab) || '';
  if (alA && alB) return alA === alB;
  const rawA = aa.split(/[\s\-_/]+/).filter(Boolean);
  const rawB = ab.split(/[\s\-_/]+/).filter(Boolean);
  if (beinHasConflictingMod(rawA, rawB)) return false;
  if (alA && alB && alA !== alB) return false;
  const tA = rawA.filter(function (t) { return t.length >= 3 && !BEIN_IGNORED_TOKENS[t]; });
  const tB = rawB.filter(function (t) { return t.length >= 3 && !BEIN_IGNORED_TOKENS[t]; });
  for (let i = 0; i < tA.length; i++) {
    for (let j = 0; j < tB.length; j++) {
      if (tA[i] === tB[j]) return true;
      if (tA[i].length >= 4 && tB[j].length >= 4) {
        if (tA[i].indexOf(tB[j]) >= 0 || tB[j].indexOf(tA[i]) >= 0) return true;
        if (beinJaroWinkler(tA[i], tB[j]) >= 0.85) return true;
      }
    }
  }
  return aa.length >= 4 && ab.length >= 4 && beinJaroWinkler(aa, ab) >= 0.85;
}

function beinIsTeamInText(teamName, text) {
  if (!teamName || !text) return false;
  const normTeam = beinStripAl(beinNormTeam(teamName));
  if (normTeam.length < 3) return false;
  const normText = beinStripAl(beinNormTeam(text));
  if (normText.indexOf(normTeam) >= 0) return true;
  const alias = BEIN_ALIASES.get(normTeam);
  return Boolean(alias && alias.length >= 4 && normText.indexOf(alias) >= 0);
}

function beinScoreMatch(clicked, cand) {
  const hh = beinSameTeam(clicked.homeName, cand.homeName);
  const aa = beinSameTeam(clicked.awayName, cand.awayName);
  const ha = beinSameTeam(clicked.homeName, cand.awayName);
  const ah = beinSameTeam(clicked.awayName, cand.homeName);
  const durMin = cand.stopEpochMs > cand.startEpochMs ? (cand.stopEpochMs - cand.startEpochMs) / 60000 : 0;
  const liveBonus = durMin >= 135 ? 60 : durMin >= 90 ? 15 : -80;
  if ((hh && aa) || (ha && ah)) {
    let sc = 1000 + liveBonus;
    if (clicked.startEpochMs > 0 && cand.startEpochMs > 0) {
      sc -= Math.min(250, Math.floor(Math.abs(clicked.startEpochMs - cand.startEpochMs) / 60000));
    }
    return sc;
  }
  const rawTitle = cand.rawTitle || '';
  if (rawTitle && beinIsTeamInText(clicked.homeName, rawTitle) && beinIsTeamInText(clicked.awayName, rawTitle)) {
    let sc = 920 + liveBonus;
    if (clicked.startEpochMs > 0 && cand.startEpochMs > 0) {
      sc -= Math.min(250, Math.floor(Math.abs(clicked.startEpochMs - cand.startEpochMs) / 60000));
    }
    return sc;
  }
  return 0;
}

function beinExtractCh(raw) {
  const n = beinNormDigits(raw).toLowerCase();
  if (n.indexOf('bein') < 0 && n.indexOf('بي ان') < 0 && n.indexOf('بي أن') < 0 && n.indexOf('بين') < 0) return 0;
  if (/xtra|extra|اكسترا|إكسترا|news|الاخبارية|max|ماكس|afc|nba|alkass|الكاس|fta|4k|hdr|english|french|turk|\ben\b|_en|\.en|\bfr\b|_fr|\.fr|_tr|\.tr/.test(n)) return 0;
  const m = n.match(/(?:bein|بي\s*ا?ن|بي\s*أن|بين)(?:[_\s-]*sports)?(?:[_\s-]*(?:hd|uhd))?[_\s-]*([1-9])(?![0-9])/i);
  if (m && m[1]) return Number(m[1]);
  const iso = n.match(/(?:^|[^\d])([1-9])(?![0-9])/);
  return iso && iso[1] ? Number(iso[1]) : 0;
}

function parseYallakoraWebOs(html, nowMs) {
  const out = [];
  const seen = new Set();
  let pos = 0;
  while (pos < html.length) {
    const mi = html.indexOf('liItem', pos);
    if (mi < 0) break;
    const ds = html.lastIndexOf('<div', mi);
    const dc = ds >= 0 ? html.indexOf('>', ds) : -1;
    if (ds < 0 || mi - ds > 160 || (dc >= 0 && dc < mi)) { pos = mi + 6; continue; }
    const nm = html.indexOf('liItem', mi + 6);
    const ea = html.indexOf('</a>', mi);
    const be = ea > mi && (nm < 0 || ea < nm) ? Math.min(html.length, ea + 16) : nm > mi ? nm : Math.min(html.length, mi + 2500);
    const blk = html.slice(ds, be);
    pos = Math.max(mi + 6, be);
    const cm = blk.match(/class="channel[^"]*">([^<]+)<\/div>/i);
    if (!cm) continue;
    const chNum = beinExtractCh(cm[1]);
    if (!chNum) continue;
    const am = blk.match(/class="teams\s+teamA"[^>]*>[\s\S]*?<p>([^<]+)<\/p>/i);
    const bm = blk.match(/class="teams\s+teamB"[^>]*>[\s\S]*?<p>([^<]+)<\/p>/i);
    const homeName = cleanMatchText(am ? am[1] : '');
    const awayName = cleanMatchText(bm ? bm[1] : '');
    if (homeName.length < 2 || awayName.length < 2) continue;
    const tm = blk.match(/class="time">([^<]+)<\/span>/i);
    let startMs = 0;
    if (tm && tm[1]) {
      const parts = beinNormDigits(tm[1]).trim().split(/[:：]/);
      if (parts.length === 2) {
        const h = Number(parts[0].trim());
        const m = Number(parts[1].trim());
        if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
          const d = new Date(nowMs);
          d.setUTCHours(h - 2, m, 0, 0);
          startMs = d.getTime();
        }
      }
    }
    const key = chNum + ':' + homeName + ':' + awayName;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      homeName: homeName,
      awayName: awayName,
      channelNumber: chNum,
      startEpochMs: startMs,
      stopEpochMs: startMs > 0 ? startMs + 115 * 60000 : 0,
      leagueName: '',
    });
  }
  return out;
}

function fetchBeinDirectOnce(targetUrl, timeoutMs, maxRedirects) {
  const left = maxRedirects == null ? 5 : maxRedirects;
  return new Promise(function (resolve) {
    let parsed;
    try {
      parsed = urlMod.parse(targetUrl);
    } catch (_e) {
      return resolve(null);
    }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      return resolve(null);
    }
    const mod = parsed.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = function (val) {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const req = mod.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.path || '/',
        method: 'GET',
        agent: false,
        timeout: timeoutMs || 14000,
        rejectUnauthorized: false,
        headers: {
          'User-Agent': BEIN_UA,
          Accept: 'text/html,application/xml,application/xhtml+xml,*/*',
          'Accept-Language': 'ar,en-US;q=0.8,en;q=0.6',
          'Accept-Encoding': 'identity',
          'Cache-Control': 'no-cache',
          Connection: 'close',
        },
      },
      function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location && left > 0) {
          res.resume();
          const nextUrl = urlMod.resolve(targetUrl, res.headers.location);
          return fetchBeinDirectOnce(nextUrl, timeoutMs, left - 1).then(finish);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(null);
        }
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          const rawBuf = Buffer.concat(chunks);
          decompressBody(rawBuf, res.headers && res.headers['content-encoding']).then(finish, function () {
            finish(rawBuf);
          });
        });
        res.on('error', function () { finish(null); });
      }
    );
    req.on('timeout', function () {
      try { req.destroy(); } catch (_e) {}
      finish(null);
    });
    req.on('error', function () { finish(null); });
    req.end();
  });
}

function fetchBeinRawBuf(targetUrl, timeoutMs) {
  return fetchBeinDirectOnce(targetUrl, timeoutMs || 14000, 5).then(function (buf) {
    if (buf && buf.length > 0) return buf;
    return fetchBeinDirectOnce(targetUrl, timeoutMs || 14000, 5);
  });
}

function parseXmltvTsWebOs(raw) {
  const clean = String(raw || '').trim();
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{2}:?\d{2})?/);
  if (!m) return 0;
  const sec = m[6] || '00';
  let off = '+03:00';
  if (m[7]) off = m[7].indexOf(':') >= 0 ? m[7] : m[7].slice(0, 3) + ':' + m[7].slice(3);
  const ms = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + sec + off);
  return isFinite(ms) ? ms : 0;
}

const BEIN_TEAM_SPLIT_RES = [
  /\s+(?:ضد|أمام|امام|في مواجهة|x|vs\.?|v\.?)\s+/i,
  /\s*×\s*/,
  /\s+[-–—]\s+/,
];

function extractTeamsXmltvWebOs(title, subTitle, desc) {
  const cands = [title, subTitle, desc];
  for (let i = 0; i < cands.length; i++) {
    const raw = cands[i];
    if (!raw || !raw.trim()) continue;
    let cleaned = raw
      .trim()
      .replace(/^(?:بث مباشر|مباشر|مباراة|match|live)\s*[:\-–—|]*\s*/i, '');
    const prefixed = cleaned.match(/^[^:|\-–—]{2,48}[:|]\s*(.+)$/);
    if (prefixed) {
      let hasSplit = false;
      for (let s = 0; s < BEIN_TEAM_SPLIT_RES.length; s++) {
        if (BEIN_TEAM_SPLIT_RES[s].test(prefixed[1])) { hasSplit = true; break; }
      }
      if (hasSplit) cleaned = prefixed[1].trim();
    }
    cleaned = cleaned.replace(/\([^)]*\)/g, ' ').trim();
    for (let r = 0; r < BEIN_TEAM_SPLIT_RES.length; r++) {
      const parts = cleaned.split(BEIN_TEAM_SPLIT_RES[r]);
      if (parts.length >= 2) {
        const left = parts[0].split('|')[0].split('(')[0].trim();
        const right = parts[1].split('|')[0].split('(')[0].trim();
        if (left.length >= 2 && right.length >= 2) return [left, right];
      }
    }
  }
  return null;
}

function resolveArabicBeinXmltvChWebOs(channelId, displayNames) {
  const idLower = String(channelId || '').toLowerCase();
  const joined = (displayNames || []).join(' ').trim();
  const combined = idLower + ' ' + joined.toLowerCase();
  if (combined.indexOf('bein') < 0) return 0;
  if (/xtra|extra|اكسترا|إكسترا|news|الاخبارية|afc|nba|max|ماكس|alkass|الكاس|fta|4k|hdr|_en|\.en|english|_fr|\.fr|french|_tr|\.tr|turk|_es|spain|espanol/.test(combined)) {
    return 0;
  }
  const hasArabic =
    idLower.indexOf('_ar') >= 0 ||
    idLower.indexOf('.ar') >= 0 ||
    /[\u0600-\u06ff]/.test(joined) ||
    combined.indexOf('arabic') >= 0 ||
    combined.indexOf('العربية') >= 0;
  if (!hasArabic) return 0;
  return beinExtractCh(channelId) || beinExtractCh(joined);
}

function parseXmltvBeinWebOs(xml, nowMs) {
  const chMap = new Map();
  const chRe = /<channel\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let m;
  while ((m = chRe.exec(xml)) !== null) {
    const id = m[1];
    const body = m[2];
    const names = [];
    const dnRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dm;
    while ((dm = dnRe.exec(body)) !== null) {
      names.push(cleanMatchText(dm[1]));
    }
    const cn = resolveArabicBeinXmltvChWebOs(id, names);
    if (cn >= 1 && cn <= 9) chMap.set(id, cn);
  }
  if (!chMap.size) return [];

  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const dayStartMs = startOfDay.getTime();
  const paddedStart = dayStartMs - 3 * 3600000;
  const paddedEnd = dayStartMs + 27 * 3600000;
  const entries = [];
  const seen = {};
  const pRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  while ((m = pRe.exec(xml)) !== null) {
    const attrs = m[1];
    const cm = attrs.match(/channel="([^"]+)"/i);
    const chNum = cm ? chMap.get(cm[1]) : 0;
    if (!chNum) continue;
    const sm = attrs.match(/start="([^"]+)"/i);
    const em = attrs.match(/stop="([^"]+)"/i);
    const startMs = parseXmltvTsWebOs(sm ? sm[1] : '');
    const stopMs = parseXmltvTsWebOs(em ? em[1] : '');
    if (!startMs || !stopMs || stopMs <= dayStartMs || startMs >= paddedEnd || stopMs <= paddedStart) continue;
    const durMin = (stopMs - startMs) / 60000;
    if (durMin < BEIN_MIN_XMLTV_DUR_MIN) continue;
    const body = m[2];
    const tm = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const stm = body.match(/<sub-title\b[^>]*>([\s\S]*?)<\/sub-title>/i);
    const dm = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
    const title = cleanMatchText(tm ? tm[1] : '');
    const sub = cleanMatchText(stm ? stm[1] : '');
    const desc = cleanMatchText(dm ? dm[1] : '');
    if (/إعادة|تسجيل|مسجل|ملخص|مجلة|استوديو|تقرير|replay|rerun|highlight|magazine|review|preview|mini[\s-]*match/i.test(title + ' ' + sub + ' ' + desc)) continue;
    const pair = extractTeamsXmltvWebOs(title, sub, desc);
    if (!pair) continue;
    const h = pair[0];
    const a = pair[1];
    const cand = {
      homeName: h,
      awayName: a,
      channelNumber: chNum,
      startEpochMs: startMs,
      stopEpochMs: stopMs,
      rawTitle: sub ? title + ' - ' + sub : title,
    };
    const k = chNum + ':' + h.toLowerCase() + ':' + a.toLowerCase();
    if (typeof seen[k] === 'number') {
      const prev = entries[seen[k]];
      if (stopMs - startMs > prev.stopEpochMs - prev.startEpochMs) {
        entries[seen[k]] = cand;
      }
      continue;
    }
    seen[k] = entries.length;
    entries.push(cand);
  }
  return entries;
}

function fetchXmltvBeinWebOs(nowMs) {
  let chain = Promise.resolve([]);
  BEIN_EPG_URLS.forEach(function (epgUrl) {
    chain = chain.then(function (acc) {
      if (acc.length > 0) return acc;
      return fetchBeinRawBuf(epgUrl, 14000).then(function (buf) {
        if (!buf || !buf.length) return [];
        try {
          let xml = '';
          if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
            xml = zlib.gunzipSync(buf).toString('utf8');
          } else {
            xml = buf.toString('utf8');
          }
          if (!xml || xml.indexOf('<tv') < 0) return [];
          return parseXmltvBeinWebOs(xml, nowMs);
        } catch (_e) {
          return [];
        }
      });
    });
  });
  return chain;
}

function fetchBeinScheduleWebOs(nowMs) {
  return fetchXmltvBeinWebOs(nowMs).then(function (xmlEntries) {
    if (xmlEntries && xmlEntries.length > 0) return { entries: xmlEntries, source: 'xmltv' };
    return fetchBeinRawBuf(BEIN_YK_URL, 12000).then(function (buf) {
      if (buf) {
        const entries = parseYallakoraWebOs(buf.toString('utf8'), nowMs);
        if (entries.length > 0) return { entries: entries, source: 'yallakora' };
      }
      return { entries: [], source: 'none' };
    });
  });
}

function getBeinScheduleWebOs(forceRefresh) {
  const st = beinCache;
  const nowMs = Date.now();
  const expired =
    !st.entries.length ||
    !st.fetchedAt ||
    (st.source !== 'xmltv' && (nowMs - st.fetchedAt >= BEIN_FALLBACK_RETRY_MS)) ||
    (st.expiresAt > 0 && nowMs >= st.expiresAt) ||
    (nowMs - st.fetchedAt >= BEIN_CACHE_TTL_MS);
  if (!forceRefresh && !expired) {
    return Promise.resolve({ entries: st.entries, source: st.source, fetchedAt: st.fetchedAt, expiresAt: st.expiresAt });
  }
  if (!st.inflight) {
    st.inflight = fetchBeinScheduleWebOs(nowMs).then(function (res) {
      if (res && res.entries && res.entries.length > 0) {
        st.entries = res.entries;
        st.source = res.source || 'xmltv';
        st.fetchedAt = Date.now();
        const exp = new Date(st.fetchedAt);
        exp.setHours(2, 0, 0, 0);
        if (exp.getTime() <= st.fetchedAt) exp.setDate(exp.getDate() + 1);
        st.expiresAt = exp.getTime();
      }
      st.inflight = null;
      return st.entries;
    }, function () {
      st.inflight = null;
      return st.entries;
    });
  }
  return st.inflight.then(function (entries) {
    return { entries: entries, source: st.source, fetchedAt: st.fetchedAt, expiresAt: st.expiresAt };
  });
}

function annotateBeinMatchesWebOs(matches) {
  if (!matches || !matches.length) return Promise.resolve(matches || []);
  return getBeinScheduleWebOs(false).then(function (data) {
    const entries = data.entries || [];
    if (!entries.length) return matches;
    return matches.map(function (m) {
      let bestCh = 0;
      let bestScore = -1;
      for (let i = 0; i < entries.length; i++) {
        const sc = beinScoreMatch(m, entries[i]);
        if (sc > bestScore && sc >= 200) { bestScore = sc; bestCh = entries[i].channelNumber; }
      }
      if (!bestCh) return m;
      return Object.assign({}, m, { beinChannelNumber: bestCh, channelLabel: 'beIN SPORTS ' + bestCh });
    });
  });
}

// Periodically expire idle sessions
setInterval(function () {
  const now = Date.now();
  sessions.forEach(function (s, id) {
    if (now - (s.lastActivityAt || 0) > SESSION_TTL_MS) {
      if (s.watchdogTimer) clearInterval(s.watchdogTimer);
      sessions.delete(id);
    }
  });
  matchSessions.forEach(function (ms, id) {
    if (now - ms.lastUsedAt > SESSION_TTL_MS) {
      matchSessions.delete(id);
    }
  });
  vodSessions.forEach(function (vs, id) {
    if (Date.now() - vs.lastActivityAt > VOD_SESSION_TTL_MS) {
      if (vs.openReq) {
        try { vs.openReq.destroy(); } catch (_e) {}
      }
      vodSessions.delete(id);
    }
  });
}, 5 * 60 * 1000);

// Register as LG webOS Luna Service when webos-service module is present
try {
  const Service = require('webos-service');
  const service = new Service('com.zentv.webos.service');
  const activeSubscriptions = new Map();

  // Keep proxy service alive across playback sessions (prevent webos-service 5s idle exit)
  try {
    if (service.activityManager) {
      service.activityManager.idleTimeout = 86400;
      if (typeof service.activityManager.create === 'function') {
        // webos-service ActivityManager.create expects (name: string, callback: function)
        service.activityManager.create('com.zentv.webos.service.keepAlive', function () {});
      }
    }
  } catch (_actErr) {
    // Safe fallback: active subscription on 'start' also keeps service alive
  }

  function handleStartRequest(message) {
    if (message && message.isSubscription) {
      const subKey = message.uniqueToken || crypto.randomBytes(8).toString('hex');
      activeSubscriptions.set(subKey, message);
      if (typeof message.on === 'function') {
        message.on('cancel', function () {
          activeSubscriptions.delete(subKey);
        });
      }
    }

    startProxyServer(function () {
      if (message && typeof message.respond === 'function') {
        message.respond({
          returnValue: true,
          subscribed: Boolean(message.isSubscription),
          ok: true,
          port: PROXY_PORT,
          activeSubscriptions: activeSubscriptions.size,
        });
      }
    });
  }

  function handleStartCancel(message) {
    if (message && message.uniqueToken) {
      activeSubscriptions.delete(message.uniqueToken);
    }
  }

  const startMethod = service.register('start', handleStartRequest, handleStartCancel);
  if (startMethod && typeof startMethod.on === 'function') {
    startMethod.on('cancel', handleStartCancel);
  }

  service.register('health', function (message) {
    startProxyServer(function () {
      if (message && typeof message.respond === 'function') {
        message.respond({
          returnValue: true,
          ok: true,
          port: PROXY_PORT,
          listening: httpServerListening,
          activeSessions: sessions.size + matchSessions.size,
          activeVodSessions: vodSessions.size,
          activeSubscriptions: activeSubscriptions.size,
        });
      }
    });
  });
} catch (_err) {
  // Standalone Node execution fallback (for local testing)
  startProxyServer();
}
