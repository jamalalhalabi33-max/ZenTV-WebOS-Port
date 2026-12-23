import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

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

const LONG_PRESS_MS = 520;
const SYNTHETIC_CLICK_GUARD_MS = 380;

export function useLongPress<T extends HTMLElement = HTMLButtonElement>(
  onActivate: () => void,
  onLongPress?: () => void
): LongPressHandlers<T> {
  const timerRef = useRef<number | null>(null);
  const triggeredRef = useRef(false);
  const keyHeldRef = useRef(false);
  const lastKeyHandledAtRef = useRef(0);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clear();
    };
  }, [clear]);

  const startTimer = useCallback(() => {
    if (!onLongPress) return;
    clear();
    triggeredRef.current = false;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      triggeredRef.current = true;
      lastKeyHandledAtRef.current = Date.now();
      onLongPress();
    }, LONG_PRESS_MS);
  }, [clear, onLongPress]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<T>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      startTimer();
    },
    [startTimer]
  );

  const onPointerUp = useCallback(() => {
    clear();
  }, [clear]);

  const onPointerLeave = useCallback(() => {
    clear();
  }, [clear]);

  const onPointerCancel = useCallback(() => {
    clear();
  }, [clear]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (e.key !== 'Enter' && e.keyCode !== 13) return;
      e.preventDefault();
      if (e.repeat || keyHeldRef.current) return;
      keyHeldRef.current = true;
      startTimer();
    },
    [startTimer]
  );

  const onKeyUp = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (e.key !== 'Enter' && e.keyCode !== 13) return;
      e.preventDefault();
      const firedLong = triggeredRef.current;
      keyHeldRef.current = false;
      triggeredRef.current = false;
      clear();
      lastKeyHandledAtRef.current = Date.now();
      if (!firedLong) {
        onActivate();
      }
    },
    [clear, onActivate]
  );

  const onClick = useCallback(
    (e: React.MouseEvent<T>) => {
      // Suppress synthetic click immediately following Enter keyup or long-press on webOS Chromium 68
      if (triggeredRef.current || Date.now() - lastKeyHandledAtRef.current < SYNTHETIC_CLICK_GUARD_MS) {
        e.preventDefault();
        e.stopPropagation();
        triggeredRef.current = false;
        return;
      }
      clear();
      onActivate();
    },
    [clear, onActivate]
  );

  const onContextMenu = useCallback(
    (e: React.MouseEvent<T>) => {
      if (!onLongPress) return;
      e.preventDefault();
      e.stopPropagation();
      clear();
      triggeredRef.current = false;
      lastKeyHandledAtRef.current = Date.now();
      onLongPress();
    },
    [clear, onLongPress]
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
