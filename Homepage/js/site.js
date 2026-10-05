// Site chrome: colour mode, mobile nav, reveal-on-scroll, copy buttons.

// Inline owl mark — robust on file:// where external SVG masks may not paint.
if (typeof owlMark === 'function') {
  document.querySelectorAll('.brand-mark').forEach((el) => {
    el.innerHTML = owlMark(30);
  });
}

const root = document.documentElement;
const modeButtons = [...document.querySelectorAll('[data-mode-toggle]')];

function syncModeButtons() {
  const dark = root.dataset.mode === 'dark';
  modeButtons.forEach((b) => {
    b.setAttribute('aria-pressed', String(dark));
    b.setAttribute('title', dark ? 'Switch to light' : 'Switch to dark');
  });
}

modeButtons.forEach((b) => {
  b.addEventListener('click', () => {
    const next = root.dataset.mode === 'dark' ? 'light' : 'dark';
    root.dataset.mode = next;
    try { localStorage.setItem('owl-mode', next); } catch (e) {}
    syncModeButtons();
    document.dispatchEvent(new CustomEvent('owl:modechange', { detail: next }));
  });
});
syncModeButtons();

// Mobile navigation
const navToggle = document.querySelector('[data-nav-toggle]');
const nav = document.querySelector('.nav');
if (navToggle && nav) {
  navToggle.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    navToggle.setAttribute('aria-expanded', String(open));
  });
}

// Reveal on scroll (skipped when the user prefers reduced motion)
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (!reduce && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
  document.querySelectorAll('[data-reveal]').forEach((el) => io.observe(el));
} else {
  document.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-in'));
}

// Copy buttons
document.querySelectorAll('[data-copy]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = btn.getAttribute('data-copy');
    try {
      await navigator.clipboard.writeText(text);
      const old = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = old; }, 1400);
    } catch (e) {}
  });
});

// Current year
document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
