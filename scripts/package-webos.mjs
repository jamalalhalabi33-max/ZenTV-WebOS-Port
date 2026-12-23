#!/usr/bin/env node
/**
 * Unified ZenTV LG webOS build, staging, validation, and IPK packaging pipeline.
 * Ensures dist/, appinfo.json, exact-size icons/splash, and com.zentv.webos.service
 * are staged together with zero Chromium 68 or Luna registration incompatibilities.
 *
 * Flags:
 *   --build   Run `npm run build` before staging
 *   --pack    Invoke `ares-package` to produce the .ipk and verify archive contents
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateWebOsBrandAssets, readPngDimensions } from './webosAssets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const WEBOS_DIR = path.join(ROOT_DIR, 'webos');
const SERVICE_ID = 'com.zentv.webos.service';
const SERVICE_SRC_DIR = path.join(WEBOS_DIR, 'services', SERVICE_ID);
const BUILD_DIR = path.join(ROOT_DIR, 'webos-build');
const STAGE_APP_DIR = path.join(BUILD_DIR, 'app');
const STAGE_SERVICES_DIR = path.join(BUILD_DIR, 'services');
const STAGE_SERVICE_DIR = path.join(STAGE_SERVICES_DIR, SERVICE_ID);
const OUT_DIR = path.join(BUILD_DIR, 'out');

const args = new Set(process.argv.slice(2));
const shouldBuild = args.has('--build');
const shouldPack = args.has('--pack');

function assert(condition, message) {
  if (!condition) {
    throw new Error(`[webOS stage validation] ${message}`);
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function validateStagedApp() {
  const appInfoPath = path.join(STAGE_APP_DIR, 'appinfo.json');
  assert(fs.existsSync(appInfoPath), 'Missing staged appinfo.json');
  const appInfo = readJson(appInfoPath);

  assert(typeof appInfo.id === 'string' && appInfo.id.length > 0, 'appinfo.json missing id');
  assert(typeof appInfo.version === 'string' && /^\d+\.\d+\.\d+$/.test(appInfo.version), 'appinfo.json version must be semver');
  assert(appInfo.type === 'web', 'appinfo.json type must be "web"');
  assert(appInfo.main === 'index.html', 'appinfo.json main must be "index.html"');
  assert(appInfo.disableBackHistoryAPI === true, 'appinfo.json should set disableBackHistoryAPI: true for Back key handling');

  for (const field of ['main', 'icon', 'largeIcon', 'splashBackground']) {
    const rel = appInfo[field];
    assert(typeof rel === 'string' && rel.length > 0, `appinfo.json missing ${field}`);
    assert(fs.existsSync(path.join(STAGE_APP_DIR, rel)), `Staged file missing for ${field}: ${rel}`);
  }

  const iconDims = readPngDimensions(path.join(STAGE_APP_DIR, appInfo.icon));
  assert(iconDims.width === 80 && iconDims.height === 80, `icon.png must be 80x80 (got ${iconDims.width}x${iconDims.height})`);

  const largeDims = readPngDimensions(path.join(STAGE_APP_DIR, appInfo.largeIcon));
  assert(largeDims.width === 130 && largeDims.height === 130, `largeIcon.png must be 130x130 (got ${largeDims.width}x${largeDims.height})`);

  const splashDims = readPngDimensions(path.join(STAGE_APP_DIR, appInfo.splashBackground));
  assert(splashDims.width === 1920 && splashDims.height === 1080, `splashBackground.png must be 1920x1080 (got ${splashDims.width}x${splashDims.height})`);

  // Validate index.html for webOS file:// safety
  const indexHtmlPath = path.join(STAGE_APP_DIR, 'index.html');
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert(!/\btype=["']module["']/i.test(html), 'index.html must not contain type="module" scripts for webOS file://');
  assert(!/\bcrossorigin\b/i.test(html), 'index.html must not contain crossorigin attributes for webOS file://');
  assert(!/(?:src|href)=["']\/(assets|brand|fonts)\//i.test(html), 'index.html contains root-absolute asset URLs');

  for (const m of html.matchAll(/(?:src|href)=["'](\.\/[^"']+)["']/gi)) {
    const refPath = path.join(STAGE_APP_DIR, m[1].replace(/^\.\//, ''));
    assert(fs.existsSync(refPath), `index.html references missing asset: ${m[1]}`);
  }

  // Validate built CSS for Chromium 68 (LG webOS 5 / OLED55CX6LA) compatibility
  const assetsDir = path.join(STAGE_APP_DIR, 'assets');
  assert(fs.existsSync(assetsDir), 'Missing dist/assets directory');
  const assetFiles = fs.readdirSync(assetsDir);
  const cssFiles = assetFiles.filter((f) => f.endsWith('.css'));
  const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
  assert(cssFiles.length > 0, 'No CSS bundle emitted in dist/assets');
  assert(jsFiles.length > 0, 'No JS bundle emitted in dist/assets');

  for (const f of cssFiles) {
    const css = fs.readFileSync(path.join(assetsDir, f), 'utf8');
    const forbidden = [
      ['@layer ', '@layer'],
      ['@property ', '@property'],
      ['oklab(', 'oklab()'],
      ['oklch(', 'oklch()'],
      ['color-mix(', 'color-mix()'],
      [':where(', ':where()'],
      [':is(', ':is()'],
      [':focus-visible', ':focus-visible'],
    ];
    for (const [needle, label] of forbidden) {
      assert(!css.includes(needle), `CSS bundle ${f} contains unsupported Chrome 68 syntax: ${label}`);
    }
    assert(!/(?:^|[;{])\s*inset\s*:/i.test(css), `CSS bundle ${f} contains unexpanded inset: shorthand`);
    assert(!/font-weight\s*:\s*\d+\s+\d+/i.test(css), `CSS bundle ${f} contains variable font-weight range`);
    for (const um of css.matchAll(/url\((["']?)([^)"']+)\1\)/gi)) {
      const target = um[2];
      if (/^(?:data:|https?:)/i.test(target)) continue;
      assert(!target.startsWith('/'), `CSS bundle ${f} contains root-absolute url(${target})`);
      const resolved = path.resolve(assetsDir, target.split(/[?#]/)[0]);
      assert(fs.existsSync(resolved), `CSS bundle ${f} references missing asset url(${target})`);
    }
  }

  for (const f of jsFiles) {
    const js = fs.readFileSync(path.join(assetsDir, f), 'utf8');
    assert(!/\bimport\.meta\b/.test(js), `JS bundle ${f} contains import.meta (unsupported in classic IIFE script)`);
  }

  return appInfo;
}

function validateStagedService(appInfo) {
  const servicesJsonPath = path.join(STAGE_SERVICE_DIR, 'services.json');
  const pkgJsonPath = path.join(STAGE_SERVICE_DIR, 'package.json');
  assert(fs.existsSync(servicesJsonPath), 'Missing staged services.json');
  assert(fs.existsSync(pkgJsonPath), 'Missing staged service package.json');

  const servicesJson = readJson(servicesJsonPath);
  const pkgJson = readJson(pkgJsonPath);

  assert(typeof servicesJson.id === 'string' && servicesJson.id.startsWith(`${appInfo.id}.`), `Service ID ${servicesJson.id} must start with ${appInfo.id}.`);
  assert(!servicesJson.id.includes('-'), 'Service ID must not contain hyphens for Luna bus');
  assert(servicesJson.engine === 'node', 'services.json must specify engine: "node"');
  assert(typeof servicesJson.executable === 'string' && fs.existsSync(path.join(STAGE_SERVICE_DIR, servicesJson.executable)), 'services.json executable missing');
  assert(Array.isArray(servicesJson.services) && servicesJson.services.length > 0, 'services.json must list at least one service');

  const primary = servicesJson.services[0];
  assert(primary.name === servicesJson.id, 'services[0].name must match services.json id');
  assert(Array.isArray(primary.methods) && primary.methods.includes('start') && primary.methods.includes('health'), 'services.json must declare both "start" and "health" methods');

  assert(typeof pkgJson.main === 'string' && fs.existsSync(path.join(STAGE_SERVICE_DIR, pkgJson.main)), 'service package.json main file missing');

  const serviceEntry = path.join(STAGE_SERVICE_DIR, pkgJson.main);
  execFileSync(process.execPath, ['--check', serviceEntry], { stdio: 'inherit' });

  const serviceSrc = fs.readFileSync(serviceEntry, 'utf8');
  assert(!/message\.cancel\s*\(\s*function/.test(serviceSrc), 'service.js must not pass a callback to message.cancel() (that immediately cancels subscriptions)');
  assert(serviceSrc.includes("service.register('start'"), 'service.js must register start method');
  assert(serviceSrc.includes("service.register('health'"), 'service.js must register health method');
}

function findAresPackage() {
  try {
    const out = execFileSync('which', ['ares-package'], { encoding: 'utf8' }).trim();
    if (out) return out;
  } catch {
    // Not on PATH
  }
  return null;
}

function extractArMember(ipkPath, memberName, outPath) {
  const outFd = fs.openSync(outPath, 'w');
  try {
    execFileSync('ar', ['-p', ipkPath, memberName], {
      stdio: ['ignore', outFd, 'pipe'],
    });
  } finally {
    fs.closeSync(outFd);
  }
}

function verifyIpkArchive(ipkPath, appInfo) {
  const stat = fs.statSync(ipkPath);
  assert(stat.size > 0, `Packaged IPK is empty: ${ipkPath}`);

  const arEntries = execFileSync('ar', ['-t', ipkPath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  assert(arEntries.includes('debian-binary'), 'IPK missing debian-binary');
  assert(arEntries.includes('control.tar.gz'), 'IPK missing control.tar.gz');
  assert(arEntries.includes('data.tar.gz'), 'IPK missing data.tar.gz');

  const debianBinary = execFileSync('ar', ['-p', ipkPath, 'debian-binary'], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  }).trim();
  assert(debianBinary === '2.0', `IPK debian-binary must be "2.0" (got "${debianBinary}")`);

  const tmpExtract = path.join(BUILD_DIR, '.ipk-verify');
  fs.rmSync(tmpExtract, { recursive: true, force: true });
  fs.mkdirSync(tmpExtract, { recursive: true });
  try {
    const controlTarPath = path.join(tmpExtract, 'control.tar.gz');
    extractArMember(ipkPath, 'control.tar.gz', controlTarPath);
    const controlMembers = execFileSync('tar', ['-tzf', controlTarPath], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^\.\//, ''))
      .filter(Boolean);
    const controlEntry = controlMembers.find((m) => m === 'control');
    assert(Boolean(controlEntry), 'IPK control.tar.gz missing control file');

    const controlExtractDir = path.join(tmpExtract, 'control');
    fs.mkdirSync(controlExtractDir, { recursive: true });
    execFileSync('tar', ['-xzf', controlTarPath, '-C', controlExtractDir]);
    const controlText = fs.readFileSync(path.join(controlExtractDir, 'control'), 'utf8');
    assert(
      new RegExp(`^Package:\\s*${appInfo.id.replace(/\./g, '\\.')}\\s*$`, 'm').test(controlText),
      `IPK control file Package mismatch (expected ${appInfo.id})`,
    );
    assert(
      new RegExp(`^Version:\\s*${appInfo.version.replace(/\./g, '\\.')}\\s*$`, 'm').test(controlText),
      `IPK control file Version mismatch (expected ${appInfo.version})`,
    );
    assert(
      /^Architecture:\s*all\s*$/m.test(controlText),
      'IPK control file must specify Architecture: all',
    );

    const dataTarPath = path.join(tmpExtract, 'data.tar.gz');
    extractArMember(ipkPath, 'data.tar.gz', dataTarPath);
    const rawDataMembers = execFileSync('tar', ['-tzf', dataTarPath], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const dataMembers = rawDataMembers.map((s) => s.replace(/^\.\//, ''));
    const dataSet = new Set(dataMembers);

    const appPrefix = `usr/palm/applications/${appInfo.id}`;
    const servicePrefix = `usr/palm/services/${SERVICE_ID}`;
    const packageInfoPath = `usr/palm/packages/${appInfo.id}/packageinfo.json`;
    const requiredPaths = [
      packageInfoPath,
      `${appPrefix}/appinfo.json`,
      `${appPrefix}/index.html`,
      `${appPrefix}/icon.png`,
      `${appPrefix}/largeIcon.png`,
      `${appPrefix}/splashBackground.png`,
      `${servicePrefix}/services.json`,
      `${servicePrefix}/package.json`,
      `${servicePrefix}/service.js`,
    ];
    for (const reqPath of requiredPaths) {
      assert(dataSet.has(reqPath), `IPK data.tar.gz missing ${reqPath}`);
    }
    assert(
      dataMembers.some((p) => p.startsWith(`${appPrefix}/assets/`) && p.endsWith('.js')),
      `IPK data.tar.gz missing JS bundle under ${appPrefix}/assets/`,
    );
    assert(
      dataMembers.some((p) => p.startsWith(`${appPrefix}/assets/`) && p.endsWith('.css')),
      `IPK data.tar.gz missing CSS bundle under ${appPrefix}/assets/`,
    );

    const rawPackageInfoMember = rawDataMembers.find((p) => p.replace(/^\.\//, '') === packageInfoPath);
    const pkgInfoExtract = execFileSync(
      'tar',
      ['-xOzf', dataTarPath, rawPackageInfoMember],
      { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
    );
    const pkgInfo = JSON.parse(pkgInfoExtract);
    assert(pkgInfo.id === appInfo.id, `packageinfo.json id mismatch (expected ${appInfo.id}, got ${pkgInfo.id})`);
    assert(pkgInfo.version === appInfo.version, `packageinfo.json version mismatch (expected ${appInfo.version}, got ${pkgInfo.version})`);
    assert(pkgInfo.app === appInfo.id, `packageinfo.json app mismatch (expected ${appInfo.id}, got ${pkgInfo.app})`);
    assert(
      Array.isArray(pkgInfo.services) && pkgInfo.services.includes(SERVICE_ID),
      `packageinfo.json services missing ${SERVICE_ID}`,
    );
  } finally {
    fs.rmSync(tmpExtract, { recursive: true, force: true });
  }
}

function main() {
  if (shouldBuild) {
    console.log('Building ZenTV web bundle...');
    execFileSync('npm', ['run', 'build'], { cwd: ROOT_DIR, stdio: 'inherit' });
  }

  assert(fs.existsSync(DIST_DIR), 'dist/ directory not found. Run with --build or npm run build first.');

  console.log('Staging webOS app, icons/splash, and Luna service...');
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_APP_DIR, { recursive: true });
  fs.mkdirSync(STAGE_SERVICES_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  fs.cpSync(DIST_DIR, STAGE_APP_DIR, { recursive: true, force: true });
  fs.copyFileSync(path.join(WEBOS_DIR, 'appinfo.json'), path.join(STAGE_APP_DIR, 'appinfo.json'));
  fs.cpSync(SERVICE_SRC_DIR, STAGE_SERVICE_DIR, { recursive: true, force: true });

  generateWebOsBrandAssets({
    iconSrcPath: path.join(ROOT_DIR, 'public/brand/zentv-icon.png'),
    logoSrcPath: path.join(ROOT_DIR, 'public/brand/zentv-logo.png'),
    outDir: STAGE_APP_DIR,
  });

  const appInfo = validateStagedApp();
  validateStagedService(appInfo);

  console.log(`Staged & validated ${appInfo.id} v${appInfo.version} -> ${path.relative(ROOT_DIR, BUILD_DIR)}`);

  if (shouldPack) {
    const aresBin = findAresPackage();
    const pkgArgs = [
      '--no-minify',
      STAGE_APP_DIR,
      STAGE_SERVICE_DIR,
      '--outdir',
      OUT_DIR,
    ];
    if (aresBin) {
      console.log(`Packaging .ipk with ${aresBin}...`);
      execFileSync(aresBin, pkgArgs, { cwd: ROOT_DIR, stdio: 'inherit' });
    } else {
      console.log('Packaging .ipk with npx @webos-tools/cli ares-package...');
      execFileSync('npx', ['--yes', '-p', '@webos-tools/cli', 'ares-package', ...pkgArgs], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      });
    }

    const expectedIpk = path.join(OUT_DIR, `${appInfo.id}_${appInfo.version}_all.ipk`);
    assert(fs.existsSync(expectedIpk), `Expected IPK not produced: ${expectedIpk}`);
    verifyIpkArchive(expectedIpk, appInfo);
    console.log(`Verified IPK structure: ${path.relative(ROOT_DIR, expectedIpk)}`);
  }
}

main();
