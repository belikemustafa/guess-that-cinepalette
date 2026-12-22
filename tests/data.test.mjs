import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
}

test('data/config.json has valid modes, formats, industries, and illustration styles', () => {
  const cfg = readJson('data/config.json');
  assert.equal(cfg.maxDeductionGuesses, 10);
  assert.equal(cfg.hintsUnlockAfter, 5);
  assert.equal(cfg.dailyScreeningCount, 5);
  assert.ok(cfg.formats.some((f) => f.id === 'Anime'));
  assert.ok(cfg.industries.some((i) => i.id === 'Kannada'));
  assert.equal(cfg.illustrationStyles.length, 6);
  assert.deepEqual(cfg.columnPresets, [24, 60, 150, 300, 600, 900]);
});

test('data/tiles.json has 5 hero default tiles and 28 quick-add gallery presets', () => {
  const tiles = readJson('data/tiles.json');
  assert.equal(tiles.defaultTiles.length, 5);
  assert.equal(tiles.galleryPresets.length, 28);
  for (const t of tiles.defaultTiles) {
    assert.ok(t.id && t.field && t.label && t.size);
  }
});

test('data/pools.json defines all 7 catalog pools including AI Curated Theme', () => {
  const pools = readJson('data/pools.json');
  assert.equal(pools.pools.length, 7);
  const ids = pools.pools.map((p) => p.id);
  assert.ok(ids.includes('hollywood600'));
  assert.ok(ids.includes('worldindian'));
  assert.ok(ids.includes('aitheme'));
});
