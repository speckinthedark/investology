import type { Firestore, WriteBatch } from 'firebase-admin/firestore';
import { Snaptrade } from 'snaptrade-typescript-sdk';
import YahooFinance from 'yahoo-finance2';
import {
  computeSnapshotMetrics,
  SHARE_EPSILON,
  type SnapshotHoldingInput,
} from './snapshotMath.ts';
import type {
  Holding,
  PortfolioSnapshot,
  SnaptradeSettings,
} from '../src/types.ts';

const NY_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export interface QuoteResult {
  price: number;
  regularMarketTime: Date | null;
}

export interface SnapshotDeps {
  listUserIds: () => Promise<string[]>;
  getHoldings: (uid: string) => Promise<Holding[]>;
  replaceHoldings: (uid: string, holdings: Holding[]) => Promise<void>;
  getCashBalance: (uid: string) => Promise<number>;
  getSnaptradeSettings: (uid: string) => Promise<SnaptradeSettings | null>;
  updateSnaptradeLastSynced: (uid: string, syncedAt: string) => Promise<void>;
  fetchSnaptradePositions: (settings: SnaptradeSettings) => Promise<Holding[]>;
  getSnapshotByDate: (uid: string, date: string) => Promise<PortfolioSnapshot | null>;
  getLatestSnapshotBefore: (uid: string, targetDate: string) => Promise<PortfolioSnapshot | null>;
  saveSnapshot: (uid: string, snapshot: PortfolioSnapshot) => Promise<void>;
  fetchQuote: (ticker: string) => Promise<QuoteResult>;
  fetchSplitFactor: (ticker: string, prevDate: string, targetDate: string) => Promise<number>;
}

export interface CaptureUserResult {
  status: 'captured' | 'already_recorded' | 'skipped';
  reason?: string;
  snapshot?: PortfolioSnapshot;
}

export interface CronRunError {
  uid: string;
  error: string;
}

export interface CronRunResult {
  date: string;
  skipped: boolean;
  reason?: string;
  processed: number;
  skippedUsers: number;
  errors: CronRunError[];
}

export function formatNewYorkDate(date: Date): string {
  return NY_DATE_FORMATTER.format(date);
}

export async function resolveLatestTradingDate(
  fetchQuote: SnapshotDeps['fetchQuote'],
): Promise<string> {
  const spyQuote = await fetchQuote('SPY');
  const marketTime = spyQuote?.regularMarketTime;
  if (!(marketTime instanceof Date) || Number.isNaN(marketTime.getTime())) {
    throw new Error('SPY quote missing valid regularMarketTime');
  }
  return formatNewYorkDate(marketTime);
}

export interface SplitEventLike {
  date?: Date | string | number | null;
  numerator?: number | null;
  denominator?: number | null;
}

export function computeSplitFactorFromEvents(
  splits: SplitEventLike[],
  prevDate: string,
  targetDate: string,
): number {
  let factor = 1;
  for (const split of splits) {
    const splitTime =
      split?.date instanceof Date
        ? split.date
        : split?.date != null
          ? new Date(split.date)
          : null;
    if (!splitTime || Number.isNaN(splitTime.getTime())) continue;
    const splitDate = formatNewYorkDate(splitTime);
    if (splitDate > prevDate && splitDate <= targetDate) {
      const numerator = Number(split.numerator);
      const denominator = Number(split.denominator);
      if (Number.isFinite(numerator) && Number.isFinite(denominator) && numerator > 0 && denominator > 0) {
        factor *= numerator / denominator;
      }
    }
  }
  return factor;
}

function normalizeHoldings(rawHoldings: Holding[]): {
  activeHoldings: SnapshotHoldingInput[];
  sharesByTicker: Map<string, number>;
} {
  const byTicker = new Map<string, SnapshotHoldingInput>();

  for (const holding of rawHoldings) {
    const ticker = holding.ticker?.trim().toUpperCase();
    if (!ticker || !Number.isFinite(holding.shares) || holding.shares <= 0) {
      continue;
    }
    const averagePrice = Number.isFinite(holding.averagePrice) ? holding.averagePrice : 0;
    const existing = byTicker.get(ticker);
    if (existing) {
      const totalShares = existing.shares + holding.shares;
      existing.averagePrice =
        (existing.shares * existing.averagePrice + holding.shares * averagePrice) / totalShares;
      existing.shares = totalShares;
    } else {
      byTicker.set(ticker, { ticker, shares: holding.shares, averagePrice });
    }
  }

  const activeHoldings = Array.from(byTicker.values());
  const sharesByTicker = new Map<string, number>(
    activeHoldings.map((h) => [h.ticker, h.shares]),
  );

  return { activeHoldings, sharesByTicker };
}

export async function captureUserSnapshot(
  deps: SnapshotDeps,
  uid: string,
  targetDate: string,
  source: 'eod' | 'manual',
): Promise<CaptureUserResult> {
  const existing = await deps.getSnapshotByDate(uid, targetDate);
  if (source === 'manual' && existing?.source === 'eod') {
    return {
      status: 'already_recorded',
      reason: 'eod_already_recorded',
      snapshot: existing,
    };
  }

  const [snaptradeSettings, cashRaw, prevSnapshot] = await Promise.all([
    deps.getSnaptradeSettings(uid),
    deps.getCashBalance(uid),
    deps.getLatestSnapshotBefore(uid, targetDate),
  ]);

  let rawHoldings: Holding[];
  let snaptradeSynced = false;

  if (snaptradeSettings && snaptradeSettings.accounts?.length > 0) {
    try {
      rawHoldings = await deps.fetchSnaptradePositions(snaptradeSettings);
      await deps.replaceHoldings(uid, rawHoldings);
      await deps.updateSnaptradeLastSynced(uid, new Date().toISOString());
      snaptradeSynced = true;
    } catch (err) {
      console.warn(
        `SnapTrade sync failed for user ${uid}; falling back to stored holdings:`,
        err instanceof Error ? err.message : err,
      );
      rawHoldings = await deps.getHoldings(uid);
    }
  } else {
    rawHoldings = await deps.getHoldings(uid);
  }

  const { activeHoldings, sharesByTicker } = normalizeHoldings(rawHoldings);
  const cashBalance = Number.isFinite(cashRaw) ? cashRaw : 0;
  const isZeroPortfolio = activeHoldings.length === 0 && cashBalance <= 0;

  if (isZeroPortfolio && (!prevSnapshot || prevSnapshot.totalValue <= 0)) {
    return { status: 'skipped', reason: 'empty_portfolio' };
  }

  const tickersToQuote = new Set<string>();
  for (const h of activeHoldings) {
    tickersToQuote.add(h.ticker);
  }
  if (prevSnapshot) {
    for (const [ticker, pos] of Object.entries(prevSnapshot.positions)) {
      if (pos && Number.isFinite(pos.shares) && pos.shares > 0) {
        tickersToQuote.add(ticker.trim().toUpperCase());
      }
    }
  }

  const prices: Record<string, number> = {};
  await Promise.all(
    Array.from(tickersToQuote).map(async (ticker) => {
      try {
        const quote = await deps.fetchQuote(ticker);
        if (typeof quote.price === 'number' && Number.isFinite(quote.price) && quote.price > 0) {
          prices[ticker] = quote.price;
        }
      } catch (err) {
        console.warn(`Quote fetch failed for ${ticker}; using fallback:`, err instanceof Error ? err.message : err);
      }
    }),
  );

  const splitFactors: Record<string, number> = {};
  if (prevSnapshot) {
    const splitCandidates: string[] = [];
    for (const [ticker, currShares] of sharesByTicker.entries()) {
      const prevShares = prevSnapshot.positions[ticker]?.shares ?? 0;
      if (prevShares > 0 && currShares > 0 && Math.abs(currShares - prevShares) > SHARE_EPSILON) {
        splitCandidates.push(ticker);
      }
    }

    await Promise.all(
      splitCandidates.map(async (ticker) => {
        try {
          const factor = await deps.fetchSplitFactor(ticker, prevSnapshot.date, targetDate);
          if (typeof factor === 'number' && Number.isFinite(factor) && factor > 0 && factor !== 1) {
            splitFactors[ticker] = factor;
          }
        } catch (err) {
          console.warn(`Split lookup failed for ${ticker}:`, err instanceof Error ? err.message : err);
        }
      }),
    );
  }

  const metrics = computeSnapshotMetrics({
    prevSnapshot,
    holdings: activeHoldings,
    prices,
    cashBalance,
    splitFactors,
  });

  const snapshot: PortfolioSnapshot = {
    date: targetDate,
    totalValue: metrics.totalValue,
    stockValue: metrics.stockValue,
    costBasis: metrics.costBasis,
    cashBalance: metrics.cashBalance,
    netFlow: metrics.netFlow,
    dailyReturn: metrics.dailyReturn,
    trades: metrics.trades,
    positions: metrics.positions,
    source,
    snaptradeSynced,
    updatedAt: new Date().toISOString(),
  };

  await deps.saveSnapshot(uid, snapshot);
  return { status: 'captured', snapshot };
}

export async function runDailySnapshotCron(
  deps: SnapshotDeps,
  options?: { force?: boolean; now?: Date },
): Promise<CronRunResult> {
  const force = Boolean(options?.force);
  const now = options?.now ?? new Date();
  const todayNY = formatNewYorkDate(now);
  const latestTradingDate = await resolveLatestTradingDate(deps.fetchQuote);

  if (latestTradingDate !== todayNY && !force) {
    return {
      date: todayNY,
      skipped: true,
      reason: 'market_closed',
      processed: 0,
      skippedUsers: 0,
      errors: [],
    };
  }

  // Always write to the exchange trading date even when forced on a weekend/holiday.
  const targetDate = latestTradingDate;
  const uids = await deps.listUserIds();
  let processed = 0;
  let skippedUsers = 0;
  const errors: CronRunError[] = [];

  for (const uid of uids) {
    try {
      const result = await captureUserSnapshot(deps, uid, targetDate, 'eod');
      if (result.status === 'captured') {
        processed += 1;
      } else {
        skippedUsers += 1;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Snapshot capture failed for user ${uid}:`, message);
      errors.push({ uid, error: message });
    }
  }

  return {
    date: targetDate,
    skipped: false,
    processed,
    skippedUsers,
    errors,
  };
}

function addUtcDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export interface RawSnaptradePosition {
  symbol?: { symbol?: { symbol?: string; raw_symbol?: string } };
  units?: number | null;
  average_purchase_price?: number | null;
  price?: number | null;
}

/**
 * Normalizes SnapTrade position symbols (`BRK/B` -> `BRK-B`) and aggregates
 * share counts and weighted-average cost basis across accounts.
 */
export function normalizeSnaptradePositions(
  positionsByAccount: RawSnaptradePosition[][],
): Holding[] {
  const positionMap = new Map<string, { shares: number; weightedCost: number }>();

  for (const positions of positionsByAccount) {
    for (const pos of positions) {
      const ticker = (pos.symbol?.symbol?.raw_symbol ?? pos.symbol?.symbol?.symbol ?? '')
        .trim()
        .toUpperCase()
        .replace(/\//g, '-');
      if (!ticker || !pos.units || !Number.isFinite(pos.units) || pos.units <= 0) continue;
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
  }

  return Array.from(positionMap.entries()).map(([ticker, { shares, weightedCost }]) => ({
    ticker,
    shares,
    averagePrice: weightedCost / shares,
  }));
}

export function createProductionSnapshotDeps(db: Firestore): SnapshotDeps {
  const yahooFinance = new YahooFinance();

  return {
    async listUserIds() {
      const refs = await db.collection('users').listDocuments();
      return refs.map((ref) => ref.id);
    },

    async getHoldings(uid) {
      const snap = await db.collection('users').doc(uid).collection('holdings').get();
      return snap.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          ticker: String(data.ticker ?? docSnap.id).trim().toUpperCase(),
          shares: Number(data.shares ?? 0),
          averagePrice: Number(data.averagePrice ?? 0),
        };
      });
    },

    async replaceHoldings(uid, holdings) {
      const holdingsCol = db.collection('users').doc(uid).collection('holdings');
      const existingSnap = await holdingsCol.get();
      const nextByDocId = new Map<string, Holding>();

      for (const holding of holdings) {
        const ticker = holding.ticker?.trim().toUpperCase();
        if (!ticker || !Number.isFinite(holding.shares) || holding.shares <= 0) {
          continue;
        }
        const docId = ticker.replace(/\//g, '-');
        nextByDocId.set(docId, {
          ticker,
          shares: holding.shares,
          averagePrice: Number.isFinite(holding.averagePrice) ? holding.averagePrice : 0,
        });
      }

      const ops: Array<(batch: WriteBatch) => void> = [];
      for (const existingDoc of existingSnap.docs) {
        if (!nextByDocId.has(existingDoc.id)) {
          ops.push((batch) => batch.delete(existingDoc.ref));
        }
      }
      for (const [docId, holding] of nextByDocId.entries()) {
        ops.push((batch) => batch.set(holdingsCol.doc(docId), holding));
      }

      for (let i = 0; i < ops.length; i += 500) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + 500)) {
          op(batch);
        }
        await batch.commit();
      }
    },

    async getCashBalance(uid) {
      const snap = await db.collection('users').doc(uid).collection('settings').doc('portfolio').get();
      const raw = snap.data()?.cashBalance;
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    },

    async getSnaptradeSettings(uid) {
      const snap = await db.collection('users').doc(uid).collection('settings').doc('snaptrade').get();
      return snap.exists ? (snap.data() as SnaptradeSettings) : null;
    },

    async updateSnaptradeLastSynced(uid, syncedAt) {
      await db.collection('users').doc(uid).collection('settings').doc('snaptrade').set(
        { lastSyncedAt: syncedAt },
        { merge: true },
      );
    },

    async fetchSnaptradePositions(settings) {
      const { clientId, consumerKey, snaptradeUserId, userSecret, accounts } = settings;
      if (!clientId || !consumerKey || !snaptradeUserId || !userSecret) {
        throw new Error('Incomplete SnapTrade credentials');
      }
      if (!accounts?.length) {
        return [];
      }

      const client = new Snaptrade({ clientId, consumerKey });
      const positionsByAccount: RawSnaptradePosition[][] = [];

      for (const account of accounts) {
        const response = await client.accountInformation.getUserAccountPositions({
          accountId: account.id,
          userId: snaptradeUserId,
          userSecret,
        });
        positionsByAccount.push((response.data ?? []) as RawSnaptradePosition[]);
      }

      return normalizeSnaptradePositions(positionsByAccount);
    },

    async getSnapshotByDate(uid, date) {
      const snap = await db.collection('users').doc(uid).collection('snapshots').doc(date).get();
      return snap.exists ? (snap.data() as PortfolioSnapshot) : null;
    },

    async getLatestSnapshotBefore(uid, targetDate) {
      const snap = await db
        .collection('users')
        .doc(uid)
        .collection('snapshots')
        .where('date', '<', targetDate)
        .orderBy('date', 'desc')
        .limit(1)
        .get();
      if (snap.empty) return null;
      return snap.docs[0].data() as PortfolioSnapshot;
    },

    async saveSnapshot(uid, snapshot) {
      await db.collection('users').doc(uid).collection('snapshots').doc(snapshot.date).set(snapshot);
    },

    async fetchQuote(ticker) {
      const quote = await yahooFinance.quote(ticker);
      const rawPrice = quote?.regularMarketPrice;
      const price = typeof rawPrice === 'number' && Number.isFinite(rawPrice) ? rawPrice : NaN;
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error(`No valid market price for ${ticker}`);
      }
      const rawTime = quote?.regularMarketTime;
      const regularMarketTime =
        rawTime instanceof Date && !Number.isNaN(rawTime.getTime()) ? rawTime : null;
      return { price, regularMarketTime };
    },

    async fetchSplitFactor(ticker, prevDate, targetDate) {
      try {
        const nextDay = addUtcDays(targetDate, 1);
        const chart = await yahooFinance.chart(ticker, {
          period1: prevDate,
          period2: nextDay,
          events: 'split',
        });
        return computeSplitFactorFromEvents(chart?.events?.splits ?? [], prevDate, targetDate);
      } catch {
        return 1;
      }
    },
  };
}
