/* ==========================================================================
   Screening Engine — Shared Color Palette & 3 Stills Gameplay Loop
   (7 Live TMDB Pools, Daily 5, Deep-Cut 3 Stills, Multiple Choice & Search)
   ========================================================================== */

import {
  callGemini,
  escapeHtml,
  extractJsonFromText,
  fetchEnrichedMovieDetails,
  fetchSimilarMovies,
  isValidTmdbPath,
  normalizeTitleKey,
  searchTmdbMovies,
  tmdbFetch,
  tmdbImageUrl,
} from './api.js';
import {
  extractDominantTones,
  extractHighResSceneSlices,
  loadImageCORS,
  renderDominantSwatches,
  renderPaletteIllustration,
  setupPaletteScrubber,
} from './palette-canvas.js';
import {
  getTodayDateKey,
  recordScreeningResult,
  sanitizeDisplayText,
  saveAppState,
} from './state.js';
import { copyText, openDialog, playSound, showToast } from './ui.js';

const STILL_POINTS = [1000, 750, 500];
const MAX_SEARCH_ATTEMPTS = 5;

const scr = {
  activeMode: 'palette', // 'palette' | 'stills'
  poolLoadedKey: '',
  moviePool: [],
  seenIds: new Set(),
  dailyActive: false,
  dailyDateKey: '',
  dailyTracks: {
    palette: { deck: [], index: 0, results: [], completed: false },
    stills: { deck: [], index: 0, results: [], completed: false },
  },
  challengeSession: null,

  roundToken: 0,
  currentMovie: null,
  currentDetails: null,
  rawSlices: [],
  renderedCols: [],
  dominant: [],
  options: [],
  currentStills: [],
  stillFocalOrigin: '24% 28%',
  screenedStillsCache: new Map(),
  stillFocalCache: new Map(),
  unlockedStillsCount: 1,
  activeStillIndex: 0,
  triptychActive: false,

  roundAnswered: false,
  hintUsed: false,
  searchAttempts: [],
  searchResults: [],
  searchDebounce: null,

  timerSeconds: 30,
  timerInterval: null,
};

let appStateRef = null;
let poolsConfigRef = null;
let hooksRef = null;

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pure heuristic still selector (unit-tested):
 * Strongly penalizes face close-ups (center + total skin ratio + shallow-DOF portrait focus),
 * strongly rewards lowest-vote deep-tail scenes & wide environmental detail, maximizes visual
 * diversity across the 3 picks, and strictly places the most cryptic still at index 0.
 */
export function selectStillsByHeuristic(analyzedCandidates, difficultyMode = 'hard') {
  if (!Array.isArray(analyzedCandidates) || !analyzedCandidates.length) return [];
  if (analyzedCandidates.length <= 3) return analyzedCandidates.map((c) => c.file_path);

  const isHard = difficultyMode === 'hard';
  const centerSkinWeight = isHard ? 185 : 80;
  const totalSkinWeight = isHard ? 90 : 35;
  const maxVotes = Math.max(1, ...analyzedCandidates.map((c) => c.vote_count || 0));

  const scored = analyzedCandidates.map((c) => {
    const cSkin = Number(c.centerSkinRatio) || 0;
    const tSkin = Number(c.totalSkinRatio ?? cSkin) || 0;
    const focusRatio = Number(c.centerFocusRatio) || 1;
    const darkVoid = Number(c.darkVoidRatio) || 0;
    const outerEdge = Number(c.outerEdgeEnergy) || 12;
    const contrast = Number(c.contrastStd) || 40;
    const richness = Number(c.colorRichness) || 0.25;
    const votes = Number(c.vote_count) || 0;

    const skinPenalty = cSkin * centerSkinWeight + tSkin * totalSkinWeight;
    const portraitDofPenalty = focusRatio > 1.3 ? (focusRatio - 1.3) * (isHard ? 32 : 14) : 0;
    const darkPenalty = darkVoid > 0.58 ? (darkVoid - 0.58) * 120 : 0;
    const envBonus = Math.min(34, outerEdge * 1.45);
    const contrastBonus = Math.min(20, contrast * 0.35) + Math.min(14, richness * 34);
    const obscurityScore = (1 - votes / maxVotes) * (isHard ? 34 : 14);
    const zeroVoteBonus = isHard && votes === 0 ? 12 : 0;

    const crypticScore = envBonus + contrastBonus + obscurityScore + zeroVoteBonus - skinPenalty - portraitDofPenalty - darkPenalty;
    const hardnessRank =
      (1 - cSkin) * 52 +
      (1 - tSkin) * 20 +
      (1 - votes / maxVotes) * 28 -
      Math.max(0, focusRatio - 1.25) * 18;

    return {
      ...c,
      crypticScore,
      hardnessRank,
    };
  });

  // Still 1 anchor: most cryptic, anti-portrait deep-cut frame
  scored.sort((a, b) => b.crypticScore - a.crypticScore);
  const chosen = [scored[0]];
  const pool = scored.slice(1);

  while (chosen.length < 3 && pool.length > 0) {
    let bestIdx = 0;
    let bestCombined = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const sig = cand.colorSig || [100, 100, 100];
      const minDist = Math.min(
        ...chosen.map((ch) => {
          const cs = ch.colorSig || [100, 100, 100];
          return Math.hypot(sig[0] - cs[0], sig[1] - cs[1], sig[2] - cs[2]);
        })
      );
      const combined = cand.crypticScore + Math.min(40, minDist * 0.48);
      if (combined > bestCombined) {
        bestCombined = combined;
        bestIdx = i;
      }
    }
    chosen.push(pool.splice(bestIdx, 1)[0]);
  }

  // Order final 3 strictly: Hardest (Still 1) -> Med-Hard (Still 2) -> Medium (Still 3)
  chosen.sort((a, b) => b.hardnessRank - a.hardnessRank);
  return chosen.map((c) => c.file_path);
}

function buildDeepCutCandidates(details, difficultyMode = 'hard') {
  const primary = details.backdrop_path || '';
  const all = (details.images?.backdrops || []).filter((b) => isValidTmdbPath(b.file_path));
  const textless = all.filter((b) => !b.iso_639_1).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
  const titled = all.filter((b) => b.iso_639_1).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));

  let pool = textless.filter((b) => b.file_path !== primary);
  if (pool.length < 4 && textless.length >= 4) pool = [...textless];
  else if (pool.length < 3) pool = [...pool, ...titled.filter((b) => b.file_path !== primary)];
  if (pool.length < 3 && isValidTmdbPath(primary)) {
    pool.push({ file_path: primary, vote_count: 9999 });
  }

  let deepPool = pool;
  if (difficultyMode === 'hard') {
    if (pool.length >= 12) {
      // Skip the entire top 50% of iconic/upvoted promotional hero shots
      const skip = Math.min(pool.length - 6, Math.max(5, Math.floor(pool.length * 0.52)));
      deepPool = pool.slice(skip);
    } else if (pool.length >= 6) {
      const skip = Math.min(pool.length - 4, Math.max(2, Math.floor(pool.length * 0.4)));
      deepPool = pool.slice(skip);
    } else if (pool.length >= 4) {
      deepPool = pool.slice(1);
    }
  } else if (pool.length >= 6) {
    deepPool = pool.slice(Math.min(2, pool.length - 4));
  }

  const maxSample = 12;
  if (deepPool.length <= maxSample) return deepPool;
  const picked = [];
  const step = (deepPool.length - 1) / (maxSample - 1);
  const used = new Set();
  for (let i = 0; i < maxSample; i++) {
    const idx = Math.min(deepPool.length - 1, Math.round(i * step));
    if (!used.has(idx)) {
      used.add(idx);
      picked.push(deepPool[idx]);
    }
  }
  return picked;
}

async function analyzeStillCandidate(candidate) {
  const url = tmdbImageUrl('w300', candidate.file_path);
  const fallback = {
    ...candidate,
    centerSkinRatio: 0.2,
    totalSkinRatio: 0.2,
    centerFocusRatio: 1.0,
    outerEdgeEnergy: 12,
    contrastStd: 40,
    colorRichness: 0.25,
    darkVoidRatio: 0.1,
    colorSig: [100, 100, 100],
    focalOrigin: '24% 28%',
  };
  if (!url) return fallback;
  try {
    const img = await loadImageCORS(url);
    const w = 160;
    const h = 90;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const lumGrid = new Float32Array(w * h);

    let centerPx = 0, centerSkin = 0, totalSkin = 0;
    let lumSum = 0, lumSq = 0, satSum = 0, darkCount = 0;
    let rSum = 0, gSum = 0, bSum = 0;
    const cxMin = Math.floor(w * 0.22), cxMax = Math.floor(w * 0.78);
    const cyMin = Math.floor(h * 0.12), cyMax = Math.floor(h * 0.82);

    // Track 4 off-center quadrants to anchor Still 1's tight crop away from faces
    const quadSkin = [0, 0, 0, 0];
    const quadDark = [0, 0, 0, 0];
    const quadPx = [0, 0, 0, 0];
    const halfW = w >> 1;
    const halfH = h >> 1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const Y = 0.299 * r + 0.587 * g + 0.114 * b;
        const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        lumGrid[y * w + x] = Y;
        lumSum += Y;
        lumSq += Y * Y;
        rSum += r; gSum += g; bSum += b;
        satSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

        const isDark = Y < 18;
        if (isDark) darkCount++;

        const isSkin = Y > 42 && Y < 235 && Cb >= 77 && Cb <= 127 && Cr >= 133 && Cr <= 175;
        if (isSkin) totalSkin++;

        const qIdx = (y >= halfH ? 2 : 0) + (x >= halfW ? 1 : 0);
        quadPx[qIdx]++;
        if (isSkin) quadSkin[qIdx]++;
        if (isDark) quadDark[qIdx]++;

        if (x >= cxMin && x <= cxMax && y >= cyMin && y <= cyMax) {
          centerPx++;
          if (isSkin) centerSkin++;
        }
      }
    }

    let outerEdgeSum = 0, outerEdgeCount = 0;
    let centerEdgeSum = 0, centerEdgeCount = 0;
    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < w - 2; x += 2) {
        const idx = y * w + x;
        const grad = Math.abs(lumGrid[idx + 1] - lumGrid[idx - 1]) + Math.abs(lumGrid[idx + w] - lumGrid[idx - w]);
        if (x >= cxMin && x <= cxMax && y >= cyMin && y <= cyMax) {
          centerEdgeSum += grad;
          centerEdgeCount++;
        } else {
          outerEdgeSum += grad;
          outerEdgeCount++;
        }
      }
    }

    const outerEdgeEnergy = outerEdgeCount ? outerEdgeSum / outerEdgeCount : 12;
    const centerEdgeEnergy = centerEdgeCount ? centerEdgeSum / centerEdgeCount : 12;
    const centerFocusRatio = centerEdgeEnergy / Math.max(2, outerEdgeEnergy);

    // Pick quietest quadrant (lowest skin, not pitch black) for Still 1 off-center atmospheric framing
    const origins = ['22% 24%', '78% 24%', '22% 76%', '78% 76%'];
    let bestQ = 0;
    let bestQScore = -Infinity;
    for (let q = 0; q < 4; q++) {
      const sRatio = quadPx[q] ? quadSkin[q] / quadPx[q] : 0.2;
      const dRatio = quadPx[q] ? quadDark[q] / quadPx[q] : 0.2;
      const qScore = -sRatio * 120 - (dRatio > 0.65 ? (dRatio - 0.65) * 90 : 0);
      if (qScore > bestQScore) {
        bestQScore = qScore;
        bestQ = q;
      }
    }

    const total = w * h;
    const mean = lumSum / total;
    return {
      ...candidate,
      centerSkinRatio: centerPx ? centerSkin / centerPx : 0.2,
      totalSkinRatio: totalSkin / total,
      centerFocusRatio,
      outerEdgeEnergy,
      contrastStd: Math.sqrt(Math.max(0, lumSq / total - mean * mean)),
      colorRichness: satSum / total,
      darkVoidRatio: darkCount / total,
      colorSig: [rSum / total, gSum / total, bSum / total],
      focalOrigin: origins[bestQ],
    };
  } catch (_e) {
    return fallback;
  }
}

export async function selectDeepCutStills(details, difficulty = 'hard') {
  const key = `${details.id}_${difficulty}_v2`;
  if (scr.screenedStillsCache.has(key)) {
    scr.stillFocalOrigin = scr.stillFocalCache.get(key) || '24% 28%';
    return scr.screenedStillsCache.get(key);
  }
  const candidates = buildDeepCutCandidates(details, difficulty);
  if (!candidates.length) {
    const fb = details.backdrop_path || details.poster_path || '';
    return fb ? [fb, fb, fb] : [];
  }
  const analyzed = await Promise.all(candidates.map(analyzeStillCandidate));
  const paths = selectStillsByHeuristic(analyzed, difficulty);
  while (paths.length < 3 && paths.length > 0) paths.push(paths[paths.length - 1]);

  const still1Meta = analyzed.find((a) => a.file_path === paths[0]);
  const focal = still1Meta?.focalOrigin || '24% 28%';
  scr.stillFocalOrigin = focal;
  scr.stillFocalCache.set(key, focal);
  scr.screenedStillsCache.set(key, paths);
  return paths;
}

export function initScreening({ appState, poolsConfig, hooks }) {
  appStateRef = appState;
  poolsConfigRef = poolsConfig;
  hooksRef = hooks;
  scr.dailyDateKey = getTodayDateKey();

  setupPaletteScrubber(
    document.getElementById('palette-canvas-frame'),
    document.getElementById('palette-playhead'),
    document.getElementById('palette-scrub-tooltip'),
    () => scr.renderedCols
  );

  // Stills thumbnail clicks
  for (let i = 0; i < 3; i++) {
    document.getElementById(`still-thumb-btn-${i}`)?.addEventListener('click', () => selectOrUnlockStill(i));
  }
  document.getElementById('active-still-img')?.addEventListener('click', () => openStillLightbox(scr.activeStillIndex));
  document.getElementById('still-zoom-btn')?.addEventListener('click', () => openStillLightbox(scr.activeStillIndex));
  document.getElementById('stills-triptych-btn')?.addEventListener('click', () => {
    scr.triptychActive = !scr.triptychActive;
    renderStillsStage();
  });

  // One-shot Hint button
  document.getElementById('scr-hint-btn')?.addEventListener('click', () => requestScreeningHint());

  // Cinephile Search input & Skip
  const sInput = document.getElementById('scr-search-input');
  sInput?.addEventListener('input', (e) => handleSearchInput(e.target.value));
  document.getElementById('scr-skip-btn')?.addEventListener('click', () => {
    if (!scr.roundAnswered && scr.currentMovie) evaluateGuess(null, -1, false);
  });

  document.getElementById('scr-autocomplete')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-scr-pick]');
    if (!btn) return;
    const idx = parseInt(btn.getAttribute('data-scr-pick'), 10);
    const movie = scr.searchResults[idx];
    if (movie) submitSearchGuess(movie);
  });

  // Reveal Next button
  document.getElementById('scr-next-btn')?.addEventListener('click', () => advanceToNextRound());

  // Daily Summary & Challenge Scorecard buttons
  document.getElementById('daily-copy-btn')?.addEventListener('click', () => shareDailyResult());
  document.getElementById('daily-endless-btn')?.addEventListener('click', () => exitSpecialScreening());
  document.getElementById('ch-score-copy-btn')?.addEventListener('click', () => shareChallengeScorecard());
  document.getElementById('ch-score-create-btn')?.addEventListener('click', () => {
    scr.challengeSession = null;
    hooksRef.openChallengeBuilder(scr.activeMode);
  });

  // Resize handler for Palette canvas
  let resizeTimer = null;
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - lastW) <= 2) return;
    lastW = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (scr.activeMode === 'palette' && scr.rawSlices.length) {
        rerenderPaletteCanvas();
      }
    }, 120);
  });
}

export async function loadMoviePool(poolKey, forceRefresh = false) {
  if (poolKey === 'aitheme') {
    hooksRef.updateSidebarPoolStatus(`${scr.moviePool.length} AI theme films`);
    return scr.moviePool;
  }

  const cacheVer = poolsConfigRef.cacheVersion || 'v7';
  const cacheKey = `cp_pool_${cacheVer}_${poolKey}`;
  if (!forceRefresh) {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length >= 40) {
          scr.moviePool = parsed;
          scr.poolLoadedKey = poolKey;
          hooksRef.updateSidebarPoolStatus(`${parsed.length} films cached`);
          return parsed;
        }
      }
    } catch (_e) {}
  }

  const def = poolsConfigRef.pools.find((p) => p.id === poolKey) || poolsConfigRef.pools[0];
  const requests = [];
  if (def.languages) {
    for (const lang of def.languages) {
      for (let p = 1; p <= (def.pagesPerLanguage || 3); p++) {
        requests.push({ ...def.baseParams, with_original_language: lang, page: p });
      }
    }
  } else {
    for (const q of def.queries || []) {
      for (let p = 1; p <= (q.pages || 10); p++) {
        requests.push({ ...q.params, page: p });
      }
    }
  }

  hooksRef.updateSidebarPoolStatus('Syncing live TMDB catalog...');
  const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };
  const map = new Map();
  const ingest = (res) => {
    (res?.results || []).forEach((m) => {
      if (m.id && m.title && isValidTmdbPath(m.backdrop_path)) {
        map.set(m.id, {
          id: m.id,
          title: sanitizeDisplayText(m.title, 140),
          year: (m.release_date || '').slice(0, 4) || 'N/A',
          genre_ids: Array.isArray(m.genre_ids) ? m.genre_ids.map(Number).filter(Number.isFinite) : [],
          original_language: String(m.original_language || '').toLowerCase(),
          vote_count: Number(m.vote_count || 0),
          backdrop_path: m.backdrop_path,
          poster_path: m.poster_path || '',
        });
      }
    });
  };

  const first = await Promise.all(requests.slice(0, 3).map((params) => tmdbFetch('discover/movie', params, opts)));
  first.forEach(ingest);
  scr.moviePool = Array.from(map.values());
  scr.poolLoadedKey = poolKey;
  hooksRef.updateSidebarPoolStatus(`${scr.moviePool.length} films ready`);

  // Background stream remaining pages
  Promise.allSettled(requests.slice(3).map((params) => tmdbFetch('discover/movie', params, opts))).then((rest) => {
    rest.forEach((r) => {
      if (r.status === 'fulfilled') ingest(r.value);
    });
    const full = Array.from(map.values());
    if (full.length > scr.moviePool.length && appStateRef.prefs.poolKey === poolKey) {
      scr.moviePool = full;
      hooksRef.updateSidebarPoolStatus(`${full.length} films cached`);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(full));
      } catch (_e) {}
    }
  });

  return scr.moviePool;
}

export async function generateAIThemePool() {
  const input = document.getElementById('sidebar-ai-theme-input');
  const theme = sanitizeDisplayText(input?.value || '', 120);
  if (!theme) {
    showToast('Enter a film theme first');
    return;
  }
  if (!appStateRef.prefs.geminiApiKey) {
    showToast('Add a Gemini API key in Settings -> Advanced & API');
    return;
  }
  showToast('Curating film list with Gemini...');
  const raw = await callGemini(
    `Return a JSON array of 16 well-known movie titles (strings only) matching this visual cinema theme: "${theme}".`,
    { geminiApiKey: appStateRef.prefs.geminiApiKey, useSearch: true, timeoutMs: 9000 }
  );
  const titles = extractJsonFromText(raw);
  if (!Array.isArray(titles) || !titles.length) {
    showToast('Could not generate theme list');
    return;
  }
  const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };
  const found = [];
  const seen = new Set();
  await Promise.allSettled(
    titles.slice(0, 14).map(async (t) => {
      const hits = await searchTmdbMovies(String(t), opts);
      const best = hits.find((h) => isValidTmdbPath(h.backdrop_path) && !seen.has(h.id));
      if (best) {
        seen.add(best.id);
        found.push(best);
      }
    })
  );
  if (found.length < 4) {
    showToast('Not enough matching films found');
    return;
  }
  scr.moviePool = found;
  scr.poolLoadedKey = 'aitheme';
  hooksRef.updateSidebarPoolStatus(`${found.length} AI theme films`);
  showToast(`Loaded ${found.length} curated films`);
  startScreeningRound();
}

export function stopRoundTimer() {
  if (scr.timerInterval) {
    clearInterval(scr.timerInterval);
    scr.timerInterval = null;
  }
}

export function deactivateScreening() {
  stopRoundTimer();
}

export async function activateScreeningMode(mode, { keepChallenge = false } = {}) {
  stopRoundTimer();
  scr.activeMode = mode === 'stills' ? 'stills' : 'palette';
  if (!keepChallenge) {
    scr.challengeSession = null;
    scr.dailyActive = false;
  }
  scr.dailyDateKey = getTodayDateKey();

  document.getElementById('palette-stage-wrap')?.classList.toggle('hidden', scr.activeMode !== 'palette');
  document.getElementById('stills-stage-wrap')?.classList.toggle('hidden', scr.activeMode !== 'stills');
  document.getElementById('palette-bar-left')?.classList.toggle('hidden', scr.activeMode !== 'palette');
  document.getElementById('stills-bar-left')?.classList.toggle('hidden', scr.activeMode !== 'stills');
  document.getElementById('scr-daily-summary')?.classList.add('hidden');
  document.getElementById('scr-challenge-scorecard')?.classList.add('hidden');
  document.getElementById('scr-play-stage')?.classList.remove('hidden');

  syncScreeningContextAndSidebar();

  try {
    if (!scr.moviePool.length || scr.poolLoadedKey !== appStateRef.prefs.poolKey) {
      await loadMoviePool(appStateRef.prefs.poolKey);
    }
    initDailyDeck(scr.activeMode);
    syncScreeningContextAndSidebar();
    await startScreeningRound();
  } catch (err) {
    renderScreeningLoadError(err);
  }
}

function renderScreeningLoadError(err) {
  stopRoundTimer();
  const stageCard = document.querySelector('#scr-play-stage .stage-card');
  const choices = document.getElementById('scr-choices-grid');
  const loadingP = document.getElementById('palette-loading');
  const loadingS = document.getElementById('stills-loading');
  loadingP?.classList.add('hidden');
  loadingS?.classList.add('hidden');
  stageCard?.classList.add('hidden');
  if (choices) {
    choices.classList.remove('hidden');
    choices.innerHTML = `
      <div class="empty-prompt" style="grid-column:1/-1">
        <p style="margin:0;color:var(--text-secondary)">${err?.needsKey ? 'TMDB proxy is unavailable here. Add a TMDB key in Sidebar -> Settings -> Advanced & API.' : 'Could not load TMDB catalog right now.'}</p>
        <button type="button" id="scr-err-action" class="btn btn-sm">${err?.needsKey ? 'Open Sidebar' : 'Retry'}</button>
      </div>
    `;
    document.getElementById('scr-err-action')?.addEventListener('click', () => {
      if (err?.needsKey) hooksRef.openDrawer();
      else activateScreeningMode(scr.activeMode);
    });
  }
}

function initDailyDeck(gameType) {
  if (!scr.moviePool.length) return;
  const track = scr.dailyTracks[gameType];
  const seed = hashString(`cinepalette_${gameType}_${scr.dailyDateKey}`);
  const rng = mulberry32(seed);
  const copy = [...scr.moviePool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  track.deck = copy.slice(0, 5);
  try {
    const raw = localStorage.getItem(`cp_daily_${gameType}_${scr.dailyDateKey}`);
    if (raw) {
      const saved = JSON.parse(raw);
      track.index = Math.min(5, Math.max(0, Number(saved.index) || 0));
      track.results = Array.isArray(saved.results) ? saved.results.slice(0, 5) : [];
      track.completed = Boolean(saved.completed || track.results.length >= 5);
    } else {
      track.index = 0;
      track.results = [];
      track.completed = false;
    }
  } catch (_e) {}
}

function saveDailyTrack(gameType) {
  const track = scr.dailyTracks[gameType];
  try {
    localStorage.setItem(
      `cp_daily_${gameType}_${scr.dailyDateKey}`,
      JSON.stringify({ index: track.index, results: track.results, completed: track.completed })
    );
  } catch (_e) {}
}

export function toggleDailyFive() {
  scr.challengeSession = null;
  scr.dailyActive = !scr.dailyActive;
  initDailyDeck(scr.activeMode);
  syncScreeningContextAndSidebar();
  if (scr.dailyActive && scr.dailyTracks[scr.activeMode].completed) {
    showDailySummary();
  } else {
    document.getElementById('scr-daily-summary')?.classList.add('hidden');
    document.getElementById('scr-challenge-scorecard')?.classList.add('hidden');
    document.getElementById('scr-play-stage')?.classList.remove('hidden');
    startScreeningRound();
  }
}

export async function startChallengeScreening(cfg) {
  scr.challengeSession = {
    challengerName: sanitizeDisplayText(cfg.challengerName, 24) || 'a Friend',
    gameType: cfg.gameType === 'stills' ? 'stills' : 'palette',
    mode: cfg.mode === 'search' ? 'search' : 'choice',
    cols: cfg.cols || 600,
    ill: cfg.ill || 'barcode',
    presetStills: cfg.presetStills || null,
    movieIds: cfg.movieIds.slice(0, 3),
    index: 0,
    results: [],
  };
  scr.dailyActive = false;
  await activateScreeningMode(scr.challengeSession.gameType, { keepChallenge: true });
}

function exitSpecialScreening() {
  scr.dailyActive = false;
  scr.challengeSession = null;
  document.getElementById('scr-daily-summary')?.classList.add('hidden');
  document.getElementById('scr-challenge-scorecard')?.classList.add('hidden');
  document.getElementById('scr-play-stage')?.classList.remove('hidden');
  syncScreeningContextAndSidebar();
  startScreeningRound();
}

function getEffectiveGuessMode() {
  return scr.challengeSession ? scr.challengeSession.mode : appStateRef.prefs.guessMode;
}

function getEffectivePaletteConfig() {
  if (scr.challengeSession && scr.challengeSession.gameType === 'palette') {
    return { cols: scr.challengeSession.cols, ill: scr.challengeSession.ill };
  }
  return { cols: appStateRef.prefs.columnCount, ill: appStateRef.prefs.illustrationStyle };
}

export async function startScreeningRound() {
  stopRoundTimer();
  const token = ++scr.roundToken;
  scr.roundAnswered = false;
  scr.hintUsed = false;
  scr.searchAttempts = [];
  scr.searchResults = [];
  scr.triptychActive = false;
  scr.activeStillIndex = 0;
  scr.stillFocalOrigin = '24% 28%';
  scr.unlockedStillsCount = appStateRef.prefs.stillsRevealMode === 'all' ? 3 : 1;

  document.querySelector('#scr-play-stage .stage-card')?.classList.remove('hidden');
  document.getElementById('scr-reveal')?.classList.add('hidden');
  document.getElementById('scr-clues-box')?.classList.add('hidden');
  document.getElementById('scr-clues-pills').innerHTML = '';
  document.getElementById('scr-ai-hint-text').textContent = '';
  document.getElementById('scr-ai-hint-text').classList.add('hidden');
  document.getElementById('scr-search-history').innerHTML = '';
  document.getElementById('scr-search-history').classList.add('hidden');
  const sIn = document.getElementById('scr-search-input');
  if (sIn) sIn.value = '';
  document.getElementById('scr-autocomplete')?.classList.add('hidden');

  const hintBtn = document.getElementById('scr-hint-btn');
  if (hintBtn) {
    hintBtn.disabled = false;
    hintBtn.textContent = 'Hint (-200)';
  }

  // Pick target movie
  let targetMovie = null;
  if (scr.challengeSession) {
    const id = scr.challengeSession.movieIds[scr.challengeSession.index];
    targetMovie = scr.moviePool.find((m) => m.id === id) || { id, title: 'Loading...', year: '' };
  } else if (scr.dailyActive) {
    const track = scr.dailyTracks[scr.activeMode];
    if (track.completed || track.index >= track.deck.length) {
      showDailySummary();
      return;
    }
    targetMovie = track.deck[track.index];
  } else {
    const unseen = scr.moviePool.filter((m) => !scr.seenIds.has(m.id));
    const pool = unseen.length ? unseen : scr.moviePool;
    if (!unseen.length) scr.seenIds.clear();
    targetMovie = pool[Math.floor(Math.random() * pool.length)];
    if (targetMovie) scr.seenIds.add(targetMovie.id);
  }

  if (!targetMovie) return;
  scr.currentMovie = targetMovie;
  syncScreeningContextAndSidebar();

  // Loading overlays
  document.getElementById('palette-loading')?.classList.toggle('hidden', scr.activeMode !== 'palette');
  document.getElementById('stills-loading')?.classList.toggle('hidden', scr.activeMode !== 'stills');

  try {
    const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };
    const [details, similarMovies] = await Promise.all([
      fetchEnrichedMovieDetails(targetMovie.id, opts),
      fetchSimilarMovies(targetMovie.id, opts).catch(() => []),
    ]);
    if (token !== scr.roundToken) return;
    scr.currentDetails = details;
    scr.currentMovie = {
      id: details.id,
      title: sanitizeDisplayText(details.title, 140),
      year: (details.release_date || '').slice(0, 4) || 'N/A',
      genre_ids: (details.genres || []).map((g) => Number(g.id)).filter(Number.isFinite),
      original_language: String(details.original_language || targetMovie.original_language || '').toLowerCase(),
      backdrop_path: details.backdrop_path || targetMovie.backdrop_path || '',
      poster_path: details.poster_path || targetMovie.poster_path || '',
    };

    if (scr.activeMode === 'palette') {
      const backdrops = (details.images?.backdrops || []).map((b) => b.file_path).filter(isValidTmdbPath);
      if (isValidTmdbPath(details.backdrop_path) && !backdrops.includes(details.backdrop_path)) {
        backdrops.unshift(details.backdrop_path);
      }
      scr.rawSlices = await extractHighResSceneSlices(backdrops, details.poster_path);
      if (token !== scr.roundToken) return;
      scr.dominant = extractDominantTones(scr.rawSlices);
      rerenderPaletteCanvas();
      renderDominantSwatches(document.getElementById('palette-swatches'), scr.dominant);
      document.getElementById('palette-loading')?.classList.add('hidden');
    } else {
      const preset = scr.challengeSession?.presetStills?.[scr.challengeSession.index];
      if (Array.isArray(preset) && preset.length === 3) {
        scr.currentStills = preset;
      } else {
        scr.currentStills = await selectDeepCutStills(details, appStateRef.prefs.stillsDifficulty);
      }
      if (token !== scr.roundToken) return;
      renderStillsStage();
      document.getElementById('stills-loading')?.classList.add('hidden');
    }

    const mode = getEffectiveGuessMode();
    if (mode === 'choice') {
      document.getElementById('scr-search-section')?.classList.add('hidden');
      document.getElementById('scr-choices-grid')?.classList.remove('hidden');
      buildChoiceCards(scr.currentMovie, details, similarMovies);
    } else {
      document.getElementById('scr-choices-grid')?.classList.add('hidden');
      document.getElementById('scr-search-section')?.classList.remove('hidden');
      renderSearchAttemptPips();
    }

    syncTimerOrPipsUI();
    if (mode === 'choice' && appStateRef.prefs.timerEnabled) {
      startRoundTimer();
    }
  } catch (err) {
    if (token === scr.roundToken) renderScreeningLoadError(err);
  }
}

export function rerenderPaletteCanvas() {
  const canvas = document.getElementById('palette-canvas');
  if (!canvas || !scr.rawSlices.length) return;
  const { cols, ill } = getEffectivePaletteConfig();
  scr.renderedCols = renderPaletteIllustration(canvas, scr.rawSlices, cols, ill);
}

function shouldCropStill(idx) {
  return idx === 0 && appStateRef?.prefs?.stillsDifficulty === 'hard' && !scr.roundAnswered;
}

function renderStillsStage() {
  const focused = document.getElementById('stills-focused-frame');
  const triptych = document.getElementById('stills-triptych-grid');
  const triptychBtn = document.getElementById('stills-triptych-btn');
  const ptsPill = document.getElementById('stills-pts-label');
  const focal = scr.stillFocalOrigin || '24% 28%';

  const basePts = STILL_POINTS[Math.min(2, Math.max(0, scr.unlockedStillsCount - 1))];
  if (ptsPill) ptsPill.textContent = `${basePts} pts`;
  if (triptychBtn) {
    const canTrip = scr.unlockedStillsCount >= 3;
    triptychBtn.classList.toggle('hidden', !canTrip);
    triptychBtn.textContent = scr.triptychActive ? 'Single View' : 'Triptych';
  }

  if (scr.triptychActive && scr.unlockedStillsCount >= 3) {
    focused?.classList.add('hidden');
    if (triptych) {
      triptych.classList.remove('hidden');
      triptych.innerHTML = scr.currentStills
        .map((p, i) => {
          const url = tmdbImageUrl('w780', p);
          const cropCls = shouldCropStill(i) ? ' class="still-crop-hard"' : '';
          return `<button type="button" class="triptych-item" data-trip-idx="${i}"><img src="${escapeHtml(url)}" alt="Still ${i + 1}"${cropCls} /><span class="still-thumb-tag">Still ${i + 1}</span></button>`;
        })
        .join('');
      const trip0 = triptych.querySelector('[data-trip-idx="0"] img');
      if (trip0) trip0.style.setProperty('--still-focal', focal);
      triptych.querySelectorAll('[data-trip-idx]').forEach((b) => {
        b.addEventListener('click', () => openStillLightbox(parseInt(b.getAttribute('data-trip-idx'), 10)));
      });
    }
  } else {
    triptych?.classList.add('hidden');
    focused?.classList.remove('hidden');
    const activePath = scr.currentStills[scr.activeStillIndex] || scr.currentStills[0];
    const img = document.getElementById('active-still-img');
    if (img) {
      const url = activePath ? tmdbImageUrl('w1280', activePath) : '';
      if (url) {
        const changed = img.getAttribute('src') !== url;
        if (changed) {
          img.classList.remove('is-entering');
          img.src = url;
          void img.offsetWidth;
          img.classList.add('is-entering');
        }
        img.classList.remove('hidden');
      } else {
        img.removeAttribute('src');
        img.classList.remove('is-entering');
        img.classList.add('hidden');
      }
      img.style.setProperty('--still-focal', focal);
      img.classList.toggle('still-crop-hard', shouldCropStill(scr.activeStillIndex));
    }
    const pill = document.getElementById('still-badge-label');
    if (pill) pill.textContent = `Still ${scr.activeStillIndex + 1} of 3`;
  }

  for (let i = 0; i < 3; i++) {
    const btn = document.getElementById(`still-thumb-btn-${i}`);
    const thumb = document.getElementById(`still-thumb-img-${i}`);
    const lock = document.getElementById(`still-lock-${i}`);
    const tag = document.getElementById(`still-tag-${i}`);
    const unlocked = i < scr.unlockedStillsCount || scr.roundAnswered;
    const p = scr.currentStills[i];

    if (thumb) {
      const url = p ? tmdbImageUrl('w300', p) : '';
      if (url) {
        thumb.src = url;
        thumb.classList.remove('hidden');
      } else {
        thumb.removeAttribute('src');
        thumb.classList.add('hidden');
      }
      thumb.classList.toggle('is-locked', !unlocked);
      thumb.style.setProperty('--still-focal', focal);
      thumb.classList.toggle('still-crop-hard', unlocked && shouldCropStill(i));
    }
    if (lock) lock.classList.toggle('hidden', unlocked);
    if (tag) tag.classList.toggle('hidden', !unlocked);
    if (btn) btn.classList.toggle('is-active', unlocked && scr.activeStillIndex === i);
  }
}

function selectOrUnlockStill(idx) {
  if (!scr.currentStills.length) return;
  if (idx < scr.unlockedStillsCount || scr.roundAnswered) {
    scr.activeStillIndex = idx;
    scr.triptychActive = false;
    renderStillsStage();
    return;
  }
  if (idx > scr.unlockedStillsCount) {
    showToast(`Unlock Still ${scr.unlockedStillsCount + 1} first`);
    return;
  }
  scr.unlockedStillsCount = idx + 1;
  scr.activeStillIndex = idx;
  playSound('hint');
  renderStillsStage();
}

function openStillLightbox(idx) {
  const path = scr.currentStills[idx];
  if (!path) return;
  const img = document.getElementById('lightbox-img');
  const cap = document.getElementById('lightbox-caption');
  if (img) {
    img.src = tmdbImageUrl('original', path);
    img.style.setProperty('--still-focal', scr.stillFocalOrigin || '24% 28%');
    img.classList.toggle('still-crop-hard', shouldCropStill(idx));
  }
  if (cap) cap.textContent = `Still ${idx + 1} of 3`;
  openDialog('modal-lightbox');
}

/**
 * Pure confusing distractor selector (unit-tested):
 * Combines TMDB /similar films with the active catalog pool and ranks decoys by
 * shared genre, animation parity, release-era proximity, original language,
 * franchise overlap, and recognizability so multiple-choice options genuinely
 * challenge the player instead of pairing mismatched eras/genres.
 */
export function selectConfusingDistractors(
  correctMovie,
  details = null,
  similarMovies = [],
  moviePool = [],
  rng = Math.random
) {
  const targetId = Number(correctMovie?.id);
  const targetTitleKey = normalizeTitleKey(correctMovie?.title || '');
  const targetYear = parseInt(String(correctMovie?.year || details?.release_date || '').slice(0, 4), 10) || null;
  const targetLang = String(details?.original_language || correctMovie?.original_language || '').toLowerCase();

  const targetGenreSet = new Set();
  for (const g of details?.genres || []) {
    const id = Number(g?.id);
    if (Number.isFinite(id)) targetGenreSet.add(id);
  }
  for (const g of correctMovie?.genre_ids || []) {
    const id = Number(g);
    if (Number.isFinite(id)) targetGenreSet.add(id);
  }
  const targetIsAnimation = targetGenreSet.has(16);
  const collectionBase = String(details?.belongs_to_collection?.name || '')
    .replace(/\s*Collection$/i, '')
    .toLowerCase()
    .trim();

  const byId = new Map();
  const ingestCandidate = (m, { fromSimilar = false, inPool = false } = {}) => {
    if (!m || !m.id || !m.title) return;
    const id = Number(m.id);
    if (!Number.isFinite(id) || id === targetId) return;
    const tKey = normalizeTitleKey(m.title);
    if (targetTitleKey && tKey === targetTitleKey) return;

    const existing = byId.get(id);
    const genreIds = Array.isArray(m.genre_ids)
      ? m.genre_ids.map(Number).filter(Number.isFinite)
      : [];
    if (existing) {
      existing.fromSimilar = existing.fromSimilar || fromSimilar;
      existing.inPool = existing.inPool || inPool;
      if (!existing.genre_ids.length && genreIds.length) existing.genre_ids = genreIds;
      if (!existing.original_language && m.original_language) {
        existing.original_language = String(m.original_language).toLowerCase();
      }
      if (!existing.vote_count && m.vote_count) existing.vote_count = Number(m.vote_count) || 0;
      return;
    }

    byId.set(id, {
      id,
      title: sanitizeDisplayText(m.title, 140),
      year: String(m.year || (m.release_date || '').slice(0, 4) || 'N/A'),
      genre_ids: genreIds,
      original_language: String(m.original_language || '').toLowerCase(),
      vote_count: Number(m.vote_count || 0),
      backdrop_path: m.backdrop_path || '',
      poster_path: m.poster_path || '',
      titleKey: tKey,
      fromSimilar,
      inPool,
    });
  };

  for (const m of Array.isArray(similarMovies) ? similarMovies : []) {
    ingestCandidate(m, { fromSimilar: true });
  }
  for (const m of Array.isArray(moviePool) ? moviePool : []) {
    ingestCandidate(m, { inPool: true });
  }

  // Deduplicate candidates that share the exact same normalized title (keep the stronger metadata entry)
  const uniqueByTitle = new Map();
  for (const c of byId.values()) {
    const key = c.titleKey || String(c.id);
    const prev = uniqueByTitle.get(key);
    if (!prev || (c.inPool && !prev.inPool) || c.vote_count > prev.vote_count) {
      uniqueByTitle.set(key, c);
    }
  }

  const scored = Array.from(uniqueByTitle.values()).map((c) => {
    let score = 0;
    if (c.fromSimilar) score += 34;
    if (c.inPool) score += 12;

    if (targetGenreSet.size > 0 && c.genre_ids.length > 0) {
      let shared = 0;
      for (const gid of c.genre_ids) {
        if (targetGenreSet.has(gid)) shared += 1;
      }
      if (shared > 0) score += shared * 28;
      else score -= 35;

      const candIsAnim = c.genre_ids.includes(16);
      if (targetIsAnimation !== candIsAnim) score -= 50;
    }

    const cYear = parseInt(c.year.slice(0, 4), 10) || null;
    if (targetYear && cYear) {
      const diff = Math.abs(targetYear - cYear);
      if (diff <= 3) score += 26;
      else if (diff <= 7) score += 18;
      else if (diff <= 12) score += 8;
      else if (diff > 22) score -= 24;
    }

    if (targetLang && c.original_language) {
      if (c.original_language === targetLang) score += 28;
      else score -= 22;
    }

    if (collectionBase.length >= 4 && c.title.toLowerCase().includes(collectionBase)) {
      score += 22;
    }

    if (c.vote_count >= 200) score += 10;
    else if (c.vote_count > 0 && c.vote_count < 60) score -= 18;

    return { ...c, score };
  });

  scored.sort((a, b) => b.score - a.score || b.vote_count - a.vote_count);
  if (scored.length <= 3) return scored;

  const topScore = scored[0].score;
  const shortlist = scored.filter((c, i) => i < 3 || (i < 8 && c.score >= topScore - 36));
  const jittered = shortlist
    .map((c) => ({ c, rank: c.score + (typeof rng === 'function' ? rng() : Math.random()) * 14 }))
    .sort((a, b) => b.rank - a.rank);

  return jittered.slice(0, 3).map((x) => x.c);
}

function buildChoiceCards(correctMovie, details = null, similarMovies = []) {
  const distractors = selectConfusingDistractors(
    correctMovie,
    details,
    similarMovies,
    scr.moviePool
  );
  const opts = [correctMovie, ...distractors];
  for (let i = opts.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [opts[i], opts[j]] = [opts[j], opts[i]];
  }
  scr.options = opts;

  const grid = document.getElementById('scr-choices-grid');
  if (!grid) return;
  grid.innerHTML = scr.options
    .map(
      (opt, idx) => `
      <button type="button" class="choice-card" data-choice-idx="${idx}">
        <span class="choice-key">${idx + 1}</span>
        <span class="choice-text">
          <span class="choice-title">${escapeHtml(opt.title)}</span>
          <span class="choice-year hidden">${escapeHtml(opt.year || '')}</span>
        </span>
      </button>
    `
    )
    .join('');

  grid.querySelectorAll('[data-choice-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (scr.roundAnswered) return;
      const idx = parseInt(btn.getAttribute('data-choice-idx'), 10);
      evaluateGuess(scr.options[idx], idx, false);
    });
  });
}

function handleSearchInput(val) {
  clearTimeout(scr.searchDebounce);
  const dd = document.getElementById('scr-autocomplete');
  const q = val.trim();
  if (!q || scr.roundAnswered) {
    dd?.classList.add('hidden');
    return;
  }
  scr.searchDebounce = setTimeout(async () => {
    try {
      const hits = await searchTmdbMovies(q, { tmdbApiKey: appStateRef.prefs.tmdbApiKey });
      scr.searchResults = hits;
      if (!dd) return;
      if (!hits.length) {
        dd.classList.add('hidden');
        return;
      }
      dd.innerHTML = hits
        .map((m, i) => {
          const poster = tmdbImageUrl('w185', m.poster_path);
          return `
            <button type="button" role="option" class="autocomplete-item" data-scr-pick="${i}">
              ${poster ? `<img src="${escapeHtml(poster)}" alt="" class="autocomplete-poster" loading="lazy" />` : `<div class="autocomplete-fallback">IMG</div>`}
              <div class="autocomplete-info">
                <div class="autocomplete-title">${escapeHtml(m.title)}</div>
                <div class="autocomplete-meta">${escapeHtml(m.year)}</div>
              </div>
            </button>
          `;
        })
        .join('');
      dd.classList.remove('hidden');
    } catch (_e) {
      dd?.classList.add('hidden');
    }
  }, 170);
}

function submitSearchGuess(movie) {
  if (scr.roundAnswered || !scr.currentMovie) return;
  const sIn = document.getElementById('scr-search-input');
  if (sIn) sIn.value = '';
  document.getElementById('scr-autocomplete')?.classList.add('hidden');

  if (movie.id === scr.currentMovie.id) {
    evaluateGuess(movie, -1, false);
    return;
  }

  scr.searchAttempts.push(movie);
  playSound('wrong');
  renderSearchAttemptPips();
  renderSearchHistory();
  revealProgressiveSearchClue(scr.searchAttempts.length);

  if (scr.activeMode === 'stills' && scr.unlockedStillsCount < 3) {
    scr.unlockedStillsCount += 1;
    scr.activeStillIndex = scr.unlockedStillsCount - 1;
    renderStillsStage();
  }

  if (scr.searchAttempts.length >= MAX_SEARCH_ATTEMPTS) {
    evaluateGuess(null, -1, false);
  }
}

function renderSearchAttemptPips() {
  const wrap = document.getElementById('scr-attempt-pips');
  if (!wrap) return;
  wrap.innerHTML = Array.from({ length: MAX_SEARCH_ATTEMPTS }, (_, i) => {
    const used = i < scr.searchAttempts.length;
    return `<span class="attempt-pip ${used ? 'is-used' : 'is-active'}"></span>`;
  }).join('');
}

function renderSearchHistory() {
  const wrap = document.getElementById('scr-search-history');
  if (!wrap) return;
  if (!scr.searchAttempts.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  wrap.innerHTML = scr.searchAttempts
    .map((m) => `<span class="history-chip">× ${escapeHtml(m.title)}</span>`)
    .join('');
}

function revealProgressiveSearchClue(step) {
  const d = scr.currentDetails;
  if (!d) return;
  const box = document.getElementById('scr-clues-box');
  const pills = document.getElementById('scr-clues-pills');
  if (!box || !pills) return;

  const year = parseInt((d.release_date || '').slice(0, 4), 10);
  const decade = year ? `${Math.floor(year / 10) * 10}s` : 'Unknown';
  const genres = (d.genres || []).slice(0, 2).map((g) => g.name).join(' / ') || 'Drama';
  const dir = (d.credits?.crew || []).find((c) => c.job === 'Director')?.name || 'Unknown';
  const dop = (d.credits?.crew || []).find((c) => c.job === 'Director of Photography')?.name || 'Unknown';

  const labels = [
    `${decade} · ${genres}`,
    d.runtime ? `${year || ''} · ${d.runtime} min` : `${year || ''}`,
    `Dir. ${dir}`,
    `DoP: ${dop}`,
  ];
  const text = labels[step - 1];
  if (!text) return;
  box.classList.remove('hidden');
  const span = document.createElement('span');
  span.className = 'clue-pill';
  span.textContent = text;
  pills.appendChild(span);
}

async function requestScreeningHint() {
  if (scr.hintUsed || scr.roundAnswered || !scr.currentDetails) return;
  scr.hintUsed = true;
  playSound('hint');
  const hintBtn = document.getElementById('scr-hint-btn');
  if (hintBtn) {
    hintBtn.disabled = true;
    hintBtn.textContent = 'Hint Used';
  }

  const d = scr.currentDetails;
  const box = document.getElementById('scr-clues-box');
  const textEl = document.getElementById('scr-ai-hint-text');
  if (!box || !textEl) return;
  box.classList.remove('hidden');
  textEl.classList.remove('hidden');

  if (appStateRef.prefs.geminiApiKey) {
    textEl.textContent = 'Generating cinematography clue...';
    const clue = await callGemini(
      `Give a 1-sentence spoiler-free cinematography/mood clue for the film "${d.title}" (${(d.release_date || '').slice(0, 4)}) without mentioning the title, actors, or character names.`,
      { geminiApiKey: appStateRef.prefs.geminiApiKey, timeoutMs: 6000 }
    );
    if (clue) {
      textEl.textContent = clue;
      return;
    }
  }

  const year = (d.release_date || '').slice(0, 4);
  const decade = year ? `${Math.floor(Number(year) / 10) * 10}s` : '';
  const genres = (d.genres || []).slice(0, 2).map((g) => g.name).join(' / ');
  const dir = (d.credits?.crew || []).find((c) => c.job === 'Director')?.name;
  textEl.textContent = [decade, genres, dir ? `Directed by ${dir}` : ''].filter(Boolean).join(' · ') || 'No extra clue available.';
}

function startRoundTimer() {
  stopRoundTimer();
  scr.timerSeconds = 30;
  updateTimerDisplay();
  scr.timerInterval = setInterval(() => {
    scr.timerSeconds -= 1;
    updateTimerDisplay();
    if (scr.timerSeconds <= 0) {
      stopRoundTimer();
      evaluateGuess(null, -1, true);
    }
  }, 1000);
}

function updateTimerDisplay() {
  const el = document.getElementById('scr-timer');
  if (!el) return;
  el.textContent = `${Math.max(0, scr.timerSeconds)}s`;
  el.classList.toggle('is-urgent', scr.timerSeconds <= 7);
}

function syncTimerOrPipsUI() {
  const mode = getEffectiveGuessMode();
  const timerEl = document.getElementById('scr-timer');
  const pipsEl = document.getElementById('scr-attempt-pips');
  if (mode === 'choice') {
    pipsEl?.classList.add('hidden');
    timerEl?.classList.toggle('hidden', !appStateRef.prefs.timerEnabled);
  } else {
    timerEl?.classList.add('hidden');
    pipsEl?.classList.remove('hidden');
  }
}

async function evaluateGuess(selectedMovie, selectedIdx, timedOut = false) {
  if (scr.roundAnswered || !scr.currentMovie) return;
  scr.roundAnswered = true;
  stopRoundTimer();

  const correct = Boolean(selectedMovie && selectedMovie.id === scr.currentMovie.id);
  playSound(correct ? 'correct' : 'wrong');

  // Compute round points
  let pts = 0;
  if (correct) {
    const base = scr.activeMode === 'stills' ? STILL_POINTS[Math.min(2, scr.unlockedStillsCount - 1)] : 1000;
    const hintPenalty = scr.hintUsed ? 200 : 0;
    const searchPenalty = scr.searchAttempts.length * 150;
    pts = Math.max(100, base - hintPenalty - searchPenalty);
  }

  // Highlight Multiple Choice cards
  document.querySelectorAll('#scr-choices-grid .choice-card').forEach((card, i) => {
    card.disabled = true;
    const opt = scr.options[i];
    if (opt && opt.id === scr.currentMovie.id) card.classList.add('is-correct');
    else if (i === selectedIdx && !correct) card.classList.add('is-wrong');
    else card.classList.add('is-dim');
    card.querySelector('.choice-year')?.classList.remove('hidden');
  });

  if (scr.activeMode === 'stills') {
    scr.unlockedStillsCount = 3;
    renderStillsStage();
  }

  const emoji = !correct ? '🟥' : scr.hintUsed || scr.unlockedStillsCount > 1 || scr.searchAttempts.length > 0 ? '🟨' : '🟩';

  // Track Daily 5 or Challenge progress
  let completedDailyTotal = null;
  if (scr.challengeSession) {
    scr.challengeSession.results.push({
      title: scr.currentMovie.title,
      year: scr.currentMovie.year,
      correct,
      score: pts,
      emoji,
    });
  } else if (scr.dailyActive) {
    const track = scr.dailyTracks[scr.activeMode];
    track.results.push({
      title: scr.currentMovie.title,
      year: scr.currentMovie.year,
      correct,
      score: pts,
      emoji,
    });
    track.index = track.results.length;
    if (track.results.length >= 5) {
      track.completed = true;
      completedDailyTotal = track.results.reduce((sum, r) => sum + r.score, 0);
    }
    saveDailyTrack(scr.activeMode);
  }

  recordScreeningResult(appStateRef, {
    game: scr.activeMode,
    won: correct,
    roundScore: pts,
    dailyTotalScore: completedDailyTotal,
    isChallenge: Boolean(scr.challengeSession),
  });
  saveAppState(appStateRef);
  syncScreeningContextAndSidebar();

  // Render Reveal Card
  const d = scr.currentDetails || {};
  const poster = tmdbImageUrl('w500', d.poster_path || scr.currentMovie.poster_path);
  document.getElementById('scr-reveal-poster').innerHTML = poster
    ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(scr.currentMovie.title)}" />`
    : `<div class="autocomplete-fallback" style="width:100%;height:100%">IMG</div>`;

  const badge = document.getElementById('scr-reveal-badge');
  badge.textContent = correct ? `Correct · +${pts}` : timedOut ? 'Time Up' : 'Missed';
  badge.className = `outcome-pill ${correct ? 'is-win' : 'is-loss'}`;

  document.getElementById('scr-reveal-title').textContent = scr.currentMovie.title;
  const runtimeStr = d.runtime ? `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}m` : '';
  const genreStr = (d.genres || []).slice(0, 2).map((g) => g.name).join(', ');
  document.getElementById('scr-reveal-meta').textContent = [scr.currentMovie.year, runtimeStr, genreStr].filter(Boolean).join(' · ');

  const crew = d.credits?.crew || [];
  const dir = crew.find((c) => c.job === 'Director')?.name || '—';
  const dop = crew.find((c) => c.job === 'Director of Photography')?.name || '—';
  document.getElementById('scr-reveal-credits').textContent = `Dir. ${dir} · DoP: ${dop}`;

  const noteEl = document.getElementById('scr-reveal-note');
  if (noteEl) {
    noteEl.textContent = sanitizeDisplayText(d.overview || '', 200);
    if (appStateRef.prefs.geminiApiKey) {
      callGemini(
        `In 1–2 concise sentences, describe the signature color palette and cinematography of "${scr.currentMovie.title}" (${scr.currentMovie.year}).`,
        { geminiApiKey: appStateRef.prefs.geminiApiKey, timeoutMs: 5500 }
      ).then((aiNote) => {
        if (aiNote && scr.currentMovie?.id === d.id) noteEl.textContent = aiNote;
      });
    }
  }

  const tmdbLink = document.getElementById('scr-reveal-tmdb');
  if (tmdbLink) tmdbLink.href = `https://www.themoviedb.org/movie/${encodeURIComponent(scr.currentMovie.id)}`;

  const nextBtn = document.getElementById('scr-next-btn');
  if (nextBtn) {
    if (scr.challengeSession && scr.challengeSession.index + 1 >= scr.challengeSession.movieIds.length) {
      nextBtn.textContent = 'View Scorecard';
    } else if (scr.dailyActive && scr.dailyTracks[scr.activeMode].completed) {
      nextBtn.textContent = 'Daily Summary';
    } else {
      nextBtn.textContent = 'Next Film';
    }
  }

  document.getElementById('scr-reveal')?.classList.remove('hidden');
}

function advanceToNextRound() {
  if (scr.challengeSession) {
    scr.challengeSession.index += 1;
    if (scr.challengeSession.index >= scr.challengeSession.movieIds.length) {
      showChallengeScorecard();
      return;
    }
  } else if (scr.dailyActive && scr.dailyTracks[scr.activeMode].completed) {
    showDailySummary();
    return;
  }
  startScreeningRound();
}

function showDailySummary() {
  stopRoundTimer();
  const track = scr.dailyTracks[scr.activeMode];
  const totalScore = track.results.reduce((s, r) => s + r.score, 0);
  const solved = track.results.filter((r) => r.correct).length;
  const emojis = track.results.map((r) => r.emoji).join('');

  document.getElementById('scr-play-stage')?.classList.add('hidden');
  document.getElementById('scr-challenge-scorecard')?.classList.add('hidden');
  document.getElementById('scr-daily-summary')?.classList.remove('hidden');

  document.getElementById('daily-sum-title').textContent =
    scr.activeMode === 'stills' ? 'Daily 5 · 3 Stills' : 'Daily 5 · Color Palette';
  document.getElementById('daily-sum-date').textContent = scr.dailyDateKey;
  document.getElementById('daily-sum-score').textContent = String(totalScore);
  document.getElementById('daily-sum-solved').textContent = `${solved}/5`;
  document.getElementById('daily-sum-emojis').textContent = emojis;
  document.getElementById('daily-sum-rows').innerHTML = track.results
    .map(
      (r) => `
      <div class="breakdown-row">
        <span>${r.emoji} <strong>${escapeHtml(r.title)}</strong> (${escapeHtml(r.year)})</span>
        <span class="mono" style="color:var(--text-secondary)">+${r.score}</span>
      </div>
    `
    )
    .join('');
}

function shareDailyResult() {
  const track = scr.dailyTracks[scr.activeMode];
  const totalScore = track.results.reduce((s, r) => s + r.score, 0);
  const label = scr.activeMode === 'stills' ? '3 Stills' : 'Color Palette';
  const emojis = track.results.map((r) => r.emoji).join('');
  copyText(`Cinepalette ${label} Daily (${scr.dailyDateKey})\n${emojis} · ${totalScore} pts`, 'Daily result copied');
}

function showChallengeScorecard() {
  stopRoundTimer();
  const ch = scr.challengeSession;
  if (!ch) return;
  const total = ch.results.reduce((s, r) => s + r.score, 0);
  const solved = ch.results.filter((r) => r.correct).length;
  const emojis = ch.results.map((r) => r.emoji).join('');

  document.getElementById('scr-play-stage')?.classList.add('hidden');
  document.getElementById('scr-daily-summary')?.classList.add('hidden');
  document.getElementById('scr-challenge-scorecard')?.classList.remove('hidden');

  document.getElementById('ch-score-sub').textContent = `Challenge from ${ch.challengerName}`;
  document.getElementById('ch-score-total').textContent = String(total);
  document.getElementById('ch-score-solved').textContent = `${solved}/${ch.results.length}`;
  document.getElementById('ch-score-emojis').textContent = emojis;
  document.getElementById('ch-score-rows').innerHTML = ch.results
    .map(
      (r) => `
      <div class="breakdown-row">
        <span>${r.emoji} <strong>${escapeHtml(r.title)}</strong> (${escapeHtml(r.year)})</span>
        <span class="mono" style="color:var(--text-secondary)">+${r.score}</span>
      </div>
    `
    )
    .join('');
}

function shareChallengeScorecard() {
  const ch = scr.challengeSession;
  if (!ch) return;
  const total = ch.results.reduce((s, r) => s + r.score, 0);
  const emojis = ch.results.map((r) => r.emoji).join('');
  copyText(`Cinepalette Challenge (${ch.challengerName})\n${emojis} · ${total} pts`, 'Scorecard copied');
}

function syncScreeningContextAndSidebar() {
  if (!hooksRef) return;
  const track = scr.dailyTracks[scr.activeMode];
  const dots = Array.from({ length: 5 }, (_, i) => {
    const r = track.results[i];
    return r ? (r.emoji === '🟩' ? 'is-clean' : r.emoji === '🟨' ? 'is-hint' : 'is-miss') : scr.dailyActive && i === track.index ? 'is-current' : '';
  });

  hooksRef.updateSidebarDailyMeta({
    label: 'Daily 5 Screening',
    active: scr.dailyActive,
    dots,
  });

  if (scr.challengeSession) {
    const ch = scr.challengeSession;
    hooksRef.renderContextStrip({
      text: `Challenge from ${ch.challengerName} · Film ${Math.min(ch.index + 1, ch.movieIds.length)} of ${ch.movieIds.length}`,
      actionLabel: 'Exit',
      onAction: () => exitSpecialScreening(),
    });
  } else if (scr.dailyActive) {
    hooksRef.renderContextStrip({
      text: `Daily 5 · Film ${Math.min(track.index + 1, 5)} of 5`,
      actionLabel: 'Exit',
      onAction: () => exitSpecialScreening(),
    });
  } else {
    hooksRef.renderContextStrip(null);
  }
}

export function onScreeningOptionChange(kind) {
  if (kind === 'guessMode') {
    startScreeningRound();
  } else if (kind === 'stillsDifficulty' && scr.activeMode === 'stills') {
    startScreeningRound();
  } else if (kind === 'stillsRevealMode' && scr.activeMode === 'stills') {
    scr.unlockedStillsCount = appStateRef.prefs.stillsRevealMode === 'all' ? 3 : Math.max(1, scr.unlockedStillsCount);
    renderStillsStage();
  }
}

export function onScreeningTimerToggle() {
  syncTimerOrPipsUI();
  if (!appStateRef.prefs.timerEnabled) {
    stopRoundTimer();
  } else if (!scr.roundAnswered && getEffectiveGuessMode() === 'choice') {
    startRoundTimer();
  }
}

export function handleScreeningKeydown(e) {
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (inInput) return;

  if (e.key === '/' && getEffectiveGuessMode() === 'search') {
    e.preventDefault();
    document.getElementById('scr-search-input')?.focus();
  } else if ((e.key === 'h' || e.key === 'H') && !scr.roundAnswered) {
    requestScreeningHint();
  } else if ((e.key === 'n' || e.key === 'N') && scr.roundAnswered) {
    advanceToNextRound();
  } else if (['1', '2', '3', '4'].includes(e.key) && !scr.roundAnswered && getEffectiveGuessMode() === 'choice') {
    const idx = parseInt(e.key, 10) - 1;
    if (scr.options[idx]) evaluateGuess(scr.options[idx], idx, false);
  }
}

export function getScreeningPool() {
  return scr.moviePool;
}
