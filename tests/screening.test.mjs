import test from 'node:test';
import assert from 'node:assert/strict';
import { resampleSlicesToColumns, extractDominantTones } from '../js/palette-canvas.js';
import {
  hashString,
  mulberry32,
  selectConfusingDistractors,
  selectStillsByHeuristic,
} from '../js/screening.js';

function makeSlices(n) {
  return Array.from({ length: n }, (_, i) => {
    const r = (i * 19) % 220 + 20;
    const g = (i * 37) % 200 + 25;
    const b = (i * 53) % 210 + 20;
    const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    return {
      top: [r, g, b],
      mid: [r, g, b],
      bot: [r, g, b],
      avg: [r, g, b],
      topHex: hex,
      midHex: hex,
      botHex: hex,
      avgHex: hex,
      lum: 0.45,
      sat: 0.4,
    };
  });
}

test('resampleSlicesToColumns downsamples accurately and clamps bounds', () => {
  const raw = makeSlices(900);
  assert.equal(resampleSlicesToColumns(raw, 60).length, 60);
  assert.equal(resampleSlicesToColumns(raw, 4).length, 12);
  assert.equal(resampleSlicesToColumns(raw, 2000).length, 900);
});

test('extractDominantTones always returns 5 valid hex colors', () => {
  const tones = extractDominantTones(makeSlices(120));
  assert.equal(tones.length, 5);
  for (const hex of tones) {
    assert.match(hex, /^#[0-9A-F]{6}$/);
  }
});

test('hashString + mulberry32 produces deterministic daily sequences', () => {
  const r1 = mulberry32(hashString('cinepalette_palette_2026-12-21'));
  const r2 = mulberry32(hashString('cinepalette_palette_2026-12-21'));
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
});

test('selectStillsByHeuristic prefers wide low-skin frames and orders Hardest -> Medium', () => {
  const candidates = [
    { file_path: '/portrait_face.jpg', vote_count: 500, centerSkinRatio: 0.72, totalSkinRatio: 0.65, centerFocusRatio: 2.3, outerEdgeEnergy: 4, contrastStd: 35, colorRichness: 0.2, darkVoidRatio: 0.05, colorSig: [140, 100, 90] },
    { file_path: '/wide_desert.jpg', vote_count: 0, centerSkinRatio: 0.02, totalSkinRatio: 0.03, centerFocusRatio: 0.9, outerEdgeEnergy: 28, contrastStd: 52, colorRichness: 0.35, darkVoidRatio: 0.04, colorSig: [200, 150, 80] },
    { file_path: '/neon_alley.jpg', vote_count: 18, centerSkinRatio: 0.08, totalSkinRatio: 0.1, centerFocusRatio: 1.0, outerEdgeEnergy: 25, contrastStd: 48, colorRichness: 0.42, darkVoidRatio: 0.12, colorSig: [40, 90, 180] },
    { file_path: '/hallway_mid.jpg', vote_count: 90, centerSkinRatio: 0.15, totalSkinRatio: 0.18, centerFocusRatio: 1.15, outerEdgeEnergy: 22, contrastStd: 46, colorRichness: 0.3, darkVoidRatio: 0.08, colorSig: [90, 160, 120] },
  ];
  const picked = selectStillsByHeuristic(candidates, 'hard');
  assert.equal(picked.length, 3);
  assert.ok(!picked.includes('/portrait_face.jpg'));
  assert.equal(picked[0], '/wide_desert.jpg'); // hardest (zero-vote + lowest skin + wide env) first
});

test('selectStillsByHeuristic rejects shallow-DOF portrait shots in favor of cryptic environmental frames', () => {
  const candidates = [
    { file_path: '/shallow_dof_hero.jpg', vote_count: 12, centerSkinRatio: 0.36, totalSkinRatio: 0.38, centerFocusRatio: 2.8, outerEdgeEnergy: 6, contrastStd: 48, colorRichness: 0.35, darkVoidRatio: 0.06, colorSig: [150, 120, 110] },
    { file_path: '/cryptic_fog.jpg', vote_count: 0, centerSkinRatio: 0.01, totalSkinRatio: 0.02, centerFocusRatio: 0.85, outerEdgeEnergy: 24, contrastStd: 42, colorRichness: 0.28, darkVoidRatio: 0.08, colorSig: [100, 130, 150] },
    { file_path: '/architecture_angle.jpg', vote_count: 2, centerSkinRatio: 0.04, totalSkinRatio: 0.05, centerFocusRatio: 0.95, outerEdgeEnergy: 27, contrastStd: 50, colorRichness: 0.31, darkVoidRatio: 0.05, colorSig: [180, 140, 95] },
    { file_path: '/silhouette_corridor.jpg', vote_count: 14, centerSkinRatio: 0.09, totalSkinRatio: 0.11, centerFocusRatio: 1.1, outerEdgeEnergy: 21, contrastStd: 44, colorRichness: 0.36, darkVoidRatio: 0.14, colorSig: [45, 70, 110] },
  ];
  const picked = selectStillsByHeuristic(candidates, 'hard');
  assert.equal(picked.length, 3);
  assert.ok(!picked.includes('/shallow_dof_hero.jpg'));
  assert.equal(picked[0], '/cryptic_fog.jpg');
});

test('selectConfusingDistractors picks same-genre, same-era, same-language & similar films over mismatched decoys', () => {
  const correctMovie = {
    id: 335984,
    title: 'Blade Runner 2049',
    year: '2017',
    genre_ids: [878, 18],
    original_language: 'en',
  };
  const details = {
    id: 335984,
    release_date: '2017-10-04',
    original_language: 'en',
    genres: [{ id: 878, name: 'Science Fiction' }, { id: 18, name: 'Drama' }],
    belongs_to_collection: { name: 'Blade Runner Collection' },
  };
  const similarMovies = [
    { id: 329865, title: 'Arrival', year: '2016', genre_ids: [878, 18], original_language: 'en', vote_count: 17000 },
    { id: 264660, title: 'Ex Machina', year: '2015', genre_ids: [878, 18], original_language: 'en', vote_count: 13000 },
  ];
  const moviePool = [
    correctMovie,
    { id: 438631, title: 'Dune', year: '2021', genre_ids: [878, 12], original_language: 'en', vote_count: 12000 },
    { id: 862, title: 'Toy Story', year: '1995', genre_ids: [16, 35, 10751], original_language: 'en', vote_count: 18000 },
    { id: 238, title: 'The Godfather', year: '1972', genre_ids: [18, 80], original_language: 'en', vote_count: 20000 },
    { id: 496243, title: 'Parasite', year: '2019', genre_ids: [35, 53, 18], original_language: 'ko', vote_count: 18000 },
  ];

  const picked = selectConfusingDistractors(correctMovie, details, similarMovies, moviePool, () => 0.5);
  assert.equal(picked.length, 3);
  const pickedIds = new Set(picked.map((m) => m.id));
  assert.ok(!pickedIds.has(correctMovie.id));
  assert.ok(!pickedIds.has(862), 'Animated Toy Story should not be paired with live-action Blade Runner 2049');
  assert.ok(!pickedIds.has(238), '1972 crime drama should not outrank modern sci-fi decoys');
  assert.ok(pickedIds.has(329865) && pickedIds.has(264660) && pickedIds.has(438631));
});

test('selectConfusingDistractors handles empty similarMovies, duplicate normalized titles, and tiny pools safely', () => {
  const correctMovie = {
    id: 100,
    title: 'Dune',
    year: '2021',
    genre_ids: [878, 12],
    original_language: 'en',
  };
  const poolWithRemakeAndDupes = [
    correctMovie,
    { id: 841, title: 'Dune', year: '1984', genre_ids: [878, 12], original_language: 'en', vote_count: 3000 },
    { id: 201, title: 'Interstellar', year: '2014', genre_ids: [878, 18], original_language: 'en', vote_count: 35000 },
    { id: 202, title: 'Interstellar', year: '2014', genre_ids: [878, 18], original_language: 'en', vote_count: 120 },
    { id: 203, title: 'The Martian', year: '2015', genre_ids: [878, 12], original_language: 'en', vote_count: 19000 },
  ];

  const picked = selectConfusingDistractors(correctMovie, null, [], poolWithRemakeAndDupes, () => 0.25);
  assert.equal(picked.length, 2);
  assert.deepEqual(
    picked.map((m) => m.id).sort((a, b) => a - b),
    [201, 203]
  );
});
