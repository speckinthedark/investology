# SEC EDGAR Fundamentals & Deep Dive Valuation Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Firestore-backed 10–15Y fundamentals store powered by SEC EDGAR `companyfacts` (with free FMP 5Y and Yahoo Finance fallbacks), a filing-aware daily refresh cron, 10Y/12Q `ResearchTab` financial charts, and an activated `Deep Dive` Valuation Workbench (DCF with Bear/Base/Bull + Sensitivity Matrix, Reverse DCF, Exit Multiples IRR, and saved per-ticker models).

**Architecture:** `server/edgar.ts` parses official SEC EDGAR `companyfacts` XBRL JSON (annual 10-K/20-F 330–400d durations and standalone 10-Q 70–115d quarters across `us-gaap` & `ifrs-full`) and checks `submissions/CIK.json` for newer filings. `server/fmp.ts` provides a sanitized `limit=5` fallback using `FMP_API_KEY`. `server/fundamentals.ts` persists compact raw-currency statements in Firestore `fundamentals/{docId}` (falling back to in-memory cache if Admin is unavailable locally), normalizes ADR/non-USD filing currencies at serve time against live Yahoo quotes + FX, and powers `GET /api/fundamentals/:ticker`, `POST /api/cron/fundamentals`, and upgraded `GET /api/stock/detail/:ticker`. Client-side pure math in `src/lib/valuationMath.ts` drives `DeepDiveTab` and its 4 subcomponents, with user models saved to `users/{uid}/valuations/{ticker}`.

**Tech Stack:** TypeScript 5.8, React 19, Express 4, Firebase Admin + Client SDK, `yahoo-finance2` v3, Recharts 3, Framer Motion, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-04-edgar-deep-dive-valuation-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-04-edgar-deep-dive-valuation-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file), `tabular-nums` on all numeric figures, and `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls.
- Lean `node:22-alpine` single-process container (zero Python runtime).
- Company financial statements and per-share DCF fair values stay in the stock's quote currency (USD for US stocks/ADRs; do NOT convert via header `CurrencyContext`).
- Never log `FMP_API_KEY` or full URLs containing `apikey=`.
- Register `GET /api/fundamentals/:ticker` **above** `/api/stock/:ticker` in `server.ts`.
- Never group EDGAR XBRL facts by `entry.fy`; bucket annuals by `end` date (330–400d duration, latest `filed` wins) and quarters strictly by 70–115d duration.
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **SEC XBRL comparative `fy` overwrite & 6M/9M YTD quarterly pollution**: 10-K comparative rows share the filing's `fy` and 10-Qs contain 6M/9M YTD cumulative rows; parser must bucket annuals by `end` date (330–400d, latest `filed` wins) and quarters strictly by 70–115d duration (pinned in Task 2).
2. **ADR / non-USD statement-vs-quote mismatch (`TSM`, `ASML`, `NVO`)**: Must convert raw filing currency → quote currency using live FX, use `marketCap / price` for ADR share count, and set `currencyMismatch: true` (never silent 30x broken DCF) when FX fails (pinned in Task 3).
3. **FMP API key redaction in logs**: Errors from FMP must never include `FMP_API_KEY` or `apikey=` in thrown messages or `console.warn` logs (pinned in Task 2).
4. **DCF `WACC <= TGR` & Reverse DCF out-of-bounds**: Perpetuity DCF must return `{ valid: false, error }` when `waccPct <= terminalGrowthPct`, and Reverse DCF must emit `'below_min'` / `'above_max'` cleanly outside `[-30%, +80%]` growth bounds (pinned in Task 4).
5. **Daily fundamentals cron filing-aware skipping & error isolation**: Cron must skip `companyfacts` re-download when `newestFilingDate <= stored.latestFilingDate`, skip FMP/Yahoo refreshes when `< 7 days` old, and isolate per-ticker failures (pinned in Task 3).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared types: `AnnualFinancials`, `QuarterlyFinancials`, `HistoricalAnchors`, `StoredFundamentals`, `DeepDiveFundamentals`, `TerminalMethod`, `ScenarioKey`, `DCFScenarioAssumptions`, `ExitMultiplesAssumptions`, `SavedValuation` |
| `firestore.rules` | Add `match /valuations/{ticker}` (`isValidValuation`) under `users/{uid}` and server-only `match /fundamentals/{ticker} { allow read, write: if false; }` |
| `server/edgar.ts` | SEC EDGAR `company_tickers.json` CIK lookup, `submissions` latest-filing check, `companyfacts` fetch & pure XBRL parser (`us-gaap` + `ifrs-full` + `dei`) |
| `server/fmp.ts` | Free FMP `/stable/` (`limit=5`) fallback client with sanitized error logging |
| `server/fundamentals.ts` | Firestore `fundamentals/{docId}` read-through store + in-memory fallback, 3-tier fetch chain, live ADR currency/share normalization, historical anchor computation, `StockDetail` period mapper, and `runDailyFundamentalsRefresh` cron runner |
| `server.ts` | Register `GET /api/fundamentals/:ticker`, `POST /api/cron/fundamentals`, and upgrade `GET /api/stock/detail/:ticker` |
| `.env.example`, `docs/snapshot-cron-setup.md` | Document `FMP_API_KEY`, `SEC_USER_AGENT`, and Cloud Scheduler Job #2 (`daily-fundamentals-refresh`) |
| `src/lib/valuationMath.ts` | Pure `buildDefaultValuation`, `computeDCF`, `computeSensitivityMatrix`, `computeReverseDCF`, `computeExitMultiples` |
| `src/services/stockService.ts` | Add `fetchFundamentals(ticker, { refresh? })` |
| `src/hooks/useValuations.ts` | Firestore `onSnapshot` listener + `saveValuation` + `deleteValuation` for `users/{uid}/valuations` |
| `src/lib/urlState.ts`, `src/lib/commandSearch.ts` | Add `'deep-dive'` to `TICKER_TABS` and add `Deep Dive` nav + holding commands |
| `src/components/Sidebar.tsx`, `src/components/MobileBottomNav.tsx`, `src/components/CommandPalette.tsx`, `src/components/tabs/ResearchTab.tsx` | Unpark `Deep Dive` nav item, wire `CommandPalette` deep-dive action, add `"Value in Deep Dive"` button in `ResearchTab` |
| `src/components/deep-dive/HistoricalAnchorsStrip.tsx` | Historical 3Y/5Y/10Y CAGRs, margins, share trend, SBC %, and collapsible 10–15Y table |
| `src/components/deep-dive/DCFCalculator.tsx` | Bear/Base/Bull tabs, sliders, fair-value hero cards, comparison bar chart, PV table, 5×5 sensitivity matrix |
| `src/components/deep-dive/ReverseDCFPanel.tsx` | Market-implied growth solver vs. actual historical CAGRs |
| `src/components/deep-dive/ExitMultiplesPanel.tsx` | 5Y/10Y EV/FCF and P/E exit multiple price & IRR projections |
| `src/components/tabs/DeepDiveTab.tsx` | Main workbench container: ticker search, holdings quick-picks, Saved Models strip, data source & refresh bar, calculator sub-tabs, save/reset/delete |
| `src/App.tsx` | Wire `useValuations`, replace Coming Soon placeholder with `<DeepDiveTab />`, connect `ResearchTab` & `CommandPalette` deep-dive jumps |

---

### Task 1: Shared Fundamentals & Valuation Types + Firestore Rules

**Files:**
- Modify: `src/types.ts`
- Modify: `firestore.rules`

**Interfaces:**
- Produces (`src/types.ts`):
  - `FundamentalsSource = 'edgar' | 'fmp' | 'yahoo'`
  - `AnnualFinancials`, `QuarterlyFinancials`, `HistoricalAnchors`, `StoredFundamentals`, `DeepDiveFundamentals`, `TerminalMethod`, `ScenarioKey`, `DCFScenarioAssumptions`, `ExitMultiplesAssumptions`, `SavedValuation`

- [ ] **Step 1: Add all fundamentals and valuation interfaces to `src/types.ts`**

Add the following exact interfaces (alongside `StoredFundamentals`, `TerminalMethod`, `ScenarioKey`, `DCFScenarioAssumptions`, `ExitMultiplesAssumptions`, and `SavedValuation` verbatim from Sections 4.3, 5, and 6 of the spec):

```ts
export type FundamentalsSource = 'edgar' | 'fmp' | 'yahoo';

export interface AnnualFinancials {
  fiscalYear: number;
  date: string;                         // "YYYY-MM-DD" period end date
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  eps: number | null;
  operatingCashFlow: number | null;
  investingCashFlow: number | null;
  financingCashFlow: number | null;
  capex: number | null;                 // stored as positive outflow magnitude (or null)
  freeCashFlow: number | null;          // operatingCashFlow - Math.abs(capex)
  stockBasedCompensation: number | null;
  cashAndEquivalents: number | null;
  totalDebt: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  dilutedShares: number | null;
}

export interface QuarterlyFinancials {
  label: string;                        // e.g. "Q3 25"
  date: string;                         // "YYYY-MM-DD" period end date
  revenue: number | null;
  grossProfit: number | null;
  netIncome: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  cashAndEquivalents: number | null;
  totalDebt: number | null;
  operatingCashFlow: number | null;
  investingCashFlow: number | null;
  financingCashFlow: number | null;
  freeCashFlow: number | null;
}

export interface HistoricalAnchors {
  revenueCagr3Y: number | null;         // percentage, e.g. 14.2
  revenueCagr5Y: number | null;
  revenueCagr10Y: number | null;
  fcfCagr3Y: number | null;
  fcfCagr5Y: number | null;
  fcfCagr10Y: number | null;
  avgOperatingMargin5Y: number | null;  // percentage, e.g. 28.5
  avgFcfMargin5Y: number | null;
  latestFcfMargin: number | null;
  latestOperatingMargin: number | null;
  latestNetMargin: number | null;
  shareCountCagr5Y: number | null;      // negative = buybacks, positive = dilution
  latestSbcPctRevenue: number | null;
}

export interface DeepDiveFundamentals {
  ticker: string;
  name: string;
  sector: string | null;
  industry: string | null;
  currency: string;                     // live quote currency (e.g. "USD")
  reportedCurrency: string;             // raw filing currency (e.g. "USD", "TWD", "EUR")
  currencyConvertedFrom: string | null; // non-null when FX-converted into quote currency
  currencyMismatch: boolean;            // true when reportedCurrency !== currency and FX failed
  source: FundamentalsSource;
  yearsAvailable: number;
  latestFilingDate: string | null;
  refreshedAt: string;
  price: number;
  changePercent: number;
  marketCap: number | null;
  beta: number | null;
  latestBalanceSheet: {
    cashAndEquivalents: number;
    totalDebt: number;
    netCash: number;
    dilutedShares: number;
  };
  annuals: AnnualFinancials[];
  anchors: HistoricalAnchors;
}
```

- [ ] **Step 2: Add Firestore security rules to `firestore.rules`**

Add helper `isValidValuation(data)` (`ticker is string && scenarios is map && exitMultiples is map && updatedAt is string`), add `match /valuations/{ticker}` inside `match /users/{uid}`, and add top-level `match /fundamentals/{ticker} { allow read, write: if false; }` (explicitly server-only via Admin SDK).

- [ ] **Step 3: Verify type-check and existing tests**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All existing tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/types.ts firestore.rules
git commit -m "feat: add fundamentals and valuation TypeScript types and Firestore rules"
```

---

### Task 2: SEC EDGAR XBRL Parser & Free FMP Fallback Client (`server/edgar.ts`, `server/fmp.ts`)

**Files:**
- Create: `server/edgar.ts`
- Create: `server/fmp.ts`
- Test: `tests/edgar.test.ts`
- Test: `tests/fmp.test.ts`

**Interfaces:**
- Consumes: `AnnualFinancials`, `QuarterlyFinancials`, `StoredFundamentals` from `src/types.ts`
- Produces (`server/edgar.ts`):
  - `parseEdgarCompanyFacts(rawFacts: unknown, ticker: string): Omit<StoredFundamentals, 'refreshedAt' | 'cik'> | null`
  - `extractLatestFilingDateFromSubmissions(rawSubmissions: unknown): string | null`
  - `fetchTickerCik(ticker: string, fetchImpl?: typeof fetch): Promise<string | null>`
  - `fetchLatestFilingDate(cik: string, fetchImpl?: typeof fetch): Promise<string | null>`
  - `fetchEdgarFundamentals(ticker: string, opts?: { cik?: string | null; fetchImpl?: typeof fetch }): Promise<StoredFundamentals | null>`
- Produces (`server/fmp.ts`):
  - `fetchFmpFundamentals(ticker: string, apiKey: string | undefined, fetchImpl?: typeof fetch): Promise<StoredFundamentals | null>`

- [ ] **Step 1: Write failing tests in `tests/edgar.test.ts` and `tests/fmp.test.ts`**

`tests/edgar.test.ts` covers:
1. Annual 10-K duration filter (330–400d) ignores 90-day quarterly entries inside 10-Ks, buckets by `end` date (NOT `entry.fy` so comparative 2022/2023 rows inside a 2025 10-K don't overwrite 2024!), and prefers the latest `filed` restatement for the same fiscal year.
2. Standalone quarterly filter (70–115d) on 10-Q ignores 6M/9M cumulative YTD rows (~180d / ~270d).
3. `ifrs-full` namespace + non-USD currency unit (`TWD` or `EUR`) extraction for foreign 20-F ADRs, setting `reportedCurrency: 'EUR'` and computing `freeCashFlow = operatingCashFlow - Math.abs(capex)`.
4. `extractLatestFilingDateFromSubmissions` returns newest `filingDate` across `10-K`, `10-K/A`, `20-F`, `10-Q` while ignoring `8-K` / `4` forms.
5. `fetchTickerCik` normalizes `BRK-B` / `BRK.B` and sends custom SEC `User-Agent`.

`tests/fmp.test.ts` covers:
1. Parses `/stable/` `income-statement`, `balance-sheet-statement`, and `cash-flow-statement` (`limit=5`) into ascending `AnnualFinancials[]` and `QuarterlyFinancials[]` with `source: 'fmp'`.
2. Returns `null` when `apiKey` is unset or FMP returns HTTP 402/429/500, and **never** includes `apiKey` or `apikey=` in `console.warn` logs (asserted by spying on `console.warn`).

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/edgar.test.ts tests/fmp.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `server/edgar.ts` and `server/fmp.ts`**

- `server/edgar.ts`:
  - Curated tag priority lists covering both `us-gaap` and `ifrs-full` (and `dei` for shares), e.g.:
    - Revenue: `RevenueFromContractWithCustomerExcludingAssessedTax`, `Revenues`, `SalesRevenueNet`, `RevenueFromContractWithCustomerIncludingAssessedTax`, `Revenue` (IFRS)
    - Gross Profit: `GrossProfit`
    - Operating Income: `OperatingIncomeLoss`, `ProfitLossFromOperatingActivities` (IFRS)
    - Net Income: `NetIncomeLoss`, `ProfitLoss` (IFRS)
    - EPS: `EarningsPerShareDiluted`, `DilutedEarningsLossPerShare` (IFRS)
    - Operating CF: `NetCashProvidedByUsedInOperatingActivities`, `CashFlowsFromUsedInOperatingActivities` (IFRS)
    - Investing / Financing CF: `NetCashProvidedByUsedInInvestingActivities` / `CashFlowsFromUsedInInvestingActivities` (IFRS); `NetCashProvidedByUsedInFinancingActivities` / `CashFlowsFromUsedInFinancingActivities` (IFRS)
    - CapEx: `PaymentsToAcquirePropertyPlantAndEquipment`, `PaymentsToAcquireProductiveAssets`, `PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities` (IFRS)
    - SBC: `ShareBasedCompensation`, `AllocatedShareBasedCompensationExpense`
    - Cash: `CashAndCashEquivalentsAtCarryingValue` (+ `ShortTermInvestments` / `MarketableSecuritiesCurrent` if same end date), `CashAndCashEquivalents` (IFRS)
    - Debt: sum `LongTermDebtNoncurrent` + `LongTermDebtCurrent` / `ShortTermBorrowings` when available, else `LongTermDebt` / `DebtCurrent` / `Borrowings` (IFRS)
    - Assets / Liabilities: `Assets`, `Liabilities`
    - Diluted Shares: `WeightedAverageNumberOfDilutedSharesOutstanding`, `EntityCommonStockSharesOutstanding` (`dei`)
  - Tracks newest `filed` date across extracted facts as `latestFilingDate`.
  - Caps annuals to latest 15 fiscal years and quarterlies to latest 20 quarters, sorted ascending.
- `server/fmp.ts`:
  - Calls FMP `/stable/` endpoints with `limit=5` for annual and `limit=8` (or `limit=5` for free-tier safety) for quarterly; catches and sanitizes all errors so `apiKey` never appears in logs.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/edgar.test.ts tests/fmp.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add server/edgar.ts server/fmp.ts tests/edgar.test.ts tests/fmp.test.ts
git commit -m "feat: add SEC EDGAR XBRL parser and free FMP fallback client"
```

---

### Task 3: Firestore Fundamentals Store, ADR Normalization, Daily Refresh Cron & Express Routes (`server/fundamentals.ts`, `server.ts`)

**Files:**
- Create: `server/fundamentals.ts`
- Modify: `server.ts`
- Modify: `.env.example`
- Modify: `docs/snapshot-cron-setup.md`
- Test: `tests/fundamentals.test.ts`

**Interfaces:**
- Consumes: `fetchEdgarFundamentals`, `fetchLatestFilingDate`, `fetchTickerCik` from `server/edgar.ts`; `fetchFmpFundamentals` from `server/fmp.ts`; `fetchFxRateToUsd` from `server/snaptrade.ts`; `getAdminServices` from `server/firebaseAdmin.ts`; `verifyCronSecret` from `server/cronAuth.ts`
- Produces (`server/fundamentals.ts`):
  - `computeHistoricalAnchors(annuals: AnnualFinancials[]): HistoricalAnchors`
  - `normalizeFundamentalsCurrency(stored: StoredFundamentals, quoteCurrency: string, marketCap: number | null, price: number | null, fetchFxRate: (from: string, to: string) => Promise<number | null>): Promise<{ annuals: AnnualFinancials[]; quarterlies: QuarterlyFinancials[]; dilutedShares: number | null; currencyConvertedFrom: string | null; currencyMismatch: boolean }>`
  - `getOrFetchStoredFundamentals(deps: FundamentalsStoreDeps, ticker: string, opts?: { forceRefresh?: boolean }): Promise<StoredFundamentals | null>`
  - `runDailyFundamentalsRefresh(deps: FundamentalsCronDeps, opts?: { force?: boolean; now?: Date; delayMs?: number }): Promise<FundamentalsCronResult>`
  - `storedToStockDetailPeriods(stored: StoredFundamentals)` (maps `annuals` & `quarterlies` into `StockDetail`'s `annual*` / `quarterly*` `FinancialPeriod[]` fields)
  - `createProductionFundamentalsDeps(db: Firestore | null)`

- [ ] **Step 1: Write failing tests in `tests/fundamentals.test.ts`**

Test cases:
1. `getOrFetchStoredFundamentals`: returns cached Firestore doc without calling EDGAR/FMP/Yahoo; on miss falls through EDGAR → FMP → Yahoo and persists to store; `forceRefresh: true` bypasses stored doc and overwrites it.
2. `normalizeFundamentalsCurrency`: converts `TWD` statements to `USD` using live FX rate, sets `dilutedShares = marketCap / price` for ADR share alignment, sets `currencyConvertedFrom: 'TWD'`, and sets `currencyMismatch: true` without mutating values if FX rate is `null`.
3. `computeHistoricalAnchors`: computes 3Y/5Y/10Y revenue & FCF CAGRs (returning `null` when start/end <= 0 or insufficient years), 5Y average margins, share count CAGR (buybacks negative, dilution positive), and `latestSbcPctRevenue`.
4. `runDailyFundamentalsRefresh`: collects union of user holdings + stored `fundamentals/` tickers; pre-warms missing holding; skips EDGAR ticker when `fetchLatestFilingDate` <= `stored.latestFilingDate`; refreshes EDGAR ticker when newer filing date appears; skips non-EDGAR ticker `< 7` days old and refreshes when `> 7` days old; isolates single-ticker errors without aborting the batch.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/fundamentals.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `server/fundamentals.ts`, wire routes in `server.ts`, and update `.env.example` + `docs/snapshot-cron-setup.md`**

- In `server/fundamentals.ts`:
  - Uses sanitized Firestore doc ID `ticker.toUpperCase().replace(/\//g, '-')` in top-level `fundamentals/{docId}` collection; transparently falls back to an in-memory `Map` (bounded to 150 entries) when `db === null`.
  - Yahoo fallback builds `StoredFundamentals` (`source: 'yahoo'`) from `yahooFinance.fundamentalsTimeSeries` (annual + quarterly).
- In `server.ts`:
  - Register `GET /api/fundamentals/:ticker` **above** `/api/stock/:ticker`: supports `?refresh=true`, fetches `getOrFetchStoredFundamentals` + live Yahoo `quote` & `quoteSummary(['assetProfile', 'defaultKeyStatistics'])` in parallel, runs `normalizeFundamentalsCurrency` + `computeHistoricalAnchors`, and returns `DeepDiveFundamentals`.
  - Register `POST /api/cron/fundamentals`: checks `verifyCronSecret(req.headers.authorization, process.env.CRON_SECRET)` and `getAdminServices()`, runs `runDailyFundamentalsRefresh(..., { force: req.body?.force === true })`.
  - Upgrade `GET /api/stock/detail/:ticker`: attempts `getOrFetchStoredFundamentals(deps, ticker)` and, when `stored.reportedCurrency !== quoteCurrency`, runs `normalizeFundamentalsCurrency` so `ResearchTab` charts also stay in the stock's quote currency, then maps non-empty `annual*` / `quarterly*` arrays via `storedToStockDetailPeriods`, seamlessly falling back to existing Yahoo `fundamentalsTimeSeries` per field if empty.
- Update `.env.example` with `FMP_API_KEY` and `SEC_USER_AGENT`, and append Cloud Scheduler Job #2 (`daily-fundamentals-refresh`, `0 18 * * 1-5` `America/New_York`) to `docs/snapshot-cron-setup.md`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add server/fundamentals.ts server.ts .env.example docs/snapshot-cron-setup.md tests/fundamentals.test.ts
git commit -m "feat: add Firestore fundamentals store, ADR normalization, daily refresh cron, and API routes"
```

---

### Task 4: Pure Valuation Math Engine (`src/lib/valuationMath.ts`)

**Files:**
- Create: `src/lib/valuationMath.ts`
- Test: `tests/valuationMath.test.ts`

**Interfaces:**
- Consumes: `DeepDiveFundamentals`, `DCFScenarioAssumptions`, `ExitMultiplesAssumptions`, `ScenarioKey` from `src/types.ts`
- Produces (`src/lib/valuationMath.ts`):
  - `DCFProjectionYear`, `DCFResult`, `SensitivityCell`, `SensitivityMatrix`, `ReverseDCFResult`, `ExitMultiplesResult`
  - `buildDefaultValuation(fundamentals: DeepDiveFundamentals): { scenarios: Record<ScenarioKey, DCFScenarioAssumptions>; exitMultiples: ExitMultiplesAssumptions }`
  - `computeDCF(fundamentals: DeepDiveFundamentals, assumptions: DCFScenarioAssumptions): DCFResult`
  - `computeSensitivityMatrix(fundamentals: DeepDiveFundamentals, assumptions: DCFScenarioAssumptions): SensitivityMatrix`
  - `computeReverseDCF(fundamentals: DeepDiveFundamentals, assumptions: DCFScenarioAssumptions): ReverseDCFResult`
  - `computeExitMultiples(fundamentals: DeepDiveFundamentals, assumptions: ExitMultiplesAssumptions): ExitMultiplesResult`

- [ ] **Step 1: Write failing tests in `tests/valuationMath.test.ts`**

Test cases:
1. `buildDefaultValuation` clamps extreme historical CAGRs/margins into sane bounds and generates ordered Bear < Base < Bull fair values.
2. `computeDCF` matches hand-computed perpetuity DCF (`Rev0 = 100B`, `10%` growth, flat `20%` margin, `10%` WACC, `2.5%` TGR, `5Y`, `10B` net cash, `10B` shares), handles exit-multiple terminal value, applies `sbcAdjust` reduction, reflects share buybacks (`shareChangePct: -2`) increasing per-share fair value, floors negative equity at `$0`, and returns `{ valid: false, error }` when `waccPct <= terminalGrowthPct`.
3. `computeSensitivityMatrix` returns a 5×5 matrix whose center cell `[2][2]` equals `computeDCF`'s `impliedSharePrice`, marking invalid `wacc <= tgr` cells cleanly.
4. `computeReverseDCF` recovers the exact known revenue growth rate (within `0.05%`) when `price` equals `computeDCF`'s fair value, and returns `'below_min'` / `'above_max'` cleanly for extreme prices.
5. `computeExitMultiples` computes exact 5Y EV/FCF and P/E future share prices, total return %, and annualized IRR.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/valuationMath.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/lib/valuationMath.ts`**

Implement all 5 pure functions per Section 5 of the spec (zero React/DOM dependencies, finite-number guards everywhere).

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/valuationMath.ts tests/valuationMath.test.ts
git commit -m "feat: add pure DCF, Sensitivity Matrix, Reverse DCF, and Exit Multiples math engine"
```

---

### Task 5: Frontend Data Client, `useValuations` Hook & Navigation Wiring

**Files:**
- Modify: `src/services/stockService.ts`
- Create: `src/hooks/useValuations.ts`
- Modify: `src/lib/urlState.ts`
- Modify: `src/lib/commandSearch.ts`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/MobileBottomNav.tsx`
- Modify: `src/components/CommandPalette.tsx`
- Modify: `src/components/tabs/ResearchTab.tsx`
- Modify: `tests/urlState.test.ts`
- Modify: `tests/commandSearch.test.ts`

**Interfaces:**
- Produces (`src/services/stockService.ts`): `fetchFundamentals(ticker: string, opts?: { refresh?: boolean }): Promise<DeepDiveFundamentals>`
- Produces (`src/hooks/useValuations.ts`): `useValuations(user: User | null): { valuations: Record<string, SavedValuation>; isLoading: boolean; saveValuation: (valuation: Omit<SavedValuation, 'updatedAt'>) => Promise<void>; deleteValuation: (ticker: string) => Promise<void> }`
- Produces: `'deep-dive'` added to `TICKER_TABS`, `Deep Dive` nav + `deep-dive:<TICKER>` command items, `ResearchTab` optional `onDeepDiveTicker?: (ticker: string) => void`, `CommandPalette` optional `onDeepDiveTicker?: (ticker: string) => void`.

- [ ] **Step 1: Add failing tests to `tests/urlState.test.ts` and `tests/commandSearch.test.ts`**

- `tests/urlState.test.ts`: assert `parseUrlState('?tab=deep-dive&ticker=nvda')` → `{ tab: 'deep-dive', ticker: 'NVDA' }` and `buildUrlSearch('deep-dive', 'aapl')` → `'?tab=deep-dive&ticker=AAPL'`.
- `tests/commandSearch.test.ts`: assert `buildCommandItems` includes `nav:deep-dive` and `deep-dive:<TICKER>` for held tickers, and `filterCommandItems(items, 'deep')[0]?.id === 'nav:deep-dive'`.

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/urlState.test.ts tests/commandSearch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `fetchFundamentals`, `useValuations`, URL/Command updates, and Navigation unparking**

- `src/services/stockService.ts`: add `fetchFundamentals(ticker, { refresh })` hitting `/api/fundamentals/${encodeURIComponent(ticker.toUpperCase())}${refresh ? '?refresh=true' : ''}`.
- `src/hooks/useValuations.ts`: real-time Firestore listener on `users/{uid}/valuations` (using sanitized doc ID `ticker.toUpperCase().replace(/\//g, '-')`), with `saveValuation` and `deleteValuation` + Sonner toasts.
- `src/lib/urlState.ts`: add `'deep-dive'` to `TICKER_TABS`.
- `src/lib/commandSearch.ts` & `src/components/CommandPalette.tsx`: add `'deep-dive-ticker'` kind (`Deep Dive <TICKER>`) and `nav:deep-dive` (`Deep Dive`, subtitle `'DCF, Reverse DCF & Exit Multiples'`), wired to `onDeepDiveTicker`.
- `src/components/Sidebar.tsx`: move `{ id: 'deep-dive', label: 'Deep Dive', icon: BrainCircuit }` into `NAV_ITEMS` and remove the bottom dimmed "Soon" button & divider.
- `src/components/MobileBottomNav.tsx`: add `{ id: 'deep-dive', label: 'Deep Dive', icon: BrainCircuit }` to `NAV_ITEMS`.
- `src/components/tabs/ResearchTab.tsx`: add optional `onDeepDiveTicker?: (ticker: string) => void` prop and render a clean `"Value in Deep Dive"` button right beside `"Back to Screeners"` in the stock detail header.

- [ ] **Step 4: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/services/stockService.ts src/hooks/useValuations.ts src/lib/urlState.ts src/lib/commandSearch.ts src/components/Sidebar.tsx src/components/MobileBottomNav.tsx src/components/CommandPalette.tsx src/components/tabs/ResearchTab.tsx tests/urlState.test.ts tests/commandSearch.test.ts
git commit -m "feat: add useValuations hook, fetchFundamentals client, and unpark Deep Dive navigation"
```

---

### Task 6: `DeepDiveTab` Valuation Workbench UI & `App.tsx` Integration

**Files:**
- Create: `src/components/deep-dive/HistoricalAnchorsStrip.tsx`
- Create: `src/components/deep-dive/DCFCalculator.tsx`
- Create: `src/components/deep-dive/ReverseDCFPanel.tsx`
- Create: `src/components/deep-dive/ExitMultiplesPanel.tsx`
- Create: `src/components/tabs/DeepDiveTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `fetchFundamentals`, `useValuations`, `buildDefaultValuation`, `computeDCF`, `computeSensitivityMatrix`, `computeReverseDCF`, `computeExitMultiples`, `TickerLogo`
- Produces (`DeepDiveTab.tsx`):
  - `Props = { holdings: Holding[]; stockPrices: Record<string, StockData>; valuations: Record<string, SavedValuation>; onSaveValuation: (v: Omit<SavedValuation, 'updatedAt'>) => Promise<void>; onDeleteValuation: (ticker: string) => Promise<void>; initialTicker?: string | null; onTickerChange?: (ticker: string | null) => void; onResearchTicker: (ticker: string) => void }`

- [ ] **Step 1: Build the 4 focused subcomponents under `src/components/deep-dive/`**

- `HistoricalAnchorsStrip.tsx`: Compact stat strip showing 3Y/5Y/10Y Revenue & FCF CAGRs, Avg Operating & FCF Margins, Net Cash/Debt, Share Count CAGR (buybacks green, dilution amber), SBC % of Revenue, plus a toggleable compact historical annual table (Revenue, Op Inc, FCF, FCF Margin, Diluted Shares).
- `DCFCalculator.tsx`: Bear/Base/Bull selector pills, 5Y/10Y horizon toggle, Perpetuity vs. Exit Multiple terminal toggle, `SBC Adjusted FCF` toggle, clean sliders + numeric inputs for growth/margin/WACC/terminal/share-change, Fair Value / Current Price / Upside % / Margin of Safety % hero cards (inline error if `WACC <= TGR`), Bear-Base-Bull Recharts comparison bar chart, Year-by-Year PV cash flow table, and 5×5 WACC × Terminal Sensitivity Matrix with emerald/rose cell shading vs. current price.
- `ReverseDCFPanel.tsx`: Market-implied revenue growth rate hero readout vs. 3Y/5Y/10Y historical CAGRs (handling `'below_min'` / `'above_max'` / `'invalid'` cleanly) with live WACC, Target FCF Margin, Terminal, and Horizon controls.
- `ExitMultiplesPanel.tsx`: 5Y / 10Y horizon + editable Growth / FCF Margin / Net Margin / EV-FCF Multiple / P-E Multiple / Share Change controls, displaying side-by-side **EV/FCF Exit** and **P/E Exit** cards with Future Share Price, Total Return %, and Annualized IRR.

- [ ] **Step 2: Build `src/components/tabs/DeepDiveTab.tsx` and wire into `src/App.tsx`**

- `DeepDiveTab.tsx`:
  - Idle / header bar: Ticker search input (with Enter submit), quick-pick pills for current `holdings`, and **Saved Models** strip (each saved ticker card displays `baseFairValue` vs live `stockPrices[ticker]?.price` upside `%` when held, or `baseFairValue` + saved date when unheld, clicking loads that ticker directly!).
  - When a ticker is loaded: displays company header (`TickerLogo`, name, live price/day %, `"Open in Research"` link), data source & freshness badge (`EDGAR · 12Y`, `FMP · 5Y`, `Yahoo · 4Y`, latest filing date, plus `Converted <CUR> → USD` badge if converted), 1-click **↻ Refresh Financials** button (`fetchFundamentals(ticker, { refresh: true })`), currency-mismatch warning banner if `currencyMismatch === true`, `HistoricalAnchorsStrip`, calculator sub-tabs (`DCF Model`, `Reverse DCF`, `Exit Multiples`), and `Save Model` / `Reset Defaults` / `Delete Saved` controls.
  - Syncs cleanly with `initialTicker` / `onTickerChange` (same race-safe `requestIdRef` pattern as `ResearchTab`) and loads saved assumptions from `valuations[ticker]` when present, falling back to `buildDefaultValuation(fundamentals)`.
- `src/App.tsx`:
  - Invoke `useValuations(user)` inside `AppShell`.
  - Replace the `activeTab === 'deep-dive'` "Coming Soon" placeholder with `<DeepDiveTab />` wired to `initialTicker={activeTab === 'deep-dive' ? routeTicker : null}` and `onTickerChange={(t) => navigate('deep-dive', t)}`.
  - Pass `onDeepDiveTicker={(t) => navigate('deep-dive', t)}` to `ResearchTab` and `CommandPalette`.

- [ ] **Step 3: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, and `vite build` succeeds cleanly.

- [ ] **Step 4: Commit**

```bash
git add src/components/deep-dive/ src/components/tabs/DeepDiveTab.tsx src/App.tsx
git commit -m "feat: activate Deep Dive valuation workbench with DCF, Reverse DCF, Exit Multiples, and saved models"
```
