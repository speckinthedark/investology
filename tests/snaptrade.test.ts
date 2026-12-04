import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSnaptradePositions,
  computeSyncedCashUsd,
  fetchFxRateToUsd,
  syncSnaptradeAccounts,
} from '../server/snaptrade.ts';

test('computeSyncedCashUsd sums multi-currency balances converted to USD and rounds to 2 decimals', () => {
  const res = computeSyncedCashUsd(
    [
      [{ currency: { code: 'USD' }, cash: 1000.125 }, { currency: { code: 'AUD' }, cash: 200 }],
      [{ currency: { code: 'EUR' }, cash: 100 }],
    ],
    { AUD: 0.65, EUR: 1.1 },
  );
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 1240.13);
});

test('computeSyncedCashUsd treats explicit cash: 0 as valid $0.00 sync', () => {
  const res = computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: 0 }]], {});
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 0);
});

test('computeSyncedCashUsd returns cashSynced false on empty, all-null, partial account failure, or missing FX', () => {
  assert.deepEqual(computeSyncedCashUsd([], {}), { cashBalance: null, cashSynced: false });
  assert.deepEqual(computeSyncedCashUsd([[]], {}), { cashBalance: null, cashSynced: false });
  assert.deepEqual(computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: null }]], {}), {
    cashBalance: null,
    cashSynced: false,
  });
  assert.deepEqual(
    computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: 500 }], null], {}),
    { cashBalance: null, cashSynced: false },
  );
  assert.deepEqual(
    computeSyncedCashUsd([[{ currency: { code: 'AUD' }, cash: 500 }]], {}),
    { cashBalance: null, cashSynced: false },
  );
});

test('computeSyncedCashUsd clamps net negative margin cash to 0', () => {
  const res = computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: -250 }]], {});
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 0);
});

test('fetchFxRateToUsd uses direct pair first and falls back to inverse pair', async () => {
  const direct = await fetchFxRateToUsd('AUD', async (sym) => (sym === 'AUDUSD=X' ? 0.66 : null));
  assert.equal(direct, 0.66);

  const inverse = await fetchFxRateToUsd('INR', async (sym) => (sym === 'USDINR=X' ? 84 : null));
  assert.ok(inverse !== null && Math.abs(inverse - 1 / 84) < 1e-9);

  const missing = await fetchFxRateToUsd('XYZ', async () => null);
  assert.equal(missing, null);
});

test('syncSnaptradeAccounts preserves positions when balance fetch throws on an account', async () => {
  const res = await syncSnaptradeAccounts(
    { clientId: 'c', consumerKey: 'k', snaptradeUserId: 'u', userSecret: 's', accountIds: ['a1', 'a2'] },
    {
      fetchAccountPositions: async (accountId) =>
        accountId === 'a1'
          ? [{ symbol: { symbol: { raw_symbol: 'BRK/B' } }, units: 2, average_purchase_price: 400 }]
          : [],
      fetchAccountBalances: async (accountId) => {
        if (accountId === 'a2') throw new Error('balance endpoint 500');
        return [{ currency: { code: 'USD' }, cash: 1000 }];
      },
      fetchQuotePrice: async () => null,
    },
  );
  assert.deepEqual(res.positions, [{ ticker: 'BRK-B', shares: 2, averagePrice: 400 }]);
  assert.equal(res.cashSynced, false);
  assert.equal(res.cashBalance, null);
});

test('normalizeSnaptradePositions normalizes slash tickers and merges multi-account weighted avg', () => {
  const res = normalizeSnaptradePositions([
    { symbol: { symbol: { raw_symbol: 'BRK/B' } }, units: 2, average_purchase_price: 400 },
    { symbol: { symbol: { symbol: 'BRK-B' } }, units: 2, average_purchase_price: 420 },
    { symbol: { symbol: { raw_symbol: '', symbol: ' aapl ' } }, units: 3, average_purchase_price: 150 },
  ]);
  assert.deepEqual(res, [
    { ticker: 'BRK-B', shares: 4, averagePrice: 410 },
    { ticker: 'AAPL', shares: 3, averagePrice: 150 },
  ]);
});

test('syncSnaptradeAccounts deduplicates non-USD FX lookups across accounts and converts cash', async () => {
  const quotedSymbols: string[] = [];
  const res = await syncSnaptradeAccounts(
    { clientId: 'c', consumerKey: 'k', snaptradeUserId: 'u', userSecret: 's', accountIds: ['a1', 'a2'] },
    {
      fetchAccountPositions: async () => [],
      fetchAccountBalances: async (accountId) =>
        accountId === 'a1'
          ? [{ currency: { code: 'AUD' }, cash: 100 }]
          : [{ currency: { code: 'aud' }, cash: 200 }, { currency: { code: 'USD' }, cash: 50 }],
      fetchQuotePrice: async (sym) => {
        quotedSymbols.push(sym);
        return sym === 'AUDUSD=X' ? 0.65 : null;
      },
    },
  );
  assert.deepEqual(quotedSymbols, ['AUDUSD=X']);
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 245);
});
