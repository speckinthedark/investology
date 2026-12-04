# UI/UX Polish Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Phase 2's frontend polish pass — adaptive KPI header, full-app `CurrencyContext`, resilient `Promise.allSettled` quote loading with skeletons, removal of manual transaction entry, URL state sync, unified sector colors, clickable charts/rows, touch-accessible actions, `tabular-nums`, and privacy fixes.

**Architecture:** Extract pure, unit-tested utilities (`src/lib/currency.ts`, `src/lib/urlState.ts`, `src/lib/sectorColors.ts`) and a `CurrencyProvider` (`src/contexts/CurrencyContext.tsx`) mirroring `PrivacyContext`. Harden `fetchStockData` by removing fabricated `mockStockData`, wire resilient refresh + adaptive header + URL history sync in `src/App.tsx`, delete `TransactionModal.tsx` and `addTransaction`, and upgrade `OverviewTab`, `PerformanceTab`, `PortfolioPerformanceChart`, `TransactionsTab`, `ResearchTab`, `PortfolioCallout`, `AssetDetailPanel`, and `CashBalanceModal`. Zero backend or Firestore schema changes.

**Tech Stack:** React 19, TypeScript 5.8, Tailwind CSS v4 (no config file), Recharts 3, Framer Motion, Lucide React, Sonner, Node 23 + `tsx --test`.

**Spec:** [2026-12-04-ui-ux-polish-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-04-ui-ux-polish-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file).
- Privacy masking via `usePrivacy()` / `HIDDEN`: mask all dollar amounts and share counts (including `AssetDetailPanel`); never mask percentages, public prices, or benchmark figures.
- All `toLocaleString` calls specify both `minimumFractionDigits` and `maximumFractionDigits`.
- `CurrencyContext` converts portfolio & position monetary totals (`Total Value`, `Cash`, `Total Gain $`, `Today $`, `Cost Basis`, `Market Value`, `Unrealized P/L`, `Top Contributors $`, `PortfolioPerformanceChart Value $`, `PortfolioCallout value/gain`, `Transactions Total`) while keeping per-share US stock prices (`Price`, `Avg Cost`, `ResearchTab` public quotes, `AssetDetailPanel` per-share price, `CashBalanceModal` USD input, and CSV exports) in USD.
- Keep desktop dual-pane scrolling on `ResearchTab` (`lg:overflow-hidden` in `App.tsx`) intact.
- Keep `Investology` brand header in `Sidebar.tsx` untouched.
- Zero backend route or Firestore schema/rule changes.
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **Infinite retry loop on permanently failing ticker**: Auto-fetching newly added holdings missing from `stockPrices` must track attempted tickers via a `useRef<Set<string>>` (cleared on explicit manual refresh) so a failing ticker does not loop infinitely (pinned in Task 4).
2. **FX rate `null` / `0` / `NaN` fallback**: Selecting `INR` or `AUD` before FX rates resolve (or on invalid rates) must fall back to USD `$` without rendering `NaN` or wrong symbols (pinned in Task 1).
3. **`popstate` loop prevention & `snaptrade_auth=success` precedence**: Browser Back/Forward must sync state without re-pushing history entries, return `ResearchTab` to screeners when `ticker` becomes `null`, and preserve `?snaptrade_auth=success` redirect precedence on mount (pinned in Tasks 1 & 4).
4. **Treemap `CASH` cell click guard**: Clicking the `CASH` tile in `OverviewTab` must NOT navigate to `ResearchTab` for `"CASH"`, whereas stock tiles navigate cleanly (pinned in Task 5).
5. **`localStorage` exception safety**: Reading/writing `stockpulse_currency` must catch `SecurityError` / `QuotaExceededError` so strict privacy environments never crash (pinned in Task 1).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/currency.ts` | Pure currency formatting (`formatCurrencyValue`), FX fallback, compact scaling, safe `localStorage` read/write helpers |
| `src/contexts/CurrencyContext.tsx` | `CurrencyProvider` and `useCurrency()` hook wrapping `formatCurrencyValue` + `localStorage` persistence |
| `src/lib/urlState.ts` | Pure `parseUrlState(search)` and `buildUrlSearch(tab, ticker)` for `?tab=...&ticker=...` sync |
| `src/lib/sectorColors.ts` | Unified `SECTOR_COLORS` map (11 GICS sectors + `Cash` + `Other`) and deterministic `getSectorColor(name)` |
| `src/services/stockService.ts` | Remove `mockStockData`; keep `/api/stock-ai/:ticker` fallback and reject cleanly when both Yahoo and AI fail |
| `src/components/TransactionModal.tsx` | **Delete** |
| `src/hooks/usePortfolio.ts` | Remove `addTransaction` |
| `src/components/tabs/TransactionsTab.tsx` | Remove `onEdit` prop & pencil button, add `CASH` filter pill, convert `Total` with `useCurrency()`, add `tabular-nums` |
| `src/components/AssetDetailPanel.tsx` | Mask shares with `usePrivacy()` / `HIDDEN`, add `tabular-nums` |
| `src/components/CashBalanceModal.tsx` | Add explicit `USD` label on cash input |
| `src/App.tsx` | `CurrencyProvider`, adaptive KPI header (hero vs compact `h-12` bar), `Promise.allSettled` quote refresh + skeletons + `"Updated Xm ago"`, URL state & `popstate` sync, remove `TransactionModal` wiring |
| `src/components/tabs/ResearchTab.tsx` | Controlled `activeTicker` / `onTickerChange` sync with URL state and `popstate` back-to-screeners |
| `src/components/research/PortfolioCallout.tsx` | Format `current value` and `gain $` via `useCurrency()`, add `tabular-nums` |
| `src/components/tabs/OverviewTab.tsx` | Unified `getSectorColor`, `useCurrency()`, clickable non-`CASH` Treemap cells, `"35D Trend"` + period-direction sparkline color, touch-visible row actions, empty state → `Connections` CTA, quote loading shimmers, `tabular-nums` |
| `src/components/tabs/PerformanceTab.tsx` | Remove duplicate Sector Donut, clickable rows & Top Contributors → Research, `useCurrency()`, quote loading shimmers, `tabular-nums` |
| `src/components/performance/PortfolioPerformanceChart.tsx` | Format `Value $` Y-axis (`compact: true`), Day 1 value, and `Value $` tooltip via `useCurrency()` |

---

### Task 1: Pure Utilities & `CurrencyContext` (`currency.ts`, `CurrencyContext.tsx`, `urlState.ts`, `sectorColors.ts`)

**Files:**
- Create: `src/lib/currency.ts`
- Create: `src/contexts/CurrencyContext.tsx`
- Create: `src/lib/urlState.ts`
- Create: `src/lib/sectorColors.ts`
- Test: `tests/currency.test.ts`
- Test: `tests/urlState.test.ts`
- Test: `tests/sectorColors.test.ts`

**Interfaces:**
- Produces (`src/lib/currency.ts`):
  - `Currency = 'USD' | 'INR' | 'AUD'`
  - `FxRates = { INR: number | null; AUD: number | null }`
  - `FormatMoneyOptions = { signed?: boolean; decimals?: number; compact?: boolean }`
  - `resolveCurrencyMeta(currency: Currency, fxRates: FxRates): { effectiveCurrency: Currency; rate: number; symbol: string; locale: string | undefined }`
  - `formatCurrencyValue(usdAmount: number, currency: Currency, fxRates: FxRates, opts?: FormatMoneyOptions): string`
  - `readStoredCurrency(storage?: Pick<Storage, 'getItem'> | null): Currency`
  - `writeStoredCurrency(currency: Currency, storage?: Pick<Storage, 'setItem'> | null): void`
- Produces (`src/contexts/CurrencyContext.tsx`):
  - `CurrencyProvider({ fxRates, children })`
  - `useCurrency(): { currency: Currency; cycleCurrency: () => void; fxRates: FxRates; rate: number; symbol: string; formatMoney: (usdAmount: number, opts?: FormatMoneyOptions) => string }`
- Produces (`src/lib/urlState.ts`):
  - `VALID_TABS: readonly Tab[]`
  - `parseUrlState(search: string): { tab: Tab; ticker: string | null }`
  - `buildUrlSearch(tab: Tab, ticker: string | null): string`
- Produces (`src/lib/sectorColors.ts`):
  - `SECTOR_COLORS: Record<string, string>`
  - `getSectorColor(name: string): string`

- [ ] **Step 1: Write failing tests in `tests/currency.test.ts`, `tests/urlState.test.ts`, and `tests/sectorColors.test.ts`**

`tests/currency.test.ts`:
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCurrencyValue,
  resolveCurrencyMeta,
  readStoredCurrency,
  writeStoredCurrency,
} from '../src/lib/currency.ts';

test('formats USD, INR (en-IN grouping), and AUD with exact decimals and signed prefixes', () => {
  const fx = { INR: 84, AUD: 1.5 };
  assert.equal(formatCurrencyValue(1234.5, 'USD', fx), '$1,234.50');
  assert.equal(formatCurrencyValue(1234.5, 'INR', fx), '₹1,03,698.00');
  assert.equal(formatCurrencyValue(1000, 'AUD', fx), 'A$1,500.00');
  assert.equal(formatCurrencyValue(-250, 'USD', fx, { signed: true, decimals: 0 }), '−$250');
  assert.equal(formatCurrencyValue(250, 'AUD', fx, { signed: true, decimals: 2 }), '+A$375.00');
});

test('falls back to USD cleanly when target FX rate is null, zero, or non-finite', () => {
  assert.equal(formatCurrencyValue(100, 'INR', { INR: null, AUD: 1.5 }), '$100.00');
  assert.equal(formatCurrencyValue(100, 'AUD', { INR: 84, AUD: 0 }), '$100.00');
  assert.equal(formatCurrencyValue(100, 'INR', { INR: Number.NaN, AUD: 1.5 }), '$100.00');
  const meta = resolveCurrencyMeta('INR', { INR: null, AUD: null });
  assert.equal(meta.effectiveCurrency, 'USD');
  assert.equal(meta.symbol, '$');
  assert.equal(meta.rate, 1);
});

test('formats compact axis values with active currency symbol', () => {
  const fx = { INR: 84, AUD: 1.5 };
  assert.equal(formatCurrencyValue(125000, 'USD', fx, { compact: true }), '$125k');
  assert.equal(formatCurrencyValue(1500000, 'USD', fx, { compact: true }), '$1.5M');
  assert.equal(formatCurrencyValue(100000, 'AUD', fx, { compact: true }), 'A$150k');
});

test('readStoredCurrency and writeStoredCurrency survive throwing storage without crashing', () => {
  const throwingStorage = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
  };
  assert.equal(readStoredCurrency(throwingStorage), 'USD');
  assert.doesNotThrow(() => writeStoredCurrency('INR', throwingStorage));
  assert.equal(readStoredCurrency({ getItem: () => 'AUD' }), 'AUD');
  assert.equal(readStoredCurrency({ getItem: () => 'EUR' }), 'USD');
});
```

`tests/urlState.test.ts`:
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUrlState, buildUrlSearch } from '../src/lib/urlState.ts';

test('parseUrlState defaults missing or invalid tab to overview with null ticker', () => {
  assert.deepEqual(parseUrlState(''), { tab: 'overview', ticker: null });
  assert.deepEqual(parseUrlState('?tab=bogus&ticker=NVDA'), { tab: 'overview', ticker: null });
});

test('parseUrlState preserves uppercase ticker only on research tab', () => {
  assert.deepEqual(parseUrlState('?tab=research&ticker=nvda'), { tab: 'research', ticker: 'NVDA' });
  assert.deepEqual(parseUrlState('?tab=performance&ticker=NVDA'), { tab: 'performance', ticker: null });
  assert.deepEqual(parseUrlState('?tab=research&ticker=%20%20'), { tab: 'research', ticker: null });
});

test('buildUrlSearch keeps overview clean and encodes research ticker', () => {
  assert.equal(buildUrlSearch('overview', null), '');
  assert.equal(buildUrlSearch('overview', 'NVDA'), '');
  assert.equal(buildUrlSearch('performance', null), '?tab=performance');
  assert.equal(buildUrlSearch('research', null), '?tab=research');
  assert.equal(buildUrlSearch('research', 'aapl'), '?tab=research&ticker=AAPL');
});
```

`tests/sectorColors.test.ts`:
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTOR_COLORS, getSectorColor } from '../src/lib/sectorColors.ts';

test('returns canonical palette colors for known sectors, Cash, and Other', () => {
  assert.equal(getSectorColor('Technology'), SECTOR_COLORS.Technology);
  assert.equal(getSectorColor('Cash'), SECTOR_COLORS.Cash);
  assert.equal(getSectorColor('Other'), SECTOR_COLORS.Other);
});

test('returns deterministic non-empty hex color for unknown sector names', () => {
  const c1 = getSectorColor('Quantum Computing');
  const c2 = getSectorColor('Quantum Computing');
  assert.equal(c1, c2);
  assert.match(c1, /^#[0-9a-f]{6}$/i);
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/currency.test.ts tests/urlState.test.ts tests/sectorColors.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/lib/currency.ts`, `src/contexts/CurrencyContext.tsx`, `src/lib/urlState.ts`, and `src/lib/sectorColors.ts`**

- `src/lib/currency.ts`: Uses `'en-US'` for USD/AUD (or `undefined` locale with `minimumFractionDigits` + `maximumFractionDigits`) and `'en-IN'` for INR; uses Unicode minus `−` (`\u2212`) when `signed: true` and value is negative, or `-` when unsigned and negative; guards non-finite `usdAmount` to `0`.
- `src/contexts/CurrencyContext.tsx`: Holds `currency` state initialized via `readStoredCurrency()`, persists on `cycleCurrency()` via `writeStoredCurrency()`, and memoizes context value.
- `src/lib/urlState.ts`: Defines `VALID_TABS` matching `Sidebar.tsx`'s `Tab` type without importing React/JSX components into a pure lib module.
- `src/lib/sectorColors.ts`: Covers all 11 Yahoo GICS sectors (`Technology`, `Financial Services`, `Financials`, `Healthcare`, `Energy`, `Consumer Cyclical`, `Consumer Defensive`, `Industrials`, `Communication Services`, `Real Estate`, `Basic Materials`, `Materials`, `Utilities`, `Cash`, `Other`) plus deterministic fallback hash palette.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/currency.test.ts tests/urlState.test.ts tests/sectorColors.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/currency.ts src/contexts/CurrencyContext.tsx src/lib/urlState.ts src/lib/sectorColors.ts tests/currency.test.ts tests/urlState.test.ts tests/sectorColors.test.ts
git commit -m "feat: add CurrencyContext, URL state helpers, and unified sector color palette"
```

---

### Task 2: Harden `fetchStockData` (Remove Fabricated `mockStockData`)

**Files:**
- Modify: `src/services/stockService.ts`
- Modify: `tests/stockService.test.ts`

**Interfaces:**
- Produces (`src/services/stockService.ts`):
  - `fetchStockData(ticker: string): Promise<StockData>` — fetches `/api/stock/${encodeURIComponent(ticker)}`, falls back once to `/api/stock-ai/${encodeURIComponent(ticker)}`, and **throws** an `Error` if both fail or return `{ error }` / non-finite `price`.

- [ ] **Step 1: Add failing tests to `tests/stockService.test.ts`**

Add 3 tests covering `fetchStockData`:
1. Returns Yahoo quote directly when `/api/stock/AAPL` returns 200 with valid `StockData` (does not call `/api/stock-ai/AAPL`).
2. Falls back to `/api/stock-ai/AAPL` when `/api/stock/AAPL` returns 500 or `{ error }`, and returns the AI response when valid.
3. Rejects with an `Error` (does NOT return random mock data) when both `/api/stock/BAD` and `/api/stock-ai/BAD` fail or return non-finite `price`.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/stockService.test.ts`
Expected: FAIL on test #3 because `mockStockData` resolves with fabricated data instead of rejecting.

- [ ] **Step 3: Remove `mockStockData` and validate responses in `src/services/stockService.ts`**

In `src/services/stockService.ts`:
- Delete `mockStockData`.
- In `fetchStockFromAI(ticker)`: throw an `Error` when `!res.ok`, `data.error`, or `typeof data.price !== 'number' || !Number.isFinite(data.price)`.
- In `fetchStockData(ticker)`: validate `typeof data.price === 'number' && Number.isFinite(data.price)` on `/api/stock/:ticker` too before returning, and encode `ticker` with `encodeURIComponent`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/services/stockService.ts tests/stockService.test.ts
git commit -m "fix: remove fabricated mockStockData fallback so failed quotes reject cleanly"
```

---

### Task 3: Remove Manual Transactions, Expose `CASH` Filter & Polish Secondary Panels

**Files:**
- Delete: `src/components/TransactionModal.tsx`
- Modify: `src/hooks/usePortfolio.ts`
- Modify: `src/components/tabs/TransactionsTab.tsx`
- Modify: `src/components/AssetDetailPanel.tsx`
- Modify: `src/components/CashBalanceModal.tsx`

**Interfaces:**
- Consumes: `useCurrency` from `src/contexts/CurrencyContext.tsx`; `usePrivacy`, `HIDDEN` from `src/contexts/PrivacyContext.tsx`
- Produces:
  - `usePortfolio(user)` without `addTransaction`
  - `TransactionsTab` Props without `onEdit` (retains `transactions`, `onDelete`, `onExport`, `onClearAll`)

- [ ] **Step 1: Delete `src/components/TransactionModal.tsx` and remove `addTransaction` from `src/hooks/usePortfolio.ts`**

Remove `TransactionModal.tsx` and remove `addTransaction` + its return entry from `src/hooks/usePortfolio.ts` (keep `recalcHolding` since `deleteTransaction` calls it).

- [ ] **Step 2: Update `TransactionsTab.tsx`, `AssetDetailPanel.tsx`, and `CashBalanceModal.tsx`**

- `src/components/tabs/TransactionsTab.tsx`:
  - Remove `onEdit` from `Props`, destructuring, and the row actions `Pencil` button (keep `Trash2` delete button with `aria-label="Delete transaction"`).
  - Add `{ id: 'cash', label: 'CASH' }` to `FILTERS`.
  - Use `const { formatMoney } = useCurrency()` for the `Total` column (keep `Price` in USD per-share).
  - Add `tabular-nums` to Shares, Price, and Total cells.
- `src/components/AssetDetailPanel.tsx`:
  - Import `usePrivacy, HIDDEN` from `../contexts/PrivacyContext`; render `{isHidden ? HIDDEN : tx.shares} shares`.
  - Add `tabular-nums` on share counts and per-share price.
- `src/components/CashBalanceModal.tsx`:
  - Add a subtle `USD` badge on the right side of the cash input (and mention `(USD)` in the helper copy) so users know cash is entered in USD even when viewing the app in INR/AUD.

*(Note: `App.tsx` still references `TransactionModal` / `addTransaction` / `onEdit` until Task 4 cleans up `App.tsx`, OR remove those dead references from `App.tsx` right here so `npm run lint` passes cleanly at the end of Task 3! Yes — remove the `TransactionModal` import/state/render and `onEdit` prop in `App.tsx` inside Task 3 so Task 3 passes `npm run lint` and `npm run build` independently!)*

- [ ] **Step 3: Remove dead `TransactionModal`, `addTransaction`, and `onEdit` wiring from `src/App.tsx`**

Remove `TransactionModal` import, `TransactionType` import, `modal` state, `openModal`/`closeModal`, `addTransaction` destructuring, `onEdit` prop on `TransactionsTab`, and `<TransactionModal />` JSX from `src/App.tsx`.

- [ ] **Step 4: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 5: Commit**

```bash
git add -A src/components/TransactionModal.tsx src/hooks/usePortfolio.ts src/components/tabs/TransactionsTab.tsx src/components/AssetDetailPanel.tsx src/components/CashBalanceModal.tsx src/App.tsx
git commit -m "feat: remove manual transaction modal, expose CASH filter, and mask AssetDetailPanel shares"
```

---

### Task 4: Adaptive KPI Header, Resilient Refresh, URL State Sync & `ResearchTab` / `PortfolioCallout`

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/components/tabs/ResearchTab.tsx`
- Modify: `src/components/research/PortfolioCallout.tsx`

**Interfaces:**
- Consumes: `CurrencyProvider`, `useCurrency` from `src/contexts/CurrencyContext.tsx`; `parseUrlState`, `buildUrlSearch` from `src/lib/urlState.ts`
- Produces:
  - `ResearchTab` Props: `{ holdings: Holding[]; initialTicker?: string | null; onTickerChange?: (ticker: string | null) => void }`
  - `App.tsx` passes `isInitialPricesLoading={!hasLoadedPrices && holdings.length > 0}` and `onNavigateToConnections={() => navigateToTab('connections')}` to `OverviewTab` (and `isInitialPricesLoading` + `onResearchTicker` to `PerformanceTab` — note: keep new optional props backward-compatible until Task 5 consumes them!).

- [ ] **Step 1: Update `src/components/tabs/ResearchTab.tsx` and `src/components/research/PortfolioCallout.tsx`**

- `ResearchTab.tsx`:
  - Sync `initialTicker` cleanly with URL/Back button: when `initialTicker` changes to a non-null ticker different from the currently loaded `detail?.ticker` (and not already loading that ticker), call `handleSearch(initialTicker)`; when `initialTicker` becomes `null` (e.g. browser Back button), reset to `'idle'` screeners view (`setDetail(null); setInsights(null); setStatus('idle'); setErrorMsg('')`).
  - Call `onTickerChange?.(normalizedTicker)` when the user initiates a search via `StockSearchBar` or `ScreenerView`, and `onTickerChange?.(null)` when clicking `Back to Screeners`.
- `PortfolioCallout.tsx`:
  - Use `useCurrency().formatMoney` for `current value` and `gain $` (`signed: true`), keeping `avg. cost` in USD, and add `tabular-nums`.

- [ ] **Step 2: Upgrade `src/App.tsx` with `CurrencyProvider`, adaptive KPI header, resilient `Promise.allSettled` refresh, and URL state sync**

- Wrap the app shell inside `<CurrencyProvider fxRates={fxRates}>` (extracting the inner shell component `AppShell` or reading `useCurrency()` inside a dedicated `KPIHeader` subcomponent so `App.tsx` stays clean and focused!).
- **Resilient `refreshPrices`:**
  - Accepts an optional `tickersToFetch?: string[]` (defaults to all `holdings.map(h => h.ticker)` on manual refresh, clearing `attemptedTickersRef.current` on explicit manual refresh).
  - Uses `Promise.allSettled`, merges fulfilled entries into `stockPrices`, toasts a concise warning naming up to 3 failed tickers (`Failed to refresh: ...` + `and N more` if >3), updates `pricesUpdatedAt = new Date()` when at least one quote succeeds, and marks `hasLoadedPrices = true` in `finally`.
  - Effect watching `holdings`: computes `missing = holdings.map(h => h.ticker).filter(t => !stockPrices[t] && !attemptedTickersRef.current.has(t))`; marks them in `attemptedTickersRef.current` and calls `refreshPrices(missing)` (prevents infinite retry loop on a permanently failing ticker while automatically fetching quotes for newly synced holdings!). When `holdings.length === 0`, sets `hasLoadedPrices = true`.
- **Adaptive KPI Header:**
  - Full hero when `activeTab === 'overview' || activeTab === 'performance'`: uses `useCurrency()`, `tabular-nums`, pulsing skeletons for `Total Portfolio Value` / `Total Gain` / `Today` while `holdings.length > 0 && !hasLoadedPrices`, and subtle `"Updated Just now / Xm ago"` muted label (refreshed every 30s via `setInterval`).
  - Compact `h-12` single-row bar on `'research' | 'transactions' | 'connections' | 'earnings-prep' | 'deep-dive'`: Total Portfolio Value, Today's change (`%` + masked `$`, or skeleton while loading), Currency toggle button, Privacy eye toggle, `"Updated Xm ago"` (`hidden sm:inline`), `SnaptradeStatusPill`, and mobile `AccountMenu`.
- **URL State Sync:**
  - Initialize `activeTab` and `researchTicker` from `parseUrlState(window.location.search)` (unless `?snaptrade_auth=success` is present, which takes precedence: replaces URL to `?tab=connections` and activates `'connections'`).
  - Helper `navigate(nextTab, nextTicker, replace = false)` updates state and calls `history.pushState` / `history.replaceState` with `buildUrlSearch(nextTab, nextTicker)` only when the target search differs from `window.location.search`.
  - `window.addEventListener('popstate', ...)` updates `activeTab` and `researchTicker` from `parseUrlState(window.location.search)` without pushing a new history entry.

- [ ] **Step 3: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/App.tsx src/components/tabs/ResearchTab.tsx src/components/research/PortfolioCallout.tsx
git commit -m "feat: add adaptive KPI header, CurrencyProvider, resilient quote refresh, and URL state sync"
```

---

### Task 5: Polish `OverviewTab`, `PerformanceTab`, and `PortfolioPerformanceChart`

**Files:**
- Modify: `src/components/tabs/OverviewTab.tsx`
- Modify: `src/components/tabs/PerformanceTab.tsx`
- Modify: `src/components/performance/PortfolioPerformanceChart.tsx`
- Modify: `src/App.tsx` (pass `isInitialPricesLoading`, `onNavigateToConnections`, `onResearchTicker` props)

**Interfaces:**
- Consumes: `useCurrency` from `src/contexts/CurrencyContext.tsx`; `getSectorColor` from `src/lib/sectorColors.ts`; `usePrivacy`, `HIDDEN` from `src/contexts/PrivacyContext.tsx`

- [ ] **Step 1: Upgrade `src/components/tabs/OverviewTab.tsx`**

- Extend `Props` with `isInitialPricesLoading?: boolean` and `onNavigateToConnections: () => void`.
- Replace local `SECTOR_COLORS` array with `getSectorColor(name)` from `../../lib/sectorColors` for both `<Pie>` `<Cell>` fills and legend dots.
- Use `useCurrency().formatMoney` for `Mkt Value`, `Gain / Loss $` (`signed: true`), and Treemap Tooltip (`Value`, `Cost Basis`, `Market Val`); keep `Price`, `Avg Cost`, and CSV export in USD.
- Make non-`CASH` Treemap cells clickable: pass `onSelectTicker={onResearchTicker}` to `TreemapCell`, add `cursor-pointer` and `onClick={() => name !== 'CASH' && onSelectTicker(name)}` on the `<g>` (never navigate on `CASH`).
- Rename `"21D Trend"` header to `"35D Trend"` and color the sparkline by period direction (`p.history[p.history.length - 1].price >= p.history[0].price ? '#34d399' : '#f87171'`).
- Change row action wrapper from `opacity-0 group-hover:opacity-100` to `opacity-70 md:opacity-0 md:group-hover:opacity-100` with `aria-label` and `title` on both Inspect History and Remove Holding buttons.
- Update empty holdings row to `"No holdings yet. Connect a brokerage or import a CSV backup to get started."` with a **"Connect Brokerage"** button calling `onNavigateToConnections`.
- Add `tabular-nums` to all numeric columns and show subtle zinc pulse placeholders for Price / Mkt Value / Gain cells when `isInitialPricesLoading && !p`.

- [ ] **Step 2: Upgrade `src/components/tabs/PerformanceTab.tsx`**

- Extend `Props` with `onResearchTicker: (ticker: string) => void` and `isInitialPricesLoading?: boolean`.
- Remove the duplicate `Sector Breakdown` donut card, `sectorData` memo, local `SECTOR_COLORS` / `sectorColor`, and unused Recharts `PieChart`/`Pie`/`Cell` imports.
- Make `HoldingRow` and `ContributorRow` clickable (`cursor-pointer`, hover highlight) calling `onResearchTicker(holding.ticker)`.
- Use `useCurrency().formatMoney` for `Unrealized P/L` stat card (`signed: true`) + cost basis sub-label, Holdings `Unrealized P/L` (`signed: true`) & `Mkt Value`, and `Top Contributors` (`signed: true, decimals: 0`).
- Add `tabular-nums` to stat cards, table columns, and contributor amounts; show subtle pulse placeholders when `isInitialPricesLoading && !stockPrices[h.ticker]`.

- [ ] **Step 3: Upgrade `src/components/performance/PortfolioPerformanceChart.tsx` and wire new props in `src/App.tsx`**

- In `PortfolioPerformanceChart.tsx`: use `useCurrency().formatMoney` for `Value $` Y-axis ticks (`compact: true`), Day 1 baseline value, and `Value $` tooltip (`Total Value`, `Cost Basis`, `Unrealized Gain` with `signed: true`). Keep `Return %` mode unchanged.
- In `App.tsx`: pass `isInitialPricesLoading={!hasLoadedPrices && holdings.length > 0}` and `onNavigateToConnections={() => navigate('connections', null)}` to `OverviewTab`, and pass `isInitialPricesLoading={!hasLoadedPrices && holdings.length > 0}` and `onResearchTicker={(ticker) => navigate('research', ticker)}` to `PerformanceTab`.

- [ ] **Step 4: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, and `vite build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/components/tabs/OverviewTab.tsx src/components/tabs/PerformanceTab.tsx src/components/performance/PortfolioPerformanceChart.tsx src/App.tsx
git commit -m "feat: unify sector colors, add full-app currency formatting, clickable charts, and loading states"
```
