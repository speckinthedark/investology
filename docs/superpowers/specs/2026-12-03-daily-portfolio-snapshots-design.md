# Daily Portfolio Snapshots & Benchmark Performance — Design Spec

**Date:** 2026-12-03  
**Phase:** Phase 1 of 3 (Daily Snapshots & Performance Equity Curve)  
**Status:** Draft (pending approval)

---

## 1. Intent & Why

StockPulse currently has no reliable way to view portfolio performance across days. An earlier transaction-replay chart was removed (see `2026-06-03-performance-tab-revamp-design.md`) because SnapTrade syncing replaces the transaction log with current positions dated today rather than preserving historical fills.

This design introduces authoritative **daily End-of-Day (EOD) portfolio snapshots** captured automatically on the server and persisted per user in Firestore, powering a portfolio-level performance comparison against **SPY** and **QQQ** across `1M`, `3M`, `6M`, `YTD`, `1Y`, and `5Y`, with visual highlights on dates when shares were bought or sold.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Automatically capture one EOD portfolio snapshot per user on every US market trading day via **Google Cloud Scheduler → Cloud Run** using `firebase-admin`.
- Support on-demand snapshot capture for the signed-in user (`POST /api/snapshots/capture`) so Day 1 can be recorded immediately and local development can be tested without waiting for market close.
- Plot **Portfolio Return (Time-Weighted Return %)** against **SPY** and **QQQ** across `1M`, `3M`, `6M`, `YTD`, `1Y`, and `5Y`, plus a toggle to view **Portfolio Value ($)**.
- Highlight dates where shares were bought or sold directly on the portfolio curve, with hover details showing ticker and share delta.
- Respect global privacy masking (`usePrivacy` / `HIDDEN` masks dollar amounts and share counts, never percentages or benchmark figures).

### Non-Goals
- **No individual position historical tracking or technical charts** — the user uses TradingView for individual stock technicals. Position share counts stored inside each snapshot are an internal mechanism solely for computing cash-flow-adjusted returns and detecting buy/sell dates.
- **No synthetic 30-day lookback seeding** *(our call)* — start strictly clean from the first real snapshot so no approximate/unverified holdings pollute the curve. Ranges longer than recorded history anchor to the first available snapshot and clearly display the recorded span.
- **No SnapTrade cash-balance syncing in Phase 1** *(our call)* — snapshots read `users/{uid}/settings/portfolio.cashBalance`; brokerage cash sync is deferred to Phase 3.
- **No changes to Overview, Transactions, Research, or KPI header** — those belong to Phase 2.

### Anti-Goals
- Never display a cash deposit, withdrawal, or new brokerage buy as a fake return spike on the `%` comparison curve.
- Never split one US market session across two dates due to non-US user timezones (IST/AEST/UTC), and never write duplicate snapshots on US market holidays.
- Never abort the entire cron run because one user's SnapTrade credentials or one ticker quote failed.

---

## 3. Approaches Considered

### Approach A: Client-Side Snapshots + Automatic Gap Backfill
Whenever the user opens the app and prices load, the browser upserts today's snapshot and backfills any missed trading days using the last snapshot's holdings × Yahoo Finance daily closes.
- **Tradeoff:** Zero GCP setup and works automatically in local dev, but if the user trades on their broker and doesn't open the app for several days, the trade marker lands on the next visit date rather than the actual trade day, and intraday quotes aren't official EOD closes.

### Approach B: Automated Server-Side Daily Cron (Cloud Scheduler + Firebase Admin) — **Chosen**
Add `firebase-admin` to the Express server and expose a secret-authenticated `POST /api/cron/snapshot` endpoint triggered by Google Cloud Scheduler every weekday at 4:30 PM `America/New_York`. For each user, the server syncs SnapTrade positions (if connected), fetches official EOD closes from Yahoo Finance, diffs against the prior snapshot to detect exact buy/sell dates and cash-flow-adjusted daily return, and writes `users/{uid}/snapshots/{YYYY-MM-DD}`.
- **Tradeoff:** Requires `firebase-admin` dependency, IAM grant (`roles/datastore.user`) on the Cloud Run service account, a `CRON_SECRET` env var, and a Cloud Scheduler job. Chosen because it delivers exact EOD closes and exact trade-day markers even when the app isn't opened for weeks.

---

## 4. Data Model & Math

### Firestore Document: `users/{uid}/snapshots/{YYYY-MM-DD}`
Document ID is the **US/Eastern (`America/New_York`) trading date** (`YYYY-MM-DD`).

```ts
export interface SnapshotTrade {
  ticker: string;
  side: 'buy' | 'sell';
  sharesDelta: number;      // always positive
  price: number;            // EOD close price on snapshot date
}

export interface SnapshotPosition {
  shares: number;
  price: number;            // EOD close price on snapshot date
  avgCost: number;
}

export interface PortfolioSnapshot {
  date: string;                                  // "YYYY-MM-DD" (America/New_York)
  totalValue: number;                            // stockValue + cashBalance (USD)
  stockValue: number;                            // sum(shares * price)
  costBasis: number;                             // sum(shares * avgCost)
  cashBalance: number;                           // USD cash from settings/portfolio
  netFlow: number;                               // external capital flow vs prior snapshot
  dailyReturn: number;                           // decimal return vs prior snapshot (e.g. 0.0142 = +1.42%)
  trades: SnapshotTrade[];                       // share-count diffs vs prior snapshot
  positions: Record<string, SnapshotPosition>;   // internal state for next-day diff & netFlow
  source: 'eod' | 'manual';
  snaptradeSynced: boolean;                      // true if SnapTrade sync succeeded on this run
  updatedAt: string;                             // ISO timestamp
}
```

### Cash-Flow-Adjusted Daily Return (TWR), Split Handling & Trade Detection
Given previous snapshot $t-1$ and current snapshot $t$:

1. **Stock split adjustment *(our call)*:**
   Before diffing shares, check only the tickers whose raw share count changed (`|shares_t - shares_{t-1}| > 1e-4` and both `shares_{t-1} > 0` and `shares_t > 0`) for Yahoo Finance split events in `(prevDate, targetDate]` via `yahooFinance.chart(ticker, { period1: prevDate, period2: nextDay, events: 'split' })`.
   - Zero extra API calls on days when no shares change.
   - If one or more split events occurred with combined factor $k = \prod (\text{numerator}/\text{denominator})$, adjust the prior baseline in memory before diffing: `adjPrevShares = prevShares * k`, `adjPrevPrice = prevPrice / k`, `adjPrevAvgCost = prevAvgCost / k`.
   - This prevents stock splits from generating fake buy/sell markers or corrupting compounded TWR with a permanent cliff (e.g. `-90%` on a 10-for-1 split).

2. **Trade detection (ignoring floating-point noise $< 10^{-4}$ shares):**
   For every ticker in $\text{keys}(\text{positions}_{t-1}) \cup \text{keys}(\text{positions}_t)$:
   - $\Delta s_i = \text{shares}_{i,t} - \text{adjPrevShares}_{i}$
   - If $\Delta s_i > 10^{-4}$ → record `{ ticker, side: 'buy', sharesDelta: Δs_i, price: P_{i,t} }`
   - If $\Delta s_i < -10^{-4}$ → record `{ ticker, side: 'sell', sharesDelta: |Δs_i|, price: P_{i,t} }`
   - For exited tickers ($\text{shares}_{i,t} = 0$), fetch $P_{i,t}$ on day $t$ so the exit flow is valued at day $t$'s close (fall back to $P_{i,t-1}$ if quote fails).
   - On the very first snapshot (no $t-1$), `trades = []`, `netFlow = 0`, `dailyReturn = 0`.

3. **External net flow $F_t$ and daily return $r_t$:**
   $$F_t = \sum_i (\text{shares}_{i,t} - \text{adjPrevShares}_{i}) \cdot P_{i,t} + (\text{cash}_t - \text{cash}_{t-1})$$
   $$r_t = \begin{cases} \dfrac{V_t - F_t}{V_{t-1}} - 1 & \text{if } V_{t-1} > 0 \\ 0 & \text{otherwise} \end{cases}$$
   This formula handles both tracked cash (a cash-funded buy has $+\Delta s \cdot P$ offset by $-\Delta\text{cash}$, yielding $F_t = 0$) and untracked brokerage cash under SnapTrade (a new buy shows $F_t = +\Delta s \cdot P$, stripping out the external deposit so $r_t$ reflects pure market performance).

4. **Cumulative TWR over a window $[t_0, \dots, t_k]$:**
   - Anchor $t_0$ at $0\%$.
   - For $j = 1 \dots k$: $\text{TWR}_j = \left(\prod_{m=1}^{j} (1 + r_m)\right) - 1$.

### Firestore Security Rules (`firestore.rules`)
Client reads only; server writes via Firebase Admin SDK (which bypasses rules):

```
match /snapshots/{date} {
  allow read: if isOwner(uid);
  allow write: if false;
}
```

---

## 5. Backend Architecture

### New Server Modules
Extract server-side Firebase Admin and snapshot logic into a `server/` folder (copied into Stage 2 of `Dockerfile`):
- `server/firebaseAdmin.ts` — Lazy singleton initializing `firebase-admin` against project `gen-lang-client-0610398133` and named Firestore database `FIRESTORE_DATABASE_ID` (defaulting to `firebase-applet-config.json`'s `firestoreDatabaseId`, which is `ai-studio-630047b0-135f-480a-878f-3787b6bd1915`). Uses Application Default Credentials (ADC) in Cloud Run and `GOOGLE_APPLICATION_CREDENTIALS` / `gcloud auth application-default login` locally. Fails gracefully (returns `null` instead of crashing server startup) if credentials are absent.
- `server/snapshots.ts` — Shared snapshot runner used by both the cron endpoint and the manual capture endpoint:
  - **Trading date resolution & holiday guard *(our call)*:** Both endpoints derive `latestTradingDate` from `yahooFinance.quote('SPY').regularMarketTime` formatted in `America/New_York` (`YYYY-MM-DD`).
    - On **cron** (`POST /api/cron/snapshot`): if `latestTradingDate !== todayInNewYork` (US market holiday or weekend) and `force !== true`, skip the entire run with `{ skipped: true, reason: 'market_closed' }`.
    - On **manual capture** (`POST /api/snapshots/capture`): always write to `targetDate = latestTradingDate` (so weekend/holiday clicks never create bogus Saturday/Sunday/holiday docs, while still allowing Day 1 capture on a weekend using Friday's market date). If an official `source: 'eod'` snapshot already exists for `targetDate`, do not overwrite it — return `{ status: 'already_recorded', snapshot }` and toast a clear message to the user. If no doc exists or the existing doc has `source: 'manual'`, upsert it with `source: 'manual'`.
  - **Per-user isolation:** Iterates all documents in `users/` using per-user try/catch isolation.
  - **Holdings source & full-liquidation handling *(our call)*:**
    - If `users/{uid}/settings/snaptrade` has credentials and `accounts.length > 0`, calls SnapTrade `getUserAccountPositions` across all accounts. If all account calls succeed, updates `users/{uid}/holdings` (without wiping `transactions`) and `lastSyncedAt`. If any account call throws, logs the error and falls back to the user's existing `users/{uid}/holdings` (`snaptradeSynced: false`).
    - Otherwise reads `users/{uid}/holdings` directly.
    - **Zero-value rule:** Skip users with zero holdings and zero cash **only if** they have no prior snapshot or their latest prior snapshot already had `totalValue === 0`. If their latest prior snapshot had `totalValue > 0` and they are now at `$0` (full liquidation), write a terminal `$0` snapshot on `targetDate` so final `sell` markers and the closing day's return are recorded accurately; subsequent `$0` days are skipped until they re-enter.
  - **Quote fetching:** Deduplicates tickers across holdings + any exited tickers from the prior snapshot, fetches EOD prices via `yahooFinance.quote()` with per-ticker error isolation (falling back to prior snapshot price or `avgCost` if a single quote fails).
  - **Idempotent upsert:** Reads the latest snapshot with `date < targetDate` (so re-running on the same date cleanly overwrites today's doc without self-diffing against itself).

### New Express API Routes (`server.ts`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/cron/snapshot` | `Authorization: Bearer <CRON_SECRET>` (constant-time compare) | Triggered by Cloud Scheduler weekdays at 16:30 `America/New_York`. Optional body `{ force?: boolean }` for manual testing. Returns `{ date, processed, skipped, errors }`. |
| `POST` | `/api/snapshots/capture` | `Authorization: Bearer <Firebase ID Token>` verified via `adminAuth.verifyIdToken()` | Captures/refreshes the snapshot for `latestTradingDate` (`source: 'manual'`) for the authenticated user without overwriting an existing `source: 'eod'` snapshot. |
| `GET` | `/api/market/benchmarks` | None (public market data) | Query `?range=1M\|3M\|6M\|YTD\|1Y\|5Y`. Fetches `SPY` and `QQQ` daily closes via `yahooFinance.chart()` in parallel and returns `{ range, spy: { date, close }[], qqq: { date, close }[] }`. |

*(Route placement: register all new routes cleanly alongside existing `/api/market/*` and `/api/snaptrade/*` routes, well above the Vite/SPA catch-all.)*

---

## 6. Frontend UI Design (`PerformanceTab.tsx`)

### New Data Layer
- `src/hooks/useSnapshots.ts` — Subscribes to `users/{uid}/snapshots` ordered by `date asc` via Firestore `onSnapshot`, exposes `{ snapshots, isLoading, isCapturing, captureSnapshot }`. `captureSnapshot()` grabs `await user.getIdToken()` and calls `POST /api/snapshots/capture`.
- `fetchBenchmarks(range)` in `src/services/stockService.ts` — Calls `GET /api/market/benchmarks?range=...` with simple in-memory caching per range during the session.
- `src/lib/performanceMath.ts` — Pure functions for slicing snapshots to `1M | 3M | 6M | YTD | 1Y | 5Y`, computing anchored cumulative TWR %, aligning `SPY` and `QQQ` closes to each snapshot date (carry-forward last close on or before date), normalizing benchmarks to `0%` on the window's anchor date, and computing period summary stats (Period Return %, Alpha vs SPY, Alpha vs QQQ, Max Drawdown).

### New Component: `src/components/performance/PortfolioPerformanceChart.tsx`
Placed as a full-width card **above** the existing 5 stat cards in [PerformanceTab.tsx](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/src/components/tabs/PerformanceTab.tsx):

```
┌───────────────────────────────────────────────────────────────────────────┐
│ PORTFOLIO PERFORMANCE                          [Return % | Value $]       │
│ vs. Benchmarks  ·  Since Dec 3, 2026 (42d)     [1M][3M][6M][YTD][1Y][5Y]  │
│                                                                           │
│  PERIOD RETURN      VS SPY             VS QQQ            MAX DRAWDOWN     │
│  +8.42%             +2.15% alpha       -0.40% alpha      -3.18%           │
│                                                                           │
│  [● Portfolio]  [● SPY]  [● QQQ]  [▲▼ Trades]          [↻ Snapshot Now]   │
│  ───────────────────────────────────────────────────────────────────────  │
│  +10% ┤                                        ▲      ╭── Portfolio       │
│   +5% ┤              ▲               ╭────────╯ ╰────╯   ── SPY           │
│    0% ┼─────────────╯──┄┄┄┄┄┄┄┄┄┄┄┄┄╯      ▼            ── QQQ           │
│   -5% ┤                                                                   │
│       Dec 3          Dec 17          Jan 2          Jan 16                │
└───────────────────────────────────────────────────────────────────────────┘
```

- **Chart library:** Recharts (`ComposedChart` / `LineChart` + `Area` in Value mode, `ReferenceLine` at `0%` in Return % mode).
- **Series & Colors:**
  - **Portfolio:** `#a78bfa` (violet-400, 2px solid — matches Sidebar active accent)
  - **SPY:** `#60a5fa` (blue-400, 1.5px dashed, toggleable)
  - **QQQ:** `#2dd4bf` (teal-400, 1.5px dashed, toggleable)
  - **Cost Basis (Value $ mode only):** `#52525b` (zinc-600, 1.5px dashed)
- **Buy / Sell Trade Markers (toggleable via `Trades` pill, on by default):**
  - Rendered via custom SVG `dot` on the Portfolio line (normal days render no dot so the line stays clean):
    - Buy-only day → emerald upward triangle / ring (`#34d399`)
    - Sell-only day → rose downward triangle / ring (`#fb7185`)
    - Buy + Sell on same day → amber diamond/ring (`#fbbf24`)
- **Custom Hover Tooltip:**
  - Date header (`Dec 18, 2026`)
  - In `Return %` mode: Portfolio `%`, SPY `%`, QQQ `%` (for enabled benchmarks), plus alpha vs SPY.
  - In `Value $` mode: Total Value, Cost Basis, Unrealized Gain (all masked via `usePrivacy()` when hidden).
  - If `trades.length > 0`: Divider + compact trade list (`BUY +10 NVDA`, `SELL -5 AAPL`; share counts masked when `isHidden` is true).
- **Cold-start States:**
  - **0 snapshots:** Clean empty card explaining daily EOD snapshots with a primary **"Capture First Snapshot"** button.
  - **1 snapshot:** Displays the Day 1 recorded value/date, a note that the chart activates after the next trading day's close, and a **"Refresh Today's Snapshot"** button.
  - **≥ 2 snapshots:** Full chart. If recorded history is shorter than the selected range (e.g. 14 days on `1Y`), all three curves anchor cleanly at `0%` on the first recorded date and display a subtle badge (`14d recorded · anchored <date>`).

---

## 7. Infrastructure & Setup Documentation

Create `docs/snapshot-cron-setup.md` matching the style of [cicd-setup.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/cicd-setup.md) with copy-pasteable `gcloud` commands for project `gen-lang-client-0610398133` (`us-west1`):
1. Grant `roles/datastore.user` to the Cloud Run runtime service account (`167678375363-compute@developer.gserviceaccount.com`).
2. Generate and set `CRON_SECRET` on the `stockpulse-tracker` Cloud Run service (and add `CRON_SECRET` to `.env.example`).
3. Create the Cloud Scheduler HTTP job (`daily-portfolio-snapshot`, schedule `30 16 * * 1-5`, timezone `America/New_York`, `POST https://<cloud-run-url>/api/cron/snapshot` with `Authorization: Bearer <CRON_SECRET>`).
4. Explain local dev setup (`gcloud auth application-default login` or `GOOGLE_APPLICATION_CREDENTIALS`) and how to test via `POST /api/snapshots/capture` or `curl -X POST /api/cron/snapshot`.
5. Remind to deploy updated `firestore.rules` via Firebase Console or CLI.

---

## 8. Left to the Builder
- Exact Recharts tick formatting, responsive mobile spacing, and legend wrapping.
- Whether to install `firebase-admin` as a direct production dependency and exact TypeScript helper breakdown inside `server/`.
- Unit tests for `performanceMath.ts` (TWR calculation, cash-flow adjustment across all 4 cash/SnapTrade cases, benchmark carry-forward alignment, drawdown calculation, and trade diffing).
