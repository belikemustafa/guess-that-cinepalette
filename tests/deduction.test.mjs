import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGuessAgainstTarget, formatLastName } from '../js/deduction.js';

const target = {
  title: 'Inception',
  year: 2010,
  boxOfficeMillions: 836,
  studio: 'Warner Bros.',
  rated: 'PG-13',
  imdbRating: 8.8,
  letterboxdRating: 4.2,
  genres: ['Action', 'Sci-Fi', 'Thriller'],
  director: { name: 'Christopher Nolan' },
  producer: { name: 'Emma Thomas' },
  leadActor: { name: 'Leonardo DiCaprio' },
  supportingCast: [{ name: 'Joseph Gordon-Levitt' }, { name: 'Cillian Murphy' }],
};

test('evaluateGuessAgainstTarget marks exact matches and directional arrows', () => {
  const guess = {
    title: 'Interstellar',
    year: 2014,
    boxOfficeMillions: 701,
    studio: 'Paramount Pictures',
    rated: 'PG-13',
    imdbRating: 8.7,
    letterboxdRating: 4.4,
    genres: ['Adventure', 'Drama', 'Sci-Fi'],
    director: { name: 'Christopher Nolan' },
    producer: { name: 'Emma Thomas' },
    leadActor: { name: 'Matthew McConaughey' },
    supportingCast: [{ name: 'Anne Hathaway' }],
  };

  const ev = evaluateGuessAgainstTarget(guess, target);
  assert.equal(ev.yearStatus, 'miss'); // 4 years apart (>3)
  assert.equal(ev.yearArrow, '↓');
  assert.equal(ev.boStatus, 'close'); // ~16% diff <= 30%
  assert.equal(ev.boArrow, '↑');
  assert.equal(ev.imdbStatus, 'close');
  assert.equal(ev.lbStatus, 'close');
  assert.equal(ev.ratedStatus, 'match');
  assert.equal(ev.directorStatus, 'match');
  assert.equal(ev.producerStatus, 'match');
  assert.equal(ev.studioStatus, 'miss');
  assert.equal(ev.genreMatches.find((g) => g.name === 'Sci-Fi').matched, true);
});

test('evaluateGuessAgainstTarget detects cross-role cast match as close', () => {
  const guess = {
    title: 'Oppenheimer',
    year: 2023,
    boxOfficeMillions: 975,
    studio: 'Universal Pictures',
    rated: 'R',
    imdbRating: 8.3,
    letterboxdRating: 4.2,
    genres: ['Drama', 'History'],
    director: { name: 'Christopher Nolan' },
    producer: { name: 'Emma Thomas' },
    leadActor: { name: 'Cillian Murphy' }, // supporting in Inception!
    supportingCast: [{ name: 'Leonardo DiCaprio' }], // lead in Inception!
  };

  const ev = evaluateGuessAgainstTarget(guess, target);
  assert.equal(ev.leadStatus, 'close');
  assert.equal(ev.suppStatus, 'close');
});

test('formatLastName formats compact portrait captions cleanly', () => {
  assert.equal(formatLastName('Christopher Nolan'), 'Nolan');
  assert.equal(formatLastName('Joseph Gordon-Levitt'), 'Gordon-Levitt');
  assert.equal(formatLastName('Robert Downey Jr.'), 'Downey Jr.');
  assert.equal(formatLastName('Zendaya'), 'Zendaya');
});
