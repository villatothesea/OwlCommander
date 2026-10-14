// Build the deployable site bundle in Homepage/_site/.
// Copies the static pages + assets, and docs/guide -> guide/ so the Support
// page works after deployment (the dev server maps /guide/ instead).
// Excludes dev-only clutter: _reference/, _probe*.html, _scenes.html,
// scripts/, node_modules, *.cmd launchers, _strings.txt.
import { cpSync, copyFileSync, mkdirSync, rmSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(here, '..');            // Homepage/
const repo = join(home, '..');            // repository root
const out = join(home, '_site');

const INCLUDE = [
  'index.html', 'help.html', 'feedback.html', 'changelog.html',
  'robots.txt', '_redirects',
  'css', 'js', 'i18n', 'assets', 'favicon.ico',
];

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
// dl/ — bare-exe channel for the download button and the in-app updater
// (dl/latest.json). Source of truth: the packaged portable folder in dist/
// matching the crate version (exe + README ship together and stay in sync);
// artifacts/release-v* serve as an exe-only fallback.
// ---------------------------------------------------------------------------
const dist = join(repo, 'dist');
const cargoToml = join(repo, 'vendor', 'gpui-component', 'examples', 'dock', 'Cargo.toml');
const crateVer = existsSync(cargoToml)
  ? (/^\s*version\s*=\s*"([^"]+)"/m.exec(readFileSync(cargoToml, 'utf8')) || [])[1]
  : null;
// Display form pads the patch to two digits ("0.1.1" -> "0.1.01"); semver
// forbids a literal leading zero, so the pad happens at publication time.
const padPatch = v => {
  const p = (v || '').split('.');
  return p.length >= 3 ? `${p[0]}.${p[1]}.${p[2].padStart(2, '0')}` : v;
};
const crateVerDisp = padPatch(crateVer);

const sha256 = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const candidates = [];
if (existsSync(dist)) {
  for (const d of readdirSync(dist)) {
    const m = /^OwlCommander-(.+)-portable$/.exec(d);
    if (!m) continue;
    const exe = join(dist, d, 'OwlCommander.exe');
    if (existsSync(exe)) {
      candidates.push({
        version: m[1], exe,
        readme: join(dist, d, 'README.txt'),
      });
    }
  }
}
const art = join(repo, 'artifacts');
if (existsSync(art)) {
  for (const d of readdirSync(art)) {
    const m = /^release-v(.+)$/.exec(d);
    if (!m) continue;
    const exe = readdirSync(join(art, d)).find(f => f.endsWith('.exe'));
    if (exe) candidates.push({ version: m[1], exe: join(art, d, exe) });
  }
}
// Prefer the crate's declared version (either raw or padded form); among
// equals, newest exe wins.
const rel = candidates
  .sort((a, b) => statSync(b.exe).mtimeMs - statSync(a.exe).mtimeMs)
  .sort(
    (a, b) =>
      (b.version === crateVer || b.version === crateVerDisp) -
      (a.version === crateVer || a.version === crateVerDisp),
  )[0];

if (rel) {
  const dl = join(out, 'dl');
  mkdirSync(dl, { recursive: true });
  copyFileSync(rel.exe, join(dl, 'OwlCommander.exe'));
  const exeHash = sha256(rel.exe);
  writeFileSync(join(dl, 'OwlCommander.exe.sha256'), `${exeHash}  OwlCommander.exe\n`);
  const relVer = padPatch(rel.version);
  const manifest = {
    version: relVer,
    exe_url: 'dl/OwlCommander.exe',
    exe_size: statSync(join(dl, 'OwlCommander.exe')).size,
    sha256_url: 'dl/OwlCommander.exe.sha256',
  };
  if (rel.readme && existsSync(rel.readme)) {
    copyFileSync(rel.readme, join(dl, 'README.txt'));
    manifest.readme_url = 'dl/README.txt';
    manifest.readme_sha256 = sha256(rel.readme);
  }
  // Portable zip (dist/OwlCommander-<ver>-windows-x64-portable.zip) ships
  // alongside the bare exe under a stable name — full bundle for users who
  // want the tools/ directory contents (e.g. tailcat) preinstalled.
  const zipSrc = join(dist, `OwlCommander-${rel.version}-windows-x64-portable.zip`);
  if (existsSync(zipSrc)) {
    const zipOut = 'OwlCommander-portable.zip';
    copyFileSync(zipSrc, join(dl, zipOut));
    writeFileSync(join(dl, `${zipOut}.sha256`), `${sha256(zipSrc)}  ${zipOut}\n`);
    manifest.zip_url = `dl/${zipOut}`;
    manifest.zip_size = statSync(join(dl, zipOut)).size;
    manifest.zip_sha256_url = `dl/${zipOut}.sha256`;
  }
  writeFileSync(join(dl, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`dl/: v${relVer} (${manifest.exe_size} bytes) from ${rel.exe}`);
  copied += 3;

  // dl/tools/ — CDN fallback mirror for runtime components the bare exe
  // downloads on demand (yazi_tailcat::TAILCAT_CDN_URL points here).
  const tools = join(dist, 'tools');
  if (existsSync(tools)) {
    const dlTools = join(dl, 'tools');
    mkdirSync(dlTools, { recursive: true });
    for (const f of readdirSync(tools)) {
      copyFileSync(join(tools, f), join(dlTools, f));
      console.log(`dl/tools/${f} (${statSync(join(dlTools, f)).size} bytes)`);
    }
  }

  // Keep the landing page's DOWNLOAD block in sync with the shipped
  // release (exe + portable zip + mirrored tools).
  const idx = join(out, 'index.html');
  if (existsSync(idx)) {
    let html = readFileSync(idx, 'utf8');
    const zsize = manifest.zip_size ? `${(manifest.zip_size / 1048576).toFixed(0)} MB` : '13 MB';
    html = html.replace(
      /const DOWNLOAD=\{[^}]*\}/,
      `const DOWNLOAD={version:"${relVer}",size:"${(manifest.exe_size / 1048576).toFixed(0)} MB",url:"dl/OwlCommander.exe",zip:"dl/OwlCommander-portable.zip",zsize:"${zsize}",tailcat:"dl/tools/tailcat.exe"}`,
    );
    writeFileSync(idx, html);
  }
} else {
  console.warn('warning: no release exe found; dl/ skipped');
}

function size(dir) {
  let n = 0;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    n += statSync(p).isDirectory() ? size(p) : statSync(p).size;
  }
  return n;
}

console.log(`built _site/ (${copied} entries, ${(size(out) / 1024).toFixed(0)} KiB)`);
console.log('deploy: npx wrangler pages deploy --branch master  (output dir + bindings come from wrangler.toml)');
