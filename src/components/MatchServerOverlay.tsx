import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ResolvedBeinServer } from '../types';
import { formatDisplayNameForUi } from '../lib/beinResolver';
import { getDirectionFromEvent, isBackEvent, isOkEvent } from '../lib/dpad';
import {
  decelerateInterpolator,
  evalDampedSpring,
  MATCH_SERVER_OVERLAY_MOTION,
  prefersReducedMotion,
  smoothstep01,
} from '../lib/zenMotion';

export interface MatchServerOverlayHandle {
  handleKeyDown: (e: KeyboardEvent) => boolean;
  handleBack: () => boolean;
  handleOutsideTap: () => boolean;
  isExpanded: () => boolean;
  isVisible: () => boolean;
  reveal: () => void;
}

interface MatchServerOverlayProps {
  servers: ResolvedBeinServer[];
  activeServerKey?: string;
  onSelectServer: (server: ResolvedBeinServer) => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpChannel(a: number, b: number, t: number): number {
  const ct = clamp(t, 0, 1);
  return Math.round(a + (b - a) * ct);
}

function lerpHexColor(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): string {
  return `rgb(${lerpChannel(c1[0], c2[0], t)}, ${lerpChannel(c1[1], c2[1], t)}, ${lerpChannel(
    c1[2],
    c2[2],
    t
  )})`;
}

// Exact MatchServerOverlayController.kt RGB colors
const COL_CIRCLE_BG: [number, number, number] = [0x15, 0x14, 0x11];
const COL_CIRCLE_BG_FOCUSED: [number, number, number] = [0x23, 0x1e, 0x12];
const COL_CIRCLE_BORDER: [number, number, number] = [0x44, 0x41, 0x3a];
const COL_CIRCLE_BORDER_FOCUSED: [number, number, number] = [0xff, 0xe2, 0x7a];
const COL_MENU_BORDER: [number, number, number] = [0x47, 0x3e, 0x23];
const COL_GLYPH_REST = '#D4AF37';
const COL_GLYPH_FOCUSED = '#FFE27A';

/**
 * 1:1 port of upstream Android ZenTV MatchServerOverlayController.kt.
 * Single-element iOS 26 liquid-morph control (always LTR, bottom-left) with
 * analytical damped spring interpolation allowing seamless mid-flight interruption.
 * Chromium 68 safe: zero flex gap, zero backdrop-filter, zero outer scaleX.
 */
export const MatchServerOverlay = forwardRef<MatchServerOverlayHandle, MatchServerOverlayProps>(
  ({ servers, activeServerKey, onSelectServer }, ref) => {
    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const circleBtnRef = useRef<HTMLButtonElement | null>(null);
    const glyphRef = useRef<HTMLSpanElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const [visible, setVisible] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [circleFocused, setCircleFocused] = useState(false);
    const [focusedRowIdx, setFocusedRowIdx] = useState(-1);

    const visibleRef = useRef(false);
    const expandedRef = useRef(false);
    const circleFocusedRef = useRef(false);
    const focusedRowIdxRef = useRef(-1);
    const activeKeyRef = useRef(activeServerKey);
    const serversRef = useRef(servers);
    activeKeyRef.current = activeServerKey;
    serversRef.current = servers;

    // Live animation state (updated inside rAF with zero React re-renders)
    const morphProgressRef = useRef(0);
    const morphVelocityRef = useRef(0);
    const morphRafRef = useRef(0);

    const visAlphaRef = useRef(0);
    const visScaleRef = useRef<number>(MATCH_SERVER_OVERLAY_MOTION.HIDDEN_SCALE);
    const visRafRef = useRef(0);

    const autoHideTimerRef = useRef<number | null>(null);

    const rowLabels = useMemo(
      () =>
        servers.map((srv) => {
          const clean = formatDisplayNameForUi(srv.item.name || srv.label);
          return clean || srv.label;
        }),
      [servers]
    );

    const getDp = useCallback((): number => {
      if (typeof window === 'undefined') return 1;
      const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize || '16') || 16;
      return rootPx / 16;
    }, []);

    const getGeometry = useCallback(() => {
      const dp = getDp();
      const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
      const circleSize = 48 * dp;
      const circleRadius = 24 * dp;
      const menuWidth = 248 * dp;
      const menuRadius = 18 * dp;
      const rowHeight = 46 * dp;
      const listPadY = 14 * dp; // 7dp top + 7dp bottom
      const count = Math.max(1, serversRef.current.length);
      const contentMenuH = count * rowHeight + listPadY;
      const maxMenuH = Math.min(220 * dp, vh * 0.56);
      const minMenuH = Math.max(64 * dp, circleSize + rowHeight);
      const menuHeight = clamp(contentMenuH, minMenuH, Math.max(minMenuH, maxMenuH));
      return { dp, circleSize, circleRadius, menuWidth, menuRadius, menuHeight };
    }, [getDp]);

    const applyVisualFrame = useCallback(() => {
      const surface = surfaceRef.current;
      const circleBtn = circleBtnRef.current;
      const glyph = glyphRef.current;
      const menu = menuRef.current;
      if (!surface) return;

      const visAlpha = clamp(visAlphaRef.current, 0, 1);
      const visScale = clamp(visScaleRef.current, MATCH_SERVER_OVERLAY_MOTION.HIDDEN_SCALE, 1);
      const rawP = clamp(morphProgressRef.current, -0.04, 1.06);
      const shapeP = clamp(rawP, -0.03, 1.05);

      const { dp, circleSize, circleRadius, menuWidth, menuRadius, menuHeight } = getGeometry();

      const drawW = Math.max(circleSize * 0.94, lerp(circleSize, menuWidth, shapeP)) * visScale;
      const drawH = Math.max(circleSize * 0.94, lerp(circleSize, menuHeight, shapeP)) * visScale;
      const drawR = Math.max(14 * dp, lerp(circleRadius, menuRadius, clamp(rawP, 0, 1))) * visScale;

      surface.style.width = `${drawW.toFixed(2)}px`;
      surface.style.height = `${drawH.toFixed(2)}px`;
      surface.style.borderRadius = `${drawR.toFixed(2)}px`;
      surface.style.opacity = `${visAlpha.toFixed(3)}`;
      surface.style.pointerEvents = visAlpha > 0.05 ? 'auto' : 'none';

      const colorT = clamp(rawP, 0, 1);
      const isFocused = circleFocusedRef.current && colorT < 0.35;
      const baseBg = isFocused ? COL_CIRCLE_BG_FOCUSED : COL_CIRCLE_BG;
      const restBorder = isFocused ? COL_CIRCLE_BORDER_FOCUSED : COL_CIRCLE_BORDER;
      surface.style.backgroundColor = lerpHexColor(baseBg, COL_CIRCLE_BG, colorT);
      surface.style.borderColor = lerpHexColor(restBorder, COL_MENU_BORDER, colorT);
      surface.style.borderWidth = `${((isFocused ? lerp(1.6, 1.1, colorT) : 1.1) * dp).toFixed(2)}px`;

      // Circle glyph crossfade (exact MatchServerOverlayController.kt smoothstep curves)
      const circleAlpha = smoothstep01(1 - clamp(rawP, 0, 1) / 0.34);
      const iconScale = (0.84 + 0.16 * circleAlpha) * visScale;
      const circleBox = circleSize * visScale;
      if (circleBtn) {
        circleBtn.style.width = `${circleBox.toFixed(2)}px`;
        circleBtn.style.height = `${circleBox.toFixed(2)}px`;
        circleBtn.style.opacity = `${circleAlpha.toFixed(3)}`;
        circleBtn.style.pointerEvents = !expandedRef.current && visAlpha > 0.08 ? 'auto' : 'none';
      }
      if (glyph) {
        glyph.style.transform = `scale(${iconScale.toFixed(3)})`;
        glyph.style.backgroundColor = circleFocusedRef.current ? COL_GLYPH_FOCUSED : COL_GLYPH_REST;
      }

      // Expanded menu list crossfade
      const menuAlpha = smoothstep01((clamp(rawP, 0, 1) - 0.18) / 0.54);
      if (menu) {
        menu.style.opacity = `${menuAlpha.toFixed(3)}`;
        menu.style.pointerEvents = expandedRef.current && rawP > 0.35 && visAlpha > 0.08 ? 'auto' : 'none';
        menu.style.width = `${menuWidth.toFixed(2)}px`;
        menu.style.height = `${menuHeight.toFixed(2)}px`;
      }
    }, [getGeometry]);

    // Sync color/focus immediately whenever React focus state changes
    useEffect(() => {
      circleFocusedRef.current = circleFocused;
      applyVisualFrame();
    }, [circleFocused, applyVisualFrame]);

    useEffect(() => {
      const onResize = () => applyVisualFrame();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, [applyVisualFrame]);

    const clearAutoHide = useCallback(() => {
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
        autoHideTimerRef.current = null;
      }
    }, []);

    const cancelMorphAnim = useCallback(() => {
      if (morphRafRef.current) {
        window.cancelAnimationFrame(morphRafRef.current);
        morphRafRef.current = 0;
      }
    }, []);

    const cancelVisAnim = useCallback(() => {
      if (visRafRef.current) {
        window.cancelAnimationFrame(visRafRef.current);
        visRafRef.current = 0;
      }
    }, []);

    const animateMorphTo = useCallback(
      (target: number) => {
        cancelMorphAnim();
        const opening = target > morphProgressRef.current;
        if (prefersReducedMotion()) {
          morphProgressRef.current = target;
          morphVelocityRef.current = 0;
          applyVisualFrame();
          return;
        }
        const x0 = morphProgressRef.current;
        const v0 = clamp(morphVelocityRef.current, -8, 8);
        const omega = opening
          ? MATCH_SERVER_OVERLAY_MOTION.OPEN_ANGULAR_FREQ
          : MATCH_SERVER_OVERLAY_MOTION.CLOSE_ANGULAR_FREQ;
        const zeta = opening
          ? MATCH_SERVER_OVERLAY_MOTION.OPEN_DAMPING_RATIO
          : MATCH_SERVER_OVERLAY_MOTION.CLOSE_DAMPING_RATIO;
        const baseDurMs = opening
          ? MATCH_SERVER_OVERLAY_MOTION.OPEN_DURATION_MS
          : MATCH_SERVER_OVERLAY_MOTION.CLOSE_DURATION_MS;
        const startAt = performance.now();

        const step = (now: number) => {
          const rawFrac = Math.min(1, Math.max(0, (now - startAt) / baseDurMs));
          if (rawFrac >= 1) {
            morphRafRef.current = 0;
            morphProgressRef.current = target;
            morphVelocityRef.current = 0;
            applyVisualFrame();
            return;
          }
          const elapsedSec = rawFrac * (baseDurMs / 1000);
          const solved = evalDampedSpring(x0, v0, target, omega, zeta, elapsedSec);
          morphProgressRef.current = solved.value;
          morphVelocityRef.current = solved.velocity;
          applyVisualFrame();
          morphRafRef.current = window.requestAnimationFrame(step);
        };
        morphRafRef.current = window.requestAnimationFrame(step);
      },
      [applyVisualFrame, cancelMorphAnim]
    );

    const animateVisibilityTo = useCallback(
      (show: boolean, onDone?: () => void) => {
        cancelVisAnim();
        const targetAlpha = show ? 1 : 0;
        const targetScale = show ? 1 : MATCH_SERVER_OVERLAY_MOTION.HIDDEN_SCALE;
        if (prefersReducedMotion()) {
          visAlphaRef.current = targetAlpha;
          visScaleRef.current = targetScale;
          applyVisualFrame();
          onDone?.();
          return;
        }
        const startAlpha = visAlphaRef.current;
        const startScale = visScaleRef.current;
        const durMs = show
          ? MATCH_SERVER_OVERLAY_MOTION.SHOW_DURATION_MS
          : MATCH_SERVER_OVERLAY_MOTION.HIDE_DURATION_MS;
        const startAt = performance.now();

        const step = (now: number) => {
          const rawT = Math.min(1, Math.max(0, (now - startAt) / durMs));
          if (rawT >= 1) {
            visRafRef.current = 0;
            visAlphaRef.current = targetAlpha;
            visScaleRef.current = targetScale;
            applyVisualFrame();
            onDone?.();
            return;
          }
          const p = decelerateInterpolator(rawT);
          visAlphaRef.current = lerp(startAlpha, targetAlpha, p);
          visScaleRef.current = lerp(startScale, targetScale, p);
          applyVisualFrame();
          visRafRef.current = window.requestAnimationFrame(step);
        };
        visRafRef.current = window.requestAnimationFrame(step);
      },
      [applyVisualFrame, cancelVisAnim]
    );

    const collapseToCircleRef = useRef<(focusCircle: boolean) => void>(() => {});
    const hideAllRef = useRef<() => void>(() => {});

    const resetAutoHide = useCallback(() => {
      clearAutoHide();
      if (!visibleRef.current) return;
      autoHideTimerRef.current = window.setTimeout(() => {
        autoHideTimerRef.current = null;
        if (expandedRef.current) {
          // Two-stage auto-hide: first morph-collapse to circle, then restart timer to shrink away
          collapseToCircleRef.current(circleFocusedRef.current || focusedRowIdxRef.current >= 0);
          autoHideTimerRef.current = window.setTimeout(() => {
            autoHideTimerRef.current = null;
            hideAllRef.current();
          }, MATCH_SERVER_OVERLAY_MOTION.AUTO_HIDE_DELAY_MS);
        } else {
          hideAllRef.current();
        }
      }, MATCH_SERVER_OVERLAY_MOTION.AUTO_HIDE_DELAY_MS);
    }, [clearAutoHide]);

    const scrollRowIntoView = useCallback((idx: number) => {
      const btn = rowRefs.current[idx];
      const scroller = listRef.current;
      if (!btn || !scroller) return;
      const top = btn.offsetTop;
      const bottom = top + btn.offsetHeight;
      if (top < scroller.scrollTop + 7) {
        scroller.scrollTop = Math.max(0, top - 7);
      } else if (bottom > scroller.scrollTop + scroller.clientHeight - 7) {
        scroller.scrollTop = bottom - scroller.clientHeight + 7;
      }
    }, []);

    const focusRowAt = useCallback(
      (idx: number) => {
        const list = serversRef.current;
        if (!list.length) return;
        const clamped = clamp(idx, 0, list.length - 1);
        focusedRowIdxRef.current = clamped;
        setFocusedRowIdx(clamped);
        circleFocusedRef.current = false;
        setCircleFocused(false);
        scrollRowIntoView(clamped);
      },
      [scrollRowIntoView]
    );

    const hideAll = useCallback(() => {
      clearAutoHide();
      expandedRef.current = false;
      setExpanded(false);
      circleFocusedRef.current = false;
      setCircleFocused(false);
      focusedRowIdxRef.current = -1;
      setFocusedRowIdx(-1);
      animateMorphTo(0);
      animateVisibilityTo(false, () => {
        visibleRef.current = false;
        setVisible(false);
      });
    }, [animateMorphTo, animateVisibilityTo, clearAutoHide]);
    hideAllRef.current = hideAll;

    const revealCircle = useCallback(
      (focusCircle = true) => {
        const wasHidden = !visibleRef.current;
        visibleRef.current = true;
        setVisible(true);
        if (focusCircle && !expandedRef.current) {
          circleFocusedRef.current = true;
          setCircleFocused(true);
        }
        if (wasHidden) {
          morphProgressRef.current = 0;
          morphVelocityRef.current = 0;
          visAlphaRef.current = 0;
          visScaleRef.current = MATCH_SERVER_OVERLAY_MOTION.HIDDEN_SCALE;
          applyVisualFrame();
          animateVisibilityTo(true);
        } else if (visAlphaRef.current < 0.99) {
          animateVisibilityTo(true);
        } else {
          applyVisualFrame();
        }
        resetAutoHide();
      },
      [animateVisibilityTo, applyVisualFrame, resetAutoHide]
    );

    const expandMenu = useCallback(() => {
      if (!serversRef.current.length) return;
      visibleRef.current = true;
      setVisible(true);
      expandedRef.current = true;
      setExpanded(true);
      circleFocusedRef.current = false;
      setCircleFocused(false);
      const activeIdx = serversRef.current.findIndex((s) => s.id === activeKeyRef.current);
      focusRowAt(activeIdx >= 0 ? activeIdx : 0);
      if (visAlphaRef.current < 0.99) {
        animateVisibilityTo(true);
      }
      animateMorphTo(1);
      resetAutoHide();
    }, [animateMorphTo, animateVisibilityTo, focusRowAt, resetAutoHide]);

    const collapseToCircle = useCallback(
      (focusCircle = true) => {
        expandedRef.current = false;
        setExpanded(false);
        focusedRowIdxRef.current = -1;
        setFocusedRowIdx(-1);
        circleFocusedRef.current = focusCircle;
        setCircleFocused(focusCircle);
        animateMorphTo(0);
        resetAutoHide();
      },
      [animateMorphTo, resetAutoHide]
    );
    collapseToCircleRef.current = collapseToCircle;

    const handlePickServer = useCallback(
      (srv: ResolvedBeinServer) => {
        collapseToCircle(true);
        onSelectServer(srv);
      },
      [collapseToCircle, onSelectServer]
    );

    // Ensure initial collapsed hidden geometry is painted once mounted & clean up timers/rAF on unmount
    useEffect(() => {
      applyVisualFrame();
      return () => {
        clearAutoHide();
        cancelMorphAnim();
        cancelVisAnim();
      };
    }, [applyVisualFrame, cancelMorphAnim, cancelVisAnim, clearAutoHide]);

    // If server list changes and becomes <= 1, collapse & hide immediately
    useEffect(() => {
      if (servers.length <= 1) {
        clearAutoHide();
        cancelMorphAnim();
        cancelVisAnim();
        visibleRef.current = false;
        expandedRef.current = false;
        morphProgressRef.current = 0;
        morphVelocityRef.current = 0;
        visAlphaRef.current = 0;
        visScaleRef.current = MATCH_SERVER_OVERLAY_MOTION.HIDDEN_SCALE;
      }
    }, [servers.length, cancelMorphAnim, cancelVisAnim, clearAutoHide]);

    useImperativeHandle(
      ref,
      () => ({
        handleKeyDown: (e: KeyboardEvent): boolean => {
          if (serversRef.current.length <= 1) return false;
          const dir = getDirectionFromEvent(e);
          const ok = isOkEvent(e);
          const back = isBackEvent(e);

          if (expandedRef.current) {
            if (back) {
              collapseToCircle(true);
              return true;
            }
            if (dir === 'up') {
              const cur = focusedRowIdxRef.current >= 0 ? focusedRowIdxRef.current : 0;
              focusRowAt(Math.max(0, cur - 1));
              resetAutoHide();
              return true;
            }
            if (dir === 'down') {
              const cur = focusedRowIdxRef.current >= 0 ? focusedRowIdxRef.current : 0;
              focusRowAt(Math.min(serversRef.current.length - 1, cur + 1));
              resetAutoHide();
              return true;
            }
            if (dir === 'left' || dir === 'right') {
              resetAutoHide();
              return true;
            }
            if (ok) {
              const idx = focusedRowIdxRef.current >= 0 ? focusedRowIdxRef.current : 0;
              const picked = serversRef.current[idx];
              if (picked) handlePickServer(picked);
              return true;
            }
            return false;
          }

          if (!visibleRef.current) {
            if (dir || ok) {
              revealCircle(true);
              return true;
            }
            return false;
          }

          // Visible & collapsed
          if (ok) {
            expandMenu();
            return true;
          }
          if (dir) {
            circleFocusedRef.current = true;
            setCircleFocused(true);
            resetAutoHide();
            return true;
          }
          return false;
        },
        handleBack: (): boolean => {
          if (expandedRef.current) {
            collapseToCircle(true);
            return true;
          }
          return false;
        },
        handleOutsideTap: (): boolean => {
          if (serversRef.current.length <= 1) return false;
          if (expandedRef.current) {
            collapseToCircle(false);
            return true;
          }
          revealCircle(false);
          return true;
        },
        isExpanded: () => expandedRef.current,
        isVisible: () => visibleRef.current,
        reveal: () => revealCircle(true),
      }),
      [collapseToCircle, expandMenu, focusRowAt, handlePickServer, resetAutoHide, revealCircle]
    );

    if (servers.length <= 1) return null;

    return (
      <div
        dir="ltr"
        data-testid="match-server-overlay"
        data-visible={visible ? 'true' : 'false'}
        data-expanded={expanded ? 'true' : 'false'}
        className="pointer-events-none fixed bottom-[1.75rem] left-[2rem] z-30"
      >
        <div
          ref={surfaceRef}
          onClick={(e) => e.stopPropagation()}
          className="relative overflow-hidden border border-solid"
          style={{
            width: '3rem',
            height: '3rem',
            borderRadius: '1.5rem',
            borderWidth: '1.1px',
            borderColor: '#44413A',
            backgroundColor: '#151411',
            opacity: 0,
            transformOrigin: 'left bottom',
            transform: 'translate3d(0, 0, 0)',
          }}
        >
          {/* Collapsed circle trigger (icon ONLY — no text, no chevron) */}
          <button
            ref={circleBtnRef}
            type="button"
            tabIndex={expanded ? -1 : 0}
            data-testid="match-server-btn"
            aria-label="Switch match server"
            onClick={(e) => {
              e.stopPropagation();
              if (!expandedRef.current) {
                expandMenu();
              } else {
                collapseToCircle(true);
              }
            }}
            onMouseEnter={() => {
              if (!expandedRef.current && visibleRef.current) {
                setCircleFocused(true);
                resetAutoHide();
              }
            }}
            onMouseLeave={() => {
              if (!expandedRef.current) {
                setCircleFocused(false);
              }
            }}
            className="absolute bottom-0 left-0 flex h-[3rem] w-[3rem] items-center justify-center border-0 bg-transparent p-0 outline-none"
            style={{ opacity: 1 }}
          >
            <span
              ref={glyphRef}
              aria-hidden="true"
              className="zen-server-glyph block h-[1.4375rem] w-[1.4375rem]"
              style={{ backgroundColor: COL_GLYPH_REST }}
            />
          </button>

          {/* Expanded single-morph server menu */}
          <div
            ref={menuRef}
            data-testid="match-server-menu"
            className="absolute bottom-0 left-0 overflow-hidden"
            style={{
              opacity: 0,
              pointerEvents: 'none',
            }}
          >
            <div
              ref={listRef}
              className="zen-scroll h-full w-full p-[0.4375rem]"
              role="menu"
              aria-label="Match servers"
            >
              {servers.map((srv, idx) => {
                const isSelected = srv.id === activeServerKey;
                const isFocused = expanded && focusedRowIdx === idx;
                const bg = isFocused ? '#2E2412' : isSelected ? '#242014' : 'transparent';
                const borderColor = isFocused ? '#D4AF37' : 'transparent';
                const dotColor = isFocused ? '#FFE27A' : isSelected ? '#D4AF37' : '#5A5750';
                const textColor = isSelected ? '#FFE27A' : '#F4F1EA';
                return (
                  <button
                    key={srv.id}
                    ref={(el) => {
                      rowRefs.current[idx] = el;
                    }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    tabIndex={expanded ? 0 : -1}
                    data-match-server-row="true"
                    data-selected={isSelected ? 'true' : 'false'}
                    data-row-focused={isFocused ? 'true' : 'false'}
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePickServer(srv);
                    }}
                    onMouseEnter={() => {
                      if (expandedRef.current) {
                        focusRowAt(idx);
                        resetAutoHide();
                      }
                    }}
                    className="flex h-[2.875rem] w-full items-center rounded-[0.6875rem] border border-solid px-[0.75rem] text-left outline-none"
                    style={{
                      backgroundColor: bg,
                      borderColor,
                      borderWidth: isFocused ? '1.2px' : '1px',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="h-[0.375rem] w-[0.375rem] shrink-0 rounded-full"
                      style={{
                        backgroundColor: dotColor,
                        marginRight: '0.625rem',
                      }}
                    />
                    <span
                      className={`font-arabic min-w-0 flex-1 truncate text-[0.8125rem] ${
                        isSelected ? 'font-bold' : 'font-medium'
                      }`}
                      style={{ color: textColor }}
                    >
                      {rowLabels[idx]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }
);

MatchServerOverlay.displayName = 'MatchServerOverlay';
