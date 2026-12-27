/**
 * Pure zero-clutter match embed & live player rules ported 1:1 from Android ZenTV:
 * - `MatchWebEmbedViewManager.kt` (ad/promo host blocklist, static asset filter,
 *   registrable-domain navigation guard, reveal failsafe, and ES5 Zero-UI enhancer JS)
 * - `MatchPlayerUiController.kt` (minimal top-left Back + server pills HUD,
 *   HUD auto-hide timeouts, and forbidden live-match media keys)
 *
 * Strictly presentation & ad/popup blocking only: never inspects, modifies, or
 * bypasses third-party player scripts, tokens, or access controls.
 */

export const REVEAL_FAILSAFE_MS = 1000;
export const LIVE_MATCH_HUD_TIMEOUT_MS = 4500;
export const EMBED_HUD_TIMEOUT_MS = 3500;

export const EMBED_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-presentation';

export const BLOCKED_AD_AND_PROMO_HOSTS: ReadonlySet<string> = new Set([
  't.me',
  'telegram.me',
  'telegram.org',
  'api.telegram.org',
  'wa.me',
  'whatsapp.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'mc.yandex.ru',
  'metrika.yandex.ru',
  'yandex.ru',
  'histats.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'adsterra.com',
  'exoclick.com',
  'facebook.net',
  'connect.facebook.net',
  'hotjar.com',
  'clarity.ms',
  'onesignal.com',
  'taboola.com',
  'outbrain.com',
  'mgid.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'use.fontawesome.com',
  'kit.fontawesome.com',
]);

export function getEmbedIframeSandbox(): string {
  return EMBED_IFRAME_SANDBOX;
}

export function isBlockedAdOrPromoHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  if (!h) return false;
  for (const blocked of BLOCKED_AD_AND_PROMO_HOSTS) {
    if (h === blocked || h.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

export function isNonEssentialStaticAsset(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  let pathname = '';
  try {
    pathname = new URL(rawUrl, 'https://example.invalid').pathname.toLowerCase();
  } catch {
    pathname = rawUrl.split('?')[0].split('#')[0].toLowerCase();
  }
  return (
    pathname === '/favicon.ico' ||
    pathname.endsWith('.woff2') ||
    pathname.endsWith('.woff') ||
    pathname.endsWith('.ttf') ||
    pathname.endsWith('.otf')
  );
}

export function extractRegistrableDomain(host: string | null | undefined): string | null {
  if (!host) return null;
  const parts = host
    .trim()
    .toLowerCase()
    .split('.')
    .filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  if (parts.length <= 2) return parts.join('.');
  return `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
}

/**
 * Mirrors `MatchWebEmbedViewManager.kt` `shouldOverrideUrlLoading`:
 * - Blocks non-http(s) schemes and known ad/promo hosts.
 * - Blocks user-gesture main-frame jumps outside the embed's registrable domain
 *   unless the URL clearly looks like a player/embed endpoint.
 */
export function isAllowedEmbedNavigation(
  targetUrl: string | null | undefined,
  allowedRegistrableDomain: string | null | undefined,
  hasGesture: boolean,
  isForMainFrame = true,
  isRedirect = false
): boolean {
  if (!targetUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const destHost = parsed.hostname.toLowerCase();
  if (isBlockedAdOrPromoHost(destHost)) {
    return false;
  }
  if (!isForMainFrame || isRedirect) {
    return true;
  }
  const baseDomain = allowedRegistrableDomain ? allowedRegistrableDomain.trim().toLowerCase() : '';
  const sameFamily =
    baseDomain.length > 0 && (destHost === baseDomain || destHost.endsWith(`.${baseDomain}`));
  const lower = targetUrl.toLowerCase();
  const looksLikePlayer = lower.includes('player') || lower.includes('embed');
  if (hasGesture && !sameFamily && !looksLikePlayer) {
    return false;
  }
  return true;
}

/**
 * Mirrors `MatchPlayerUiController.kt` live-match key blocking:
 * pause, play/pause, space, rewind, fast-forward, next, and previous are strictly
 * forbidden during live match playback.
 */
export function isForbiddenLiveMatchMediaKey(key: string | undefined, keyCode: number | undefined): boolean {
  const k = key || '';
  const code = keyCode || 0;
  return (
    k === ' ' ||
    k === 'Spacebar' ||
    k === 'MediaPause' ||
    k === 'MediaPlayPause' ||
    k === 'MediaRewind' ||
    k === 'MediaFastForward' ||
    k === 'MediaTrackNext' ||
    k === 'MediaTrackPrevious' ||
    code === 32 || // Space
    code === 19 || // Pause
    code === 179 || // MediaPlayPause
    code === 412 || // webOS Rewind
    code === 417 || // webOS Fast-Forward
    code === 176 || // Next
    code === 177 // Previous
  );
}

/**
 * Strips external `<script>`, `<link>`, `<img>`, and `<iframe>` tags pointing strictly
 * to blocked ad/promo/analytics hosts or non-essential static assets (fonts/favicon).
 * Never alters inline player scripts or non-ad third-party player resources.
 */
export function stripBlockedAdAndPromoTags(html: string): string {
  if (!html) return '';
  const shouldDropUrl = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    let abs: URL;
    try {
      abs = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed, 'https://example.invalid');
    } catch {
      return false;
    }
    const isExternal = /^https?:\/\//i.test(trimmed) || trimmed.startsWith('//');
    if (isExternal && isBlockedAdOrPromoHost(abs.hostname)) {
      return true;
    }
    return isNonEssentialStaticAsset(abs.href);
  };

  return html
    .replace(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>[\s\S]*?<\/script>/gi, (m, src: string) =>
      shouldDropUrl(src) ? '' : m
    )
    .replace(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/gi, (m, href: string) =>
      shouldDropUrl(href) ? '' : m
    )
    .replace(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*\/?>/gi, (m, src: string) =>
      shouldDropUrl(src) ? '' : m
    )
    .replace(/<iframe\b[^>]*\bsrc=["']([^"']+)["'][^>]*>[\s\S]*?<\/iframe>/gi, (m, src: string) =>
      shouldDropUrl(src) ? '' : m
    );
}

/**
 * Pure ES5 (Chromium 68 / webOS 5.x safe) port of Android's `EMBED_UI_ENHANCER_JS`
 * for same-origin or native WebView injection hosts.
 * - Eliminates visible player controls, spinners, progress bars, posters, and
 *   Telegram/betting promo popups.
 * - Expands `<video>` (or fallback non-ad player iframe) edge-to-edge on pure black.
 * - Disables costly CSS animations, transitions, shadows, and backdrop blurs.
 * - Triggers autoplay with muted fallback (auto-unmutes on `playing`) and tears down
 *   MutationObserver/timers once playback stabilizes.
 */
export function buildEmbedUiEnhancerJs(): string {
  return `(function() {
  try {
    if (window.__zenUiEnhanced) {
      if (typeof window.__zenSweepTick === 'function') window.__zenSweepTick();
      return;
    }
    window.__zenUiEnhanced = true;
    window.__zenHasPlayedOnce = false;
    window.__zenLastPlayClickMs = 0;

    function ensureStyle() {
      if (document.getElementById('zen-embed-ui-style')) return;
      var st = document.createElement('style');
      st.id = 'zen-embed-ui-style';
      st.textContent = [
        'html, body { margin:0!important; padding:0!important; overflow:hidden!important; background:#000!important; width:100vw!important; height:100vh!important; -webkit-tap-highlight-color:transparent!important; -webkit-user-select:none!important; user-select:none!important; }',
        '*, *::before, *::after { animation:none!important; transition:none!important; box-shadow:none!important; backdrop-filter:none!important; -webkit-backdrop-filter:none!important; text-shadow:none!important; outline:none!important; scroll-behavior:auto!important; }',
        '.zen-fs-player { position:fixed!important; top:0!important; left:0!important; right:0!important; bottom:0!important; width:100vw!important; height:100vh!important; max-width:100vw!important; max-height:100vh!important; min-width:100vw!important; min-height:100vh!important; margin:0!important; padding:0!important; border:0!important; border-radius:0!important; z-index:2147483000!important; background:#000!important; pointer-events:none!important; visibility:visible!important; opacity:1!important; }',
        '.zen-fs-player video { position:fixed!important; top:0!important; left:0!important; width:100vw!important; height:100vh!important; max-width:100vw!important; max-height:100vh!important; object-fit:contain!important; pointer-events:none!important; background:#000!important; visibility:visible!important; opacity:1!important; }',
        '.zen-hidden-ui, .plyr__controls, .plyr__control, .plyr__control--overlaid, .plyr__poster, .plyr__progress, .plyr__tooltip, .vjs-control-bar, .vjs-big-play-button, .vjs-loading-spinner, .vjs-poster, .vjs-modal-dialog, .dplayer-controller, .dplayer-controller-mask, .dplayer-notice, .dplayer-bezel, .dplayer-loading-icon, .clappr-spinner, .media-control, [role="progressbar"], button, [role="button"], a[href*="t.me/"], a[href*="telegram.me"], a[href*="telegram.org"], [class*="telegram" i], [id*="telegram" i], [class*="betting" i], [id*="betting" i] { display:none!important; visibility:hidden!important; opacity:0!important; pointer-events:none!important; width:0!important; height:0!important; }'
      ].join('\\n');
      (document.head || document.documentElement).appendChild(st);
    }

    var PROMO_TEXT_RE = /top betting channel|football betting predictions|subscribers earning|free predictions|95% success rate/i;
    var PROMO_ATTR_RE = /telegram|tg[-_]?promo|tg[-_]?modal|betting[-_]?ad|promo[-_]?popup/i;

    function getActiveVideo() {
      return document.querySelector('video');
    }

    function hideNonVideoSiblings(video) {
      if (!video) return;
      var cur = video;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        var parent = cur.parentElement;
        if (!parent) break;
        var children = parent.children;
        for (var i = 0; i < children.length; i++) {
          var sib = children[i];
          if (sib === cur || sib.tagName === 'SCRIPT' || sib.tagName === 'STYLE') continue;
          if (!sib.classList.contains('zen-hidden-ui')) {
            sib.classList.add('zen-hidden-ui');
          }
        }
        cur = parent;
      }
    }

    function sweepPromoNode(el) {
      if (!el || el.nodeType !== 1) return;
      var tag = el.tagName;
      if (tag === 'HTML' || tag === 'BODY' || tag === 'HEAD' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'VIDEO') return;
      if (el.querySelector && el.querySelector('video')) return;
      var href = (el.getAttribute && el.getAttribute('href')) || '';
      var idCls = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
      var txt = el.textContent || '';
      var isPromo =
        (href && /t\\.me\\/|telegram\\.me|telegram\\.org|tg:\\/\\//i.test(href)) ||
        (el.querySelector && !!el.querySelector('a[href*="t.me/"], a[href*="telegram.me/"], a[href*="telegram.org"]')) ||
        (idCls && PROMO_ATTR_RE.test(idCls)) ||
        (txt.length >= 16 && txt.length <= 900 && PROMO_TEXT_RE.test(txt));
      if (isPromo) {
        el.classList.add('zen-hidden-ui');
        try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) {}
      }
    }

    function applyFullscreenContainer() {
      var v = getActiveVideo();
      if (v) {
        var target = v.parentElement || v;
        if (!target.classList.contains('zen-fs-player')) {
          target.classList.add('zen-fs-player');
        }
        hideNonVideoSiblings(v);
        return;
      }
      var iframes = document.querySelectorAll('iframe');
      for (var i = 0; i < iframes.length; i++) {
        var f = iframes[i];
        var src = (f.getAttribute('src') || '').toLowerCase();
        if (src && !/doubleclick|googlesyndication|adservice|telegram/.test(src)) {
          f.classList.add('zen-fs-player');
          break;
        }
      }
    }

    var obs = null;
    var timer = 0;
    var teardownScheduled = false;

    function teardownWatchers() {
      if (timer) {
        clearInterval(timer);
        timer = 0;
      }
      if (obs) {
        try { obs.disconnect(); } catch (e) {}
        obs = null;
      }
    }

    function scheduleTeardownAfterPlay() {
      if (teardownScheduled) return;
      teardownScheduled = true;
      setTimeout(function() {
        applyFullscreenContainer();
        teardownWatchers();
      }, 2200);
    }

    function hookVideo(v) {
      if (!v || v.__zenHookedVideo) return;
      v.__zenHookedVideo = true;
      v.controls = false;
      v.removeAttribute('controls');
      v.removeAttribute('poster');
      v.playsInline = true;
      v.autoplay = true;
      v.addEventListener('playing', function() {
        window.__zenHasPlayedOnce = true;
        applyFullscreenContainer();
        if (window.__zenMutedFallback && v.muted) {
          window.__zenMutedFallback = false;
          try { v.muted = false; } catch (e) {}
        }
        scheduleTeardownAfterPlay();
      });
    }

    function tryAutoPlay() {
      var v = getActiveVideo();
      if (!v) return;
      hookVideo(v);
      if (!v.paused && v.readyState >= 2) {
        if (window.__zenHasPlayedOnce) scheduleTeardownAfterPlay();
        return;
      }
      var now = Date.now();
      if (now - window.__zenLastPlayClickMs > 900) {
        var playBtns = document.querySelectorAll('button.plyr__control--overlaid, .vjs-big-play-button, [data-plyr="play"], [class*="play-btn" i], [class*="playBtn" i], [class*="play-overlay" i]');
        for (var i = 0; i < playBtns.length; i++) {
          var b = playBtns[i];
          if (b && b !== v) {
            window.__zenLastPlayClickMs = now;
            try { b.click(); } catch (e) {}
            break;
          }
        }
      }
      try {
        var p = v.play();
        if (p && typeof p.catch === 'function') {
          p.catch(function() {
            if (!v.muted) {
              window.__zenMutedFallback = true;
              v.muted = true;
              try { v.play().catch(function() {}); } catch (e) {}
            }
          });
        }
      } catch (e) {}
    }

    window.__zenSweepTick = function() {
      ensureStyle();
      applyFullscreenContainer();
      tryAutoPlay();
    };

    ensureStyle();
    applyFullscreenContainer();
    tryAutoPlay();

    obs = new MutationObserver(function(mutations) {
      var needSync = false;
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node && node.nodeType === 1) {
            sweepPromoNode(node);
            needSync = true;
          }
        }
      }
      if (needSync) {
        applyFullscreenContainer();
        if (!window.__zenHasPlayedOnce) tryAutoPlay();
      }
    });
    obs.observe(document.documentElement || document.body, { childList: true, subtree: true });

    var tries = 0;
    timer = setInterval(function() {
      tries++;
      applyFullscreenContainer();
      tryAutoPlay();
      var v = getActiveVideo();
      if (tries >= 50 || (v && !v.paused && v.readyState >= 2)) {
        clearInterval(timer);
        timer = 0;
        if (v && !v.paused && v.readyState >= 2) {
          scheduleTeardownAfterPlay();
        }
      }
    }, 150);

    setTimeout(teardownWatchers, 15000);
  } catch (e) {}
})();`;
}
