import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSnapshotMetrics } from '../server/snapshotMath.ts';
import type { PortfolioSnapshot } from '../src/types.ts';

const basePrev: PortfolioSnapshot = {
  date: '2026-12-01',
  totalValue: 3250,
  stockValue: 3250,
  costBasis: 3000,
  cashBalance: 0,
  netFlow: 0,
  dailyReturn: 0,
  trades: [],
  positions: {
    NVDA: { shares: 10, price: 125, avgCost: 100 },
    AAPL: { shares: 10, price: 200, avgCost: 200 },
  },
  source: 'eod',
  snaptradeSynced: true,
  updatedAt: '2026-12-01T21:30:00.000Z',
};

test('first snapshot records zero trades, netFlow, and dailyReturn', () => {
  const res = computeSnapshotMetrics({
    prevSnapshot: null,
    holdings: [{ ticker: 'AAPL', shares: 10, averagePrice: 180 }],
    prices: { AAPL: 200 },
    cashBalance: 500,
  });
  assert.equal(res.stockValue, 2000);
  assert.equal(res.totalValue, 2500);
  assert.equal(res.costBasis, 1800);
  assert.equal(res.netFlow, 0);
  assert.equal(res.dailyReturn, 0);
  assert.deepEqual(res.trades, []);
});

test('cash-funded buy yields zero netFlow and exact market return', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 4000,
    stockValue: 2000,
    costBasis: 2000,
    cashBalance: 2000,
    positions: { AAPL: { shares: 10, price: 200, avgCost: 200 } },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [
      { ticker: 'AAPL', shares: 10, averagePrice: 200 },
      { ticker: 'NVDA', shares: 10, averagePrice: 130 },
    ],
    prices: { AAPL: 204, NVDA: 130 },
    cashBalance: 700,
  });
  assert.equal(res.netFlow, 0);
  assert.ok(Math.abs(res.dailyReturn - 0.01) < 1e-9);
  assert.deepEqual(res.trades, [{ ticker: 'NVDA', side: 'buy', sharesDelta: 10, price: 130 }]);
});

test('untracked-cash buy via SnapTrade strips external flow from return', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 2000,
    stockValue: 2000,
    costBasis: 2000,
    cashBalance: 0,
    positions: { AAPL: { shares: 10, price: 200, avgCost: 200 } },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [
      { ticker: 'AAPL', shares: 10, averagePrice: 200 },
      { ticker: 'NVDA', shares: 10, averagePrice: 130 },
    ],
    prices: { AAPL: 204, NVDA: 130 },
    cashBalance: 0,
  });
  assert.equal(res.netFlow, 1300);
  assert.ok(Math.abs(res.dailyReturn - 0.02) < 1e-9);
});

test('full exit of a ticker values exit flow at day t close price', () => {
  const res = computeSnapshotMetrics({
    prevSnapshot: basePrev,
    holdings: [{ ticker: 'AAPL', shares: 10, averagePrice: 200 }],
    prices: { AAPL: 204, NVDA: 130 },
    cashBalance: 0,
  });
  assert.equal(res.netFlow, -1300);
  assert.ok(Math.abs(res.dailyReturn - (3340 / 3250 - 1)) < 1e-9);
  assert.deepEqual(res.trades, [{ ticker: 'NVDA', side: 'sell', sharesDelta: 10, price: 130 }]);
});

test('10-for-1 stock split produces zero fake trades and exact return', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 10000,
    stockValue: 10000,
    costBasis: 5000,
    cashBalance: 0,
    positions: { NVDA: { shares: 10, price: 1000, avgCost: 500 } },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [{ ticker: 'NVDA', shares: 100, averagePrice: 50 }],
    prices: { NVDA: 102 },
    cashBalance: 0,
    splitFactors: { NVDA: 10 },
  });
  assert.deepEqual(res.trades, []);
  assert.equal(res.netFlow, 0);
  assert.ok(Math.abs(res.dailyReturn - 0.02) < 1e-9);
});

test('mixed buy + sell day ignores <1e-4 share dust and records both real trades', () => {
  const res = computeSnapshotMetrics({
    prevSnapshot: basePrev,
    holdings: [
      { ticker: 'NVDA', shares: 10.00005, averagePrice: 100 },
      { ticker: 'AAPL', shares: 5, averagePrice: 200 },
      { ticker: 'MSFT', shares: 2, averagePrice: 400 },
    ],
    prices: { NVDA: 125, AAPL: 210, MSFT: 400 },
    cashBalance: 0,
  });
  assert.equal(res.netFlow, -250);
  assert.ok(Math.abs(res.dailyReturn - (3350.00625 / 3250 - 1)) < 1e-9);
  assert.deepEqual(res.trades, [
    { ticker: 'AAPL', side: 'sell', sharesDelta: 5, price: 210 },
    { ticker: 'MSFT', side: 'buy', sharesDelta: 2, price: 400 },
  ]);
});

test('prevSnapshot with totalValue 0 (re-entry after full liquidation) yields dailyReturn 0', () => {
  const zeroPrev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 0,
    stockValue: 0,
    costBasis: 0,
    cashBalance: 0,
    positions: {},
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: zeroPrev,
    holdings: [{ ticker: 'AAPL', shares: 5, averagePrice: 200 }],
    prices: { AAPL: 200 },
    cashBalance: 0,
  });
  assert.equal(res.dailyReturn, 0);
  assert.equal(res.netFlow, 1000);
  assert.equal(res.trades.length, 1);
});

test('price fallbacks use prevPos.price / splitFactor for held/exited tickers and averagePrice for new holdings', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 3000,
    stockValue: 3000,
    costBasis: 2500,
    cashBalance: 0,
    positions: {
      HELD_SPLIT: { shares: 10, price: 200, avgCost: 150 },
      EXITED: { shares: 10, price: 100, avgCost: 100 },
    },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [
      { ticker: 'HELD_SPLIT', shares: 20, averagePrice: 75 },
      { ticker: 'NEW_NO_PRICE', shares: 4, averagePrice: 50 },
    ],
    prices: {},
    cashBalance: 0,
    splitFactors: { HELD_SPLIT: 2 },
  });
  assert.equal(res.positions.HELD_SPLIT.price, 100);
  assert.equal(res.positions.NEW_NO_PRICE.price, 50);
  assert.equal(res.stockValue, 2200);
  assert.equal(res.netFlow, -800);
  assert.deepEqual(res.trades, [
    { ticker: 'EXITED', side: 'sell', sharesDelta: 10, price: 100 },
    { ticker: 'NEW_NO_PRICE', side: 'buy', sharesDelta: 4, price: 50 },
  ]);
});

test('skips non-positive holding shares and treats held-to-zero as an exit', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 1000,
    stockValue: 1000,
    costBasis: 900,
    cashBalance: 0,
    positions: {
      AAPL: { shares: 5, price: 200, avgCost: 180 },
    },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [
      { ticker: 'AAPL', shares: 0, averagePrice: 180 },
      { ticker: 'NEG', shares: -3, averagePrice: 100 },
    ],
    prices: { AAPL: 210, NEG: 100 },
    cashBalance: 0,
  });
  assert.deepEqual(res.positions, {});
  assert.equal(res.stockValue, 0);
  assert.equal(res.costBasis, 0);
  assert.equal(res.netFlow, -1050);
  assert.ok(Math.abs(res.dailyReturn - 0.05) < 1e-9);
  assert.deepEqual(res.trades, [{ ticker: 'AAPL', side: 'sell', sharesDelta: 5, price: 210 }]);
});

test('reverse split (splitFactor < 1) produces zero fake trades and exact return', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 500,
    stockValue: 500,
    costBasis: 400,
    cashBalance: 0,
    positions: {
      RVS: { shares: 100, price: 5, avgCost: 4 },
    },
  };
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [{ ticker: 'RVS', shares: 10, averagePrice: 40 }],
    prices: { RVS: 51 },
    cashBalance: 0,
    splitFactors: { RVS: 0.1 },
  });
  assert.deepEqual(res.trades, []);
  assert.equal(res.netFlow, 0);
  assert.ok(Math.abs(res.dailyReturn - 0.02) < 1e-9);
});

test('cash balance changes combined with buy and sell trades yield exact netFlow, return, and sorted trades', () => {
  const prev: PortfolioSnapshot = {
    ...basePrev,
    totalValue: 2000,
    stockValue: 1000,
    costBasis: 1000,
    cashBalance: 1000,
    positions: {
      ZZZ: { shares: 10, price: 100, avgCost: 100 },
    },
  };
  // Sell 10 ZZZ @ 110 (+1100 cash), buy 5 AAA @ 100 (-500 cash), plus +500 external cash deposit -> cash = 2100
  const res = computeSnapshotMetrics({
    prevSnapshot: prev,
    holdings: [{ ticker: 'AAA', shares: 5, averagePrice: 100 }],
    prices: { ZZZ: 110, AAA: 100 },
    cashBalance: 2100,
  });
  assert.equal(res.netFlow, 500);
  assert.ok(Math.abs(res.dailyReturn - 0.05) < 1e-9);
  assert.deepEqual(res.trades, [
    { ticker: 'AAA', side: 'buy', sharesDelta: 5, price: 100 },
    { ticker: 'ZZZ', side: 'sell', sharesDelta: 10, price: 110 },
  ]);
});
