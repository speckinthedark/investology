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
    'portfolio-management',
  ]);
});

test('parseUrlState defaults missing or invalid tab to overview with null ticker', () => {
  assert.deepEqual(parseUrlState(''), { tab: 'overview', ticker: null });
  assert.deepEqual(parseUrlState('?tab=bogus&ticker=NVDA'), { tab: 'overview', ticker: null });
});

test('parseUrlState preserves uppercase ticker only on research, earnings-prep, and deep-dive tabs', () => {
  assert.deepEqual(parseUrlState('?tab=research&ticker=nvda'), { tab: 'research', ticker: 'NVDA' });
  assert.deepEqual(parseUrlState('?tab=earnings-prep&ticker=nvda'), { tab: 'earnings-prep', ticker: 'NVDA' });
  assert.deepEqual(parseUrlState('?tab=deep-dive&ticker=nvda'), { tab: 'deep-dive', ticker: 'NVDA' });
  assert.deepEqual(parseUrlState('?tab=earnings-prep&ticker=%20%20'), { tab: 'earnings-prep', ticker: null });
  assert.deepEqual(parseUrlState('?tab=research&ticker=%20%20'), { tab: 'research', ticker: null });
  assert.deepEqual(parseUrlState('?tab=deep-dive&ticker=%20%20'), { tab: 'deep-dive', ticker: null });
  for (const nonTickerTab of ['overview', 'transactions', 'performance', 'connections', 'portfolio-management']) {
    assert.deepEqual(parseUrlState(`?tab=${nonTickerTab}&ticker=NVDA`), { tab: nonTickerTab, ticker: null });
  }
  assert.deepEqual(parseUrlState('?tab=portfolio-management'), { tab: 'portfolio-management', ticker: null });
});

test('buildUrlSearch keeps overview clean and encodes ticker only for research, earnings-prep, and deep-dive', () => {
  assert.equal(buildUrlSearch('overview', null), '');
  assert.equal(buildUrlSearch('overview', 'NVDA'), '');
  assert.equal(buildUrlSearch('performance', null), '?tab=performance');
  assert.equal(buildUrlSearch('performance', 'NVDA'), '?tab=performance');
  assert.equal(buildUrlSearch('transactions', 'NVDA'), '?tab=transactions');
  assert.equal(buildUrlSearch('connections', 'NVDA'), '?tab=connections');
  assert.equal(buildUrlSearch('deep-dive', null), '?tab=deep-dive');
  assert.equal(buildUrlSearch('deep-dive', 'aapl'), '?tab=deep-dive&ticker=AAPL');
  assert.equal(buildUrlSearch('research', null), '?tab=research');
  assert.equal(buildUrlSearch('research', 'aapl'), '?tab=research&ticker=AAPL');
  assert.equal(buildUrlSearch('earnings-prep', null), '?tab=earnings-prep');
  assert.equal(buildUrlSearch('earnings-prep', 'aapl'), '?tab=earnings-prep&ticker=AAPL');
  assert.equal(buildUrlSearch('portfolio-management', null), '?tab=portfolio-management');
  assert.equal(buildUrlSearch('portfolio-management', 'AAPL'), '?tab=portfolio-management');
});
