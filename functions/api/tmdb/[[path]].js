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

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status >= 200 && status < 300 ? 'public, max-age=300' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Vary': 'Sec-Fetch-Site, Origin',
      ...extraHeaders,
    },
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }

  if (request.url.length > 2048) {
    return jsonResponse({ error: 'Request URI too long' }, 414);
  }

  const incomingUrl = new URL(request.url);

  // Fetch Metadata isolation: block cross-site hotlinking of the owner's TMDB quota
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== incomingUrl.origin) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  const apiKey = (env && env.TMDB_API_KEY ? String(env.TMDB_API_KEY) : '').trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error: 'TMDB_API_KEY_NOT_CONFIGURED',
        message: 'Server TMDB_API_KEY environment variable is not configured.',
      },
      503,
      { 'Cache-Control': 'no-store' }
    );
  }

  const segments = Array.isArray(params && params.path)
    ? params.path
    : params && params.path
      ? [params.path]
      : [];
  const tmdbPath = segments
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join('/');

  if (!tmdbPath || !ALLOWED_PATH_PATTERNS.some((re) => re.test(tmdbPath))) {
    return jsonResponse({ error: 'Endpoint not allowed' }, 400);
  }

  const upstreamParams = new URLSearchParams();
  upstreamParams.set('api_key', apiKey);

  let paramCount = 0;
  for (const [key, rawVal] of incomingUrl.searchParams.entries()) {
    if (++paramCount > 30) {
      return jsonResponse({ error: 'Too many query parameters' }, 400);
    }
    if (!ALLOWED_QUERY_KEYS.has(key)) continue;
    const val = String(rawVal || '').slice(0, 160).trim();
    if (!val) continue;

    if (key === 'append_to_response') {
      const safeParts = val
        .split(',')
        .map((p) => p.trim())
        .filter((p) => ALLOWED_APPEND_VALUES.has(p));
      if (safeParts.length) {
        upstreamParams.set(key, safeParts.join(','));
      }
      continue;
    }

    if (key === 'page') {
      const pageNum = parseInt(val, 10);
      if (Number.isFinite(pageNum) && pageNum >= 1 && pageNum <= 500) {
        upstreamParams.set(key, String(pageNum));
      }
      continue;
    }

    if (key === 'include_adult') {
      upstreamParams.set(key, 'false');
      continue;
    }

    upstreamParams.set(key, val);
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

    const bodyText = await upstreamRes.text();
    return new Response(bodyText, {
      status: upstreamRes.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': upstreamRes.ok ? `public, max-age=${cacheTtl}` : 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Vary': 'Sec-Fetch-Site, Origin',
      },
    });
  } catch (_err) {
    return jsonResponse({ error: 'Upstream TMDB request failed' }, 502, { 'Cache-Control': 'no-store' });
  }
}
