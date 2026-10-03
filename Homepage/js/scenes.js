// OwlCommander interface simulation.
// Every surface is rebuilt from the native render tree (gpui-component/examples/dock):
// chrome heights 40 / 38, path bar 30, file rows 24, Default Light/Dark tokens.

import { icon } from './icons.js';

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
    { n: '.gitignore', s: '512 B', time: '2026-09-18 17:39', k: '文件' },
    { n: 'AGENTS.md', s: '4 KB', time: '2026-09-26 23:10', k: 'md', gh: 1 },
    { n: 'Cargo.lock', s: '216 KB', time: '2026-09-18 17:12', k: 'lock' },
    { n: 'Cargo.toml', s: '2 KB', time: '2026-09-26 23:10', k: 'toml' },
    { n: 'CHANGELOG.md', s: '12 KB', time: '2026-09-30 19:33', k: 'md', gh: 1 },
    { n: 'LICENSE', s: '1 KB', time: '2026-09-18 17:39', k: '文件' },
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
    + `<span class="cell-kind">${esc(r.k || (r.d ? '文件夹' : '文件'))}</span></div>`;
}

function paneMarkup(pane, { active = false, search = false, rows = null, sel = [], cols = ['名称 ↑', '大小', '修改时间', '类型'], cls = '' } = {}) {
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
      ${search ? '<div class="list-empty-hint">3 处命中 · fd 名称索引 · 决策 0032</div>' : ''}
    </div>
  </section>`;
}

function dockMarkup(tab = 'places') {
  const places = `
    <div class="dock-group-label">位置</div>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#3f7fbf"></span>'}桌面</button>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#3f8f6b"></span>'}下载</button>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#e08a4a"></span>'}文档</button>
    <button class="dock-item is-active">${'<span class="dock-dot" style="--c:#8f6fc4"></span>'}Projects</button>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#c9a227"></span>'}图片</button>
    <div class="dock-group-label">分组</div>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#e0576f"></span>'}设计</button>
    <button class="dock-item is-child">${icon('folder-open', 13)} brand</button>
    <button class="dock-item is-child">${icon('folder-open', 13)} export</button>
    <button class="dock-item">${'<span class="dock-dot" style="--c:#3f7fbf"></span>'}归档</button>
    <button class="dock-item is-child">${icon('hard-drive', 13)} E:\ Archive</button>
    <button class="dock-add">${icon('folder-plus', 13)} 新建分组</button>`;
  const apps = `
    <div class="dock-group-label">应用</div>
    <button class="dock-item">${icon('terminal', 13)} Windows Terminal</button>
    <button class="dock-item">${icon('pencil', 13)} VS Code</button>
    <button class="dock-item">${icon('square-terminal', 13)} Yazi（终端回退）</button>
    <div class="dock-add">${icon('plus', 13)} 添加应用</div>`;
  return `<aside class="app-dock">
    <div class="app-dock-tabs">
      <button class="${tab === 'places' ? 'is-on' : ''}">位置</button>
      <button class="${tab === 'apps' ? 'is-on' : ''}">应用</button>
    </div>
    <div class="app-dock-body">${tab === 'places' ? places : apps}</div>
  </aside>`;
}

function tabsMarkup(tabs, active = 0, renameIndex = -1) {
  return `<div class="app-tabs">${tabs.map((t, i) => {
    const on = i === active;
    const ren = i === renameIndex;
    return `<div class="app-tab${on ? ' is-active' : ''}${t.pin ? ' is-pinned' : ''}" style="--tint:${t.tint || 'transparent'}">
      ${t.tint ? '<i class="tab-tint"></i>' : ''}
      ${t.pin ? icon('pin', 13) : ''}
      ${ren ? '<span class="tab-rename">页签<span class="caret"></span></span>' : `<span class="tab-label">${esc(t.title)}</span>`}
      ${on && !t.pin ? `<button class="tab-close" aria-label="关闭页签">${icon('x', 13)}</button>` : ''}
    </div>`;
  }).join('')}<button class="app-tab-add" aria-label="添加页签">${icon('plus', 16)}</button></div>`;
}

function toolbarMarkup() {
  const leftA = toolGroup([
    ['arrow-left', '后退 Alt+←'], ['arrow-right', '前进 Alt+→'], ['arrow-up', '上级'],
    ['rotate-cw', '刷新 Shift+R'], ['eye-off', '显示隐藏项 .'],
  ]);
  const leftB = toolGroup([
    ['undo', '撤销 Ctrl+Z'], ['redo', '重做 Ctrl+Y'], ['copy', '复制 y'],
    ['replace', '剪切 x'], ['inbox', '粘贴 p'], ['delete', '删除到回收站 d'],
    ['file-text', '重命名 r'], ['external-link', '打开 o'], ['check', '全选 a'],
    ['file-plus', '新建文件'], ['folder', '新建文件夹'],
  ]);
  const leftC = toolGroup([
    ['network', '符号链接'], ['replace', '硬链接'], ['folder', '回收站'],
    ['delete', '清空回收站 Ctrl+Shift+B'], ['file-text', '复制完整路径 Ctrl+Shift+C'],
    ['network', '相对符号链接 _'], ['file-plus', '批量新建 Shift+A'], ['inbox', '解压 zip Ctrl+Shift+E'],
    ['eye', '快速预览 Ctrl+Shift+P'], ['circle-alert', '快捷键帮助 F1'],
  ]);
  const right = toolGroup([
    ['layout-dashboard', '布局切换'], ['globe', '远程 / SFTP'], ['chart-pie', '扫描'],
    ['replace', '批量重命名'], ['square-terminal', '命令面板'], ['book-open', '快捷键一览'],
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
    ? `<span class="status-stat">已选 ${selected} · 大小合计 <b>${selSize}</b> · 文件夹大小 <b>${folderSize}</b></span>`
    : `<span class="status-stat">文件夹大小 <b>${folderSize}</b></span>`;
  return `<footer class="app-status">
    <button class="status-btn" title="切换左侧栏">${icon('panel-left', 15)}</button>
    <div class="status-drives">${drives}</div>
    <span class="status-flex"></span>
    ${mode ? `<span class="status-mode">${esc(mode)}</span>` : ''}
    ${stat}
    <button class="status-btn" title="后台任务">${icon('timer', 14)}<b class="task-count">2</b></button>
    <button class="status-btn" title="切换右侧预览">${icon('panel-right', 15)}</button>
  </footer>`;
}

function titleMarkup(tabs, active) {
  return `<header class="app-title">
    ${tabsMarkup(tabs, active)}
    <span class="app-title-drag"></span>
    <div class="app-title-actions">
      <button class="title-btn" title="OwlCommander">${icon('settings-2', 17)}</button>
      <button class="title-btn" title="主题">${icon('sun', 17)}</button>
      <button class="title-btn" title="设置">${icon('settings-2', 17)}</button>
    </div>
    <div class="app-win-ctl"><button>−</button><button>▢</button><button class="is-close">×</button></div>
  </header>`;
}

/* ------------------------------------------------------------------ overlays */

function settingsWin(tab = 'appearance') {
  const tabs = [
    ['appearance', '外观'], ['ops', '操作'], ['menu', '菜单'], ['keymap', '快捷键'], ['about', '关于'],
  ];
  const nav = tabs.map(([id, label]) => `<button class="set-nav-btn${id === tab ? ' is-on' : ''}">${label}</button>`).join('');
  let body = '';
  if (tab === 'appearance') {
    body = `
      <div class="set-row-head"><h4>字体与字号</h4><button class="link-btn">恢复默认字体</button></div>
      <p class="set-note">西文与等宽互斥；文件名拉取部分跟随中文（可勾选跟随中文）；界面字号始终生效。</p>
      <div class="set-field"><label>界面字号</label><div class="stepper"><button>−</button><span>14 px</span><button>+</button><em>最小 14 px（当前默认），最大 22 px</em></div></div>
      <div class="set-field"><label>中文字体</label><span class="switch is-on"></span><div class="select">微软雅黑 <i>▾</i></div></div>
      <div class="set-field"><label>西文字体</label><span class="switch is-on"></span><div class="select">Consolas <i>▾</i></div><span class="check"><i></i>跟随中文</span></div>
      <div class="set-field"><label>自定义等宽</label><span class="switch"></span><div class="select is-disabled">Geist Mono <i>▾</i></div></div>
      <h4 class="set-sub">主题列表</h4>
      <p class="set-note">点击主题名称以应用；右侧「编辑」进入颜色编辑。</p>
      <div class="theme-list">
        ${['Kami', 'Kami Light', 'Default Dark', 'Default Light'].map((t) => `<div class="theme-item${t === 'Default Light' ? ' is-on' : ''}"><span>${t}</span><button class="link-btn">编辑</button></div>`).join('')}
      </div>
      <div class="set-inline"><span class="link-btn">主题名称</span><span class="link-btn">添加主题</span></div>
      <p class="set-note">工作区页签样式默认 <code>Segmented</code>（可在 app-settings.json 的 workspace_tab_style 调整）。</p>`;
  } else if (tab === 'ops') {
    body = `
      <h4>操作设置</h4>
      <div class="set-field"><label>窗格单击</label><div class="seg"><button class="is-on">选中</button><button>打开</button></div></div>
      <p class="set-note">双击始终打开/进入。单击「打开」时：目录导航，文件打开。</p>
      <div class="set-field"><label>不同 pane 间拖动</label><div class="seg"><button class="is-on">复制</button><button>移动</button></div></div>
      <p class="set-note">拖到文件夹始终移动（剪切）。此选项仅作用于拖到另一窗格空白处。</p>
      <div class="set-field"><label>启动权限</label><div class="seg"><button>管理员运行</button><button class="is-on">普通用户</button></div></div>
      <p class="set-note">普通权限。开启管理员可访问受保护目录，需 UAC 并承担更高风险。</p>
      <h4 class="set-sub">高级 · yazi.toml</h4>
      <div class="chip-row">
        <span class="chip">隐藏 . 项</span><span class="chip">目录不置顶</span><span class="chip">反序</span>
        <span class="chip">排序：alphabetical</span><span class="chip">linemode: none</span>
        <button class="link-btn">重新加载配置</button>
      </div>
      <h4 class="set-sub">依赖检测 · 预览/远程/搜索</h4>
      <div class="dep-list">
        ${[['fd（名称搜索）', '可用', 'ok'], ['rg（内容搜索）', '可用', 'ok'],
           ['pdftoppm / mutool（PDF 预览）', '安装 poppler-utils 或 mupdf-tools 后 PDF 才能渲染', 'warn'],
           ['ffmpeg（视频抽帧）', '未安装时视频预览回退系统缩略图', 'warn'],
           ['OpenSSH ssh/sftp（远程）', '可用', 'ok']]
          .map(([n, v, s]) => `<div class="dep"><i class="dep-${s}"></i><span>${n}</span><em>${v}</em></div>`).join('')}
      </div>`;
  } else if (tab === 'menu') {
    const items = [
      ['打开', 'open', '打开', '文件/文件夹', '用默认关联打开选中项', 1, 1, 1],
      ['修改', 'pencil', '重命名', '文件/文件夹', '就地重命名', 1, 1, 1],
      ['剪贴板', 'copy', '复制', '文件/文件夹', '复制到剪贴板', 1, 1, 1],
      ['剪贴板', 'replace', '剪切', '文件/文件夹', '剪切到剪贴板', 1, 1, 1],
      ['剪贴板', 'inbox', '粘贴', '空白', '粘贴剪贴板中的文件', 1, 1, 1],
      ['修改', 'delete', '删除', '文件/文件夹', '删除到回收站', 1, 1, 1],
      ['打开', 'external-link', '打开方式', '文件/文件夹', '选择其它应用打开', 1, 1, 1],
      ['分割', '', '———————', '－', '菜单分割线', 1, 2, 0],
      ['逃生舱', 'terminal', '打开系统菜单…', '空白', '弹出完整 Windows 右键菜单', 1, 1, 1],
      ['新建', 'folder-plus', '新建文件夹', '空白', '在当前目录新建文件夹', 1, 1, 1],
      ['视图', 'rotate-cw', '刷新', '空白', '重新扫描当前目录', 1, 1, 1],
      ['属性', 'circle-alert', '属性', '通用', '打开系统属性对话框', 1, 1, 1],
    ];
    body = `
      <div class="set-row-head"><h4>使用系统默认菜单</h4><span class="switch"></span></div>
      <div class="menu-table">
        <div class="mt-head"><span>分类</span><span>名称</span><span>适用</span><span>说明</span><span>操作</span></div>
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
      ['h', '上级', 'leave'], ['l', '进入/打开', 'enter'], ['j', '下一项', 'arrow next'],
      ['k', '上一项', 'arrow prev'], ['y', '复制', 'yank'], ['x', '剪切', 'yank --cut'],
      ['p', '粘贴', 'paste'], ['d', '删除', 'remove'], ['r', '重命名', 'rename'],
      ['o', '打开', 'open'], ['u / Alt+Left / Backspace', '后退', 'back'], ['i / Alt+Right', '前进', 'forward'],
    ];
    body = `
      <p class="set-note">只读列表（yazi_keymap 默认 + 常用 Ctrl/F），暂不支持修改。</p>
      <div class="keymap-list">
        ${rows.map(([k, v, raw]) => `<div class="km-row"><kbd>${k}</kbd><span class="km-arrow">→</span><b>${v}</b><em>${raw}</em></div>`).join('')}
      </div>`;
  } else {
    body = `
      <div class="about-head">
        <span class="about-mark">${icon('settings-2', 26)}</span>
        <div><h4>OwlCommander</h4><p>版本 0.1.0</p></div>
      </div>
      <p class="set-note">开源组件（许可全文见 THIRD_PARTY_NOTICES.md）。图标为 GitHub 组织/用户头像。</p>
      <div class="dep-table">
        <div class="dt-head"><span>名称</span><span>协议</span><span>仓库</span></div>
        ${[['Yazi', 'MIT', 'sxyazi/yazi'], ['GPUI Kit', 'Apache-2.0', 'longbridge/gpui-kit'],
           ['GPUI (Zed)', 'Apache-2.0', 'zed-industries/zed'], ['Geist Mono', 'OFL-1.1', 'vercel/geist-font'],
           ['fd', 'MIT / Apache-2.0', 'sharkdp/fd'], ['ripgrep', 'MIT / Unlicense', 'BurntSushi/ripgrep']]
          .map(([n, l, r]) => `<div class="dt-row"><span>${n}</span><span>${l}</span><span class="mono">${r}</span></div>`).join('')}
      </div>
      <p class="set-note">未登记安装信息（便携运行时可自动写入 install.json）。</p>
      <div class="chip-row">
        <button class="app-btn">移动安装目录</button>
        <button class="app-btn">卸载…</button>
        <button class="app-btn is-primary">检查更新</button>
        <span class="set-note">当前已是最新版本（v0.1.0）。</span>
      </div>`;
  }
  return `<div class="float-win settings-win" role="dialog" aria-label="设置">
    <div class="float-title"><span>设置</span><button class="float-close">${icon('x', 15)}</button></div>
    <div class="settings-body">
      <nav class="settings-nav">${nav}</nav>
      <div class="settings-content">${body}</div>
    </div>
  </div>`;
}

function remoteWin() {
  return `<div class="float-win remote-win" role="dialog" aria-label="远程 / SFTP">
    <div class="float-title"><span>远程 / SFTP</span><span class="float-sub">填写主机后点「连接」。支持密钥（-i）或密码。</span><button class="float-close">${icon('x', 15)}</button></div>
    <div class="remote-body">
      <div class="remote-form">
        <label>主机</label><input value="127.0.0.1" /><label>端口</label><input value="22" class="w-sm" />
        <label>用户</label><input value="owl" /><label>密钥</label><input value="~/.ssh/id_rsa" class="w-lg" />
        <label>密码</label><input type="password" value="••••••••" /><label>路径</label><input value="." />
      </div>
      <div class="remote-actions">
        <button class="app-btn">连接</button><button class="app-btn">断开</button><button class="app-btn">上级</button>
        <button class="app-btn">进入</button><button class="app-btn">下载</button><button class="app-btn">上传</button>
        <button class="app-btn">新建目录</button><button class="app-btn">删除</button><button class="app-btn">重命名</button>
        <button class="app-btn">存书签</button><button class="app-btn">测试连接</button>
        <button class="app-btn">窗格打开</button>
      </div>
      <div class="remote-batch"><label>批处理</label><input value="sftp 批处理: mkdir x; -rm y" /><button class="link-btn">执行</button></div>
      <div class="remote-body-split">
        <div class="remote-bookmarks"><div class="rs-label">书签</div></div>
        <div class="remote-list">
          <div class="app-crumb"><span class="crumb-seg is-last">cwd /</span></div>
          <div class="app-cols"><span class="col col-name">名称</span><span class="col col-size">大小</span><span class="col col-time">修改时间</span></div>
          <div class="app-list"><div class="list-blank"></div></div>
        </div>
      </div>
      <div class="remote-footer">填写主机后点「连接」。支持密钥（-i）或密码。</div>
    </div>
  </div>`;
}

function helpOverlay() {
  const rows = [
    ['j / k · ↑/↓', '上下移动'], ['Shift+↑/↓', '可视范围扩展'], ['h / l', '上级 / 进入'],
    ['Space', '切换选中'], ['v', '可视模式'], ['y / x / p', '复制 / 剪切 / 粘贴'],
    ['d / Delete', '删除到应用回收站'], ['Shift+Delete', '永久删除'], ['/ · Ctrl+G', '过滤'],
    ['? · n/N · F3', '查找 / 下一个 / 上一个'], ['1-9', '切换页签'], ['{ } · Ctrl+Shift+PgUp/Dn', '交换页签'],
    ['Ctrl+Shift+C', '复制完整路径'], ['_', '相对符号链接'], ['Shift+A', '批量新建'],
    ['Ctrl+Shift+E', '解压 zip'], ['Ctrl+Shift+B', '清空回收站'], ['F1 · Ctrl+/', '本帮助'],
    ['Ctrl+Shift+P', '快速预览 Quick Look'], ['z', 'zoxide 常用目录'], [';', 'which-key'],
    ['Ctrl+Shift+T', '任务面板'],
  ];
  return `<div class="ov-backdrop is-blur">
    <div class="panel help-panel">
      <div class="panel-title">快捷键帮助 · Esc / F1 关闭</div>
      <div class="help-grid">${rows.map(([k, v]) => `<div class="help-row"><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>
      <button class="app-btn">关闭</button>
    </div>
  </div>`;
}

function quickLookOverlay() {
  const text = [
    '# OwlCommander',
    '',
    '> GPUI 原生的 Windows 文件管理器，理念源自 yazi。',
    '',
    '所有写入都走 Intent → OperationPlan → OperationDispatcher →',
    'executor。删除优先进入回收站，非本地 provider 由 VFS 执行器处理。',
    '',
    '## 结构',
    '- crates/ui        GPUI 视图与组件装配',
    '- crates/application commands / reducers / session',
    '- crates/bridge    唯一边界：RequestId + revision + cancellation',
  ].join('\n');
  return `<div class="ov-backdrop is-dark">
    <div class="panel quicklook-panel">
      <div class="panel-title">快速预览 · Esc / 点击外部关闭</div>
      <div class="ql-path">D:\\Projects\\OwlCommander\\README.md</div>
      <pre class="ql-body">${esc(text)}</pre>
    </div>
  </div>`;
}

function whichKeyOverlay() {
  const chips = ['h 上级', 'l 进入', 'j 下一项', 'k 上一项', 'y 复制', 'x 剪切', 'p 粘贴', 'd 删除', 'r 重命名', 'o 打开', 'g 跳转', 's 排序', 'f 搜索', 'v 可视', 'q 关闭页签'];
  return `<div class="whichkey-wrap">
    <div class="panel whichkey-panel">
      <div class="panel-title">which-key · 再按键执行（Esc / ; 取消）</div>
      <div class="wk-chips">${chips.map((c) => `<span class="wk-chip"><b>${c.split(' ')[0]}</b>${c.split(' ')[1]}</span>`).join('')}</div>
    </div>
  </div>`;
}

function spotterOverlay() {
  const rows = [
    ['[目录] crates', 1], ['[目录] docs', 1], ['[目录] scripts', 1], ['[目录] vendor', 1],
    ['[文件] AGENTS.md', 0], ['[文件] Cargo.toml', 0], ['[文件] README.md', 0],
  ];
  return `<div class="ov-backdrop is-soft">
    <div class="panel spotter-panel">
      <div class="panel-title">快速跳转（Ctrl+Shift+O）</div>
      <div class="spotter-input">${icon('search', 15)}<span>owl</span><i class="caret"></i></div>
      <div class="spotter-list">
        ${rows.map(([label, sel], i) => `<div class="spotter-row${i === 1 ? ' is-sel' : ''}">${esc(label)}</div>`).join('')}
      </div>
      <button class="app-btn">关闭 Esc</button>
    </div>
  </div>`;
}

function trashPopover() {
  return `<div class="popover trash-popover">
    <div class="popover-head"><b>应用回收站 (${TRASH_ROWS.length})</b>
      <span class="popover-actions"><button class="app-btn is-ghost">系统回收站</button><button class="app-btn is-ghost">清空</button><button class="app-btn is-ghost">关闭</button></span></div>
    <div class="trash-sub">系统回收站 (2)</div>
    ${TRASH_ROWS.map((t) => `<div class="trash-row"><div class="trash-meta"><b>${esc(t.n)}</b><em>${esc(t.from)} · ${t.when}</em></div><button class="app-btn is-ghost">还原</button><button class="app-btn is-ghost is-danger">彻底删除</button></div>`).join('')}
  </div>`;
}

function tasksPopover() {
  const tasks = [
    ['复制', 'Installer → owl-design', 0.72, '1.2 GB / 1.7 GB', 'copy'],
    ['文件夹大小', 'D:\\Projects\\OwlCommander\\vendor', 0.45, '计算中…', 'size'],
    ['解压', 'theme-assets.zip', 1, '已完成 · 128 项', 'ok'],
  ];
  return `<div class="popover tasks-popover">
    <div class="popover-head"><b>任务 (3)</b>
      <span class="popover-actions"><button class="app-btn is-ghost">全部取消</button><button class="app-btn is-ghost">清除历史</button><button class="app-btn is-ghost">关闭</button></span></div>
    ${tasks.map(([kind, name, p, meta, st]) => `<div class="task-row">
      <div class="task-top"><span class="task-kind">${kind}</span><b>${esc(name)}</b><em>${esc(meta)}</em></div>
      <div class="task-bar"><i class="${st === 'ok' ? 'is-done' : ''}" style="width:${p * 100}%"></i></div>
    </div>`).join('')}
  </div>`;
}

function layoutMenu() {
  return `<div class="menu layout-menu">
    <div class="menu-item">${icon('panel-left', 15)}左侧添加窗格</div>
    <div class="menu-item">${icon('panel-right', 15)}右侧添加窗格</div>
    <div class="menu-item">${icon('arrow-up', 15)}上方添加窗格</div>
    <div class="menu-item">${icon('arrow-down', 15)}下方添加窗格</div>
    <div class="menu-sep"></div>
    <div class="menu-item">${icon('columns-3', 15)}关闭窗格</div>
    <div class="menu-item">${icon('layout-dashboard', 15)}均分窗格</div>
    <div class="menu-sep"></div>
    <div class="menu-item">${icon('panel-left', 15)}切换左侧栏</div>
    <div class="menu-item">${icon('panel-right', 15)}切换右侧预览</div>
  </div>`;
}

function contextMenu() {
  const item = (ic, label, hint = '') => `<div class="menu-item">${icon(ic, 15)}<span>${label}</span>${hint ? `<em>${hint}</em>` : ''}</div>`;
  return `<div class="menu ctx-menu">
    ${item('external-link', '打开')}
    ${item('pencil', '重命名', 'F2')}
    ${item('copy', '复制', 'y')}
    ${item('replace', '剪切', 'x')}
    ${item('inbox', '粘贴', 'p')}
    ${item('delete', '删除到回收站', 'd')}
    ${item('external-link', '打开方式')}
    <div class="menu-sep"></div>
    ${item('square-terminal', '打开系统菜单…')}
    ${item('folder-plus', '新建文件夹')}
    ${item('rotate-cw', '刷新')}
    ${item('circle-alert', '属性')}
  </div>`;
}

function tabContextMenu() {
  return `<div class="menu tab-menu">
    <div class="menu-item">${icon('pencil', 15)}重命名</div>
    <div class="menu-item">${icon('x', 15)}关闭</div>
    <div class="menu-item">${icon('pin', 15)}固定</div>
    <div class="menu-item is-sub">${icon('layout-dashboard', 15)}调色 <em>›</em></div>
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
    <div class="menu-item is-danger">清除颜色</div>
  </div>`;
}

function confirmDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">永久删除</div>
      <p>将永久删除 3 个项目，无法从回收站还原：</p>
      <ul class="dialog-list">${['old-palette.json', 'app-ui-draft.png', 'notes.md'].map((n) => `<li>${n}</li>`).join('')}</ul>
      <div class="dialog-actions"><button class="app-btn is-danger">永久删除</button><button class="app-btn">取消</button></div>
    </div>
  </div>`;
}

function conflictDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">粘贴冲突：app-ui-light.png</div>
      <p class="muted">默认：重命名</p>
      <div class="dialog-actions"><button class="app-btn">跳过</button><button class="app-btn">覆盖</button><button class="app-btn is-primary">重命名（默认）</button><button class="app-btn">取消</button></div>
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
      <div class="dialog-title">批量重命名</div>
      <p class="muted mono">模式：{stem}_{i}.{ext}　（{name} {stem} {ext} {index}/{i} {index:03}）</p>
      <div class="chip-row">${['{stem}_{i}.{ext}', '{stem}_{index:03}.{ext}', '{i}_{name}', '{stem}-copy.{ext}'].map((p, i) => `<button class="chip${i === 0 ? ' is-on' : ''}">${p}</button>`).join('')}</div>
      <div class="preview-table">
        <div class="pt-head"><span>原名</span><span>新名</span></div>
        ${preview.map(([a, b]) => `<div class="pt-row"><span>${a}</span><span>${b}</span></div>`).join('')}
      </div>
      <div class="dialog-actions"><button class="app-btn is-primary">应用</button><button class="app-btn">取消</button></div>
    </div>
  </div>`;
}

function bulkCreateDialog() {
  return `<div class="ov-backdrop">
    <div class="dialog">
      <div class="dialog-title">批量新建文件夹</div>
      <p class="muted">输入数量（如 5）或每行一个名称，Enter 创建 · Esc 取消</p>
      <div class="bulk-input mono">mockup-01
mockup-02
mockup-03<span class="caret"></span></div>
      <div class="dialog-actions"><button class="app-btn">模式:文件</button><button class="app-btn is-primary">模式:文件夹</button><button class="app-btn is-primary">创建</button><button class="app-btn">取消</button></div>
    </div>
  </div>`;
}

function scanWindow() {
  return `<div class="float-win scan-win" role="dialog" aria-label="磁盘扫描">
    <div class="float-title"><span>磁盘扫描 · D:\\Projects</span><button class="float-close">${icon('x', 15)}</button></div>
    <div class="scan-body">
      <div class="scan-tree">
        <div class="scan-row is-l1"><span class="scan-bar" style="--w:100%"></span><b>D:\\Projects</b><em>501.6 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:62%"></span>owl-design<em>310.2 GB</em></div>
        <div class="scan-row is-l3"><span class="scan-bar" style="--w:44%"></span>export<em>136.7 GB</em></div>
        <div class="scan-row is-l3"><span class="scan-bar" style="--w:18%"></span>screenshots<em>55.4 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:34%"></span>OwlCommander<em>171.4 GB</em></div>
        <div class="scan-row is-l3"><span class="scan-bar" style="--w:22%"></span>vendor<em>64.9 GB</em></div>
        <div class="scan-row is-l3"><span class="scan-bar" style="--w:9%"></span>target<em>28.1 GB</em></div>
        <div class="scan-row is-l2"><span class="scan-bar" style="--w:4%"></span>Archive<em>20.0 GB</em></div>
      </div>
      <div class="scan-side">
        <div class="scan-donut"><i style="--p:68%"></i><b>68%</b><em>已用</em></div>
        <div class="scan-legend">
          <span><i style="background:#3f7fbf"></i>owl-design 310.2 GB</span>
          <span><i style="background:#3f8f6b"></i>OwlCommander 171.4 GB</span>
          <span><i style="background:#e08a4a"></i>Archive 20.0 GB</span>
        </div>
      </div>
    </div>
  </div>`;
}

function chooserBanner() {
  return `<div class="chooser-banner"><span>「选择器模式」— 选中文件后按 Enter 确认写入，Esc 取消</span><button class="app-btn is-primary">确认选择</button></div>`;
}

/* ------------------------------------------------------------------ preview rail */

function previewRail(kind = 'text') {
  let body;
  if (kind === 'image') {
    body = `<div class="prev-image"><div class="prev-img-frame">${icon('file-text', 40)}<span>app-ui-light.png</span></div><dl class="prev-meta"><div><dt>尺寸</dt><dd>2560 × 1600</dd></div><div><dt>大小</dt><dd>1.6 MB</dd></div><div><dt>类型</dt><dd>PNG 图像</dd></div></dl></div>`;
  } else if (kind === 'pdf') {
    body = `<div class="prev-pdf"><div class="pdf-page"><b>ZEBRA LEGACY</b><span>About The Soundsets</span><em>第 1 / 24 页</em></div><dl class="prev-meta"><div><dt>页数</dt><dd>24</dd></div><div><dt>大小</dt><dd>1.6 MB</dd></div><div><dt>说明</dt><dd>pdftoppm 首帧摘要</dd></div></dl></div>`;
  } else {
    body = `<pre class="prev-text"># OwlCommander

> GPUI 原生的 Windows 文件管理器，
> 理念源自 yazi。

- 双窗格 · 位置/应用侧栏
- SFTP · ZIP 归档 · 搜索窗格
- 删除走回收站</pre>`;
  }
  return `<aside class="app-preview"><div class="preview-head">预览</div><div class="preview-body">${body}</div></aside>`;
}

/* ------------------------------------------------------------------ scene registry */

export const SCENES = [
  { id: 'browse', cat: '浏览', zh: '双窗格浏览', en: 'Dual-pane browsing', source: '主窗 · 标题栏/工具栏/位置侧栏/双窗格/状态栏', note: '默认工作区：40px 标题页签轨、38px 单行工具栏、30px 面包屑、24px 文件行。' },
  { id: 'dark', cat: '浏览', zh: '深色主题', en: 'Default Dark', source: '主窗 · Default Dark 令牌', note: '同一布局切换到 Default Dark：轨道、列表、状态栏同步换色。' },
  { id: 'select', cat: '浏览', zh: '多选与统计', en: 'Selection & totals', source: '状态栏 · 已选/大小合计/文件夹大小', note: 'Space 切换、Shift 范围、v 可视模式；状态栏实时汇总选中体积与目录体积。' },
  { id: 'preview', cat: '浏览', zh: '右侧预览栏', en: 'Preview rail', source: '右坞 PreviewPanel · 文本/图片/PDF', note: '预览只在右坞呈现；归档项先解压到临时缓存，远程位置不假装本地文件。' },
  { id: 'archive', cat: '浏览', zh: 'ZIP 归档浏览', en: 'Archive provider', source: '归档 provider · 只读虚拟目录', note: 'zip 作为只读虚拟目录，面包屑前缀保留压缩包自身路径，可一键跳回所在目录。' },
  { id: 'search', cat: '浏览', zh: '搜索窗格', en: 'Search pane', source: 'search:// provider · 决策 0032', note: 'Ctrl+F 生成最右侧搜索窗格，面包屑位置是实时查询输入，结果流式回填。' },

  { id: 'context', cat: '操作', zh: '文件右键菜单', en: 'Context menu', source: '自定义菜单 · app-settings 菜单方案', note: '菜单项、顺序与开关由「设置 · 菜单」方案驱动；「逃生舱」弹出完整 Windows 菜单。' },
  { id: 'layout', cat: '操作', zh: '布局菜单', en: 'Layout menu', source: 'LayoutDashboard 下拉 · PaneGrid', note: '四个方向添加窗格、关闭/均分，以及左右坞开关。' },
  { id: 'tabs', cat: '操作', zh: '页签与调色', en: 'Tabs & tint', source: 'Segmented 页签 · 固定/重命名/调色', note: '页签可拖动排序、固定、双击重命名；右键「调色」进入色板，左侧显示 3px 色条。' },
  { id: 'bulkrename', cat: '操作', zh: '批量重命名', en: 'Bulk rename', source: 'bulk_rename_open · 模式预览', note: '{name} {stem} {ext} {index}/{i} {index:03} 模板，应用前逐行预览新旧名。' },
  { id: 'bulkcreate', cat: '操作', zh: '批量新建', en: 'Bulk create', source: 'bulk_create_open', note: '输入数量或逐行名称，可在文件/文件夹两种模式间切换。' },
  { id: 'conflict', cat: '操作', zh: '粘贴冲突', en: 'Paste conflict', source: 'conflict_prompt · 默认重命名', note: '冲突文件逐项列出，可选跳过 / 覆盖 / 重命名，默认重命名最安全。' },
  { id: 'confirm', cat: '操作', zh: '危险操作确认', en: 'Destructive confirm', source: 'confirm_prompt', note: '永久删除等不可恢复操作必须显式确认，并列出受影响项。' },
  { id: 'tasks', cat: '操作', zh: '后台任务', en: 'Task center', source: 'bg_tasks · 右下角 popover', note: '复制/移动、目录体积、解压等后台任务统一进任务面板，可取消与清理历史。' },
  { id: 'trash', cat: '操作', zh: '回收站', en: 'Recycle bin', source: '应用回收站 + 系统回收站', note: '应用回收站可还原；系统回收站走 Shell.Application 读取，两项都不伪造删除语义。' },

  { id: 'quicklook', cat: '工具', zh: '快速预览', en: 'Quick Look', source: 'Ctrl+Shift+P · 文本/图片/PDF/视频/字体', note: '不离开列表就能看到摘要；远程与归档项会明确说明来源而非假装有本地文件。' },
  { id: 'help', cat: '工具', zh: '快捷键帮助', en: 'Keyboard help', source: 'F1 / Ctrl+/ 覆盖层', note: '只读列出 yazi 单键与常用 Ctrl 组合，是键盘工作流的入口。' },
  { id: 'whichkey', cat: '工具', zh: 'which-key 面板', en: 'which-key', source: '; 前缀键 · 1.5s 超时', note: '按下 ; 后浮出可执行单键，再按一次执行，Esc/; 取消。' },
  { id: 'spotter', cat: '工具', zh: '快速跳转', en: 'Spotter', source: 'Ctrl+Shift+O 模糊跳转', note: '输入片段模糊匹配目录与文件，回车直达，避免层层进入。' },
  { id: 'remote', cat: '工具', zh: '远程 / SFTP', en: 'Remote / SFTP', source: 'remote_float · ssh/sftp', note: '远程窗格由 VFS 执行器负责，绝不走 IFileOperation；断线、上传下载与批处理都在此。' },
  { id: 'scan', cat: '工具', zh: '磁盘扫描', en: 'Disk scan', source: 'win_disk_scan 独立窗口', note: '按目录聚合体积，树形条形图 + 占比环，用于定位空间占用。' },
  { id: 'chooser', cat: '工具', zh: '选择器模式', en: 'Chooser mode', source: 'chooser.enabled 横幅', note: '被外部程序调起选择文件时，顶部出现选择器横幅，Enter 确认写入，Esc 取消。' },

  { id: 'settings-appearance', cat: '设置', zh: '设置 · 外观', en: 'Settings · Appearance', source: 'settings_float · 字体与主题', note: '字体、界面字号与主题列表；恢复默认字体一键回到初始排版。' },
  { id: 'settings-ops', cat: '设置', zh: '设置 · 操作', en: 'Settings · Operations', source: 'settings_float · 单击/拖拽/权限/依赖', note: '单击语义、跨窗格拖拽策略、启动权限、yazi.toml 开关与依赖检测。' },
  { id: 'settings-menu', cat: '设置', zh: '设置 · 菜单', en: 'Settings · Menu', source: 'settings_float · 菜单方案', note: '右键菜单的可配置项：分类、适用对象、说明、排序与开关。' },
  { id: 'settings-keymap', cat: '设置', zh: '设置 · 快捷键', en: 'Settings · Keymap', source: 'settings_float · 只读键位', note: '只读展示当前键位与原始 yazi 命令，便于对照。' },
  { id: 'settings-about', cat: '设置', zh: '设置 · 关于', en: 'Settings · About', source: 'settings_float · 版本/组件/更新', note: '版本、开源组件与协议、安装信息与检查更新。' },
];

/* ------------------------------------------------------------------ composer */

const TABS_LIGHT = [
  { title: '设计', tint: '#3f7fbf' },
  { title: '归档', pin: true, tint: '#c9a227' },
  { title: 'OwlCommander', tint: '#e0576f' },
];

function baseWorkspace({ mode = 'light', tabs = TABS_LIGHT, active = 2, dock = 'places', panes, status, preview = null, overlay = '', frameCls = '', dockHidden = false } = {}) {
  return `<div class="app" data-app-mode="${mode}">
  <div class="app-frame ${frameCls}">
    ${titleMarkup(tabs, active)}
    ${toolbarMarkup()}
    <div class="app-body">
      ${dockHidden ? '' : dockMarkup(dock)}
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

/* ------------------------------------------------------------------ render */

export function renderScene(id, mode = 'light') {
  switch (id) {
    case 'browse':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right', selRight: ['figma'] }), status: statusMarkup({ selected: 1, selSize: '4 KB' }) });
    case 'dark':
      return baseWorkspace({ mode: 'dark', panes: twoPanes({ active: 'right', selRight: ['figma'] }), status: statusMarkup({ selected: 1, selSize: '4 KB' }) });
    case 'select':
      return baseWorkspace({
        mode,
        panes: twoPanes({ active: 'left', selLeft: ['app', 'crates', 'docs'] }),
        status: statusMarkup({ selected: 3, selSize: '28 KB', folderSize: '659.6 MB', mode: '「可视」' }),
      });
    case 'preview':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'left', selLeft: ['README.md'] }), preview: previewRail('text'), status: statusMarkup({ selected: 1, selSize: '2 KB' }) });
    case 'archive':
      return baseWorkspace({
        mode,
        panes: paneMarkup({ crumbs: ['D:', 'Projects', 'owl-design', 'theme-assets.zip', 'icons'], label: '' }, {
          active: true,
          cols: ['名称 ↑', '压缩后', '原始', '类型'],
          rows: [
            { up: true },
            { n: 'svg', d: 1, time: '', k: '文件夹' },
            { n: 'png', d: 1, time: '', k: '文件夹' },
            { n: 'arrow-left.svg', s: '612 B', time: '2026-09-20 10:02', k: 'svg' },
            { n: 'folder.svg', s: '704 B', time: '2026-09-20 10:02', k: 'svg' },
            { n: 'settings-2.svg', s: '1.1 KB', time: '2026-09-20 10:02', k: 'svg' },
          ],
        }) + paneMarkup(RIGHT_PANE, { sel: ['icons.sketch'] }),
        status: statusMarkup({ selected: 1, selSize: '8.4 MB', mode: '归档（只读）' }),
      });
    case 'search':
      return baseWorkspace({
        mode,
        panes: twoPanes({ active: 'left', selLeft: ['docs'] }) + paneMarkup({ crumbs: [] }, { search: true, rows: SEARCH_ROWS, cols: ['名称', '大小', '修改时间', '类型'], cls: 'pane-search' }),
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
    case 'scan':
      return baseWorkspace({ mode, panes: twoPanes({ active: 'right' }), overlay: scanWindow() });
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

export function sceneMeta(id) {
  return SCENES.find((s) => s.id === id) || SCENES[0];
}
