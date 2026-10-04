"""Build docs/theme-tokens.html from docs/theme-tokens-data.json."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = json.loads((ROOT / "docs/theme-tokens-data.json").read_text(encoding="utf-8"))

select_lines: list[str] = []
default_theme = DATA.get("defaultTheme", "Default Light")
for group in DATA["groups"]:
    select_lines.append(f'<optgroup label="{group["label"]}">')
    for theme_id in group["themes"]:
        selected = " selected" if theme_id == default_theme else ""
        select_lines.append(f'<option value="{theme_id}"{selected}>{theme_id}</option>')
    select_lines.append("</optgroup>")
SELECT_HTML = "\n        ".join(select_lines)

HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
 <title>OwlCommander - Theme Token Workbench</title>
<style>
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  font: 13px/1.5 "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  background: #0e0e10;
  color: #e8e8ec;
}
.shell {
  display: grid;
  grid-template-columns: minmax(580px, 1.35fr) minmax(340px, 440px);
  height: 100vh;
  min-height: 720px;
}
@media (max-width: 1080px) {
  .shell { grid-template-columns: 1fr; height: auto; min-height: 100vh; }
}
.left {
  padding: 14px 16px 22px;
  overflow: auto;
  border-right: 1px solid #ffffff14;
  background: #121214;
}
.left h1 {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.02em;
}
.left .hint {
  margin: 0 0 12px;
  color: #8a8a92;
  font-size: 12px;
  max-width: 58ch;
}
.mock-wrap { max-width: 960px; margin: 0; }
.chrome {
  border: 1px solid var(--border);
  border-radius: 11px;
  overflow: hidden;
  color: var(--foreground);
  background: var(--background);
  box-shadow: 0 18px 52px #00000060;
  font-size: 13.5px;
  position: relative;
}
.titlebar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 10px;
  min-height: 40px;
  background: var(--title-bar);
  border-bottom: 1px solid var(--title-bar-border);
  font-size: 12.5px;
}
.dots { display: flex; gap: 5px; flex: none; }
.dots i { width: 8px; height: 8px; border-radius: 50%; background: #ffffff2a; display: block; }
.workspace-tabs {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 8px;
  background: var(--ws-track);
  min-width: 0;
}
.ws-tab {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--ws-idle);
  white-space: nowrap;
}
.ws-tab.on {
  background: var(--ws-active);
  color: var(--foreground);
  box-shadow: 0 1px 2px #00000022;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 7px 10px;
  background: var(--secondary);
  border-bottom: 1px solid var(--border);
  font-size: 12.5px;
}
.btn {
  padding: 4px 10px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
}
.btn:hover { background: var(--secondary-hover); }
.btn.primary {
  background: var(--primary);
  color: var(--primary-fg);
  border-color: transparent;
  font-weight: 600;
}
.btn.primary:hover { background: var(--primary-hover); }
.main-grid {
  display: grid;
  grid-template-columns: 178px 1fr 196px;
  min-height: 340px;
}
.dock-tabs {
  position: relative;
  display: flex;
  height: 30px;
  background: var(--side-track);
  border-bottom: 1px solid var(--border);
}
.dock-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--foreground);
}
.dock-tab.on { background: var(--side-active); }
.dock-tab.hover-demo { background: var(--side-hover); }
.dock-ul {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 50%;
  height: 2px;
  background: var(--side-ul);
  pointer-events: none;
}
.left-dock, .right-dock {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--list-bg);
}
.right-dock { border-right: 0; border-left: 1px solid var(--border); }
.tree {
  padding: 6px 8px;
  font-size: 12px;
  flex: 1;
}
.center {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--list-bg);
  position: relative;
}
.breadcrumb {
  display: flex;
  align-items: center;
  gap: 0;
  height: 30px;
  padding: 0 8px;
  background: var(--crumb-bar);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  color: var(--crumb-text);
  overflow: hidden;
}
.breadcrumb .seg {
  padding: 2px 6px;
  border-radius: 4px;
}
.breadcrumb .seg.hover-demo { background: var(--crumb-hover); }
.breadcrumb .sep { opacity: 0.45; padding: 0 2px; }
.list-head {
  display: grid;
  grid-template-columns: 1fr 72px 88px;
  gap: 8px;
  padding: 5px 10px;
  font-size: 11px;
  color: var(--list-head-fg);
  background: var(--list-head-bg);
  border-bottom: 1px solid var(--splitter);
}
.list-body { flex: 1; padding: 4px 6px; }
.col-split {
  position: absolute;
  top: 30px;
  bottom: 0;
  left: 52%;
  width: 1px;
  background: var(--splitter);
  pointer-events: none;
}
.context-menu {
  position: absolute;
  right: 12px;
  top: 108px;
  min-width: 132px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--ctx-bg);
  color: var(--ctx-fg);
  box-shadow: 0 10px 28px #00000055;
  font-size: 12px;
  padding: 4px;
  z-index: 2;
}
.ctx-item {
  padding: 5px 8px;
  border-radius: 4px;
}
.ctx-item.on { background: var(--ctx-hover); }
.preview-pane {
  flex: 1;
  padding: 8px 10px;
  font-size: 12px;
  color: var(--muted-fg);
  background: var(--preview-pane);
}
.search-demo {
  margin: 8px 10px 0;
  padding: 5px 8px;
  border: 1px solid var(--search-border);
  border-radius: 6px;
  font-size: 12px;
  color: var(--muted-fg);
}
.scrollbar-demo {
  position: absolute;
  right: 3px;
  top: 64px;
  bottom: 8px;
  width: 6px;
  border-radius: 4px;
  background: #00000010;
}
.scrollbar-demo i {
  display: block;
  width: 100%;
  height: 42px;
  margin-top: 24px;
  border-radius: 4px;
  background: var(--scrollbar-thumb);
}
.sidebar {
  padding: 0;
  font-size: 12.5px;
}
.side-h {
  color: var(--muted-fg);
  font-size: 10px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  margin: 2px 6px 6px;
}
.side-item {
  padding: 6px 8px;
  border-radius: 5px;
  margin: 2px 0;
  color: var(--sidebar-fg);
}
.side-item.on {
  background: var(--sidebar-accent);
  color: var(--sidebar-accent-fg);
}
.pane {
  padding: 9px 11px;
  background: var(--list-bg);
  border-right: 1px solid var(--border);
}
.pane-h {
  color: var(--muted-fg);
  font-size: 11px;
  margin: 0 6px 6px;
}
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 4px;
  font-size: 12.5px;
  border-left: 2px solid transparent;
}
.row.even { background: var(--list-even); }
.row:hover { background: var(--list-hover); }
.row.on {
  background: var(--list-active);
  border-left-color: var(--list-active-border);
}
.row span { color: var(--muted-fg); }
.preview {
  padding: 9px 11px;
  font-size: 12.5px;
  color: var(--muted-fg);
}
.preview a { color: var(--link); text-decoration: none; }
.preview a:hover { color: var(--link-hover); }
.input-demo {
  margin-top: 8px;
  padding: 7px 9px;
  border: 1px solid var(--input-border);
  border-radius: 6px;
  background: color-mix(in srgb, var(--list-bg) 88%, var(--foreground) 4%);
}
.pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.pill {
  font-size: 10.5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid currentColor;
}
.pill.ok { color: var(--success); }
.pill.warn { color: var(--warning); }
.pill.danger { color: var(--danger); }
.statusbar {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 10px;
  background: var(--status-bar);
  border-top: 1px solid var(--status-bar-border);
  font-size: 11.5px;
  color: var(--muted-fg);
}
.right {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #0a0a0c;
}
.right-head {
  padding: 14px 16px 10px;
  border-bottom: 1px solid #ffffff12;
  flex: none;
}
.right-head label {
  display: block;
  font-size: 11px;
  color: #8a8a92;
  margin-bottom: 6px;
  letter-spacing: 0.04em;
}
.right-head select {
  width: 100%;
  font: inherit;
  font-size: 13px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #ffffff22;
  background: #161618;
  color: #f0f0f4;
}
.table-wrap {
  flex: 1;
  overflow: auto;
  padding: 0 8px 16px;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
th, td {
  text-align: left;
  padding: 8px 8px;
  border-bottom: 1px solid #ffffff10;
  vertical-align: middle;
}
th {
  position: sticky;
  top: 0;
  background: #0a0a0c;
  color: #9a9aa2;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  z-index: 1;
}
td code {
  font: 11px/1.35 ui-monospace, "Cascadia Code", Consolas, monospace;
  color: #b8b8c0;
  word-break: break-all;
}
.sw {
  display: flex;
  align-items: center;
  gap: 8px;
}
.chip {
  width: 40px;
  height: 22px;
  border-radius: 5px;
  border: 1px solid #ffffff22;
  flex: none;
  background-image: linear-gradient(45deg,#8885 25%,transparent 25%),linear-gradient(-45deg,#8885 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#8885 75%),linear-gradient(-45deg,transparent 75%,#8885 75%);
  background-size: 8px 8px;
}
.chip i {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 4px;
}
tr[data-region] { cursor: pointer; }
tr[data-region]:hover { background: #ffffff08; }
.place { font-weight: 550; color: #ececf0; }
.state { color: #a0a0a8; }
.foot {
  padding: 8px 16px 12px;
  border-top: 1px solid #ffffff10;
  font-size: 11px;
  color: #6e6e76;
  flex: none;
}
[data-region] { cursor: pointer; border-radius: 4px; }
@keyframes region-flash {
  0%, 100% { box-shadow: inset 0 0 0 0 transparent, 0 0 0 0 transparent; background-color: transparent; }
  50% { box-shadow: inset 0 0 0 2px #82aaff, 0 0 0 3px #82aaff55; }
}
.flash-hit {
  animation: region-flash 0.42s ease-in-out 3;
}
tr.flash-hit > td {
  animation: region-flash 0.42s ease-in-out 3;
}
@media (prefers-reduced-motion: reduce) {
  .flash-hit, tr.flash-hit > td { animation: none; outline: 2px solid #82aaff; }
}
</style>
</head>
<body>
<div class="shell">
  <section class="left" aria-label="mock interface">
    <h1>OwlCommander shell mock</h1>
    <p class="hint">Mirrors the real shell: titlebar workspace tabs, toolbar, left/right dock tabs, breadcrumbs, list header, context menu, preview and search. Click the mock or a table row to flash the other side three times.</p>
    <div class="mock-wrap">
      <div class="chrome" id="mock" data-region="chrome">
        <div class="titlebar" data-region="titlebar">
          <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
          <div class="workspace-tabs" data-region="workspace-tab-bar">
            <span class="ws-tab" data-region="workspace-tab-idle">Workspace A</span>
            <span class="ws-tab on" data-region="workspace-tab-active">OwlCommander</span>
          </div>
        </div>
        <div class="toolbar" data-region="toolbar">
            <span class="btn" data-region="btn-secondary">Back</span>
            <span class="btn" data-region="btn-secondary">Forward</span>
            <span class="btn primary" data-region="btn-primary">New</span>
            <span class="btn" data-region="btn-secondary">Layout</span>
            <span class="search-demo" data-region="search">Search all drives</span>
        </div>
        <div class="main-grid">
          <div class="left-dock">
            <div class="dock-tabs" data-region="side-tab-bar">
              <span class="dock-tab on" data-region="side-tab-active">Places</span>
              <span class="dock-tab hover-demo" data-region="side-tab-hover">Apps</span>
              <span class="dock-ul" data-region="side-tab-underline"></span>
            </div>
            <div class="tree sidebar" data-region="sidebar">
              <div class="side-item" data-region="sidebar-item">This PC</div>
              <div class="side-item on" data-region="sidebar-selected">Documents</div>
              <div class="side-item" data-region="sidebar-item">Downloads</div>
            </div>
          </div>
          <div class="center" data-region="content">
            <div class="breadcrumb" data-region="breadcrumb-bar">
              <span class="seg" data-region="breadcrumb">D:</span>
              <span class="sep">›</span>
              <span class="seg hover-demo" data-region="breadcrumb-hover">Documents</span>
              <span class="sep">›</span>
              <span class="seg" data-region="breadcrumb">OwlCommander</span>
            </div>
            <div class="list-head" data-region="list-header">
              <span>Name</span><span>Size</span><span>Modified</span>
            </div>
            <div class="list-body">
              <div class="row" data-region="list-row"><b>README.md</b><span>file</span></div>
              <div class="row even" data-region="list-even"><b>app</b><span>folder</span></div>
              <div class="row on" data-region="list-selected"><b>docs</b><span>folder</span></div>
            </div>
            <span class="col-split" data-region="column-split"></span>
            <div class="scrollbar-demo" data-region="scrollbar"><i></i></div>
            <div class="context-menu" data-region="context-menu">
              <div class="ctx-item" data-region="context-menu-item">Open</div>
              <div class="ctx-item on" data-region="context-menu-hover">Copy</div>
              <div class="ctx-item" data-region="context-menu-item">Delete</div>
            </div>
          </div>
          <div class="right-dock">
            <div class="dock-tabs" data-region="right-tab-bar">
              <span class="dock-tab on" data-region="right-tab-active">Preview</span>
              <span class="dock-tab hover-demo" data-region="right-tab-hover">Parent</span>
              <span class="dock-tab" data-region="right-tab-hover">Disk</span>
            </div>
            <div class="preview-pane" data-region="preview-pane">
              <p>Preview <a href="#" data-region="link">architecture.md</a></p>
              <div class="pills">
                <span class="pill ok" data-region="semantic-success">ok</span>
                <span class="pill warn" data-region="semantic-warning">warn</span>
                <span class="pill danger" data-region="semantic-danger">err</span>
              </div>
              <div class="input-demo" data-region="input">path edit / input</div>
            </div>
          </div>
        </div>
        <div class="statusbar" data-region="statusbar">
          <span>3 items - UTF-8</span>
          <span id="themeLabel">Default Light</span>
        </div>
      </div>
    </div>
  </section>
  <section class="right" aria-label="theme tokens">
    <div class="right-head">
      <label for="themePick">Theme</label>
      <select id="themePick" aria-label="choose theme">
        __SELECT__
      </select>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Region</th>
            <th>Shape</th>
            <th>Color</th>
          </tr>
        </thead>
        <tbody id="tokenBody"></tbody>
      </table>
    </div>
    <p class="foot">GPUI: <code>default-theme.json</code> - Zeron: <code>Assets/zeron-latest/.../builtins.rs</code> - Kami: <code>Ivory #FAF9F5</code> + Ink Blue accent.</p>
  </section>
</div>
<script>
window.THEME_TOKEN_DATA = __DATA__;
(function () {
  var pick = document.getElementById("themePick");
  var body = document.getElementById("tokenBody");
  var mock = document.getElementById("mock");
  var themeLabel = document.getElementById("themeLabel");

  function swatch(color) {
    return '<div class="sw"><div class="chip"><i style="background:' + color + '"></i></div><code>' + color + '</code></div>';
  }

  function applyMock(m) {
    var map = {
      "--title-bar": "title_bar.background",
      "--title-bar-border": "title_bar.border",
      "--status-bar": "status_bar.background",
      "--secondary": "secondary.background",
      "--secondary-hover": "secondary.hover.background",
      "--background": "background",
      "--foreground": "foreground",
      "--border": "border",
      "--muted-fg": "muted.foreground",
      "--ws-track": "app.workspace_tab.track",
      "--ws-idle": "app.workspace_tab.idle",
      "--ws-active": "app.workspace_tab.active",
      "--side-track": "app.side_tab.track",
      "--side-active": "app.side_tab.active",
      "--side-hover": "app.side_tab.hover",
      "--side-ul": "app.side_tab.underline",
      "--crumb-bar": "app.breadcrumb.bar",
      "--crumb-text": "app.breadcrumb.text",
      "--crumb-hover": "app.breadcrumb.hover",
      "--list-bg": "list.background",
      "--list-even": "list.even.background",
      "--list-hover": "list.hover.background",
      "--list-active": "list.active.background",
      "--list-active-border": "list.active.border",
      "--list-head-bg": "app.list.header.bg",
      "--list-head-fg": "app.list.header.fg",
      "--splitter": "app.splitter",
      "--ctx-bg": "app.context_menu.bg",
      "--ctx-fg": "app.context_menu.fg",
      "--ctx-hover": "app.context_menu.hover",
      "--preview-pane": "app.preview.pane",
      "--search-border": "app.search.border",
      "--sidebar-accent": "sidebar.accent.background",
      "--primary": "primary.background",
      "--primary-fg": "primary.foreground",
      "--input-border": "input.border",
      "--link": "link.foreground",
      "--danger": "danger.background",
      "--warning": "warning.background",
      "--success": "success.background",
      "--scrollbar-thumb": "scrollbar.thumb.background"
    };
    Object.keys(map).forEach(function (cssVar) {
      if (m[map[cssVar]]) mock.style.setProperty(cssVar, m[map[cssVar]]);
    });
  }

  function flashRegion(region) {
    if (!region) return;
    var nodes = document.querySelectorAll('[data-region="' + region + '"]');
    nodes.forEach(function (node) {
      node.classList.remove("flash-hit");
      void node.offsetWidth;
      node.classList.add("flash-hit");
      node.addEventListener("animationend", function () {
        node.classList.remove("flash-hit");
      }, { once: true });
    });
    var rows = body.querySelectorAll('tr[data-region="' + region + '"]');
    rows.forEach(function (row) {
      row.classList.remove("flash-hit");
      void row.offsetWidth;
      row.classList.add("flash-hit");
      row.addEventListener("animationend", function () {
        row.classList.remove("flash-hit");
      }, { once: true });
    });
    if (rows.length) {
      rows[0].scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function bindLinks() {
    document.querySelectorAll("[data-region]").forEach(function (el) {
      el.addEventListener("click", function (ev) {
        var region = el.getAttribute("data-region");
        if (!region) return;
        ev.stopPropagation();
        flashRegion(region);
      });
    });
    body.addEventListener("click", function (ev) {
      var row = ev.target.closest("tr[data-region]");
      if (!row) return;
      flashRegion(row.getAttribute("data-region"));
    });
  }

  function render(name) {
    var pack = window.THEME_TOKEN_DATA.themes[name];
    if (!pack) return;
    applyMock(pack.mock);
    themeLabel.textContent = name;
    body.innerHTML = pack.rows.map(function (row) {
      return '<tr data-region="' + row.region + '" data-token="' + row.token + '"><td class="place">' + row.place + '</td><td class="state">' + row.state + '</td><td>' + swatch(row.color) + '<div><code style="opacity:.65">' + row.token + '</code></div></td></tr>';
    }).join("");
  }

  pick.addEventListener("change", function () { render(pick.value); });
  bindLinks();
  render(pick.value);
})();
</script>
</body>
</html>
"""

out = (
    HTML.replace("__DATA__", json.dumps(DATA, ensure_ascii=False))
    .replace("__SELECT__", SELECT_HTML)
)
(ROOT / "docs/theme-tokens.html").write_text(out, encoding="utf-8")
print(ROOT / "docs/theme-tokens.html")
