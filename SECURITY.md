# Security & Privacy Policy

## Privacy Guarantees

- **100% Local Execution:** All ad-payload stripping, network filtering (`declarativeNetRequest`), cosmetic hiding, and PopShield anti-popup protections run entirely locally inside your browser.
- **Zero Telemetry:** PurePlay does not collect analytics, usage telemetry, browsing history, or user identifiers.
- **Privacy-Preserving SponsorBlock Queries:** When querying `https://sponsor.ajay.app/api/skipSegments/{prefix}`, PurePlay computes `SHA-256(videoId)` locally and sends only the **first 4 hex characters** (k-anonymity), never your full video ID.

## Reporting a Vulnerability

If you discover a security or privacy issue in PurePlay, please do **not** exploit it publicly:

1. Open a **Private Security Advisory** on GitHub: `https://github.com/RHT2030/PurePlay/security/advisories/new`
2. Or file a minimal report without sensitive payloads via [GitHub Issues](https://github.com/RHT2030/PurePlay/issues).
