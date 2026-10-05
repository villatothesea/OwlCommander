// Support page: browsable user guide rendered from docs/guide markdown.
(function () {
  'use strict';

  // Guide TOC — mirrors docs/guide/*/README.md.
  const TOC = [
    {
      group: 'Getting started',
      pages: [
        { id: 'getting-started', title: 'Getting started' },
      ],
    },
    {
      group: 'Panes & windows',
      pages: [
        { id: 'panes-tabs', title: 'Panes & tabs' },
        { id: 'tree-view', title: 'File tree view' },
      ],
    },
    {
      group: 'Working with files',
      pages: [
        { id: 'file-operations', title: 'File operations' },
        { id: 'search', title: 'Search' },
        { id: 'preview', title: 'Preview & details' },
      ],
    },
    {
      group: 'Locations',
      pages: [
        { id: 'remote', title: 'Remote / SFTP' },
        { id: 'archives', title: 'Archives' },
        { id: 'recycle-bin', title: 'Recycle Bin' },
      ],
    },
    {
      group: 'Reference',
      pages: [
        { id: 'settings', title: 'Settings' },
        { id: 'shortcuts', title: 'Keyboard shortcuts' },
      ],
    },
  ];

  const GUIDE_LANGS = ['en', 'zh-CN', 'zh-TW'];
  const GUIDE_BASE = 'guide/';

  const tocEl = document.getElementById('support-toc');
  const contentEl = document.getElementById('doc-content');
  const noteEl = document.getElementById('doc-lang-note');
  if (!tocEl || !contentEl) return;

  function siteLang() {
    try {
      return localStorage.getItem('owl-lang') || document.documentElement.lang || 'en';
    } catch (e) {
      return 'en';
    }
  }

  function guideLang() {
    const l = siteLang();
    return GUIDE_LANGS.includes(l) ? l : 'en';
  }

  function tr(s) {
    return window.owlI18n ? window.owlI18n.t(s) : s;
  }

  function buildToc(active) {
    tocEl.innerHTML = '';
    for (const g of TOC) {
      const h = document.createElement('div');
      h.className = 'toc-group';
      h.textContent = tr(g.group);
      tocEl.appendChild(h);
      for (const p of g.pages) {
        const a = document.createElement('a');
        a.href = 'support.html?page=' + p.id;
        a.textContent = tr(p.title);
        a.dataset.page = p.id;
        if (p.id === active) a.classList.add('is-on');
        tocEl.appendChild(a);
      }
    }
  }

  function rewriteLinks(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (/^https?:/.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener';
        return;
      }
      const m = href.match(/^([\w.-]+\.md)(#.*)?$/);
      if (m) {
        a.href = 'support.html?page=' + m[1].replace(/\.md$/, '') + (m[2] || '');
      }
    });
    root.querySelectorAll('img[src]').forEach((img) => {
      img.src = img.getAttribute('src').replace(/^\.\.\/images\//, GUIDE_BASE + 'images/');
    });
  }

  async function load(page) {
    buildToc(page);
    const lang = guideLang();
    if (noteEl) {
      const wants = siteLang();
      const show = wants !== lang && wants !== 'en';
      noteEl.hidden = !show;
      if (show) {
        noteEl.textContent = tr('This guide is not yet available in your language — showing English.');
      }
    }
    contentEl.innerHTML = '<p class="doc-loading">' + tr('Loading…') + '</p>';
    try {
      let md = null;
      const embedded = window.OWL_GUIDE && window.OWL_GUIDE[lang] && window.OWL_GUIDE[lang][page];
      if (embedded) {
        md = embedded;
      } else {
        const res = await fetch(GUIDE_BASE + lang + '/' + page + '.md');
        if (!res.ok) throw new Error(String(res.status));
        md = await res.text();
      }
      contentEl.innerHTML = window.renderMarkdown(md);
      rewriteLinks(contentEl);
      contentEl.querySelectorAll('a[href^="support.html"]').forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const u = new URL(a.href);
          const p = u.searchParams.get('page');
          if (p) {
            history.pushState(null, '', a.href);
            load(p);
          }
        });
      });
      window.scrollTo({ top: 0 });
    } catch (e) {
      contentEl.innerHTML = '<p class="doc-loading">' + tr('Could not load this guide page.') + '</p>';
    }
  }

  tocEl.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-page]');
    if (!a) return;
    e.preventDefault();
    history.pushState(null, '', a.href);
    load(a.dataset.page);
  });
  window.addEventListener('popstate', () => {
    load(new URL(location.href).searchParams.get('page') || 'getting-started');
  });
  document.addEventListener('owl:langchange', () => {
    load(new URL(location.href).searchParams.get('page') || 'getting-started');
  });

  load(new URL(location.href).searchParams.get('page') || 'getting-started');
})();
