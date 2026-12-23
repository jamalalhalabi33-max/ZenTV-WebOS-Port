/**
 * Detects 4K / 8K / UHD / 2160p / 4320p channels so users can declutter
 * favorite Live TV categories (matching ZenTV's "Remove 4K & 8K channels").
 */
const ULTRA_HD_PATTERN =
  /(?:^|[\s\-_|()[\]/:.,])(?:4k|8k|uhd|ultra\s*hd|2160p?|4320p?|hevc\s*4k|4k\s*uhd)(?:$|[\s\-_|()[\]/:.,])/i;

export function is4kOr8kChannel(name: string | null | undefined): boolean {
  if (!name) return false;
  return ULTRA_HD_PATTERN.test(name);
}

export function filterOut4kAnd8k<T extends { name: string }>(items: T[]): {
  kept: T[];
  removedCount: number;
} {
  const kept: T[] = [];
  let removedCount = 0;
  for (const item of items) {
    if (is4kOr8kChannel(item.name)) {
      removedCount++;
    } else {
      kept.push(item);
    }
  }
  return { kept, removedCount };
}
