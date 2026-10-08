// Build the deployable site bundle in Homepage/_site/.
// Copies the static pages + assets, and docs/guide -> guide/ so the Support
// page works after deployment (the dev server maps /guide/ instead).
// Excludes dev-only clutter: _reference/, _probe*.html, _scenes.html,
// scripts/, node_modules, *.cmd launchers, _strings.txt.
import { cpSync, mkdirSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(here, '..');            // Homepage/
const repo = join(home, '..');            // repository root
const out = join(home, '_site');

const INCLUDE = [
  'index.html', 'features.html', 'interface.html',
  'architecture.html', 'download.html', 'support.html', 'help.html',
  'css', 'js', 'i18n', 'assets', 'favicon.ico',
];

rmSync(out, { recursive: true, force: true });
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

// Release zips ship inside the bundle so DOWNLOAD.url (dist/…) resolves.
const dist = join(repo, 'dist');
if (existsSync(dist)) {
  for (const f of readdirSync(dist)) {
    if (f.endsWith('.zip')) {
      mkdirSync(join(out, 'dist'), { recursive: true });
      cpSync(join(dist, f), join(out, 'dist', f));
      copied++;
    }
  }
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
console.log('deploy: npx wrangler pages deploy _site --project-name owlcommander');
