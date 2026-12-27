# Contributing to PurePlay

Thank you for helping make **PurePlay** faster, cleaner, and more reliable.

## Local Development Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/RHT2030/PurePlay.git
   cd PurePlay
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode**, click **Load unpacked**, and select the repository root folder.

## Running Tests & Syntax Checks

PurePlay uses Node.js's built-in test runner with zero npm dependencies (Node 20+ recommended):

```bash
node --test tests/sanitizer.test.js tests/sponsorblock.test.js tests/popshield.test.js tests/perf.test.js
```

## Packaging a Release ZIP

```bash
python3 scripts/pack.py
```

This writes a clean Chrome-ready archive under `dist/PurePlay-v<version>.zip` (excluding `_metadata/`, `tests/`, `.github/`, and `docs/`) and validates every asset referenced in `manifest.json`.

## Pull Request Guidelines

- Keep `src/sanitizer.js`, `src/sponsorblock-core.js`, and `src/popshield-core.js` zero-dependency and covered by unit tests.
- Avoid permanent polling timers or whole-document `MutationObserver` scans.
- Make sure all 4 test suites and `scripts/pack.py` pass before opening a PR.
