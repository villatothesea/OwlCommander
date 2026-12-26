// Build the deployable site bundle in Homepage/_site/.
// Copies the static pages + assets, and docs/guide -> guide/ so the Support
// page works after deployment (the dev server maps /guide/ instead).
// Excludes dev-only clutter: _reference/, _probe*.html, _scenes.html,
// scripts/, node_modules, *.cmd launchers, _strings.txt.
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdirSync, rmSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(here, '..');            // Homepage/
const repo = join(home, '..');            // repository root
const out = join(home, '_site');

const INCLUDE = [
  'index.html', 'help.html', 'feedback.html', 'changelog.html', '404.html',
  'robots.txt', '_redirects', '_headers',
  'css', 'js', 'i18n', 'assets', 'demo', 'favicon.ico',
];

// Ensure Homepage/demo/ (the real NSH WebAssembly Live Demo) exists and is up to date.
// Never silently skip demo/: a missing _site/demo/ on Cloudflare Pages triggers SPA fallback
// to /index.html, embedding the homepage inside its own iframe forever.
const skipDemoBuild = process.argv.includes('--skip-demo-build');
const forceDemoBuild = process.argv.includes('--rebuild-demo');
const demoDir = join(home, 'demo');
const demoIndexPath = join(demoDir, 'index.html');
const demoManifestPath = join(demoDir, 'demo-manifest.json');
const webDemoBuildScript = join(repo, 'web-demo', 'build.mjs');

function latestMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const name of readdirSync(targetPath)) {
    if (name === 'node_modules' || name === '.nsh' || name === 'target' || name === '.stage' || name === 'dist') continue;
    const m = latestMtimeMs(join(targetPath, name));
    if (m > max) max = m;
  }
  return max;
}

const demoBuiltMtime = existsSync(demoIndexPath) && existsSync(demoManifestPath)
  ? Math.min(statSync(demoIndexPath).mtimeMs, statSync(demoManifestPath).mtimeMs)
  : 0;
const demoSrcMtime = Math.max(
  latestMtimeMs(webDemoBuildScript),
  latestMtimeMs(join(repo, 'web-demo', 'src')),
  latestMtimeMs(join(repo, 'app-nsh', 'App.tsx')),
  latestMtimeMs(join(repo, 'app-nsh', 'src')),
);
if (!skipDemoBuild && existsSync(webDemoBuildScript) && (forceDemoBuild || demoBuiltMtime === 0 || demoSrcMtime > demoBuiltMtime)) {
  console.log('[publish] building web-demo -> Homepage/demo/...');
  execFileSync(process.execPath, [webDemoBuildScript], { cwd: repo, stdio: 'inherit' });
}
if (!existsSync(demoIndexPath)) {
  throw new Error(
    `Homepage/demo/index.html is missing. Run "node web-demo/build.mjs" before publishing; refusing to build a broken _site without Live Demo.`,
  );
}

// A preview server may hold _site as its cwd — fall back to emptying
// the directory instead of removing it when rm hits EPERM/EBUSY.
try {
  rmSync(out, { recursive: true, force: true });
} catch {
  if (existsSync(out)) {
    for (const e of readdirSync(out)) rmSync(join(out, e), { recursive: true, force: true });
  }
}
mkdirSync(out, { recursive: true });

let copied = 0;
for (const entry of INCLUDE) {
  const src = join(home, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(out, entry), { recursive: true });
  copied++;
}

const guide = join(repo, 'docs', 'guide');
if (existsSync(guide)) {
  cpSync(guide, join(out, 'guide'), { recursive: true });
  copied++;
} else {
  console.warn('warning: docs/guide not found; Support page will 404');
}

// ---------------------------------------------------------------------------
// dl/ — setup installer + portable zip channels for Homepage and the in-app
// updater (dl/latest.json). Source of truth for version: app-nsh/nsh.json.
// ---------------------------------------------------------------------------
const CF_MAX_BYTES = 25 * 1024 * 1024;
const dist = join(repo, 'dist');
const nshJsonPath = join(repo, 'app-nsh', 'nsh.json');
const nshOutDir = join(repo, 'app-nsh', '.nsh', 'out');

// Display form pads the patch to two digits ("0.2.0" -> "0.2.00"); semver
// forbids a literal leading zero, so the pad happens at publication time.
const padPatch = v => {
  const p = String(v || '').trim().split('.');
  return p.length >= 3 ? `${p[0]}.${p[1]}.${p[2].padStart(2, '0')}` : String(v || '').trim();
};

const appVerRaw = process.env.OWL_RELEASE_VERSION
  || (existsSync(nshJsonPath) ? JSON.parse(readFileSync(nshJsonPath, 'utf8')).version : null)
  || '0.2.0';
const relVer = padPatch(appVerRaw);
const matchesVer = v => v === appVerRaw || v === relVer || padPatch(v) === relVer;

const sha256 = p => createHash('sha256').update(readFileSync(p)).digest('hex');

// 1. Resolve Setup Installer .exe
const setupCandidates = [];
if (existsSync(dist)) {
  for (const f of readdirSync(dist)) {
    const m = /^OwlCommander-(.+)-setup\.exe$/i.exec(f);
    if (!m) continue;
    const p = join(dist, f);
    if (statSync(p).isFile()) {
      setupCandidates.push({ version: m[1], path: p, exact: matchesVer(m[1]), mtime: statSync(p).mtimeMs });
    }
  }
}
const nshSetup = join(nshOutDir, 'OwlCommander-setup.exe');
if (existsSync(nshSetup)) {
  setupCandidates.push({ version: appVerRaw, path: nshSetup, exact: true, mtime: statSync(nshSetup).mtimeMs });
}
setupCandidates.sort((a, b) => Number(b.exact) - Number(a.exact) || b.mtime - a.mtime);
const setupRel = setupCandidates[0];

// 2. Resolve Green Portable .zip
const PORTABLE_ZIP_RE = /^OwlCommander-(.+?)(?:-windows-x64)?-portable\.zip$/i;
const zipCandidates = [];
if (existsSync(dist)) {
  for (const f of readdirSync(dist)) {
    // package-windows.ps1 writes OwlCommander-<ver>-portable.zip; older
    // builds used OwlCommander-<ver>-windows-x64-portable.zip. Accept both.
    const m = PORTABLE_ZIP_RE.exec(f);
    if (!m) continue;
    const p = join(dist, f);
    if (statSync(p).isFile()) {
      zipCandidates.push({ version: m[1], path: p, exact: matchesVer(m[1]), mtime: statSync(p).mtimeMs });
    }
  }
}
const nshZip = join(nshOutDir, 'OwlCommander.zip');
if (zipCandidates.length === 0 && existsSync(nshZip)) {
  zipCandidates.push({ version: appVerRaw, path: nshZip, exact: true, mtime: statSync(nshZip).mtimeMs });
}
zipCandidates.sort((a, b) => Number(b.exact) - Number(a.exact) || b.mtime - a.mtime);
const zipRel = zipCandidates[0];

if (setupRel || zipRel) {
  const dl = join(out, 'dl');
  mkdirSync(dl, { recursive: true });
  const manifest = { version: relVer };

  if (setupRel) {
    const setupOut = 'OwlCommander-setup.exe';
    copyFileSync(setupRel.path, join(dl, setupOut));
    const setupHash = sha256(setupRel.path);
    writeFileSync(join(dl, `${setupOut}.sha256`), `${setupHash}  ${setupOut}\n`);
    manifest.exe_url = `dl/${setupOut}`;
    manifest.exe_size = statSync(join(dl, setupOut)).size;
    manifest.sha256_url = `dl/${setupOut}.sha256`;
    console.log(`dl/: setup v${relVer} (${manifest.exe_size} bytes) from ${setupRel.path}`);
  }

  if (zipRel) {
    const zipOut = 'OwlCommander-portable.zip';
    const zipSize = statSync(zipRel.path).size;
    const zipHash = sha256(zipRel.path);
    writeFileSync(join(dl, `${zipOut}.sha256`), `${zipHash}  ${zipOut}\n`);
    if (zipSize <= CF_MAX_BYTES) {
      copyFileSync(zipRel.path, join(dl, zipOut));
      manifest.zip_url = `dl/${zipOut}`;
      console.log(`dl/: portable zip (${zipSize} bytes) from ${zipRel.path}`);
    } else {
      const ghUrl = `https://github.com/villatothesea/OwlCommander/releases/download/v${relVer}/OwlCommander-${appVerRaw}-portable.zip`;
      manifest.zip_url = ghUrl;
      console.log(`dl/: portable zip (${(zipSize / 1048576).toFixed(2)} MiB > 25 MiB CF limit) -> GitHub Releases: ${ghUrl}`);
    }
    manifest.zip_size = zipSize;
    manifest.zip_sha256_url = `dl/${zipOut}.sha256`;
  }

  writeFileSync(join(dl, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
  copied += 3;

  // dl/tools/ — optional tailcat mirror for P2P transfer
  const tools = join(dist, 'tools');
  if (existsSync(tools)) {
    const dlTools = join(dl, 'tools');
    mkdirSync(dlTools, { recursive: true });
    for (const f of readdirSync(tools)) {
      copyFileSync(join(tools, f), join(dlTools, f));
      console.log(`dl/tools/${f} (${statSync(join(dlTools, f)).size} bytes)`);
    }
  }

  // dl/android/ — Android APK + signed OTA manifests/packages (v0.1.0+)
  const androidOtaDir = join(repo, 'app-android', '.nsh', 'ota-dist');
  const androidApk = join(repo, 'app-android', '.nsh', 'out', 'OwlCommander.apk');
  if (existsSync(androidOtaDir) || existsSync(androidApk)) {
    const dlAndroid = join(dl, 'android');
    mkdirSync(dlAndroid, { recursive: true });
    if (existsSync(androidApk)) {
      copyFileSync(androidApk, join(dlAndroid, 'OwlCommander.apk'));
      console.log(`dl/android/OwlCommander.apk (${statSync(join(dlAndroid, 'OwlCommander.apk')).size} bytes)`);
    }
    if (existsSync(androidOtaDir)) {
      for (const f of readdirSync(androidOtaDir)) {
        const src = join(androidOtaDir, f);
        if (statSync(src).isFile()) {
          copyFileSync(src, join(dlAndroid, f));
        }
      }
      console.log(`dl/android/: synced OTA dist from ${androidOtaDir}`);
    }
  }

  // Keep the landing page's DOWNLOAD block in sync with the shipped release.
  const idx = join(out, 'index.html');
  if (existsSync(idx)) {
    let html = readFileSync(idx, 'utf8');
    const fmtMb = (bytes, fallback) =>
      bytes ? `${(bytes / 1048576).toFixed(1).replace(/\.0$/, '')} MB` : fallback;
    const esize = fmtMb(manifest.exe_size, '12.1 MB');
    const zsize = fmtMb(manifest.zip_size, esize);
    const androidNshPath = join(repo, 'app-android', 'nsh.json');
    const aver = existsSync(androidNshPath)
      ? String(JSON.parse(readFileSync(androidNshPath, 'utf8')).version || '0.1.0')
      : '0.1.0';
    const asize = existsSync(androidApk) ? fmtMb(statSync(androidApk).size, '15.7 MB') : '15.7 MB';
    html = html.replace(
      /const DOWNLOAD=\{[^}]*\}/,
      `const DOWNLOAD={version:"${relVer}",size:"${esize}",url:"${manifest.exe_url || 'dl/OwlCommander-setup.exe'}",zip:"${manifest.zip_url || 'dl/OwlCommander-portable.zip'}",zsize:"${zsize}",tailcat:"dl/tools/tailcat.exe",apk:"dl/android/OwlCommander.apk",aver:"${aver}",asize:"${asize}"}`,
    );
    writeFileSync(idx, html);
  }
} else {
  console.warn('warning: no release setup exe or portable zip found; dl/ skipped');
}

function size(dir) {
  let n = 0;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) {
      n += size(p);
    } else {
      if (st.size > CF_MAX_BYTES) {
        throw new Error(`Cloudflare Pages 25 MiB limit exceeded (${(st.size / 1048576).toFixed(2)} MiB): ${p}`);
      }
      n += st.size;
    }
  }
  return n;
}

// Verify _site/demo/ is complete (all manifest-referenced runtime, WASM, icon bundle, and start script).
const outDemoDir = join(out, 'demo');
const outDemoIndex = join(outDemoDir, 'index.html');
const outDemoManifest = join(outDemoDir, 'demo-manifest.json');
if (!existsSync(outDemoIndex) || !readFileSync(outDemoIndex, 'utf8').includes('id="nsh-app"')) {
  throw new Error('publish verification failed: _site/demo/index.html is missing or invalid');
}
if (!existsSync(outDemoManifest)) {
  throw new Error('publish verification failed: _site/demo/demo-manifest.json is missing');
}
const dm = JSON.parse(readFileSync(outDemoManifest, 'utf8'));
for (const key of ['wasm', 'runtime', 'iconsScript', 'startScript']) {
  if (dm[key] && !existsSync(join(outDemoDir, dm[key]))) {
    throw new Error(`publish verification failed: _site/demo/${dm[key]} (${key}) is missing`);
  }
}

// Inject early same-origin fetch handoff into _site/index.html <head> so the browser starts
// streaming the Live Demo WASM & critical side modules immediately at T~25ms, and demo/index.html
// adopts the exact same in-flight Response promises (zero duplicate downloads!).
const idxOut = join(out, 'index.html');
if (existsSync(idxOut) && Array.isArray(dm.earlyFetch) && dm.earlyFetch.length > 0) {
  let idxHtml = readFileSync(idxOut, 'utf8');
  if (!idxHtml.includes('__owlDemoFetch')) {
    const handoffScript =
      `<script>(function(){if(window.self!==window.top)return;var m=window.__owlDemoFetch=new Map();` +
      `${JSON.stringify(dm.earlyFetch)}.forEach(function(p){var u=new URL("demo/"+p,document.baseURI).href;` +
      `var r=fetch(u);r.catch(function(){});m.set(u,r);});})();</script>`;
    idxHtml = idxHtml.replace('<meta name="viewport"', `${handoffScript}\n<meta name="viewport"`);
    writeFileSync(idxOut, idxHtml);
  }
}

console.log(`built _site/ (${copied} entries, ${(size(out) / 1024).toFixed(0)} KiB)`);
console.log('deploy: npx wrangler pages deploy --branch master  (output dir + bindings come from wrangler.toml)');
