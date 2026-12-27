/* ==========================================================================
   Unified TMDB Client, Sanitizers, Metadata Parsers & Gemini 2.5 Helper
   ========================================================================== */

import { sanitizeDisplayText } from './state.js';

export const TMDB_PROXY_BASE = '/api/tmdb';
export const TMDB_DIRECT_BASE = 'https://api.themoviedb.org/3';
export const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const GEMINI_MODEL = 'gemini-2.5-flash';

const deductionDetailCache = new Map();
const movieDetailCache = new Map();
const personWorksCache = new Map();

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeTitleKey(s) {
  return String(s || '').normalize('NFKC').toLowerCase().trim();
}

export function isValidTmdbPath(p) {
  return typeof p === 'string' && /^\/[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp|svg)$/i.test(p);
}

export function tmdbImageUrl(size, path, fallback = '') {
  if (!isValidTmdbPath(path)) return fallback;
  const isSvg = /\.svg$/i.test(path);
  const safeSize = isSvg ? 'original' : /^(?:w\d+|original)$/.test(size) ? size : 'w500';
  return `${TMDB_IMAGE_BASE}/${safeSize}${path}`;
}

export function sanitizeImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return '';
    if (u.hostname !== 'image.tmdb.org') return '';
    if (u.username || u.password || u.port) return '';
    if (!u.pathname.startsWith('/t/p/')) return '';
    return u.href;
  } catch (_e) {
    return '';
  }
}

export function sanitizeHexColor(hex) {
  return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : '#26262B';
}

export function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatShortPersonName(name) {
  const clean = sanitizeDisplayText(name, 80);
  if (!clean) return 'Unknown';
  const parts = clean.split(/\s+/);
  if (parts.length <= 2) return clean;
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

export function formatCurrencyMillions(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return { label: 'N/A', millions: null };
  const m = num / 1_000_000;
  if (m >= 1000) return { label: `$${(m / 1000).toFixed(2)}B`, millions: Number(m.toFixed(1)) };
  if (m >= 1) return { label: `$${Math.round(m)}M`, millions: Number(m.toFixed(1)) };
  return { label: `$${Math.round(num / 1000)}K`, millions: Number(m.toFixed(2)) };
}

export function classifyIndustry(origLang, originCountries = [], popularity = 0) {
  const lang = String(origLang || '').toLowerCase();
  const countries = Array.isArray(originCountries) ? originCountries.map((c) => String(c).toUpperCase()) : [];
  if (lang === 'kn') return popularity >= 35 ? 'Pan India' : 'Kannada';
  if (lang === 'ta') return popularity >= 38 ? 'Pan India' : 'Tamil';
  if (lang === 'te') return popularity >= 38 ? 'Pan India' : 'Telugu';
  if (lang === 'hi') return 'Bollywood';
  if (lang === 'ml') return 'Pan India';
  if (lang === 'en' && (countries.includes('US') || countries.includes('GB') || countries.includes('CA') || !countries.length)) {
    return 'Hollywood';
  }
  if (countries.includes('IN')) return 'Pan India';
  return 'Rest of the World';
}

export function matchesIndustryFilter(industry, origLang, originCountries = [], filter = 'All') {
  if (!filter || filter === 'All') return true;
  const lang = String(origLang || '').toLowerCase();
  if (filter === 'Kannada') return lang === 'kn';
  if (filter === 'Tamil') return lang === 'ta';
  if (filter === 'Telugu') return lang === 'te';
  if (filter === 'Bollywood') return lang === 'hi';
  if (filter === 'Pan India') return ['kn', 'ta', 'te', 'ml', 'hi'].includes(lang);
  if (filter === 'Hollywood') return industry === 'Hollywood';
  return industry === filter;
}

export function buildTmdbUrl(endpoint, queryParams = {}, customTmdbKey = '') {
  const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '').trim();
  if (!cleanEndpoint || cleanEndpoint.includes('..') || !/^[A-Za-z0-9/_-]+$/.test(cleanEndpoint)) {
    throw new Error('Invalid TMDB endpoint');
  }
  const params = new URLSearchParams();
  Object.entries(queryParams || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v) !== '') {
      params.set(k, String(v));
    }
  });
  const key = sanitizeDisplayText(customTmdbKey, 128).replace(/\s+/g, '');
  if (key) {
    params.set('api_key', key);
    return `${TMDB_DIRECT_BASE}/${cleanEndpoint}?${params.toString()}`;
  }
  const qs = params.toString();
  return `${TMDB_PROXY_BASE}/${cleanEndpoint}${qs ? `?${qs}` : ''}`;
}

export async function tmdbFetch(endpoint, queryParams = {}, { tmdbApiKey = '', signal, timeoutMs = 12000 } = {}) {
  const url = buildTmdbUrl(endpoint, queryParams, tmdbApiKey);
  const clampedTimeout = Number.isFinite(Number(timeoutMs)) ? Math.max(1000, Math.min(30000, Number(timeoutMs))) : 12000;
  let controller = null;
  let timer = null;
  let fetchSignal = signal;
  if (!fetchSignal) {
    controller = new AbortController();
    fetchSignal = controller.signal;
    timer = setTimeout(() => controller.abort(), clampedTimeout);
  }
  try {
    const res = await fetch(url, { signal: fetchSignal });
    if (!res.ok) {
      const err = new Error(`TMDB ${res.status}`);
      err.status = res.status;
      err.needsKey = (res.status === 404 || res.status === 503 || res.status === 401) && !tmdbApiKey;
      throw err;
    }
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function extractCertification(detail, isTv) {
  try {
    if (isTv) {
      const list = detail.content_ratings?.results || [];
      const us = list.find((r) => r.iso_3166_1 === 'US') || list.find((r) => r.rating);
      return sanitizeDisplayText(us?.rating || 'TV-14', 12) || 'TV-14';
    }
    const list = detail.release_dates?.results || [];
    const us = list.find((r) => r.iso_3166_1 === 'US') || list.find((r) => r.iso_3166_1 === 'IN') || list[0];
    const cert = us?.release_dates?.find((d) => d.certification)?.certification;
    return sanitizeDisplayText(cert || 'PG-13', 12) || 'PG-13';
  } catch (_e) {
    return isTv ? 'TV-14' : 'PG-13';
  }
}

export function parseDeductionProfile(detail, endpoint) {
  const isTv = endpoint === 'tv';
  const title = sanitizeDisplayText(detail.title || detail.name || 'Unknown Title', 140);
  const dateStr = detail.release_date || detail.first_air_date || '';
  const year = parseInt(dateStr.slice(0, 4), 10) || 2020;
  const genres = (detail.genres || []).map((g) => sanitizeDisplayText(g.name, 30)).filter(Boolean).slice(0, 3);
  const origLang = (detail.original_language || '').toLowerCase();
  const originCountries = detail.origin_country || (detail.production_countries || []).map((c) => c.iso_3166_1);

  const isAnime =
    origLang === 'ja' &&
    (detail.genres || []).some((g) => g.id === 16 || String(g.name || '').toLowerCase() === 'animation');
  const resolvedMediaType = isAnime ? 'Anime' : isTv ? 'TV Series' : 'Movie';
  const industry = classifyIndustry(origLang, originCountries, detail.popularity || 0);

  const bo = isTv ? { label: 'N/A', millions: null } : formatCurrencyMillions(detail.revenue || 0);
  const budgetInfo = isTv ? { label: 'N/A', millions: null } : formatCurrencyMillions(detail.budget || 0);
  const runtimeVal = isTv
    ? Number(detail.number_of_episodes || detail.episode_run_time?.[0] || 0) || null
    : Number(detail.runtime || 0) || null;
  const runtimeLabel = runtimeVal ? (isTv ? `${runtimeVal} eps` : `${runtimeVal} min`) : 'N/A';

  const langMap = {
    en: 'English', hi: 'Hindi', kn: 'Kannada', ta: 'Tamil', te: 'Telugu',
    ml: 'Malayalam', ja: 'Japanese', ko: 'Korean', fr: 'French', es: 'Spanish',
    de: 'German', it: 'Italian', zh: 'Chinese', pt: 'Portuguese', sv: 'Swedish',
  };
  const languageLabel = langMap[origLang] || (origLang ? origLang.toUpperCase() : 'Unknown');
  const countryLabel =
    (Array.isArray(originCountries) && originCountries[0]) ||
    detail.production_countries?.[0]?.name ||
    'Global';

  const decadeNum = Math.floor(year / 10) * 10;
  const releaseMonthNum = parseInt(dateStr.slice(5, 7), 10) || null;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const seasonForMonth = (m) => {
    if (!m) return '';
    if (m === 12 || m <= 2) return 'Winter';
    if (m <= 5) return 'Spring';
    if (m <= 8) return 'Summer';
    return 'Fall';
  };
  const releaseSeasonName = seasonForMonth(releaseMonthNum);
  const releaseMonthLabel = releaseMonthNum ? `${monthNames[releaseMonthNum - 1]} (${releaseSeasonName})` : 'N/A';

  const profitRoi =
    !isTv && bo.millions && budgetInfo.millions && budgetInfo.millions > 0
      ? Number((bo.millions / budgetInfo.millions).toFixed(1))
      : null;
  const seasonsCount = isTv ? Number(detail.number_of_seasons || 1) : null;
  const franchiseName = !isTv
    ? detail.belongs_to_collection?.name
      ? detail.belongs_to_collection.name.replace(/\s*Collection$/i, '')
      : 'Standalone'
    : `${seasonsCount} ${seasonsCount === 1 ? 'Season' : 'Seasons'}`;

  const companies = detail.production_companies || [];
  const networks = detail.networks || [];
  const primaryCompany = isTv
    ? networks.find((n) => n.logo_path) || networks[0] || companies.find((c) => c.logo_path) || companies[0] || {}
    : companies.find((c) => c.logo_path) || companies[0] || {};
  const studioName = sanitizeDisplayText(primaryCompany.name || 'Independent', 60);
  const studioLogoUrl = tmdbImageUrl('w185', primaryCompany.logo_path, '');
  const productionCompanies = companies.map((c) => sanitizeDisplayText(c.name, 60)).filter(Boolean).slice(0, 4);
  const coStudioName = productionCompanies[1] || productionCompanies[0] || studioName;
  const distCompany = isTv ? networks[0] || companies[1] || primaryCompany : companies[1] || primaryCompany;
  const distributorName = sanitizeDisplayText(distCompany?.name || studioName, 60);
  const streamingPlatform = sanitizeDisplayText(networks[0]?.name || (isTv ? 'Streaming' : 'Theatrical'), 40);

  const crew = detail.credits?.crew || [];
  const directorObj =
    crew.find((c) => c.job === 'Director') ||
    detail.created_by?.[0] ||
    crew.find((c) => c.department === 'Directing') ||
    crew[0];
  const producerObj =
    crew.find((c) => c.job === 'Producer') ||
    crew.find((c) => c.job === 'Executive Producer') ||
    crew.find((c) => c.department === 'Production' && c.id !== directorObj?.id);
  const composerObj =
    crew.find((c) => c.job === 'Original Music Composer') ||
    crew.find((c) => c.job === 'Music') ||
    crew.find((c) => c.department === 'Sound' && /music|compos/i.test(c.job || ''));
  const writerObj =
    crew.find((c) => c.job === 'Screenplay') ||
    crew.find((c) => c.job === 'Writer') ||
    crew.find((c) => c.job === 'Story') ||
    crew.find((c) => c.department === 'Writing');
  const dopObj =
    crew.find((c) => c.job === 'Director of Photography') ||
    crew.find((c) => c.department === 'Camera');

  const castList = detail.credits?.cast || [];
  const leadObj = castList[0] || null;
  const leadNorm = (leadObj?.name || '').toLowerCase().trim();
  const supportingObjs = castList
    .slice(1)
    .filter((p) => p && p.name && p.name.toLowerCase().trim() !== leadNorm)
    .slice(0, 4);

  const tmdbVote = Number(detail.vote_average) || 7.2;
  const estimatedLetterboxd = Number(Math.min(4.8, Math.max(2.0, tmdbVote / 2)).toFixed(1));
  const estimatedRT = Math.min(99, Math.max(15, Math.round(tmdbVote * 10.6)));
  const estimatedMeta = Math.min(98, Math.max(20, Math.round(tmdbVote * 9.7)));

  const spokenLangList = (detail.spoken_languages || [])
    .map((l) => l.english_name || l.name)
    .filter(Boolean)
    .slice(0, 2);

  const rawKeywords = (detail.keywords?.keywords || detail.keywords?.results || [])
    .map((k) => k.name)
    .filter((w) => w && w.split(/\s+/).length <= 2)
    .slice(0, 5);
  const fiveWords =
    rawKeywords.length >= 3
      ? rawKeywords.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      : [...genres, industry, resolvedMediaType].slice(0, 4);

  const taglineQuote = detail.tagline
    ? `"${sanitizeDisplayText(detail.tagline, 160)}"`
    : detail.overview
      ? `"${sanitizeDisplayText(detail.overview.split('.')[0], 160)}."`
      : `An acclaimed ${year} ${industry} ${resolvedMediaType}.`;

  return {
    id: `tmdb-${endpoint}-${detail.id}`,
    tmdbId: detail.id,
    tmdbEndpoint: endpoint,
    title,
    mediaType: resolvedMediaType,
    industry,
    year,
    decade: decadeNum,
    releaseMonth: releaseMonthNum,
    releaseMonthLabel,
    releaseSeasonName,
    genres: genres.length ? genres : ['Drama'],
    boxOffice: bo.label,
    boxOfficeMillions: bo.millions,
    budget: budgetInfo.label,
    budgetMillions: budgetInfo.millions,
    profitRoi,
    runtime: runtimeVal,
    runtimeLabel,
    seasonsCount,
    franchise: franchiseName,
    streamingPlatform,
    language: languageLabel,
    spokenLanguages: spokenLangList.length ? spokenLangList.join(', ') : languageLabel,
    country: countryLabel,
    status: sanitizeDisplayText(detail.status || 'Released', 40),
    popularity: Math.round(Number(detail.popularity || 0)),
    voteCount: Number(detail.vote_count || 0),
    studio: studioName,
    studioLogoUrl,
    coStudio: coStudioName,
    productionCompanies: productionCompanies.length ? productionCompanies : [studioName],
    distributor: distributorName,
    posterUrl: tmdbImageUrl('w500', detail.poster_path, ''),
    overview: sanitizeDisplayText(detail.overview || '', 260),
    rated: extractCertification(detail, isTv),
    imdbRating: Number(tmdbVote.toFixed(1)),
    tmdbScore: Number(tmdbVote.toFixed(1)),
    letterboxdRating: estimatedLetterboxd,
    rottenTomatoes: estimatedRT,
    metacritic: estimatedMeta,
    awards: tmdbVote >= 8.2 ? 'Acclaimed' : 'None',
    composer: sanitizeDisplayText(composerObj?.name || 'Unknown', 60),
    writer: sanitizeDisplayText(writerObj?.name || 'Unknown', 60),
    cinematographer: sanitizeDisplayText(dopObj?.name || 'Unknown', 60),
    castCount: castList.length,
    topTheme: fiveWords[0] || genres[0] || 'Drama',
    director: {
      id: directorObj?.id || null,
      name: sanitizeDisplayText(directorObj?.name || 'Unknown', 60),
      photoUrl: tmdbImageUrl('w185', directorObj?.profile_path, ''),
    },
    producer: {
      id: producerObj?.id || null,
      name: sanitizeDisplayText(producerObj?.name || 'Unknown', 60),
      photoUrl: tmdbImageUrl('w185', producerObj?.profile_path, ''),
    },
    leadActor: {
      id: leadObj?.id || null,
      name: sanitizeDisplayText(leadObj?.name || 'Ensemble', 60),
      photoUrl: tmdbImageUrl('w185', leadObj?.profile_path, ''),
    },
    supportingCast: supportingObjs.map((p) => ({
      id: p.id,
      name: sanitizeDisplayText(p.name, 60),
      photoUrl: tmdbImageUrl('w185', p.profile_path, ''),
    })),
    taglineQuote,
    leadOtherWorks: [],
    directorOtherWorks: [],
    fiveWords,
  };
}

export async function fetchDeductionProfile(tmdbId, mediaTypeHint = 'Movie', opts = {}) {
  const isTv = mediaTypeHint === 'TV Series' || mediaTypeHint === 'Anime' || mediaTypeHint === 'tv';
  const endpoint = isTv ? 'tv' : 'movie';
  const cacheKey = `${endpoint}-${tmdbId}`;
  if (deductionDetailCache.has(cacheKey)) {
    return deductionDetailCache.get(cacheKey);
  }
  const detail = await tmdbFetch(
    `${endpoint}/${encodeURIComponent(tmdbId)}`,
    { append_to_response: 'credits,release_dates,content_ratings,keywords' },
    opts
  );
  const built = parseDeductionProfile(detail, endpoint);
  deductionDetailCache.set(cacheKey, built);
  return built;
}

export async function fetchPersonTopOtherWorks(personId, excludeTmdbId, roleType = 'cast', opts = {}) {
  if (!personId) return [];
  const key = `${personId}-${roleType}`;
  if (personWorksCache.has(key)) {
    return personWorksCache.get(key).filter((w) => w.id !== excludeTmdbId).slice(0, 3);
  }
  try {
    const data = await tmdbFetch(`person/${encodeURIComponent(personId)}/combined_credits`, {}, opts);
    const raw =
      roleType === 'director'
        ? (data.crew || []).filter((c) => c.job === 'Director')
        : data.cast || [];
    const seen = new Set();
    const sorted = raw
      .filter((item) => item.id && (item.title || item.name) && (item.vote_count || 0) >= 80)
      .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))
      .filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      })
      .map((item) => ({
        id: item.id,
        title: sanitizeDisplayText(item.title || item.name, 80),
        year: (item.release_date || item.first_air_date || '').slice(0, 4),
      }));
    personWorksCache.set(key, sorted);
    return sorted.filter((w) => w.id !== excludeTmdbId).slice(0, 3);
  } catch (_e) {
    return [];
  }
}

export async function fetchEnrichedMovieDetails(movieId, opts = {}) {
  const key = String(movieId);
  if (movieDetailCache.has(key)) return movieDetailCache.get(key);
  const data = await tmdbFetch(
    `movie/${encodeURIComponent(movieId)}`,
    { append_to_response: 'credits,images', include_image_language: 'null,en' },
    opts
  );
  movieDetailCache.set(key, data);
  return data;
}

const similarMoviesCache = new Map();

export async function fetchSimilarMovies(movieId, opts = {}) {
  const key = String(movieId);
  if (similarMoviesCache.has(key)) return similarMoviesCache.get(key);
  try {
    const data = await tmdbFetch(`movie/${encodeURIComponent(movieId)}/similar`, { page: 1 }, opts);
    const list = (data.results || [])
      .filter((m) => m && m.id && m.title)
      .map((m) => ({
        id: m.id,
        title: sanitizeDisplayText(m.title, 140),
        year: (m.release_date || '').slice(0, 4) || 'N/A',
        genre_ids: Array.isArray(m.genre_ids) ? m.genre_ids : [],
        original_language: String(m.original_language || '').toLowerCase(),
        vote_count: Number(m.vote_count || 0),
        backdrop_path: m.backdrop_path || '',
        poster_path: m.poster_path || '',
        fromSimilar: true,
      }));
    similarMoviesCache.set(key, list);
    return list;
  } catch (_e) {
    return [];
  }
}

export async function searchTmdbMulti(query, formatFilter = 'All', industryFilter = 'All', opts = {}) {
  const q = sanitizeDisplayText(query, 80);
  if (!q) return [];
  const endpoint = formatFilter === 'Movie' ? 'search/movie' : formatFilter === 'TV Series' || formatFilter === 'Anime' ? 'search/tv' : 'search/multi';
  const data = await tmdbFetch(endpoint, { query: q, include_adult: 'false', page: 1 }, opts);
  const results = (data.results || [])
    .filter((item) => {
      const mType = endpoint === 'search/movie' ? 'movie' : endpoint === 'search/tv' ? 'tv' : item.media_type;
      return mType === 'movie' || mType === 'tv';
    })
    .map((item) => {
      const isTv = endpoint === 'search/tv' || item.media_type === 'tv';
      const origLang = (item.original_language || '').toLowerCase();
      const isAnime = origLang === 'ja' && Array.isArray(item.genre_ids) && item.genre_ids.includes(16);
      const mediaType = isAnime ? 'Anime' : isTv ? 'TV Series' : 'Movie';
      const industry = classifyIndustry(origLang, item.origin_country || [], item.popularity || 0);
      return {
        tmdbId: item.id,
        tmdbEndpoint: isTv ? 'tv' : 'movie',
        title: sanitizeDisplayText(item.title || item.name, 140),
        year: (item.release_date || item.first_air_date || '').slice(0, 4),
        mediaType,
        industry,
        origLang,
        originCountries: item.origin_country || [],
        posterUrl: tmdbImageUrl('w185', item.poster_path, ''),
        popularity: item.popularity || 0,
      };
    })
    .filter((item) => {
      if (formatFilter !== 'All' && item.mediaType !== formatFilter) return false;
      if (industryFilter !== 'All' && !matchesIndustryFilter(item.industry, item.origLang, item.originCountries, industryFilter)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 8);
  return results;
}

export async function searchTmdbMovies(query, opts = {}) {
  const q = sanitizeDisplayText(query, 80);
  if (!q) return [];
  const data = await tmdbFetch('search/movie', { query: q, include_adult: 'false', page: 1 }, opts);
  return (data.results || [])
    .filter((m) => m.id && m.title)
    .slice(0, 8)
    .map((m) => ({
      id: m.id,
      title: sanitizeDisplayText(m.title, 140),
      year: (m.release_date || '').slice(0, 4) || 'N/A',
      poster_path: m.poster_path || '',
      backdrop_path: m.backdrop_path || '',
    }));
}

/**
 * Unified Gemini 2.5 Flash helper. Always gated on an explicit user-saved Gemini key.
 */
export async function callGemini(prompt, { geminiApiKey = '', systemInstruction = '', useSearch = false, timeoutMs = 8000 } = {}) {
  const key = sanitizeDisplayText(geminiApiKey, 128).replace(/\s+/g, '');
  if (!key) return null;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (useSearch) {
    body.tools = [{ google_search: {} }];
  }

  const clampedTimeout = Number.isFinite(Number(timeoutMs)) ? Math.max(1000, Math.min(30000, Number(timeoutMs))) : 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), clampedTimeout);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const text = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('\n')
      .trim();
    return text || null;
  } catch (_e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function extractJsonFromText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  const cleaned = rawText.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.search(/[\[{]/);
  if (start === -1) return null;
  const opener = cleaned[start];
  const closer = opener === '[' ? ']' : '}';
  const end = cleaned.lastIndexOf(closer);
  if (end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (_e) {
    return null;
  }
}
