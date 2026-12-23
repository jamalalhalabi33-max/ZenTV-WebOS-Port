/**
 * Zero-dependency pure Node.js PNG decoder, area-averaging/bilinear resampler,
 * alpha compositor, and PNG encoder for LG webOS exact-size packaging assets.
 *
 * Generates:
 *   - icon.png             (80x80 RGBA, #1C1A17 bg, 12% padding)
 *   - largeIcon.png        (130x130 RGBA, #1C1A17 bg, 12% padding)
 *   - splashBackground.png (1920x1080 RGB, #131210 bg, centered logo within 680x320)
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }
  const chunkType = buf.toString('ascii', 12, 16);
  if (chunkType !== 'IHDR') {
    throw new Error(`Missing IHDR chunk in PNG: ${filePath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

function decodePngToRgba(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Not a valid PNG file: ${filePath}`);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(
      `Unsupported PNG format in ${filePath} (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}). Expected 8-bit non-interlaced RGB/RGBA.`
    );
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const cur = raw[rowStart + x];
      const left = x >= bpp ? recon[outRow + x - bpp] : 0;
      const up = y > 0 ? recon[prevRow + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[prevRow + x - bpp] : 0;
      let val = cur;
      if (filter === 1) val = (cur + left) & 0xff;
      else if (filter === 2) val = (cur + up) & 0xff;
      else if (filter === 3) val = (cur + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (cur + paethPredictor(left, up, upLeft)) & 0xff;
      recon[outRow + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (bpp === 4) {
    rgba.set(recon);
  } else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}

function encodePng(width, height, data, includeAlpha) {
  const bpp = includeAlpha ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));

  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    raw[outRow] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = outRow + 1 + x * bpp;
      raw[dstIdx] = data[srcIdx];
      raw[dstIdx + 1] = data[srcIdx + 1];
      raw[dstIdx + 2] = data[srcIdx + 2];
      if (includeAlpha) raw[dstIdx + 3] = data[srcIdx + 3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = includeAlpha ? 6 : 2; // RGBA or RGB
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function resizeRgbaPremul(src, dstW, dstH) {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = y * scaleY;
    const sy1 = Math.min(src.height, (y + 1) * scaleY);
    const iy0 = Math.floor(sy0);
    const iy1 = Math.max(iy0 + 1, Math.ceil(sy1));

    for (let x = 0; x < dstW; x++) {
      const sx0 = x * scaleX;
      const sx1 = Math.min(src.width, (x + 1) * scaleX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.max(ix0 + 1, Math.ceil(sx1));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;

      for (let sy = iy0; sy < iy1 && sy < src.height; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1 && sx < src.width; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (sy * src.width + sx) * 4;
          const a = src.data[idx + 3] / 255;
          rSum += src.data[idx] * a * w;
          gSum += src.data[idx + 1] * a * w;
          bSum += src.data[idx + 2] * a * w;
          aSum += a * w;
          wSum += w;
        }
      }

      const dstIdx = (y * dstW + x) * 4;
      if (aSum > 0 && wSum > 0) {
        const outA = Math.min(1, aSum / wSum);
        out[dstIdx] = Math.round(rSum / aSum);
        out[dstIdx + 1] = Math.round(gSum / aSum);
        out[dstIdx + 2] = Math.round(bSum / aSum);
        out[dstIdx + 3] = Math.round(outA * 255);
      }
    }
  }

  return { width: dstW, height: dstH, data: out };
}

function fitSize(srcW, srcH, maxW, maxH) {
  const ratio = Math.min(maxW / srcW, maxH / srcH);
  return {
    w: Math.max(1, Math.round(srcW * ratio)),
    h: Math.max(1, Math.round(srcH * ratio)),
  };
}

function createCanvas(width, height, r, g, b, a = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width, height, data };
}

function compositeCentered(canvas, fg) {
  const ox = Math.floor((canvas.width - fg.width) / 2);
  const oy = Math.floor((canvas.height - fg.height) / 2);

  for (let y = 0; y < fg.height; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= canvas.height) continue;
    for (let x = 0; x < fg.width; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= canvas.width) continue;
      const si = (y * fg.width + x) * 4;
      const di = (dy * canvas.width + dx) * 4;
      const sa = fg.data[si + 3] / 255;
      if (sa <= 0) continue;
      const da = canvas.data[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      canvas.data[di] = Math.round((fg.data[si] * sa + canvas.data[di] * da * (1 - sa)) / outA);
      canvas.data[di + 1] = Math.round((fg.data[si + 1] * sa + canvas.data[di + 1] * da * (1 - sa)) / outA);
      canvas.data[di + 2] = Math.round((fg.data[si + 2] * sa + canvas.data[di + 2] * da * (1 - sa)) / outA);
      canvas.data[di + 3] = Math.round(outA * 255);
    }
  }
}

export function generateWebOsBrandAssets({ iconSrcPath, logoSrcPath, outDir }) {
  const iconSrc = decodePngToRgba(iconSrcPath);
  for (const [size, fileName] of [
    [80, 'icon.png'],
    [130, 'largeIcon.png'],
  ]) {
    const canvas = createCanvas(size, size, 28, 26, 23, 255);
    const pad = Math.floor(size * 0.12);
    const fitted = fitSize(iconSrc.width, iconSrc.height, size - pad * 2, size - pad * 2);
    const fg = resizeRgbaPremul(iconSrc, fitted.w, fitted.h);
    compositeCentered(canvas, fg);
    fs.writeFileSync(`${outDir}/${fileName}`, encodePng(size, size, canvas.data, true));
  }

  const logoSrc = decodePngToRgba(logoSrcPath);
  const splashCanvas = createCanvas(1920, 1080, 19, 18, 16, 255);
  const fittedLogo = fitSize(logoSrc.width, logoSrc.height, 680, 320);
  const fgLogo = resizeRgbaPremul(logoSrc, fittedLogo.w, fittedLogo.h);
  compositeCentered(splashCanvas, fgLogo);
  fs.writeFileSync(
    `${outDir}/splashBackground.png`,
    encodePng(1920, 1080, splashCanvas.data, false)
  );
}
