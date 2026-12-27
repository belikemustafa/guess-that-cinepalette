import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/api/tmdb/[[path]].js';

function makeContext(url, { method = 'GET', headers = {}, env = { TMDB_API_KEY: 'test-tmdb-key' }, path = ['discover', 'movie'] } = {}) {
  return {
    request: new Request(url, { method, headers }),
    env,
    params: { path },
  };
}

test('TMDB proxy rejects non-GET, cross-site Sec-Fetch-Site, cross-origin Origin, and cross-origin Referer', async () => {
  const postRes = await onRequest(makeContext('https://app.example/api/tmdb/discover/movie', { method: 'POST' }));
  assert.equal(postRes.status, 405);

  const crossSiteRes = await onRequest(
    makeContext('https://app.example/api/tmdb/discover/movie', {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    })
  );
  assert.equal(crossSiteRes.status, 403);

  const crossOriginRes = await onRequest(
    makeContext('https://app.example/api/tmdb/discover/movie', {
      headers: { Origin: 'https://evil.example' },
    })
  );
  assert.equal(crossOriginRes.status, 403);

  const crossRefererRes = await onRequest(
    makeContext('https://app.example/api/tmdb/discover/movie', {
      headers: { Referer: 'https://evil.example/steal' },
    })
  );
  assert.equal(crossRefererRes.status, 403);

  const badRefererRes = await onRequest(
    makeContext('https://app.example/api/tmdb/discover/movie', {
      headers: { Referer: 'not-a-valid-url' },
    })
  );
  assert.equal(badRefererRes.status, 403);
});

test('TMDB proxy fails closed on missing key without leaking env var name', async () => {
  const res = await onRequest(makeContext('https://app.example/api/tmdb/discover/movie', { env: {} }));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, 'PROXY_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(body), /TMDB_API_KEY/);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('TMDB proxy rejects traversal/encoded segments and disallowed endpoints', async () => {
  const res1 = await onRequest(
    makeContext('https://app.example/api/tmdb/account', { path: ['account'] })
  );
  assert.equal(res1.status, 400);

  const res2 = await onRequest(
    makeContext('https://app.example/api/tmdb/movie/123', { path: ['movie', '..%2Faccount'] })
  );
  assert.equal(res2.status, 400);
});

test('TMDB proxy enforces include_adult=false unconditionally, validates query values, and scrubs upstream error bodies', async () => {
  const origFetch = globalThis.fetch;
  const capturedUrls = [];

  try {
    // 1. Valid request: drops invalid sort_by/genres/dates, forces include_adult=false even when omitted
    globalThis.fetch = async (url) => {
      capturedUrls.push(String(url));
      return new Response(JSON.stringify({ results: [{ id: 1, title: 'Dune' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    };

    const okRes = await onRequest(
      makeContext(
        'https://app.example/api/tmdb/discover/movie?sort_by=bad.value&with_genres=../../&vote_count.gte=-5&with_original_language=en&page=2&primary_release_date.gte=2020-01-01',
        { headers: { 'Sec-Fetch-Site': 'same-origin', Referer: 'https://app.example/index.html' } }
      )
    );
    assert.equal(okRes.status, 200);
    const parsedUpstream = new URL(capturedUrls[0]);
    assert.equal(parsedUpstream.searchParams.get('include_adult'), 'false');
    assert.equal(parsedUpstream.searchParams.get('with_original_language'), 'en');
    assert.equal(parsedUpstream.searchParams.get('page'), '2');
    assert.equal(parsedUpstream.searchParams.get('primary_release_date.gte'), '2020-01-01');
    assert.equal(parsedUpstream.searchParams.get('sort_by'), null);
    assert.equal(parsedUpstream.searchParams.get('with_genres'), null);
    assert.equal(parsedUpstream.searchParams.get('vote_count.gte'), null);

    // 2. Upstream 401/500 error body MUST NOT leak verbatim
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ status_code: 7, status_message: 'Invalid API key: secret-internal-detail' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });

    const errRes = await onRequest(makeContext('https://app.example/api/tmdb/discover/movie'));
    assert.equal(errRes.status, 503);
    assert.equal(errRes.headers.get('Cache-Control'), 'no-store');
    const errText = await errRes.text();
    assert.doesNotMatch(errText, /secret-internal-detail/);

    // 3. Upstream non-JSON 200 response rejected as 502
    globalThis.fetch = async () =>
      new Response('<html>gateway error</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });

    const htmlRes = await onRequest(makeContext('https://app.example/api/tmdb/discover/movie'));
    assert.equal(htmlRes.status, 502);
  } finally {
    globalThis.fetch = origFetch;
  }
});
