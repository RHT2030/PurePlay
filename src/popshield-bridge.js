(function () {
  'use strict';

  const STORAGE_KEY = '__zf_ps_cfg';
  const DEFAULT_PS = {
    enabled: true,
    popShieldEnabled: true,
    popShieldMode: 'smart',
    popShieldOverlays: true,
    popShieldAllowlist: [],
    popShieldStrictHosts: [],
    themeMode: 'auto'
  };

  const TOAST_CSS = `
    .zf-ps-toast {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 9px 13px;
      border-radius: 999px;
      background: rgba(12, 20, 36, 0.74);
      backdrop-filter: blur(22px) saturate(185%);
      -webkit-backdrop-filter: blur(22px) saturate(185%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 14px 36px rgba(2, 8, 20, 0.48);
      color: #f4f8fd;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1.2;
      contain: layout style;
      animation: zf-ps-in 240ms cubic-bezier(0.23, 1, 0.32, 1);
    }
    .zf-ps-toast.zf-ps-light {
      background: rgba(246, 251, 255, 0.8);
      border-color: rgba(255, 255, 255, 0.9);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.96), 0 12px 32px rgba(15, 42, 74, 0.18);
      color: #0b172a;
    }
    @keyframes zf-ps-in {
      from { opacity: 0; transform: translateY(10px) scale(0.97); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .zf-ps-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #38bdf8;
      box-shadow: 0 0 8px rgba(56, 189, 248, 0.85);
      flex-shrink: 0;
    }
    .zf-ps-toast.zf-ps-light .zf-ps-dot {
      background: #0284c7;
      box-shadow: 0 0 8px rgba(2, 132, 199, 0.45);
    }
    .zf-ps-text {
      white-space: nowrap;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .zf-ps-btn {
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.12);
      color: inherit;
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 140ms cubic-bezier(0.23, 1, 0.32, 1), background-color 140ms ease;
    }
    .zf-ps-toast.zf-ps-light .zf-ps-btn {
      border-color: rgba(2, 132, 199, 0.24);
      background: rgba(2, 132, 199, 0.12);
    }
    .zf-ps-btn:active { transform: scale(0.97); }
    .zf-ps-btn:hover { background: rgba(56, 189, 248, 0.24); }
    .zf-ps-btn-allow {
      border-color: rgba(56, 189, 248, 0.35);
      background: rgba(56, 189, 248, 0.18);
      color: #7dd3fc;
    }
    .zf-ps-toast.zf-ps-light .zf-ps-btn-allow {
      border-color: rgba(2, 132, 199, 0.32);
      background: rgba(2, 132, 199, 0.16);
      color: #0369a1;
    }
    .zf-ps-close {
      border: none;
      background: transparent;
      color: #9eb6d1;
      font-size: 16px;
      line-height: 1;
      padding: 0 2px;
      cursor: pointer;
    }
    .zf-ps-toast.zf-ps-light .zf-ps-close { color: #4b627e; }
    .zf-ps-close:hover { color: inherit; }
    @media (prefers-reduced-motion: reduce) {
      .zf-ps-toast { animation: none; }
    }
  `;

  let current = { ...DEFAULT_PS };
  let lastToastAt = 0;
  let toastTimer = null;
  let styleInjected = false;
  let pendingOverlayTimer = null;
  let pendingOverlayCount = 0;

  function isLightTheme() {
    if (current.themeMode === 'light') return true;
    if (current.themeMode === 'dark') return false;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  }

  function toMainConfig(raw) {
    const enabled = raw.enabled !== false && raw.popShieldEnabled !== false;
    return {
      enabled,
      mode: raw.popShieldMode === 'strict' ? 'strict' : 'smart',
      overlays: raw.popShieldOverlays !== false,
      allowlistedHosts: Array.isArray(raw.popShieldAllowlist) ? raw.popShieldAllowlist : [],
      strictHosts: Array.isArray(raw.popShieldStrictHosts) ? raw.popShieldStrictHosts : []
    };
  }

  function syncToMain(raw) {
    current = { ...DEFAULT_PS, ...raw };
    const mainCfg = toMainConfig(current);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(mainCfg));
    } catch (_) {}
    try {
      window.dispatchEvent(new CustomEvent('zf:ps-config', { detail: mainCfg }));
    } catch (_) {}
  }

  function sendMessageSafe(payload) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return;
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
  }

  function ensureToastStyle() {
    if (styleInjected || document.getElementById('zf-ps-style')) {
      styleInjected = true;
      return;
    }
    const target = document.head || document.documentElement;
    if (!target) return;
    const style = document.createElement('style');
    style.id = 'zf-ps-style';
    style.textContent = TOAST_CSS;
    target.appendChild(style);
    styleInjected = true;
  }

  function showBlockedToast(detail) {
    if (window.top !== window) return;
    const now = Date.now();
    if (now - lastToastAt < 3000) return;
    lastToastAt = now;

    ensureToastStyle();

    if (toastTimer) clearTimeout(toastTimer);
    const existing = document.querySelectorAll('.zf-ps-toast');
    for (const el of existing) el.remove();

    const root = document.body || document.documentElement;
    if (!root) return;

    const toast = document.createElement('div');
    toast.className = isLightTheme() ? 'zf-ps-toast zf-ps-light' : 'zf-ps-toast';

    const dot = document.createElement('span');
    dot.className = 'zf-ps-dot';

    const text = document.createElement('span');
    text.className = 'zf-ps-text';

    const url = detail && typeof detail.url === 'string' ? detail.url : '';
    const isHttpUrl = /^https?:\/\//i.test(url);

    if (detail && detail.kind === 'overlay') {
      text.textContent = 'PurePlay removed invisible ad overlay';
    } else if (isHttpUrl) {
      let hostLabel = '';
      try {
        hostLabel = new URL(url).hostname.replace(/^www\./, '');
      } catch (_) {}
      text.textContent = hostLabel ? `PurePlay blocked popup (${hostLabel})` : 'PurePlay blocked popup';
    } else {
      text.textContent = 'PurePlay blocked popup window';
    }

    toast.append(dot, text);

    if (isHttpUrl) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'zf-ps-btn';
      openBtn.textContent = 'Open Once';
      openBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sendMessageSafe({ type: 'OPEN_BLOCKED_URL', url });
        toast.remove();
      });
      toast.appendChild(openBtn);
    }

    const sourceHost = ((window.location && window.location.hostname) || '').replace(/^www\./, '');
    if (sourceHost) {
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'zf-ps-btn zf-ps-btn-allow';
      allowBtn.textContent = 'Allow Site';
      allowBtn.title = `Always allow popups and new tabs on ${sourceHost}`;
      allowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sendMessageSafe({
          type: 'TOGGLE_POPSHIELD_SITE',
          hostname: sourceHost,
          list: 'allow',
          forceAdd: true
        });
        if (isHttpUrl) {
          sendMessageSafe({ type: 'OPEN_BLOCKED_URL', url });
        }
        toast.remove();
      });
      toast.appendChild(allowBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'zf-ps-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (toastTimer) clearTimeout(toastTimer);
      toast.remove();
    });
    toast.appendChild(closeBtn);

    const startToastTimer = () => {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.remove();
      }, 5000);
    };
    toast.addEventListener('mouseenter', () => {
      if (toastTimer) clearTimeout(toastTimer);
    });
    toast.addEventListener('mouseleave', startToastTimer);

    root.appendChild(toast);
    startToastTimer();
  }

  function flushOverlays() {
    if (pendingOverlayTimer) {
      clearTimeout(pendingOverlayTimer);
      pendingOverlayTimer = null;
    }
    if (pendingOverlayCount > 0) {
      const count = pendingOverlayCount;
      pendingOverlayCount = 0;
      sendMessageSafe({
        type: 'RECORD_POPUP_BLOCKED',
        count,
        url: '',
        sourceHost: window.location.hostname || '',
        kind: 'overlay',
        reason: 'clickjack-overlay'
      });
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(DEFAULT_PS, (items) => {
      syncToMain(items || DEFAULT_PS);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const next = { ...current };
      let touched = false;
      for (const key of Object.keys(DEFAULT_PS)) {
        if (changes[key]) {
          next[key] = changes[key].newValue;
          touched = true;
        }
      }
      if (touched) syncToMain(next);
    });
  }

  window.addEventListener('zf:ps-blocked', (event) => {
    const detail = (event && event.detail) || {};
    if (detail.kind === 'overlay' && !detail.url) {
      pendingOverlayCount += 1;
      if (!pendingOverlayTimer) {
        pendingOverlayTimer = setTimeout(flushOverlays, 500);
      }
    } else {
      sendMessageSafe({
        type: 'RECORD_POPUP_BLOCKED',
        url: detail.url || '',
        sourceHost: detail.sourceHost || window.location.hostname || '',
        kind: detail.kind || 'popup',
        reason: detail.reason || 'blocked'
      });
    }
    showBlockedToast(detail);
  });

  window.addEventListener('pagehide', flushOverlays);
})();
