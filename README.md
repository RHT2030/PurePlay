<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="PurePlay Logo" />
  <h1>PurePlay</h1>
  <p><strong>Pure playback on YouTube and streaming sites — pre-playback ad blocker, dual-engine SponsorBlock, Focus mode, and PopShield in Aqua Prism Liquid Glass.</strong></p>
  <p>
    <a href="https://rht2030.github.io/PurePlay/"><img src="https://img.shields.io/badge/Website-PurePlay_Site-0284c7?style=flat-square" alt="Website" /></a>
    <a href="https://github.com/RHT2030/PurePlay/releases/latest"><img src="https://img.shields.io/badge/Release-v4.2.0-22d3ee?style=flat-square" alt="Release v4.2.0" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0ea5e9?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Manifest-V3-38bdf8?style=flat-square" alt="Manifest V3" />
  </p>
</div>

---

## Highlights

- **Zero-Flash Pre-Playback Ad Eradicator** — Strips `adPlacements`, `playerAds`, `adSlots`, feed/Shorts ad tiles, and anti-adblock enforcement payloads before YouTube initializes playback, backed by 13 `declarativeNetRequest` rules.
- **Dual-Engine SponsorBlock + Chapter Sponsor Detector** — Combines privacy-preserving `sponsor.ajay.app` queries (4-char SHA-256 prefix k-anonymity) with native YouTube Chapter sponsor detection so brand-new videos still get colored timeline markers and auto-skip.
- **PopShield (4-Layer Streaming Guard)** — Blocks hijacked `window.open` popups, synthetic hidden `_blank` clicks, `window.blur` popunders, invisible clickjacking overlays, 26 popunder ad networks, and forced cross-site popup tabs.
- **Aqua Prism Liquid Glass (Light, Dark & Auto)** — Syncs automatically with your OS theme or switches live across both the popup Command Center and every in-page overlay.
- **Built-in GitHub Update Checker (Auto + Manual)** — Checks GitHub Releases every 12h (with a static GitHub Pages `version.json` fallback), displays a toolbar `↑` badge, fires a one-time Chrome notification per release, shows a frosted Liquid Glass update banner with **Download ZIP** / **Release notes** / **Dismiss**, and provides 1-click **Check updates** in both the footer and About modal.
- **Zero-Polling Performance** — Precision single-shot next-segment scheduling, `<ytd-popup-container>` scoped observation, subtree-pruned JSON traversal, and 1.5s debounced storage writes.

---

## Install in 30 Seconds (Chrome / Edge / Brave)

1. Download **`PurePlay-v4.2.0.zip`** from the [PurePlay Download Page](https://rht2030.github.io/PurePlay/) or [GitHub Releases](https://github.com/RHT2030/PurePlay/releases/latest).
2. Unzip it into a permanent folder on your computer.
3. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`) and turn on **Developer mode**.
4. Click **Load unpacked** and select the unzipped folder.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt + U` | Unskip the last skipped SponsorBlock segment |
| `Alt + H` | Jump to the video's community Highlight |
| `Alt + Z` | Toggle Zen Watch Mode (hide comments & sidebar) |

---

## Architecture & Benchmarks

| Component | Purpose | Measured Performance |
| --- | --- | --- |
| `src/sanitizer.js` + `src/page-patch.js` | `MAIN`-world pre-playback JSON/fetch/XHR stripping | ~2.4 ms on 10,000+ node payloads |
| `src/sponsorblock-core.js` + `src/sponsorblock.js` | Dual-engine SponsorBlock + Chapter detection & scrubber bar | Zero permanent polling intervals |
| `src/popshield-core.js` + `src/popshield-main.js` | Anti-popup, overlay neutralizer & `webNavigation` tab killer | Zero layout reads on clicks; ~3.2 µs eval |
| `src/background.js` | LRU segment cache, dual DNR rulesets, debounced stats | 1.5 s coalesced disk writes |

Run all unit, integration, and benchmark tests locally (zero npm dependencies):

```bash
node --test tests/sanitizer.test.js tests/sponsorblock.test.js tests/popshield.test.js tests/updater.test.js tests/perf.test.js
```

---

## Built By

Created and open-sourced by **[RHT2030](https://github.com/RHT2030)** under the [MIT License](LICENSE).  
Found a bug or want to suggest an improvement? [Open an issue](https://github.com/RHT2030/PurePlay/issues).
