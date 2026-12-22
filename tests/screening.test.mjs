import test from 'node:test';
import assert from 'node:assert/strict';
import { resampleSlicesToColumns, extractDominantTones } from '../js/palette-canvas.js';
import { hashString, mulberry32, selectStillsByHeuristic } from '../js/screening.js';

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
    { file_path: '/portrait_face.jpg', vote_count: 500, centerSkinRatio: 0.72, outerEdgeEnergy: 4, contrastStd: 35, colorRichness: 0.2, darkVoidRatio: 0.05, colorSig: [140, 100, 90] },
    { file_path: '/wide_desert.jpg', vote_count: 5, centerSkinRatio: 0.03, outerEdgeEnergy: 28, contrastStd: 52, colorRichness: 0.35, darkVoidRatio: 0.04, colorSig: [200, 150, 80] },
    { file_path: '/neon_alley.jpg', vote_count: 18, centerSkinRatio: 0.08, outerEdgeEnergy: 25, contrastStd: 48, colorRichness: 0.42, darkVoidRatio: 0.12, colorSig: [40, 90, 180] },
    { file_path: '/hallway_mid.jpg', vote_count: 90, centerSkinRatio: 0.15, outerEdgeEnergy: 22, contrastStd: 46, colorRichness: 0.3, darkVoidRatio: 0.08, colorSig: [90, 160, 120] },
  ];
  const picked = selectStillsByHeuristic(candidates, 'hard');
  assert.equal(picked.length, 3);
  assert.ok(!picked.includes('/portrait_face.jpg'));
  assert.equal(picked[0], '/wide_desert.jpg'); // hardest (lowest skin + lowest votes) first
});
