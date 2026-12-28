# TAGLine — Chrome / Edge Side Panel Extension

A zero-build Manifest V3 browser extension that calculates **Hollywood Stock Exchange (HSX)** StarBond Estimated Adjust Prices (**EAP**), 5-movie **TAG** windows, and potential position gains directly alongside live `hsx.com/security/view/<SYMBOL>` pages.

---

## Installation (Unpacked)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `tagline/` repository directory.
4. Navigate to any StarBond page on `https://www.hsx.com/security/view/<SYMBOL>` and click the TAGLine toolbar icon to open the Side Panel.

---

## Domain Isolation & Performance

The extension is strictly scoped so it never interferes with or slows down non-HSX browsing:

* **No `content_scripts`:** Nothing is injected into pages during load (`manifest.json`).
* **Strict `host_permissions`:** Limited to `https://www.hsx.com/*`.
* **Active-tab-only listener (`background.js`):** Ignores background/inactive tabs (`if (!tab?.active) return;`) and only relays `TAB_UPDATED` for the active tab.
* **Fail-fast URL check (`sidepanel.js`):** `inspectActiveTab()` validates `extractSymbolFromUrl(tab?.url)` first and returns immediately on non-HSX pages before reading DOM or storage.
* **Zero-request page inspection:** On StarBond page load, `inspectActiveTab()` reads only the current tab's DOM (`readActiveTabHtml`) and `chrome.storage.local` cache (`hasUpcomingReleaseCredits`)—no HSX network requests are sent until you click **Calculate EAPs** (or enable **Auto**).

---

## Features & UI Workflow

### 1. Top Bar & `Auto` Checkbox
* **Auto (`#auto-calc-toggle`):** Lives in the top bar next to **Refresh** so it remains accessible both before and after results load.
  * Persisted in `chrome.storage.local` under `autoCalculateEap` (defaults to `false`).
  * When **unchecked**, StarBond pages display the **Calculate EAPs** button (`#calc-bar`) so you decide when to fetch attachments.
  * When **checked**, opening a StarBond page with upcoming adjusts automatically runs calculation after a `250ms` debounce (stale runs are cancelled on tab switches via `activeRunId` / `clearResults()`). Checking **Auto** while sitting on an uncalculated StarBond starts calculation immediately; unchecking leaves current results on screen and restores **Calculate EAPs** on the next StarBond page.
* **Refresh (`#refresh-btn`):** Appears once results are displayed and forces `forceRefresh: true` to bypass the local cache.

### 2. Upcoming Adjusts (`UPCOMING ADJUSTS BY RELEASE DATE`)
* Lists scheduled upcoming adjusts for attached MovieStocks that have an exact release date (or month-only date parsed by `parseReleaseDate`), with columns: **Adjust**, **Movie**, **EAP** (with an `"Estimated Adjust Price"` hover tooltip), and **Change**.
* **Change baseline:** The first adjust compares `EAP - currentPrice` (`CURRENT`); subsequent adjusts compare `EAP - priorEap` (`PRIOR EAP`).
* **Same-date delistings:** Films sharing a cash-out date are grouped into a single adjust row, trimmed from the front in ascending `[release_date, tag_gross, symbol]` order, and labeled with the film that has the largest TAG gross.
* **No-reported-gross exclusion (`noErcCashOut`):** Skips delisted zero-gross films, released `$0.01` zero-gross films, and any released film with `grossCents <= 0` once past its opening-weekend box-office update day (`grossUpdateDay`).
* Clicking any row updates the **TAG** table below.

### 3. TAG Window Breakdown & Editable Gross (`TAG FOR <SYMBOL> (<DATE>)`)
* Displays the 5-movie TAG window (newest/highest-priority first) with zebra striping, `Total / divisor`, `EAP`, and the baseline equation (`EAP - BASELINE = Change`).
* **Inline Gross Simulator (`(est.)` / `edit` / `reset`):**
  * On the next adjust (`row.isFirst`), the adjusting movie (first row in the TAG table) displays `(est.)` and an `edit` link before its gross (unless its reported gross has already reached the `250.00` cap).
  * Clicking `edit` opens a money-formatted input box with **Cancel** and **Recalculate** buttons (`Enter` to recalculate, `Escape` to cancel).
  * Entered values are clamped between `[reported_gross, 250.00]` (`minTagGrossCents` floor so you cannot simulate below already-reported box office gross).
  * Clicking **Recalculate** applies `grossOverrides`, updates all downstream EAPs, Changes, TAG windows, and Potential Gain, and turns `edit` into `reset` (which restores the live/cached gross and recalculates). Overrides also reset on **Refresh** or tab navigation.

### 4. Potential Gain (`POTENTIAL GAIN FOR <SYMBOL>`)
* Displayed only when the **first (next)** adjust is selected (`row.isFirst`).
* Shows whether to hold `[STARBOND_SYMBOL]` (`.bond-sym-sm`) **LONG** (`.position-long`, `EAP >= currentPrice`) or **SHORT** (`.position-short`, `EAP < currentPrice`) with a max position of `25,000` shares (`MAX_BOND_SHARES`), and displays the positive potential gain (`|EAP - currentPrice| * 25,000`).

---

## Fetching, Caching & Rate Limiting (`lib/hsx_client.js`)

* Fetches attached MovieStocks sequentially (`credentials: 'include'`) and stops as soon as `5` (`MAX_TAG_SIZE`) valid historical TAG movies (`isValidHistoricalTagMovie`) are collected.
* **Cache (`chrome.storage.local`, `hsx_sec_<SYMBOL>`):** `30 minutes` TTL for active securities; `7 days` TTL for delisted/inactive securities.
* **In-flight deduplication:** Overlapping requests for the same symbol share a single in-flight `Promise` instead of issuing duplicate HTTP requests.
* **Anti-ban pacing:** Minimum `650ms` between requests (plus `0–119ms` jitter) and a `60s` cooldown on HTTP `429` or `503`.

---

## Architecture & Localization

| File | Responsibility |
| :--- | :--- |
| `manifest.json` | MV3 manifest (`sidePanel`, `tabs`, `storage`, `scripting`, `default_locale: "en"`, `https://www.hsx.com/*`) |
| `background.js` | Opens Side Panel on icon click; relays active-tab `TAB_UPDATED` events |
| `lib/hsx_parser.js` | `DOMParser` extraction for StarBonds, MovieStocks (`nodeValue` price-token parsing), and `#credits` |
| `lib/hsx_client.js` | Same-origin fetch, in-flight request deduplication, `chrome.storage.local` TTL cache, pacing, and `429`/`503` cooldown |
| `lib/eap_engine.js` | Pure-JS EAP engine (date/holiday math, Banker's rounding, same-date grouping, `noErcCashOut`, `grossOverrides`, `minTagGrossCents`, money/input helpers) |
| `sidepanel.html` | Side Panel DOM structure with `data-i18n` / `data-i18n-title` hooks |
| `sidepanel.css` | Dark palette styling, zebra TAG table, inline gross editor, `.bond-sym-sm`, `.position-long`/`.position-short` |
| `sidepanel.js` | Tab inspection, `Auto` toggle, progress bar, inline gross editor, Potential Gain card, `chrome.i18n` hydration |
| `_locales/en/messages.json` | `chrome.i18n` English message catalog |
| `test/*.test.mjs` | Node built-in test suites (`eap_engine.test.mjs`, `hsx_parser.test.mjs`, `hsx_client.test.mjs`) |

---

## Running Tests & Packaging

Run the full unit test suite:

```bash
node --test test/*.test.mjs
```

Build a clean Chrome Web Store / Edge Add-ons release archive (`dist/tagline-v<version>.zip`):

```bash
bash scripts/package.sh
```

See [PRIVACY.md](PRIVACY.md) for the extension's privacy policy.

---

## License

Copyright © 2026 Paul Sisson. All rights reserved.

This repository is source-available for transparency and personal inspection. No permission is granted to copy, modify, redistribute, or republish this extension or its source code without prior written consent.
