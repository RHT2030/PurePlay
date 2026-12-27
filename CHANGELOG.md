# Changelog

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
