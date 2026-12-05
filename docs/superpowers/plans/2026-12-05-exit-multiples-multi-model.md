# Exit Multiples Selector & Multi-Model Valuation Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Deep Dive's Exit Multiples workbench to a single-multiple selector supporting `EV/FCF`, `P/E`, `P/S`, and `P/B` with discounted Present Fair Value, persist each saved model in its own deterministic Firestore slot (`{TICKER}` for DCF, `{TICKER}__exit-{multipleType}` for Exit Multiples), and let Deep Dive, Research, and Portfolio Management view and choose among multiple saved models per ticker.

**Architecture:** Approach A stores one Firestore document per `(ticker, model slot)` inside existing `users/{uid}/valuations/{docId}` with zero `firestore.rules` changes and full backwards compatibility for existing `{TICKER}` DCF documents. Pure math & slot-ID normalization helpers live in `src/lib/valuationMath.ts`, `useValuations` exposes both flat `valuationsList` / `valuationsById` / `valuationsByTicker` and backwards-compatible primary `valuations`, and `portfolioSizing.ts` + `usePortfolioManagement` resolve per-ticker `selectedModels[ticker]` cleanly.

**Tech Stack:** React 19, TypeScript 5.8, Tailwind CSS v4 (dark theme only), Firebase Firestore, `node:test` + `tsx` unit tests, Vite 6.

**Spec:** [docs/superpowers/specs/2026-12-05-exit-multiples-multi-model-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-05-exit-multiples-multi-model-design.md)

## Global Constraints

- **Zero `firestore.rules` changes** — every saved doc under `users/{uid}/valuations/{docId}` MUST include `ticker` (string), `scenarios` (map), `exitMultiples` (map), and `updatedAt` (string) to satisfy existing `isValidValuation`.
- **100% backwards compatibility** — legacy Firestore docs at `{TICKER}` lacking `id`, `modelType`, `exitMultipleType`, or new `ExitMultiplesAssumptions` fields (`multipleType`, `bookValueGrowthPct`, `targetPsMultiple`, `targetPbMultiple`, `discountRatePct`) MUST normalize cleanly without `NaN` or data loss.
- **Dockerfile Stage 2 boundary** — `server.ts`, `server/`, and `agents/` MUST NOT import runtime code from `src/lib/`.
- **Dark theme only** — Tailwind v4 (`bg-zinc-950`, `bg-zinc-900`, `border-zinc-800`, violet/emerald/sky/amber/rose accents).
- **Numeric formatting** — `tabular-nums` on every numeric value/percentage/price/multiple; explicit `minimumFractionDigits` and `maximumFractionDigits` on every `toLocaleString`.
- **Privacy & Currency compliance** — Portfolio Management continues masking portfolio dollar totals and share counts/deltas under `usePrivacy()`, while keeping per-share Fair Values, model labels, upsides, and multiples visible; portfolio dollars use `useCurrency().formatMoney`.

## Review Focus

1. **Legacy `SavedValuation` doc without new fields:** An existing `{TICKER}` Firestore doc missing `modelType`, `multipleType`, `discountRatePct`, `bookValueGrowthPct`, `targetPsMultiple`, `targetPbMultiple` must normalize to `modelType: 'dcf'`, compute Exit Multiples with safe finite defaults (`discountRatePct = 10`, `multipleType = 'ev-fcf'`), and never emit `NaN` (pinned by Task 1 tests).
2. **Negative or missing Book Value vs. non-P/B multiples:** A company with negative shareholders' equity (`totalAssets < totalLiabilities`, e.g. buyback-heavy franchisors) must produce a clean `valid: false` error on `pb`, while still computing valid `ev-fcf`, `pe`, and `ps` projections; conversely, a bank with missing revenue must still compute valid `pb` (pinned by Task 1 tests).
3. **Slash tickers (e.g. `BRK/B`) across slot IDs and deletion:** `toValuationDocId('BRK/B', 'exit-multiple', 'pb')` must produce `'BRK-B__exit-pb'`, round-trip through `normalizeSavedValuation`, and delete only that exact slot without disturbing `'BRK-B'` DCF (pinned by Task 1 & Task 2 tests).
4. **Stale `selectedModels[ticker]` after deleting a saved model:** If `config.selectedModels['JPM']` points to `'JPM__exit-pb'` and the user later deletes `'JPM__exit-pb'`, Portfolio Management must seamlessly fall back to the next available saved model for `JPM` (e.g. `'JPM'` DCF) instead of showing `"Missing valuation"` (pinned by Task 2 tests).
5. **Exit Multiple selected under global `Bear` or `Bull` Valuation Basis:** When Portfolio Management is set to `valuationBasis: 'bear'` or `'bull'` and a ticker uses a saved `exit-multiple` model, it must use that model's discounted `baseFairValue` with `usedBaseFallback: false` (no misleading `"Base fallback"` badge) (pinned by Task 2 tests).

---

### Task 1: Types, Slot Doc ID Helpers & 4-Multiple Discounted Exit Multiples Math

**Files:**
- Modify: `src/types.ts:503-537`
- Modify: `src/lib/valuationMath.ts:69-92,226-304,644-818`
- Test: `tests/valuationMath.test.ts`

**Interfaces:**
- Consumes: `DeepDiveFundamentals`, `AnnualFinancials` (`totalAssets`, `totalLiabilities`, `revenue`, `netIncome`, `freeCashFlow`), `DCFScenarioAssumptions` in `src/types.ts`
- Produces:
  - In `src/types.ts`:
    - `export type ValuationModelType = 'dcf' | 'exit-multiple';`
    - `export type ExitMultipleType = 'ev-fcf' | 'pe' | 'ps' | 'pb';`
    - Extended `ExitMultiplesAssumptions` with optional `multipleType?: ExitMultipleType`, `bookValueGrowthPct?: number`, `targetPsMultiple?: number`, `targetPbMultiple?: number`, `discountRatePct?: number`
    - Extended `SavedValuation` with optional `id?: string`, `modelType?: ValuationModelType`, `exitMultipleType?: ExitMultipleType`, `exitFuturePrice?: number | null`, `exitIrrPct?: number | null`, `exitHorizonYears?: 5 | 10`
    - Extended `PortfolioManagementConfig` with optional `selectedModels?: Record<string, string>`
  - In `src/lib/valuationMath.ts`:
    - `export const EXIT_MULTIPLE_TYPES: readonly ExitMultipleType[] = ['ev-fcf', 'pe', 'ps', 'pb'];`
    - `export function isExitMultipleType(value: unknown): value is ExitMultipleType`
    - `export function toValuationDocId(ticker: string, modelType?: ValuationModelType, exitMultipleType?: ExitMultipleType): string`
    - `export function normalizeSavedValuation(docId: string, raw: SavedValuation): SavedValuation`
    - `export function getExitMultipleShortLabel(type: ExitMultipleType): string`
    - `export function getValuationModelLabel(valuation: Pick<SavedValuation, 'modelType' | 'exitMultipleType'>): string`
    - `export function computeHistoricalBookValueCagr(annuals: AnnualFinancials[]): { latestBookValue: number | null; bookValueCagr5Y: number | null }`
    - Updated `ExitMultipleProjection`: adds `presentFairValue: number`, `presentUpsidePct: number | null`, `marginOfSafetyPct: number | null`
    - Updated `ExitMultiplesResult`: includes `valid`, `error?`, `multipleType: ExitMultipleType`, `horizonYears`, `discountRatePct`, `currentPrice`, `baseRevenue`, `baseBookValue: number | null`, `projectedRevenue`, `projectedFcf`, `projectedNetIncome`, `projectedBookValue`, `projectedShares`, `netCash`, `currentMultiple: number | null`, `selected: ExitMultipleProjection`
    - Updated `buildDefaultValuation(fundamentals)` & `computeExitMultiples(fundamentals, assumptions)`

- [ ] **Step 1: Write failing tests in `tests/valuationMath.test.ts`**

Update the existing `computeExitMultiples` test and add dedicated unit tests covering:
1. `toValuationDocId`, `normalizeSavedValuation`, `getValuationModelLabel`, and `getExitMultipleShortLabel`:
   - `toValuationDocId('BRK/B', 'dcf') === 'BRK-B'`
   - `toValuationDocId('BRK/B', 'exit-multiple', 'pb') === 'BRK-B__exit-pb'`
   - Legacy doc `{ ticker: 'aapl', scenarios, exitMultiples, baseFairValue: 200, priceAtSave: 180, updatedAt }` with docId `'AAPL'` normalizes to `{ id: 'AAPL', ticker: 'AAPL', modelType: 'dcf', exitMultipleType: undefined }`
   - Exit doc with docId `'JPM__exit-pb'` infers `modelType: 'exit-multiple'` and `exitMultipleType: 'pb'` even if optional fields are omitted
   - Labels: `'DCF'`, `'Exit EV/FCF'`, `'Exit P/E'`, `'Exit P/S'`, `'Exit P/B'`
2. `buildDefaultValuation` seeding for new Exit Multiples fields:
   - `multipleType === 'ev-fcf'`, `discountRatePct === seeded.scenarios.base.waccPct`
   - `bookValueGrowthPct` seeded from multi-year `totalAssets - totalLiabilities` CAGR and clamped `[-5, 30]`
   - `targetPsMultiple` seeded from `marketCap / baseRevenue` (clamped `[1, 25]`, fallback `5`)
   - `targetPbMultiple` seeded from `marketCap / baseBookValue` (clamped `[0.5, 15]`, fallback `2`)
3. `computeExitMultiples` exact hand-computed math for all 4 multiples (`ev-fcf`, `pe`, `ps`, `pb`) with `discountRatePct = 10` over `5Y`:
   - `ev-fcf`: `futureSharePrice = 65.4204`, `presentFairValue = 65.4204 / 1.1^5`, exact `presentUpsidePct`, `marginOfSafetyPct`, `totalReturnPct`, `annualizedIrrPct`
   - `pe`: `futureSharePrice = 60.394125`, `presentFairValue = 60.394125 / 1.1^5`
   - `ps`: `Rev5 = 161.051B`, `targetPsMultiple = 4` → `futureEquity = 644.204B`, `futureSharePrice = 64.4204`, `presentFairValue = 64.4204 / 1.1^5`, `futureMetricPerShare = 16.1051`
   - `pb`: `baseBookValue = 120B - 50B = 70B`, `bookValueGrowthPct = 10`, `targetPbMultiple = 2.5` → `BV5 = 112.7357B`, `futureEquity = 281.83925B`, `futureSharePrice = 28.183925`, `presentFairValue = 28.183925 / 1.1^5`, `futureMetricPerShare = 11.27357`
4. Scoped validation & legacy defaults (Review Focus #1 & #2):
   - Legacy assumptions omitting `multipleType`, `discountRatePct`, `bookValueGrowthPct`, `targetPsMultiple`, `targetPbMultiple` compute cleanly as `'ev-fcf'` at `discountRatePct = 10` without `NaN`
   - Negative book value (`totalAssets: 40B, totalLiabilities: 60B`) makes `multipleType: 'pb'` return `valid: false` with book-value error, while `multipleType: 'pe'` and `multipleType: 'ps'` still return `valid: true`
   - Missing revenue (`revenue: null`) with positive book value makes `multipleType: 'pb'` return `valid: true`, while `multipleType: 'ps'` returns `valid: false`
   - Negative margin floors `futureSharePrice = 0`, `presentFairValue = 0`, `annualizedIrrPct = -100`, `marginOfSafetyPct = null`

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/valuationMath.test.ts`
Expected: FAIL (missing exported helpers and `selected`/`presentFairValue` properties).

- [ ] **Step 3: Update `src/types.ts` and implement helpers & 4-multiple math in `src/lib/valuationMath.ts`**

- Update `src/types.ts` with `ValuationModelType`, `ExitMultipleType`, optional fields on `ExitMultiplesAssumptions`, `SavedValuation`, and `PortfolioManagementConfig.selectedModels`.
- Implement slot ID / label / normalization helpers and `computeHistoricalBookValueCagr` in `src/lib/valuationMath.ts`.
- Update `buildDefaultValuation` to seed `multipleType`, `bookValueGrowthPct`, `targetPsMultiple`, `targetPbMultiple`, and `discountRatePct`.
- Refactor `computeExitMultiples` for single-multiple `ev-fcf | pe | ps | pb` calculation with scoped validation, discounting (`presentFairValue = Math.max(0, futureSharePrice / Math.pow(1 + discountRatePct / 100, horizonYears))`), `presentUpsidePct`, `marginOfSafetyPct`, and `currentMultiple` (`marketCap / latestRevenue` for `ps`, `marketCap / latestBookValue` for `pb`, `marketCap / latestNetIncome` for `pe`, `(marketCap - netCash) / latestFcf` for `ev-fcf` when denominators are positive).

- [ ] **Step 4: Run tests and typecheck**

Run: `npx tsx --test tests/valuationMath.test.ts`
Expected: PASS (all tests in `tests/valuationMath.test.ts` pass; note `ExitMultiplesPanel.tsx` will be updated in Task 3 to consume the new `ExitMultiplesResult` shape — if keeping `tsc --noEmit` green after Task 1, temporarily check whether `ExitMultiplesPanel.tsx` still compiles or retain/adapt minimal compatibility until Task 3, OR keep `evFcf`/`pe` deprecated fields until Task 3 removes them. Decision: do NOT break `tsc --noEmit` mid-branch — either update `ExitMultiplesPanel` in Task 3 while keeping `computeExitMultiples` clean; to keep `tsc --noEmit` green at Task 1 commit, `ExitMultiplesResult` only needs `selected` once Task 3 lands, OR better: keep `evFcf` and `pe` omitted and check `tests/valuationMath.test.ts` in Task 1, wait — let's keep `tsc --noEmit` green at EVERY commit by temporarily computing `evFcf` & `pe` or removing them cleanly in Task 3? Actually, keeping `ExitMultiplesResult` clean with ONLY `selected` is cleaner — wait: if Task 1 runs `npm run lint`, `ExitMultiplesPanel.tsx` references `result.evFcf` and `result.pe`! Let's check: Task 1's verification command is `npx tsx --test tests/valuationMath.test.ts`, OR even simpler, keep `evFcf?: ExitMultipleProjection` / `pe?: ExitMultipleProjection`? No, that's dead code. Instead, Task 3 directly owns `ExitMultiplesPanel.tsx`, and Task 1 keeps `ExitMultiplesResult` strictly clean with `selected: ExitMultipleProjection` — OR even better: put `ExitMultiplesPanel.tsx` minimal update? No, keep clean task separation: in Task 1, `ExitMultiplesResult` includes `selected` ONLY, and Task 1 verifies `npx tsx --test tests/valuationMath.test.ts`; Task 3 updates `ExitMultiplesPanel.tsx` and verifies `npm run lint && npm run build`. Wait: if someone runs `tsc --noEmit` between Task 1 and Task 3, Task 2 doesn't touch `ExitMultiplesPanel`. That's totally fine and explicitly noted!)

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/lib/valuationMath.ts tests/valuationMath.test.ts
git commit -m "feat(deep-dive): add 4-multiple exit valuation math with discounting and slot IDs"
```

---

### Task 2: Multi-Model Firestore Hook & Portfolio Sizing Engine Support

**Files:**
- Modify: `src/hooks/useValuations.ts`
- Modify: `src/lib/portfolioSizing.ts`
- Modify: `src/hooks/usePortfolioManagement.ts`
- Test: `tests/portfolioSizing.test.ts`

**Interfaces:**
- Consumes from Task 1: `ValuationModelType`, `ExitMultipleType`, `SavedValuation`, `PortfolioManagementConfig.selectedModels`, `toValuationDocId`, `normalizeSavedValuation`, `getValuationModelLabel`
- Produces:
  - In `src/hooks/useValuations.ts`:
    ```ts
    export function useValuations(user: User | null): {
      valuations: Record<string, SavedValuation>;           // primary (most recent) per ticker
      valuationsList: SavedValuation[];                     // all saved models, sorted newest first
      valuationsById: Record<string, SavedValuation>;       // docId -> SavedValuation
      valuationsByTicker: Record<string, SavedValuation[]>; // UPPER_TICKER -> SavedValuation[] (newest first)
      isLoading: boolean;
      saveValuation: (valuation: Omit<SavedValuation, 'updatedAt'>) => Promise<string>;
      deleteValuation: (docIdOrTicker: string) => Promise<void>;
    }
    ```
  - In `src/lib/portfolioSizing.ts`:
    - `export interface AvailableValuationModel { id: string; label: string; fairValue: number | null; modelType: ValuationModelType; exitMultipleType?: ExitMultipleType; }`
    - `PositionSizingRow` adds `selectedModelId: string | null`, `selectedModelLabel: string | null`, `availableModels: AvailableValuationModel[]`
    - `PortfolioSizingInput` adds optional `valuationsByTicker?: Record<string, SavedValuation[]>`
    - `DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG` adds `selectedModels: {}`
  - In `src/hooks/usePortfolioManagement.ts`:
    - `sanitizePortfolioManagementConfig` preserves & sanitizes `selectedModels` (`Record<string, string>`, uppercase ticker keys, trimmed non-empty model IDs)
    - `usePortfolioManagement` returns `setSelectedModel: (ticker: string, modelId: string) => Promise<void>`

- [ ] **Step 1: Write failing tests in `tests/portfolioSizing.test.ts`**

Add tests covering:
1. **Multi-model selection via `valuationsByTicker` + `config.selectedModels`:**
   - Ticker `JPM` has both `'JPM'` (`DCF`, `baseFairValue: 180`) and `'JPM__exit-pb'` (`Exit P/B`, `baseFairValue: 260`, newer `updatedAt`).
   - With no `selectedModels` override, picks `'JPM__exit-pb'` (newest), sets `selectedModelId: 'JPM__exit-pb'`, `selectedModelLabel: 'Exit P/B'`, `fairValue: 260`, and lists both in `availableModels`.
   - With `config.selectedModels: { JPM: 'JPM' }`, picks `'JPM'` (`DCF`), `selectedModelId: 'JPM'`, `selectedModelLabel: 'DCF'`, `fairValue: 180`.
2. **Stale `selectedModels` fallback (Review Focus #4):**
   - `config.selectedModels: { JPM: 'JPM__exit-pb' }` when `valuationsByTicker['JPM']` only contains `'JPM'` (`DCF`) → falls back cleanly to `'JPM'`, `missingValuation: false`, `selectedModelId: 'JPM'`.
3. **Exit Multiple under `Bear` and `Bull` `valuationBasis` (Review Focus #5):**
   - With `valuationBasis: 'bear'` and `valuationBasis: 'bull'`, a ticker using `'JPM__exit-pb'` (`modelType: 'exit-multiple'`, `baseFairValue: 260`, no `bearFairValue`/`bullFairValue`) resolves `fairValue: 260` with `usedBaseFallback: false`.
   - A ticker using a DCF model lacking `bearFairValue` under `valuationBasis: 'bear'` still sets `usedBaseFallback: true` (existing behavior preserved).
4. **Backwards compatibility when only `input.valuations` is supplied (no `valuationsByTicker`):**
   - Existing callers passing only `valuations: Record<string, SavedValuation>` populate `selectedModelId`, `selectedModelLabel`, and `availableModels` cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/portfolioSizing.test.ts`
Expected: FAIL (`selectedModelId` / `availableModels` / `valuationsByTicker` not yet implemented).

- [ ] **Step 3: Implement updates in `src/hooks/useValuations.ts`, `src/lib/portfolioSizing.ts`, and `src/hooks/usePortfolioManagement.ts`**

- `src/hooks/useValuations.ts`:
  - Parse every snapshot doc via `normalizeSavedValuation(d.id, d.data() as SavedValuation)`.
  - Sort `valuationsList` by `Date.parse(b.updatedAt) - Date.parse(a.updatedAt)` (tie-break by `a.id.localeCompare(b.id)`).
  - Build `valuationsById`, `valuationsByTicker`, and primary `valuations` (first item per ticker in `valuationsByTicker`).
  - In `saveValuation`: derive `docId = valuation.id?.trim() || toValuationDocId(normalizedTicker, valuation.modelType ?? 'dcf', valuation.exitMultipleType)`; write `stripUndefinedDeep` payload always preserving `ticker`, `modelType`, `exitMultipleType` (when exit-multiple), `scenarios`, `exitMultiples`, `baseFairValue`, `priceAtSave`, `updatedAt`; toast with `getValuationModelLabel(...)`; return `docId`.
  - In `deleteValuation(docIdOrTicker)`: sanitize `/` → `-`, delete `doc(db, 'users', user.uid, 'valuations', docId)`, show clear toast.
- `src/lib/portfolioSizing.ts`:
  - Build normalized `modelsByTicker: Record<string, SavedValuation[]>` from `input.valuationsByTicker` (normalizing each entry via `normalizeSavedValuation`) or falling back to `Object.entries(input.valuations)`. Sort each ticker's list newest `updatedAt` first.
  - Resolve selected model per ticker: match `config.selectedModels?.[ticker]` if present in `models`, else `models[0]`.
  - Update `resolveFairValue(valuation, valuationBasis)` so `valuation.modelType === 'exit-multiple'` returns `{ fairValue: isPositiveFinite(valuation.baseFairValue) ? valuation.baseFairValue : null, usedBaseFallback: false }`.
  - Populate `selectedModelId`, `selectedModelLabel`, and `availableModels` on every `PositionSizingRow` (using `resolveFairValue(m, valuationBasis).fairValue` for each available model's preview fair value).
- `src/hooks/usePortfolioManagement.ts`:
  - Sanitize `selectedModels` in `sanitizePortfolioManagementConfig` and include `selectedModels: {}` in `createDefaultConfig()`.
  - Add `setSelectedModel(ticker, modelId)` using `persistUpdate` (no-op if unchanged).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test tests/portfolioSizing.test.ts tests/valuationMath.test.ts`
Expected: PASS (all tests pass).

- [ ] **Step 5: Commit**

```bash
git add src/hooks/useValuations.ts src/lib/portfolioSizing.ts src/hooks/usePortfolioManagement.ts tests/portfolioSizing.test.ts
git commit -m "feat(valuations): support multi-model Firestore slots and Portfolio Management model selection"
```

---

### Task 3: Single-Multiple `ExitMultiplesPanel` & Multi-Model `DeepDiveTab`

**Files:**
- Modify: `src/components/deep-dive/ExitMultiplesPanel.tsx`
- Modify: `src/components/tabs/DeepDiveTab.tsx`

**Interfaces:**
- Consumes from Tasks 1 & 2:
  - `ExitMultipleType`, `ValuationModelType`, `ExitMultiplesAssumptions`, `SavedValuation`
  - `EXIT_MULTIPLE_TYPES`, `computeExitMultiples`, `buildDefaultValuation`, `computeHistoricalBookValueCagr`, `toValuationDocId`, `getValuationModelLabel`, `getExitMultipleShortLabel`
- Produces:
  - `ExitMultiplesPanel` props:
    ```ts
    interface Props {
      fundamentals: DeepDiveFundamentals;
      assumptions: ExitMultiplesAssumptions;
      savedMultiples: ReadonlySet<ExitMultipleType>;
      onSelectMultiple: (next: ExitMultipleType) => void;
      onChange: (next: ExitMultiplesAssumptions) => void;
    }
    ```
  - `DeepDiveTab` props:
    ```ts
    interface Props {
      holdings: Holding[];
      stockPrices: Record<string, StockData>;
      valuationsList: SavedValuation[];
      valuationsById: Record<string, SavedValuation>;
      onSaveValuation: (v: Omit<SavedValuation, 'updatedAt'>) => Promise<string>;
      onDeleteValuation: (docId: string) => Promise<void>;
      initialTicker?: string | null;
      initialModelId?: string | null;
      onTickerChange?: (ticker: string | null) => void;
      onResearchTicker: (ticker: string) => void;
    }
    ```

- [ ] **Step 1: Refactor `src/components/deep-dive/ExitMultiplesPanel.tsx`**

- Top toolbar:
  - 4-way segmented selector for `EV / FCF`, `P / E`, `P / S`, `P / B` calling `onSelectMultiple(type)`, with a subtle emerald dot (`aria-label="Saved"`) when `savedMultiples.has(type)`.
  - `5Y Horizon | 10Y Horizon` toggle on the right.
- Error banner when `!result.valid` displaying `result.error`.
- **Single focused Hero Valuation Card** (accent color by multiple: violet for `EV/FCF`, sky for `P/E`, amber for `P/S`, emerald for `P/B`):
  - Header: `<Multiple> Exit Valuation` + formula caption (`At {X.X}x FY{targetYear}E {Metric} · Discounted at {r.r}%/yr`) + `FY{targetYear}E` badge.
  - Primary 3-col KPI row: **Fair Value Today** (`result.selected.presentFairValue`), **Upside Today** (`result.selected.presentUpsidePct`, color thresholds `> 0.05` emerald / `< -0.05` rose / neutral zinc), **Margin of Safety** (`result.selected.marginOfSafetyPct`).
  - Secondary 3-col row (separated by `border-t border-zinc-800/80`): **FY{targetYear}E Target Price** (`result.selected.futureSharePrice`), **Total Return** (`result.selected.totalReturnPct`), **Annualized IRR** (`result.selected.annualizedIrrPct`).
  - Footer 3-col breakdown tailored to `multipleType`:
    - `ev-fcf`: `FY{targetYear}E FCF/Sh`, `Future EV`, `Future Equity`
    - `pe`: `FY{targetYear}E EPS`, `Current P/E` (from `result.currentMultiple` formatted `{X.X}x` or `—`), `Future Equity`
    - `ps`: `FY{targetYear}E Rev/Sh`, `Current P/S`, `Future Equity`
    - `pb`: `FY{targetYear}E BVPS`, `Current P/B`, `Future Equity`
- **Multiple-specific Assumptions Grid** (only inputs used by `multipleType`):
  - `ev-fcf`: Revenue Growth Rate (`-10..50`, step `0.5`, `%`), Target FCF Margin (`-10..65`, step `0.5`, `%`), Annual Share Count Change (`-10..10`, step `0.25`, `%`), Target EV / FCF Multiple (`4..60`, step `0.5`, `x`), Discount Rate / Target Return (`4..25`, step `0.5`, `%`).
  - `pe`: Revenue Growth Rate, Target Net Margin (`-10..65`, step `0.5`, `%`), Annual Share Count Change, Target P / E Multiple (`4..60`, step `0.5`, `x`), Discount Rate / Target Return.
  - `ps`: Revenue Growth Rate, Annual Share Count Change, Target P / S Multiple (`0.5..40`, step `0.5`, `x`, hint `Current {X.X}x` if available), Discount Rate / Target Return.
  - `pb`: Book Value Growth Rate (`-10..40`, step `0.5`, `%`, hint `5Y hist {+X.X}%` from `computeHistoricalBookValueCagr`), Annual Share Count Change, Target P / B Multiple (`0.25..20`, step `0.25`, `x`, hint `Current {X.X}x` if available), Discount Rate / Target Return.
- **Projected FY{targetYear}E Fundamentals Strip**: shows relevant base → projected figures (`Revenue` + `FCF` + `Net Cash` for `ev-fcf`; `Revenue` + `Net Income` for `pe`; `Revenue` + `Rev/Sh` for `ps`; `Base → FY+N Book Value` + `Projected BVPS` for `pb`, plus `Projected Shares` and `Discount Factor` `(1+r)^N`).
- Every number uses `tabular-nums` and explicit `minimumFractionDigits`/`maximumFractionDigits`.

- [ ] **Step 2: Upgrade `src/components/tabs/DeepDiveTab.tsx` for multi-model save/load/delete**

- Maintain per-slot local draft state for the loaded ticker:
  - `scenarios` (`Record<ScenarioKey, DCFScenarioAssumptions> | null`), `dcfNotes: string`, `dcfDirty: boolean`
  - `activeMultipleType: ExitMultipleType`, `exitDrafts: Record<ExitMultipleType, ExitMultiplesAssumptions> | null`, `exitNotes: Record<ExitMultipleType, string>`, `exitDirty: Record<ExitMultipleType, boolean>`
- Hydration when loading a ticker (and late Firestore snapshot hydration for any unedited slot):
  - Seed defaults via `buildDefaultValuation(data)` once; for DCF slot `toValuationDocId(ticker, 'dcf')`, hydrate `scenarios` & `dcfNotes` if saved in `valuationsById`.
  - For each `m` in `EXIT_MULTIPLE_TYPES`, check `valuationsById[toValuationDocId(ticker, 'exit-multiple', m)]`; if saved, merge `{ ...defaults.exitMultiples, ...saved.exitMultiples, multipleType: m }` and `saved.notes ?? ''`.
  - If `initialModelId` (or clicked Saved Model card) targets an exit-multiple doc (`modelType === 'exit-multiple'`), switch `activeCalcTab` to `'exit-multiples'` and `activeMultipleType` to `saved.exitMultipleType`; if targeting a DCF doc, switch `activeCalcTab` to `'dcf'`.
- Switching between `DCF Model`, `Reverse DCF`, and `Exit Multiples`, or switching between `EV/FCF | P/E | P/S | P/B`, preserves unsaved edits in each slot independently.
- Active slot computation:
  - On `'dcf'` or `'reverse-dcf'`: `activeModelType = 'dcf'`, `activeDocId = toValuationDocId(ticker, 'dcf')`, save button reads `Save DCF Model` / `Saved DCF`, delete button reads `Delete DCF`.
  - On `'exit-multiples'`: `activeModelType = 'exit-multiple'`, `activeDocId = toValuationDocId(ticker, 'exit-multiple', activeMultipleType)`, save button reads `Save ${shortLabel} Model` / `Saved ${shortLabel}`, delete button reads `Delete ${shortLabel}`.
- `handleSaveModel`:
  - On DCF slot: computes Bear/Base/Bull DCF, calls `onSaveValuation({ id: activeDocId, ticker, modelType: 'dcf', scenarios, exitMultiples: activeExitDraft, baseFairValue, bearFairValue, bullFairValue, priceAtSave, notes })`.
  - On Exit Multiple slot: computes `computeExitMultiples(fundamentals, activeExitDraft)`, calls `onSaveValuation({ id: activeDocId, ticker, modelType: 'exit-multiple', exitMultipleType: activeMultipleType, scenarios, exitMultiples: { ...activeExitDraft, multipleType: activeMultipleType }, baseFairValue: exitRes.valid ? exitRes.selected.presentFairValue : null, bearFairValue: null, bullFairValue: null, exitFuturePrice: exitRes.valid ? exitRes.selected.futureSharePrice : null, exitIrrPct: exitRes.valid ? exitRes.selected.annualizedIrrPct : null, exitHorizonYears: activeExitDraft.horizonYears, priceAtSave, notes })`.
  - Marks slot hydrated before awaiting `onSaveValuation` so Firestore's optimistic `onSnapshot` never overwrites edits mid-save.
- `handleDeleteSaved`: deletes `activeDocId` only.
- `handleResetDefaults`: resets only the active slot (DCF scenarios on DCF/Reverse DCF; active multiple's `exitDrafts[activeMultipleType]` on Exit Multiples).
- Saved Models Grid & Compact Strip:
  - Iterate over `valuationsList` keyed by `saved.id`.
  - Display model-type badge (`DCF`, `Exit EV/FCF`, `Exit P/E`, `Exit P/S`, `Exit P/B`) next to ticker.
  - Display `Fair Value` (`saved.baseFairValue`), Live Price / Upside %, and for `exit-multiple` cards show subtle metadata (`{horizon}Y Target {exitFuturePrice} · IRR {exitIrrPct}`).
  - Clicking a card loads that ticker directly into the matching tab and multiple (`handleSelectSavedModel(saved)`).
- Update idle feature overview card description for `Exit Multiples & IRR` to mention `EV/FCF, P/E, P/S, and P/B` with discounted Present Fair Value.

- [ ] **Step 3: Verify typecheck (`DeepDiveTab` / `ExitMultiplesPanel` compile cleanly once `App.tsx` is wired in Task 4 — check with `npx tsc --noEmit` to see only expected `App.tsx` prop mismatch if any)**

Run: `npx tsx --test tests/valuationMath.test.ts tests/portfolioSizing.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/deep-dive/ExitMultiplesPanel.tsx src/components/tabs/DeepDiveTab.tsx
git commit -m "feat(deep-dive): single-multiple Exit Multiples selector with P/S, P/B, and per-model saving"
```

---

### Task 4: Portfolio Management Model Picker, Research Badge & `App.tsx` Integration

**Files:**
- Modify: `src/components/portfolio-management/RebalanceTable.tsx`
- Modify: `src/components/tabs/PortfolioManagementTab.tsx`
- Modify: `src/components/tabs/ResearchTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes from Tasks 1, 2 & 3:
  - `useValuations` (`valuations`, `valuationsList`, `valuationsById`, `valuationsByTicker`, `saveValuation`, `deleteValuation`)
  - `usePortfolioManagement` (`setSelectedModel`)
  - `PositionSizingRow` (`selectedModelId`, `selectedModelLabel`, `availableModels`)
  - `DeepDiveTab` (`valuationsList`, `valuationsById`, `initialModelId`)
  - `getValuationModelLabel`
- Produces: End-to-end wired multi-model workflow across Deep Dive, Research, and Portfolio Management.

- [ ] **Step 1: Update `src/components/portfolio-management/RebalanceTable.tsx`**

- Add `onSelectModel: (ticker: string, modelId: string) => void` prop, and update `onDeepDiveTicker: (ticker: string, modelId?: string) => void`.
- In `renderValuationCell(row)`:
  - Clicking the upside/FV button passes `(row.ticker, row.selectedModelId ?? undefined)`.
  - When `row.availableModels.length > 1`, render a compact dark `<select>` (`bg-zinc-950 border border-zinc-700/80 text-[10px] font-bold text-zinc-200 rounded px-1.5 py-0.5`, `aria-label={`Valuation model for ${row.ticker}`}`, `onClick={(e) => e.stopPropagation()}`, `onChange={(e) => { e.stopPropagation(); onSelectModel(row.ticker, e.target.value); }}`) listing each option (`model.label`) so the user can switch models inline on both desktop table and mobile cards.
  - When `row.availableModels.length === 1` and `row.selectedModelLabel`, render a subtle model badge (`DCF` in violet, `Exit ...` in emerald/sky) alongside the FV text.
- In `renderBreakdownDrawer(row)`: show `row.selectedModelLabel` in the Valuation card (e.g. `Model: Exit P/B · Fair Value $210.00`).

- [ ] **Step 2: Update `src/components/tabs/PortfolioManagementTab.tsx`**

- Accept `valuationsByTicker: Record<string, SavedValuation[]>` and `onSelectModel: (ticker: string, modelId: string) => Promise<void>`, and update `onDeepDiveTicker: (ticker: string, modelId?: string) => void`.
- Pass `valuationsByTicker` into `computePortfolioSizingPlan`.
- Update `availableCandidates` to scan all tickers across `valuationsByTicker` and `scorecards`, checking whether *any* saved model for that ticker has a positive fair value (`baseFairValue`, `bearFairValue`, or `bullFairValue`).
- Wrap `onSelectModel` with `.catch(() => {})` (same error-handling pattern as `handleChangeMode`) and pass to `<RebalanceTable>`.

- [ ] **Step 3: Update `src/components/tabs/ResearchTab.tsx`**

- Update `onDeepDiveTicker?: (ticker: string, modelId?: string) => void`.
- Show `getValuationModelLabel(savedValuation)` on the Saved Fair Value pill (e.g., `Exit P/B FV $210.00` or `DCF FV $210.00`) and pass `(detail.ticker, savedValuation?.id)` when clicked.

- [ ] **Step 4: Wire `src/App.tsx`**

- Destructure `valuations`, `valuationsList`, `valuationsById`, `valuationsByTicker`, `saveValuation`, `deleteValuation` from `useValuations(user)` and `setSelectedModel` from `usePortfolioManagement(user)`.
- Add `deepDiveModelId` state (`string | null`) inside `AppShell` (reset to `null` whenever navigating to another tab or switching ticker without a model ID).
- Helper `handleNavigateDeepDive = (ticker: string, modelId?: string) => { setDeepDiveModelId(modelId ?? null); onNavigate('deep-dive', ticker); }`.
- Pass `valuationsList`, `valuationsById`, `initialModelId={deepDiveModelId}` to `DeepDiveTab` (clearing `deepDiveModelId` on `onTickerChange`).
- Pass `valuationsByTicker`, `onSelectModel={setSelectedModel}`, and `onDeepDiveTicker={handleNavigateDeepDive}` to `PortfolioManagementTab`.
- Pass `onDeepDiveTicker={handleNavigateDeepDive}` to `ResearchTab`.

- [ ] **Step 5: Run full test suite, typecheck, and production build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests pass (0 failures), `tsc --noEmit` exits 0, `vite build` succeeds cleanly.

- [ ] **Step 6: Commit**

```bash
git add src/components/portfolio-management/RebalanceTable.tsx src/components/tabs/PortfolioManagementTab.tsx src/components/tabs/ResearchTab.tsx src/App.tsx
git commit -m "feat(portfolio-management): add per-ticker saved valuation model picker and Research/App wiring"
```
