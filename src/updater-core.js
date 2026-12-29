(function (rootScope) {
  'use strict';

  const GITHUB_OWNER = 'RHT2030';
  const GITHUB_REPO = 'PurePlay';
  const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
  const PAGES_VERSION_URL = `https://rht2030.github.io/${GITHUB_REPO}/version.json`;
  const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
  const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
  const TRUSTED_URL_RE = /^https:\/\/(github\.com\/RHT2030\/PurePlay|rht2030\.github\.io\/PurePlay)(\/|$)/i;
  const VERSION_RE = /^(\d+(?:\.\d+){1,2})(?:-([0-9A-Za-z.-]+))?$/;

  function normalizeVersion(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw.trim().replace(/^[vV]+/, '');
    if (!cleaned || !VERSION_RE.test(cleaned)) return '';
    return cleaned;
  }

  function parseVersionParts(raw) {
    const norm = normalizeVersion(raw);
    if (!norm) return null;
    const m = VERSION_RE.exec(norm);
    const nums = m[1].split('.').map((n) => parseInt(n, 10));
    while (nums.length < 3) nums.push(0);
    return {
      nums,
      pre: m[2] || ''
    };
  }

  /**
   * Compares two semver strings: returns 1 if a > b, -1 if a < b, 0 if equal.
   * Stable releases (e.g. 4.2.0) sort above pre-releases (e.g. 4.2.0-beta.1).
   */
  function compareVersions(a, b) {
    const pa = parseVersionParts(a);
    const pb = parseVersionParts(b);
    if (!pa || !pb) return 0;

    for (let i = 0; i < 3; i++) {
      if (pa.nums[i] > pb.nums[i]) return 1;
      if (pa.nums[i] < pb.nums[i]) return -1;
    }

    if (pa.pre === pb.pre) return 0;
    if (!pa.pre && pb.pre) return 1;
    if (pa.pre && !pb.pre) return -1;

    const aParts = pa.pre.split('.');
    const bParts = pb.pre.split('.');
    const len = Math.max(aParts.length, bParts.length);
    for (let i = 0; i < len; i++) {
      const av = aParts[i];
      const bv = bParts[i];
      if (av === undefined) return -1;
      if (bv === undefined) return 1;
      const aNum = /^\d+$/.test(av);
      const bNum = /^\d+$/.test(bv);
      if (aNum && bNum) {
        const ai = parseInt(av, 10);
        const bi = parseInt(bv, 10);
        if (ai > bi) return 1;
        if (ai < bi) return -1;
      } else if (av !== bv) {
        return av > bv ? 1 : -1;
      }
    }
    return 0;
  }

  function isUpdateAvailable(currentVersion, latestVersion) {
    if (!normalizeVersion(currentVersion) || !normalizeVersion(latestVersion)) return false;
    return compareVersions(latestVersion, currentVersion) > 0;
  }

  function isTrustedUpdateUrl(url) {
    return typeof url === 'string' && TRUSTED_URL_RE.test(url.trim());
  }

  function sanitizeReleaseNotes(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    const cleaned = raw
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/[`*_>~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length <= 180) return cleaned;
    return `${cleaned.slice(0, 177).trim()}...`;
  }

  function parseGitHubRelease(json) {
    if (!json || typeof json !== 'object') return null;
    if (json.draft === true) return null;
    const rawTag = typeof json.tag_name === 'string' ? json.tag_name : '';
    const version = normalizeVersion(rawTag);
    if (!version) return null;

    const releaseUrl = isTrustedUpdateUrl(json.html_url)
      ? json.html_url.trim()
      : RELEASES_PAGE_URL;

    let downloadUrl = releaseUrl;
    if (Array.isArray(json.assets)) {
      const zipAsset = json.assets.find(
        (a) =>
          a &&
          typeof a.name === 'string' &&
          a.name.toLowerCase().endsWith('.zip') &&
          isTrustedUpdateUrl(a.browser_download_url)
      );
      if (zipAsset) {
        downloadUrl = zipAsset.browser_download_url.trim();
      }
    }

    return {
      version,
      tagName: rawTag.trim() || `v${version}`,
      releaseUrl,
      downloadUrl,
      notes: sanitizeReleaseNotes(json.body || ''),
      publishedAt: typeof json.published_at === 'string' ? json.published_at : ''
    };
  }

  function parseVersionManifest(json) {
    if (!json || typeof json !== 'object') return null;
    const version = normalizeVersion(typeof json.version === 'string' ? json.version : json.tagName || '');
    if (!version) return null;

    const releaseUrl = isTrustedUpdateUrl(json.releaseUrl)
      ? json.releaseUrl.trim()
      : RELEASES_PAGE_URL;
    const downloadUrl = isTrustedUpdateUrl(json.downloadUrl)
      ? json.downloadUrl.trim()
      : releaseUrl;

    return {
      version,
      tagName: typeof json.tagName === 'string' && json.tagName.trim() ? json.tagName.trim() : `v${version}`,
      releaseUrl,
      downloadUrl,
      notes: sanitizeReleaseNotes(json.notes || ''),
      publishedAt: typeof json.publishedAt === 'string' ? json.publishedAt : ''
    };
  }

  function buildUpdateState(currentVersion, remoteInfo, prevState, now = Date.now()) {
    const cur = normalizeVersion(currentVersion) || String(currentVersion || '');
    const latest = remoteInfo && normalizeVersion(remoteInfo.version) ? normalizeVersion(remoteInfo.version) : '';
    const prev = prevState && typeof prevState === 'object' ? prevState : {};
    const available = isUpdateAvailable(cur, latest);

    return {
      currentVersion: cur,
      latestVersion: latest,
      available,
      releaseUrl:
        remoteInfo && isTrustedUpdateUrl(remoteInfo.releaseUrl)
          ? remoteInfo.releaseUrl.trim()
          : RELEASES_PAGE_URL,
      downloadUrl:
        remoteInfo && isTrustedUpdateUrl(remoteInfo.downloadUrl)
          ? remoteInfo.downloadUrl.trim()
          : RELEASES_PAGE_URL,
      notes: remoteInfo && typeof remoteInfo.notes === 'string' ? remoteInfo.notes : '',
      publishedAt: remoteInfo && typeof remoteInfo.publishedAt === 'string' ? remoteInfo.publishedAt : '',
      checkedAt: now,
      dismissedVersion: typeof prev.dismissedVersion === 'string' ? prev.dismissedVersion : '',
      notifiedVersion: typeof prev.notifiedVersion === 'string' ? prev.notifiedVersion : '',
      lastError: null
    };
  }

  function shouldShowBanner(updateState) {
    if (!updateState || !updateState.available || !updateState.latestVersion) return false;
    return updateState.dismissedVersion !== updateState.latestVersion;
  }

  function shouldShowNotification(updateState) {
    if (!shouldShowBanner(updateState)) return false;
    return updateState.notifiedVersion !== updateState.latestVersion;
  }

  const api = {
    GITHUB_OWNER,
    GITHUB_REPO,
    RELEASES_API_URL,
    PAGES_VERSION_URL,
    RELEASES_PAGE_URL,
    CHECK_INTERVAL_MS,
    TRUSTED_URL_RE,
    normalizeVersion,
    compareVersions,
    isUpdateAvailable,
    isTrustedUpdateUrl,
    sanitizeReleaseNotes,
    parseGitHubRelease,
    parseVersionManifest,
    buildUpdateState,
    shouldShowBanner,
    shouldShowNotification
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (rootScope && typeof rootScope === 'object') {
    try {
      Object.defineProperty(rootScope, '__zfUpdaterCore', {
        value: api,
        configurable: true,
        writable: false,
        enumerable: false
      });
    } catch (_) {
      rootScope.__zfUpdaterCore = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
