# Privacy Policy — TAGLine

**Effective Date:** December 21, 2026

TAGLine ("the Extension") is an unofficial, independent browser extension for calculating Hollywood Stock Exchange (HSX) StarBond Estimated Adjust Prices (EAP). TAGLine is not affiliated with, endorsed by, or sponsored by Hollywood Stock Exchange.

## Data Collection & Transmission

**TAGLine does not collect, store on external servers, sell, or share any personal or browsing data.**

- **No analytics or telemetry:** The Extension includes no tracking scripts, analytics services, or third-party SDKs.
- **No external servers:** The Extension communicates exclusively with `https://www.hsx.com/*` using your browser's existing session when you calculate or refresh StarBond EAPs.

## Local Browser Processing & Storage

All operations happen locally within your browser:

- **Active Tab Inspection (`tabs`, `scripting`):** When the Side Panel is open, TAGLine checks whether the active tab is an `hsx.com/security/view/*` page. On HSX StarBond pages, it reads the active page's HTML locally in memory to extract security metadata and attached credits. Non-HSX tabs are ignored immediately.
- **Local Caching & Preferences (`storage`):** Fetched MovieStock metadata (`30m` TTL for active securities, `7d` TTL for delisted securities) and your `Auto` calculation toggle preference are stored locally via `chrome.storage.local` on your device. You can clear this data at any time by removing the Extension or clearing extension storage in your browser settings.

## Contact

For questions or support regarding this Privacy Policy or the Extension, please open an issue on the project's repository or contact the developer via the support email listed on the browser extension store page.
