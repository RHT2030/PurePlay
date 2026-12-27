(function () {
  'use strict';

  if (window.__zfPopShieldInstalled) return;
  try {
    Object.defineProperty(window, '__zfPopShieldInstalled', {
      value: true,
      configurable: false,
      writable: false,
      enumerable: false
    });
  } catch (_) {
    window.__zfPopShieldInstalled = true;
  }

  const core = globalThis.__zfPopShieldCore;
  if (!core) return;

  const { isHostInList, evaluatePopupDecision, isSuspiciousOverlayMetrics } = core;
  const STORAGE_KEY = '__zf_ps_cfg';
  const OVERLAY_CANDIDATE_TAGS = new Set(['DIV', 'A', 'SECTION', 'INS', 'SPAN', 'ASIDE']);

  let cfg = {
    enabled: true,
    mode: 'smart',
    overlays: true,
    allowlistedHosts: [],
    strictHosts: []
  };

  function applyConfig(raw) {
    if (!raw || typeof raw !== 'object') return;
    cfg = {
      enabled: raw.enabled !== false,
      mode: raw.mode === 'strict' ? 'strict' : 'smart',
      overlays: raw.overlays !== false,
      allowlistedHosts: Array.isArray(raw.allowlistedHosts) ? raw.allowlistedHosts : [],
      strictHosts: Array.isArray(raw.strictHosts) ? raw.strictHosts : []
    };
  }

  try {
    const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
    if (raw) applyConfig(JSON.parse(raw));
  } catch (_) {}

  window.addEventListener('zf:ps-config', function (event) {
    applyConfig(event && event.detail);
  });

  function isSiteAllowlisted() {
    const host = (window.location && window.location.hostname) || '';
    return isHostInList(host, cfg.allowlistedHosts);
  }

  function resolveUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    const trimmed = raw.trim();
    if (/^(about:blank|javascript:|data:)/i.test(trimmed)) return trimmed;
    try {
      return new URL(trimmed, window.location.href).href;
    } catch (_) {
      return trimmed;
    }
  }

  function reportBlocked(url, kind, reason) {
    try {
      window.dispatchEvent(
        new CustomEvent('zf:ps-blocked', {
          detail: {
            url: url || '',
            sourceHost: (window.location && window.location.hostname) || '',
            kind: kind || 'popup',
            reason: reason || 'blocked'
          }
        })
      );
    } catch (_) {}
  }

  function createDummyWindow(url) {
    const win = {
      closed: false,
      opener: null,
      location: { href: url || 'about:blank' },
      document: {
        write() {},
        writeln() {},
        open() {},
        close() {}
      },
      focus() {},
      blur() {},
      close() {
        win.closed = true;
      },
      postMessage() {}
    };
    return win;
  }

  let lastInteraction = {
    time: 0,
    hasVisibleAnchor: false,
    anchorHref: '',
    isModifier: false
  };
  let lastOverlayCheck = { target: null, time: 0 };

  function parseBgAlpha(bg) {
    if (!bg || bg === 'transparent') return 0;
    const m = bg.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return 1;
    return m[1] !== undefined ? Number(m[1]) : 1;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 2 || rect.height <= 2) return false;
    const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));
    if (rect.width * rect.height >= vpArea * 0.85) return false;
    if (typeof window.getComputedStyle === 'function') {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) <= 0.08) {
        return false;
      }
    }
    return true;
  }

  function rectsOverlap(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function inspectAndNeutralizeOverlay(target, event) {
    if (!cfg.enabled || !cfg.overlays || isSiteAllowlisted()) return false;
    if (!target || typeof target.getBoundingClientRect !== 'function') return false;
    if (typeof window.getComputedStyle !== 'function') return false;

    const candidates = [target];
    if (target.parentElement && !(target.textContent && target.textContent.trim())) {
      candidates.push(target.parentElement);
    }

    const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const tag = (el.tagName || '').toUpperCase();
      // Fast-path bail before layout/style read on non-overlay tags or normal text elements.
      if (!OVERLAY_CANDIDATE_TAGS.has(tag)) continue;

      const trimmedText = el.textContent ? el.textContent.trim() : '';
      const hasText = trimmedText.length > 0;
      if (hasText && (!el.style || el.style.opacity !== '0')) continue;

      const st = window.getComputedStyle(el);
      const isFixedOrAbs = st.position === 'fixed' || st.position === 'absolute';
      if (!isFixedOrAbs) continue;

      const opacity = Number(st.opacity);
      const bgAlpha = parseBgAlpha(st.backgroundColor);
      if (opacity > 0.08 && (bgAlpha > 0.05 || hasText)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const coverageRatio = (rect.width * rect.height) / vpArea;
      let coversMedia = false;

      // Only scan video/iframe elements if coverageRatio didn't already clear the 40% threshold.
      if (coverageRatio < 0.4 && document.querySelectorAll) {
        const mediaEls = document.querySelectorAll('video, iframe');
        for (let mIdx = 0; mIdx < mediaEls.length; mIdx++) {
          const m = mediaEls[mIdx];
          if (m === el) continue;
          const mRect = m.getBoundingClientRect();
          if (mRect.width > 80 && mRect.height > 80 && rectsOverlap(rect, mRect)) {
            const ox = Math.max(0, Math.min(rect.right, mRect.right) - Math.max(rect.left, mRect.left));
            const oy = Math.max(0, Math.min(rect.bottom, mRect.bottom) - Math.max(rect.top, mRect.top));
            if (ox * oy >= mRect.width * mRect.height * 0.7) {
              coversMedia = true;
              break;
            }
          }
        }
      }

      const suspicious = isSuspiciousOverlayMetrics({
        isInteractiveControl: false,
        isFixedOrAbs,
        coverageRatio,
        coversMedia,
        opacity,
        bgAlpha,
        hasText
      });

      if (suspicious) {
        el.style.setProperty('pointer-events', 'none', 'important');
        if (!hasText) {
          el.style.setProperty('display', 'none', 'important');
        }
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (event && typeof event.stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
        reportBlocked(el.href ? resolveUrl(el.href) : '', 'overlay', 'clickjack-overlay');
        return true;
      }
    }

    return false;
  }

  function recordInteraction(event) {
    if (!event) return;
    const now = Date.now();
    const skipDup =
      event.type === 'click' &&
      lastOverlayCheck.target === event.target &&
      now - lastOverlayCheck.time < 350;

    if (!skipDup) {
      lastOverlayCheck = { target: event.target, time: now };
      if (inspectAndNeutralizeOverlay(event.target, event)) {
        return;
      }
    }

    const anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    const rawHref = anchor ? anchor.getAttribute('href') || '' : '';
    const validAnchor =
      Boolean(anchor) &&
      Boolean(rawHref) &&
      !/^javascript:/i.test(rawHref.trim()) &&
      isElementVisible(anchor);

    lastInteraction = {
      time: now,
      hasVisibleAnchor: validAnchor,
      anchorHref: validAnchor ? resolveUrl(rawHref) : '',
      isModifier: Boolean(event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1)
    };
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('pointerdown', recordInteraction, true);
    document.addEventListener('click', recordInteraction, true);
  }

  let recentPopupTimes = [];

  if (typeof window.open === 'function') {
    const origOpen = window.open;
    window.open = function (url) {
      if (!cfg.enabled) {
        return origOpen.apply(this, arguments);
      }

      const resolvedUrl = resolveUrl(typeof url === 'string' ? url : '');
      const now = Date.now();
      recentPopupTimes = recentPopupTimes.filter((t) => now - t < 1500);

      const recentClick = now - lastInteraction.time < 600;
      const anchorMatches =
        recentClick &&
        lastInteraction.hasVisibleAnchor &&
        (!resolvedUrl || lastInteraction.anchorHref === resolvedUrl);

      const decision = evaluatePopupDecision({
        targetUrl: resolvedUrl,
        sourceUrl: window.location ? window.location.href : '',
        mode: cfg.mode,
        fromSubFrame: window.top !== window,
        hasVisibleAnchor: anchorMatches,
        isUserModifier: recentClick && lastInteraction.isModifier,
        allowlistedHosts: cfg.allowlistedHosts,
        strictHosts: cfg.strictHosts
      });

      const isBurst = !decision.block && recentPopupTimes.length >= 2 && !isSiteAllowlisted();

      if (decision.block || isBurst) {
        const reason = isBurst ? 'popup-burst' : decision.reason;
        reportBlocked(resolvedUrl, 'popup', reason);
        return createDummyWindow(resolvedUrl);
      }

      recentPopupTimes.push(now);
      return origOpen.apply(this, arguments);
    };
  }

  if (typeof HTMLAnchorElement !== 'undefined' && HTMLAnchorElement.prototype) {
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (cfg.enabled && this.target && this.target.toLowerCase() === '_blank') {
        const visible = isElementVisible(this);
        if (!visible) {
          const resolvedUrl = resolveUrl(this.getAttribute('href') || this.href || '');
          const decision = evaluatePopupDecision({
            targetUrl: resolvedUrl,
            sourceUrl: window.location ? window.location.href : '',
            mode: cfg.mode,
            fromSubFrame: window.top !== window,
            hasVisibleAnchor: false,
            isUserModifier: false,
            allowlistedHosts: cfg.allowlistedHosts,
            strictHosts: cfg.strictHosts
          });
          if (decision.block) {
            reportBlocked(resolvedUrl, 'synthetic-link', decision.reason);
            return;
          }
        }
      }
      return origAnchorClick.apply(this, arguments);
    };
  }

  if (typeof HTMLFormElement !== 'undefined' && HTMLFormElement.prototype) {
    const origFormSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      if (cfg.enabled && this.target && this.target.toLowerCase() === '_blank') {
        const resolvedUrl = resolveUrl(this.getAttribute('action') || this.action || '');
        const decision = evaluatePopupDecision({
          targetUrl: resolvedUrl,
          sourceUrl: window.location ? window.location.href : '',
          mode: cfg.mode,
          fromSubFrame: window.top !== window,
          hasVisibleAnchor: false,
          isUserModifier: false,
          allowlistedHosts: cfg.allowlistedHosts,
          strictHosts: cfg.strictHosts
        });
        if (decision.block) {
          reportBlocked(resolvedUrl, 'form-popup', decision.reason);
          return;
        }
      }
      return origFormSubmit.apply(this, arguments);
    };
  }

  try {
    const origBlur = window.blur;
    window.blur = function () {
      if (cfg.enabled && !isSiteAllowlisted()) {
        return;
      }
      if (typeof origBlur === 'function') {
        return origBlur.apply(this, arguments);
      }
    };
  } catch (_) {}
})();
