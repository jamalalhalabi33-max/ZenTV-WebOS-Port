export interface FavoriteColorPreset {
  key: string | null;
  label: string;
  isDarkText: boolean;
  cardFillColor: string;
  cardFocusedFillColor: string;
  cardStrokeColor: string;
  cardFocusBorderColor: string;
  titleTextColor: string;
  iconTintColor: string;
  badgeBgColor: string;
  badgeBorderColor: string;
  badgeTextColor: string;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseHex(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  };
}

function toHex(r: number, g: number, b: number): string {
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0').toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mixColors(hexA: string, hexB: string, ratioB: number): string {
  const a = parseHex(hexA) || { r: 30, g: 30, b: 30 };
  const b = parseHex(hexB) || { r: 255, g: 255, b: 255 };
  const t = Math.max(0, Math.min(1, ratioB));
  return toHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

function linearizeChannel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  return (
    0.2126 * linearizeChannel(rgb.r) +
    0.7152 * linearizeChannel(rgb.g) +
    0.0722 * linearizeChannel(rgb.b)
  );
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function normalizeCustomHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let cleaned = raw.trim().replace(/^custom:/i, '').replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    cleaned = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toUpperCase()}`;
}

export function makeCustomColorKey(raw: string): string | null {
  const norm = normalizeCustomHex(raw);
  return norm ? `custom:${norm}` : null;
}

export function containsArabic(text?: string | null): boolean {
  if (!text) return false;
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

function buildPreset(
  key: string | null,
  label: string,
  fill: string,
  forceDarkText?: boolean,
  overrides?: Partial<Pick<FavoriteColorPreset, 'cardFocusedFillColor' | 'cardStrokeColor' | 'cardFocusBorderColor'>>
): FavoriteColorPreset {
  const darkLum = contrastRatio('#121212', fill);
  const lightLum = contrastRatio('#F4F1EA', fill);
  const isDarkText = typeof forceDarkText === 'boolean' ? forceDarkText : darkLum >= lightLum;

  if (!key) {
    return {
      key: null,
      label,
      isDarkText: false,
      cardFillColor: '#1E1E1E',
      cardFocusedFillColor: '#3A3219',
      cardStrokeColor: '#9E8136',
      cardFocusBorderColor: '#FFE074',
      titleTextColor: '#F4F1EA',
      iconTintColor: '#D4AF37',
      badgeBgColor: '#262215',
      badgeBorderColor: '#8C7232',
      badgeTextColor: '#D4AF37',
    };
  }

  return {
    key,
    label,
    isDarkText,
    cardFillColor: fill,
    cardFocusedFillColor:
      overrides?.cardFocusedFillColor ??
      (isDarkText ? mixColors(fill, '#FFFFFF', 0.14) : mixColors(fill, '#FFFFFF', 0.16)),
    cardStrokeColor:
      overrides?.cardStrokeColor ??
      (isDarkText ? mixColors(fill, '#121212', 0.28) : mixColors(fill, '#FFFFFF', 0.28)),
    cardFocusBorderColor:
      overrides?.cardFocusBorderColor ?? (isDarkText ? '#121212' : '#FFE88A'),
    titleTextColor: isDarkText ? '#121212' : '#F4F1EA',
    iconTintColor: isDarkText ? '#241E15' : '#F7E7B4',
    badgeBgColor: isDarkText ? '#141414' : '#121212',
    badgeBorderColor: isDarkText
      ? 'rgba(18, 18, 18, 0.35)'
      : 'rgba(255, 255, 255, 0.22)',
    badgeTextColor: isDarkText ? '#F4F1EA' : '#FFE074',
  };
}

export const DEFAULT_FAVORITE_COLOR: FavoriteColorPreset = buildPreset(
  null,
  'Default',
  '#1E1E1E',
  false
);

// 1:1 with original ZenTV FavoriteCategoryPalette.kt
export const FAVORITE_COLOR_PRESETS: FavoriteColorPreset[] = [
  buildPreset('antique_gold', 'Antique Gold', '#705310', false, {
    cardFocusedFillColor: '#876414',
    cardStrokeColor: '#D4AF37',
    cardFocusBorderColor: '#FFE57F',
  }),
  buildPreset('warm_amber', 'Warm Amber', '#854408', false, {
    cardFocusedFillColor: '#9C510B',
    cardStrokeColor: '#E68A2E',
    cardFocusBorderColor: '#FFBC5C',
  }),
  buildPreset('burnt_copper', 'Burnt Copper', '#8A3516', false, {
    cardFocusedFillColor: '#A13F1B',
    cardStrokeColor: '#EB7D52',
    cardFocusBorderColor: '#FFA880',
  }),
  buildPreset('terracotta', 'Terracotta', '#8A2721', false, {
    cardFocusedFillColor: '#A13029',
    cardStrokeColor: '#EF6A62',
    cardFocusBorderColor: '#FF9690',
  }),
  buildPreset('crimson', 'Crimson', '#881B31', false, {
    cardFocusedFillColor: '#A0223C',
    cardStrokeColor: '#F05D77',
    cardFocusBorderColor: '#FF8AA1',
  }),
  buildPreset('dusty_rose', 'Dusty Rose', '#7D2849', false, {
    cardFocusedFillColor: '#943258',
    cardStrokeColor: '#E86A96',
    cardFocusBorderColor: '#FF7597',
  }),
  buildPreset('royal_plum', 'Royal Plum', '#5D2175', false, {
    cardFocusedFillColor: '#6F298C',
    cardStrokeColor: '#C06CE3',
    cardFocusBorderColor: '#DA9EFF',
  }),
  buildPreset('soft_orchid', 'Soft Orchid', '#5A3188', false, {
    cardFocusedFillColor: '#6C3DA3',
    cardStrokeColor: '#B98CF2',
    cardFocusBorderColor: '#E0BFFF',
  }),
  buildPreset('midnight_indigo', 'Indigo', '#2D3987', false, {
    cardFocusedFillColor: '#3947A1',
    cardStrokeColor: '#7B8BFF',
    cardFocusBorderColor: '#A8B4FF',
  }),
  buildPreset('steel_cobalt', 'Cobalt Blue', '#1D4E89', false, {
    cardFocusedFillColor: '#245FA6',
    cardStrokeColor: '#5CA3F5',
    cardFocusBorderColor: '#8CC4FF',
  }),
  buildPreset('glacier_slate', 'Glacier Blue', '#13597D', false, {
    cardFocusedFillColor: '#186B96',
    cardStrokeColor: '#4BB6EB',
    cardFocusBorderColor: '#7DD8FF',
  }),
  buildPreset('deep_teal', 'Deep Teal', '#115E59', false, {
    cardFocusedFillColor: '#16736D',
    cardStrokeColor: '#40BFB6',
    cardFocusBorderColor: '#6EECE2',
  }),
  buildPreset('jade_emerald', 'Jade', '#15613B', false, {
    cardFocusedFillColor: '#1B7548',
    cardStrokeColor: '#45C987',
    cardFocusBorderColor: '#72F0B0',
  }),
  buildPreset('soft_sage', 'Sage', '#2A5E32', false, {
    cardFocusedFillColor: '#34733E',
    cardStrokeColor: '#66C976',
    cardFocusBorderColor: '#94F0A3',
  }),
  buildPreset('olive_gold', 'Olive Gold', '#4D5E14', false, {
    cardFocusedFillColor: '#5D7319',
    cardStrokeColor: '#ADC944',
    cardFocusBorderColor: '#D3F26B',
  }),
  buildPreset('warm_sand', 'Warm Sand', '#D4C4A8', true, {
    cardFocusedFillColor: '#E3D5BC',
    cardStrokeColor: '#8C7A5B',
    cardFocusBorderColor: '#FFF0D4',
  }),
];

export function resolveFavoriteColorPreset(colorKey?: string | null): FavoriteColorPreset {
  if (!colorKey) return DEFAULT_FAVORITE_COLOR;
  const trimmed = colorKey.trim();
  const matched = FAVORITE_COLOR_PRESETS.find((p) => p.key === trimmed);
  if (matched) return matched;
  if (trimmed.toLowerCase().startsWith('custom:') || trimmed.startsWith('#')) {
    const hex = normalizeCustomHex(trimmed);
    if (hex) {
      return buildPreset(`custom:${hex}`, hex, hex);
    }
  }
  return DEFAULT_FAVORITE_COLOR;
}
