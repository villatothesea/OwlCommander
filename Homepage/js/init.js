/* Runs before first paint (classic script in <head>): restores the saved mode. */
(function () {
  try {
    var mode = localStorage.getItem('owl-mode');
    if (mode !== 'dark' && mode !== 'light') {
      mode = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.mode = mode;
    var app = localStorage.getItem('owl-app-mode');
    if (app === 'dark' || app === 'light') document.documentElement.dataset.appDefault = app;
  } catch (e) {
    document.documentElement.dataset.mode = 'light';
  }
})();
