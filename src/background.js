'use strict';

importScripts('sponsorblock-core.js', 'popshield-core.js', 'updater-core.js');

const { getDefaultCategorySettings, getHashPrefix, buildSkipSegmentsUrl } = globalThis.__zfSponsorCore;
const { getRegistrableDomain, evaluateNavigationTarget } = globalThis.__zfPopShieldCore;
const {
  RELEASES_API_URL,
  PAGES_VERSION_URL,
  RELEASES_PAGE_URL,
  CHECK_INTERVAL_MS,
  isTrustedUpdateUrl,
  parseGitHubRelease,
  parseVersionManifest,
  buildUpdateState,
  shouldShowBanner,
  shouldShowNotification
} = globalThis.__zfUpdaterCore;

const YT_RULESET_ID = 'yt_ad_rules';
const POPSHIELD_RULESET_ID = 'popshield_rules';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CACHE_MAX = 100;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_ERR_TTL_MS = 30 * 1000;
const STATS_FLUSH_DELAY_MS = 1500;
const TAB_BURST_WINDOW_MS = 200;
const UPDATE_ALARM_NAME = 'pureplay-update-check';
const UPDATE_NOTIF_PREFIX = 'pureplay-update-';

const sponsorCache = new Map();
const recentTabsBySource = new Map();

let cachedState = null;
let statsDirty = false;
let statsFlushTimer = null;
let lastBadgeText = null;
let lastBadgeColor = null;
let storageQueue = Promise.resolve();

function buildDefaultState() {
  return {
    enabled: true,
    stripPlayerAds: true,
    blockNetworkAds: true,
    hidePageAds: true,
    sponsorBlockEnabled: true,
    chapterSponsorDetect: true,
    sponsorShowBar: true,
    sponsorShowToast: true,
    sponsorCategories: getDefaultCategorySettings(),
    hideShorts: false,
    hideEndCards: false,
    zenMode: false,
    preventIdlePause: true,
    allowlistedChannels: [],
    popShieldEnabled: true,
    popShieldMode: 'smart',
    popShieldOverlays: true,
    popShieldDnr: true,
    popShieldTabKiller: true,
    popShieldAllowlist: [],
    popShieldStrictHosts: [],
    lastBlockedPopup: null,
    updateChecksEnabled: true,
    updateInfo: null,
    themeMode: 'auto',
    stats: {
      payloadAdsBlocked: 0,
      networkAdsBlocked: 0,
      sponsorSegmentsSkipped: 0,
      timeSavedSeconds: 0,
      popupsBlocked: 0
    }
  };
}

function enqueue(fn) {
  storageQueue = storageQueue.then(fn, fn);
  return storageQueue;
}

function normalizeState(raw) {
  const def = buildDefaultState();
  const s = raw || {};
  const stats = s.stats && typeof s.stats === 'object' ? s.stats : {};
  const cats = s.sponsorCategories && typeof s.sponsorCategories === 'object' ? s.sponsorCategories : {};

  const mergedCategories = { ...def.sponsorCategories };
  for (const key of Object.keys(mergedCategories)) {
    if (typeof cats[key] === 'boolean') {
      mergedCategories[key] = cats[key];
    }
  }

  return {
    enabled: s.enabled !== false,
    stripPlayerAds: s.stripPlayerAds !== false,
    blockNetworkAds: s.blockNetworkAds !== false,
    hidePageAds: s.hidePageAds !== false,
    sponsorBlockEnabled: s.sponsorBlockEnabled !== false,
    chapterSponsorDetect: s.chapterSponsorDetect !== false,
    sponsorShowBar: s.sponsorShowBar !== false,
    sponsorShowToast: s.sponsorShowToast !== false,
    sponsorCategories: mergedCategories,
    hideShorts: Boolean(s.hideShorts),
    hideEndCards: Boolean(s.hideEndCards),
    zenMode: Boolean(s.zenMode),
    preventIdlePause: s.preventIdlePause !== false,
    allowlistedChannels: Array.isArray(s.allowlistedChannels) ? s.allowlistedChannels : [],
    popShieldEnabled: s.popShieldEnabled !== false,
    popShieldMode: s.popShieldMode === 'strict' ? 'strict' : 'smart',
    popShieldOverlays: s.popShieldOverlays !== false,
    popShieldDnr: s.popShieldDnr !== false,
    popShieldTabKiller: s.popShieldTabKiller !== false,
    popShieldAllowlist: Array.isArray(s.popShieldAllowlist) ? s.popShieldAllowlist : [],
    popShieldStrictHosts: Array.isArray(s.popShieldStrictHosts) ? s.popShieldStrictHosts : [],
    lastBlockedPopup: s.lastBlockedPopup && typeof s.lastBlockedPopup === 'object' ? s.lastBlockedPopup : null,
    updateChecksEnabled: s.updateChecksEnabled !== false,
    updateInfo: s.updateInfo && typeof s.updateInfo === 'object' ? s.updateInfo : null,
    themeMode: s.themeMode === 'light' || s.themeMode === 'dark' ? s.themeMode : 'auto',
    stats: {
      payloadAdsBlocked: Number.isFinite(stats.payloadAdsBlocked) ? stats.payloadAdsBlocked : 0,
      networkAdsBlocked: Number.isFinite(stats.networkAdsBlocked) ? stats.networkAdsBlocked : 0,
      sponsorSegmentsSkipped: Number.isFinite(stats.sponsorSegmentsSkipped) ? stats.sponsorSegmentsSkipped : 0,
      timeSavedSeconds: Number.isFinite(stats.timeSavedSeconds) ? stats.timeSavedSeconds : 0,
      popupsBlocked: Number.isFinite(stats.popupsBlocked) ? stats.popupsBlocked : 0
    }
  };
}

async function ensureState() {
  if (!cachedState) {
    const stored = await chrome.storage.local.get(null);
    cachedState = normalizeState(stored);
  }
  return cachedState;
}

function formatBadgeCount(total) {
  if (!total || total <= 0) return '';
  if (total >= 1000) {
    return `${(total / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(total);
}

async function updateBadge(state) {
  try {
    const hasUpdateBadge = state.enabled && shouldShowBanner(state.updateInfo);
    const nextText = !state.enabled
      ? 'OFF'
      : hasUpdateBadge
      ? '↑'
      : formatBadgeCount(
          (state.stats.payloadAdsBlocked || 0) +
            (state.stats.networkAdsBlocked || 0) +
            (state.stats.sponsorSegmentsSkipped || 0) +
            (state.stats.popupsBlocked || 0)
        );
    const nextColor = !state.enabled ? '#64748b' : hasUpdateBadge ? '#0ea5e9' : '#0284c7';

    if (nextText !== lastBadgeText) {
      lastBadgeText = nextText;
      await chrome.action.setBadgeText({ text: nextText });
    }
    if (nextColor !== lastBadgeColor) {
      lastBadgeColor = nextColor;
      await chrome.action.setBadgeBackgroundColor({ color: nextColor });
    }
  } catch (_) {}
}

async function flushStats() {
  if (statsFlushTimer) {
    clearTimeout(statsFlushTimer);
    statsFlushTimer = null;
  }
  if (!statsDirty || !cachedState) return;
  statsDirty = false;
  await chrome.storage.local.set({
    stats: cachedState.stats,
    lastBlockedPopup: cachedState.lastBlockedPopup
  });
  await updateBadge(cachedState);
}

function markStatsDirty() {
  statsDirty = true;
  if (!statsFlushTimer) {
    statsFlushTimer = setTimeout(() => {
      enqueue(() => flushStats());
    }, STATS_FLUSH_DELAY_MS);
  }
}

async function syncDnrRulesets(state) {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateEnabledRulesets) {
    return;
  }
  const enableIds = [];
  const disableIds = [];

  if (state.enabled && state.blockNetworkAds) enableIds.push(YT_RULESET_ID);
  else disableIds.push(YT_RULESET_ID);

  if (state.enabled && state.popShieldEnabled && state.popShieldDnr) enableIds.push(POPSHIELD_RULESET_ID);
  else disableIds.push(POPSHIELD_RULESET_ID);

  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: enableIds,
      disableRulesetIds: disableIds
    });
  } catch (_) {}
}

function setCacheEntry(videoId, segments, ttlMs, ok) {
  if (sponsorCache.has(videoId)) {
    sponsorCache.delete(videoId);
  } else if (sponsorCache.size >= CACHE_MAX) {
    const oldestKey = sponsorCache.keys().next().value;
    sponsorCache.delete(oldestKey);
  }
  // Store slim segment objects to minimize memory footprint.
  const slim = Array.isArray(segments)
    ? segments.map((s) => ({
        UUID: s.UUID || s.uuid,
        category: s.category,
        actionType: s.actionType || 'skip',
        segment: s.segment
      }))
    : [];
  sponsorCache.set(videoId, {
    segments: slim,
    ok,
    expiresAt: Date.now() + ttlMs
  });
}

async function fetchSponsorSegmentsOnce(url) {
  return fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(10000)
  });
}

async function fetchSponsorSegments(videoId) {
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) {
    return { ok: false, segments: [] };
  }

  const cached = sponsorCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    sponsorCache.delete(videoId);
    sponsorCache.set(videoId, cached);
    return { ok: cached.ok, segments: cached.segments, fromCache: true };
  }

  const prefix = await getHashPrefix(videoId, 4);
  const url = buildSkipSegmentsUrl(prefix);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetchSponsorSegmentsOnce(url);
      if (resp.status === 404) {
        setCacheEntry(videoId, [], CACHE_TTL_MS, true);
        return { ok: true, segments: [] };
      }

      if (!resp.ok) {
        if (attempt === 0 && resp.status >= 500) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        setCacheEntry(videoId, [], CACHE_ERR_TTL_MS, false);
        return { ok: false, segments: [] };
      }

      const data = await resp.json();
      let segments = [];
      if (Array.isArray(data)) {
        const match = data.find((entry) => entry && entry.videoID === videoId);
        if (match && Array.isArray(match.segments)) {
          segments = match.segments;
        }
      }

      setCacheEntry(videoId, segments, CACHE_TTL_MS, true);
      return { ok: true, segments: sponsorCache.get(videoId).segments };
    } catch (_) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      setCacheEntry(videoId, [], CACHE_ERR_TTL_MS, false);
      return { ok: false, segments: [] };
    }
  }

  return { ok: false, segments: [] };
}

function statesEqual(a, b) {
  if (!a || !b) return false;
  const keys = Object.keys(b);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!Object.prototype.hasOwnProperty.call(a, k)) return false;
    const va = a[k];
    const vb = b[k];
    if (va === vb) continue;
    if (typeof va === 'object' && typeof vb === 'object') {
      if (JSON.stringify(va) !== JSON.stringify(vb)) return false;
    } else {
      return false;
    }
  }
  return true;
}

function getCurrentVersion() {
  try {
    if (chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
      return chrome.runtime.getManifest().version || '4.2.0';
    }
  } catch (_) {}
  return '4.2.0';
}

async function fetchRemoteReleaseInfo(force) {
  const fetchOpts = {
    method: 'GET',
    cache: force ? 'no-store' : 'default',
    signal: AbortSignal.timeout(8000)
  };

  try {
    const apiResp = await fetch(RELEASES_API_URL, {
      ...fetchOpts,
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (apiResp.ok) {
      const apiJson = await apiResp.json();
      const parsed = parseGitHubRelease(apiJson);
      if (parsed) return { ok: true, info: parsed };
    }
  } catch (_) {}

  try {
    const pagesResp = await fetch(PAGES_VERSION_URL, fetchOpts);
    if (pagesResp.ok) {
      const pagesJson = await pagesResp.json();
      const parsed = parseVersionManifest(pagesJson);
      if (parsed) return { ok: true, info: parsed };
    }
  } catch (_) {}

  return { ok: false, error: 'Could not reach GitHub releases.' };
}

async function checkForUpdates(opts) {
  const force = Boolean(opts && opts.force);
  const currentVersion = getCurrentVersion();

  const stateBefore = await enqueue(() => ensureState());
  if (!force && !stateBefore.updateChecksEnabled) {
    return { ok: true, skipped: true, state: stateBefore, updateInfo: stateBefore.updateInfo };
  }

  const prev = stateBefore.updateInfo;
  if (
    !force &&
    prev &&
    prev.checkedAt &&
    Date.now() - prev.checkedAt < CHECK_INTERVAL_MS &&
    prev.currentVersion === currentVersion
  ) {
    return { ok: true, fromCache: true, state: stateBefore, updateInfo: prev };
  }

  const fetched = await fetchRemoteReleaseInfo(force);
  if (!fetched.ok) {
    return enqueue(async () => {
      const state = await ensureState();
      const nextInfo = {
        ...(state.updateInfo && typeof state.updateInfo === 'object' ? state.updateInfo : {}),
        currentVersion,
        checkedAt: Date.now(),
        lastError: fetched.error
      };
      state.updateInfo = nextInfo;
      await chrome.storage.local.set({ updateInfo: nextInfo });
      return { ok: false, error: fetched.error, state, updateInfo: nextInfo };
    });
  }

  return enqueue(async () => {
    const state = await ensureState();
    const nextInfo = buildUpdateState(currentVersion, fetched.info, state.updateInfo, Date.now());

    if (
      !force &&
      shouldShowNotification(nextInfo) &&
      chrome.notifications &&
      typeof chrome.notifications.create === 'function'
    ) {
      try {
        chrome.notifications.create(`${UPDATE_NOTIF_PREFIX}${nextInfo.latestVersion}`, {
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: `PurePlay v${nextInfo.latestVersion} available`,
          message: 'A new version is ready on GitHub. Click to view & download.'
        });
        nextInfo.notifiedVersion = nextInfo.latestVersion;
      } catch (_) {}
    }

    state.updateInfo = nextInfo;
    await chrome.storage.local.set({ updateInfo: nextInfo });
    await updateBadge(state);
    return { ok: true, state, updateInfo: nextInfo };
  });
}

function scheduleUpdateAlarm() {
  if (!chrome.alarms || typeof chrome.alarms.create !== 'function') return;
  try {
    chrome.alarms.create(UPDATE_ALARM_NAME, { periodInMinutes: 720 });
  } catch (_) {}
}

async function initializeExtension() {
  const state = await enqueue(async () => {
    const existing = await chrome.storage.local.get(null);
    cachedState = normalizeState(existing);
    statsDirty = false;
    if (!statesEqual(existing, cachedState)) {
      await chrome.storage.local.set(cachedState);
    }
    await syncDnrRulesets(cachedState);
    await updateBadge(cachedState);
    return cachedState;
  });
  scheduleUpdateAlarm();
  checkForUpdates({ force: false }).catch(() => {});
  return state;
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === UPDATE_ALARM_NAME) {
      checkForUpdates({ force: false }).catch(() => {});
    }
  });
}

if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(async (notificationId) => {
    if (typeof notificationId !== 'string' || !notificationId.startsWith(UPDATE_NOTIF_PREFIX)) {
      return;
    }
    try {
      const state = await enqueue(() => ensureState());
      const url =
        state.updateInfo && isTrustedUpdateUrl(state.updateInfo.releaseUrl)
          ? state.updateInfo.releaseUrl
          : RELEASES_PAGE_URL;
      await chrome.tabs.create({ url });
      chrome.notifications.clear(notificationId);
    } catch (_) {}
  });
}

chrome.runtime.onInstalled.addListener(() => {
  initializeExtension();
});

chrome.runtime.onStartup.addListener(() => {
  initializeExtension();
});

if (chrome.declarativeNetRequest && chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
    if (!info || !info.rule) return;
    const rid = info.rule.rulesetId;
    if (rid !== YT_RULESET_ID && rid !== POPSHIELD_RULESET_ID) return;
    enqueue(async () => {
      const state = await ensureState();
      if (rid === POPSHIELD_RULESET_ID) {
        state.stats.popupsBlocked += 1;
      } else {
        state.stats.networkAdsBlocked += 1;
      }
      markStatsDirty();
    });
  });
}

// Layer 4 PopShield: Kill ad-network, burst, or Strict-Mode escaped tabs via webNavigation.
if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    recentTabsBySource.delete(tabId);
  });
}

if (chrome.webNavigation && chrome.webNavigation.onCreatedNavigationTarget) {
  chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
    if (!details || !details.tabId || !details.sourceTabId) return;
    try {
      const state = await enqueue(() => ensureState());
      if (!state.enabled || !state.popShieldEnabled || !state.popShieldTabKiller) return;

      const sourceTab = await chrome.tabs.get(details.sourceTabId).catch(() => null);
      const sourceUrl = (sourceTab && sourceTab.url) || '';
      if (!/^https?:\/\//i.test(sourceUrl)) return;

      let sourceHost = '';
      try {
        sourceHost = new URL(sourceUrl).hostname.toLowerCase();
        if (sourceHost === 'youtube.com' || sourceHost.endsWith('.youtube.com')) return;
      } catch (_) {}

      const now = Date.now();
      const prevTimes = (recentTabsBySource.get(details.sourceTabId) || []).filter(
        (t) => now - t < TAB_BURST_WINDOW_MS
      );
      const isBurst = prevTimes.length >= 1;

      const targetUrl = details.url || '';
      const decision = evaluateNavigationTarget({
        targetUrl,
        sourceUrl,
        mode: state.popShieldMode,
        isBurst,
        allowlistedHosts: state.popShieldAllowlist,
        strictHosts: state.popShieldStrictHosts
      });

      if (!decision.block) {
        let targetHost = '';
        try {
          if (/^https?:\/\//i.test(targetUrl)) {
            targetHost = new URL(targetUrl).hostname.toLowerCase();
          }
        } catch (_) {}
        const sameSite = Boolean(
          sourceHost &&
            targetHost &&
            getRegistrableDomain(sourceHost) === getRegistrableDomain(targetHost)
        );
        if (!sameSite) {
          prevTimes.push(now);
          recentTabsBySource.set(details.sourceTabId, prevTimes);
        }
        return;
      }

      await chrome.tabs.remove(details.tabId).catch(() => {});
      await chrome.tabs.update(details.sourceTabId, { active: true }).catch(() => {});

      await enqueue(async () => {
        const cur = await ensureState();
        cur.stats.popupsBlocked += 1;
        cur.lastBlockedPopup = {
          url: targetUrl,
          sourceHost,
          time: Date.now(),
          reason: decision.reason
        };
        markStatsDirty();
      });
    } catch (_) {}
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  switch (message.type) {
    case 'GET_STATE': {
      enqueue(async () => {
        const state = await ensureState();
        await flushStats();
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'UPDATE_SETTINGS': {
      const patch = message.settings && typeof message.settings === 'object' ? message.settings : {};
      enqueue(async () => {
        const current = await ensureState();
        await flushStats();
        const nextCats =
          patch.sponsorCategories && typeof patch.sponsorCategories === 'object'
            ? { ...current.sponsorCategories, ...patch.sponsorCategories }
            : current.sponsorCategories;
        cachedState = normalizeState({
          ...current,
          ...patch,
          sponsorCategories: nextCats,
          stats: current.stats
        });
        await chrome.storage.local.set(cachedState);
        await syncDnrRulesets(cachedState);
        await updateBadge(cachedState);
        return cachedState;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'INCREMENT_BLOCKED': {
      const delta = Number.isInteger(message.count) && message.count > 0 ? message.count : 0;
      if (delta === 0) {
        sendResponse({ ok: true });
        return false;
      }
      enqueue(async () => {
        const state = await ensureState();
        state.stats.payloadAdsBlocked += delta;
        markStatsDirty();
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'FETCH_SPONSOR_SEGMENTS': {
      fetchSponsorSegments(message.videoId)
        .then((res) => sendResponse(res))
        .catch(() => sendResponse({ ok: false, segments: [] }));
      return true;
    }

    case 'RECORD_SPONSOR_SKIP': {
      const rawSec = Number(message.seconds);
      const savedSec = Number.isFinite(rawSec) ? Math.max(0, Math.min(36000, Math.round(rawSec))) : 0;
      enqueue(async () => {
        const state = await ensureState();
        state.stats.sponsorSegmentsSkipped += 1;
        state.stats.timeSavedSeconds += savedSec;
        markStatsDirty();
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'RECORD_POPUP_BLOCKED': {
      const delta = Number.isInteger(message.count) && message.count > 0 ? message.count : 1;
      enqueue(async () => {
        const state = await ensureState();
        state.stats.popupsBlocked += delta;
        const url = typeof message.url === 'string' ? message.url : '';
        if (url) {
          state.lastBlockedPopup = {
            url,
            sourceHost: typeof message.sourceHost === 'string' ? message.sourceHost : '',
            kind: typeof message.kind === 'string' ? message.kind : 'popup',
            reason: typeof message.reason === 'string' ? message.reason : 'blocked',
            time: Date.now()
          };
        }
        markStatsDirty();
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'OPEN_BLOCKED_URL': {
      const url = typeof message.url === 'string' ? message.url.trim() : '';
      if (!/^https?:\/\//i.test(url)) {
        sendResponse({ ok: false, error: 'Invalid URL' });
        return false;
      }
      chrome.tabs
        .create({ url })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'OPEN_EXTERNAL_URL': {
      const url = typeof message.url === 'string' ? message.url.trim() : '';
      if (!isTrustedUpdateUrl(url)) {
        sendResponse({ ok: false, error: 'Untrusted URL' });
        return false;
      }
      chrome.tabs
        .create({ url })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'CHECK_FOR_UPDATES': {
      checkForUpdates({ force: Boolean(message.force) })
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'DISMISS_UPDATE': {
      enqueue(async () => {
        const state = await ensureState();
        if (state.updateInfo && state.updateInfo.latestVersion) {
          state.updateInfo = {
            ...state.updateInfo,
            dismissedVersion: state.updateInfo.latestVersion
          };
          await chrome.storage.local.set({ updateInfo: state.updateInfo });
          await updateBadge(state);
        }
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'TOGGLE_POPSHIELD_SITE': {
      const host = String(message.hostname || '').trim().toLowerCase().replace(/^www\./, '');
      const targetList = message.list === 'strict' ? 'strict' : 'allow';
      const forceAdd = Boolean(message.forceAdd);
      if (!host) {
        sendResponse({ ok: false, error: 'Missing hostname' });
        return false;
      }
      enqueue(async () => {
        const state = await ensureState();
        let allow = [...state.popShieldAllowlist];
        let strict = [...state.popShieldStrictHosts];

        if (targetList === 'strict') {
          const exists = strict.includes(host);
          strict = exists ? (forceAdd ? strict : strict.filter((h) => h !== host)) : [...strict, host];
          allow = allow.filter((h) => h !== host);
        } else {
          const exists = allow.includes(host);
          allow = exists ? (forceAdd ? allow : allow.filter((h) => h !== host)) : [...allow, host];
          strict = strict.filter((h) => h !== host);
        }

        state.popShieldAllowlist = allow;
        state.popShieldStrictHosts = strict;
        await chrome.storage.local.set({
          popShieldAllowlist: allow,
          popShieldStrictHosts: strict
        });
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'TOGGLE_ALLOWLIST_CHANNEL': {
      const ch = message.channel;
      if (!ch || (!ch.channelId && !ch.channelName)) {
        sendResponse({ ok: false, error: 'Missing channel info' });
        return false;
      }
      const cid = String(ch.channelId || '').trim();
      const cname = String(ch.channelName || '').trim();
      enqueue(async () => {
        const state = await ensureState();
        const list = [...state.allowlistedChannels];
        const idx = list.findIndex(
          (e) =>
            (cid && e.id === cid) ||
            (cname && e.name && e.name.toLowerCase() === cname.toLowerCase())
        );
        let allowed = false;
        if (idx >= 0) {
          list.splice(idx, 1);
          allowed = false;
        } else {
          list.push({ id: cid, name: cname || cid });
          allowed = true;
        }
        state.allowlistedChannels = list;
        await chrome.storage.local.set({ allowlistedChannels: list });
        return { state, allowed };
      })
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'REMOVE_ALLOWLIST_CHANNEL': {
      const targetId = String(message.id || '').trim();
      const targetName = String(message.name || '').trim().toLowerCase();
      enqueue(async () => {
        const state = await ensureState();
        const list = state.allowlistedChannels.filter((e) => {
          if (targetId && e.id === targetId) return false;
          if (targetName && e.name && e.name.toLowerCase() === targetName) return false;
          return true;
        });
        state.allowlistedChannels = list;
        await chrome.storage.local.set({ allowlistedChannels: list });
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'GET_ACTIVE_TAB_CONTEXT': {
      chrome.tabs
        .query({ active: true, currentWindow: true })
        .then(async (tabs) => {
          const active = tabs && tabs[0];
          const url = (active && typeof active.url === 'string' && active.url) || '';
          if (!/^https?:\/\//i.test(url)) {
            sendResponse({ ok: true, isYouTube: false, hostname: '', url: '', channel: null, segments: [], highlights: [] });
            return;
          }
          let hostname = '';
          try {
            hostname = new URL(url).hostname.replace(/^www\./, '');
          } catch (_) {}
          const isYouTube = hostname === 'youtube.com' || hostname.endsWith('.youtube.com');
          if (!isYouTube) {
            sendResponse({ ok: true, isYouTube: false, hostname, url, channel: null, segments: [], highlights: [] });
            return;
          }
          try {
            const ctx = await chrome.tabs.sendMessage(active.id, { type: 'GET_PAGE_CONTEXT' });
            sendResponse({
              ok: true,
              isYouTube: true,
              hostname,
              url,
              channel: (ctx && ctx.channel) || null,
              segments: (ctx && Array.isArray(ctx.segments) && ctx.segments) || [],
              highlights: (ctx && Array.isArray(ctx.highlights) && ctx.highlights) || []
            });
          } catch (_) {
            sendResponse({ ok: true, isYouTube: true, hostname, url, channel: null, segments: [], highlights: [] });
          }
        })
        .catch(() =>
          sendResponse({ ok: true, isYouTube: false, hostname: '', url: '', channel: null, segments: [], highlights: [] })
        );
      return true;
    }

    case 'RESET_STATS': {
      enqueue(async () => {
        const state = await ensureState();
        if (statsFlushTimer) {
          clearTimeout(statsFlushTimer);
          statsFlushTimer = null;
        }
        statsDirty = false;
        state.stats = {
          payloadAdsBlocked: 0,
          networkAdsBlocked: 0,
          sponsorSegmentsSkipped: 0,
          timeSavedSeconds: 0,
          popupsBlocked: 0
        };
        state.lastBlockedPopup = null;
        await chrome.storage.local.set({ stats: state.stats, lastBlockedPopup: null });
        await updateBadge(state);
        return state;
      })
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case 'RELOAD_YOUTUBE_TAB': {
      chrome.tabs
        .query({ active: true, currentWindow: true })
        .then(async (tabs) => {
          const active = tabs && tabs[0];
          if (active && typeof active.url === 'string' && /^https?:\/\//i.test(active.url)) {
            await chrome.tabs.reload(active.id);
            sendResponse({ ok: true, reloaded: true });
          } else {
            sendResponse({ ok: true, reloaded: false });
          }
        })
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    default:
      return false;
  }
});
