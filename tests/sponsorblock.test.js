'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const core = require(path.join(ROOT, 'src', 'sponsorblock-core.js'));

const {
  SPONSOR_CATEGORIES,
  getDefaultCategorySettings,
  extractVideoId,
  sha256Hex,
  getHashPrefix,
  buildSkipSegmentsUrl,
  extractChaptersFromPayload,
  detectSponsorChapters,
  mergeSponsorSources,
  normalizeSegments,
  findActiveSegment,
  calculateSegmentBarLayout,
  formatTime,
  formatTimeSaved
} = core;

test('1. extractVideoId parses watch, shorts, live, embed, and youtu.be URLs', () => {
  assert.equal(extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://m.youtube.com/watch?t=12&v=dQw4w9WgXcQ&ab=1'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://www.youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.equal(extractVideoId('https://www.youtube.com/live/12345678901?feature=share'), '12345678901');
  assert.equal(extractVideoId('https://www.youtube.com/embed/XYZ-_123456'), 'XYZ-_123456');
  assert.equal(extractVideoId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');

  assert.equal(extractVideoId('https://www.youtube.com/'), null);
  assert.equal(extractVideoId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(extractVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractVideoId(''), null);
});

test('2. sha256Hex and getHashPrefix match Node crypto SHA-256', async () => {
  const expected = crypto.createHash('sha256').update('dQw4w9WgXcQ').digest('hex');
  const actual = await sha256Hex('dQw4w9WgXcQ');
  assert.equal(actual, expected);

  const prefix = await getHashPrefix('dQw4w9WgXcQ', 4);
  assert.equal(prefix, expected.slice(0, 4));
  assert.equal(prefix.length, 4);
});

test('3. buildSkipSegmentsUrl encodes categories and actionTypes cleanly', () => {
  const url = buildSkipSegmentsUrl('abcd');
  assert.ok(url.startsWith('https://sponsor.ajay.app/api/skipSegments/abcd?'));
  const parsed = new URL(url);
  const cats = JSON.parse(parsed.searchParams.get('categories'));
  const actions = JSON.parse(parsed.searchParams.get('actionTypes'));
  assert.ok(cats.includes('sponsor'));
  assert.ok(cats.includes('poi_highlight'));
  assert.deepEqual(actions, ['skip', 'mute', 'poi']);
});

test('4. normalizeSegments filters disabled categories, extracts POI, sorts, and merges overlaps', () => {
  const enabled = { ...getDefaultCategorySettings(), outro: false };
  const raw = [
    { UUID: 'u-outro', category: 'outro', actionType: 'skip', segment: [180, 200] },
    { UUID: 'u-poi', category: 'poi_highlight', actionType: 'poi', segment: [95.5, 95.5] },
    { UUID: 'u-sp2', category: 'sponsor', actionType: 'skip', segment: [28, 45] },
    { UUID: 'u-sp1', category: 'sponsor', actionType: 'skip', segment: [10, 30] },
    { UUID: 'u-mute', category: 'selfpromo', actionType: 'mute', segment: [29, 40] },
    { UUID: 'u-tiny', category: 'sponsor', actionType: 'skip', segment: [5, 5.05] }
  ];

  const { segments, highlights } = normalizeSegments(raw, enabled);
  assert.equal(highlights.length, 1);
  assert.equal(highlights[0].time, 95.5);

  assert.equal(segments.length, 2);
  assert.equal(segments[0].actionType, 'skip');
  assert.equal(segments[0].start, 10);
  assert.equal(segments[0].end, 45);
  assert.deepEqual(segments[0].uuids, ['u-sp1', 'u-sp2']);

  assert.equal(segments[1].actionType, 'mute');
  assert.equal(segments[1].start, 29);
  assert.equal(segments[1].end, 40);
});

test('5. findActiveSegment matches active segment and respects skipped/unskipped sets', () => {
  const segs = [
    { uuid: 's1', start: 10, end: 25 },
    { uuid: 's2', start: 50, end: 70 }
  ];

  assert.equal(findActiveSegment(segs, 5, new Set(), new Set()), null);
  assert.equal(findActiveSegment(segs, 10.2, new Set(), new Set()).uuid, 's1');
  assert.equal(findActiveSegment(segs, 24.9, new Set(), new Set()), null);
  assert.equal(findActiveSegment(segs, 12, new Set(['s1']), new Set()), null);
  assert.equal(findActiveSegment(segs, 55, new Set(['s1']), new Set(['s2'])), null);
  assert.equal(findActiveSegment(segs, 55, new Set(['s1']), new Set()).uuid, 's2');
});

test('6. calculateSegmentBarLayout computes clamped percentages for segments and POI', () => {
  const layout = calculateSegmentBarLayout(
    [{ uuid: 's1', category: 'sponsor', label: 'Sponsor', short: 'Sponsor', color: '#00e676', source: 'chapter', start: 20, end: 40 }],
    [{ uuid: 'p1', time: 100, label: 'Highlight', color: '#facc15' }],
    200
  );

  assert.equal(layout.length, 2);
  assert.equal(layout[0].type, 'range');
  assert.equal(layout[0].leftPct, 10);
  assert.equal(layout[0].widthPct, 10);
  assert.equal(layout[0].source, 'chapter');
  assert.equal(layout[1].type, 'poi');
  assert.equal(layout[1].leftPct, 50);

  assert.deepEqual(calculateSegmentBarLayout([], [], 0), []);
});

test('7. formatTime and formatTimeSaved produce crisp readable labels', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3661), '1:01:01');

  assert.equal(formatTimeSaved(0), '0s');
  assert.equal(formatTimeSaved(42), '42s');
  assert.equal(formatTimeSaved(750), '12m 30s');
  assert.equal(formatTimeSaved(3660), '1h 1m');
  assert.equal(formatTimeSaved(93600), '1d 2h');
  assert.equal(Object.keys(SPONSOR_CATEGORIES).length, 8);
});

test('8. extractChaptersFromPayload & detectSponsorChapters catch "Health investment sponsor" and merge cleanly', () => {
  const ytData = {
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
                        { chapterRenderer: { title: { simpleText: 'Intro' }, timeRangeStartMillis: '0' } },
                        { chapterRenderer: { title: { simpleText: 'Main Story' }, timeRangeStartMillis: '45000' } },
                        { chapterRenderer: { title: { simpleText: 'Health investment sponsor' }, timeRangeStartMillis: '330000' } },
                        { chapterRenderer: { title: { simpleText: 'Deep Dive' }, timeRangeStartMillis: '405000' } }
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
  };

  const chapters = extractChaptersFromPayload(ytData);
  assert.equal(chapters.length, 4);
  assert.equal(chapters[2].title, 'Health investment sponsor');
  assert.equal(chapters[2].start, 330);

  const detected = detectSponsorChapters(chapters, 1530);
  assert.equal(detected.length, 2);
  assert.equal(detected[0].category, 'intro');
  assert.deepEqual(detected[0].segment, [0, 45]);
  assert.equal(detected[1].category, 'sponsor');
  assert.deepEqual(detected[1].segment, [330, 405]);
  assert.equal(detected[1].source, 'chapter');

  // If SponsorBlock already covers [0, 45] intro, mergeSponsorSources deduplicates it while keeping unique chapter sponsor!
  const sb = [{ UUID: 'sb-intro', category: 'intro', actionType: 'skip', segment: [0, 44] }];
  const merged = mergeSponsorSources(sb, detected);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].source, 'sponsorblock');
  assert.equal(merged[1].category, 'sponsor');
  assert.equal(merged[1].source, 'chapter');

  // Catch explicit "Ad: Skillshare" chapter headings too
  const adCh = detectSponsorChapters(
    [
      { title: 'Overview', start: 0 },
      { title: 'Ad: Skillshare', start: 120 },
      { title: 'Tutorial', start: 185 }
    ],
    600
  );
  assert.equal(adCh.length, 1);
  assert.equal(adCh[0].category, 'sponsor');
  assert.deepEqual(adCh[0].segment, [120, 185]);
});
