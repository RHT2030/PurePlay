(function () {
  'use strict';

  const core = globalThis.__zfSponsorCore;
  if (!core) return;

  const {
    getDefaultCategorySettings,
    extractVideoId,
    detectSponsorChapters,
    mergeSponsorSources,
    normalizeSegments,
    findActiveSegment,
    calculateSegmentBarLayout,
    formatTime,
    formatTimeSaved
  } = core;

  let cfg = {
    enabled: true,
    sponsorBlockEnabled: true,
    chapterSponsorDetect: true,
    sponsorShowBar: true,
    sponsorShowToast: true,
    sponsorCategories: getDefaultCategorySettings(),
    allowlistedChannels: []
  };

  let currentVideoId = null;
  let lastCheckedHref = '';
  let sbRawSegments = [];
  let pageChapters = [];
  let normalized = { segments: [], highlights: [] };
  let skipSegments = [];
  let muteSegments = [];
  let activeBarLayout = [];
  let skippedUuids = new Set();
  let unskippedUuids = new Set();
  let lastSkipped = null;

  let attachedVideo = null;
  let attachedProgressBar = null;
  let playerObserver = null;
  let observedPlayer = null;
  let shortsWatcher = null;
  let skipTimer = null;

  let muteState = { active: false, previousMuted: false };
  let toastTimer = null;
  let highlightTimer = null;
  let currentChannel = null;
  let popoverOpen = false;
  let lastRenderedDuration = 0;
  let highlightShownForVideoId = null;
  const chaptersByVideoId = new Map();
  let recentPendingChapters = null;

  // Hover tooltip cache to prevent layout thrashing & DOM churn on mousemove.
  let cachedBarRect = null;
  let cachedPlayerRect = null;
  let lastHoveredUuid = null;
  let tooltipParts = null;

  function isChannelAllowed() {
    if (!currentChannel || !Array.isArray(cfg.allowlistedChannels)) return false;
    const cid = (currentChannel.channelId || '').trim();
    const cname = (currentChannel.channelName || '').trim().toLowerCase();
    return cfg.allowlistedChannels.some((entry) => {
      if (!entry) return false;
      const eid = typeof entry.id === 'string' ? entry.id.trim() : '';
      const ename = typeof entry.name === 'string' ? entry.name.trim().toLowerCase() : '';
      return Boolean((cid && eid && cid === eid) || (cname && ename && cname === ename));
    });
  }

  function isSponsorActive() {
    return Boolean(cfg.enabled && cfg.sponsorBlockEnabled && !isChannelAllowed());
  }

  function getPrimaryVideo() {
    if (window.location.pathname.startsWith('/shorts/')) {
      return (
        document.querySelector('ytd-reel-video-renderer[is-active] video') ||
        document.querySelector('video.html5-main-video')
      );
    }
    return (
      document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('video.html5-main-video')
    );
  }

  function parseTimestampToSeconds(str) {
    if (!str) return null;
    const parts = str.trim().split(':').map((n) => Number(n));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function scanDomChapters() {
    const found = [];
    const seenStarts = new Set();

    const items = document.querySelectorAll('ytd-macro-markers-list-item-renderer');
    for (const item of items) {
      const titleEl = item.querySelector('h4, #details h4, .macro-markers');
      const timeEl = item.querySelector('#time');
      const title = ((titleEl && titleEl.textContent) || '').trim();
      const sec = parseTimestampToSeconds(timeEl && timeEl.textContent);
      if (title && sec !== null && !seenStarts.has(sec)) {
        seenStarts.add(sec);
        found.push({ title, start: sec });
      }
    }

    if (found.length === 0) {
      const descLinks = document.querySelectorAll(
        '#description-inline-expander a[href*="&t="], ytd-watch-metadata #description a[href*="t="]'
      );
      for (const link of descLinks) {
        const sec = parseTimestampToSeconds(link.textContent);
        if (sec === null) continue;
        const parent = link.parentElement;
        let lineText = '';
        if (parent) {
          lineText = (parent.textContent || '').split('\n').find((l) => l.includes(link.textContent.trim())) || '';
        }
        const cleaned = lineText.replace(link.textContent.trim(), '').replace(/^[\s\-–—:|]+/, '').trim();
        if (cleaned && !seenStarts.has(sec)) {
          seenStarts.add(sec);
          found.push({ title: cleaned, start: sec });
        }
      }
    }

    return found.sort((a, b) => a.start - b.start);
  }

  function clearSkipTimer() {
    if (skipTimer) {
      clearTimeout(skipTimer);
      skipTimer = null;
    }
  }

  function clearBar() {
    const existing = document.querySelectorAll('.zf-sb-bar');
    for (const el of existing) el.remove();
    hideHoverTooltip();
  }

  function hideHoverTooltip() {
    lastHoveredUuid = null;
    cachedBarRect = null;
    cachedPlayerRect = null;
    tooltipParts = null;
    const existing = document.querySelectorAll('.zf-sb-tooltip');
    for (const el of existing) el.remove();
  }

  function clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const existing = document.querySelectorAll('.zf-toast');
    for (const el of existing) el.remove();
  }

  function clearHighlightChip() {
    if (highlightTimer) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    const existing = document.querySelectorAll('.zf-highlight-chip');
    for (const el of existing) el.remove();
  }

  function clearPlayerPill() {
    popoverOpen = false;
    const existing = document.querySelectorAll('.zf-player-pill-wrap, .zf-segment-popover');
    for (const el of existing) el.remove();
  }

  function showHoverTooltip(item, clientX, progressBar) {
    const player = document.getElementById('movie_player');
    if (!player || !progressBar) return;

    if (!cachedPlayerRect || !cachedBarRect) {
      cachedPlayerRect = player.getBoundingClientRect();
      cachedBarRect = progressBar.getBoundingClientRect();
    }

    if (!tooltipParts || !tooltipParts.tip.isConnected) {
      let tip = player.querySelector('.zf-sb-tooltip');
      if (!tip) {
        tip = document.createElement('div');
        tip.className = 'zf-sb-tooltip';
        const dot = document.createElement('span');
        dot.className = 'zf-sb-tooltip-dot';
        const textSpan = document.createElement('span');
        const srcBadge = document.createElement('span');
        srcBadge.className = 'zf-sb-tooltip-src';
        tip.append(dot, textSpan, srcBadge);
        player.appendChild(tip);
        tooltipParts = { tip, dot, textSpan, srcBadge };
      } else {
        tooltipParts = {
          tip,
          dot: tip.children[0],
          textSpan: tip.children[1],
          srcBadge: tip.children[2]
        };
      }
      lastHoveredUuid = null;
    }

    if (lastHoveredUuid !== item.uuid) {
      lastHoveredUuid = item.uuid;
      tooltipParts.dot.style.backgroundColor = item.color;
      tooltipParts.textSpan.textContent =
        item.type === 'poi'
          ? `${item.label} · ${formatTime(item.start)}`
          : `${item.label} · ${formatTime(item.start)} – ${formatTime(item.end)} (${formatTimeSaved(
              Math.max(1, item.end - item.start)
            )})`;
      tooltipParts.srcBadge.textContent = item.source === 'chapter' ? 'Chapter' : 'SponsorBlock';
    }

    const relX = Math.max(70, Math.min(cachedPlayerRect.width - 70, clientX - cachedPlayerRect.left));
    const bottomPx = Math.max(48, cachedPlayerRect.bottom - cachedBarRect.top + 12);
    tooltipParts.tip.style.transform = `translate3d(${relX}px, 0, 0) translateX(-50%)`;
    tooltipParts.tip.style.bottom = `${bottomPx}px`;
  }

  function handleProgressBarMouseEnter() {
    const player = document.getElementById('movie_player');
    if (player && attachedProgressBar) {
      cachedPlayerRect = player.getBoundingClientRect();
      cachedBarRect = attachedProgressBar.getBoundingClientRect();
    }
  }

  function handleProgressBarMouseMove(e) {
    if (!isSponsorActive() || !cfg.sponsorShowBar || !activeBarLayout.length) {
      if (lastHoveredUuid) hideHoverTooltip();
      return;
    }
    const video = attachedVideo || getPrimaryVideo();
    const bar = attachedProgressBar;
    if (!video || !bar || !Number.isFinite(video.duration) || video.duration <= 0) {
      if (lastHoveredUuid) hideHoverTooltip();
      return;
    }

    const rect = cachedBarRect || bar.getBoundingClientRect();
    if (!rect.width) return;
    cachedBarRect = rect;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const hoverTime = ratio * video.duration;

    const hit = activeBarLayout.find((item) => {
      if (item.type === 'poi') {
        return Math.abs(hoverTime - item.start) <= Math.max(1.5, video.duration * 0.006);
      }
      return hoverTime >= item.start && hoverTime <= item.end;
    });

    if (hit) {
      showHoverTooltip(hit, e.clientX, bar);
    } else if (lastHoveredUuid) {
      hideHoverTooltip();
    }
  }

  function attachProgressBarListeners(progressBar) {
    if (progressBar === attachedProgressBar) return;
    if (attachedProgressBar) {
      attachedProgressBar.removeEventListener('mouseenter', handleProgressBarMouseEnter);
      attachedProgressBar.removeEventListener('mousemove', handleProgressBarMouseMove);
      attachedProgressBar.removeEventListener('mouseleave', hideHoverTooltip);
    }
    attachedProgressBar = progressBar;
    cachedBarRect = null;
    cachedPlayerRect = null;
    if (!progressBar) return;
    progressBar.addEventListener('mouseenter', handleProgressBarMouseEnter, { passive: true });
    progressBar.addEventListener('mousemove', handleProgressBarMouseMove, { passive: true });
    progressBar.addEventListener('mouseleave', hideHoverTooltip, { passive: true });
  }

  function renderTimelineBar() {
    clearBar();
    activeBarLayout = [];
    if (!isSponsorActive() || !cfg.sponsorShowBar) return;
    if (window.location.pathname.startsWith('/shorts/')) return;

    const video = getPrimaryVideo();
    const progressBar =
      document.querySelector('#movie_player .ytp-progress-bar') ||
      document.querySelector('#movie_player .ytp-progress-list');
    if (!video || !progressBar || !Number.isFinite(video.duration) || video.duration <= 0) return;

    attachProgressBarListeners(progressBar);

    const items = calculateSegmentBarLayout(normalized.segments, normalized.highlights, video.duration);
    activeBarLayout = items;
    if (!items.length) return;

    const bar = document.createElement('div');
    bar.className = 'zf-sb-bar';

    for (const item of items) {
      if (item.type === 'poi') {
        const pin = document.createElement('div');
        pin.className = 'zf-sb-poi';
        pin.style.left = `${item.leftPct}%`;
        pin.style.backgroundColor = item.color;
        bar.appendChild(pin);
      } else {
        const segEl = document.createElement('div');
        segEl.className = 'zf-sb-segment';
        segEl.style.left = `${item.leftPct}%`;
        segEl.style.width = `${item.widthPct}%`;
        segEl.style.backgroundColor = item.color;
        segEl.style.boxShadow = `0 0 8px ${item.color}99`;
        bar.appendChild(segEl);
      }
    }

    progressBar.appendChild(bar);
  }

  function renderSegmentPopover(player) {
    const existing = player.querySelector('.zf-segment-popover');
    if (existing) existing.remove();
    if (!popoverOpen) return;

    const pop = document.createElement('div');
    pop.className = 'zf-segment-popover';

    const header = document.createElement('div');
    header.className = 'zf-pop-head';
    header.textContent = 'Detected Segments';
    pop.appendChild(header);

    const list = document.createElement('div');
    list.className = 'zf-pop-list';

    for (const seg of normalized.segments) {
      const row = document.createElement('div');
      row.className = 'zf-pop-row';

      const dot = document.createElement('span');
      dot.className = 'zf-pop-dot';
      dot.style.backgroundColor = seg.color;

      const info = document.createElement('div');
      info.className = 'zf-pop-info';

      const name = document.createElement('div');
      name.className = 'zf-pop-name';
      name.textContent = `${seg.label}${seg.title ? ` — ${seg.title}` : ''}`;

      const sub = document.createElement('div');
      sub.className = 'zf-pop-sub';
      sub.textContent = `${formatTime(seg.start)} – ${formatTime(seg.end)} · ${
        seg.source === 'chapter' ? 'Chapter' : 'SponsorBlock'
      }`;

      info.append(name, sub);

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'zf-pop-btn';
      const isSkipped = skippedUuids.has(seg.uuid);
      actionBtn.textContent = isSkipped ? 'Jump In' : 'Skip';
      actionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const video = getPrimaryVideo();
        if (!video) return;
        if (isSkipped) {
          unskippedUuids.add(seg.uuid);
          for (const u of seg.uuids || []) unskippedUuids.add(u);
          video.currentTime = seg.start;
        } else {
          skippedUuids.add(seg.uuid);
          video.currentTime = seg.end;
        }
        scheduleNextSegment();
        renderSegmentPopover(player);
      });

      row.append(dot, info, actionBtn);
      list.appendChild(row);
    }

    for (const h of normalized.highlights) {
      const row = document.createElement('div');
      row.className = 'zf-pop-row';

      const dot = document.createElement('span');
      dot.className = 'zf-pop-dot';
      dot.style.backgroundColor = h.color;

      const info = document.createElement('div');
      info.className = 'zf-pop-info';
      const name = document.createElement('div');
      name.className = 'zf-pop-name';
      name.textContent = 'Highlight';
      const sub = document.createElement('div');
      sub.className = 'zf-pop-sub';
      sub.textContent = formatTime(h.time);
      info.append(name, sub);

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'zf-pop-btn';
      actionBtn.textContent = 'Jump';
      actionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToHighlight();
        popoverOpen = false;
        renderSegmentPopover(player);
      });

      row.append(dot, info, actionBtn);
      list.appendChild(row);
    }

    pop.appendChild(list);
    player.appendChild(pop);
  }

  function renderPlayerPill() {
    const existing = document.querySelectorAll('.zf-player-pill-wrap');
    for (const el of existing) el.remove();

    if (!isSponsorActive() || window.location.pathname.startsWith('/shorts/')) return;
    const total = normalized.segments.length + normalized.highlights.length;
    if (total === 0) return;

    const player = document.getElementById('movie_player');
    const leftControls = player && player.querySelector('.ytp-left-controls');
    if (!player || !leftControls) return;

    const wrap = document.createElement('div');
    wrap.className = 'zf-player-pill-wrap';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'zf-player-pill';
    btn.title = 'PurePlay detected segments (click to inspect)';

    const seenColors = [];
    for (const s of normalized.segments) {
      if (!seenColors.includes(s.color) && seenColors.length < 3) seenColors.push(s.color);
    }
    if (!seenColors.length && normalized.highlights.length) {
      seenColors.push(normalized.highlights[0].color);
    }

    for (const color of seenColors) {
      const dot = document.createElement('span');
      dot.className = 'zf-pill-dot';
      dot.style.backgroundColor = color;
      btn.appendChild(dot);
    }

    const txt = document.createElement('span');
    txt.textContent =
      normalized.segments.length === 1 && normalized.highlights.length === 0
        ? `1 ${normalized.segments[0].short}`
        : `${total} Segments`;
    btn.appendChild(txt);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      popoverOpen = !popoverOpen;
      renderSegmentPopover(player);
    });

    wrap.appendChild(btn);
    leftControls.appendChild(wrap);
  }

  function showSkipToast(seg, savedSec) {
    if (!cfg.sponsorShowToast) return;
    clearToast();

    const player = document.getElementById('movie_player') || document.body;
    if (!player) return;

    const toast = document.createElement('div');
    toast.className = 'zf-toast';

    const dot = document.createElement('span');
    dot.className = 'zf-toast-dot';
    dot.style.backgroundColor = seg.color || '#00e676';

    const label = document.createElement('span');
    label.className = 'zf-toast-text';
    const srcTag = seg.source === 'chapter' ? ' · Chapter' : '';
    label.textContent = `Skipped ${seg.short || seg.label} (${formatTimeSaved(savedSec)})${srcTag}`;

    const unskipBtn = document.createElement('button');
    unskipBtn.type = 'button';
    unskipBtn.className = 'zf-toast-btn';
    unskipBtn.textContent = 'Unskip';
    unskipBtn.title = 'Jump back to segment (Alt+U)';
    unskipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      unskipLast();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'zf-toast-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      clearToast();
    });

    toast.append(dot, label, unskipBtn, closeBtn);

    const startTimer = () => {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(clearToast, 4500);
    };
    toast.addEventListener('mouseenter', () => {
      if (toastTimer) clearTimeout(toastTimer);
    });
    toast.addEventListener('mouseleave', startTimer);

    player.appendChild(toast);
    startTimer();
  }

  function maybeShowHighlightChip() {
    if (!isSponsorActive() || !normalized.highlights.length) return;
    if (window.location.pathname.startsWith('/shorts/')) return;
    if (highlightShownForVideoId === currentVideoId) return;

    clearHighlightChip();
    const video = getPrimaryVideo();
    const player = document.getElementById('movie_player');
    if (!video || !player) return;

    const highlight = normalized.highlights[0];
    if (video.currentTime >= highlight.time - 2) return;

    highlightShownForVideoId = currentVideoId;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'zf-highlight-chip';
    chip.title = 'Jump to community Highlight (Alt+H)';
    chip.textContent = `★ Highlight · ${formatTime(highlight.time)}`;
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      jumpToHighlight();
    });

    player.appendChild(chip);
    highlightTimer = setTimeout(clearHighlightChip, 12000);
  }

  function unskipLast() {
    if (!lastSkipped) return;
    const video = getPrimaryVideo();
    if (!video) return;

    unskippedUuids.add(lastSkipped.seg.uuid);
    for (const u of lastSkipped.seg.uuids || []) unskippedUuids.add(u);
    video.currentTime = Math.max(0, lastSkipped.returnTime);
    if (video.paused && typeof video.play === 'function') {
      video.play().catch(() => {});
    }
    lastSkipped = null;
    clearToast();
    scheduleNextSegment();
  }

  function jumpToHighlight() {
    if (!normalized.highlights.length) return false;
    const video = getPrimaryVideo();
    if (!video) return false;
    video.currentTime = normalized.highlights[0].time;
    clearHighlightChip();
    scheduleNextSegment();
    return true;
  }

  function restoreMuteIfNeeded(video) {
    if (muteState.active && video) {
      video.muted = muteState.previousMuted;
      muteState.active = false;
    }
  }

  function handleTimeUpdate() {
    const video = attachedVideo;
    if (!video || (!skipSegments.length && !muteSegments.length)) return;

    if (!isSponsorActive()) {
      restoreMuteIfNeeded(video);
      return;
    }

    const now = video.currentTime;
    if (!Number.isFinite(now)) return;

    for (let i = 0; i < normalized.segments.length; i++) {
      const seg = normalized.segments[i];
      if (skippedUuids.has(seg.uuid) && now < seg.start - 2) {
        skippedUuids.delete(seg.uuid);
        if (Array.isArray(seg.uuids)) {
          for (let j = 0; j < seg.uuids.length; j++) {
            skippedUuids.delete(seg.uuids[j]);
          }
        }
      }
    }

    if (muteSegments.length > 0) {
      let activeMute = null;
      for (let i = 0; i < muteSegments.length; i++) {
        const s = muteSegments[i];
        if (!unskippedUuids.has(s.uuid) && now >= s.start && now < s.end - 0.1) {
          activeMute = s;
          break;
        }
      }
      if (activeMute) {
        if (!muteState.active) {
          muteState.previousMuted = Boolean(video.muted);
          muteState.active = true;
        }
        if (!video.muted) video.muted = true;
      } else {
        restoreMuteIfNeeded(video);
      }
    }

    if (!skipSegments.length) return;
    const skipSeg = findActiveSegment(skipSegments, now, skippedUuids, unskippedUuids);
    if (!skipSeg) return;

    const targetTime =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(skipSeg.end, Math.max(0, video.duration - 0.08))
        : skipSeg.end;

    skippedUuids.add(skipSeg.uuid);
    for (const u of skipSeg.uuids || []) skippedUuids.add(u);
    lastSkipped = { seg: skipSeg, returnTime: skipSeg.start };

    const savedSec = Math.max(0, skipSeg.end - Math.max(now, skipSeg.start));
    video.currentTime = targetTime;

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
      try {
        const p = chrome.runtime.sendMessage({
          type: 'RECORD_SPONSOR_SKIP',
          seconds: savedSec,
          category: skipSeg.category
        });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (_) {}
    }

    showSkipToast(skipSeg, savedSec);
    scheduleNextSegment();
  }

  // Precision single-shot next-segment scheduler (replaces 250ms polling).
  function scheduleNextSegment() {
    clearSkipTimer();
    const video = attachedVideo;
    if (!video || video.paused || !isSponsorActive() || (!skipSegments.length && !muteSegments.length)) {
      return;
    }

    const now = video.currentTime;
    if (!Number.isFinite(now)) return;

    let nextTarget = Infinity;
    for (let i = 0; i < normalized.segments.length; i++) {
      const seg = normalized.segments[i];
      if (unskippedUuids.has(seg.uuid)) continue;
      if (!skippedUuids.has(seg.uuid) && seg.start > now && seg.start < nextTarget) {
        nextTarget = seg.start;
      }
      if (seg.actionType === 'mute' && now >= seg.start && now < seg.end && seg.end < nextTarget) {
        nextTarget = seg.end;
      }
    }

    if (!Number.isFinite(nextTarget)) return;

    const rate = video.playbackRate > 0 ? video.playbackRate : 1;
    const delayMs = Math.max(15, Math.min(30000, ((nextTarget - now) / rate) * 1000));
    skipTimer = setTimeout(() => {
      skipTimer = null;
      handleTimeUpdate();
      scheduleNextSegment();
    }, delayMs);
  }

  function emitSegmentsUpdate() {
    try {
      window.dispatchEvent(
        new CustomEvent('zf:segments-updated', {
          detail: {
            videoId: currentVideoId,
            segments: normalized.segments,
            highlights: normalized.highlights
          }
        })
      );
    } catch (_) {}
  }

  function disconnectPlayerObserver() {
    if (playerObserver) {
      playerObserver.disconnect();
      playerObserver = null;
    }
    observedPlayer = null;
  }

  function ensurePlayerObserver() {
    if (!currentVideoId || !isSponsorActive() || (!normalized.segments.length && !normalized.highlights.length)) {
      disconnectPlayerObserver();
      return;
    }
    const player = document.getElementById('movie_player');
    if (player === observedPlayer) return;
    disconnectPlayerObserver();
    observedPlayer = player;
    if (!player || typeof MutationObserver !== 'function') return;

    // Shallow childList-only observer on #movie_player to re-mount bar/pill if YouTube rebuilds controls.
    playerObserver = new MutationObserver(() => {
      if (!isSponsorActive() || (!normalized.segments.length && !normalized.highlights.length)) return;
      if (cfg.sponsorShowBar && !player.querySelector('.zf-sb-bar')) {
        renderTimelineBar();
      }
      if (!player.querySelector('.zf-player-pill-wrap')) {
        renderPlayerPill();
      }
    });
    playerObserver.observe(player, { childList: true });
  }

  function syncShortsWatcher() {
    const onShorts = window.location.pathname.startsWith('/shorts/') && !document.hidden;
    if (onShorts && !shortsWatcher) {
      shortsWatcher = setInterval(() => checkNavigation(false), 1000);
    } else if (!onShorts && shortsWatcher) {
      clearInterval(shortsWatcher);
      shortsWatcher = null;
    }
  }

  function reprocessSegments() {
    const video = getPrimaryVideo();
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;

    if (!pageChapters.length) {
      const domCh = scanDomChapters();
      if (domCh.length) pageChapters = domCh;
    }

    const chapterSegs =
      cfg.chapterSponsorDetect !== false && pageChapters.length > 0
        ? detectSponsorChapters(pageChapters, duration)
        : [];

    const fused = mergeSponsorSources(sbRawSegments, chapterSegs);
    normalized = normalizeSegments(fused, cfg.sponsorCategories);

    skipSegments = [];
    muteSegments = [];
    for (let i = 0; i < normalized.segments.length; i++) {
      const seg = normalized.segments[i];
      if (seg.actionType === 'mute') muteSegments.push(seg);
      else skipSegments.push(seg);
    }

    lastRenderedDuration = duration;
    ensurePlayerObserver();
    renderTimelineBar();
    renderPlayerPill();
    maybeShowHighlightChip();
    emitSegmentsUpdate();
    scheduleNextSegment();
  }

  function onVideoPlay() {
    const video = attachedVideo || getPrimaryVideo();
    const dur = video && Number.isFinite(video.duration) ? video.duration : 0;
    const durationChanged = dur > 0 && Math.abs(dur - lastRenderedDuration) > 1;
    const barMissing =
      cfg.sponsorShowBar &&
      normalized.segments.length > 0 &&
      !window.location.pathname.startsWith('/shorts/') &&
      !document.querySelector('#movie_player .zf-sb-bar');

    if (durationChanged || barMissing) {
      reprocessSegments();
    } else {
      handleTimeUpdate();
      scheduleNextSegment();
    }
  }

  function onVideoSeeked() {
    handleTimeUpdate();
    scheduleNextSegment();
  }

  function attachVideoListeners() {
    const video = getPrimaryVideo();
    if (video === attachedVideo) return;

    if (attachedVideo) {
      attachedVideo.removeEventListener('timeupdate', handleTimeUpdate);
      attachedVideo.removeEventListener('seeked', onVideoSeeked);
      attachedVideo.removeEventListener('play', onVideoPlay);
      attachedVideo.removeEventListener('playing', onVideoPlay);
      attachedVideo.removeEventListener('pause', clearSkipTimer);
      attachedVideo.removeEventListener('ended', clearSkipTimer);
      attachedVideo.removeEventListener('ratechange', scheduleNextSegment);
      attachedVideo.removeEventListener('loadedmetadata', reprocessSegments);
      attachedVideo.removeEventListener('durationchange', reprocessSegments);
      restoreMuteIfNeeded(attachedVideo);
    }

    clearSkipTimer();
    attachedVideo = video;
    if (!video) return;

    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('seeked', onVideoSeeked);
    video.addEventListener('play', onVideoPlay);
    video.addEventListener('playing', onVideoPlay);
    video.addEventListener('pause', clearSkipTimer);
    video.addEventListener('ended', clearSkipTimer);
    video.addEventListener('ratechange', scheduleNextSegment);
    video.addEventListener('loadedmetadata', reprocessSegments);
    video.addEventListener('durationchange', reprocessSegments);
    reprocessSegments();
  }

  function loadVideoSegments(videoId, attempt = 0) {
    if (!videoId || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
      sbRawSegments = [];
      reprocessSegments();
      return;
    }

    chrome.runtime.sendMessage({ type: 'FETCH_SPONSOR_SEGMENTS', videoId }, (res) => {
      const err = chrome.runtime.lastError;
      if (videoId !== currentVideoId) return;
      if ((err || !res) && attempt === 0) {
        setTimeout(() => {
          if (videoId === currentVideoId) {
            loadVideoSegments(videoId, 1);
          }
        }, 450);
        return;
      }
      sbRawSegments = res && res.ok && Array.isArray(res.segments) ? res.segments : [];
      reprocessSegments();
      handleTimeUpdate();
    });
  }

  function checkNavigation(forceReload) {
    const href = window.location.href;
    if (!forceReload && href === lastCheckedHref && attachedVideo && attachedVideo.isConnected) {
      return;
    }
    lastCheckedHref = href;
    syncShortsWatcher();
    attachVideoListeners();

    const nextId = extractVideoId(href);
    if (nextId !== currentVideoId || forceReload) {
      currentVideoId = nextId;
      sbRawSegments = [];
      const cachedChapters = nextId ? chaptersByVideoId.get(nextId) : null;
      const pendingMatch =
        recentPendingChapters &&
        Date.now() - recentPendingChapters.time < 5000 &&
        (!recentPendingChapters.videoId || recentPendingChapters.videoId === nextId)
          ? recentPendingChapters.chapters
          : null;
      pageChapters = cachedChapters || pendingMatch || [];
      recentPendingChapters = null;
      lastRenderedDuration = 0;
      highlightShownForVideoId = null;
      normalized = { segments: [], highlights: [] };
      skipSegments = [];
      muteSegments = [];
      activeBarLayout = [];
      skippedUuids = new Set();
      unskippedUuids = new Set();
      lastSkipped = null;
      clearSkipTimer();
      restoreMuteIfNeeded(attachedVideo);
      clearBar();
      clearPlayerPill();
      clearToast();
      clearHighlightChip();
      emitSegmentsUpdate();

      if (nextId && isSponsorActive()) {
        loadVideoSegments(nextId);
        setTimeout(() => {
          if (currentVideoId === nextId && pageChapters.length === 0) {
            const domCh = scanDomChapters();
            if (domCh.length) {
              pageChapters = domCh;
              reprocessSegments();
              handleTimeUpdate();
            }
          }
        }, 1200);
      }
    }
  }

  function applyConfig(next) {
    if (!next || typeof next !== 'object') return;
    const prevEnabled = isSponsorActive();
    cfg = {
      enabled: next.enabled !== false,
      sponsorBlockEnabled: next.sponsorBlockEnabled !== false,
      chapterSponsorDetect: next.chapterSponsorDetect !== false,
      sponsorShowBar: next.sponsorShowBar !== false,
      sponsorShowToast: next.sponsorShowToast !== false,
      sponsorCategories: next.sponsorCategories || getDefaultCategorySettings(),
      allowlistedChannels: Array.isArray(next.allowlistedChannels) ? next.allowlistedChannels : []
    };

    reprocessSegments();
    if (!prevEnabled && isSponsorActive() && currentVideoId && sbRawSegments.length === 0) {
      loadVideoSegments(currentVideoId);
    }
    if (!isSponsorActive()) {
      clearSkipTimer();
      disconnectPlayerObserver();
      clearBar();
      clearPlayerPill();
      clearToast();
      clearHighlightChip();
      restoreMuteIfNeeded(attachedVideo);
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(null, (items) => {
      applyConfig(items || {});
      checkNavigation(false);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const next = { ...cfg };
      let touched = false;
      for (const key of [
        'enabled',
        'sponsorBlockEnabled',
        'chapterSponsorDetect',
        'sponsorShowBar',
        'sponsorShowToast',
        'sponsorCategories',
        'allowlistedChannels'
      ]) {
        if (changes[key]) {
          next[key] = changes[key].newValue;
          touched = true;
        }
      }
      if (touched) applyConfig(next);
    });
  }

  window.addEventListener('zf:channel', (event) => {
    if (event && event.detail) {
      currentChannel = event.detail;
      if (!isSponsorActive()) {
        clearSkipTimer();
        clearBar();
        clearPlayerPill();
        clearToast();
        clearHighlightChip();
      } else {
        reprocessSegments();
      }
    }
  });

  window.addEventListener('zf:chapters', (event) => {
    const detail = (event && event.detail) || {};
    const ch = detail.chapters;
    if (Array.isArray(ch) && ch.length > 0) {
      const evVid = detail.videoId || currentVideoId || extractVideoId(window.location.href) || '';
      if (evVid) {
        if (chaptersByVideoId.size >= 15) {
          chaptersByVideoId.delete(chaptersByVideoId.keys().next().value);
        }
        chaptersByVideoId.set(evVid, ch);
      }
      recentPendingChapters = { videoId: evVid, chapters: ch, time: Date.now() };
      if (!evVid || !currentVideoId || evVid === currentVideoId) {
        pageChapters = ch;
        reprocessSegments();
        handleTimeUpdate();
      }
    }
  });

  document.addEventListener('click', (e) => {
    if (!popoverOpen) return;
    const target = e.target;
    if (target && (target.closest('.zf-segment-popover') || target.closest('.zf-player-pill-wrap'))) {
      return;
    }
    popoverOpen = false;
    const existing = document.querySelectorAll('.zf-segment-popover');
    for (const el of existing) el.remove();
  });

  window.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const key = (event.key || '').toLowerCase();
    if (key === 'u' && lastSkipped) {
      event.preventDefault();
      unskipLast();
    } else if (key === 'h' && normalized.highlights.length > 0) {
      event.preventDefault();
      jumpToHighlight();
    }
  });

  window.addEventListener('resize', () => {
    cachedBarRect = null;
    cachedPlayerRect = null;
  }, { passive: true });
  document.addEventListener('fullscreenchange', () => {
    cachedBarRect = null;
    cachedPlayerRect = null;
  });
  document.addEventListener('visibilitychange', () => {
    syncShortsWatcher();
    if (document.hidden) clearSkipTimer();
    else scheduleNextSegment();
  });
  window.addEventListener('yt-navigate-finish', () => checkNavigation(false));
  window.addEventListener('yt-page-data-updated', () => checkNavigation(false));
  window.addEventListener('popstate', () => checkNavigation(false));
})();
