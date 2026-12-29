(function () {
  'use strict';

  if (window.__zfInstalled) return;
  try {
    Object.defineProperty(window, '__zfInstalled', {
      value: true,
      configurable: false,
      writable: false,
      enumerable: false
    });
  } catch (_) {
    window.__zfInstalled = true;
  }

  const sanitizer = globalThis.__zfSanitizer;
  if (!sanitizer) return;

  const {
    isAdBreakUrl,
    isYouTubeApiUrl,
    extractChannelInfo,
    extractChaptersFromPayload,
    isChannelAllowlisted,
    sanitizePayload,
    shouldInspectParsedObject,
    sanitizeJsonText
  } = sanitizer;

  const STORAGE_KEY = '__zf_cfg';
  let cfg = {
    enabled: true,
    stripPlayerAds: true,
    preventIdlePause: true,
    allowlistedChannels: []
  };
  let currentChannel = null;
  let lastEmittedChannelKey = '';
  let idleKeepaliveTimer = null;

  function syncIdleKeepalive() {
    const shouldRun = Boolean(cfg.enabled && cfg.preventIdlePause);
    if (shouldRun && !idleKeepaliveTimer && typeof setInterval === 'function') {
      idleKeepaliveTimer = setInterval(function () {
        try {
          window._lact = Date.now();
        } catch (_) {}
      }, 60000);
    } else if (!shouldRun && idleKeepaliveTimer && typeof clearInterval === 'function') {
      clearInterval(idleKeepaliveTimer);
      idleKeepaliveTimer = null;
    }
  }

  function applyConfigObject(raw) {
    if (!raw || typeof raw !== 'object') return;
    cfg = {
      enabled: raw.enabled !== false,
      stripPlayerAds: raw.stripPlayerAds !== false,
      preventIdlePause: raw.preventIdlePause !== false,
      allowlistedChannels: Array.isArray(raw.allowlistedChannels) ? raw.allowlistedChannels : []
    };
    syncIdleKeepalive();
  }

  try {
    const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      applyConfigObject(JSON.parse(raw));
    }
  } catch (_) {}

  syncIdleKeepalive();

  window.addEventListener('zf:config', function (event) {
    applyConfigObject(event && event.detail);
  });

  function isCurrentChannelAllowlisted() {
    return isChannelAllowlisted(currentChannel, cfg.allowlistedChannels);
  }

  function emitChaptersIfFound(payload) {
    if (!payload || typeof payload !== 'object' || typeof extractChaptersFromPayload !== 'function') return;
    if (!Array.isArray(payload) && !payload.playerOverlays && !payload.engagementPanels) return;
    try {
      const chapters = extractChaptersFromPayload(payload);
      if (chapters && chapters.length > 0) {
        const vid =
          (payload.currentVideoEndpoint &&
            payload.currentVideoEndpoint.watchEndpoint &&
            payload.currentVideoEndpoint.watchEndpoint.videoId) ||
          (payload.videoDetails && payload.videoDetails.videoId) ||
          '';
        window.dispatchEvent(new CustomEvent('zf:chapters', { detail: { videoId: vid, chapters } }));
      }
    } catch (_) {}
  }

  function isStripActiveForPayload(payload) {
    if (!cfg.enabled || !cfg.stripPlayerAds) return false;
    const ch = payload ? extractChannelInfo(payload) : null;
    if (ch) {
      currentChannel = ch;
      const chKey = `${ch.channelId || ''}|${ch.channelName || ''}`;
      if (chKey !== lastEmittedChannelKey) {
        lastEmittedChannelKey = chKey;
        try {
          window.dispatchEvent(new CustomEvent('zf:channel', { detail: ch }));
        } catch (_) {}
      }
      if (isChannelAllowlisted(ch, cfg.allowlistedChannels)) {
        return false;
      }
    } else if (isCurrentChannelAllowlisted()) {
      return false;
    }
    return true;
  }

  function reportBlocked(count, source) {
    if (!count || count <= 0) return;
    try {
      window.dispatchEvent(
        new CustomEvent('zf:blocked', {
          detail: { count, source }
        })
      );
    } catch (_) {}
  }

  function processObject(obj, source) {
    if (!obj || typeof obj !== 'object') return;
    emitChaptersIfFound(obj);
    if (!isStripActiveForPayload(obj)) return;
    const res = sanitizePayload(obj);
    if (res.modified) reportBlocked(res.removedCount, source);
  }

  function installGlobalTrap(propName) {
    let currentValue = window[propName];
    if (currentValue && typeof currentValue === 'object') {
      processObject(currentValue, propName);
    }

    try {
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() {
          return currentValue;
        },
        set(val) {
          if (val && typeof val === 'object') {
            processObject(val, propName);
          }
          currentValue = val;
        }
      });
    } catch (_) {}
  }

  installGlobalTrap('ytInitialPlayerResponse');
  installGlobalTrap('ytInitialData');

  // Trap ytplayer.bootstrapPlayerResponse / raw_player_response if assigned.
  let ytplayerVal = window.ytplayer;
  function sanitizeYtPlayer(val) {
    if (!val || typeof val !== 'object') return;
    if (val.bootstrapPlayerResponse && typeof val.bootstrapPlayerResponse === 'object') {
      processObject(val.bootstrapPlayerResponse, 'ytplayer.bootstrap');
    }
    if (
      val.config &&
      val.config.args &&
      typeof val.config.args.raw_player_response === 'object'
    ) {
      processObject(val.config.args.raw_player_response, 'ytplayer.raw');
    }
  }
  if (ytplayerVal && typeof ytplayerVal === 'object') {
    sanitizeYtPlayer(ytplayerVal);
  }
  try {
    Object.defineProperty(window, 'ytplayer', {
      configurable: true,
      enumerable: true,
      get() {
        return ytplayerVal;
      },
      set(val) {
        ytplayerVal = val;
        sanitizeYtPlayer(val);
      }
    });
  } catch (_) {}

  // Hook JSON.parse with <40 char fast-path skip.
  const origParse = JSON.parse;
  JSON.parse = function (text) {
    const result = origParse.apply(this, arguments);
    if (typeof text === 'string' && text.length < 40) {
      return result;
    }
    if (shouldInspectParsedObject(result)) {
      processObject(result, 'JSON.parse');
    }
    return result;
  };

  // Hook window.fetch to short-circuit ad_break / midroll endpoints when active and not allowlisted.
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (input) {
      let url = '';
      if (typeof input === 'string') {
        url = input;
      } else if (input && typeof input.url === 'string') {
        url = input.url;
      } else if (input !== undefined && input !== null) {
        url = String(input);
      }

      if (cfg.enabled && cfg.stripPlayerAds && !isCurrentChannelAllowlisted() && isAdBreakUrl(url)) {
        const resp = new Response('{}', {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'application/json' }
        });
        try {
          Object.defineProperty(resp, 'url', {
            value: url,
            configurable: true
          });
        } catch (_) {}
        reportBlocked(1, 'ad_break');
        return Promise.resolve(resp);
      }

      return origFetch.apply(this, arguments);
    };
  }

  // Patch Response.prototype.json & .text preserving response metadata.
  if (typeof Response !== 'undefined' && Response.prototype) {
    const origJson = Response.prototype.json;
    if (typeof origJson === 'function') {
      Response.prototype.json = function () {
        const url = this.url || '';
        const promise = origJson.apply(this, arguments);
        if (!isYouTubeApiUrl(url)) {
          return promise;
        }
        return promise.then(function (data) {
          processObject(data, 'fetch-json');
          return data;
        });
      };
    }

    const origText = Response.prototype.text;
    if (typeof origText === 'function') {
      Response.prototype.text = function () {
        const url = this.url || '';
        const promise = origText.apply(this, arguments);
        if (!cfg.enabled || !cfg.stripPlayerAds || !isYouTubeApiUrl(url)) {
          return promise;
        }
        return promise.then(function (txt) {
          if (isCurrentChannelAllowlisted()) return txt;
          const res = sanitizeJsonText(txt);
          if (res.modified) reportBlocked(res.removedCount, 'fetch-text');
          return res.text;
        });
      };
    }
  }

  // Hook XMLHttpRequest for legacy player/SPA requests.
  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const xhrUrls = new WeakMap();
    const xhrCache = new WeakMap();
    const origOpen = XMLHttpRequest.prototype.open;
    const textDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText');
    const respDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');

    XMLHttpRequest.prototype.open = function (method, url) {
      xhrUrls.set(this, typeof url === 'string' ? url : String(url || ''));
      xhrCache.delete(this);
      return origOpen.apply(this, arguments);
    };

    if (textDesc && typeof textDesc.get === 'function') {
      Object.defineProperty(XMLHttpRequest.prototype, 'responseText', {
        configurable: true,
        enumerable: textDesc.enumerable,
        get() {
          const raw = textDesc.get.call(this);
          const url = xhrUrls.get(this) || this.responseURL || '';
          if (
            this.readyState !== 4 ||
            !cfg.enabled ||
            !cfg.stripPlayerAds ||
            isCurrentChannelAllowlisted() ||
            !isYouTubeApiUrl(url)
          ) {
            return raw;
          }
          let cached = xhrCache.get(this);
          if (!cached || cached.rawText !== raw) {
            const res = sanitizeJsonText(raw);
            if (res.modified) reportBlocked(res.removedCount, 'xhr-text');
            cached = { rawText: raw, cleanText: res.text };
            xhrCache.set(this, cached);
          }
          return cached.cleanText;
        }
      });
    }

    if (respDesc && typeof respDesc.get === 'function') {
      Object.defineProperty(XMLHttpRequest.prototype, 'response', {
        configurable: true,
        enumerable: respDesc.enumerable,
        get() {
          const raw = respDesc.get.call(this);
          const url = xhrUrls.get(this) || this.responseURL || '';
          if (this.readyState !== 4 || !isYouTubeApiUrl(url)) {
            return raw;
          }
          let cached = xhrCache.get(this);
          if (typeof raw === 'string') {
            if (!cfg.enabled || !cfg.stripPlayerAds || isCurrentChannelAllowlisted()) {
              return raw;
            }
            if (!cached || cached.rawText !== raw) {
              const res = sanitizeJsonText(raw);
              if (res.modified) reportBlocked(res.removedCount, 'xhr-response-text');
              cached = { rawText: raw, cleanText: res.text };
              xhrCache.set(this, cached);
            }
            return cached.cleanText;
          }
          if (raw && typeof raw === 'object' && (!this.responseType || this.responseType === 'json')) {
            if (!cached || cached.rawObj !== raw) {
              processObject(raw, 'xhr-response-json');
              cached = { rawObj: raw };
              xhrCache.set(this, cached);
            }
          }
          return raw;
        }
      });
    }
  }
})();
