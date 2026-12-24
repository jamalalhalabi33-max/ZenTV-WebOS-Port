/**
 * LG webOS native HTML5 <video> `mediaOption` builder with ordered fallback candidates.
 *
 * About `mediaTransportType: "PLEX"`:
 *   Officially documented LG webOS transport types are "URI" (default progressive/file),
 *   "HLS", "MPEG-DASH", "WIDEVINE", and "PLAYREADY". "PLEX" is an undocumented hint in
 *   LG's `libpf` native pipeline that skips extra background PCR/duration HTTP probe
 *   connections on MPEG-TS streams (critical on newer webOS versions with single-connection
 *   IPTV providers, e.g. webOS 22+/26+).
 *
 *   On older LG webOS 5.x (e.g. OLED55CX6LA / Chromium 68), we prefer the documented
 *   "URI" transport type first for MPEG-TS, then plain `video/mp2t` without `mediaOption`,
 *   and keep "PLEX" only as a final fallback if both fail.
 */

export interface LgMediaSourceCandidate {
  label: string;
  src: string;
  type: string;
}

export function getWebOsMajorVersion(): number | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';

  const chromeMatch = ua.match(/Chrome\/(\d+)/i);
  if (chromeMatch) {
    const chromeVer = Number(chromeMatch[1]);
    if (chromeVer >= 130) return 26;
    if (chromeVer >= 120) return 25;
    if (chromeVer >= 108) return 24;
    if (chromeVer >= 94) return 23;
    if (chromeVer >= 87) return 22;
    if (chromeVer >= 79) return 6;
    if (chromeVer >= 68) return 5;
    if (chromeVer >= 53) return 4;
    if (chromeVer >= 38) return 3;
  }

  return null;
}

function encodeMediaOption(payload: Record<string, unknown>): string {
  return encodeURIComponent(JSON.stringify(payload));
}

function detectExt(raw: string): string {
  const clean = raw.split('?')[0].split('#')[0].toLowerCase();
  for (const ext of ['mkv', 'webm', 'avi', 'mov', 'ts']) {
    if (clean.endsWith(`.${ext}`)) return ext;
  }
  const m = raw.match(/[?&](?:stream|file|extension|ext|format)=[^&#]*?\.([a-z0-9]{2,4})(?:[&#]|$)/i);
  if (m) return m[1].toLowerCase();
  return '';
}

function detectFileMime(url: string, upstreamUrl?: string): string {
  const ext = detectExt(url) || (upstreamUrl ? detectExt(upstreamUrl) : '');
  if (ext === 'mkv') return 'video/x-matroska';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'avi') return 'video/x-msvideo';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'ts') return 'video/mp2t';
  return 'video/mp4';
}

export function buildLgMediaSourceCandidates(params: {
  url: string;
  streamKind: 'hls' | 'mpegts' | 'file';
  upstreamUrl?: string;
  isLive: boolean;
}): LgMediaSourceCandidate[] {
  const { url, streamKind, upstreamUrl, isLive } = params;
  const candidates: LgMediaSourceCandidate[] = [];

  if (streamKind === 'hls') {
    const hlsOption: Record<string, unknown> = {
      mediaTransportType: 'HLS',
      option: {
        adaptiveStreaming: {
          audioOnly: false,
          seamlessPlay: true,
        },
        ...(isLive ? {} : { transmission: { playTime: { start: 0 } } }),
      },
    };
    candidates.push({
      label: 'HLS (mediaOption)',
      src: url,
      type: `application/vnd.apple.mpegurl;mediaOption=${encodeMediaOption(hlsOption)}`,
    });
    candidates.push({
      label: 'HLS (x-mpegurl)',
      src: url,
      type: `application/x-mpegurl;mediaOption=${encodeMediaOption(hlsOption)}`,
    });
    candidates.push({
      label: 'HLS (plain)',
      src: url,
      type: 'application/vnd.apple.mpegurl',
    });
    return candidates;
  }

  if (streamKind === 'mpegts') {
    const major = getWebOsMajorVersion();
    const preferPlexFirst = major !== null && major >= 22;

    const uriOpt = encodeMediaOption({
      mediaTransportType: 'URI',
      ...(isLive ? {} : { option: { transmission: { playTime: { start: 0 } } } }),
    });
    const plexOpt = encodeMediaOption({
      mediaTransportType: 'PLEX',
      ...(isLive ? {} : { option: { transmission: { playTime: { start: 0 } } } }),
    });

    const uriCandidate: LgMediaSourceCandidate = {
      label: 'MPEG-TS (URI)',
      src: url,
      type: `video/mp2t;mediaOption=${uriOpt}`,
    };
    const plainCandidate: LgMediaSourceCandidate = {
      label: 'MPEG-TS (plain)',
      src: url,
      type: 'video/mp2t',
    };
    const plexCandidate: LgMediaSourceCandidate = {
      label: 'MPEG-TS (PLEX single-conn)',
      src: url,
      type: `video/mp2t;mediaOption=${plexOpt}`,
    };

    if (preferPlexFirst) {
      candidates.push(plexCandidate, uriCandidate, plainCandidate);
    } else {
      // webOS 5 (OLED55CX6LA): prefer documented URI transport first, then plain, then PLEX fallback
      candidates.push(uriCandidate, plainCandidate, plexCandidate);
    }
    return candidates;
  }

  const fileMime = detectFileMime(url, upstreamUrl);
  const fileOpt = encodeMediaOption({
    mediaTransportType: 'URI',
    option: { transmission: { playTime: { start: 0 } } },
  });
  candidates.push({
    label: `File (${fileMime} URI)`,
    src: url,
    type: `${fileMime};mediaOption=${fileOpt}`,
  });
  candidates.push({
    label: `File (${fileMime})`,
    src: url,
    type: fileMime,
  });
  return candidates;
}
