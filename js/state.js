/* ==========================================================================
   Unified State, Persistence, Legacy Storage Migration & Calendar Daily
   ========================================================================== */

export const STORAGE_KEY = 'cinepalette_v1_state';
export const DAILY_EPOCH_UTC = Date.UTC(2026, 7, 1); // 2026-08-01 -> Day #1

const VALID_THEMES = new Set(['dark', 'light', 'system']);
const VALID_FORMATS = new Set(['All', 'Movie', 'TV Series', 'Anime']);
const VALID_INDUSTRIES = new Set([
  'All',
  'Hollywood',
  'Bollywood',
  'Kannada',
  'Tamil',
  'Telugu',
  'Pan India',
  'Rest of the World',
]);
const VALID_STYLES = new Set(['barcode', 'wave', 'vinyl', 'filmstrip', 'equalizer', 'mosaic']);
const VALID_POOLS = new Set([
  'hollywood600',
  'worldindian',
  'classics8090',
  'modern0010',
  'cinema2020s',
  'scifithriller',
  'aitheme',
]);
const VALID_TILE_SIZES = new Set(['normal', 'half', 'wide', 'tall']);

function safeStorageGet(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch (_e) {
    return null;
  }
}

function safeStorageSet(storage, key, val) {
  try {
    if (storage) storage.setItem(key, val);
  } catch (_e) {}
}

export function sanitizeNonNegInt(val) {
  const n = Math.floor(Number(val));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function sanitizeDisplayText(str, maxLen = 160) {
  return String(str || '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function generateId(prefix = 'id') {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(8);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now()}-${hex}`;
}

/**
 * Deterministic calendar day number anchored to 2026-08-01 UTC (#1).
 */
export function getDailyNumber(date = new Date()) {
  const utcDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const diffDays = Math.floor((utcDay - DAILY_EPOCH_UTC) / 86400000);
  return Math.max(1, diffDays + 1);
}

export function getTodayDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createDefaultState(defaultTiles = []) {
  return {
    prefs: {
      theme: 'dark',
      formatFilter: 'All',
      industryFilter: 'All',
      guessMode: 'choice',
      poolKey: 'hollywood600',
      columnCount: 600,
      illustrationStyle: 'barcode',
      stillsDifficulty: 'hard',
      stillsRevealMode: 'progressive',
      timerEnabled: true,
      soundEnabled: true,
      enhanceWithAI: false,
      tmdbApiKey: '',
      geminiApiKey: '',
    },
    tiles: defaultTiles.map((t) => ({ ...t })),
    deductionCompletedDays: {}, // { [dayNumber]: { won: boolean, guesses: number, title: string } }
    stats: {
      deduction: {
        played: 0,
        won: 0,
        streak: 0,
        maxStreak: 0,
        distribution: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      palette: {
        played: 0,
        won: 0,
        streak: 0,
        maxStreak: 0,
        bestRoundScore: 0,
        bestDailyScore: 0,
      },
      stills: {
        played: 0,
        won: 0,
        streak: 0,
        maxStreak: 0,
        bestRoundScore: 0,
        bestDailyScore: 0,
      },
    },
  };
}

export function sanitizeTiles(rawTiles, defaultTiles = [], allowedFields = null) {
  if (!Array.isArray(rawTiles) || !rawTiles.length) {
    return defaultTiles.map((t) => ({ ...t }));
  }
  const fieldSet = allowedFields instanceof Set ? allowedFields : null;
  const cleaned = [];
  for (const raw of rawTiles.slice(0, 40)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const field = typeof raw.field === 'string' ? raw.field.trim() : '';
    if (!field || (fieldSet && !fieldSet.has(field))) continue;
    const label = sanitizeDisplayText(raw.label, 22);
    if (!label) continue;
    cleaned.push({
      id: sanitizeDisplayText(raw.id, 64) || generateId('tile'),
      field,
      label,
      size: VALID_TILE_SIZES.has(raw.size) ? raw.size : 'normal',
      prefix: sanitizeDisplayText(raw.prefix, 4),
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
      builtIn: Boolean(raw.builtIn),
    });
  }
  if (!cleaned.length) return defaultTiles.map((t) => ({ ...t }));

  // Auto-upgrade unmodified legacy 6-tile defaults to the 5-tile poster-aligned layout
  const legacyOrders = [
    ['year', 'boxOffice', 'studio', 'rated', 'imdbRating', 'letterboxdRating'],
    ['year', 'boxOffice', 'rated', 'imdbRating', 'letterboxdRating', 'studio'],
  ];
  const isLegacyDefault =
    defaultTiles.length === 5 &&
    cleaned.length === 6 &&
    legacyOrders.some((ord) => cleaned.every((t, idx) => t.builtIn && t.field === ord[idx] && t.enabled));
  if (isLegacyDefault) {
    return defaultTiles.map((t) => ({ ...t }));
  }

  return cleaned;
}

function sanitizeCompletedDays(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const day = parseInt(k, 10);
    if (!Number.isInteger(day) || day < 1 || day > 100000) continue;
    if (!v || typeof v !== 'object') continue;
    out[String(day)] = {
      won: Boolean(v.won),
      guesses: Math.min(10, sanitizeNonNegInt(v.guesses)),
      title: sanitizeDisplayText(v.title, 120),
    };
  }
  return out;
}

export function loadAppState({
  storage = globalThis.localStorage,
  defaultTiles = [],
  allowedTileFields = null,
} = {}) {
  const base = createDefaultState(defaultTiles);
  const rawNew = safeStorageGet(storage, STORAGE_KEY);

  if (rawNew) {
    try {
      const parsed = JSON.parse(rawNew);
      if (parsed && typeof parsed === 'object') {
        const p = parsed.prefs || {};
        base.prefs.theme = VALID_THEMES.has(p.theme) ? p.theme : 'dark';
        base.prefs.formatFilter = VALID_FORMATS.has(p.formatFilter) ? p.formatFilter : 'All';
        base.prefs.industryFilter = VALID_INDUSTRIES.has(p.industryFilter) ? p.industryFilter : 'All';
        base.prefs.guessMode = p.guessMode === 'search' ? 'search' : 'choice';
        base.prefs.poolKey = VALID_POOLS.has(p.poolKey) ? p.poolKey : 'hollywood600';
        const cols = parseInt(p.columnCount, 10);
        base.prefs.columnCount = Number.isFinite(cols) ? Math.max(12, Math.min(900, cols)) : 600;
        base.prefs.illustrationStyle = VALID_STYLES.has(p.illustrationStyle) ? p.illustrationStyle : 'barcode';
        base.prefs.stillsDifficulty = p.stillsDifficulty === 'medium' ? 'medium' : 'hard';
        base.prefs.stillsRevealMode = p.stillsRevealMode === 'all' ? 'all' : 'progressive';
        base.prefs.timerEnabled = typeof p.timerEnabled === 'boolean' ? p.timerEnabled : true;
        base.prefs.soundEnabled = typeof p.soundEnabled === 'boolean' ? p.soundEnabled : true;
        base.prefs.tmdbApiKey = sanitizeDisplayText(p.tmdbApiKey, 128);
        base.prefs.geminiApiKey = sanitizeDisplayText(p.geminiApiKey, 128);
        base.prefs.enhanceWithAI = Boolean(p.enhanceWithAI && base.prefs.geminiApiKey);

        base.tiles = sanitizeTiles(parsed.tiles, defaultTiles, allowedTileFields);
        base.deductionCompletedDays = sanitizeCompletedDays(parsed.deductionCompletedDays);

        const st = parsed.stats || {};
        if (st.deduction) {
          const d = st.deduction;
          base.stats.deduction = {
            played: sanitizeNonNegInt(d.played),
            won: sanitizeNonNegInt(d.won),
            streak: sanitizeNonNegInt(d.streak),
            maxStreak: sanitizeNonNegInt(d.maxStreak),
            distribution: Array.from({ length: 10 }, (_, idx) =>
              sanitizeNonNegInt(Array.isArray(d.distribution) ? d.distribution[idx] : 0)
            ),
          };
        }
        for (const g of ['palette', 'stills']) {
          if (st[g]) {
            base.stats[g] = {
              played: sanitizeNonNegInt(st[g].played),
              won: sanitizeNonNegInt(st[g].won),
              streak: sanitizeNonNegInt(st[g].streak),
              maxStreak: sanitizeNonNegInt(st[g].maxStreak),
              bestRoundScore: sanitizeNonNegInt(st[g].bestRoundScore),
              bestDailyScore: sanitizeNonNegInt(st[g].bestDailyScore),
            };
          }
        }
        return base;
      }
    } catch (_e) {
      // Fall through to legacy migration / safe defaults
    }
  }

  // Migrate from legacy cinespotle_v4_state and cp_* keys
  const rawLegacy = safeStorageGet(storage, 'cinespotle_v4_state');
  if (rawLegacy) {
    try {
      const lp = JSON.parse(rawLegacy);
      if (lp && typeof lp === 'object') {
        if (lp.prefs?.themeId === 'matinee-ivory') base.prefs.theme = 'light';
        if (typeof lp.prefs?.tmdbApiKey === 'string') {
          base.prefs.tmdbApiKey = sanitizeDisplayText(lp.prefs.tmdbApiKey, 128);
        }
        if (Array.isArray(lp.tiles)) {
          base.tiles = sanitizeTiles(lp.tiles, defaultTiles, allowedTileFields);
        }
        if (lp.stats && typeof lp.stats === 'object') {
          base.stats.deduction.played = sanitizeNonNegInt(lp.stats.played);
          base.stats.deduction.won = sanitizeNonNegInt(lp.stats.won);
          base.stats.deduction.streak = sanitizeNonNegInt(lp.stats.streak);
          base.stats.deduction.maxStreak = sanitizeNonNegInt(lp.stats.maxStreak);
          if (Array.isArray(lp.stats.dist)) {
            base.stats.deduction.distribution = Array.from({ length: 10 }, (_, i) =>
              sanitizeNonNegInt(lp.stats.dist[i])
            );
          }
        }
      }
    } catch (_e) {}
  }

  const cpTmdb = safeStorageGet(storage, 'cp_ov_t');
  if (!base.prefs.tmdbApiKey && cpTmdb) {
    base.prefs.tmdbApiKey = sanitizeDisplayText(cpTmdb, 128);
  }
  const cpGemini = safeStorageGet(storage, 'cp_ov_g');
  if (cpGemini) {
    base.prefs.geminiApiKey = sanitizeDisplayText(cpGemini, 128);
    base.prefs.enhanceWithAI = true;
  }
  const cpMode = safeStorageGet(storage, 'cp_guess_mode');
  if (cpMode === 'search' || cpMode === 'choice') base.prefs.guessMode = cpMode;

  const cpPool = safeStorageGet(storage, 'cp_pool_key');
  if (cpPool && VALID_POOLS.has(cpPool)) base.prefs.poolKey = cpPool;

  const cpCols = parseInt(safeStorageGet(storage, 'cp_cols') || '', 10);
  if (Number.isFinite(cpCols) && cpCols >= 12 && cpCols <= 900) base.prefs.columnCount = cpCols;

  const cpIll = safeStorageGet(storage, 'cp_ill');
  if (cpIll && VALID_STYLES.has(cpIll)) base.prefs.illustrationStyle = cpIll;

  const cpDiff = safeStorageGet(storage, 'cp_stills_diff');
  if (cpDiff === 'medium' || cpDiff === 'hard') base.prefs.stillsDifficulty = cpDiff;

  const cpRev = safeStorageGet(storage, 'cp_stills_reveal');
  if (cpRev === 'all' || cpRev === 'progressive') base.prefs.stillsRevealMode = cpRev;

  const cpRelaxed = safeStorageGet(storage, 'cp_relaxed');
  if (cpRelaxed === '1') base.prefs.timerEnabled = false;

  const cpSound = safeStorageGet(storage, 'cp_sound');
  if (cpSound === '0') base.prefs.soundEnabled = false;

  return base;
}

export function saveAppState(appState, storage = globalThis.localStorage) {
  safeStorageSet(storage, STORAGE_KEY, JSON.stringify(appState));
}

export function applyThemePreference(themePref) {
  const safe = VALID_THEMES.has(themePref) ? themePref : 'dark';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', safe);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = safe === 'system' ? 'light dark' : safe;
  }
  return safe;
}

export function recordDeductionResult(appState, { won, guesses, isChallenge = false, dayNumber = null, title = '' }) {
  if (dayNumber != null && !isChallenge) {
    appState.deductionCompletedDays[String(dayNumber)] = {
      won: Boolean(won),
      guesses: Math.min(10, Math.max(1, sanitizeNonNegInt(guesses))),
      title: sanitizeDisplayText(title, 120),
    };
  }
  if (isChallenge) return;

  const s = appState.stats.deduction;
  s.played += 1;
  if (won) {
    s.won += 1;
    s.streak += 1;
    s.maxStreak = Math.max(s.maxStreak, s.streak);
    const idx = Math.min(9, Math.max(0, sanitizeNonNegInt(guesses) - 1));
    s.distribution[idx] = (s.distribution[idx] || 0) + 1;
  } else {
    s.streak = 0;
  }
}

export function recordScreeningResult(appState, { game, won, roundScore = 0, dailyTotalScore = null, isChallenge = false }) {
  if (isChallenge) return;
  const key = game === 'stills' ? 'stills' : 'palette';
  const s = appState.stats[key];
  s.played += 1;
  if (won) {
    s.won += 1;
    s.streak += 1;
    s.maxStreak = Math.max(s.maxStreak, s.streak);
    s.bestRoundScore = Math.max(s.bestRoundScore, sanitizeNonNegInt(roundScore));
  } else {
    s.streak = 0;
  }
  if (dailyTotalScore != null) {
    s.bestDailyScore = Math.max(s.bestDailyScore, sanitizeNonNegInt(dailyTotalScore));
  }
}
