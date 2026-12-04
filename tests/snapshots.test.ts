import test from 'node:test';
import assert from 'node:assert/strict';
import type { Firestore } from 'firebase-admin/firestore';
import {
  formatNewYorkDate,
  resolveLatestTradingDate,
  computeSplitFactorFromEvents,
  captureUserSnapshot,
  runDailySnapshotCron,
  normalizeSnaptradePositions,
  createProductionSnapshotDeps,
  type SnapshotDeps,
} from '../server/snapshots.ts';
import type { PortfolioSnapshot } from '../src/types.ts';

function makeMockDeps(overrides: Partial<SnapshotDeps> = {}): SnapshotDeps & {
  writtenSnapshots: Record<string, PortfolioSnapshot>;
  writtenHoldings: Record<string, { ticker: string; shares: number; averagePrice: number }[]>;
} {
  const writtenSnapshots: Record<string, PortfolioSnapshot> = {};
  const writtenHoldings: Record<string, { ticker: string; shares: number; averagePrice: number }[]> = {};
  const deps: SnapshotDeps = {
    listUserIds: async () => ['u1'],
    getHoldings: async () => [{ ticker: 'AAPL', shares: 10, averagePrice: 180 }],
    replaceHoldings: async (uid, h) => { writtenHoldings[uid] = h; },
    getCashBalance: async () => 500,
    getSnaptradeSettings: async () => null,
    updateSnaptradeLastSynced: async () => {},
    fetchSnaptradePositions: async () => [],
    getSnapshotByDate: async (_uid, date) => writtenSnapshots[date] ?? null,
    getLatestSnapshotBefore: async () => null,
    saveSnapshot: async (_uid, snap) => { writtenSnapshots[snap.date] = snap; },
    fetchQuote: async (ticker) => ({ price: ticker === 'SPY' ? 600 : 200, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
    fetchSplitFactor: async () => 1,
    ...overrides,
  };
  return Object.assign(deps, { writtenSnapshots, writtenHoldings });
}

test('formatNewYorkDate converts UTC late-evening timestamps to NY date', () => {
  // 2026-12-04T02:00:00Z is 2026-12-03 21:00 EST
  assert.equal(formatNewYorkDate(new Date('2026-12-04T02:00:00Z')), '2026-12-03');
});

test('resolveLatestTradingDate formats SPY regularMarketTime in NY timezone and rejects missing timestamp', async () => {
  const date = await resolveLatestTradingDate(async () => ({
    price: 600,
    regularMarketTime: new Date('2026-12-03T21:00:00Z'),
  }));
  assert.equal(date, '2026-12-03');

  await assert.rejects(
    () => resolveLatestTradingDate(async () => ({ price: 600, regularMarketTime: null })),
    /regularMarketTime/i,
  );
});

test('cron skips entire run on US market holiday when SPY date != today NY', async () => {
  const deps = makeMockDeps({
    fetchQuote: async () => ({ price: 600, regularMarketTime: new Date('2026-12-02T21:00:00Z') }),
  });
  const res = await runDailySnapshotCron(deps, { now: new Date('2026-12-03T21:30:00Z') });
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'market_closed');
  assert.equal(Object.keys(deps.writtenSnapshots).length, 0);
});

test('cron force=true writes to latestTradingDate and isolates per-user failures', async () => {
  const perUserSnapshots: Record<string, Record<string, PortfolioSnapshot>> = {};
  const deps = makeMockDeps({
    listUserIds: async () => ['u_fail', 'u_ok', 'u_empty'],
    getHoldings: async (uid) => {
      if (uid === 'u_fail') throw new Error('Firestore read failed');
      if (uid === 'u_empty') return [];
      return [{ ticker: 'AAPL', shares: 10, averagePrice: 180 }];
    },
    getCashBalance: async (uid) => (uid === 'u_empty' ? 0 : 500),
    getSnapshotByDate: async (uid, date) => perUserSnapshots[uid]?.[date] ?? null,
    saveSnapshot: async (uid, snap) => {
      perUserSnapshots[uid] ??= {};
      perUserSnapshots[uid][snap.date] = snap;
    },
    fetchQuote: async (ticker) => ({
      price: ticker === 'SPY' ? 600 : 200,
      regularMarketTime: new Date('2026-12-02T21:00:00Z'),
    }),
  });

  const res = await runDailySnapshotCron(deps, {
    force: true,
    now: new Date('2026-12-03T21:30:00Z'),
  });
  assert.equal(res.skipped, false);
  assert.equal(res.date, '2026-12-02');
  assert.equal(res.processed, 1);
  assert.equal(res.skippedUsers, 1);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].uid, 'u_fail');
  assert.match(res.errors[0].error, /Firestore read failed/);
  assert.equal(perUserSnapshots.u_ok['2026-12-02'].source, 'eod');
  assert.equal(perUserSnapshots.u_ok['2026-12-02'].totalValue, 2500);
});

test('manual capture does not overwrite an existing official eod snapshot', async () => {
  const existingEod: PortfolioSnapshot = {
    date: '2026-12-03',
    totalValue: 2500,
    stockValue: 2000,
    costBasis: 1800,
    cashBalance: 500,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: { AAPL: { shares: 10, price: 200, avgCost: 180 } },
    source: 'eod',
    snaptradeSynced: false,
    updatedAt: '2026-12-03T21:30:00Z',
  };
  const deps = makeMockDeps({
    getSnapshotByDate: async () => existingEod,
  });
  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'manual');
  assert.equal(res.status, 'already_recorded');
  assert.equal(Object.keys(deps.writtenSnapshots).length, 0);
});

test('eod capture overwrites an existing manual snapshot on the same date', async () => {
  const existingManual: PortfolioSnapshot = {
    date: '2026-12-03',
    totalValue: 2400,
    stockValue: 1900,
    costBasis: 1800,
    cashBalance: 500,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: { AAPL: { shares: 10, price: 190, avgCost: 180 } },
    source: 'manual',
    snaptradeSynced: false,
    updatedAt: '2026-12-03T18:00:00Z',
  };
  const deps = makeMockDeps({
    getSnapshotByDate: async () => existingManual,
  });
  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.source, 'eod');
  assert.equal(deps.writtenSnapshots['2026-12-03'].source, 'eod');
  assert.equal(deps.writtenSnapshots['2026-12-03'].totalValue, 2500);
});

test('same-day re-run diffs strictly against snapshot before targetDate (no self-diff)', async () => {
  const prevDay: PortfolioSnapshot = {
    date: '2026-12-02',
    totalValue: 2000,
    stockValue: 2000,
    costBasis: 1800,
    cashBalance: 0,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: { AAPL: { shares: 10, price: 200, avgCost: 180 } },
    source: 'eod',
    snaptradeSynced: false,
    updatedAt: '2026-12-02T21:30:00Z',
  };
  const deps = makeMockDeps({
    getHoldings: async () => [{ ticker: 'AAPL', shares: 15, averagePrice: 190 }],
    getCashBalance: async () => 0,
    getSnapshotByDate: async () => ({ ...prevDay, date: '2026-12-03', source: 'manual' }),
    getLatestSnapshotBefore: async (_uid, date) => {
      assert.equal(date, '2026-12-03');
      return prevDay;
    },
    fetchQuote: async () => ({ price: 210, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });
  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'manual');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.trades.length, 1);
  assert.equal(res.snapshot?.trades[0].sharesDelta, 5);
  assert.ok(Math.abs((res.snapshot?.dailyReturn ?? 0) - 0.05) < 1e-9);
});

test('full liquidation writes one terminal $0 snapshot; subsequent $0 day is skipped', async () => {
  const prevNonZero: PortfolioSnapshot = {
    date: '2026-12-02',
    totalValue: 2000,
    stockValue: 2000,
    costBasis: 1800,
    cashBalance: 0,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: { AAPL: { shares: 10, price: 200, avgCost: 180 } },
    source: 'eod',
    snaptradeSynced: false,
    updatedAt: '2026-12-02T21:30:00Z',
  };
  const deps1 = makeMockDeps({
    getHoldings: async () => [],
    getCashBalance: async () => 0,
    getLatestSnapshotBefore: async () => prevNonZero,
    fetchQuote: async () => ({ price: 205, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });
  const terminal = await captureUserSnapshot(deps1, 'u1', '2026-12-03', 'eod');
  assert.equal(terminal.status, 'captured');
  assert.equal(terminal.snapshot?.totalValue, 0);
  assert.equal(terminal.snapshot?.trades[0].side, 'sell');

  const deps2 = makeMockDeps({
    getHoldings: async () => [],
    getCashBalance: async () => 0,
    getLatestSnapshotBefore: async () => terminal.snapshot!,
  });
  const next = await captureUserSnapshot(deps2, 'u1', '2026-12-04', 'eod');
  assert.equal(next.status, 'skipped');
});

test('cash-only portfolio with zero holdings is captured rather than skipped', async () => {
  const deps = makeMockDeps({
    getHoldings: async () => [],
    getCashBalance: async () => 1500,
  });
  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'manual');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.totalValue, 1500);
  assert.equal(res.snapshot?.stockValue, 0);
  assert.equal(res.snapshot?.cashBalance, 1500);
});

test('SnapTrade sync updates holdings and lastSyncedAt and marks snaptradeSynced true', async () => {
  let syncedTimestamp: string | null = null;
  const deps = makeMockDeps({
    getHoldings: async () => [{ ticker: 'OLD', shares: 1, averagePrice: 10 }],
    getCashBalance: async () => 0,
    getSnaptradeSettings: async () => ({
      clientId: 'c', consumerKey: 'k', snaptradeUserId: 's', userSecret: 'sec',
      connectedAt: '', lastSyncedAt: null,
      accounts: [{ id: 'acc1', name: 'Main', brokerage: 'IBKR', authorizationId: 'a1' }],
    }),
    fetchSnaptradePositions: async () => [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }],
    updateSnaptradeLastSynced: async (_uid, ts) => { syncedTimestamp = ts; },
    fetchQuote: async () => ({ price: 420, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });

  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.snaptradeSynced, true);
  assert.deepEqual(deps.writtenHoldings.u1, [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }]);
  assert.ok(syncedTimestamp !== null);
  assert.equal(res.snapshot?.totalValue, 1680);
});

test('SnapTrade failure and single ticker quote failure degrade gracefully without NaN', async () => {
  let splitCheckedFor: string[] = [];
  const prev: PortfolioSnapshot = {
    date: '2026-12-02',
    totalValue: 3000,
    stockValue: 3000,
    costBasis: 2800,
    cashBalance: 0,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: {
      AAPL: { shares: 10, price: 200, avgCost: 180 },
      BAD: { shares: 10, price: 100, avgCost: 100 },
    },
    source: 'eod',
    snaptradeSynced: true,
    updatedAt: '2026-12-02T21:30:00Z',
  };
  const deps = makeMockDeps({
    getHoldings: async () => [
      { ticker: 'AAPL', shares: 10, averagePrice: 180 },
      { ticker: 'BAD', shares: 10, averagePrice: 100 },
    ],
    getCashBalance: async () => 0,
    getSnaptradeSettings: async () => ({
      clientId: 'c', consumerKey: 'k', snaptradeUserId: 's', userSecret: 'sec',
      connectedAt: '', lastSyncedAt: null,
      accounts: [{ id: 'acc1', name: 'Main', brokerage: 'IBKR', authorizationId: 'a1' }],
    }),
    fetchSnaptradePositions: async () => { throw new Error('SnapTrade 503'); },
    getLatestSnapshotBefore: async () => prev,
    fetchQuote: async (ticker) => {
      if (ticker === 'BAD') throw new Error('Quote failed');
      return { price: 210, regularMarketTime: new Date('2026-12-03T21:00:00Z') };
    },
    fetchSplitFactor: async (ticker) => { splitCheckedFor.push(ticker); return 1; },
  });
  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.snaptradeSynced, false);
  assert.equal(res.snapshot?.positions.BAD.price, 100);
  assert.equal(Number.isFinite(res.snapshot?.dailyReturn), true);
  assert.deepEqual(splitCheckedFor, []);
});

test('split check runs only for tickers present in both snapshots with changed share counts', async () => {
  const splitCheckedFor: string[] = [];
  const prev: PortfolioSnapshot = {
    date: '2026-12-02',
    totalValue: 13000,
    stockValue: 13000,
    costBasis: 7000,
    cashBalance: 0,
    netFlow: 0,
    dailyReturn: 0,
    trades: [],
    positions: {
      NVDA: { shares: 10, price: 1000, avgCost: 500 },
      DUST: { shares: 10, price: 100, avgCost: 100 },
      EXITED: { shares: 20, price: 100, avgCost: 100 },
    },
    source: 'eod',
    snaptradeSynced: false,
    updatedAt: '2026-12-02T21:30:00Z',
  };
  const deps = makeMockDeps({
    getHoldings: async () => [
      { ticker: 'NVDA', shares: 100, averagePrice: 50 },
      { ticker: 'DUST', shares: 10.00005, averagePrice: 100 },
      { ticker: 'NEW', shares: 5, averagePrice: 100 },
    ],
    getCashBalance: async () => 0,
    getLatestSnapshotBefore: async () => prev,
    fetchQuote: async (ticker) => {
      const priceMap: Record<string, number> = { NVDA: 102, DUST: 100, EXITED: 100, NEW: 100 };
      return { price: priceMap[ticker], regularMarketTime: new Date('2026-12-03T21:00:00Z') };
    },
    fetchSplitFactor: async (ticker, prevDate, targetDate) => {
      splitCheckedFor.push(ticker);
      assert.equal(prevDate, '2026-12-02');
      assert.equal(targetDate, '2026-12-03');
      return ticker === 'NVDA' ? 10 : 1;
    },
  });

  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.deepEqual(splitCheckedFor, ['NVDA']);
  assert.deepEqual(res.snapshot?.trades, [
    { ticker: 'EXITED', side: 'sell', sharesDelta: 20, price: 100 },
    { ticker: 'NEW', side: 'buy', sharesDelta: 5, price: 100 },
  ]);
});

test('computeSplitFactorFromEvents includes splits strictly in (prevDate, targetDate] and multiplies ratios', () => {
  const factor = computeSplitFactorFromEvents(
    [
      { date: new Date('2026-12-01T14:30:00Z'), numerator: 2, denominator: 1 }, // on prevDate -> excluded
      { date: new Date('2026-12-02T14:30:00Z'), numerator: 2, denominator: 1 }, // strictly after prevDate -> included
      { date: new Date('2026-12-03T14:30:00Z'), numerator: 5, denominator: 1 }, // on targetDate -> included
      { date: new Date('2026-12-04T14:30:00Z'), numerator: 3, denominator: 1 }, // after targetDate -> excluded
    ],
    '2026-12-01',
    '2026-12-03',
  );
  assert.equal(factor, 10);
});

test('normalizeSnaptradePositions normalizes slash-containing symbols to hyphens and aggregates across accounts', () => {
  const holdings = normalizeSnaptradePositions([
    [
      { symbol: { symbol: { raw_symbol: ' brk/b ' } }, units: 2, average_purchase_price: 400 },
      { symbol: { symbol: { symbol: 'BF/B' } }, units: 5, price: 42 },
    ],
    [
      { symbol: { symbol: { raw_symbol: 'BRK-B' } }, units: 3, average_purchase_price: 450 },
    ],
  ]);

  assert.deepEqual(holdings, [
    { ticker: 'BRK-B', shares: 5, averagePrice: 430 },
    { ticker: 'BF-B', shares: 5, averagePrice: 42 },
  ]);
});

test('replaceHoldings sanitizes slash-containing Firestore doc IDs and prunes stale docs cleanly', async () => {
  const store = new Map<string, { ticker: string; shares: number; averagePrice: number }>([
    ['BRK-B', { ticker: 'BRK-B', shares: 1, averagePrice: 390 }],
    ['OLD', { ticker: 'OLD', shares: 10, averagePrice: 50 }],
  ]);
  const operations: string[] = [];

  const fakeHoldingsCol = {
    async get() {
      return {
        docs: Array.from(store.entries()).map(([id, value]) => ({
          id,
          ref: { id },
          data: () => value,
        })),
      };
    },
    doc(id: string) {
      if (id.includes('/')) {
        throw new Error(`Invalid Firestore document ID containing "/": ${id}`);
      }
      return { id };
    },
  };

  const fakeDb = {
    collection(name: string) {
      assert.equal(name, 'users');
      return {
        doc(uid: string) {
          assert.equal(uid, 'u1');
          return {
            collection(sub: string) {
              assert.equal(sub, 'holdings');
              return fakeHoldingsCol;
            },
          };
        },
      };
    },
    batch() {
      const pending: Array<() => void> = [];
      return {
        delete(ref: { id: string }) {
          pending.push(() => {
            operations.push(`delete:${ref.id}`);
            store.delete(ref.id);
          });
        },
        set(ref: { id: string }, data: { ticker: string; shares: number; averagePrice: number }) {
          pending.push(() => {
            operations.push(`set:${ref.id}`);
            store.set(ref.id, data);
          });
        },
        async commit() {
          for (const fn of pending) fn();
        },
      };
    },
  } as unknown as Firestore;

  const deps = createProductionSnapshotDeps(fakeDb);
  await deps.replaceHoldings('u1', [
    { ticker: 'BRK/B', shares: 4, averagePrice: 420 },
    { ticker: 'AAPL', shares: 10, averagePrice: 200 },
  ]);

  assert.deepEqual(operations, ['delete:OLD', 'set:BRK-B', 'set:AAPL']);
  assert.deepEqual(Array.from(store.keys()).sort(), ['AAPL', 'BRK-B']);
  assert.equal(store.get('BRK-B')?.shares, 4);
  assert.equal(store.get('OLD'), undefined);
});

test('SnapTrade sync with cashSynced true persists cashBalance via saveCashBalance and records it in snapshot', async () => {
  const savedCashCalls: Array<{ uid: string; cashBalance: number; source: string }> = [];
  const deps = makeMockDeps({
    getCashBalance: async () => 500,
    getSnaptradeSettings: async () => ({
      clientId: 'c', consumerKey: 'k', snaptradeUserId: 's', userSecret: 'sec',
      connectedAt: '', lastSyncedAt: null,
      accounts: [{ id: 'acc1', name: 'Main', brokerage: 'IBKR', authorizationId: 'a1' }],
    }),
    fetchSnaptradeSync: async () => ({
      positions: [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }],
      cashBalance: 1250,
      cashSynced: true,
    }),
    saveCashBalance: async (uid, cashBalance, source) => {
      savedCashCalls.push({ uid, cashBalance, source });
    },
    fetchQuote: async () => ({ price: 420, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });

  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.snaptradeSynced, true);
  assert.deepEqual(savedCashCalls, [{ uid: 'u1', cashBalance: 1250, source: 'snaptrade' }]);
  assert.equal(res.snapshot?.cashBalance, 1250);
  assert.equal(res.snapshot?.stockValue, 1680);
  assert.equal(res.snapshot?.totalValue, 2930);
});

test('SnapTrade sync with cashSynced false preserves stored cashBalance and skips saveCashBalance', async () => {
  const savedCashCalls: Array<{ uid: string; cashBalance: number; source: string }> = [];
  const deps = makeMockDeps({
    getCashBalance: async () => 500,
    getSnaptradeSettings: async () => ({
      clientId: 'c', consumerKey: 'k', snaptradeUserId: 's', userSecret: 'sec',
      connectedAt: '', lastSyncedAt: null,
      accounts: [{ id: 'acc1', name: 'Main', brokerage: 'IBKR', authorizationId: 'a1' }],
    }),
    fetchSnaptradeSync: async () => ({
      positions: [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }],
      cashBalance: null,
      cashSynced: false,
    }),
    saveCashBalance: async (uid, cashBalance, source) => {
      savedCashCalls.push({ uid, cashBalance, source });
    },
    fetchQuote: async () => ({ price: 420, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });

  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(res.snapshot?.snaptradeSynced, true);
  assert.deepEqual(deps.writtenHoldings.u1, [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }]);
  assert.deepEqual(savedCashCalls, []);
  assert.equal(res.snapshot?.cashBalance, 500);
  assert.equal(res.snapshot?.stockValue, 1680);
  assert.equal(res.snapshot?.totalValue, 2180);
});

test('SnapTrade sync isolates saveCashBalance failure, keeping snaptradeSynced true and stored cashBalance', async () => {
  let getHoldingsCalled = false;
  const deps = makeMockDeps({
    getHoldings: async () => {
      getHoldingsCalled = true;
      return [{ ticker: 'OLD', shares: 1, averagePrice: 10 }];
    },
    getCashBalance: async () => 500,
    getSnaptradeSettings: async () => ({
      clientId: 'c', consumerKey: 'k', snaptradeUserId: 's', userSecret: 'sec',
      connectedAt: '', lastSyncedAt: null,
      accounts: [{ id: 'acc1', name: 'Main', brokerage: 'IBKR', authorizationId: 'a1' }],
    }),
    fetchSnaptradeSync: async () => ({
      positions: [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }],
      cashBalance: 1250,
      cashSynced: true,
    }),
    saveCashBalance: async () => {
      throw new Error('Firestore cash write failed');
    },
    fetchQuote: async () => ({ price: 420, regularMarketTime: new Date('2026-12-03T21:00:00Z') }),
  });

  const res = await captureUserSnapshot(deps, 'u1', '2026-12-03', 'eod');
  assert.equal(res.status, 'captured');
  assert.equal(getHoldingsCalled, false);
  assert.equal(res.snapshot?.snaptradeSynced, true);
  assert.deepEqual(deps.writtenHoldings.u1, [{ ticker: 'MSFT', shares: 4, averagePrice: 400 }]);
  assert.equal(res.snapshot?.cashBalance, 500);
  assert.equal(res.snapshot?.stockValue, 1680);
  assert.equal(res.snapshot?.totalValue, 2180);
});
