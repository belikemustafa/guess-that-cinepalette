# Guess That Cinepalette

Part of **[Dracs Apps](https://dracs-apps.pages.dev/)**, **Guess That Cinepalette** combines the upgraded **Movies, TV & Anime** 10-guess attribute deduction game with **CinePalette**'s visual **Color Palette** timelines and **3 Stills** cinema challenges into one unified app.

## Modes Included

- **Movies, TV & Anime (`index.html`):** 10-guess mystery deduction across Movies, TV Series, and Anime (Hollywood, Bollywood, Kannada, Tamil, Telugu, Pan India & World Cinema) with attribute cards, cast matching, unlockable hints, Rewatch Archive, and custom challenges.
- **Color Palette (`palette.html#palette`):** Deduce films from up to 900 vertical scene color slices, 5 dominant color swatches, and 6 illustration styles (`Barcode`, `Spectrum`, `Vinyl Disc`, `Filmstrip`, `Equalizer`, `Mosaic`).
- **3 Stills (`palette.html#stills`):** Identify movies from up to 3 progressive scene frames with Triptych View, fullscreen lightbox, Daily 5-Film Screening, and 1–3 Film Challenge Builder.

## Cloudflare Pages Setup

Set `TMDB_API_KEY` in Cloudflare Pages → **Settings → Environment variables** so the unified `/api/tmdb/*` Pages Function serves all modes seamlessly.