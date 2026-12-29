'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const sanitizer = require(path.join(ROOT, 'src', 'sanitizer.js'));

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

test('1. sanitizePayload strips player ad keys while preserving playback data', () => {
  const payload = {
    playabilityStatus: { status: 'OK' },
    streamingData: { formats: [{ itag: 18 }] },
    videoDetails: { videoId: 'abc123', title: 'Organic Video' },
    playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback' } },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [] } },
    adPlacements: [{ adPlacementRenderer: { config: {} } }, { adPlacementRenderer: { config: {} } }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    adSlots: [{ adSlotRenderer: {} }],
    adBreakHeartbeatParams: 'heartbeat_token',
    adBreakParams: 'break_params',
    companionSlots: [{ companionSlotRenderer: {} }]
  };

  const res = sanitizePayload(payload);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 7);

  for (const key of ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams', 'adBreakParams', 'companionSlots']) {
    assert.equal(Object.prototype.hasOwnProperty.call(payload, key), false);
  }

  assert.deepEqual(payload.playabilityStatus, { status: 'OK' });
  assert.deepEqual(payload.streamingData, { formats: [{ itag: 18 }] });
  assert.deepEqual(payload.videoDetails, { videoId: 'abc123', title: 'Organic Video' });
  assert.ok(payload.playbackTracking);
  assert.ok(payload.captions);
});

test('2. sanitizePayload strips enforcementMessageViewModel and bkaEnforcementMessageViewModel', () => {
  const payload = {
    auxiliaryUi: {
      messageRenderers: {
        enforcementMessageViewModel: { text: 'Ad blockers violate ToS' },
        bkaEnforcementMessageViewModel: { text: 'Allow ads' },
        keepMe: { ok: true }
      }
    },
    videoDetails: { videoId: 'xyz' }
  };

  const res = sanitizePayload(payload);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 2);
  assert.equal(payload.auxiliaryUi.messageRenderers.enforcementMessageViewModel, undefined);
  assert.equal(payload.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel, undefined);
  assert.deepEqual(payload.auxiliaryUi.messageRenderers.keepMe, { ok: true });
});

test('3. sanitizePayload strips richItemRenderer ad tiles while preserving organic videoRenderer tiles', () => {
  const payload = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                richGridRenderer: {
                  contents: [
                    { richItemRenderer: { content: { videoRenderer: { videoId: 'v1' } } } },
                    { richItemRenderer: { content: { adSlotRenderer: { adInfo: {} } } } },
                    { richItemRenderer: { content: { videoRenderer: { videoId: 'v2' } } } }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };

  const res = sanitizePayload(payload);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 1);
  const items = payload.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
  assert.equal(items.length, 2);
  assert.equal(items[0].richItemRenderer.content.videoRenderer.videoId, 'v1');
  assert.equal(items[1].richItemRenderer.content.videoRenderer.videoId, 'v2');
});

test('4. sanitizePayload strips promoted/display/banner renderers and engagement-panel-ads', () => {
  const payload = {
    results: [
      { promotedSparklesWebRenderer: { id: 1 } },
      { displayAdRenderer: { id: 2 } },
      { bannerPromoRenderer: { id: 3 } },
      { compactPromotedVideoRenderer: { id: 4 } },
      { videoRenderer: { videoId: 'keep1' } }
    ],
    engagementPanels: [
      { engagementPanelSectionListRenderer: { targetId: 'engagement-panel-ads', content: {} } },
      {
        engagementPanelSectionListRenderer: {
          targetId: 'other-panel',
          content: { adsEngagementPanelContentRenderer: {} }
        }
      },
      { engagementPanelSectionListRenderer: { targetId: 'engagement-panel-comments-section', content: {} } }
    ]
  };

  const res = sanitizePayload(payload);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 6);
  assert.deepEqual(payload.results, [{ videoRenderer: { videoId: 'keep1' } }]);
  assert.equal(payload.engagementPanels.length, 1);
  assert.equal(payload.engagementPanels[0].engagementPanelSectionListRenderer.targetId, 'engagement-panel-comments-section');
});

test('5. sanitizePayload strips Shorts ads with adClientParams while keeping organic Shorts', () => {
  const payload = {
    entries: [
      { command: { reelWatchEndpoint: { videoId: 'short1' } } },
      { command: { reelWatchEndpoint: { videoId: 'adShort', adClientParams: { isAd: true } } } },
      { command: { reelWatchEndpoint: { videoId: 'short2' } } }
    ]
  };

  const res = sanitizePayload(payload);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 1);
  assert.equal(payload.entries.length, 2);
  assert.equal(payload.entries[0].command.reelWatchEndpoint.videoId, 'short1');
  assert.equal(payload.entries[1].command.reelWatchEndpoint.videoId, 'short2');
});

test('6. sanitizePayload strips nested playerResponse inside SPA /watch?pbj=1 arrays', () => {
  const pbjArray = [
    { page: 'watch' },
    {
      playerResponse: {
        adPlacements: [{ adPlacementRenderer: {} }],
        videoDetails: { videoId: 'spaVideo' }
      },
      response: {
        contents: {
          items: [
            { statementBannerRenderer: { text: 'Promo' } },
            { videoRenderer: { videoId: 'rec1' } }
          ]
        }
      }
    }
  ];

  assert.equal(shouldInspectParsedObject(pbjArray), true);
  const res = sanitizePayload(pbjArray);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 2);
  assert.equal(pbjArray[1].playerResponse.adPlacements, undefined);
  assert.equal(pbjArray[1].playerResponse.videoDetails.videoId, 'spaVideo');
  assert.deepEqual(pbjArray[1].response.contents.items, [{ videoRenderer: { videoId: 'rec1' } }]);
});

test('7. sanitizeJsonText fast-paths clean JSON, rewrites ad JSON, and passes through invalid strings', () => {
  const cleanJson = JSON.stringify({ videoDetails: { title: 'Clean' } });
  const cleanRes = sanitizeJsonText(cleanJson);
  assert.equal(cleanRes.modified, false);
  assert.equal(cleanRes.text, cleanJson);

  const adJson = JSON.stringify({
    adPlacements: [{ id: 1 }],
    videoDetails: { title: 'With Ad' }
  });
  const adRes = sanitizeJsonText(adJson);
  assert.equal(adRes.modified, true);
  assert.equal(adRes.removedCount, 1);
  const reparsed = JSON.parse(adRes.text);
  assert.equal(reparsed.adPlacements, undefined);
  assert.equal(reparsed.videoDetails.title, 'With Ad');

  const broken = '{ "adPlacements": [invalid json';
  const brokenRes = sanitizeJsonText(broken);
  assert.equal(brokenRes.modified, false);
  assert.equal(brokenRes.text, broken);
});

test('8. isAdBreakUrl, isYouTubeApiUrl, extractChannelInfo, and isChannelAllowlisted', () => {
  assert.equal(isAdBreakUrl('https://www.youtube.com/youtubei/v1/player/ad_break?key=123'), true);
  assert.equal(isAdBreakUrl('https://www.youtube.com/get_midroll_info?v=abc'), true);
  assert.equal(isAdBreakUrl('https://www.youtube.com/pagead/viewthroughconversion/123'), true);
  assert.equal(isAdBreakUrl('https://www.youtube.com/youtubei/v1/player?key=123'), false);

  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/player?prettyPrint=false'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/next'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/browse'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/search'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/reel/reel_item_watch'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/reel/reel_watch_sequence'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/watch?v=abc&pbj=1'), true);
  assert.equal(isYouTubeApiUrl('https://www.youtube.com/youtubei/v1/player/ad_break'), false);
  assert.equal(isYouTubeApiUrl('https://rr1---sn.googlevideo.com/videoplayback?id=1'), false);

  const ch = extractChannelInfo({ videoDetails: { channelId: 'UC123', author: 'Veritasium' } });
  assert.deepEqual(ch, { channelId: 'UC123', channelName: 'Veritasium' });
  assert.equal(isChannelAllowlisted(ch, [{ id: 'UC123', name: 'Veritasium' }]), true);
  assert.equal(isChannelAllowlisted(ch, [{ id: '', name: 'veritasium' }]), true);
  assert.equal(isChannelAllowlisted(ch, [{ id: 'UC999', name: 'Other' }]), false);
});

test('9. sanitizePayload handles circular object references safely without stack overflow', () => {
  const node = {
    adSlots: [{ id: 1 }],
    videoDetails: { title: 'Cyclic' }
  };
  node.self = node;

  const res = sanitizePayload(node);
  assert.equal(res.modified, true);
  assert.equal(res.removedCount, 1);
  assert.equal(node.adSlots, undefined);
  assert.equal(node.self, node);
});

test('10. vm.runInNewContext integration test for page-patch.js (traps, ytplayer, allowlist, chapters, JSON.parse, fetch)', async () => {
  const sanitizerCode = fs.readFileSync(path.join(ROOT, 'src', 'sanitizer.js'), 'utf8');
  const pagePatchCode = fs.readFileSync(path.join(ROOT, 'src', 'page-patch.js'), 'utf8');
  const nativeJsonParse = JSON.parse;

  const events = [];
  const listeners = new Map();

  class MockResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status || 200;
      this.statusText = init.statusText || 'OK';
      this.headers = init.headers || {};
      this.url = '';
    }
    async json() {
      return nativeJsonParse(this._body);
    }
    async text() {
      return String(this._body);
    }
  }

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const sandbox = {
    Object,
    Array,
    JSON,
    Set,
    Map,
    WeakSet,
    WeakMap,
    Promise,
    String,
    Number,
    Boolean,
    Date,
    Math,
    Response: MockResponse,
    CustomEvent: MockCustomEvent,
    setInterval: () => 1,
    localStorage: {
      getItem: () => null,
      setItem: () => {}
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      events.push(evt);
      const handlers = listeners.get(evt.type) || [];
      for (const h of handlers) h(evt);
      return true;
    },
    fetch: async (url) => {
      const r = new MockResponse('{"adPlacements":[{"x":1}],"videoDetails":{"title":"Fetched","channelId":"UC_OTHER","author":"Other"}}');
      r.url = url;
      return r;
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(sanitizerCode, context);
  vm.runInContext(pagePatchCode, context);

  // Test var ytInitialPlayerResponse setter trap
  vm.runInContext(
    "var ytInitialPlayerResponse = { adPlacements: [{ id: 1 }], videoDetails: { title: 'Test', channelId: 'UC_TEST', author: 'TestCh' } };",
    context
  );
  assert.equal(context.ytInitialPlayerResponse.adPlacements, undefined);
  assert.equal(context.ytInitialPlayerResponse.videoDetails.title, 'Test');

  // Test ytInitialData chapter extraction emitting zf:chapters
  vm.runInContext(
    `var ytInitialData = {
      playerOverlays: {
        playerOverlayRenderer: {
          decoratedPlayerBarRenderer: {
            decoratedPlayerBarRenderer: {
              playerBar: {
                multiMarkersPlayerBarRenderer: {
                  markersMap: [
                    {
                      value: {
                        chapters: [
                          { chapterRenderer: { title: { simpleText: "Intro" }, timeRangeStartMillis: "0" } },
                          { chapterRenderer: { title: { simpleText: "Health investment sponsor" }, timeRangeStartMillis: "345000" } }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      }
    };`,
    context
  );
  const chapterEvents = events.filter((e) => e.type === 'zf:chapters');
  assert.equal(chapterEvents.length, 1);
  assert.equal(chapterEvents[0].detail.chapters[1].title, 'Health investment sponsor');
  assert.equal(chapterEvents[0].detail.chapters[1].start, 345);

  // Test ytplayer trap
  vm.runInContext(
    "var ytplayer = { bootstrapPlayerResponse: { adSlots: [{ id: 9 }], videoDetails: { title: 'Boot' } } };",
    context
  );
  assert.equal(context.ytplayer.bootstrapPlayerResponse.adSlots, undefined);
  assert.equal(context.ytplayer.bootstrapPlayerResponse.videoDetails.title, 'Boot');

  // Test JSON.parse hook
  const parsed = vm.runInContext(
    'JSON.parse(\'{"playerAds":[{"x":1}],"videoDetails":{"title":"Parsed"}}\')',
    context
  );
  assert.equal(parsed.playerAds, undefined);
  assert.equal(parsed.videoDetails.title, 'Parsed');

  // Test ad_break short-circuit in fetch
  const adBreakResp = await vm.runInContext(
    'fetch("https://www.youtube.com/youtubei/v1/player/ad_break?key=1")',
    context
  );
  assert.equal(adBreakResp.status, 200);
  assert.equal(adBreakResp.url, 'https://www.youtube.com/youtubei/v1/player/ad_break?key=1');
  assert.deepEqual(await adBreakResp.json(), {});

  // Test Response.prototype.json sanitization on /youtubei/v1/player
  const playerResp = await vm.runInContext(
    'fetch("https://www.youtube.com/youtubei/v1/player?key=1").then(r => r.json())',
    context
  );
  assert.equal(playerResp.adPlacements, undefined);
  assert.equal(playerResp.videoDetails.title, 'Fetched');

  // Test channel allowlist bypass via zf:config event
  vm.runInContext(
    'window.dispatchEvent(new CustomEvent("zf:config", { detail: { enabled: true, stripPlayerAds: true, allowlistedChannels: [{ id: "UC_ALLOW", name: "FavCreator" }] } }))',
    context
  );
  vm.runInContext(
    "ytInitialPlayerResponse = { adPlacements: [{ id: 99 }], videoDetails: { title: 'CreatorVid', channelId: 'UC_ALLOW', author: 'FavCreator' } };",
    context
  );
  assert.equal(Array.isArray(context.ytInitialPlayerResponse.adPlacements), true);
  assert.equal(context.ytInitialPlayerResponse.adPlacements.length, 1);

  const blockedEvents = events.filter((e) => e.type === 'zf:blocked');
  const channelEvents = events.filter((e) => e.type === 'zf:channel');
  const sources = blockedEvents.map((e) => e.detail.source);
  assert.ok(sources.includes('ytInitialPlayerResponse'));
  assert.ok(sources.includes('ytplayer.bootstrap'));
  assert.ok(sources.includes('JSON.parse'));
  assert.ok(sources.includes('ad_break'));
  assert.ok(sources.includes('fetch-json'));
  assert.ok(channelEvents.some((e) => e.detail.channelId === 'UC_ALLOW'));
  assert.equal(typeof extractChaptersFromPayload, 'function');
});

test('11. Manifest, both DNR rulesets, and PNG icons validate cleanly against PurePlay v4.0 MV3 constraints', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'PurePlay');
  assert.equal(manifest.version, '4.2.0');
  assert.ok(manifest.permissions.includes('webNavigation'));
  assert.ok(manifest.permissions.includes('alarms'));
  assert.ok(manifest.permissions.includes('notifications'));
  assert.ok(manifest.host_permissions.includes('<all_urls>'));
  const allCss = manifest.content_scripts.flatMap((cs) => cs.css || []);
  assert.equal(allCss.includes('src/popshield-ui.css'), false);

  const referencedPaths = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.declarative_net_request.rule_resources.map((r) => r.path),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
  ];

  for (const rel of referencedPaths) {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Missing referenced file: ${rel}`);
  }

  const VALID_RESOURCE_TYPES = new Set([
    'main_frame',
    'sub_frame',
    'stylesheet',
    'script',
    'image',
    'font',
    'object',
    'xmlhttprequest',
    'ping',
    'csp_report',
    'media',
    'websocket',
    'webtransport',
    'webbundle',
    'other'
  ]);

  const expectedRulesets = [
    { file: 'rules/ad-rules.json', minLen: 13 },
    { file: 'rules/popshield-rules.json', minLen: 26 }
  ];

  for (const spec of expectedRulesets) {
    const rules = JSON.parse(fs.readFileSync(path.join(ROOT, spec.file), 'utf8'));
    assert.ok(rules.length >= spec.minLen, `${spec.file} expected at least ${spec.minLen} rules`);
    const seenIds = new Set();

    for (const rule of rules) {
      assert.equal(Number.isInteger(rule.id) && rule.id > 0, true);
      assert.equal(seenIds.has(rule.id), false, `Duplicate rule id in ${spec.file}: ${rule.id}`);
      seenIds.add(rule.id);
      assert.equal(rule.action && rule.action.type, 'block');
      assert.equal(typeof rule.condition?.urlFilter, 'string');
      assert.ok(rule.condition.urlFilter.length > 0);
      assert.ok(Array.isArray(rule.condition.resourceTypes) && rule.condition.resourceTypes.length > 0);
      for (const rt of rule.condition.resourceTypes) {
        assert.notEqual(rt, 'fetch', 'Invalid MV3 resourceType "fetch" must not be used');
        assert.equal(VALID_RESOURCE_TYPES.has(rt), true, `Invalid resourceType: ${rt}`);
      }
    }
  }

  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const size of [16, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon${size}.png`));
    assert.equal(buf.subarray(0, 8).equals(PNG_SIG), true, `icon${size}.png invalid PNG magic`);
    const ihdrType = buf.subarray(12, 16).toString('ascii');
    assert.equal(ihdrType, 'IHDR');
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, size, `icon${size}.png width mismatch`);
    assert.equal(height, size, `icon${size}.png height mismatch`);
  }
});
