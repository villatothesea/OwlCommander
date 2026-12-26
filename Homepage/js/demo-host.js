/* =====================================================================
   OwlCommander Homepage — Real NSH WebAssembly Demo Iframe Host & Theme Helpers
   Replaces the hand-coded replica.js mock on Homepage/index.html.
   ===================================================================== */
"use strict";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Loading-poster styles (one `<style>` for every DemoFrameHost instance).
// The live NSH/WebAssembly demo streams ~147 hashed assets (wasm, runtime,
// app chunk, ~100 icons) before `owl-demo-ready` fires, so a blank iframe
// would otherwise sit as a dead dark rectangle for ~10–20 s on a cold CDN
// load. A subtle status pill covers that gap and fades out on ready.
let demoLoadingCssInstalled = false;
function ensureDemoLoadingCss() {
  if (demoLoadingCssInstalled) return;
  demoLoadingCssInstalled = true;
  const s = document.createElement("style");
  s.textContent =
    ".demo-loading{display:flex;flex-direction:column;background:#0d1117;overflow:hidden}" +
    ".demo-skel-bar{height:34px;padding:0 12px;display:flex;align-items:center;gap:8px;background:#090c11;border-bottom:1px solid rgba(255,255,255,.07)}" +
    ".demo-skel-tab{height:20px;border-radius:6px;background:rgba(255,255,255,.07)}" +
    ".demo-skel-body{flex:1;display:flex;min-height:0}" +
    ".demo-skel-side{width:19%;min-width:140px;padding:12px;display:flex;flex-direction:column;gap:8px;background:#0b0f16;border-right:1px solid rgba(255,255,255,.06)}" +
    ".demo-skel-pane{flex:1;padding:14px;display:flex;flex-direction:column;gap:9px;border-right:1px solid rgba(255,255,255,.05)}" +
    ".demo-skel-row{height:14px;border-radius:4px;background:linear-gradient(90deg,rgba(255,255,255,.04) 25%,rgba(255,255,255,.09) 50%,rgba(255,255,255,.04) 75%);background-size:200% 100%;animation:demoskel-shimmer 1.6s ease-in-out infinite}" +
    ".demo-loading-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;background:radial-gradient(circle at 50% 45%,rgba(13,17,23,.55),rgba(13,17,23,.78))}" +
    ".demo-loading-brand{color:#c9c4b8;font:600 12px/1 'Segoe UI',system-ui,-apple-system,sans-serif;letter-spacing:.24em;text-transform:uppercase;opacity:.85}" +
    ".demo-loading-pill{display:flex;align-items:center;gap:9px;padding:9px 16px;border-radius:999px;" +
    "background:rgba(15,16,20,.88);box-shadow:0 8px 24px rgba(0,0,0,.38),inset 0 0 0 1px rgba(255,255,255,.15);" +
    "backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}" +
    ".demo-loading-dot{width:13px;height:13px;border-radius:50%;border:2px solid rgba(255,255,255,.22);border-top-color:#ffc764;animation:demoloading-spin .8s linear infinite}" +
    ".demo-loading-label{color:#e9e4d6;font:600 13px/1 'Segoe UI',system-ui,-apple-system,sans-serif;letter-spacing:.01em}" +
    ".demo-loading-retry{margin-top:4px;padding:7px 14px;border-radius:8px;border:1px solid rgba(255,199,100,.45);background:rgba(255,181,71,.16);color:#ffd27a;font:600 12.5px/1 'Segoe UI',system-ui,-apple-system,sans-serif;cursor:pointer;pointer-events:auto}" +
    ".demo-loading-retry:hover{background:rgba(255,181,71,.28)}" +
    "@keyframes demoloading-spin{to{transform:rotate(360deg)}}" +
    "@keyframes demoskel-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}" +
    "@media (prefers-reduced-motion:reduce){.demo-loading-dot{animation-duration:1.6s}.demo-skel-row{animation:none}}";
  document.head.appendChild(s);
}

const P = {
  rotate: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5",
  menu: "M3 6h18M3 12h18M3 18h18",
  move: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20",
  recycle: "M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L7 9.5M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7l-1.2-2.1M14 16l-3 3 3 3M8.3 13.6 7 9.5l-4.2 1M9.3 5.6l1.2-2.1a1.8 1.8 0 0 1 3.1 0l4 6.6M17 6l1.6 3.7-4.3 1",
  pencil: "M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",
  ext: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  pie: "M21.21 15.89A10 10 0 1 1 8 2.83M22 12A10 10 0 0 0 12 2v10z",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  term: "M7 11l2-2-2-2M11 13h4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  refresh: "M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5",
  zap: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  lang: "M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6",
};
const icp = (n) => `<svg viewBox="0 0 24 24"><path d="${P[n]}"/></svg>`;

const hex2rgb = (h) => {
  h = h.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const rgb2hex = (r, g, b) =>
  "#" +
  [r, g, b]
    .map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0"))
    .join("");
const mix = (a, b, t) => {
  const A = hex2rgb(a.slice(0, 7));
  const B = hex2rgb(b.slice(0, 7));
  return rgb2hex(...A.map((v, i) => v + (B[i] - v) * t));
};

// Matches all 18 real theme families in app-nsh/src/theme.ts
const FAMILIES = [
  {
    id: "pure",
    name: "Pure Original",
    tag: "Crisp neutral DataGrid surfaces with high-contrast framing.",
    light: { bg: "#ffffff", surface: "#f8f9fb", chrome: "#f3f4f6", text: "#0d1117", accent: "#2563eb", folder: "#f59e0b", borderStrong: "#cbd2de" },
    dark: { bg: "#0f1014", surface: "#15161c", chrome: "#0b0c10", text: "#f8fafc", accent: "#60a5fa", folder: "#f5b041", borderStrong: "#35394a" },
  },
  {
    id: "nsh",
    name: "NSH Neon",
    tag: "Official nsh.dev Citrus neon lime (#a9d63f) on deep obsidian & crisp light surfaces.",
    light: { bg: "#ffffff", surface: "#f2f4f4", chrome: "#e8ecec", text: "#0d1117", accent: "#4a6d0a", folder: "#bf8700", borderStrong: "#afb8c1" },
    dark: { bg: "#0d1117", surface: "#12171e", chrome: "#090c10", text: "#f4f7fb", accent: "#a9d63f", folder: "#d29922", borderStrong: "#30363d" },
  },
  {
    id: "studio",
    name: "Studio Paper",
    tag: "Airy crisp paper white & Studio Obsidian dark with calm neutral chrome.",
    light: { bg: "#ffffff", surface: "#f8f9fb", chrome: "#f4f5f7", text: "#111827", accent: "#1f2937", folder: "#d97706", borderStrong: "#d6dae2" },
    dark: { bg: "#111215", surface: "#0b0c0e", chrome: "#08090b", text: "#f3f4f6", accent: "#3b82f6", folder: "#f59e0b", borderStrong: "#2c2f38" },
  },
  {
    id: "reagle",
    name: "Silver Aluminum",
    tag: "Matte brushed aluminum & anodized graphite with sage-mint accents.",
    light: { bg: "#DDDCD9", surface: "#D4D3D0", chrome: "#C9C8C4", text: "#18191C", accent: "#202226", folder: "#B45309", borderStrong: "#AAA9A4" },
    dark: { bg: "#16171A", surface: "#1B1C20", chrome: "#111215", text: "#F3F3F1", accent: "#E2E2DE", folder: "#D97706", borderStrong: "#3D4048" },
  },
  {
    id: "quartz",
    name: "Frosted Quartz",
    tag: "Frosted quartz mist silver & glazed periwinkle glass rims.",
    light: { bg: "#EAEDF2", surface: "#E2E6ED", chrome: "#D7DCE5", text: "#0F172A", accent: "#628FD0", folder: "#D97706", borderStrong: "#B1BBCB" },
    dark: { bg: "#12151C", surface: "#171B24", chrome: "#0E1016", text: "#F1F5F9", accent: "#88B2EE", folder: "#F59E0B", borderStrong: "#3A4458" },
  },
  {
    id: "quairone",
    name: "QuairOne",
    tag: "QuairMatrix obsidian & clean studio light surfaces.",
    light: { bg: "#ffffff", surface: "#f3f3f5", chrome: "#ededf0", text: "#303035", accent: "#5b43e8", folder: "#d97706", borderStrong: "#d2d2dc" },
    dark: { bg: "#060606", surface: "#0d0d0d", chrome: "#0a0a0c", text: "#f1f1f4", accent: "#8b7cf6", folder: "#fbbf24", borderStrong: "#34343c" },
  },
  {
    id: "naturalist",
    name: "Naturalist Paper",
    tag: "Warm botanical parchment light & forest slate dark.",
    light: { bg: "#f8f0e2", surface: "#f3e7d7", chrome: "#ece0c8", text: "#2b3527", accent: "#2f5743", folder: "#b45309", borderStrong: "#c9bfa5" },
    dark: { bg: "#1b2119", surface: "#151a14", chrome: "#131712", text: "#f2ece0", accent: "#7cb593", folder: "#d4a868", borderStrong: "#3d4739" },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    tag: "Latte pastel light & Mocha soft indigo dark.",
    light: { bg: "#eff1f5", surface: "#e6e9ef", chrome: "#dce0e8", text: "#4c4f69", accent: "#8839ef", folder: "#df8e1d", borderStrong: "#bcc0cc" },
    dark: { bg: "#1e1e2e", surface: "#181825", chrome: "#161622", text: "#eef1fb", accent: "#cba6f7", folder: "#f9e2af", borderStrong: "#45475a" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tag: "Cool twilight slate & crisp daytime mist.",
    light: { bg: "#e1e2e7", surface: "#d5d6db", chrome: "#cbccd1", text: "#343b59", accent: "#34548a", folder: "#8f5e15", borderStrong: "#b4b6c0" },
    dark: { bg: "#1a1b26", surface: "#16161e", chrome: "#14151e", text: "#edf0fc", accent: "#7aa2f7", folder: "#e0af68", borderStrong: "#3b4261" },
  },
  {
    id: "rose-pine",
    name: "Rose Pine",
    tag: "Dawn warm rose parchment & Moon velvet plum.",
    light: { bg: "#faf4ed", surface: "#f2e9e1", chrome: "#e9dfd5", text: "#575279", accent: "#907aa9", folder: "#ea9d34", borderStrong: "#dfdad9" },
    dark: { bg: "#232136", surface: "#1f1d2e", chrome: "#1c1a2a", text: "#f2f0fa", accent: "#c4a7e7", folder: "#f6c177", borderStrong: "#44415a" },
  },
  {
    id: "github",
    name: "GitHub",
    tag: "Clean GitHub Light canvas & GitHub Dark Dimmed.",
    light: { bg: "#ffffff", surface: "#f6f8fa", chrome: "#eaeef2", text: "#1f2328", accent: "#0969da", folder: "#9a6700", borderStrong: "#d0d7de" },
    dark: { bg: "#0d1117", surface: "#010409", chrome: "#090c11", text: "#f0f6fc", accent: "#2f81f7", folder: "#d29922", borderStrong: "#30363d" },
  },
  {
    id: "night-owl",
    name: "Night Owl",
    tag: "Deep navy palette from Night Owl tokens.",
    light: { bg: "#fbfbfb", surface: "#f3f6fa", chrome: "#eaeff5", text: "#1a1929", accent: "#4876d6", folder: "#e0a545", borderStrong: "#b3c0d1" },
    dark: { bg: "#011627", surface: "#071d2e", chrome: "#01111d", text: "#f0f5fb", accent: "#82aaff", folder: "#ecc48d", borderStrong: "#2b5272" },
  },
  {
    id: "nord",
    name: "Arctic Slate",
    tag: "Clean cool slate and glacier blue.",
    light: { bg: "#ffffff", surface: "#f4f7fb", chrome: "#eaf0f6", text: "#0f172a", accent: "#0284c7", folder: "#f59e0b" },
    dark: { bg: "#171c26", surface: "#1e2532", chrome: "#11161f", text: "#f4f7fb", accent: "#38bdf8", folder: "#fbbf24" },
  },
  {
    id: "lavender",
    name: "Violet Studio",
    tag: "Modern crisp violet & soft neutral gray.",
    light: { bg: "#ffffff", surface: "#f8f7fc", chrome: "#f0eef8", text: "#141024", accent: "#6d28d9", folder: "#f59e0b" },
    dark: { bg: "#16151f", surface: "#1d1b29", chrome: "#100f18", text: "#f5f3ff", accent: "#a78bfa", folder: "#fbbf24" },
  },
  {
    id: "mint",
    name: "Emerald Teal",
    tag: "Fresh botanical teal on clean neutral canvas.",
    light: { bg: "#ffffff", surface: "#f3faf8", chrome: "#e6f4f1", text: "#0b201c", accent: "#0d9488", folder: "#f59e0b" },
    dark: { bg: "#121a19", surface: "#172220", chrome: "#0c1211", text: "#f0fdf9", accent: "#2dd4bf", folder: "#fbbf24" },
  },
  {
    id: "forest",
    name: "Sage Leaf",
    tag: "Balanced sage green for calm focus.",
    light: { bg: "#ffffff", surface: "#f4f8f5", chrome: "#e8f0ea", text: "#0f1e14", accent: "#16a34a", folder: "#eab308" },
    dark: { bg: "#131915", surface: "#18211b", chrome: "#0d120f", text: "#f0f9f2", accent: "#4ade80", folder: "#facc15" },
  },
  {
    id: "paper",
    name: "Warm Ivory",
    tag: "Editorial warm white & terracotta accent.",
    light: { bg: "#fffdf9", surface: "#f9f6f0", chrome: "#f2ede3", text: "#1c1917", accent: "#ea580c", folder: "#d97706" },
    dark: { bg: "#1c1917", surface: "#24201d", chrome: "#141210", text: "#fafaf9", accent: "#fb923c", folder: "#f59e0b" },
  },
  {
    id: "graphite",
    name: "Monochrome",
    tag: "Minimal black, white and clean grays.",
    light: { bg: "#ffffff", surface: "#f7f7f7", chrome: "#efefef", text: "#0d1117", accent: "#18181b", folder: "#71717a" },
    dark: { bg: "#111113", surface: "#18181b", chrome: "#0a0a0c", text: "#ffffff", accent: "#e4e4e7", folder: "#a1a1aa" },
  },
];

const famById = (id) => FAMILIES.find((f) => f.id === id) || FAMILIES[0];

function resolveTheme(id) {
  const [f, m] = id.split(":");
  const mode = m === "dark" ? "dark" : "light";
  const s = famById(f)[mode];
  return {
    ...s,
    "border-strong": s.borderStrong || mix(s.bg, s.text, mode === "light" ? 0.2 : 0.22),
  };
}

const themeName = (id) => {
  const [f, m] = id.split(":");
  return famById(f).name + (m === "dark" ? " · Dark" : " · Light");
};

function owlColors(v, mode) {
  if (mode === "light") {
    return { body: v.accent, wing: mix(v.accent, "#000000", 0.14), eye: "#ffffff", pupil: v.text, beak: mix(v.folder, "#ff9f3d", 0.5) };
  }
  return { body: mix(v.accent, v.text, 0.12), wing: mix(v.accent, "#000000", 0.18), eye: mix(v.accent, "#fffbe8", 0.8), pupil: v.bg, beak: mix(v.folder, "#ff9f3d", 0.5) };
}

class DemoFrameHost {
  constructor(hostEl, opts = {}) {
    this.hostEl = hostEl;
    this.hostId = opts.hostId || hostEl?.id || ("demo-" + Math.random().toString(36).slice(2, 8));
    this.baseW = opts.baseW || 1280;
    this.baseH = opts.baseH || 720;
    this.fillStage = Boolean(opts.fillStage);
    this.initialHash = opts.hash || "explore&hud=none";
    this.lazy = Boolean(opts.lazy);
    this.title = opts.title || "OwlCommander live demo";
    this.scale = 1;
    this.ready = false;
    this.mounted = false;
    this.pendingState = {};
    this.lastSentHash = null;
    this.onReady = opts.onReady || null;
    this.onHighlight = opts.onHighlight || null;

    this.viewport = document.createElement("div");
    this.viewport.className = "demo-viewport";
    this.viewport.style.cssText = this.fillStage
      ? "position:relative;width:100%;height:100%;overflow:hidden;border-radius:10px;background:#0f1014;"
      : "position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:10px;background:#0f1014;";

    this.iframe = document.createElement("iframe");
    this.iframe.title = this.title;
    this.iframe.setAttribute("loading", this.lazy ? "lazy" : "eager");
    this.iframe.style.cssText =
      "position:absolute;left:0;top:0;width:1280px;height:720px;border:0;transform-origin:0 0;display:block;background:transparent;";

    this.viewport.appendChild(this.iframe);

    // Loading skeleton poster: mirrors OwlCommander's window chrome while WASM initializes
    // and fades out the instant `owl-demo-ready` fires.
    ensureDemoLoadingCss();
    this.loadingEl = document.createElement("div");
    this.loadingEl.className = "demo-loading";
    this.loadingEl.setAttribute("aria-hidden", "true");
    this.loadingEl.innerHTML =
      '<div class="demo-skel-bar">' +
      '<span class="demo-skel-tab" style="width:108px"></span>' +
      '<span class="demo-skel-tab" style="width:92px;opacity:.6"></span>' +
      '<span class="demo-skel-tab" style="width:116px;opacity:.45"></span>' +
      '</div>' +
      '<div class="demo-skel-body">' +
      '<div class="demo-skel-side">' +
      '<div class="demo-skel-row" style="width:62%"></div>' +
      '<div class="demo-skel-row" style="width:84%"></div>' +
      '<div class="demo-skel-row" style="width:74%"></div>' +
      '<div class="demo-skel-row" style="width:58%;margin-top:10px"></div>' +
      '<div class="demo-skel-row" style="width:80%"></div>' +
      '<div class="demo-skel-row" style="width:68%"></div>' +
      '</div>' +
      '<div class="demo-skel-pane">' +
      '<div class="demo-skel-row" style="width:45%;height:16px"></div>' +
      '<div class="demo-skel-row" style="width:92%"></div>' +
      '<div class="demo-skel-row" style="width:86%"></div>' +
      '<div class="demo-skel-row" style="width:78%"></div>' +
      '<div class="demo-skel-row" style="width:89%"></div>' +
      '<div class="demo-skel-row" style="width:72%"></div>' +
      '</div>' +
      '<div class="demo-skel-pane">' +
      '<div class="demo-skel-row" style="width:40%;height:16px"></div>' +
      '<div class="demo-skel-row" style="width:88%"></div>' +
      '<div class="demo-skel-row" style="width:82%"></div>' +
      '<div class="demo-skel-row" style="width:75%"></div>' +
      '<div class="demo-skel-row" style="width:90%"></div>' +
      '<div class="demo-skel-row" style="width:68%"></div>' +
      '</div>' +
      '</div>' +
      '<div class="demo-loading-overlay">' +
      '<div class="demo-loading-brand">OwlCommander</div>' +
      '<div class="demo-loading-pill"><span class="demo-loading-dot"></span><span class="demo-loading-label">Loading live demo…</span></div>' +
      '</div>';
    this.loadingEl.style.cssText =
      "position:absolute;inset:0;z-index:2;pointer-events:none;opacity:1;transition:opacity .3s ease;";
    this.viewport.appendChild(this.loadingEl);

    this.showLoadError = (msg) => {
      if (!this.loadingEl) return;
      this.loadingEl.style.pointerEvents = "auto";
      const ov = this.loadingEl.querySelector(".demo-loading-overlay");
      if (!ov) return;
      ov.innerHTML =
        '<div class="demo-loading-brand">OwlCommander</div>' +
        '<div class="demo-loading-pill"><span class="demo-loading-label"></span></div>' +
        '<button type="button" class="demo-loading-retry">Retry live demo</button>';
      ov.querySelector(".demo-loading-label").textContent = msg;
      ov.querySelector(".demo-loading-retry").addEventListener("click", () => {
        this.mounted = false;
        this.ready = false;
        this.loadingEl.style.pointerEvents = "none";
        ov.innerHTML =
          '<div class="demo-loading-brand">OwlCommander</div>' +
          '<div class="demo-loading-pill"><span class="demo-loading-dot"></span><span class="demo-loading-label">Loading live demo…</span></div>';
        this.mount();
      });
    };

    // Guard against misconfigured deployments where /demo/ falls back to Homepage/index.html
    // or a 404 page instead of the real NSH WebAssembly app.
    this.iframe.addEventListener("load", () => {
      if (!this.mounted || this.ready) return;
      try {
        const doc = this.iframe.contentDocument;
        if (doc) {
          const isHomepage = Boolean(doc.querySelector(".hero") || doc.getElementById("heroMock"));
          const hasNshApp = Boolean(doc.getElementById("nsh-app"));
          if (isHomepage || !hasNshApp) {
            this.iframe.removeAttribute("src");
            this.showLoadError("Live demo bundle unavailable — please refresh.");
          }
        }
      } catch {}
    });

    this.dismissLoading = () => {
      const el = this.loadingEl;
      if (!el) return;
      this.loadingEl = null;
      el.style.opacity = "0";
      setTimeout(() => {
        try { el.remove(); } catch {}
      }, 350);
    };

    this.hostEl.innerHTML = "";
    this.hostEl.appendChild(this.viewport);

    this.fit = () => {
      const w = this.viewport.clientWidth || this.hostEl.clientWidth || this.baseW;
      const h = this.viewport.clientHeight || Math.round((w * this.baseH) / this.baseW);
      if (w >= this.baseW) {
        this.scale = 1;
        this.iframe.style.width = `${Math.round(w)}px`;
        this.iframe.style.height = `${Math.round(h)}px`;
        this.iframe.style.transform = "scale(1)";
      } else {
        this.scale = w / this.baseW;
        const targetH = Math.round(h / this.scale);
        this.iframe.style.width = `${this.baseW}px`;
        this.iframe.style.height = `${targetH}px`;
        this.iframe.style.transform = `scale(${this.scale})`;
      }
      if (this.lastHighlightStep) {
        this.emitHighlight(this.lastHighlightStep, this.lastMeasuredTarget);
        if (this.ready && this.iframe.contentWindow) {
          clearTimeout(this._measureTimer);
          this._measureTimer = setTimeout(() => {
            try {
              this.iframe.contentWindow.postMessage(
                { type: "owl-demo-measure", stepId: this.lastHighlightStep },
                "*",
              );
            } catch {}
          }, 60);
        }
      }
    };

    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(this.fit);
      this._ro.observe(this.viewport);
    }
    window.addEventListener("resize", this.fit, { passive: true });
    this.fit();

    window.addEventListener("message", (ev) => {
      const d = ev.data;
      if (!d || typeof d.type !== "string") return;
      const fromMe =
        (d.hostId && d.hostId === this.hostId) ||
        ev.source === this.iframe.contentWindow ||
        (ev.source && ev.source.parent === this.iframe.contentWindow);
      if (!fromMe) return;
      if (d.type === "owl-demo-ready") {
        this.ready = true;
        this.dismissLoading();
        this.flushPending();
        try {
          const doc = this.iframe.contentDocument;
          if (doc && !this._interruptWired) {
            this._interruptWired = true;
            doc.addEventListener(
              "pointerdown",
              () => {
                try {
                  this.iframe.contentWindow?.postMessage({ type: "owl-demo-interrupt" }, "*");
                } catch {}
              },
              { passive: true },
            );
          }
        } catch {}
        if (typeof this.onReady === "function") {
          try { this.onReady(d); } catch {}
        }
      } else if (d.type === "owl-demo-target") {
        this.lastHighlightStep = d.stepId || this.lastHighlightStep || "welcome";
        this.lastMeasuredTarget = d;
        this.emitHighlight(this.lastHighlightStep, d);
      }
    });

    if (!this.lazy) {
      this.mount();
    }
  }

  buildHash() {
    const p = new URLSearchParams(this.initialHash);
    p.set("host", this.hostId);
    if (this.pendingState.scene !== undefined) p.set("scene", String(this.pendingState.scene));
    if (this.pendingState.theme) p.set("theme", this.pendingState.theme);
    if (this.pendingState.lang) p.set("lang", this.pendingState.lang);
    if (this.pendingState.explore === true) {
      p.set("explore", "1");
      p.set("autoplay", "0");
    } else if (this.pendingState.explore === false) {
      p.delete("explore");
    }
    if (typeof this.pendingState.autoplay === "boolean") {
      p.set("autoplay", this.pendingState.autoplay ? "1" : "0");
    }
    return p.toString();
  }

  mount() {
    if (this.mounted) return;
    // Anti-inception guard: if the homepage itself is ever loaded inside an iframe,
    // never recursively embed another DemoFrameHost.
    if (window.self !== window.top && document.querySelector(".hero")) {
      this.showLoadError("Nested preview disabled.");
      return;
    }
    this.mounted = true;
    const h = this.buildHash();
    this.lastSentHash = h;
    this.iframe.src = `demo/#${h}`;
  }

  flushPending() {
    if (!this.ready || !this.iframe.contentWindow) return;
    const msg = { type: "owl-demo-set", ...this.pendingState };
    if (Object.keys(msg).length > 1) {
      this.iframe.contentWindow.postMessage(msg, "*");
    }
  }

  setScene(scene, opts = {}) {
    this.pendingState.scene = scene;
    if (typeof opts.autoplay === "boolean") this.pendingState.autoplay = opts.autoplay;
    if (typeof opts.explore === "boolean") this.pendingState.explore = opts.explore;
    if (!this.mounted) {
      this.mount();
      return;
    }
    if (this.ready && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage(
        { type: "owl-demo-scene", scene, autoplay: opts.autoplay, explore: opts.explore },
        "*",
      );
    }
  }

  setTheme(theme) {
    this.pendingState.theme = theme;
    if (this.ready && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage({ type: "owl-demo-theme", theme }, "*");
    }
  }

  setLang(lang) {
    this.pendingState.lang = lang;
    if (this.ready && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage({ type: "owl-demo-lang", lang }, "*");
    }
  }

  sendGuideStep(stepId, opts = {}) {
    this.lastHighlightStep = stepId;
    this.lastMeasuredTarget = null;
    this.pendingState.stepId = stepId;
    if (opts.theme) this.pendingState.theme = opts.theme;
    if (opts.lang) this.pendingState.lang = opts.lang;
    if (!this.mounted) {
      this.mount();
      return;
    }
    if (this.ready && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage(
        { type: "owl-demo-guide", stepId, theme: opts.theme, lang: opts.lang, replay: Boolean(opts.replay) },
        "*",
      );
    }
  }

  reset() {
    delete this.pendingState.stepId;
    this.lastMeasuredTarget = null;
    if (this.ready && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage({ type: "owl-demo-reset" }, "*");
    }
  }

  emitHighlight(stepId, targetMsg = null) {
    if (typeof this.onHighlight !== "function") return;
    const s = this.scale || 1;
    const vw = this.viewport.clientWidth || this.baseW;
    const vh = this.viewport.clientHeight || this.baseH;
    if (targetMsg && targetMsg.overview) {
      try {
        this.onHighlight({
          stepId,
          beat: targetMsg.beat ?? 0,
          x: 10,
          y: 10,
          w: Math.max(0, vw - 20),
          h: Math.max(0, vh - 20),
          pointX: vw / 2,
          pointY: vh / 2,
          center: true,
          noRing: true,
          tap: false,
          tapNow: false,
          drag: false,
          measured: true,
          scale: s,
          frameW: vw,
          frameH: vh,
        });
      } catch {}
      return;
    }
    if (targetMsg && targetMsg.rect && targetMsg.rect.w >= 2 && targetMsg.rect.h >= 2) {
      const r = targetMsg.rect;
      const x = r.x * s;
      const y = r.y * s;
      const w = r.w * s;
      const h = r.h * s;
      const pointX = (targetMsg.pointer?.x != null ? targetMsg.pointer.x : r.x + Math.min(r.w * 0.52, 84)) * s;
      const pointY = (targetMsg.pointer?.y != null ? targetMsg.pointer.y : r.y + Math.min(r.h * 0.58, 28)) * s;
      const isHuge = w * h >= vw * vh * 0.85;
      try {
        this.onHighlight({
          stepId,
          beat: targetMsg.beat ?? 0,
          targetId: r.id || null,
          x,
          y,
          w,
          h,
          pointX,
          pointY,
          center: isHuge,
          noRing: Boolean(targetMsg.noRing) || isHuge,
          tap: Boolean(targetMsg.tap),
          tapNow: Boolean(targetMsg.tapNow),
          drag: Boolean(targetMsg.drag),
          measured: true,
          scale: s,
          frameW: vw,
          frameH: vh,
        });
      } catch {}
      return;
    }
    const h = this.resolveHighlight(stepId);
    if (!h) return;
    try { this.onHighlight(h); } catch {}
  }

  resolveHighlight(stepId) {
    const id = String(stepId || "welcome").trim().toLowerCase();
    const s = this.scale || 1;
    const vw = this.viewport.clientWidth || this.baseW;
    const vh = this.viewport.clientHeight || this.baseH;
    const appW = vw / s;
    const appH = vh / s;
    const d = (() => {
      try { return this.iframe.contentDocument; } catch { return null; }
    })();
    const frame = d && (d.querySelector('[data-testid="demo-frame"]') || d.body);
    const fRect = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };

    const qSel = (sels) => {
      if (!d) return null;
      for (const sel of sels) {
        const el = d.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 4 && r.height >= 4) {
          return {
            x: (r.left - fRect.left) * s,
            y: (r.top - fRect.top) * s,
            w: r.width * s,
            h: r.height * s,
          };
        }
      }
      return null;
    };
    const appBox = (ax, ay, aw, ah, extra = {}) => ({
      x: ax * s,
      y: ay * s,
      w: aw * s,
      h: ah * s,
      ...extra,
      pointX: extra.pointX != null ? extra.pointX * s : (ax + Math.min(aw * 0.5, 90)) * s,
      pointY: extra.pointY != null ? extra.pointY * s : (ay + Math.min(ah * 0.5, 42)) * s,
    });
    const wrapBox = (b, extra = {}) => ({
      ...b,
      ...extra,
      pointX: extra.pointX != null ? extra.pointX : b.x + Math.min(b.w * 0.5, 90 * s),
      pointY: extra.pointY != null ? extra.pointY : b.y + Math.min(b.h * 0.5, 42 * s),
    });

    let res;
    if (id === "welcome" || id === "start" || id === "keys-win" || id === "keys-yazi") {
      const dlg = qSel(['[data-testid="centered-dialog"]']);
      res = dlg ? wrapBox(dlg, { center: false, tap: false }) : { x: 10, y: 10, w: vw - 20, h: vh - 20, center: true, tap: false, pointX: vw / 2, pointY: vh / 2 };
    } else if (id === "titlebar" || id === "tabs" || id === "tabs-what" || id === "tabs-drag") {
      res = appBox(4, 2, appW - 148, 34, { pointX: 210, pointY: 18, tap: false });
    } else if (id === "owlbtn") {
      res = appBox(Math.max(0, appW - 242), 4, 30, 28, { tap: true });
    } else if (id === "themebtn") {
      res = appBox(Math.max(0, appW - 178), 4, 30, 28, { tap: true });
    } else if (id === "tabs-pinned") {
      const r = qSel(['[data-testid="workspace-tab-ws-1"]']);
      res = r ? wrapBox(r, { tap: false }) : appBox(10, 4, 120, 28, { tap: false });
    } else if (id.startsWith("tabs-")) {
      if (id === "tabs-new") {
        const r2 = qSel(['[data-testid="workspace-tab-ws-3"]', '[data-testid="workspace-tab-ws-2"]']);
        res = r2 ? wrapBox({ x: r2.x + r2.w + 4 * s, y: r2.y, w: 28 * s, h: r2.h }, { tap: true }) : appBox(390, 4, 28, 28, { tap: true });
      } else {
        const r = qSel(['[data-testid="workspace-tab-ws-2"]', '[data-testid="workspace-tab-ws-1"]']);
        res = r ? wrapBox(r, { tap: true }) : appBox(136, 4, 130, 28, { tap: true });
      }
    } else if (id === "toolbar") {
      res = appBox(4, 38, appW - 8, 38, { pointX: appW * 0.45, pointY: 57, tap: false });
    } else if (id.startsWith("tb-")) {
      if (id === "tb-back" || id === "tb-fwd" || id === "tb-up" || id === "tb-refresh") {
        const idx = id === "tb-back" ? 0 : id === "tb-fwd" ? 1 : id === "tb-up" ? 2 : 3;
        res = appBox(8 + idx * 32, 42, 30, 30, { tap: true });
      } else if (id === "tb-cut" || id === "tb-copy" || id === "tb-paste" || id === "tb-rename" || id === "tb-delete") {
        const idx = id === "tb-cut" ? 0 : id === "tb-copy" ? 1 : id === "tb-paste" ? 2 : id === "tb-rename" ? 3 : 4;
        res = appBox(146 + idx * 32, 42, 30, 30, { tap: true });
      } else if (id === "tb-undo" || id === "tb-new" || id === "tb-organize") {
        const x0 = id === "tb-undo" ? 316 : id === "tb-new" ? 382 : 420;
        res = appBox(x0, 42, id === "tb-organize" ? 84 : 30, 30, { tap: true });
      } else if (id === "tb-search") {
        res = appBox(Math.max(400, appW - 296), 42, 286, 30, { tap: true });
      } else if (id === "tb-layout") {
        res = appBox(Math.min(appW - 360, 616), 42, 78, 30, { tap: true });
      } else {
        res = appBox(510, 42, 180, 30, { tap: true });
      }
    } else if (id === "side" || id === "left" || id === "left-what" || id === "left-collapse") {
      const r = qSel(['[data-testid="left-dock-container"]']);
      res = r ? wrapBox(r, { tap: id === "left-collapse" }) : appBox(0, 76, 236, appH - 104, { tap: true });
    } else if (id === "left-tabs" || id === "left-tree" || id === "left-apps" || id === "left-openwith") {
      const r = qSel(
        id.includes("apps") || id.includes("openwith")
          ? ['[data-testid^="leftdock-block-apps:"]', '[data-testid="left-dock-header"]']
          : id.includes("tree")
            ? ['[data-testid^="leftdock-block-file:"]', '[data-testid="leftdock-block-pinned"]', '[data-testid="left-dock-header"]']
            : ['[data-testid="left-dock-header"]', '[data-testid="left-dock-container"]'],
      );
      res = r ? wrapBox(r, { tap: true }) : appBox(8, 80, 220, 32, { tap: true });
    } else if (id.startsWith("left-")) {
      const r = qSel(
        id === "left-drives"
          ? ['[data-testid="leftdock-drives-section"]']
          : id === "left-remote"
            ? ['[data-testid="leftdock-remote-section"]']
            : ['[data-testid="leftdock-pinned-section"]', '[data-testid="left-dock-container"]'],
      );
      res = r ? wrapBox(r, { tap: id.includes("tint") || id.includes("group") }) : appBox(4, 116, 228, 160, { tap: true });
    } else if (id === "system" || id.startsWith("sys-")) {
      // v0.2.01 system panes (Task Manager / Disk Scanner) and status telemetry.
      const r = qSel(
        id === "sys-telemetry"
          ? ['[data-testid="statusbar-telemetry"]']
          : id === "sys-inspector"
            ? ['[data-testid="process-inspector"]', '[data-testid^="task-manager-"]']
            : id === "sys-drives"
              ? ['[data-testid^="disk-scan-root-"]', '[data-testid^="disk-scan-"]']
              : id === "sys-diskscan" || id === "sys-treemap"
                ? ['[data-testid^="treemap-"]', '[data-testid^="disk-scan-"]']
                : ['[data-testid^="task-manager-"]', '[data-testid^="disk-scan-"]'],
      );
      res = r ? wrapBox(r, { tap: false }) : appBox(240, 80, appW - 480, appH - 140, { tap: false });
    } else if (id === "status") {
      res = appBox(2, appH - 28, appW - 4, 26, { pointX: appW * 0.4, pointY: appH - 14, tap: false });
    } else if (id === "owl" || id === "owl-what") {
      res = appBox(Math.max(0, appW - 92), appH - 28, 38, 26, { tap: true });
    } else if (id === "right-bottom" || id === "right-activity" || id === "safe-tasks") {
      const r = qSel(['[data-testid="bottom-dock-container"]']);
      res = r ? wrapBox(r, { tap: false }) : appBox(240, appH - 210, appW - 520, 180, { tap: false });
    } else if (id === "right-ql" || id === "pv-quicklook") {
      res = appBox(appW * 0.14, appH * 0.1, appW * 0.72, appH * 0.78, { tap: false });
    } else if (id.startsWith("right-") || id.startsWith("pv-")) {
      const r = qSel(
        id === "right-tabs" || id.includes("details")
          ? ['[data-testid="preview-metadata-table"]', '[data-testid="right-dock-container"]']
          : id === "right-disk" || id === "right-pin"
            ? ['[data-testid="preview-pane-header"]', '[data-testid="right-dock-container"]']
            : ['[data-testid="right-dock-container"]'],
      );
      res = r ? wrapBox(r, { tap: id === "right-tabs" || id === "right-pin" }) : appBox(appW - 300, 76, 296, appH - 104, { tap: true });
    } else if (id === "panes-pathbar" || id === "panes-crumb" || id === "panes-sib" || id === "panes-type" || id === "panes-sort" || id === "panes-filter") {
      const r = qSel(['[data-testid="file-pane-pathbar-pane-1"]', '[data-testid="center-panes-container"]']);
      res = r ? wrapBox(r, { tap: true }) : appBox(244, 80, 360, 36, { tap: true });
    } else if (id === "panes-layout" || id === "panes-add" || id === "panes-close" || id === "panes-eq") {
      res = appBox(Math.min(appW - 360, 616), 42, 78, 30, { tap: true });
    } else if (id === "panes-active" || id === "files-pane" || id === "files-paste") {
      const r = qSel(['[data-testid="file-pane-pane-2"]', '[data-testid="center-panes-container"]']);
      res = r ? wrapBox(r, { tap: true }) : appBox(appW * 0.48, 82, appW * 0.28, appH - 114, { tap: true });
    } else if (id.startsWith("panes-") || id === "panes" || id.startsWith("files-") || id.startsWith("safe-")) {
      const r = qSel(['[data-testid="file-pane-pane-1"]', '[data-testid="center-panes-container"]']);
      res = r ? wrapBox(r, { tap: true }) : appBox(242, 78, Math.max(320, appW - 548), appH - 108, { tap: true });
    } else if (id.startsWith("remote-")) {
      if (id === "remote-server" || id === "remote-zip") {
        const r = qSel(id === "remote-zip" ? ['[data-testid="file-pane-pane-2"]'] : ['[data-testid="leftdock-remote-section"]', '[data-testid="file-pane-pane-1"]']);
        res = r ? wrapBox(r, { tap: true }) : appBox(242, 78, 420, appH - 108, { tap: true });
      } else {
        res = appBox(appW * 0.24, appH * 0.14, appW * 0.52, appH * 0.68, { tap: true });
      }
    } else if (id.startsWith("power-") || id.startsWith("find-")) {
      if (id === "find-type") {
        const r = qSel(['[data-testid="file-pane-pane-1"]']);
        res = r ? wrapBox(r, { tap: true }) : appBox(242, 78, Math.max(320, appW - 548), appH - 108, { tap: true });
      } else {
        const dlgW = Math.min(id.startsWith("find-") ? 640 : 680, appW - 40);
        const dlgH = Math.min(id.startsWith("find-") ? 420 : 460, appH - 40);
        res = appBox((appW - dlgW) / 2, (appH - dlgH) / 2, dlgW, dlgH, { pointX: appW / 2, pointY: (appH - dlgH) / 2 + 64, tap: true });
      }
    } else if (id.startsWith("set-") || id.startsWith("a-") || id.startsWith("b-") || id.startsWith("m-") || id.startsWith("k-") || id.startsWith("adv-") || id.startsWith("ab-")) {
      if (id === "set-open") {
        res = appBox(Math.max(0, appW - 146), 4, 30, 28, { tap: true });
      } else {
        const card = id === "a-theme" || id === "a-edit"
          ? qSel(['[data-testid="theme-family-card-nsh"]', '[data-testid="theme-family-card-pure"]'])
          : id === "a-accent"
            ? qSel(['[data-testid="setting-corner-style"]', '[data-testid="settings-accent-palette"]'])
            : null;
        if (card) {
          res = wrapBox(card, { tap: true });
        } else {
          const setW = Math.min(1080, appW - 40);
          const setH = Math.min(700, appH - 40);
          const leftX = (appW - setW) / 2;
          const topY = (appH - setH) / 2;
          res = id === "set-nav"
            ? appBox(leftX + 4, topY + 48, 204, 260, { tap: true })
            : appBox(leftX + 216, topY + 56, Math.max(300, setW - 232), Math.max(240, setH - 116), { pointX: leftX + 360, pointY: topY + 148, tap: true });
        }
      }
    } else {
      res = { x: 12, y: 12, w: vw - 24, h: vh - 24, center: true, tap: false, pointX: vw / 2, pointY: vh / 2 };
    }

    return {
      stepId: id,
      ...res,
      center: Boolean(res.center),
      tap: res.tap !== false && !res.center,
      scale: s,
      frameW: vw,
      frameH: vh,
    };
  }
}
