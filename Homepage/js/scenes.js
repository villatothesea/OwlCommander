// OwlCommander interface simulation.
// Every surface is rebuilt from the native render tree (gpui-component/examples/dock):
// chrome heights 40 / 38, path bar 30, file rows 24, Default Light/Dark tokens.


/* ------------------------------------------------------------------ fixtures */

const LEFT_PANE = {
  label: 'D: › Projects › OwlCommander',
  crumbs: ['D:', 'Projects', 'OwlCommander'],
  rows: [
    { up: true },
    { n: '.git', d: 1, time: '2026-09-20 21:40' },
    { n: '.github', d: 1, time: '2026-09-18 17:39' },
    { n: 'app', d: 1, time: '2026-09-06 20:09' },
    { n: 'crates', d: 1, time: '2026-09-19 13:32' },
    { n: 'docs', d: 1, time: '2026-09-23 20:54' },
    { n: 'installer', d: 1, time: '2026-09-24 16:54' },
    { n: 'scripts', d: 1, time: '2026-09-30 19:21' },
    { n: 'vendor', d: 1, time: '2026-09-30 17:14' },
    { n: '.gitignore', s: '512 B', time: '2026-09-18 17:39', k: 'file' },
    { n: 'AGENTS.md', s: '4 KB', time: '2026-09-26 23:10', k: 'md', gh: 1 },
    { n: 'Cargo.lock', s: '216 KB', time: '2026-09-18 17:12', k: 'lock' },
    { n: 'Cargo.toml', s: '2 KB', time: '2026-09-26 23:10', k: 'toml' },
    { n: 'CHANGELOG.md', s: '12 KB', time: '2026-09-30 19:33', k: 'md', gh: 1 },
    { n: 'LICENSE', s: '1 KB', time: '2026-09-18 17:39', k: 'file' },
    { n: 'README.md', s: '2 KB', time: '2026-09-28 15:04', k: 'md', gh: 1 },
    { n: 'THIRD_PARTY_NOTICES.md', s: '1008 B', time: '2026-09-22 17:47', k: 'md' },
    { n: 'UPSTREAM_LOCK.json', s: '2 KB', time: '2026-09-30 19:33', k: 'json' },
    { n: 'build.rs', s: '768 B', time: '2026-09-18 17:39', k: 'rs' },
    { n: 'rust-toolchain.toml', s: '132 B', time: '2026-09-18 00:12', k: 'toml' },
  ],
};

const RIGHT_PANE = {
  label: 'D: › Projects › owl-design',
  crumbs: ['D:', 'Projects', 'owl-design'],
  rows: [
    { up: true },
    { n: 'assets', d: 1, time: '2026-09-25 18:47' },
    { n: 'brand', d: 1, time: '2026-09-25 18:47' },
    { n: 'export', d: 1, time: '2026-09-29 09:12' },
    { n: 'figma', d: 1, time: '2026-09-30 17:38' },
    { n: 'icons', d: 1, time: '2026-09-28 20:10' },
    { n: 'screenshots', d: 1, time: '2026-09-30 18:02' },
    { n: 'app-ui-light.png', s: '1.6 MB', time: '2026-09-25 18:47', k: 'png', img: 1 },
    { n: 'app-ui-dark.png', s: '2.1 MB', time: '2026-09-25 18:47', k: 'png', img: 1 },
    { n: 'icons.sketch', s: '8.4 MB', time: '2026-09-28 20:10', k: 'sketch' },
    { n: 'palette.json', s: '3 KB', time: '2026-09-29 09:12', k: 'json' },
    { n: 'README.md', s: '2 KB', time: '2026-09-28 15:04', k: 'md', gh: 1 },
    { n: 'tokens.css', s: '6 KB', time: '2026-09-30 18:02', k: 'css' },
  ],
};

const LOWER_PANE = {
  label: 'C: › Users › owl › Downloads',
  crumbs: ['C:', 'Users', 'owl', 'Downloads'],
  rows: [
    { up: true },
    { n: 'theme-assets.zip', s: '12.4 MB', time: '2026-09-30 18:41', k: 'zip' },
    { n: 'OwlCommander-0.6.5-portable.zip', s: '8.2 MB', time: '2026-09-30 16:05', k: 'zip' },
    { n: 'invoice-2026-09.pdf', s: '312 KB', time: '2026-09-29 11:22', k: 'pdf' },
    { n: 'screenshot-0930.png', s: '1.1 MB', time: '2026-09-30 09:14', k: 'png', img: 1 },
    { n: 'notes.md', s: '2 KB', time: '2026-09-29 22:18', k: 'md' },
    { n: 'keymap.toml', s: '1 KB', time: '2026-09-28 20:44', k: 'toml' },
  ],
};

const SEARCH_ROWS = [
  { up: true },
  { n: 'D:\\Projects\\OwlCommander\\docs\\architecture.md', s: '18 KB', time: '2026-09-23 20:54', k: 'md', gh: 1 },
  { n: 'D:\\Projects\\OwlCommander\\docs\\delivery-plan.md', s: '9 KB', time: '2026-09-23 20:54', k: 'md', gh: 1 },
  { n: 'D:\\Projects\\OwlCommander\\docs\\platform-operation-contract.md', s: '11 KB', time: '2026-09-23 20:54', k: 'md', gh: 1 },
  { n: 'D:\\Projects\\OwlCommander\\docs\\decisions\\0027-operation-dispatch-queue.md', s: '7 KB', time: '2026-09-23 20:54', k: 'md' },
  { n: 'D:\\Projects\\OwlCommander\\crates\\application\\src\\dispatcher.rs', s: '24 KB', time: '2026-09-28 11:20', k: 'rs' },
  { n: 'D:\\Projects\\OwlCommander\\crates\\bridge\\src\\operation_plan.rs', s: '9 KB', time: '2026-09-28 11:20', k: 'rs' },
];

const TRASH_ROWS = [
  { n: 'old-palette.json', from: 'D:\\Projects\\owl-design\\palette.json', when: '2026-09-30 18:41' },
  { n: 'app-ui-draft.png', from: 'D:\\Projects\\owl-design\\app-ui-draft.png', when: '2026-09-30 16:05' },
  { n: 'notes.md', from: 'D:\\Projects\\OwlCommander\\notes.md', when: '2026-09-29 22:18' },
];

const DRIVES = [
  { l: 'C:', name: 'Windows', used: 352.6, total: 480.0, r: 0.735 },
  { l: 'D:', name: 'Projects', used: 501.6, total: 551.5, r: 0.910 },
  { l: 'E:', name: 'Archive', used: 175.8, total: 953.9, r: 0.184 },
];

/* ------------------------------------------------------------------ helpers */

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const tintPalette = ['#e0576f', '#e08a4a', '#3f8f6b', '#3f7fbf', '#8f6fc4', '#c9a227'];

function tb(name, label, opts = {}) {
  return `<button type="button" class="tb${opts.on ? ' is-on' : ''}${opts.warn ? ' is-warn' : ''}" title="${esc(label)}" aria-label="${esc(label)}">${icon(name, 17)}</button>`;
}
function tbSep() { return '<span class="tb-sep" aria-hidden="true"></span>'; }

function toolGroup(defs) {
  return defs.map(([n, l, o]) => tb(n, l, o)).join('');
}

function fileGlyph(r) {
  if (r.up) return '<span class="row-ico ico-up" aria-hidden="true"></span>';
  if (r.d) return `<span class="row-ico ico-folder" aria-hidden="true"><i></i></span>`;
  const kind = (r.k || 'file').toLowerCase();
  return `<span class="row-ico ico-file" data-kind="${esc(kind)}" aria-hidden="true"><i></i></span>`;
}

function rowMarkup(r, i, sel = []) {
  if (r.up) {
    return `<div class="row is-up" data-row="${i}"><span class="cell-name">${fileGlyph(r)}<span class="row-name">..</span></span><span class="cell-size"></span><span class="cell-time"></span><span class="cell-kind"></span></div>`;
  }
  const on = sel.includes(r.n);
  return `<div class="row${on ? ' is-sel' : ''}${i % 2 ? ' is-even' : ''}" data-row="${i}" data-name="${esc(r.n)}">`
    + `<span class="cell-name">${fileGlyph(r)}<span class="row-name">${esc(r.n)}</span>${r.gh ? '<span class="gh-dot" title="Git modified"></span>' : ''}</span>`
    + `<span class="cell-size">${esc(r.s || '')}</span>`
    + `<span class="cell-time">${esc(r.time || '')}</span>`
    + `<span class="cell-kind">${esc(r.k || (r.d ? 'folder' : 'file'))}</span></div>`;
}

function paneMarkup(pane, { active = false, search = false, rows = null, sel = [], cols = ['Name ↑', 'Size', 'Modified', 'Type'], cls = '' } = {}) {
  const list = rows || pane.rows;
  const crumb = search
    ? `<div class="app-crumb is-search"><span class="crumb-search">${icon('search', 14)}<span class="crumb-input">architecture</span></span></div>`
    : `<div class="app-crumb">${pane.crumbs.map((c, i) => `<span class="crumb-seg${i === pane.crumbs.length - 1 ? ' is-last' : ''}">${esc(c)}</span>`).join('<span class="crumb-sep">›</span>')}</div>`;
  return `<section class="app-pane${active ? ' is-active' : ''} ${cls}">
    ${crumb}
    <div class="app-cols">
      <span class="col col-name">${cols[0]}</span>
      <span class="col col-size">${cols[1]}</span>
      <span class="col col-time">${cols[2]}</span>
      <span class="col col-kind">${cols[3]}</span>
    </div>
    <div class="app-list" role="listbox">
      ${list.map((r, i) => rowMarkup(r, i, sel)).join('')}
      ${search ? '<div class="list-empty-hint">3 hits · fd name index · decision 0032</div>' : ''}
    </div>
  </section>`;
}

function dockMarkup() {
  const ql = `
    <div class="dock-head"><span>Quick Launch</span><button class="dock-head-add" title="New group">${icon('plus', 13)}</button></div>
    <div class="dock-group-label">Work</div>
    <button class="dock-item is-tinted" style="--c:#3f7fbf">${icon('folder', 13)} OwlCommander</button>
    <button class="dock-item is-tinted" style="--c:#3f8f6b">${icon('file-text', 13)} delivery-plan.md</button>
    <div class="dock-group-label">Programs</div>
    <button class="dock-item is-tinted" style="--c:#8f6fc4">${icon('square-terminal', 13)} Windows Terminal</button>
    <button class="dock-item is-tinted" style="--c:#e08a4a">${icon('file-text', 13)} VS Code</button>`;
  return `<aside class="app-dock">
    <div class="app-dock-body">${ql}</div>
    <div class="dock-note">${icon('pin', 11)} Any file or folder → Send to Quick Launch</div>
  </aside>`;
}

function tabsMarkup(tabs, active = 0, renameIndex = -1) {
  return `<div class="app-tabs">${tabs.map((t, i) => {
    const on = i === active;
    const ren = i === renameIndex;
    return `<div class="app-tab${on ? ' is-active' : ''}${t.pin ? ' is-pinned' : ''}" style="--tint:${t.tint || 'transparent'}">
      <i class="tab-num" style="--tint:${t.tint || 'var(--app-muted)'}" title="Alt+${i + 1}">${i + 1}</i>
      ${t.pin ? icon('pin', 13) : ''}
      ${ren ? '<span class="tab-rename">Tab<span class="caret"></span></span>' : `<span class="tab-label">${esc(t.title)}</span>`}
      ${on && !t.pin ? `<button class="tab-close" aria-label="Close tab">${icon('x', 13)}</button>` : ''}
    </div>`;
  }).join('')}<button class="app-tab-add" aria-label="Add tab">${icon('plus', 16)}</button></div>`;
}

function toolbarMarkup() {
  const leftA = toolGroup([
    ['arrow-left', 'Back Alt+←'], ['arrow-right', 'Forward Alt+→'], ['arrow-up', 'Up'],
    ['rotate-cw', 'Refresh Shift+R'], ['eye-off', 'Show hidden .'],
  ]);
  const leftB = toolGroup([
    ['undo', 'Undo Ctrl+Z'], ['redo', 'Redo Ctrl+Y'], ['copy', 'Copy y'],
    ['replace', 'Cut x'], ['inbox', 'Paste p'], ['delete', 'Delete to recycle bin d'],
    ['file-text', 'Rename r'], ['external-link', 'Open o'], ['check', 'Select all a'],
    ['file-plus', 'New file'], ['folder', 'New folder'],
  ]);
  const leftC = toolGroup([
    ['network', 'Symlink'], ['replace', 'Hard link'], ['folder', 'Recycle bin'],
    ['delete', 'Empty recycle bin Ctrl+Shift+B'], ['file-text', 'Copy full path Ctrl+Shift+C'],
    ['network', 'Relative symlink _'], ['file-plus', 'Bulk create Shift+A'], ['inbox', 'Extract zip Ctrl+Shift+E'],
    ['eye', 'Quick Look Ctrl+Shift+P'], ['circle-alert', 'Keyboard help F1'],
  ]);
  const right = toolGroup([
    ['layout-dashboard', 'Layout'], ['globe', 'Remote / SFTP'], ['chart-pie', 'Scan'],
    ['replace', 'Bulk rename'], ['square-terminal', 'Command palette'], ['book-open', 'Keymap'],
  ]);
  return `<div class="app-toolbar">${leftA}${tbSep()}${leftB}${tbSep()}${leftC}${tbSep()}${right}<span class="tb-gap"></span></div>`;
}

function statusMarkup({ selected = 0, selSize = '', folderSize = '659.6 MB', mode = '' } = {}) {
  const drives = DRIVES.map((d) => `<span class="status-drive" title="${d.name}">
      ${icon('hard-drive', 14)}
      <span class="drive-text"><b>${d.l} ${d.name}</b><em>${d.used} / ${d.total} GB</em></span>
      <span class="drive-bar"><i style="width:${(d.r * 100).toFixed(0)}%"></i></span>
    </span>`).join('');
  const stat = selected > 0
    ? `<span class="status-stat">${selected} selected · total <b>${selSize}</b> · folder size <b>${folderSize}</b></span>`
    : `<span class="status-stat">folder size <b>${folderSize}</b></span>`;
  return `<footer class="app-status">
    <button class="status-btn" title="Toggle left sidebar">${icon('panel-left', 15)}</button>
    <div class="status-drives">${drives}</div>
    <span class="status-flex"></span>
    ${mode ? `<span class="status-mode">${esc(mode)}</span>` : ''}
    ${stat}
    <button class="status-btn" title="Background tasks">${icon('timer', 14)}<b class="task-count">2</b></button>
    <button class="status-btn" title="Toggle right preview">${icon('panel-right', 15)}</button>
  </footer>`;
}

function titleMarkup(tabs, active) {
  return `<header class="app-title">
    ${tabsMarkup(tabs, active)}
    <span class="app-title-drag"></span>
    <div class="app-title-actions">
      <button class="title-btn" title="OwlCommander">${owlMark(16)}</button>
      <button class="title-btn" title="Theme">${icon('sun', 17)}</button>
      <button class="title-btn" title="Settings">${icon('settings-2', 17)}</button>
    </div>
    <div class="app-win-ctl"><button>−</button><button>▢</button><button class="is-close">×</button></div>
  </header>`;
}

/* ------------------------------------------------------------------ overlays */

function settingsWin(tab = 'appearance') {
  const tabs = [
    ['appearance', 'Appearance'], ['ops', 'Operations'], ['menu', 'Menu'], ['keymap', 'Keymap'], ['about', 'About'],
  ];
  const nav = tabs.map(([id, label]) => `<button class="set-nav-btn${id === tab ? ' is-on' : ''}">${label}</button>`).join('');
  let body = '';
  if (tab === 'appearance') {
    body = `
      <div class="set-row-head"><h4>Fonts &amp; sizes</h4><button class="link-btn">Restore default fonts</button></div>
      <p class="set-note">Latin and monospace are mutually exclusive; filename picks can follow CJK (opt in via Follow CJK); UI font size always applies.</p>
      <div class="set-field"><label>UI font size</label><div class="stepper"><button>−</button><span>14 px</span><button>+</button><em>min 14 px (current default), max 22 px</em></div></div>
      <div class="set-field"><label>CJK font</label><span class="switch is-on"></span><div class="select">Microsoft YaHei <i>▾</i></div></div>
      <div class="set-field"><label>Latin font</label><span class="switch is-on"></span><div class="select">Consolas <i>▾</i></div><span class="check"><i></i>Follow CJK</span></div>
      <div class="set-field"><label>Custom mono</label><span class="switch"></span><div class="select is-disabled">Geist Mono <i>▾</i></div></div>
      <h4 class="set-sub">Themes</h4>
      <p class="set-note">Click a theme name to apply; Edit opens color editing.</p>
      <div class="theme-list">
        ${['Kami', 'Kami Light', 'Default Dark', 'Default Light'].map((t) => `<div class="theme-item${t === 'Default Light' ? ' is-on' : ''}"><span>${t}</span><button class="link-btn">Edit</button></div>`).join('')}
      </div>
      <div class="set-inline"><span class="link-btn">Theme name</span><span class="link-btn">Add theme</span></div>
      <p class="set-note">Workspace tab style defaults to <code>Segmented</code> (adjustable via workspace_tab_style in app-settings.json).</p>`;
  } else if (tab === 'ops') {
    body = `
      <h4>Operation settings</h4>
      <div class="set-field"><label>Pane single-click</label><div class="seg"><button class="is-on">Select</button><button>Open</button></div></div>
      <p class="set-note">Double-click always opens/enters. With single-click Open: directories navigate, files open.</p>
      <div class="set-field"><label>Drag between panes</label><div class="seg"><button class="is-on">Copy</button><button>Move</button></div></div>
      <p class="set-note">Dropping onto a folder always moves (cut). This option only covers dropping onto another pane's empty area.</p>
      <div class="set-field"><label>Launch privilege</label><div class="seg"><button>Run as admin</button><button class="is-on">Normal user</button></div></div>
      <p class="set-note">Normal privilege. Admin mode reaches protected directories, requires UAC, and carries higher risk.</p>
      <h4 class="set-sub">Advanced · yazi.toml</h4>
      <div class="chip-row">
        <span class="chip">hide . items</span><span class="chip">dirs not first</span><span class="chip">reverse</span>
        <span class="chip">sort: alphabetical</span><span class="chip">linemode: none</span>
        <button class="link-btn">Reload config</button>
      </div>
      <h4 class="set-sub">Dependency check · preview/remote/search</h4>
      <div class="dep-list">
        ${[['fd (name search)', 'available', 'ok'], ['rg (content search)', 'available', 'ok'],
           ['pdftoppm / mutool (PDF preview)', 'install poppler-utils or mupdf-tools to render PDFs', 'warn'],
           ['ffmpeg (video frames)', 'video preview falls back to system thumbnails when missing', 'warn'],
           ['OpenSSH ssh/sftp (remote)', 'available', 'ok']]
          .map(([n, v, s]) => `<div class="dep"><i class="dep-${s}"></i><span>${n}</span><em>${v}</em></div>`).join('')}
      </div>`;
  } else if (tab === 'menu') {
    const items = [
      ['Open', 'open', 'Open', 'file/folder', 'Open selection with the default association', 1, 1, 1],
      ['Edit', 'pencil', 'Rename', 'file/folder', 'Rename in place', 1, 1, 1],
      ['Clipboard', 'copy', 'Copy', 'file/folder', 'Copy to clipboard', 1, 1, 1],
      ['Clipboard', 'replace', 'Cut', 'file/folder', 'Cut to clipboard', 1, 1, 1],
      ['Clipboard', 'inbox', 'Paste', 'blank area', 'Paste files from the clipboard', 1, 1, 1],
      ['Edit', 'delete', 'Delete', 'file/folder', 'Delete to recycle bin', 1, 1, 1],
      ['Open', 'external-link', 'Open with', 'file/folder', 'Pick another app to open', 1, 1, 1],
      ['Separator', '', '———————', '－', 'Menu separator', 1, 2, 0],
      ['Escape hatch', 'terminal', 'Open system menu…', 'blank area', 'Pop the full Windows context menu', 1, 1, 1],
      ['New', 'folder-plus', 'New folder', 'blank area', 'Create a folder in the current directory', 1, 1, 1],
      ['View', 'rotate-cw', 'Refresh', 'blank area', 'Rescan the current directory', 1, 1, 1],
      ['Properties', 'circle-alert', 'Properties', 'any', 'Open the system properties dialog', 1, 1, 1],
    ];
    body = `
      <div class="set-row-head"><h4>Use system default menu</h4><span class="switch"></span></div>
      <div class="menu-table">
        <div class="mt-head"><span>Category</span><span>Name</span><span>Scope</span><span>Description</span><span>Actions</span></div>
        ${items.map(([cat, ic, name, scope, desc, a, b, on]) => `<div class="mt-row">
          <span class="mt-cat">${cat}</span>
          <span class="mt-name">${ic ? icon(ic, 14) : ''}${name}</span>
          <span class="mt-scope">${scope}</span>
          <span class="mt-desc">${desc}</span>
          <span class="mt-ops"><i>≡</i><i>↑</i><i>↓</i>${on ? '<span class="switch is-on is-mini"></span>' : ''}</span>
        </div>`).join('')}
      </div>`;
  } else if (tab === 'keymap') {
    const rows = [
      ['h', 'Up', 'leave'], ['l', 'Enter/open', 'enter'], ['j', 'Next', 'arrow next'],
      ['k', 'Previous', 'arrow prev'], ['y', 'Copy', 'yank'], ['x', 'Cut', 'yank --cut'],
      ['p', 'Paste', 'paste'], ['d', 'Delete', 'remove'], ['r', 'Rename', 'rename'],
      ['o', 'Open', 'open'], ['u / Alt+Left / Backspace', 'Back', 'back'], ['i / Alt+Right', 'Forward', 'forward'],
    ];
    body = `
      <p class="set-note">Read-only list (yazi_keymap defaults + common Ctrl/F); editing is not supported yet.</p>
      <div class="keymap-list">
        ${rows.map(([k, v, raw]) => `<div class="km-row"><kbd>${k}</kbd><span class="km-arrow">→</span><b>${v}</b><em>${raw}</em></div>`).join('')}
      </div>`;
  } else {
    body = `
      <div class="about-head">
        <span class="about-mark">${icon('settings-2', 26)}</span>
        <div><h4>OwlCommander</h4><p>Version 0.1.0</p></div>
      </div>
      <p class="set-note">Open-source components (full licenses in THIRD_PARTY_NOTICES.md). Icons are GitHub org/user avatars.</p>
      <div class="dep-table">
        <div class="dt-head"><span>Name</span><span>License</span><span>Repository</span></div>
        ${[['Yazi', 'MIT', 'sxyazi/yazi'], ['GPUI Kit', 'Apache-2.0', 'longbridge/gpui-kit'],
           ['GPUI (Zed)', 'Apache-2.0', 'zed-industries/zed'], ['Geist Mono', 'OFL-1.1', 'vercel/geist-font'],
           ['fd', 'MIT / Apache-2.0', 'sharkdp/fd'], ['ripgrep', 'MIT / Unlicense', 'BurntSushi/ripgrep']]
          .map(([n, l, r]) => `<div class="dt-row"><span>${n}</span><span>${l}</span><span class="mono">${r}</span></div>`).join('')}
      </div>
      <p class="set-note">No install info registered (portable runs can write install.json automatically).</p>
      <div class="chip-row">
        <button class="app-btn">Move install dir</button>
        <button class="app-btn">Uninstall…</button>
        <button class="app-btn is-primary">Check for updates</button>
        <span class="set-note">Already on the latest version (v0.1.0).</span>
      </div>`;
  }
  return `<div class="float-win settings-win" role="dialog" aria-label="Settings">
    <div class="float-title"><span>Settings</span><button class="float-close">${icon('x', 15)}</button></div>
    <div class="settings-body">
      <nav class="settings-nav">${nav}</nav>
      <div class="settings-content">${body}</div>
    </div>
  </div>`;
}

function remoteWin() {
  return `<div class="float-win remote-win" role="dialog" aria-label="Remote / SFTP">
    <div class="float-title"><span>Remote / SFTP</span><span class="float-sub">Fill in the host, then Connect. Keys (-i) or passwords are supported.</span><button class="float-close">${icon('x', 15)}</button></div>
    <div class="remote-body">
      <div class="remote-form">
        <label>Host</label><input value="127.0.0.1" /><label>Port</label><input value="22" class="w-sm" />
        <label>User</label><input value="owl" /><label>Key</label><input value="~/.ssh/id_rsa" class="w-lg" />
        <label>Password</label><input type="password" value="••••••••" /><label>Path</label><input value="." />
      </div>
      <div class="remote-actions">
        <button class="app-btn">Connect</button><button class="app-btn">Disconnect</button><button class="app-btn">Up</button>
        <button class="app-btn">Enter</button><button class="app-btn">Download</button><button class="app-btn">Upload</button>
        <button class="app-btn">New dir</button><button class="app-btn">Delete</button><button class="app-btn">Rename</button>
        <button class="app-btn">Bookmark</button><button class="app-btn">Test</button>
        <button class="app-btn">Open in pane</button>
      </div>
      <div class="remote-batch"><label>Batch</label><input value="sftp batch: mkdir x; -rm y" /><button class="link-btn">Run</button></div>
      <div class="remote-body-split">
        <div class="remote-bookmarks"><div class="rs-label">Bookmarks</div></div>
        <div class="remote-list">
          <div class="app-crumb"><span class="crumb-seg is-last">cwd /</span></div>
          <div class="app-cols"><span class="col col-name">Name</span><span class="col col-size">Size</span><span class="col col-time">Modified</span></div>
          <div class="app-list"><div class="list-blank"></div></div>
        </div>
      </div>
      <div class="remote-footer">Fill in the host, then Connect. Keys (-i) or passwords are supported.</div>
    </div>
  </div>`;
}

function helpOverlay() {
  const rows = [
    ['j / k · ↑/↓', 'Move up/down'], ['Shift+↑/↓', 'Extend visual range'], ['h / l', 'Up / enter'],
    ['Space', 'Toggle select'], ['v', 'Visual mode'], ['y / x / p', 'Copy / cut / paste'],
    ['d / Delete', 'Delete to app recycle bin'], ['Shift+Delete', 'Delete permanently'], ['/ · Ctrl+G', 'Filter'],
    ['? · n/N · F3', 'Find / next / previous'], ['Alt+1-9', 'Switch tab'], ['{ } · Ctrl+Shift+PgUp/Dn', 'Swap tabs'],
    ['Ctrl+Shift+C', 'Copy full path'], ['_', 'Relative symlink'], ['Shift+A', 'Bulk create'],
    ['Ctrl+Shift+E', 'Extract zip'], ['Ctrl+Shift+B', 'Empty recycle bin'], ['F1 · Ctrl+/', 'This help'],
    ['Ctrl+Shift+P', 'Quick Look'], ['z', 'zoxide frecent dirs'], [';', 'which-key'],
    ['Ctrl+Shift+T', 'Task panel'],
  ];
  return `<div class="ov-backdrop is-blur">
    <div class="panel help-panel">
      <div class="panel-title">Keyboard help · Esc / F1 to close</div>
      <div class="help-grid">${rows.map(([k, v]) => `<div class="help-row"><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>
      <button class="app-btn">Close</button>
    </div>
  </div>`;
}

function quickLookOverlay() {
  const text = [
    '# OwlCommander',
    '',
    '> A GPUI-native Windows file manager, inspired by yazi.',
    '',
    'Every write goes Intent → OperationPlan → OperationDispatcher →',
    'executor. Deletes prefer the recycle bin; non-local providers use the VFS executor.',
    '',
    '## Layout',
    '- crates/ui        GPUI views & component assembly',
    '- crates/application commands / reducers / session',
    '- crates/bridge    the only boundary: RequestId + revision + cancellation',
  ].join('\n');
  return `<div class="ov-backdrop is-dark">
    <div class="panel quicklook-panel">
      <div class="panel-title">Quick Look · Esc / click outside to close</div>
      <div class="ql-path">D:\\Projects\\OwlCommander\\README.md</div>
      <pre class="ql-body">${esc(text)}</pre>
    </div>
  </div>`;
}

function whichKeyOverlay() {
  const chips = ['h Up', 'l Enter', 'j Next', 'k Prev', 'y Copy', 'x Cut', 'p Paste', 'd Delete', 'r Rename', 'o Open', 'g Go', 's Sort', 'f Search', 'v Visual', 'q Close tab'];
  return `<div class="whichkey-wrap">
    <div class="panel whichkey-panel">
      <div class="panel-title">which-key · press a key to run (Esc / ; cancels)</div>
      <div class="wk-chips">${chips.map((c) => `<span class="wk-chip"><b>${c.split(' ')[0]}</b>${c.split(' ')[1]}</span>`).join('')}</div>
    </div>
  </div>`;
}

function spotterOverlay() {
  const rows = [
    ['[dir] crates', 1], ['[dir] docs', 1], ['[dir] scripts', 1], ['[dir] vendor', 1],
    ['[file] AGENTS.md', 0], ['[file] Cargo.toml', 0], ['[file] README.md', 0],
  ];
  return `<div class="ov-backdrop is-soft">
    <div class="panel spotter-panel">
      <div class="panel-title">Quick jump (Ctrl+Shift+O)</div>
      <div class="spotter-input">${icon('search', 15)}<span>owl</span><i class="caret"></i></div>
      <div class="spotter-list">
        ${rows.map(([label, sel], i) => `<div class="spotter-row${i === 1 ? ' is-sel' : ''}">${esc(label)}</div>`).join('')}
      </div>
      <button class="app-btn">Close Esc</button>
    </div>
  </div>`;
}

function trashPopover() {
  return `<div class="popover trash-popover">
    <div class="popover-head"><b>App recycle bin (${TRASH_ROWS.length})</b>
      <span class="popover-actions"><button class="app-btn is-ghost">System bin</button><button class="app-btn is-ghost">Empty</button><button class="app-btn is-ghost">Close</button></span></div>
    <div class="trash-sub">System recycle bin (2)</div>
    ${TRASH_ROWS.map((t) => `<div class="trash-row"><div class="trash-meta"><b>${esc(t.n)}</b><em>${esc(t.from)} · ${t.when}</em></div><button class="app-btn is-ghost">Restore</button><button class="app-btn is-ghost is-danger">Delete forever</button></div>`).join('')}
  </div>`;
}

function tasksPopover() {
  const tasks = [
    ['Copy', 'Installer → owl-design', 0.72, '1.2 GB / 1.7 GB', 'copy'],
    ['Folder size', 'D:\\Projects\\OwlCommander\\vendor', 0.45, 'Calculating…', 'size'],
    ['Extract', 'theme-assets.zip', 1, 'Done · 128 items', 'ok'],
  ];
  return `<div class="popover tasks-popover">
    <div class="popover-head"><b>Tasks (3)</b>
      <span class="popover-actions"><button class="app-btn is-ghost">Cancel all</button><button class="app-btn is-ghost">Clear history</button><button class="app-btn is-ghost">Close</button></span></div>
    ${tasks.map(([kind, name, p, meta, st]) => `<div class="task-row">
      <div class="task-top"><span class="task-kind">${kind}</span><b>${esc(name)}</b><em>${esc(meta)}</em></div>
      <div class="task-bar"><i class="${st === 'ok' ? 'is-done' : ''}" style="width:${p * 100}%"></i></div>
    </div>`).join('')}
  </div>`;
}

function layoutMenu() {
  return `<div class="menu layout-menu">
    <div class="menu-item">${icon('arrow-left', 15)}Add pane left</div>
    <div class="menu-item">${icon('arrow-right', 15)}Add pane right</div>
    <div class="menu-item">${icon('arrow-up', 15)}Add pane above</div>
    <div class="menu-item">${icon('arrow-down', 15)}Add pane below</div>
    <div class="menu-sep"></div>
    <div class="menu-item">${icon('columns-3', 15)}Close pane</div>
    <div class="menu-item">${icon('layout-dashboard', 15)}Equalize panes</div>
    <div class="menu-sep"></div>
    <div class="menu-item">${icon('panel-left', 15)}Toggle left sidebar</div>
    <div class="menu-item">${icon('panel-right', 15)}Toggle right preview</div>
  </div>`;
}

function contextMenu({ hl = '', style = '' } = {}) {
  const item = (ic, label, hint = '', on = false) => `<div class="menu-item${on ? ' is-hl' : ''}">${icon(ic, 15)}<span>${label}</span>${hint ? `<em>${hint}</em>` : ''}</div>`;
  return `<div class="menu ctx-menu"${style ? ` style="${style}"` : ''}>
    ${item('external-link', 'Open')}
    ${item('pencil', 'Rename', 'F2')}
    ${item('copy', 'Copy', 'y')}
    ${item('replace', 'Cut', 'x')}
    ${item('inbox', 'Paste', 'p')}
    ${item('delete', 'Delete', 'd')}
    ${item('external-link', 'Open with')}
    <div class="menu-sep"></div>
    ${item('pin', 'Send to Quick Launch', '', hl === 'quicklaunch')}
    ${item('square-terminal', 'Open in Terminal')}
    ${item('shield', 'Run as administrator')}
    <div class="menu-sep"></div>
    ${item('arrow-left', 'Add pane to the left')}
    ${item('arrow-right', 'Add pane to the right', '', hl === 'right')}
    ${item('arrow-up', 'Add pane above')}
    ${item('arrow-down', 'Add pane below')}
    ${item('columns-3', 'Close pane')}
    ${item('layout-dashboard', 'Equalize panes')}
    <div class="menu-sep"></div>
    ${item('terminal', 'Open system menu…')}
    ${item('folder-plus', 'New folder')}
    ${item('rotate-cw', 'Refresh')}
    ${item('circle-alert', 'Properties')}
  </div>`;
}

function tabContextMenu() {
  return `<div class="menu tab-menu">
    <div class="menu-item">${icon('pencil', 15)}Rename</div>
    <div class="menu-item">${icon('x', 15)}Close</div>
    <div class="menu-item">${icon('pin', 15)}Pin</div>
    <div class="menu-item is-sub">${icon('layout-dashboard', 15)}Tint <em>›</em></div>
  </div>`;
}

function tabPaletteMenu() {
  const cols = [
    ['#e0576f', '#c9455c', '#b23449', '#9c2739', '#861a2b', '#6f1120', '#590b16'],
    ['#e08a4a', '#c9743a', '#b25f2b', '#9c4c1f', '#863a15', '#6f2b0d', '#591f08'],
    ['#3f8f6b', '#347a5a', '#2a6549', '#205039', '#173b2a', '#0f291d', '#081912'],
    ['#3f7fbf', '#346a9e', '#2a567e', '#20435e', '#173040', '#0f1f2a', '#081018'],
  ];
  return `<div class="menu palette-menu">
    <div class="palette-grid">${cols.map((c) => `<div class="palette-col">${c.map((hex) => `<button class="palette-cell" style="--c:${hex}" title="${hex}"></button>`).join('')}</div>`).join('')}</div>
    <div class="menu-sep"></div>
    <div class="menu-item is-danger">Clear color</div>
  </div>`;
}

function confirmDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">Delete permanently</div>
      <p>3 items will be permanently deleted and cannot be restored from the recycle bin:</p>
      <ul class="dialog-list">${['old-palette.json', 'app-ui-draft.png', 'notes.md'].map((n) => `<li>${n}</li>`).join('')}</ul>
      <div class="dialog-actions"><button class="app-btn is-danger">Delete permanently</button><button class="app-btn">Cancel</button></div>
    </div>
  </div>`;
}

function conflictDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">Paste conflict: app-ui-light.png</div>
      <p class="muted">Default: rename</p>
      <div class="dialog-actions"><button class="app-btn">Skip</button><button class="app-btn">Overwrite</button><button class="app-btn is-primary">Rename (default)</button><button class="app-btn">Cancel</button></div>
    </div>
  </div>`;
}

function bulkRenameDialog() {
  const names = ['app-ui-light.png', 'app-ui-dark.png', 'icons.sketch'];
  const preview = names.map((n, i) => {
    const dot = n.lastIndexOf('.');
    const stem = n.slice(0, dot), ext = n.slice(dot + 1);
    return [n, `${stem}_${i + 1}.${ext}`];
  });
  return `<div class="ov-backdrop">
    <div class="dialog is-wide">
      <div class="dialog-title">Bulk rename</div>
      <p class="muted mono">Pattern: {stem}_{i}.{ext}　({name} {stem} {ext} {index}/{i} {index:03})</p>
      <div class="chip-row">${['{stem}_{i}.{ext}', '{stem}_{index:03}.{ext}', '{i}_{name}', '{stem}-copy.{ext}'].map((p, i) => `<button class="chip${i === 0 ? ' is-on' : ''}">${p}</button>`).join('')}</div>
      <div class="preview-table">
        <div class="pt-head"><span>Old name</span><span>New name</span></div>
        ${preview.map(([a, b]) => `<div class="pt-row"><span>${a}</span><span>${b}</span></div>`).join('')}
      </div>
      <div class="dialog-actions"><button class="app-btn is-primary">Apply</button><button class="app-btn">Cancel</button></div>
    </div>
  </div>`;
}

function bulkCreateDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">Bulk create folders</div>
      <p class="muted">Enter a count (e.g. 5) or one name per line · Enter creates, Esc cancels</p>
      <div class="bulk-input mono">mockup-01
mockup-02
mockup-03<span class="caret"></span></div>
      <div class="dialog-actions"><button class="app-btn">Mode: files</button><button class="app-btn is-primary">Mode: folders</button><button class="app-btn is-primary">Create</button><button class="app-btn">Cancel</button></div>
    </div>
  </div>`;
}

function chooserBanner() {
  return `<div class="chooser-banner"><span>Chooser mode — pick a file, Enter confirms and writes, Esc cancels</span><button class="app-btn is-primary">Confirm selection</button></div>`;
}

/* ------------------------------------------------------------------ preview rail */

function previewRail(kind = 'text') {
  let body;
  if (kind === 'disk') {
    body = `<div class="prev-disk">
      <div class="scan-donut"><i style="--p:68%"></i><b>68%</b><em>D:\\ used</em></div>
      <div class="scan-tree">
        <div class="scan-row is-l1"><span class="scan-bar" style="--w:100%"></span><b>D:\\Projects</b><em>501.6 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:62%"></span>owl-design<em>310.2 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:34%"></span>OwlCommander<em>171.4 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:4%"></span>Archive<em>20.0 GB</em></div>
      </div>
    </div>`;
  } else if (kind === 'image') {
    body = `<div class="prev-image"><div class="prev-img-frame">${icon('file-text', 40)}<span>app-ui-light.png</span></div><dl class="prev-meta"><div><dt>Dimensions</dt><dd>2560 × 1600</dd></div><div><dt>Size</dt><dd>1.6 MB</dd></div><div><dt>Type</dt><dd>PNG image</dd></div></dl></div>`;
  } else if (kind === 'pdf') {
    body = `<div class="prev-pdf"><div class="pdf-page"><b>ZEBRA LEGACY</b><span>About The Soundsets</span><em>Page 1 / 24</em></div><dl class="prev-meta"><div><dt>Pages</dt><dd>24</dd></div><div><dt>Size</dt><dd>1.6 MB</dd></div><div><dt>Source</dt><dd>pdftoppm first-frame summary</dd></div></dl></div>`;
  } else {
    body = `<pre class="prev-text"># OwlCommander

> A GPUI-native Windows file manager,
> inspired by yazi.

- Multi-pane workspaces · Alt+1-9 tabs
- SFTP · ZIP archives · search pane
- Deletes go through the recycle bin</pre>`;
  }
  const tabs = ['Preview', 'Parent', 'Disk'].map((l, i) => `<button${(kind === 'disk' ? i === 2 : i === 0) ? ' class="is-on"' : ''}>${l}</button>`).join('');
  return `<aside class="app-preview"><div class="app-dock-tabs">${tabs}</div><div class="preview-body">${body}</div></aside>`;
}

/* ------------------------------------------------------------------ scene registry */

const SCENES = [
  { id: 'browse', cat: 'Browse', title: 'Multi-pane browsing', sub: 'Main window', source: 'Main window · titlebar/toolbar/app dock/3-pane grid/status bar', note: 'Default workspace: numbered tabs (Alt+1-9), single-row toolbar, 30px breadcrumbs, 24px file rows. Blank-area right-click offers Add pane in four directions.' },
  { id: 'dark', cat: 'Browse', title: 'Default Dark', sub: 'Dark theme', source: 'Main window · Default Dark tokens', note: 'The same layout switched to Default Dark: tracks, list and status bar all re-tint.' },
  { id: 'select', cat: 'Browse', title: 'Selection & totals', sub: 'Multi-select', source: 'Status bar · selected/total/folder size', note: 'Space toggles, Shift ranges, v visual mode; the status bar totals selected and directory sizes live.' },
  { id: 'preview', cat: 'Browse', title: 'Preview rail', sub: 'Right dock', source: 'Right-dock PreviewPanel · text/image/PDF', note: 'Preview lives only in the right dock; archive entries extract to a temp cache first, remote locations never pretend to be local files.' },
  { id: 'archive', cat: 'Browse', title: 'Archive provider', sub: 'ZIP browsing', source: 'Archive provider · read-only virtual dir', note: 'A zip is a read-only virtual directory; the breadcrumb prefix keeps the archive path so you can jump back to its location.' },
  { id: 'search', cat: 'Browse', title: 'Search pane', sub: 'search://', source: 'search:// provider · decision 0032', note: 'Ctrl+F opens a rightmost search pane; the breadcrumb slot is a live query input and results stream in.' },
  { id: 'quicklaunch', cat: 'Browse', title: 'Quick Launch', sub: 'Pin anything', source: 'Left dock · groups · Send to Quick Launch', note: 'Any file or folder can be pinned into Quick Launch groups via right-click → Send to Quick Launch; folders navigate the active pane, files launch. The + in the dock header adds a group.' },

  { id: 'context', cat: 'Operate', title: 'Context menu', sub: 'File menu', source: 'Custom menu · app-settings menu scheme', note: 'Items, order and toggles are driven by the Settings · Menu scheme; Escape hatch pops the full Windows menu.' },
  { id: 'layout', cat: 'Operate', title: 'Layout menu', sub: 'Pane grid', source: 'LayoutDashboard dropdown · PaneGrid', note: 'Add panes in four directions, close/equalize, plus left/right dock toggles.' },
  { id: 'tabs', cat: 'Operate', title: 'Tabs & tint', sub: 'Workspace tabs', source: 'Segmented tabs · pin/rename/tint', note: 'Tabs drag to reorder, pin, double-click to rename; right-click Tint recolors the square number badge. Alt+1-9 jumps to a tab directly.' },
  { id: 'bulkrename', cat: 'Operate', title: 'Bulk rename', sub: 'Pattern preview', source: 'bulk_rename_open · pattern preview', note: '{name} {stem} {ext} {index}/{i} {index:03} templates with per-row old/new previews before applying.' },
  { id: 'bulkcreate', cat: 'Operate', title: 'Bulk create', sub: 'Files & folders', source: 'bulk_create_open', note: 'Enter a count or one name per line; switch between file and folder modes.' },
  { id: 'conflict', cat: 'Operate', title: 'Paste conflict', sub: 'Rename default', source: 'conflict_prompt · rename default', note: 'Conflicting files are listed one by one with skip / overwrite / rename — rename is the safest default.' },
  { id: 'confirm', cat: 'Operate', title: 'Destructive confirm', sub: 'Explicit gate', source: 'confirm_prompt', note: 'Irreversible operations like permanent delete require explicit confirmation listing the affected items.' },
  { id: 'tasks', cat: 'Operate', title: 'Task center', sub: 'Background jobs', source: 'bg_tasks · bottom-right popover', note: 'Copies/moves, directory sizes and extracts all land in the task panel with cancel and history cleanup.' },
  { id: 'trash', cat: 'Operate', title: 'Recycle bin', sub: 'Restore & purge', source: 'App recycle bin + system bin', note: 'The app bin is restorable; the system bin reads via Shell.Application — neither fakes delete semantics.' },

  { id: 'quicklook', cat: 'Tools', title: 'Quick Look', sub: 'Ctrl+Shift+P', source: 'Ctrl+Shift+P · text/image/PDF/video/font', note: 'Summaries without leaving the list; remote and archive entries state their source instead of faking local files.' },
  { id: 'help', cat: 'Tools', title: 'Keyboard help', sub: 'F1 overlay', source: 'F1 / Ctrl+/ overlay', note: 'Read-only list of yazi single keys and common Ctrl combos — the entry point for keyboard workflows.' },
  { id: 'whichkey', cat: 'Tools', title: 'which-key', sub: '; prefix', source: '; prefix key · 1.5s timeout', note: 'Press ; to float executable single keys, press one to run it, Esc/; cancels.' },
  { id: 'spotter', cat: 'Tools', title: 'Spotter', sub: 'Ctrl+Shift+O', source: 'Ctrl+Shift+O fuzzy jump', note: 'Type a fragment to fuzzy-match directories and files; Enter jumps straight there.' },
  { id: 'remote', cat: 'Tools', title: 'Remote / SFTP', sub: 'remote_float', source: 'remote_float · ssh/sftp', note: 'Remote panes are handled by the VFS executor, never IFileOperation; disconnects, transfers and batch ops all live here.' },
  { id: 'scan', cat: 'Tools', title: 'Disk usage', sub: 'Right-dock Disk tab', source: 'Preview dock · Disk tab · toolbar Scan button', note: 'The Disk tab aggregates size by directory inside the right dock — tree bars plus a share donut for finding what eats space.' },
  { id: 'chooser', cat: 'Tools', title: 'Chooser mode', sub: 'External pick', source: 'chooser.enabled banner', note: 'When an external program invokes the picker, a chooser banner appears; Enter confirms the write, Esc cancels.' },

  { id: 'settings-appearance', cat: 'Settings', title: 'Settings · Appearance', sub: 'Fonts & themes', source: 'settings_float · fonts & themes', note: 'Fonts, UI font size and the theme list; Restore default fonts returns to the initial typography.' },
  { id: 'settings-ops', cat: 'Settings', title: 'Settings · Operations', sub: 'Click/drag/privilege', source: 'settings_float · click/drag/privilege/deps', note: 'Single-click semantics, cross-pane drag policy, launch privilege, yazi.toml toggles and dependency checks.' },
  { id: 'settings-menu', cat: 'Settings', title: 'Settings · Menu', sub: 'Menu scheme', source: 'settings_float · menu scheme', note: 'Configurable context-menu items: category, scope, description, ordering and toggles.' },
  { id: 'settings-keymap', cat: 'Settings', title: 'Settings · Keymap', sub: 'Read-only', source: 'settings_float · read-only keymap', note: 'Read-only view of current bindings with the raw yazi commands for comparison.' },
  { id: 'settings-about', cat: 'Settings', title: 'Settings · About', sub: 'Version & updates', source: 'settings_float · version/components/updates', note: 'Version, open-source components and licenses, install info and update checks.' },
];

/* ------------------------------------------------------------------ composer */

const TABS_LIGHT = [
  { title: 'Design', tint: '#3f7fbf' },
  { title: 'Archives', pin: true, tint: '#c9a227' },
  { title: 'OwlCommander', tint: '#e0576f' },
];

function baseWorkspace({ mode = 'light', tabs = TABS_LIGHT, active = 2, panes, status, preview = null, overlay = '', frameCls = '', dockHidden = false } = {}) {
  return `<div class="app" data-app-mode="${mode}">
  <div class="app-frame ${frameCls}">
    ${titleMarkup(tabs, active)}
    ${toolbarMarkup()}
    <div class="app-body">
      ${dockHidden ? '' : dockMarkup()}
      <main class="app-panes${preview ? ' has-preview' : ''}">
        <div class="app-pane-grid">${panes}</div>
        ${preview || ''}
      </main>
    </div>
    ${status || statusMarkup()}
    <div class="app-overlay-layer">${overlay}</div>
  </div>
</div>`;
}

function twoPanes(opts = {}) {
  return `${paneMarkup(LEFT_PANE, { active: opts.active === 'left', sel: opts.selLeft || [], rows: opts.rowsLeft })}
    ${paneMarkup(RIGHT_PANE, { active: opts.active !== 'left', sel: opts.selRight || [], rows: opts.rowsRight })}`;
}

// Left 1 + right stacked 2 — the grid CSS spans the first pane across rows.
function triPanes(opts = {}) {
  return `${paneMarkup(LEFT_PANE, { active: opts.active === 'left', sel: opts.selLeft || [], rows: opts.rowsLeft })}
    ${paneMarkup(RIGHT_PANE, { active: opts.active === 'right', sel: opts.selRight || [], rows: opts.rowsRight })}
    ${paneMarkup(LOWER_PANE, { active: opts.active === 'lower', sel: opts.selLower || [] })}`;
}

/* ------------------------------------------------------------------ render */

function renderScene(id, mode = 'light') {
  switch (id) {
    case 'browse':
      return baseWorkspace({
        mode,
        panes: triPanes({ active: 'right', selRight: ['figma'] }),
        frameCls: 'has-tri',
        overlay: contextMenu({ hl: 'right', style: 'left:auto;right:18px;top:200px' }),
        status: statusMarkup({ selected: 1, selSize: '4 KB' }),
      });
    case 'dark':
      return baseWorkspace({ mode: 'dark', panes: twoPanes({ active: 'right', selRight: ['figma'] }), status: statusMarkup({ selected: 1, selSize: '4 KB' }) });
    case 'select':
      return baseWorkspace({
        mode,
        panes: twoPanes({ active: 'left', selLeft: ['app', 'crates', 'docs'] }),
        status: statusMarkup({ selected: 3, selSize: '28 KB', folderSize: '659.6 MB', mode: 'VISUAL' }),
      });
    case 'preview':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'left', selLeft: ['README.md'] }), preview: previewRail('text'), status: statusMarkup({ selected: 1, selSize: '2 KB' }) });
    case 'archive':
      return baseWorkspace({
        mode,
        panes: paneMarkup({ crumbs: ['D:', 'Projects', 'owl-design', 'theme-assets.zip', 'icons'], label: '' }, {
          active: true,
          cols: ['Name ↑', 'Packed', 'Original', 'Type'],
          rows: [
            { up: true },
            { n: 'svg', d: 1, time: '', k: 'folder' },
            { n: 'png', d: 1, time: '', k: 'folder' },
            { n: 'arrow-left.svg', s: '612 B', time: '2026-09-20 10:02', k: 'svg' },
            { n: 'folder.svg', s: '704 B', time: '2026-09-20 10:02', k: 'svg' },
            { n: 'settings-2.svg', s: '1.1 KB', time: '2026-09-20 10:02', k: 'svg' },
          ],
        }) + paneMarkup(RIGHT_PANE, { sel: ['icons.sketch'] }),
        status: statusMarkup({ selected: 1, selSize: '8.4 MB', mode: 'archive (read-only)' }),
      });
    case 'search':
      return baseWorkspace({
        mode,
        panes: twoPanes({ active: 'left', selLeft: ['docs'] }) + paneMarkup({ crumbs: [] }, { search: true, rows: SEARCH_ROWS, cols: ['Name', 'Size', 'Modified', 'Type'], cls: 'pane-search' }),
        frameCls: 'has-3panes',
        status: statusMarkup({ folderSize: '—' }),
      });
    case 'context':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right', selRight: ['figma'] }), overlay: contextMenu() });
    case 'layout':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: layoutMenu() });
    case 'tabs':
      return baseWorkspace({ mode, tabs: TABS_LIGHT, active: 2, panes: twoPanes({ active: 'right' }), overlay: `${tabPaletteMenu()}${tabContextMenu()}`, frameCls: 'tabs-open' });
    case 'bulkrename':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right', selRight: ['app-ui-light.png', 'app-ui-dark.png', 'icons.sketch'] }), overlay: bulkRenameDialog() });
    case 'bulkcreate':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: bulkCreateDialog() });
    case 'conflict':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: conflictDialog() });
    case 'confirm':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'left', selLeft: ['notes.md'] }), overlay: confirmDialog() });
    case 'tasks':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: tasksPopover() });
    case 'trash':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: trashPopover() });
    case 'quicklook':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'left', selLeft: ['README.md'] }), overlay: quickLookOverlay() });
    case 'help':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: helpOverlay() });
    case 'whichkey':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: whichKeyOverlay() });
    case 'spotter':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: spotterOverlay() });
    case 'remote':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: remoteWin() });
    case 'quicklaunch':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right', selRight: ['figma'] }), overlay: contextMenu({ hl: 'quicklaunch', style: 'left:auto;right:18px;top:160px' }) });
    case 'scan':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), preview: previewRail('disk') });
    case 'chooser':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: chooserBanner() });
    case 'settings-appearance':
    case 'settings-ops':
    case 'settings-menu':
    case 'settings-keymap':
    case 'settings-about':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: settingsWin(id.replace('settings-', '')) });
    default:
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }) });
  }
}

function sceneMeta(id) {
  return SCENES.find((s) => s.id === id) || SCENES[0];
}
