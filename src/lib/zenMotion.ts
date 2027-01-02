/**
 * 1:1 port of ZenTV Android's ZenMotion.kt damped spring interpolators & pill timings.
 * Zero allocations during animation frames; 65-entry LUT matches Android exactly.
 * Chromium 68 safe (plain ES2015 math + Float32Array).
 */

const LUT_STEPS = 64;

export class DampedSpringInterpolator {
  private readonly zeta: number;
  private readonly omega0: number;
  private readonly maxAllowed: number;
  private readonly lut: Float32Array;

  constructor(dampingRatio: number, angularFreq: number, maxBounceScale: number) {
    this.zeta = Math.min(1.5, Math.max(0.35, dampingRatio));
    this.omega0 = Math.max(1, angularFreq);
    this.maxAllowed = 1 + maxBounceScale * 0.25;
    this.lut = new Float32Array(LUT_STEPS + 1);

    const rawEnd = this.evaluateRaw(1);
    const norm = Math.abs(rawEnd) > 0.001 ? 1 / rawEnd : 1;
    this.lut[0] = 0;
    for (let i = 1; i < LUT_STEPS; i++) {
      this.lut[i] = this.evaluateRaw(i / LUT_STEPS) * norm;
    }
    this.lut[LUT_STEPS] = 1;
  }

  private evaluateRaw(t: number): number {
    if (t <= 0) return 0;
    const z = this.zeta;
    const w = this.omega0;
    if (z >= 0.999) {
      const e = Math.exp(-w * t);
      return 1 - e * (1 + w * t);
    }
    const sq = Math.sqrt(1 - z * z);
    const wd = w * sq;
    const e = Math.exp(-z * w * t);
    const raw = 1 - e * (Math.cos(wd * t) + (z / sq) * Math.sin(wd * t));
    return raw > this.maxAllowed ? this.maxAllowed : raw;
  }

  getInterpolation(input: number): number {
    if (input <= 0) return 0;
    if (input >= 1) return 1;
    const scaled = input * LUT_STEPS;
    const idx = Math.min(LUT_STEPS - 1, Math.max(0, Math.floor(scaled)));
    const frac = scaled - idx;
    const v0 = this.lut[idx];
    return v0 + (this.lut[idx + 1] - v0) * frac;
  }
}

// Exact ZenMotion.kt singleton interpolators
export const SPRING_APPLE_PILL = new DampedSpringInterpolator(0.84, 18.0, 0.14);
export const SPRING_SNAPPY = new DampedSpringInterpolator(0.85, 13.5, 0.15);

/**
 * Exact Android PathInterpolator(0f, 0f, 0.58f, 1f) (ease-out) using Newton-Raphson.
 */
export function easeOutInterpolator(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // B(t) for P0=(0,0), P1=(0,0), P2=(0.58,1), P3=(1,1)
  // x(t) = 3*(1-t)*t^2*0.58 + t^3 = 1.74*t^2 - 0.74*t^3
  // y(t) = 3*(1-t)*t^2 + t^3 = 3*t^2 - 2*t^3
  let t = x;
  for (let i = 0; i < 6; i++) {
    const t2 = t * t;
    const fx = 1.74 * t2 - 0.74 * t2 * t - x;
    const dfx = 3.48 * t - 2.22 * t2;
    if (Math.abs(dfx) < 1e-6) break;
    t -= fx / dfx;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const t2 = t * t;
  return 3 * t2 - 2 * t2 * t;
}

// Exact MainActivity.kt TV timing constants (ms)
export const NAV_PILL_TIMINGS = {
  FOCUS_SHOW_MS: 190,
  FOCUS_HIDE_MS: 130,
  ICON_NUDGE_MS: 220,
  ICON_NUDGE_START_SCALE: 0.88,
} as const;

export function calcSlidingPillDurationMs(distPx: number, itemHeightPx: number): number {
  const tabPitch = Math.max(1, itemHeightPx);
  const tabsCrossed = Math.min(3.2, Math.max(0.4, distPx / tabPitch));
  const jumpFactor = Math.min(2, Math.max(0, tabsCrossed - 1));
  return Math.min(325, Math.max(235, Math.round(245 + jumpFactor * 38)));
}

export function calcFocusPillDurationMs(distPx: number, itemHeightPx: number): number {
  const tabPitch = Math.max(1, itemHeightPx);
  const rowJump = Math.min(3, Math.max(0, distPx / tabPitch - 1));
  return Math.min(345, Math.max(245, Math.round(255 + rowJump * 35)));
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Exact 1:1 port of ZenMotion.kt `evalDampedSpring` (analytical position + velocity solver).
 * Allows seamless mid-flight interruption by handing off live position and velocity.
 */
export function evalDampedSpring(
  x0: number,
  v0: number,
  target: number,
  angularFreq: number,
  dampingRatio: number,
  elapsedSec: number
): { value: number; velocity: number } {
  const t = elapsedSec < 0 ? 0 : elapsedSec;
  const disp = x0 - target;
  const w = angularFreq > 0.01 ? angularFreq : 0.01;
  const z = dampingRatio > 0 ? dampingRatio : 0;

  if (z < 0.999) {
    const sqrtTerm = Math.sqrt(1 - z * z);
    const wd = w * sqrtTerm;
    const b = (v0 + z * w * disp) / wd;
    const decay = Math.exp(-z * w * t);
    const cosT = Math.cos(wd * t);
    const sinT = Math.sin(wd * t);
    const value = target + decay * (disp * cosT + b * sinT);
    const velocity =
      decay *
      ((b * wd - z * w * disp) * cosT - (disp * wd + z * w * b) * sinT);
    return { value, velocity };
  }

  if (z > 1.001) {
    const sqrtTerm = Math.sqrt(z * z - 1);
    const r1 = -w * (z - sqrtTerm);
    const r2 = -w * (z + sqrtTerm);
    const c2 = (v0 - r1 * disp) / (r2 - r1);
    const c1 = disp - c2;
    const e1 = Math.exp(r1 * t);
    const e2 = Math.exp(r2 * t);
    return {
      value: target + c1 * e1 + c2 * e2,
      velocity: c1 * r1 * e1 + c2 * r2 * e2,
    };
  }

  // Critically damped (z ≈ 1)
  const decay = Math.exp(-w * t);
  const c2 = v0 + w * disp;
  return {
    value: target + (disp + c2 * t) * decay,
    velocity: (c2 - w * (disp + c2 * t)) * decay,
  };
}

/**
 * Exact Android DecelerateInterpolator() (1 - (1 - t)^2).
 */
export function decelerateInterpolator(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return 1 - (1 - x) * (1 - x);
}

/**
 * Cubic smoothstep used by MatchServerOverlayController crossfade.
 */
export function smoothstep01(raw: number): number {
  const x = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  return x * x * (3 - 2 * x);
}

/**
 * Exact MatchServerOverlayController.kt animation constants.
 */
export const MATCH_SERVER_OVERLAY_MOTION = {
  AUTO_HIDE_DELAY_MS: 2500,
  SHOW_DURATION_MS: 220,
  HIDE_DURATION_MS: 185,
  HIDDEN_SCALE: 0.54,
  OPEN_ANGULAR_FREQ: 15.8,
  OPEN_DAMPING_RATIO: 0.74,
  OPEN_DURATION_MS: 400,
  CLOSE_ANGULAR_FREQ: 19.5,
  CLOSE_DAMPING_RATIO: 0.85,
  CLOSE_DURATION_MS: 290,
} as const;

