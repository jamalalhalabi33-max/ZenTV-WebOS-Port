/**
 * 1:1 TypeScript + Chromium-68 Canvas port of Android ZenTV's
 * TvImageLoader.kt `MatchLogoPolishTransformation`:
 * 1. Strips solid white bounding boxes (skipped for already-transparent football-logos.cc PNGs).
 * 2. Detects dark/low-contrast monochrome crests (e.g. Tottenham Hotspur).
 * 3. Adds a smooth feathered pure-white outer contour halo via Euclidean distance transform.
 *
 * All pixel transforms are pure functions over RGBA Uint8ClampedArray buffers
 * so they can be unit-tested directly under Node.js.
 */

export const MATCH_LOGO_CACHE_KEY_SUFFIX = '#zen_match_v4s';
export const MATCH_LOGO_DECODE_PX = 256;

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function isTransparentMatchLogoUrl(rawUrl: string | null | undefined): boolean {
  const lower = String(rawUrl || '').toLowerCase();
  return lower.indexOf('assets.football-logos.cc') !== -1 || lower.indexOf('football-logos.cc') !== -1;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Flood-fills solid near-white background connected to corners/edges,
 * then feathers 1px fringe pixels for crisp alpha edges.
 */
export function removeSolidWhiteBackgroundPixels(
  src: Uint8ClampedArray,
  width: number,
  height: number
): PixelBuffer {
  const total = width * height;
  const out = new Uint8ClampedArray(src);
  if (width < 4 || height < 4) return { data: out, width, height };

  const corners = [0, width - 1, (height - 1) * width, (height - 1) * width + (width - 1)];
  let whiteCorners = 0;
  for (let i = 0; i < corners.length; i++) {
    const o = corners[i] * 4;
    const r = out[o];
    const g = out[o + 1];
    const b = out[o + 2];
    const a = out[o + 3];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    if (a >= 245 && minC >= 232 && maxC - minC <= 20) {
      whiteCorners++;
    }
  }
  if (whiteCorners < 3) return { data: out, width, height };

  const isBgLike = (p: number): boolean => {
    const o = p * 4;
    const a = out[o + 3];
    if (a < 220) return true;
    const r = out[o];
    const g = out[o + 1];
    const b = out[o + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    return minC >= 224 && maxC - minC <= 24;
  };

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const p = y * width + x;
    if (visited[p] || !isBgLike(p)) return;
    visited[p] = 1;
    queue[tail++] = p;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    out[p * 4 + 3] = 0;
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) enqueue(x - 1, y);
    if (x + 1 < width) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y + 1 < height) enqueue(x, y + 1);
  }

  // 1px fringe feathering along removed background boundary
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (visited[p]) continue;
      const o = p * 4;
      const a = out[o + 3];
      if (a === 0) continue;
      const adjacentToBg =
        (x > 0 && visited[p - 1] === 1) ||
        (x + 1 < width && visited[p + 1] === 1) ||
        (y > 0 && visited[p - width] === 1) ||
        (y + 1 < height && visited[p + width] === 1);
      if (!adjacentToBg) continue;
      const r = out[o];
      const g = out[o + 1];
      const b = out[o + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 190 && maxC - minC <= 30) {
        const lum = (r + g + b) / 3;
        out[o + 3] = Math.round((clamp(240 - lum, 0, 64) * a) / 64);
      }
    }
  }

  return { data: out, width, height };
}

/**
 * Exact upstream heuristic detecting dark/monochrome crests that disappear
 * against ZenTV's dark gold/crimson match card backgrounds.
 */
export function needsLightContourStrokePixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 4 || height < 4) return false;
  const step = Math.max(1, Math.floor(width / 48));
  let total = 0;
  let transparent = 0;
  let opaque = 0;
  let dark = 0;
  let bright = 0;
  let lumSum = 0;
  let edgeTotal = 0;
  let edgeDark = 0;
  let edgeBright = 0;

  const alphaAt = (x: number, y: number): number => {
    if (x < 0 || x >= width || y < 0 || y >= height) return 0;
    return data[(y * width + x) * 4 + 3];
  };

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      total++;
      const o = (y * width + x) * 4;
      const a = data[o + 3];
      if (a < 110) {
        transparent++;
        continue;
      }
      opaque++;
      const lum = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
      lumSum += lum;
      const isDark = lum < 95;
      const isBright = lum > 185;
      if (isDark) dark++;
      if (isBright) bright++;

      const isEdge =
        alphaAt(x - step, y) < 85 ||
        alphaAt(x + step, y) < 85 ||
        alphaAt(x, y - step) < 85 ||
        alphaAt(x, y + step) < 85;
      if (isEdge) {
        edgeTotal++;
        if (isDark) edgeDark++;
        if (isBright) edgeBright++;
      }
    }
  }

  if (total === 0 || opaque < 12) return false;
  const transparentFrac = transparent / total;
  const darkFrac = dark / opaque;
  const brightFrac = bright / opaque;
  const avgLum = lumSum / opaque;
  const edgeDarkFrac = edgeTotal > 0 ? edgeDark / edgeTotal : 0;
  const edgeBrightFrac = edgeTotal > 0 ? edgeBright / edgeTotal : 0;

  if (transparentFrac < 0.06 && edgeDarkFrac < 0.80) return false;
  if (edgeDarkFrac >= 0.62 && edgeBrightFrac < 0.20 && avgLum < 105.0) return true;
  if (darkFrac >= 0.76 && brightFrac < 0.14 && avgLum < 80.0) return true;
  return false;
}

/**
 * Adds a crisp, feathered pure-white outer halo around the crest silhouette
 * using a fast two-pass dead-reckoning Euclidean distance transform.
 */
export function addWhiteOuterStrokePixels(
  src: Uint8ClampedArray,
  width: number,
  height: number
): PixelBuffer {
  const maxEdge = Math.max(width, height);
  const strokePx = clamp(maxEdge * 0.021, 2.0, 5.2);
  const pad = Math.ceil(strokePx) + 2;
  const outW = width + pad * 2;
  const outH = height + pad * 2;
  const total = outW * outH;
  const INF = 1e9;

  const dist = new Float32Array(total);
  const nearX = new Int32Array(total);
  const nearY = new Int32Array(total);
  for (let i = 0; i < total; i++) {
    dist[i] = INF;
    nearX[i] = -1;
    nearY[i] = -1;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = src[(y * width + x) * 4 + 3];
      if (a >= 96) {
        const ox = x + pad;
        const oy = y + pad;
        const idx = oy * outW + ox;
        dist[idx] = 0;
        nearX[idx] = ox;
        nearY[idx] = oy;
      }
    }
  }

  const tryNeighbor = (x: number, y: number, nx: number, ny: number) => {
    if (nx < 0 || nx >= outW || ny < 0 || ny >= outH) return;
    const nIdx = ny * outW + nx;
    const px = nearX[nIdx];
    if (px < 0) return;
    const py = nearY[nIdx];
    const d = Math.hypot(x - px, y - py);
    const curIdx = y * outW + x;
    if (d < dist[curIdx]) {
      dist[curIdx] = d;
      nearX[curIdx] = px;
      nearY[curIdx] = py;
    }
  };

  // Forward pass
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      tryNeighbor(x, y, x - 1, y);
      tryNeighbor(x, y, x, y - 1);
      tryNeighbor(x, y, x - 1, y - 1);
      tryNeighbor(x, y, x + 1, y - 1);
    }
  }

  // Backward pass
  for (let y = outH - 1; y >= 0; y--) {
    for (let x = outW - 1; x >= 0; x--) {
      tryNeighbor(x, y, x + 1, y);
      tryNeighbor(x, y, x, y + 1);
      tryNeighbor(x, y, x + 1, y + 1);
      tryNeighbor(x, y, x - 1, y + 1);
    }
  }

  const out = new Uint8ClampedArray(total * 4);
  const outerEdge = strokePx + 0.65;
  const feather = 1.15;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const idx = y * outW + x;
      const d = dist[idx];
      let strokeA = 0;
      if (d <= outerEdge - feather) strokeA = 1;
      else if (d < outerEdge + feather) strokeA = (outerEdge + feather - d) / (2 * feather);

      const sx = x - pad;
      const sy = y - pad;
      let srcR = 0;
      let srcG = 0;
      let srcB = 0;
      let srcA = 0;
      if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
        const so = (sy * width + sx) * 4;
        srcR = src[so] / 255;
        srcG = src[so + 1] / 255;
        srcB = src[so + 2] / 255;
        srcA = src[so + 3] / 255;
      }

      // Source-over original pixel onto pure white contour (255, 255, 255, strokeA)
      const outA = srcA + strokeA * (1 - srcA);
      const o = idx * 4;
      if (outA <= 0) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
      } else {
        const outR = (srcR * srcA + 1 * strokeA * (1 - srcA)) / outA;
        const outG = (srcG * srcA + 1 * strokeA * (1 - srcA)) / outA;
        const outB = (srcB * srcA + 1 * strokeA * (1 - srcA)) / outA;
        out[o] = Math.round(clamp(outR, 0, 1) * 255);
        out[o + 1] = Math.round(clamp(outG, 0, 1) * 255);
        out[o + 2] = Math.round(clamp(outB, 0, 1) * 255);
        out[o + 3] = Math.round(clamp(outA, 0, 1) * 255);
      }
    }
  }

  return { data: out, width: outW, height: outH };
}

/**
 * Exact 1:1 port of upstream TvImageLoader.kt `centerAndTrimLogo`.
 * Trims asymmetric transparent margins and centers club crests optically inside a square canvas
 * with 3% uniform padding so paired team crests align cleanly on match bars.
 */
export function centerAndTrimLogoPixels(
  src: Uint8ClampedArray,
  width: number,
  height: number
): PixelBuffer {
  if (width <= 4 || height <= 4) return { data: src, width, height };

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const alphaThreshold = 24;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (src[(rowOff + x) * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { data: src, width, height };

  const leftPad = minX;
  const rightPad = width - 1 - maxX;
  const topPad = minY;
  const bottomPad = height - 1 - maxY;
  const maxMarginRatioX = Math.max(leftPad, rightPad) / width;
  const maxMarginRatioY = Math.max(topPad, bottomPad) / height;
  const asymmetryX = Math.abs(leftPad - rightPad) / width;
  const asymmetryY = Math.abs(topPad - bottomPad) / height;

  if (
    maxMarginRatioX <= 0.04 &&
    maxMarginRatioY <= 0.04 &&
    asymmetryX <= 0.02 &&
    asymmetryY <= 0.02
  ) {
    return { data: src, width, height };
  }

  const contentW = Math.max(1, maxX - minX + 1);
  const contentH = Math.max(1, maxY - minY + 1);
  const contentMax = Math.max(contentW, contentH);
  const uniformPad = Math.max(1, Math.floor(contentMax * 0.03));
  const rawSquare = contentMax + uniformPad * 2;
  const targetSquare = Math.min(rawSquare, Math.max(width, height, contentMax));
  const drawScale =
    rawSquare > targetSquare ? Math.max(1, targetSquare - 2) / contentMax : 1;
  const dstW = Math.max(1, Math.floor(contentW * drawScale));
  const dstH = Math.max(1, Math.floor(contentH * drawScale));
  const dstLeft = Math.floor((targetSquare - dstW) / 2);
  const dstTop = Math.floor((targetSquare - dstH) / 2);

  const out = new Uint8ClampedArray(targetSquare * targetSquare * 4);
  if (drawScale === 1 && dstW === contentW && dstH === contentH) {
    for (let row = 0; row < contentH; row++) {
      const srcStart = ((minY + row) * width + minX) * 4;
      const srcEnd = srcStart + contentW * 4;
      const dstStart = ((dstTop + row) * targetSquare + dstLeft) * 4;
      out.set(src.subarray(srcStart, srcEnd), dstStart);
    }
  } else {
    // Bilinear-free nearest-area fast downsample safe on Chromium 68 & Node.js
    for (let dy = 0; dy < dstH; dy++) {
      const sy = Math.min(maxY, minY + Math.floor((dy * contentH) / dstH));
      for (let dx = 0; dx < dstW; dx++) {
        const sx = Math.min(maxX, minX + Math.floor((dx * contentW) / dstW));
        const so = (sy * width + sx) * 4;
        const doff = ((dstTop + dy) * targetSquare + (dstLeft + dx)) * 4;
        out[doff] = src[so];
        out[doff + 1] = src[so + 1];
        out[doff + 2] = src[so + 2];
        out[doff + 3] = src[so + 3];
      }
    }
  }

  return { data: out, width: targetSquare, height: targetSquare };
}

/**
 * Pure pixel pipeline combining optional white-box removal, optical logo centering/trimming,
 * and automatic dark-crest white outer contour halo.
 */
export function polishMatchLogoPixels(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  stripWhiteBox: boolean
): PixelBuffer {
  const cleaned = stripWhiteBox
    ? removeSolidWhiteBackgroundPixels(src, width, height)
    : { data: src, width, height };
  const centered = centerAndTrimLogoPixels(cleaned.data, cleaned.width, cleaned.height);
  if (needsLightContourStrokePixels(centered.data, centered.width, centered.height)) {
    return addWhiteOuterStrokePixels(centered.data, centered.width, centered.height);
  }
  return centered;
}

function loadBlobIntoImage(blob: Blob): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(blob);
    } catch {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
      resolve(img);
    };
    img.onerror = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
      resolve(null);
    };
    img.src = objectUrl;
  });
}

function blobToDataUrlFallback(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Chromium-68 safe browser canvas wrapper that decodes a logo blob, downscales
 * large images (>320px) to 256px max edge, applies white-box removal & dark-crest
 * white halo when needed, and returns a cache-ready PNG data URL.
 */
export async function polishLogoBlobToDataUrl(
  blob: Blob,
  stripWhiteBox: boolean,
  maxEdgePx = MATCH_LOGO_DECODE_PX
): Promise<string | null> {
  if (typeof document === 'undefined') {
    return blobToDataUrlFallback(blob);
  }
  const img = await loadBlobIntoImage(blob);
  if (!img) return null;

  const natW = img.naturalWidth || img.width || 0;
  const natH = img.naturalHeight || img.height || 0;
  if (natW < 2 || natH < 2) return null;

  let drawW = natW;
  let drawH = natH;
  const maxNat = Math.max(natW, natH);
  if (maxNat > 320 || maxNat > maxEdgePx) {
    const scale = maxEdgePx / maxNat;
    drawW = Math.max(2, Math.round(natW * scale));
    drawH = Math.max(2, Math.round(natH * scale));
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return blobToDataUrlFallback(blob);
    ctx.drawImage(img, 0, 0, drawW, drawH);

    const imageData = ctx.getImageData(0, 0, drawW, drawH);
    const polished = polishMatchLogoPixels(imageData.data, drawW, drawH, stripWhiteBox);

    if (polished.width !== drawW || polished.height !== drawH) {
      canvas.width = polished.width;
      canvas.height = polished.height;
      const outCtx = canvas.getContext('2d');
      if (!outCtx) return blobToDataUrlFallback(blob);
      const outImgData = outCtx.createImageData(polished.width, polished.height);
      outImgData.data.set(polished.data);
      outCtx.putImageData(outImgData, 0, 0);
    } else {
      imageData.data.set(polished.data);
      ctx.putImageData(imageData, 0, 0);
    }
    return canvas.toDataURL('image/png');
  } catch {
    return blobToDataUrlFallback(blob);
  }
}
