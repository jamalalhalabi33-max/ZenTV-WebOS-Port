/**
 * Safe Fullscreen API helpers compatible with LG webOS 5.x / Chromium 68 (OLED55CX6LA)
 * as well as modern browsers.
 *
 * Chromium 68 returns `undefined` from `requestFullscreen()` / `exitFullscreen()`
 * (Promise return values were added in Chromium 71), and may require webkit-prefixed
 * methods depending on the webOS runtime context. Calling `.then()` directly on
 * the return value throws `TypeError: Cannot read property 'then' of undefined`.
 */

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitCancelFullScreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  webkitRequestFullScreen?: () => Promise<void> | void;
};

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return Boolean(
    value &&
      (typeof value === 'object' || typeof value === 'function') &&
      typeof (value as Promise<unknown>).then === 'function'
  );
}

export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDocument;
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

export async function requestFullscreenSafe(el: HTMLElement | null): Promise<boolean> {
  if (!el || typeof document === 'undefined') return false;
  if (getFullscreenElement()) return false;

  const fsEl = el as FullscreenElement;
  const req =
    typeof fsEl.requestFullscreen === 'function'
      ? fsEl.requestFullscreen.bind(fsEl)
      : typeof fsEl.webkitRequestFullscreen === 'function'
        ? fsEl.webkitRequestFullscreen.bind(fsEl)
        : typeof fsEl.webkitRequestFullScreen === 'function'
          ? fsEl.webkitRequestFullScreen.bind(fsEl)
          : null;

  if (!req) return false;

  try {
    const result = req();
    if (isPromiseLike(result)) {
      await result;
      return true;
    }
    // Chromium 68 returns undefined synchronously; check whether fullscreen activated
    return Boolean(getFullscreenElement());
  } catch {
    return false;
  }
}

export async function exitFullscreenSafe(): Promise<void> {
  if (typeof document === 'undefined') return;
  if (!getFullscreenElement()) return;

  const doc = document as FullscreenDocument;
  const exit =
    typeof doc.exitFullscreen === 'function'
      ? doc.exitFullscreen.bind(doc)
      : typeof doc.webkitExitFullscreen === 'function'
        ? doc.webkitExitFullscreen.bind(doc)
        : typeof doc.webkitCancelFullScreen === 'function'
          ? doc.webkitCancelFullScreen.bind(doc)
          : null;

  if (!exit) return;

  try {
    const result = exit();
    if (isPromiseLike(result)) {
      await result;
    }
  } catch {
    // Ignore rejection when document is no longer fullscreen
  }
}
