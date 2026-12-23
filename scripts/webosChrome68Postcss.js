/**
 * Minimal, deterministic PostCSS plugin addressing ONLY the exact CSS gaps in
 * LG webOS 5.x / Chromium 68 (e.g. OLED55CX6LA) when compiling Tailwind CSS 3.4:
 *
 * 1. Logical shorthand expansion (`inset`, `inset-inline`, `inset-block`,
 *    `padding-inline`, `padding-block`, `margin-inline`, `margin-block`) since
 *    `inset` landed in Chromium 87.
 * 2. Flexbox `gap` fallback rules (`margin-left` / `margin-top` sibling margins)
 *    and `grid-gap` prefix since Flexbox `gap` landed in Chromium 84.
 * 3. `@font-face` weight range expansion (`400 700` -> discrete `400`, `500`, `600`, `700`)
 *    for older Chromium/FreeType font matching.
 * 4. Stripping `:focus-visible` pseudo-class selectors (Chromium 86+) so sibling
 *    valid selectors are never discarded.
 * 5. Adding `-webkit-backdrop-filter` fallback alongside `backdrop-filter`.
 */

function splitTopLevelWhitespace(val) {
  const out = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch === '(' || ch === '[') {
      depth++;
      current += ch;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (/\s/.test(ch) && depth === 0) {
      if (current) {
        out.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) out.push(current);
  return out;
}

function splitTopLevelCommas(selector) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      const part = selector.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = selector.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function halfLength(val) {
  const m = String(val).trim().match(/^(-?[0-9]*\.?[0-9]+)(rem|px|em|%)$/i);
  if (!m) return `calc((${val}) / 2)`;
  return `${Number((parseFloat(m[1]) / 2).toFixed(4))}${m[2]}`;
}

function expandLogicalProps(rule) {
  const nodes = (rule.nodes || []).slice();
  for (const node of nodes) {
    if (node.type !== 'decl') continue;
    const prop = node.prop.toLowerCase();
    const val = node.value;
    const replaceWith = (pairs) => {
      for (const [p, v] of pairs) {
        node.cloneBefore({ prop: p, value: v, important: node.important });
      }
      node.remove();
    };

    if (prop === 'inset') {
      const parts = splitTopLevelWhitespace(val);
      const top = parts[0];
      const right = parts[1] ?? parts[0];
      const bottom = parts[2] ?? parts[0];
      const left = parts[3] ?? parts[1] ?? parts[0];
      replaceWith([
        ['top', top],
        ['right', right],
        ['bottom', bottom],
        ['left', left],
      ]);
    } else if (prop === 'inset-inline') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['left', parts[0]],
        ['right', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'inset-block') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['top', parts[0]],
        ['bottom', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'padding-inline') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['padding-left', parts[0]],
        ['padding-right', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'padding-inline-start') {
      replaceWith([['padding-left', val]]);
    } else if (prop === 'padding-inline-end') {
      replaceWith([['padding-right', val]]);
    } else if (prop === 'padding-block') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['padding-top', parts[0]],
        ['padding-bottom', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'padding-block-start') {
      replaceWith([['padding-top', val]]);
    } else if (prop === 'padding-block-end') {
      replaceWith([['padding-bottom', val]]);
    } else if (prop === 'margin-inline') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['margin-left', parts[0]],
        ['margin-right', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'margin-inline-start') {
      replaceWith([['margin-left', val]]);
    } else if (prop === 'margin-inline-end') {
      replaceWith([['margin-right', val]]);
    } else if (prop === 'margin-block') {
      const parts = splitTopLevelWhitespace(val);
      replaceWith([
        ['margin-top', parts[0]],
        ['margin-bottom', parts[1] ?? parts[0]],
      ]);
    } else if (prop === 'margin-block-start') {
      replaceWith([['margin-top', val]]);
    } else if (prop === 'margin-block-end') {
      replaceWith([['margin-bottom', val]]);
    } else if (prop === 'backdrop-filter') {
      const hasWebkit = (rule.nodes || []).some(
        (n) => n.type === 'decl' && n.prop.toLowerCase() === '-webkit-backdrop-filter'
      );
      if (!hasWebkit) {
        node.cloneBefore({ prop: '-webkit-backdrop-filter', value: val, important: node.important });
      }
    } else if (prop === 'appearance') {
      const hasWebkit = (rule.nodes || []).some(
        (n) => n.type === 'decl' && n.prop.toLowerCase() === '-webkit-appearance'
      );
      if (!hasWebkit) {
        node.cloneBefore({ prop: '-webkit-appearance', value: val, important: node.important });
      }
    } else if (/\brgb\(\s*\d+\s+\d+\s+\d+\s*(?:\/|\))/i.test(val)) {
      node.value = val
        .replace(
          /\brgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([^)]+)\)/gi,
          'rgba($1, $2, $3, $4)'
        )
        .replace(/\brgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\)/gi, 'rgb($1, $2, $3)');
    }
  }
}

function expandFontFaceWeights(root) {
  const fontRules = [];
  root.walkAtRules('font-face', (atRule) => fontRules.push(atRule));
  for (const atRule of fontRules) {
    const weightDecl = (atRule.nodes || []).find(
      (n) => n.type === 'decl' && n.prop.toLowerCase() === 'font-weight'
    );
    if (!weightDecl) continue;
    const match = weightDecl.value.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    const minW = Number(match[1]);
    const maxW = Number(match[2]);
    const discrete = [300, 400, 500, 600, 700, 800].filter((w) => w >= minW && w <= maxW);
    if (discrete.length <= 1) {
      weightDecl.value = String(minW);
      continue;
    }
    const clones = discrete.map((w) => {
      const cloned = atRule.clone();
      cloned.walkDecls('font-weight', (d) => {
        d.value = String(w);
      });
      return cloned;
    });
    atRule.replaceWith(...clones);
  }
}

function addFlexGapFallbacks(container, postcss) {
  const rules = (container.nodes || []).filter((n) => n.type === 'rule');
  for (const rule of rules) {
    const gapDecl = (rule.nodes || []).find(
      (n) => n.type === 'decl' && n.prop.toLowerCase() === 'gap'
    );
    if (!gapDecl) continue;

    const sel = rule.selector.trim();
    // Only synthesize flex-gap fallbacks for class utility selectors (e.g. .gap-4, .sm\:gap-4)
    if (!sel.startsWith('.')) continue;
    if (sel.includes(':not(')) continue;

    const gapVal = gapDecl.value.trim();
    const hasGridGap = (rule.nodes || []).some(
      (n) => n.type === 'decl' && n.prop.toLowerCase() === 'grid-gap'
    );
    if (!hasGridGap) {
      gapDecl.cloneBefore({ prop: 'grid-gap', value: gapVal, important: gapDecl.important });
    }

    const rowParts = splitTopLevelWhitespace(gapVal);
    const colGapVal = rowParts[1] ?? rowParts[0];
    const rowGapVal = rowParts[0];
    const halfRow = halfLength(rowGapVal);

    const rowFallback = postcss.rule({
      selector: `html.no-flex-gap ${sel}.flex:not(.flex-col) > :not([hidden]) ~ :not([hidden]), html.no-flex-gap ${sel}.inline-flex:not(.flex-col) > :not([hidden]) ~ :not([hidden])`,
    });
    rowFallback.append({ prop: 'margin-left', value: colGapVal });

    const colFallback = postcss.rule({
      selector: `html.no-flex-gap ${sel}.flex.flex-col > :not([hidden]) ~ :not([hidden]), html.no-flex-gap ${sel}.inline-flex.flex-col > :not([hidden]) ~ :not([hidden])`,
    });
    colFallback.append({ prop: 'margin-top', value: rowGapVal });

    const wrapFallback = postcss.rule({
      selector: `html.no-flex-gap ${sel}.flex.flex-wrap > :not([hidden])`,
    });
    wrapFallback.append({ prop: 'margin-top', value: halfRow });
    wrapFallback.append({ prop: 'margin-bottom', value: halfRow });

    rule.after(wrapFallback);
    rule.after(colFallback);
    rule.after(rowFallback);
  }

  for (const node of container.nodes || []) {
    if (node.type === 'atrule' && node.name === 'media' && node.nodes) {
      addFlexGapFallbacks(node, postcss);
    }
  }
}

function downgradePreflightSelector(raw) {
  let s = raw
    .replace(/\[hidden\]:where\(:not\(\[hidden=(?:["'])?until-found(?:["'])?\]\)\)/g, '[hidden]')
    .replace(
      /button,\s*input:where\(\[type=(?:["'])?button(?:["'])?\],\s*\[type=(?:["'])?reset(?:["'])?\],\s*\[type=(?:["'])?submit(?:["'])?\]\)/g,
      'button, input[type="button"], input[type="reset"], input[type="submit"]'
    )
    .replace(
      /input:where\(\[type=(?:["'])?button(?:["'])?\],\s*\[type=(?:["'])?reset(?:["'])?\],\s*\[type=(?:["'])?submit(?:["'])?\]\)/g,
      'input[type="button"], input[type="reset"], input[type="submit"]'
    )
    .replace(/:where\(([^()]+)\)/g, '$1')
    .replace(/:is\(([^()]+)\)/g, '$1');
  let prev = '';
  while (prev !== s && (s.includes(':where(') || s.includes(':is('))) {
    prev = s;
    s = s.replace(/:where\(([^()]*\([^()]*\)[^()]*)\)/g, '$1');
    s = s.replace(/:is\(([^()]*\([^()]*\)[^()]*)\)/g, '$1');
  }
  return s;
}

export default function webosChrome68Postcss() {
  return {
    postcssPlugin: 'webos-chrome68-compat',
    Once(root, { postcss }) {
      expandFontFaceWeights(root);

      const rulesToInspect = [];
      root.walkRules((rule) => rulesToInspect.push(rule));

      for (const rule of rulesToInspect) {
        const parts = splitTopLevelCommas(rule.selector);
        const filtered = parts
          .filter(
            (s) =>
              !s.includes(':focus-visible') &&
              !s.includes('::backdrop') &&
              !s.includes('::file-selector-button') &&
              !s.includes(':-moz-')
          )
          .map(downgradePreflightSelector)
          .filter((s) => !s.includes(':where(') && !s.includes(':is('));
        if (filtered.length === 0) {
          rule.remove();
          continue;
        }
        rule.selector = filtered.join(', ');
        expandLogicalProps(rule);
      }

      addFlexGapFallbacks(root, postcss);
    },
  };
}

webosChrome68Postcss.postcss = true;
