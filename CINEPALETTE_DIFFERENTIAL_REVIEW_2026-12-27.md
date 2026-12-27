# Differential Security Review — Guess That Cinepalette

**Date:** 2026-12-27  
**Baseline Commit:** `916d291` (`main`)  
**Scope:** Working tree diff covering security hardening (`insecure-defaults` + `sharp-edges`), UI motion/reduced-motion/hover polish, deterministic Playwright E2E coverage, and two production bugs surfaced by E2E testing.

---

## 1. Executive Summary

| Severity | Residual Open Findings | Resolved in This Diff |
| --- | --- | --- |
| 🔴 CRITICAL | 0 | 0 |
| 🟠 HIGH | 0 | 2 |
| 🟡 MEDIUM | 0 | 6 |
| 🟢 LOW | 0 | 2 |

**Overall Risk:** LOW (after fixes)  
**Recommendation:** **APPROVE**

**Key Metrics:**
- Files analyzed: 100% of changed files (13 modified + 6 new files across `functions/`, `_headers`, `js/`, `styles/`, `tests/`, `e2e/`, `scripts/`).
- Codebase size strategy: **SMALL/MEDIUM — DEEP** (16 production source/config files in `functions/`, `_headers`, `js/`, `data/`).
- Unit tests: **28 / 28 passing** (`node --test tests/*.test.mjs`, including 4 new TMDB proxy security tests and 3 new API hardening assertions).
- Playwright E2E tests: **24 / 24 passing** (`npx playwright test --repeat-each=3`, 0 flakes, 0 console/page errors across Desktop Chrome and Mobile Chrome `Pixel 7`).
- Security regressions detected: **0** (all removed code was replaced by stricter controls or equivalent non-scroll-snap swipe physics).

---

## 2. What Changed

**Commit Range:** `916d291..WORKTREE`

| File | +Lines | -Lines | Risk | Blast Radius |
| --- | --- | --- | --- | --- |
| `functions/api/tmdb/[[path]].js` | +120 | -46 | HIGH | MEDIUM (`onRequest`: 13 refs; sole server proxy) |
| `_headers` | +3 | -3 | HIGH | CRITICAL (applies to `/*` globally) |
| `js/api.js` | +37 | -15 | HIGH | HIGH (`sanitizeImageUrl`: 17, `tmdbFetch`: 12, `callGemini`: 10, `buildTmdbUrl`: 7) |
| `js/shell.js` | +16 | -7 | HIGH | MEDIUM (`renderContextStrip`: 11, `updateSidebarDailyMeta`: 5) |
| `js/redirect.js` | +9 | -2 | MEDIUM | LOW (legacy `palette.html` shim) |
| `js/deduction.js` | +1 | -1 | MEDIUM | LOW (`fetchMysteryTarget`: 2; fixes TV/Anime endpoint bug) |
| `js/ui.js` | +82 | -70 | MEDIUM | LOW (`initSwipeDrawer`: 3; fixes mobile drawer scroll-snap focus bug) |
| `js/screening.js` | +11 | -7 | LOW | MEDIUM (`renderStillsStage`: 8) |
| `js/palette-canvas.js` | +2 | -2 | LOW | LOW (`renderDominantSwatches`: 3) |
| `styles/tokens.css`, `styles/base.css`, `styles/games.css` | +395 | -94 | LOW | LOW (UI motion, `@media (hover: hover)`, `prefers-reduced-motion`) |
| `tests/proxy.test.mjs`, `tests/core.test.mjs`, `e2e/*`, `scripts/serve-static.mjs`, `playwright.config.mjs` | +480 | -0 | LOW | LOW (test infrastructure only) |

---

## 3. Audit Findings Resolved in This Diff (`insecure-defaults` + `sharp-edges`)

### 🟠 HIGH: Upstream TMDB Error Body & Env Var Name Leakage (`debug-features`)
- **Location:** `functions/api/tmdb/[[path]].js:78-86, 153-163` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** Non-2xx upstream TMDB responses were returned verbatim (`bodyText`) with `Content-Type: application/json`, leaking raw upstream error payloads/messages (and allowing non-JSON HTML error smuggling). Additionally, missing server config returned `TMDB_API_KEY_NOT_CONFIGURED` naming the exact server environment variable.
- **Resolution:** Non-2xx responses now pass through `mapUpstreamErrorStatus()` returning generic sanitized JSON with `Cache-Control: no-store`. Successful responses validate `Content-Type` includes `application/json` and cap body size at 2 MB (`MAX_UPSTREAM_BYTES`). Missing key returns generic `PROXY_UNAVAILABLE`.
- **Verification:** Covered by `tests/proxy.test.mjs` (`401` upstream body scrubbed, `200 text/html` rejected as `502`, missing key omits `TMDB_API_KEY`).

### 🟠 HIGH: Cross-Site Referer Bypass, Unconditional `include_adult`, and Unvalidated Proxy Query Values (`fail-open-security` + `sharp-edges`)
- **Location:** `functions/api/tmdb/[[path]].js:67-140` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:**
  1. Origin isolation checked `Sec-Fetch-Site` and `Origin` (omitted on same-origin `GET`s and some cross-site navigations) without checking `Referer`.
  2. `include_adult=false` was only enforced if the caller supplied `include_adult`, relying fail-open on upstream defaults when omitted.
  3. Structured query values (`sort_by`, `with_genres`, `vote_count.gte`, dates, languages) were forwarded with only `.slice(0, 160)`.
  4. Path segments were not explicitly rejected for `..`, `%`, or `\` prior to joining.
- **Resolution:** Added strict same-origin `Referer` enforcement (malformed or foreign `Referer` returns `403`, added `Referer` to `Vary`), unconditional `include_adult=false` on `search/*` and `discover/*`, strict per-parameter allowlists/regex validators in `validateQueryParam()`, and explicit traversal/encoding segment rejection.
- **Verification:** Covered by `tests/proxy.test.mjs`.

### 🟡 MEDIUM: Gemini API Key Passed in URL Query Parameter (`sharp-edges`)
- **Location:** `js/api.js:519-520` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** `callGemini` sent the user's Gemini API key in `?key=...`, exposing the secret in browser history, network URLs, proxy logs, and `performance.getEntriesByType('resource')`. Also `timeoutMs` had no lower/upper bounds (`0` or negative values caused immediate abort/undefined behavior), and `tmdbFetch` had no default timeout.
- **Resolution:** Moved Gemini auth to the `x-goog-api-key` request header, stripped whitespace from keys on save and send, clamped `timeoutMs` to `[1000, 30000]`, and added a bounded `12000ms` default `AbortController` timeout to `tmdbFetch`.
- **Verification:** Covered by `tests/core.test.mjs` (`callGemini` verifies no `key=` in URL and exact `x-goog-api-key` header).

### 🟡 MEDIUM: Overly Permissive Image Host Check & Unvalidated TMDB Endpoint Builder (`sharp-edges`)
- **Location:** `js/api.js:45, 107-122` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** `sanitizeImageUrl` allowed any `*.tmdb.org` subdomain (broader than CSP `img-src https://image.tmdb.org`) and did not reject embedded credentials, custom ports, or non-`/t/p/` paths. `buildTmdbUrl` accepted arbitrary endpoint strings including `..` or full URLs.
- **Resolution:** Tightened `sanitizeImageUrl` to exact `https://image.tmdb.org/t/p/...` with no credentials or port. `buildTmdbUrl` now fails closed (`throw new Error('Invalid TMDB endpoint')`) on `..` or non-`[A-Za-z0-9/_-]` characters.
- **Verification:** Covered by `tests/core.test.mjs`.

### 🟡 MEDIUM: Raw HTML Sinks in Shared Shell Helpers (`sharp-edges`)
- **Location:** `js/shell.js:373-409` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** `renderContextStrip` accepted an unescaped `cfg.html` sink and `updateSidebarDailyMeta` accepted raw `dotsHtml` into `innerHTML`, creating latent XSS footguns for callers.
- **Resolution:** Replaced `renderContextStrip` body with `textEl.textContent = String(cfg.text)` and refactored `updateSidebarDailyMeta` to accept structured `dots` validated against `ALLOWED_DAILY_DOT_CLASSES`.

### 🟡 MEDIUM: CSP, COOP, and Permissions-Policy Hardening (`permissive-access`)
- **Location:** `_headers:2, 7-8` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** Missing `frame-src 'none'` and `worker-src 'none'` directives in CSP; `Cross-Origin-Opener-Policy: same-origin-allow-popups` was broader than needed (app opens no OAuth popups); `Permissions-Policy` included deprecated `interest-cohort=()`.
- **Resolution:** Added `frame-src 'none'; worker-src 'none'` to CSP, tightened COOP to `same-origin`, and removed deprecated `interest-cohort=()`. Note: `style-src 'unsafe-inline'` remains intentionally required for dynamic swatch hex dots (`style="background:#..."`) and distribution bar widths.

### 🟡 MEDIUM: Unfiltered Query Forwarding in Legacy `palette.html` Redirect (`sharp-edges`)
- **Location:** `js/redirect.js:3-6` (baseline `916d291`)
- **Shape:** Unconditional
- **Description:** Forwarded arbitrary `window.location.search` query parameters verbatim to `./index.html`.
- **Resolution:** Now allowlists only a valid base64url `?c=` challenge token (`/^[A-Za-z0-9_-]{1,2048}$/`).

### 🟡 MEDIUM (Functional Bug Caught by E2E): TV Series & Anime Deduction Targets Fetched `/movie/:id` Instead of `/tv/:id`
- **Location:** `js/deduction.js:292` (baseline `916d291`)
- **Description:** `endpoint` was `'discover/tv'` or `'discover/movie'`, so `endpoint === 'tv'` was always false, causing TV Series and Anime Deduction targets to fetch movie profiles by TV ID.
- **Resolution:** Fixed to `endpoint === 'discover/tv'`. Verified end-to-end with deterministic Breaking Bad (TV Series) and Attack on Titan (Anime) rounds on both desktop and mobile.

---

## 4. `insecure-defaults` Coverage, Limits & Refuted Candidates

- **Scope audited:** `functions/api/tmdb/[[path]].js`, `_headers`, `js/*.js` (11 files), `data/*.json` (3 files) — **16 / 16 production files scanned (100%)**.
- **Categories run:** All 6 (`fallback-secrets`, `default-credentials`, `fail-open-security`, `weak-crypto`, `permissive-access`, `debug-features`), each with both `.json` seed patterns and stack-specific derived patterns (0 `unsearched_categories`, 0 `seed_only_sweeps`, 0 `unadjudicated` items).
- **Refuted candidates:**

| Location | Category | Step Refuted | Reason |
| --- | --- | --- | --- |
| `js/screening.js:79,88,634,765,1112` | `weak-crypto` | Step 3 | `hashString`/`mulberry32`/`Math.random` used solely for non-security daily puzzle seeding and quiz shuffling. |
| `js/challenge.js:37,43,75,83` | `weak-crypto` | Step 3 | Base64/Base64URL encodes public shareable puzzle IDs, not secrets or authentication tokens. |
| `js/main.js:278` | `debug-features` | Step 3 | Client-side `console.error` on fatal boot failure; no server response or secret exposure. |
| `js/api.js:96` | `fail-open-security` | Step 3 | `if (!filter || filter === 'All') return true` is UI industry filter matching, not an authz decision. |
| `js/deduction.js:66,68,144,145` & `js/state.js:333,368` | `sharp-edges` | Phase 4 | Intentional `== null` / `!= null` nullish checks on numeric/optional values; no type-coercion vulnerability. |
| `scripts/serve-static.mjs:44` | `permissive-access` | Step 1 | Test-only static server bound strictly to loopback `127.0.0.1` with root-prefix path traversal guard. |

---

## 5. Test Coverage & Blast Radius Verification

- **Unit Tests (`npm test` / `node --test tests/*.test.mjs`):** **28 / 28 passing** (`tests/proxy.test.mjs`, `tests/core.test.mjs`, `tests/challenge.test.mjs`, `tests/data.test.mjs`, `tests/deduction.test.mjs`, `tests/screening.test.mjs`).
- **Playwright E2E (`npx playwright test --repeat-each=3`):** **24 / 24 passing** across `Desktop Chrome` and `Mobile Chrome (Pixel 7)` covering:
  - Movie Deduction round (`index.html`: wrong guess feedback card with genres, studio logo, cast portraits -> winning guess reveal)
  - TV Series & Anime Deduction rounds (`index.html` via sidebar format filters)
  - `palette.html` redirect -> Color Palette swatch reveal & choice round -> 3 Stills hard crop, Still 2 unlock, and post-answer uncrop
  - `prefers-reduced-motion: reduce` verification
  - Zero uncaught `pageerror` or `console.error` events; all external hosts mocked or blocked offline.
- **Static checks:** `node --check` passes across all `js/*.js` and `functions/api/tmdb/*.js`; 0 un-gated `:hover` rules across `styles/*.css`; 0 inline HTML event handlers.

---

## 6. Historical Context & Analysis Methodology

- **Git history check:** Inspected commits `b82287a..c74922e` across `_headers`, `functions/api/tmdb/[[path]].js`, `js/api.js`, `js/ui.js`, `js/deduction.js`, `js/shell.js`, and `js/redirect.js`. No security guard from prior commits (`7bb558d` Security Audit or `b82287a`) was weakened or removed; every modification strictly narrowed surface area or fixed a verified bug.
- **Limitations:** Client-side custom API keys (`tmdbApiKey`, `geminiApiKey`) are optional user-provided overrides stored in `localStorage` because the app has no user-account backend; this is intentional and gated behind an explicit Advanced Settings disclosure. Live Cloudflare Pages deployment headers should be spot-checked after pushing.
- **Confidence:** **HIGH** across all modified files and verified runtime paths.
