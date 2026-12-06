// Headless Microsoft Edge CDP verification for OwlCommander web-demo (and Homepage).
// Usage:
//   node web-demo/tools/headless-check.mjs <site-dir> <out-dir> [--hash "scene=1"] [--port 8747] [--homepage]
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";

const args = process.argv.slice(2);
const site = resolve(args[0] ?? "");
const out = resolve(args[1] ?? "");
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const isHomepage = args.includes("--homepage");
const isHelp = args.includes("--help");
const edge = opt("--edge", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
const port = Number(opt("--port", "8747"));
const hash = opt("--hash", "");
const pathPart = opt("--path", isHelp ? "help.html" : "");
const devPort = port + 1;

if (!existsSync(join(site, "index.html"))) {
  console.error(`no index.html in ${site}`);
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".bin": "application/octet-stream",
};

const requests = [];
const server = createServer((req, res) => {
  const reqPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(site, reqPath));
  if (!file.startsWith(site)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    requests.push({ path: reqPath, status: 404 });
    return res.writeHead(404).end();
  }
  requests.push({ path: reqPath, status: 200, bytes: statSync(file).size });
  res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));

const profile = join(tmpdir(), `owl-web-demo-edge-${Date.now()}`);
const browser = spawn(edge, [
  "--headless=new",
  `--remote-debugging-port=${devPort}`,
  `--user-data-dir=${profile}`,
  "--window-size=1280,800",
  "--hide-scrollbars",
  "--no-first-run",
  "--disable-extensions",
  "about:blank",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 100 && !wsUrl; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${devPort}/json`)).json();
    wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? null;
  } catch {
    // waiting
  }
}
if (!wsUrl) throw new Error("Edge DevTools endpoint did not come up");

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));

let seq = 0;
const pending = new Map();
const consoleLog = [];
const exceptions = [];
const failed = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
    return;
  }
  if (msg.method === "Runtime.consoleAPICalled") {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(" ");
    consoleLog.push({ type: msg.params.type, text });
  } else if (msg.method === "Runtime.exceptionThrown") {
    const d = msg.params.exceptionDetails;
    exceptions.push(d.exception?.description ?? d.text);
  } else if (msg.method === "Log.entryAdded") {
    consoleLog.push({ type: `log-${msg.params.entry.level}`, text: msg.params.entry.text, url: msg.params.entry.url });
  } else if (msg.method === "Network.loadingFailed") {
    failed.push(msg.params.errorText);
  }
});

const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });

await send("Runtime.enable");
await send("Log.enable");
await send("Network.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: isHelp ? 1680 : 1280,
  height: isHelp ? 960 : isHomepage ? 900 : 720,
  deviceScaleFactor: 1,
  mobile: false,
});

const t0 = Date.now();
await send("Page.navigate", { url: `http://127.0.0.1:${port}/${pathPart}${hash ? `#${hash}` : ""}` });

const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(r.result.data, "base64"));
};
const evalJs = async (expr) =>
  (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const click = async (x, y) => {
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
};

let summary;

if (isHelp) {
  let helpReadyMs = null;
  for (let i = 0; i < 300; i++) {
    await sleep(150);
    const ok = await evalJs(`(() => {
      const f = document.querySelector('#host iframe');
      if (!f) return false;
      try {
        const d = f.contentDocument;
        if (!d) return false;
        const txt = (d.body && d.body.innerText) || '';
        return txt.includes('OwlCommander') && txt.includes('Projects');
      } catch { return false; }
    })()`);
    if (ok) {
      helpReadyMs = Date.now() - t0;
      break;
    }
  }
  await sleep(900);
  const welcomeCheck = await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'welcome') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
    return idx;
  })()`);
  await sleep(500);
  const welcomeRingInfo = await evalJs(`(() => {
    const ring = document.querySelector('#coach .ring');
    const coach = document.querySelector('#coach');
    return {
      ringOpacity: ring ? getComputedStyle(ring).opacity : null,
      overviewClass: coach ? coach.classList.contains('overview') : null,
      lastHi: window.COACH ? window.COACH.lastHi : null,
    };
  })()`);
  await shot("00-help-welcome-no-outer-ring");

  // Step: owlbtn — verify exact TitleBar owl button target rect (w<=40, h<=40, top-right)
  await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'owlbtn') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
  })()`);
  await sleep(500);
  const owlbtnInfo = await evalJs("({ lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");
  await shot("01-help-owlbtn-measured");

  // Step: themebtn — verify exact TitleBar mode button & Light/Dark mutation
  await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'themebtn') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
  })()`);
  await sleep(1100);
  const themebtnInfo = await evalJs("({ lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");
  await shot("02-help-themebtn-measured");

  // Step: toolbar — verify multi-beat cursor glide across toolbar controls
  await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'toolbar') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
  })()`);
  await sleep(2200);
  const toolbarInfo = await evalJs("({ scale: window.APP?.scale, iframeTransform: document.querySelector('#host iframe')?.style?.transform || null, lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");
  await shot("03-help-toolbar-choreo");

  // Step: tabs-switch & left-tabs — verify multi-beat cursor movement + real app DOM state changes
  await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'tabs-switch') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
  })()`);
  await sleep(1650);
  const tabsSwitchInfo = await evalJs("({ lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");

  await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'left-tabs') : -1;
    if (idx >= 0 && window.COACH) window.COACH.go(idx);
  })()`);
  await sleep(1600);
  const leftTabsInfo = await evalJs("({ lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");
  await shot("04-help-left-tabs-choreo");

  // Verify Details card renders crisp & on top of .coach Spotlight, plus Spotlight OFF hides BOTH .ring and .ptr
  const detailsLayering = await evalJs(`(() => {
    const detBtn = document.querySelector('[data-c="details"]');
    if (detBtn) detBtn.click();
    const det = document.querySelector('.details');
    const coach = document.querySelector('#coach');
    return {
      detailsOpen: det ? det.classList.contains('open') : false,
      detailsZIndex: det ? Number(getComputedStyle(det).zIndex) : null,
      coachZIndex: coach ? Number(getComputedStyle(coach).zIndex) : null,
    };
  })()`);
  await shot("04b-help-details-on-top");
  await evalJs("document.querySelector('[data-c=\"closedetails\"]')?.click()");

  const spotlightOffInfo = await evalJs(`(() => {
    const tog = document.getElementById('togDim');
    if (tog) tog.click();
    const coach = document.querySelector('#coach');
    const ring = document.querySelector('#coach .ring');
    const ptr = document.querySelector('#coach .ptr');
    return {
      dim: window.COACH ? window.COACH.dim : null,
      nodimClass: coach ? coach.classList.contains('nodim') : null,
      coachDisplay: coach ? getComputedStyle(coach).display : null,
      ringDisplay: ring ? getComputedStyle(ring).display : null,
      ptrDisplay: ptr ? getComputedStyle(ptr).display : null,
    };
  })()`);
  await shot("04c-help-spotlight-off-clean");
  await evalJs("document.getElementById('togDim')?.click()");
  await sleep(200);
  const spotlightRestoredInfo = await evalJs(`(() => {
    const coach = document.querySelector('#coach');
    const ring = document.querySelector('#coach .ring');
    const ptr = document.querySelector('#coach .ptr');
    return {
      dim: window.COACH ? window.COACH.dim : null,
      coachDisplay: coach ? getComputedStyle(coach).display : null,
      ringOpacity: ring ? getComputedStyle(ring).opacity : null,
      ptrOpacity: ptr ? getComputedStyle(ptr).opacity : null,
    };
  })()`);

  // Jump to Bulk rename step via sidebar click, verify dialog opens inside real NSH Wasm app, toggle dark/light
  const stepJump = await evalJs(`(() => {
    const idx = window.STEPS ? window.STEPS.findIndex(s => s.id === 'power-bulk') : -1;
    if (idx < 0 || !window.COACH) return null;
    window.COACH.go(idx);
    return window.STEPS[idx].id;
  })()`);
  await sleep(1000);
  const powerBulkInfo = await evalJs("({ lastHi: window.COACH?.lastHi, ptrHistory: window.COACH?.ptrHistory })");
  const darkToggled = await evalJs(`(() => {
    const b = document.getElementById('btnMode');
    if (b) b.click();
    return document.getElementById('selTheme')?.options?.length || 0;
  })()`);
  await sleep(800);
  await shot("05-help-bulk-dark-spotlight");

  await evalJs("document.getElementById('btnReset')?.click()");
  await sleep(500);

  const hostInfo = await evalJs(`(() => {
    const f = document.querySelector('#host iframe');
    const r = f ? f.getBoundingClientRect() : null;
    const d = f && f.contentDocument;
    return {
      src: f?.getAttribute('src') || null,
      rect: r ? { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null,
      hasFrame: Boolean(d?.querySelector('[data-testid="demo-frame"]')),
      textLen: (d?.body?.innerText || '').length,
      stepCount: window.STEPS ? window.STEPS.length : 0,
    };
  })()`);

  summary = {
    mode: "help",
    helpReadyMs,
    welcomeCheck,
    welcomeRingInfo,
    owlbtnInfo,
    themebtnInfo,
    toolbarInfo,
    tabsSwitchInfo,
    leftTabsInfo,
    detailsLayering,
    spotlightOffInfo,
    spotlightRestoredInfo,
    powerBulkInfo,
    stepJump,
    themeCount: darkToggled,
    hostInfo,
    consoleErrors: consoleLog.filter((m) => m.type === "error" || m.type === "log-error"),
    exceptions,
    failedRequests: failed,
    notFound: requests.filter((r) => r.status === 404),
    totalRequests: requests.length,
  };
} else if (!isHomepage) {
  let firstFrameMs = null;
  for (let i = 0; i < 300; i++) {
    await sleep(100);
    const ready = await evalJs(
      "(() => { const t = (document.body && document.body.innerText) || ''; return t.includes('Projects') && t.includes('OwlCommander'); })()",
    );
    if (ready) {
      firstFrameMs = Date.now() - t0;
      break;
    }
  }
  await sleep(1200);
  await shot("01-demo-initial");

  // Click Explore chip so visitor interaction works
  const explorePos = await evalJs(
    "(() => { const el = [...document.querySelectorAll('*')].find(e => e.textContent === 'Explore' && e.children.length === 0); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
  );
  if (explorePos) {
    await click(explorePos.x, explorePos.y);
    await sleep(600);
  }
  await shot("02-demo-explore");

  // v0.2.01 Quick Access: drives show usage as used / total in the one sidebar
  const sidebarText = await evalJs("document.querySelector('[data-testid=\"left-dock-container\"]')?.innerText || document.body.innerText");
  await shot("03-demo-quick-access");

  // v0.2.01 System scene: Task Manager tree + Disk Scanner treemap + telemetry
  await evalJs("window.postMessage({ type: 'owl-demo-set', scene: 'system', autoplay: true }, '*')");
  let systemSeen = { taskManager: false, diskScan: false, telemetry: false };
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const now = await evalJs(`(() => ({
      taskManager: !!document.querySelector('[data-testid^="task-manager-"]'),
      diskScan: !!document.querySelector('[data-testid^="treemap-"], [data-testid^="disk-scan-"]'),
      telemetry: !!document.querySelector('[data-testid="statusbar-telemetry"]'),
    }))()`);
    if (now) for (const k of Object.keys(systemSeen)) systemSeen[k] ||= now[k];
    if (i === 10) await shot("03b-demo-system-task-manager");
    if (systemSeen.taskManager && systemSeen.diskScan && systemSeen.telemetry && i > 24) break;
  }
  await shot("03c-demo-system-disk-scan");

  // Send postMessage to switch to scene 6 (Markdown preview) & dark nsh theme
  await evalJs(
    "window.postMessage({ type: 'owl-demo-set', scene: 'preview', theme: 'nsh:dark', autoplay: false }, '*')",
  );
  await sleep(800);
  await shot("04-demo-scene6-nsh-dark");

  const textsSnapshot = await evalJs("document.body.innerText.slice(0, 1200)");
  summary = {
    mode: "standalone-demo",
    firstFrameMs,
    exploreClicked: Boolean(explorePos),
    systemScene: systemSeen,
    hasAttentionMd: textsSnapshot?.includes("Attention.md") ?? false,
    hasProjects: textsSnapshot?.includes("Projects") ?? false,
    hasDrives: /148\s*\/\s*512\s*GB|148 GB free/.test(sidebarText || ""),
    consoleErrors: consoleLog.filter((m) => m.type === "error" || m.type === "log-error"),
    exceptions,
    failedRequests: failed,
    notFound: requests.filter((r) => r.status === 404),
    totalRequests: requests.length,
  };
} else {
  // Homepage verification: check both #heroMock and #tourMock real iframes
  let heroReadyMs = null;
  for (let i = 0; i < 300; i++) {
    await sleep(150);
    const ok = await evalJs(`(() => {
      const f = document.querySelector('#heroMock iframe');
      if (!f) return false;
      try {
        const d = f.contentDocument;
        if (!d) return false;
        const txt = (d.body && d.body.innerText) || '';
        return txt.includes('OwlCommander') && txt.includes('Projects');
      } catch { return false; }
    })()`);
    if (ok) {
      heroReadyMs = Date.now() - t0;
      break;
    }
  }
  await sleep(1000);
  await shot("01-homepage-hero");

  // Mid-scroll overlap check inside #pageScroll (scroll 160px)
  await evalJs("(() => { const s = document.getElementById('pageScroll'); if (s) s.scrollTop = 160; })()");
  await sleep(300);
  const scrollGeometry = await evalJs(`(() => {
    const nav = document.getElementById('nav')?.getBoundingClientRect();
    const sc = document.getElementById('pageScroll')?.getBoundingClientRect();
    const h1 = document.querySelector('.hero h1')?.getBoundingClientRect();
    return {
      navBottom: nav ? Math.round(nav.bottom) : null,
      scrollContainerTop: sc ? Math.round(sc.top) : null,
      gapPx: (nav && sc) ? Math.round(sc.top - nav.bottom) : null,
      h1TopWhileScrolled: h1 ? Math.round(h1.top) : null,
      themeButtonsCount: document.querySelectorAll('#themePick [data-tfam]').length,
      statsText: [...document.querySelectorAll('.stat')].map(e => e.innerText.replace(/\\s+/g,' ').trim()),
    };
  })()`);
  await shot("01b-homepage-midscroll");

  // Scroll to #tourMock and wait for its iframe to mount
  await evalJs("document.querySelector('#tour')?.scrollIntoView({ behavior: 'instant' })");
  let tourReadyMs = null;
  for (let i = 0; i < 300; i++) {
    await sleep(150);
    const ok = await evalJs(`(() => {
      const f = document.querySelector('#tourMock iframe');
      if (!f) return false;
      try {
        const d = f.contentDocument;
        if (!d) return false;
        const txt = (d.body && d.body.innerText) || '';
        return txt.includes('OwlCommander') && txt.includes('Projects');
      } catch { return false; }
    })()`);
    if (ok) {
      tourReadyMs = Date.now() - t0;
      break;
    }
  }
  await sleep(1200);
  await shot("02-homepage-tour");

  // Every chapter: click it, let the scene start, and record its caption.
  const chapterSweep = [];
  for (const id of (await evalJs("[...document.querySelectorAll('.chapter')].map(c => c.dataset.id)")) || []) {
    await evalJs(`(() => {
      const ch = document.querySelector('.chapter[data-id="${id}"]');
      if (ch) { ch.scrollIntoView({ behavior: 'instant', block: 'center' }); ch.click(); }
    })()`);
    await sleep(1500);
    chapterSweep.push(
      await evalJs(`(() => ({
        id: ${JSON.stringify(id)},
        on: document.querySelector('.chapter[data-id="${id}"]')?.classList.contains('on') || false,
        caption: document.getElementById('tourCap')?.textContent || '',
        frame: Boolean(document.querySelector('#tourMock iframe')?.contentDocument?.querySelector('[data-testid="demo-frame"]')),
      }))()`),
    );
  }

  // Click the new v0.2.01 System chapter, then preview and themes
  await evalJs(`(() => {
    const ch = document.querySelector('.chapter[data-id="system"]');
    if (ch) { ch.scrollIntoView({ behavior: 'instant', block: 'center' }); ch.click(); }
  })()`);
  await sleep(2600);
  const systemChapter = await evalJs(`(() => {
    const ch = document.querySelector('.chapter[data-id="system"]');
    const d = document.querySelector('#tourMock iframe')?.contentDocument;
    return {
      present: Boolean(ch),
      label: ch?.querySelector('.n')?.textContent || null,
      caption: document.getElementById('tourCap')?.textContent || null,
      taskManagerVisible: Boolean(d?.querySelector('[data-testid^="task-manager-"]')),
    };
  })()`);
  await shot("02b-homepage-tour-system");

  await evalJs(`(() => {
    const ch6 = document.querySelector('.chapter[data-id="preview"]');
    if (ch6) { ch6.scrollIntoView({ behavior: 'instant', block: 'center' }); ch6.click(); }
  })()`);
  await sleep(1400);
  await shot("03-homepage-tour-ch6");

  await evalJs(`(() => {
    const ch8 = document.querySelector('.chapter[data-id="themes"]');
    if (ch8) { ch8.scrollIntoView({ behavior: 'instant', block: 'center' }); ch8.click(); }
  })()`);
  await sleep(1200);
  const pickedTheme = await evalJs(`(() => {
    const btn = document.querySelector('#themePick [data-tfam="nsh"]') || document.querySelector('#themePick [data-tfam="studio"]');
    if (!btn) return null;
    btn.click();
    return btn.getAttribute('data-tfam');
  })()`);
  await sleep(900);
  await shot("04-homepage-tour-theme-switched");

  const heroIframeInfo = await evalJs(`(() => {
    const f = document.querySelector('#heroMock iframe');
    const r = f ? f.getBoundingClientRect() : null;
    const d = f && f.contentDocument;
    return {
      src: f?.getAttribute('src') || null,
      rect: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
      hasFrame: Boolean(d?.querySelector('[data-testid="demo-frame"]')),
      textLen: (d?.body?.innerText || '').length,
    };
  })()`);

  const tourIframeInfo = await evalJs(`(() => {
    const f = document.querySelector('#tourMock iframe');
    const r = f ? f.getBoundingClientRect() : null;
    const d = f && f.contentDocument;
    return {
      src: f?.getAttribute('src') || null,
      rect: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
      hasFrame: Boolean(d?.querySelector('[data-testid="demo-frame"]')),
      textLen: (d?.body?.innerText || '').length,
      sample: (d?.body?.innerText || '').slice(0, 400),
    };
  })()`);

  summary = {
    mode: "homepage",
    heroReadyMs,
    tourReadyMs,
    pickedTheme,
    systemChapter,
    chapterSweep,
    chapterCount: await evalJs("document.querySelectorAll('.chapter').length"),
    scrollGeometry,
    heroIframeInfo,
    tourIframeInfo,
    consoleErrors: consoleLog.filter((m) => m.type === "error" || m.type === "log-error"),
    exceptions,
    failedRequests: failed,
    notFound: requests.filter((r) => r.status === 404),
    totalRequests: requests.length,
  };
}

writeFileSync(join(out, "headless-summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

ws.close();
browser.kill();
server.close();
process.exit(0);
