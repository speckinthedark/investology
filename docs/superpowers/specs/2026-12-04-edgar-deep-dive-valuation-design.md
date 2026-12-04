# SEC EDGAR Fundamentals & Deep Dive Valuation Workbench — Design Spec

**Date:** 2026-12-04  
**Status:** Approved

---

## 1. Intent & Why

StockPulse's `Research` tab currently pulls financials from Yahoo Finance (`fundamentalsTimeSeries`), which caps history at ~4–5 years — too short to evaluate multi-cycle revenue growth, free-cash-flow margins, share buybacks/dilution, or build defensible DCF models. Meanwhile, the `Deep Dive` tab in `App.tsx` is parked behind a "Coming Soon" placeholder.

This feature integrates **SEC EDGAR's official free `companyfacts` JSON API** directly in TypeScript (`server/edgar.ts`, zero Python/Docker bloat, \$0/month) with automatic fallback to **free FMP `/stable/` (5Y)** and **Yahoo Finance**, unlocking 10–15+ years of standardized financial history for both `ResearchTab`'s `FinancialsChart` (`10Y` / `12Q`) and a newly activated **`Deep Dive` Valuation Workbench** (DCF with Bear/Base/Bull + Sensitivity Matrix, Reverse DCF, Exit Multiples / IRR, and per-ticker saved models in Firestore).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Fetch **10–15+ years of annual** (10-K / 20-F) and **up to 20 quarters** (10-Q) of fundamental history directly from **SEC EDGAR `companyfacts`** in pure TypeScript (`server/edgar.ts`), using a 3-tier fallback chain: **SEC EDGAR (10–15Y) → FMP Free (`limit=5`, when `FMP_API_KEY` is set) → Yahoo Finance**.
- **Persist parsed fundamentals in Firestore (`fundamentals/{ticker}`)** via `firebase-admin` (shared across users, surviving Cloud Run scale-to-zero restarts) so subsequent `Research` and `Deep Dive` loads read a compact ~6 KB doc and merge it with live Yahoo quotes (`price`, `marketCap`, `beta`) — plus support a 1-click **Refresh Financials** button (`?refresh=true`) for earnings day.
- Add a filing-aware **`POST /api/cron/fundamentals`** endpoint (same `CRON_SECRET` auth, Job #2 of GCP's 3 free Cloud Scheduler jobs, weekdays at 6:00 PM ET) covering **all portfolio holdings + all previously researched tickers in `fundamentals/`**: checks SEC `submissions/CIK##########.json` for a newer `10-K`/`10-Q`/`20-F` `filingDate` before re-downloading `companyfacts` (and refreshes non-SEC FMP/Yahoo docs only when >7 days old).
- Automatically normalize **non-USD filing currencies & ADRs** (e.g., `TSM` filing in `TWD`, `ASML` in `EUR`, `NVO` in `DKK`) into the stock's quote currency (`USD`) using Yahoo Finance FX and ADR-adjusted share count (`marketCap / price`), surfacing a clear badge (`EDGAR · 12Y · Converted TWD → USD`) instead of producing 30x–150x broken DCF numbers.
- Upgrade `GET /api/stock/detail/:ticker` to use this Firestore-backed fundamentals layer so `ResearchTab`'s `FinancialsChart` unlocks `10Y` and `12Q` automatically.
- Add `GET /api/fundamentals/:ticker` (with optional `?refresh=true`) returning joined annual fundamental history + live Yahoo quote/beta/marketCap + computed historical anchors (3Y/5Y/10Y Revenue & FCF CAGRs, Operating & FCF Margins, Share Count CAGR, SBC % of Revenue, Net Cash/Debt).
- Activate `Deep Dive` (`src/components/tabs/DeepDiveTab.tsx`) with:
  1. **DCF Calculator** (Bear / Base / Bull scenarios, 5Y / 10Y horizon, revenue growth, target FCF margin with smooth ramp, optional SBC deduction toggle, WACC, Perpetuity Growth or Exit EV/FCF Multiple terminal value, share buyback/dilution rate, Bear/Base/Bull bar chart, year-by-year PV projection table, and 5×5 WACC × Terminal Sensitivity Matrix).
  2. **Reverse DCF** ("What's Priced In?") solving via binary search for the implied annual revenue growth rate justifying today's share price and comparing it directly against actual historical 3Y/5Y/10Y CAGRs.
  3. **Exit Multiples (IRR)** projecting 5Y/10Y implied share price and annualized CAGR under target **EV/FCF** and **P/E** exit multiples.
  4. **Saved Valuation Models** persisted per user in Firestore (`users/{uid}/valuations/{ticker}`), storing `baseFairValue` and `priceAtSave` so the Saved Models strip compares saved fair values against live portfolio prices with zero background EDGAR/FMP calls on tab open.
- Integrate `Deep Dive` into `Sidebar` (remove "Soon" badge), `MobileBottomNav`, URL state (`?tab=deep-dive&ticker=NVDA`), `⌘K` Command Palette (`Deep Dive` nav + `Deep Dive <TICKER>`), and a 1-click **"Value in Deep Dive"** button from `ResearchTab`.

### Non-Goals
- No Python runtime or `edgartools` subprocess in Docker — keeps the existing lean `node:22-alpine` single-process container.
- No AI/LLM-generated DCF numbers in `Deep Dive` — all valuation math is 100% deterministic client-side TypeScript over real filings (existing `InsightsTab` / `agents/` stay untouched).
- No `CurrencyContext` (`USD`/`INR`/`AUD` header toggle) conversion on per-share DCF fair values or company financial statements — those stay in the stock's quote currency (`USD` for US stocks/ADRs, matching `ResearchTab`).

### Anti-Goals
- Never group SEC EDGAR XBRL facts by `entry.fy` (comparative prior-year rows inside a 10-K carry the filing's `fy`, which causes silent overwrites) — always bucket by period `end` date and keep the latest `filed` amendment, filtering annual duration facts strictly to 330–400 days.
- Never log `FMP_API_KEY` or full FMP URLs containing `apikey=` in server logs or error messages.
- Never display `NaN`, `Infinity`, or negative implied share prices (validate WACC > TGR cleanly; floor implied share price at `$0.00`), and never run DCF silently on unconverted non-USD statements (if FX conversion fails on an ADR, flag `currencyMismatch: true` and show an explicit warning).

---

## 3. Approaches Considered

### Data Source
- **Paid FMP Premium+ (10–30Y):** Cleanest plug-and-play statements, rejected to avoid ongoing monthly subscription cost (FMP Free/Starter cap at 5Y).
- **Python `edgartools` in Docker:** Mature XBRL parser and opens door to 10-K text extraction, rejected for now to avoid adding Python + `pandas`/`pyarrow`/`lxml` (~600–900 MB) and Node ↔ Python IPC to the lean `node:22-alpine` Cloud Run container.
- **Direct SEC EDGAR `companyfacts` JSON in TypeScript + Free FMP (5Y) / Yahoo fallback — Chosen:** \$0/month, 10–15+ years of official US/20-F history, pure TypeScript, zero Docker bloat, and uses the free `FMP_API_KEY` already in `.env` as a normalized fallback.

### Valuation Workbench Scope
- **Approach A (Full Workbench — Chosen):** DCF (Bear/Base/Bull + Sensitivity Matrix) + Reverse DCF + Exit Multiples (IRR) + Firestore-saved per-ticker models.
- **Approach B (Ephemeral Single-Case DCF):** Faster build without Firestore changes, rejected because Reverse DCF, scenarios, and saved fair-value targets are core to ongoing research.

---

## 4. Backend Architecture (`server/edgar.ts`, `server/fmp.ts`, `server/fundamentals.ts`)

### 4.1 SEC EDGAR Client (`server/edgar.ts`)
- **Required SEC header:** Sends `User-Agent: ${process.env.SEC_USER_AGENT || 'StockPulseTracker/1.0 (personal-portfolio-app)'}` and `Accept-Encoding: gzip` on all requests to `sec.gov` / `data.sec.gov`.
- **Ticker → CIK Map:** Fetches `https://www.sec.gov/files/company_tickers.json`, caches in memory for 24h (with in-flight deduplication), normalizes ticker variants (`BRK-B` ↔ `BRK.B`).
- **Lightweight filing metadata check (`fetchLatestFilingDate`):** Calls `GET https://data.sec.gov/submissions/CIK${cik10}.json` and returns the newest `filingDate` among `10-K`, `10-K/A`, `20-F`, `20-F/A`, `10-Q`, `10-Q/A` — used by `POST /api/cron/fundamentals` to skip re-downloading `companyfacts` unless a new filing has been published since `stored.latestFilingDate`.
- **`companyfacts` Fetch:** `GET https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json` (with in-flight deduplication per ticker) + records `latestFilingDate` from the newest `filed` date observed across extracted facts.
- **Pure XBRL Parser (`parseEdgarCompanyFacts`):**
  - Searches `us-gaap` then `ifrs-full` (and `dei` for shares) using curated tag-priority lists per metric (`revenue`, `grossProfit`, `operatingIncome`, `netIncome`, `eps`, `operatingCashFlow`, `capex`, `stockBasedCompensation`, `cashAndEquivalents`, `totalDebt`, `totalAssets`, `totalLiabilities`, `dilutedShares`).
  - **Annual duration metrics:** Forms in `{'10-K', '10-K/A', '20-F', '20-F/A'}` with `end - start` strictly between `330` and `400` days; deduplicated by fiscal-year bucket (derived from `end` date) keeping the latest `filed` date so restated comparatives win cleanly.
  - **Annual balance-sheet instant metrics:** Forms in `{'10-K', '10-K/A', '20-F', '20-F/A'}` matched to each annual period's `end` date (±10 days), latest `filed` date wins.
  - **Quarterly duration metrics (for `ResearchTab` `FinancialsChart`):** Forms in `{'10-Q', '10-Q/A'}` with `end - start` strictly between `70` and `115` days (standalone single quarters, never 6M/9M YTD cumulative rows!), capped to latest 20 quarters.
  - **Currency detection:** Captures the dominant ISO currency unit key (e.g., `USD`, `EUR`, `TWD`, `DKK`) directly from the XBRL `units` object (`reportedCurrency`).
  - Computes `freeCashFlow = operatingCashFlow - Math.abs(capex)` when both are present.
  - Limits annuals to the latest 15 fiscal years sorted ascending (`FY2011`..`FY2025`).

### 4.2 Free FMP Fallback (`server/fmp.ts`)
- Only invoked when `process.env.FMP_API_KEY` is present and EDGAR has no CIK or returns `< 3` usable annual revenue periods.
- Calls FMP `/stable/` (`income-statement`, `balance-sheet-statement`, `cash-flow-statement`) with `limit=5` (matching free-tier limits; never triggers `402`/`403` from oversized limits), sanitized error logs (never logging `apikey=`).

### 4.3 Firestore-Backed Fundamentals Store, ADR Normalization & Daily Refresh (`server/fundamentals.ts`)
- **Persistent Firestore document: `fundamentals/{docId}`** (where `docId = ticker.replace(/\//g, '-')`, server-managed via `firebase-admin`; falls back transparently to in-memory cache if Firebase Admin is unavailable locally):
  ```ts
  export interface StoredFundamentals {
    ticker: string;
    source: 'edgar' | 'fmp' | 'yahoo';
    cik?: string | null;
    reportedCurrency: string;               // raw filing currency (e.g. "USD", "TWD", "EUR")
    latestFilingDate: string | null;        // "YYYY-MM-DD" of newest 10-K/10-Q/20-F seen
    annuals: AnnualFinancials[];            // up to 15Y raw-currency statements, ascending
    quarterlies: QuarterlyFinancials[];     // up to 20Q raw-currency statements, ascending
    refreshedAt: string;                    // ISO timestamp
  }
  ```
- **Read-through fetch (`getOrFetchStoredFundamentals(deps, ticker, { forceRefresh })`):**
  1. If `!forceRefresh`, read `fundamentals/{docId}` from Firestore (or in-memory fallback). On hit, return immediately without hitting EDGAR/FMP!
  2. On miss or `forceRefresh`, run the 3-tier fetch (**SEC EDGAR → Free FMP `limit=5` → Yahoo Finance `fundamentalsTimeSeries`**), write the compact `StoredFundamentals` doc to Firestore, and return it.
- **ADR / Non-USD Reporting Normalization *(our call)*:**
  - Always performed at serve time against the **live** Yahoo `quote.currency` and live FX rate so stored statements stay raw/canonical and FX rates never go stale!
  - When `reportedCurrency !== quoteCurrency`: fetches live FX conversion rate via `fetchFxRateToUsd` (or direct pair `${reportedCurrency}${quoteCurrency}=X` / inverse), scales all monetary statement values into `quoteCurrency`, uses `marketCap / price` for `latestBalanceSheet.dilutedShares`, and sets `currencyConvertedFrom: reportedCurrency`.
  - If FX lookup fails for an unsupported currency, sets `currencyMismatch: true` so the UI displays a clear warning instead of running invalid DCF math.
- **Daily Background Refresh (`runDailyFundamentalsRefresh(deps, { force })`):**
  - Collects the union of **(a) all holding tickers across all users in `users/*/holdings`** and **(b) all previously researched tickers already stored in `fundamentals/`**.
  - Iterates tickers sequentially with polite SEC throttling (~150ms spacing, well below SEC's 10 req/s limit) and per-ticker `try/catch` isolation:
    - If no `StoredFundamentals` doc exists yet (new holding): fetches and stores it (`prewarmed`).
    - If `stored.source === 'edgar'` and `!force`: checks `fetchLatestFilingDate(cik)`; **only** re-downloads `companyfacts` and writes to Firestore if `newestFilingDate > stored.latestFilingDate` (otherwise marks `unchanged`!).
    - If `stored.source !== 'edgar'` (FMP/Yahoo non-SEC ticker) and `!force`: re-fetches only when `refreshedAt` is older than **7 days**.
  - Returns `{ totalTickers, refreshed, prewarmed, unchanged, errors }`.
- **Historical Anchors (`computeHistoricalAnchors`):** Computes `revenueCagr3Y/5Y/10Y`, `fcfCagr3Y/5Y/10Y`, `avgOperatingMargin5Y`, `avgFcfMargin5Y`, `latestFcfMargin`, `latestOperatingMargin`, `latestNetMargin`, `shareCountCagr5Y`, and `latestSbcPctRevenue`.

### 4.4 Express Routes (`server.ts`)
- **New route (registered above `/api/stock/:ticker` catch-all!):** `GET /api/fundamentals/:ticker` (optional `?refresh=true` query param) → reads/stores `fundamentals/{ticker}`, merges live Yahoo quote + ADR normalization + historical anchors, returns `DeepDiveFundamentals` (including `refreshedAt` and `latestFilingDate`).
- **New cron route:** `POST /api/cron/fundamentals` (`Authorization: Bearer <CRON_SECRET>` via `verifyCronSecret`, optional `{ force?: boolean }`) → runs `runDailyFundamentalsRefresh(...)`.
- **Upgraded route:** `GET /api/stock/detail/:ticker` → populates `annual*` and `quarterly*` arrays from `getOrFetchStoredFundamentals` (unlocking instant cached `10Y` / `12Q` in `FinancialsChart` automatically, with seamless Yahoo fallback).
- **Env & Docs:** Document optional `FMP_API_KEY` and `SEC_USER_AGENT` in `.env.example`, and append Cloud Scheduler Job #2 (`daily-fundamentals-refresh`, `0 18 * * 1-5` `America/New_York` → `POST /api/cron/fundamentals`) to [docs/snapshot-cron-setup.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/snapshot-cron-setup.md).

---

## 5. Pure Valuation Math (`src/lib/valuationMath.ts`)

All models are pure, unit-tested TypeScript functions:

```ts
export type TerminalMethod = 'perpetuity' | 'multiple';
export type ScenarioKey = 'bear' | 'base' | 'bull';

export interface DCFScenarioAssumptions {
  horizonYears: 5 | 10;
  revenueGrowthPct: number;        // %
  targetFcfMarginPct: number;      // %
  waccPct: number;                 // %
  terminalMethod: TerminalMethod;
  terminalGrowthPct: number;       // %
  terminalMultiple: number;        // EV / FCF
  shareChangePct: number;          // annual share count change % (-2 = buybacks, +1 = dilution)
  sbcAdjust: boolean;              // subtract latestSbcPctRevenue from projected FCF margin
}

export interface ExitMultiplesAssumptions {
  horizonYears: 5 | 10;
  revenueGrowthPct: number;
  targetFcfMarginPct: number;
  targetNetMarginPct: number;
  targetEvFcfMultiple: number;
  targetPeMultiple: number;
  shareChangePct: number;
}
```

1. **Default Seeding (`buildDefaultValuation(fundamentals)`):**
   - Seeds **Base** from real company history (clamped: revenue growth `[-5, 35]%`, FCF margin `[2, 55]%`, WACC `Math.max(7, Math.min(14, round1(4.2 + (beta ?? 1.1) * 5.0)))`, terminal growth `2.5%`, terminal EV/FCF multiple `18`, share change `[-6, 6]%`, `sbcAdjust: false`).
   - Seeds **Bear** (`growth -4%`, `fcfMargin -3%`, `wacc +1.5%`, `tgr -0.5%`, `multiple -4`) and **Bull** (`growth +4%`, `fcfMargin +3%`, `wacc -1.0%`, `tgr +0.5%`, `multiple +4`).
   - Seeds **Exit Multiples** from Base growth/margins + `targetEvFcfMultiple: 20`, `targetPeMultiple: 22`.
2. **DCF (`computeDCF`):** Projects Year $1 \dots N$ Revenue (`Rev_0 * (1+g)^t`), linearly ramps FCF margin from current clamped margin to `targetFcfMarginPct` (minus SBC % if `sbcAdjust` enabled), discounts FCFs + Terminal Value (Perpetuity requiring `WACC > TGR`, or Exit EV/FCF Multiple), adds Net Cash (`Cash - TotalDebt`), divides by projected diluted shares (`Shares_0 * (1+s)^N`), floors at `$0.00`, and returns `impliedSharePrice`, `upsidePct`, `marginOfSafetyPct`, `enterpriseValue`, `equityValue`, `terminalValuePV`, and `projections[]`.
3. **5×5 Sensitivity Matrix (`computeSensitivityMatrix`):** Rows `WACC + [-2, -1, 0, +1, +2]%` (floor `3%`) × Cols `TGR + [-1, -0.5, 0, +0.5, +1]%` (`[0, 6]%`) or `Multiple + [-4, -2, 0, +2, +4]x` (floor `4x`).
4. **Reverse DCF (`computeReverseDCF`):** 60-iteration binary search over `revenueGrowthPct ∈ [-30, +80]%` finding `g*` matching `currentPrice`, returning `status: 'solved' | 'below_min' | 'above_max' | 'invalid'` and comparing against actual 3Y / 5Y / 10Y historical revenue CAGR.
5. **Exit Multiples (`computeExitMultiples`):** Projects Year $N$ EV/FCF and P/E future share prices, total return %, and annualized IRR (`(futurePrice / currentPrice)^(1/N) - 1`).

---

## 6. Firestore Persistence & Rules

### Document: `users/{uid}/valuations/{ticker}`
```ts
export interface SavedValuation {
  ticker: string;
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  exitMultiples: ExitMultiplesAssumptions;
  baseFairValue: number | null;     // cached at save time for instant Saved Models strip comparison
  priceAtSave: number | null;
  notes?: string;
  updatedAt: string;
}
```
- **Firestore Security Rules (`firestore.rules`):**
  ```
  match /valuations/{ticker} {
    allow read: if isOwner(uid);
    allow create, update: if isOwner(uid) && isValidValuation(request.resource.data);
    allow delete: if isOwner(uid);
  }
  ```
  (`isValidValuation` validates `ticker is string`, `scenarios is map`, `exitMultiples is map`, `updatedAt is string`.)
- **Hook (`src/hooks/useValuations.ts`):** Real-time `onSnapshot` subscription on `users/{uid}/valuations` exposing `{ valuations, saveValuation, deleteValuation }`.
- **Saved Models Strip *(our call)*:** Compares `baseFairValue` live against `stockPrices[ticker]?.price` for held tickers (zero background EDGAR/FMP calls on tab open!) and displays `baseFairValue` + saved date for unheld saved tickers.

---

## 7. Frontend UI & Navigation

Split cleanly into focused components under `src/components/deep-dive/`:
- `src/components/tabs/DeepDiveTab.tsx`: Ticker search bar, quick-pick holdings pills, Saved Models strip, data source & freshness badge (`EDGAR · 12Y`, `FMP · 5Y`, `Yahoo · 4Y`, latest filing date, plus `Converted <CUR> → USD` badge when ADR-converted), 1-click **↻ Refresh Financials** button (`?refresh=true`), currency-mismatch warning banner if FX failed, calculator sub-tabs (`DCF Model`, `Reverse DCF`, `Exit Multiples`), and `Save Model` / `Reset Defaults` / `Delete Saved` actions.
- `src/components/deep-dive/HistoricalAnchorsStrip.tsx`: Compact stat strip (3Y/5Y/10Y Rev & FCF CAGRs, Operating & FCF Margins, Net Cash/Debt, Share Count CAGR, SBC % of Revenue) + collapsible 10–15Y historical table.
- `src/components/deep-dive/DCFCalculator.tsx`: Bear/Base/Bull tabs, sliders + numeric inputs, Fair Value / Current Price / Upside / Margin of Safety cards, Bear-Base-Bull Recharts bar chart, Year-by-Year PV table, and 5×5 Sensitivity Matrix.
- `src/components/deep-dive/ReverseDCFPanel.tsx`: Implied growth rate vs. actual 3Y/5Y/10Y CAGRs with live WACC / Target Margin / Terminal sliders.
- `src/components/deep-dive/ExitMultiplesPanel.tsx`: 5Y / 10Y EV/FCF and P/E exit multiple projections with implied future price, total return %, and annualized IRR.
- **Navigation wiring:**
  - `Sidebar.tsx`: Move `Deep Dive` (`BrainCircuit`) into main `NAV_ITEMS` (remove dimmed "Soon" pill).
  - `MobileBottomNav.tsx`: Add `Deep Dive` (`BrainCircuit`) to `NAV_ITEMS`.
  - `urlState.ts`: Add `'deep-dive'` to `TICKER_TABS` (`?tab=deep-dive&ticker=NVDA`).
  - `commandSearch.ts` & `CommandPalette.tsx`: Add `Deep Dive` nav item + `Deep Dive <TICKER>` for held tickers.
  - `ResearchTab.tsx`: Add a 1-click **"Value in Deep Dive"** button in the stock detail header bar.

---

## 8. Left to the Builder
- Exact slider bounds/steps and responsive mobile layout for the Deep Dive sub-components.
- Unit tests covering `server/edgar.ts` (XBRL annual 330–400d duration filter, latest `filed` restatement dedup, comparative `fy` trap, IFRS fallback, standalone 70–115d quarters, currency unit detection), `server/fmp.ts` (`limit=5`, 12h cache, API key redaction), `server/fundamentals.ts` (3-tier fallback + ADR currency & share-count normalization), `src/lib/valuationMath.ts`, `urlState.ts`, and `commandSearch.ts`.
