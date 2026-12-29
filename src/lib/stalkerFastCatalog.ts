import type { StalkerMediaItem } from '../types';
import { normalizeSearchText, prepareQuery, scoreTarget } from './searchMatcher';

export const DISPLAY_WINDOW_SIZE = 120;

interface CharMask {
  lo: number;
  hi: number;
}

function popCount32(n: number): number {
  let x = n >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function overlapBits(a: CharMask, b: CharMask): number {
  return popCount32(a.lo & b.lo) + popCount32(a.hi & b.hi);
}

export function makeStalkerItemDedupKey(item: StalkerMediaItem): string {
  return `${item.kind}:${item.id}:${item.seriesNumber || 0}:${item.cmd}`;
}

/**
 * 1:1 Chromium-68-safe TypeScript port of Android ZenTV's StalkerFastCatalog.kt.
 * Provides:
 * - Incremental deduplicated batch ingestion (`ingestBatch`)
 * - Pre-normalized item names + dual 32-bit character masks (no BigInt)
 * - Cached ranked index lookup (`queryIndexCache`) for instant typing on 10k–175k+ items
 * - Zero-copy-friendly window slicing (`getWindow` / `searchWindow`)
 */
export class StalkerFastCatalog {
  public readonly contextKey: string;
  public readonly portalId: string;
  public readonly mediaType: string;
  public readonly categoryId: string;
  public readonly isAllCategory: boolean;

  private items: StalkerMediaItem[] = [];
  private normNames: string[] = [];
  private maskLo: Uint32Array = new Uint32Array(0);
  private maskHi: Uint32Array = new Uint32Array(0);
  private seenKeys: Set<string> = new Set();
  private queryIndexCache: Map<string, Int32Array> = new Map();

  public isComplete = false;
  public totalReported = 0;
  public maxPage = 1;

  constructor(params: {
    contextKey: string;
    portalId: string;
    mediaType: string;
    categoryId: string;
    isAllCategory: boolean;
  }) {
    this.contextKey = params.contextKey;
    this.portalId = params.portalId;
    this.mediaType = params.mediaType;
    this.categoryId = params.categoryId;
    this.isAllCategory = params.isAllCategory;
  }

  get size(): number {
    return this.items.length;
  }

  private ensureCapacity(required: number): void {
    if (required <= this.maskLo.length) return;
    let next = this.maskLo.length > 0 ? this.maskLo.length : 128;
    while (next < required) {
      next = next * 2;
    }
    const newLo = new Uint32Array(next);
    const newHi = new Uint32Array(next);
    if (this.items.length > 0) {
      newLo.set(this.maskLo.subarray(0, this.items.length));
      newHi.set(this.maskHi.subarray(0, this.items.length));
    }
    this.maskLo = newLo;
    this.maskHi = newHi;
  }

  ingestBatch(batch: StalkerMediaItem[]): StalkerMediaItem[] {
    if (!batch || batch.length === 0) return [];
    const added: StalkerMediaItem[] = [];
    this.ensureCapacity(this.items.length + batch.length);

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      if (!item) continue;
      const key = makeStalkerItemDedupKey(item);
      if (this.seenKeys.has(key)) continue;
      this.seenKeys.add(key);

      const { norm, mask } = normalizeSearchText(item.name || '');
      const idx = this.items.length;
      this.items.push(item);
      this.normNames.push(norm);
      this.maskLo[idx] = mask.lo >>> 0;
      this.maskHi[idx] = mask.hi >>> 0;
      added.push(item);
    }

    if (added.length > 0) {
      this.queryIndexCache.clear();
    }
    return added;
  }

  markCompleted(reportedTotal: number, finalMaxPage: number): void {
    this.totalReported = Math.max(this.totalReported, reportedTotal, this.items.length);
    this.maxPage = Math.max(this.maxPage, finalMaxPage);
    this.isComplete = true;
  }

  getAllItems(): StalkerMediaItem[] {
    return this.items;
  }

  getWindow(offset: number, limit: number): StalkerMediaItem[] {
    const safeOffset = Math.max(0, offset);
    const safeLimit = Math.max(1, limit);
    if (safeOffset >= this.items.length) return [];
    const end = Math.min(safeOffset + safeLimit, this.items.length);
    return this.items.slice(safeOffset, end);
  }

  searchWindow(
    rawQuery: string,
    offset: number,
    limit: number
  ): { total: number; items: StalkerMediaItem[] } {
    const prepared = prepareQuery(rawQuery);
    if (!prepared) {
      return {
        total: this.items.length,
        items: this.getWindow(offset, limit),
      };
    }

    const safeOffset = Math.max(0, offset);
    const safeLimit = Math.max(1, limit);

    let ranked = this.queryIndexCache.get(prepared.normQuery);
    if (!ranked) {
      const q = prepared.normQuery;
      const tokens = prepared.tokens;
      const multiToken = tokens.length > 1;
      const itemCount = this.items.length;
      if (itemCount === 0) return { total: 0, items: [] };

      const scored: Array<{ score: number; index: number }> = [];
      const allowFuzzy = itemCount <= 20000;
      const matchedSet = allowFuzzy ? new Set<number>() : null;

      // Tier 1: tight primitive scan over pre-normalized strings + dual 32-bit masks
      for (let i = 0; i < itemCount; i++) {
        const norm = this.normNames[i];
        if (!norm) continue;

        let score = 0;
        if (norm === q) {
          score = 1000;
        } else if (norm.startsWith(q)) {
          score = 950;
        } else {
          const subIdx = norm.indexOf(q);
          if (subIdx >= 0) {
            score = subIdx === 0 || norm.charCodeAt(subIdx - 1) === 32 ? 900 : 840;
          } else if (multiToken) {
            let maskPass = true;
            const itemMask: CharMask = { lo: this.maskLo[i], hi: this.maskHi[i] };
            for (let t = 0; t < tokens.length; t++) {
              const qt = tokens[t];
              if (overlapBits(itemMask, qt.mask) < qt.minRequiredBits) {
                maskPass = false;
                break;
              }
            }
            if (maskPass) {
              let allHit = true;
              for (let t = 0; t < tokens.length; t++) {
                if (norm.indexOf(tokens[t].text) === -1) {
                  allHit = false;
                  break;
                }
              }
              if (allHit) score = 790;
            }
          }
        }

        if (score > 0) {
          scored.push({ score, index: i });
          if (matchedSet) matchedSet.add(i);
        }
      }

      // Tier 2: fuzzy fallback ONLY when exact/substring hits are sparse
      if (allowFuzzy && scored.length < 40 && matchedSet) {
        for (let i = 0; i < itemCount; i++) {
          if (matchedSet.has(i)) continue;
          const itemMask: CharMask = { lo: this.maskLo[i], hi: this.maskHi[i] };
          let maskPass = true;
          for (let t = 0; t < tokens.length; t++) {
            const qt = tokens[t];
            if (overlapBits(itemMask, qt.mask) < qt.minRequiredBits) {
              maskPass = false;
              break;
            }
          }
          if (!maskPass) continue;
          const s = scoreTarget(prepared, this.items[i].name);
          if (s > 0) {
            scored.push({ score: s, index: i });
          }
        }
      }

      scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
      ranked = new Int32Array(scored.length);
      for (let k = 0; k < scored.length; k++) {
        ranked[k] = scored[k].index;
      }

      // Keep cache bounded on low-RAM TVs
      if (this.queryIndexCache.size >= 40) {
        const oldestKey = this.queryIndexCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.queryIndexCache.delete(oldestKey);
        }
      }
      this.queryIndexCache.set(prepared.normQuery, ranked);
    }

    const total = ranked.length;
    if (safeOffset >= total) return { total, items: [] };
    const end = Math.min(safeOffset + safeLimit, total);
    const out: StalkerMediaItem[] = new Array(end - safeOffset);
    for (let k = safeOffset; k < end; k++) {
      out[k - safeOffset] = this.items[ranked[k]];
    }
    return { total, items: out };
  }

  distinctCategoryIds(): Set<string> {
    const out = new Set<string>();
    for (let i = 0; i < this.items.length; i++) {
      const cid = String(this.items[i].categoryId || '').trim();
      if (cid && cid !== '*' && cid !== '0') {
        out.add(cid);
      }
    }
    return out;
  }

  trimCaches(): void {
    this.queryIndexCache.clear();
  }

  clear(): void {
    this.items = [];
    this.normNames = [];
    this.maskLo = new Uint32Array(0);
    this.maskHi = new Uint32Array(0);
    this.seenKeys.clear();
    this.queryIndexCache.clear();
    this.isComplete = false;
    this.totalReported = 0;
    this.maxPage = 1;
  }
}
