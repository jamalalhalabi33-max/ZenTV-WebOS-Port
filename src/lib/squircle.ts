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
  const w = Math.max(0, right - left);
  const h = Math.max(0, bottom - top);
  if (w <= 0.5 || h <= 0.5) return '';

  const maxSpan = Math.max(0, Math.min(w, h) * 0.495 - 0.5);
  const desiredSpan = Math.max(0, cornerRadiusPx) * 1.528665;
  const p = Math.min(desiredSpan, maxSpan);

  if (p <= 0.5) {
    return `M${left} ${top}L${right} ${top}L${right} ${bottom}L${left} ${bottom}Z`;
  }

  const u = p / 1.528665;
  const c1 = 1.088493 * u;
  const c2 = 0.868407 * u;
  const jx = 0.631494 * u;
  const jy = 0.086229 * u;
  const m1x = 0.372824 * u;
  const m1y = 0.180378 * u;

  const f = (n: number) => n.toFixed(2);

  return [
    `M${f(left + p)} ${f(top)}`,
    `L${f(right - p)} ${f(top)}`,
    `C${f(right - c1)} ${f(top)} ${f(right - c2)} ${f(top)} ${f(right - jx)} ${f(top + jy)}`,
    `C${f(right - m1x)} ${f(top + m1y)} ${f(right - m1y)} ${f(top + m1x)} ${f(right - jy)} ${f(top + jx)}`,
    `C${f(right)} ${f(top + c2)} ${f(right)} ${f(top + c1)} ${f(right)} ${f(top + p)}`,
    `L${f(right)} ${f(bottom - p)}`,
    `C${f(right)} ${f(bottom - c1)} ${f(right)} ${f(bottom - c2)} ${f(right - jy)} ${f(bottom - jx)}`,
    `C${f(right - m1y)} ${f(bottom - m1x)} ${f(right - m1x)} ${f(bottom - m1y)} ${f(right - jx)} ${f(bottom - jy)}`,
    `C${f(right - c2)} ${f(bottom)} ${f(right - c1)} ${f(bottom)} ${f(right - p)} ${f(bottom)}`,
    `L${f(left + p)} ${f(bottom)}`,
    `C${f(left + c1)} ${f(bottom)} ${f(left + c2)} ${f(bottom)} ${f(left + jx)} ${f(bottom - jy)}`,
    `C${f(left + m1x)} ${f(bottom - m1y)} ${f(left + m1y)} ${f(bottom - m1x)} ${f(left + jy)} ${f(bottom - jx)}`,
    `C${f(left)} ${f(bottom - c2)} ${f(left)} ${f(bottom - c1)} ${f(left)} ${f(bottom - p)}`,
    `L${f(left)} ${f(top + p)}`,
    `C${f(left)} ${f(top + c1)} ${f(left)} ${f(top + c2)} ${f(left + jy)} ${f(top + jx)}`,
    `C${f(left + m1y)} ${f(top + m1x)} ${f(left + m1x)} ${f(top + m1y)} ${f(left + jx)} ${f(top + jy)}`,
    `C${f(left + c2)} ${f(top)} ${f(left + c1)} ${f(top)} ${f(left + p)} ${f(top)}`,
    'Z',
  ].join(' ');
}
