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

  const {
    isHostInList,
    getRegistrableDomain,
    evaluatePopupDecision,
    isSuspiciousOverlayMetrics
  } = core;

  const STORAGE_KEY = '__zf_ps_cfg';
  const OVERLAY_CANDIDATE_TAGS = new Set(['DIV', 'A', 'SECTION', 'INS', 'SPAN', 'ASIDE']);
  const INTERACTIVE_ROLES = new Set(['button', 'link', 'menuitem', 'option', 'tab']);
  const INTERACTIVE_INPUT_TYPES = new Set(['button', 'submit', 'image', 'reset']);
  const MEDIA_TAGS = new Set(['VIDEO', 'AUDIO', 'CANVAS', 'OBJECT', 'EMBED']);
  const MEDIA_ICON_TAGS = new Set(['IMG', 'SVG', 'PATH', 'PICTURE']);
  const MEDIA_CONTAINER_RE =
    /\b(jw|vjs|video-js|plyr|dplayer|artplayer|shaka|hls|media-player|video-player|player-controls?)\b/i;
  const MEDIA_CONTROL_HINT_RE =
    /\b(play|pause|mute|volume|fullscreen|seek|scrub|progress|captions|quality|pip|theater)\b/i;
  const REDIRECT_PATH_RE = /\/(url|redirect|out|go|l|link|jump|away|exit)(\/|$)/i;
  const GESTURE_WINDOW_MS = 1500;

  let cfg = {
    enabled: true,
    mode: 'smart',
    overlays: true,
    allowlistedHosts: [],
    strictHosts: []
  };
  let siteAllowlisted = false;

  function applyConfig(raw) {
    if (!raw || typeof raw !== 'object') return;
    cfg = {
      enabled: raw.enabled !== false,
      mode: raw.mode === 'strict' ? 'strict' : 'smart',
      overlays: raw.overlays !== false,
      allowlistedHosts: Array.isArray(raw.allowlistedHosts) ? raw.allowlistedHosts : [],
      strictHosts: Array.isArray(raw.strictHosts) ? raw.strictHosts : []
    };
    const host = (window.location && window.location.hostname) || '';
    siteAllowlisted = isHostInList(host, cfg.allowlistedHosts);
  }

  try {
    const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
    if (raw) applyConfig(JSON.parse(raw));
  } catch (_) {}

  window.addEventListener('zf:ps-config', function (event) {
    applyConfig(event && event.detail);
  });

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

  function parseHttpUrlSafe(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    try {
      const parsed = new URL(url);
      return {
        hostname: parsed.hostname.toLowerCase(),
        pathname: parsed.pathname || '/'
      };
    } catch (_) {
      return null;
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
    type: '',
    target: null,
    isTrusted: false,
    isModifier: false,
    popupCount: 0,
    analysis: null
  };
  let lastOverlayCheck = { target: null, time: 0 };

  function parseBgAlpha(bg) {
    if (!bg || bg === 'transparent') return 0;
    const m = bg.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return 1;
    return m[1] !== undefined ? Number(m[1]) : 1;
  }

  function isElementVisible(el, maxAreaRatio) {
    if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 2 || rect.height <= 2) return false;
    const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));
    if (rect.width * rect.height >= vpArea * (maxAreaRatio || 0.75)) return false;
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

  function inspectAndNeutralizeOverlay(el, event) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    if (typeof window.getComputedStyle !== 'function') return false;

    const st = window.getComputedStyle(el);
    const isFixedOrAbs = st.position === 'fixed' || st.position === 'absolute';
    if (!isFixedOrAbs) return false;

    const opacity = Number(st.opacity);
    const bgAlpha = parseBgAlpha(st.backgroundColor);
    if (opacity > 0.08 && bgAlpha > 0.05) return false;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));
    const coverageRatio = (rect.width * rect.height) / vpArea;

    const tag = (el.tagName || '').toUpperCase();
    const rawHref = tag === 'A' && typeof el.getAttribute === 'function' ? el.getAttribute('href') || '' : '';
    const resolvedHref = rawHref && !/^javascript:/i.test(rawHref.trim()) ? resolveUrl(rawHref) : '';
    const siteHost = (window.location && window.location.hostname) || '';
    const hrefParsed = parseHttpUrlSafe(resolvedHref);
    const hrefHost = hrefParsed ? hrefParsed.hostname : '';
    const isSameSiteAnchor = Boolean(
      resolvedHref && siteHost && hrefHost && getRegistrableDomain(siteHost) === getRegistrableDomain(hrefHost)
    );
    const isCrossSiteAnchor = Boolean(
      resolvedHref && (!hrefHost || (siteHost && getRegistrableDomain(siteHost) !== getRegistrableDomain(hrefHost)))
    );

    if (isSameSiteAnchor) return false;

    let coversMedia = false;
    if (coverageRatio < 0.75 && document.querySelectorAll) {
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

    const zIndex = parseInt(st.zIndex, 10) || 0;
    const suspicious = isSuspiciousOverlayMetrics({
      isInteractiveControl: false,
      isFixedOrAbs,
      coverageRatio,
      coversMedia,
      opacity,
      bgAlpha,
      hasText: false,
      isSameSiteAnchor,
      isCrossSiteAnchor,
      zIndex
    });

    if (!suspicious) return false;

    if (el.style && typeof el.style.setProperty === 'function') {
      el.style.setProperty('pointer-events', 'none', 'important');
      el.style.setProperty('display', 'none', 'important');
    }
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (event && typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }
    reportBlocked(resolvedHref, 'overlay', 'clickjack-overlay');
    return true;
  }

  // Zero-layout hot path: only records lightweight gesture metadata on normal clicks.
  function recordInteraction(event) {
    if (!event || !cfg.enabled) return;
    const now = Date.now();
    const target = event.target || null;

    if (cfg.overlays && !siteAllowlisted && target && target.childElementCount === 0) {
      const tag = (target.tagName || '').toUpperCase();
      if (OVERLAY_CANDIDATE_TAGS.has(tag)) {
        const text = target.textContent;
        if (!text || !text.trim()) {
          const skipDup =
            event.type === 'click' &&
            lastOverlayCheck.target === target &&
            now - lastOverlayCheck.time < 350;
          if (!skipDup) {
            lastOverlayCheck = { target, time: now };
            if (inspectAndNeutralizeOverlay(target, event)) {
              return;
            }
          }
        }
      }
    }

    const sameClickPair =
      event.type === 'click' &&
      lastInteraction.type === 'pointerdown' &&
      now - lastInteraction.time < 500;

    lastInteraction = {
      time: now,
      type: event.type,
      target,
      isTrusted: event.isTrusted !== false,
      isModifier: Boolean(event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1),
      popupCount: sameClickPair ? lastInteraction.popupCount : 0,
      analysis: sameClickPair && lastInteraction.target === target ? lastInteraction.analysis : null
    };
  }

  function recordKeyInteraction(event) {
    if (!event || !cfg.enabled || event.isTrusted === false) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    lastInteraction = {
      time: Date.now(),
      type: 'keydown',
      target: event.target || null,
      isTrusted: true,
      isModifier: Boolean(event.ctrlKey || event.metaKey || event.shiftKey),
      popupCount: 0,
      analysis: null
    };
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('pointerdown', recordInteraction, true);
    document.addEventListener('click', recordInteraction, true);
    document.addEventListener('keydown', recordKeyInteraction, { capture: true, passive: true });
  }

  function getAttrLower(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    return String(el.getAttribute(name) || '').trim().toLowerCase();
  }

  function hasMediaHint(el) {
    if (!el) return false;
    const hint = `${typeof el.className === 'string' ? el.className : ''} ${el.id || ''} ${getAttrLower(
      el,
      'aria-label'
    )} ${getAttrLower(el, 'title')}`;
    return MEDIA_CONTROL_HINT_RE.test(hint);
  }

  function inMediaPlayerContainer(el) {
    let cur = el;
    for (let depth = 0; depth < 6 && cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML'; depth++) {
      const tag = (cur.tagName || '').toUpperCase();
      if (MEDIA_TAGS.has(tag)) return true;
      const clsId = `${typeof cur.className === 'string' ? cur.className : ''} ${cur.id || ''}`;
      if (MEDIA_CONTAINER_RE.test(clsId)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function classifyInteractionTarget(target) {
    const out = {
      hasVisibleAnchor: false,
      anchorHref: '',
      anchorTarget: '',
      clickedInteractive: false,
      isMediaControlClick: false
    };
    if (!target || typeof target !== 'object') return out;

    const firstTag = (target.tagName || '').toUpperCase();
    if (MEDIA_TAGS.has(firstTag)) {
      out.isMediaControlClick = true;
      return out;
    }

    let cur = target;
    let firstButtonOrControl = null;

    for (let depth = 0; depth < 6 && cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML'; depth++) {
      const tag = (cur.tagName || '').toUpperCase();
      if (MEDIA_TAGS.has(tag)) {
        out.isMediaControlClick = true;
        return out;
      }

      if (tag === 'A' && typeof cur.getAttribute === 'function') {
        const rawHref = (cur.getAttribute('href') || '').trim();
        if (rawHref && isElementVisible(cur, 0.75)) {
          if (rawHref.charCodeAt(0) === 35 || /^javascript:/i.test(rawHref)) {
            out.clickedInteractive = true;
            return out;
          }
          out.hasVisibleAnchor = true;
          out.anchorHref = resolveUrl(rawHref);
          out.anchorTarget = getAttrLower(cur, 'target');
          out.clickedInteractive = true;
          return out;
        }
      }

      if (!firstButtonOrControl) {
        const role = getAttrLower(cur, 'role');
        const inputType = tag === 'INPUT' ? getAttrLower(cur, 'type') : '';
        const hasTabIndex =
          typeof cur.getAttribute === 'function' &&
          cur.getAttribute('tabindex') !== null &&
          getAttrLower(cur, 'tabindex') !== '-1';
        const hasInlineClick =
          typeof cur.getAttribute === 'function' && cur.getAttribute('onclick') !== null;

        const isExplicit =
          tag === 'BUTTON' ||
          tag === 'SUMMARY' ||
          tag === 'AREA' ||
          tag === 'LABEL' ||
          (tag === 'INPUT' && INTERACTIVE_INPUT_TYPES.has(inputType)) ||
          INTERACTIVE_ROLES.has(role) ||
          hasTabIndex ||
          hasInlineClick;

        if (isExplicit && isElementVisible(cur, 0.6)) {
          firstButtonOrControl = cur;
        }
      }

      cur = cur.parentElement;
    }

    if (firstButtonOrControl) {
      if (hasMediaHint(firstButtonOrControl) && inMediaPlayerContainer(firstButtonOrControl)) {
        out.isMediaControlClick = true;
        return out;
      }
      out.clickedInteractive = true;
      return out;
    }

    if (hasMediaHint(target) && inMediaPlayerContainer(target)) {
      out.isMediaControlClick = true;
      return out;
    }

    // Check React/SPA clickable cards (cursor: pointer with visible content, capped at <45% viewport).
    if (typeof window.getComputedStyle === 'function') {
      cur = target;
      const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));
      for (let depth = 0; depth < 4 && cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML'; depth++) {
        if (cur.isConnected && typeof cur.getBoundingClientRect === 'function') {
          const st = window.getComputedStyle(cur);
          if (st.cursor === 'pointer' && st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0.1) {
            const rect = cur.getBoundingClientRect();
            const area = rect.width * rect.height;
            if (rect.width > 4 && rect.height > 4 && area < vpArea * 0.45) {
              const curTag = (cur.tagName || '').toUpperCase();
              const hasContent =
                MEDIA_ICON_TAGS.has(curTag) ||
                Boolean(cur.textContent && cur.textContent.trim()) ||
                Boolean(cur.querySelector && cur.querySelector('img, svg, picture'));
              if (hasContent && !inMediaPlayerContainer(cur)) {
                out.clickedInteractive = true;
                return out;
              }
            }
          }
        }
        cur = cur.parentElement;
      }
    }

    return out;
  }

  function analyzeInteraction(resolvedTargetUrl) {
    const now = Date.now();
    const recentGesture =
      lastInteraction.time > 0 && now - lastInteraction.time < GESTURE_WINDOW_MS && lastInteraction.isTrusted;

    if (!recentGesture) {
      return {
        hasUserGesture: false,
        hasVisibleAnchor: false,
        clickedInteractive: false,
        isMediaControlClick: false,
        anchorSameSiteHijack: false,
        isUserModifier: false
      };
    }

    if (!lastInteraction.analysis) {
      lastInteraction.analysis = classifyInteractionTarget(lastInteraction.target);
    }

    const cls = lastInteraction.analysis;
    let anchorSameSiteHijack = false;

    if (cls.hasVisibleAnchor && cls.anchorTarget !== '_blank' && cls.anchorHref) {
      const siteHost = (window.location && window.location.hostname) || '';
      const anchorParsed = parseHttpUrlSafe(cls.anchorHref);
      const anchorHost = anchorParsed ? anchorParsed.hostname : '';
      const anchorSameSite = Boolean(
        siteHost && anchorHost && getRegistrableDomain(siteHost) === getRegistrableDomain(anchorHost)
      );
      if (anchorSameSite && !REDIRECT_PATH_RE.test(anchorParsed.pathname)) {
        const targetParsed = parseHttpUrlSafe(resolvedTargetUrl);
        const targetHost = targetParsed ? targetParsed.hostname : '';
        const targetSameSite = Boolean(
          siteHost && targetHost && getRegistrableDomain(siteHost) === getRegistrableDomain(targetHost)
        );
        if (!targetSameSite) {
          anchorSameSiteHijack = true;
        }
      }
    }

    return {
      hasUserGesture: true,
      hasVisibleAnchor: cls.hasVisibleAnchor,
      clickedInteractive: cls.clickedInteractive,
      isMediaControlClick: cls.isMediaControlClick,
      anchorSameSiteHijack,
      isUserModifier: lastInteraction.isModifier
    };
  }

  let recentPopupTimes = [];

  function evaluateAttempt(resolvedUrl) {
    const now = Date.now();
    recentPopupTimes = recentPopupTimes.filter((t) => now - t < 1500);
    const info = analyzeInteraction(resolvedUrl);
    const isBurst = info.hasUserGesture && (lastInteraction.popupCount >= 1 || recentPopupTimes.length >= 4);

    const decision = evaluatePopupDecision({
      targetUrl: resolvedUrl,
      sourceUrl: window.location ? window.location.href : '',
      mode: cfg.mode,
      fromSubFrame: window.top !== window,
      hasUserGesture: info.hasUserGesture,
      hasVisibleAnchor: info.hasVisibleAnchor,
      clickedInteractive: info.clickedInteractive,
      isMediaControlClick: info.isMediaControlClick,
      anchorSameSiteHijack: info.anchorSameSiteHijack,
      isUserModifier: info.isUserModifier,
      isBurst,
      allowlistedHosts: cfg.allowlistedHosts,
      strictHosts: cfg.strictHosts
    });

    if (!decision.block) {
      const siteHost = (window.location && window.location.hostname) || '';
      const targetParsed = parseHttpUrlSafe(resolvedUrl);
      const targetHost = targetParsed ? targetParsed.hostname : '';
      const sameSite = Boolean(
        siteHost && targetHost && getRegistrableDomain(siteHost) === getRegistrableDomain(targetHost)
      );
      if (!sameSite) {
        if (info.hasUserGesture) lastInteraction.popupCount += 1;
        recentPopupTimes.push(now);
      }
    }

    return decision;
  }

  if (typeof window.open === 'function') {
    const origOpen = window.open;
    window.open = function (url) {
      if (!cfg.enabled) {
        return origOpen.apply(this, arguments);
      }

      const resolvedUrl = resolveUrl(typeof url === 'string' ? url : '');
      const decision = evaluateAttempt(resolvedUrl);

      if (decision.block) {
        reportBlocked(resolvedUrl, 'popup', decision.reason);
        return createDummyWindow(resolvedUrl);
      }

      return origOpen.apply(this, arguments);
    };
  }

  if (typeof HTMLAnchorElement !== 'undefined' && HTMLAnchorElement.prototype) {
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (cfg.enabled && this.target && this.target.toLowerCase() === '_blank') {
        const visible = isElementVisible(this, 0.85);
        if (!visible) {
          const resolvedUrl = resolveUrl(this.getAttribute('href') || this.href || '');
          const decision = evaluateAttempt(resolvedUrl);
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
        const decision = evaluateAttempt(resolvedUrl);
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
      if (cfg.enabled && !siteAllowlisted) {
        return;
      }
      if (typeof origBlur === 'function') {
        return origBlur.apply(this, arguments);
      }
    };
  } catch (_) {}
})();
