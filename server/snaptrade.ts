import { Snaptrade } from 'snaptrade-typescript-sdk';
import YahooFinance from 'yahoo-finance2';
import type { Holding } from '../src/types.ts';

export interface RawSnaptradePosition {
  symbol?: { symbol?: { symbol?: string; raw_symbol?: string } };
  units?: number | null;
  average_purchase_price?: number | null;
  price?: number | null;
}

export interface RawSnaptradeBalance {
  currency?: { code?: string | null } | null;
  cash?: number | null;
}

export interface SnaptradeSyncResult {
  positions: Holding[];
  cashBalance: number | null;
  cashSynced: boolean;
}

export interface SyncSnaptradeAccountsParams {
  clientId: string;
  consumerKey: string;
  snaptradeUserId: string;
  userSecret: string;
  accountIds: string[];
}

export interface SyncSnaptradeDeps {
  fetchAccountPositions?: (accountId: string) => Promise<RawSnaptradePosition[]>;
  fetchAccountBalances?: (accountId: string) => Promise<RawSnaptradeBalance[]>;
  fetchQuotePrice?: (symbol: string) => Promise<number | null>;
}

const defaultYahooFinance = new YahooFinance();

async function defaultFetchQuotePrice(symbol: string): Promise<number | null> {
  try {
    const quote = await defaultYahooFinance.quote(symbol);
    const rawPrice = quote?.regularMarketPrice;
    return typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0
      ? rawPrice
      : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes SnapTrade position symbols (`BRK/B` -> `BRK-B`) and aggregates
 * share counts and weighted-average cost basis across positions.
 */
export function normalizeSnaptradePositions(rawPositions: RawSnaptradePosition[]): Holding[] {
  const positionMap = new Map<string, { shares: number; weightedCost: number }>();

  for (const pos of rawPositions) {
    const ticker = (pos.symbol?.symbol?.raw_symbol?.trim() || pos.symbol?.symbol?.symbol?.trim() || '')
      .toUpperCase()
      .replace(/\//g, '-');
    if (!ticker || !pos.units || !Number.isFinite(pos.units) || pos.units <= 0) {
      continue;
    }

    const rawPrice =
      typeof pos.average_purchase_price === 'number' &&
      Number.isFinite(pos.average_purchase_price) &&
      pos.average_purchase_price > 0
        ? pos.average_purchase_price
        : typeof pos.price === 'number' && Number.isFinite(pos.price) && pos.price > 0
          ? pos.price
          : 0;

    const existing = positionMap.get(ticker);
    if (existing) {
      existing.shares += pos.units;
      existing.weightedCost += rawPrice * pos.units;
    } else {
      positionMap.set(ticker, { shares: pos.units, weightedCost: rawPrice * pos.units });
    }
  }

  return Array.from(positionMap.entries()).map(([ticker, { shares, weightedCost }]) => ({
    ticker,
    shares,
    averagePrice: weightedCost / shares,
  }));
}

/**
 * Resolves the USD conversion multiplier for a currency code (`1 unit of code = ? USD`)
 * by querying `${CODE}USD=X` first and falling back to `1 / USD${CODE}=X`.
 */
export async function fetchFxRateToUsd(
  code: string,
  fetchQuotePrice: (symbol: string) => Promise<number | null>,
): Promise<number | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  if (normalized === 'USD') return 1;

  try {
    const direct = await fetchQuotePrice(`${normalized}USD=X`);
    if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
      return direct;
    }
  } catch {
    // Fall through to inverse FX pair lookup
  }

  try {
    const inverse = await fetchQuotePrice(`USD${normalized}=X`);
    if (typeof inverse === 'number' && Number.isFinite(inverse) && inverse > 0) {
      return 1 / inverse;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Sums multi-currency SnapTrade account balances converted to USD.
 * Requires every synced account to return at least one valid numeric cash entry
 * and every non-USD currency to have a valid positive finite FX rate.
 */
export function computeSyncedCashUsd(
  accountBalances: (RawSnaptradeBalance[] | null)[],
  fxRatesToUsd: Record<string, number>,
): { cashBalance: number | null; cashSynced: boolean } {
  if (accountBalances.length === 0) {
    return { cashBalance: null, cashSynced: false };
  }

  let totalUsd = 0;

  for (const balances of accountBalances) {
    if (!balances || balances.length === 0) {
      return { cashBalance: null, cashSynced: false };
    }

    let accountHasValidCash = false;

    for (const entry of balances) {
      if (entry.cash === null || entry.cash === undefined) {
        continue;
      }
      if (typeof entry.cash !== 'number' || !Number.isFinite(entry.cash)) {
        return { cashBalance: null, cashSynced: false };
      }

      const code = entry.currency?.code?.trim().toUpperCase();
      if (!code) {
        return { cashBalance: null, cashSynced: false };
      }

      const rate = code === 'USD' ? 1 : fxRatesToUsd[code];
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
        return { cashBalance: null, cashSynced: false };
      }

      totalUsd += entry.cash * rate;
      accountHasValidCash = true;
    }

    if (!accountHasValidCash) {
      return { cashBalance: null, cashSynced: false };
    }
  }

  const clamped = Math.max(0, totalUsd);
  const cashBalance = Math.round((clamped + Number.EPSILON) * 100) / 100;
  return { cashBalance, cashSynced: true };
}

/**
 * Syncs equity positions and multi-currency cash balances across SnapTrade accounts.
 * Balance failures degrade gracefully to `{ cashBalance: null, cashSynced: false }`
 * without discarding equity positions.
 */
export async function syncSnaptradeAccounts(
  params: SyncSnaptradeAccountsParams,
  deps?: SyncSnaptradeDeps,
): Promise<SnaptradeSyncResult> {
  const { clientId, consumerKey, snaptradeUserId, userSecret, accountIds } = params;
  if (!clientId || !consumerKey || !snaptradeUserId || !userSecret) {
    throw new Error('Incomplete SnapTrade credentials');
  }
  if (!accountIds.length) {
    return { positions: [], cashBalance: null, cashSynced: false };
  }

  const needsSdk = !deps?.fetchAccountPositions || !deps?.fetchAccountBalances;
  const client = needsSdk ? new Snaptrade({ clientId, consumerKey }) : null;

  const fetchAccountPositions =
    deps?.fetchAccountPositions ??
    (async (accountId: string) => {
      const response = await client!.accountInformation.getUserAccountPositions({
        accountId,
        userId: snaptradeUserId,
        userSecret,
      });
      return (response.data ?? []) as RawSnaptradePosition[];
    });

  const fetchAccountBalances =
    deps?.fetchAccountBalances ??
    (async (accountId: string) => {
      const response = await client!.accountInformation.getUserAccountBalance({
        accountId,
        userId: snaptradeUserId,
        userSecret,
      });
      return (response.data ?? []) as RawSnaptradeBalance[];
    });

  const fetchQuotePrice = deps?.fetchQuotePrice ?? defaultFetchQuotePrice;

  const [positionsByAccount, accountBalances] = await Promise.all([
    Promise.all(accountIds.map((accountId) => fetchAccountPositions(accountId))),
    Promise.all(
      accountIds.map(async (accountId): Promise<RawSnaptradeBalance[] | null> => {
        try {
          const balances = await fetchAccountBalances(accountId);
          return Array.isArray(balances) ? balances : null;
        } catch (err) {
          console.warn(`SnapTrade balance sync failed for account ${accountId}:`, err instanceof Error ? err.message : err);
          return null;
        }
      }),
    ),
  ]);

  const positions = normalizeSnaptradePositions(positionsByAccount.flat());

  const fxRatesToUsd: Record<string, number> = {};
  const allAccountsReturnedBalances = accountBalances.every(
    (balances): balances is RawSnaptradeBalance[] => Array.isArray(balances) && balances.length > 0,
  );

  if (allAccountsReturnedBalances) {
    const nonUsdCodes = new Set<string>();
    for (const balances of accountBalances) {
      for (const entry of balances) {
        if (typeof entry.cash !== 'number' || !Number.isFinite(entry.cash)) {
          continue;
        }
        const code = entry.currency?.code?.trim().toUpperCase();
        if (code && code !== 'USD') {
          nonUsdCodes.add(code);
        }
      }
    }

    await Promise.all(
      Array.from(nonUsdCodes).map(async (code) => {
        const rate = await fetchFxRateToUsd(code, fetchQuotePrice);
        if (rate !== null) {
          fxRatesToUsd[code] = rate;
        }
      }),
    );
  }

  const { cashBalance, cashSynced } = computeSyncedCashUsd(accountBalances, fxRatesToUsd);

  return { positions, cashBalance, cashSynced };
}
