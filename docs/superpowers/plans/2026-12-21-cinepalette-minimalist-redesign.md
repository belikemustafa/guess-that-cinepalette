# Guess That Cinepalette Minimalist Unified Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Guess That Cinepalette into a mobile-first (99% phone usage), minimalist, single-shell editorial cinema web app unifying Deduction, Color Palette, and 3 Stills with one shared theme and one swipeable slide-out sidebar housing all settings and secondary controls.

**Architecture:** Single-page zero-build static app (`index.html`) using native ES modules (`js/*.js`), vanilla CSS design tokens (`styles/*.css`), and JSON registries (`data/*.json`), backed by the existing Cloudflare Pages Function (`functions/api/tmdb/[[path]].js`) and a lightweight `palette.html` redirect shim that preserves legacy `#palette`, `#stills`, `#challenge`, and `?c=` URLs.

**Tech Stack:** Semantic HTML5 (`<dialog>`, native swipeable scroll-snap drawer, `<meta name="color-scheme">`), Vanilla CSS (custom properties, responsive CSS Grid/Flexbox, `svh`/`dvh`, `prefers-reduced-motion`), Vanilla JavaScript ES Modules, Node.js `node:test` for unit tests, local HTTP server + headless browser verification for mobile (390×844) & desktop (1280×800).

**Spec:** [2026-12-21-cinepalette-minimalist-redesign-design.md](../specs/2026-12-21-cinepalette-minimalist-redesign-design.md)

## Global Constraints

- **Mobile-first (99% phone usage — P0):** Design for 360px–430px portrait phones first. Tap targets `>= 44×44px`, single 56px top bar fits cleanly on one row at 360px without wrapping, text inputs `>= 16px` (prevents iOS focus zoom), `100svh` drawer sheet height, single root vertical scroll container, zero horizontal overflow.
- **Minimalist main screen:** Only the 56px header (`[☰] Cinepalette` + `Deduction | Palette | 3 Stills`) and direct gameplay controls appear on screen. All settings, filters, customization, Daily/Rewatch, Challenge Builder, Tile Studio, Stats, How to Play, and `← Dracs Apps` live in the slide-out sidebar.
- **Editorial Cinema Theme (Option 1):** Warm charcoal Dark (`#0e0e10`, default) + warm archival paper Light (`#f6f3ed`) + muted brass accent (`#d4a054` / `#9a671c`) + `Newsreader`, `Inter`, `JetBrains Mono`. Zero starfield/bokeh/sparkle canvases, zero neon glows, zero gradient headlines, zero Tailwind CDN, zero fake/mock leaderboard or stories.
- **Zero-build static compatibility:** Relative asset/data paths (`./styles/...`, `./js/...`, `./data/...`), root-relative `/api/tmdb` with graceful user-key fallback, hardened `_headers` CSP (`script-src 'self'`, no inline `onclick` handlers).
- **Backward compatibility:** Preserve `#challenge=<base64>`, `?c=<base64url>`, `palette.html#palette`/`#stills`/`#challenge`/`?c=...`, and migrate existing `localStorage` keys (`cinespotle_v4_state`, `cp_*`).

## Review Focus

1. **Tiny phone viewport (360×740) top bar & horizontal overflow:** Header brand + 3 mode tabs must never wrap onto two lines or clip horizontally at 360px width, and no guess card, tile grid, palette canvas, or still strip may cause `scrollWidth > clientWidth`.
2. **Legacy URL & challenge payload routing:** Opening `palette.html#stills`, `palette.html?c=<token>`, `index.html#challenge=<token>`, or malformed/oversized challenge payloads must safely route or gracefully fall back without XSS or crashes.
3. **Storage migration from old monoliths:** Corrupt, partial, or legacy `cinespotle_v4_state` / `cp_*` `localStorage` data (including invalid tile fields, out-of-range column counts, or blocked `localStorage`) must sanitize safely with zero unhandled exceptions.
4. **Cross-tab session & timer safety:** Switching from Palette/3 Stills to Deduction and back must immediately clear active countdown timers (preventing phantom timeout penalties on another tab) while preserving Deduction's in-progress round state intact.
5. **No-API / offline / missing Gemini key degradation:** When `/api/tmdb` returns 503/404 (e.g., GitHub Pages or local static server without a TMDB key) or no Gemini key is saved, every view must show a clear, actionable non-blocking message pointing to Sidebar → Settings → Advanced & API instead of hanging or throwing unhandled rejections.

---

### Task 1: Static Data Registries (`data/*.json`) & Editorial Design System (`styles/*.css`, `favicon.svg`)

**Files:**
- Create: `data/config.json`
- Create: `data/tiles.json`
- Create: `data/pools.json`
- Create: `styles/tokens.css`
- Create: `styles/base.css`
- Create: `styles/games.css`
- Modify: `favicon.svg`
- Test: `tests/data.test.mjs`

**Interfaces:**
- Produces: Valid JSON schemas for formats, industries, illustration styles, column presets, default + 27 quick-add tiles, 7 catalog pools, and CSS custom property tokens (`--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--accent`, `--match-*`, `--close-*`, `--danger-*`) with dark/light/system `<meta name="color-scheme">` + `[data-theme]` support, mobile-first layout primitives, native `<dialog>` swipeable drawer styles, and gameplay styles.

- [ ] **Step 1:** Write `tests/data.test.mjs` validating JSON syntax and required fields in `data/config.json`, `data/tiles.json`, and `data/pools.json`.
- [ ] **Step 2:** Create `data/config.json`, `data/tiles.json`, `data/pools.json`, `styles/tokens.css`, `styles/base.css`, `styles/games.css`, and minimalist `favicon.svg`.
- [ ] **Step 3:** Run `node --test tests/data.test.mjs` and confirm PASS.

---

### Task 2: Core State, Storage Migration, Calendar Daily & API Client (`js/state.js`, `js/api.js`, `js/theme-init.js`)

**Files:**
- Create: `js/theme-init.js`
- Create: `js/state.js`
- Create: `js/api.js`
- Test: `tests/core.test.mjs`

**Interfaces:**
- Consumes: `data/tiles.json`, `data/pools.json`, `data/config.json`
- Produces:
  - `state.js`: `loadAppState()`, `saveAppState()`, `getDailyNumber(date)`, `getTodayDateKey(date)`, `recordDeductionResult(won, guesses, opts)`, `recordScreeningResult(game, won, score, opts)`, `markDeductionDayCompleted(dayNumber, result)`, `applyThemePreference(pref)`
  - `api.js`: `escapeHtml()`, `sanitizeDisplayText()`, `sanitizeImageUrl()`, `sanitizeHexColor()`, `isValidTmdbPath()`, `tmdbImageUrl()`, `tmdbFetch()`, `searchTmdbMulti()`, `searchTmdbMovies()`, `fetchDeductionProfile()`, `fetchEnrichedMovieDetails()`, `fetchPersonTopOtherWorks()`, `callGemini()`

- [ ] **Step 1:** Write `tests/core.test.mjs` testing calendar day number progression, legacy `cinespotle_v4_state` & `cp_*` migration, malformed storage resilience, XSS/URL/hex sanitizers, and stats recording (including friend-challenge exclusion).
- [ ] **Step 2:** Implement `js/theme-init.js`, `js/state.js`, and `js/api.js`.
- [ ] **Step 3:** Run `node --test tests/core.test.mjs` and confirm PASS.

---

### Task 3: Accessible UI Primitives, Native Swipeable Drawer & Unified Shell (`js/ui.js`, `js/shell.js`)

**Files:**
- Create: `js/ui.js`
- Create: `js/shell.js`

**Interfaces:**
- Consumes: `js/state.js`, `js/api.js`, `data/config.json`
- Produces:
  - `ui.js`: `showToast(msg, ms)`, `playSound(type)`, `copyText(text, successMsg)`, `initSwipeDrawer(dialogEl, openBtn, closeBtn)`, `openDialog(id)`, `closeDialog(id)`, `setupDialogLightDismiss()`, `createSvgIcon(name)`
  - `shell.js`: `initShell(callbacks)`, `setActiveTabUI(mode)`, `syncSidebarUI(mode, context)`, `renderContextStrip(cfg)`, `openStatsModal()`, `openHelpModal()`

- [ ] **Step 1:** Implement `js/ui.js` with `modern-web-guidance` native `<dialog>` swipe-to-close scroll-snap drawer + Baseline fallbacks (`animation-timeline` scroll listener fallback, `scroll-initial-target` rAF fallback, `closedby` Safari pointer fallback), Web Audio chimes, toast, and inline SVG icon helper.
- [ ] **Step 2:** Implement `js/shell.js` wiring the 56px header mode tabs, dynamic per-game sidebar Game Options, Settings (Dark/Light/System theme, 30s Timer, Sound, collapsible Advanced & API keys/cache), Statistics modal (3 real game tabs), and How to Play modal.

---

### Task 4: Deduction Engine (`js/deduction.js`)

**Files:**
- Create: `js/deduction.js`
- Test: `tests/deduction.test.mjs`

**Interfaces:**
- Consumes: `js/state.js`, `js/api.js`, `js/ui.js`, `data/tiles.json`
- Produces: `evaluateGuessAgainstTarget(guess, target)`, `initDeduction(hooks)`, `startDeductionRound(opts)`, `getDeductionState()`, `openRewatchModal()`, `openTileStudioModal()`, `openHintsModal()`, `onDeductionFilterChanged()`, `onDeductionActivated()`

- [ ] **Step 1:** Write `tests/deduction.test.mjs` testing `evaluateGuessAgainstTarget` (exact match, close year/rating/box office, higher/lower arrows, cross-role cast matches, genre overlaps, industry classification).
- [ ] **Step 2:** Implement `js/deduction.js` porting all real Deduction gameplay (live TMDB search + optional Gemini enrichment when key set, 10-guess scrollable stack with 10-segment bar, customizable 27-preset Tile Studio, 5-try locked Hints modal with 5 categories, 50-day calendar Rewatch Archive with solved badges, inline two-step Give up confirm, spoiler-free share copy, preserved session across tab switches).
- [ ] **Step 3:** Run `node --test tests/deduction.test.mjs` and confirm PASS.

---

### Task 5: Palette Canvas Engine (`js/palette-canvas.js`) & Screening Engine (`js/screening.js`)

**Files:**
- Create: `js/palette-canvas.js`
- Create: `js/screening.js`
- Test: `tests/screening.test.mjs`

**Interfaces:**
- Consumes: `js/state.js`, `js/api.js`, `js/ui.js`, `data/pools.json`, `data/config.json`
- Produces:
  - `palette-canvas.js`: `extractHighResSceneSlices()`, `resampleSlicesToColumns()`, `renderPaletteIllustration()`, `extractDominantTones()`, `setupPaletteScrubber()`
  - `screening.js`: `initScreening(hooks)`, `activateScreeningMode(mode)`, `deactivateScreening()`, `startScreeningRound()`, `toggleDailyFive()`, `startChallengeScreening(cfg)`, `onPaletteVisualsChanged()`, `onPoolChanged()`, `refreshPoolCache()`, `generateAIThemePool()`, `handleScreeningKeydown(e)`

- [ ] **Step 1:** Write `tests/screening.test.mjs` testing `resampleSlicesToColumns`, `extractDominantTones`, deterministic daily seed/shuffle (`hashString`/`mulberry32`), and `selectStillsByHeuristic` ordering.
- [ ] **Step 2:** Implement `js/palette-canvas.js` with all 6 illustration styles (`barcode`, `wave`, `vinyl`, `filmstrip`, `equalizer`, `mosaic`), responsive DPR canvas sizing, touch-friendly scrubber (`touch-action: none`), and 5 dominant swatch hex chips.
- [ ] **Step 3:** Implement `js/screening.js` powering both Color Palette and 3 Stills (7 TMDB pools with fast first-batch + background streaming + cache, AI Curated Theme gated on Gemini key, deep-cut No-Lead still heuristic + optional Gemini vision screening, progressive 1→3 unlock + Triptych view + fullscreen lightbox, Multiple Choice 1–4 + Cinephile Search with progressive wrong-guess clues, one-shot Hint `-200 pts`, 30s timer that stops cleanly on tab switch, Daily 5 screening + persisted dots + summary, Challenge scorecard).
- [ ] **Step 4:** Run `node --test tests/screening.test.mjs` and confirm PASS.

---

### Task 6: Unified Challenge Builder & Legacy URL Encoding (`js/challenge.js`)

**Files:**
- Create: `js/challenge.js`
- Test: `tests/challenge.test.mjs`

**Interfaces:**
- Consumes: `js/api.js`, `js/palette-canvas.js`, `js/ui.js`, `data/config.json`
- Produces: `encodeDeductionChallenge()`, `decodeDeductionChallenge()`, `encodeScreeningChallenge()`, `decodeScreeningChallenge()`, `initChallengeBuilder(hooks)`, `openChallengeBuilder(defaultMode)`, `closeChallengeBuilder()`

- [ ] **Step 1:** Write `tests/challenge.test.mjs` testing round-trip encoding/decoding AND malformed/oversized/XSS payload rejection for both `#challenge=` (Deduction) and `?c=` (Palette / 3 Stills).
- [ ] **Step 2:** Implement `js/challenge.js` supporting Deduction 1-title duels and Palette / 3 Stills 1–3 film challenges (live TMDB search, 3 numbered preview slots, Randomize 3, Copy Link, Test Challenge).
- [ ] **Step 3:** Run `node --test tests/challenge.test.mjs` and confirm PASS.

---

### Task 7: Minimalist HTML Shell, App Boot, Redirect Shim & Hardened Headers (`index.html`, `palette.html`, `js/main.js`, `js/redirect.js`, `_headers`)

**Files:**
- Modify: `index.html`
- Modify: `palette.html`
- Create: `js/redirect.js`
- Create: `js/main.js`
- Modify: `_headers`
- Modify: `README.md`

**Interfaces:**
- Consumes: All `styles/*.css`, `data/*.json`, and `js/*.js` modules.
- Produces: Clean semantic `index.html` with zero inline scripts/handlers, lightweight `palette.html` + `js/redirect.js` preserving `#palette`/`#stills`/`#challenge`/`?c=...`, and tightened `_headers` CSP (`script-src 'self'`).

- [ ] **Step 1:** Write `index.html`, `palette.html`, `js/redirect.js`, `js/main.js`, `_headers`, and updated `README.md`.
- [ ] **Step 2:** Verify zero inline `onclick`/`oninput`/`onchange` attributes and valid HTML/JS syntax across all files.

---

### Task 8: End-to-End Verification (Unit Tests + Live Mobile 390×844 & Desktop 1280×800 Visual/Functional Audit)

**Files:**
- Test: All `tests/*.test.mjs` + live headless browser audit via local HTTP server

- [ ] **Step 1:** Run full unit test suite (`node --test tests/*.test.mjs`).
- [ ] **Step 2:** Start local static preview server and inspect live app on mobile (`390×844` and `360×740`) and desktop (`1280×800`) viewports across all 3 modes (`Deduction`, `Palette`, `3 Stills`), Dark & Light themes, swipeable sidebar open/close, modals, Challenge Builder, and `palette.html#stills` redirect — verify zero console errors, zero horizontal overflow, >= 44px touch targets, and crisp minimalist editorial visual polish.
- [ ] **Step 3:** Commit cleanly on `feat/minimalist-unified-redesign` and summarize for the user.
