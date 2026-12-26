// Zero-dependency static preview server for the OwlCommander homepage.
import http from 'node:http';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The user guide lives in the repo's docs/; the preview server maps /guide/
// onto it so docs/guide stays the single source of truth. The publish script
// copies the same folder into the deploy bundle.
const guideRoot = path.resolve(root, '..', 'docs', 'guide');
const port = Number(process.env.PORT || 4280);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.bin': 'application/octet-stream',
};

http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file;
    if (pathname === '/guide' || pathname.startsWith('/guide/')) {
      file = path.resolve(guideRoot, '.' + pathname.slice('/guide'.length));
      if (!file.startsWith(guideRoot + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
    } else {
      file = path.resolve(root, '.' + pathname);
      if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); res.end('Forbidden'); return; }
    }
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    const content = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404</h1><p><a href="/">Back to OwlCommander</a></p>');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`OwlCommander homepage preview: http://127.0.0.1:${port}`);
  if (!existsSync(path.join(root, 'demo', 'index.html'))) {
    console.warn('[serve] warning: Homepage/demo/index.html is missing — run "node web-demo/build.mjs" to build the Live Demo.');
  }
});
