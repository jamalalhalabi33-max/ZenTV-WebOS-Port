export interface M3uEntry {
  id: string;
  name: string;
  url: string;
  groupTitle: string;
  logoUrl: string | null;
  tvgId?: string;
}

export interface ParsedM3uPlaylist {
  entries: M3uEntry[];
  groups: string[];
}

function extractAttr(line: string, attrName: string): string {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s,]+))`, 'i');
  const m = line.match(re);
  if (!m) return '';
  return (m[1] || m[2] || m[3] || '').trim();
}

function isPlayableStreamUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  return /^(https?|rtmp|rtsp):\/\//i.test(s);
}

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function parseM3uPlaylist(content: string): ParsedM3uPlaylist {
  if (!content || typeof content !== 'string') {
    return { entries: [], groups: [] };
  }

  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const entries: M3uEntry[] = [];
  const groupSet = new Set<string>();
  const seenUrls = new Set<string>();

  let pendingMeta: {
    name: string;
    groupTitle: string;
    logoUrl: string | null;
    tvgId?: string;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.toUpperCase().startsWith('#EXTINF:')) {
      const commaIdx = line.lastIndexOf(',');
      const rawTitle = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const tvgName = extractAttr(line, 'tvg-name');
      const logo = extractAttr(line, 'tvg-logo');
      const group = extractAttr(line, 'group-title') || 'General';
      const tvgId = extractAttr(line, 'tvg-id');
      pendingMeta = {
        name: rawTitle || tvgName || 'Channel',
        groupTitle: group,
        logoUrl: logo && /^https?:\/\//i.test(logo) ? logo : null,
        tvgId: tvgId || undefined,
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      const grp = line.slice(8).trim();
      if (pendingMeta && grp) {
        pendingMeta.groupTitle = grp;
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (isPlayableStreamUrl(line)) {
      if (seenUrls.has(line)) {
        pendingMeta = null;
        continue;
      }
      seenUrls.add(line);
      const groupTitle = (pendingMeta && pendingMeta.groupTitle) || 'General';
      const fallbackName = line.split('/').pop()?.split('?')[0] || `Channel ${entries.length + 1}`;
      const name = (pendingMeta && pendingMeta.name) || fallbackName;
      groupSet.add(groupTitle);
      entries.push({
        id: `m3u_${entries.length + 1}_${simpleHash(line)}`,
        name,
        url: line,
        groupTitle,
        logoUrl: pendingMeta ? pendingMeta.logoUrl : null,
        tvgId: pendingMeta ? pendingMeta.tvgId : undefined,
      });
      pendingMeta = null;
    }
  }

  return {
    entries,
    groups: Array.from(groupSet),
  };
}
