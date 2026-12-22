import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeDeductionChallenge,
  decodeDeductionChallenge,
  encodeScreeningChallenge,
  decodeScreeningChallenge,
} from '../js/challenge.js';

test('Deduction challenge round-trip encodes and decodes safely', () => {
  const token = encodeDeductionChallenge(
    { title: 'Spirited Away', year: 2001, tmdbId: 129, tmdbEndpoint: 'movie', mediaType: 'Anime' },
    'Try in 3!'
  );
  const decoded = decodeDeductionChallenge(token);
  assert.equal(decoded.candidate.title, 'Spirited Away');
  assert.equal(decoded.candidate.tmdbId, 129);
  assert.equal(decoded.candidate.mediaType, 'Anime');
  assert.equal(decoded.note, 'Try in 3!');
});

test('Screening challenge round-trip encodes Palette and 3 Stills payloads and validates paths', () => {
  const token = encodeScreeningChallenge({
    ids: [157336, 335984],
    n: 'Alex',
    g: 'stills',
    m: 'search',
    c: 300,
    i: 'filmstrip',
    s: [
      ['good1.jpg', '../bad.jpg', 'good2.jpg'],
      ['a.jpg', 'b.jpg', 'c.jpg'],
    ],
  });
  const decoded = decodeScreeningChallenge(token);
  assert.deepEqual(decoded.movieIds, [157336, 335984]);
  assert.equal(decoded.challengerName, 'Alex');
  assert.equal(decoded.gameType, 'stills');
  assert.equal(decoded.mode, 'search');
  assert.equal(decoded.cols, 300);
  assert.equal(decoded.ill, 'filmstrip');
  assert.deepEqual(decoded.presetStills[0], ['/good1.jpg', '/good2.jpg']);
});

test('Challenge decoders reject oversized, malformed, and invalid payloads', () => {
  assert.equal(decodeDeductionChallenge('not-valid-base64!!!'), null);
  assert.equal(decodeDeductionChallenge('A'.repeat(5000)), null);
  assert.equal(decodeScreeningChallenge(''), null);
  assert.equal(decodeScreeningChallenge('X'.repeat(3000)), null);
  const badIdsToken = encodeScreeningChallenge({ ids: [-1, 'hack'] });
  assert.equal(decodeScreeningChallenge(badIdsToken), null);
});
