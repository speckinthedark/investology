# Portfolio Management & Risk-Adjusted Position Sizing — Design Spec

**Date:** 2026-12-05  
**Status:** Approved

---

## 1. Intent & Why

StockPulse now tracks live holdings & cash (`Overview`), 10–15Y fundamental valuations (`Deep Dive` saved models), and quarterly thesis execution (`Earnings Prep` scorecards) — but leaves the investor to manually synthesize those inputs into concrete position sizes and buy/trim/sell orders.

This feature adds a new **`Portfolio Management`** tab (`?tab=portfolio-management`) that computes transparent, risk-adjusted target allocations across your portfolio:
1. **Anchor Positions:** User-selected core positions locked at their current market value — untouched by rebalancing suggestions.
2. **Sell Positions:** User-toggled exits whose target weight is `0%`, freeing their full market value into the **Deployable Capital Pool** alongside existing portfolio cash.
3. **Active (Non-Anchored) Positions:** Sized using a deterministic **`Conviction × Upside`** engine (with an optional **Beta Volatility Damping** toggle) driven strictly by each stock's **saved Deep Dive valuation model** and **most recent Earnings Prep scorecard**. Any active position missing either input remains held untouched with 1-click links to complete its valuation or scorecard.
4. **Optional Watchlist Candidates:** Lets the user pull in unheld tickers that already have a saved Valuation + Scorecard to allocate freed cash into new positions.

---

## 2. Approaches Considered

- **Approach A (Persisted Rebalancer in `users/{uid}/settings/portfolioManagement` — Chosen):** Persists per-ticker modes (`anchor` / `active` / `sell`), watchlist candidates, and guardrail settings (max position cap, target cash reserve, drift threshold, beta toggle, valuation basis) inside the existing owner-writable `settings/{settingId}` Firestore collection — **zero `firestore.rules` changes required**.
- **Approach B (Ephemeral Client-Only Simulator):** Resets anchor selections and caps on reload, creating repetitive setup friction every session.

---

## 3. Data Model & Persistence

### 3.1 Firestore Document: `users/{uid}/settings/portfolioManagement`
Uses the existing `match /settings/{settingId} { allow read, write: if isOwner(uid); }` rule in `firestore.rules`:

```ts
export type PositionMode = 'anchor' | 'active' | 'sell';
export type ValuationBasis = 'base' | 'bear' | 'bull';

export interface PortfolioManagementConfig {
  modes: Record<string, PositionMode>;  // ticker -> 'anchor' | 'active' | 'sell' (default 'active')
  candidates: string[];                 // optional unheld watchlist tickers to include in sizing
  maxPositionPct: number;               // default 20 (range 5..50)
  targetCashPct: number;                // default 5 (range 0..50)
  driftThresholdPct: number;            // default 1.5 (range 0..10)
  useBetaDamping: boolean;              // default false (toggle on/off)
  valuationBasis: ValuationBasis;       // default 'base'
  updatedAt: string;
}
```

### 3.2 Caching Bear & Bull Fair Values on `SavedValuation`
Extend `SavedValuation` (`src/types.ts`) with optional `bearFairValue?: number | null` and `bullFairValue?: number | null` (saved alongside `baseFairValue` in `DeepDiveTab.handleSaveModel`). Existing saved models without `bearFairValue`/`bullFairValue` cleanly fall back to `baseFairValue` (with an inline note when Bear/Bull basis is chosen on an older saved model).

---

## 4. Pure Risk-Adjusted Sizing Engine (`src/lib/portfolioSizing.ts`)

100% deterministic, zero React/DOM dependencies, unit-tested:

### 4.1 Eligibility & Capital Pool
- `totalPortfolioValue = sum(holding.shares * livePrice) + cashBalance` (using `stockPrices[ticker]?.price ?? holding.averagePrice`).
- Partition holdings by `mode = config.modes[ticker] ?? 'active'`:
  - **`anchor`**: locked at `currentValue`.
  - **`sell`**: `targetValue = 0`, `sellProceeds += currentValue`.
  - **`active`**: requires **both** a valid saved valuation (`selectedFairValue > 0 && livePrice > 0`) **and** a latest `EarningsScorecard`. If either is missing, status = `'needs-inputs'` and the holding stays held at `currentValue` (not disturbed).
- Watchlist `candidates` (unheld tickers not in `holdings`): `currentValue = 0`; eligible only if they have both a valid saved valuation and a latest scorecard (otherwise `'needs-inputs'` with `$0` target).
- `lockedValue = anchoredValue + incompleteHeldValue`
- `targetCashDollars = totalPortfolioValue * (targetCashPct / 100)`
- `allocatablePool = Math.max(0, totalPortfolioValue - lockedValue - targetCashDollars)`
  - If `lockedValue + targetCashDollars > totalPortfolioValue`, set `poolConstrained = true` and `allocatablePool = 0` so the UI explains why active positions cannot be funded without freeing cash or unlocking an anchor.

### 4.2 `Conviction × Upside` Score (with Optional Beta Damping)
For each eligible `'active'` position:
1. **Conviction Multiplier (`qualityMultiplier`) from latest Scorecard `overallGrade`:**
   - `A+`: `1.00`, `A`: `0.92`, `A-`: `0.85`
   - `B+`: `0.76`, `B`: `0.68`, `B-`: `0.60`
   - `C+`: `0.48`, `C`: `0.38`, `C-`: `0.28`
   - `D+`: `0.12`, `D`: `0.05`, `D-`: `0.00`, `F`: `0.00`
2. **Valuation Multiplier (`valuationMultiplier`) from `upsidePct = ((fairValue - livePrice) / livePrice) * 100`:**
   - `upsidePct <= -20`: `0.0` (deeply overvalued → zero new allocation)
   - `-20 < upsidePct <= 0`: linear ramp `0.0 → 0.40` (`0.40 * ((upsidePct + 20) / 20)`)
   - `0 < upsidePct <= 60`: linear ramp `0.40 → 1.40` (`0.40 + 1.00 * (upsidePct / 60)`)
   - `upsidePct > 60`: capped at `1.40`
3. **Beta Volatility Divisor (`betaDivisor`):**
   - When `useBetaDamping === false`: `betaDivisor = 1.0`
   - When `useBetaDamping === true`: `betaDivisor = (beta != null && Number.isFinite(beta) && beta > 0) ? clamp(beta, 0.7, 2.0) : 1.0`
4. **Composite Score:** `score = (qualityMultiplier * valuationMultiplier) / betaDivisor`

### 4.3 Iterative Capped Normalization (Water-Filling)
- Start with `poolWeightPct = totalPortfolioValue > 0 ? (allocatablePool / totalPortfolioValue) * 100 : 0`.
- Allocate `poolWeightPct` proportionally by `score` among eligible active positions with `score > 0`.
- Iteratively cap any position exceeding `maxPositionPct` at `maxPositionPct`, redistributing excess weight proportionally to remaining uncapped positions with `score > 0`.
- Any unallocated weight (when all positive-score positions hit `maxPositionPct`, or when all eligible positions have `score === 0`) automatically stays in **Unallocated Cash** (`projectedCashDollars = targetCashDollars + unallocatedDollars`), never forcing over-concentration or buying zero-score stocks.

### 4.4 Action & Trade Delta
- `'anchor'` → `action: 'anchor'`, `deltaDollars: 0`, `deltaShares: 0`
- `'sell'` → `action: 'sell'`, `deltaDollars: -currentValue`, `deltaShares: -shares`
- `'needs-inputs'` → `action: 'needs-inputs'`, `deltaDollars: 0`, `deltaShares: 0`
- Eligible `'active'`:
  - `driftPct = targetWeightPct - currentWeightPct`
  - If `targetDollars === 0 && currentValue > 0` → `action: 'trim'` (flags broken `D-/F` or deeply overvalued `<= -20%` position for exit/trim)
  - Else if `Math.abs(driftPct) < driftThresholdPct` → `action: 'hold'` (within drift band; still displays exact target `%` for reference)
  - Else if `deltaDollars > 0` → `action: 'buy'`, `deltaShares = deltaDollars / livePrice`
  - Else → `action: 'trim'`, `deltaShares = deltaDollars / livePrice`

### 4.5 Portfolio Summary Metrics
- `totalPortfolioValue`, `anchoredDollars` / `anchoredPct`, `sellProceedsDollars`, `incompleteHeldDollars`, `deployablePoolDollars`, `projectedCashDollars` / `projectedCashPct`, `unallocatedCashDollars`, `weightedUpsidePct` (across valued positions), `estimatedBuyDollars`, `estimatedTrimSellDollars`.

---

## 5. Frontend UI & Navigation Integration

- **Navigation (`Sidebar.tsx`, `MobileBottomNav.tsx`, `urlState.ts`, `commandSearch.ts`, `CommandPalette.tsx`, `App.tsx`):**
  - Add new tab id `'portfolio-management'` (`Portfolio Mgmt` / `SlidersHorizontal` or `Scale` icon) to `Sidebar`, `MobileBottomNav`, `VALID_TABS`, and `CommandPalette` (`nav:portfolio-management`, keywords `['rebalance', 'sizing', 'anchor', 'allocation', 'management']`).
- **Tab Component (`src/components/tabs/PortfolioManagementTab.tsx`) + Subcomponents under `src/components/portfolio-management/`:**
  1. **KPI Summary Strip:** Total Portfolio, Anchored (`$` & `%`), Freed from Sells + Current Cash = Deployable Pool, Projected Cash After Rebalance (`$` & `%`, noting excess unallocated cash if capped), and Target Weighted Upside.
  2. **Guardrails & Controls Bar:** Max Position Cap slider/input (`%`), Target Cash Reserve (`%`), Drift Band (`%`), **Beta Volatility Damping toggle** (`On / Off`), **Valuation Basis** (`Base | Bear | Bull`), and **`+ Add Candidate`** picker (lists unheld tickers that have a saved valuation or scorecard, with one-click remove).
  3. **Current vs. Target Allocation Chart (`AllocationComparisonChart.tsx`):** Recharts grouped horizontal/vertical bar chart comparing Current `%` vs. Target `%` across positions + Cash.
  4. **Position Sizing & Rebalance Table (`RebalanceTable.tsx`):**
     - Per-row **3-way Mode Segmented Pill (`Anchor | Active | Sell`)** — instant optimistic update persisted to Firestore via `usePortfolioManagement`.
     - Shows Valuation pill (live upside `%` vs. saved fair value, or missing `"Add Model →"` link to `Deep Dive`) and Scorecard pill (`A- · Q1 2026`, plus subtle `"Scorecard: Sell"` hint when verdict is `'sell'`, or missing `"Score →"` link to `Earnings Prep`).
     - Shows Current `%` → Target `%`, colored **Action Badge** (`Buy`, `Trim`, `Sell`, `Hold`, `Anchored`, `Needs Inputs`), exact **\$ & Share Delta** (honoring `PrivacyContext` and `CurrencyContext`!), and an expandable **Score Breakdown row** (`Conviction 0.85 × Upside 1.12 ÷ Beta 1.20 = 0.79 → 14.6% target`) so every number is auditable.

---

## 6. Guardrails & Non-Goals
- **Zero `firestore.rules` changes** (persists in existing `users/{uid}/settings/portfolioManagement`).
- **No automatic brokerage order execution** — outputs a clear, auditable rebalancing plan (SnapTrade remains read-only sync).
- Respect `PrivacyContext` (`HIDDEN` masks portfolio dollar amounts and share counts, never percentages, grades, or public stock prices) and `CurrencyContext` (`formatMoney` on portfolio dollar values, while keeping per-share fair values/prices in stock quote currency).
- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`), `tabular-nums` on every numeric figure, explicit `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls, zero new npm dependencies.
