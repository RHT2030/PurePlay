'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const ps = require(path.join(ROOT, 'src', 'popshield-core.js'));

const {
  getRegistrableDomain,
  isAdPopupUrl,
  isTrustedAuthUrl,
  evaluatePopupDecision,
  evaluateNavigationTarget,
  isSuspiciousOverlayMetrics
} = ps;

test('1. getRegistrableDomain handles subdomains, trailing dots, and multi-part TLDs', () => {
  assert.equal(getRegistrableDomain('cdn.stream.example.com'), 'example.com');
  assert.equal(getRegistrableDomain('cdn.stream.example.com.'), 'example.com');
  assert.equal(getRegistrableDomain('video.player.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(getRegistrableDomain('localhost'), 'localhost');
});

test('2. isAdPopupUrl and isTrustedAuthUrl identify ad networks without breaking normal redirect scripts', () => {
  assert.equal(isAdPopupUrl('https://cdn.popads.net/pop.js'), true);
  assert.equal(isAdPopupUrl('https://serve.exoclick.com/click?zoneid=123'), true);
  assert.equal(isAdPopupUrl('https://track.example.org/afu.php?zoneid=99'), true);
  assert.equal(isAdPopupUrl('https://example.org/redirect.php?url=https://docs.example.org'), false);
  assert.equal(isAdPopupUrl('https://streamingsite.org/watch/movie-1'), false);
  assert.equal(isAdPopupUrl('http://localhost:3000/dashboard'), false);

  assert.equal(isTrustedAuthUrl('https://accounts.google.com/o/oauth2/v2/auth'), true);
  assert.equal(isTrustedAuthUrl('https://checkout.stripe.com/pay/cs_123'), true);
  assert.equal(isTrustedAuthUrl('https://example.org/oauth/authorize'), true);
});

test('3. evaluatePopupDecision allows legitimate buttons/links/iframes while blocking streaming hijacks & bursts', () => {
  // Hijacked click (non-interactive surface, no visible anchor) to cross-origin site -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://random-casino-promo.xyz/offer',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: false,
      hasVisibleAnchor: false,
      clickedInteractive: false,
      isUserModifier: false
    }),
    { block: true, reason: 'hijacked-click' }
  );

  // Media / <video> click opening cross-site popup -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://external-promo.xyz/offer',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      isMediaControlClick: true,
      hasUserGesture: true
    }),
    { block: true, reason: 'media-hijack' }
  );

  // Same-site non-_blank anchor hijacked to external site -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://casino-redirect.xyz/win',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      hasVisibleAnchor: true,
      clickedInteractive: true,
      anchorSameSiteHijack: true
    }),
    { block: true, reason: 'hijacked-click' }
  );

  // Unsolicited background script popup (no recent user gesture) -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://random-site.xyz/pop',
      sourceUrl: 'https://normal-site.org/article',
      mode: 'smart',
      hasUserGesture: false
    }),
    { block: true, reason: 'no-user-gesture' }
  );

  // Popup burst (>=2 cross-site popups on same click) -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://second-tab.example/landing',
      sourceUrl: 'https://normal-site.org/app',
      mode: 'smart',
      clickedInteractive: true,
      isBurst: true
    }),
    { block: true, reason: 'popup-burst' }
  );

  // Known popunder network even on interactive button -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://go.adsterra.com/banner',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: false,
      hasVisibleAnchor: true,
      clickedInteractive: true
    }),
    { block: true, reason: 'ad-network' }
  );

  // Hijacked iframe background click (no visible control) -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://other-site.net/landing',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: true,
      hasVisibleAnchor: false,
      clickedInteractive: false
    }),
    { block: true, reason: 'iframe-hijacked-popup' }
  );

  // Legitimate interactive button / link inside iframe in smart mode -> ALLOW
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://docs.example.org/help',
      sourceUrl: 'https://app.example.com/workspace',
      mode: 'smart',
      fromSubFrame: true,
      clickedInteractive: true
    }),
    { block: false, reason: 'interactive-control' }
  );

  // Legitimate button triggering cross-site window.open -> ALLOW
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://partner-checkout.example.com/order',
      sourceUrl: 'https://shop.example.org/cart',
      mode: 'smart',
      clickedInteractive: true
    }),
    { block: false, reason: 'interactive-control' }
  );

  // Strict mode blocks cross-site even with visible anchor
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://external-site.com/page',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict',
      hasVisibleAnchor: true,
      clickedInteractive: true
    }),
    { block: true, reason: 'strict-mode' }
  );

  // Legitimate visible link in smart mode -> ALLOW
  assert.equal(
    evaluatePopupDecision({
      targetUrl: 'https://imdb.com/title/tt1234567',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      hasVisibleAnchor: true
    }).block,
    false
  );

  // Trusted OAuth popup -> ALLOW even in strict mode
  assert.equal(
    evaluatePopupDecision({
      targetUrl: 'https://accounts.google.com/signin/oauth',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict',
      hasVisibleAnchor: false
    }).block,
    false
  );

  // User Ctrl+Click / Middle Click -> ALLOW
  assert.equal(
    evaluatePopupDecision({
      targetUrl: 'https://external-site.com/page',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict',
      isUserModifier: true
    }).block,
    false
  );

  // Allowlisted site -> ALLOW
  assert.equal(
    evaluatePopupDecision({
      targetUrl: 'https://external-site.com/page',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict',
      allowlistedHosts: ['streamingsite.org']
    }).block,
    false
  );
});

test('3b. evaluateNavigationTarget spares normal/iframe/blank tabs in Smart Mode while blocking ads, bursts, and Strict Mode', () => {
  // Normal cross-site link or about:blank initial tab in Smart Mode -> ALLOW
  assert.equal(
    evaluateNavigationTarget({
      targetUrl: '',
      sourceUrl: 'https://news.ycombinator.com/',
      mode: 'smart'
    }).block,
    false
  );
  assert.equal(
    evaluateNavigationTarget({
      targetUrl: 'https://external-article.example.com/post',
      sourceUrl: 'https://news.ycombinator.com/',
      mode: 'smart'
    }).block,
    false
  );

  // Ad network destination -> BLOCK even in Smart Mode
  assert.deepEqual(
    evaluateNavigationTarget({
      targetUrl: 'https://cdn.exoclick.com/landing',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart'
    }),
    { block: true, reason: 'ad-network' }
  );

  // Rapid tab burst -> BLOCK
  assert.deepEqual(
    evaluateNavigationTarget({
      targetUrl: 'https://promo-tab.xyz/offer',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      isBurst: true
    }),
    { block: true, reason: 'popup-burst' }
  );

  // Strict mode blocks cross-site and about:blank, but spares trusted OAuth
  assert.deepEqual(
    evaluateNavigationTarget({
      targetUrl: 'https://external-site.com/page',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict'
    }),
    { block: true, reason: 'strict-mode' }
  );
  assert.equal(
    evaluateNavigationTarget({
      targetUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict'
    }).block,
    false
  );
});

test('4. isSuspiciousOverlayMetrics detects invisible traps without flagging real controls or card links', () => {
  assert.equal(
    isSuspiciousOverlayMetrics({
      isInteractiveControl: false,
      isFixedOrAbs: true,
      coverageRatio: 0.9,
      coversMedia: true,
      opacity: 0,
      bgAlpha: 0,
      hasText: false
    }),
    true
  );

  // Stretched-link same-site card overlay -> NOT suspicious
  assert.equal(
    isSuspiciousOverlayMetrics({
      isInteractiveControl: false,
      isFixedOrAbs: true,
      coverageRatio: 0.25,
      coversMedia: false,
      opacity: 1,
      bgAlpha: 0,
      hasText: false,
      isSameSiteAnchor: true
    }),
    false
  );

  // Normal transparent dropdown backdrop (high coverage < 0.75 or normal opacity/zIndex) -> NOT suspicious
  assert.equal(
    isSuspiciousOverlayMetrics({
      isInteractiveControl: false,
      isFixedOrAbs: true,
      coverageRatio: 0.55,
      coversMedia: false,
      opacity: 1,
      bgAlpha: 0,
      hasText: false,
      zIndex: 50
    }),
    false
  );

  // Real visible modal with text and dark backdrop -> NOT suspicious
  assert.equal(
    isSuspiciousOverlayMetrics({
      isInteractiveControl: false,
      isFixedOrAbs: true,
      coverageRatio: 0.5,
      coversMedia: false,
      opacity: 1,
      bgAlpha: 0.85,
      hasText: true
    }),
    false
  );

  // Real <video> element -> NOT suspicious
  assert.equal(
    isSuspiciousOverlayMetrics({
      isInteractiveControl: true,
      isFixedOrAbs: true,
      coverageRatio: 0.9,
      coversMedia: true,
      opacity: 0,
      bgAlpha: 0,
      hasText: false
    }),
    false
  );
});

test('5. vm.runInNewContext integration test for popshield-main.js (allows buttons/links, blocks hijacks/bursts, zero layout on normal clicks)', () => {
  const coreCode = fs.readFileSync(path.join(ROOT, 'src', 'popshield-core.js'), 'utf8');
  const mainCode = fs.readFileSync(path.join(ROOT, 'src', 'popshield-main.js'), 'utf8');

  let nativeOpenCalls = 0;
  let nativeAnchorClicks = 0;
  let nativeBlurCalls = 0;
  let rectCalls = 0;
  let styleCalls = 0;
  const blockedEvents = [];
  const docListeners = new Map();

  function makeEl(tag, opts = {}) {
    return {
      tagName: tag,
      id: opts.id || '',
      className: opts.className || '',
      textContent: opts.textContent || '',
      childElementCount: opts.childElementCount ?? 0,
      isConnected: opts.isConnected !== false,
      parentElement: opts.parentElement || null,
      _attrs: opts.attrs || {},
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
      },
      getBoundingClientRect() {
        rectCalls += 1;
        return opts.rect || { left: 10, top: 10, right: 130, bottom: 50, width: 120, height: 40 };
      },
      querySelector() {
        return null;
      }
    };
  }

  class MockAnchor {
    constructor(href, target) {
      this._href = href;
      this.href = href;
      this.target = target;
      this.isConnected = false;
    }
    getAttribute(name) {
      return name === 'href' ? this._href : null;
    }
  }
  MockAnchor.prototype.click = function () {
    nativeAnchorClicks += 1;
  };

  class MockForm {
    constructor(action, target) {
      this.action = action;
      this.target = target;
    }
    getAttribute(name) {
      return name === 'action' ? this.action : null;
    }
  }
  MockForm.prototype.submit = function () {};

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const sandbox = {
    Object,
    Array,
    Set,
    Map,
    URL,
    String,
    Number,
    Boolean,
    Date,
    Math,
    HTMLAnchorElement: MockAnchor,
    HTMLFormElement: MockForm,
    CustomEvent: MockCustomEvent,
    location: {
      href: 'https://free-stream-example.com/movie/123',
      hostname: 'free-stream-example.com'
    },
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: {
      getItem: () => null,
      setItem: () => {}
    },
    getComputedStyle() {
      styleCalls += 1;
      return {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        position: 'static',
        backgroundColor: 'rgb(10, 20, 30)',
        cursor: 'pointer',
        zIndex: '1'
      };
    },
    document: {
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      querySelectorAll: () => []
    },
    addEventListener: () => {},
    dispatchEvent(evt) {
      if (evt.type === 'zf:ps-blocked') blockedEvents.push(evt.detail);
      return true;
    },
    open() {
      nativeOpenCalls += 1;
      return { real: true };
    },
    blur() {
      nativeBlurCalls += 1;
    }
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(coreCode, ctx);
  vm.runInContext(mainCode, ctx);

  function fireClick(target) {
    for (const type of ['pointerdown', 'click']) {
      for (const fn of docListeners.get(type) || []) {
        fn({ type, target, isTrusted: true, ctrlKey: false, metaKey: false, shiftKey: false, button: 0 });
      }
    }
  }

  // A. Normal click on a standard button (without calling window.open) must perform ZERO layout/style reads!
  const normalBtn = makeEl('BUTTON', { textContent: 'Submit Form' });
  const emptyBox = makeEl('DIV', { textContent: '', childElementCount: 1, parentElement: null });
  rectCalls = 0;
  styleCalls = 0;
  fireClick(normalBtn);
  fireClick(emptyBox);
  assert.equal(rectCalls, 0, 'Ordinary clicks must not call getBoundingClientRect()');
  assert.equal(styleCalls, 0, 'Ordinary clicks must not call getComputedStyle()');

  // B. Clicking a normal button and opening a legitimate cross-site tab via window.open OR detached <a>.click() -> ALLOWED!
  fireClick(normalBtn);
  const realWin = vm.runInContext('window.open("https://partner-docs.example.org/guide", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 1);
  assert.equal(realWin.real, true);

  // C. A 2nd popup from the SAME click -> BLOCKED as popup-burst!
  const burstWin = vm.runInContext('window.open("https://extra-promo.example.net/offer", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 1);
  assert.equal(burstWin.closed, false);

  // D. Clicking a button triggering a detached <a target="_blank">.click() -> ALLOWED!
  const exportBtn = makeEl('BUTTON', { textContent: 'Export PDF' });
  fireClick(exportBtn);
  vm.runInContext('new HTMLAnchorElement("https://cdn.example.org/report.pdf", "_blank").click()', ctx);
  assert.equal(nativeAnchorClicks, 1);

  // D2. Clicking a hash button-link (<a href="#">) triggering cross-site window.open -> ALLOWED!
  const hashBtn = makeEl('A', { textContent: 'Open App', attrs: { href: '#' } });
  fireClick(hashBtn);
  const hashWin = vm.runInContext('window.open("https://app.partner.example.org/launch", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 2);
  assert.equal(hashWin.real, true);

  // E. Clicking a <video> surface that triggers window.open -> BLOCKED as media-hijack!
  const videoEl = makeEl('VIDEO', {});
  fireClick(videoEl);
  const videoHijack = vm.runInContext('window.open("https://casino-hijack.xyz/play", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 2);
  assert.equal(videoHijack.closed, false);

  // F. Detached <a target="_blank">.click() from a <video> click -> BLOCKED!
  vm.runInContext('new HTMLAnchorElement("https://evil-pop.xyz/ad", "_blank").click()', ctx);
  assert.equal(nativeAnchorClicks, 1);

  // G. Known ad network even on a button -> BLOCKED!
  fireClick(normalBtn);
  vm.runInContext('window.open("https://popads.net/afu.php?zoneid=99", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 2);

  // H. window.blur() popunder attempt -> neutralized
  vm.runInContext('window.blur()', ctx);
  assert.equal(nativeBlurCalls, 0);

  assert.equal(blockedEvents.length, 4);
  assert.equal(blockedEvents[0].reason, 'popup-burst');
  assert.equal(blockedEvents[1].reason, 'media-hijack');
  assert.equal(blockedEvents[2].kind, 'synthetic-link');
  assert.equal(blockedEvents[3].reason, 'ad-network');
});
