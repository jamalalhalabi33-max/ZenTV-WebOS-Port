import React, { useEffect, useMemo, useRef, useState } from 'react';

interface VirtualGridProps<T> {
  items: T[];
  /** Approximate row height in rem units (scales automatically with TV root font-size). */
  rowHeightRem: number;
  /** Row gap in rem units. */
  gapRem?: number;
  /** Returns number of columns for the current container pixel width. */
  getColumns: (containerWidthPx: number) => number;
  /** Unique React key for an item. */
  getItemKey: (item: T, index: number) => string;
  /** Renders a single card inside its grid cell. */
  renderItem: (item: T, index: number) => React.ReactNode;
  /** Optional scroll container ref override; defaults to closest .zen-scroll ancestor. */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  /** Extra rows to render above and below viewport for smooth D-pad & wheel scrolling. */
  overscanRows?: number;
  /** Optional focus-key lookup used to scroll straight to a recalled item before focusing. */
  getFocusKey?: (item: T, index: number) => string;
  initialFocusKey?: string | null;
}

function getRootFontSize(): number {
  if (typeof window === 'undefined') return 16;
  const raw = parseFloat(window.getComputedStyle(document.documentElement).fontSize || '16');
  return Number.isFinite(raw) && raw > 0 ? raw : 16;
}

function findScrollAncestor(el: HTMLElement | null): HTMLElement | null {
  let node = el ? el.parentElement : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.classList.contains('zen-scroll')) return node;
    const oy = window.getComputedStyle(node).overflowY;
    if (oy === 'auto' || oy === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * Zero-dependency, Chromium 68-safe virtualized grid.
 * Keeps only visible rows (+ small overscan) mounted in the DOM so scrolling
 * 5,000 categories or 100,000 channels stays flat O(visible) with zero frame drops.
 */
export function VirtualGrid<T>({
  items,
  rowHeightRem,
  gapRem = 0.875,
  getColumns,
  getItemKey,
  renderItem,
  scrollContainerRef,
  overscanRows = 2,
  getFocusKey,
  initialFocusKey,
}: VirtualGridProps<T>): React.ReactElement {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState(() => ({
    width: 1000,
    viewportHeight: 720,
    scrollTop: 0,
    offsetTop: 0,
    rootPx: 16,
  }));
  const scrolledToInitialRef = useRef<string | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const scroller = (scrollContainerRef && scrollContainerRef.current) || findScrollAncestor(wrapper);
    let rafId: number | null = null;

    const measure = () => {
      rafId = null;
      const rootPx = getRootFontSize();
      const width = wrapper.clientWidth || (scroller ? scroller.clientWidth : window.innerWidth);
      const viewportHeight = scroller ? scroller.clientHeight : window.innerHeight;
      const scrollTop = scroller ? scroller.scrollTop : window.scrollY || 0;
      let offsetTop = 0;
      if (scroller) {
        const wRect = wrapper.getBoundingClientRect();
        const sRect = scroller.getBoundingClientRect();
        offsetTop = wRect.top - sRect.top + scrollTop;
      }
      setMetrics((prev) => {
        if (
          prev.width === width &&
          prev.viewportHeight === viewportHeight &&
          Math.abs(prev.scrollTop - scrollTop) < 1 &&
          Math.abs(prev.offsetTop - offsetTop) < 1 &&
          prev.rootPx === rootPx
        ) {
          return prev;
        }
        return { width, viewportHeight, scrollTop, offsetTop, rootPx };
      });
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measure);
    };

    measure();
    if (scroller) {
      scroller.addEventListener('scroll', schedule, { passive: true });
    }
    window.addEventListener('resize', schedule, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (scroller) {
        scroller.removeEventListener('scroll', schedule);
      }
      window.removeEventListener('resize', schedule);
    };
  }, [scrollContainerRef, items.length]);

  const cols = Math.max(1, getColumns(metrics.width));
  const rowHeightPx = rowHeightRem * metrics.rootPx;
  const gapPx = gapRem * metrics.rootPx;
  const rowPitch = rowHeightPx + gapPx;
  const totalRows = Math.ceil(items.length / cols);
  const totalHeight = totalRows > 0 ? totalRows * rowHeightPx + (totalRows - 1) * gapPx : 0;

  // Scroll immediately to recalled Back-navigation item so it mounts before focus lookup
  useEffect(() => {
    if (!initialFocusKey || !getFocusKey || scrolledToInitialRef.current === initialFocusKey) return;
    const wrapper = wrapperRef.current;
    if (!wrapper || items.length === 0) return;
    const idx = items.findIndex((it, i) => getFocusKey(it, i) === initialFocusKey);
    if (idx < 0) return;
    scrolledToInitialRef.current = initialFocusKey;
    const row = Math.floor(idx / cols);
    const scroller = (scrollContainerRef && scrollContainerRef.current) || findScrollAncestor(wrapper);
    if (!scroller) return;
    const targetTop = Math.max(0, metrics.offsetTop + row * rowPitch - scroller.clientHeight * 0.3);
    if (Math.abs(scroller.scrollTop - targetTop) > 40) {
      scroller.scrollTop = targetTop;
    }
  }, [initialFocusKey, getFocusKey, items, cols, rowPitch, metrics.offsetTop, scrollContainerRef]);

  const { startRow, endRow } = useMemo(() => {
    if (totalRows === 0) return { startRow: 0, endRow: -1 };
    const relativeTop = Math.max(0, metrics.scrollTop - metrics.offsetTop);
    const firstVisible = Math.floor(relativeTop / rowPitch);
    const lastVisible = Math.ceil((relativeTop + metrics.viewportHeight) / rowPitch);
    return {
      startRow: Math.max(0, firstVisible - overscanRows),
      endRow: Math.min(totalRows - 1, lastVisible + overscanRows),
    };
  }, [totalRows, metrics.scrollTop, metrics.offsetTop, metrics.viewportHeight, rowPitch, overscanRows]);

  const rows: React.ReactElement[] = [];
  const colWidthPct = 100 / cols;

  for (let r = startRow; r <= endRow; r++) {
    const startIdx = r * cols;
    const endIdx = Math.min(items.length, startIdx + cols);
    const cells: React.ReactElement[] = [];
    for (let i = startIdx; i < endIdx; i++) {
      const item = items[i];
      cells.push(
        <div
          key={getItemKey(item, i)}
          style={{
            width: `${colWidthPct}%`,
            paddingLeft: `${gapPx / 2}px`,
            paddingRight: `${gapPx / 2}px`,
            boxSizing: 'border-box',
          }}
        >
          {renderItem(item, i)}
        </div>
      );
    }

    rows.push(
      <div
        key={`vrow-${r}`}
        style={{
          position: 'absolute',
          top: `${r * rowPitch}px`,
          left: `${-gapPx / 2}px`,
          right: `${-gapPx / 2}px`,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'stretch',
        }}
      >
        {cells}
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      style={{
        position: 'relative',
        width: '100%',
        height: `${totalHeight}px`,
      }}
    >
      {rows}
    </div>
  );
}
