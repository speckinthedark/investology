# Research Tab Fundamentals Upgrade & EDGAR Gross Profit Fix — Design Spec

**Date:** 2026-12-04  
**Status:** Approved

---

## 1. Intent & Why

Two immediate gaps surfaced when running the newly shipped SEC EDGAR fundamentals pipeline:
1. **Gross Profit 4-year truncation bug:** Many large US filers (e.g., GOOGL, AMZN, META, NFLX) do not tag `us-gaap:GrossProfit` directly in older or recent 10-Ks/10-Qs — instead they tag `CostOfRevenue` / `CostOfGoodsAndServicesSold`. Because `server/edgar.ts` only reads `GrossProfit`, `annualGrossProfit` comes back empty/partial and `GET /api/stock/detail/:ticker` falls back to Yahoo Finance's 4-year cap while Revenue and Net Income span 10–15 years.
2. **Underutilized 10–15Y data on `ResearchTab`:** `FinancialsChart` only renders raw dollar bars for 3 tabs (Income, Balance Sheet, Cash Flow), and `StockStatsTable` only shows point-in-time Yahoo ratios — leaving our stored 10–15Y Operating Income, EPS, Diluted Shares, SBC, Margins, and CAGRs unused on `ResearchTab`.

---

## 2. Approaches Considered

- **Option A (Chart-only upgrade):** Upgrade `FinancialsChart` with Operating Income, Margins tab, Per-Share/Dilution tab, YoY tooltips, and a Data Table toggle. Leaves `StockStatsTable` and `ResearchTab` header unchanged.
- **Option B (Full Research Fundamentals Upgrade + Gross Profit Fix — Chosen):** Everything in Option A, plus enriching `StockStatsTable` with 3Y/5Y/10Y CAGRs and FCF Yield / ROIC proxy, surfacing a Data Source & 1-click Refresh control on `ResearchTab`, and showing a live Saved Valuation badge when the ticker has a saved Deep Dive model.

---

## 3. Design

### 3.1 EDGAR Gross Profit Derivation & Schema Version (`server/edgar.ts`, `server/fundamentals.ts`)
- Add `COST_OF_REVENUE_TAGS`:
  - `us-gaap`: `CostOfRevenue`, `CostOfGoodsAndServicesSold`, `CostOfGoodsSold`, `CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization`, `CostOfServices`
  - `ifrs-full`: `CostOfSales`
- In `parseEdgarCompanyFacts`, extract annual & quarterly `costOfRevenue` (using the same 330–400d / 70–115d + Q4 `Annual - 9M` derivation used for income). Whenever direct `grossProfit` is `null` for a period and both `revenue` and `costOfRevenue` are finite, compute `grossProfit = revenue - Math.abs(costOfRevenue)` (taking care: in XBRL `CostOfRevenue` is positive, so `revenue - costOfRevenue`; if negative only on rare credit, keep signed subtraction `revenue - costOfRevenue` when `costOfRevenue >= 0`).
- Also extract optional quarterly `operatingIncome`, `eps`, `dilutedShares`, and `stockBasedCompensation` on `QuarterlyFinancials` so quarterly Margins and Per-Share/Dilution views work cleanly.
- Add `parserVersion?: number` to `StoredFundamentals` and bump `CURRENT_FUNDAMENTALS_PARSER_VERSION = 2`. In `getOrFetchStoredFundamentals`, automatically re-fetch once when `stored.source === 'edgar' && (stored.parserVersion ?? 1) < 2`, so previously cached v1 Firestore docs upgrade transparently without manual intervention.

### 3.2 Enriched `StockDetail` Payload (`src/types.ts`, `server/fundamentals.ts`, `server.ts`)
- Extend `StockDetail` with:
  - `currency?: string`, `fundamentalsSource?: FundamentalsSource`, `latestFilingDate?: string | null`, `fundamentalsRefreshedAt?: string | null`, `currencyConvertedFrom?: string | null`, `currencyMismatch?: boolean`, `anchors?: HistoricalAnchors | null`
  - Additional period series: `annualOperatingIncome`, `quarterlyOperatingIncome`, `annualEps`, `quarterlyEps`, `annualDilutedShares`, `quarterlyDilutedShares`, `annualStockBasedCompensation`, `quarterlyStockBasedCompensation`
- Support `?refresh=true` on `GET /api/stock/detail/:ticker` (forwarding `{ forceRefresh: true }` to `getOrFetchStoredFundamentals`) and wire `fetchStockDetail(ticker, { refresh? })` in `src/services/stockService.ts`.
- Fix `pickPeriods` for `annualGrossProfit` / `quarterlyGrossProfit`: if primary has fewer periods than Yahoo fallback only because of partial EDGAR coverage (unlikely once derived, still safer), prefer whichever has more periods when primary has `< 4` and fallback has more.

### 3.3 Upgraded `FinancialsChart` (`src/components/research/FinancialsChart.tsx`)
- **5 statement tabs:**
  1. **Income:** `Revenue`, `Gross Profit`, `Operating Income` *(new)*, `Net Income` (Bar chart)
  2. **Margins *(new)*:** `Gross Margin %`, `Operating Margin %`, `Net Margin %`, `FCF Margin %` (Recharts `LineChart` with `%` axis & clean dots, computed from aligned periods so 10–15Y margin expansion/compression is immediately visible)
  3. **Balance Sheet:** `Total Assets`, `Total Liabilities`, `Net Cash` (Bar chart)
  4. **Cash Flow:** `Free Cash Flow`, `Operating CF`, `Investing CF`, `Financing CF` (Bar chart)
  5. **Per-Share *(new)*:** `Diluted EPS` (Bar), `Diluted Shares` (Line/Bar), `SBC % of Revenue` (Line %) — selectable metrics with proper axis formatting (`$` EPS, `M/B` shares, `%` SBC)
- **Chart / Table view toggle:** Compact `Chart | Table` segmented button in the header — `Table` renders a clean scrollable `tabular-nums` multi-period table of all metrics in the active tab with YoY % delta row/tooltip.
- **YoY Growth % in tooltips:** When hovering any bar on Income, Balance Sheet, Cash Flow, or Per-Share, display the YoY `%` change (or QoQ/YoY for quarterly) alongside the formatted value (using `detail.currency` prefix, honoring `currencyMismatch ? reportedCurrency : currency` for raw statement rows).
- **Period count options:** Extend `ALL_ANNUAL_COUNTS` to `3Y`, `5Y`, `10Y`, `Max` (up to 15Y) and `ALL_QUARTERLY_COUNTS` to `4Q`, `8Q`, `12Q`, `Max` (up to 20Q).

### 3.4 Enriched `StockStatsTable` & `ResearchTab` Header (`StockStatsTable.tsx`, `ResearchTab.tsx`, `App.tsx`)
- **`StockStatsTable`:** Add a **Multi-Year Growth & Quality** section (when `detail.anchors` is present) displaying:
  - `Rev CAGR (3Y / 5Y / 10Y)`
  - `FCF CAGR (3Y / 5Y / 10Y)`
  - `5Y Avg Operating Margin` & `5Y Avg FCF Margin`
  - `Share Count CAGR (5Y)` (green for buybacks, amber for dilution)
  - `SBC % of Revenue`
  - `FCF Yield` (`latestFcf / marketCap`, when both positive)
- **`ResearchTab` Header:**
  - Show compact data source badge (`EDGAR · 15Y`, `FMP · 5Y`, `Yahoo · 4Y` + latest filing date + ADR `Converted <CUR> → USD` badge or amber mismatch warning) and a 1-click **↻ Refresh** button calling `fetchStockDetail(ticker, { refresh: true })`.
  - Pass `savedValuation?: SavedValuation` from `App.tsx` (reusing `useValuations(user)` — zero extra Firestore reads). When a saved model exists with `baseFairValue !== null`, render a clickable **Saved Fair Value pill** (e.g. `Fair Value $185.00 (+14.2%)`) next to `"Value in Deep Dive"` that opens that ticker directly in Deep Dive.

---

## 4. Non-Goals & Guardrails
- Keep valuation modeling (sliders, Bear/Base/Bull DCF, Reverse DCF, Exit Multiples) inside `Deep Dive` — `ResearchTab` stays focused on **reading** historical fundamentals and jumping to `Deep Dive`.
- Keep all statement/per-share figures in the stock's quote currency (no header `CurrencyContext` conversion), `tabular-nums` on every number, `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls, and dark theme (`bg-zinc-950`/`bg-zinc-900`, `border-zinc-800`).
- Zero new npm dependencies.
