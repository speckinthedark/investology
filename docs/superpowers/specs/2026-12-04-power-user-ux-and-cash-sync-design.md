# Power-User UX & SnapTrade Cash Sync — Design Spec

**Date:** 2026-12-04  
**Phase:** Phase 3 of 3 (Power-User UX & SnapTrade Cash Balance Sync)  
**Status:** Draft (pending approval)

---

## 1. Intent & Why

Two gaps remain after Phases 1 and 2:
1. **Cash balance drifts out of sync:** SnapTrade currently syncs equity positions (`getUserAccountPositions`), while `cashBalance` is strictly manual (`CashBalanceModal`). For brokerage-synced users, buying or selling shares changes real brokerage cash without updating the `Cash` KPI or daily snapshot `cashBalance`. At the same time, brokerage balance endpoints via SnapTrade can occasionally return `null` or fail, so cash syncing must never wipe a user's cash to `$0` on a flaky response.
2. **Multi-click navigation across 6 tabs & holdings:** Jumping from `Performance` to a ticker's `Earnings Prep` notes, opening `Research` for an arbitrary ticker, or toggling privacy/currency currently requires multiple clicks across the sidebar and header.

Phase 3 adds **resilient SnapTrade cash balance syncing** (shared between manual sync and the daily EOD cron) and a global **`⌘K` / `Ctrl+K` Command Palette**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Share one SnapTrade sync module (`server/snaptrade.ts`) between `POST /api/snaptrade/sync` and the daily EOD snapshot cron (`server/snapshots.ts`) so positions and cash sync identically in both paths.
- Sync brokerage cash balances via `getUserAccountBalance`, converting any non-USD cash balances (`AUD`, `EUR`, `CAD`, etc.) to USD via Yahoo Finance FX before summing.
- Treat SnapTrade as the sole source of truth for `cashBalance` **whenever** all connected accounts return valid numeric cash entries (`cashSource: 'snaptrade'`), while preserving the existing `cashBalance` and keeping `CashBalanceModal` available as a safe manual fallback whenever a broker fails or omits cash.
- Add a global **`⌘K` / `Ctrl+K` Command Palette** (plus a subtle trigger button in `Sidebar.tsx`) with full keyboard navigation (`↑` / `↓` / `Enter` / `Esc`) across held tickers (`Research` and `Earnings Prep`), arbitrary ticker search, tab navigation, and quick actions.
- Support direct ticker deep-linking into `EarningsPrepTab` (including `?tab=earnings-prep&ticker=NVDA` URL state + browser Back button).

### Non-Goals
- No Firestore security rule changes (existing `match /settings/{settingId} { allow read, write: if isOwner(uid); }` already permits `cashSource` and `cashSyncedAt`).
- No margin/negative-cash debt modeling — StockPulse models long-only cash balance `>= 0` (net negative margin cash clamps to `0` *(our call)*).
- No changes to `MobileBottomNav` or `Deep Dive / AI Insights` in Phase 3.

### Anti-Goals
- Never abort or fail position syncing because `getUserAccountBalance` threw an error or returned empty/null balances.
- Never silently overwrite `cashBalance` to `$0` when a brokerage returns `[]`, all `cash: null`, or an unconvertible non-USD currency FX failure.
- Never silently mix raw non-USD cash (e.g., AUD) into USD totals without FX conversion.
- Never show the `⌘K` palette when signed out (`!user`).

---

## 3. Approaches Considered

### Approach A: Resilient SnapTrade Cash Sync (with Safe Manual Fallback) + Full `⌘K` Palette — **Chosen**
Shares `server/snaptrade.ts` across `/api/snaptrade/sync` and `server/snapshots.ts`, fetches `getUserAccountBalance` per account in an isolated `try/catch` with multi-currency Yahoo FX conversion, overwrites `cashBalance` only when every connected account returns valid numeric cash data (preserving existing manual cash otherwise), and adds a full `⌘K` Command Palette covering holdings (`Research` & `Earnings Prep`), arbitrary ticker lookup, navigation, and quick actions.
- **Tradeoff:** Slightly more defensive logic than naive overwrite, chosen because brokerage balance APIs occasionally return null/errors and silently zeroing out cash would corrupt portfolio value and daily snapshots.

### Approach B: Strict SnapTrade-Only Cash + Minimal `⌘K` Launcher
Always overwrites `cashBalance` with SnapTrade's response (defaulting to `0`), removes `CashBalanceModal` when connected, and limits `⌘K` to ticker/tab switching.
- **Tradeoff:** Simpler code, rejected because any broker returning `cash: null` or `[]` silently wipes cash to `$0` with no recovery path.

---

## 4. Detailed Design

### 4.1 Shared SnapTrade Sync & Multi-Currency Cash (`server/snaptrade.ts`)
Create `server/snaptrade.ts` to unify position + balance fetching for both `server.ts` and `server/snapshots.ts`:

```ts
export interface SnaptradeSyncResult {
  positions: Holding[];          // normalized ('/' -> '-'), aggregated across accounts
  cashBalance: number | null;    // total USD cash (>= 0, rounded to 2 decimals) when cashSynced === true, else null
  cashSynced: boolean;           // true only if all connected accounts succeeded with valid numeric cash & FX
}
```

- **Positions:** Reuses the existing `normalizeSnaptradePositions` logic (currently in `server/snapshots.ts`, moved/re-exported cleanly from `server/snaptrade.ts`) calling `getUserAccountPositions` across all `accountIds`.
- **Balances (isolated from positions):**
  - If `accountIds.length === 0`: returns `{ positions: [], cashBalance: null, cashSynced: false }`.
  - For each `accountId`, calls `client.accountInformation.getUserAccountBalance({ accountId, userId, userSecret })` inside a dedicated `try/catch` (errors are logged and mark `cashSynced = false`, never throwing out of the sync).
  - Pure helper `computeSyncedCashUsd(accountBalances, fxRatesToUsd)`:
    - Requires **every** connected account to have returned at least one balance entry with `typeof b.cash === 'number' && Number.isFinite(b.cash)` (note: `cash: 0` IS valid and syncs as `$0.00`, whereas `[]` or all `cash: null` means the broker does not report cash → `cashSynced = false`).
    - For each valid balance entry, reads `code = (b.currency?.code ?? 'USD').toUpperCase()`.
    - Converts via `rateToUsd` (`1` for `'USD'`; for any other code, looks up `${code}USD=X` via Yahoo Finance `quote()`, falling back to `1 / quote('USD' + code + '=X')`, deduplicated per sync call). If any non-USD currency in the account lacks a valid positive finite FX rate, fails cash sync safely (`cashSynced: false`, `cashBalance: null`).
    - Sums all converted entries across accounts, clamps to `Math.max(0, total)`, and rounds to 2 decimal places (`Math.round(clamped * 100) / 100`).

### 4.2 Wiring Cash Sync into Manual Sync, Daily Cron & UI
- **`POST /api/snaptrade/sync` (`server.ts`):**
  - Uses `syncSnaptradeAccounts(...)` from `server/snaptrade.ts`.
  - Preserves existing `{ transactions }` response shape AND adds `cashBalance: number | null` and `cashSynced: boolean` so the client receives synced cash in the same round-trip.
- **Daily EOD Snapshot Cron (`server/snapshots.ts`):**
  - Calls the same SnapTrade sync helper during `captureUserSnapshot`.
  - When `cashSynced === true` and `cashBalance !== null`: persists `{ cashBalance, cashSource: 'snaptrade', cashSyncedAt: nowIso }` to `users/{uid}/settings/portfolio` (with `{ merge: true }`) and uses that fresh `cashBalance` for today's snapshot calculation!
  - When `cashSynced === false`: leaves `users/{uid}/settings/portfolio` untouched and reads existing `cashBalance` as before.
- **Frontend (`src/hooks/usePortfolio.ts`, `src/hooks/useSnaptrade.ts`, `src/App.tsx`, `src/components/CashBalanceModal.tsx`, `src/components/tabs/ConnectionsTab.tsx`):**
  - `usePortfolio`: reads `cashSource` (`'snaptrade' | 'manual' | null`) and `cashSyncedAt` (`string | null`) from `users/{uid}/settings/portfolio`. `setCashBalance(amount, source = 'manual')` writes `{ cashBalance: amount, cashSource: source, ...(source === 'snaptrade' ? { cashSyncedAt: new Date().toISOString() } : {}) }`.
  - `useSnaptrade`: passes `{ transactions, cashBalance, cashSynced }` to `onData`; in `App.tsx`, `syncFromSnaptrade` updates holdings/transactions and, when `cashSynced && cashBalance !== null`, calls `setCashBalance(cashBalance, 'snaptrade')`. If `cashSynced === false` and accounts are connected, keeps existing `cashBalance` and appends a concise toast note (`"Synced N positions (cash unavailable from broker — keeping manual balance)"`).
  - `CashBalanceModal`: when `cashSource === 'snaptrade'`, displays a subtle info banner explaining `"Auto-synced from SnapTrade. Manual edits will be overwritten on your next brokerage sync."`
  - `ConnectionsTab`: shows a subtle cash sync status line under Last Synced when connected (`Cash auto-synced` vs `Cash manual fallback`).

### 4.3 Global `⌘K` Command Palette (`src/components/CommandPalette.tsx`, `src/lib/commandSearch.ts`)
- **Pure search/ranking helper (`src/lib/commandSearch.ts`):**
  - Builds categorized items (`Holdings`, `Navigation`, `Actions`) and filters/ranks them by case-insensitive substring + prefix priority (prefix matches on ticker/label rank above mid-string matches).
  - When the trimmed query looks like a valid stock ticker (`/^[A-Za-z][A-Za-z0-9.-]{0,9}$/`) and doesn't already exactly match a held ticker's Research item, appends a top-level **`Research <TICKER>`** fallback item so users can jump straight to any symbol in the market from anywhere!
- **Component (`src/components/CommandPalette.tsx`):**
  - Dark-theme centered modal (`bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl max-w-lg w-full`, backdrop blur, Framer Motion fade/scale).
  - Global `keydown` listener in `App.tsx`: `(e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'` toggles the palette (`e.preventDefault()`).
  - Keyboard navigation inside the palette: `ArrowDown` / `ArrowUp` move active highlight (wrapping around and scrolling active item into view), `Enter` executes active item and closes, `Escape` or backdrop click closes.
  - Items included:
    - **Holdings:** For each held ticker (sorted by ticker):
      - `Research <TICKER>` (with `<TickerLogo />`, jumps to `?tab=research&ticker=<TICKER>`)
      - `Earnings Prep: <TICKER>` (with `<TickerLogo />`, jumps to `?tab=earnings-prep&ticker=<TICKER>`)
    - **Navigation:** `Overview`, `Transactions`, `Performance`, `Research`, `Connections`, `Earnings Prep`.
    - **Actions:**
      - `Toggle Privacy Mode` (shows current state `Hide values` / `Show values`)
      - `Cycle Currency` (shows `USD → INR` / `INR → AUD` / `AUD → USD`)
      - `Refresh Market Prices`
      - `Capture Today's Snapshot` (triggers `captureSnapshot()`)
      - `Sync SnapTrade Brokerage` (shown only when `snaptrade.accounts.length > 0`)
      - `Edit Cash Balance` (opens `CashBalanceModal`)
- **Discoverability Trigger (`src/components/Sidebar.tsx`):**
  - Add a clean `Search / Quick Jump` trigger button (`⌘K` badge visible when sidebar is expanded) at the top of the sidebar nav (above `Overview`) so users can also click to open the palette without memorizing the shortcut.

### 4.4 `EarningsPrepTab` Ticker Deep-Linking (`src/components/tabs/EarningsPrepTab.tsx`, `src/lib/urlState.ts`, `src/App.tsx`)
- Extend `src/lib/urlState.ts` so `ticker` is preserved for **both** `'research'` and `'earnings-prep'` tabs (`?tab=earnings-prep&ticker=NVDA`), returning `null` for all other tabs.
- Extend `EarningsPrepTab` with optional `initialTicker?: string | null` and `onTickerChange?: (ticker: string | null) => void`:
  - Syncs `selectedTicker` from `initialTicker` (returning to the ticker grid when `initialTicker` becomes `null` via browser Back button).
  - Calls `onTickerChange` when clicking a ticker card or clicking Back inside `TickerStoriesView`.

---

## 5. Left to the Builder
- Exact icon choices (`lucide-react`), scroll-into-view behavior, and mobile sheet sizing for `CommandPalette.tsx`.
- Unit tests covering `computeSyncedCashUsd` (USD, multi-currency FX conversion, inverse FX fallback, missing FX failure, `cash: 0` valid vs `[]`/`null` invalid, negative margin clamping, multi-account partial failure), `commandSearch.ts` (filtering, prefix ranking, arbitrary ticker fallback, SnapTrade conditional action), and extended `urlState.ts` (`earnings-prep` ticker round-trip).
