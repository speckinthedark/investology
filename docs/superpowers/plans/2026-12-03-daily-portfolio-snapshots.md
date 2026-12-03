# Daily Portfolio Snapshots & Benchmark Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically capture daily US-market End-of-Day portfolio snapshots via Firebase Admin + Cloud Scheduler and plot Time-Weighted Return against SPY and QQQ (`1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y`) with buy/sell markers on `PerformanceTab`.

**Architecture:** A new `server/` layer initializes `firebase-admin` against the named Firestore database (`ai-studio-630047b0-135f-480a-878f-3787b6bd1915`) and executes per-user EOD snapshot capture (SnapTrade sync → Yahoo Finance EOD quotes → split-adjusted share diff & TWR math → Firestore `users/{uid}/snapshots/{YYYY-MM-DD}`). Express exposes `/api/cron/snapshot` (Cloud Scheduler), `/api/snapshots/capture` (authenticated manual capture), and `/api/market/benchmarks` (SPY/QQQ daily closes), while the frontend subscribes to snapshots via `useSnapshots` and renders `PortfolioPerformanceChart` above the stat cards in `PerformanceTab`.

**Tech Stack:** TypeScript 5.8, React 19, Express 4, `firebase-admin`, Firebase Client SDK 12, `yahoo-finance2` v3, `snaptrade-typescript-sdk`, Recharts 3, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-03-daily-portfolio-snapshots-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-03-daily-portfolio-snapshots-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 with no config file).
- Privacy masking via `usePrivacy()` / `HIDDEN`: mask dollar amounts and share counts; never mask percentages or benchmark figures.
- All `toLocaleString` dollar formatting specifies both `minimumFractionDigits` and `maximumFractionDigits`.
- Snapshot document IDs are US/Eastern (`America/New_York`) trading dates (`YYYY-MM-DD`) derived from `SPY`'s `regularMarketTime`.
- Firestore database ID is `FIRESTORE_DATABASE_ID` env var, falling back to `firebase-applet-config.json`'s `firestoreDatabaseId` (`ai-studio-630047b0-135f-480a-878f-3787b6bd1915`), GCP project `gen-lang-client-0610398133`, region `us-west1`.
- Client Firestore rules allow owner reads on `users/{uid}/snapshots/{date}` and deny all client writes (`allow write: if false`).
- No individual position historical charts or synthetic 30-day lookback seeding.
- `npm run lint` (`tsc --noEmit`), `npm run build`, and `npx tsx --test tests/*.test.ts` must all pass.

## Review Focus

1. **Constant-time secret comparison with unequal lengths or missing env var**: `crypto.timingSafeEqual` throws `RangeError` on mismatched buffer lengths; `/api/cron/snapshot` must return `503` when `CRON_SECRET` is unset and `401` on any length/value mismatch without throwing `500` (pinned in Task 3).
2. **Same-day re-run self-diffing**: Re-running capture on the same `targetDate` must diff against the latest snapshot with `date < targetDate`, never against today's existing doc, or today's `trades` and `dailyReturn` get wiped to zero (pinned in Task 2).
3. **Mixed buy + sell day & floating-point share dust**: A day with simultaneous buys, sells, and `< 1e-4` SnapTrade float drift must record only real trades and compute exact combined `netFlow` (pinned in Task 1).
4. **Benchmark carry-forward & missing anchor**: When a snapshot date falls on a date missing from SPY/QQQ or predates available benchmark data, alignment must carry forward the last close `<= date` and emit `null` (never `NaN`/`Infinity`) when unavailable (pinned in Task 4).
5. **Partial ticker quote failure & partial SnapTrade failure**: A single failing Yahoo quote must fall back to prior snapshot price / `avgCost` (never `NaN`), and any SnapTrade account error must fall back to existing Firestore `holdings` with `snaptradeSynced: false` (pinned in Task 2).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared interfaces: `SnapshotTrade`, `SnapshotPosition`, `PortfolioSnapshot`, `BenchmarkRange`, `BenchmarkPoint`, `BenchmarksResponse` |
| `firestore.rules` | Add `match /snapshots/{date}` (`allow read: if isOwner(uid); allow write: if false;`) |
| `server/snapshotMath.ts` | Pure snapshot math: split adjustment, trade diffing, `netFlow`, `dailyReturn`, `totalValue`/`stockValue`/`costBasis` |
| `server/firebaseAdmin.ts` | Lazy `firebase-admin` init targeting named Firestore DB with graceful `null` fallback |
| `server/snapshots.ts` | Trading date resolution, holiday guard, per-user SnapTrade sync + Yahoo EOD quote fetch + idempotent snapshot write |
| `server/cronAuth.ts` | Constant-time `verifyCronSecret` helper and `getBenchmarkRangeStart` date helper |
| `server.ts` | Register `POST /api/cron/snapshot`, `POST /api/snapshots/capture`, `GET /api/market/benchmarks` |
| `Dockerfile` | Copy `server/` and `firebase-applet-config.json` into Stage 2 production image |
| `.env.example` | Document `CRON_SECRET` and optional `FIRESTORE_DATABASE_ID` |
| `docs/snapshot-cron-setup.md` | Step-by-step `gcloud` IAM, Cloud Run env, Cloud Scheduler, local ADC, and rules deploy guide |
| `src/lib/performanceMath.ts` | Window slicing (`1M`–`5Y`), anchored TWR compounding, SPY/QQQ alignment & normalization, period summary & max drawdown |
| `src/services/stockService.ts` | Add `fetchBenchmarks(range)` with in-memory session cache |
| `src/hooks/useSnapshots.ts` | Firestore `onSnapshot` listener for `users/{uid}/snapshots` + `captureSnapshot()` caller |
| `src/components/performance/PortfolioPerformanceChart.tsx` | Full-width benchmark comparison chart, trade markers, mode/range/series toggles, summary strip, cold-start states |
| `src/components/tabs/PerformanceTab.tsx` | Mount `PortfolioPerformanceChart` above existing stat cards |
| `src/App.tsx` | Wire `useSnapshots(user)` and pass props into `PerformanceTab` |

---

### Task 1: Shared Types, Firestore Rules & Snapshot Math

**Files:**
- Modify: `src/types.ts`
- Modify: `firestore.rules`
- Create: `server/snapshotMath.ts`
- Test: `tests/snapshotMath.test.ts`

**Interfaces:**
- Produces (`src/types.ts`):
  - `SnapshotTrade`, `SnapshotPosition`, `PortfolioSnapshot`, `BenchmarkRange`, `BenchmarkPoint`, `BenchmarksResponse`
- Produces (`server/snapshotMath.ts`):
  - `computeSnapshotMetrics(input: ComputeSnapshotInput): ComputeSnapshotResult` where:
    - `ComputeSnapshotInput = { prevSnapshot: PortfolioSnapshot | null; holdings: { ticker: string; shares: number; averagePrice: number }[]; prices: Record<string, number>; cashBalance: number; splitFactors?: Record<string, number> }`
    - `ComputeSnapshotResult = { totalValue: number; stockValue: number; costBasis: number; cashBalance: number; netFlow: number; dailyReturn: number; trades: SnapshotTrade[]; positions: Record<string, SnapshotPosition> }`

- [ ] **Step 1: Add snapshot and benchmark interfaces to `src/types.ts` and read-only rule to `firestore.rules`**

Add `SnapshotTrade`, `SnapshotPosition`, `PortfolioSnapshot`, `BenchmarkRange = '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y'`, `BenchmarkPoint = { date: string; close: number }`, and `BenchmarksResponse = { range: BenchmarkRange; spy: BenchmarkPoint[]; qqq: BenchmarkPoint[] }` to `src/types.ts` (matching Section 4 of the spec verbatim).

Add inside `match /users/{uid}` in `firestore.rules`:
```
match /snapshots/{date} {
  allow read: if isOwner(uid);
  allow write: if false;
}
```

- [ ] **Step 2: Write failing tests in `tests/snapshotMath.test.ts`**

```ts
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
  assert.equal(res.trades.length, 2);
  assert.deepEqual(
    res.trades.sort((a, b) => a.ticker.localeCompare(b.ticker)),
    [
      { ticker: 'AAPL', side: 'sell', sharesDelta: 5, price: 210 },
      { ticker: 'MSFT', side: 'buy', sharesDelta: 2, price: 400 },
    ],
  );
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx tsx --test tests/snapshotMath.test.ts`
Expected: FAIL with module not found (`../server/snapshotMath.ts`).

- [ ] **Step 4: Implement `computeSnapshotMetrics` in `server/snapshotMath.ts`**

Implement `computeSnapshotMetrics(input: ComputeSnapshotInput): ComputeSnapshotResult` using the spec's Section 4 equations:
- Threshold `SHARE_EPSILON = 1e-4` for trade detection and flow inclusion.
- Apply `splitFactors[ticker] ?? 1` to `prevPos.shares` before computing `delta = currShares - adjPrevShares`.
- For exited tickers not in `prices`, fall back to `prevPos.price / splitFactor`.
- For held tickers not in `prices`, fall back to `prevPos?.price / splitFactor` then `holding.averagePrice`.
- Compute `netFlow`, `dailyReturn = prevSnapshot && prevSnapshot.totalValue > 0 ? (totalValue - netFlow) / prevSnapshot.totalValue - 1 : 0`, and sort `trades` deterministically by ticker.

- [ ] **Step 5: Run tests and lint**

Run: `npx tsx --test tests/snapshotMath.test.ts && npm run lint`
Expected: All 7 tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 6: Commit**

```bash
git add src/types.ts firestore.rules server/snapshotMath.ts tests/snapshotMath.test.ts
git commit -m "feat: add snapshot types, firestore rules, and TWR snapshot math"
```

---

### Task 2: Firebase Admin Setup, Snapshot Runner & GCP Setup Docs

**Files:**
- Modify: `package.json`, `package-lock.json` (install `firebase-admin`)
- Modify: `Dockerfile`
- Modify: `.env.example`
- Create: `server/firebaseAdmin.ts`
- Create: `server/snapshots.ts`
- Create: `docs/snapshot-cron-setup.md`
- Test: `tests/snapshots.test.ts`

**Interfaces:**
- Consumes: `computeSnapshotMetrics` from `server/snapshotMath.ts`; `PortfolioSnapshot`, `Holding`, `SnaptradeSettings` from `src/types.ts`
- Produces (`server/firebaseAdmin.ts`):
  - `getAdminServices(): { db: Firestore; auth: Auth } | null`
- Produces (`server/snapshots.ts`):
  - `formatNewYorkDate(date: Date): string`
  - `resolveLatestTradingDate(fetchQuote): Promise<string>`
  - `captureUserSnapshot(deps: SnapshotDeps, uid: string, targetDate: string, source: 'eod' | 'manual'): Promise<CaptureUserResult>` where `CaptureUserResult = { status: 'captured' | 'already_recorded' | 'skipped'; reason?: string; snapshot?: PortfolioSnapshot }`
  - `runDailySnapshotCron(deps: SnapshotDeps, options?: { force?: boolean; now?: Date }): Promise<CronRunResult>`
  - `createProductionSnapshotDeps(db: Firestore): SnapshotDeps`

- [ ] **Step 1: Install `firebase-admin` and update `Dockerfile` & `.env.example`**

Run: `npm install firebase-admin`

Update Stage 2 of `Dockerfile` to copy `server/` and `firebase-applet-config.json`:
```dockerfile
COPY server.ts tsconfig.json firebase-applet-config.json ./
COPY server/ ./server/
```

Append `CRON_SECRET` and optional `FIRESTORE_DATABASE_ID` documentation to `.env.example`.

- [ ] **Step 2: Implement `server/firebaseAdmin.ts`**

Lazy singleton `getAdminServices(): { db: Firestore; auth: Auth } | null`:
- Reads `projectId` and `firestoreDatabaseId` from `process.env.FIREBASE_PROJECT_ID` / `process.env.FIRESTORE_DATABASE_ID`, falling back to `firebase-applet-config.json` read via `fs.readFileSync`.
- Calls `initializeApp({ projectId })` (using ADC on Cloud Run or `GOOGLE_APPLICATION_CREDENTIALS` locally) only if `getApps().length === 0`.
- Returns `{ db: getFirestore(app, databaseId), auth: getAuth(app) }`.
- Catches initialization errors and returns `null` (logging once) so local dev without GCP credentials still boots the app.

- [ ] **Step 3: Write failing tests in `tests/snapshots.test.ts`**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNewYorkDate,
  captureUserSnapshot,
  runDailySnapshotCron,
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

test('cron skips entire run on US market holiday when SPY date != today NY', async () => {
  const deps = makeMockDeps({
    fetchQuote: async () => ({ price: 600, regularMarketTime: new Date('2026-12-02T21:00:00Z') }),
  });
  const res = await runDailySnapshotCron(deps, { now: new Date('2026-12-03T21:30:00Z') });
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'market_closed');
  assert.equal(Object.keys(deps.writtenSnapshots).length, 0);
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
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx tsx --test tests/snapshots.test.ts`
Expected: FAIL with module not found (`../server/snapshots.ts`).

- [ ] **Step 5: Implement `server/snapshots.ts`**

Implement `formatNewYorkDate`, `resolveLatestTradingDate`, `captureUserSnapshot`, `runDailySnapshotCron`, and `createProductionSnapshotDeps(db)`:
- `formatNewYorkDate`: uses `Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })`.
- Only queries `fetchSplitFactor(ticker, prevDate, targetDate)` for tickers where both `prevShares > 0` and `currShares > 0` and `Math.abs(currShares - prevShares) > 1e-4`.
- Production `fetchSplitFactor`: calls `yahooFinance.chart(ticker, { period1: prevDate, period2: nextDay, events: 'split' })` and multiplies `numerator / denominator` for any split strictly after `prevDate` and `<= targetDate` (returns `1` on error or no splits).
- Production `getLatestSnapshotBefore(uid, targetDate)`: Firestore query `collection('users', uid, 'snapshots').where('date', '<', targetDate).orderBy('date', 'desc').limit(1)`.
- `runDailySnapshotCron`: resolves `latestTradingDate` from SPY, guards holiday (`latestTradingDate !== todayNY && !force`), runs `captureUserSnapshot` per user inside `try/catch`, and returns `{ date, skipped, reason?, processed, skippedUsers, errors }`.

- [ ] **Step 6: Write `docs/snapshot-cron-setup.md`**

Include exact copy-pasteable `gcloud` commands for project `gen-lang-client-0610398133` (`us-west1`):
1. Grant `roles/datastore.user` to `167678375363-compute@developer.gserviceaccount.com`.
2. Generate `CRON_SECRET` and set on Cloud Run service `stockpulse-tracker`.
3. Create Cloud Scheduler HTTP job `daily-portfolio-snapshot` (`30 16 * * 1-5`, `America/New_York`, `POST https://<cloud-run-url>/api/cron/snapshot` with `Authorization: Bearer <CRON_SECRET>`).
4. Local development setup (`gcloud auth application-default login` or `GOOGLE_APPLICATION_CREDENTIALS`) and manual test `curl`.
5. Deploying updated `firestore.rules`.

- [ ] **Step 7: Run tests and lint**

Run: `npx tsx --test tests/snapshotMath.test.ts tests/snapshots.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json Dockerfile .env.example server/firebaseAdmin.ts server/snapshots.ts docs/snapshot-cron-setup.md tests/snapshots.test.ts
git commit -m "feat: add firebase-admin snapshot runner and Cloud Scheduler setup guide"
```

---

### Task 3: Express Endpoints (`/api/cron/snapshot`, `/api/snapshots/capture`, `/api/market/benchmarks`)

**Files:**
- Create: `server/cronAuth.ts`
- Modify: `server.ts`
- Test: `tests/cronAuth.test.ts`

**Interfaces:**
- Consumes: `getAdminServices` from `server/firebaseAdmin.ts`; `createProductionSnapshotDeps`, `captureUserSnapshot`, `runDailySnapshotCron`, `resolveLatestTradingDate`, `formatNewYorkDate` from `server/snapshots.ts`; `BenchmarkRange` from `src/types.ts`
- Produces (`server/cronAuth.ts`):
  - `verifyCronSecret(authHeader: string | undefined, expectedSecret: string | undefined): { ok: boolean; status: 200 | 401 | 503; error?: string }`
  - `isBenchmarkRange(value: string): value is BenchmarkRange`
  - `getBenchmarkRangeStart(range: BenchmarkRange, now?: Date): string` (returns `YYYY-MM-DD` with a 10-day buffer before range start so anchor carry-forward always has a prior trading day)
- Produces (HTTP routes in `server.ts`):
  - `POST /api/cron/snapshot`
  - `POST /api/snapshots/capture`
  - `GET /api/market/benchmarks?range=1M|3M|6M|YTD|1Y|5Y`

- [ ] **Step 1: Write failing tests in `tests/cronAuth.test.ts`**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyCronSecret, isBenchmarkRange, getBenchmarkRangeStart } from '../server/cronAuth.ts';

test('verifyCronSecret returns 503 when CRON_SECRET is unset', () => {
  const res = verifyCronSecret('Bearer abc', undefined);
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
});

test('verifyCronSecret rejects missing header or unequal length without throwing', () => {
  assert.equal(verifyCronSecret(undefined, 'supersecret').status, 401);
  assert.equal(verifyCronSecret('Bearer short', 'supersecret').status, 401);
  assert.equal(verifyCronSecret('Basic supersecret', 'supersecret').status, 401);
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
});

test('getBenchmarkRangeStart computes buffered start dates for YTD and 1Y', () => {
  const now = new Date('2026-12-03T18:00:00Z');
  assert.equal(getBenchmarkRangeStart('YTD', now), '2025-12-22');
  assert.equal(getBenchmarkRangeStart('1Y', now), '2025-11-23');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/cronAuth.test.ts`
Expected: FAIL with module not found (`../server/cronAuth.ts`).

- [ ] **Step 3: Implement `server/cronAuth.ts`**

Use `crypto.timingSafeEqual` after verifying `Buffer.byteLength(provided) === Buffer.byteLength(expected)` so length mismatches return `401` cleanly without throwing.

- [ ] **Step 4: Register the 3 routes in `server.ts`**

Register in `server.ts` next to `/api/market/sp500-ytd` (well above the Vite/SPA catch-all):
- `GET /api/market/benchmarks`: validates `range` (`400` if invalid), calls `yahooFinance.chart('SPY', ...)` and `yahooFinance.chart('QQQ', ...)` in parallel with `interval: '1d'` from `getBenchmarkRangeStart(range)`, maps valid quotes to `{ date: formatNewYorkDate(q.date), close: q.close }` deduplicated by date in ascending order, returns `{ range, spy, qqq }`.
- `POST /api/cron/snapshot`: checks `verifyCronSecret(req.headers.authorization, process.env.CRON_SECRET)`, checks `getAdminServices()` (`503` if null), runs `runDailySnapshotCron(createProductionSnapshotDeps(admin.db), { force: Boolean(req.body?.force) })`.
- `POST /api/snapshots/capture`: checks `getAdminServices()` (`503` if null), extracts `Bearer <idToken>` from `Authorization` header, verifies via `admin.auth.verifyIdToken(token)` (`401` on failure), resolves `latestTradingDate`, and runs `captureUserSnapshot(deps, decoded.uid, latestTradingDate, 'manual')`.

- [ ] **Step 5: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 6: Commit**

```bash
git add server/cronAuth.ts server.ts tests/cronAuth.test.ts
git commit -m "feat: add snapshot cron, manual capture, and benchmarks API routes"
```

---

### Task 4: Frontend Performance Math, Benchmarks Client & `useSnapshots` Hook

**Files:**
- Create: `src/lib/performanceMath.ts`
- Modify: `src/services/stockService.ts`
- Create: `src/hooks/useSnapshots.ts`
- Test: `tests/performanceMath.test.ts`

**Interfaces:**
- Consumes: `PortfolioSnapshot`, `BenchmarkRange`, `BenchmarkPoint`, `BenchmarksResponse`, `SnapshotTrade` from `src/types.ts`
- Produces (`src/lib/performanceMath.ts`):
  - `ChartDataPoint = { date: string; portfolioPct: number; spyPct: number | null; qqqPct: number | null; totalValue: number; costBasis: number; trades: SnapshotTrade[]; tradeKind: 'buy' | 'sell' | 'both' | null }`
  - `PeriodSummary = { periodReturnPct: number; spyReturnPct: number | null; qqqReturnPct: number | null; alphaVsSpy: number | null; alphaVsQqq: number | null; maxDrawdownPct: number; recordedDays: number; anchorDate: string | null }`
  - `buildPerformanceSeries(snapshots: PortfolioSnapshot[], benchmarks: { spy: BenchmarkPoint[]; qqq: BenchmarkPoint[] } | null, range: BenchmarkRange, now?: Date): { points: ChartDataPoint[]; summary: PeriodSummary }`
- Produces (`src/services/stockService.ts`):
  - `fetchBenchmarks(range: BenchmarkRange): Promise<BenchmarksResponse>`
- Produces (`src/hooks/useSnapshots.ts`):
  - `useSnapshots(user: User | null): { snapshots: PortfolioSnapshot[]; isLoading: boolean; isCapturing: boolean; captureSnapshot: () => Promise<void> }`

- [ ] **Step 1: Write failing tests in `tests/performanceMath.test.ts`**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPerformanceSeries } from '../src/lib/performanceMath.ts';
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

  const single = buildPerformanceSeries([snap('2026-12-03', 5000, 0)], null, '1M', new Date('2026-12-03T18:00:00Z'));
  assert.equal(single.points.length, 1);
  assert.equal(single.summary.maxDrawdownPct, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/performanceMath.test.ts`
Expected: FAIL with module not found (`../src/lib/performanceMath.ts`).

- [ ] **Step 3: Implement `src/lib/performanceMath.ts`**

Implement `buildPerformanceSeries`:
- Window cutoff: `1M` (-30d), `3M` (-90d), `6M` (-180d), `YTD` (Jan 1 of `now.getUTCFullYear()`), `1Y` (-365d), `5Y` (-1825d).
- Slice snapshots with `date >= cutoffDate`; if fewer than 2 snapshots fall in range but total snapshots >= 1, keep the filtered slice as-is (do not pull in out-of-window points except if filtered is empty and `snapshots.length > 0`, show nothing for that window or keep latest point).
- Anchor index `0` at `cumFactor = 1` (`0%`); for `i >= 1`, `cumFactor *= (1 + snapshots[i].dailyReturn)`, `portfolioPct = (cumFactor - 1) * 100`.
- Track running `peakFactor` to compute `maxDrawdownPct = min((cumFactor / peakFactor - 1) * 100)` (always `<= 0`).
- Carry-forward lookup helper: finds last `BenchmarkPoint` with `point.date <= targetDate`. Anchor close is the lookup at `points[0].date`; if null or `<= 0`, all points for that benchmark emit `null`.

- [ ] **Step 4: Add `fetchBenchmarks` to `src/services/stockService.ts` and create `src/hooks/useSnapshots.ts`**

- `fetchBenchmarks(range)` caches responses in a module-level `Map<BenchmarkRange, BenchmarksResponse>` and fetches `/api/market/benchmarks?range=${range}`.
- `useSnapshots(user)` listens to `query(collection(db, 'users', user.uid, 'snapshots'), orderBy('date', 'asc'))` via `onSnapshot`. `captureSnapshot()` calls `await user.getIdToken()`, `POST /api/snapshots/capture` with `Authorization: Bearer <token>`, and shows Sonner toasts for `'captured'` (`Snapshot saved for <date>`), `'already_recorded'` (`Official market close (<date>) already recorded`), `'skipped'`, or HTTP error.

- [ ] **Step 5: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 6: Commit**

```bash
git add src/lib/performanceMath.ts src/services/stockService.ts src/hooks/useSnapshots.ts tests/performanceMath.test.ts
git commit -m "feat: add performance TWR math, benchmarks client, and useSnapshots hook"
```

---

### Task 5: `PortfolioPerformanceChart` UI & `PerformanceTab` Integration

**Files:**
- Create: `src/components/performance/PortfolioPerformanceChart.tsx`
- Modify: `src/components/tabs/PerformanceTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `useSnapshots` from `src/hooks/useSnapshots.ts`; `fetchBenchmarks` from `src/services/stockService.ts`; `buildPerformanceSeries` from `src/lib/performanceMath.ts`; `usePrivacy`, `HIDDEN` from `src/contexts/PrivacyContext.tsx`
- Produces (`PortfolioPerformanceChart.tsx`):
  - `Props = { snapshots: PortfolioSnapshot[]; isLoading: boolean; isCapturing: boolean; onCaptureSnapshot: () => Promise<void> }`

- [ ] **Step 1: Implement `src/components/performance/PortfolioPerformanceChart.tsx`**

Build the full-width card matching Section 6 of the spec:
- Header: title (`Portfolio Performance`), recorded span badge (`Since <anchorDate> · <N>d`), mode toggle (`Return %` | `Value $`), and range selector pills (`1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y`; default `1M`).
- Period summary strip (4 metrics with `tabular-nums`): `Period Return`, `vs SPY` (alpha), `vs QQQ` (alpha), `Max Drawdown`.
- Series toggle bar: `Portfolio` badge (`#a78bfa`), toggleable `SPY` (`#60a5fa`), `QQQ` (`#2dd4bf`), `Trades` (on by default), and `[↻ Snapshot Now]` button wired to `onCaptureSnapshot`.
- Recharts `ComposedChart` (`height={280}`):
  - `Return %` mode: `ReferenceLine y={0}`, solid `#a78bfa` Portfolio `Line` with custom SVG `dot` renderer for trade days (`buy` → emerald upward triangle `#34d399`, `sell` → rose downward triangle `#fb7185`, `both` → amber diamond `#fbbf24`; normal days return `null`), dashed `#60a5fa` SPY `Line`, dashed `#2dd4bf` QQQ `Line`.
  - `Value $` mode: gradient `Area` for `totalValue` (`#a78bfa`) with trade marker dots + dashed `#52525b` `costBasis` `Line`; Y-axis labels masked when `isHidden` is true.
  - Custom `Tooltip` displaying formatted date, return/value rows (respecting `usePrivacy()` / `HIDDEN`), and trade list (`BUY +10 NVDA`, `SELL -5 AAPL` — share counts masked when `isHidden` is true).
- Cold-start states:
  - Loading skeleton while `isLoading`.
  - `snapshots.length === 0`: empty state explaining daily EOD snapshots + primary `Capture First Snapshot` button.
  - `snapshots.length === 1`: displays Day 1 date & total value (masked if hidden), note that the comparison curve activates after the next trading day's close, and `Refresh Today's Snapshot` button.

- [ ] **Step 2: Wire `PortfolioPerformanceChart` into `PerformanceTab.tsx` and `App.tsx`**

- In `src/App.tsx`: invoke `const { snapshots, isLoading: isSnapshotsLoading, isCapturing: isCapturingSnapshot, captureSnapshot } = useSnapshots(user);` and pass those 4 props to `<PerformanceTab />`.
- In `src/components/tabs/PerformanceTab.tsx`: extend `Props` with those 4 props and render `<PortfolioPerformanceChart />` at the top of the `flex flex-col gap-6` container above the 5 stat cards.

- [ ] **Step 3: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All unit tests PASS, `tsc --noEmit` exits 0, and `vite build` succeeds cleanly.

- [ ] **Step 4: Commit**

```bash
git add src/components/performance/PortfolioPerformanceChart.tsx src/components/tabs/PerformanceTab.tsx src/App.tsx
git commit -m "feat: render daily portfolio benchmark chart with trade markers on PerformanceTab"
```
