(function (rootScope) {
  'use strict';

  const POP_AD_DOMAINS = new Set([
    'popads.net',
    'popcash.net',
    'propellerads.com',
    'onclickalgo.com',
    'onclickmax.com',
    'onclickperformance.com',
    'exoclick.com',
    'exosrv.com',
    'realsrv.com',
    'adsterra.com',
    'highperformanceformat.com',
    'topcreativeformat.com',
    'profitablegatecpm.com',
    'effectivegatecpm.com',
    'hilltopads.net',
    'clickadu.com',
    'admaven.com',
    'monetag.com',
    'juicyads.com',
    'trafficjunky.com',
    'trafficstars.com',
    'tsyndicate.com',
    'adcash.com',
    'acscdn.com',
    'alwingulla.com',
    'pemsrv.com',
    'pushame.com',
    'adskeeper.com',
    'mgid.com',
    'revcontent.com',
    'bidvertiser.com',
    'doubleclick.net',
    'googlesyndication.com',
    'googleadservices.com'
  ]);

  const TRUSTED_AUTH_DOMAINS = new Set([
    'google.com',
    'microsoftonline.com',
    'live.com',
    'apple.com',
    'github.com',
    'paypal.com',
    'stripe.com',
    'auth0.com',
    'okta.com',
    'discord.com',
    'twitch.tv',
    'youtube.com'
  ]);

  const MULTI_PART_TLDS = new Set([
    'co.uk',
    'org.uk',
    'ac.uk',
    'com.au',
    'net.au',
    'co.jp',
    'com.br',
    'com.in',
    'co.in',
    'com.mx',
    'co.za'
  ]);

  const AD_URL_PATTERNS = [
    /\/(afu|pop|popunder|click|redirect|out|go)\.php(\?|$)/i,
    /[?&](zoneid|clickid|popunder|ad_id|pubid|bannerid)=/i,
    /\/popunder\//i,
    /\/adclick/i
  ];

  const OAUTH_PATH_RE = /\/(oauth2?|authorize|signin|login|auth\/callback)\b/i;
  const SIMPLE_HTTP_URL_RE = /^https?:\/\/([a-z0-9.-]+)(\/[^?#]*)?(?:[?#].*)?$/i;

  function safeParseUrl(url, baseUrl) {
    if (typeof url !== 'string' || !url.trim()) return null;
    const trimmed = url.trim();
    if (/^(about:blank|javascript:|data:)/i.test(trimmed)) return null;
    const fast = SIMPLE_HTTP_URL_RE.exec(trimmed);
    if (fast) {
      return { hostname: fast[1], pathname: fast[2] || '/' };
    }
    try {
      return baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    } catch (_) {
      return null;
    }
  }

  /**
   * Extracts registrable eTLD+1 domain (handling common multi-part suffixes).
   */
  function getRegistrableDomain(hostname) {
    if (typeof hostname !== 'string' || !hostname.trim()) return '';
    const clean = hostname.trim().toLowerCase().replace(/\.$/, '');
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return clean;
    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  }

  function isHostMatch(hostname, domainSet) {
    if (!hostname || !domainSet) return false;
    let host = hostname.toLowerCase();
    if (domainSet.has(host)) return true;
    let dot = host.indexOf('.');
    while (dot !== -1) {
      host = host.slice(dot + 1);
      if (domainSet.has(host)) return true;
      dot = host.indexOf('.');
    }
    return false;
  }

  function isHostInList(hostname, hostList) {
    if (!hostname || !Array.isArray(hostList) || hostList.length === 0) return false;
    const host = hostname.toLowerCase();
    const reg = getRegistrableDomain(host);
    for (let i = 0; i < hostList.length; i++) {
      const entry = String(hostList[i] || '').trim().toLowerCase();
      if (!entry) continue;
      if (host === entry || host.endsWith(`.${entry}`) || reg === entry) {
        return true;
      }
    }
    return false;
  }

  function isAdPopupUrlParsed(url, parsed) {
    if (parsed && isHostMatch(parsed.hostname, POP_AD_DOMAINS)) {
      return true;
    }
    if (typeof url === 'string') {
      for (let i = 0; i < AD_URL_PATTERNS.length; i++) {
        if (AD_URL_PATTERNS[i].test(url)) return true;
      }
    }
    return false;
  }

  function isAdPopupUrl(url, baseUrl) {
    return isAdPopupUrlParsed(url, safeParseUrl(url, baseUrl));
  }

  function isTrustedAuthUrlParsed(parsed) {
    if (!parsed) return false;
    if (isHostMatch(parsed.hostname, TRUSTED_AUTH_DOMAINS)) return true;
    if (OAUTH_PATH_RE.test(parsed.pathname)) return true;
    return false;
  }

  function isTrustedAuthUrl(url, baseUrl) {
    return isTrustedAuthUrlParsed(safeParseUrl(url, baseUrl));
  }

  /**
   * Decides whether a popup/tab navigation should be blocked or allowed.
   */
  function evaluatePopupDecision(ctx) {
    const opts = ctx || {};
    const rawTarget = typeof opts.targetUrl === 'string' ? opts.targetUrl.trim() : '';
    const rawSource = typeof opts.sourceUrl === 'string' ? opts.sourceUrl.trim() : '';

    const sourceParsed = safeParseUrl(rawSource);
    const sourceHost = sourceParsed ? sourceParsed.hostname.toLowerCase() : '';
    const targetParsed = safeParseUrl(rawTarget, rawSource || undefined);
    const targetHost = targetParsed ? targetParsed.hostname.toLowerCase() : '';

    if (isHostInList(sourceHost, opts.allowlistedHosts)) {
      return { block: false, reason: 'site-allowlisted' };
    }

    if (opts.isUserModifier) {
      return { block: false, reason: 'user-modifier' };
    }

    if (isTrustedAuthUrlParsed(targetParsed)) {
      return { block: false, reason: 'trusted-auth' };
    }

    if (isAdPopupUrlParsed(rawTarget, targetParsed)) {
      return { block: true, reason: 'ad-network' };
    }

    const effectiveStrict =
      opts.mode === 'strict' || isHostInList(sourceHost, opts.strictHosts);

    const sameSite = Boolean(
      sourceHost &&
        targetHost &&
        getRegistrableDomain(sourceHost) === getRegistrableDomain(targetHost)
    );

    const isBlankOrEmpty = !rawTarget || /^about:blank/i.test(rawTarget);

    if (effectiveStrict) {
      if (!sameSite || isBlankOrEmpty) {
        return { block: true, reason: 'strict-mode' };
      }
      return { block: false, reason: 'same-site' };
    }

    // Smart mode
    if (opts.fromSubFrame && !sameSite) {
      return { block: true, reason: 'iframe-cross-site-popup' };
    }

    if (!opts.hasVisibleAnchor && (!sameSite || isBlankOrEmpty)) {
      return { block: true, reason: 'hijacked-click' };
    }

    return { block: false, reason: 'visible-link' };
  }

  /**
   * Pure heuristic for transparent clickjacking overlays placed over pages or video players.
   */
  function isSuspiciousOverlayMetrics(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.isInteractiveControl) return false;
    if (!m.isFixedOrAbs) return false;
    const covers = Number(m.coverageRatio) >= 0.4 || Boolean(m.coversMedia);
    if (!covers) return false;
    const invisible =
      Number(m.opacity) <= 0.08 || (Number(m.bgAlpha) <= 0.05 && !m.hasText);
    return invisible;
  }

  const api = {
    POP_AD_DOMAINS,
    TRUSTED_AUTH_DOMAINS,
    AD_URL_PATTERNS,
    getRegistrableDomain,
    isHostMatch,
    isHostInList,
    isAdPopupUrl,
    isTrustedAuthUrl,
    evaluatePopupDecision,
    isSuspiciousOverlayMetrics
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (rootScope && typeof rootScope === 'object') {
    try {
      Object.defineProperty(rootScope, '__zfPopShieldCore', {
        value: api,
        configurable: true,
        writable: false,
        enumerable: false
      });
    } catch (_) {
      rootScope.__zfPopShieldCore = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
