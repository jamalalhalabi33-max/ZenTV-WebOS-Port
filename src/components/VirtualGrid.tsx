import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';

interface VirtualGridProps<T> {
  items: T[];
  /** Approximate row height in rem units (scales automatically with TV root font-size). */
  rowHeightRem: number;
  /** Row gap in rem units. */
  gapRem?: number;
  /** Returns number of columns for the current container width (px and logical dp). */
  getColumns: (containerWidthPx: number, containerWidthDp?: number) => number;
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
 * Separates layout measurement (mount/resize) from scroll reads (`scroller.scrollTop`)
 * so Magic Wheel & rapid D-pad scrolling stay flat O(visible) with zero frame drops.
 */
export function VirtualGrid<T>({
  items,
  rowHeightRem,
  gapRem = 0.875,
  getColumns,
  getItemKey,
  renderItem,
  scrollContainerRef,
  overscanRows = 3,
  getFocusKey,
  initialFocusKey,
}: VirtualGridProps<T>): React.ReactElement {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState(() => ({
    width: typeof window !== 'undefined' ? Math.max(320, window.innerWidth - 260) : 1000,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 720,
    offsetTop: 0,
    rootPx: getRootFontSize(),
  }));
  const [scrollTop, setScrollTop] = useState(0);
  const scrolledToInitialRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const scroller = (scrollContainerRef && scrollContainerRef.current) || findScrollAncestor(wrapper);
    let scrollRafId: number | null = null;
    let resizeRafId: number | null = null;

    const measureLayout = () => {
      resizeRafId = null;
      const rootPx = getRootFontSize();
      const width = wrapper.clientWidth || (scroller ? scroller.clientWidth : window.innerWidth);
      const viewportHeight = scroller ? scroller.clientHeight : window.innerHeight;
      const currentScroll = scroller ? scroller.scrollTop : window.scrollY || 0;
      let offsetTop = 0;
      if (scroller) {
        const wRect = wrapper.getBoundingClientRect();
        const sRect = scroller.getBoundingClientRect();
        offsetTop = wRect.top - sRect.top + currentScroll;
      }
      setLayout((prev) => {
        if (
          prev.width === width &&
          prev.viewportHeight === viewportHeight &&
          Math.abs(prev.offsetTop - offsetTop) < 1 &&
          prev.rootPx === rootPx
        ) {
          return prev;
        }
        return { width, viewportHeight, offsetTop, rootPx };
      });
      setScrollTop((prev) => (Math.abs(prev - currentScroll) < 1 ? prev : currentScroll));
    };

    const readScroll = () => {
      scrollRafId = null;
      const nextScroll = scroller ? scroller.scrollTop : window.scrollY || 0;
      setScrollTop((prev) => (Math.abs(prev - nextScroll) < 1 ? prev : nextScroll));
    };

    const onScroll = () => {
      if (scrollRafId !== null) return;
      scrollRafId = window.requestAnimationFrame(readScroll);
    };

    const onResize = () => {
      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(measureLayout);
    };

    measureLayout();
    if (scroller) {
      scroller.addEventListener('scroll', onScroll, { passive: true });
    }
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      if (scrollRafId !== null) window.cancelAnimationFrame(scrollRafId);
      if (resizeRafId !== null) window.cancelAnimationFrame(resizeRafId);
      if (scroller) {
        scroller.removeEventListener('scroll', onScroll);
      }
      window.removeEventListener('resize', onResize);
    };
  }, [scrollContainerRef, items.length]);

  const widthDp = Math.round((layout.width / Math.max(1, layout.rootPx)) * 16);
  const cols = Math.max(1, getColumns(layout.width, widthDp));
  const rowHeightPx = rowHeightRem * layout.rootPx;
  const gapPx = gapRem * layout.rootPx;
  const rowPitch = rowHeightPx + gapPx;
  const totalRows = Math.ceil(items.length / cols);
  const totalHeight = totalRows > 0 ? totalRows * rowHeightPx + (totalRows - 1) * gapPx : 0;

  // Scroll immediately to recalled Back-navigation item before paint so cards never jump mid-transition
  useLayoutEffect(() => {
    if (!initialFocusKey || !getFocusKey || scrolledToInitialRef.current === initialFocusKey) return;
    const wrapper = wrapperRef.current;
    if (!wrapper || items.length === 0) return;
    const idx = items.findIndex((it, i) => getFocusKey(it, i) === initialFocusKey);
    if (idx < 0) return;
    scrolledToInitialRef.current = initialFocusKey;
    const row = Math.floor(idx / cols);
    const scroller = (scrollContainerRef && scrollContainerRef.current) || findScrollAncestor(wrapper);
    if (!scroller) return;
    const targetTop = Math.max(0, layout.offsetTop + row * rowPitch - scroller.clientHeight * 0.3);
    if (Math.abs(scroller.scrollTop - targetTop) > 24) {
      scroller.scrollTop = targetTop;
      setScrollTop(scroller.scrollTop);
    }
  }, [initialFocusKey, getFocusKey, items, cols, rowPitch, layout.offsetTop, scrollContainerRef]);

  const { startRow, endRow } = useMemo(() => {
    if (totalRows === 0) return { startRow: 0, endRow: -1 };
    const relativeTop = Math.max(0, scrollTop - layout.offsetTop);
    const firstVisible = Math.floor(relativeTop / rowPitch);
    const lastVisible = Math.ceil((relativeTop + layout.viewportHeight) / rowPitch);
    return {
      startRow: Math.max(0, firstVisible - overscanRows),
      endRow: Math.min(totalRows - 1, lastVisible + overscanRows),
    };
  }, [totalRows, scrollTop, layout.offsetTop, layout.viewportHeight, rowPitch, overscanRows]);

  const rows: React.ReactElement[] = [];
  const colWidthPct = 100 / cols;
  const halfGapPx = gapPx / 2;

  for (let r = startRow; r <= endRow; r++) {
    const startIdx = r * cols;
    const endIdx = Math.min(items.length, startIdx + cols);
    const cells: React.ReactElement[] = [];
    for (let i = startIdx; i < endIdx; i++) {
      const item = items[i];
      cells.push(
        <div
          key={getItemKey(item, i)}
          data-virtual-item="true"
          style={{
            width: `${colWidthPct}%`,
            paddingLeft: `${halfGapPx}px`,
            paddingRight: `${halfGapPx}px`,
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
          left: `${-halfGapPx}px`,
          right: `${-halfGapPx}px`,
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
