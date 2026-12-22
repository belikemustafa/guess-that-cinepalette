/* ==========================================================================
   Unified Challenge Builder & Legacy-Compatible Link Codec
   Supports:
   - Deduction 1-title challenge:  #challenge=<base64>
   - Palette / 3 Stills 1–3 films: ?c=<base64url>
   ========================================================================== */

import {
  escapeHtml,
  fetchEnrichedMovieDetails,
  getInitials,
  isValidTmdbPath,
  sanitizeImageUrl,
  searchTmdbMovies,
  searchTmdbMulti,
  tmdbImageUrl,
} from './api.js';
import { extractHighResSceneSlices, renderPaletteIllustration } from './palette-canvas.js';
import { getScreeningPool, selectDeepCutStills } from './screening.js';
import { sanitizeDisplayText } from './state.js';
import { copyText, playSound, showToast } from './ui.js';

const VALID_STYLES = new Set(['barcode', 'wave', 'vinyl', 'filmstrip', 'equalizer', 'mosaic']);

/**
 * Deduction #challenge=<base64> codec
 */
export function encodeDeductionChallenge(candidate, note = '') {
  const payload = {
    title: sanitizeDisplayText(candidate.title, 140),
    year: candidate.year || '',
    tmdbId: Number(candidate.tmdbId) || null,
    tmdbEndpoint: candidate.tmdbEndpoint === 'tv' ? 'tv' : 'movie',
    mediaType: ['Movie', 'TV Series', 'Anime'].includes(candidate.mediaType) ? candidate.mediaType : 'Movie',
    note: sanitizeDisplayText(note, 90),
  };
  return btoa(encodeURIComponent(JSON.stringify(payload)));
}

export function decodeDeductionChallenge(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > 4096) return null;
  try {
    const raw = decodeURIComponent(atob(encoded));
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.title !== 'string') return null;
    const title = sanitizeDisplayText(parsed.title, 140);
    if (!title) return null;
    const tmdbId = Number.isInteger(Number(parsed.tmdbId)) && Number(parsed.tmdbId) > 0 ? Number(parsed.tmdbId) : null;
    return {
      candidate: {
        tmdbId,
        tmdbEndpoint: parsed.tmdbEndpoint === 'tv' ? 'tv' : 'movie',
        title,
        mediaType: ['Movie', 'TV Series', 'Anime'].includes(parsed.mediaType) ? parsed.mediaType : 'Movie',
        year: Number.isFinite(Number(parsed.year)) ? Number(parsed.year) : '',
        posterUrl: sanitizeImageUrl(parsed.posterUrl),
      },
      note: sanitizeDisplayText(parsed.note || '', 90),
    };
  } catch (_e) {
    return null;
  }
}

/**
 * Palette / 3 Stills ?c=<base64url> codec (backward-compatible with palette.html)
 */
export function encodeScreeningChallenge(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeScreeningChallenge(token) {
  if (typeof token !== 'string' || !token || token.length > 2048) return null;
  try {
    let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || !Array.isArray(parsed.ids) || parsed.ids.length < 1 || parsed.ids.length > 3) return null;
    const validIds = parsed.ids
      .map((n) => parseInt(n, 10))
      .filter((n) => Number.isInteger(n) && n > 0 && n < 1_000_000_000);
    if (!validIds.length) return null;

    const presetStills = Array.isArray(parsed.s)
      ? parsed.s.map((arr) =>
          Array.isArray(arr)
            ? arr
                .filter((p) => typeof p === 'string')
                .map((p) => (p.startsWith('/') ? p : `/${p}`))
                .filter(isValidTmdbPath)
                .slice(0, 3)
            : []
        )
      : null;

    return {
      movieIds: validIds,
      challengerName: sanitizeDisplayText(parsed.n || '', 24),
      gameType: parsed.g === 'stills' ? 'stills' : 'palette',
      mode: parsed.m === 'search' ? 'search' : 'choice',
      cols: Number.isFinite(Number(parsed.c)) ? Math.max(12, Math.min(900, Number(parsed.c))) : 600,
      ill: VALID_STYLES.has(parsed.i) ? parsed.i : 'barcode',
      presetStills,
    };
  } catch (_e) {
    return null;
  }
}

const bState = {
  gameType: 'deduction', // 'deduction' | 'palette' | 'stills'
  playMode: 'choice',
  cols: 600,
  ill: 'barcode',
  dedCandidate: null,
  movies: [],
  searchTimer: null,
  searchHits: [],
  generatedUrl: '',
};

let appStateRef = null;
let hooksRef = null;

export function initChallengeBuilder({ appState, config, hooks }) {
  appStateRef = appState;
  hooksRef = hooks;

  const illSel = document.getElementById('builder-ill-select');
  if (illSel && config?.illustrationStyles) {
    illSel.innerHTML = config.illustrationStyles
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
      .join('');
  }

  document.getElementById('builder-back-btn')?.addEventListener('click', () => hooksRef.onExitBuilder());

  document.querySelectorAll('[data-builder-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bState.gameType = btn.getAttribute('data-builder-game') || 'deduction';
      bState.generatedUrl = '';
      syncBuilderUI();
    });
  });

  document.querySelectorAll('[data-builder-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bState.playMode = btn.getAttribute('data-builder-mode') === 'search' ? 'search' : 'choice';
      bState.generatedUrl = '';
      syncBuilderUI();
    });
  });

  document.getElementById('builder-cols-slider')?.addEventListener('input', (e) => {
    bState.cols = Math.max(12, Math.min(900, parseInt(e.target.value, 10) || 600));
    bState.generatedUrl = '';
    const v = document.getElementById('builder-cols-val');
    if (v) v.textContent = String(bState.cols);
    renderBuilderSlots();
  });

  document.getElementById('builder-ill-select')?.addEventListener('change', (e) => {
    bState.ill = e.target.value;
    bState.generatedUrl = '';
    renderBuilderSlots();
  });

  document.getElementById('builder-search-input')?.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    clearTimeout(bState.searchTimer);
    const dd = document.getElementById('builder-autocomplete');
    if (!q) {
      dd?.classList.add('hidden');
      return;
    }
    bState.searchTimer = setTimeout(async () => {
      try {
        const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };
        const hits = bState.gameType === 'deduction' ? await searchTmdbMulti(q, 'All', 'All', opts) : await searchTmdbMovies(q, opts);
        bState.searchHits = hits.slice(0, 6);
        renderBuilderAutocomplete();
      } catch (_e) {
        dd?.classList.add('hidden');
      }
    }, 170);
  });

  document.getElementById('builder-autocomplete')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-builder-pick]');
    if (!btn) return;
    const item = bState.searchHits[parseInt(btn.getAttribute('data-builder-pick'), 10)];
    if (!item) return;
    const input = document.getElementById('builder-search-input');
    if (input) input.value = '';
    document.getElementById('builder-autocomplete')?.classList.add('hidden');

    if (bState.gameType === 'deduction') {
      bState.dedCandidate = item;
      bState.generatedUrl = '';
      renderBuilderSlots();
    } else {
      await addMovieSlot(item);
    }
  });

  document.getElementById('builder-randomize-btn')?.addEventListener('click', () => randomizeSlots());
  document.getElementById('builder-create-btn')?.addEventListener('click', () => buildShareLink());
  document.getElementById('builder-test-btn')?.addEventListener('click', () => testChallengeNow());
  document.getElementById('builder-copy-link-btn')?.addEventListener('click', () => {
    if (bState.generatedUrl) copyText(bState.generatedUrl, 'Challenge link copied');
  });
}

export function openChallengeBuilder(defaultGame = 'deduction') {
  bState.gameType = ['deduction', 'palette', 'stills'].includes(defaultGame) ? defaultGame : 'deduction';
  bState.generatedUrl = '';
  syncBuilderUI();
}

function syncBuilderUI() {
  document.querySelectorAll('[data-builder-game]').forEach((b) => {
    const active = b.getAttribute('data-builder-game') === bState.gameType;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-builder-mode]').forEach((b) => {
    const active = b.getAttribute('data-builder-mode') === bState.playMode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  const isDed = bState.gameType === 'deduction';
  document.getElementById('builder-screening-opts')?.classList.toggle('hidden', isDed);
  document.getElementById('builder-palette-opts')?.classList.toggle('hidden', bState.gameType !== 'palette');
  document.getElementById('builder-randomize-btn')?.classList.toggle('hidden', isDed);
  document.getElementById('builder-name-label').textContent = isDed ? 'Optional Note / Clue' : 'Challenger Name (Optional)';
  document.getElementById('builder-name-input').placeholder = isDed ? 'e.g. Bet you cannot get this in 4' : 'e.g. Alex';
  document.getElementById('builder-search-input').placeholder = isDed
    ? 'Search a movie, TV series, or anime...'
    : 'Search any movie to add (up to 3)...';
  document.getElementById('builder-link-box')?.classList.toggle('hidden', !bState.generatedUrl);
  renderBuilderSlots();
}

function renderBuilderAutocomplete() {
  const dd = document.getElementById('builder-autocomplete');
  if (!dd) return;
  if (!bState.searchHits.length) {
    dd.classList.add('hidden');
    return;
  }
  dd.innerHTML = bState.searchHits
    .map((m, i) => {
      const poster = m.posterUrl ? sanitizeImageUrl(m.posterUrl) : tmdbImageUrl('w185', m.poster_path);
      return `
        <button type="button" class="autocomplete-item" data-builder-pick="${i}">
          ${poster ? `<img src="${escapeHtml(poster)}" alt="" class="autocomplete-poster" />` : `<div class="autocomplete-fallback">${escapeHtml(getInitials(m.title))}</div>`}
          <div class="autocomplete-info">
            <div class="autocomplete-title">${escapeHtml(m.title)}</div>
            <div class="autocomplete-meta">${escapeHtml(m.year || '')}${m.mediaType ? ` · ${escapeHtml(m.mediaType)}` : ''}</div>
          </div>
        </button>
      `;
    })
    .join('');
  dd.classList.remove('hidden');
}

async function addMovieSlot(movie) {
  if (bState.movies.length >= 3) {
    showToast('Maximum 3 films per challenge');
    return;
  }
  if (bState.movies.some((m) => m.id === movie.id)) {
    showToast('Film already added');
    return;
  }
  const slot = { ...movie, miniSlices: null, miniStills: [] };
  bState.movies.push(slot);
  bState.generatedUrl = '';
  renderBuilderSlots();

  try {
    const details = await fetchEnrichedMovieDetails(movie.id, { tmdbApiKey: appStateRef.prefs.tmdbApiKey });
    const backdrops = (details.images?.backdrops || []).map((b) => b.file_path).filter(isValidTmdbPath);
    if (isValidTmdbPath(details.backdrop_path)) backdrops.unshift(details.backdrop_path);
    slot.miniSlices = await extractHighResSceneSlices(backdrops.slice(0, 6), details.poster_path, 180);
    slot.miniStills = await selectDeepCutStills(details, appStateRef.prefs.stillsDifficulty);
    renderBuilderSlots();
  } catch (_e) {}
}

async function randomizeSlots() {
  const pool = getScreeningPool();
  if (!pool.length) {
    showToast('Open Palette or 3 Stills once to load film catalog');
    return;
  }
  bState.movies = [];
  bState.generatedUrl = '';
  const picks = [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
  for (const m of picks) await addMovieSlot(m);
}

function renderBuilderSlots() {
  const wrap = document.getElementById('builder-slots');
  if (!wrap) return;

  if (bState.gameType === 'deduction') {
    const c = bState.dedCandidate;
    wrap.style.gridTemplateColumns = '1fr';
    wrap.innerHTML = c
      ? `
        <div class="builder-slot is-filled" style="flex-direction:row;align-items:center;justify-content:space-between">
          <div>
            <div style="font-size:15px;font-weight:600">${escapeHtml(c.title)}</div>
            <div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(c.year || '')} · ${escapeHtml(c.mediaType)}</div>
          </div>
          <button type="button" id="builder-clear-ded" class="btn btn-sm">Change</button>
        </div>
      `
      : `<div class="builder-slot" style="text-align:center;color:var(--text-muted);font-size:13px">Search and select 1 mystery title above.</div>`;
    document.getElementById('builder-clear-ded')?.addEventListener('click', () => {
      bState.dedCandidate = null;
      bState.generatedUrl = '';
      renderBuilderSlots();
    });
    return;
  }

  wrap.style.gridTemplateColumns = '';
  wrap.innerHTML = [0, 1, 2]
    .map((idx) => {
      const m = bState.movies[idx];
      if (!m) {
        return `<div class="builder-slot" style="text-align:center;color:var(--text-muted);font-size:12.5px">Film ${idx + 1}</div>`;
      }
      const previewHtml =
        bState.gameType === 'palette'
          ? `<canvas id="builder-mini-canvas-${m.id}" class="builder-mini-canvas"></canvas>`
          : `<div class="builder-mini-stills">${(m.miniStills || [])
              .slice(0, 3)
              .map((p) => `<img src="${escapeHtml(tmdbImageUrl('w300', p))}" alt="" />`)
              .join('')}</div>`;
      return `
        <div class="builder-slot is-filled">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(m.title)}</span>
            <button type="button" data-remove-slot="${m.id}" class="btn-text" style="min-height:28px;padding:0 6px" aria-label="Remove">×</button>
          </div>
          ${previewHtml}
        </div>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-remove-slot]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = parseInt(b.getAttribute('data-remove-slot'), 10);
      bState.movies = bState.movies.filter((m) => m.id !== id);
      bState.generatedUrl = '';
      renderBuilderSlots();
    });
  });

  if (bState.gameType === 'palette') {
    bState.movies.forEach((m) => {
      if (m.miniSlices) {
        const c = document.getElementById(`builder-mini-canvas-${m.id}`);
        if (c) renderPaletteIllustration(c, m.miniSlices, Math.min(bState.cols, 240), bState.ill);
      }
    });
  }
}

function buildShareLink() {
  const noteOrName = document.getElementById('builder-name-input')?.value || '';
  const base = `${window.location.origin}${window.location.pathname}`;

  if (bState.gameType === 'deduction') {
    if (!bState.dedCandidate) {
      showToast('Select a title first');
      return;
    }
    const token = encodeDeductionChallenge(bState.dedCandidate, noteOrName);
    bState.generatedUrl = `${base}#challenge=${token}`;
  } else {
    if (!bState.movies.length) {
      showToast('Add at least 1 film first');
      return;
    }
    const payload = {
      ids: bState.movies.map((m) => m.id),
      n: sanitizeDisplayText(noteOrName, 24),
      g: bState.gameType,
      m: bState.playMode,
    };
    if (bState.gameType === 'palette') {
      payload.c = bState.cols;
      payload.i = bState.ill;
    } else {
      const sets = bState.movies.map((m) => (m.miniStills || []).slice(0, 3).map((p) => p.replace(/^\//, '')));
      if (sets.every((a) => a.length === 3)) payload.s = sets;
    }
    const token = encodeScreeningChallenge(payload);
    bState.generatedUrl = `${base}?c=${token}`;
  }

  const outIn = document.getElementById('builder-link-input');
  if (outIn) outIn.value = bState.generatedUrl;
  document.getElementById('builder-link-box')?.classList.remove('hidden');
  playSound('hint');
  showToast('Challenge link ready');
}

function testChallengeNow() {
  const noteOrName = document.getElementById('builder-name-input')?.value || '';
  if (bState.gameType === 'deduction') {
    if (!bState.dedCandidate) {
      showToast('Select a title first');
      return;
    }
    hooksRef.onLaunchDeductionChallenge({ candidate: bState.dedCandidate, note: sanitizeDisplayText(noteOrName, 90) });
  } else {
    if (!bState.movies.length) {
      showToast('Add at least 1 film first');
      return;
    }
    hooksRef.onLaunchScreeningChallenge({
      movieIds: bState.movies.map((m) => m.id),
      challengerName: sanitizeDisplayText(noteOrName, 24) || 'You',
      gameType: bState.gameType,
      mode: bState.playMode,
      cols: bState.cols,
      ill: bState.ill,
      presetStills: bState.gameType === 'stills' ? bState.movies.map((m) => (m.miniStills || []).slice(0, 3)) : null,
    });
  }
}
