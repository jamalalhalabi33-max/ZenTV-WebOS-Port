import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import {
  isGlobalLongPressSuppressed,
  isOkEvent,
  markGlobalLongPressFired,
  notifyGlobalLongPressReleased,
} from '../lib/dpad';

interface LongPressHandlers<T extends HTMLElement> {
  'data-longpress': 'true';
  onClick: (e: React.MouseEvent<T>) => void;
  onKeyDown: (e: React.KeyboardEvent<T>) => void;
  onKeyUp: (e: React.KeyboardEvent<T>) => void;
  onPointerDown: (e: React.PointerEvent<T>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onContextMenu: (e: React.MouseEvent<T>) => void;
}

/**
 * TV-remote tuned hold duration (700ms): deliberate holds open context menus reliably
 * while normal or firm OK taps never trigger accidental long-presses.
 */
export const LONG_PRESS_TIMEOUT_MS = 700;
const SYNTHETIC_CLICK_GUARD_MS = 550;

/**
 * Pure state machine for testing one-hold-one-action long-press invariants.
 */
export function shouldFireLongPress(state: {
  hasCallback: boolean;
  firedForHold: boolean;
  lastFiredAt: number;
  now: number;
  minGapMs?: number;
}): boolean {
  if (!state.hasCallback) return false;
  if (state.firedForHold) return false;
  const minGap = state.minGapMs ?? SYNTHETIC_CLICK_GUARD_MS;
  if (state.lastFiredAt > 0 && state.now - state.lastFiredAt < minGap) return false;
  return true;
}

/**
 * Pure state helper for keyup release resolution so short OK tap triggers onActivate
 * EXACTLY ONCE and long-press release NEVER triggers onActivate.
 */
export function resolveKeyRelease(state: {
  hadKeyDown: boolean;
  firedLong: boolean;
  pointerHeld: boolean;
}): { shouldActivate: boolean; nextFiredForHold: boolean } {
  return {
    shouldActivate: state.hadKeyDown && !state.firedLong,
    nextFiredForHold: state.pointerHeld ? state.firedLong : false,
  };
}

export function useLongPress<T extends HTMLElement = HTMLButtonElement>(
  onActivate: () => void,
  onLongPress?: () => void
): LongPressHandlers<T> {
  const onActivateRef = useRef(onActivate);
  const onLongPressRef = useRef(onLongPress);
  onActivateRef.current = onActivate;
  onLongPressRef.current = onLongPress;

  const timerRef = useRef<number | null>(null);
  const keyHeldRef = useRef(false);
  const pointerHeldRef = useRef(false);
  const firedForHoldRef = useRef(false);
  const lastLongPressAtRef = useRef(0);
  const lastReleasedAfterLongAtRef = useRef(0);
  const lastKeyHandledAtRef = useRef(0);
  const releaseListenerRef = useRef<((e: KeyboardEvent) => void) | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const detachWindowRelease = useCallback(() => {
    if (releaseListenerRef.current) {
      window.removeEventListener('keyup', releaseListenerRef.current, true);
      releaseListenerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleWindowBlur = () => {
      clearTimer();
      detachWindowRelease();
      keyHeldRef.current = false;
      pointerHeldRef.current = false;
      firedForHoldRef.current = false;
    };
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      clearTimer();
      detachWindowRelease();
    };
  }, [clearTimer, detachWindowRelease]);

  const fireLongPressOnce = useCallback((source: 'key' | 'pointer'): boolean => {
    clearTimer();
    const now = Date.now();
    if (
      !shouldFireLongPress({
        hasCallback: Boolean(onLongPressRef.current),
        firedForHold: firedForHoldRef.current,
        lastFiredAt: lastLongPressAtRef.current,
        now,
      })
    ) {
      return false;
    }
    firedForHoldRef.current = true;
    lastLongPressAtRef.current = now;
    lastKeyHandledAtRef.current = now;
    // Lock global OK/click actions BEFORE opening any menu so held key/pointer never spam-clicks menu items
    markGlobalLongPressFired(source, now);
    onLongPressRef.current?.();
    return true;
  }, [clearTimer]);

  const startTimer = useCallback((source: 'key' | 'pointer') => {
    if (!onLongPressRef.current) return;
    if (firedForHoldRef.current || timerRef.current !== null) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      fireLongPressOnce(source);
    }, LONG_PRESS_TIMEOUT_MS);
  }, [fireLongPressOnce]);

  /**
   * Atomically resolves a held OK key release so window-capture keyup and React bubble keyup
   * NEVER clobber each other: short taps always activate ONCE, long-presses never activate.
   */
  const finishKeyHold = useCallback(() => {
    const hadKeyDown = keyHeldRef.current;
    const firedLong = firedForHoldRef.current;
    if (!hadKeyDown && !firedLong) {
      detachWindowRelease();
      clearTimer();
      return;
    }
    detachWindowRelease();
    clearTimer();
    keyHeldRef.current = false;
    const now = Date.now();
    if (firedLong) {
      lastReleasedAfterLongAtRef.current = now;
      notifyGlobalLongPressReleased('key', now);
    }
    const resolution = resolveKeyRelease({
      hadKeyDown,
      firedLong,
      pointerHeld: pointerHeldRef.current,
    });
    firedForHoldRef.current = resolution.nextFiredForHold;
    lastKeyHandledAtRef.current = now;
    if (resolution.shouldActivate) {
      onActivateRef.current();
    }
  }, [clearTimer, detachWindowRelease]);

  const attachWindowRelease = useCallback(() => {
    detachWindowRelease();
    const onWindowKeyUp = (ev: KeyboardEvent) => {
      if (!isOkEvent(ev)) return;
      finishKeyHold();
    };
    releaseListenerRef.current = onWindowKeyUp;
    window.addEventListener('keyup', onWindowKeyUp, true);
  }, [detachWindowRelease, finishKeyHold]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<T>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (pointerHeldRef.current || keyHeldRef.current || firedForHoldRef.current) return;
      if (isGlobalLongPressSuppressed()) return;
      pointerHeldRef.current = true;
      startTimer('pointer');
    },
    [startTimer]
  );

  const onPointerUp = useCallback(() => {
    clearTimer();
    pointerHeldRef.current = false;
    if (firedForHoldRef.current) {
      const now = Date.now();
      lastReleasedAfterLongAtRef.current = now;
      notifyGlobalLongPressReleased('pointer', now);
    }
    if (!keyHeldRef.current) {
      firedForHoldRef.current = false;
    }
  }, [clearTimer]);

  const onPointerLeave = useCallback(() => {
    clearTimer();
    pointerHeldRef.current = false;
    if (firedForHoldRef.current) {
      const now = Date.now();
      lastReleasedAfterLongAtRef.current = now;
      notifyGlobalLongPressReleased('pointer', now);
    }
    if (!keyHeldRef.current) {
      firedForHoldRef.current = false;
    }
  }, [clearTimer]);

  const onPointerCancel = useCallback(() => {
    clearTimer();
    pointerHeldRef.current = false;
    if (firedForHoldRef.current) {
      const now = Date.now();
      lastReleasedAfterLongAtRef.current = now;
      notifyGlobalLongPressReleased('pointer', now);
    }
    if (!keyHeldRef.current) {
      firedForHoldRef.current = false;
    }
  }, [clearTimer]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (!isOkEvent(e)) return;
      e.preventDefault();
      // Ignore OS key repeats, active/recent global long-press locks, and duplicate keydowns during a hold
      if (e.repeat || keyHeldRef.current || firedForHoldRef.current || isGlobalLongPressSuppressed()) return;
      keyHeldRef.current = true;
      attachWindowRelease();
      startTimer('key');
    },
    [attachWindowRelease, startTimer]
  );

  const onKeyUp = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (!isOkEvent(e)) return;
      e.preventDefault();
      finishKeyHold();
    },
    [finishKeyHold]
  );

  const onClick = useCallback(
    (e: React.MouseEvent<T>) => {
      const now = Date.now();
      // Suppress synthetic click immediately following Enter keyup or long-press release (even after an hour hold)
      if (
        firedForHoldRef.current ||
        isGlobalLongPressSuppressed(now) ||
        now - lastKeyHandledAtRef.current < SYNTHETIC_CLICK_GUARD_MS ||
        now - lastLongPressAtRef.current < SYNTHETIC_CLICK_GUARD_MS ||
        now - lastReleasedAfterLongAtRef.current < SYNTHETIC_CLICK_GUARD_MS
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      clearTimer();
      onActivateRef.current();
    },
    [clearTimer]
  );

  const onContextMenu = useCallback(
    (e: React.MouseEvent<T>) => {
      if (!onLongPressRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      // Guarded: if this hold already triggered via timer/key/contextmenu, ignore completely
      const fired = fireLongPressOnce('pointer');
      if (fired && !pointerHeldRef.current && !keyHeldRef.current) {
        const now = Date.now();
        lastReleasedAfterLongAtRef.current = now;
        firedForHoldRef.current = false;
        notifyGlobalLongPressReleased('pointer', now);
      }
    },
    [fireLongPressOnce]
  );

  return {
    'data-longpress': 'true',
    onClick,
    onKeyDown,
    onKeyUp,
    onPointerDown,
    onPointerUp,
    onPointerLeave,
    onPointerCancel,
    onContextMenu,
  };
}
