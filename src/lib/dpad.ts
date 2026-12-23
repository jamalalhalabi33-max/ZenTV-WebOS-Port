export type DpadDirection = 'up' | 'down' | 'left' | 'right';

export const WEBOS_KEYCODES = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  BACK: 461,
  ESCAPE: 27,
  BACKSPACE: 8,
  CH_UP: 427,
  CH_DOWN: 428,
  PLAY: 415,
  PAUSE: 19,
  STOP: 413,
  REWIND: 412,
  FAST_FORWARD: 417,
};

let currentFocusedEl: HTMLElement | null = null;
let pendingObserver: MutationObserver | null = null;
let pendingTimer: number | null = null;
let pendingRaf: number | null = null;

// Per-scope focus key memory so returning via Back ALWAYS lands on the exact card you entered from
const focusMemory = new Map<string, string>();

export function rememberFocus(scopeKey: string, focusKey: string | null | undefined): void {
  if (!scopeKey || !focusKey) return;
  focusMemory.set(scopeKey, focusKey);
}

export function recallFocus(scopeKey: string): string | null {
  return focusMemory.get(scopeKey) || null;
}

export function getCurrentFocusKey(): string | null {
  if (!currentFocusedEl) return null;
  return currentFocusedEl.getAttribute('data-focus-key');
}

export function getCurrentFocusedEl(): HTMLElement | null {
  return currentFocusedEl && currentFocusedEl.isConnected ? currentFocusedEl : null;
}

function isVisibleWithRect(el: HTMLElement): DOMRect | null {
  if (!el.isConnected) return null;
  if (el.getAttribute('aria-hidden') === 'true') return null;
  if ((el as HTMLButtonElement).disabled) return null;
  // Cheap box check first avoids forcing getComputedStyle on hidden nodes
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return null;
  }
  return rect;
}

function isVisible(el: HTMLElement): boolean {
  return isVisibleWithRect(el) !== null;
}

function isSidebarInput(el: HTMLElement): boolean {
  return el.getAttribute('data-sidebar-search') === 'true';
}

function getActiveScopeRoot(): ParentNode {
  const modals = document.querySelectorAll<HTMLElement>('[data-focus-scope="modal"]');
  for (let i = modals.length - 1; i >= 0; i--) {
    if (isVisible(modals[i])) return modals[i];
  }
  return document;
}

export function getFocusableElements(scope?: ParentNode): HTMLElement[] {
  const root = scope || getActiveScopeRoot();
  const list = root.querySelectorAll<HTMLElement>('[data-focusable="true"]');
  const out: HTMLElement[] = [];
  for (let i = 0; i < list.length; i++) {
    if (isVisible(list[i])) out.push(list[i]);
  }
  return out;
}

export function cancelPendingFocus(): void {
  if (pendingObserver) {
    pendingObserver.disconnect();
    pendingObserver = null;
  }
  if (pendingTimer !== null) {
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (pendingRaf !== null) {
    window.cancelAnimationFrame(pendingRaf);
    pendingRaf = null;
  }
}

function scrollIntoSafeView(el: HTMLElement): void {
  // Find nearest vertical scroll container (.zen-scroll or overflow-y: auto/scroll)
  let container: HTMLElement | null = el.parentElement;
  while (container && container !== document.body && container !== document.documentElement) {
    const cs = window.getComputedStyle(container);
    const oy = cs.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && container.scrollHeight > container.clientHeight + 2) {
      break;
    }
    container = container.parentElement;
  }

  if (!container || container === document.body || container === document.documentElement) {
    try {
      el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    } catch {
      el.scrollIntoView(false);
    }
    return;
  }

  const cRect = container.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  const padY = 24;
  if (eRect.top < cRect.top + padY) {
    container.scrollTop = Math.max(0, container.scrollTop - (cRect.top + padY - eRect.top));
  } else if (eRect.bottom > cRect.bottom - padY) {
    container.scrollTop = Math.min(
      container.scrollHeight - container.clientHeight,
      container.scrollTop + (eRect.bottom - (cRect.bottom - padY))
    );
  }
}

export function setSpatialFocus(el: HTMLElement | null, scroll = true): void {
  if (currentFocusedEl && currentFocusedEl !== el) {
    currentFocusedEl.removeAttribute('data-focused');
  }
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== el &&
    (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')
  ) {
    try {
      active.blur();
    } catch {
      // Ignore blur errors on older WebKit/Chromium
    }
  }
  currentFocusedEl = el;
  if (!el) return;

  el.setAttribute('data-focused', 'true');
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT') {
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }
  if (scroll) {
    scrollIntoSafeView(el);
  }
}

function findBestDefaultTarget(scope: ParentNode, preferredSelector?: string): HTMLElement | null {
  if (preferredSelector) {
    const preferred = scope.querySelector<HTMLElement>(preferredSelector);
    if (preferred && isVisible(preferred)) {
      return preferred;
    }
  }

  // Always check explicit default inside active scope first
  const explicitDefault = scope.querySelector<HTMLElement>('[data-focus-default="true"]');
  if (explicitDefault && isVisible(explicitDefault)) return explicitDefault;

  const isModal = scope !== document;
  if (isModal) {
    const modalItems = getFocusableElements(scope);
    return modalItems[0] || null;
  }

  // NEVER auto-focus the sidebar Search input! Always prefer main content area first.
  const main = document.querySelector('main');
  if (main) {
    const mainDefault = main.querySelector<HTMLElement>('[data-focus-default="true"]');
    if (mainDefault && isVisible(mainDefault)) return mainDefault;
    const mainItems = getFocusableElements(main).filter((el) => !isSidebarInput(el));
    if (mainItems.length > 0) return mainItems[0];
  }

  // Only fall back to non-input sidebar navigation buttons
  const navItems = getFocusableElements(document).filter(
    (el) => !isSidebarInput(el) && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA'
  );
  return navItems[0] || null;
}

export function focusFirstInScope(preferredSelector?: string): boolean {
  const scope = getActiveScopeRoot();
  const target = findBestDefaultTarget(scope, preferredSelector);
  if (target) {
    cancelPendingFocus();
    setSpatialFocus(target);
    return true;
  }
  return false;
}

/**
 * Waits patiently for an async view/list to render the target element (e.g., after entering
 * a portal, category, or pressing Back), preventing focus from EVER jumping to the sidebar
 * Search bar while data is loading!
 */
export function waitAndFocus(options: {
  focusKey?: string | null;
  selector?: string;
  timeoutMs?: number;
  allowFallback?: boolean;
}): void {
  cancelPendingFocus();
  const timeoutMs = options.timeoutMs ?? 2400;
  const allowFallback = options.allowFallback ?? true;

  const tryResolve = (): boolean => {
    const scope = getActiveScopeRoot();
    if (options.focusKey) {
      const safeKey = options.focusKey.replace(/"/g, '\\"');
      const exact = scope.querySelector<HTMLElement>(`[data-focus-key="${safeKey}"]`);
      if (exact && isVisible(exact)) {
        setSpatialFocus(exact);
        return true;
      }
    }
    if (options.selector) {
      const sel = scope.querySelector<HTMLElement>(options.selector);
      if (sel && isVisible(sel)) {
        setSpatialFocus(sel);
        return true;
      }
    }
    return false;
  };

  if (tryResolve()) return;

  pendingObserver = new MutationObserver(() => {
    if (pendingRaf !== null) return;
    pendingRaf = window.requestAnimationFrame(() => {
      pendingRaf = null;
      if (tryResolve()) {
        cancelPendingFocus();
      }
    });
  });

  pendingObserver.observe(document.body, {
    childList: true,
    subtree: true,
  });

  pendingTimer = window.setTimeout(() => {
    const resolved = tryResolve();
    cancelPendingFocus();
    if (!resolved && allowFallback) {
      // Fall back cleanly inside main — NEVER jump to the sidebar search input!
      const scope = getActiveScopeRoot();
      const target = findBestDefaultTarget(scope);
      if (target) setSpatialFocus(target);
    }
  }, timeoutMs);
}

function centerOf(rect: DOMRect) {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export function moveSpatialFocus(direction: DpadDirection): boolean {
  cancelPendingFocus();
  const scope = getActiveScopeRoot();
  const rawNodes = scope.querySelectorAll<HTMLElement>('[data-focusable="true"]');
  if (rawNodes.length === 0) return false;

  const candidates: Array<{ el: HTMLElement; rect: DOMRect }> = [];
  for (let i = 0; i < rawNodes.length; i++) {
    const el = rawNodes[i];
    const rect = isVisibleWithRect(el);
    if (rect) candidates.push({ el, rect });
  }
  if (candidates.length === 0) return false;

  let activeEntry: { el: HTMLElement; rect: DOMRect } | null = null;
  const docActive = document.activeElement;
  if (docActive instanceof HTMLElement && docActive.getAttribute('data-focusable') === 'true') {
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].el === docActive) {
        activeEntry = candidates[i];
        break;
      }
    }
  }
  if (!activeEntry && currentFocusedEl) {
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].el === currentFocusedEl) {
        activeEntry = candidates[i];
        break;
      }
    }
  }

  if (!activeEntry) {
    const fallback = findBestDefaultTarget(scope) || candidates[0].el;
    setSpatialFocus(fallback);
    return true;
  }

  const active = activeEntry.el;
  const from = activeEntry.rect;
  const fc = centerOf(from);

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i].el;
    if (el === active) continue;
    const to = candidates[i].rect;
    const tc = centerOf(to);

    const dx = tc.x - fc.x;
    const dy = tc.y - fc.y;

    let isValid = false;
    let primary = 0;
    let secondary = 0;
    let hasOverlap = false;

    switch (direction) {
      case 'left':
        isValid = to.right <= from.left + 8 || dx < -6;
        primary = Math.max(0, from.left - to.right);
        secondary = Math.abs(dy);
        hasOverlap = to.bottom > from.top + 4 && to.top < from.bottom - 4;
        break;
      case 'right':
        isValid = to.left >= from.right - 8 || dx > 6;
        primary = Math.max(0, to.left - from.right);
        secondary = Math.abs(dy);
        hasOverlap = to.bottom > from.top + 4 && to.top < from.bottom - 4;
        break;
      case 'up':
        isValid = to.bottom <= from.top + 8 || dy < -6;
        primary = Math.max(0, from.top - to.bottom);
        secondary = Math.abs(dx);
        hasOverlap = to.right > from.left + 4 && to.left < from.right - 4;
        break;
      case 'down':
        isValid = to.top >= from.bottom - 8 || dy > 6;
        primary = Math.max(0, to.top - from.bottom);
        secondary = Math.abs(dx);
        hasOverlap = to.right > from.left + 4 && to.left < from.right - 4;
        break;
    }

    if (!isValid) continue;

    const distance =
      direction === 'left' || direction === 'right'
        ? primary * 1.1 + secondary * (hasOverlap ? 0.35 : 2.6) + Math.abs(dx) * 0.12
        : primary * 1.1 + secondary * (hasOverlap ? 0.35 : 2.6) + Math.abs(dy) * 0.12;

    if (distance < bestScore) {
      bestScore = distance;
      best = el;
    }
  }

  if (best) {
    setSpatialFocus(best);
    return true;
  }
  return false;
}

export function getDirectionFromEvent(e: KeyboardEvent): DpadDirection | null {
  switch (e.key) {
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
  }
  switch (e.keyCode) {
    case WEBOS_KEYCODES.LEFT:
      return 'left';
    case WEBOS_KEYCODES.RIGHT:
      return 'right';
    case WEBOS_KEYCODES.UP:
      return 'up';
    case WEBOS_KEYCODES.DOWN:
      return 'down';
  }
  return null;
}

export function isBackEvent(e: KeyboardEvent): boolean {
  return (
    e.key === 'Escape' ||
    e.key === 'BrowserBack' ||
    e.key === 'GoBack' ||
    e.keyCode === WEBOS_KEYCODES.BACK ||
    e.keyCode === WEBOS_KEYCODES.ESCAPE
  );
}

export function isOkEvent(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'OK' ||
    e.key === 'Select' ||
    e.keyCode === WEBOS_KEYCODES.ENTER
  );
}

/**
 * Guarantees LG webOS remote OK activates whatever [data-focusable="true"] element has spatial focus:
 * - For <input>/<textarea>/<select>: moves real DOM focus onto it so the webOS keyboard opens immediately.
 * - For <button>/other controls: syncs focus and triggers .click() cleanly when not already handled.
 * Returns true if the event was handled.
 */
export function handleGlobalOkKey(e: KeyboardEvent): boolean {
  if (!isOkEvent(e) || e.defaultPrevented || e.repeat) return false;
  const el = getCurrentFocusedEl();
  if (!el) return false;

  const tag = el.tagName;
  const isTextControl = tag === 'INPUT' || tag === 'TEXTAREA';
  const isSelect = tag === 'SELECT';

  if (isTextControl || isSelect) {
    const inputType = (el as HTMLInputElement).type;
    if (document.activeElement !== el) {
      e.preventDefault();
      try {
        el.focus();
      } catch {
        // Ignore older WebKit focus errors
      }
      if (inputType === 'checkbox' || inputType === 'radio' || isSelect) {
        try {
          el.click();
        } catch {
          // Ignore click errors
        }
      }
      return true;
    }
    // Pressing OK on sidebar search while already editing dismisses the keyboard cleanly
    if (isSidebarInput(el)) {
      e.preventDefault();
      try {
        el.blur();
      } catch {
        // Ignore blur errors
      }
      el.setAttribute('data-focused', 'true');
      return true;
    }
    return false;
  }

  // Non-input controls (e.g. +, Trash, nav items, settings rows, modal buttons)
  // If already managed by useLongPress, let its own keyDown/keyUp fire when focused
  if (el.getAttribute('data-longpress') === 'true') {
    if (document.activeElement !== el) {
      e.preventDefault();
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
      el.click();
      return true;
    }
    return false;
  }

  // Prevent browser native duplicate click on Enter and trigger exactly one clean click
  e.preventDefault();
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
  el.click();
  return true;
}
