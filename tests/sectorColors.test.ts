import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTOR_COLORS, getSectorColor } from '../src/lib/sectorColors.ts';

test('returns canonical palette colors for known sectors, Cash, and Other', () => {
  assert.equal(getSectorColor('Technology'), SECTOR_COLORS.Technology);
  assert.equal(getSectorColor('Cash'), SECTOR_COLORS.Cash);
  assert.equal(getSectorColor('Other'), SECTOR_COLORS.Other);
});

test('returns deterministic non-empty hex color for unknown sector names', () => {
  const c1 = getSectorColor('Quantum Computing');
  const c2 = getSectorColor('Quantum Computing');
  assert.equal(c1, c2);
  assert.match(c1, /^#[0-9a-f]{6}$/i);
});

test('covers Yahoo GICS aliases and resists prototype property names', () => {
  assert.equal(getSectorColor('Financial Services'), SECTOR_COLORS.Financials);
  assert.equal(getSectorColor('Basic Materials'), SECTOR_COLORS.Materials);
  assert.match(getSectorColor('toString'), /^#[0-9a-f]{6}$/i);
  assert.equal(getSectorColor('   '), SECTOR_COLORS.Other);
});
