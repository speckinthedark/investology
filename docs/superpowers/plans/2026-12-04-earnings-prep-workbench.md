# Earnings Prep Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `Earnings Prep` with a live portfolio Upcoming Earnings Calendar (`Timeline | Calendar | All Holdings`), a pinned 2–3 line Living Company Thesis per ticker, thesis-supporting Stories & confirm/reject Metrics (backwards-compatible with existing `earningsStories`), and a per-quarter Post-Earnings Scorecard featuring 13-step `F` → `A+` story grade sliders, auto-averaged/overrideable Overall Thesis Grade, `Buy More | Hold | Trim | Sell` verdict, and Quarter-by-Quarter History.

**Architecture:** `server/earningsCalendar.ts` fetches upcoming earnings dates, consensus EPS/Revenue, and 4Q surprise history via `yahoo-finance2` (`calendarEvents`, `earningsHistory`, `price` with `{ validateResult: false }`, concurrency cap 5, 6h cache, and in-flight deduplication) exposed at `POST /api/earnings/calendar`. Pure grading, quarter-key, countdown, and calendar-grid utilities live in `src/lib/earningsGrade.ts`. Firestore persists living theses (`users/{uid}/earningsTheses/{docId}`) and quarterly scorecards (`users/{uid}/earningsScorecards/{docId}`) via `src/hooks/useEarningsPrep.ts` alongside existing `users/{uid}/earningsStories`. The UI splits cleanly into `GradeSlider`, `EarningsCalendarView`, `ScorecardPanel`, upgraded `StoryEditor` & `TickerStoriesView`, and `EarningsPrepTab`, wired in `src/App.tsx`.

**Tech Stack:** TypeScript 5.8, React 19, Express 4, Firebase Firestore, `yahoo-finance2` v3, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-04-earnings-prep-workbench-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-04-earnings-prep-workbench-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file), `tabular-nums` on all numeric figures/countdowns/dates, and `minimumFractionDigits` + `maximumFractionDigits` on all `toLocaleString` calls.
- Keep EPS and Revenue consensus estimates in the stock's quote currency (do NOT convert via header `CurrencyContext`).
- Zero new npm dependencies.
- 100% backwards-compatible with existing `users/{uid}/earningsStories` Firestore documents (never fail if `rejectSignal` is undefined).
- Never pass `undefined` fields to Firestore `setDoc` (strip `undefined` cleanly).
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **Yahoo Finance schema drift / ETFs / partial batch failures on `POST /api/earnings/calendar`:** Must use `{ validateResult: false }` on `quoteSummary`, isolate per-ticker failures so one bad ticker or ETF never fails the batch, normalize `surprisePercent` decimals (`0.084` → `8.4%`), and cap batch size at 50 tickers (pinned in Task 2).
2. **Letter-grade averaging & slider bounds (`F` = 0 .. `A+` = 12):** `computeAverageGrade` must clamp and round cleanly across empty, single, and mixed grade arrays without out-of-bounds indexing (pinned in Task 1).
3. **Slash-containing tickers (`BRK/B`) in Firestore doc IDs:** `earningsTheses/{docId}` and `earningsScorecards/{docId}` must sanitize `/` → `-` for Firestore doc IDs while keying maps by normalized uppercase ticker (pinned in Task 3).
4. **Switching tickers or quarters mid-edit on `ScorecardPanel`:** Changing quarter or ticker must cleanly hydrate that quarter's saved scorecard (or seed fresh story rows from current stories) without leaking previous quarter's notes/grades or overwriting newly added stories (pinned in Task 5).
5. **Countdown & Month Calendar UTC/local date drift:** `"YYYY-MM-DD"` earnings dates must be parsed as calendar dates (not UTC midnight shifted backward into the previous day in US timezones!) when placing pills on the Month Calendar grid and computing `Today` / `Tomorrow` / `In Nd` countdowns (pinned in Task 1).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` | Add `LetterGrade`, `EarningsVerdict`, `EarningsThesis`, `StoryScoreEntry`, `EarningsScorecard`, `QuarterlySurprise`, `EarningsCalendarEntry`, optional `rejectSignal?: string` on `EarningsMetric` |
| `src/lib/earningsGrade.ts` | Pure 13-step grade scale, averaging, color classes, verdict metadata, quarter key helpers, timezone-safe countdown & monthly calendar grid builder |
| `src/lib/earningsMarkdown.ts` | Extend `compileTickerMarkdown` to include optional Thesis, `rejectSignal`, and Latest Scorecard |
| `firestore.rules` | Add `isValidEarningsThesis`, `isValidEarningsScorecard`, `match /earningsTheses/{ticker}`, `match /earningsScorecards/{scorecardId}` under `users/{uid}` |
| `server/earningsCalendar.ts` | Pure `parseYahooEarningsSummary` + batched, cached, concurrency-capped `fetchEarningsCalendar` |
| `server.ts` | Register `POST /api/earnings/calendar` |
| `src/services/stockService.ts` | Add `fetchEarningsCalendar(tickers: string[]): Promise<Record<string, EarningsCalendarEntry>>` |
| `src/hooks/useEarningsPrep.ts` | Real-time Firestore listeners & writers for `earningsTheses` and `earningsScorecards` (`saveThesis`, `saveScorecard`, `deleteScorecard`) |
| `src/hooks/useEarningsStories.ts` | Strip `undefined` before `setDoc` (so optional `rejectSignal` is Firestore-safe) and add success toast on save |
| `src/components/earnings-prep/GradeSlider.tsx` | Reusable 13-step `F` → `A+` letter-grade slider with tick markers and color-coded badge |
| `src/components/earnings-prep/EarningsCalendarView.tsx` | Landing screen: ticker search/jump + `Timeline | Calendar | All Holdings` views with countdowns, consensus, 4Q streak dots, prep status, and latest grade/verdict |
| `src/components/earnings-prep/ScorecardPanel.tsx` | Quarter selector, per-story `GradeSlider` + collapsible metrics + notes, auto-averaged/overrideable Overall Thesis Grade, `Buy More | Hold | Trim | Sell` verdict, Save/Delete |
| `src/components/earnings-prep/StoryEditor.tsx` | Add optional `rejectSignal` ("What would reject it") field and clearer thesis-support copy |
| `src/components/earnings-prep/TickerStoriesView.tsx` | Pinned Living Thesis card, live Next Earnings & 4Q Surprise strip, Research/Deep Dive links, 4 sub-tabs (`Prep`, `Scorecard`, `History`, `Markdown` + Copy button) |
| `src/components/tabs/EarningsPrepTab.tsx` | Orchestrate calendar fetch, theses, stories, scorecards, and per-ticker workspace |
| `src/App.tsx` | Wire `useEarningsPrep(user)` and `onResearchTicker` / `onDeepDiveTicker` into `<EarningsPrepTab />` |

---

### Task 1: Shared Earnings Prep Types, Pure Grade/Calendar Helpers, Markdown & Firestore Rules

**Files:**
- Modify: `src/types.ts`
- Create: `src/lib/earningsGrade.ts`
- Modify: `src/lib/earningsMarkdown.ts`
- Modify: `firestore.rules`
- Test: `tests/earningsGrade.test.ts`

**Interfaces:**
- Produces (`src/types.ts`):
  - `LetterGrade`, `EarningsVerdict`, `EarningsThesis`, `StoryScoreEntry`, `EarningsScorecard`, `QuarterlySurprise`, `EarningsCalendarEntry`, `SaveScorecardInput`
  - `EarningsMetric.rejectSignal?: string`
- Produces (`src/lib/earningsGrade.ts`):
  - `LETTER_GRADES` (`['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+']`)
  - `gradeToIndex(grade: LetterGrade): number`
  - `indexToGrade(index: number): LetterGrade`
  - `computeAverageGrade(grades: LetterGrade[]): LetterGrade | null`
  - `getGradeTone(grade: LetterGrade): 'emerald' | 'sky' | 'amber' | 'rose'`
  - `getDefaultQuarterKey(date?: Date): string`
  - `formatQuarterLabel(quarterKey: string): string`
  - `compareQuarterKeys(a: string, b: string): number` (descending: newer quarter first)
  - `getDaysUntilIsoDate(isoDate: string, todayIso?: string): number | null`
  - `formatCountdownLabel(daysUntil: number | null): { label: string; tone: 'urgent' | 'soon' | 'upcoming' | 'past' | 'tbd' }`
  - `buildMonthCalendarCells(year: number, monthIndex: number): Array<{ isoDate: string; day: number; inMonth: boolean }>` (42-cell 6×7 Sun–Sat grid, pure calendar math with zero timezone shift!)
- Produces (`src/lib/earningsMarkdown.ts`):
  - `compileTickerMarkdown(ticker: string, stories: EarningsStory[], opts?: { thesis?: string; latestScorecard?: EarningsScorecard | null }): string`

- [ ] **Step 1: Write failing tests in `tests/earningsGrade.test.ts`**

Test cases:
1. `gradeToIndex` / `indexToGrade` round-trip all 13 grades (`F` = 0 .. `A+` = 12) and clamp out-of-bounds indices (`-5` → `'F'`, `99` → `'A+'`).
2. `computeAverageGrade` returns `null` for `[]`, exact grade for 1 item, rounded average for mixed grades (`['A+', 'B+']` → `'A'`, `['A', 'F']` → `'C'`).
3. `getDefaultQuarterKey`, `formatQuarterLabel`, and `compareQuarterKeys` format `"2026-Q1"` → `"Q1 2026"` and sort `"2026-Q2"` before `"2026-Q1"` before `"2025-Q4"`.
4. `getDaysUntilIsoDate` & `formatCountdownLabel` handle exact ISO calendar dates without timezone shift (`0` → `Today`, `1` → `Tomorrow`, `5` → `In 5d`, `-2` → `2d ago`, `null` → `Date TBD`).
5. `buildMonthCalendarCells(2026, 3)` (April 2026) returns 42 cells starting Sunday `2026-03-29`, marking `2026-04-01`..`2026-04-30` as `inMonth: true`, with zero duplicate or shifted ISO dates.
6. `compileTickerMarkdown` remains backwards-compatible with 2 args and renders Thesis, `rejectSignal`, and Latest Scorecard when `opts` are supplied.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/earningsGrade.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement types (`src/types.ts`), `src/lib/earningsGrade.ts`, `src/lib/earningsMarkdown.ts`, and `firestore.rules`**

- `src/types.ts`: define `SaveScorecardInput = Omit<EarningsScorecard, 'id' | 'createdAt' | 'updatedAt'>` alongside the exact types from Sections 3 & 4 of the spec.
- `firestore.rules`: add `isValidEarningsThesis(data)` (`ticker is string && thesis is string && updatedAt is string`), `isValidEarningsScorecard(data)` (`ticker is string && quarter is string && storyScores is list && overallGrade is string && verdict is string && updatedAt is string`), and owner-only `match /earningsTheses/{ticker}` + `match /earningsScorecards/{scorecardId}` inside `match /users/{uid}`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/lib/earningsGrade.ts src/lib/earningsMarkdown.ts firestore.rules tests/earningsGrade.test.ts
git commit -m "feat(earnings): add earnings prep types, grade/calendar helpers, markdown export, and Firestore rules"
```

---

### Task 2: Backend Earnings Calendar Service, Express Route & Client Fetcher

**Files:**
- Create: `server/earningsCalendar.ts`
- Modify: `server.ts`
- Modify: `src/services/stockService.ts`
- Test: `tests/earningsCalendar.test.ts`

**Interfaces:**
- Consumes: `EarningsCalendarEntry`, `QuarterlySurprise` from `src/types.ts`
- Produces (`server/earningsCalendar.ts`):
  - `parseYahooEarningsSummary(ticker: string, raw: unknown): EarningsCalendarEntry`
  - `fetchEarningsCalendar(tickers: string[], opts?: { fetchSummary?: (ticker: string) => Promise<unknown>; nowMs?: number; ttlMs?: number; concurrency?: number }): Promise<Record<string, EarningsCalendarEntry>>`
- Produces (`server.ts`): `POST /api/earnings/calendar`
- Produces (`src/services/stockService.ts`): `fetchEarningsCalendar(tickers: string[]): Promise<Record<string, EarningsCalendarEntry>>`

- [ ] **Step 1: Write failing tests in `tests/earningsCalendar.test.ts`**

Test cases:
1. `parseYahooEarningsSummary` parses `calendarEvents.earnings` (`earningsDate` Date objects / epoch timestamps, `isEarningsDateEstimate`, `earningsAverage`, `revenueAverage`), extracts up to 4 `earningsHistory.history` quarters sorted ascending, and converts `surprisePercent` decimals (`0.084` → `8.4`).
2. `parseYahooEarningsSummary` gracefully handles ETFs / missing `calendarEvents` (returns `earningsDate: null`, `recentSurprises: []`).
3. `fetchEarningsCalendar` deduplicates tickers, caps concurrency, caches hits for TTL (second call makes 0 upstream calls), and isolates per-ticker errors (failed ticker gets a graceful empty entry without rejecting the batch).

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/earningsCalendar.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `server/earningsCalendar.ts`, wire `POST /api/earnings/calendar` in `server.ts`, and add `fetchEarningsCalendar` in `src/services/stockService.ts`**

- In `server/earningsCalendar.ts`: default fetcher calls `(yahooFinance as any).quoteSummary(ticker, { modules: ['calendarEvents', 'earningsHistory', 'price'] }, { validateResult: false })`; key cache per `fetchSummary` function in a `WeakMap` (same clean test-isolation pattern as `server/edgar.ts`!).
- In `server.ts`: register `POST /api/earnings/calendar` accepting `{ tickers: string[] }`, normalizing, deduplicating, capping at 50 tickers, returning `{ entries }`.
- In `src/services/stockService.ts`: add `fetchEarningsCalendar(tickers: string[])` posting to `/api/earnings/calendar`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add server/earningsCalendar.ts server.ts src/services/stockService.ts tests/earningsCalendar.test.ts
git commit -m "feat(earnings): add Yahoo earnings calendar service, API route, and client fetcher"
```

---

### Task 3: Firestore Hooks for Living Theses & Quarterly Scorecards

**Files:**
- Create: `src/hooks/useEarningsPrep.ts`
- Modify: `src/hooks/useEarningsStories.ts`

**Interfaces:**
- Consumes: `EarningsThesis`, `EarningsScorecard`, `SaveScorecardInput` from `src/types.ts`
- Produces (`src/hooks/useEarningsPrep.ts`):
  - `useEarningsPrep(user: User | null): { theses: Record<string, EarningsThesis>; scorecards: EarningsScorecard[]; isLoading: boolean; saveThesis: (ticker: string, thesis: string) => Promise<void>; saveScorecard: (input: SaveScorecardInput) => Promise<void>; deleteScorecard: (id: string) => Promise<void> }`

- [ ] **Step 1: Implement `src/hooks/useEarningsPrep.ts` and harden `src/hooks/useEarningsStories.ts`**

- `useEarningsPrep.ts`:
  - Subscribes to `users/${uid}/earningsTheses` and `users/${uid}/earningsScorecards` via `onSnapshot` (handling `user === null` and snapshot errors cleanly).
  - Sanitizes slash tickers via `ticker.trim().toUpperCase().replace(/\//g, '-')` for Firestore doc IDs (`earningsTheses/{docId}` and `earningsScorecards/${docId}_${quarter}`) while keying `theses` by normalized uppercase ticker.
  - Deeply strips `undefined` before `setDoc`, preserving `createdAt` on scorecard updates, and shows clear Sonner success/error toasts.
- `useEarningsStories.ts`:
  - Strip `undefined` from `metrics` entries (so optional `rejectSignal: undefined` never rejects Firestore `setDoc`) and toast on save success.

- [ ] **Step 2: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useEarningsPrep.ts src/hooks/useEarningsStories.ts
git commit -m "feat(earnings): add useEarningsPrep Firestore hook for theses and quarterly scorecards"
```

---

### Task 4: Reusable `F` → `A+` `GradeSlider` & `EarningsCalendarView` Landing UI

**Files:**
- Create: `src/components/earnings-prep/GradeSlider.tsx`
- Create: `src/components/earnings-prep/EarningsCalendarView.tsx`

**Interfaces:**
- Consumes: `Holding`, `EarningsStory`, `EarningsThesis`, `EarningsScorecard`, `EarningsCalendarEntry`, `LetterGrade` from `src/types.ts`; helpers from `src/lib/earningsGrade.ts`; `TickerLogo`
- Produces:
  - `GradeSlider`: `{ value: LetterGrade; onChange: (grade: LetterGrade) => void; disabled?: boolean; label?: string; compact?: boolean }`
  - `EarningsCalendarView`: `{ holdings: Holding[]; stories: EarningsStory[]; theses: Record<string, EarningsThesis>; scorecards: EarningsScorecard[]; calendarEntries: Record<string, EarningsCalendarEntry>; isLoadingCalendar: boolean; onSelectTicker: (ticker: string) => void; onRefreshCalendar: () => void }`

- [ ] **Step 1: Build `src/components/earnings-prep/GradeSlider.tsx`**

- Tactile 13-step range input (`min={0} max={12} step={1}`) mapped via `gradeToIndex` / `indexToGrade`.
- Bold color-coded letter-grade pill (`A+` emerald → `B` sky → `C` amber → `F` rose), gradient-styled slider track or accent color matching the active grade tier, and aligned tick labels (`F`, `D`, `C`, `B`, `A+`) underneath so users can click or drag smoothly across all 13 grades.

- [ ] **Step 2: Build `src/components/earnings-prep/EarningsCalendarView.tsx`**

- Top bar: Ticker search/jump form (lets user open any ticker, held or watchlist) + refresh calendar button + `Timeline | Calendar | All Holdings` segmented switcher.
- `Timeline` view:
  - **Upcoming Earnings** section sorted chronologically soonest-first, showing `TickerLogo`, ticker & company name, formatted earnings date (`Confirmed` vs `Est.`), countdown pill (`Today`, `Tomorrow`, `In 6d`), consensus EPS & Revenue (in quote currency, `tabular-nums`), 4Q beat/miss streak dots (hover tooltip showing Qtr + beat/miss %), prep readiness pill (`Thesis ✓ · 3 stories` or `Needs prep`), and latest scorecard badge (`Q4 25 · A- · Hold`).
  - **Date TBD / Recently Reported** section below for holdings without an upcoming date (e.g., ETFs or recently reported stocks).
- `Calendar` view:
  - Dark-theme interactive monthly calendar (`< Month YYYY >` + `Today` jump button) built via `buildMonthCalendarCells(year, month)` showing clickable ticker pills on their earnings dates (with grade/prep indicator dots and subtle highlight on today).
- `All Holdings` view:
  - Portfolio holdings grid + Archived tickers (any non-held ticker with saved stories, thesis, or scorecards), each card showing logo, ticker, next earnings date pill, story/thesis status, and latest scorecard grade/verdict badge.

- [ ] **Step 3: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/components/earnings-prep/GradeSlider.tsx src/components/earnings-prep/EarningsCalendarView.tsx
git commit -m "feat(earnings): add F-to-A+ GradeSlider and EarningsCalendarView landing UI"
```

---

### Task 5: `ScorecardPanel`, Upgraded `StoryEditor` & `TickerStoriesView`, `EarningsPrepTab` & `App.tsx` Wiring

**Files:**
- Create: `src/components/earnings-prep/ScorecardPanel.tsx`
- Modify: `src/components/earnings-prep/StoryEditor.tsx`
- Modify: `src/components/earnings-prep/TickerStoriesView.tsx`
- Modify: `src/components/tabs/EarningsPrepTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `useEarningsPrep`, `fetchEarningsCalendar`, `GradeSlider`, `EarningsCalendarView`, `compileTickerMarkdown`, `earningsGrade` helpers
- Produces: Complete upgraded `EarningsPrepTab` wired in `App.tsx` with `theses`, `scorecards`, `onSaveThesis`, `onSaveScorecard`, `onDeleteScorecard`, `onResearchTicker`, and `onDeepDiveTicker`.

- [ ] **Step 1: Upgrade `StoryEditor.tsx` and create `ScorecardPanel.tsx`**

- `StoryEditor.tsx`: keep full compatibility with existing stories; update metric labels to clarify **"What confirms / supports"** (`whatToWatch`), add optional **"What rejects / breaks the story"** (`rejectSignal`) input alongside `baseline` and `why`, and update story copy ("Story Narrative / Question") to match the user's thesis→story→metrics mental model.
- `ScorecardPanel.tsx`:
  - Quarter selector pills (existing saved quarters for this ticker + current default quarter + quick previous-quarter selector like `2026-Q1`, `2025-Q4`, `2025-Q3`).
  - For each story of this ticker (plus any previously graded historical story snapshots in the selected saved scorecard): renders story title, question, collapsible supporting/rejecting metrics checklist, **`GradeSlider` (`F` → `A+`)**, and a post-call actuals/notes textarea. (If the ticker has no stories yet, shows a helpful prompt + 1-click button to switch to `Prep` and add stories, while still allowing an overall thesis grade + verdict!)
  - **Overall Thesis Grade** box: shows auto-averaged grade from graded stories with a clean **"Manual override"** toggle exposing an Overall `GradeSlider`.
  - **Post-Earnings Decision** buttons: **`Buy More`** (emerald) · **`Hold`** (sky) · **`Trim`** (amber) · **`Sell`** (rose) + **Post-Earnings Summary / Decision Rationale** textarea + **Save Scorecard** / **Delete Scorecard** buttons.

- [ ] **Step 2: Upgrade `TickerStoriesView.tsx`, `EarningsPrepTab.tsx`, and wire `App.tsx`**

- `TickerStoriesView.tsx`:
  - Top bar: `"← Earnings Calendar"` back button + `"Open in Research"` & `"Value in Deep Dive"` links.
  - Company Header + **Live Next Earnings & 4Q Surprise Strip** (next earnings date, Est. EPS & Revenue, 4Q EPS actual vs. estimate beat/miss badges).
  - **Pinned Overall Thesis Card**: displays the 2–3 line thesis with clean inline edit / Save (`onSaveThesis`).
  - **4 Sub-tabs**: `Prep (Stories & Metrics)` · `Post-Earnings Scorecard` · `History` (chronological quarterly scorecard cards clicking directly into `Scorecard` for that quarter) · `Markdown` (compiles Thesis + Stories/Metrics + Latest Scorecard with 1-click **Copy Markdown** button).
  - Allow adding stories for ANY opened ticker (held or watchlist) so watchlist prep works seamlessly.
- `EarningsPrepTab.tsx`:
  - Accepts `theses`, `scorecards`, `onSaveThesis`, `onSaveScorecard`, `onDeleteScorecard`, `onResearchTicker`, `onDeepDiveTicker`.
  - Fetches `fetchEarningsCalendar` on mount / when portfolio tickers change, and fetches `fetchEarningsCalendar([selectedTicker])` on demand whenever a user opens an unheld watchlist ticker that isn't already in `calendarEntries`, with a manual refresh trigger.
- `App.tsx`:
  - Invoke `useEarningsPrep(user)` in `AppShell` and pass its state & handlers + `onResearchTicker` + `onDeepDiveTicker` into `<EarningsPrepTab />`.

- [ ] **Step 3: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 4: Commit**

```bash
git add src/components/earnings-prep/ src/components/tabs/EarningsPrepTab.tsx src/App.tsx
git commit -m "feat(earnings): add post-earnings scorecard, living thesis, history, and App integration"
```
