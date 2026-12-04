# Earnings Prep Workbench (Calendar, Living Thesis, Stories & Post-Earnings Scorecard) — Design Spec

**Date:** 2026-12-04  
**Status:** Approved

---

## 1. Intent & Why

StockPulse's current `Earnings Prep` tab is a manual notebook of stories per held ticker with no upcoming earnings schedule, no overall company thesis, no live consensus expectations, and no structured post-earnings evaluation.

This upgrade turns `Earnings Prep` into a complete pre-earnings & post-earnings investor workflow:
1. **Upcoming Earnings Calendar** across your portfolio (live dates, countdowns, consensus EPS/Revenue, 4Q beat/miss history, Timeline + Month Calendar grid views).
2. **Living Company Thesis** (2–3 lines of why you own the stock) backed by **Stories & Confirm/Reject Metrics** (100% backwards-compatible with existing `earningsStories` documents).
3. **Post-Earnings Scorecard (per quarter)** featuring a tactile **`F` → `A+` letter-grade slider** for each story, an auto-averaged (and overrideable) **Overall Thesis Grade**, a clear **Buy More / Hold / Trim / Sell** verdict, and a **Quarter-by-Quarter History** to track whether your thesis is strengthening or eroding over time.

---

## 2. Approaches Considered

- **Approach 1 (Living Thesis + Quarter-by-Quarter Scorecards — Chosen):** Dedicated Firestore collections for `earningsTheses/{ticker}` and `earningsScorecards/{docId}` alongside existing `earningsStories/{id}`, preserving full quarterly scorecard history and clean separation of concerns. Requires a one-time `firestore.rules` publish.
- **Approach 2 (Single Rolling Scorecard in `settings`):** Avoids `firestore.rules` changes but overwrites prior quarters or packs growing nested arrays into a single settings doc.

---

## 3. Data Model & Firestore Rules

### 3.1 Letter Grade Scale (`src/lib/earningsGrade.ts`)
13-step discrete scale mapped to integer slider positions `0..12`:

```ts
export const LETTER_GRADES = [
  'F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+',
] as const;

export type LetterGrade = (typeof LETTER_GRADES)[number];
export type EarningsVerdict = 'buy-more' | 'hold' | 'trim' | 'sell';
```

- Helper functions (pure, unit-tested): `gradeToIndex(grade)`, `indexToGrade(index)`, `computeAverageGrade(grades: LetterGrade[]): LetterGrade | null`, `getGradeColorClass(grade)` (`A-..A+` emerald, `B-..B+` sky, `C-..C+` amber, `F..D+` rose), `getDefaultQuarterKey(date?: Date): string` (e.g. `"2026-Q1"`), `formatQuarterLabel("2026-Q1")` → `"Q1 2026"`, `compareQuarterKeys` (descending chronological sort).

### 3.2 Firestore Documents
1. **Existing `users/{uid}/earningsStories/{storyId}` (preserved untouched, backwards-compatible):**
   - `EarningsMetric` adds optional `rejectSignal?: string` ("What would reject it") alongside existing `id`, `metric`, `baseline`, `whatToWatch`, `why`.
2. **New `users/{uid}/earningsTheses/{docId}`** (`docId = ticker.toUpperCase().replace(/\//g, '-')`):
   ```ts
   export interface EarningsThesis {
     ticker: string;
     thesis: string;           // 2–3 line overall reason for owning the stock
     updatedAt: string;
   }
   ```
3. **New `users/{uid}/earningsScorecards/{docId}`** (`docId = ${tickerDocId}_${quarter}`, e.g. `META_2026-Q1`):
   ```ts
   export interface StoryScoreEntry {
     storyId: string;
     storyTitle: string;       // snapshot of story title for historical legibility if story is later edited/deleted
     grade: LetterGrade;
     notes: string;            // actuals / call takeaways for this story
   }

   export interface EarningsScorecard {
     id: string;               // "${tickerDocId}_${quarter}"
     ticker: string;
     quarter: string;          // "YYYY-Q1" .. "YYYY-Q4"
     earningsDate?: string | null;
     storyScores: StoryScoreEntry[];
     overallGrade: LetterGrade;
     overallGradeManual: boolean; // false = auto-average of storyScores; true = manual override
     verdict: EarningsVerdict; // 'buy-more' | 'hold' | 'trim' | 'sell'
     summary: string;          // post-earnings rationale / decision notes
     createdAt: string;
     updatedAt: string;
   }
   ```
4. **`firestore.rules`:** Add `isValidEarningsThesis(data)` and `isValidEarningsScorecard(data)` + owner-only `match /earningsTheses/{ticker}` and `match /earningsScorecards/{scorecardId}` under `match /users/{uid}`.

---

## 4. Backend Earnings Calendar API (`server/earningsCalendar.ts`, `server.ts`)

- **New endpoint:** `POST /api/earnings/calendar` accepting `{ tickers: string[] }` (capped at 50 unique normalized tickers).
- **Data per ticker (`EarningsCalendarEntry`):**
  ```ts
  export interface QuarterlySurprise {
    period: string;           // e.g. "Q4 2025" or Yahoo period
    quarterDate: string | null; // "YYYY-MM-DD"
    epsActual: number | null;
    epsEstimate: number | null;
    surprisePercent: number | null; // decimal or percentage — normalized to percentage (e.g. +8.4)
  }

  export interface EarningsCalendarEntry {
    ticker: string;
    companyName: string;
    earningsDate: string | null;       // "YYYY-MM-DD" (primary upcoming/recent date)
    earningsDateEnd: string | null;    // optional window end date
    isEstimate: boolean;
    epsEstimate: number | null;
    revenueEstimate: number | null;
    currency: string;
    recentSurprises: QuarterlySurprise[]; // up to 4 most recent quarters, ascending
  }
  ```
- **Fetching & caching (`server/earningsCalendar.ts`):**
  - Calls `yahooFinance.quoteSummary(ticker, { modules: ['calendarEvents', 'earningsHistory', 'price'] }, { validateResult: false })` with concurrency cap `5`, 6-hour per-ticker in-memory TTL cache, and in-flight deduplication.
  - Pure normalizer `parseYahooEarningsSummary(ticker, raw)` handles missing `calendarEvents` (ETFs, foreign tickers), converts `surprisePercent` decimal (`0.084` → `8.4`), extracts ISO `YYYY-MM-DD` dates safely, and isolates per-ticker failures so one bad ticker never fails the calendar batch.

---

## 5. Frontend UX & Components

### 5.1 Landing Screen (`EarningsPrepTab.tsx` + `EarningsCalendarView.tsx`)
- **Top bar:** Ticker search/jump input (allows prepping both portfolio holdings and watchlist stocks) + segmented view switcher: **`Timeline`** (default) · **`Calendar`** · **`All Holdings`**.
- **`Timeline` view:**
  - Splits into **Upcoming** (sorted soonest-first, with countdown pill: `Today`, `Tomorrow`, `In 5d`, `In 22d`) and **Date TBD / Recently Reported**.
  - Each row/card displays: `TickerLogo`, ticker & company name, next earnings date (`Confirmed` vs `Est.`), consensus EPS & Revenue, 4Q beat/miss streak dots (emerald beat / rose miss), prep status badge (`Thesis ✓ · 3 stories` or `Needs prep`), and latest scorecard badge (e.g., `Q4 2025 · A- · Hold`).
- **`Calendar` view:**
  - Clean dark-theme monthly calendar grid (`< April 2026 >`) with earnings ticker pills placed directly on their scheduled day cells; clicking any pill opens that company's Earnings Prep workspace.
- **`All Holdings` view:**
  - Preserves the clean portfolio + Archived ticker grid, upgraded with next earnings date pill, prep count, and latest grade/verdict badge.

### 5.2 Per-Company Earnings Workspace (`TickerStoriesView.tsx` + `GradeSlider.tsx` + `ScorecardPanel.tsx`)
- **Header:** `"← Back to Earnings Calendar"`, `TickerLogo` + ticker + company name, quick links (**Open in Research** · **Value in Deep Dive**), and a live **Next Earnings Strip** (next report date, consensus EPS & Revenue, and last 4Q beat/miss pills).
- **Pinned Overall Thesis Card:** Always visible above the sub-tabs — 2–3 line overall thesis ("Why I own this stock") with clean inline edit + Save (`users/{uid}/earningsTheses/{ticker}`).
- **4 Sub-Tabs:**
  1. **`Prep (Stories & Metrics)`:** Add/edit/delete stories supporting the thesis; each story expands to show its supporting/rejecting metrics (`Baseline`, `What confirms / to watch`, `What rejects`, `Why it matters`). Existing stories render cleanly even when `rejectSignal` is empty.
  2. **`Post-Earnings Scorecard`:**
     - Quarter selector (`Q1 2026`, `Q4 2025`, `+ New Quarter`).
     - Per-story grading cards: story title + question + collapsible metric checklist + **13-step `F` → `A+` `GradeSlider`** + post-call actuals/notes textarea.
     - **Overall Thesis Grade** card: auto-computes the average grade from all graded stories (with an optional override slider toggle), paired with the **Post-Earnings Decision** buttons (**`Buy More`** · **`Hold`** · **`Trim`** · **`Sell`**) + decision summary box + **Save Scorecard** button.
  3. **`History`:** Chronological list of past quarterly scorecards showing each quarter's Overall Grade, Verdict pill, per-story grade chips, and takeaway — clicking any quarter opens it directly in the Scorecard tab.
  4. **`Markdown`:** Compiles Thesis + Stories/Metrics + Latest Scorecard into clean Markdown with a 1-click **Copy Markdown** button.

---

## 6. Guardrails & Non-Goals
- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file), `tabular-nums` on every numeric figure/countdown/date, and `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls.
- Keep all EPS/Revenue consensus figures in the stock's quote currency (no header `CurrencyContext` conversion).
- Zero new npm dependencies.
- 100% backwards-compatible with existing `users/{uid}/earningsStories` documents.
