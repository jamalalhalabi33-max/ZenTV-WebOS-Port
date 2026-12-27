import React from 'react';

export interface ZenIconProps {
  className?: string;
}

/** 1:1 Home nav icon (ic_nav_home.xml) */
export const ZenHomeIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5625rem] w-[1.5625rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M4,19V10c0,-0.63 0.29,-1.23 0.78,-1.61l6,-4.71c0.72,-0.57 1.72,-0.57 2.44,0l6,4.71C19.71,8.77 20,9.37 20,10v9c0,1.1 -0.9,2 -2,2h-3c-0.55,0 -1,-0.45 -1,-1v-6c0,-0.55 -0.45,-1 -1,-1h-2c-0.55,0 -1,0.45 -1,1v6c0,0.55 -0.45,1 -1,1H6c-1.1,0 -2,-0.9 -2,-2z" />
  </svg>
);

/** 1:1 Favorites heart nav icon (ic_nav_favorites.xml) */
export const ZenFavoritesIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5625rem] w-[1.5625rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12,20.32c-0.31,0 -0.61,-0.11 -0.86,-0.32C6.02,15.42 2,12.14 2,8.4 2,5.36 4.42,3 7.5,3c1.74,0 3.41,0.81 4.5,2.09C13.09,3.81 14.76,3 16.5,3 19.58,3 22,5.36 22,8.4c0,3.74 -4.02,7.02 -9.14,11.6 -0.25,0.21 -0.55,0.32 -0.86,0.32z" />
  </svg>
);

/** 1:1 Matches football nav & crest placeholder icon (ic_nav_matches.xml) */
export const ZenMatchesIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5625rem] w-[1.5625rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" clipRule="evenodd" aria-hidden="true" className={className}>
    <path d="M12,2C6.48,2 2,6.48 2,12s4.48,10 10,10 10,-4.48 10,-10S17.52,2 12,2zM13,5.3l1.35,-0.95c1.82,0.56 3.37,1.76 4.38,3.34l-0.39,1.34 -1.35,0.46L13,6.7V5.3zM9.65,4.35L11,5.3v1.4L7.01,9.49 5.66,9.03 5.27,7.69c1.01,-1.58 2.56,-2.78 4.38,-3.34zM7.08,17.11l-1.14,0.1C4.73,15.81 4,13.99 4,12c0,-0.12 0.01,-0.23 0.02,-0.35l1,-0.73L6.4,11.4l1.46,4.34 -0.78,1.37zM14.5,19.59c-0.79,0.26 -1.63,0.41 -2.5,0.41s-1.71,-0.15 -2.5,-0.41l-0.69,-1.49 0.64,-1.1h5.11l0.64,1.1 -0.7,1.49zM14.27,15H9.73l-1.35,-4.02L12,8.44l3.63,2.54L14.27,15zM18.06,17.21l-1.14,-0.1 -0.79,-1.37 1.46,-4.34 1.39,-0.47 1,0.73C19.99,11.77 20,11.88 20,12c0,1.99 -0.73,3.81 -1.94,5.21z" />
  </svg>
);

/** 1:1 Settings gear nav icon (ic_nav_settings.xml) */
export const ZenSettingsIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5625rem] w-[1.5625rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M19.14,12.94c0.04,-0.3 0.06,-0.61 0.06,-0.94 0,-0.32 -0.02,-0.64 -0.07,-0.94l2.03,-1.58c0.18,-0.14 0.23,-0.41 0.12,-0.61l-1.92,-3.32c-0.12,-0.22 -0.37,-0.29 -0.59,-0.22l-2.39,0.96c-0.5,-0.38 -1.03,-0.7 -1.62,-0.94L14.4,2.81c-0.04,-0.24 -0.24,-0.41 -0.48,-0.41h-3.84c-0.24,0 -0.43,0.17 -0.47,0.41L9.25,5.35c-0.59,0.24 -1.13,0.57 -1.62,0.94L5.24,5.33c-0.22,-0.08 -0.47,0 -0.59,0.22L2.74,8.87c-0.12,0.21 -0.08,0.47 0.12,0.61l2.03,1.58c-0.05,0.3 -0.09,0.63 -0.09,0.94s0.02,0.64 0.07,0.94l-2.03,1.58c-0.18,0.14 -0.23,0.41 -0.12,0.61l1.92,3.32c0.12,0.22 0.37,0.29 0.59,0.22l2.39,-0.96c0.5,0.38 1.03,0.7 1.62,0.94l0.36,2.54c0.05,0.24 0.24,0.41 0.48,0.41h3.84c0.24,0 0.44,-0.17 0.47,-0.41l0.36,-2.54c0.59,-0.24 1.13,-0.56 1.62,-0.94l2.39,0.96c0.22,0.08 0.47,0 0.59,-0.22l1.92,-3.32c0.12,-0.22 0.07,-0.47 -0.12,-0.61l-2.01,-1.58zM12,15.6c-1.98,0 -3.6,-1.62 -3.6,-3.6s1.62,-3.6 3.6,-3.6 3.6,1.62 3.6,3.6 -1.62,3.6 -3.6,3.6z" />
  </svg>
);

/** 1:1 Stalker Server Icon (ic_nav_stalker.xml) */
export const ZenStalkerIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5rem] w-[1.5rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M19,13H5c-1.1,0 -2,0.9 -2,2v4c0,1.1 0.9,2 2,2h14c1.1,0 2,-0.9 2,-2v-4c0,-1.1 -0.9,-2 -2,-2zM7,19c-1.1,0 -2,-0.9 -2,-2s0.9,-2 2,-2 2,0.9 2,2 -0.9,2 -2,2zM19,3H5C3.9,3 3,3.9 3,5v4c0,1.1 0.9,2 2,2h14c1.1,0 2,-0.9 2,-2V5c0,-1.1 -0.9,-2 -2,-2zM7,9C5.9,9 5,8.1 5,7s0.9,-2 2,-2 2,0.9 2,2 -0.9,2 -2,2z" />
  </svg>
);

/** 1:1 Add Plus Icon (ic_add.xml) */
export const ZenAddIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.5rem] w-[1.5rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M11,13H6c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1h5V6c0,-0.55 0.45,-1 1,-1s1,0.45 1,1v5h5c0.55,0 1,0.45 1,1s-0.45,1 -1,1h-5v5c0,0.55 -0.45,1 -1,1s-1,-0.45 -1,-1v-5z" />
  </svg>
);

/** 1:1 Search Icon (ic_search.xml) */
export const ZenSearchIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M15.5,14h-0.79l-0.28,-0.27c1.2,-1.4 1.82,-3.31 1.48,-5.34 -0.47,-2.78 -2.79,-5 -5.59,-5.34 -4.23,-0.52 -7.79,3.04 -7.27,7.27 0.34,2.8 2.56,5.12 5.34,5.59 2.03,0.34 3.94,-0.28 5.34,-1.48l0.27,0.28v0.79l4.25,4.25c0.41,0.41 1.08,0.41 1.49,0s0.41,-1.08 0,-1.49L15.5,14zM9.5,14C7.01,14 5,11.99 5,9.5S7.01,5 9.5,5 14,7.01 14,9.5 11.99,14 9.5,14z" />
  </svg>
);

/** 1:1 Back Arrow Icon (ic_back.xml) */
export const ZenBackIcon: React.FC<ZenIconProps> = ({ className = 'h-[1rem] w-[1rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M19,11H7.83l4.88,-4.88c0.39,-0.39 0.39,-1.03 0,-1.42s-1.02,-0.39 -1.41,0l-6.59,6.59c-0.39,0.39 -0.39,1.02 0,1.41l6.59,6.59c0.39,0.39 1.02,0.39 1.41,0s0.39,-1.02 0,-1.41L7.83,13H19c0.55,0 1,-0.45 1,-1s-0.45,-1 -1,-1z" />
  </svg>
);

/** 1:1 Chevron Right Icon (ic_chevron_right.xml) */
export const ZenChevronRightIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M9.29,6.71c-0.39,0.39 -0.39,1.02 0,1.41L13.17,12l-3.88,3.88c-0.39,0.39 -0.39,1.02 0,1.41 0.39,0.39 1.02,0.39 1.41,0l4.59,-4.59c0.39,-0.39 0.39,-1.02 0,-1.41L10.7,6.7c-0.38,-0.38 -1.02,-0.38 -1.41,0.01z" />
  </svg>
);

/** 1:1 Close X Icon (ic_close.xml) */
export const ZenCloseIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M18.3,5.71c-0.39,-0.39 -1.02,-0.39 -1.41,0L12,10.59 7.11,5.7c-0.39,-0.39 -1.02,-0.39 -1.41,0 -0.39,0.39 -0.39,1.02 0,1.41L10.59,12 5.7,16.89c-0.39,0.39 -0.39,1.02 0,1.41 0.39,0.39 1.02,0.39 1.41,0L12,13.41l4.89,4.89c0.39,0.39 1.02,0.39 1.41,0 0.39,-0.39 0.39,-1.02 0,-1.41L13.41,12l4.89,-4.89c0.38,-0.38 0.38,-1.02 0,-1.4z" />
  </svg>
);

/** 1:1 Refresh Icon (ic_refresh.xml) */
export const ZenRefreshIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.375rem] w-[1.375rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12,20q-3.35,0 -5.675,-2.325T4,12q0,-3.35 2.325,-5.675T12,4q1.725,0 3.3,0.712T18,6.75V5q0,-0.425 0.288,-0.712T19,4q0.425,0 0.713,0.288T20,5v5q0,0.425 -0.288,0.713T19,11h-5q-0.425,0 -0.712,-0.288T13,10q0,-0.425 0.288,-0.712T14,9h3.2q-0.8,-1.4 -2.187,-2.2T12,6Q9.5,6 7.75,7.75T6,12q0,2.5 1.75,4.25T12,18q1.925,0 3.475,-1.1T17.65,14.1q0.15,-0.5 0.575,-0.8t0.925,-0.25q0.6,0.05 0.9,0.525t0.15,1.025q-0.9,2.5 -3.05,4T12,20z" />
  </svg>
);

/** 1:1 Star Filled Icon (ic_star_filled.xml) */
export const ZenStarFilledIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12,17.27l4.15,2.51c0.76,0.46 1.69,-0.22 1.49,-1.08l-1.1,-4.72 3.67,-3.18c0.67,-0.58 0.31,-1.68 -0.57,-1.75l-4.83,-0.41 -1.89,-4.46c-0.34,-0.81 -1.5,-0.81 -1.84,0L9.19,8.63 4.36,9.04c-0.88,0.07 -1.24,1.17 -0.57,1.75l3.67,3.18 -1.1,4.72c-0.2,0.86 0.73,1.54 1.49,1.08l4.15,-2.5z" />
  </svg>
);

/** 1:1 Delete Trash Icon (ic_delete.xml) */
export const ZenDeleteIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M6,19c0,1.1 0.9,2 2,2h8c1.1,0 2,-0.9 2,-2V9c0,-1.1 -0.9,-2 -2,-2H8c-1.1,0 -2,0.9 -2,2v10zM18,4h-2.5l-0.71,-0.71c-0.18,-0.18 -0.44,-0.29 -0.7,-0.29H9.91c-0.26,0 -0.52,0.11 -0.7,0.29L8.5,4H6c-0.55,0 -1,0.45 -1,1s0.45,1 1,1h12c0.55,0 1,-0.45 1,-1s-0.45,-1 -1,-1z" />
  </svg>
);

/** 1:1 Edit Pencil Icon (ic_edit.xml) */
export const ZenEditIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M3,17.25V21h3.75L17.81,9.94l-3.75,-3.75L3,17.25zM20.71,7.04c0.39,-0.39 0.39,-1.02 0,-1.41l-2.34,-2.34c-0.39,-0.39 -1.02,-0.39 -1.41,0l-1.83,1.83 3.75,3.75 1.83,-1.83z" />
  </svg>
);

/** 1:1 Folder Icon (ic_folder.xml) */
export const ZenFolderIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M10.59,4.59C10.21,4.21 9.7,4 9.17,4H4c-1.1,0 -1.99,0.9 -1.99,2L2,18c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V8c0,-1.1 -0.9,-2 -2,-2h-8l-1.41,-1.41z" />
  </svg>
);

/** 1:1 Live TV Section Icon (ic_stalker_live.xml — inverted 960x960 path transformed cleanly) */
export const ZenStalkerLiveIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.875rem] w-[1.875rem]' }) => (
  <svg viewBox="0 0 960 960" fill="currentColor" aria-hidden="true" className={className}>
    <g transform="translate(0,960)">
      <path d="M160-80q-33 0-56.5-23.5T80-160v-400q0-33 23.5-56.5T160-640h640q33 0 56.5 23.5T880-560v400q0 33-23.5 56.5T800-80H160Zm271-141 184-122q9-6 9-17t-9-17L431-499q-10-7-20.5-1.5T400-483v246q0 12 10.5 17.5T431-221ZM200-680q-17 0-28.5-11.5T160-720q0-17 11.5-28.5T200-760h560q17 0 28.5 11.5T800-720q0 17-11.5 28.5T760-680H200Zm120-120q-17 0-28.5-11.5T280-840q0-17 11.5-28.5T320-880h320q17 0 28.5 11.5T680-840q0 17-11.5 28.5T640-800H320Z" />
    </g>
  </svg>
);

/** 1:1 VOD Movies Section Icon (ic_stalker_movies.xml) */
export const ZenStalkerMoviesIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.875rem] w-[1.875rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M4,4L5.63,7.25Q5.8,7.6 6.13,7.8T6.83,8Q7.58,8 7.98,7.36Q8.38,6.72 8.03,6.05L7,4H9l1.63,3.25Q10.8,7.6 11.13,7.8T11.83,8q0.75,0 1.15,-0.64q0.4,-0.64 0.05,-1.31L12,4h2l1.63,3.25Q15.8,7.6 16.13,7.8T16.83,8q0.75,0 1.15,-0.64q0.4,-0.64 0.05,-1.31L17,4h3q0.83,0 1.41,0.59Q22,5.18 22,6V18q0,0.82 -0.59,1.41T20,20H4Q3.18,20 2.59,19.41T2,18V6Q2,5.18 2.59,4.59T4,4Z" />
  </svg>
);

/** 1:1 Settings Start Screen Tune Icon (ic_tune.xml) */
export const ZenTuneIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M3,18c0,0.55 0.45,1 1,1h5v-2H4c-0.55,0 -1,0.45 -1,1zM3,6c0,0.55 0.45,1 1,1h9V5H4c-0.55,0 -1,0.45 -1,1zM13,20v-1h7c0.55,0 1,-0.45 1,-1s-0.45,-1 -1,-1h-7v-1c0,-0.55 -0.45,-1 -1,-1s-1,0.45 -1,1v4c0,0.55 0.45,1 1,1s1,-0.45 1,-1zM7,10v1H4c-0.55,0 -1,0.45 -1,1s0.45,1 1,1h3v1c0,0.55 0.45,1 1,1s1,-0.45 1,-1v-4c0,-0.55 -0.45,-1 -1,-1s-1,0.45 -1,1zM21,12c0,-0.55 -0.45,-1 -1,-1h-9v2h9c0.55,0 1,-0.45 1,-1zM16,9c0.55,0 1,-0.45 1,-1V7h3c0.55,0 1,-0.45 1,-1s-0.45,-1 -1,-1h-3V4c0,-0.55 -0.45,-1 -1,-1s-1,0.45 -1,1v4c0,0.55 0.45,1 1,1z" />
  </svg>
);

/** 1:1 HLS Badge Icon (ic_hls.xml) */
export const ZenHlsIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M3,14.25V9.75Q3,9.42 3.21,9.21T3.75,9Q4.08,9 4.29,9.21T4.5,9.75V11h2V9.75Q6.5,9.42 6.71,9.21T7.25,9Q7.58,9 7.79,9.21T8,9.75v4.5q0,0.32 -0.21,0.54T7.25,15t-0.54,-0.21T6.5,14.25V12.5h-2v1.75q0,0.32 -0.21,0.54T3.75,15t-0.54,-0.21T3,14.25Zm7,0V9.75Q10,9.42 10.21,9.21T10.75,9t0.54,0.21T11.5,9.75V13.5h1.75q0.33,0 0.54,0.21Q14,13.93 14,14.25t-0.21,0.54T13.25,15h-2.5q-0.32,0 -0.54,-0.21T10,14.25Zm6.5,0.75q-0.43,0 -0.71,-0.29T15.5,14V13.5q0,-0.2 0.15,-0.35T16,13h0.5q0.2,0 0.35,0.15T17,13.5h2v-1H16.5q-0.43,0 -0.71,-0.29Q15.5,11.93 15.5,11.5V10q0,-0.43 0.29,-0.71T16.5,9h3q0.43,0 0.71,0.29T20.5,10v0.5q0,0.2 -0.15,0.35T20,11h-0.5q-0.2,0 -0.35,-0.15T19,10.5H17v1h2.5q0.43,0 0.71,0.29T20.5,12.5V14q0,0.42 -0.29,0.71T19.5,15h-3Z" />
  </svg>
);

/** 1:1 Stalkerhek LAN Icon (ic_lan.xml) */
export const ZenLanIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M3,20V17Q3,16.18 3.59,15.59T5,15H6V13Q6,12.18 6.59,11.59T8,11h3V9H10Q9.18,9 8.59,8.41T8,7V4Q8,3.17 8.59,2.59T10,2h4q0.83,0 1.41,0.59T16,4V7q0,0.82 -0.59,1.41T14,9H13v2h3q0.82,0 1.41,0.59Q18,12.18 18,13v2h1q0.83,0 1.41,0.59T21,17v3q0,0.82 -0.59,1.41T19,22H15q-0.82,0 -1.41,-0.59T13,20V17q0,-0.82 0.59,-1.41T15,15h1V13H8v2H9q0.83,0 1.41,0.59T11,17v3q0,0.82 -0.59,1.41T9,22H5Q4.18,22 3.59,21.41T3,20Z" />
  </svg>
);

/** 1:1 Tokenless Playback Key-Off Icon (ic_key_off.xml) */
export const ZenKeyOffIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M11.15,9.5H20.8Q21.45,9.5 21.85,9.95T22.25,11.1V12.6Q22.25,13.25 21.82,13.65T20.75,14.05H20.1V15.4Q20.1,16.05 19.65,16.45T18.55,16.85Q17.95,16.85 17.55,16.45T17.15,15.4V14.05H15.7L11.15,9.5Z"
      fill="currentColor"
    />
    <path
      d="M4.25,7.05A5.25,5.25 0 1 0 11.75,14.55L9.0,11.8A1.85,1.85 0 1 1 6.75,9.55L4.25,7.05Z"
      fill="currentColor"
      fillRule="evenodd"
    />
    <path
      d="M3.1,3.1L20.9,20.9"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2"
      fill="none"
    />
  </svg>
);

/** 1:1 Settings Video Camera Icon (ic_settings_video_camera.xml) */
export const ZenVideoCameraIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.25rem] w-[1.25rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M10.28,22Q9.85,22,9.53,21.73T9.15,21.03L8.85,18.8Q8.53,18.68,8.24,18.5T7.68,18.13L6.13,18.77Q5.5,19.05,4.88,18.83T3.9,18.02L2.73,15.98Q2.38,15.4,2.53,14.75T3.2,13.68l1.33,-1Q4.5,12.5,4.5,12.34q0,-0.16,0,-0.34t0,-0.34T4.53,11.33l-1.33,-1Q2.68,9.9,2.53,9.25T2.73,8.02L3.9,5.97Q4.25,5.4,4.88,5.18T6.13,5.22L7.68,5.88Q7.95,5.68,8.25,5.5T8.85,5.2L9.05,3.55Q9.13,2.88,9.63,2.44T10.8,2h2.4q0.67,0,1.17,0.44t0.58,1.11l0.2,1.65q0.33,0.13,0.61,0.3t0.56,0.38l1.5,-0.65Q18.45,4.95,19.09,5.18t0.99,0.8l1.17,2.05Q21.6,8.6,21.46,9.25T20.8,10.33L19.13,11.6q-0.27,0.2,-0.56,0.3Q18.28,12,17.93,12H15.58q0,-1.45,-1.04,-2.48T12.05,8.5q-1.47,0,-2.49,1.01T8.55,12q0,1.2,0.69,2.1T11,15.35v5.8q0,0.35,-0.2,0.6T10.28,22ZM20,22H14q-0.42,0,-0.71,-0.29Q13,21.43,13,21V15q0,-0.43,0.29,-0.71T14,14h6q0.43,0,0.71,0.29T21,15v2l1.58,-1.58Q22.7,15.3,22.85,15.36T23,15.6v4.8q0,0.18,-0.15,0.24T22.58,20.58L21,19v2q0,0.43,-0.29,0.71T20,22Z" />
  </svg>
);

/** 1:1 Player Play / Pause / Rew10 / Ffwd10 Icons */
export const ZenPlayIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.375rem] w-[1.375rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M8,6.82v10.36c0,0.79 0.87,1.27 1.54,0.84l8.14,-5.18c0.62,-0.39 0.62,-1.29 0,-1.69L9.54,5.98C8.87,5.55 8,6.03 8,6.82z" />
  </svg>
);

export const ZenPauseIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.375rem] w-[1.375rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M8,19c1.1,0 2,-0.9 2,-2V7c0,-1.1 -0.9,-2 -2,-2s-2,0.9 -2,2v10c0,1.1 0.9,2 2,2zM14,7v10c0,1.1 0.9,2 2,2s2,-0.9 2,-2V7c0,-1.1 -0.9,-2 -2,-2s-2,0.9 -2,2z" />
  </svg>
);

export const ZenRew10Icon: React.FC<ZenIconProps> = ({ className = 'h-[1.5rem] w-[1.5rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M11.99,5V1.8c0,-0.4 -0.48,-0.6 -0.77,-0.32L6.96,5.58c-0.19,0.18 -0.19,0.48 0,0.66l4.26,4.1c0.29,0.28 0.77,0.08 0.77,-0.32V7c3.31,0 6,2.69 6,6s-2.69,6 -6,6 -6,-2.69 -6,-6h-2c0,4.42 3.58,8 8,8s8,-3.58 8,-8 -3.58,-8 -8,-8z" />
    <path d="M10.45,15.8c-0.41,0 -0.75,-0.34 -0.75,-0.75v-2.7l-0.63,0.42c-0.31,0.21 -0.73,0.12 -0.94,-0.19s-0.12,-0.73 0.19,-0.94l1.55,-1.04c0.22,-0.15 0.51,-0.16 0.74,-0.03 0.24,0.13 0.39,0.38 0.39,0.65v3.83c0,0.41 -0.34,0.75 -0.75,0.75zM14.35,15.9c-1.35,0 -2.15,-1.05 -2.15,-2.7s0.8,-2.7 2.15,-2.7 2.15,1.05 2.15,2.7 -0.8,2.7 -2.15,2.7zM14.35,14.62c0.56,0 0.85,-0.5 0.85,-1.42s-0.29,-1.42 -0.85,-1.42 -0.85,0.5 -0.85,1.42 0.29,1.42 0.85,1.42z" />
  </svg>
);

export const ZenFfwd10Icon: React.FC<ZenIconProps> = ({ className = 'h-[1.5rem] w-[1.5rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12.01,5V1.8c0,-0.4 0.48,-0.6 0.77,-0.32l4.26,4.1c0.19,0.18 0.19,0.48 0,0.66l-4.26,4.1c-0.29,0.28 -0.77,0.08 -0.77,-0.32V7c-3.31,0 -6,2.69 -6,6s2.69,6 6,6 6,-2.69 6,-6h2c0,4.42 -3.58,8 -8,8s-8,-3.58 -8,-8 3.58,-8 8,-8z" />
    <path d="M10.45,15.8c-0.41,0 -0.75,-0.34 -0.75,-0.75v-2.7l-0.63,0.42c-0.31,0.21 -0.73,0.12 -0.94,-0.19s-0.12,-0.73 0.19,-0.94l1.55,-1.04c0.22,-0.15 0.51,-0.16 0.74,-0.03 0.24,0.13 0.39,0.38 0.39,0.65v3.83c0,0.41 -0.34,0.75 -0.75,0.75zM14.35,15.9c-1.35,0 -2.15,-1.05 -2.15,-2.7s0.8,-2.7 2.15,-2.7 2.15,1.05 2.15,2.7 -0.8,2.7 -2.15,2.7zM14.35,14.62c0.56,0 0.85,-0.5 0.85,-1.42s-0.29,-1.42 -0.85,-1.42 -0.85,0.5 -0.85,1.42 0.29,1.42 0.85,1.42z" />
  </svg>
);

/** 1:1 VOD Audio Track Icon (ic_audio_track.xml) */
export const ZenAudioTrackIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12,3c-0.55,0 -1,0.45 -1,1v8.26c-0.61,-0.35 -1.34,-0.51 -2.1,-0.4 -1.42,0.2 -2.57,1.34 -2.79,2.76C5.76,16.82 7.46,18.7 9.61,18.7c1.89,0 3.39,-1.52 3.39,-3.4V7h3c1.1,0 2,-0.9 2,-2s-0.9,-2 -2,-2h-4z" />
  </svg>
);

/** 1:1 VOD Subtitles Icon (ic_subtitles.xml) */
export const ZenSubtitlesIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M20,4H4c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2zM5,12h2c0.55,0 1,0.45 1,1s-0.45,1 -1,1H5c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1zM13,18H5c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1h8c0.55,0 1,0.45 1,1s-0.45,1 -1,1zM19,18h-2c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1h2c0.55,0 1,0.45 1,1s-0.45,1 -1,1zM19,14h-8c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1h8c0.55,0 1,0.45 1,1s-0.45,1 -1,1z" />
  </svg>
);

/** Crisp PNG asset wrappers exported directly from ZenTV drawable-xxxhdpi */
export const ZenPlaylistsPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.375rem] w-[1.375rem]' }) => (
  <img src="./icons/ic_nav_playlists.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenChangeUrlPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_change_url.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenCopyLinkPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_copy_link.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenRenamePngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_fav_rename.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenImageEditPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_image_edit.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenMoveCategoryPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_move_category.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenMoveOutPngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_move_out.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);

export const ZenPalettePngIcon: React.FC<ZenIconProps> = ({ className = 'h-[1.125rem] w-[1.125rem]' }) => (
  <img src="./icons/ic_palette.png" alt="" aria-hidden="true" draggable={false} className={`select-none object-contain ${className}`} />
);
