'use strict';

(function () {
  const STORAGE_KEY = '__zf_cfg';
  const DEFAULT_CONFIG = {
    enabled: true,
    stripPlayerAds: true,
    blockNetworkAds: true,
    hidePageAds: true,
    chapterSponsorDetect: true,
    hideShorts: false,
    hideEndCards: false,
    zenMode: false,
    preventIdlePause: true,
    themeMode: 'auto',
    allowlistedChannels: []
  };

  const DIALOG_TAGS = new Set([
    'TP-YT-PAPER-DIALOG',
    'YTD-ENFORCEMENT-MESSAGE-VIEW-MODEL',
    'YT-CONFIRM-DIALOG-RENDERER',
    'YTD-POPUP-CONTAINER'
  ]);

  let currentConfig = { ...DEFAULT_CONFIG };
  let currentChannel = null;
  let currentSegments = [];
  let currentHighlights = [];

  let pendingBlockedCount = 0;
  let blockedFlushTimer = null;
  let anchoredToPopupContainer = false;
  let popupContainerRef = null;
  let lastAnchorAttemptAt = 0;
  let observer = null;

  function isChannelAllowed(channel, allowlist) {
    if (!channel || !Array.isArray(allowlist) || allowlist.length === 0) return false;
    const cid = (channel.channelId || '').trim();
    const cname = (channel.channelName || '').trim().toLowerCase();
    for (let i = 0; i < allowlist.length; i++) {
      const entry = allowlist[i];
      if (!entry) continue;
      const eid = typeof entry.id === 'string' ? entry.id.trim() : '';
      const ename = typeof entry.name === 'string' ? entry.name.trim().toLowerCase() : '';
      if ((cid && eid && cid === eid) || (cname && ename && cname === ename)) {
        return true;
      }
    }
    return false;
  }

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function setDataFlag(root, key, val) {
    if (root.dataset[key] !== val) {
      root.dataset[key] = val;
    }
  }

  function applyDomFlags(cfg) {
    const root = document.documentElement;
    if (!root) return;
    const enabled = cfg.enabled !== false;
    const allowed = isChannelAllowed(currentChannel, cfg.allowlistedChannels);

    setDataFlag(root, 'zfCosmetic', enabled && cfg.hidePageAds && !allowed ? 'on' : 'off');
    setDataFlag(root, 'zfHideShorts', enabled && cfg.hideShorts ? 'on' : 'off');
    setDataFlag(root, 'zfHideEndcards', enabled && cfg.hideEndCards ? 'on' : 'off');
    setDataFlag(root, 'zfZen', enabled && cfg.zenMode ? 'on' : 'off');
    setDataFlag(root, 'zfTheme', resolveTheme(cfg.themeMode));
  }

  function syncToPage(cfg) {
    currentConfig = {
      enabled: cfg.enabled !== false,
      stripPlayerAds: cfg.stripPlayerAds !== false,
      blockNetworkAds: cfg.blockNetworkAds !== false,
      hidePageAds: cfg.hidePageAds !== false,
      chapterSponsorDetect: cfg.chapterSponsorDetect !== false,
      hideShorts: Boolean(cfg.hideShorts),
      hideEndCards: Boolean(cfg.hideEndCards),
      zenMode: Boolean(cfg.zenMode),
      preventIdlePause: cfg.preventIdlePause !== false,
      themeMode: cfg.themeMode === 'light' || cfg.themeMode === 'dark' ? cfg.themeMode : 'auto',
      allowlistedChannels: Array.isArray(cfg.allowlistedChannels) ? cfg.allowlistedChannels : []
    };

    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          enabled: currentConfig.enabled,
          stripPlayerAds: currentConfig.stripPlayerAds,
          hidePageAds: currentConfig.hidePageAds,
          chapterSponsorDetect: currentConfig.chapterSponsorDetect,
          hideShorts: currentConfig.hideShorts,
          hideEndCards: currentConfig.hideEndCards,
          zenMode: currentConfig.zenMode,
          preventIdlePause: currentConfig.preventIdlePause,
          themeMode: currentConfig.themeMode,
          allowlistedChannels: currentConfig.allowlistedChannels
        })
      );
    } catch (_) {}

    applyDomFlags(currentConfig);

    try {
      window.dispatchEvent(
        new CustomEvent('zf:config', {
          detail: {
            enabled: currentConfig.enabled,
            stripPlayerAds: currentConfig.stripPlayerAds,
            preventIdlePause: currentConfig.preventIdlePause,
            allowlistedChannels: currentConfig.allowlistedChannels
          }
        })
      );
    } catch (_) {}
  }

  try {
    const cachedRaw = window.localStorage.getItem(STORAGE_KEY);
    if (cachedRaw) {
      applyDomFlags(JSON.parse(cachedRaw));
    } else {
      applyDomFlags(DEFAULT_CONFIG);
    }
  } catch (_) {
    applyDomFlags(DEFAULT_CONFIG);
  }

  function sendMessageSafe(payload) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return;
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
  }

  function flushBlocked() {
    if (blockedFlushTimer) {
      clearTimeout(blockedFlushTimer);
      blockedFlushTimer = null;
    }
    if (pendingBlockedCount > 0) {
      const count = pendingBlockedCount;
      pendingBlockedCount = 0;
      sendMessageSafe({ type: 'INCREMENT_BLOCKED', count });
    }
  }

  function queueBlockedCount(count) {
    if (!Number.isInteger(count) || count <= 0) return;
    pendingBlockedCount += count;
    if (!blockedFlushTimer) {
      blockedFlushTimer = setTimeout(flushBlocked, 500);
    }
  }

  function readDomChannelFallback() {
    const link =
      document.querySelector('ytd-watch-metadata ytd-video-owner-renderer ytd-channel-name a') ||
      document.querySelector('#owner ytd-channel-name a') ||
      document.querySelector('ytd-channel-name a');
    if (!link) return null;
    const name = (link.textContent || '').trim();
    const href = link.getAttribute('href') || '';
    const match = href.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
    const id = match ? match[1] : href.replace(/^\//, '');
    if (!name && !id) return null;
    return { channelId: id, channelName: name };
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(DEFAULT_CONFIG, (items) => {
      syncToPage(items || DEFAULT_CONFIG);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const next = { ...currentConfig };
      let touched = false;
      for (const key of Object.keys(DEFAULT_CONFIG)) {
        if (changes[key]) {
          next[key] = changes[key].newValue;
          touched = true;
        }
      }
      if (touched) {
        syncToPage(next);
      }
    });

    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || msg.type !== 'GET_PAGE_CONTEXT') return false;
        const channel = currentChannel || readDomChannelFallback();
        sendResponse({
          channel,
          url: window.location.href,
          segments: currentSegments,
          highlights: currentHighlights
        });
        return false;
      });
    }
  }

  if (window.matchMedia) {
    try {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', () => {
          if (currentConfig.themeMode === 'auto') {
            applyDomFlags(currentConfig);
          }
        });
      }
    } catch (_) {}
  }

  window.addEventListener('zf:blocked', (event) => {
    const count = event && event.detail && event.detail.count;
    if (Number.isInteger(count) && count > 0) {
      queueBlockedCount(count);
    }
  });

  window.addEventListener('pagehide', flushBlocked);

  window.addEventListener('zf:channel', (event) => {
    if (event && event.detail) {
      currentChannel = event.detail;
      applyDomFlags(currentConfig);
    }
  });

  window.addEventListener('zf:segments-updated', (event) => {
    const detail = event && event.detail;
    if (!detail) return;
    currentSegments = Array.isArray(detail.segments) ? detail.segments : [];
    currentHighlights = Array.isArray(detail.highlights) ? detail.highlights : [];
  });

  // Alt+Z shortcut toggles Zen Watch Mode.
  window.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    if ((event.key || '').toLowerCase() === 'z') {
      event.preventDefault();
      sendMessageSafe({
        type: 'UPDATE_SETTINGS',
        settings: { zenMode: !currentConfig.zenMode }
      });
    }
  });

  function cleanupDialogsInScope(scopeRoot) {
    if (!currentConfig.enabled || !scopeRoot) return;

    if (currentConfig.stripPlayerAds && !isChannelAllowed(currentChannel, currentConfig.allowlistedChannels)) {
      const modals = scopeRoot.querySelectorAll('ytd-enforcement-message-view-model');
      if (modals.length) {
        let removed = 0;
        for (const modal of modals) {
          const dialog = modal.closest('tp-yt-paper-dialog');
          if (dialog && dialog.parentNode) {
            dialog.parentNode.removeChild(dialog);
            removed += 1;
          } else if (modal.parentNode) {
            modal.parentNode.removeChild(modal);
            removed += 1;
          }
        }
        if (removed > 0) {
          const backdrops = document.querySelectorAll(
            'tp-yt-iron-overlay-backdrop.opened, tp-yt-iron-overlay-backdrop'
          );
          for (const backdrop of backdrops) {
            if (backdrop.parentNode && backdrop.style.display !== 'none') {
              backdrop.parentNode.removeChild(backdrop);
            }
          }
          if (document.body) document.body.style.overflow = '';
          if (document.documentElement) document.documentElement.style.overflow = '';
          queueBlockedCount(removed);
        }
      }
    }

    if (currentConfig.preventIdlePause) {
      const dialogs = scopeRoot.querySelectorAll('yt-confirm-dialog-renderer');
      for (const dlg of dialogs) {
        const text = dlg.textContent || '';
        if (/continue watching/i.test(text)) {
          const confirmBtn = dlg.querySelector('#confirm-button button, #confirm-button');
          if (confirmBtn && typeof confirmBtn.click === 'function') {
            confirmBtn.click();
          }
        }
      }
    }
  }

  function tryAnchorPopupContainer() {
    if (anchoredToPopupContainer && popupContainerRef && popupContainerRef.isConnected) {
      return true;
    }
    const container = document.querySelector('ytd-popup-container');
    if (container && observer) {
      anchoredToPopupContainer = true;
      popupContainerRef = container;
      observer.disconnect();
      observer.observe(container, { childList: true, subtree: true });
      cleanupDialogsInScope(container);
      return true;
    }
    return false;
  }

  function handleMutations(mutations) {
    if (!currentConfig.enabled) return;

    let hasDialogCandidate = false;
    let sawAppOrPopupTag = false;

    if (anchoredToPopupContainer) {
      for (let i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes.length > 0) {
          hasDialogCandidate = true;
          break;
        }
      }
    } else {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (node.nodeType !== 1) continue;
          const tag = node.tagName;
          if (tag === 'YTD-POPUP-CONTAINER' || tag === 'YTD-APP') {
            sawAppOrPopupTag = true;
          }
          if (DIALOG_TAGS.has(tag)) {
            hasDialogCandidate = true;
          }
        }
        if (sawAppOrPopupTag && hasDialogCandidate) break;
      }

      const now = Date.now();
      if (sawAppOrPopupTag || now - lastAnchorAttemptAt >= 250) {
        lastAnchorAttemptAt = now;
        if (tryAnchorPopupContainer()) {
          return;
        }
      }
    }

    if (hasDialogCandidate) {
      cleanupDialogsInScope(popupContainerRef || document);
    }
  }

  const observerTarget = document.documentElement || document;
  if (typeof MutationObserver === 'function' && observerTarget) {
    observer = new MutationObserver(handleMutations);
    observer.observe(observerTarget, { childList: true, subtree: true });
  }
})();
