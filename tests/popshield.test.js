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
  isSuspiciousOverlayMetrics
} = ps;

test('1. getRegistrableDomain handles subdomains and multi-part TLDs', () => {
  assert.equal(getRegistrableDomain('cdn.stream.example.com'), 'example.com');
  assert.equal(getRegistrableDomain('video.player.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(getRegistrableDomain('localhost'), 'localhost');
});

test('2. isAdPopupUrl and isTrustedAuthUrl identify ad networks and OAuth providers', () => {
  assert.equal(isAdPopupUrl('https://cdn.popads.net/pop.js'), true);
  assert.equal(isAdPopupUrl('https://serve.exoclick.com/click?zoneid=123'), true);
  assert.equal(isAdPopupUrl('https://track.example.org/afu.php?zoneid=99'), true);
  assert.equal(isAdPopupUrl('https://streamingsite.org/watch/movie-1'), false);

  assert.equal(isTrustedAuthUrl('https://accounts.google.com/o/oauth2/v2/auth'), true);
  assert.equal(isTrustedAuthUrl('https://checkout.stripe.com/pay/cs_123'), true);
  assert.equal(isTrustedAuthUrl('https://example.org/oauth/authorize'), true);
});

test('3. evaluatePopupDecision protects against streaming popups while sparing visible links & OAuth', () => {
  // Hijacked click (no visible anchor) to cross-origin site -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://random-casino-promo.xyz/offer',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: false,
      hasVisibleAnchor: false,
      isUserModifier: false
    }),
    { block: true, reason: 'hijacked-click' }
  );

  // Known popunder network even on visible anchor -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://go.adsterra.com/banner',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: false,
      hasVisibleAnchor: true
    }),
    { block: true, reason: 'ad-network' }
  );

  // Cross-origin popup from embedded video iframe -> BLOCK
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://other-site.net/landing',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'smart',
      fromSubFrame: true,
      hasVisibleAnchor: true
    }),
    { block: true, reason: 'iframe-cross-site-popup' }
  );

  // Strict mode blocks cross-site even with visible anchor
  assert.deepEqual(
    evaluatePopupDecision({
      targetUrl: 'https://external-site.com/page',
      sourceUrl: 'https://streamingsite.org/watch/1',
      mode: 'strict',
      hasVisibleAnchor: true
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

test('4. isSuspiciousOverlayMetrics detects invisible clickjacking traps without flagging real controls', () => {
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

test('5. vm.runInNewContext integration test for popshield-main.js', () => {
  const coreCode = fs.readFileSync(path.join(ROOT, 'src', 'popshield-core.js'), 'utf8');
  const mainCode = fs.readFileSync(path.join(ROOT, 'src', 'popshield-main.js'), 'utf8');

  let nativeOpenCalls = 0;
  let nativeAnchorClicks = 0;
  let nativeBlurCalls = 0;
  const blockedEvents = [];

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
    document: {
      addEventListener: () => {}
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

  // 1. Hijacked window.open popup -> blocked & returns safe dummy window
  const dummyWin = vm.runInContext('window.open("https://popads.net/afu.php?zoneid=99", "_blank")', ctx);
  assert.equal(nativeOpenCalls, 0);
  assert.equal(dummyWin.closed, false);
  dummyWin.close();
  assert.equal(dummyWin.closed, true);

  // 2. Hidden detached <a target="_blank">.click() -> suppressed
  vm.runInContext('new HTMLAnchorElement("https://evil-pop.xyz/ad", "_blank").click()', ctx);
  assert.equal(nativeAnchorClicks, 0);

  // 3. window.blur() popunder attempt -> neutralized
  vm.runInContext('window.blur()', ctx);
  assert.equal(nativeBlurCalls, 0);

  assert.equal(blockedEvents.length, 2);
  assert.equal(blockedEvents[0].kind, 'popup');
  assert.equal(blockedEvents[1].kind, 'synthetic-link');
});
