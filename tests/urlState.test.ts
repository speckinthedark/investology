import test from 'node:test';
import assert from 'node:assert/strict';
import { VALID_TABS, parseUrlState, buildUrlSearch } from '../src/lib/urlState.ts';

test('VALID_TABS includes all Sidebar tabs', () => {
  assert.deepEqual(VALID_TABS, [
    'overview',
    'transactions',
    'performance',
    'deep-dive',
    'research',
    'connections',
    'earnings-prep',
  ]);
});

test('parseUrlState defaults missing or invalid tab to overview with null ticker', () => {
  assert.deepEqual(parseUrlState(''), { tab: 'overview', ticker: null });
  assert.deepEqual(parseUrlState('?tab=bogus&ticker=NVDA'), { tab: 'overview', ticker: null });
});

test('parseUrlState preserves uppercase ticker only on research tab', () => {
  assert.deepEqual(parseUrlState('?tab=research&ticker=nvda'), { tab: 'research', ticker: 'NVDA' });
  assert.deepEqual(parseUrlState('?tab=performance&ticker=NVDA'), { tab: 'performance', ticker: null });
  assert.deepEqual(parseUrlState('?tab=research&ticker=%20%20'), { tab: 'research', ticker: null });
});

test('buildUrlSearch keeps overview clean and encodes research ticker', () => {
  assert.equal(buildUrlSearch('overview', null), '');
  assert.equal(buildUrlSearch('overview', 'NVDA'), '');
  assert.equal(buildUrlSearch('performance', null), '?tab=performance');
  assert.equal(buildUrlSearch('research', null), '?tab=research');
  assert.equal(buildUrlSearch('research', 'aapl'), '?tab=research&ticker=AAPL');
});
