// Site i18n: dictionary-based translation of the static pages.
// Dictionaries live in i18n/{lang}.json as { "English source": "translation" }.
// Translation values may contain inline markup (<em>, <b>, <code>, <br>).
// Missing keys fall back to the English source.
(function () {
  'use strict';

  const LANGS = [
    ['en', 'English'],
    ['zh-CN', '简体中文'],
    ['zh-TW', '繁體中文'],
    ['ja', '日本語'],
    ['ko', '한국어'],
    ['fr', 'Français'],
    ['de', 'Deutsch'],
  ];
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'KBD', 'SVG', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'OPTION']);
  const INLINE_TAGS = new Set(['A', 'B', 'I', 'EM', 'STRONG', 'CODE', 'SPAN', 'BR', 'KBD', 'SMALL', 'SUB', 'SUP', 'ABBR', 'MARK', 'U', 'S', 'IMG', 'WBR']);
  const ORIG_ATTR = 'data-i18n-orig';
  const dicts = {};          // lang -> {key: value} (en = identity)
  let nodeOrig = new Map();  // Text node -> original text, for re-translation

  function norm(s) {
    return s.replace(/\s+/g, ' ').trim();
  }

  // textContent joins around <br> without a space ("do,implemented");
  // dictionary keys assume a space at the line break.
  function keyText(el) {
    let out = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === Node.TEXT_NODE) out += c.nodeValue;
        else if (c.nodeType === Node.ELEMENT_NODE) {
          if (c.tagName === 'BR' || c.tagName === 'WBR') out += ' ';
          else walk(c);
        }
      }
    };
    walk(el);
    return norm(out);
  }

  function savedLang() {
    try {
      const l = localStorage.getItem('owl-lang');
      if (l && LANGS.some(([id]) => id === l)) return l;
    } catch (e) {}
    const g = window.geoLang && window.geoLang();
    if (g) return LANGS.some(([id]) => id === g) ? g : 'en';
    const nav = (navigator.language || 'en').trim();
    const hit = LANGS.find(([id]) => nav === id || nav.startsWith(id.split('-')[0] + '-')) ||
      LANGS.find(([id]) => nav.toLowerCase().startsWith(id.toLowerCase().split('-')[0]));
    return hit ? hit[0] : 'en';
  }

  function isInlineOnly(el) {
    for (const d of el.querySelectorAll('*')) {
      if (!INLINE_TAGS.has(d.tagName)) return false;
    }
    return true;
  }

  function skippable(node) {
    for (let p = node.parentElement; p; p = p.parentElement) {
      if (SKIP_TAGS.has(p.tagName) || p.hasAttribute('data-scene') || p.hasAttribute('data-no-i18n')) return true;
    }
    return false;
  }

  function restoreOriginals() {
    document.querySelectorAll(`[${ORIG_ATTR}]`).forEach((el) => {
      el.innerHTML = el.getAttribute(ORIG_ATTR);
      el.removeAttribute(ORIG_ATTR);
    });
    for (const [node, text] of nodeOrig) {
      if (node.isConnected) node.nodeValue = text;
    }
    nodeOrig = new Map();
  }

  function translateInto(root, dict) {
    const walk = (el) => {
      // Whole-phrase element: only inline descendants.
      if (isInlineOnly(el)) {
        const key = keyText(el);
        if (key && dict[key] !== undefined) {
          if (!el.hasAttribute(ORIG_ATTR)) el.setAttribute(ORIG_ATTR, el.innerHTML);
          el.innerHTML = dict[key];
          return;
        }
      }
      for (const child of [...el.childNodes]) {
        if (child.nodeType === Node.TEXT_NODE) {
          const key = norm(child.nodeValue);
          if (key && dict[key] !== undefined && !skippable(child)) {
            if (!nodeOrig.has(child)) nodeOrig.set(child, child.nodeValue);
            child.nodeValue = dict[key];
          }
        } else if (child.nodeType === Node.ELEMENT_NODE && !skippable(child)) {
          walk(child);
        }
      }
    };
    for (const sel of ['header', 'main', 'footer']) {
      const rootEl = document.querySelector(sel);
      if (rootEl) walk(rootEl);
    }
    if (dict[document.title]) document.title = dict[document.title];
    const meta = document.querySelector('meta[name="description"]');
    if (meta && dict[meta.content]) meta.content = dict[meta.content];
  }

  async function apply(lang) {
    document.documentElement.lang = lang;
    document.documentElement.dataset.lang = lang;
    if (lang === 'en') {
      restoreOriginals();
      document.dispatchEvent(new CustomEvent('owl:langchange', { detail: lang }));
      return;
    }
    if (!dicts[lang]) {
      const embedded = (window.OWL_I18N && window.OWL_I18N[lang]) || null;
      if (embedded) {
        dicts[lang] = embedded;
      } else {
        try {
          const res = await fetch('i18n/' + lang + '.json');
          dicts[lang] = res.ok ? await res.json() : {};
        } catch (e) {
          dicts[lang] = {};
        }
      }
    }
    restoreOriginals();
    translateInto(document.body, dicts[lang]);
    document.dispatchEvent(new CustomEvent('owl:langchange', { detail: lang }));
  }

  function buildSwitcher() {
    const actions = document.querySelector('.topbar-actions');
    if (!actions) return;
    const sel = document.createElement('select');
    sel.className = 'lang-select';
    sel.setAttribute('aria-label', 'Language');
    for (const [id, name] of LANGS) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = name;
      sel.appendChild(o);
    }
    sel.value = savedLang();
    sel.addEventListener('change', () => {
      try { localStorage.setItem('owl-lang', sel.value); } catch (e) {}
      apply(sel.value);
    });
    const toggle = actions.querySelector('.mode-toggle');
    actions.insertBefore(sel, toggle || null);
  }

  function t(s) {
    const lang = savedLang();
    const d = dicts[lang];
    return (d && d[s]) || s;
  }

  document.addEventListener('DOMContentLoaded', () => {
    buildSwitcher();
    const lang = savedLang();
    if (lang !== 'en') apply(lang);
  });
  window.owlI18n = { apply, savedLang, LANGS, t };
})();
