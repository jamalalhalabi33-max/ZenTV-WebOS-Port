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
  TIZEN_BACK: 10009,
  EXIT: 10182,
  CH_UP: 427,
  CH_DOWN: 428,
  PLAY: 415,
  PAUSE: 19,
  STOP: 413,
  REWIND: 412,
  FAST_FORWARD: 417,
};

let currentFocusedEl: HTMLElement | null = null;
let lastFocusedCenter: { x: number; y: number } | null = null;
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

function findScrollContainer(el: HTMLElement): HTMLElement | null {
  let container: HTMLElement | null = el.parentElement;
  while (container && container !== document.body && container !== document.documentElement) {
    if (container.classList.contains('zen-scroll')) {
      return container;
    }
    const cs = window.getComputedStyle(container);
    const oy = cs.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && container.scrollHeight > container.clientHeight + 2) {
      return container;
    }
    container = container.parentElement;
  }
  return null;
}

function isRectInsideViewport(rect: DOMRect, scrollerRect?: DOMRect | null): boolean {
  const minTop = scrollerRect ? Math.max(4, scrollerRect.top + 4) : 4;
  const maxBottom = scrollerRect
    ? Math.min(window.innerHeight - 4, scrollerRect.bottom - 4)
    : window.innerHeight - 4;
  const minLeft = scrollerRect ? Math.max(4, scrollerRect.left + 4) : 4;
  const maxRight = scrollerRect
    ? Math.min(window.innerWidth - 4, scrollerRect.right - 4)
    : window.innerWidth - 4;
  return (
    rect.bottom > minTop &&
    rect.top < maxBottom &&
    rect.right > minLeft &&
    rect.left < maxRight
  );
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
  const container = findScrollContainer(el);

  if (!container) {
    try {
      el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    } catch {
      el.scrollIntoView(false);
    }
    return;
  }

  const cRect = container.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize || '16') || 16;
  const padY = Math.max(36, Math.round(rootPx * 1.45));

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
  if (active instanceof HTMLElement && active !== el) {
    const activeIsText = active.tagName === 'INPUT' || active.tagName === 'TEXTAREA';
    const nextIsUnfocusedInput =
      el !== null && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
    if (activeIsText || nextIsUnfocusedInput) {
      try {
        active.blur();
      } catch {
        // Ignore blur errors on older WebKit/Chromium
      }
    }
  }
  currentFocusedEl = el;
  if (!el) {
    lastFocusedCenter = null;
    return;
  }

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
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    lastFocusedCenter = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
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

  // Only fall back to non-input sidebar navigation buttons (preferring the active tab over Home)
  const activeNav = scope.querySelector<HTMLElement>('[data-nav-active="true"]');
  if (activeNav && isVisible(activeNav)) return activeNav;
  const navItems = getFocusableElements(document).filter(
    (el) => !isSidebarInput(el) && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA'
  );
  return navItems[0] || null;
}

/**
 * When a user scrolls a virtualized grid with the Magic Remote wheel and then resumes
 * D-pad navigation, pick the best visible item inside the active viewport so focus
 * NEVER yanks back to the top header or sidebar!
 */
function findVisibleRecoveryTarget(
  candidates: Array<{ el: HTMLElement; rect: DOMRect }>,
  direction: DpadDirection,
  scope: ParentNode
): HTMLElement | null {
  const scrollerRects = new Map<HTMLElement, DOMRect>();
  const visibleScrollItems: Array<{ el: HTMLElement; rect: DOMRect }> = [];
  const visibleMainItems: Array<{ el: HTMLElement; rect: DOMRect }> = [];

  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    if (isSidebarInput(entry.el) || entry.el.tagName === 'INPUT' || entry.el.tagName === 'TEXTAREA') {
      continue;
    }
    const scroller = findScrollContainer(entry.el);
    let sRect: DOMRect | null = null;
    if (scroller) {
      sRect = scrollerRects.get(scroller) || null;
      if (!sRect) {
        sRect = scroller.getBoundingClientRect();
        scrollerRects.set(scroller, sRect);
      }
    }
    if (!isRectInsideViewport(entry.rect, sRect)) continue;

    if (entry.el.getAttribute('data-virtual-item') === 'true' || scroller) {
      visibleScrollItems.push(entry);
    }
    if (scope !== document || entry.el.closest('main')) {
      visibleMainItems.push(entry);
    }
  }

  const pool = visibleScrollItems.length > 0 ? visibleScrollItems : visibleMainItems;
  if (pool.length === 0) return null;

  const anchorX = lastFocusedCenter ? lastFocusedCenter.x : window.innerWidth * 0.4;
  const anchorY = lastFocusedCenter
    ? lastFocusedCenter.y
    : direction === 'up'
      ? window.innerHeight * 0.7
      : window.innerHeight * 0.35;

  let best: HTMLElement | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < pool.length; i++) {
    const { el, rect } = pool[i];
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.abs(cx - anchorX) + Math.abs(cy - anchorY) * 1.15;
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }

  return best;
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

  // Defer resolution by 1 frame so queued React setState() transitions commit before we query the DOM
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

  pendingRaf = window.requestAnimationFrame(() => {
    pendingRaf = null;
    if (tryResolve()) {
      cancelPendingFocus();
    }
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
  if (currentFocusedEl) {
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].el === currentFocusedEl) {
        activeEntry = candidates[i];
        break;
      }
    }
  }
  const docActive = document.activeElement;
  if (
    !activeEntry &&
    docActive instanceof HTMLElement &&
    docActive.getAttribute('data-focusable') === 'true'
  ) {
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].el === docActive) {
        activeEntry = candidates[i];
        break;
      }
    }
  }

  if (!activeEntry) {
    const recovered =
      findVisibleRecoveryTarget(candidates, direction, scope) ||
      findBestDefaultTarget(scope) ||
      candidates[0].el;
    setSpatialFocus(recovered);
    return true;
  }

  const active = activeEntry.el;
  const from = activeEntry.rect;
  const fc = centerOf(from);
  const activeScroller = findScrollContainer(active);
  const scrollerRectCache = new Map<HTMLElement, DOMRect>();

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

    let distance =
      direction === 'left' || direction === 'right'
        ? primary * (hasOverlap ? 3.2 : 1.1) + secondary * (hasOverlap ? 0.25 : 2.6) + Math.abs(dx) * 0.12
        : primary * (hasOverlap ? 3.2 : 1.1) + secondary * (hasOverlap ? 0.25 : 2.6) + Math.abs(dy) * 0.12;

    // When crossing from Sidebar or Header into a scrolled list/grid, strongly prefer items visible inside the viewport
    const elScroller = findScrollContainer(el);
    if (elScroller && elScroller !== activeScroller) {
      let sRect = scrollerRectCache.get(elScroller);
      if (!sRect) {
        sRect = elScroller.getBoundingClientRect();
        scrollerRectCache.set(elScroller, sRect);
      }
      if (!isRectInsideViewport(to, sRect)) {
        distance += 20000;
      }
    }

    if (distance < bestScore) {
      bestScore = distance;
      best = el;
    }
  }

  if (best) {
    if (
      direction === 'left' &&
      !active.closest('aside') &&
      best.closest('aside')
    ) {
      const activeNav = document.querySelector<HTMLElement>(
        'aside [data-focusable="true"][data-nav-active="true"]'
      );
      if (activeNav) {
        setSpatialFocus(activeNav);
        return true;
      }
    }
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
  const code = e.keyCode || (e as unknown as { which?: number }).which || 0;
  if (
    e.key === 'Escape' ||
    e.key === 'BrowserBack' ||
    e.key === 'GoBack' ||
    e.key === 'XF86Back' ||
    e.key === 'Back' ||
    e.key === 'Exit' ||
    code === WEBOS_KEYCODES.BACK ||
    code === WEBOS_KEYCODES.ESCAPE ||
    code === WEBOS_KEYCODES.TIZEN_BACK ||
    code === WEBOS_KEYCODES.EXIT
  ) {
    return true;
  }
  if (e.key === 'Backspace' || code === WEBOS_KEYCODES.BACKSPACE) {
    const target = e.target as HTMLElement | null;
    const isEditable =
      Boolean(target) &&
      (target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        Boolean(target?.isContentEditable));
    return !isEditable;
  }
  return false;
}

export function isOkEvent(e: {
  key?: string;
  keyCode?: number;
  which?: number;
}): boolean {
  const code = e.keyCode || e.which || 0;
  return (
    e.key === 'Enter' ||
    e.key === 'OK' ||
    e.key === 'Select' ||
    code === WEBOS_KEYCODES.ENTER ||
    code === 23
  );
}

export const LONG_PRESS_TAIL_GUARD_MS = 400;

/**
 * Pure predicate deciding whether an incoming OK/Enter/click event must be ignored
 * because it is a key repeat or belongs to a long-press hold (or its immediate release tail).
 */
export function shouldSuppressOkAction(state: {
  repeat?: boolean;
  holdActive: boolean;
  now: number;
  lastLongPressAt: number;
  lastReleasedAt: number;
  tailGuardMs?: number;
}): boolean {
  if (state.repeat) return true;
  if (state.holdActive) return true;
  const guard = state.tailGuardMs ?? LONG_PRESS_TAIL_GUARD_MS;
  if (state.lastLongPressAt > 0 && state.now - state.lastLongPressAt < guard) return true;
  if (state.lastReleasedAt > 0 && state.now - state.lastReleasedAt < guard) return true;
  return false;
}

let globalLongPressHoldActive = false;
let globalLongPressHoldSource: 'key' | 'pointer' | null = null;
let globalLastLongPressAt = 0;
let globalLastLongPressReleasedAt = 0;
let globalHoldListenersAttached = false;

function releaseGlobalLongPressHold(): void {
  if (!globalLongPressHoldActive) return;
  globalLongPressHoldActive = false;
  globalLongPressHoldSource = null;
  globalLastLongPressReleasedAt = Date.now();
}

function ensureGlobalHoldListeners(): void {
  if (globalHoldListenersAttached || typeof window === 'undefined') return;
  globalHoldListenersAttached = true;
  window.addEventListener(
    'keyup',
    (ev: KeyboardEvent) => {
      if (globalLongPressHoldActive && globalLongPressHoldSource === 'key' && isOkEvent(ev)) {
        releaseGlobalLongPressHold();
      }
    },
    true
  );
  window.addEventListener(
    'pointerup',
    () => {
      if (globalLongPressHoldActive && globalLongPressHoldSource === 'pointer') {
        releaseGlobalLongPressHold();
      }
    },
    true
  );
  window.addEventListener(
    'mouseup',
    () => {
      if (globalLongPressHoldActive && globalLongPressHoldSource === 'pointer') {
        releaseGlobalLongPressHold();
      }
    },
    true
  );
  window.addEventListener('blur', () => {
    releaseGlobalLongPressHold();
  });
}

export function markGlobalLongPressFired(source: 'key' | 'pointer', now = Date.now()): void {
  ensureGlobalHoldListeners();
  globalLongPressHoldActive = true;
  globalLongPressHoldSource = source;
  globalLastLongPressAt = now;
}

export function notifyGlobalLongPressReleased(source?: 'key' | 'pointer', now = Date.now()): void {
  if (!globalLongPressHoldActive) {
    return;
  }
  if (!source || globalLongPressHoldSource === source) {
    globalLongPressHoldActive = false;
    globalLongPressHoldSource = null;
    globalLastLongPressReleasedAt = now;
  }
}

export function isGlobalLongPressSuppressed(now = Date.now()): boolean {
  return shouldSuppressOkAction({
    repeat: false,
    holdActive: globalLongPressHoldActive,
    now,
    lastLongPressAt: globalLastLongPressAt,
    lastReleasedAt: globalLastLongPressReleasedAt,
  });
}

/**
 * Dispatches a synthetic Enter keydown tagged so handleGlobalOkKey never loops recursively,
 * letting useLongPress run its exact hold timer + single-release activation flow.
 */
function dispatchSyntheticOkKeyDown(el: HTMLElement): void {
  try {
    const ev = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(ev, 'keyCode', { value: WEBOS_KEYCODES.ENTER });
    Object.defineProperty(ev, 'which', { value: WEBOS_KEYCODES.ENTER });
    (ev as unknown as { __zenSynthetic?: boolean }).__zenSynthetic = true;
    el.dispatchEvent(ev);
  } catch {
    el.click();
  }
}

/**
 * Guarantees LG webOS remote OK activates whatever [data-focusable="true"] element has spatial focus:
 * - Suppresses key repeats and any OK events belonging to an active/just-released long-press hold
 *   so long-pressing to open a menu NEVER spam-clicks buttons inside the newly opened menu.
 * - For <input>/<textarea>/<select>: moves real DOM focus onto it so the webOS keyboard opens immediately.
 * - For [data-longpress="true"] controls: keeps useLongPress in full control so both short OK clicks
 *   and long-presses work reliably even if DOM focus drifted.
 * - For other <button>/controls: triggers exactly one clean .click().
 * Returns true if the event was handled or suppressed.
 */
export function handleGlobalOkKey(e: KeyboardEvent): boolean {
  if ((e as unknown as { __zenSynthetic?: boolean }).__zenSynthetic) return false;
  if (!isOkEvent(e) || e.defaultPrevented) return false;
  if (
    shouldSuppressOkAction({
      repeat: e.repeat,
      holdActive: globalLongPressHoldActive,
      now: Date.now(),
      lastLongPressAt: globalLastLongPressAt,
      lastReleasedAt: globalLastLongPressReleasedAt,
    })
  ) {
    e.preventDefault();
    return true;
  }
  const scope = getActiveScopeRoot();
  const targetCandidate =
    e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-focusable="true"]') : null;
  const docActiveCandidate =
    document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>('[data-focusable="true"]')
      : null;

  let el: HTMLElement | null = null;
  if (targetCandidate && (scope === document || scope.contains(targetCandidate)) && isVisible(targetCandidate)) {
    el = targetCandidate;
    if (getCurrentFocusedEl() !== el) setSpatialFocus(el, false);
  } else if (
    docActiveCandidate &&
    (scope === document || scope.contains(docActiveCandidate)) &&
    isVisible(docActiveCandidate)
  ) {
    el = docActiveCandidate;
    if (getCurrentFocusedEl() !== el) setSpatialFocus(el, false);
  } else {
    el = getCurrentFocusedEl();
    if (el && scope !== document && !scope.contains(el)) {
      el = null;
    }
  }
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

  // Non-input controls managed by useLongPress: route focus + keydown into useLongPress
  // so short OK tap AND 400ms long-press both work identically.
  if (el.getAttribute('data-longpress') === 'true') {
    if (document.activeElement !== el) {
      e.preventDefault();
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
      dispatchSyntheticOkKeyDown(el);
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
