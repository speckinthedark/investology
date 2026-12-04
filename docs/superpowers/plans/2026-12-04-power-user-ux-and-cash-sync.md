# Power-User UX & SnapTrade Cash Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add resilient multi-currency SnapTrade cash balance syncing across both manual sync and the daily EOD snapshot cron, plus a global `⌘K` / `Ctrl+K` Command Palette with direct deep-linking into Research, Earnings Prep, tabs, and quick actions.

**Architecture:** Extract a shared `server/snaptrade.ts` sync module that fetches positions and isolated per-account balances (`getUserAccountBalance`) with Yahoo Finance FX conversion to USD, returning `{ positions, cashBalance, cashSynced }` so both `/api/snaptrade/sync` and `server/snapshots.ts` only overwrite `settings/portfolio.cashBalance` when every connected account reports valid numeric cash. On the frontend, extend `urlState.ts` and `EarningsPrepTab` to support `?tab=earnings-prep&ticker=NVDA`, implement pure ranking/filtering in `src/lib/commandSearch.ts`, and mount `src/components/CommandPalette.tsx` globally with a `Sidebar.tsx` trigger and `⌘K` / `Ctrl+K` shortcut.

**Tech Stack:** TypeScript 5.8, React 19, Express 4, `snaptrade-typescript-sdk`, `yahoo-finance2` v3, Firebase Client + Admin SDK, Framer Motion, Lucide React, Tailwind CSS v4, Node 23 + `tsx --test`.

**Spec:** [2026-12-04-power-user-ux-and-cash-sync-design.md](file:///Users/rohankirpekar/Desktop/personal_projects/stockpulse-tracker/docs/superpowers/specs/2026-12-04-power-user-ux-and-cash-sync-design.md)

## Global Constraints

- Dark theme only (`bg-zinc-950` / `bg-zinc-900`, `border-zinc-800`, Tailwind v4 — no config file).
- Zero Firestore security rule changes (`users/{uid}/settings/portfolio` already permits `cashSource` and `cashSyncedAt`).
- Never abort position syncing when `getUserAccountBalance` fails or returns empty/null balances.
- Never overwrite `cashBalance` to `$0` on missing/null/failed broker balance responses or failed FX conversion; valid `cash: 0` IS synced as `$0.00`; negative net margin cash clamps to `0`.
- Never show `CommandPalette` when signed out (`!user`), and hide `Sync SnapTrade Brokerage` action when `accounts.length === 0`.
- Keep `Dockerfile` Stage 2 copying `server/` cleanly (already copies `server/`, so `server/snaptrade.ts` is automatically included).
- `npx tsx --test tests/*.test.ts`, `npm run lint` (`tsc --noEmit`), and `npm run build` must all pass.

## Review Focus

1. **Silent non-USD cash mixing into USD**: If SnapTrade returns an `AUD` or `EUR` balance and both `${CODE}USD=X` and `USD${CODE}=X` FX quotes fail, cash sync must return `{ cashBalance: null, cashSynced: false }` rather than adding raw foreign currency units into USD (pinned in Task 1).
2. **Valid `$0.00` cash vs. missing/null balance**: `[{ currency: { code: 'USD' }, cash: 0 }]` must sync as `cashBalance: 0, cashSynced: true`, whereas `[]` or `[{ cash: null }]` must return `cashSynced: false` and preserve existing manual cash (pinned in Tasks 1 & 2).
3. **Partial multi-account balance failure**: If Account 1 returns valid cash and Account 2 throws or returns `[]`, `cashSynced` must be `false` (never overwrite total cash with partial account data) while positions still sync normally (pinned in Task 1).
4. **Arbitrary ticker fallback duplication in `⌘K`**: Typing `"NVDA"` when `NVDA` is already held must not show duplicate `"Research NVDA"` items, whereas typing `"PLTR"` (unheld) must offer `"Research PLTR"` (pinned in Task 3).
5. **Cross-tab ticker leakage & Back navigation**: URL state must preserve `ticker` only on `'research'` and `'earnings-prep'`, clear `ticker` on other tabs, and reset `EarningsPrepTab` back to the ticker grid when browser Back clears `ticker` to `null` (pinned in Tasks 3 & 4).

---

## File Structure

| File | Responsibility |
|---|---|
| `server/snaptrade.ts` | Shared SnapTrade sync (`normalizeSnaptradePositions`, `computeSyncedCashUsd`, `fetchFxRateToUsd`, `syncSnaptradeAccounts`) |
| `server/snapshots.ts` | Consume `server/snaptrade.ts`; persist synced `cashBalance` + `cashSource: 'snaptrade'` during cron when `cashSynced === true`, preserve existing cash otherwise |
| `server.ts` | Refactor `POST /api/snaptrade/sync` to call `syncSnaptradeAccounts` and return `{ transactions, cashBalance, cashSynced }` |
| `src/hooks/usePortfolio.ts` | Expose `cashSource`, `cashSyncedAt`; extend `setCashBalance(amount, source?)` |
| `src/hooks/useSnaptrade.ts` | Pass `{ transactions, cashBalance, cashSynced }` from `/api/snaptrade/sync` into `onData` and surface partial-cash toast |
| `src/components/CashBalanceModal.tsx` | Display subtle auto-synced notice when `cashSource === 'snaptrade'` |
| `src/components/tabs/ConnectionsTab.tsx` | Display subtle cash sync status (`Cash auto-synced` vs `Cash manual fallback`) when connected |
| `src/lib/urlState.ts` | Preserve uppercase `ticker` on both `'research'` and `'earnings-prep'` |
| `src/lib/commandSearch.ts` | Pure command list builder, prefix/substring ranking filter, and arbitrary ticker fallback |
| `src/components/CommandPalette.tsx` | Dark-theme `⌘K` modal with keyboard navigation (`↑`/`↓`/`Enter`/`Esc`), category headers, and `<TickerLogo />` |
| `src/components/tabs/EarningsPrepTab.tsx` | Support `initialTicker` / `onTickerChange` for direct deep-linking and browser Back reset |
| `src/components/Sidebar.tsx` | Add `Quick Jump` (`⌘K`) trigger button at top of sidebar nav |
| `src/App.tsx` | Wire SnapTrade cash sync callback, `cashSource`, global `⌘K`/`Ctrl+K` listener, `CommandPalette`, and `EarningsPrepTab` URL ticker sync |

---

### Task 1: Shared SnapTrade Sync & Multi-Currency Cash Module (`server/snaptrade.ts`)

**Files:**
- Create: `server/snaptrade.ts`
- Test: `tests/snaptrade.test.ts`

**Interfaces:**
- Produces (`server/snaptrade.ts`):
  - `RawSnaptradePosition`, `RawSnaptradeBalance`, `SnaptradeSyncResult = { positions: Holding[]; cashBalance: number | null; cashSynced: boolean }`
  - `normalizeSnaptradePositions(rawPositions: RawSnaptradePosition[]): Holding[]`
  - `computeSyncedCashUsd(accountBalances: (RawSnaptradeBalance[] | null)[], fxRatesToUsd: Record<string, number>): { cashBalance: number | null; cashSynced: boolean }`
  - `fetchFxRateToUsd(code: string, fetchQuotePrice: (symbol: string) => Promise<number | null>): Promise<number | null>`
  - `syncSnaptradeAccounts(params: { clientId: string; consumerKey: string; snaptradeUserId: string; userSecret: string; accountIds: string[] }, deps?: { fetchAccountPositions?: ..., fetchAccountBalances?: ..., fetchQuotePrice?: ... }): Promise<SnaptradeSyncResult>`

- [ ] **Step 1: Write failing tests in `tests/snaptrade.test.ts`**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSnaptradePositions,
  computeSyncedCashUsd,
  fetchFxRateToUsd,
  syncSnaptradeAccounts,
} from '../server/snaptrade.ts';

test('computeSyncedCashUsd sums multi-currency balances converted to USD and rounds to 2 decimals', () => {
  const res = computeSyncedCashUsd(
    [
      [{ currency: { code: 'USD' }, cash: 1000.125 }, { currency: { code: 'AUD' }, cash: 200 }],
      [{ currency: { code: 'EUR' }, cash: 100 }],
    ],
    { AUD: 0.65, EUR: 1.1 },
  );
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 1240.13);
});

test('computeSyncedCashUsd treats explicit cash: 0 as valid $0.00 sync', () => {
  const res = computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: 0 }]], {});
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 0);
});

test('computeSyncedCashUsd returns cashSynced false on empty, all-null, partial account failure, or missing FX', () => {
  assert.deepEqual(computeSyncedCashUsd([], {}), { cashBalance: null, cashSynced: false });
  assert.deepEqual(computeSyncedCashUsd([[]], {}), { cashBalance: null, cashSynced: false });
  assert.deepEqual(computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: null }]], {}), { cashBalance: null, cashSynced: false });
  assert.deepEqual(
    computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: 500 }], null], {}),
    { cashBalance: null, cashSynced: false },
  );
  assert.deepEqual(
    computeSyncedCashUsd([[{ currency: { code: 'AUD' }, cash: 500 }]], {}),
    { cashBalance: null, cashSynced: false },
  );
});

test('computeSyncedCashUsd clamps net negative margin cash to 0', () => {
  const res = computeSyncedCashUsd([[{ currency: { code: 'USD' }, cash: -250 }]], {});
  assert.equal(res.cashSynced, true);
  assert.equal(res.cashBalance, 0);
});

test('fetchFxRateToUsd uses direct pair first and falls back to inverse pair', async () => {
  const direct = await fetchFxRateToUsd('AUD', async (sym) => (sym === 'AUDUSD=X' ? 0.66 : null));
  assert.equal(direct, 0.66);

  const inverse = await fetchFxRateToUsd('INR', async (sym) => (sym === 'USDINR=X' ? 84 : null));
  assert.ok(inverse !== null && Math.abs(inverse - 1 / 84) < 1e-9);

  const missing = await fetchFxRateToUsd('XYZ', async () => null);
  assert.equal(missing, null);
});

test('syncSnaptradeAccounts preserves positions when balance fetch throws on an account', async () => {
  const res = await syncSnaptradeAccounts(
    { clientId: 'c', consumerKey: 'k', snaptradeUserId: 'u', userSecret: 's', accountIds: ['a1', 'a2'] },
    {
      fetchAccountPositions: async (accountId) =>
        accountId === 'a1'
          ? [{ symbol: { symbol: { raw_symbol: 'BRK/B' } }, units: 2, average_purchase_price: 400 }]
          : [],
      fetchAccountBalances: async (accountId) => {
        if (accountId === 'a2') throw new Error('balance endpoint 500');
        return [{ currency: { code: 'USD' }, cash: 1000 }];
      },
      fetchQuotePrice: async () => null,
    },
  );
  assert.deepEqual(res.positions, [{ ticker: 'BRK-B', shares: 2, averagePrice: 400 }]);
  assert.equal(res.cashSynced, false);
  assert.equal(res.cashBalance, null);
});

test('normalizeSnaptradePositions normalizes slash tickers and merges multi-account weighted avg', () => {
  const res = normalizeSnaptradePositions([
    { symbol: { symbol: { raw_symbol: 'BRK/B' } }, units: 2, average_purchase_price: 400 },
    { symbol: { symbol: { symbol: 'BRK-B' } }, units: 2, average_purchase_price: 420 },
  ]);
  assert.deepEqual(res, [{ ticker: 'BRK-B', shares: 4, averagePrice: 410 }]);
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/snaptrade.test.ts`
Expected: FAIL with module not found (`../server/snaptrade.ts`).

- [ ] **Step 3: Implement `server/snaptrade.ts`**

Implement `normalizeSnaptradePositions`, `computeSyncedCashUsd`, `fetchFxRateToUsd`, and `syncSnaptradeAccounts` using `Snaptrade` (`snaptrade-typescript-sdk`) and a module-level `YahooFinance` fallback for FX quotes when `deps` are omitted. Deduplicate non-USD currency codes across all accounts before calling `fetchFxRateToUsd`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/snaptrade.test.ts && npm run lint`
Expected: All 7 tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add server/snaptrade.ts tests/snaptrade.test.ts
git commit -m "feat: add shared SnapTrade sync module with resilient multi-currency cash balances"
```

---

### Task 2: Wire Cash Sync into `/api/snaptrade/sync`, Daily Cron & Frontend UI

**Files:**
- Modify: `server.ts`
- Modify: `server/snapshots.ts`
- Modify: `tests/snapshots.test.ts`
- Modify: `src/hooks/usePortfolio.ts`
- Modify: `src/hooks/useSnaptrade.ts`
- Modify: `src/components/CashBalanceModal.tsx`
- Modify: `src/components/tabs/ConnectionsTab.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `syncSnaptradeAccounts`, `normalizeSnaptradePositions`, `SnaptradeSyncResult` from `server/snaptrade.ts`
- Produces:
  - `POST /api/snaptrade/sync` JSON response: `{ transactions: Omit<Transaction, 'id'>[]; cashBalance: number | null; cashSynced: boolean }`
  - `usePortfolio(user)` adds `cashSource: 'snaptrade' | 'manual' | null`, `cashSyncedAt: string | null`, and `setCashBalance(amount: number, source?: 'snaptrade' | 'manual'): Promise<void>`
  - `useSnaptrade(user)` `sync(onData: (result: { transactions: Omit<Transaction, 'id'>[]; cashBalance: number | null; cashSynced: boolean }) => Promise<void>)`

- [ ] **Step 1: Add failing cron cash-sync tests to `tests/snapshots.test.ts`**

Add 2 tests in `tests/snapshots.test.ts`:
1. When SnapTrade sync returns `{ holdings, cashBalance: 1250, cashSynced: true }`, `captureUserSnapshot` persists `1250` via `saveCashBalance(uid, 1250, 'snaptrade')` and records `cashBalance: 1250` in the saved snapshot.
2. When SnapTrade sync returns `{ holdings, cashBalance: null, cashSynced: false }`, `captureUserSnapshot` does NOT call `saveCashBalance` and preserves the existing stored `cashBalance` (`500`) in the saved snapshot.

- [ ] **Step 2: Run test to verify RED**

Run: `npx tsx --test tests/snapshots.test.ts`
Expected: FAIL because `SnapshotDeps` does not yet handle `cashSynced` / `saveCashBalance`.

- [ ] **Step 3: Refactor `server/snapshots.ts` and `server.ts` to use `server/snaptrade.ts`**

- In `server/snapshots.ts`:
  - Re-export `normalizeSnaptradePositions` from `./snaptrade.ts` (keeping existing tests working cleanly without duplicating code).
  - Update `SnapshotDeps` with `fetchSnaptradeBalances?: (settings: SnaptradeSettings) => Promise<{ cashBalance: number | null; cashSynced: boolean }>` (defaulting to `{ cashBalance: null, cashSynced: false }` when omitted in older mocks, or unified cleanly via `syncSnaptradeAccounts` in `createProductionSnapshotDeps`) and `saveCashBalance?: (uid: string, cashBalance: number, source: 'snaptrade') => Promise<void>` writing `{ cashBalance, cashSource: 'snaptrade', cashSyncedAt: new Date().toISOString() }` to `users/{uid}/settings/portfolio` with `{ merge: true }`.
  - In `captureUserSnapshot`: when SnapTrade positions sync succeeds and balances return `cashSynced: true` with finite `cashBalance !== null`, call `saveCashBalance` and use that fresh `cashBalance` for `computeSnapshotMetrics`! Otherwise keep `getCashBalance(uid)` untouched.
- In `server.ts`:
  - Refactor `POST /api/snaptrade/sync` to call `syncSnaptradeAccounts({ clientId, consumerKey, snaptradeUserId, userSecret, accountIds })`, map `positions` to the existing `transactions` array (`type: 'buy'`, `timestamp: today`), and return `{ transactions, cashBalance, cashSynced }`.

- [ ] **Step 4: Wire frontend `usePortfolio`, `useSnaptrade`, `CashBalanceModal`, `ConnectionsTab`, and `App.tsx`**

- `src/hooks/usePortfolio.ts`: track `cashSource` and `cashSyncedAt` from `settings/portfolio` `onSnapshot`; update `setCashBalance(amount, source = 'manual')` to write `{ cashBalance: amount, cashSource: source, ...(source === 'snaptrade' ? { cashSyncedAt: new Date().toISOString() } : {}) }` with `{ merge: true }`.
- `src/hooks/useSnaptrade.ts`: read `{ transactions, cashBalance, cashSynced }` from `/api/snaptrade/sync`, pass to `onData`, and toast `"Synced N positions (cash unavailable from broker — keeping manual balance)"` when `accountIds.length > 0 && !cashSynced` (otherwise `"Synced N positions & cash"` when `cashSynced`, or `"Synced N positions"` when no accounts).
- `src/components/CashBalanceModal.tsx`: accept optional `cashSource?: 'snaptrade' | 'manual' | null`; when `cashSource === 'snaptrade'`, show a subtle info callout explaining auto-sync and that manual edits stay until next brokerage sync.
- `src/components/tabs/ConnectionsTab.tsx`: accept optional `cashSource?: 'snaptrade' | 'manual' | null` and `cashSyncedAt?: string | null`; when `!isEmpty`, show a subtle pill/line under Last Synced (`Cash auto-synced` vs `Cash manual fallback`).
- `src/App.tsx`: update `syncFromSnaptrade` to update transactions/holdings and, if `cashSynced && cashBalance !== null`, call `await setCashBalance(cashBalance, 'snaptrade')`; pass `cashSource` to `CashBalanceModal` and `cashSource`/`cashSyncedAt` to `ConnectionsTab`.

- [ ] **Step 5: Run tests, lint, and build**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All tests PASS, `tsc --noEmit` exits 0, `vite build` exits 0.

- [ ] **Step 6: Commit**

```bash
git add server.ts server/snapshots.ts tests/snapshots.test.ts src/hooks/usePortfolio.ts src/hooks/useSnaptrade.ts src/components/CashBalanceModal.tsx src/components/tabs/ConnectionsTab.tsx src/App.tsx
git commit -m "feat: wire SnapTrade cash balance sync into manual sync, daily cron, and UI"
```

---

### Task 3: Pure Command Search Helper & `EarningsPrepTab` URL State (`commandSearch.ts`, `urlState.ts`)

**Files:**
- Modify: `src/lib/urlState.ts`
- Modify: `tests/urlState.test.ts`
- Create: `src/lib/commandSearch.ts`
- Test: `tests/commandSearch.test.ts`

**Interfaces:**
- Produces (`src/lib/urlState.ts`):
  - `parseUrlState(search)` and `buildUrlSearch(tab, ticker)` now preserve uppercase sanitized `ticker` for BOTH `'research'` and `'earnings-prep'`, returning `null` / omitting `ticker` for all other tabs.
- Produces (`src/lib/commandSearch.ts`):
  - `CommandGroup = 'Holdings' | 'Navigation' | 'Actions'`
  - `CommandItem = { id: string; group: CommandGroup; label: string; subtitle?: string; ticker?: string; keywords: string[]; kind: 'research-ticker' | 'earnings-ticker' | 'nav' | 'action'; actionId: string }`
  - `buildCommandItems(input: { holdings: { ticker: string }[]; isHidden: boolean; currency: Currency; hasSnaptradeAccounts: boolean }): CommandItem[]`
  - `filterCommandItems(items: CommandItem[], query: string): CommandItem[]`

- [ ] **Step 1: Write failing tests in `tests/urlState.test.ts` and `tests/commandSearch.test.ts`**

Extend `tests/urlState.test.ts`:
- `parseUrlState('?tab=earnings-prep&ticker=nvda')` → `{ tab: 'earnings-prep', ticker: 'NVDA' }`
- `buildUrlSearch('earnings-prep', 'aapl')` → `'?tab=earnings-prep&ticker=AAPL'`
- `buildUrlSearch('earnings-prep', null)` → `'?tab=earnings-prep'`

Create `tests/commandSearch.test.ts`:
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommandItems, filterCommandItems } from '../src/lib/commandSearch.ts';

test('buildCommandItems emits sorted holdings (Research + Earnings), 6 tabs, and conditional SnapTrade sync', () => {
  const withoutSnap = buildCommandItems({
    holdings: [{ ticker: 'NVDA' }, { ticker: 'AAPL' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const holdingIds = withoutSnap.filter((i) => i.group === 'Holdings').map((i) => i.id);
  assert.deepEqual(holdingIds, ['research:AAPL', 'earnings:AAPL', 'research:NVDA', 'earnings:NVDA']);
  assert.equal(withoutSnap.some((i) => i.id === 'action:sync-snaptrade'), false);

  const withSnap = buildCommandItems({
    holdings: [],
    isHidden: true,
    currency: 'INR',
    hasSnaptradeAccounts: true,
  });
  assert.equal(withSnap.some((i) => i.id === 'action:sync-snaptrade'), true);
  assert.equal(withSnap.find((i) => i.id === 'action:toggle-privacy')?.subtitle, 'Show values');
  assert.equal(withSnap.find((i) => i.id === 'action:cycle-currency')?.subtitle, 'INR → AUD');
});

test('filterCommandItems ranks prefix matches above mid-string matches', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'AAPL' }, { ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const res = filterCommandItems(items, 'perf');
  assert.equal(res[0]?.id, 'nav:performance');
});

test('filterCommandItems adds arbitrary Research fallback for unheld ticker without duplicating held ticker', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const unheld = filterCommandItems(items, 'pltr');
  assert.equal(unheld.some((i) => i.id === 'research:PLTR' && i.label === 'Research PLTR'), true);

  const held = filterCommandItems(items, 'nvda');
  const nvdaResearch = held.filter((i) => i.id === 'research:NVDA');
  assert.equal(nvdaResearch.length, 1);

  const invalid = filterCommandItems(items, 'hello world!!');
  assert.equal(invalid.some((i) => i.kind === 'research-ticker'), false);
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npx tsx --test tests/urlState.test.ts tests/commandSearch.test.ts`
Expected: FAIL (missing `commandSearch.ts` and `earnings-prep` ticker support).

- [ ] **Step 3: Update `src/lib/urlState.ts` and implement `src/lib/commandSearch.ts`**

- In `src/lib/urlState.ts`: define `const TICKER_TABS = new Set<Tab>(['research', 'earnings-prep'])` and use it in both `parseUrlState` and `buildUrlSearch`.
- In `src/lib/commandSearch.ts`:
  - `buildCommandItems`: sorts holdings alphabetically; emits `research:<TICKER>` and `earnings:<TICKER>` per holding; emits 6 Navigation items (`overview`, `transactions`, `performance`, `research`, `connections`, `earnings-prep`); emits Actions (`action:toggle-privacy`, `action:cycle-currency`, `action:refresh-prices`, `action:capture-snapshot`, conditional `action:sync-snaptrade`, `action:edit-cash`).
  - `filterCommandItems(items, query)`: empty query returns all items in canonical group order; non-empty query matches case-insensitively across `label`, `subtitle`, `ticker`, and `keywords`, ranking exact/prefix ticker or label matches above substring matches; if trimmed query matches `/^[A-Za-z][A-Za-z0-9.-]{0,9}$/` and no matched item has `id === 'research:' + upper`, appends a fallback `{ id: 'research:' + upper, group: 'Holdings', label: 'Research ' + upper, subtitle: 'Look up ticker in Research', ticker: upper, keywords: [upper], kind: 'research-ticker', actionId: upper }`.

- [ ] **Step 4: Run tests and lint**

Run: `npx tsx --test tests/*.test.ts && npm run lint`
Expected: All tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/urlState.ts tests/urlState.test.ts src/lib/commandSearch.ts tests/commandSearch.test.ts
git commit -m "feat: add command palette search helper and earnings-prep ticker URL state"
```

---

### Task 4: `CommandPalette` UI, `EarningsPrepTab` Deep-Linking, `Sidebar` Trigger & `App.tsx` Wiring

**Files:**
- Create: `src/components/CommandPalette.tsx`
- Modify: `src/components/tabs/EarningsPrepTab.tsx`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `buildCommandItems`, `filterCommandItems`, `CommandItem` from `src/lib/commandSearch.ts`; `useCurrency` from `src/contexts/CurrencyContext.tsx`; `usePrivacy` from `src/contexts/PrivacyContext.tsx`; `TickerLogo` from `src/components/shared/TickerLogo.tsx`
- Produces:
  - `CommandPalette` Props: `{ isOpen: boolean; onClose: () => void; holdings: Holding[]; hasSnaptradeAccounts: boolean; onNavigateTab: (tab: Tab) => void; onResearchTicker: (ticker: string) => void; onEarningsTicker: (ticker: string) => void; onTogglePrivacy: () => void; onCycleCurrency: () => void; onRefreshPrices: () => void; onCaptureSnapshot: () => void; onSyncSnaptrade: () => void; onEditCash: () => void }`
  - `EarningsPrepTab` Props extended with `initialTicker?: string | null` and `onTickerChange?: (ticker: string | null) => void`
  - `Sidebar` Props extended with `onOpenCommandPalette: () => void`

- [ ] **Step 1: Build `src/components/CommandPalette.tsx`**

- Dark-theme centered dialog (`fixed inset-0 z-50 bg-black/60 backdrop-blur-sm`, card `bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl max-w-lg w-full overflow-hidden`, Framer Motion fade/scale).
- Auto-focuses search `<input>` on open, resets query and active index to `0` on open/query change.
- Keyboard handling on input/modal: `ArrowDown` / `ArrowUp` cycle `activeIndex` with wrap-around and `scrollIntoView({ block: 'nearest' })`, `Enter` executes active item and calls `onClose()`, `Escape` or backdrop click closes.
- Groups visible filtered items under `Holdings`, `Navigation`, `Actions` headers (`text-[10px] font-bold uppercase tracking-widest text-zinc-500`), renders `<TickerLogo size="sm" />` for `research-ticker` and `earnings-ticker` items (or `Search` icon for arbitrary fallback ticker), shows subtitle and keyboard footer hints (`↑↓ Navigate · ↵ Select · ESC Close`).

- [ ] **Step 2: Update `src/components/tabs/EarningsPrepTab.tsx` and `src/components/Sidebar.tsx`**

- `EarningsPrepTab.tsx`:
  - Accept optional `initialTicker?: string | null` and `onTickerChange?: (ticker: string | null) => void`.
  - Initialize `selectedTicker` from `initialTicker ?? null` and sync via `useEffect(() => { setSelectedTicker(initialTicker ?? null); }, [initialTicker])` so browser Back to `?tab=earnings-prep` cleanly returns to the ticker grid.
  - When user clicks a `TickerCard`, call `setSelectedTicker(ticker)` and `onTickerChange?.(ticker)`; when clicking Back in `TickerStoriesView`, call `setSelectedTicker(null)` and `onTickerChange?.(null)`.
- `Sidebar.tsx`:
  - Add `onOpenCommandPalette: () => void` prop.
  - Add a clean `Quick Jump` trigger button at the top of `<nav>` (above `Overview`) with `Search` icon, `"Quick Jump"` label when expanded, and a subtle `⌘K` badge (`px-1.5 py-0.5 text-[9px] font-mono text-zinc-500 bg-zinc-800 border border-zinc-700 rounded`).

- [ ] **Step 3: Wire global `⌘K` / `Ctrl+K`, `CommandPalette`, and `EarningsPrepTab` ticker sync in `src/App.tsx`**

- Generalize `researchTicker` state to `routeTicker` (or keep `researchTicker` cleanly shared for both `research` and `earnings-prep` via `navigate(tab, ticker)`):
  - `ResearchTab` receives `initialTicker={activeTab === 'research' ? routeTicker : null}` and `onTickerChange={(t) => navigate('research', t)}`.
  - `EarningsPrepTab` receives `initialTicker={activeTab === 'earnings-prep' ? routeTicker : null}` and `onTickerChange={(t) => navigate('earnings-prep', t)}`.
- Add `isCommandPaletteOpen` state + global `keydown` listener `(e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'` (inside `AppShell`, which only mounts when `user` is logged in, so signed-out `LoginPage` never shows the palette!).
- Mount `<CommandPalette />` wired to `navigate`, `setIsHidden`, `cycleCurrency`, `handleManualRefresh`, `captureSnapshot`, `snaptrade.sync`, and `setShowCashModal(true)`.

- [ ] **Step 4: Run full verification suite**

Run: `npx tsx --test tests/*.test.ts && npm run lint && npm run build`
Expected: All unit tests PASS, `tsc --noEmit` exits 0, and `vite build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/components/CommandPalette.tsx src/components/tabs/EarningsPrepTab.tsx src/components/Sidebar.tsx src/App.tsx
git commit -m "feat: add global Cmd+K CommandPalette and EarningsPrepTab ticker deep-linking"
```
