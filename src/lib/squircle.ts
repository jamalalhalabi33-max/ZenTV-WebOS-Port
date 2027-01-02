/**
 * Exact 1:1 port of ZenTV `FavoriteCategoryPalette.buildContinuousRoundedRectPath`
 * interpolating smoothly from a standard circular rounded corner (`smoothing = 0`)
 * to Apple's iOS continuous squircle (`smoothing = 1`).
 */
export function buildContinuousRoundedRectPath(
  left: number,
  top: number,
  right: number,
  bottom: number,
  cornerRadiusPx: number,
  smoothing: number
): string {
  const w = Math.max(0, right - left);
  const h = Math.max(0, bottom - top);
  if (w <= 0.5 || h <= 0.5) return '';

  const s = Math.max(0, Math.min(1, smoothing));
  const pRatio = 1.0 + (1.528665 - 1.0) * s;
  const c1Ratio = 0.883349 + (1.088493 - 0.883349) * s;
  const c2xRatio = 0.767596 + (0.868407 - 0.767596) * s;
  const c2yRatio = 0.02041 * (1.0 - s);
  const jxRatio = 0.65798 + (0.631494 - 0.65798) * s;
  const jyRatio = 0.060307 + (0.086229 - 0.060307) * s;
  const m1xRatio = 0.380213 + (0.372824 - 0.380213) * s;
  const m1yRatio = 0.161406 + (0.180378 - 0.161406) * s;

  const maxSpan = Math.max(0, Math.min(w, h) * 0.495 - 0.5);
  const desiredSpan = Math.max(0, cornerRadiusPx) * pRatio;
  const p = Math.min(desiredSpan, maxSpan);

  if (p <= 0.5) {
    return `M${left} ${top}L${right} ${top}L${right} ${bottom}L${left} ${bottom}Z`;
  }

  const u = p / pRatio;
  const c1 = c1Ratio * u;
  const c2x = c2xRatio * u;
  const c2y = c2yRatio * u;
  const jx = jxRatio * u;
  const jy = jyRatio * u;
  const m1x = m1xRatio * u;
  const m1y = m1yRatio * u;

  const f = (n: number) => n.toFixed(2);

  return [
    `M${f(left + p)} ${f(top)}`,
    `L${f(right - p)} ${f(top)}`,
    `C${f(right - c1)} ${f(top)} ${f(right - c2x)} ${f(top + c2y)} ${f(right - jx)} ${f(top + jy)}`,
    `C${f(right - m1x)} ${f(top + m1y)} ${f(right - m1y)} ${f(top + m1x)} ${f(right - jy)} ${f(top + jx)}`,
    `C${f(right - c2y)} ${f(top + c2x)} ${f(right)} ${f(top + c1)} ${f(right)} ${f(top + p)}`,
    `L${f(right)} ${f(bottom - p)}`,
    `C${f(right)} ${f(bottom - c1)} ${f(right - c2y)} ${f(bottom - c2x)} ${f(right - jy)} ${f(bottom - jx)}`,
    `C${f(right - m1y)} ${f(bottom - m1x)} ${f(right - m1x)} ${f(bottom - m1y)} ${f(right - jx)} ${f(bottom - jy)}`,
    `C${f(right - c2x)} ${f(bottom - c2y)} ${f(right - c1)} ${f(bottom)} ${f(right - p)} ${f(bottom)}`,
    `L${f(left + p)} ${f(bottom)}`,
    `C${f(left + c1)} ${f(bottom)} ${f(left + c2x)} ${f(bottom - c2y)} ${f(left + jx)} ${f(bottom - jy)}`,
    `C${f(left + m1x)} ${f(bottom - m1y)} ${f(left + m1y)} ${f(bottom - m1x)} ${f(left + jy)} ${f(bottom - jx)}`,
    `C${f(left + c2y)} ${f(bottom - c2x)} ${f(left)} ${f(bottom - c1)} ${f(left)} ${f(bottom - p)}`,
    `L${f(left)} ${f(top + p)}`,
    `C${f(left)} ${f(top + c1)} ${f(left + c2y)} ${f(top + c2x)} ${f(left + jy)} ${f(top + jx)}`,
    `C${f(left + m1y)} ${f(top + m1x)} ${f(left + m1x)} ${f(top + m1y)} ${f(left + jx)} ${f(top + jy)}`,
    `C${f(left + c2x)} ${f(top + c2y)} ${f(left + c1)} ${f(top)} ${f(left + p)} ${f(top)}`,
    'Z',
  ].join(' ');
}

/**
 * Exact 1:1 port of ZenTV `FavoriteCategoryPalette.buildIosContinuousRoundedRectPath`
 * (Apple iOS CALayerCornerCurve.continuous triple cubic Bézier contour).
 */
export function buildIosSquirclePath(
  left: number,
  top: number,
  right: number,
  bottom: number,
  cornerRadiusPx: number
): string {
  return buildContinuousRoundedRectPath(left, top, right, bottom, cornerRadiusPx, 1.0);
}

/**
 * Exact upstream MatchCardDrawableFactory.kt & MatchesAdapter.kt constants.
 */
export const MATCH_CARD_CORNER_SMOOTHING = 0.2;
export const MATCH_CARD_RADIUS_PORTRAIT_DP = 15.5;
export const MATCH_CARD_RADIUS_TV_DP = 17.0;
export const MATCH_CARD_TV_FOCUS_SCALE = 1.01275;

