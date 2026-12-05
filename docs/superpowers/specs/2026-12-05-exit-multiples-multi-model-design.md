# Exit Multiples Selector & Multi-Model Valuation Persistence — Design Spec

**Date:** 2026-12-05  
**Status:** Draft (pending user approval)  
**Target Branch:** `feat/exit-multiples-multi-model` (stacked on `feat/portfolio-management`)

---

## 1. Intent & Why

Different businesses require different valuation lenses: banks and insurers are best anchored on **P/B**, high-growth SaaS on **P/S**, mature compounders on **P/E**, cash-generative platforms on **EV/FCF**, and multi-year cash-flow businesses on **DCF**.

Today in StockPulse / Investology:
- `ExitMultiplesPanel` computes `EV/FCF` and `P/E` side-by-side with no selector, omits `P/S` and `P/B`, and outputs only an undiscounted future share price.
- `DeepDiveTab` saves a single document per ticker (`users/{uid}/valuations/{TICKER}`) bundling DCF + Exit Multiples together, and downstream views (Saved Models cards, Research tab, Portfolio Management) only read the DCF fair value.

This feature enables investors to:
1. Pick **one** exit multiple per Exit Multiple model from **EV/FCF**, **P/E**, **P/S**, or **P/B**.
2. Discount the projected exit share price back to today via a **Discount Rate / Target Return %** slider so Exit Multiple models produce an apples-to-apples **Present Fair Value Today** alongside future share price and IRR.
3. Save an Exit Multiple model **specifically to the chosen multiple** as a standalone saved model — allowing multiple saved models per ticker (e.g. `JPM — Exit P/B`, `NVDA — DCF` + `NVDA — Exit P/E`, `PLTR — Exit P/S`).
4. Choose which saved model drives each holding/candidate in **Portfolio Management**, and browse/open any saved model directly from **Deep Dive** and **Research**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Single-multiple Exit Multiples workbench supporting **4 multiples**: `EV / FCF` (`ev-fcf`), `P / E` (`pe`), `P / S` (`ps`), and `P / B` (`pb`), showing only the sliders and metrics relevant to the chosen multiple.
- Discounted **Present Fair Value Today** (`Future Share Price / (1 + r)^N`) + Today's Upside % & Margin of Safety %, alongside FY+N Future Share Price, Total Return %, and Annualized IRR %.
- Standalone saving & deletion per `(ticker, model slot)` in `users/{uid}/valuations/{docId}` with **zero `firestore.rules` changes** and **100% backwards compatibility** with existing `{TICKER}` DCF documents.
- Deep Dive Saved Models grid & compact strip display every saved model with a clear model-type badge (`DCF`, `Exit EV/FCF`, `Exit P/E`, `Exit P/S`, `Exit P/B`); clicking a card loads that ticker directly into the matching calculator tab & multiple.
- Portfolio Management lets the user pick which saved model to use per ticker (when 2+ models exist) and seamlessly uses an Exit Multiple's discounted Present Fair Value when selected or when it is the ticker's only saved model.
- Research tab Saved Fair Value pill displays the active model badge alongside the fair value and links into that model in Deep Dive.

### Non-Goals
- Arbitrary custom-named duplicate models of the *same* multiple for one ticker (e.g., two separate `Exit P/S` models for `PLTR`).
- Bear / Base / Bull sub-scenarios inside Exit Multiples (Exit Multiples are single-case models with one discounted Present Fair Value).
- Changes to `firestore.rules`, Cloud Run `Dockerfile`, or server-side SEC EDGAR / FMP / Yahoo scrapers (`AnnualFinancials` already provides `revenue`, `freeCashFlow`, `netIncome`, `totalAssets`, `totalLiabilities`, `dilutedShares`, and `netCash`).

### Anti-Goals
- Breaking, hiding, or requiring manual migration for existing saved `{TICKER}` DCF documents in Firestore.
- Feeding undiscounted 5Y/10Y future share prices into Portfolio Management sizing.
- Importing runtime code from `src/lib/` inside `server.ts`, `server/`, or `agents/` (Dockerfile Stage 2 boundary).

---

## 3. Architectural Approaches Considered

| Approach | Summary | Tradeoff | Decision |
|---|---|---|---|
| **A. One Firestore doc per `(ticker, model slot)`** | Keep `users/{uid}/valuations/{docId}`. DCF stays at `{TICKER}`; Exit Multiples save at `{TICKER}__exit-{multipleType}` (`ev-fcf`, `pe`, `ps`, `pb`). Each doc includes `scenarios` + `exitMultiples` maps to satisfy existing `isValidValuation` rules with zero rule changes. | Max one saved model per multiple per ticker (5 slots total per ticker). | **Selected (Approved by user)** |
| **B. Arbitrary custom-named models (`{TICKER}_{uuid}`)** | Every "Save as New" creates a user-named model doc. | Adds naming modals, Save vs. Save As friction, and duplicate clutter in Saved Models and Portfolio Management dropdowns. | Rejected |
| **C. Single doc per ticker with nested `models` map** | Embed all models inside `users/{uid}/valuations/{TICKER}`. | Saving/deleting one model rewrites all others, blurs per-model timestamps/notes, and complicates flat Saved Models listing. | Rejected |

---

## 4. Data Model & Firestore Persistence

### 4.1 Types (`src/types.ts`)
```ts
export type ValuationModelType = 'dcf' | 'exit-multiple';
export type ExitMultipleType = 'ev-fcf' | 'pe' | 'ps' | 'pb';

export interface ExitMultiplesAssumptions {
  multipleType?: ExitMultipleType;       // defaults to 'ev-fcf' on legacy docs
  horizonYears: 5 | 10;
  revenueGrowthPct: number;              // used by ev-fcf, pe, ps
  targetFcfMarginPct: number;            // used by ev-fcf
  targetNetMarginPct: number;            // used by pe
  bookValueGrowthPct?: number;           // used by pb (seeded from historical BV CAGR)
  targetEvFcfMultiple: number;           // used by ev-fcf
  targetPeMultiple: number;              // used by pe
  targetPsMultiple?: number;             // used by ps
  targetPbMultiple?: number;             // used by pb
  discountRatePct?: number;              // Target Return / Discount Rate % (all 4 multiples)
  shareChangePct: number;                // annual share count change % (all 4 multiples)
}

export interface SavedValuation {
  id?: string;                           // Firestore doc ID: e.g. "AAPL" or "JPM__exit-pb"
  ticker: string;                        // uppercase ticker, e.g. "JPM", "BRK-B"
  modelType?: ValuationModelType;        // defaults to 'dcf' on legacy docs
  exitMultipleType?: ExitMultipleType;   // present when modelType === 'exit-multiple'
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  exitMultiples: ExitMultiplesAssumptions;
  baseFairValue: number | null;          // DCF base PV OR Exit Multiple discounted Present Fair Value
  bearFairValue?: number | null;         // DCF bear PV (null/omitted for exit-multiple)
  bullFairValue?: number | null;         // DCF bull PV (null/omitted for exit-multiple)
  exitFuturePrice?: number | null;       // cached projected FY+N share price (exit-multiple only)
  exitIrrPct?: number | null;            // cached annualized IRR % (exit-multiple only)
  exitHorizonYears?: 5 | 10;             // cached horizon (exit-multiple only)
  priceAtSave: number | null;
  notes?: string;
  updatedAt: string;
}
```

In `PortfolioManagementConfig` (`src/types.ts`):
```ts
export interface PortfolioManagementConfig {
  modes: Record<string, PositionMode>;
  candidates: string[];
  selectedModels?: Record<string, string>; // UPPER_TICKER -> SavedValuation.id
  maxPositionPct: number;
  targetCashPct: number;
  driftThresholdPct: number;
  useBetaDamping: boolean;
  valuationBasis: ValuationBasis;
  updatedAt: string;
}
```

### 4.2 Deterministic Slot Doc IDs & Labels (Pure Helper)
Add pure helpers in `src/lib/valuationMath.ts` (reused by `useValuations`, `DeepDiveTab`, `ResearchTab`, `portfolioSizing`):
- `toValuationDocId(ticker: string, modelType: ValuationModelType = 'dcf', exitMultipleType?: ExitMultipleType): string`:
  - `safeTicker = ticker.trim().toUpperCase().replace(/\//g, '-')`
  - If `modelType === 'exit-multiple'`, require a valid `exitMultipleType` (default `'ev-fcf'`) → `` `${safeTicker}__exit-${exitMultipleType}` ``.
  - Otherwise (`'dcf'`) → `safeTicker` (identical to existing legacy docs!).
- `normalizeSavedValuation(docId: string, raw: SavedValuation): SavedValuation`:
  - Infers `modelType` from `raw.modelType` or doc ID suffix (`__exit-(ev-fcf|pe|ps|pb)$`), defaulting to `'dcf'`.
  - Infers `exitMultipleType` from `raw.exitMultipleType`, `raw.exitMultiples?.multipleType`, or doc ID suffix when `modelType === 'exit-multiple'`.
  - Guarantees `id = docId` and uppercase `ticker`.
- `getValuationModelLabel(valuation: Pick<SavedValuation, 'modelType' | 'exitMultipleType'>): string`:
  - `'dcf'` → `'DCF'`
  - `'ev-fcf'` → `'Exit EV/FCF'`
  - `'pe'` → `'Exit P/E'`
  - `'ps'` → `'Exit P/S'`
  - `'pb'` → `'Exit P/B'`
- `getExitMultipleShortLabel(type: ExitMultipleType): string`: `'EV/FCF' | 'P/E' | 'P/S' | 'P/B'`.

### 4.3 `useValuations` Hook Contract (`src/hooks/useValuations.ts`)
- Reads `collection(db, 'users', user.uid, 'valuations')`, normalizes each doc with `normalizeSavedValuation(d.id, d.data())`.
- Returns:
  - `valuationsList: SavedValuation[]` — all saved models sorted by `updatedAt` descending (tie-break deterministically by `id`).
  - `valuationsById: Record<string, SavedValuation>` — keyed by `saved.id`.
  - `valuationsByTicker: Record<string, SavedValuation[]>` — grouped by uppercase `ticker`, each list sorted by `updatedAt` descending.
  - `valuations: Record<string, SavedValuation>` — primary (most recently updated) saved model per uppercase `ticker` (preserves backwards compatibility).
  - `saveValuation(valuation: Omit<SavedValuation, 'updatedAt'>): Promise<string>` — writes to `toValuationDocId(ticker, modelType, exitMultipleType)`. Always includes `scenarios` and `exitMultiples` maps so existing `firestore.rules` `isValidValuation` passes untouched. Shows toast like `Saved JPM Exit P/B model` or `Saved AAPL DCF model`.
  - `deleteValuation(docIdOrTicker: string): Promise<void>` — deletes exact `doc(db, 'users', user.uid, 'valuations', docId)` (sanitizing `/` to `-` if a ticker is passed).

---

## 5. Exit Multiples Math (`src/lib/valuationMath.ts`)

### 5.1 Book Value & Default Seeding (`buildDefaultValuation`)
- **Base Book Value:** Scan `fundamentals.annuals` sorted ascending by `fiscalYear` for the latest row where both `totalAssets` and `totalLiabilities` are finite numbers: `baseBookValue = totalAssets - totalLiabilities`.
- **Historical Book Value CAGR:** Among annual rows with finite positive `totalAssets - totalLiabilities`, compute 5Y CAGR (or longest available span up to 5Y if >= 2 positive rows exist).
- **`buildDefaultValuation(fundamentals)` seeds `exitMultiples`:**
  - `multipleType: 'ev-fcf'`
  - `horizonYears: 5`
  - `revenueGrowthPct: base.revenueGrowthPct`
  - `targetFcfMarginPct: base.targetFcfMarginPct`
  - `targetNetMarginPct: clamp(round1(rawNetMargin), 2, 55)`
  - `bookValueGrowthPct`: if historical BV CAGR is finite → `clamp(round1(bvCagr), -5, 30)`, else `clamp(round1(base.revenueGrowthPct * 0.8), 2, 15)`
  - `targetEvFcfMultiple: 20`
  - `targetPeMultiple: 22`
  - `targetPsMultiple`: if `marketCap > 0 && baseRevenue > 0`, `clamp(round1(marketCap / baseRevenue), 1, 25)`, else `5`
  - `targetPbMultiple`: if `marketCap > 0 && baseBookValue > 0`, `clamp(round1(marketCap / baseBookValue), 0.5, 15)`, else `2`
  - `discountRatePct: base.waccPct` (clamped `[7, 14]`, matching the stock's DCF discount rate)
  - `shareChangePct: base.shareChangePct`

### 5.2 Normalization & Single-Multiple Calculation (`computeExitMultiples`)
- Normalize optional fields on `assumptions` defensively (so legacy saved docs without `multipleType`, `bookValueGrowthPct`, `targetPsMultiple`, `targetPbMultiple`, or `discountRatePct` never produce `NaN`):
  - `multipleType = assumptions.multipleType ?? 'ev-fcf'`
  - `discountRatePct = isFiniteNumber(assumptions.discountRatePct) ? assumptions.discountRatePct : 10`
  - `bookValueGrowthPct = isFiniteNumber(assumptions.bookValueGrowthPct) ? assumptions.bookValueGrowthPct : 8`
  - `targetPsMultiple = isFiniteNumber(assumptions.targetPsMultiple) ? assumptions.targetPsMultiple : 5`
  - `targetPbMultiple = isFiniteNumber(assumptions.targetPbMultiple) ? assumptions.targetPbMultiple : 2`
- **Validation (scoped to the chosen multiple so e.g. a bank with missing revenue doesn't break `P/B`, and a negative-book-value company like SBUX/MCD doesn't break `P/E`, `P/S`, or `EV/FCF`):**
  - Always require: `dilutedShares > 0`, `horizonYears > 0`, `shareChangePct > -100`, `discountRatePct > -100`, finite chosen multiple `>= 0`.
  - For `ev-fcf`, `pe`, `ps`: require `baseRevenue > 0`, `revenueGrowthPct > -100`, and finite margin (for `ev-fcf` / `pe`).
  - For `pb`: require `baseBookValue > 0` (`totalAssets - totalLiabilities` from latest annual balance sheet) and `bookValueGrowthPct > -100`.
- **Projected Year-N Values (`N = horizonYears`):**
  - `projectedShares = dilutedShares * Math.pow(1 + shareChangePct / 100, N)` (must be `> 0`)
  - **`ev-fcf`:** `projectedRevenue = baseRevenue * (1 + g)^N`, `projectedFcf = projectedRevenue * (fcfMargin/100)`, `futureEV = projectedFcf * targetEvFcfMultiple`, `futureEquity = Math.max(0, futureEV + netCash)`, `futureSharePrice = futureEquity / projectedShares`, `futureMetricPerShare = projectedFcf / projectedShares`.
  - **`pe`:** `projectedRevenue = baseRevenue * (1 + g)^N`, `projectedNetIncome = projectedRevenue * (netMargin/100)`, `futureEquity = Math.max(0, projectedNetIncome * targetPeMultiple)`, `futureSharePrice = futureEquity / projectedShares`, `futureMetricPerShare = projectedNetIncome / projectedShares`.
  - **`ps`:** `projectedRevenue = baseRevenue * (1 + g)^N`, `futureEquity = Math.max(0, projectedRevenue * targetPsMultiple)`, `futureSharePrice = futureEquity / projectedShares`, `futureMetricPerShare = projectedRevenue / projectedShares`.
  - **`pb`:** `projectedBookValue = baseBookValue * (1 + bvG)^N`, `futureEquity = Math.max(0, projectedBookValue * targetPbMultiple)`, `futureSharePrice = futureEquity / projectedShares`, `futureMetricPerShare = projectedBookValue / projectedShares`.
- **Discounting Back to Present Fair Value (all 4 multiples):**
  - `presentFairValue = Math.max(0, futureSharePrice / Math.pow(1 + discountRatePct / 100, N))`
  - `presentUpsidePct = computeUpsidePct(presentFairValue, currentPrice)`
  - `marginOfSafetyPct = computeMarginOfSafetyPct(presentFairValue, currentPrice)`
  - `totalReturnPct = computeUpsidePct(futureSharePrice, currentPrice)`
  - `annualizedIrrPct`: if `currentPrice > 0`, `futureSharePrice <= 0 ? -100 : (Math.pow(futureSharePrice / currentPrice, 1 / N) - 1) * 100`, else `null`.
- **Return Shape (`ExitMultiplesResult`):**
  - Includes `valid`, `error?`, `multipleType`, `horizonYears`, `discountRatePct`, `currentPrice`, `baseRevenue`, `baseBookValue`, `projectedRevenue`, `projectedFcf`, `projectedNetIncome`, `projectedBookValue`, `projectedShares`, `netCash`, `selected: ExitMultipleProjection` (with `presentFairValue`, `presentUpsidePct`, `marginOfSafetyPct`, `futureSharePrice`, `totalReturnPct`, `annualizedIrrPct`, `futureMetricPerShare`, `futureEnterpriseValue`, `futureEquityValue`), plus `currentMultiple: number | null` (current trailing P/S, P/B, P/E, or EV/FCF for context hint).

---

## 6. UI / UX Design

### 6.1 `ExitMultiplesPanel.tsx`
- **Top Toolbar:**
  - Left: **Multiple Selector** 4-way segmented control: `EV / FCF` · `P / E` · `P / S` · `P / B`. Any multiple that already has a saved model for the current ticker displays a subtle emerald/violet dot indicator (`savedMultiples: Set<ExitMultipleType>`).
  - Right: `5Y Horizon | 10Y Horizon` toggle.
- **Single Focused Hero Valuation Card** (for the selected multiple):
  - Header: Multiple badge (`EV / FCF Exit`, `P / E Exit`, `P / S Exit`, `P / B Exit`) + formula summary (e.g. `At 2.0x FY2031E Book Value · Discounted at 10.0%/yr`) + `FY{targetYear}E` badge.
  - **Primary KPI Row (3 cols):**
    1. **Fair Value Today** (`presentFairValue`, large tabular-nums white) — hero number used by Saved Models & Portfolio Management.
    2. **Upside Today** (`presentUpsidePct`, emerald/rose/neutral at `±0.05` threshold).
    3. **Margin of Safety** (`marginOfSafetyPct`, tabular-nums).
  - **Future Target Row (3 cols, subtle divider):**
    1. **FY{targetYear}E Target Price** (`futureSharePrice`).
    2. **Total Return** (`totalReturnPct`, signed).
    3. **Annualized IRR** (`annualizedIrrPct`, signed).
  - **Footer Breakdown (3 cols):** tailored to the active multiple (e.g., `FY+N BVPS` / `Current P/B` / `Future Equity` for `P/B`; `FY+N Rev/Sh` / `Current P/S` / `Future Equity` for `P/S`; `FY+N EPS` / `Current Price` / `Future Equity` for `P/E`; `FY+N FCF/Sh` / `Future EV` / `Future Equity` for `EV/FCF`).
- **Assumptions Grid:** displays **only** the sliders relevant to `multipleType`:
  - `EV/FCF`: Revenue Growth %, Target FCF Margin %, Annual Share Change %, Target EV/FCF Multiple (x), Discount Rate / Target Return %.
  - `P/E`: Revenue Growth %, Target Net Margin %, Annual Share Change %, Target P/E Multiple (x), Discount Rate / Target Return %.
  - `P/S`: Revenue Growth %, Annual Share Change %, Target P/S Multiple (x), Discount Rate / Target Return %.
  - `P/B`: Book Value Growth % (with historical BV CAGR hint), Annual Share Change %, Target P/B Multiple (x), Discount Rate / Target Return %.
- **Projected FY{targetYear}E Fundamentals Strip:** shows the relevant base → projected figures for the active multiple (e.g., `Base → FY+N Book Value`, `Base → FY+N BVPS`, `Projected Shares`, `Discount Factor (1+r)^N` for `P/B`).

### 6.2 `DeepDiveTab.tsx` Multi-Model Save, Switch & Saved Models Cards
- **Per-Slot Draft State:**
  - DCF state: `scenarios` (Bear/Base/Bull) + `dcfNotes` + `dcfDirty`.
  - Exit Multiples state: `activeMultipleType: ExitMultipleType`, `exitDrafts: Record<ExitMultipleType, ExitMultiplesAssumptions>`, `exitNotes: Record<ExitMultipleType, string>`, `exitDirty: Record<ExitMultipleType, boolean>`.
  - When a ticker loads:
    - Hydrate `scenarios` from `valuationsById[toValuationDocId(ticker, 'dcf')]` if saved (else defaults).
    - Hydrate each `exitDrafts[m]` from `valuationsById[toValuationDocId(ticker, 'exit-multiple', m)]` if saved (else defaults with `multipleType: m`).
    - If opened via a specific `initialModelId` (e.g. clicking a `JPM — Exit P/B` Saved Model card or from Portfolio Management), automatically activate `exit-multiples` tab and `activeMultipleType = 'pb'` (or `dcf` tab for DCF models).
- **Save / Reset / Delete Controls:**
  - Active slot is `dcf` when `activeCalcTab === 'dcf' || activeCalcTab === 'reverse-dcf'`, and `exit-${activeMultipleType}` when `activeCalcTab === 'exit-multiples'`.
  - **Save button** saves ONLY the active slot:
    - On DCF / Reverse DCF: saves doc `{TICKER}` (`modelType: 'dcf'`, `baseFairValue`, `bearFairValue`, `bullFairValue`). Button label: `Save DCF Model` / `Saved DCF`.
    - On Exit Multiples: saves doc `{TICKER}__exit-${activeMultipleType}` (`modelType: 'exit-multiple'`, `exitMultipleType: activeMultipleType`, `exitMultiples: activeExitDraft`, `baseFairValue: exitResult.valid ? exitResult.selected.presentFairValue : null`, `exitFuturePrice`, `exitIrrPct`, `exitHorizonYears`, `scenarios` included to satisfy `firestore.rules`). Button label: `Save ${shortLabel} Model` / `Saved ${shortLabel}`.
  - **Delete Saved button** appears only if the *active slot* is saved and deletes only that slot (`Delete DCF` / `Delete P/B`, etc.).
  - **Reset Defaults** resets only the active model slot (DCF scenarios on DCF tab; active multiple's exit draft on Exit Multiples tab).
- **Saved Models Strip & Idle Grid:**
  - Iterates over `valuationsList` (one entry per saved model `saved.id`).
  - Displays a clear model-type pill (`DCF` in violet, `Exit EV/FCF` / `Exit P/E` / `Exit P/S` / `Exit P/B` in emerald/sky/amber) next to the ticker.
  - Displays **Fair Value Today** (`saved.baseFairValue`), Live Price / Upside %, and for Exit Multiple cards a compact footer detail (e.g. `5Y Target $310 · IRR +14.2%`).
  - Clicking any saved model card opens that ticker directly to its matching tab and multiple.

### 6.3 Portfolio Management Integration
- **`src/lib/portfolioSizing.ts`:**
  - `PortfolioSizingInput` adds optional `valuationsByTicker?: Record<string, SavedValuation[]>` (falling back cleanly to wrapping `input.valuations` entries when omitted so existing unit tests stay 100% green).
  - For each ticker, gather all saved models sorted newest first:
    - If `config.selectedModels?.[ticker]` matches a saved model `id` in the ticker's list, select it; otherwise default to the first (most recently updated) saved model.
  - `resolveFairValue(valuation, valuationBasis)`:
    - If `valuation.modelType === 'exit-multiple'`: return `{ fairValue: isPositiveFinite(valuation.baseFairValue) ? valuation.baseFairValue : null, usedBaseFallback: false }`.
    - Otherwise (`'dcf'`): unchanged Bear/Base/Bull resolution with `usedBaseFallback`.
  - `PositionSizingRow` adds:
    - `selectedModelId: string | null`
    - `selectedModelLabel: string | null`
    - `availableModels: Array<{ id: string; label: string; fairValue: number | null; modelType: ValuationModelType; exitMultipleType?: ExitMultipleType }>`
- **`src/hooks/usePortfolioManagement.ts`:**
  - Sanitizes `selectedModels?: Record<string, string>` (uppercase ticker keys → non-empty string doc IDs).
  - Exposes `setSelectedModel(ticker: string, modelId: string): Promise<void>` (race-safe optimistic update via `persistUpdate`).
- **`src/components/portfolio-management/RebalanceTable.tsx` & `PortfolioManagementTab.tsx`:**
  - Valuation cell:
    - When `row.availableModels.length > 1`, renders a compact dark-themed `<select>` pill (`DCF`, `Exit P/B`, `Exit P/S`, etc.) alongside the upside/FV link (`e.stopPropagation()` so it doesn't expand the row), calling `onSelectModel(row.ticker, nextModelId)`.
    - When `row.availableModels.length === 1`, displays the model badge (`DCF` / `Exit P/B` / etc.) next to the FV link.
    - Clicking the upside/FV button calls `onDeepDiveTicker(row.ticker, row.selectedModelId ?? undefined)` so Deep Dive opens directly to that exact model!
  - Score Breakdown drawer: shows the active valuation model label (e.g. `Model: Exit P/B · FV $210.00`).
  - `availableCandidates` picker in `PortfolioManagementTab.tsx`: considers all saved models in `valuationsByTicker` (a ticker has a valid valuation if *any* saved model has a positive fair value).

### 6.4 Research Tab & `App.tsx` Wiring
- `ResearchTab.tsx`: uses the ticker's primary saved model (`valuations[ticker]`) and shows its model badge on the Saved Fair Value pill (e.g. `Exit P/B FV $210.00` or `DCF FV $210.00`), calling `onDeepDiveTicker(ticker, savedValuation.id)`.
- `App.tsx`: holds optional `deepDiveModelId` state (cleared when navigating away or switching tickers manually), threads `valuationsList`, `valuationsById`, `valuationsByTicker`, `setSelectedModel`, and `(ticker, modelId?)` callbacks cleanly to `DeepDiveTab`, `ResearchTab`, and `PortfolioManagementTab`.

---

## 7. Constraints & Quality Standards
- **Zero `firestore.rules` changes** — verified against `isValidValuation`.
- **Dockerfile Stage 2 boundary** — all new helpers live in `src/lib/` and are imported only by frontend code & tests.
- **Dark theme only** (`bg-zinc-950`, `bg-zinc-900`, `border-zinc-800`, Tailwind v4).
- **Numeric formatting** — `tabular-nums` on every number/percentage/price/multiple; explicit `minimumFractionDigits` & `maximumFractionDigits` on every `toLocaleString`.
- **Privacy & Currency compliance** — Portfolio Management continues masking portfolio dollars/share counts under `usePrivacy()` while keeping per-share Fair Values, model labels, upsides, and multiples visible.

## 8. Left to the Builder
- Exact visual styling tokens and micro-copy for the 4-way multiple pill selector and inline Portfolio Management model dropdown.
- Exact slider min/max/step ranges for `targetPsMultiple` (e.g. `0.5–40x`, step `0.5`), `targetPbMultiple` (e.g. `0.25–20x`, step `0.25`), `bookValueGrowthPct` (`-10%` to `40%`, step `0.5`), and `discountRatePct` (`4%` to `25%`, step `0.5`).
- Comprehensive unit tests covering all 4 exit multiples, discounting math, missing/negative book value validation, slot doc ID normalization, legacy doc backwards compatibility, and Portfolio Management multi-model selection.
