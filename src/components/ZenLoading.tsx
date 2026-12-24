import React from 'react';
import { ZenMatchesIcon } from './ZenIcons';

/**
 * Exact 1:1 port of ZenTV `layout_matches_skeleton`:
 * 72dp x 72dp Obsidian Gold icon box (`bg_settings_icon_box`) centered in viewport
 * with the 38dp x 38dp gold football spinning via `MatchesBallSpinInterpolator`
 * (fastest kick 0..30%, tapering 30..60%, slow glide 60..100%, 1000ms loop).
 */
export const ZenMatchesLoading: React.FC = () => (
  <div
    className="flex h-full min-h-[16rem] flex-col items-center justify-center p-[1.5rem]"
    role="status"
    aria-label="Loading matches"
  >
    <div className="zen-icon-chip flex h-[4.5rem] w-[4.5rem] items-center justify-center">
      <ZenMatchesIcon className="zen-matches-ball-spin h-[2.375rem] w-[2.375rem] text-[#D4AF37]" />
    </div>
  </div>
);

/**
 * Exact 1:1 port of ZenTV `progress_loading` horizontal indeterminate gold bar (3dp).
 * Uses GPU compositor-only `transform: translate3d()` with zero layout thrash.
 */
export const ZenProgressBar: React.FC<{ active: boolean; className?: string }> = ({
  active,
  className = '',
}) => (
  <div
    aria-hidden={!active}
    className={`zen-progress-track h-[0.1875rem] w-full shrink-0 overflow-hidden rounded-full ${
      active ? 'opacity-100' : 'opacity-0'
    } ${className}`}
  >
    {active && <div className="zen-progress-bar h-full w-1/3 rounded-full bg-[#D4AF37]" />}
  </div>
);

/**
 * Exact 1:1 port of ZenTV `bg_skeleton_card.xml` placeholder cards:
 * #1E1C18 fill, #2C2822 1px border, 14dp (0.875rem) radius, gentle opacity pulse.
 */
export const ZenSkeletonCards: React.FC<{
  count?: number;
  columnsClass?: string;
  heightClass?: string;
  gapClass?: string;
  label?: string;
}> = ({
  count = 6,
  columnsClass = 'grid-cols-2',
  heightClass = 'h-[4.25rem]',
  gapClass = 'gap-[0.625rem]',
  label = 'Loading',
}) => (
  <div
    className={`grid ${columnsClass} ${gapClass}`}
    role="status"
    aria-label={label}
  >
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className={`zen-skeleton-card w-full ${heightClass}`}
        style={{ animationDelay: `${(idx % 3) * 110}ms` }}
      />
    ))}
  </div>
);

/**
 * Lightweight inline 3-dot gold loading pulse (no circular spinner) for modal buttons.
 */
export const ZenInlineDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`inline-flex items-center ${className}`} aria-hidden="true">
    <span className="zen-dot h-[0.3125rem] w-[0.3125rem] rounded-full bg-current" />
    <span className="zen-dot zen-dot-2 ml-[0.25rem] h-[0.3125rem] w-[0.3125rem] rounded-full bg-current" />
    <span className="zen-dot zen-dot-3 ml-[0.25rem] h-[0.3125rem] w-[0.3125rem] rounded-full bg-current" />
  </span>
);
