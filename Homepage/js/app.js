// Interface gallery: renders the OwlCommander simulation and wires the stage.
import { SCENES, renderScene, sceneMeta } from './scenes.js';

const MODE_KEY = 'owl-app-mode';

/* --- static mounts (homepage hero etc.) --------------------------------- */
document.querySelectorAll('[data-scene]').forEach((el) => {
  const id = el.getAttribute('data-scene');
  const mode = el.getAttribute('data-app-mode')
    || document.documentElement.dataset.appDefault
    || (document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light');
  el.innerHTML = renderScene(id, mode === 'dark' ? 'dark' : 'light');
});

/* --- interactive stage (interface page) --------------------------------- */
const stage = document.querySelector('[data-stage]');
if (stage) {
  const listEl = stage.querySelector('[data-scene-list]');
  const mountEl = stage.querySelector('[data-stage-app]');
  const metaEl = stage.querySelector('[data-stage-meta]');
  const modeButtons = [...stage.querySelectorAll('[data-app-mode-btn]')];
  const params = new URLSearchParams(location.search);

  let mode = params.get('app') === 'dark' ? 'dark'
    : params.get('app') === 'light' ? 'light'
    : (localStorage.getItem(MODE_KEY) || (document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light'));
  let current = params.get('scene') || SCENES[0].id;
  if (!SCENES.some((s) => s.id === current)) current = SCENES[0].id;

  // Sidebar list, grouped by category
  let html = '';
  let lastCat = '';
  SCENES.forEach((s, i) => {
    if (s.cat !== lastCat) {
      html += `<div class="scene-cat">${s.cat}</div>`;
      lastCat = s.cat;
    }
    html += `<button class="scene-item" data-scene-id="${s.id}" role="tab" aria-selected="false">
        <span class="scene-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="scene-name">${s.title}<small>${s.sub}</small></span>
      </button>`;
  });
  listEl.innerHTML = html;
  const sceneButtons = [...listEl.querySelectorAll('[data-scene-id]')];

  function syncMode() {
    modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.appModeBtn === mode)));
    document.documentElement.dataset.appDefault = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch (e) {}
  }

  function updateUrl() {
    const url = new URL(location.href);
    url.searchParams.set('scene', current);
    url.searchParams.set('app', mode);
    history.replaceState(null, '', url);
  }

  function select(id, focus = false) {
    if (!SCENES.some((s) => s.id === id)) return;
    current = id;
    sceneButtons.forEach((b) => {
      const on = b.dataset.sceneId === id;
      b.setAttribute('aria-selected', String(on));
      b.classList.toggle('is-on', on);
      if (on && focus) { b.focus(); b.scrollIntoView({ block: 'nearest' }); }
    });
    const s = sceneMeta(id);
    metaEl.innerHTML = `
      <div class="meta-tag">${s.cat} · ${String(SCENES.indexOf(s) + 1).padStart(2, '0')} / ${SCENES.length}</div>
      <h3>${s.title}<span>${s.sub}</span></h3>
      <dl>
        <div><dt>Interface</dt><dd>${s.source}</dd></div>
        <div><dt>Notes</dt><dd>${s.note}</dd></div>
      </dl>`;
    mountEl.innerHTML = renderScene(id, mode);
    updateUrl();
  }

  modeButtons.forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.appModeBtn;
    syncMode();
    mountEl.innerHTML = renderScene(current, mode);
    updateUrl();
  }));

  sceneButtons.forEach((b) => b.addEventListener('click', () => select(b.dataset.sceneId)));

  stage.addEventListener('keydown', (e) => {
    const ix = SCENES.findIndex((s) => s.id === current);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); select(SCENES[(ix + 1) % SCENES.length].id, true); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); select(SCENES[(ix - 1 + SCENES.length) % SCENES.length].id, true); }
    if (e.key === 'Home') { e.preventDefault(); select(SCENES[0].id, true); }
    if (e.key === 'End') { e.preventDefault(); select(SCENES[SCENES.length - 1].id, true); }
  });

  document.addEventListener('owl:modechange', (e) => {
    // Stage follows the site mode only until the visitor picks one explicitly.
    if (!localStorage.getItem(MODE_KEY)) {
      mode = e.detail;
      syncMode();
      mountEl.innerHTML = renderScene(current, mode);
    }
  });

  syncMode();
  select(current);
}
