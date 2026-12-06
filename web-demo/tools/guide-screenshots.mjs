// Regenerates the user-guide screenshots in docs/guide/images/ from the
// packaged web demo (the real NSH app UI running in WebAssembly), with
// headless Microsoft Edge over CDP. No guide rings or HUD are drawn: the demo
// runs in explore mode with `hud=none`, and the UI is driven with real input.
//
// Usage (after `node web-demo/build.mjs`):
//   node web-demo/tools/guide-screenshots.mjs [<demo-dir>] [<images-dir>] [--port 8757]
// Defaults: web-demo/dist/OwlCommander → docs/guide/images
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..");
const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith("--") && !(args[i - 1] ?? "").startsWith("--"));
const site = resolve(positional[0] ?? join(repo, "web-demo", "dist", "OwlCommander"));
const out = resolve(positional[1] ?? join(repo, "docs", "guide", "images"));
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const port = Number(opt("--port", "8757"));
const devPort = port + 1;
const edge = opt("--edge", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
// The guide's image size, at 1:1 so the two panes get real column room.
const VIEW = { width: 1616, height: 1028, deviceScaleFactor: 1 };
const STEP_TIMEOUT_MS = 30_000;

if (!existsSync(join(site, "index.html"))) {
  console.error(`no index.html in ${site} (run node web-demo/build.mjs first)`);
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};
const notFound = [];
const server = createServer((req, res) => {
  const reqPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(site, reqPath));
  if (!file.startsWith(site)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    notFound.push(reqPath);
    return res.writeHead(404).end();
  }
  res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));

const profile = join(tmpdir(), `owl-guide-shots-${Date.now()}`);
const browser = spawn(edge, [
  "--headless=new",
  `--remote-debugging-port=${devPort}`,
  `--user-data-dir=${profile}`,
  "--hide-scrollbars",
  "--no-first-run",
  "--disable-extensions",
  "about:blank",
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const finish = (code) => {
  try {
    browser.kill();
  } catch {}
  server.close();
  process.exit(code);
};

let wsUrl = null;
for (let i = 0; i < 100 && !wsUrl; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${devPort}/json`)).json();
    wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? null;
  } catch {}
}
if (!wsUrl) {
  console.error("Edge DevTools endpoint did not come up");
  finish(1);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === "Runtime.exceptionThrown") {
    errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
  }
});
const send = (method, params = {}) =>
  new Promise((r, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`CDP ${method} timed out`)), STEP_TIMEOUT_MS);
    pending.set(id, (m) => {
      clearTimeout(timer);
      r(m);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evalJs = async (expr) =>
  (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const waitFor = async (expr, what) => {
  const end = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < end) {
    if (await evalJs(expr)) return;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}`);
};
const click = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
};
const key = async (k, code, vk, modifiers = 0) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const typeText = async (text) => {
  for (const ch of text) await send("Input.insertText", { text: ch });
};
const shot = async (name) => {
  // Park the pointer outside the window so no hover state is captured.
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: VIEW.width - 1, y: VIEW.height - 1 });
  await sleep(400);
  const r = await send("Page.captureScreenshot", { format: "png" });
  const file = join(out, `${name}.png`);
  writeFileSync(file, Buffer.from(r.result.data, "base64"));
  console.log(`wrote ${file}`);
};
const boxOf = (selector) =>
  evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  })()`);

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { ...VIEW, mobile: false });

const open = async (lang) => {
  const hash = `explore=&hud=none&autoplay=0&theme=night-owl%3Alight&lang=${encodeURIComponent(lang)}`;
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/?shots=${Date.now()}#${hash}` });
  await waitFor(
    "(() => { const t = document.body && document.body.innerText || ''; return t.includes('Projects') && !!document.querySelector('[data-testid=\"left-dock-container\"]'); })()",
    `the demo (${lang})`,
  );
  await sleep(1500);
};

try {
  for (const lang of ["en", "zh-CN", "zh-TW"]) {
    await open(lang);
    await shot(`main-${lang}`);

    // Ctrl+F opens the instant search window; type a query so it has results.
    await click(VIEW.width * 0.45, VIEW.height * 0.45);
    await key("f", "KeyF", 70, 2);
    await waitFor("!!document.querySelector('[data-testid=\"centered-dialog\"], [data-testid=\"modal-frame\"]')", `search popup (${lang})`);
    await sleep(400);
    await typeText("owl");
    await sleep(1600);
    await shot(`search-${lang}`);
  }

  // Tree view (English): the toolbar's File Tree View toggle on the active pane.
  await open("en");
  // Activate the left pane (Projects has sub-folders) before toggling.
  const left = await boxOf('[data-testid="file-pane-pane-1"]');
  if (!left) throw new Error("left pane not found");
  await click(left.x, left.y + 260);
  await sleep(300);
  const tree = await boxOf('[data-testid="toolbar-icon-File Tree View"], [aria-label="File Tree View"], [title="File Tree View"]');
  if (!tree) throw new Error("File Tree View toolbar button not found");
  await click(tree.x, tree.y);
  await sleep(1000);
  // Expand the first folder so the tree shows nesting.
  const expanded = await evalJs(`(() => {
    const pane = document.querySelector('[data-testid="file-pane-pane-1"]');
    // The chevron sits left of the folder icon on the "OwlCommander" row.
    const t = pane && [...pane.querySelectorAll("*")].find(e => e.children.length === 0 && e.textContent === "OwlCommander" && e.getBoundingClientRect().width > 0);
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: r.x - 36, y: r.y + r.height / 2, id: "OwlCommander row chevron" };
  })()`);
  if (expanded) {
    await click(expanded.x, expanded.y);
    await sleep(1000);
  }
  console.log("tree expander:", expanded ? expanded.id : "none");
  await shot("tree-view");

  if (errors.length || notFound.length) {
    console.error(JSON.stringify({ errors, notFound }, null, 2));
    finish(1);
  }
  finish(0);
} catch (e) {
  console.error(String(e?.stack ?? e));
  console.error(JSON.stringify({ errors, notFound }, null, 2));
  finish(1);
}
