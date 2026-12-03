import type {
  PortfolioSnapshot,
  SnapshotPosition,
  SnapshotTrade,
} from '../src/types.ts';

export const SHARE_EPSILON = 1e-4;

export interface SnapshotHoldingInput {
  ticker: string;
  shares: number;
  averagePrice: number;
}

export interface ComputeSnapshotInput {
  prevSnapshot: PortfolioSnapshot | null;
  holdings: SnapshotHoldingInput[];
  prices: Record<string, number>;
  cashBalance: number;
  splitFactors?: Record<string, number>;
}

export interface ComputeSnapshotResult {
  totalValue: number;
  stockValue: number;
  costBasis: number;
  cashBalance: number;
  netFlow: number;
  dailyReturn: number;
  trades: SnapshotTrade[];
  positions: Record<string, SnapshotPosition>;
}

function getSplitFactor(splitFactors: Record<string, number> | undefined, ticker: string): number {
  const raw = splitFactors?.[ticker];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function resolveTickerPrice(
  ticker: string,
  prices: Record<string, number>,
  prevPos: SnapshotPosition | undefined,
  splitFactor: number,
  fallbackAvgCost?: number,
): number {
  const marketPrice = prices[ticker];
  if (typeof marketPrice === 'number' && Number.isFinite(marketPrice)) {
    return marketPrice;
  }
  if (prevPos && Number.isFinite(prevPos.price)) {
    return prevPos.price / splitFactor;
  }
  return typeof fallbackAvgCost === 'number' && Number.isFinite(fallbackAvgCost)
    ? fallbackAvgCost
    : 0;
}

/**
 * Computes portfolio totals, split-adjusted share diffs (trades), external net flow,
 * and Time-Weighted daily return relative to the prior snapshot.
 */
export function computeSnapshotMetrics(input: ComputeSnapshotInput): ComputeSnapshotResult {
  const { prevSnapshot, holdings, prices, cashBalance, splitFactors } = input;

  const positions: Record<string, SnapshotPosition> = {};
  let stockValue = 0;
  let costBasis = 0;

  for (const holding of holdings) {
    if (!Number.isFinite(holding.shares) || holding.shares <= 0) {
      continue;
    }
    const splitFactor = getSplitFactor(splitFactors, holding.ticker);
    const prevPos = prevSnapshot?.positions[holding.ticker];
    const price = resolveTickerPrice(
      holding.ticker,
      prices,
      prevPos,
      splitFactor,
      holding.averagePrice,
    );

    positions[holding.ticker] = {
      shares: holding.shares,
      price,
      avgCost: holding.averagePrice,
    };
    stockValue += holding.shares * price;
    costBasis += holding.shares * holding.averagePrice;
  }

  const totalValue = stockValue + cashBalance;

  if (!prevSnapshot) {
    return {
      totalValue,
      stockValue,
      costBasis,
      cashBalance,
      netFlow: 0,
      dailyReturn: 0,
      trades: [],
      positions,
    };
  }

  const allTickers = new Set<string>([
    ...Object.keys(prevSnapshot.positions),
    ...Object.keys(positions),
  ]);

  const trades: SnapshotTrade[] = [];
  let equityFlow = 0;

  for (const ticker of allTickers) {
    const prevPos = prevSnapshot.positions[ticker];
    const currPos = positions[ticker];
    const splitFactor = getSplitFactor(splitFactors, ticker);
    const adjPrevShares = prevPos ? prevPos.shares * splitFactor : 0;
    const currShares = currPos ? currPos.shares : 0;
    const delta = currShares - adjPrevShares;

    if (Math.abs(delta) <= SHARE_EPSILON) {
      continue;
    }

    const price = currPos
      ? currPos.price
      : resolveTickerPrice(ticker, prices, prevPos, splitFactor);

    equityFlow += delta * price;
    trades.push({
      ticker,
      side: delta > 0 ? 'buy' : 'sell',
      sharesDelta: Math.abs(delta),
      price,
    });
  }

  trades.sort((a, b) => a.ticker.localeCompare(b.ticker));

  const netFlow = equityFlow + (cashBalance - prevSnapshot.cashBalance);
  const dailyReturn =
    prevSnapshot.totalValue > 0
      ? (totalValue - netFlow) / prevSnapshot.totalValue - 1
      : 0;

  return {
    totalValue,
    stockValue,
    costBasis,
    cashBalance,
    netFlow,
    dailyReturn,
    trades,
    positions,
  };
}
