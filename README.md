# Guess That Cinepalette

Part of **[Dracs Apps](https://dracs-apps.pages.dev/)**, **Guess That Cinepalette** unifies three cinema guessing games into one minimalist, mobile-first editorial web app with a single shared theme and swipeable sidebar.

## Modes Included

- **Deduction (`#deduction`):** 10-guess attribute deduction across Movies, TV Series, and Anime (Hollywood, Bollywood, Kannada, Tamil, Telugu, Pan India & World Cinema) with customizable attribute tiles, cross-role cast matching, unlockable hints, 50-day calendar Rewatch Archive, and custom duel links.
- **Color Palette (`#palette`):** Deduce films from chronological scene color slices, 5 dominant color swatches, interactive touch scrubber, and 6 visual styles (`Barcode`, `Spectrum`, `Vinyl`, `Filmstrip`, `Equalizer`, `Mosaic`).
- **3 Stills (`#stills`):** Identify films from up to 3 deep-cut scene frames with progressive unlocking, Triptych view, fullscreen lightbox, Daily 5 screening, and 1–3 film challenge builder.

## Architecture

Zero-build static ES modules + vanilla CSS + JSON registries:

- `index.html` — unified minimalist shell (`palette.html` redirects legacy `#palette`, `#stills`, and `?c=` links seamlessly)
- `styles/` — editorial Dark/Light design tokens (`tokens.css`, `base.css`, `games.css`)
- `data/` — JSON registries (`config.json`, `tiles.json`, `pools.json`)
- `js/` — modular ES modules (`main.js`, `state.js`, `api.js`, `ui.js`, `shell.js`, `deduction.js`, `palette-canvas.js`, `screening.js`, `challenge.js`)
- `functions/api/tmdb/[[path]].js` — Cloudflare Pages read-only TMDB v3 proxy

## Cloudflare Pages Setup

Set `TMDB_API_KEY` in Cloudflare Pages → **Settings → Environment variables** so `/api/tmdb/*` serves all modes automatically.