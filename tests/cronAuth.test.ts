import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyCronSecret,
  isBenchmarkRange,
  getBenchmarkRangeStart,
  normalizeBenchmarkQuotes,
} from '../server/cronAuth.ts';

test('verifyCronSecret returns 503 when CRON_SECRET is unset or empty', () => {
  const unsetRes = verifyCronSecret('Bearer abc', undefined);
  assert.equal(unsetRes.ok, false);
  assert.equal(unsetRes.status, 503);

  const emptyRes = verifyCronSecret('Bearer abc', '');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.status, 503);
});

test('verifyCronSecret rejects missing header, wrong scheme, unequal length, or mismatched secret without throwing', () => {
  assert.equal(verifyCronSecret(undefined, 'supersecret').status, 401);
  assert.equal(verifyCronSecret('Bearer short', 'supersecret').status, 401);
  assert.equal(verifyCronSecret('Basic supersecret', 'supersecret').status, 401);
  assert.equal(verifyCronSecret('Bearer wrongsecret', 'supersecret').status, 401);
});

test('verifyCronSecret accepts exact Bearer secret match', () => {
  const res = verifyCronSecret('Bearer supersecret', 'supersecret');
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);
});

test('isBenchmarkRange accepts exact spec ranges and rejects others', () => {
  for (const r of ['1M', '3M', '6M', 'YTD', '1Y', '5Y']) {
    assert.equal(isBenchmarkRange(r), true);
  }
  assert.equal(isBenchmarkRange('1W'), false);
  assert.equal(isBenchmarkRange('ALL'), false);
  assert.equal(isBenchmarkRange(''), false);
});

test('getBenchmarkRangeStart computes buffered start dates for all ranges', () => {
  const now = new Date('2026-12-03T18:00:00Z');
  assert.equal(getBenchmarkRangeStart('1M', now), '2026-10-24');
  assert.equal(getBenchmarkRangeStart('3M', now), '2026-08-24');
  assert.equal(getBenchmarkRangeStart('6M', now), '2026-05-24');
  assert.equal(getBenchmarkRangeStart('YTD', now), '2025-12-22');
  assert.equal(getBenchmarkRangeStart('1Y', now), '2025-11-23');
  assert.equal(getBenchmarkRangeStart('5Y', now), '2021-11-23');
});

test('normalizeBenchmarkQuotes filters null/invalid closes, deduplicates by NY date, and sorts ascending', () => {
  const normalized = normalizeBenchmarkQuotes([
    { date: new Date('2026-12-03T14:30:00Z'), close: 601.1 },
    { date: new Date('2026-12-02T21:00:00Z'), close: null },
    { date: new Date('2026-12-01T21:00:00Z'), close: 598.5 },
    { date: new Date('2026-12-03T21:00:00Z'), close: 602.25 }, // later timestamp same NY date
    { date: 'invalid-date', close: 100 },
    { date: new Date('2026-12-02T20:00:00Z'), close: 600.0 },
    { date: new Date('2026-12-04T02:00:00Z'), close: 603.0 }, // 2026-12-03 21:00 EST -> still 2026-12-03 NY
  ]);

  assert.deepEqual(normalized, [
    { date: '2026-12-01', close: 598.5 },
    { date: '2026-12-02', close: 600.0 },
    { date: '2026-12-03', close: 603.0 },
  ]);
});
