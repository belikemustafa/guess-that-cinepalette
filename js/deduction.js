/* ==========================================================================
   Deduction Game Engine (Movies, TV Series & Anime — 10-Guess Attribute Game)
   ========================================================================== */

import {
  escapeHtml,
  formatShortPersonName,
  getInitials,
  normalizeTitleKey,
  sanitizeImageUrl,
  searchTmdbMulti,
  fetchDeductionProfile,
  fetchPersonTopOtherWorks,
  tmdbFetch,
  callGemini,
  extractJsonFromText,
  classifyIndustry,
  matchesIndustryFilter,
} from './api.js';
import {
  generateId,
  getDailyNumber,
  recordDeductionResult,
  sanitizeDisplayText,
  saveAppState,
} from './state.js';
import { closeDialog, copyText, openDialog, playSound, showToast } from './ui.js';

const MAX_GUESSES = 10;
const HINTS_UNLOCK_AFTER = 5;
const MAX_HINTS = 3;

const dedState = {
  initialized: false,
  mode: 'daily', // 'daily' | 'rewatch' | 'practice' | 'challenge'
  dayNumber: 1,
  target: null,
  guesses: [],
  won: false,
  gameOver: false,
  loading: false,
  challengeNote: '',
  unlockedHints: new Set(),
  searchResults: [],
  activeSuggestionIdx: -1,
  searchTimer: null,
  activeGalleryCat: 'All',
};

let appStateRef = null;
let tilesConfigRef = null;
let hooksRef = null;

/**
 * Pure comparison function (unit-tested).
 */
export function evaluateGuessAgainstTarget(guess, target) {
  const yearDiff = (guess.year || 0) - (target.year || 0);
  const yearStatus = yearDiff === 0 ? 'match' : Math.abs(yearDiff) <= 3 ? 'close' : 'miss';
  const yearArrow = yearDiff < 0 ? '↑' : yearDiff > 0 ? '↓' : '';

  const boG = guess.boxOfficeMillions;
  const boT = target.boxOfficeMillions;
  let boStatus = 'miss';
  let boArrow = '';
  if (boG == null && boT == null) {
    boStatus = 'match';
  } else if (boG != null && boT != null) {
    const ratio = Math.abs(boG - boT) / Math.max(1, boT);
    boStatus = boG === boT || ratio <= 0.05 ? 'match' : ratio <= 0.3 ? 'close' : 'miss';
    if (boStatus !== 'match') boArrow = boG < boT ? '↑' : '↓';
  }

  const imdbDiff = Number(((guess.imdbRating || 0) - (target.imdbRating || 0)).toFixed(1));
  const imdbStatus = Math.abs(imdbDiff) < 0.05 ? 'match' : Math.abs(imdbDiff) <= 0.5 ? 'close' : 'miss';
  const imdbArrow = imdbDiff < -0.05 ? '↑' : imdbDiff > 0.05 ? '↓' : '';

  const lbDiff = Number(((guess.letterboxdRating || 0) - (target.letterboxdRating || 0)).toFixed(1));
  const lbStatus = Math.abs(lbDiff) < 0.05 ? 'match' : Math.abs(lbDiff) <= 0.3 ? 'close' : 'miss';
  const lbArrow = lbDiff < -0.05 ? '↑' : lbDiff > 0.05 ? '↓' : '';

  const norm = (s) => normalizeTitleKey(s || '');
  const studioMatch = Boolean(norm(guess.studio) && norm(guess.studio) === norm(target.studio));
  const ratedMatch = Boolean(norm(guess.rated) && norm(guess.rated) === norm(target.rated));
  const directorMatch = Boolean(
    norm(guess.director?.name) && norm(guess.director?.name) !== 'unknown' && norm(guess.director?.name) === norm(target.director?.name)
  );
  const producerMatch = Boolean(
    norm(guess.producer?.name) && norm(guess.producer?.name) !== 'unknown' && norm(guess.producer?.name) === norm(target.producer?.name)
  );

  const gLead = norm(guess.leadActor?.name);
  const tLead = norm(target.leadActor?.name);
  const gSupp = (guess.supportingCast || []).map((p) => norm(p.name)).filter(Boolean);
  const tSupp = (target.supportingCast || []).map((p) => norm(p.name)).filter(Boolean);

  let leadStatus = 'miss';
  if (gLead && gLead !== 'ensemble') {
    if (gLead === tLead) leadStatus = 'match';
    else if (tSupp.includes(gLead)) leadStatus = 'close';
  }

  let suppStatus = 'miss';
  const matchedSuppNames = new Set();
  for (const name of gSupp) {
    if (tSupp.includes(name)) {
      suppStatus = 'match';
      matchedSuppNames.add(name);
    } else if (name === tLead) {
      if (suppStatus !== 'match') suppStatus = 'close';
      matchedSuppNames.add(name);
    }
  }

  const targetGenres = new Set((target.genres || []).map(norm));
  const genreMatches = (guess.genres || []).map((g) => ({
    name: g,
    matched: targetGenres.has(norm(g)),
  }));

  return {
    yearStatus,
    yearArrow,
    boStatus,
    boArrow,
    imdbStatus,
    imdbArrow,
    lbStatus,
    lbArrow,
    studioStatus: studioMatch ? 'match' : 'miss',
    ratedStatus: ratedMatch ? 'match' : 'miss',
    directorStatus: directorMatch ? 'match' : 'miss',
    producerStatus: producerMatch ? 'match' : 'miss',
    leadStatus,
    suppStatus,
    matchedSuppNames,
    genreMatches,
  };
}

function evalDynamicTile(tile, guess, target, ev) {
  const f = tile.field;
  const numCmp = (gVal, tVal, closeTol, fmt) => {
    if (gVal == null) return { val: 'N/A', status: tVal == null ? 'match' : 'miss', arrow: '' };
    if (tVal == null) return { val: fmt(gVal), status: 'miss', arrow: '' };
    const diff = gVal - tVal;
    const status = Math.abs(diff) < 0.01 ? 'match' : Math.abs(diff) <= closeTol ? 'close' : 'miss';
    const arrow = status === 'match' ? '' : diff < 0 ? '↑' : '↓';
    return { val: fmt(gVal), status, arrow };
  };
  const strCmp = (gVal, tVal) => {
    const gv = sanitizeDisplayText(gVal || 'N/A', 48) || 'N/A';
    const ok = normalizeTitleKey(gv) !== 'n/a' && normalizeTitleKey(gv) !== 'unknown' && normalizeTitleKey(gv) === normalizeTitleKey(tVal);
    return { val: gv, status: ok ? 'match' : 'miss', arrow: '' };
  };

  switch (f) {
    case 'year':
      return { val: String(guess.year || 'N/A'), status: ev.yearStatus, arrow: ev.yearArrow, mono: true };
    case 'boxOffice':
      return { val: guess.boxOffice || 'N/A', status: ev.boStatus, arrow: ev.boArrow, mono: true };
    case 'studio':
      return { val: guess.studio || 'Independent', status: ev.studioStatus, arrow: '' };
    case 'rated':
      return { val: guess.rated || 'N/A', status: ev.ratedStatus, arrow: '', mono: true };
    case 'imdbRating':
      return { val: guess.imdbRating ? `${guess.imdbRating}` : 'N/A', status: ev.imdbStatus, arrow: ev.imdbArrow, mono: true };
    case 'letterboxdRating':
      return { val: guess.letterboxdRating ? `${guess.letterboxdRating}` : 'N/A', status: ev.lbStatus, arrow: ev.lbArrow, mono: true };
    case 'rottenTomatoes':
      return { ...numCmp(guess.rottenTomatoes, target.rottenTomatoes, 8, (v) => `${v}%`), mono: true };
    case 'metacritic':
      return { ...numCmp(guess.metacritic, target.metacritic, 8, (v) => `${v}`), mono: true };
    case 'tmdbScore':
      return { ...numCmp(guess.tmdbScore, target.tmdbScore, 0.5, (v) => `${v}`), mono: true };
    case 'popularity':
      return { ...numCmp(guess.popularity, target.popularity, 30, (v) => `${v}`), mono: true };
    case 'voteCount':
      return { ...numCmp(guess.voteCount, target.voteCount, Math.max(500, (target.voteCount || 0) * 0.25), (v) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`), mono: true };
    case 'budget':
      return { ...numCmp(guess.budgetMillions, target.budgetMillions, Math.max(10, (target.budgetMillions || 0) * 0.3), () => guess.budget || 'N/A'), mono: true };
    case 'profitRoi':
      return { ...numCmp(guess.profitRoi, target.profitRoi, 1.0, (v) => `${v}x`), mono: true };
    case 'runtime':
      return { ...numCmp(guess.runtime, target.runtime, 15, () => guess.runtimeLabel || 'N/A'), mono: true };
    case 'decade':
      return { ...numCmp(guess.decade, target.decade, 10, (v) => `${v}s`), mono: true };
    case 'seasons':
      return { ...numCmp(guess.seasonsCount, target.seasonsCount, 1, (v) => `${v}`), mono: true };
    case 'castCount':
      return { ...numCmp(guess.castCount, target.castCount, 8, (v) => `${v}`), mono: true };
    case 'releaseSeason': {
      const sameMonth = guess.releaseMonth && guess.releaseMonth === target.releaseMonth;
      const sameSeason = guess.releaseSeasonName && guess.releaseSeasonName === target.releaseSeasonName;
      return { val: guess.releaseMonthLabel || 'N/A', status: sameMonth ? 'match' : sameSeason ? 'close' : 'miss', arrow: '' };
    }
    case 'awards': return strCmp(guess.awards, target.awards);
    case 'composer': return strCmp(guess.composer, target.composer);
    case 'writer': return strCmp(guess.writer, target.writer);
    case 'cinematographer': return strCmp(guess.cinematographer, target.cinematographer);
    case 'status': return strCmp(guess.status, target.status);
    case 'mediaType': return strCmp(guess.mediaType, target.mediaType);
    case 'franchise': return strCmp(guess.franchise, target.franchise);
    case 'streamingPlatform': return strCmp(guess.streamingPlatform, target.streamingPlatform);
    case 'distributor': return strCmp(guess.distributor, target.distributor);
    case 'coStudio': return strCmp(guess.coStudio, target.coStudio);
    case 'language': return strCmp(guess.language, target.language);
    case 'spokenLanguages': return strCmp(guess.spokenLanguages, target.spokenLanguages);
    case 'country': return strCmp(guess.country, target.country);
    case 'industry': return strCmp(guess.industry, target.industry);
    case 'topTheme': return strCmp(guess.topTheme, target.topTheme);
    default: return strCmp(guess[f], target[f]);
  }
}

function buildDiscoverParams(formatFilter, industryFilter, pageNum) {
  const isTv = formatFilter === 'TV Series' || formatFilter === 'Anime';
  const endpoint = isTv ? 'discover/tv' : 'discover/movie';
  const params = {
    include_adult: 'false',
    sort_by: 'vote_count.desc',
    page: pageNum,
  };
  if (formatFilter === 'Anime') {
    params.with_original_language = 'ja';
    params.with_genres = '16';
    params['vote_count.gte'] = 150;
  } else if (industryFilter === 'Kannada') {
    params.with_original_language = 'kn';
    params['vote_count.gte'] = 30;
  } else if (industryFilter === 'Tamil') {
    params.with_original_language = 'ta';
    params['vote_count.gte'] = 50;
  } else if (industryFilter === 'Telugu') {
    params.with_original_language = 'te';
    params['vote_count.gte'] = 50;
  } else if (industryFilter === 'Bollywood') {
    params.with_original_language = 'hi';
    params['vote_count.gte'] = 100;
  } else if (industryFilter === 'Pan India') {
    params.with_origin_country = 'IN';
    params['vote_count.gte'] = 100;
  } else if (industryFilter === 'Hollywood') {
    params.with_original_language = 'en';
    params['vote_count.gte'] = isTv ? 500 : 1200;
  } else if (industryFilter === 'Rest of the World') {
    params.sort_by = 'popularity.desc';
    params['vote_count.gte'] = 250;
  } else {
    params['vote_count.gte'] = isTv ? 450 : 1000;
  }
  return { endpoint, params };
}

function seededIndex(seed, modulo) {
  let x = (seed * 2654435761) >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) % Math.max(1, modulo);
}

async function fetchMysteryTarget({ dayNumber, isRandom }) {
  const formatFilter = appStateRef.prefs.formatFilter;
  const industryFilter = appStateRef.prefs.industryFilter;
  const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };

  // When Format=All, alternate Movie / TV deterministically on daily or randomly on practice
  let resolvedFormat = formatFilter;
  if (formatFilter === 'All') {
    const r = isRandom ? Math.random() : seededIndex(dayNumber * 31 + 7, 100) / 100;
    resolvedFormat = r < 0.72 ? 'Movie' : r < 0.9 ? 'TV Series' : 'Anime';
  }

  const maxPage = industryFilter === 'All' || industryFilter === 'Hollywood' ? 14 : 4;
  const pageNum = isRandom ? 1 + Math.floor(Math.random() * maxPage) : 1 + seededIndex(dayNumber * 17 + 3, maxPage);
  const { endpoint, params } = buildDiscoverParams(resolvedFormat, industryFilter, pageNum);
  const data = await tmdbFetch(endpoint, params, opts);
  let pool = (data.results || []).filter((item) => {
    if (!item.id || !(item.title || item.name)) return false;
    if (industryFilter === 'Rest of the World') {
      const lang = String(item.original_language || '').toLowerCase();
      return !['en', 'hi', 'kn', 'ta', 'te', 'ml'].includes(lang);
    }
    return true;
  });
  if (!pool.length) pool = data.results || [];
  if (!pool.length) throw new Error('No titles matched those filters');

  const pickIdx = isRandom ? Math.floor(Math.random() * pool.length) : seededIndex(dayNumber * 53 + 11, pool.length);
  const chosen = pool[pickIdx];
  const mediaHint = endpoint === 'discover/tv' ? (resolvedFormat === 'Anime' ? 'Anime' : 'TV Series') : 'Movie';
  return fetchDeductionProfile(chosen.id, mediaHint, opts);
}

async function maybeEnrichWithGemini(profile) {
  if (!appStateRef.prefs.enhanceWithAI || !appStateRef.prefs.geminiApiKey || !profile) return profile;
  const prompt = `Return JSON only with keys "imdbRating" (number), "letterboxdRating" (number), "rottenTomatoes" (int 0-100), "awards" (short string like "3 Oscars" or "None") for "${profile.title}" (${profile.year}).`;
  const text = await callGemini(prompt, {
    geminiApiKey: appStateRef.prefs.geminiApiKey,
    useSearch: true,
    timeoutMs: 4500,
  });
  const parsed = extractJsonFromText(text);
  if (parsed && typeof parsed === 'object') {
    if (Number.isFinite(Number(parsed.imdbRating)) && Number(parsed.imdbRating) >= 1 && Number(parsed.imdbRating) <= 10) {
      profile.imdbRating = Number(Number(parsed.imdbRating).toFixed(1));
    }
    if (Number.isFinite(Number(parsed.letterboxdRating)) && Number(parsed.letterboxdRating) >= 0.5 && Number(parsed.letterboxdRating) <= 5) {
      profile.letterboxdRating = Number(Number(parsed.letterboxdRating).toFixed(1));
    }
    if (Number.isFinite(Number(parsed.rottenTomatoes)) && Number(parsed.rottenTomatoes) >= 0 && Number(parsed.rottenTomatoes) <= 100) {
      profile.rottenTomatoes = Math.round(Number(parsed.rottenTomatoes));
    }
    if (typeof parsed.awards === 'string' && parsed.awards.trim()) {
      profile.awards = sanitizeDisplayText(parsed.awards, 40);
    }
  }
  return profile;
}

export function initDeduction({ appState, tilesConfig, hooks }) {
  appStateRef = appState;
  tilesConfigRef = tilesConfig;
  hooksRef = hooks;

  const searchInput = document.getElementById('ded-search-input');
  const dropdown = document.getElementById('ded-autocomplete');

  searchInput?.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    clearTimeout(dedState.searchTimer);
    if (!q || dedState.gameOver || !dedState.target) {
      hideAutocomplete();
      return;
    }
    dedState.searchTimer = setTimeout(async () => {
      try {
        const hits = await searchTmdbMulti(
          q,
          appStateRef.prefs.formatFilter,
          appStateRef.prefs.industryFilter,
          { tmdbApiKey: appStateRef.prefs.tmdbApiKey }
        );
        dedState.searchResults = hits;
        dedState.activeSuggestionIdx = hits.length ? 0 : -1;
        renderAutocomplete();
      } catch (err) {
        hideAutocomplete();
        if (err?.needsKey) {
          showToast('Add a TMDB key in Sidebar -> Settings -> Advanced & API');
        }
      }
    }, 170);
  });

  searchInput?.addEventListener('keydown', (e) => {
    if (!dedState.searchResults.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      dedState.activeSuggestionIdx = (dedState.activeSuggestionIdx + 1) % dedState.searchResults.length;
      renderAutocomplete();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      dedState.activeSuggestionIdx = (dedState.activeSuggestionIdx - 1 + dedState.searchResults.length) % dedState.searchResults.length;
      renderAutocomplete();
    } else if (e.key === 'Enter' && dedState.activeSuggestionIdx >= 0) {
      e.preventDefault();
      const pick = dedState.searchResults[dedState.activeSuggestionIdx];
      if (pick) submitCandidate(pick);
    } else if (e.key === 'Escape') {
      hideAutocomplete();
    }
  });

  dropdown?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ded-pick]');
    if (!btn) return;
    const idx = parseInt(btn.getAttribute('data-ded-pick'), 10);
    const pick = dedState.searchResults[idx];
    if (pick) submitCandidate(pick);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#ded-search-wrap')) hideAutocomplete();
    if (!e.target.closest('#ded-giveup-wrap')) {
      document.getElementById('ded-giveup-popover')?.classList.add('hidden');
    }
  });

  // Hints button
  document.getElementById('ded-hints-btn')?.addEventListener('click', () => {
    if (!dedState.target) return;
    if (dedState.guesses.length < HINTS_UNLOCK_AFTER && !dedState.gameOver) {
      const rem = HINTS_UNLOCK_AFTER - dedState.guesses.length;
      showToast(`Hints unlock after ${rem} more ${rem === 1 ? 'guess' : 'guesses'}`);
      return;
    }
    openHintsModal();
  });

  // Inline two-step Give Up confirm
  document.getElementById('ded-giveup-btn')?.addEventListener('click', () => {
    if (dedState.gameOver || !dedState.target) return;
    document.getElementById('ded-giveup-popover')?.classList.toggle('hidden');
  });

  document.getElementById('ded-giveup-cancel')?.addEventListener('click', () => {
    document.getElementById('ded-giveup-popover')?.classList.add('hidden');
  });

  document.getElementById('ded-giveup-confirm')?.addEventListener('click', () => {
    document.getElementById('ded-giveup-popover')?.classList.add('hidden');
    if (!dedState.gameOver && dedState.target) {
      concludeRound(false);
    }
  });

  // End-of-round buttons
  document.getElementById('ded-share-btn')?.addEventListener('click', () => {
    copyDeductionScore();
  });

  document.getElementById('ded-next-btn')?.addEventListener('click', () => {
    startDeductionRound({ mode: 'practice' });
  });

  // Tile Studio events
  initTileStudioHandlers();
  // Rewatch click handler
  document.getElementById('rewatch-grid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rewatch-day]');
    if (!btn) return;
    const day = parseInt(btn.getAttribute('data-rewatch-day'), 10);
    closeDialog('modal-rewatch');
    startDeductionRound({ mode: 'rewatch', dayNumber: day });
  });
}

function hideAutocomplete() {
  dedState.searchResults = [];
  dedState.activeSuggestionIdx = -1;
  const dd = document.getElementById('ded-autocomplete');
  if (dd) {
    dd.innerHTML = '';
    dd.classList.add('hidden');
  }
}

function renderAutocomplete() {
  const dd = document.getElementById('ded-autocomplete');
  if (!dd) return;
  if (!dedState.searchResults.length) {
    dd.classList.add('hidden');
    return;
  }
  dd.innerHTML = dedState.searchResults
    .map((item, idx) => {
      const safePoster = sanitizeImageUrl(item.posterUrl);
      const hi = idx === dedState.activeSuggestionIdx ? ' is-highlighted' : '';
      return `
        <button type="button" role="option" data-ded-pick="${idx}" class="autocomplete-item${hi}">
          ${
            safePoster
              ? `<img src="${escapeHtml(safePoster)}" alt="" class="autocomplete-poster" loading="lazy" />`
              : `<div class="autocomplete-fallback">${escapeHtml(getInitials(item.title))}</div>`
          }
          <div class="autocomplete-info">
            <div class="autocomplete-title">${escapeHtml(item.title)}</div>
            <div class="autocomplete-meta">${escapeHtml(item.year || '—')} · ${escapeHtml(item.mediaType)} · ${escapeHtml(item.industry)}</div>
          </div>
        </button>
      `;
    })
    .join('');
  dd.classList.remove('hidden');
}

export async function startDeductionRound({ mode = 'daily', dayNumber = null, explicitCandidate = null, note = '' } = {}) {
  dedState.initialized = true;
  dedState.mode = mode;
  dedState.dayNumber = dayNumber || getDailyNumber();
  dedState.guesses = [];
  dedState.won = false;
  dedState.gameOver = false;
  dedState.target = null;
  dedState.challengeNote = sanitizeDisplayText(note, 90);
  dedState.unlockedHints = new Set();
  dedState.loading = true;

  const searchInput = document.getElementById('ded-search-input');
  if (searchInput) searchInput.value = '';
  hideAutocomplete();
  renderDeductionView();
  syncContextAndSidebar();

  try {
    let profile;
    if (explicitCandidate && explicitCandidate.tmdbId) {
      profile = await fetchDeductionProfile(
        explicitCandidate.tmdbId,
        explicitCandidate.mediaType || explicitCandidate.tmdbEndpoint || 'Movie',
        { tmdbApiKey: appStateRef.prefs.tmdbApiKey }
      );
    } else if (explicitCandidate && explicitCandidate.title) {
      const hits = await searchTmdbMulti(explicitCandidate.title, 'All', 'All', { tmdbApiKey: appStateRef.prefs.tmdbApiKey });
      if (!hits.length) throw new Error('Challenge title not found');
      profile = await fetchDeductionProfile(hits[0].tmdbId, hits[0].mediaType, { tmdbApiKey: appStateRef.prefs.tmdbApiKey });
    } else {
      profile = await fetchMysteryTarget({
        dayNumber: dedState.dayNumber,
        isRandom: mode === 'practice',
      });
    }
    dedState.target = profile;
    dedState.loading = false;
    renderDeductionView();

    // Optional non-blocking Gemini enrichment if user configured a Gemini key
    maybeEnrichWithGemini(profile).then(() => {
      if (dedState.target === profile && dedState.guesses.length) {
        dedState.guesses.forEach((g) => {
          g.evaluation = evaluateGuessAgainstTarget(g.profile, profile);
        });
        renderDeductionView();
      }
    });
  } catch (err) {
    dedState.loading = false;
    renderDeductionError(err);
  }
}

async function submitCandidate(candidate) {
  if (dedState.gameOver || !dedState.target) return;
  const searchInput = document.getElementById('ded-search-input');
  if (searchInput) searchInput.value = '';
  hideAutocomplete();

  const alreadyGuessed = dedState.guesses.some(
    (g) => g.profile.tmdbId === candidate.tmdbId && g.profile.tmdbEndpoint === candidate.tmdbEndpoint
  );
  if (alreadyGuessed) {
    showToast('Already guessed that title');
    return;
  }

  try {
    const profile = await fetchDeductionProfile(candidate.tmdbId, candidate.mediaType || candidate.tmdbEndpoint, {
      tmdbApiKey: appStateRef.prefs.tmdbApiKey,
    });
    const evaluation = evaluateGuessAgainstTarget(profile, dedState.target);
    dedState.guesses.push({ profile, evaluation });

    const isExactWin =
      (profile.tmdbId && dedState.target.tmdbId && profile.tmdbId === dedState.target.tmdbId && profile.tmdbEndpoint === dedState.target.tmdbEndpoint) ||
      normalizeTitleKey(profile.title) === normalizeTitleKey(dedState.target.title);

    if (isExactWin) {
      concludeRound(true);
    } else if (dedState.guesses.length >= MAX_GUESSES) {
      concludeRound(false);
    } else {
      playSound('hint');
      renderDeductionView();
    }
  } catch (_err) {
    showToast('Could not load title metadata');
  }
}

function concludeRound(didWin) {
  dedState.won = didWin;
  dedState.gameOver = true;
  playSound(didWin ? 'correct' : 'wrong');

  recordDeductionResult(appStateRef, {
    won: didWin,
    guesses: dedState.guesses.length || MAX_GUESSES,
    isChallenge: dedState.mode === 'challenge',
    dayNumber: dedState.mode === 'daily' || dedState.mode === 'rewatch' ? dedState.dayNumber : null,
    title: dedState.target?.title || '',
  });
  saveAppState(appStateRef);
  renderDeductionView();
  syncContextAndSidebar();
}

function copyDeductionScore() {
  if (!dedState.target) return;
  const scoreLabel = dedState.won ? `${dedState.guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  const grid = dedState.guesses
    .map((g) => {
      const e = g.evaluation;
      const cell = (s) => (s === 'match' ? '🟩' : s === 'close' ? '🟨' : '⬛');
      return `${cell(e.yearStatus)}${cell(e.boStatus)}${cell(e.studioStatus)}${cell(e.imdbStatus)}${cell(e.directorStatus)}${cell(e.leadStatus)}`;
    })
    .join('\n');
  const label = dedState.mode === 'daily' || dedState.mode === 'rewatch' ? `#${dedState.dayNumber}` : 'Practice';
  copyText(`Cinepalette Deduction ${label} (${scoreLabel})\n${grid}`, 'Spoiler-free score copied');
}

function renderDeductionError(err) {
  const empty = document.getElementById('ded-empty');
  if (!empty) return;
  empty.classList.remove('hidden');
  const needsKey = Boolean(err?.needsKey);
  empty.innerHTML = needsKey
    ? `<p style="margin:0;color:var(--text-secondary)">TMDB proxy is unavailable here.</p>
       <button type="button" id="ded-open-api-btn" class="btn btn-sm">Add TMDB Key in Sidebar</button>`
    : `<p style="margin:0;color:var(--text-secondary)">Could not load a mystery title for these filters.</p>
       <button type="button" id="ded-retry-btn" class="btn btn-sm">Retry</button>`;
  document.getElementById('ded-open-api-btn')?.addEventListener('click', () => hooksRef.openDrawer());
  document.getElementById('ded-retry-btn')?.addEventListener('click', () => startDeductionRound({ mode: dedState.mode, dayNumber: dedState.dayNumber }));
}

export function renderDeductionView() {
  const countEl = document.getElementById('ded-guess-count');
  const hintsBtn = document.getElementById('ded-hints-btn');
  const giveupBtn = document.getElementById('ded-giveup-btn');
  const searchInput = document.getElementById('ded-search-input');
  const emptyEl = document.getElementById('ded-empty');
  const revealEl = document.getElementById('ded-reveal');
  const stackWrap = document.getElementById('ded-guesses-wrap');
  const segBar = document.getElementById('ded-segments-bar');
  const stackEl = document.getElementById('ded-guesses-stack');

  const guessNum = dedState.gameOver ? dedState.guesses.length : Math.min(MAX_GUESSES, dedState.guesses.length + 1);
  if (countEl) countEl.innerHTML = `Guess <strong>${guessNum}</strong> / ${MAX_GUESSES}`;

  if (hintsBtn) {
    const unlocked = dedState.guesses.length >= HINTS_UNLOCK_AFTER || dedState.gameOver;
    hintsBtn.disabled = !dedState.target;
    hintsBtn.textContent = unlocked
      ? `Hints (${dedState.unlockedHints.size}/${MAX_HINTS})`
      : `Hints · ${HINTS_UNLOCK_AFTER - dedState.guesses.length} left`;
    hintsBtn.classList.toggle('is-accent', unlocked && Boolean(dedState.target));
  }
  if (giveupBtn) giveupBtn.disabled = dedState.gameOver || !dedState.target;
  if (searchInput) searchInput.disabled = dedState.gameOver || dedState.loading || !dedState.target;

  // Reveal Banner
  if (revealEl) {
    if (dedState.gameOver && dedState.target) {
      const t = dedState.target;
      const safePoster = sanitizeImageUrl(t.posterUrl);
      document.getElementById('ded-reveal-poster').innerHTML = safePoster
        ? `<img src="${escapeHtml(safePoster)}" alt="${escapeHtml(t.title)}" />`
        : `<div class="autocomplete-fallback" style="width:100%;height:100%;font-size:18px">${escapeHtml(getInitials(t.title))}</div>`;
      const badge = document.getElementById('ded-reveal-badge');
      badge.textContent = dedState.won ? `Solved in ${dedState.guesses.length}` : 'Answer Revealed';
      badge.className = `outcome-pill ${dedState.won ? 'is-win' : 'is-loss'}`;
      document.getElementById('ded-reveal-title').textContent = t.title;
      document.getElementById('ded-reveal-meta').textContent = `${t.year} · ${t.studio} · IMDb ${t.imdbRating} · Letterboxd ${t.letterboxdRating}`;
      document.getElementById('ded-reveal-credits').textContent = `Dir. ${t.director.name} · Cast: ${t.leadActor.name}`;
      document.getElementById('ded-reveal-overview').textContent = t.overview || '';
      revealEl.classList.remove('hidden');
    } else {
      revealEl.classList.add('hidden');
    }
  }

  // Empty / Loading vs Guesses Stack
  if (dedState.loading) {
    if (emptyEl) {
      emptyEl.classList.remove('hidden');
      emptyEl.innerHTML = `<div class="spinner" aria-hidden="true"></div><span>Loading mystery title...</span>`;
    }
    stackWrap?.classList.add('hidden');
    return;
  }

  if (!dedState.guesses.length) {
    if (emptyEl) {
      emptyEl.classList.remove('hidden');
      const completedToday = dedState.mode === 'daily' && appStateRef.deductionCompletedDays[String(dedState.dayNumber)];
      emptyEl.innerHTML = completedToday
        ? `<span>Daily #${dedState.dayNumber} completed (${completedToday.won ? `${completedToday.guesses}/10` : 'Missed'}).</span>
           <button type="button" id="ded-play-practice-empty" class="btn btn-sm">Play Random Round</button>`
        : `<span>Search any film, series, or anime to start guessing.</span>`;
      document.getElementById('ded-play-practice-empty')?.addEventListener('click', () => startDeductionRound({ mode: 'practice' }));
    }
    stackWrap?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  stackWrap?.classList.remove('hidden');

  if (segBar) {
    segBar.innerHTML = Array.from({ length: MAX_GUESSES }, (_, i) => {
      const filled = i < dedState.guesses.length;
      const isLatest = i === dedState.guesses.length - 1;
      const isWinSeg = isLatest && dedState.won;
      const cls = isWinSeg ? 'is-win' : isLatest ? 'is-latest' : filled ? 'is-filled' : '';
      return `<button type="button" class="segment-pip ${cls}" data-scroll-guess="${i}" aria-label="Guess ${i + 1}" ${filled ? '' : 'disabled'}></button>`;
    }).join('');
    segBar.querySelectorAll('[data-scroll-guess]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = b.getAttribute('data-scroll-guess');
        document.getElementById(`ded-guess-card-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }

  if (stackEl && dedState.target) {
    const activeTiles = appStateRef.tiles.filter((t) => t.enabled);
    const reversed = [...dedState.guesses].map((entry, idx) => ({ entry, idx })).reverse();
    stackEl.innerHTML = reversed
      .map(({ entry, idx }) => buildGuessCardHtml(entry, idx, idx === dedState.guesses.length - 1, activeTiles))
      .join('');
    stackEl.querySelectorAll('.studio-logo-img').forEach((img) => {
      img.addEventListener('error', () => {
        img.closest('.studio-logo-pill')?.remove();
      }, { once: true });
    });
  }
}

export function formatLastName(name) {
  const clean = sanitizeDisplayText(name || '', 80);
  if (!clean || clean === 'Unknown' || clean === 'Ensemble') return clean || '—';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0];
  const last = parts[parts.length - 1];
  if (/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(last) && parts.length >= 3) {
    return `${parts[parts.length - 2]} ${last}`;
  }
  return last;
}

function renderPortraitCell(person, status, extraClass = '') {
  const fullName = sanitizeDisplayText(person?.name || 'Unknown', 80);
  const shortName = formatLastName(fullName);
  const safePhoto = sanitizeImageUrl(person?.photoUrl || '');
  const initials = escapeHtml(getInitials(fullName));
  const statusCls = status === 'match' ? 'is-match' : status === 'close' ? 'is-close' : 'is-miss';

  return `
    <div class="portrait-item ${statusCls} ${extraClass}" title="${escapeHtml(fullName)}">
      <div class="portrait-ring">
        ${
          safePhoto
            ? `<img src="${escapeHtml(safePhoto)}" alt="${escapeHtml(fullName)}" class="portrait-img" loading="lazy" />`
            : `<span class="portrait-fallback" aria-hidden="true">${initials}</span>`
        }
      </div>
      <span class="portrait-name">${escapeHtml(shortName)}</span>
    </div>
  `;
}

function renderAttrTileHtml(tile, g, ev, safeStudioLogo, statusClass, isHero = false) {
  const res = evalDynamicTile(tile, g, dedState.target, ev);
  const spanClass = isHero
    ? tile.field === 'studio' || tile.size === 'wide' || tile.size === 'tall'
      ? 'hero-span-2'
      : 'hero-span-1'
    : `tile-span-${tile.size || 'normal'}`;
  const prefix = tile.prefix ? `${escapeHtml(tile.prefix)} ` : '';
  const arrow = res.arrow ? ` <span class="tile-arrow">${res.arrow}</span>` : '';

  if (tile.field === 'studio') {
    const logoHtml = safeStudioLogo
      ? `<span class="studio-logo-pill"><img src="${escapeHtml(safeStudioLogo)}" alt="" class="studio-logo-img" loading="lazy" /></span>`
      : '';
    return `
      <div class="attr-tile attr-tile-studio ${spanClass} ${statusClass(res.status)}" title="${escapeHtml(res.val)}">
        <span class="attr-label">${escapeHtml(tile.label)}</span>
        <div class="studio-tile-content">
          ${logoHtml}
          <span class="studio-name-val">${escapeHtml(res.val)}</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="attr-tile ${spanClass} ${statusClass(res.status)}">
      <span class="attr-label">${escapeHtml(tile.label)}</span>
      <span class="attr-val${res.mono ? ' mono' : ''}">${prefix}${escapeHtml(res.val)}${arrow}</span>
    </div>
  `;
}

function buildGuessCardHtml(entry, idx, isLatest, activeTiles) {
  const g = entry.profile;
  const ev = entry.evaluation;
  const safePoster = sanitizeImageUrl(g.posterUrl);
  const safeStudioLogo = sanitizeImageUrl(g.studioLogoUrl || '');
  const statusClass = (s) => (s === 'match' ? 'is-match' : s === 'close' ? 'is-close' : '');

  // First 5 tiles fill the 3x2 grid flush beside the 2:3 poster; any additional custom tiles sit cleanly below
  const heroTiles = activeTiles.slice(0, 5);
  const extraTiles = activeTiles.slice(5);

  const heroTilesHtml = heroTiles
    .map((tile) => renderAttrTileHtml(tile, g, ev, safeStudioLogo, statusClass, true))
    .join('');

  const extraTilesHtml = extraTiles.length
    ? `<div class="tiles-grid extra-tiles-grid">${extraTiles
        .map((tile) => renderAttrTileHtml(tile, g, ev, safeStudioLogo, statusClass, false))
        .join('')}</div>`
    : '';

  const genresHtml = (ev.genreMatches || [])
    .map((gm) => `<span class="genre-chip${gm.matched ? ' is-match' : ''}">${escapeHtml(gm.name)}</span>`)
    .join('');

  const suppList = (g.supportingCast || []).slice(0, 4);
  const targetLeadNorm = normalizeTitleKey(dedState.target?.leadActor?.name || '');
  const suppPortraitsHtml = suppList.length
    ? suppList
        .map((p) => {
          const pNorm = normalizeTitleKey(p.name);
          const isMatched = ev.matchedSuppNames?.has(pNorm);
          const status = isMatched ? (pNorm === targetLeadNorm ? 'close' : 'match') : 'miss';
          return renderPortraitCell(p, status);
        })
        .join('')
    : `<span class="portrait-empty">—</span>`;

  return `
    <article id="ded-guess-card-${idx}" class="guess-card${isLatest ? ' is-latest' : ''}">
      <div class="guess-card-top">
        <div class="guess-card-title-row">
          <h3 class="guess-card-title">${escapeHtml(g.title)}</h3>
          <span class="guess-num-badge">#${idx + 1}</span>
        </div>
        <div class="genre-row">${genresHtml}</div>
      </div>

      <div class="card-hero-row">
        <div class="card-poster-col">
          ${
            safePoster
              ? `<img src="${escapeHtml(safePoster)}" alt="${escapeHtml(g.title)}" class="card-poster-img" loading="lazy" />`
              : `<div class="card-poster-fallback">${escapeHtml(getInitials(g.title))}</div>`
          }
        </div>
        <div class="hero-tiles-grid">${heroTilesHtml}</div>
      </div>

      ${extraTilesHtml}

      <div class="credits-strip">
        <div class="credits-group credits-group-primary">
          <div class="credits-col">
            <span class="credits-col-label">Director</span>
            ${renderPortraitCell(g.director, ev.directorStatus)}
          </div>
          <div class="credits-col">
            <span class="credits-col-label">Lead Actor</span>
            ${renderPortraitCell(g.leadActor, ev.leadStatus)}
          </div>
        </div>
        <div class="credits-divider" aria-hidden="true"></div>
        <div class="credits-group credits-group-supporting">
          <span class="credits-col-label">Supporting Cast</span>
          <div class="supporting-portraits">${suppPortraitsHtml}</div>
        </div>
      </div>
    </article>
  `;
}

export async function openHintsModal() {
  const t = dedState.target;
  if (!t) return;
  const list = document.getElementById('hints-modal-list');
  const countEl = document.getElementById('hints-modal-count');
  if (!list) return;

  // Fetch person other works lazily if needed
  const opts = { tmdbApiKey: appStateRef.prefs.tmdbApiKey };
  if (t.leadActor?.id && !t.leadOtherWorks.length) {
    t.leadOtherWorks = await fetchPersonTopOtherWorks(t.leadActor.id, t.tmdbId, 'cast', opts);
  }
  if (t.director?.id && !t.directorOtherWorks.length) {
    t.directorOtherWorks = await fetchPersonTopOtherWorks(t.director.id, t.tmdbId, 'director', opts);
  }

  const catalog = [
    { id: 'tagline', label: 'Tagline / Quote', value: t.taglineQuote },
    {
      id: 'leadWorks',
      label: "Lead Actor's Other Works",
      value: t.leadOtherWorks.length
        ? t.leadOtherWorks.map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}`).join(', ')
        : `Notable ${t.industry} lead performer`,
    },
    {
      id: 'dirWorks',
      label: "Director's Other Works",
      value: t.directorOtherWorks.length
        ? t.directorOtherWorks.map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}`).join(', ')
        : `Directed by a ${t.industry} filmmaker`,
    },
    { id: 'essence', label: 'Essence Keywords', value: (t.fiveWords || []).join(' · ') },
    {
      id: 'prod',
      label: 'Production & Distributor',
      value: `${t.productionCompanies.join(', ')} (Dist: ${t.distributor})`,
    },
  ];

  const renderList = () => {
    if (countEl) countEl.textContent = `${dedState.unlockedHints.size}/${MAX_HINTS}`;
    list.innerHTML = catalog
      .map((item) => {
        const revealed = dedState.unlockedHints.has(item.id);
        const canUnlock = !revealed && dedState.unlockedHints.size < MAX_HINTS;
        return `
          <div class="hint-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <span class="attr-label" style="opacity:1;color:var(--text-secondary)">${escapeHtml(item.label)}</span>
              ${
                revealed
                  ? `<span class="mono" style="font-size:11px;color:var(--match-text)">Revealed</span>`
                  : `<button type="button" class="btn btn-sm" data-unlock-hint="${item.id}" ${canUnlock ? '' : 'disabled'}>Reveal</button>`
              }
            </div>
            ${revealed ? `<p style="margin:2px 0 0;font-size:13.5px;color:var(--text)">${escapeHtml(item.value)}</p>` : ''}
          </div>
        `;
      })
      .join('');
    list.querySelectorAll('[data-unlock-hint]').forEach((b) => {
      b.addEventListener('click', () => {
        if (dedState.unlockedHints.size >= MAX_HINTS) return;
        dedState.unlockedHints.add(b.getAttribute('data-unlock-hint'));
        playSound('hint');
        renderList();
        renderDeductionView();
      });
    });
  };

  renderList();
  openDialog('modal-hints');
}

export function openRewatchModal() {
  const grid = document.getElementById('rewatch-grid');
  if (!grid) return;
  const todayNum = getDailyNumber();
  const minDay = Math.max(1, todayNum - 49);
  const items = [];
  for (let d = todayNum; d >= minDay; d--) {
    const done = appStateRef.deductionCompletedDays[String(d)];
    const isCurrent = (dedState.mode === 'daily' || dedState.mode === 'rewatch') && dedState.dayNumber === d;
    const cls = isCurrent ? 'is-current' : done?.won ? 'is-solved' : '';
    const sub = done ? (done.won ? `${done.guesses}/10` : 'Missed') : d === todayNum ? 'Today' : `Day ${d}`;
    items.push(`
      <button type="button" class="rewatch-day-btn ${cls}" data-rewatch-day="${d}">
        <span class="mono" style="font-size:13px;font-weight:600;color:var(--text)">#${d}</span>
        <span style="font-size:11px;color:var(--text-secondary)">${escapeHtml(sub)}</span>
      </button>
    `);
  }
  grid.innerHTML = items.join('');
  openDialog('modal-rewatch');
}

function initTileStudioHandlers() {
  document.getElementById('tile-reset-btn')?.addEventListener('click', () => {
    appStateRef.tiles = tilesConfigRef.defaultTiles.map((t) => ({ ...t }));
    saveAppState(appStateRef);
    renderTileStudio();
    renderDeductionView();
    showToast('Tiles reset to defaults');
  });

  document.getElementById('tile-gallery-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-gallery-cat]');
    if (!btn) return;
    dedState.activeGalleryCat = btn.getAttribute('data-gallery-cat') || 'All';
    renderTileStudio();
  });

  document.getElementById('tile-custom-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const field = document.getElementById('tile-custom-field')?.value;
    const label = sanitizeDisplayText(document.getElementById('tile-custom-label')?.value, 22);
    const size = document.getElementById('tile-custom-size')?.value || 'normal';
    if (!field || !label) return;
    appStateRef.tiles.push({
      id: generateId('tile'),
      field,
      label: label.toUpperCase(),
      size,
      prefix: '',
      enabled: true,
      builtIn: false,
    });
    saveAppState(appStateRef);
    const labelIn = document.getElementById('tile-custom-label');
    if (labelIn) labelIn.value = '';
    renderTileStudio();
    renderDeductionView();
    showToast(`Added ${label}`);
  });
}

export function openTileStudioModal() {
  renderTileStudio();
  openDialog('modal-tiles');
}

function renderTileStudio() {
  const editor = document.getElementById('tile-editor-list');
  if (editor) {
    editor.innerHTML = appStateRef.tiles
      .map(
        (t, i) => `
      <div class="tile-editor-row">
        <label style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;cursor:pointer">
          <input type="checkbox" data-tile-toggle="${i}" ${t.enabled ? 'checked' : ''} />
          <span style="font-size:13px;font-weight:600;truncate">${escapeHtml(t.label)}</span>
          <span class="mono" style="font-size:11px;color:var(--text-muted)">${escapeHtml(t.size)}</span>
        </label>
        <div style="display:flex;gap:4px">
          <button type="button" class="btn btn-sm" style="min-height:32px;padding:0 8px" data-tile-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn btn-sm" style="min-height:32px;padding:0 8px" data-tile-down="${i}" ${i === appStateRef.tiles.length - 1 ? 'disabled' : ''}>↓</button>
          ${t.builtIn ? '' : `<button type="button" class="btn btn-sm btn-danger" style="min-height:32px;padding:0 8px" data-tile-del="${i}">×</button>`}
        </div>
      </div>
    `
      )
      .join('');

    editor.querySelectorAll('[data-tile-toggle]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const idx = parseInt(cb.getAttribute('data-tile-toggle'), 10);
        if (appStateRef.tiles[idx]) {
          appStateRef.tiles[idx].enabled = cb.checked;
          saveAppState(appStateRef);
          renderDeductionView();
        }
      });
    });
    editor.querySelectorAll('[data-tile-up]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = parseInt(b.getAttribute('data-tile-up'), 10);
        if (idx > 0) {
          [appStateRef.tiles[idx - 1], appStateRef.tiles[idx]] = [appStateRef.tiles[idx], appStateRef.tiles[idx - 1]];
          saveAppState(appStateRef);
          renderTileStudio();
          renderDeductionView();
        }
      });
    });
    editor.querySelectorAll('[data-tile-down]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = parseInt(b.getAttribute('data-tile-down'), 10);
        if (idx < appStateRef.tiles.length - 1) {
          [appStateRef.tiles[idx + 1], appStateRef.tiles[idx]] = [appStateRef.tiles[idx], appStateRef.tiles[idx + 1]];
          saveAppState(appStateRef);
          renderTileStudio();
          renderDeductionView();
        }
      });
    });
    editor.querySelectorAll('[data-tile-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = parseInt(b.getAttribute('data-tile-del'), 10);
        appStateRef.tiles.splice(idx, 1);
        saveAppState(appStateRef);
        renderTileStudio();
        renderDeductionView();
      });
    });
  }

  document.querySelectorAll('[data-gallery-cat]').forEach((b) => {
    b.classList.toggle('is-active', b.getAttribute('data-gallery-cat') === dedState.activeGalleryCat);
  });

  const gallery = document.getElementById('tile-gallery-grid');
  if (gallery) {
    const existingFields = new Set(appStateRef.tiles.map((t) => t.field));
    const filtered = tilesConfigRef.galleryPresets.filter(
      (p) => dedState.activeGalleryCat === 'All' || p.cat === dedState.activeGalleryCat
    );
    gallery.innerHTML = filtered
      .map((p) => {
        const added = existingFields.has(p.field);
        return `
          <button type="button" class="tile-preset-btn" data-add-preset="${escapeHtml(p.field)}" ${added ? 'disabled' : ''}>
            <span style="font-size:12px;font-weight:600;color:var(--text)">${escapeHtml(p.label)}</span>
            <span style="font-size:11px;color:var(--text-muted)">${added ? 'Added' : escapeHtml(p.desc)}</span>
          </button>
        `;
      })
      .join('');
    gallery.querySelectorAll('[data-add-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const field = b.getAttribute('data-add-preset');
        const preset = tilesConfigRef.galleryPresets.find((p) => p.field === field);
        if (!preset) return;
        appStateRef.tiles.push({
          id: generateId('tile'),
          field: preset.field,
          label: preset.label,
          size: preset.size,
          prefix: '',
          enabled: true,
          builtIn: false,
        });
        saveAppState(appStateRef);
        renderTileStudio();
        renderDeductionView();
        showToast(`Added ${preset.label}`);
      });
    });
  }
}

export function syncContextAndSidebar() {
  if (!hooksRef) return;
  const isDaily = dedState.mode === 'daily';
  hooksRef.updateSidebarDailyMeta({
    label: `Daily Mystery #${getDailyNumber()}`,
    active: isDaily,
  });

  if (dedState.mode === 'challenge') {
    hooksRef.renderContextStrip({
      text: dedState.challengeNote ? `Friend Challenge · ${dedState.challengeNote}` : 'Friend Challenge Active',
      actionLabel: 'Exit',
      onAction: () => startDeductionRound({ mode: 'daily' }),
    });
    return;
  }

  if (dedState.mode === 'rewatch') {
    hooksRef.renderContextStrip({
      text: `Rewatch Archive · Day #${dedState.dayNumber}`,
      actionLabel: 'Back to Today',
      onAction: () => startDeductionRound({ mode: 'daily' }),
    });
    return;
  }

  const f = appStateRef.prefs.formatFilter;
  const ind = appStateRef.prefs.industryFilter;
  if (f !== 'All' || ind !== 'All') {
    const parts = [f !== 'All' ? f : null, ind !== 'All' ? ind : null].filter(Boolean).join(' · ');
    hooksRef.renderContextStrip({
      text: `Filtered: ${parts}`,
      actionLabel: 'Change',
      onAction: () => hooksRef.openDrawer(),
    });
    return;
  }

  hooksRef.renderContextStrip(null);
}

export function onDeductionActivated() {
  if (!dedState.initialized) {
    startDeductionRound({ mode: 'daily' });
  } else {
    renderDeductionView();
    syncContextAndSidebar();
  }
}

export function toggleDeductionDaily() {
  if (dedState.mode === 'daily') {
    startDeductionRound({ mode: 'practice' });
  } else {
    startDeductionRound({ mode: 'daily' });
  }
}

export function onDeductionFilterChanged() {
  startDeductionRound({ mode: dedState.mode === 'challenge' ? 'practice' : dedState.mode });
}

export function getDeductionState() {
  return dedState;
}
