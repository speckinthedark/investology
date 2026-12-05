# Portfolio Management & Risk-Adjusted Position Sizing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the new `Portfolio Management` tab (`?tab=portfolio-management`) allowing users to mark `Anchor`, `Active`, and `Sell` positions, optionally include watchlist candidates, configure risk guardrails (Max Position Cap, Target Cash Reserve, Drift Band, Beta Volatility Damping toggle, Base/Bear/Bull valuation basis), and compute a transparent, auditable rebalancing plan powered by Deep Dive saved valuations and Earnings Prep scorecards — persisted in `users/{uid}/settings/portfolioManagement` with zero `firestore.rules` changes.

**Architecture:** `src/lib/portfolioSizing.ts` implements the pure deterministic `Conviction × Upside ÷ Beta` scoring and iterative water-filling allocation engine (handling Anchors, Sells freeing cash, incomplete active holdings held untouched, watchlist candidates, hard max-position caps overflowing to unallocated cash, and drift thresholds). `src/hooks/usePortfolioManagement.ts` syncs user modes and guardrails to `users/{uid}/settings/portfolioManagement` with optimistic UI updates. `DeepDiveTab.tsx` caches `bearFairValue` and `bullFairValue` alongside `baseFairValue` on save. Navigation (`Sidebar`, `MobileBottomNav`, `urlState`, `commandSearch`, `CommandPalette`) exposes `'portfolio-management'`, and `PortfolioManagementTab` composes KPI summary cards, guardrails controls, `AllocationComparisonChart`, and `RebalanceTable` inside `App.tsx`.

**Tech Stack:** TypeScript 5.8, React 19, Recharts 3, Firebase Firestore, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-05-portfolio-management-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-05-portfolio-management-design.md)

## Global Constraints

- **Zero `firestore.rules` changes** — persist config in existing owner-writable `users/{uid}/settings/portfolioManagement`.
- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file), `tabular-nums` on all numeric figures, and `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls.
- Respect `PrivacyContext` (`HIDDEN` masks portfolio dollar amounts and share counts, never percentages, grades, or public stock prices) and `CurrencyContext` (`formatMoney` on portfolio dollar values, while per-share fair values/prices stay in stock quote currency).
- Zero new npm dependencies.
- Never display `NaN` or `Infinity`; guard zero-price, zero-portfolio, and missing-beta cases cleanly.
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **Over-constrained capital pool (`anchored + incomplete + targetCash > totalPortfolio`):** `allocatablePool` must clamp at `0` (never negative target dollars!) and flag `poolConstrained: true` so the UI shows an explicit explanation rather than bogus negative buys (pinned in Task 1).
2. **All positive-score active positions hitting `maxPositionPct` cap (or all scoring `0`):** Iterative water-filling must terminate cleanly and roll leftover capital into `unallocatedCashDollars` / `projectedCashDollars` without ever violating `maxPositionPct` or dividing by zero (pinned in Task 1).
3. **Incomplete active holdings (`missing valuation` or `missing scorecard`):** Must stay untouched at their current dollar weight (`deltaDollars = 0`, `action = 'needs-inputs'`), carved out of `allocatablePool` so they are never silently liquidated, while unheld incomplete watchlist candidates receive `$0` (pinned in Task 1).
4. **Live quote loading for unheld watchlist candidates:** Unheld tickers added via `+ Add Candidate` won't be in `App.tsx`'s `stockPrices` (which only fetches `holdings`); `PortfolioManagementTab` must fetch quotes (`fetchStockData`) on demand for unheld candidates with race-safe `mountedRef` guards so live upside, beta, and share deltas calculate accurately (pinned in Task 4).
5. **Privacy & currency masking consistency:** All user dollar values (`totalPortfolioValue`, `anchoredDollars`, `sellProceeds`, `deltaDollars`, `targetDollars`) and share deltas (`deltaShares`) must mask to `HIDDEN` when `usePrivacy()` is active and format via `useCurrency().formatMoney`, while `%` weights, grades, upsides, and public prices remain visible (pinned in Tasks 3 & 4).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` | Add `PositionMode`, `ValuationBasis`, `PortfolioManagementConfig`, optional `bearFairValue` / `bullFairValue` on `SavedValuation` |
| `src/components/tabs/DeepDiveTab.tsx` | Persist `bearFairValue` and `bullFairValue` alongside `baseFairValue` in `handleSaveModel` |
| `src/lib/portfolioSizing.ts` | Pure deterministic sizing engine (`Conviction × Upside ÷ Beta`, iterative water-filling max cap, drift band, summary metrics) |
| `src/hooks/usePortfolioManagement.ts` | Real-time Firestore hook for `users/{uid}/settings/portfolioManagement` with optimistic updates |
| `src/components/Sidebar.tsx`, `src/components/MobileBottomNav.tsx` | Add `'portfolio-management'` tab (`Portfolio Mgmt`, `Scale` icon) to `Tab` union and `NAV_ITEMS` |
| `src/lib/urlState.ts`, `src/lib/commandSearch.ts`, `src/components/CommandPalette.tsx` | Add `'portfolio-management'` to `VALID_TABS` and `CommandPalette` navigation (`nav:portfolio-management`) |
| `src/components/portfolio-management/AllocationComparisonChart.tsx` | Recharts grouped bar chart comparing Current `%` vs Target `%` across positions + Cash |
| `src/components/portfolio-management/RebalanceTable.tsx` | Interactive `Anchor | Active | Sell` mode switcher, Valuation & Scorecard badges with deep-links, Current → Target `%`, Action & `$`/share delta, expandable transparent Score Breakdown |
| `src/components/tabs/PortfolioManagementTab.tsx` | Main tab container: KPI strip, Guardrails & Controls bar, Beta toggle, Basis selector, `+ Add Candidate` picker + on-demand candidate quote fetch, chart & table |
| `src/App.tsx` | Invoke `usePortfolioManagement(user)` and render `<PortfolioManagementTab />` when `activeTab === 'portfolio-management'` |

---

### Task 1: Shared Types, Bear/Bull Fair Value Caching & Pure Sizing Engine (`src/lib/portfolioSizing.ts`)

**Files:**
- Modify: `src/types.ts`
- Modify: `src/components/tabs/DeepDiveTab.tsx`
- Create: `src/lib/portfolioSizing.ts`
- Test: `tests/portfolioSizing.test.ts`

**Interfaces:**
- Produces (`src/types.ts`):
  - `PositionMode = 'anchor' | 'active' | 'sell'`
  - `ValuationBasis = 'base' | 'bear' | 'bull'`
  - `PortfolioManagementConfig`
  - `SavedValuation.bearFairValue?: number | null`, `SavedValuation.bullFairValue?: number | null`
- Produces (`src/lib/portfolioSizing.ts`):
  - `DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG: Omit<PortfolioManagementConfig, 'updatedAt'>`
  - `SizingAction = 'anchor' | 'sell' | 'buy' | 'trim' | 'hold' | 'needs-inputs'`
  - `PositionSizingRow` (carries `ticker`, `isCandidate`, `mode`, `shares`, `livePrice`, `currentDollars`, `currentWeightPct`, `targetDollars`, `targetWeightPct`, `driftPct`, `deltaDollars`, `deltaShares`, `action`, `fairValue`, `upsidePct`, `usedBaseFallback`, `scorecard`, `beta`, `qualityMultiplier`, `valuationMultiplier`, `betaDivisor`, `score`, `wasCapped`, `missingValuation`, `missingScorecard`)
  - `PortfolioSizingSummary` (carries `totalPortfolioValue`, `currentCashDollars`, `currentCashPct`, `anchoredDollars`, `anchoredPct`, `incompleteHeldDollars`, `sellProceedsDollars`, `deployablePoolDollars`, `targetCashDollars`, `unallocatedCashDollars`, `projectedCashDollars`, `projectedCashPct`, `poolConstrained`, `weightedUpsidePct`, `estimatedBuyDollars`, `estimatedTrimSellDollars`, `needsInputsCount`)
  - `PortfolioSizingPlan = { rows: PositionSizingRow[]; summary: PortfolioSizingSummary }`
  - `PortfolioSizingInput`
  - `gradeToConvictionMultiplier(grade: LetterGrade): number`
  - `upsideToValuationMultiplier(upsidePct: number): number`
  - `computeBetaDivisor(beta: number | null | undefined, useBetaDamping: boolean): number`
  - `getLatestScorecardByTicker(scorecards: EarningsScorecard[]): Record<string, EarningsScorecard>`
  - `computePortfolioSizingPlan(input: PortfolioSizingInput): PortfolioSizingPlan`

- [ ] **Step 1: Write failing tests in `tests/portfolioSizing.test.ts`**

Test cases:
1. `gradeToConvictionMultiplier`, `upsideToValuationMultiplier`, and `computeBetaDivisor` match exact spec curves (`A+` = 1.0, `A-` = 0.85, `D-/F` = 0; `upside <= -20` → 0, `0` → 0.40, `60` → 1.40, `150` → 1.40; beta clamped `[0.7, 2.0]` when enabled, `1.0` when disabled or null).
2. `computePortfolioSizingPlan` locks `'anchor'` holdings untouched, liquidates `'sell'` holdings to `0%` freeing cash into `allocatablePool`, holds `'needs-inputs'` active holdings untouched at current value, and sizes eligible `'active'` holdings proportionally by `Conviction × Upside` (and with `useBetaDamping: true` reducing weight of higher-beta stock).
3. Iterative water-filling enforces `maxPositionPct` strictly: when 1 high-scoring stock exceeds `maxPositionPct`, excess redistributes to remaining uncapped stocks; when ALL active stocks hit `maxPositionPct` (or score `0`), leftover weight rolls cleanly into `unallocatedCashDollars` / `projectedCashDollars`.
4. Over-constrained pool (`anchored + incomplete + targetCash > totalPortfolio`) clamps `allocatablePool` to `0`, sets `poolConstrained: true`, and never emits negative target dollars.
5. Watchlist candidates (`currentValue = 0`) receive positive target weight & `'buy'` action when they have both valuation and scorecard (and `'needs-inputs'` with `$0` when missing either), while `driftThresholdPct` classifies small drifts as `'hold'` and `valuationBasis: 'bear' | 'bull'` falls back cleanly to `baseFairValue` when `bearFairValue`/`bullFairValue` is absent.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/portfolioSizing.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement types (`src/types.ts`), Bear/Bull caching (`src/components/tabs/DeepDiveTab.tsx`), and `src/lib/portfolioSizing.ts`**

- In `DeepDiveTab.tsx` `handleSaveModel`: compute `bearResult = computeDCF(fundamentals, scenarios.bear)` and `bullResult = computeDCF(fundamentals, scenarios.bull)` alongside `baseResult`, passing `bearFairValue` and `bullFairValue` to `onSaveValuation`.
- In `src/lib/portfolioSizing.ts`: implement all pure exported functions and types per Section 4 of the spec.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/components/tabs/DeepDiveTab.tsx src/lib/portfolioSizing.ts tests/portfolioSizing.test.ts
git commit -m "feat(portfolio-mgmt): add types, Deep Dive bear/bull caching, and pure risk-adjusted sizing engine"
```

---

### Task 2: Firestore Settings Hook & Navigation Wiring

**Files:**
- Create: `src/hooks/usePortfolioManagement.ts`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/MobileBottomNav.tsx`
- Modify: `src/lib/urlState.ts`
- Modify: `src/lib/commandSearch.ts`
- Modify: `src/components/CommandPalette.tsx`
- Modify: `tests/urlState.test.ts`
- Modify: `tests/commandSearch.test.ts`

**Interfaces:**
- Consumes: `PortfolioManagementConfig`, `PositionMode`, `ValuationBasis` from `src/types.ts`; `DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG` from `src/lib/portfolioSizing.ts`
- Produces (`src/hooks/usePortfolioManagement.ts`):
  - `usePortfolioManagement(user: User | null): { config: PortfolioManagementConfig; isLoading: boolean; setPositionMode: (ticker: string, mode: PositionMode) => Promise<void>; addCandidate: (ticker: string) => Promise<void>; removeCandidate: (ticker: string) => Promise<void>; updateGuardrails: (patch: Partial<Pick<PortfolioManagementConfig, 'maxPositionPct' | 'targetCashPct' | 'driftThresholdPct' | 'useBetaDamping' | 'valuationBasis'>>) => Promise<void>; resetConfig: () => Promise<void> }`
- Produces: `'portfolio-management'` added to `Tab`, `VALID_TABS`, `Sidebar`, `MobileBottomNav`, and `CommandPalette` (`nav:portfolio-management`).

- [ ] **Step 1: Add failing tests to `tests/urlState.test.ts` and `tests/commandSearch.test.ts`**

- `tests/urlState.test.ts`: assert `parseUrlState('?tab=portfolio-management')` → `{ tab: 'portfolio-management', ticker: null }` and `buildUrlSearch('portfolio-management', 'AAPL')` → `'?tab=portfolio-management'` (non-ticker tab).
- `tests/commandSearch.test.ts`: assert `buildCommandItems` includes `nav:portfolio-management` (8 total tabs) and `filterCommandItems(items, 'rebalance')[0]?.id === 'nav:portfolio-management'`.

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/urlState.test.ts tests/commandSearch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `usePortfolioManagement.ts` and navigation updates**

- `src/hooks/usePortfolioManagement.ts`: subscribes to `doc(db, 'users', uid, 'settings', 'portfolioManagement')` via `onSnapshot` (keyed on `user?.uid`), merges safely with `DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG` (sanitizing invalid numbers/modes), applies optimistic local state updates before persisting via `setDoc(..., { merge: false })` using a ref for latest config so rapid toggles never drop updates, and handles errors with Sonner toasts.
- `Sidebar.tsx` & `MobileBottomNav.tsx`: add `'portfolio-management'` to `Tab` and `{ id: 'portfolio-management', label: 'Portfolio Mgmt', icon: Scale }` (or short mobile label `'Sizing'` on `MobileBottomNav` so all 8 icons fit cleanly!).
- `urlState.ts`, `commandSearch.ts`, `CommandPalette.tsx`: add `'portfolio-management'` to `VALID_TABS`, add `nav:portfolio-management` (`label: 'Portfolio Management'`, `subtitle: 'Anchors, Conviction × Upside Sizing & Rebalance'`, `keywords: ['rebalance', 'sizing', 'anchor', 'allocation', 'management', 'portfolio']`), and map `Scale` icon in `CommandPalette.tsx`.

- [ ] **Step 4: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/usePortfolioManagement.ts src/components/Sidebar.tsx src/components/MobileBottomNav.tsx src/lib/urlState.ts src/lib/commandSearch.ts src/components/CommandPalette.tsx tests/urlState.test.ts tests/commandSearch.test.ts
git commit -m "feat(portfolio-mgmt): add usePortfolioManagement Firestore hook and navigation wiring"
```

---

### Task 3: `AllocationComparisonChart` & `RebalanceTable` UI Components

**Files:**
- Create: `src/components/portfolio-management/AllocationComparisonChart.tsx`
- Create: `src/components/portfolio-management/RebalanceTable.tsx`

**Interfaces:**
- Consumes: `PortfolioSizingPlan`, `PositionSizingRow`, `PositionMode`, `ValuationBasis` from `src/lib/portfolioSizing.ts` & `src/types.ts`; `usePrivacy`, `HIDDEN` from `src/context/PrivacyContext`; `useCurrency` from `src/context/CurrencyContext`; `getGradeBadgeClass`, `formatQuarterLabel` from `src/lib/earningsGrade.ts`; `TickerLogo`
- Produces:
  - `AllocationComparisonChart`: `{ plan: PortfolioSizingPlan }`
  - `RebalanceTable`: `{ rows: PositionSizingRow[]; valuationBasis: ValuationBasis; useBetaDamping: boolean; onChangeMode: (ticker: string, mode: PositionMode) => void; onRemoveCandidate: (ticker: string) => void; onDeepDiveTicker: (ticker: string) => void; onEarningsTicker: (ticker: string) => void }`

- [ ] **Step 1: Build `AllocationComparisonChart.tsx`**

- Recharts grouped `BarChart` comparing `Current %` (zinc-500) vs `Target %` (violet-500) across all positions in `plan.rows` plus a final `CASH` bar (`plan.summary.currentCashPct` vs `plan.summary.projectedCashPct`), sorted cleanly (Anchors → Active by target % desc → Sells → Cash), with a crisp dark tooltip showing Current %, Target %, and Drift % (`tabular-nums`, explicit `minimumFractionDigits: 1, maximumFractionDigits: 1`).

- [ ] **Step 2: Build `RebalanceTable.tsx`**

- Clean dark-theme responsive table / card list with:
  - Ticker cell (`TickerLogo`, ticker, `Candidate` badge + `×` remove button for unheld watchlist candidates, plus chevron toggle to expand the transparent Score Breakdown).
  - **3-way Mode Toggle (`Anchor | Active | Sell`)** for held positions (unheld candidates show `Candidate` badge + remove button).
  - **Valuation cell**: live implied upside `%` (emerald/rose) + fair value in quote currency (plus subtle `Base fallback` tag if Bear/Bull was chosen on an older model without cached Bear/Bull FV); if missing, clickable `"Add Model →"` button jumping to `onDeepDiveTicker(row.ticker)`.
  - **Scorecard cell**: clickable grade badge (`A- · Q1 2026` using `getGradeBadgeClass`) jumping to `onEarningsTicker(row.ticker)`, plus a subtle rose `"Scorecard: Sell"` hint pill when `scorecard.verdict === 'sell'` and `row.mode !== 'sell'`; if missing, clickable `"Score →"` button jumping to `onEarningsTicker(row.ticker)`.
  - **Allocation cell**: `Current % → Target %` (`tabular-nums`) with capped badge (`Capped`) when `row.wasCapped` is true.
  - **Action & Delta cell**: color-coded pill (`Buy`, `Trim`, `Sell`, `Hold`, `Anchored`, `Needs Inputs`) + exact dollar delta (`isHidden ? HIDDEN : formatMoney(deltaDollars, { signed: true })`) and share delta (`isHidden ? HIDDEN : '+12.4 sh'`).
  - **Expandable Score Breakdown row**: clearly displays `Conviction (0.85) × Upside (1.12) [÷ Beta (1.20)] = Score (0.79) → Target 14.6%` so the user can audit every single number.

- [ ] **Step 3: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/components/portfolio-management/AllocationComparisonChart.tsx src/components/portfolio-management/RebalanceTable.tsx
git commit -m "feat(portfolio-mgmt): add AllocationComparisonChart and interactive RebalanceTable components"
```

---

### Task 4: `PortfolioManagementTab` Container & `App.tsx` Integration

**Files:**
- Create: `src/components/tabs/PortfolioManagementTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `usePortfolioManagement`, `computePortfolioSizingPlan`, `AllocationComparisonChart`, `RebalanceTable`, `fetchStockData`, `usePrivacy`, `useCurrency`
- Produces: Complete `PortfolioManagementTab` wired into `App.tsx` (`AppShell`).

- [ ] **Step 1: Build `src/components/tabs/PortfolioManagementTab.tsx`**

- **On-demand candidate quote fetch**: whenever `config.candidates` contains an unheld ticker not yet in `stockPrices` or local `candidatePrices`, fetch `fetchStockData(ticker)` with race-safe `mountedRef` + `inFlightRef` tracking and merge into `effectiveStockPrices` (so watchlist candidates have live prices & betas for sizing!).
- **KPI Summary Strip (5 compact cards, `tabular-nums`, respecting `usePrivacy` + `useCurrency`):**
  1. `Total Portfolio` (stocks + cash)
  2. `Anchored` (`$` & `%` of portfolio locked)
  3. `Deployable Pool` (`$` from Cash + Freed Sells, with subtitle showing `Sells +$X · Cash $Y`)
  4. `Projected Cash` (`$` & `%` after rebalance, calling out `Unallocated +$X` in amber/sky if max-cap overflow left extra cash)
  5. `Target Weighted Upside` (emerald/rose `%` across valued target positions)
- **Guardrails & Controls Bar**:
  - Compact numeric controls for **Max Position Cap (%)** (`5–50%`), **Target Cash Reserve (%)** (`0–50%`), and **Drift Band (±%)** (`0–10%`) with local draft editing & clean blur/clamp commits to `onUpdateGuardrails`.
  - **Beta Volatility Damping toggle** (`On / Off` pill button with clear tooltip explaining `Score ÷ clamp(β, 0.7, 2.0)`).
  - **Valuation Basis** segmented toggle (`Base | Bear | Bull`).
  - **`+ Add Candidate`** dropdown/popover listing unheld tickers that already have a saved Deep Dive valuation or Earnings Scorecard (plus quick Reset Defaults button).
- **Contextual Banners**:
  - Amber warning banner if `plan.summary.poolConstrained === true` explaining why anchored + incomplete holdings + target cash exceed 100%.
  - Subtle informational banner if any `active` holdings are `'needs-inputs'` (summarizing count, e.g., `"2 active holdings need a saved Valuation or Scorecard before sizing"`).
- Renders `<AllocationComparisonChart plan={plan} />` and `<RebalanceTable ... />`.

- [ ] **Step 2: Wire into `src/App.tsx`**

- Invoke `usePortfolioManagement(user)` inside `AppShell`.
- Render `<PortfolioManagementTab />` when `activeTab === 'portfolio-management'`, passing `holdings`, `stockPrices`, `cashBalance`, `valuations`, `scorecards`, `config`, handlers (`setPositionMode`, `addCandidate`, `removeCandidate`, `updateGuardrails`, `resetConfig`), `onDeepDiveTicker={(t) => onNavigate('deep-dive', t)}`, and `onEarningsTicker={(t) => onNavigate('earnings-prep', t)}`.

- [ ] **Step 3: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/components/tabs/PortfolioManagementTab.tsx src/App.tsx
git commit -m "feat(portfolio-mgmt): add PortfolioManagementTab workbench and integrate into App"
```
