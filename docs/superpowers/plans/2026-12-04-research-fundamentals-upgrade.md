# Research Tab Fundamentals Upgrade & EDGAR Gross Profit Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the SEC EDGAR 4-year Gross Profit truncation bug via `CostOfRevenue` derivation + `parserVersion = 2` auto-upgrade, expose full 10–15Y Operating Income, EPS, Diluted Shares, SBC, and anchors on `GET /api/stock/detail/:ticker` (`?refresh=true`), upgrade `FinancialsChart` to 5 tabs (`Income`, `Margins`, `Balance Sheet`, `Cash Flow`, `Per-Share`) with a `Chart | Table` toggle and YoY tooltips, and enrich `StockStatsTable` and `ResearchTab` with multi-year CAGRs, FCF Yield, Data Source/Refresh controls, and a Saved Fair Value pill.

**Architecture:** `server/edgar.ts` derives missing `grossProfit` from `revenue - costOfRevenue` (annual + quarterly) and extracts quarterly `operatingIncome`, `eps`, `dilutedShares`, and `stockBasedCompensation`. `server/fundamentals.ts` bumps `CURRENT_FUNDAMENTALS_PARSER_VERSION = 2` so stale v1 EDGAR Firestore docs auto-refresh once on read, and `storedToStockDetailPeriods` maps all new annual/quarterly series into `GET /api/stock/detail/:ticker` alongside `anchors` and source metadata. Pure data helpers in `src/lib/financialsChartData.ts` power the upgraded 5-tab `FinancialsChart`, while `StockStatsTable` and `ResearchTab` display growth/quality stats, source/refresh controls, and the live Saved Valuation badge from `App.tsx`.

**Tech Stack:** TypeScript 5.8, React 19, Express 4, Recharts 3, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-04-research-fundamentals-upgrade-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-04-research-fundamentals-upgrade-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file), `tabular-nums` on all numeric figures, and `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls.
- Keep company financial statements and per-share metrics in the stock's quote currency (do NOT convert via header `CurrencyContext`; honor `reportedCurrency` when `currencyMismatch === true`).
- Zero new npm dependencies.
- Never display `NaN` or `Infinity` (guard `revenue <= 0`, `prev === 0`, and missing values cleanly with `—`).
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **Missing direct `GrossProfit` tag in SEC EDGAR (e.g., GOOGL, AMZN, META):** Must derive `grossProfit = revenue - costOfRevenue` across annuals and quarters (including Q4) without overwriting valid direct `GrossProfit` tags, and auto-refresh v1 cached EDGAR docs once via `parserVersion = 2` (pinned in Task 1).
2. **Partial EDGAR `GrossProfit` vs Yahoo fallback:** If EDGAR still yields fewer periods than Yahoo fallback (`< 4` and fallback has more), `pickPeriods` must prefer the fuller series instead of truncating the chart (pinned in Task 1).
3. **Negative/zero revenue or zero prior-period YoY division:** Margin and YoY % helpers must return `null` (never `NaN`/`Infinity`) when `revenue <= 0` or `prevValue === 0`, and handle quarterly YoY (`i - 4` vs prior period) clearly (pinned in Task 2).
4. **Mixed-unit `Per-Share` tab axes (`$` EPS vs `M/B` Shares vs `%` SBC/Rev):** `FinancialsChart` must format axes, labels, and tooltips per active metric unit (never formatting share counts with `$` or percentages with `B`) and keep `Per-Share` single-metric selection clean when switching between incompatible units (pinned in Task 2).
5. **Race-safe `ResearchTab` 1-click Refresh & Saved Valuation sync:** Clicking **↻ Refresh** must preserve `requestIdRef` cancellation guards, show a spinning indicator without wiping the screen into a full skeleton unless desired, and format Saved Fair Value upside cleanly only when `detail.price > 0` and `baseFairValue !== null` (pinned in Task 3).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` | Add `parserVersion?: number` on `StoredFundamentals`, optional quarterly fields (`operatingIncome`, `eps`, `dilutedShares`, `stockBasedCompensation`) on `QuarterlyFinancials`, and enriched metadata/series fields on `StockDetail` |
| `server/edgar.ts` | Add `COST_OF_REVENUE_TAGS`, derive missing annual & quarterly `grossProfit = revenue - costOfRevenue`, extract quarterly `operatingIncome`, `eps`, `dilutedShares`, `stockBasedCompensation`, stamp `parserVersion: 2` |
| `server/fundamentals.ts` | Export `CURRENT_FUNDAMENTALS_PARSER_VERSION = 2`, auto-refresh stale v1 EDGAR docs in `getOrFetchStoredFundamentals`, extend `storedToStockDetailPeriods` + `pickMoreCompletePeriods` |
| `server.ts` | Support `?refresh=true` on `GET /api/stock/detail/:ticker`, include new annual/quarterly series, `anchors`, `currency`, `reportedCurrency`, `fundamentalsSource`, `latestFilingDate`, `fundamentalsRefreshedAt`, `currencyConvertedFrom`, `currencyMismatch` |
| `src/services/stockService.ts` | Extend `fetchStockDetail(ticker, opts?: { refresh?: boolean })` |
| `src/lib/financialsChartData.ts` | Pure chart data builder for 5 tabs (`income`, `margins`, `balanceSheet`, `cashFlow`, `perShare`), margin % derivation, YoY % deltas, and `3Y/5Y/10Y/Max` + `4Q/8Q/12Q/Max` count options |
| `src/components/research/FinancialsChart.tsx` | 5-tab Recharts Bar/Line chart, `Chart | Table` toggle, YoY % tooltips, unit-aware formatting (`$` / `%` / shares), quote/reported currency prefix |
| `src/components/research/StockStatsTable.tsx` | Add **Multi-Year Growth & Quality** section (3Y/5Y/10Y Rev & FCF CAGRs, 5Y avg Operating & FCF margins, Share Count CAGR 5Y, SBC %, FCF Yield) |
| `src/components/tabs/ResearchTab.tsx` | Add Data Source badge, 1-click **↻ Refresh** button, `currencyMismatch` amber banner, and clickable **Saved Fair Value pill** |
| `src/App.tsx` | Pass `valuations` (or `savedValuation`) from `useValuations(user)` to `<ResearchTab />` |

---

### Task 1: EDGAR Gross Profit Derivation, Quarterly Metrics, `parserVersion = 2` & Enriched `StockDetail` API

**Files:**
- Modify: `src/types.ts`
- Modify: `server/edgar.ts`
- Modify: `server/fundamentals.ts`
- Modify: `server.ts`
- Modify: `src/services/stockService.ts`
- Test: `tests/edgar.test.ts`
- Test: `tests/fundamentals.test.ts`

**Interfaces:**
- Produces (`src/types.ts`):
  - `StoredFundamentals.parserVersion?: number`
  - `QuarterlyFinancials`: adds optional `operatingIncome?: number | null`, `eps?: number | null`, `dilutedShares?: number | null`, `stockBasedCompensation?: number | null`
  - `StockDetail`: adds optional `currency?: string`, `reportedCurrency?: string`, `fundamentalsSource?: FundamentalsSource`, `latestFilingDate?: string | null`, `fundamentalsRefreshedAt?: string | null`, `currencyConvertedFrom?: string | null`, `currencyMismatch?: boolean`, `anchors?: HistoricalAnchors | null`, plus optional period arrays `annualOperatingIncome?`, `quarterlyOperatingIncome?`, `annualEps?`, `quarterlyEps?`, `annualDilutedShares?`, `quarterlyDilutedShares?`, `annualStockBasedCompensation?`, `quarterlyStockBasedCompensation?`
- Produces (`server/fundamentals.ts`):
  - `CURRENT_FUNDAMENTALS_PARSER_VERSION = 2`
  - `pickPreferredPeriods(primary: FinancialPeriod[] | undefined, fallback: FinancialPeriod[]): FinancialPeriod[]`
- Produces (`src/services/stockService.ts`):
  - `fetchStockDetail(ticker: string, opts?: { refresh?: boolean }): Promise<StockDetail>`

- [ ] **Step 1: Write failing tests in `tests/edgar.test.ts` and `tests/fundamentals.test.ts`**

- `tests/edgar.test.ts`:
  1. When direct `GrossProfit` is absent in 10-K and 10-Q but `CostOfRevenue` / `CostOfGoodsAndServicesSold` is present alongside `Revenues`, `parseEdgarCompanyFacts` derives `grossProfit = revenue - costOfRevenue` across all annuals and quarters (including Q4 `Annual - 9M`), while preserving direct `GrossProfit` when present, and sets `parserVersion: 2`.
  2. `parseEdgarCompanyFacts` extracts quarterly `operatingIncome`, `eps`, `dilutedShares`, and `stockBasedCompensation` (including standalone Q1–Q3 and derived Q4 operating income).
- `tests/fundamentals.test.ts`:
  1. `getOrFetchStoredFundamentals` auto-refreshes a cached EDGAR doc whose `parserVersion` is undefined or `< 2` (re-fetching from EDGAR and persisting the v2 doc), while returning a v2 EDGAR doc directly from cache without upstream calls.
  2. `storedToStockDetailPeriods` maps `annualOperatingIncome`, `quarterlyOperatingIncome`, `annualEps`, `quarterlyEps`, `annualDilutedShares`, `quarterlyDilutedShares`, `annualStockBasedCompensation`, and `quarterlyStockBasedCompensation`, and `pickPreferredPeriods` prefers Yahoo fallback when primary has `< 4` periods and fallback has more (while preferring primary whenever primary has `>= 4` or `>= fallback.length`).

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/edgar.test.ts tests/fundamentals.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Task 1 changes across `src/types.ts`, `server/edgar.ts`, `server/fundamentals.ts`, `server.ts`, and `src/services/stockService.ts`**

- `server/edgar.ts`: add `COST_OF_REVENUE_TAGS`, derive missing `grossProfit = revenue - costOfRevenue` (when `costOfRevenue >= 0`), extract quarterly `operatingIncome`, `eps`, `dilutedShares`, `stockBasedCompensation`, and set `parserVersion: 2` on returned `StoredFundamentals`.
- `server/fundamentals.ts`: export `CURRENT_FUNDAMENTALS_PARSER_VERSION = 2`, auto-refresh cached EDGAR docs with `(cached.parserVersion ?? 1) < CURRENT_FUNDAMENTALS_PARSER_VERSION` in `getOrFetchStoredFundamentals`, ensure `normalizeFundamentalsCurrency` scales quarterly `operatingIncome`, `eps`, and `stockBasedCompensation` (not `dilutedShares`) during FX conversion, extend `storedToStockDetailPeriods`, and export `pickPreferredPeriods`.
- `server.ts`: support `req.query.refresh === 'true'` in `GET /api/stock/detail/:ticker`, compute `anchors` from normalized annuals when available, use `pickPreferredPeriods` for `annualGrossProfit`/`quarterlyGrossProfit`, and return all new `StockDetail` fields.
- `src/services/stockService.ts`: update `fetchStockDetail(ticker, opts?: { refresh?: boolean })` to append `?refresh=true` with `cache: 'no-store'` when `opts?.refresh` is true.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts server/edgar.ts server/fundamentals.ts server.ts src/services/stockService.ts tests/edgar.test.ts tests/fundamentals.test.ts
git commit -m "feat: derive EDGAR gross profit from cost of revenue, bump parserVersion, and enrich StockDetail API"
```

---

### Task 2: Pure Financials Chart Data Engine & Upgraded 5-Tab `FinancialsChart`

**Files:**
- Create: `src/lib/financialsChartData.ts`
- Modify: `src/components/research/FinancialsChart.tsx`
- Test: `tests/financialsChartData.test.ts`

**Interfaces:**
- Consumes: `StockDetail`, `FinancialPeriod` from `src/types.ts`
- Produces (`src/lib/financialsChartData.ts`):
  - `FinancialsTab = 'income' | 'margins' | 'balanceSheet' | 'cashFlow' | 'perShare'`
  - `FinancialsPeriod = 'annual' | 'quarterly'`
  - `MetricUnit = 'currency' | 'percent' | 'eps' | 'shares'`
  - `ChartMetricDef`, `FinancialsChartRow`, `CountOption`
  - `TAB_METRICS: Record<FinancialsTab, ChartMetricDef[]>`
  - `buildCountOptions(maxCount: number, period: FinancialsPeriod): CountOption[]`
  - `buildFinancialsChartRows(detail: StockDetail, tab: FinancialsTab, period: FinancialsPeriod, count: number): FinancialsChartRow[]`
  - `computeYoYDeltaPct(values: Array<number | null | undefined>, index: number, period: FinancialsPeriod): number | null`

- [ ] **Step 1: Write failing tests in `tests/financialsChartData.test.ts`**

Test cases:
1. `buildCountOptions` returns `3Y, 5Y, 10Y, Max (15Y)` for 15 annuals, `4Q, 8Q, 12Q, Max (20Q)` for 20 quarters, and trims unreachable options for short 4Y histories.
2. `buildFinancialsChartRows` for `'margins'` computes exact `grossMargin`, `operatingMargin`, `netMargin`, and `fcfMargin` percentages from aligned periods, returning `null` (never `NaN`/`Infinity`) when `revenue <= 0` or missing.
3. `buildFinancialsChartRows` for `'perShare'` computes `dilutedEps`, `dilutedShares`, and `sbcPctRevenue` (returning `null` when revenue `<= 0`).
4. `computeYoYDeltaPct` computes exact YoY % (`i - 1` for annual, `i - 4` for quarterly) using `Math.abs(prev)` denominator, returning `null` when prior point is missing or `0`.
5. `buildFinancialsChartRows` computes YoY % on full available series *before* slicing to `count`, so the oldest visible bar in a `5Y` slice still shows its accurate YoY % change when 10–15Y history exists!

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/financialsChartData.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/lib/financialsChartData.ts` and upgrade `src/components/research/FinancialsChart.tsx`**

- `src/lib/financialsChartData.ts`: implement all 5 tab definitions (`income` adding `operatingIncome`, `margins`, `balanceSheet`, `cashFlow`, `perShare`), full-series YoY calculation prior to slicing, and clean count options.
- `src/components/research/FinancialsChart.tsx`:
  - 5 tabs (`Income`, `Margins`, `Balance Sheet`, `Cash Flow`, `Per-Share`).
  - `Chart | Table` segmented toggle in header:
    - `Chart` mode: uses Recharts `LineChart` on `margins` (percentage Y-axis) and `BarChart` on `income`, `balanceSheet`, `cashFlow`, and `perShare` (for `perShare`, selecting a metric switches cleanly to that single metric since EPS `$`, Shares `M/B`, and SBC `%` have different Y-axis units!).
    - `Table` mode: renders a crisp scrollable dark-theme `tabular-nums` table with metric rows × period columns, formatted per unit, with compact colored YoY % sub-labels.
  - Tooltips display metric value + YoY % delta (e.g., `+14.2% YoY`, green/rose).
  - Format currency prefixes using `detail.currencyMismatch ? detail.reportedCurrency : detail.currency` (default `'USD'` → `$`), and enforce `tabular-nums` + `minimumFractionDigits` + `maximumFractionDigits` everywhere.

- [ ] **Step 4: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/financialsChartData.ts src/components/research/FinancialsChart.tsx tests/financialsChartData.test.ts
git commit -m "feat: upgrade FinancialsChart with 5 tabs, margins, per-share metrics, YoY tooltips, and table view"
```

---

### Task 3: Enriched `StockStatsTable`, `ResearchTab` Source/Refresh/Saved-Valuation Header & `App.tsx` Wiring

**Files:**
- Modify: `src/components/research/StockStatsTable.tsx`
- Modify: `src/components/tabs/ResearchTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `StockDetail`, `SavedValuation` from `src/types.ts`; `fetchStockDetail(ticker, { refresh })` from `src/services/stockService.ts`
- Produces:
  - `ResearchTab` adds optional `valuations?: Record<string, SavedValuation>` prop.
  - `App.tsx` passes `valuations={valuations}` into `<ResearchTab />`.

- [ ] **Step 1: Enrich `src/components/research/StockStatsTable.tsx`**

- Add a **Multi-Year Growth & Quality** section (rendered whenever `detail.anchors` is present or FCF Yield can be computed) showing:
  - `Rev CAGR (3Y / 5Y / 10Y)` (compact `tabular-nums` values, emerald if positive / rose if negative)
  - `FCF CAGR (3Y / 5Y / 10Y)`
  - `5Y Avg Operating Margin` & `5Y Avg FCF Margin`
  - `Share Count CAGR (5Y)` (emerald if `< 0` buybacks, amber if `> 0` dilution)
  - `SBC % of Revenue`
  - `FCF Yield` (computed from latest annual FCF / `detail.marketCap` when `!detail.currencyMismatch` and both are finite with `marketCap > 0`, falling back to `detail.freeCashflow / detail.marketCap`, with `minimumFractionDigits: 2, maximumFractionDigits: 2`)
- Ensure all `toLocaleString` calls in `StockStatsTable` pass explicit `minimumFractionDigits` + `maximumFractionDigits` and use `tabular-nums`.

- [ ] **Step 2: Upgrade `src/components/tabs/ResearchTab.tsx` and wire `src/App.tsx`**

- `ResearchTab.tsx`:
  - Add optional `valuations?: Record<string, SavedValuation>` prop.
  - In the stock detail header bar (between `"Back to Screeners"` and `"Value in Deep Dive"`), render:
    1. Compact **Data Source badge** when `detail.fundamentalsSource` is present (e.g., `EDGAR · 15Y`, `FMP · 5Y`, `Yahoo · 4Y`, optional `Filed YYYY-MM-DD`, and `Converted <CUR> → <CUR>` pill when `detail.currencyConvertedFrom` is set).
    2. Compact **↻ Refresh** button calling `fetchStockDetail(detail.ticker, { refresh: true })` with race-safe `requestIdRef` guard and `isRefreshing` spinner (updating `detail` in-place without flashing a full-page skeleton!).
    3. Clickable **Saved Fair Value pill** when `savedValuation?.baseFairValue != null && detail.price > 0`: shows `Fair Value $X.XX (+Y.Y%)` (emerald if undervalued, rose if overvalued) and opens Deep Dive on click (`onDeepDiveTicker?.(detail.ticker)`).
  - If `detail.currencyMismatch === true`, render a compact amber warning banner directly under `StockHero` noting raw statements are in `detail.reportedCurrency` while the quote is in `detail.currency`.
- `App.tsx`:
  - Pass `valuations={valuations}` into `<ResearchTab />`.

- [ ] **Step 3: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/components/research/StockStatsTable.tsx src/components/tabs/ResearchTab.tsx src/App.tsx
git commit -m "feat: enrich ResearchTab with multi-year stats, source/refresh controls, and saved valuation badge"
```
