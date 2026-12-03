import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPerformanceSeries, getWindowCutoffDate } from '../src/lib/performanceMath.ts';
import type { PortfolioSnapshot } from '../src/types.ts';

function snap(date: string, totalValue: number, dailyReturn: number, trades: PortfolioSnapshot['trades'] = []): PortfolioSnapshot {
  return {
    date, totalValue, stockValue: totalValue, costBasis: 1000, cashBalance: 0,
    netFlow: 0, dailyReturn, trades, positions: {}, source: 'eod', snaptradeSynced: true, updatedAt: '',
  };
}

test('anchors window start at 0%, compounds TWR, and aligns SPY/QQQ with carry-forward', () => {
  const snapshots = [
    snap('2026-11-10', 1000, 0.05),  // dailyReturn on anchor day must NOT apply to anchor
    snap('2026-11-11', 1100, 0.10, [{ ticker: 'NVDA', side: 'buy', sharesDelta: 5, price: 100 }]),
    snap('2026-11-12', 1045, -0.05),
  ];
  const benchmarks = {
    spy: [{ date: '2026-11-10', close: 500 }, { date: '2026-11-12', close: 510 }], // Nov 11 missing → carry-forward 500
    qqq: [{ date: '2026-11-09', close: 400 }, { date: '2026-11-11', close: 420 }],
  };
  const { points, summary } = buildPerformanceSeries(snapshots, benchmarks, '1M', new Date('2026-12-03T18:00:00Z'));

  assert.equal(points.length, 3);
  assert.equal(points[0].portfolioPct, 0);
  assert.equal(points[0].spyPct, 0);
  assert.equal(points[0].qqqPct, 0);
  assert.ok(Math.abs(points[1].portfolioPct - 10) < 1e-6);
  assert.equal(points[1].spyPct, 0);        // carried forward from Nov 10
  assert.equal(points[1].tradeKind, 'buy');
  assert.ok(Math.abs(points[2].portfolioPct - 4.5) < 1e-6); // (1.10 * 0.95 - 1) * 100
  assert.ok(Math.abs((points[2].spyPct ?? 0) - 2) < 1e-6);
  assert.ok(Math.abs((summary.alphaVsSpy ?? 0) - 2.5) < 1e-6);
  assert.ok(Math.abs(summary.maxDrawdownPct - (-5)) < 1e-6);
  assert.equal(summary.anchorDate, '2026-11-10');
});

test('emits null benchmark percentages when no benchmark exists on or before anchor date', () => {
  const snapshots = [snap('2026-11-01', 1000, 0), snap('2026-11-02', 1050, 0.05)];
  const benchmarks = { spy: [{ date: '2026-11-05', close: 500 }], qqq: [] };
  const { points, summary } = buildPerformanceSeries(snapshots, benchmarks, '3M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(points[0].spyPct, null);
  assert.equal(points[1].spyPct, null);
  assert.equal(summary.alphaVsSpy, null);
  assert.equal(points[0].qqqPct, null);
  assert.equal(summary.qqqReturnPct, null);
  assert.equal(summary.alphaVsQqq, null);
});

test('slices snapshots to range window and classifies mixed buy+sell days as both', () => {
  const snapshots = [
    snap('2026-01-15', 1000, 0),
    snap('2026-11-20', 1200, 0.02),
    snap('2026-12-01', 1260, 0.05, [
      { ticker: 'AAPL', side: 'buy', sharesDelta: 1, price: 200 },
      { ticker: 'MSFT', side: 'sell', sharesDelta: 1, price: 400 },
    ]),
  ];
  const { points } = buildPerformanceSeries(snapshots, null, '1M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(points.length, 2);
  assert.equal(points[0].date, '2026-11-20');
  assert.equal(points[1].tradeKind, 'both');
});

test('handles empty and single-snapshot arrays safely', () => {
  const empty = buildPerformanceSeries([], null, '1M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(empty.points.length, 0);
  assert.equal(empty.summary.recordedDays, 0);
  assert.equal(empty.summary.anchorDate, null);
  assert.equal(empty.summary.periodReturnPct, 0);
  assert.equal(empty.summary.maxDrawdownPct, 0);

  const single = buildPerformanceSeries([snap('2026-12-03', 5000, 0)], null, '1M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(single.points.length, 1);
  assert.equal(single.summary.maxDrawdownPct, 0);
  assert.equal(single.summary.recordedDays, 1);
  assert.equal(single.summary.anchorDate, '2026-12-03');
});

test('emits null without NaN or Infinity when benchmark anchor close is zero or negative', () => {
  const snapshots = [
    snap('2026-11-10', 1000, 0),
    snap('2026-11-11', 1100, 0.10),
  ];
  const benchmarks = {
    spy: [{ date: '2026-11-10', close: 0 }, { date: '2026-11-11', close: 500 }],
    qqq: [{ date: '2026-11-10', close: -10 }, { date: '2026-11-11', close: 400 }],
  };
  const { points, summary } = buildPerformanceSeries(snapshots, benchmarks, '1M', new Date('2026-12-03T18:00:00Z'));

  assert.equal(points[0].spyPct, null);
  assert.equal(points[1].spyPct, null);
  assert.equal(points[0].qqqPct, null);
  assert.equal(points[1].qqqPct, null);
  assert.equal(summary.spyReturnPct, null);
  assert.equal(summary.qqqReturnPct, null);
  assert.equal(summary.alphaVsSpy, null);
  assert.equal(summary.alphaVsQqq, null);
});

test('computes YTD cutoff, max drawdown across multiple peaks, and sell-only tradeKind', () => {
  const snapshots = [
    snap('2025-12-31', 900, 0),
    snap('2026-01-02', 1000, 0.10),
    snap('2026-01-03', 1200, 0.20),
    snap('2026-01-04', 1080, -0.10, [{ ticker: 'AAPL', side: 'sell', sharesDelta: 2, price: 200 }]),
    snap('2026-01-05', 1350, 0.25),
    snap('2026-01-06', 1080, -0.20),
  ];
  const { points, summary } = buildPerformanceSeries(snapshots, null, 'YTD', new Date('2026-12-03T18:00:00Z'));

  assert.equal(points.length, 5);
  assert.equal(points[0].date, '2026-01-02');
  assert.equal(points[0].tradeKind, null);
  assert.equal(points[2].tradeKind, 'sell');
  // Peak at 1.20, trough -10% -> -10%; new peak 1.20 * 0.90 * 1.25 = 1.35, trough -20% -> -20%
  assert.ok(Math.abs(summary.maxDrawdownPct - (-20)) < 1e-6);
  assert.ok(Math.abs(summary.periodReturnPct - ((1.2 * 0.9 * 1.25 * 0.8 - 1) * 100)) < 1e-6);
  assert.equal(summary.recordedDays, 5);
});

test('returns empty series when all snapshots fall before range cutoff', () => {
  const snapshots = [snap('2025-01-01', 1000, 0), snap('2025-01-02', 1050, 0.05)];
  const res = buildPerformanceSeries(snapshots, null, '1M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(res.points.length, 0);
  assert.equal(res.summary.recordedDays, 0);
  assert.equal(res.summary.anchorDate, null);
});

test('getWindowCutoffDate and YTD anchor use America/New_York date across UTC midnight boundary', () => {
  // 2027-01-01T02:00:00Z is 2026-12-31 21:00 EST in America/New_York
  const now = new Date('2027-01-01T02:00:00Z');
  assert.equal(getWindowCutoffDate('YTD', now), '2026-01-01');
  assert.equal(getWindowCutoffDate('1M', now), '2026-12-01');

  const snapshots = [
    snap('2025-12-31', 900, 0),
    snap('2026-01-01', 1000, 0),
    snap('2026-12-31', 1200, 0.2),
  ];
  const { points, summary } = buildPerformanceSeries(snapshots, null, 'YTD', now);
  assert.equal(points.length, 2);
  assert.equal(points[0].date, '2026-01-01');
  assert.equal(points[1].date, '2026-12-31');
  assert.equal(summary.anchorDate, '2026-01-01');
  assert.ok(Math.abs(summary.periodReturnPct - 20) < 1e-6);
});
