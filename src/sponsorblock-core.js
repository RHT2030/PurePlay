(function (rootScope) {
  'use strict';

  const SPONSOR_CATEGORIES = {
    sponsor: { label: 'Sponsor', short: 'Sponsor', color: '#00e676', defaultEnabled: true },
    selfpromo: { label: 'Unpaid / Self-Promo', short: 'Self-Promo', color: '#ffd600', defaultEnabled: true },
    interaction: { label: 'Interaction Reminder', short: 'Interaction', color: '#e040fb', defaultEnabled: true },
    intro: { label: 'Intro / Intermission', short: 'Intro', color: '#00e5ff', defaultEnabled: true },
    outro: { label: 'Endcards / Outro', short: 'Outro', color: '#448aff', defaultEnabled: false },
    preview: { label: 'Preview / Recap', short: 'Preview', color: '#38bdf8', defaultEnabled: false },
    filler: { label: 'Filler Tangent', short: 'Filler', color: '#c084fc', defaultEnabled: false },
    music_offtopic: { label: 'Non-Music Section', short: 'Non-Music', color: '#ff9100', defaultEnabled: true }
  };

  const POI_CATEGORY = {
    key: 'poi_highlight',
    label: 'Highlight',
    color: '#facc15'
  };

  const ALL_QUERY_CATEGORIES = [...Object.keys(SPONSOR_CATEGORIES), POI_CATEGORY.key];
  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  const CHAPTER_PATTERNS = [
    {
      category: 'sponsor',
      re: /(^\s*ad\s*[:\-–—]|^\s*advertisement\b|\bpaid\s+ad\b|\b(sponsor(ed|ship|s)?|ad\s*read|paid\s*promot\w*|brought\s+to\s+you\s+by|today'?s\s+sponsor|video\s+sponsor|ad\s+segment|sponsored\s+segment|partner\s+segment)\b)/i
    },
    {
      category: 'selfpromo',
      re: /\b(merch(\s+drop|\s+store)?|self[- ]?promo|my\s+course|patreon\s+plug|channel\s+membership)\b/i
    },
    {
      category: 'intro',
      re: /^\s*(intro(duction)?|opening|cold\s*open)\s*$/i
    },
    {
      category: 'outro',
      re: /^\s*(outro|end\s*screen|credits|closing)\s*$/i
    }
  ];

  function getDefaultCategorySettings() {
    const out = {};
    for (const [key, meta] of Object.entries(SPONSOR_CATEGORIES)) {
      out[key] = meta.defaultEnabled;
    }
    return out;
  }

  function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  function readText(titleObj) {
    if (!titleObj) return '';
    if (typeof titleObj === 'string') return titleObj.trim();
    if (typeof titleObj.simpleText === 'string') return titleObj.simpleText.trim();
    if (Array.isArray(titleObj.runs)) {
      return titleObj.runs.map((r) => (r && typeof r.text === 'string' ? r.text : '')).join('').trim();
    }
    return '';
  }

  /**
   * Extracts an 11-character YouTube video ID from watch, shorts, live, embed, or youtu.be URLs.
   */
  function extractVideoId(inputUrl) {
    if (typeof inputUrl !== 'string' || !inputUrl.trim()) return null;
    try {
      const parsed = new URL(inputUrl, 'https://www.youtube.com');
      const host = parsed.hostname.toLowerCase();

      if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
        const seg = parsed.pathname.split('/').filter(Boolean)[0];
        return seg && VIDEO_ID_RE.test(seg) ? seg : null;
      }

      if (host !== 'youtube.com' && !host.endsWith('.youtube.com')) return null;

      const vParam = parsed.searchParams.get('v');
      if (vParam && VIDEO_ID_RE.test(vParam)) {
        return vParam;
      }

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed')) {
        return VIDEO_ID_RE.test(parts[1]) ? parts[1] : null;
      }

      return null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Computes lowercase SHA-256 hex digest using Web Crypto API.
   */
  async function sha256Hex(str) {
    const data = new TextEncoder().encode(String(str));
    const digest = await crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  /**
   * Computes k-anonymity SHA-256 prefix for SponsorBlock API queries.
   */
  async function getHashPrefix(videoId, length = 4) {
    const hex = await sha256Hex(videoId);
    return hex.slice(0, length);
  }

  /**
   * Builds privacy-preserving SponsorBlock skipSegments URL using a hash prefix.
   */
  function buildSkipSegmentsUrl(prefix) {
    const categories = encodeURIComponent(JSON.stringify(ALL_QUERY_CATEGORIES));
    const actionTypes = encodeURIComponent(JSON.stringify(['skip', 'mute', 'poi']));
    return `https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${categories}&actionTypes=${actionTypes}`;
  }

  /**
   * Extracts sorted, deduplicated YouTube chapters [{ title, start }] from ytInitialData / next payloads.
   */
  function extractChaptersFromPayload(payload) {
    if (!payload || typeof payload !== 'object') return [];
    const targets = [];

    if (Array.isArray(payload)) {
      for (let i = 0; i < payload.length; i++) {
        const el = payload[i];
        if (isPlainObject(el)) {
          if (isPlainObject(el.response)) targets.push(el.response);
          else targets.push(el);
        }
      }
    } else {
      targets.push(payload);
    }

    const byStart = new Map();
    function addChapter(title, startSec) {
      const clean = (title || '').trim();
      const s = Number(startSec);
      if (!clean || !Number.isFinite(s) || s < 0) return;
      const key = Math.round(s * 10) / 10;
      if (!byStart.has(key)) {
        byStart.set(key, { title: clean, start: s });
      }
    }

    for (const root of targets) {
      const markersMap =
        root.playerOverlays &&
        root.playerOverlays.playerOverlayRenderer &&
        root.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer &&
        root.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer &&
        root.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar &&
        root.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar
          .multiMarkersPlayerBarRenderer &&
        root.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar
          .multiMarkersPlayerBarRenderer.markersMap;

      if (Array.isArray(markersMap)) {
        for (const marker of markersMap) {
          const chapters = marker && marker.value && marker.value.chapters;
          if (!Array.isArray(chapters)) continue;
          for (const ch of chapters) {
            const cr = ch && ch.chapterRenderer;
            if (!cr) continue;
            const ms = Number(cr.timeRangeStartMillis);
            if (Number.isFinite(ms)) {
              addChapter(readText(cr.title), ms / 1000);
            }
          }
        }
      }

      if (Array.isArray(root.engagementPanels)) {
        for (const panel of root.engagementPanels) {
          const contents =
            panel &&
            panel.engagementPanelSectionListRenderer &&
            panel.engagementPanelSectionListRenderer.content &&
            panel.engagementPanelSectionListRenderer.content.macroMarkersListRenderer &&
            panel.engagementPanelSectionListRenderer.content.macroMarkersListRenderer.contents;
          if (!Array.isArray(contents)) continue;
          for (const item of contents) {
            const mr = item && item.macroMarkersListItemRenderer;
            if (!mr) continue;
            const startSec =
              mr.onTap && mr.onTap.watchEndpoint && mr.onTap.watchEndpoint.startTimeSeconds;
            if (startSec !== undefined) {
              addChapter(readText(mr.title), startSec);
            }
          }
        }
      }
    }

    return Array.from(byStart.values()).sort((a, b) => a.start - b.start);
  }

  /**
   * Detects sponsor/self-promo/intro/outro chapters when SponsorBlock is missing or complementary.
   */
  function detectSponsorChapters(chapters, videoDuration) {
    if (!Array.isArray(chapters) || chapters.length === 0) return [];
    const sorted = [...chapters]
      .filter((c) => c && typeof c.title === 'string' && Number.isFinite(Number(c.start)) && Number(c.start) >= 0)
      .map((c) => ({ title: c.title.trim(), start: Number(c.start) }))
      .sort((a, b) => a.start - b.start);

    const out = [];
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      const next = sorted[i + 1];
      let end = next ? next.start : Number(videoDuration);
      if (!Number.isFinite(end) || end <= cur.start + 0.5) continue;

      let matchedCategory = null;
      for (const rule of CHAPTER_PATTERNS) {
        if (!rule.re.test(cur.title)) continue;
        if (rule.category === 'intro' && (cur.start > 5 || end - cur.start > 120)) {
          continue;
        }
        matchedCategory = rule.category;
        break;
      }

      if (!matchedCategory) continue;

      out.push({
        UUID: `chapter-${matchedCategory}-${Math.round(cur.start)}`,
        category: matchedCategory,
        actionType: 'skip',
        segment: [cur.start, end],
        source: 'chapter',
        title: cur.title
      });
    }
    return out;
  }

  /**
   * Merges SponsorBlock API segments with chapter-detected sponsor segments without duplicating overlaps.
   */
  function mergeSponsorSources(sbSegments, chapterSegments) {
    const taggedSb = (Array.isArray(sbSegments) ? sbSegments : []).map((seg) => ({
      ...seg,
      source: seg && seg.source ? seg.source : 'sponsorblock'
    }));

    const out = [...taggedSb];
    const chList = Array.isArray(chapterSegments) ? chapterSegments : [];

    for (const ch of chList) {
      if (!ch || !Array.isArray(ch.segment) || ch.segment.length !== 2) continue;
      const cStart = Number(ch.segment[0]);
      const cEnd = Number(ch.segment[1]);
      const cLen = cEnd - cStart;
      if (!Number.isFinite(cLen) || cLen <= 0) continue;

      const overlapsSb = taggedSb.some((sb) => {
        if (!sb || sb.category !== ch.category || !Array.isArray(sb.segment)) return false;
        const sStart = Number(sb.segment[0]);
        const sEnd = Number(sb.segment[1]);
        const overlap = Math.min(cEnd, sEnd) - Math.max(cStart, sStart);
        return overlap > cLen * 0.2;
      });

      if (!overlapsSb) {
        out.push({ ...ch, source: 'chapter' });
      }
    }

    return out;
  }

  /**
   * Filters, sorts, and merges overlapping segments while separating POI highlights.
   */
  function normalizeSegments(rawSegments, enabledCategoriesMap) {
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
      return { segments: [], highlights: [] };
    }

    const enabled = enabledCategoriesMap || getDefaultCategorySettings();
    const highlights = [];
    const candidates = [];

    for (let i = 0; i < rawSegments.length; i++) {
      const item = rawSegments[i];
      if (!item || typeof item !== 'object') continue;
      if (!Array.isArray(item.segment) || item.segment.length !== 2) continue;

      const start = Number(item.segment[0]);
      const end = Number(item.segment[1]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) continue;

      const category = String(item.category || '');
      const actionType = String(item.actionType || 'skip');
      const uuid = String(item.UUID || item.uuid || `${category}-${start}-${end}`);
      const source = item.source === 'chapter' ? 'chapter' : 'sponsorblock';
      const title = typeof item.title === 'string' ? item.title : '';

      if (category === POI_CATEGORY.key || actionType === 'poi') {
        highlights.push({
          uuid,
          time: start,
          label: POI_CATEGORY.label,
          color: POI_CATEGORY.color,
          source
        });
        continue;
      }

      if (!enabled[category]) continue;
      if (actionType !== 'skip' && actionType !== 'mute') continue;
      if (end <= start + 0.1) continue;

      const meta = SPONSOR_CATEGORIES[category] || {
        label: category,
        short: category,
        color: '#00e676'
      };

      candidates.push({
        uuid,
        uuids: [uuid],
        category,
        label: meta.label,
        short: meta.short,
        color: meta.color,
        actionType,
        start,
        end,
        source,
        title
      });
    }

    highlights.sort((a, b) => a.time - b.time);
    candidates.sort((a, b) => a.start - b.start || a.end - b.end);

    const merged = [];
    for (let i = 0; i < candidates.length; i++) {
      const cur = candidates[i];
      const prev = merged.length > 0 ? merged[merged.length - 1] : null;
      if (prev && prev.actionType === cur.actionType && cur.start <= prev.end + 0.15) {
        if (cur.end > prev.end) prev.end = cur.end;
        prev.uuids.push(cur.uuid);
        if (prev.source !== cur.source) {
          prev.source = prev.source === 'sponsorblock' ? 'sponsorblock' : cur.source;
        }
      } else {
        merged.push({ ...cur, uuids: [...cur.uuids] });
      }
    }

    return { segments: merged, highlights };
  }

  /**
   * Finds the first active unskipped segment at currentTime.
   */
  function findActiveSegment(segments, currentTime, skippedSet, unskippedSet, lookahead = 0.05) {
    if (!Array.isArray(segments) || !Number.isFinite(currentTime)) return null;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (skippedSet && skippedSet.has(seg.uuid)) continue;
      if (unskippedSet && unskippedSet.has(seg.uuid)) continue;
      if (currentTime >= seg.start - lookahead && currentTime < seg.end - 0.15) {
        return seg;
      }
    }
    return null;
  }

  /**
   * Computes clamped percentage positions for scrubber timeline markers & POI pins.
   */
  function calculateSegmentBarLayout(segments, highlights, duration) {
    if (!Number.isFinite(duration) || duration <= 0) return [];
    const layout = [];

    if (Array.isArray(segments)) {
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const rawLeft = (seg.start / duration) * 100;
        const rawRight = (seg.end / duration) * 100;
        const leftPct = Math.max(0, Math.min(100, rawLeft));
        const rightPct = Math.max(leftPct, Math.min(100, rawRight));
        const widthPct = Math.max(0.4, rightPct - leftPct);
        layout.push({
          type: 'range',
          uuid: seg.uuid,
          category: seg.category,
          label: seg.label,
          short: seg.short,
          color: seg.color,
          source: seg.source || 'sponsorblock',
          title: seg.title || '',
          start: seg.start,
          end: seg.end,
          leftPct,
          widthPct: Math.min(100 - leftPct, widthPct)
        });
      }
    }

    if (Array.isArray(highlights)) {
      for (let i = 0; i < highlights.length; i++) {
        const h = highlights[i];
        const leftPct = Math.max(0, Math.min(99.5, (h.time / duration) * 100));
        layout.push({
          type: 'poi',
          uuid: h.uuid,
          category: POI_CATEGORY.key,
          label: h.label,
          color: h.color,
          source: h.source || 'sponsorblock',
          start: h.time,
          end: h.time,
          leftPct
        });
      }
    }

    return layout;
  }

  /**
   * Formats seconds as m:ss or h:mm:ss.
   */
  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  /**
   * Formats cumulative time saved for the Command Center hero metric.
   */
  function formatTimeSaved(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (s < 60) return `${s}s`;
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }

  const api = {
    SPONSOR_CATEGORIES,
    POI_CATEGORY,
    ALL_QUERY_CATEGORIES,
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
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (rootScope && typeof rootScope === 'object') {
    try {
      Object.defineProperty(rootScope, '__zfSponsorCore', {
        value: api,
        configurable: true,
        writable: false,
        enumerable: false
      });
    } catch (_) {
      rootScope.__zfSponsorCore = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
