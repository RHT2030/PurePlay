'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..');
const sanitizer = require(path.join(ROOT, 'src', 'sanitizer.js'));
const popshieldCore = require(path.join(ROOT, 'src', 'popshield-core.js'));

function buildHeavyYouTubePayload(videoCount = 300) {
  const items = [];
  for (let i = 0; i < videoCount; i++) {
    if (i % 60 === 10) {
      items.push({
        richItemRenderer: {
          content: {
            adSlotRenderer: { adInfo: { id: i } }
          }
        }
      });
    }
    items.push({
      richItemRenderer: {
        content: {
          videoRenderer: {
            videoId: `vid_${i}`,
            title: { runs: [{ text: `Sample Organic Video #${i}` }, { text: ' — Full HD' }] },
            thumbnail: {
              thumbnails: [
                { url: `https://i.ytimg.com/vi/vid_${i}/hqdefault.jpg`, width: 480, height: 360 },
                { url: `https://i.ytimg.com/vi/vid_${i}/maxresdefault.jpg`, width: 1280, height: 720 }
              ]
            },
            accessibility: { accessibilityData: { label: `Sample Organic Video #${i} 10 minutes` } },
            trackingParams: 'CAAQu2kiEwj1234567890abcdef',
            navigationEndpoint: {
              clickTrackingParams: 'CAEQl8sGGAAiEwi',
              commandMetadata: { webCommandMetadata: { url: `/watch?v=vid_${i}` } },
              watchEndpoint: { videoId: `vid_${i}` }
            },
            badges: [{ metadataBadgeRenderer: { label: '4K' } }]
          }
        }
      }
    });
  }

  return {
    responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'p', value: '1' }] }] },
    streamingData: {
      formats: Array.from({ length: 12 }, (_, idx) => ({ itag: idx + 18, url: `https://rr1.googlevideo.com/${idx}` })),
      adaptiveFormats: Array.from({ length: 24 }, (_, idx) => ({ itag: idx + 134, url: `https://rr2.googlevideo.com/${idx}` }))
    },
    videoDetails: { videoId: 'main1234567', channelId: 'UC_MAIN', author: 'Creator', lengthSeconds: '1500' },
    adPlacements: [{ adPlacementRenderer: { id: 1 } }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    auxiliaryUi: {
      messageRenderers: {
        enforcementMessageViewModel: { text: 'Block warning' }
      }
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                richGridRenderer: {
                  contents: items
                }
              }
            }
          }
        ]
      }
    }
  };
}

test('1. Benchmark sanitizePayload on 10,000+ node YouTube payload (< 30ms)', () => {
  const payload = buildHeavyYouTubePayload(450);

  // Warmup JIT
  sanitizer.sanitizePayload(buildHeavyYouTubePayload(60));

  const t0 = performance.now();
  const res = sanitizer.sanitizePayload(payload);
  const elapsed = performance.now() - t0;

  console.log(`  [perf] sanitizePayload (450 video tiles, ~10k+ nodes): ${elapsed.toFixed(2)} ms`);
  assert.equal(res.modified, true);
  assert.equal(payload.adPlacements, undefined);
  assert.equal(payload.playerAds, undefined);
  assert.equal(payload.auxiliaryUi.messageRenderers.enforcementMessageViewModel, undefined);
  const grid = payload.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
  assert.equal(grid.length, 450);
  assert.ok(elapsed < 30, `Expected < 30ms, got ${elapsed.toFixed(2)}ms`);
});

test('2. Benchmark sanitizeJsonText on 500 KB clean JSON string (< 15ms)', () => {
  const cleanPayload = {
    videoDetails: { title: 'Clean Video' },
    items: Array.from({ length: 4000 }, (_, i) => ({
      id: i,
      label: 'Organic recommendation entry with metadata and clean fields',
      url: `https://www.youtube.com/watch?v=clean_${i}`
    }))
  };
  const cleanText = JSON.stringify(cleanPayload);
  assert.ok(cleanText.length > 500_000, `Expected >500KB, got ${cleanText.length}`);

  const t0 = performance.now();
  const res = sanitizer.sanitizeJsonText(cleanText);
  const elapsed = performance.now() - t0;

  console.log(`  [perf] sanitizeJsonText (${(cleanText.length / 1024).toFixed(0)} KB clean): ${elapsed.toFixed(2)} ms`);
  assert.equal(res.modified, false);
  assert.equal(res.text, cleanText);
  assert.ok(elapsed < 15, `Expected < 15ms, got ${elapsed.toFixed(2)}ms`);
});

test('3. Benchmark 10,000 evaluatePopupDecision calls (< 100ms)', () => {
  const samples = [
    { targetUrl: 'https://popads.net/afu.php?zoneid=1', sourceUrl: 'https://stream.example/watch/1', mode: 'smart', hasVisibleAnchor: false },
    { targetUrl: 'https://imdb.com/title/tt123', sourceUrl: 'https://stream.example/watch/1', mode: 'smart', hasVisibleAnchor: true },
    { targetUrl: 'https://accounts.google.com/o/oauth2/auth', sourceUrl: 'https://stream.example/watch/1', mode: 'strict', hasVisibleAnchor: false }
  ];

  // Warmup
  for (let i = 0; i < 200; i++) popshieldCore.evaluatePopupDecision(samples[i % 3]);

  const t0 = performance.now();
  for (let i = 0; i < 10_000; i++) {
    popshieldCore.evaluatePopupDecision(samples[i % 3]);
  }
  const elapsed = performance.now() - t0;

  console.log(`  [perf] evaluatePopupDecision (10,000 calls): ${elapsed.toFixed(2)} ms`);
  assert.ok(elapsed < 100, `Expected < 100ms, got ${elapsed.toFixed(2)}ms`);
});

test('4. Static regression checks confirm zero-polling & low-overhead architecture', () => {
  const sbSrc = fs.readFileSync(path.join(ROOT, 'src', 'sponsorblock.js'), 'utf8');
  assert.equal(sbSrc.includes('250)'), false, 'Must not run permanent 250ms polling interval');
  assert.ok(sbSrc.includes('scheduleNextSegment'), 'Must use precision single-shot scheduleNextSegment');
  assert.ok(
    sbSrc.includes('const durationChanged') && sbSrc.includes('function onVideoPlay()'),
    'onVideoPlay must avoid unconditional reprocessSegments() teardown'
  );

  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src', 'content-bridge.js'), 'utf8');
  assert.ok(bridgeSrc.includes('ytd-popup-container'), 'Must anchor MutationObserver to ytd-popup-container');
  assert.ok(bridgeSrc.includes('queueBlockedCount'), 'Must batch INCREMENT_BLOCKED IPC messages');

  const psMainSrc = fs.readFileSync(path.join(ROOT, 'src', 'popshield-main.js'), 'utf8');
  assert.equal(psMainSrc.includes("'mousedown'"), false, 'Must not attach redundant mousedown listener');

  const bgSrc = fs.readFileSync(path.join(ROOT, 'src', 'background.js'), 'utf8');
  assert.ok(bgSrc.includes('cachedState'), 'Must maintain in-memory cachedState');
  assert.ok(bgSrc.includes('flushStats'), 'Must debounce storage writes with flushStats');
  assert.ok(bgSrc.includes('evaluateNavigationTarget'), 'Background tab killer must use evaluateNavigationTarget');

  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'popshield-ui.css')), false, 'popshield-ui.css should be removed');
});
