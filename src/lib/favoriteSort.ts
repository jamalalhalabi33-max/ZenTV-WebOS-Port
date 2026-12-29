/**
 * 1:1 port of Android ZenTV's FavoriteCategorySort.kt.
 * Deterministic alphabetical sorting where Arabic titles always precede
 * English/Latin titles, and purely numeric/symbol names appear last.
 */

export function isArabicChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x0600 && code <= 0x06ff) ||
    (code >= 0x0750 && code <= 0x077f) ||
    (code >= 0x08a0 && code <= 0x08ff) ||
    (code >= 0xfb50 && code <= 0xfdff) ||
    (code >= 0xfe70 && code <= 0xfeff)
  );
}

export function isLetterChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) return true;
  if (isArabicChar(ch)) return true;
  // Basic Unicode Latin Extended + Cyrillic + Greek ranges (Chromium 68 safe, no \p{L})
  return (
    (code >= 0x00c0 && code <= 0x024f) ||
    (code >= 0x0370 && code <= 0x04ff)
  );
}

/**
 * Tier 0: Starts with Arabic script (ignoring leading numbers/symbols/whitespace)
 * Tier 1: Non-Arabic letters (English / Latin / etc.)
 * Tier 2: Purely numeric or symbol-only names
 */
export function scriptTier(rawTitle: string): 0 | 1 | 2 {
  const trimmed = (rawTitle || '').trim();
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed.charAt(i);
    if (isArabicChar(ch)) return 0;
    if (isLetterChar(ch)) return 1;
  }
  return 2;
}

export function compareFavoriteCategoryTitles(a: string, b: string): number {
  const tierA = scriptTier(a);
  const tierB = scriptTier(b);
  if (tierA !== tierB) return tierA - tierB;
  const cleanA = (a || '').trim();
  const cleanB = (b || '').trim();
  if (tierA === 0) {
    try {
      const cmp = cleanA.localeCompare(cleanB, 'ar', { sensitivity: 'accent' });
      if (cmp !== 0) return cmp;
    } catch {
      // Fallback below
    }
  } else {
    try {
      const cmp = cleanA.localeCompare(cleanB, 'en-US', { sensitivity: 'accent' });
      if (cmp !== 0) return cmp;
    } catch {
      // Fallback below
    }
  }
  const lowerA = cleanA.toLowerCase();
  const lowerB = cleanB.toLowerCase();
  if (lowerA < lowerB) return -1;
  if (lowerA > lowerB) return 1;
  if (cleanA < cleanB) return -1;
  if (cleanA > cleanB) return 1;
  return 0;
}

export function sortFavoriteCategories<T extends { title: string }>(list: T[]): T[] {
  return list.slice().sort((a, b) => compareFavoriteCategoryTitles(a.title, b.title));
}
