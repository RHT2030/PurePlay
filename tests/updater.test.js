'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const updater = require(path.join(ROOT, 'src', 'updater-core.js'));

const {
  RELEASES_PAGE_URL,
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
} = updater;

test('1. normalizeVersion, compareVersions, and isUpdateAvailable handle semver & pre-releases', () => {
  assert.equal(normalizeVersion('v4.2.0'), '4.2.0');
  assert.equal(normalizeVersion('V4.10.3'), '4.10.3');
  assert.equal(normalizeVersion('4.2'), '4.2');
  assert.equal(normalizeVersion('4.3.0-beta.1'), '4.3.0-beta.1');
  assert.equal(normalizeVersion('invalid'), '');

  assert.equal(compareVersions('4.2.0', '4.1.9'), 1);
  assert.equal(compareVersions('4.10.0', '4.2.0'), 1);
  assert.equal(compareVersions('4.2.0', '4.2.0'), 0);
  assert.equal(compareVersions('4.2.0', '4.2.0-beta.1'), 1);
  assert.equal(compareVersions('4.2.0-beta.2', '4.2.0-beta.1'), 1);
  assert.equal(compareVersions('4.1.0', '4.2.0'), -1);

  assert.equal(isUpdateAvailable('4.1.0', 'v4.2.0'), true);
  assert.equal(isUpdateAvailable('4.2.0', 'v4.2.0'), false);
  assert.equal(isUpdateAvailable('4.2.0', 'v4.1.0'), false);
  assert.equal(isUpdateAvailable('4.2.0', 'bad'), false);
});

test('2. parseGitHubRelease and parseVersionManifest enforce trusted RHT2030/PurePlay URLs', () => {
  assert.equal(isTrustedUpdateUrl('https://github.com/RHT2030/PurePlay/releases/tag/v4.3.0'), true);
  assert.equal(
    isTrustedUpdateUrl('https://github.com/RHT2030/PurePlay/releases/download/v4.3.0/PurePlay-v4.3.0.zip'),
    true
  );
  assert.equal(isTrustedUpdateUrl('https://rht2030.github.io/PurePlay/version.json'), true);
  assert.equal(isTrustedUpdateUrl('https://evil.example.com/PurePlay-v9.9.9.zip'), false);
  assert.equal(isTrustedUpdateUrl('javascript:alert(1)'), false);

  const valid = parseGitHubRelease({
    tag_name: 'v4.3.0',
    html_url: 'https://github.com/RHT2030/PurePlay/releases/tag/v4.3.0',
    body: '## Highlights\n- **Faster** updater [details](https://github.com/RHT2030/PurePlay)',
    published_at: '2026-12-30T10:00:00Z',
    assets: [
      {
        name: 'PurePlay-v4.3.0.zip',
        browser_download_url:
          'https://github.com/RHT2030/PurePlay/releases/download/v4.3.0/PurePlay-v4.3.0.zip'
      }
    ]
  });
  assert.equal(valid.version, '4.3.0');
  assert.equal(
    valid.downloadUrl,
    'https://github.com/RHT2030/PurePlay/releases/download/v4.3.0/PurePlay-v4.3.0.zip'
  );
  assert.equal(valid.notes.includes('Faster updater details'), true);
  assert.equal(valid.notes.includes('##'), false);

  // Spoofed external URLs must fall back to RELEASES_PAGE_URL
  const spoofed = parseGitHubRelease({
    tag_name: 'v9.0.0',
    html_url: 'https://phishing.example.org/release',
    assets: [
      {
        name: 'PurePlay-v9.0.0.zip',
        browser_download_url: 'https://phishing.example.org/malware.zip'
      }
    ]
  });
  assert.equal(spoofed.releaseUrl, RELEASES_PAGE_URL);
  assert.equal(spoofed.downloadUrl, RELEASES_PAGE_URL);

  // Draft releases ignored
  assert.equal(parseGitHubRelease({ tag_name: 'v5.0.0', draft: true }), null);

  assert.ok(sanitizeReleaseNotes('a'.repeat(300)).length <= 180);
});

test('3. buildUpdateState, shouldShowBanner, and shouldShowNotification respect dismissal & new versions', () => {
  const remote43 = {
    version: '4.3.0',
    releaseUrl: 'https://github.com/RHT2030/PurePlay/releases/tag/v4.3.0',
    downloadUrl: 'https://github.com/RHT2030/PurePlay/releases/download/v4.3.0/PurePlay-v4.3.0.zip',
    notes: 'Speed boost'
  };

  const s1 = buildUpdateState('4.2.0', remote43, null, 1000);
  assert.equal(s1.available, true);
  assert.equal(shouldShowBanner(s1), true);
  assert.equal(shouldShowNotification(s1), true);

  // Already notified for 4.3.0 -> banner stays visible, notification does NOT repeat
  const s2 = buildUpdateState('4.2.0', remote43, { notifiedVersion: '4.3.0' }, 2000);
  assert.equal(shouldShowBanner(s2), true);
  assert.equal(shouldShowNotification(s2), false);

  // Dismissed 4.3.0 -> neither banner nor notification shows
  const s3 = buildUpdateState(
    '4.2.0',
    remote43,
    { notifiedVersion: '4.3.0', dismissedVersion: '4.3.0' },
    3000
  );
  assert.equal(shouldShowBanner(s3), false);
  assert.equal(shouldShowNotification(s3), false);

  // Newer release 4.4.0 arrives -> both banner and notification re-activate!
  const remote44 = { ...remote43, version: '4.4.0' };
  const s4 = buildUpdateState(
    '4.2.0',
    remote44,
    { notifiedVersion: '4.3.0', dismissedVersion: '4.3.0' },
    4000
  );
  assert.equal(shouldShowBanner(s4), true);
  assert.equal(shouldShowNotification(s4), true);
});

test('4. docs/version.json matches manifest.json version and validates cleanly', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'version.json'), 'utf8'));
  const parsed = parseVersionManifest(versionJson);

  assert.ok(parsed, 'docs/version.json must parse cleanly');
  assert.equal(parsed.version, manifest.version);
  assert.equal(isTrustedUpdateUrl(parsed.releaseUrl), true);
  assert.equal(isTrustedUpdateUrl(parsed.downloadUrl), true);
});
