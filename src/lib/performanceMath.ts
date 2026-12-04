import type {
  BenchmarkPoint,
  BenchmarkRange,
  PortfolioSnapshot,
  SnapshotTrade,
} from '../types';

export interface ChartDataPoint {
  date: string;
  portfolioPct: number;
  spyPct: number | null;
  qqqPct: number | null;
  totalValue: number;
  costBasis: number;
  trades: SnapshotTrade[];
  tradeKind: 'buy' | 'sell' | 'both' | null;
}

export interface PeriodSummary {
  periodReturnPct: number;
  spyReturnPct: number | null;
  qqqReturnPct: number | null;
  alphaVsSpy: number | null;
  alphaVsQqq: number | null;
  maxDrawdownPct: number;
  recordedDays: number;
  anchorDate: string | null;
}

const RANGE_LOOKBACK_DAYS: Record<Exclude<BenchmarkRange, 'YTD'>, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
  '5Y': 1825,
};

const NY_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getWindowCutoffDate(range: BenchmarkRange, now: Date): string {
  const [year, month, day] = NY_DATE_FORMATTER.format(now).split('-').map(Number);
  if (range === 'YTD') {
    return `${year}-01-01`;
  }
  const days = RANGE_LOOKBACK_DAYS[range];
  const cutoff = new Date(Date.UTC(year, month - 1, day - days));
  return cutoff.toISOString().slice(0, 10);
}

function classifyTrades(trades: SnapshotTrade[]): 'buy' | 'sell' | 'both' | null {
  if (!trades || trades.length === 0) return null;
  let hasBuy = false;
  let hasSell = false;
  for (const trade of trades) {
    if (trade.side === 'buy') hasBuy = true;
    else if (trade.side === 'sell') hasSell = true;
    if (hasBuy && hasSell) return 'both';
  }
  if (hasBuy) return 'buy';
  if (hasSell) return 'sell';
  return null;
}

function sortValidBenchmarkPoints(points: BenchmarkPoint[] | undefined): BenchmarkPoint[] {
  if (!points || points.length === 0) return [];
  return points
    .filter((p) => typeof p.date === 'string' && typeof p.close === 'number' && Number.isFinite(p.close))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
}

function findCarryForwardClose(sortedPoints: BenchmarkPoint[], targetDate: string): number | null {
  let lo = 0;
  let hi = sortedPoints.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedPoints[mid].date <= targetDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? sortedPoints[best].close : null;
}

function computeBenchmarkPct(
  sortedPoints: BenchmarkPoint[],
  anchorClose: number | null,
  targetDate: string,
): number | null {
  if (anchorClose === null || !Number.isFinite(anchorClose) || anchorClose <= 0) {
    return null;
  }
  const close = findCarryForwardClose(sortedPoints, targetDate);
  if (close === null || !Number.isFinite(close) || close <= 0) {
    return null;
  }
  return (close / anchorClose - 1) * 100;
}

export function buildPerformanceSeries(
  snapshots: PortfolioSnapshot[],
  benchmarks: { spy: BenchmarkPoint[]; qqq: BenchmarkPoint[] } | null,
  range: BenchmarkRange,
  now: Date = new Date(),
): { points: ChartDataPoint[]; summary: PeriodSummary } {
  const cutoffDate = getWindowCutoffDate(range, now);
  const filtered = snapshots
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((s) => s.date >= cutoffDate);

  if (filtered.length === 0) {
    return {
      points: [],
      summary: {
        periodReturnPct: 0,
        spyReturnPct: null,
        qqqReturnPct: null,
        alphaVsSpy: null,
        alphaVsQqq: null,
        maxDrawdownPct: 0,
        recordedDays: 0,
        anchorDate: null,
      },
    };
  }

  const spyPoints = sortValidBenchmarkPoints(benchmarks?.spy);
  const qqqPoints = sortValidBenchmarkPoints(benchmarks?.qqq);
  const anchorDate = filtered[0].date;

  const rawSpyAnchor = benchmarks ? findCarryForwardClose(spyPoints, anchorDate) : null;
  const rawQqqAnchor = benchmarks ? findCarryForwardClose(qqqPoints, anchorDate) : null;
  const spyAnchor = rawSpyAnchor !== null && rawSpyAnchor > 0 ? rawSpyAnchor : null;
  const qqqAnchor = rawQqqAnchor !== null && rawQqqAnchor > 0 ? rawQqqAnchor : null;

  let cumFactor = 1;
  let peakFactor = 1;
  let maxDrawdownPct = 0;

  const points: ChartDataPoint[] = filtered.map((snapshot, idx) => {
    if (idx >= 1) {
      const dailyReturn = Number.isFinite(snapshot.dailyReturn) ? snapshot.dailyReturn : 0;
      cumFactor *= 1 + dailyReturn;
    }

    if (cumFactor > peakFactor) {
      peakFactor = cumFactor;
    }
    const drawdownPct = peakFactor > 0 ? (cumFactor / peakFactor - 1) * 100 : 0;
    if (drawdownPct < maxDrawdownPct) {
      maxDrawdownPct = drawdownPct;
    }

    const trades = snapshot.trades ?? [];
    return {
      date: snapshot.date,
      portfolioPct: (cumFactor - 1) * 100,
      spyPct: computeBenchmarkPct(spyPoints, spyAnchor, snapshot.date),
      qqqPct: computeBenchmarkPct(qqqPoints, qqqAnchor, snapshot.date),
      totalValue: snapshot.totalValue,
      costBasis: snapshot.costBasis,
      trades,
      tradeKind: classifyTrades(trades),
    };
  });

  const last = points[points.length - 1];
  const periodReturnPct = last.portfolioPct;
  const spyReturnPct = last.spyPct;
  const qqqReturnPct = last.qqqPct;

  return {
    points,
    summary: {
      periodReturnPct,
      spyReturnPct,
      qqqReturnPct,
      alphaVsSpy: spyReturnPct !== null ? periodReturnPct - spyReturnPct : null,
      alphaVsQqq: qqqReturnPct !== null ? periodReturnPct - qqqReturnPct : null,
      maxDrawdownPct,
      recordedDays: points.length,
      anchorDate,
    },
  };
}
