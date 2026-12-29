/**
 * 1:1 LG webOS port of Android ZenTV's CategoryLockManager.kt.
 * Stores per-category 4-digit PIN locks in localStorage using a synchronous
 * Chromium-68-safe salted hash (works reliably on file:// and http:// origins
 * where WebCrypto crypto.subtle is unavailable).
 */

export const PIN_LENGTH = 4;

const STORAGE_KEY = 'zentv_webos_category_locks_v1';

interface LockRecord {
  salt: string;
  hash: string;
}

type LockMap = Record<string, LockRecord>;

function isValidPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

/** Deterministic two-lane 32-bit salted hash (pure JS, Chromium 68 & Node safe). */
export function hashCategoryPin(pin: string, salt: string): string {
  const input = `${salt}:zentv-pin-v1:${pin}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let round = 0; round < 64; round++) {
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      h1 ^= c + round;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c ^ (round * 31);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= h2 >>> 13;
    h2 ^= h1 >>> 15;
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}

function generateSalt(): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0');
  }
  return out;
}

function readLockMap(): LockMap {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as LockMap;
  } catch {
    return {};
  }
}

function writeLockMap(map: LockMap): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLockedCategoryIds(): Set<string> {
  const map = readLockMap();
  const ids = new Set<string>();
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (map[k] && map[k].salt && map[k].hash) {
      ids.add(k);
    }
  }
  return ids;
}

export function isCategoryLocked(categoryId: string): boolean {
  if (!categoryId) return false;
  const map = readLockMap();
  const rec = map[categoryId];
  return Boolean(rec && rec.salt && rec.hash);
}

export function setCategoryPin(categoryId: string, pin: string): boolean {
  if (!categoryId || !isValidPin(pin)) return false;
  const salt = generateSalt();
  const hash = hashCategoryPin(pin, salt);
  const map = readLockMap();
  map[categoryId] = { salt, hash };
  writeLockMap(map);
  return true;
}

export function verifyCategoryPin(categoryId: string, pin: string): boolean {
  if (!categoryId || !isValidPin(pin)) return false;
  const map = readLockMap();
  const rec = map[categoryId];
  if (!rec || !rec.salt || !rec.hash) return false;
  const actual = hashCategoryPin(pin, rec.salt);
  // Constant-time length-equal compare
  if (actual.length !== rec.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  }
  return diff === 0;
}

export function removeCategoryPin(categoryId: string): void {
  if (!categoryId) return;
  const map = readLockMap();
  if (map[categoryId]) {
    delete map[categoryId];
    writeLockMap(map);
  }
}
