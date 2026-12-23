import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

/**
 * Rewrites font/brand asset URLs inside dist/assets/*.css to relative `../fonts/`
 * and `../brand/` paths so LG webOS `file://` packaging resolves them reliably.
 */
function rewriteCssAssetUrlsForFileProtocol(css: string): string {
  return css.replace(/url\((["']?)(?:\.\/|\/)(fonts|brand|icons)\//g, 'url($1../$2/');
}

function extractInlineViteStyle(jsCode: string): {patchedJs: string; extractedCss: string} {
  const markerRe = /__vite_style__\.textContent\s*=\s*"/g;
  let cursor = 0;
  let out = '';
  let extractedCss = '';

  while (true) {
    markerRe.lastIndex = cursor;
    const match = markerRe.exec(jsCode);
    if (!match) {
      out += jsCode.slice(cursor);
      break;
    }
    const strStart = match.index + match[0].length - 1;
    let i = strStart + 1;
    while (i < jsCode.length) {
      if (jsCode[i] === '\\') {
        i += 2;
        continue;
      }
      if (jsCode[i] === '"') break;
      i++;
    }
    const rawLiteral = jsCode.slice(strStart, i + 1);
    try {
      const originalCss = JSON.parse(rawLiteral) as string;
      extractedCss +=
        (extractedCss ? '\n' : '') + rewriteCssAssetUrlsForFileProtocol(originalCss);
      out += jsCode.slice(cursor, strStart) + '""';
    } catch {
      out += jsCode.slice(cursor, strStart) + rawLiteral;
    }
    cursor = i + 1;
  }

  return {patchedJs: out, extractedCss};
}

export default defineConfig(() => {
  return {
    base: './',
    build: {
      target: 'chrome60',
      cssTarget: 'chrome60',
      cssCodeSplit: false,
      rollupOptions: {
        output: {
          format: 'iife' as const,
          inlineDynamicImports: true,
        },
      },
    },
    plugins: [
      react(),
      // Ensures LG webOS file:// compatibility: IIFE script tag, no crossorigin, relative font/brand URLs
      {
        name: 'webos-file-protocol-bundle',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          let extractedInlineCss = '';
          const assetsDir = path.join(distDir, 'assets');
          if (fs.existsSync(assetsDir)) {
            for (const entry of fs.readdirSync(assetsDir)) {
              const fullPath = path.join(assetsDir, entry);
              if (!fs.statSync(fullPath).isFile()) continue;
              if (entry.endsWith('.css')) {
                const rawCss = fs.readFileSync(fullPath, 'utf8');
                fs.writeFileSync(fullPath, rewriteCssAssetUrlsForFileProtocol(rawCss), 'utf8');
              } else if (entry.endsWith('.js')) {
                const rawJs = fs.readFileSync(fullPath, 'utf8');
                const {patchedJs, extractedCss} = extractInlineViteStyle(rawJs);
                if (extractedCss) {
                  extractedInlineCss += (extractedInlineCss ? '\n' : '') + extractedCss;
                  fs.writeFileSync(fullPath, patchedJs, 'utf8');
                }
              }
            }
            if (extractedInlineCss) {
              fs.writeFileSync(path.join(assetsDir, 'zentv-webos.css'), extractedInlineCss, 'utf8');
            }
          }

          const distHtml = path.join(distDir, 'index.html');
          if (fs.existsSync(distHtml)) {
            let html = fs.readFileSync(distHtml, 'utf8');
            if (extractedInlineCss && !html.includes('zentv-webos.css')) {
              html = html.replace(
                '</head>',
                '    <link rel="stylesheet" href="./assets/zentv-webos.css" />\n  </head>'
              );
            }
            // Convert module/deferred script tag into classic deferred IIFE script for file:// on webOS 5
            const scriptMatch = html.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/i);
            if (scriptMatch) {
              const srcAttr = scriptMatch[1].replace(/^\//, './');
              html = html.replace(scriptMatch[0], '');
              html = html.replace(
                /<div id="root"><\/div>/i,
                `<div id="root"></div>\n    <script defer src="${srcAttr}"></script>`
              );
            }
            // Normalize root-relative stylesheet/icon links to ./ relative paths for file://
            html = html.replace(/(href|src)="\/(assets|brand|fonts|icons)\//gi, '$1="./$2/');
            html = html.replace(/\s+crossorigin(?:="[^"]*")?/gi, '');
            fs.writeFileSync(distHtml, html, 'utf8');
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
