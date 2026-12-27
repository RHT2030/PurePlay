(function (rootScope) {
  'use strict';

  const PLAYER_AD_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'adBreakParams'
  ];

  const AD_RENDERER_KEYS = new Set([
    'adSlotRenderer',
    'promotedSparklesWebRenderer',
    'promotedSparklesTextSearchRenderer',
    'displayAdRenderer',
    'bannerPromoRenderer',
    'statementBannerRenderer',
    'mealbarPromoRenderer',
    'inFeedAdLayoutRenderer',
    'actionCompanionAdRenderer',
    'compactPromotedVideoRenderer',
    'compactPromotedItemRenderer',
    'videoDisplayFullButtonedRenderer',
    'sparklesTextSearchRenderer',
    'primetimePromoRenderer',
    'playerLegacyDesktopWatchAdsRenderer',
    'adsEngagementPanelContentRenderer',
    'linearAdSequenceRenderer',
    'instreamVideoAdRenderer'
  ]);

  const ENFORCEMENT_KEYS = [
    'enforcementMessageViewModel',
    'bkaEnforcementMessageViewModel'
  ];

  // Guaranteed ad-free subtrees skipped during sanitizePayload traversal for O(n) speedup.
  const SKIP_BRANCH_KEYS = new Set([
    'streamingData',
    'videoDetails',
    'playbackTracking',
    'captions',
    'storyboards',
    'microformat',
    'thumbnail',
    'thumbnails',
    'channelThumbnail',
    'avatar',
    'accessibility',
    'accessibilityData',
    'loggingDirectives',
    'trackingParams',
    'clickTrackingParams',
    'responseContext',
    'serviceTrackingParams',
    'runs',
    'icon',
    'badges',
    'ownerBadges',
    'metadataBadgeRenderer',
    'menu',
    'navigationEndpoint',
    'commandMetadata',
    'webCommandMetadata',
    'watchEndpoint',
    'browseEndpoint',
    'continuationEndpoint',
    'colorPalette',
    'topbar',
    'footer'
  ]);

  const TEXT_MARKERS = [
    ...PLAYER_AD_KEYS,
    ...AD_RENDERER_KEYS,
    ...ENFORCEMENT_KEYS,
    'adClientParams',
    'companionSlots',
    'engagement-panel-ads'
  ];

  const TEXT_MARKER_RE = new RegExp(TEXT_MARKERS.join('|'));

  const INSPECTABLE_OBJECT_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'adBreakParams',
    'playerResponse',
    'auxiliaryUi',
    'contents',
    'onResponseReceivedActions',
    'onResponseReceivedEndpoints',
    'entries',
    'engagementPanels',
    'companionSlots',
    'playerOverlays'
  ];

  const YT_API_RE = /\/youtubei\/v1\/(player|next|browse|search|reel\/reel_item_watch|reel\/reel_watch_sequence)(?:[/?#]|$)/i;
  const PBJ_WATCH_RE = /\/watch\?[^#]*\bpbj=1\b/i;

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  function hasAdRendererKey(obj) {
    if (!isPlainObject(obj)) return false;
    for (const key of AD_RENDERER_KEYS) {
      if (hasOwn(obj, key)) return true;
    }
    return false;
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
   * Returns true if the URL targets a dedicated YouTube ad-break or pagead endpoint.
   */
  function isAdBreakUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    return (
      url.includes('/youtubei/v1/player/ad_break') ||
      url.includes('/get_midroll_info') ||
      url.includes('/pagead/')
    );
  }

  /**
   * Returns true if the URL is a YouTube InnerTube or SPA PBJ response worth sanitizing.
   */
  function isYouTubeApiUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    if (url.includes('/youtubei/v1/player/ad_break')) return false;
    return YT_API_RE.test(url) || PBJ_WATCH_RE.test(url);
  }

  /**
   * Extracts { channelId, channelName } from player payloads or PBJ arrays if present.
   */
  function extractChannelInfo(payload) {
    if (!payload || typeof payload !== 'object') return null;

    let vd = null;
    if (Array.isArray(payload)) {
      for (let i = 0; i < payload.length; i++) {
        const el = payload[i];
        if (isPlainObject(el) && isPlainObject(el.playerResponse) && isPlainObject(el.playerResponse.videoDetails)) {
          vd = el.playerResponse.videoDetails;
          break;
        }
      }
    } else if (isPlainObject(payload.videoDetails)) {
      vd = payload.videoDetails;
    } else if (isPlainObject(payload.playerResponse) && isPlainObject(payload.playerResponse.videoDetails)) {
      vd = payload.playerResponse.videoDetails;
    }

    if (!vd) return null;
    const channelId = typeof vd.channelId === 'string' ? vd.channelId.trim() : '';
    const channelName = typeof vd.author === 'string' ? vd.author.trim() : '';
    if (!channelId && !channelName) return null;

    return { channelId, channelName };
  }

  /**
   * Extracts sorted, deduplicated chapter entries [{ title, start }] from ytInitialData / next payloads.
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
   * Checks whether channelInfo matches any entry in allowlist ({ id, name } or string).
   */
  function isChannelAllowlisted(channelInfo, allowlist) {
    if (!channelInfo || !Array.isArray(allowlist) || allowlist.length === 0) return false;
    const cid = (channelInfo.channelId || '').trim();
    const cname = (channelInfo.channelName || '').trim().toLowerCase();

    for (let i = 0; i < allowlist.length; i++) {
      const entry = allowlist[i];
      if (!entry) continue;
      if (typeof entry === 'string') {
        const norm = entry.trim();
        if (norm && ((cid && norm === cid) || (cname && norm.toLowerCase() === cname))) {
          return true;
        }
        continue;
      }
      if (typeof entry === 'object') {
        const eid = typeof entry.id === 'string' ? entry.id.trim() : '';
        const ename = typeof entry.name === 'string' ? entry.name.trim().toLowerCase() : '';
        if (cid && eid && cid === eid) return true;
        if (cname && ename && cname === ename) return true;
      }
    }
    return false;
  }

  /**
   * Determines whether an array element represents an ad card, promo, ad panel, or Shorts ad.
   */
  function isAdItem(item) {
    if (!isPlainObject(item)) return false;

    if (hasAdRendererKey(item)) return true;

    const richContent = item.richItemRenderer && item.richItemRenderer.content;
    if (hasAdRendererKey(richContent)) return true;

    const panel = item.engagementPanelSectionListRenderer;
    if (isPlainObject(panel)) {
      if (panel.targetId === 'engagement-panel-ads') return true;
      if (isPlainObject(panel.content) && hasOwn(panel.content, 'adsEngagementPanelContentRenderer')) {
        return true;
      }
    }

    const reelEndpoint = item.command && item.command.reelWatchEndpoint;
    if (isPlainObject(reelEndpoint) && reelEndpoint.adClientParams) {
      return true;
    }

    return false;
  }

  /**
   * Strips ad fields and ad array entries in-place across a parsed YouTube payload.
   */
  function sanitizePayload(root, maxDepth = 20) {
    if (!root || typeof root !== 'object') {
      return { data: root, modified: false, removedCount: 0 };
    }

    const seen = new WeakSet();
    let modified = false;
    let removedCount = 0;

    function deleteFieldCount(obj, key) {
      if (!hasOwn(obj, key)) return;
      const val = obj[key];
      let delta = 0;
      if (Array.isArray(val)) {
        delta = val.length;
      } else if (val !== null && val !== undefined && val !== false && val !== '') {
        delta = 1;
      }
      delete obj[key];
      modified = true;
      removedCount += delta;
    }

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > maxDepth) return;
      if (seen.has(node)) return;
      seen.add(node);

      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          const entry = node[i];
          if (isAdItem(entry)) {
            node.splice(i, 1);
            modified = true;
            removedCount += 1;
          } else if (entry && typeof entry === 'object') {
            walk(entry, depth + 1);
          }
        }
        return;
      }

      for (let i = 0; i < PLAYER_AD_KEYS.length; i++) {
        deleteFieldCount(node, PLAYER_AD_KEYS[i]);
      }

      deleteFieldCount(node, 'companionSlots');

      if (isPlainObject(node.messageRenderers)) {
        for (let i = 0; i < ENFORCEMENT_KEYS.length; i++) {
          const enfKey = ENFORCEMENT_KEYS[i];
          if (hasOwn(node.messageRenderers, enfKey)) {
            delete node.messageRenderers[enfKey];
            modified = true;
            removedCount += 1;
          }
        }
      }

      for (let i = 0; i < ENFORCEMENT_KEYS.length; i++) {
        const enfKey = ENFORCEMENT_KEYS[i];
        if (hasOwn(node, enfKey)) {
          delete node[enfKey];
          modified = true;
          removedCount += 1;
        }
      }

      for (const key in node) {
        if (!hasOwn(node, key) || SKIP_BRANCH_KEYS.has(key)) continue;
        const val = node[key];
        if (val && typeof val === 'object') {
          walk(val, depth + 1);
        }
      }
    }

    walk(root, 0);
    return { data: root, modified, removedCount };
  }

  /**
   * Fast O(1) guard for JSON.parse so unrelated JSON parses incur near-zero overhead.
   */
  function shouldInspectParsedObject(val) {
    if (!val || typeof val !== 'object') return false;

    if (Array.isArray(val)) {
      if (val.length === 0 || val.length > 10) return false;
      for (let i = 0; i < val.length; i++) {
        const el = val[i];
        if (isPlainObject(el) && (hasOwn(el, 'playerResponse') || hasOwn(el, 'response'))) {
          return true;
        }
      }
      return false;
    }

    for (let i = 0; i < INSPECTABLE_OBJECT_KEYS.length; i++) {
      if (hasOwn(val, INSPECTABLE_OBJECT_KEYS[i])) return true;
    }
    return false;
  }

  /**
   * Fast-paths clean text with a single pre-compiled regex; otherwise parses, sanitizes, and re-serializes.
   */
  function sanitizeJsonText(text) {
    if (typeof text !== 'string' || text.length < 2) {
      return { text, modified: false, removedCount: 0 };
    }

    if (!TEXT_MARKER_RE.test(text)) {
      return { text, modified: false, removedCount: 0 };
    }

    try {
      const parsed = JSON.parse(text);
      const res = sanitizePayload(parsed);
      if (!res.modified) {
        return { text, modified: false, removedCount: 0 };
      }
      return {
        text: JSON.stringify(parsed),
        modified: true,
        removedCount: res.removedCount
      };
    } catch (_) {
      return { text, modified: false, removedCount: 0 };
    }
  }

  const api = {
    PLAYER_AD_KEYS,
    AD_RENDERER_KEYS,
    ENFORCEMENT_KEYS,
    SKIP_BRANCH_KEYS,
    isAdBreakUrl,
    isYouTubeApiUrl,
    extractChannelInfo,
    extractChaptersFromPayload,
    isChannelAllowlisted,
    isAdItem,
    sanitizePayload,
    shouldInspectParsedObject,
    sanitizeJsonText
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (rootScope && typeof rootScope === 'object') {
    try {
      Object.defineProperty(rootScope, '__zfSanitizer', {
        value: api,
        configurable: true,
        writable: false,
        enumerable: false
      });
    } catch (_) {
      rootScope.__zfSanitizer = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
