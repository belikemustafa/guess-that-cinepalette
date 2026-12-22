# Guess That Cinepalette — Minimalist Unified Redesign

**Date:** 2026-12-21
**Repository:** `belikemustafa/guess-that-cinepalette`
**Status:** Ready for user approval (builder-checked)

---

## 1. Intent & Why

**Guess That Cinepalette** currently consists of two separate monolithic HTML files (`index.html` at ~5,660 lines and `palette.html` at ~4,960 lines) stitched together with a bolted-on top suite bar. Each page has its own stacked navigation bars, conflicting themes, competing drawers/modals, and heavy decorative effects (starfield/bokeh canvases, cursor sparkles, neon rim glows, gradient text, glassmorphism blur layers, and emoji-heavy chrome).

The goal of this redesign is to transform Guess That Cinepalette into a **minimalist, direct-to-play, cohesive editorial cinema game** where:
- The homepage shows **only what is needed to play**—zero clutter, zero decorative bloat.
- **Everything secondary—including all settings, filters, customization, daily/archive modes, challenge builder, stats, help, and the Dracs Apps home link—lives inside one slide-out sidebar.**
- All three games (**Deduction**, **Color Palette**, and **3 Stills**) share **one unified visual language, shell, typography, and interaction model** so they feel unmistakably like parts of a single crafted product, not generic "AI slop."

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Direct gameplay first:** Landing on the app puts the player immediately into active gameplay with minimal vertical chrome (one slim 56px top bar).
2. **Single unified sidebar for everything non-essential:** Settings, Dark/Light theme, mode-specific filters/options, Daily & Rewatch modes, Challenge Builder, Tile Studio, Stats, How to Play, and the Dracs Apps back-link all live cleanly inside one slide-out sidebar.
3. **One signature editorial theme across all 3 games:** Restrained warm-charcoal Dark mode ("Screening Room", default) + warm archival paper Light mode ("Matinee Paper"), with crisp hairline borders, editorial serif + humanist sans + tabular mono typography, and one muted brass accent.
4. **Clean modular codebase:** Split monolithic HTML into maintainable static ES modules (`js/`), vanilla CSS (`styles/`), and JSON data files (`data/`) with zero build tooling required.
5. **100% gameplay & link continuity:** Preserve all real gameplay mechanics across Deduction, Color Palette, and 3 Stills, preserve `/api/tmdb/*` Cloudflare Pages Function compatibility, and preserve incoming shareable links (`#challenge=...`, `palette.html#palette`, `palette.html#stills`, `palette.html?c=...`).

### Non-Goals
- Adding backend user accounts, cloud leaderboards, or server-side persistence.
- Adding new game modes beyond Deduction (Movies/TV/Anime), Color Palette, and 3 Stills.
- Introducing a build system (Vite, React, Next.js, Tailwind CLI) or altering `functions/api/tmdb/[[path]].js`.
- Redesigning external Dracs Apps pages outside this repo.

### Anti-Goals (Failure Conditions)
- Any decorative canvas animations (starfield, bokeh, cursor aura, sparkle particles).
- Neon glows, pulsing pills, gradient headline text, glassmorphism blur soup, or emoji clutter in UI chrome.
- Duplicate headers, stacked nav bars, or putting settings/theme/help/streak/filter chrome back on the main gameplay viewport.
- Fake/mock placeholder content (remove the hardcoded fake leaderboard players, fake "Spotle" stories, fake no-op feedback form, and "Export Separated Project Files" dev widget).
- Two games looking or behaving like separate apps.

---

## 3. Constraints

1. **Zero-build static deployment:** Must run directly on Cloudflare Pages (with `functions/api/tmdb/[[path]].js`) and GitHub Pages (subpath `/guess-that-cinepalette/`). All asset/data imports must use relative paths (`./styles/...`, `./js/...`, `./data/...`); `/api/tmdb` remains root-relative with fallback to user-provided TMDB key when unavailable (e.g., on GitHub Pages or local static preview without Pages Functions).
2. **Security & CSP (`_headers`):** Keep strict XSS sanitization (`escapeHtml`, URL/image/hex validation, CSPRNG IDs, safe `localStorage` sanitization). Removing Tailwind CDN allows tightening `script-src` in `_headers` to `'self'` (no external JS CDN, no inline event handlers `onclick="..."` in HTML).
3. **Backward-compatible URLs & Storage:**
   - `index.html#challenge=<base64>` (Deduction 1-title friend challenge) must continue decoding and launching directly into Deduction.
   - `palette.html#palette`, `palette.html#stills`, `palette.html#challenge`, and `palette.html?c=<base64url>` (Palette / 3 Stills 1–3 film challenge) must redirect seamlessly via a tiny `palette.html` shim into `index.html` with the exact mode and challenge payload intact (`index.html?c=...` also works directly).
   - Existing `localStorage` keys (`cinespotle_v4_state`, `cp_*`) should be read/migrated gracefully so returning players keep their saved stats, custom tiles, API overrides, and preferences.
4. **Mobile-first ergonomics (99% phone usage — P0):** Design mobile-first for 360px–430px portrait phones first, scaling cleanly up to desktop. Every interactive tap target must be at least 44×44px; the single top bar must fit cleanly on one horizontal row at 360px without wrapping; inputs must be `>= 16px` to prevent iOS Safari focus zoom; use `100dvh`/`100svh` and single root vertical scroll to prevent virtual-keyboard jump; touch-scrubbing on the Palette canvas must use `touch-action: none` without hijacking vertical page scroll outside the canvas; Deduction tiles must form a clean 2-column grid on phones; Multiple Choice cards must stack cleanly as comfortable full-width tap rows on phones; full keyboard/focus accessibility and `prefers-reduced-motion` support on all devices.

---

## 4. Approaches Considered

### Approach A — Single Unified App + Modular Vanilla CSS/JS/JSON + `palette.html` Redirect Shim *(Selected)*
- Consolidate all three games into one `index.html` shell backed by native ES modules (`js/*.js`), vanilla CSS (`styles/*.css`), and JSON registries (`data/*.json`), with `palette.html` acting as a minimal redirect shim to `index.html`.
- **Pros:** Reload-free switching between Deduction, Color Palette, and 3 Stills; single source of truth for theme, header, sidebar, modals, API client, and state; eliminates ~50% duplicate CSS/JS and removes Tailwind CDN runtime overhead; zero build step.
- **Tradeoff:** Larger initial refactor to cleanly untangle the two monolithic scripts into ES modules.

### Approach B — Keep Two Separate HTML Pages Sharing Common CSS & Sidebar JS
- Retain `index.html` and `palette.html` as independent entry points while extracting shared `styles/` and `js/shell.js`.
- **Pros:** Smaller structural delta on URL entry points.
- **Tradeoff:** Switching between Deduction and Palette/3 Stills causes full page reloads, re-hydrates sidebar/state on every switch, and duplicates bootstrap wiring.

### Dropped Alternative — Vite / React / Bundled SPA
- Unnecessary complexity for a static Cloudflare Pages + Pages Function repo; native ES modules + vanilla CSS deliver clean modularity with zero build/deploy configuration changes.

**Decision:** User explicitly selected **Approach A**, Option 1 (one signature editorial theme with Dark/Light toggle in the sidebar), and splitting code into `.js`, `.css`, `.json` files.

---

## 5. Design Specification

### 5.1 Visual Identity — Editorial Cinema Theme (Decided: Option 1)

Inspired by Criterion Channel, MUBI, Letterboxd, and NYT Games: quiet, structured, typographic, tactile.

#### Typography (3 Google Fonts)
- **Display / Film Titles (`--font-display`):** `Newsreader` (500, 600, italic 500) — subtle editorial presence for the brand mark, film reveal titles, and modal headings.
- **UI & Body (`--font-sans`):** `Inter` (400, 500, 600) — crisp legibility for inputs, buttons, choices, and sidebar controls.
- **Metadata & Counters (`--font-mono`):** `JetBrains Mono` (400, 500, `font-variant-numeric: tabular-nums`) — guess counters (`1 / 10`), years, ratings, box office, hex codes, timers, and point values.

#### Color Tokens (`styles/tokens.css`)
- **Dark — Screening Room (`[data-theme="dark"]`, default):**
  - `--bg`: `#0e0e10`
  - `--surface`: `#161619`
  - `--surface-2`: `#1e1e22`
  - `--surface-hover`: `#25252a`
  - `--border`: `rgba(255, 255, 255, 0.08)`
  - `--border-strong`: `rgba(255, 255, 255, 0.16)`
  - `--text`: `#f2efe9`
  - `--text-secondary`: `#9c9890`
  - `--text-muted`: `#6c6862`
  - `--accent`: `#d4a054` (warm brass; `--accent-hover`: `#e1b168`, `--accent-ink`: `#12100d`, `--accent-soft`: `rgba(212, 160, 84, 0.14)`)
  - Semantic feedback:
    - Match (`--match-bg` / `--match-border` / `--match-text`): `rgba(45, 134, 92, 0.16)` / `rgba(72, 179, 127, 0.45)` / `#8be0b4`
    - Close (`--close-bg` / `--close-border` / `--close-text`): `rgba(196, 138, 45, 0.16)` / `rgba(218, 165, 75, 0.45)` / `#f2ca85`
    - Miss/Danger (`--danger-bg` / `--danger-border` / `--danger-text`): `rgba(196, 75, 75, 0.14)` / `rgba(214, 95, 95, 0.42)` / `#f09a9a`
- **Light — Matinee Paper (`[data-theme="light"]`):**
  - `--bg`: `#f6f3ed`
  - `--surface`: `#ffffff`
  - `--surface-2`: `#eeeadf`
  - `--surface-hover`: `#e5e0d4`
  - `--border`: `rgba(20, 18, 15, 0.09)`
  - `--border-strong`: `rgba(20, 18, 15, 0.19)`
  - `--text`: `#171614`
  - `--text-secondary`: `#5d5952`
  - `--text-muted`: `#8a857c`
  - `--accent`: `#9a671c` (`--accent-hover`: `#845614`, `--accent-ink`: `#ffffff`, `--accent-soft`: `rgba(154, 103, 28, 0.11)`)
  - Semantic feedback adjusted for WCAG AA contrast on light paper (`#1b6a45` match text, `#8f590f` close text, `#a63434` danger text).

#### Surface & Motion Discipline
- Flat elevated surfaces with crisp `1px solid var(--border)` rules and restrained radii (`8px` tiles/inputs, `12px` cards/frames, `999px` only for small status dots/switches).
- Subtle transitions (`150–220ms cubic-bezier(0.22, 1, 0.36, 1)`), zero drop-shadow glow halos, zero text-shadow glow, zero backdrop blur soup (only a simple dark scrim behind open drawer/modals).
- Crisp inline stroke SVG icons (16px, `stroke-width: 1.75`) instead of emojis in all navigation and chrome.

---

### 5.2 Application Layout & Information Architecture

#### Top Bar (Single Slim 56px Bar — The Only Persistent Chrome)
- **Left:** Menu icon button (`[☰]`, `aria-label="Open menu"`) + minimal wordmark `Cinepalette` (clicking returns to the active game's play view if inside Challenge Builder).
- **Right (centered on wide desktop):** Clean 3-tab mode switcher: `Deduction` | `Palette` | `3 Stills`. Active mode uses crisp text + subtle bottom indicator rule (no gradient pill).
- **What is NOT in the top bar:** No Dracs Apps bar, no Settings gear, no New Round button, no Streak/Score pills, no Daily button, no Neon toggle, no Help `?` icon, no Tile Studio button.

#### Unified Slide-Out Sidebar (`<aside>`, 320px left drawer, Esc / backdrop / close-button dismiss)
Organized into four quiet sections separated by `1px` hairlines:

1. **PLAY**
   - `New Round` — loads a fresh random mystery (Deduction) or next film (Palette / 3 Stills).
   - `Daily Mode` — toggle switch. In Deduction: switches between Daily Mystery # and Practice. In Palette / 3 Stills: activates/exits the Daily 5-Film Screening and displays the 5 compact progress dots right inside the sidebar row.
   - `Rewatch Archive` — (visible in Deduction, or accessible anytime) opens the 50-day Deduction archive modal.
   - `Create Challenge` — opens the Challenge Builder view (supports creating either a Deduction 1-title duel OR a Palette / 3 Stills 1–3 film challenge).

2. **GAME OPTIONS** *(dynamically displays only the controls for the currently active game)*
   - **When Deduction is active:**
     - `Format` segmented/select control (`All`, `Movies`, `TV Series`, `Anime`).
     - `Industry` select (`All Industries`, `Hollywood`, `Bollywood`, `Kannada`, `Tamil`, `Telugu`, `Pan India`, `Rest of the World`).
     - `Customize Tiles` button (opens Tile Studio modal to toggle, rename, resize, reorder, or add from the 27 presets / custom field builder).
   - **When Color Palette is active:**
     - `Guess Mode` segmented toggle (`Multiple Choice` / `Search`).
     - `Catalog Pool` select (7 live TMDB pools + `AI Curated Theme`, expanding an inline theme prompt box only when selected).
     - `Columns` range slider (`12`–`900`) + compact quick presets (`24`, `60`, `150`, `300`, `600`, `900`) — re-renders the visible canvas live with zero refetch.
     - `Visual Style` 2×3 compact grid (`Barcode`, `Spectrum`, `Vinyl`, `Filmstrip`, `Equalizer`, `Mosaic`).
   - **When 3 Stills is active:**
     - `Guess Mode` segmented toggle (`Multiple Choice` / `Search`).
     - `Catalog Pool` select (shared with Palette).
     - `Still Difficulty` segmented toggle (`Hard · No Lead` / `Medium`).
     - `Reveal Mode` segmented toggle (`Progressive 1→3` / `All 3 Open`).

3. **SETTINGS**
   - `Theme`: segmented `Dark` / `Light` switch (applies immediately across all 3 games).
   - `30s Timer`: toggle (applies to Palette & 3 Stills).
   - `Sound Effects`: toggle (tactile Web Audio chimes).
   - Collapsible `Advanced & API` disclosure:
     - `Enhance with Gemini AI` toggle (enabled only when a personal Gemini API key is saved; enriches Deduction metadata and powers AI cinematography hints, visual breakdowns, and AI Curated Themes).
     - Local Movie Cache status & `Refresh` action.
     - Optional personal `TMDB API Key` and `Gemini API Key` inputs with Save / Clear (stored locally only).

4. **STATS & HELP + FOOTER**
   - `Statistics` — opens unified real local Stats modal (clean per-game tabs for Deduction, Palette, and 3 Stills; see Section 5.4 for exact metrics). No fake mock leaderboard.
   - `How to Play` — opens concise, scannable rules modal covering all 3 games.
   - Footer link: `← Dracs Apps` (`https://dracs-apps.pages.dev/`).

---

### 5.3 Direct Gameplay Views (Homepage Stages)

All three views center cleanly within a `max-width: 760px` column with generous breathing room and immediate focus on the puzzle.

#### Optional Contextual Strip (Only when active)
Shown *only* when playing a Daily 5 screening, a Deduction Rewatch Archive day, a received Friend Challenge, or a non-default Deduction filter:
- Single 36px slim muted bar above the stage: e.g., `Daily 5 · Film 2 of 5`, `Rewatch #138`, or `Challenge from Alex · 1/3` with an `Exit` text link, or in Deduction when Format/Industry is filtered: `Filter: Anime · All Industries` (clickable to open sidebar options). Hidden completely during default play.

#### View 1: Deduction (`#deduction` — Default Homepage)
- **Top Play Bar (1 compact line):** `Guess 1 / 10` (left, mono) · `Hints (0/3)` (muted/locked until guess 5, unlocks to open Hints modal with 5 categories) & `Give up` (inline two-step confirm, right).
- **Search Input:** Full-width clean input (`Search a movie, TV series, or anime...`) with instant TMDB autocomplete dropdown showing poster thumbnail, title, year, format/industry.
- **Empty State (before Guess 1):** No heavy card or "Summoning Mystery Screen..." copy—just a quiet centered 1-line prompt (or subtle inline spinner while the target loads).
- **Guesses Stack (after Guess 1):**
  - Slim 10-segment progress bar at top of stack (clicking any filled segment scrolls smoothly to that guess).
  - Vertically stacked guess cards (newest first): header with poster thumbnail, title, year/format, and match count; below it the 12-column responsive attribute tile grid (default: Year, Box Office, Primary Studio, Rated, IMDb, Letterboxd + any custom tiles from Tile Studio), genre pills, and Cast/Crew row (Director, Producer, Lead Actor, Supporting Cast) with crisp flat emerald (exact) and warm amber (close / cross-role) states and `↑`/`↓` indicators.
- **Round Reveal Card:** Clean two-column editorial card (poster + title, year/studio/ratings, credits, concise synopsis, `Copy Score` + `New Round`).

#### View 2: Color Palette (`#palette`)
- **Canvas Stage:** Crisp 1px-bordered frame (`aspect-ratio` / responsive height ~220–290px) rendering the film's color slices in the chosen illustration style, with interactive pointer/touch scrubber showing a slim vertical hair-line + minimal floating `#HEX · 42%` readout. Zero blurred ambient glow behind the frame.
- **Stage Meta Row (single quiet line beneath frame):**
  - Left: 5 compact dominant color swatches (hover/focus/tap expands hex value).
  - Right: Countdown timer (if enabled) or attempt pips (in Search mode) + one-shot `Hint` text button (`-200 pts`, shows AI cinematography clue when Gemini key is set or a metadata clue—decade, genre, director—otherwise; in Cinephile Search mode, wrong guesses continue revealing progressive clues automatically).
- **Guessing Zone:**
  - *Multiple Choice:* 2×2 clean flat cards (`1`–`4` subtle mono key badge, title, year/director subtitle on reveal).
  - *Cinephile Search:* Uses the exact same unified search input component as Deduction + `Skip` button and compact previous-guess chips.
- **Post-Round Reveal Card:** Uses the exact same editorial reveal card component as Deduction (poster, outcome badge `+1000`, title, year/runtime/genre, Director & Cinematographer, optional visual breakdown, `TMDB ↗`, `Next Film`).
- **Daily 5 / Challenge Scorecard:** Clean summary card with score, solved count, emoji grid, per-film mini breakdown, `Copy Result`, and `Play Endless`.

#### View 3: 3 Stills (`#stills`)
- **Main Frame:** Crisp 16:9 viewport displaying the active deep-cut still (`object-cover`) with a minimal top-left pill (`Still 1 of 3`) and top-right fullscreen zoom button (opens clean lightbox). No duplicate "NO LEAD CUTS" badge spam—the difficulty setting lives in the sidebar.
- **Still Selector Row:** 3 equal 16:9 thumbnails directly beneath the frame. Still 1 is open (`1000 pts`); Stills 2 (`750 pts`) and 3 (`500 pts`) show a clean subtle lock overlay until clicked to unlock (or all open if "All 3 Open" is set in sidebar). When all 3 are unlocked, a clean `Triptych` text toggle appears in the meta row to view all 3 side-by-side.
- **Stage Meta Row, Guessing Zone, and Post-Round Reveal Card:** Identical shared components to Color Palette.

#### Unified Challenge Builder (Opened from Sidebar → `Create Challenge`)
- Replaces the gameplay stage cleanly with a `← Back to Game` header.
- Top mode selector: `Deduction (1 Title)` | `Color Palette (1–3 Films)` | `3 Stills (1–3 Films)`.
- Preserves both existing share URL formats:
  - Deduction generates `#challenge=<base64>` (single title + optional note).
  - Palette / 3 Stills generates `?c=<base64url>` (1–3 films, play mode, optional challenger name, palette style/columns or locked 3-still paths, plus `Randomize 3` and `Test Challenge`).

---

### 5.4 Behavioral Contracts (Builder Calls)

1. **Cross-tab session lifecycle:**
   - Deduction maintains its own independent round state in memory and its own hidden/shown DOM view, so switching to Palette or 3 Stills and returning restores an in-progress Deduction round untouched.
   - Switching away from Palette or 3 Stills stops the active countdown timer; switching between Palette and 3 Stills starts the selected screening game cleanly (exiting an active challenge or Daily 5 session, while Daily 5 progress remains safely persisted in `localStorage` so players can resume it anytime from the sidebar).
2. **Real calendar Daily progression & boot defaults:**
   - Deduction moves from hardcoded `#142` to a real calendar-advancing day number anchored to a fixed UTC epoch (e.g., `2026-08-01` → day `#1`, so the 50-day Rewatch Archive covers `today - 49` through `today`). Completed Daily/Rewatch days are persisted in `localStorage` and display subtle solved indicators in the Rewatch Archive; returning to today's completed Daily shows the finished state with a `New Round` button for Practice.
   - Boot defaults match each game's existing flow: Deduction boots into today's Daily Mystery (Daily ON); Palette and 3 Stills boot into Endless play (Daily 5 toggleable in one click inside the sidebar).
3. **Unified Gemini API contract (`api.js`):**
   - One shared helper targeting `gemini-2.5-flash` using the single locally saved personal `Gemini API Key` (migrated from `cp_ov_g` if present).
   - Deduction defaults cleanly to TMDB via `/api/tmdb/*` (removing the broken standalone `AI Only` mode that previously had an empty hardcoded key). When a personal Gemini key is saved and `Enhance with Gemini AI` is toggled on, Deduction runs optional AI cross-check enrichment and Palette/3 Stills unlock AI cinematography hints, visual breakdowns, and `AI Curated Theme`. Without a key, AI-dependent controls degrade gracefully with a subtle inline note pointing to Settings → Advanced & API.
4. **Palette & 3 Stills Hint mechanics:**
   - Preserves existing proven mechanics: `Hint` is a one-shot action (`-200 pts`) returning an AI cinematography clue (when Gemini key is present) or a curated metadata clue (decade, genre, director). In Cinephile Search mode, wrong guesses continue to automatically reveal progressive clues (decade → year/runtime → director → cinematographer).
5. **Local Statistics schema (`state.js`):**
   - **Deduction:** `played`, `won`, `streak`, `maxStreak`, `distribution` (1–10 guesses) — counts Daily, Rewatch, and Practice rounds (friend challenges excluded).
   - **Palette** and **3 Stills** (tracked separately per game): `played`, `won`, `streak`, `maxStreak`, `bestRoundScore` (highest single-round score), `bestDailyScore` (highest Daily 5 total out of 5,000) — counts Endless and Daily 5 rounds (friend challenges excluded).

---

### 5.5 Modular File Architecture (Builder's Call)

```text
index.html                     # Semantic minimalist shell (header, stage containers, sidebar, modals)
palette.html                   # Minimal redirect shim preserving legacy #palette/#stills/?c= URLs
favicon.svg                    # Minimalist editorial film-frame/swatch mark
_headers                       # Updated CSP (script-src 'self', no cdn.tailwindcss.com)
functions/api/tmdb/[[path]].js # Unchanged Cloudflare Pages TMDB v3 proxy
styles/
  tokens.css                   # Dark & Light theme CSS variables, fonts, motion tokens
  base.css                     # Reset, layout shell, 56px header, slide-out sidebar, modals, toast
  games.css                    # Deduction cards/tiles, Palette canvas/swatches, 3 Stills, Reveal, Builder
data/
  config.json                  # Formats, industries, illustration styles, column presets, help text
  tiles.json                   # Deduction default tiles + 27 quick-add tile gallery presets
  pools.json                   # Palette & 3 Stills TMDB pool configs + curated fallback movie IDs
js/
  main.js                      # App boot, hash/query router, mode switching, global keyboard shortcuts
  api.js                       # Unified TMDB proxy/direct client, image/text sanitizers, Gemini helper
  state.js                     # Unified localStorage state with migration from cinespotle_v4_state & cp_*
  ui.js                        # Shared DOM helpers, toast, accessible drawer/modal manager, Web Audio chimes
  shell.js                     # Top bar switcher, dynamic sidebar rendering & bindings, Stats & Help modals
  deduction.js                 # Deduction game engine, attribute evaluator, hints, rewatch, tile studio
  palette-canvas.js            # Scene slice extraction, 6 illustration renderers, swatches, scrubber
  screening.js                 # Shared Color Palette & 3 Stills round engine, Daily 5, still selection, lightbox
  challenge.js                 # Unified Challenge Builder + link encoding/decoding for all 3 modes
```

### 5.6 Decisions Explicitly Made & Left to the Builder

**Decided by user:**
- Minimalist homepage with direct gameplay only; everything else (including settings) hidden inside a sidebar.
- One unified, professional editorial cinema theme across all 3 games with a Dark/Light toggle in the sidebar (Option 1).
- Approach A: unified single app split into modular `.js`, `.css`, `.json` files.

**Designer/architect calls (open for user override):**
- Editorial font stack (`Newsreader` + `Inter` + `JetBrains Mono`) and warm charcoal / archival paper / muted brass palette.
- Removing fake/stub features (mock leaderboard players, hardcoded Spotle stories, no-op feedback form, "Export Separated Project Files" dev panel) and replacing Leaderboard with real local player statistics across all 3 games.
- Dropping Tailwind CDN in favor of vanilla CSS (`styles/*.css`) and tightening `_headers` CSP accordingly.
- Moving Palette's "Customize" visual drawer controls directly into the sidebar's Game Options section (updating the canvas live) so the gameplay viewport stays distraction-free.
- Keeping `palette.html` as a redirect shim rather than deleting it, so existing Dracs Apps and shared links continue working seamlessly.
- Upgrading Deduction's hardcoded `#142` daily puzzle to a real calendar-advancing daily number with persisted completion badges in Rewatch Archive, while preserving Deduction rounds in memory when switching tabs.
- Fixing Deduction's previously dead Gemini hook by unifying it with Palette/3 Stills under one `gemini-2.5-flash` helper gated cleanly on whether the user saved a personal Gemini key (defaulting Deduction to reliable TMDB).

**Left to the builder during implementation:**
- Exact responsive breakpoints, micro-spacing, and CSS grid details within the `760px` stage and `320px` sidebar.
- Internal helper decomposition inside each ES module and exact animation curves within the `prefers-reduced-motion` constraint.
- Edge-case error copy and fallback behavior when `/api/tmdb` is unavailable (e.g., local static preview without TMDB key).
