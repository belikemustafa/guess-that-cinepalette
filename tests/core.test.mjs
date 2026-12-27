import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDailyNumber,
  loadAppState,
  saveAppState,
  recordDeductionResult,
  recordScreeningResult,
  STORAGE_KEY,
} from '../js/state.js';
import {
  escapeHtml,
  sanitizeImageUrl,
  sanitizeHexColor,
  isValidTmdbPath,
  classifyIndustry,
  buildTmdbUrl,
  callGemini,
  parseDeductionProfile,
} from '../js/api.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('getDailyNumber advances by 1 per UTC calendar day', () => {
  const d1 = getDailyNumber(new Date('2026-08-01T12:00:00Z'));
  const d2 = getDailyNumber(new Date('2026-08-02T00:05:00Z'));
  const d142 = getDailyNumber(new Date('2026-12-20T18:00:00Z'));
  assert.equal(d1, 1);
  assert.equal(d2, 2);
  assert.equal(d142, 142);
});

test('loadAppState migrates legacy cinespotle_v4_state and cp_* keys cleanly', () => {
  const storage = makeMemoryStorage({
    cinespotle_v4_state: JSON.stringify({
      prefs: { themeId: 'matinee-ivory', tmdbApiKey: 'legacy_tmdb' },
      stats: { played: 12, won: 9, streak: 3, maxStreak: 5, dist: [0, 1, 3, 2, 3, 0, 0, 0, 0, 0] },
    }),
    cp_ov_g: 'legacy_gem',
    cp_cols: '300',
    cp_ill: 'vinyl',
    cp_guess_mode: 'search',
    cp_relaxed: '1',
    cp_sound: '0',
  });

  const st = loadAppState({ storage, defaultTiles: [{ id: 't1', field: 'year', label: 'YEAR', size: 'normal', enabled: true, builtIn: true }] });
  assert.equal(st.prefs.theme, 'light');
  assert.equal(st.prefs.tmdbApiKey, 'legacy_tmdb');
  assert.equal(st.prefs.geminiApiKey, 'legacy_gem');
  assert.equal(st.prefs.enhanceWithAI, true);
  assert.equal(st.prefs.columnCount, 300);
  assert.equal(st.prefs.illustrationStyle, 'vinyl');
  assert.equal(st.prefs.guessMode, 'search');
  assert.equal(st.prefs.timerEnabled, false);
  assert.equal(st.prefs.soundEnabled, false);
  assert.equal(st.stats.deduction.played, 12);
  assert.equal(st.stats.deduction.won, 9);
  assert.equal(st.stats.deduction.distribution[2], 3);
});

test('loadAppState survives corrupt JSON and clamps invalid values', () => {
  const broken = makeMemoryStorage({ [STORAGE_KEY]: '{not valid json' });
  const st1 = loadAppState({ storage: broken });
  assert.equal(st1.prefs.theme, 'dark');
  assert.equal(st1.prefs.columnCount, 600);

  const clamped = makeMemoryStorage({
    [STORAGE_KEY]: JSON.stringify({
      prefs: { theme: 'neon-slop', columnCount: 99999, illustrationStyle: 'invalid', poolKey: 'evil' },
      tiles: [{ field: 'evilField', label: '<script>', size: 'giant' }],
    }),
  });
  const allowed = new Set(['year']);
  const defaults = [{ id: 'tile-year', field: 'year', label: 'YEAR', size: 'normal', prefix: '', enabled: true, builtIn: true }];
  const st2 = loadAppState({ storage: clamped, defaultTiles: defaults, allowedTileFields: allowed });
  assert.equal(st2.prefs.theme, 'dark');
  assert.equal(st2.prefs.columnCount, 900);
  assert.equal(st2.prefs.illustrationStyle, 'barcode');
  assert.equal(st2.prefs.poolKey, 'hollywood600');
  assert.equal(st2.tiles[0].field, 'year');
});

test('stats recording tracks Deduction, Palette, and 3 Stills and excludes friend challenges', () => {
  const storage = makeMemoryStorage();
  const st = loadAppState({ storage });

  recordDeductionResult(st, { won: true, guesses: 4, dayNumber: 143, title: 'Dune' });
  recordDeductionResult(st, { won: false, guesses: 10, isChallenge: true, title: 'Friend Film' });
  assert.equal(st.stats.deduction.played, 1);
  assert.equal(st.stats.deduction.won, 1);
  assert.equal(st.stats.deduction.streak, 1);
  assert.equal(st.stats.deduction.distribution[3], 1);
  assert.equal(st.deductionCompletedDays['143'].won, true);

  recordScreeningResult(st, { game: 'palette', won: true, roundScore: 1000, dailyTotalScore: 4200 });
  recordScreeningResult(st, { game: 'palette', won: false, isChallenge: true });
  recordScreeningResult(st, { game: 'stills', won: true, roundScore: 750 });
  assert.equal(st.stats.palette.played, 1);
  assert.equal(st.stats.palette.bestRoundScore, 1000);
  assert.equal(st.stats.palette.bestDailyScore, 4200);
  assert.equal(st.stats.stills.played, 1);
  assert.equal(st.stats.stills.bestRoundScore, 750);

  saveAppState(st, storage);
  const reloaded = loadAppState({ storage });
  assert.equal(reloaded.stats.palette.bestDailyScore, 4200);
  assert.equal(reloaded.deductionCompletedDays['143'].title, 'Dune');
});

test('API sanitizers and URL builder block XSS and untrusted domains', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(sanitizeImageUrl('https://evil.com/x.jpg'), '');
  assert.equal(sanitizeImageUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeImageUrl('https://evil.tmdb.org/t/p/w500/abc.jpg'), '');
  assert.equal(sanitizeImageUrl('https://image.tmdb.org/not-images/abc.jpg'), '');
  assert.equal(sanitizeImageUrl('https://user:pass@image.tmdb.org/t/p/w500/abc.jpg'), '');
  assert.equal(sanitizeImageUrl('https://image.tmdb.org/t/p/w500/abc.jpg'), 'https://image.tmdb.org/t/p/w500/abc.jpg');
  assert.equal(sanitizeHexColor('#abcdef'), '#ABCDEF');
  assert.equal(sanitizeHexColor('red; background:url(x)'), '#26262B');
  assert.equal(isValidTmdbPath('/abc_123.jpg'), true);
  assert.equal(isValidTmdbPath('/../evil.jpg'), false);
  assert.equal(classifyIndustry('kn', ['IN'], 40), 'Pan India');
  assert.equal(classifyIndustry('kn', ['IN'], 15), 'Kannada');
  assert.equal(buildTmdbUrl('search/movie', { query: 'Dune' }), '/api/tmdb/search/movie?query=Dune');
  assert.match(buildTmdbUrl('search/movie', { query: 'Dune' }, 'MYKEY'), /^https:\/\/api\.themoviedb\.org\/3\/search\/movie\?query=Dune&api_key=MYKEY$/);
  assert.throws(() => buildTmdbUrl('../account'), /Invalid TMDB endpoint/);
  assert.throws(() => buildTmdbUrl('https://evil.example/x'), /Invalid TMDB endpoint/);
});

test('loadAppState auto-upgrades legacy 6-tile default order to 5-tile poster-aligned layout', () => {
  const newDefaults = [
    { id: 'tile-year', field: 'year', label: 'YEAR', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-boxoffice', field: 'boxOffice', label: 'GROSS', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-imdb', field: 'imdbRating', label: 'SCORE', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-rated', field: 'rated', label: 'RATED', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-studio', field: 'studio', label: 'STUDIO', size: 'wide', prefix: '', enabled: true, builtIn: true },
  ];
  const oldSaved = [
    { id: 'tile-year', field: 'year', label: 'YEAR', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-boxoffice', field: 'boxOffice', label: 'BOX OFFICE', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-studio', field: 'studio', label: 'STUDIO', size: 'tall', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-rated', field: 'rated', label: 'RATED', size: 'normal', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-imdb', field: 'imdbRating', label: 'IMDB', size: 'half', prefix: '', enabled: true, builtIn: true },
    { id: 'tile-letterboxd', field: 'letterboxdRating', label: 'LETTERBOXD', size: 'half', prefix: '', enabled: true, builtIn: true },
  ];
  const storage = makeMemoryStorage({ [STORAGE_KEY]: JSON.stringify({ tiles: oldSaved }) });
  const st = loadAppState({ storage, defaultTiles: newDefaults });
  assert.deepEqual(
    st.tiles.map((t) => t.field),
    ['year', 'boxOffice', 'imdbRating', 'rated', 'studio']
  );
  assert.equal(st.tiles[4].size, 'wide');
});

test('parseDeductionProfile extracts studio logo URL and circular cast/crew photo URLs', () => {
  const profile = parseDeductionProfile(
    {
      id: 27205,
      title: 'Inception',
      release_date: '2010-07-15',
      original_language: 'en',
      vote_average: 8.4,
      production_companies: [{ name: 'Warner Bros. Pictures', logo_path: '/wb_logo.png' }],
      credits: {
        crew: [
          { id: 525, name: 'Christopher Nolan', job: 'Director', profile_path: '/nolan.jpg' },
          { id: 556, name: 'Emma Thomas', job: 'Producer', profile_path: '/thomas.jpg' },
        ],
        cast: [
          { id: 6193, name: 'Leonardo DiCaprio', profile_path: '/leo.jpg' },
          { id: 24045, name: 'Joseph Gordon-Levitt', profile_path: '/jgl.jpg' },
          { id: 2524, name: 'Tom Hardy', profile_path: '/hardy.jpg' },
        ],
      },
    },
    'movie'
  );
  assert.equal(profile.studioLogoUrl, 'https://image.tmdb.org/t/p/w185/wb_logo.png');
  assert.equal(profile.director.photoUrl, 'https://image.tmdb.org/t/p/w185/nolan.jpg');
  assert.equal(profile.producer.photoUrl, 'https://image.tmdb.org/t/p/w185/thomas.jpg');
  assert.equal(profile.leadActor.photoUrl, 'https://image.tmdb.org/t/p/w185/leo.jpg');
  assert.equal(profile.supportingCast[0].photoUrl, 'https://image.tmdb.org/t/p/w185/jgl.jpg');
  assert.equal(profile.supportingCast[1].photoUrl, 'https://image.tmdb.org/t/p/w185/hardy.jpg');
});

test('callGemini sends API key via x-goog-api-key header instead of URL query parameter', async () => {
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = null;
  try {
    globalThis.fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers || {};
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Moody neon rain.' }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const out = await callGemini('Give a clue', { geminiApiKey: 'AIzaTestSecret123', timeoutMs: 0 });
    assert.equal(out, 'Moody neon rain.');
    assert.doesNotMatch(capturedUrl, /key=/);
    assert.equal(capturedHeaders['x-goog-api-key'], 'AIzaTestSecret123');
  } finally {
    globalThis.fetch = origFetch;
  }
});

