# Changelog

## v4.2.0 — GitHub Update Checker (Auto + Manual), Bug Audit & Speed Polish
- **Built-in GitHub Update Checker:** Automatically checks GitHub Releases every 12 hours via `chrome.alarms` (with `docs/version.json` fallback for API rate-limit resilience), validates all download URLs strictly against `RHT2030/PurePlay`, shows a `↑` toolbar badge, fires a one-time Chrome desktop notification per release, and displays a frosted Aqua Prism Liquid Glass update banner with **Download ZIP**, **Release notes**, and **Dismiss**.
- **Manual Update Check & Auto-Check Toggle:** Added 1-click **Check updates** in the popup footer and **Check for updates** + **Auto-check GitHub releases** toggle inside the About modal.
- **Bug fixes & optimizations:** Fixed `<a href="#">` button-links in PopShield so they never trigger same-site hijack false positives, fixed `extractVideoId` strict YouTube domain matching, added `"Ad:"` / `"Advertisement"` chapter detection, disconnected `playerObserver` off watch pages, combined PopShield ad-URL regexes and port-aware URL parsing, added O(1) `isYouTubeApiUrl` fast-guard, skipped removal-only mutation batches in `content-bridge.js`, and debounced `popup.js` storage refreshes.

## v4.1.0 — PopShield Precision Fix, Bug Audit & Zero-Layout Click Path
- **Fixed PopShield blocking legitimate links & new tabs:** Smart Mode now allows normal buttons, `[role="button"]`, React/SPA clickable cards, redirect links, detached `<a target="_blank">.click()`, and legitimate iframe/OAuth links while still blocking streaming `<video>`/player click hijacks, same-site link hijacks, ad networks, `no-user-gesture` popups, and `>=2` popup bursts.
- **Added 1-click "Allow Site":** Both the in-page PopShield toast and the popup's *Last blocked popup* card now include an instant **Allow Site** action alongside **Open Once**.
- **Zero-layout normal browsing clicks:** Removed `getBoundingClientRect()`, `getComputedStyle()`, `closest()`, and `querySelectorAll()` from ordinary page clicks; interaction inspection now runs lazily only when `window.open`, `_blank` `a.click()`, or `_blank` `form.submit()` executes.
- **SponsorBlock, Sanitizer & Service Worker fixes:** Fixed pause/resume play events rebuilding the timeline bar, added MV3 cold-start retry in `loadVideoSegments`, preserved SPA `zf:chapters` across rapid navigations, added O(1) chapter/sanitizer key guards, and eliminated redundant startup `chrome.storage.local` writes.

## v4.0.0 — PurePlay Liquid Glass & Open-Source Launch
- Rebranded to **PurePlay** with a sculpted 4× supersampled frosted shield-droplet + silver rim logo.
- Redesigned popup and all in-page overlays (SponsorBlock tooltips, segment pill, skip toast, highlight chip, PopShield toast) in **Aqua Prism Liquid Glass** with synced **Auto / Light / Dark** themes.
- Added in-app **About PurePlay** Liquid Glass modal crediting **RHT2030** with GitHub & Issue links.
- Added MIT `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, reproducible `scripts/pack.py`, GitHub Actions CI & Release workflows, and GitHub Pages landing site (`docs/`).

## v3.1.0 — Zero-Polling Performance Rewrite
- Replaced permanent `250ms`/`1000ms` SponsorBlock intervals with precision single-shot `setTimeout` next-segment scheduling.
- Anchored YouTube dialog observer directly to `<ytd-popup-container>` and batched `INCREMENT_BLOCKED` IPC calls.
- Added subtree-pruned JSON traversal (`SKIP_BRANCH_KEYS`), single pre-compiled `TEXT_MARKER_RE`, fast-path HTTP URL parsing + O(1) domain `Set` matching in PopShield, lazy PopShield toast CSS injection, and 1.5s debounced background storage writes.

## v3.0.0 — PopShield & Dual-Engine SponsorBlock
- Added **PopShield** 4-layer anti-popup, anti-popunder, invisible clickjacking overlay neutralizer, 26 DNR rules, and escaped popup tab killer (`webNavigation`).
- Mounted SponsorBlock timeline markers directly on `.ytp-progress-bar` to align accurately on chaptered videos, and added native **YouTube Chapter Sponsor Detection** + interactive `.zf-player-pill` segment popover.

## v2.0.0 — SponsorBlock & Focus Mode
- Integrated privacy-preserving SponsorBlock (4-char SHA-256 prefix k-anonymity), timeline markers, Unskip toast (`Alt+U`), Highlight jump (`Alt+H`), Focus mode (Hide Shorts, Hide End-Screens, Zen Watch Mode `Alt+Z`, Prevent Idle Pause), and per-channel allowlisting.

## v1.0.0 — Initial Pre-Playback Ad Blocker
- Built 3-layer MV3 pre-playback YouTube ad eradicator (`MAIN`-world payload stripping, static DNR ruleset, cosmetic CSS).
