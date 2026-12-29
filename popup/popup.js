'use strict';

(function () {
  const core = globalThis.__zfSponsorCore;
  const updater = globalThis.__zfUpdaterCore;
  const SPONSOR_CATEGORIES = (core && core.SPONSOR_CATEGORIES) || {};
  const formatTime = (core && core.formatTime) || ((s) => `${Math.floor(s)}s`);
  const formatTimeSaved = (core && core.formatTimeSaved) || ((s) => `${s}s`);
  const shouldShowBanner = (updater && updater.shouldShowBanner) || (() => false);

  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleStrip = document.getElementById('toggle-strip');
  const toggleNetwork = document.getElementById('toggle-network');
  const toggleCosmetic = document.getElementById('toggle-cosmetic');
  const toggleSponsorBlock = document.getElementById('toggle-sponsorblock');
  const toggleSbBar = document.getElementById('toggle-sb-bar');
  const toggleSbToast = document.getElementById('toggle-sb-toast');
  const toggleSbChapters = document.getElementById('toggle-sb-chapters');
  const toggleShorts = document.getElementById('toggle-shorts');
  const toggleEndCards = document.getElementById('toggle-endcards');
  const toggleZen = document.getElementById('toggle-zen');
  const toggleIdle = document.getElementById('toggle-idle');

  const togglePsEnabled = document.getElementById('toggle-ps-enabled');
  const btnModeSmart = document.getElementById('btn-mode-smart');
  const btnModeStrict = document.getElementById('btn-mode-strict');
  const togglePsOverlays = document.getElementById('toggle-ps-overlays');
  const togglePsDnr = document.getElementById('toggle-ps-dnr');
  const togglePsTabKiller = document.getElementById('toggle-ps-tabkiller');

  const themeBtns = document.querySelectorAll('.theme-btn');
  const statusDot = document.getElementById('status-dot');
  const statusPill = document.getElementById('status-pill');
  const panelsWrap = document.getElementById('panels-wrap');
  const statTime = document.getElementById('stat-time');
  const statPayloads = document.getElementById('stat-payloads');
  const statNetwork = document.getElementById('stat-network');
  const statSponsors = document.getElementById('stat-sponsors');
  const statPopups = document.getElementById('stat-popups');

  const contextBar = document.getElementById('context-bar');
  const contextLabel = document.getElementById('context-label');
  const contextName = document.getElementById('context-name');
  const contextActions = document.getElementById('context-actions');

  const liveSegmentsBox = document.getElementById('live-segments-box');
  const liveSegmentsList = document.getElementById('live-segments-list');
  const sponsorCategoriesList = document.getElementById('sponsor-categories-list');

  const lastPopupBox = document.getElementById('last-popup-box');
  const lastPopupUrl = document.getElementById('last-popup-url');
  const btnAllowLastPopup = document.getElementById('btn-allow-last-popup');
  const btnOpenLastPopup = document.getElementById('btn-open-last-popup');
  const psSiteChips = document.getElementById('ps-site-chips');
  const allowlistChips = document.getElementById('allowlist-chips');

  const btnReload = document.getElementById('btn-reload');
  const btnReset = document.getElementById('btn-reset');
  const feedback = document.getElementById('feedback');

  const updateBanner = document.getElementById('update-banner');
  const updateBannerTitle = document.getElementById('update-banner-title');
  const updateBannerNotes = document.getElementById('update-banner-notes');
  const btnUpdateDownload = document.getElementById('btn-update-download');
  const btnUpdateNotes = document.getElementById('btn-update-notes');
  const btnUpdateDismiss = document.getElementById('btn-update-dismiss');
  const btnCheckUpdate = document.getElementById('btn-check-update');

  const btnAbout = document.getElementById('btn-about');
  const aboutModal = document.getElementById('about-modal');
  const btnAboutClose = document.getElementById('btn-about-close');
  const aboutVer = document.getElementById('about-ver');
  const toggleUpdateChecks = document.getElementById('toggle-update-checks');
  const btnAboutCheckUpdate = document.getElementById('btn-about-check-update');
  const aboutUpdateStatus = document.getElementById('about-update-status');

  let activeState = null;
  let tabContext = { isYouTube: false, hostname: '', channel: null, segments: [], highlights: [] };
  let feedbackTimer = null;
  let storageSyncTimer = null;
  let lastLocalSaveAt = 0;
  let checkingUpdates = false;

  const currentManifestVersion =
    (typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getManifest === 'function' &&
      chrome.runtime.getManifest().version) ||
    '4.2.0';
  if (aboutVer) {
    aboutVer.textContent = `Version ${currentManifestVersion} · MIT License`;
  }

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function applyTheme(mode) {
    const cleanMode = mode === 'light' || mode === 'dark' ? mode : 'auto';
    document.documentElement.dataset.theme = resolveTheme(cleanMode);
    try {
      localStorage.setItem('__pp_theme', cleanMode);
    } catch (_) {}
    for (const btn of themeBtns) {
      btn.classList.toggle('active', btn.dataset.themeMode === cleanMode);
    }
  }

  function showFeedback(text) {
    feedback.textContent = text;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    if (text) {
      feedbackTimer = setTimeout(() => {
        feedback.textContent = '';
      }, 2400);
    }
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString();
  }

  function sendMessage(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          void chrome.runtime.lastError;
          resolve(response || {});
        });
      } catch (_) {
        resolve({});
      }
    });
  }

  function isChannelAllowlisted(channel, allowlist) {
    if (!channel || !Array.isArray(allowlist)) return false;
    const cid = (channel.channelId || '').trim();
    const cname = (channel.channelName || '').trim().toLowerCase();
    return allowlist.some((e) => {
      if (!e) return false;
      return (cid && e.id === cid) || (cname && e.name && e.name.toLowerCase() === cname);
    });
  }

  function buildSponsorCategoryRows() {
    sponsorCategoriesList.textContent = '';
    for (const [key, meta] of Object.entries(SPONSOR_CATEGORIES)) {
      const row = document.createElement('div');
      row.className = 'row';

      const info = document.createElement('div');
      info.className = 'row-info';

      const title = document.createElement('div');
      title.className = 'row-title';

      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      dot.style.backgroundColor = meta.color;
      dot.style.boxShadow = `0 0 8px ${meta.color}`;

      const nameText = document.createElement('span');
      nameText.textContent = meta.label;
      title.append(dot, nameText);
      info.appendChild(title);

      const labelSwitch = document.createElement('label');
      labelSwitch.className = 'switch switch-sm';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.cat = key;
      input.addEventListener('change', () => {
        saveSettings({
          sponsorCategories: {
            [key]: input.checked
          }
        });
      });

      const slider = document.createElement('span');
      slider.className = 'slider';

      labelSwitch.append(input, slider);
      row.append(info, labelSwitch);
      sponsorCategoriesList.appendChild(row);
    }
  }

  function renderLiveSegments() {
    const segs = Array.isArray(tabContext.segments) ? tabContext.segments : [];
    const highs = Array.isArray(tabContext.highlights) ? tabContext.highlights : [];
    if (!tabContext.isYouTube || (segs.length === 0 && highs.length === 0)) {
      liveSegmentsBox.classList.add('hidden');
      return;
    }

    liveSegmentsBox.classList.remove('hidden');
    liveSegmentsList.textContent = '';

    for (const seg of segs) {
      const item = document.createElement('div');
      item.className = 'live-item';

      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      dot.style.backgroundColor = seg.color || '#00e676';

      const label = document.createElement('span');
      label.textContent = seg.short || seg.label || seg.category;

      const src = document.createElement('span');
      src.className = 'live-src';
      src.textContent = seg.source === 'chapter' ? 'Chapter' : 'SB';

      const range = document.createElement('span');
      range.className = 'live-item-range';
      range.textContent = `${formatTime(seg.start)}–${formatTime(seg.end)}`;

      item.append(dot, label, src, range);
      liveSegmentsList.appendChild(item);
    }

    for (const h of highs) {
      const item = document.createElement('div');
      item.className = 'live-item';

      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      dot.style.backgroundColor = h.color || '#facc15';

      const label = document.createElement('span');
      label.textContent = 'Highlight';

      const range = document.createElement('span');
      range.className = 'live-item-range';
      range.textContent = formatTime(h.time);

      item.append(dot, label, range);
      liveSegmentsList.appendChild(item);
    }
  }

  function renderContextBar() {
    contextActions.textContent = '';

    if (tabContext.isYouTube && tabContext.channel && (tabContext.channel.channelName || tabContext.channel.channelId)) {
      contextBar.classList.remove('hidden');
      contextLabel.textContent = 'Channel';
      contextName.textContent = tabContext.channel.channelName || tabContext.channel.channelId;

      const allowed = isChannelAllowlisted(tabContext.channel, activeState && activeState.allowlistedChannels);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctx-pill${allowed ? ' allowed' : ''}`;
      btn.textContent = allowed ? 'Allowed ✓' : 'Allow channel';
      btn.addEventListener('click', async () => {
        const res = await sendMessage({ type: 'TOGGLE_ALLOWLIST_CHANNEL', channel: tabContext.channel });
        if (res && res.state) {
          render(res.state);
          showFeedback(res.allowed ? 'Channel allowlisted. Reload tab to apply.' : 'Channel removed from allowlist.');
        }
      });
      contextActions.appendChild(btn);
      return;
    }

    if (!tabContext.isYouTube && tabContext.hostname) {
      contextBar.classList.remove('hidden');
      contextLabel.textContent = 'Site';
      contextName.textContent = tabContext.hostname;

      const strictList = (activeState && activeState.popShieldStrictHosts) || [];
      const allowList = (activeState && activeState.popShieldAllowlist) || [];
      const isStrict = strictList.includes(tabContext.hostname);
      const isAllowed = allowList.includes(tabContext.hostname);

      const strictBtn = document.createElement('button');
      strictBtn.type = 'button';
      strictBtn.className = `ctx-pill${isStrict ? ' strict' : ''}`;
      strictBtn.textContent = isStrict ? 'Strict ✓' : 'Strict';
      strictBtn.title = 'Force Strict Mode on this streaming site';
      strictBtn.addEventListener('click', async () => {
        const res = await sendMessage({
          type: 'TOGGLE_POPSHIELD_SITE',
          hostname: tabContext.hostname,
          list: 'strict'
        });
        if (res && res.state) render(res.state);
      });

      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = `ctx-pill${isAllowed ? ' allowed' : ''}`;
      allowBtn.textContent = isAllowed ? 'Allowed ✓' : 'Allow';
      allowBtn.title = 'Allow popups on this site';
      allowBtn.addEventListener('click', async () => {
        const res = await sendMessage({
          type: 'TOGGLE_POPSHIELD_SITE',
          hostname: tabContext.hostname,
          list: 'allow'
        });
        if (res && res.state) render(res.state);
      });

      contextActions.append(strictBtn, allowBtn);
      return;
    }

    contextBar.classList.add('hidden');
  }

  function renderPopShieldSiteChips(state) {
    psSiteChips.textContent = '';
    const strictHosts = (state && state.popShieldStrictHosts) || [];
    const allowHosts = (state && state.popShieldAllowlist) || [];

    if (!strictHosts.length && !allowHosts.length) {
      const empty = document.createElement('span');
      empty.className = 'allow-empty';
      empty.textContent = 'No site overrides yet. Use Strict or Allow on any site.';
      psSiteChips.appendChild(empty);
      return;
    }

    for (const host of strictHosts) {
      const chip = document.createElement('span');
      chip.className = 'allow-chip strict-tag';
      const label = document.createElement('span');
      label.textContent = `Strict: ${host}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.addEventListener('click', async () => {
        const res = await sendMessage({ type: 'TOGGLE_POPSHIELD_SITE', hostname: host, list: 'strict' });
        if (res && res.state) render(res.state);
      });
      chip.append(label, rm);
      psSiteChips.appendChild(chip);
    }

    for (const host of allowHosts) {
      const chip = document.createElement('span');
      chip.className = 'allow-chip';
      const label = document.createElement('span');
      label.textContent = `Allow: ${host}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.addEventListener('click', async () => {
        const res = await sendMessage({ type: 'TOGGLE_POPSHIELD_SITE', hostname: host, list: 'allow' });
        if (res && res.state) render(res.state);
      });
      chip.append(label, rm);
      psSiteChips.appendChild(chip);
    }
  }

  function renderAllowlist(list) {
    allowlistChips.textContent = '';
    if (!Array.isArray(list) || list.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'allow-empty';
      empty.textContent = 'No allowlisted YouTube channels yet.';
      allowlistChips.appendChild(empty);
      return;
    }

    for (const entry of list) {
      const chip = document.createElement('span');
      chip.className = 'allow-chip';

      const name = document.createElement('span');
      name.textContent = entry.name || entry.id;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Remove from allowlist';
      rm.addEventListener('click', async () => {
        const res = await sendMessage({
          type: 'REMOVE_ALLOWLIST_CHANNEL',
          id: entry.id,
          name: entry.name
        });
        if (res && res.state) render(res.state);
      });

      chip.append(name, rm);
      allowlistChips.appendChild(chip);
    }
  }

  function renderUpdateBanner(state) {
    if (!updateBanner || !state) return;
    const info = state.updateInfo;
    if (!shouldShowBanner(info)) {
      updateBanner.classList.add('hidden');
      return;
    }

    updateBanner.classList.remove('hidden');
    if (updateBannerTitle) {
      updateBannerTitle.textContent = `PurePlay v${info.latestVersion} available`;
    }
    if (updateBannerNotes) {
      if (info.notes) {
        updateBannerNotes.textContent = info.notes;
        updateBannerNotes.classList.remove('hidden');
      } else {
        updateBannerNotes.classList.add('hidden');
      }
    }
    if (btnUpdateDownload) {
      btnUpdateDownload.onclick = () => {
        sendMessage({ type: 'OPEN_EXTERNAL_URL', url: info.downloadUrl || info.releaseUrl });
      };
    }
    if (btnUpdateNotes) {
      btnUpdateNotes.onclick = () => {
        sendMessage({ type: 'OPEN_EXTERNAL_URL', url: info.releaseUrl || info.downloadUrl });
      };
    }
    if (btnUpdateDismiss) {
      btnUpdateDismiss.onclick = async () => {
        const res = await sendMessage({ type: 'DISMISS_UPDATE' });
        if (res && res.state) render(res.state);
      };
    }
  }

  function renderAboutUpdateStatus(state) {
    if (toggleUpdateChecks && state) {
      toggleUpdateChecks.checked = state.updateChecksEnabled !== false;
    }
    if (!aboutUpdateStatus || checkingUpdates) return;
    const info = state && state.updateInfo;
    if (!info || !info.checkedAt) {
      aboutUpdateStatus.textContent = '';
      return;
    }
    if (info.lastError) {
      aboutUpdateStatus.textContent = 'Check failed';
    } else if (info.available && info.latestVersion) {
      aboutUpdateStatus.textContent = `v${info.latestVersion} available`;
    } else {
      aboutUpdateStatus.textContent = `Up to date (v${currentManifestVersion})`;
    }
  }

  async function runManualUpdateCheck() {
    if (checkingUpdates) return;
    checkingUpdates = true;
    if (btnCheckUpdate) {
      btnCheckUpdate.disabled = true;
      btnCheckUpdate.textContent = 'Checking…';
    }
    if (btnAboutCheckUpdate) {
      btnAboutCheckUpdate.disabled = true;
      btnAboutCheckUpdate.textContent = 'Checking…';
    }
    if (aboutUpdateStatus) aboutUpdateStatus.textContent = 'Checking GitHub…';
    showFeedback('Checking GitHub for updates…');

    const res = await sendMessage({ type: 'CHECK_FOR_UPDATES', force: true });
    checkingUpdates = false;

    if (btnCheckUpdate) {
      btnCheckUpdate.disabled = false;
      btnCheckUpdate.textContent = 'Check updates';
    }
    if (btnAboutCheckUpdate) {
      btnAboutCheckUpdate.disabled = false;
      btnAboutCheckUpdate.textContent = 'Check for updates';
    }

    if (res && res.state) {
      render(res.state);
    }

    if (!res || !res.ok) {
      const errMsg = (res && res.error) || 'Could not reach GitHub releases.';
      if (aboutUpdateStatus) aboutUpdateStatus.textContent = 'Check failed';
      showFeedback(errMsg);
      return;
    }

    const info = res.updateInfo;
    if (info && info.available && info.latestVersion) {
      if (aboutUpdateStatus) aboutUpdateStatus.textContent = `v${info.latestVersion} available`;
      showFeedback(`Update available: PurePlay v${info.latestVersion}!`);
      if (info.dismissedVersion === info.latestVersion) {
        renderUpdateBanner({ ...res.state, updateInfo: { ...info, dismissedVersion: '' } });
      }
    } else {
      if (aboutUpdateStatus) aboutUpdateStatus.textContent = `Up to date (v${currentManifestVersion})`;
      showFeedback(`You're up to date (PurePlay v${currentManifestVersion}).`);
    }
  }

  function render(state) {
    if (!state) return;
    activeState = state;
    const enabled = state.enabled !== false;

    applyTheme(state.themeMode || 'auto');
    renderUpdateBanner(state);
    renderAboutUpdateStatus(state);

    toggleEnabled.checked = enabled;
    toggleStrip.checked = state.stripPlayerAds !== false;
    toggleNetwork.checked = state.blockNetworkAds !== false;
    toggleCosmetic.checked = state.hidePageAds !== false;
    toggleSponsorBlock.checked = state.sponsorBlockEnabled !== false;
    toggleSbBar.checked = state.sponsorShowBar !== false;
    toggleSbToast.checked = state.sponsorShowToast !== false;
    toggleSbChapters.checked = state.chapterSponsorDetect !== false;
    toggleShorts.checked = Boolean(state.hideShorts);
    toggleEndCards.checked = Boolean(state.hideEndCards);
    toggleZen.checked = Boolean(state.zenMode);
    toggleIdle.checked = state.preventIdlePause !== false;

    togglePsEnabled.checked = state.popShieldEnabled !== false;
    btnModeSmart.classList.toggle('active', state.popShieldMode !== 'strict');
    btnModeStrict.classList.toggle('active', state.popShieldMode === 'strict');
    togglePsOverlays.checked = state.popShieldOverlays !== false;
    togglePsDnr.checked = state.popShieldDnr !== false;
    togglePsTabKiller.checked = state.popShieldTabKiller !== false;

    panelsWrap.classList.toggle('dimmed', !enabled);
    statusDot.classList.toggle('active', enabled);
    statusPill.textContent = enabled ? 'Protected' : 'Paused';
    statusPill.classList.toggle('active', enabled);
    statusPill.classList.toggle('paused', !enabled);

    const stats = state.stats || {};
    statTime.textContent = formatTimeSaved(stats.timeSavedSeconds || 0);
    statPayloads.textContent = formatNumber(stats.payloadAdsBlocked);
    statNetwork.textContent = formatNumber(stats.networkAdsBlocked);
    statSponsors.textContent = formatNumber(stats.sponsorSegmentsSkipped);
    statPopups.textContent = formatNumber(stats.popupsBlocked);

    const cats = state.sponsorCategories || {};
    const catInputs = sponsorCategoriesList.querySelectorAll('input[data-cat]');
    for (const input of catInputs) {
      input.checked = Boolean(cats[input.dataset.cat]);
    }

    if (state.lastBlockedPopup && state.lastBlockedPopup.url && /^https?:\/\//i.test(state.lastBlockedPopup.url)) {
      lastPopupBox.classList.remove('hidden');
      lastPopupUrl.textContent = state.lastBlockedPopup.url;
      const srcHost = String(state.lastBlockedPopup.sourceHost || '')
        .trim()
        .toLowerCase()
        .replace(/^www\./, '');
      if (btnAllowLastPopup) {
        if (srcHost) {
          const alreadyAllowed = (state.popShieldAllowlist || []).includes(srcHost);
          btnAllowLastPopup.classList.remove('hidden');
          btnAllowLastPopup.classList.toggle('allowed', alreadyAllowed);
          btnAllowLastPopup.textContent = alreadyAllowed ? 'Allowed ✓' : 'Allow site';
          btnAllowLastPopup.onclick = async () => {
            const res = await sendMessage({
              type: 'TOGGLE_POPSHIELD_SITE',
              hostname: srcHost,
              list: 'allow',
              forceAdd: true
            });
            if (res && res.state) {
              render(res.state);
              showFeedback(`Added ${srcHost} to PopShield allowlist.`);
            }
          };
        } else {
          btnAllowLastPopup.classList.add('hidden');
        }
      }
      btnOpenLastPopup.onclick = () => {
        sendMessage({ type: 'OPEN_BLOCKED_URL', url: state.lastBlockedPopup.url });
      };
    } else {
      lastPopupBox.classList.add('hidden');
    }

    renderPopShieldSiteChips(state);
    renderAllowlist(state.allowlistedChannels);
    renderContextBar();
    renderLiveSegments();
  }

  async function saveSettings(partial) {
    lastLocalSaveAt = Date.now();
    const res = await sendMessage({
      type: 'UPDATE_SETTINGS',
      settings: partial
    });
    if (res && res.state) {
      render(res.state);
    }
  }

  for (const btn of themeBtns) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.themeMode || 'auto';
      applyTheme(mode);
      saveSettings({ themeMode: mode });
    });
  }

  if (window.matchMedia) {
    try {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', () => {
          if (!activeState || activeState.themeMode === 'auto') {
            applyTheme('auto');
          }
        });
      }
    } catch (_) {}
  }

  const tabBtns = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.panel');
  for (const btn of tabBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      for (const b of tabBtns) {
        const isTarget = b === btn;
        b.classList.toggle('active', isTarget);
        b.setAttribute('aria-selected', String(isTarget));
      }
      for (const p of panels) {
        p.classList.toggle('active', p.id === `panel-${target}`);
      }
    });
  }

  toggleEnabled.addEventListener('change', () => saveSettings({ enabled: toggleEnabled.checked }));
  toggleStrip.addEventListener('change', () => saveSettings({ stripPlayerAds: toggleStrip.checked }));
  toggleNetwork.addEventListener('change', () => saveSettings({ blockNetworkAds: toggleNetwork.checked }));
  toggleCosmetic.addEventListener('change', () => saveSettings({ hidePageAds: toggleCosmetic.checked }));
  toggleSponsorBlock.addEventListener('change', () =>
    saveSettings({ sponsorBlockEnabled: toggleSponsorBlock.checked })
  );
  toggleSbBar.addEventListener('change', () => saveSettings({ sponsorShowBar: toggleSbBar.checked }));
  toggleSbToast.addEventListener('change', () => saveSettings({ sponsorShowToast: toggleSbToast.checked }));
  toggleSbChapters.addEventListener('change', () => saveSettings({ chapterSponsorDetect: toggleSbChapters.checked }));
  toggleShorts.addEventListener('change', () => saveSettings({ hideShorts: toggleShorts.checked }));
  toggleEndCards.addEventListener('change', () => saveSettings({ hideEndCards: toggleEndCards.checked }));
  toggleZen.addEventListener('change', () => saveSettings({ zenMode: toggleZen.checked }));
  toggleIdle.addEventListener('change', () => saveSettings({ preventIdlePause: toggleIdle.checked }));

  togglePsEnabled.addEventListener('change', () => saveSettings({ popShieldEnabled: togglePsEnabled.checked }));
  btnModeSmart.addEventListener('click', () => saveSettings({ popShieldMode: 'smart' }));
  btnModeStrict.addEventListener('click', () => saveSettings({ popShieldMode: 'strict' }));
  togglePsOverlays.addEventListener('change', () => saveSettings({ popShieldOverlays: togglePsOverlays.checked }));
  togglePsDnr.addEventListener('change', () => saveSettings({ popShieldDnr: togglePsDnr.checked }));
  togglePsTabKiller.addEventListener('change', () => saveSettings({ popShieldTabKiller: togglePsTabKiller.checked }));

  btnReset.addEventListener('click', async () => {
    const res = await sendMessage({ type: 'RESET_STATS' });
    if (res && res.state) {
      render(res.state);
      showFeedback('Statistics reset.');
    }
  });

  btnReload.addEventListener('click', async () => {
    const res = await sendMessage({ type: 'RELOAD_YOUTUBE_TAB' });
    showFeedback(res && res.reloaded ? 'Reloading active tab...' : 'Open a web page to reload.');
  });

  function setAboutOpen(open) {
    if (!aboutModal) return;
    aboutModal.classList.toggle('hidden', !open);
    if (open && btnAboutClose) {
      btnAboutClose.focus();
    } else if (!open && btnAbout) {
      btnAbout.focus();
    }
  }

  if (btnAbout && aboutModal) {
    btnAbout.addEventListener('click', () => setAboutOpen(true));
    if (btnAboutClose) {
      btnAboutClose.addEventListener('click', () => setAboutOpen(false));
    }
    aboutModal.addEventListener('click', (e) => {
      if (e.target === aboutModal) setAboutOpen(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !aboutModal.classList.contains('hidden')) {
        setAboutOpen(false);
      }
    });
  }

  if (btnCheckUpdate) {
    btnCheckUpdate.addEventListener('click', runManualUpdateCheck);
  }
  if (btnAboutCheckUpdate) {
    btnAboutCheckUpdate.addEventListener('click', runManualUpdateCheck);
  }
  if (toggleUpdateChecks) {
    toggleUpdateChecks.addEventListener('change', () => {
      saveSettings({ updateChecksEnabled: toggleUpdateChecks.checked });
    });
  }

  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName !== 'local') return;
    if (Date.now() - lastLocalSaveAt < 180) return;
    if (storageSyncTimer) clearTimeout(storageSyncTimer);
    storageSyncTimer = setTimeout(() => {
      storageSyncTimer = null;
      sendMessage({ type: 'GET_STATE' }).then((res) => {
        if (res && res.state) render(res.state);
      });
    }, 80);
  });

  buildSponsorCategoryRows();

  Promise.all([
    sendMessage({ type: 'GET_STATE' }),
    sendMessage({ type: 'GET_ACTIVE_TAB_CONTEXT' })
  ]).then(([stateRes, ctxRes]) => {
    if (ctxRes && ctxRes.ok) tabContext = ctxRes;
    if (stateRes && stateRes.state) render(stateRes.state);
  });
})();
