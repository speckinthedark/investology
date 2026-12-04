# UI/UX Polish Pass — Design Spec

**Date:** 2026-12-04  
**Phase:** Phase 2 of 3 (High-Impact UI Polish Pass)  
**Status:** Draft (pending approval)

---

## 1. Intent & Why

With Phase 1's daily snapshot and benchmark curve in place, the core portfolio workflow still carries several day-to-day UX papercuts uncovered during the codebase audit:
- The ~160px KPI hero header stays expanded on every tab, starving `Research`, `Transactions`, `Connections`, and `Earnings Prep` of vertical space.
- The `USD / INR / AUD` currency button only converts `Total Portfolio Value`, leaving Cash, Total Gain, Today, Overview, Performance, and Transactions hardcoded in USD.
- Initial quote loading flashes `$0.00 (0.00%)` gains while falling back to `averagePrice`, and a single failing ticker aborts the entire `Promise.all` refresh.
- Manual transaction entry (`TransactionModal`, `addTransaction`) is dead weight because SnapTrade brokerage sync is the source of truth and overwrites manual edits.
- `Overview` and `Performance` duplicate the Sector Donut with conflicting color palettes, sparkline labels/colors disagree (`21D` vs 35-day data), treemap cells and Performance rows aren't clickable, URL refresh/Back resets to Overview, mobile row actions are invisible (`opacity-0`), and `AssetDetailPanel` leaks share counts when privacy mode is on.

Phase 2 resolves all of these in a cohesive frontend-only polish pass with zero Firestore schema or backend API changes.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Reclaim ~110px of vertical viewport space on secondary tabs via an **adaptive KPI header** (full hero on `Overview` & `Performance`, compact ~48px single-row bar on all other tabs).
- Make the `USD / INR / AUD` toggle consistent across all portfolio dollar amounts via a shared **`CurrencyContext`**.
- Harden quote fetching (`Promise.allSettled`), eliminate initial `$0.00` gain flashes with clean skeletons, and display a subtle `"Updated Xm ago"` indicator.
- Completely remove manual transaction creation/editing (`TransactionModal.tsx`, `addTransaction`, `onEdit`), guide empty portfolios straight to **Connections**, and expose the already-implemented `CASH` filter pill in `TransactionsTab`.
- Unify sector colors across the app, remove the duplicate Sector Donut from `PerformanceTab`, make Treemap cells and Performance rows/contributors jump to `Research`, sync active tab & research ticker to the URL (`?tab=...&ticker=...`), add `tabular-nums` across financial readouts, fix mobile touch actions, and enforce privacy masking in `AssetDetailPanel`.

### Non-Goals
- No backend API changes, Firestore schema changes, or Firestore rule changes.
- No `⌘K` command palette or SnapTrade cash-balance syncing (deferred to Phase 3).
- No changes to the `Deep Dive` placeholder or `EarningsPrepTab` story workflow (other than getting the compact KPI bar).
- No renaming of the `Investology` brand header in `Sidebar.tsx` *(our call — left untouched unless requested)*.

### Anti-Goals
- Never convert **public per-share US stock prices** (e.g., AAPL `$228.50`, Avg Cost, Research tab quotes, or `CashBalanceModal`'s USD input) into INR/AUD — US stock prices stay in USD; only **portfolio & position monetary totals** (Total Value, Cash, Total Gain $, Today $, Cost Basis, Market Value, Unrealized P/L, Top Contributors $, Portfolio Value chart $, PortfolioCallout value/gain, and Transaction Totals) convert with `CurrencyContext` *(our call)*.
- Never leak dollar amounts or share counts when `usePrivacy()` is active.
- Never break desktop dual-pane independent scrolling on `ResearchTab` (`lg:overflow-hidden`).

---

## 3. Approaches Considered

### Approach A: Focused Polish + De-duplication — **Chosen**
Applies the full adaptive header, `CurrencyContext`, resilient `Promise.allSettled` loading + skeletons, URL state sync, `tabular-nums`, unified sector palette, clickable charts/rows, mobile touch & privacy fixes, **plus** deletes `TransactionModal.tsx` / `addTransaction` / `onEdit` completely and removes the redundant Sector Donut from `PerformanceTab`.
- **Tradeoff:** Removes inline transaction editing along with adding, and narrows `PerformanceTab`'s right column to `Top Contributors` — chosen because SnapTrade sync overwrites manual transaction edits anyway, and `OverviewTab` already owns the interactive Sector Donut.

### Approach B: Minimal Non-Breaking Polish
Same header, currency, loading, URL, and privacy fixes, but retains `TransactionModal` for row editing and keeps `PerformanceTab`'s duplicate Sector Donut.
- **Tradeoff:** Smaller visual diff on `PerformanceTab` and keeps row editing, at the cost of preserving dead/overwritten edit flows and duplicate donuts.

---

## 4. Detailed Design

### 4.1 Adaptive KPI Header (`src/App.tsx`)
- **Full Hero Mode (`activeTab === 'overview' || activeTab === 'performance'`):**
  Keeps the current spacious KPI hero (`Total Portfolio Value`, `USD/INR/AUD` pill, eye privacy toggle, `Cash` clickable modal trigger, `Total Gain`, `Today`, `S&P 500 YTD`, `SnaptradeStatusPill`, mobile `AccountMenu`), upgraded with:
  - `tabular-nums` on every number.
  - Full `CurrencyContext` formatting on Total Portfolio Value, Cash, Total Gain $, and Today $.
  - Loading skeletons for `Total Gain` and `Today` (and subtle pulse on `Total Portfolio Value` when `holdings.length > 0 && isInitialQuoteLoad`), replacing the fake `$0.00 (0.00%)` flash before quotes arrive.
  - Subtle `"Updated Xm ago"` (or `"Just now"`) muted label near the top-right status controls once quotes have loaded.
- **Compact Bar Mode (`activeTab` is `'research' | 'transactions' | 'connections' | 'earnings-prep' | 'deep-dive'`):**
  Single-row `h-12` (`px-4 sm:px-6`) bar on `bg-zinc-900 border-b border-zinc-800` displaying:
  - Left: Total Portfolio Value (`text-base font-bold text-white tabular-nums`, masked if `isHidden`), Today's change (`text-xs font-bold tabular-nums` colored emerald/rose, showing `%` always and `$` masked if hidden, or skeleton while loading), Currency toggle button (`USD`/`INR`/`AUD`), Privacy eye toggle.
  - Right: `"Updated Xm ago"` muted indicator (`hidden sm:inline`), `SnaptradeStatusPill`, and mobile `AccountMenu`.

### 4.2 Full-App `CurrencyContext` (`src/contexts/CurrencyContext.tsx`)
Mirrors `PrivacyContext.tsx`:
```ts
export type Currency = 'USD' | 'INR' | 'AUD';

export interface CurrencyContextValue {
  currency: Currency;
  cycleCurrency: () => void;
  fxRates: { INR: number | null; AUD: number | null };
  rate: number;           // 1 for USD (or when target FX rate is null)
  symbol: string;         // '$' | '₹' | 'A$' (falls back to '$' if rate unavailable)
  formatMoney: (usdAmount: number, opts?: { signed?: boolean; decimals?: number; compact?: boolean }) => string;
}
```
- **Locale & digits:** Uses `'en-IN'` grouping when `currency === 'INR'` (and rate is available), `undefined` otherwise; always passes both `minimumFractionDigits` and `maximumFractionDigits` (default `2`, or `0` when `decimals: 0`, e.g., Top Contributors bars).
- **Compact mode (`compact: true`):** Used for `PortfolioPerformanceChart`'s `Value $` Y-axis ticks (e.g., `$120k`, `₹1.0Cr` / `₹100L` or `₹10,000k` — clean `k` / `M` scaling with the active currency symbol).
- **Fallback:** If the selected non-USD FX rate hasn't loaded yet (`null`), transparently formats in USD (`$`) until FX resolves so UI never renders `NaN` or wrong symbols.
- **Persistence *(our call)*:** Persist selected currency in `localStorage` (`stockpulse_currency`) with safe try/catch so refreshing keeps the user's preferred currency.
- **Where `formatMoney` applies:**
  - `App.tsx`: Total Portfolio Value, Cash, Total Gain $, Today $
  - `OverviewTab.tsx`: Holdings `Mkt Value`, `Gain / Loss $`, Treemap Tooltip (`Value`, `Cost Basis`, `Market Val`)
  - `PerformanceTab.tsx`: `Unrealized P/L` card + cost basis sub-label, Holdings `Unrealized P/L` & `Mkt Value`, `Top Contributors` dollar labels
  - `PortfolioPerformanceChart.tsx`: `Value $` Y-axis, Day 1 baseline value, `Value $` tooltip (`Total Value`, `Cost Basis`, `Unrealized Gain`)
  - `TransactionsTab.tsx`: `Total` column (note: `Price` stays USD per-share)
  - `PortfolioCallout.tsx`: `current value` and `gain $` (note: `avg. cost` stays USD per-share)
- **What stays USD:** Public stock `Price`, `Avg Cost`, `ResearchTab` quotes/financials, `AssetDetailPanel` per-share price, `CashBalanceModal` input (add subtle `"USD"` label next to the `$` prefix so users know entered cash is USD), and CSV exports (keep raw USD numeric columns for data portability).

### 4.3 Resilient Quote Refresh & Loading States (`src/App.tsx`, `src/services/stockService.ts`)
- **Remove fabricated `mockStockData` fallback (`src/services/stockService.ts`) *(our call)*:** Currently `fetchStockData` falls back to `fetchStockFromAI` (`/api/stock-ai/:ticker`), which catches all errors and returns random `$100–$300` fake prices/sectors via `mockStockData(ticker)` — so `fetchStockData` never rejects and silently corrupts portfolio totals on outages. Keep `/api/stock-ai/:ticker` as the documented Gemini fallback, remove `mockStockData`, and throw if both Yahoo Finance and `/api/stock-ai/:ticker` fail so `Promise.allSettled` actually detects failed tickers and preserves any previously loaded real quote.
- Replace `Promise.all` in `refreshPrices` with `Promise.allSettled`:
  - Merge fulfilled ticker entries into `stockPrices` (`prev => ({ ...prev, ...nextEntries })`) so a partial failure never wipes previously loaded prices.
  - If some tickers fail, toast a concise warning naming up to 3 failed tickers (e.g. `Failed to refresh: XYZ, ABC`).
  - Track `hasLoadedPrices` (becomes `true` once the first `refreshPrices` settles, or immediately when `holdings.length === 0`) and `pricesUpdatedAt: Date | null`.
  - Also re-fetch quotes automatically for **newly added holdings** (e.g. after SnapTrade sync adds a ticker not yet in `stockPrices`) instead of only when `Object.keys(stockPrices).length === 0`.
- **Relative timestamp:** Lightweight 30s tick or derived display (`Just now`, `2m ago`, `1h ago`) next to the header status controls so users always know quote freshness.
- **Loading skeletons:** While `holdings.length > 0 && !hasLoadedPrices`:
  - KPI header renders pulsing zinc skeleton bars for `Total Gain` and `Today` (and for `Total Portfolio Value` rather than summing cost-basis fallbacks).
  - `OverviewTab` and `PerformanceTab` show subtle shimmer placeholders for price/gain cells of tickers missing from `stockPrices`.

### 4.4 Remove Manual Transaction Entry & Expose `CASH` Filter
- **Delete:** `src/components/TransactionModal.tsx`.
- **Remove from `src/hooks/usePortfolio.ts`:** Remove `addTransaction` and its export (keep `recalcHolding` if used by `deleteTransaction`, plus `setCashBalance`, `bulkImportTransactions`, `deleteTransaction`, `deleteHolding`, `clearAllTransactions`).
- **Remove from `src/App.tsx`:** Remove `TransactionModal` import, `modal` state, `openModal`/`closeModal`, `TransactionType` import if unused, and `onEdit` prop to `TransactionsTab`.
- **Update `src/components/tabs/TransactionsTab.tsx`:**
  - Remove `onEdit` prop and the pencil edit button (keep delete `Trash2`, `Export`, `Clear Log`).
  - Add `{ id: 'cash', label: 'CASH' }` to `FILTERS` so the existing `'cash'` filter logic is accessible in the UI.
- **Update `src/components/tabs/OverviewTab.tsx` empty state:**
  - Change `"No holdings yet. Add your first transaction to get started."` to `"No holdings yet. Connect a brokerage or import a CSV backup to get started."` with a clickable **"Connect Brokerage"** button calling `onNavigateToConnections` (`setActiveTab('connections')`).

### 4.5 URL State Sync & Navigation (`src/lib/urlState.ts`, `src/App.tsx`, `src/components/tabs/ResearchTab.tsx`)
- Create `src/lib/urlState.ts` with pure, unit-tested helpers:
  - `VALID_TABS`: `'overview' | 'transactions' | 'performance' | 'research' | 'connections' | 'earnings-prep' | 'deep-dive'`
  - `parseUrlState(search: string): { tab: Tab; ticker: string | null }` — defaults invalid/missing `tab` to `'overview'`; only reads `ticker` (sanitized uppercase) when `tab === 'research'`.
  - `buildUrlSearch(tab: Tab, ticker: string | null): string` — produces `""` for default `overview` (clean root URL), `?tab=<tab>` for other tabs, and `?tab=research&ticker=<TICKER>` when viewing a stock in Research.
- In `App.tsx`:
  - Initialize `activeTab` and `researchTicker` from `parseUrlState(window.location.search)` (note: preserve the existing `snaptrade_auth=success` OAuth callback detection on mount, which takes precedence and switches to `connections`).
  - When the user switches tabs or selects/clears a ticker in `ResearchTab`, call `history.pushState` with the new URL (skip push if URL already matches).
  - Listen to `window.addEventListener('popstate', ...)` so browser Back/Forward cleanly switches tabs and navigates back from a stock detail view in `ResearchTab` to the Screeners view!
  - Wire `ResearchTab` to report `onTickerChange(ticker: string | null)` when searching a stock or clicking `Back to Screeners`, and clear `detail` back to `idle` when `initialTicker` becomes `null` via `popstate`.

### 4.6 Unified Sector Colors, Interactive Charts, Touch Polish & Privacy
- **Unified Sector Colors (`src/lib/sectorColors.ts`):**
  - Export a single `SECTOR_COLORS` map (covering Yahoo Finance's 11 GICS sectors + `Cash` + `Other`) and `getSectorColor(name: string): string` with a deterministic fallback hash for any unexpected sector string.
  - Use `getSectorColor` in `OverviewTab.tsx` (both Sector Donut slices and legend dots), replacing its index-based array.
- **De-duplicate `PerformanceTab.tsx`:**
  - Remove the redundant `Sector Breakdown` donut card from the right column of `PerformanceTab.tsx` (leaving `Top Contributors` cleanly paired beside `Holdings Performance`, below the full-width `PortfolioPerformanceChart`).
  - Pass `onResearchTicker` into `PerformanceTab.tsx` so clicking any ticker row in `Holdings Performance` or any row in `Top Contributors` navigates straight to `ResearchTab` for that ticker.
- **Clickable Treemap (`OverviewTab.tsx`):**
  - Clicking any non-`CASH` Treemap cell calls `onResearchTicker(name)` (with `cursor-pointer` hover affordance).
- **Overview Sparkline Consistency (`OverviewTab.tsx`):**
  - Rename column header `"21D Trend"` → `"35D Trend"` (matching `/api/stock/:ticker`'s 35-day history).
  - Color the sparkline by **period trend** (`last >= first ? '#34d399' : '#f87171'`), matching `PerformanceTab.tsx` (instead of all-time unrealized gain).
- **Touch-friendly Row Actions (`OverviewTab.tsx`):**
  - Change action buttons wrapper from `opacity-0 group-hover:opacity-100` to `opacity-70 md:opacity-0 md:group-hover:opacity-100` (with accessible `title`/`aria-label` on Inspect History and Remove Holding buttons) so mobile/tablet users can always tap them.
- **Privacy Masking in `AssetDetailPanel.tsx`:**
  - Import `usePrivacy, HIDDEN` and mask `{tx.shares}` (`{isHidden ? HIDDEN : tx.shares} shares`).
- **`tabular-nums` Audit:**
  - Add `tabular-nums` to all numeric KPI readouts (`App.tsx`), holdings & performance tables (`OverviewTab.tsx`, `PerformanceTab.tsx`), transaction amounts (`TransactionsTab.tsx`), and `AssetDetailPanel.tsx`.

---

## 5. Left to the Builder
- Exact skeleton heights/widths and compact bar breakpoint spacing on narrow mobile screens (`< 390px`).
- Unit tests for `CurrencyContext` formatting helper (`src/lib/currency.ts`), `urlState.ts`, and `sectorColors.ts` under `tests/`.
- Clean removal of any now-unused imports/types across modified files (`npm run lint` + `npm run build` + `npx tsx --test tests/*.test.ts`).
