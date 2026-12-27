'use strict';

(function () {
  const buttons = document.querySelectorAll('.theme-btn');
  const segLabel = document.getElementById('demo-seg-label');
  const demoSegs = document.querySelectorAll('.demo-seg');

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function applyTheme(mode) {
    const clean = mode === 'light' || mode === 'dark' ? mode : 'auto';
    document.documentElement.dataset.theme = resolveTheme(clean);
    try {
      localStorage.setItem('__pp_site_theme', clean);
    } catch (_) {}
    for (const btn of buttons) {
      btn.classList.toggle('active', btn.dataset.themeMode === clean);
    }
  }

  let initial = 'auto';
  try {
    initial = localStorage.getItem('__pp_site_theme') || 'auto';
  } catch (_) {}
  applyTheme(initial);

  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.themeMode || 'auto');
    });
  }

  if (window.matchMedia) {
    try {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', () => {
          let cur = 'auto';
          try {
            cur = localStorage.getItem('__pp_site_theme') || 'auto';
          } catch (_) {}
          if (cur === 'auto') applyTheme('auto');
        });
      }
    } catch (_) {}
  }

  for (const seg of demoSegs) {
    seg.addEventListener('mouseenter', () => {
      if (segLabel && seg.dataset.desc) {
        segLabel.textContent = seg.dataset.desc;
      }
    });
  }
})();
