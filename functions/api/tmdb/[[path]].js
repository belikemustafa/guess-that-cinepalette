// Hardened Cloudflare Pages Function — Unified Read-Only TMDB v3 Proxy
// Powers Guess That Cinepalette (Movies/TV/Anime Guesser + Color Palette + 3 Stills)
// Requires environment variable: TMDB_API_KEY in Cloudflare Pages settings.

const TMDB_API_ORIGIN = 'https://api.themoviedb.org/3';

const ALLOWED_PATH_PATTERNS = [
  /^search\/(?:multi|movie|tv)$/,
  /^discover\/(?:movie|tv)$/,
  /^(?:movie|tv)\/\d{1,10}$/,
  /^movie\/\d{1,10}\/similar$/,
  /^person\/\d{1,10}\/combined_credits$/,
];

const ALLOWED_QUERY_KEYS = new Set([
  'query',
  'include_adult',
  'page',
  'sort_by',
  'with_original_language',
  'with_genres',
  'vote_count.gte',
  'with_origin_country',
  'append_to_response',
  'language',
  'primary_release_date.gte',
  'primary_release_date.lte',
  'include_image_language',
]);

const ALLOWED_APPEND_VALUES = new Set([
  'credits',
  'release_dates',
  'content_ratings',
  'keywords',
  'images',
]);

const ALLOWED_SORT_BY = new Set([
  'popularity.desc',
  'popularity.asc',
  'vote_count.desc',
  'vote_count.asc',
  'vote_average.desc',
  'vote_average.asc',
  'primary_release_date.desc',
  'primary_release_date.asc',
]);

const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status >= 200 && status < 300 ? 'public, max-age=300' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Vary': 'Sec-Fetch-Site, Origin, Referer',
      ...extraHeaders,
    },
  });
}

function validateQueryParam(key, rawVal) {
  const val = String(rawVal || '').slice(0, 160).trim();
  if (!val) return null;

  switch (key) {
    case 'append_to_response': {
      const safeParts = val
        .split(',')
        .map((p) => p.trim())
        .filter((p) => ALLOWED_APPEND_VALUES.has(p));
      return safeParts.length ? safeParts.join(',') : null;
    }
    case 'page': {
      const pageNum = parseInt(val, 10);
      return Number.isFinite(pageNum) && String(pageNum) === val && pageNum >= 1 && pageNum <= 500
        ? String(pageNum)
        : null;
    }
    case 'include_adult':
      return 'false';
    case 'sort_by':
      return ALLOWED_SORT_BY.has(val) ? val : null;
    case 'with_original_language':
      return /^[a-z]{2}$/.test(val) ? val : null;
    case 'language':
      return /^[a-z]{2}(?:-[A-Z]{2})?$/.test(val) ? val : null;
    case 'with_origin_country':
      return /^[A-Z]{2}$/.test(val) ? val : null;
    case 'with_genres':
      return /^\d{1,5}(?:[,|]\d{1,5}){0,9}$/.test(val) ? val : null;
    case 'vote_count.gte': {
      const n = parseInt(val, 10);
      return Number.isFinite(n) && String(n) === val && n >= 0 && n <= 100000 ? String(n) : null;
    }
    case 'primary_release_date.gte':
    case 'primary_release_date.lte':
      return /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : null;
    case 'include_image_language':
      return /^(?:null|[a-z]{2})(?:,(?:null|[a-z]{2})){0,5}$/.test(val) ? val : null;
    case 'query': {
      const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 80).trim();
      return cleaned || null;
    }
    default:
      return null;
  }
}

function mapUpstreamErrorStatus(status) {
  if (status === 404) return { status: 404, error: 'Resource not found' };
  if (status === 429) return { status: 429, error: 'Rate limit exceeded' };
  if (status === 400 || status === 422) return { status: 400, error: 'Invalid request' };
  if (status === 401 || status === 403) return { status: 503, error: 'TMDB proxy is temporarily unavailable' };
  return { status: 502, error: 'Upstream TMDB request failed' };
}

export async function onRequest(context) {
  const { request, env, params } = context;

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }

  if (request.url.length > 2048) {
    return jsonResponse({ error: 'Request URI too long' }, 414);
  }

  let incomingUrl;
  try {
    incomingUrl = new URL(request.url);
  } catch (_e) {
    return jsonResponse({ error: 'Invalid request URL' }, 400);
  }

  // Fetch Metadata + Origin + Referer isolation: block cross-site hotlinking of the owner's TMDB quota
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== incomingUrl.origin) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      if (new URL(referer).origin !== incomingUrl.origin) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }
    } catch (_e) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }
  }

  const apiKey = (env && env.TMDB_API_KEY ? String(env.TMDB_API_KEY) : '').trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error: 'PROXY_UNAVAILABLE',
        message: 'TMDB proxy is temporarily unavailable.',
      },
      503,
      { 'Cache-Control': 'no-store' }
    );
  }

  const rawSegments = Array.isArray(params && params.path)
    ? params.path
    : params && params.path
      ? [params.path]
      : [];
  const safeSegments = [];
  for (const raw of rawSegments) {
    const seg = String(raw || '').trim();
    if (!seg) continue;
    if (seg.includes('..') || seg.includes('%') || seg.includes('\\') || seg.includes('/')) {
      return jsonResponse({ error: 'Endpoint not allowed' }, 400);
    }
    safeSegments.push(seg);
  }
  const tmdbPath = safeSegments.join('/');

  if (!tmdbPath || !ALLOWED_PATH_PATTERNS.some((re) => re.test(tmdbPath))) {
    return jsonResponse({ error: 'Endpoint not allowed' }, 400);
  }

  const upstreamParams = new URLSearchParams();
  upstreamParams.set('api_key', apiKey);

  // Enforce adult-content filtering unconditionally on search and discover endpoints
  if (tmdbPath.startsWith('search/') || tmdbPath.startsWith('discover/')) {
    upstreamParams.set('include_adult', 'false');
  }

  let paramCount = 0;
  for (const [key, rawVal] of incomingUrl.searchParams.entries()) {
    if (++paramCount > 30) {
      return jsonResponse({ error: 'Too many query parameters' }, 400);
    }
    if (!ALLOWED_QUERY_KEYS.has(key)) continue;
    const validated = validateQueryParam(key, rawVal);
    if (validated !== null) {
      upstreamParams.set(key, validated);
    }
  }

  const upstreamUrl = `${TMDB_API_ORIGIN}/${tmdbPath}?${upstreamParams.toString()}`;
  const cacheTtl = tmdbPath.startsWith('search/') ? 300 : 3600;

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': cacheTtl, '300-599': 0 } },
      signal: AbortSignal.timeout(8000),
    });

    if (!upstreamRes.ok) {
      const mapped = mapUpstreamErrorStatus(upstreamRes.status);
      return jsonResponse({ error: mapped.error }, mapped.status, { 'Cache-Control': 'no-store' });
    }

    const contentType = (upstreamRes.headers.get('Content-Type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return jsonResponse({ error: 'Upstream TMDB request failed' }, 502, { 'Cache-Control': 'no-store' });
    }

    const bodyText = await upstreamRes.text();
    if (bodyText.length > MAX_UPSTREAM_BYTES) {
      return jsonResponse({ error: 'Upstream response too large' }, 502, { 'Cache-Control': 'no-store' });
    }

    return new Response(bodyText, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${cacheTtl}`,
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Vary': 'Sec-Fetch-Site, Origin, Referer',
      },
    });
  } catch (_err) {
    return jsonResponse({ error: 'Upstream TMDB request failed' }, 502, { 'Cache-Control': 'no-store' });
  }
}
