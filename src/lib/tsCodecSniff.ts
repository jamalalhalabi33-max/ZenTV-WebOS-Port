/**
 * Pure, dependency-free MPEG-TS PAT/PMT + MPEG audio Layer I/II/III detector.
 * Identifies streams that break Chromium / hls.js MSE playback (HEVC/H.265, MPEG-2 video,
 * MP1/MP2 audio which hls.js mislabels as MP3, AC-3, and E-AC-3) in < 1ms.
 */

export type DetectedVideoCodec = 'h264' | 'hevc' | 'mpeg2video' | null;
export type DetectedAudioCodec = 'aac' | 'mp3' | 'mp2' | 'mp1' | 'mp2_or_mp3' | 'ac3' | 'eac3' | null;

export interface TsCodecInfo {
  pmtPid: number;
  videoPid: number;
  audioPid: number;
  videoCodec: DetectedVideoCodec;
  audioCodec: DetectedAudioCodec;
  hasHevc: boolean;
  needsVideoTranscode: boolean;
  needsAudioTranscode: boolean;
  needsBrowserTranscode: boolean;
  preferNativePlayer: boolean;
}

const TS_PACKET_SIZE = 188;

function detectMpegAudioLayerFromPes(
  buf: Uint8Array,
  start: number,
  audioPid: number
): 'mp1' | 'mp2' | 'mp3' | null {
  const len = buf.length;
  for (let i = start; i + TS_PACKET_SIZE <= len; i += TS_PACKET_SIZE) {
    if (buf[i] !== 0x47) continue;
    const pusi = (buf[i + 1] & 0x40) !== 0;
    const pid = ((buf[i + 1] & 0x1f) << 8) | buf[i + 2];
    if (pid !== audioPid || !pusi) continue;
    const afc = (buf[i + 3] >> 4) & 0x03;
    if (afc === 0 || afc === 2) continue;
    let off = i + 4;
    if (afc === 3) {
      off += 1 + buf[off];
    }
    const packetEnd = i + TS_PACKET_SIZE;
    // Expect PES start code 0x00 0x00 0x01
    if (off + 9 > packetEnd) continue;
    if (buf[off] !== 0x00 || buf[off + 1] !== 0x00 || buf[off + 2] !== 0x01) continue;
    const pesHeaderDataLen = buf[off + 8];
    const esStart = off + 9 + pesHeaderDataLen;
    // Scan inside this packet for MPEG audio frame sync (11 set bits: 0xFF 0xE0+)
    for (let j = esStart; j + 3 < packetEnd; j++) {
      if (buf[j] === 0xff && (buf[j + 1] & 0xe0) === 0xe0) {
        const versionBits = (buf[j + 1] >> 3) & 0x03;
        const layerBits = (buf[j + 1] >> 1) & 0x03;
        if (versionBits === 0x01 || layerBits === 0x00) continue; // invalid reserved values
        if (layerBits === 0x03) return 'mp1';
        if (layerBits === 0x02) return 'mp2';
        if (layerBits === 0x01) return 'mp3';
      }
    }
  }
  return null;
}

export function parseTsStreamCodecs(buf: Uint8Array): TsCodecInfo {
  let pmtPid = -1;
  let videoPid = -1;
  let audioPid = -1;
  let videoCodec: DetectedVideoCodec = null;
  let audioCodec: DetectedAudioCodec = null;

  const len = buf.length;
  let start = 0;
  // Find first true TS sync byte (0x47 repeated 188 bytes later if enough bytes)
  while (start + TS_PACKET_SIZE < len) {
    if (buf[start] === 0x47 && (start + TS_PACKET_SIZE >= len || buf[start + TS_PACKET_SIZE] === 0x47)) {
      break;
    }
    start++;
  }

  // Pass 0: PAT (PID 0) -> find PMT PID
  for (let i = start; i + TS_PACKET_SIZE <= len; i += TS_PACKET_SIZE) {
    if (buf[i] !== 0x47) continue;
    const pusi = (buf[i + 1] & 0x40) !== 0;
    const pid = ((buf[i + 1] & 0x1f) << 8) | buf[i + 2];
    if (pid !== 0 || !pusi) continue;
    const afc = (buf[i + 3] >> 4) & 0x03;
    if (afc === 0 || afc === 2) continue;
    let off = i + 4;
    if (afc === 3) off += 1 + buf[off];
    if (off >= i + TS_PACKET_SIZE) continue;
    off += 1 + buf[off]; // pointer_field
    if (off + 8 >= i + TS_PACKET_SIZE) continue;
    if (buf[off] !== 0x00) continue; // table_id PAT
    const secLen = ((buf[off + 1] & 0x0f) << 8) | buf[off + 2];
    const end = Math.min(i + TS_PACKET_SIZE, off + 3 + secLen - 4);
    for (let p = off + 8; p + 4 <= end; p += 4) {
      const progNum = (buf[p] << 8) | buf[p + 1];
      if (progNum !== 0) {
        pmtPid = ((buf[p + 2] & 0x1f) << 8) | buf[p + 3];
        break;
      }
    }
    if (pmtPid >= 0) break;
  }

  // Pass 1: PMT -> find elementary stream video/audio codecs
  if (pmtPid >= 0) {
    for (let i = start; i + TS_PACKET_SIZE <= len; i += TS_PACKET_SIZE) {
      if (buf[i] !== 0x47) continue;
      const pusi = (buf[i + 1] & 0x40) !== 0;
      const pid = ((buf[i + 1] & 0x1f) << 8) | buf[i + 2];
      if (pid !== pmtPid || !pusi) continue;
      const afc = (buf[i + 3] >> 4) & 0x03;
      if (afc === 0 || afc === 2) continue;
      let off = i + 4;
      if (afc === 3) off += 1 + buf[off];
      if (off >= i + TS_PACKET_SIZE) continue;
      off += 1 + buf[off]; // pointer_field
      if (off + 12 >= i + TS_PACKET_SIZE) continue;
      if (buf[off] !== 0x02) continue; // table_id PMT
      const secLen = ((buf[off + 1] & 0x0f) << 8) | buf[off + 2];
      const progInfoLen = ((buf[off + 10] & 0x0f) << 8) | buf[off + 11];
      const end = Math.min(i + TS_PACKET_SIZE, off + 3 + secLen - 4);
      let p = off + 12 + progInfoLen;
      while (p + 5 <= end) {
        const streamType = buf[p];
        const esPid = ((buf[p + 1] & 0x1f) << 8) | buf[p + 2];
        const esInfoLen = ((buf[p + 3] & 0x0f) << 8) | buf[p + 4];
        if (streamType === 0x1b && videoPid < 0) {
          videoPid = esPid;
          videoCodec = 'h264';
        } else if (streamType === 0x24 && videoPid < 0) {
          videoPid = esPid;
          videoCodec = 'hevc';
        } else if ((streamType === 0x01 || streamType === 0x02) && videoPid < 0) {
          videoPid = esPid;
          videoCodec = 'mpeg2video';
        } else if ((streamType === 0x0f || streamType === 0x11) && audioPid < 0) {
          audioPid = esPid;
          audioCodec = 'aac';
        } else if ((streamType === 0x03 || streamType === 0x04) && audioPid < 0) {
          audioPid = esPid;
          audioCodec = 'mp2_or_mp3';
        } else if (streamType === 0x81 && audioPid < 0) {
          audioPid = esPid;
          audioCodec = 'ac3';
        } else if ((streamType === 0x87 || streamType === 0xc2) && audioPid < 0) {
          audioPid = esPid;
          audioCodec = 'eac3';
        } else if (streamType === 0x06 && audioPid < 0) {
          let d = p + 5;
          const descEnd = Math.min(end, p + 5 + esInfoLen);
          while (d + 2 <= descEnd) {
            const tag = buf[d];
            if (tag === 0x6a) {
              audioPid = esPid;
              audioCodec = 'ac3';
              break;
            }
            if (tag === 0x7a) {
              audioPid = esPid;
              audioCodec = 'eac3';
              break;
            }
            d += 2 + buf[d + 1];
          }
        }
        p += 5 + esInfoLen;
      }
      break;
    }
  }

  // Pass 2: distinguish MP2 (broken in hls.js MSE) vs MP3 when stream_type is 0x03/0x04
  if (audioCodec === 'mp2_or_mp3' && audioPid >= 0) {
    const exactLayer = detectMpegAudioLayerFromPes(buf, start, audioPid);
    if (exactLayer) audioCodec = exactLayer;
  }

  const hasHevc = videoCodec === 'hevc';
  const needsVideoTranscode = videoCodec === 'hevc' || videoCodec === 'mpeg2video';
  const needsAudioTranscode =
    audioCodec === 'mp2' ||
    audioCodec === 'mp1' ||
    audioCodec === 'mp2_or_mp3' ||
    audioCodec === 'ac3' ||
    audioCodec === 'eac3';
  const needsBrowserTranscode = needsVideoTranscode || needsAudioTranscode;
  const preferNativePlayer = needsBrowserTranscode;

  return {
    pmtPid,
    videoPid,
    audioPid,
    videoCodec,
    audioCodec,
    hasHevc,
    needsVideoTranscode,
    needsAudioTranscode,
    needsBrowserTranscode,
    preferNativePlayer,
  };
}
