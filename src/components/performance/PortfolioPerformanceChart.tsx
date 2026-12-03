import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DotItemDotProps } from 'recharts/types/util/types';
import { Calendar, RefreshCw, TrendingUp } from 'lucide-react';
import { usePrivacy, HIDDEN } from '../../contexts/PrivacyContext';
import { buildPerformanceSeries, type ChartDataPoint } from '../../lib/performanceMath';
import { cn } from '../../lib/utils';
import { fetchBenchmarks } from '../../services/stockService';
import type { BenchmarkPoint, BenchmarkRange, PortfolioSnapshot } from '../../types';

export interface PortfolioPerformanceChartProps {
  snapshots: PortfolioSnapshot[];
  isLoading: boolean;
  isCapturing: boolean;
  onCaptureSnapshot: () => Promise<void>;
}

type ChartMode = 'return' | 'value';

const RANGES: BenchmarkRange[] = ['1M', '3M', '6M', 'YTD', '1Y', '5Y'];

const COLOR_PORTFOLIO = '#a78bfa';
const COLOR_SPY = '#60a5fa';
const COLOR_QQQ = '#2dd4bf';
const COLOR_COST_BASIS = '#52525b';
const COLOR_BUY = '#34d399';
const COLOR_SELL = '#fb7185';
const COLOR_BOTH = '#fbbf24';

function fmtDateFull(dateStr: string): string {
  return new Date(`${dateStr}T00:00:00Z`).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function fmtAxisDate(dateStr: string, longSpan: boolean): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString(undefined, {
    timeZone: 'UTC',
    month: 'short',
    ...(longSpan ? { year: '2-digit' } : { day: 'numeric' }),
  });
}

function getSpanDays(startDate: string, endDate: string): number {
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.max(0, Math.round((endMs - startMs) / 86_400_000));
}

function getXAxisTicks(points: ChartDataPoint[], maxTicks = 6): string[] {
  if (points.length <= maxTicks) return points.map((p) => p.date);
  const ticks: string[] = [];
  const step = (points.length - 1) / (maxTicks - 1);
  for (let i = 0; i < maxTicks; i++) {
    const idx = Math.round(i * step);
    const date = points[idx]?.date;
    if (date && ticks[ticks.length - 1] !== date) {
      ticks.push(date);
    }
  }
  return ticks;
}

function fmtSignedPct(v: number): string {
  const normalized = Math.abs(v) < 0.005 ? 0 : v;
  return `${normalized >= 0 ? '+' : ''}${normalized.toFixed(2)}%`;
}

function fmtMaxDrawdown(v: number): string {
  if (Math.abs(v) < 0.005) return '0.00%';
  return `${v.toFixed(2)}%`;
}

function getLatestBenchmarkDate(points: BenchmarkPoint[]): string | null {
  if (points.length === 0) return null;
  return points.reduce((max, p) => (p.date > max ? p.date : max), points[0].date);
}

function isBenchmarksBehindSnapshot(
  benchmarks: { spy: BenchmarkPoint[]; qqq: BenchmarkPoint[] },
  latestSnapshotDate: string | null,
): boolean {
  if (!latestSnapshotDate) return false;
  const latestSpy = getLatestBenchmarkDate(benchmarks.spy);
  const latestQqq = getLatestBenchmarkDate(benchmarks.qqq);
  return (
    latestSpy === null ||
    latestSpy < latestSnapshotDate ||
    latestQqq === null ||
    latestQqq < latestSnapshotDate
  );
}

function fmtPctAxis(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return `${normalized > 0 ? '+' : ''}${normalized}%`;
}

function fmtCurrency(v: number): string {
  const abs = Math.abs(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${v < 0 ? '−' : ''}$${abs}`;
}

function fmtSignedCurrency(v: number): string {
  const abs = Math.abs(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${v >= 0 ? '+' : '−'}$${abs}`;
}

function fmtValueAxis(v: number, isHidden: boolean): string {
  if (isHidden) return HIDDEN;
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (abs >= 1_000_000) {
    return `${sign}$${Number((abs / 1_000_000).toFixed(2))}M`;
  }
  if (abs >= 1_000) {
    const decimals = abs < 100_000 ? 1 : 0;
    return `${sign}$${Number((abs / 1_000).toFixed(decimals))}k`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtShares(shares: number): string {
  return shares.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function renderTradeDot(props: DotItemDotProps): ReactNode {
  const { cx, cy, index, payload } = props;
  if (cx == null || cy == null || Number.isNaN(cx) || Number.isNaN(cy)) {
    return null;
  }
  const point = payload as ChartDataPoint | undefined;
  const kind = point?.tradeKind;
  if (!kind) return null;

  const key = `trade-dot-${point.date}-${index}`;
  if (kind === 'buy') {
    return (
      <polygon
        key={key}
        points={`${cx},${cy - 6} ${cx - 5.5},${cy + 4.5} ${cx + 5.5},${cy + 4.5}`}
        fill={COLOR_BUY}
        stroke="#09090b"
        strokeWidth={1.5}
      />
    );
  }
  if (kind === 'sell') {
    return (
      <polygon
        key={key}
        points={`${cx},${cy + 6} ${cx - 5.5},${cy - 4.5} ${cx + 5.5},${cy - 4.5}`}
        fill={COLOR_SELL}
        stroke="#09090b"
        strokeWidth={1.5}
      />
    );
  }
  return (
    <polygon
      key={key}
      points={`${cx},${cy - 6} ${cx + 6},${cy} ${cx},${cy + 6} ${cx - 6},${cy}`}
      fill={COLOR_BOTH}
      stroke="#09090b"
      strokeWidth={1.5}
    />
  );
}

function ChartXTick({
  x = 0,
  y = 0,
  payload,
  longSpan,
}: {
  x?: number | string;
  y?: number | string;
  payload?: { value: string };
  longSpan: boolean;
}) {
  if (!payload?.value) return null;
  return (
    <text
      x={x}
      y={Number(y) + 12}
      textAnchor="middle"
      fontSize={10}
      fontWeight={600}
      fill="#71717a"
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      {fmtAxisDate(payload.value, longSpan)}
    </text>
  );
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: { payload?: ChartDataPoint }[];
  mode: ChartMode;
  showSpy: boolean;
  showQqq: boolean;
  isHidden: boolean;
}

function ChartTooltipContent({
  active,
  payload,
  mode,
  showSpy,
  showQqq,
  isHidden,
}: CustomTooltipProps) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const unrealizedGain = point.totalValue - point.costBasis;
  const alphaVsSpy = point.spyPct !== null ? point.portfolioPct - point.spyPct : null;

  return (
    <div className="bg-zinc-900/95 backdrop-blur-sm border border-zinc-700 rounded-lg px-3 py-2.5 text-xs shadow-xl min-w-[195px]">
      <div className="font-bold text-white mb-2 tabular-nums">{fmtDateFull(point.date)}</div>

      {mode === 'return' ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_PORTFOLIO }} />
              Portfolio
            </span>
            <span
              className={cn(
                'font-bold tabular-nums',
                point.portfolioPct >= 0 ? 'text-emerald-400' : 'text-rose-400',
              )}
            >
              {fmtSignedPct(point.portfolioPct)}
            </span>
          </div>

          {showSpy && point.spyPct !== null && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-zinc-400">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_SPY }} />
                SPY
              </span>
              <span className="font-semibold text-zinc-200 tabular-nums">
                {fmtSignedPct(point.spyPct)}
              </span>
            </div>
          )}

          {showQqq && point.qqqPct !== null && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-zinc-400">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_QQQ }} />
                QQQ
              </span>
              <span className="font-semibold text-zinc-200 tabular-nums">
                {fmtSignedPct(point.qqqPct)}
              </span>
            </div>
          )}

          {showSpy && alphaVsSpy !== null && (
            <div className="flex items-center justify-between gap-4 pt-1 mt-0.5 border-t border-zinc-800">
              <span className="text-zinc-500">Alpha vs SPY</span>
              <span
                className={cn(
                  'font-bold tabular-nums',
                  alphaVsSpy >= 0 ? 'text-emerald-400' : 'text-rose-400',
                )}
              >
                {fmtSignedPct(alphaVsSpy)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_PORTFOLIO }} />
              Total Value
            </span>
            <span className="font-bold text-white tabular-nums">
              {isHidden ? HIDDEN : fmtCurrency(point.totalValue)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-zinc-400">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_COST_BASIS }} />
              Cost Basis
            </span>
            <span className="font-semibold text-zinc-300 tabular-nums">
              {isHidden ? HIDDEN : fmtCurrency(point.costBasis)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 pt-1 mt-0.5 border-t border-zinc-800">
            <span className="text-zinc-500">Unrealized Gain</span>
            <span
              className={cn(
                'font-bold tabular-nums',
                isHidden ? 'text-zinc-300' : unrealizedGain >= 0 ? 'text-emerald-400' : 'text-rose-400',
              )}
            >
              {isHidden ? HIDDEN : fmtSignedCurrency(unrealizedGain)}
            </span>
          </div>
        </div>
      )}

      {point.trades.length > 0 && (
        <>
          <div className="border-t border-zinc-800 my-2" />
          <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
            Trades
          </div>
          <div className="flex flex-col gap-0.5">
            {point.trades.map((trade, idx) => {
              const isBuy = trade.side === 'buy';
              const deltaText = isHidden
                ? HIDDEN
                : `${isBuy ? '+' : '-'}${fmtShares(trade.sharesDelta)}`;
              return (
                <div
                  key={`${trade.ticker}-${trade.side}-${idx}`}
                  className="flex items-center justify-between gap-3 tabular-nums"
                >
                  <span className={cn('font-bold', isBuy ? 'text-emerald-400' : 'text-rose-400')}>
                    {isBuy ? 'BUY' : 'SELL'} {deltaText} {trade.ticker}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function SummaryMetric({
  label,
  value,
  suffix,
  sub,
  tone,
}: {
  label: string;
  value: string;
  suffix?: string;
  sub?: string;
  tone: 'positive' | 'negative' | 'neutral';
}) {
  const color =
    tone === 'positive'
      ? 'text-emerald-400'
      : tone === 'negative'
      ? 'text-rose-400'
      : 'text-zinc-400';

  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 truncate">
        {label}
      </div>
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className={cn('text-lg sm:text-xl font-bold tracking-tight tabular-nums', color)}>
          {value}
        </span>
        {suffix && (
          <span className="text-[11px] font-medium text-zinc-500">{suffix}</span>
        )}
      </div>
      {sub && (
        <div className="text-[10px] text-zinc-500 tabular-nums truncate">{sub}</div>
      )}
    </div>
  );
}

function SeriesTogglePill({
  label,
  color,
  active,
  disabled,
  title,
  icon,
  onClick,
}: {
  label: string;
  color: string;
  active: boolean;
  disabled?: boolean;
  title?: string;
  icon?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[10px] font-bold uppercase tracking-widest transition-all select-none',
        disabled && 'opacity-40 cursor-not-allowed',
        active && !disabled
          ? 'bg-zinc-800 border-zinc-700 text-zinc-100'
          : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-700',
      )}
    >
      {icon ?? (
        <span
          className="w-2 h-2 rounded-full shrink-0 transition-opacity"
          style={{ backgroundColor: color, opacity: active ? 1 : 0.35 }}
        />
      )}
      <span>{label}</span>
    </button>
  );
}

export default function PortfolioPerformanceChart({
  snapshots,
  isLoading,
  isCapturing,
  onCaptureSnapshot,
}: PortfolioPerformanceChartProps) {
  const isHidden = usePrivacy();
  const [range, setRange] = useState<BenchmarkRange>('1M');
  const [mode, setMode] = useState<ChartMode>('return');
  const [showSpy, setShowSpy] = useState(true);
  const [showQqq, setShowQqq] = useState(true);
  const [showTrades, setShowTrades] = useState(true);

  const [benchmarksState, setBenchmarksState] = useState<{
    range: BenchmarkRange;
    data: { spy: BenchmarkPoint[]; qqq: BenchmarkPoint[] };
  } | null>(null);
  const [benchmarksLoading, setBenchmarksLoading] = useState(false);
  const [benchmarksError, setBenchmarksError] = useState(false);
  const [benchmarkRetry, setBenchmarkRetry] = useState(0);
  const forcedRefreshKeysRef = useRef<Set<string>>(new Set());
  const handledRetryRef = useRef(0);

  const hasMultipleSnapshots = snapshots.length >= 2;
  const latestSnapshotDate = useMemo(() => {
    if (snapshots.length === 0) return null;
    return snapshots.reduce((max, s) => (s.date > max ? s.date : max), snapshots[0].date);
  }, [snapshots]);

  useEffect(() => {
    if (!hasMultipleSnapshots) {
      setBenchmarksLoading(false);
      setBenchmarksError(false);
      return;
    }

    let cancelled = false;
    const isManualRetry = benchmarkRetry > handledRetryRef.current;
    setBenchmarksLoading(true);
    setBenchmarksError(false);

    (async () => {
      try {
        let res = await fetchBenchmarks(range, { forceRefresh: isManualRetry });
        if (cancelled) return;

        if (latestSnapshotDate && isManualRetry) {
          forcedRefreshKeysRef.current.add(`${range}:${latestSnapshotDate}`);
        } else if (
          !isManualRetry &&
          latestSnapshotDate &&
          isBenchmarksBehindSnapshot(res, latestSnapshotDate)
        ) {
          const refreshKey = `${range}:${latestSnapshotDate}`;
          if (!forcedRefreshKeysRef.current.has(refreshKey)) {
            forcedRefreshKeysRef.current.add(refreshKey);
            res = await fetchBenchmarks(range, { forceRefresh: true });
            if (cancelled) return;
          }
        }

        handledRetryRef.current = benchmarkRetry;
        setBenchmarksState({
          range,
          data: { spy: res.spy, qqq: res.qqq },
        });
        setBenchmarksLoading(false);
      } catch {
        if (cancelled) return;
        handledRetryRef.current = benchmarkRetry;
        setBenchmarksState(null);
        setBenchmarksError(true);
        setBenchmarksLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [range, hasMultipleSnapshots, latestSnapshotDate, benchmarkRetry]);

  const activeBenchmarks = benchmarksState?.range === range ? benchmarksState.data : null;

  const { points, summary } = useMemo(
    () => buildPerformanceSeries(snapshots, activeBenchmarks, range),
    [snapshots, activeBenchmarks, range],
  );

  const earliestSnapshotDate = useMemo(() => {
    if (snapshots.length === 0) return null;
    return snapshots.reduce((min, s) => (s.date < min ? s.date : min), snapshots[0].date);
  }, [snapshots]);

  const suggestedWiderRange = useMemo(() => {
    if (snapshots.length < 2 || points.length >= 2) return null;
    return RANGES.find((r) => buildPerformanceSeries(snapshots, null, r).points.length >= 2) ?? null;
  }, [snapshots, points.length]);

  const xTicks = useMemo(() => getXAxisTicks(points), [points]);
  const longSpan = useMemo(() => {
    if (points.length < 2) return false;
    return getSpanDays(points[0].date, points[points.length - 1].date) >= 240;
  }, [points]);

  // 1. Loading skeleton
  if (isLoading) {
    return (
      <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800 flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-col gap-2">
            <div className="h-6 w-52 bg-zinc-800 rounded animate-pulse" />
            <div className="h-3.5 w-40 bg-zinc-800/70 rounded animate-pulse" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-7 w-36 bg-zinc-800 rounded-lg animate-pulse" />
            <div className="h-7 w-48 bg-zinc-800 rounded-lg animate-pulse" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3.5 border-y border-zinc-800/80">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <div className="h-2.5 w-20 bg-zinc-800 rounded animate-pulse" />
              <div className="h-6 w-24 bg-zinc-800 rounded animate-pulse" />
            </div>
          ))}
        </div>
        <div className="h-[280px] w-full bg-zinc-800/50 rounded-lg animate-pulse" />
      </div>
    );
  }

  // 2. Empty state (0 snapshots)
  if (snapshots.length === 0) {
    return (
      <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold italic text-white">Portfolio Performance</h2>
            <p className="text-xs text-zinc-500 mt-0.5">vs. Benchmarks · Daily EOD Snapshots</p>
          </div>
        </div>

        <div className="min-h-[240px] flex flex-col items-center justify-center text-center px-4 py-8 rounded-xl bg-zinc-950/40 border border-zinc-800/70 gap-4">
          <div className="w-12 h-12 rounded-2xl bg-zinc-800/80 border border-zinc-700/60 flex items-center justify-center">
            <TrendingUp className="w-6 h-6 text-violet-400" />
          </div>
          <div className="max-w-md flex flex-col gap-1.5">
            <h3 className="text-sm font-bold text-white">Start tracking daily performance</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              StockPulse records an authoritative End-of-Day snapshot every US market trading day to measure your
              time-weighted return against SPY and QQQ and highlight your buy and sell days.
            </p>
          </div>
          <button
            type="button"
            onClick={onCaptureSnapshot}
            disabled={isCapturing}
            className="inline-flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold uppercase tracking-widest transition-all"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isCapturing && 'animate-spin')} />
            {isCapturing ? 'Capturing...' : 'Capture First Snapshot'}
          </button>
        </div>
      </div>
    );
  }

  // 3. Single-snapshot cold-start state
  if (snapshots.length === 1) {
    const dayOne = snapshots[0];
    return (
      <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold italic text-white">Portfolio Performance</h2>
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 bg-zinc-800 border border-zinc-700/60 px-2 py-0.5 rounded-full tabular-nums">
                Since {fmtDateFull(dayOne.date)} · 1d
              </span>
            </div>
            <p className="text-xs text-zinc-500 mt-0.5">vs. Benchmarks · Day 1 Baseline Recorded</p>
          </div>
        </div>

        <div className="min-h-[240px] flex flex-col items-center justify-center text-center px-4 py-8 rounded-xl bg-zinc-950/40 border border-zinc-800/70 gap-4">
          <div className="inline-flex items-center gap-5 px-5 py-3 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-left">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 flex items-center gap-1.5">
                <Calendar className="w-3 h-3 text-violet-400" />
                Day 1 Date
              </div>
              <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
                {fmtDateFull(dayOne.date)}
              </div>
            </div>
            <div className="w-px h-8 bg-zinc-800" />
            <div className="text-left">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Recorded Value
              </div>
              <div className="text-sm font-bold text-violet-400 mt-0.5 tabular-nums">
                {isHidden ? HIDDEN : fmtCurrency(dayOne.totalValue)}
              </div>
            </div>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed max-w-md">
            Your Day 1 baseline is anchored. The portfolio comparison curve against SPY and QQQ activates
            automatically after the next trading day&apos;s market close.
          </p>

          <button
            type="button"
            onClick={onCaptureSnapshot}
            disabled={isCapturing}
            className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold uppercase tracking-widest transition-all"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isCapturing && 'animate-spin')} />
            {isCapturing ? 'Refreshing...' : "Refresh Today's Snapshot"}
          </button>
        </div>
      </div>
    );
  }

  // 4. Multi-snapshot state (>= 2 snapshots)
  const hasPlotPoints = points.length >= 2;
  const spanBadgeText =
    hasPlotPoints && summary.anchorDate
      ? `Since ${fmtDateFull(summary.anchorDate)} · ${summary.recordedDays}d`
      : earliestSnapshotDate
      ? `Since ${fmtDateFull(earliestSnapshotDate)} · ${snapshots.length}d total`
      : null;

  const periodReturnTone =
    !hasPlotPoints
      ? 'neutral'
      : summary.periodReturnPct >= 0
      ? 'positive'
      : 'negative';

  const spyTone =
    !hasPlotPoints || summary.alphaVsSpy === null
      ? 'neutral'
      : summary.alphaVsSpy >= 0
      ? 'positive'
      : 'negative';

  const qqqTone =
    !hasPlotPoints || summary.alphaVsQqq === null
      ? 'neutral'
      : summary.alphaVsQqq >= 0
      ? 'positive'
      : 'negative';

  const drawdownTone =
    !hasPlotPoints || Math.abs(summary.maxDrawdownPct) < 0.005
      ? 'neutral'
      : 'negative';

  return (
    <div className="bg-zinc-900 rounded-xl p-5 sm:p-6 border border-zinc-800 flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold italic text-white">Portfolio Performance</h2>
            {spanBadgeText && (
              <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 bg-zinc-800/90 border border-zinc-700/60 px-2.5 py-0.5 rounded-full tabular-nums">
                {spanBadgeText}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            {mode === 'return'
              ? 'Time-weighted return vs. SPY & QQQ'
              : 'Portfolio market value vs. cost basis'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Mode toggle */}
          <div className="flex items-center bg-zinc-800 rounded-lg p-0.5">
            {(
              [
                { id: 'return', label: 'Return %' },
                { id: 'value', label: 'Value $' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={mode === opt.id}
                onClick={() => setMode(opt.id)}
                className={cn(
                  'px-3 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                  mode === opt.id ? 'bg-white text-zinc-900' : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Range pills */}
          <div className="flex items-center bg-zinc-800 rounded-lg p-0.5">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={range === r}
                onClick={() => setRange(r)}
                className={cn(
                  'px-2 sm:px-3 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                  range === r ? 'bg-white text-zinc-900' : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Period Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3.5 border-y border-zinc-800/80">
        <SummaryMetric
          label="Period Return"
          value={hasPlotPoints ? fmtSignedPct(summary.periodReturnPct) : '—'}
          sub={hasPlotPoints ? `${summary.recordedDays} trading days` : undefined}
          tone={periodReturnTone}
        />
        <SummaryMetric
          label="vs SPY"
          value={
            hasPlotPoints && summary.alphaVsSpy !== null
              ? fmtSignedPct(summary.alphaVsSpy)
              : benchmarksLoading && hasPlotPoints
              ? '...'
              : '—'
          }
          suffix={hasPlotPoints && summary.alphaVsSpy !== null ? 'alpha' : undefined}
          sub={
            hasPlotPoints && summary.spyReturnPct !== null
              ? `SPY ${fmtSignedPct(summary.spyReturnPct)}`
              : undefined
          }
          tone={spyTone}
        />
        <SummaryMetric
          label="vs QQQ"
          value={
            hasPlotPoints && summary.alphaVsQqq !== null
              ? fmtSignedPct(summary.alphaVsQqq)
              : benchmarksLoading && hasPlotPoints
              ? '...'
              : '—'
          }
          suffix={hasPlotPoints && summary.alphaVsQqq !== null ? 'alpha' : undefined}
          sub={
            hasPlotPoints && summary.qqqReturnPct !== null
              ? `QQQ ${fmtSignedPct(summary.qqqReturnPct)}`
              : undefined
          }
          tone={qqqTone}
        />
        <SummaryMetric
          label="Max Drawdown"
          value={hasPlotPoints ? fmtMaxDrawdown(summary.maxDrawdownPct) : '—'}
          sub={hasPlotPoints ? 'peak to trough' : undefined}
          tone={drawdownTone}
        />
      </div>

      {/* Series toggle bar + Snapshot Now */}
      {hasPlotPoints && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-700/80 bg-zinc-800/70 text-[10px] font-bold uppercase tracking-widest text-zinc-100 select-none">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COLOR_PORTFOLIO }} />
              <span>Portfolio</span>
            </div>

            {mode === 'return' ? (
              <>
                <SeriesTogglePill
                  label="SPY"
                  color={COLOR_SPY}
                  active={showSpy}
                  onClick={() => setShowSpy((v) => !v)}
                />
                <SeriesTogglePill
                  label="QQQ"
                  color={COLOR_QQQ}
                  active={showQqq}
                  onClick={() => setShowQqq((v) => !v)}
                />
              </>
            ) : (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-800 bg-zinc-900 text-[10px] font-bold uppercase tracking-widest text-zinc-400 select-none">
                <span className="w-3 border-t-2 border-dashed shrink-0" style={{ borderColor: COLOR_COST_BASIS }} />
                <span>Cost Basis</span>
              </div>
            )}

            <SeriesTogglePill
              label="Trades"
              color={COLOR_BUY}
              active={showTrades}
              icon={
                <span className="text-[9px] leading-none tracking-tighter" aria-hidden="true">
                  <span style={{ color: showTrades ? COLOR_BUY : '#52525b' }}>▲</span>
                  <span style={{ color: showTrades ? COLOR_SELL : '#52525b' }}>▼</span>
                </span>
              }
              onClick={() => setShowTrades((v) => !v)}
            />

            {showTrades && (
              <span className="hidden sm:inline-flex items-center gap-2 text-[10px] text-zinc-500 ml-0.5 select-none">
                <span><span style={{ color: COLOR_BUY }}>▲</span> Buy</span>
                <span><span style={{ color: COLOR_SELL }}>▼</span> Sell</span>
                <span><span style={{ color: COLOR_BOTH }}>◆</span> Both</span>
              </span>
            )}

            {mode === 'return' && benchmarksError && (
              <button
                type="button"
                onClick={() => setBenchmarkRetry((n) => n + 1)}
                className="text-[10px] text-zinc-500 hover:text-zinc-300 underline decoration-dotted transition-colors"
              >
                Benchmarks unavailable · Retry
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onCaptureSnapshot}
            disabled={isCapturing}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/80 disabled:opacity-50 text-zinc-200 text-[10px] font-bold uppercase tracking-widest transition-all"
          >
            <RefreshCw className={cn('w-3 h-3', isCapturing && 'animate-spin')} />
            {isCapturing ? 'Capturing...' : 'Snapshot Now'}
          </button>
        </div>
      )}

      {/* Chart or Partial-Range fallback */}
      {!hasPlotPoints ? (
        <div className="h-[280px] flex flex-col items-center justify-center text-center px-4 rounded-xl bg-zinc-950/40 border border-zinc-800/70 gap-3">
          <p className="text-sm font-semibold text-zinc-200">
            {points.length === 0
              ? `No snapshots recorded in the ${range} window`
              : `Only 1 snapshot recorded in the ${range} window (${fmtDateFull(points[0].date)})`}
          </p>
          <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
            At least 2 snapshots inside a range are needed to plot a curve. Select a wider range or capture a
            new snapshot.
          </p>
          <div className="flex items-center gap-2 flex-wrap justify-center mt-1">
            {suggestedWiderRange && (
              <button
                type="button"
                onClick={() => setRange(suggestedWiderRange)}
                className="px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold uppercase tracking-widest transition-all"
              >
                Switch to {suggestedWiderRange}
              </button>
            )}
            <button
              type="button"
              onClick={onCaptureSnapshot}
              disabled={isCapturing}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 disabled:opacity-50 text-zinc-200 text-[10px] font-bold uppercase tracking-widest transition-all"
            >
              <RefreshCw className={cn('w-3 h-3', isCapturing && 'animate-spin')} />
              {isCapturing ? 'Capturing...' : 'Snapshot Now'}
            </button>
          </div>
        </div>
      ) : (
        <div className="w-full min-h-[280px]">
          <ResponsiveContainer width="100%" height={280}>
            <ComposedChart data={points} margin={{ top: 10, right: 24, bottom: 4, left: 0 }}>
              <defs>
                <linearGradient id="portfolioValueGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={COLOR_PORTFOLIO} stopOpacity={0.25} />
                  <stop offset="95%" stopColor={COLOR_PORTFOLIO} stopOpacity={0} />
                </linearGradient>
              </defs>

              <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 6" />

              <XAxis
                dataKey="date"
                axisLine={false}
                tickLine={false}
                ticks={xTicks}
                tick={(props) => <ChartXTick {...props} longSpan={longSpan} />}
              />

              <YAxis
                axisLine={false}
                tickLine={false}
                width={mode === 'value' ? 58 : 52}
                domain={['auto', 'auto']}
                padding={{ top: 14, bottom: 14 }}
                tick={{ fontSize: 10, fill: '#71717a', style: { fontVariantNumeric: 'tabular-nums' } }}
                tickFormatter={(v: number) =>
                  mode === 'return' ? fmtPctAxis(v) : fmtValueAxis(v, isHidden)
                }
              />

              <Tooltip
                cursor={{ stroke: '#52525b', strokeWidth: 1 }}
                content={
                  <ChartTooltipContent
                    mode={mode}
                    showSpy={showSpy}
                    showQqq={showQqq}
                    isHidden={isHidden}
                  />
                }
              />

              {mode === 'return' ? (
                <>
                  <ReferenceLine y={0} stroke="#3f3f46" strokeDasharray="3 3" />
                  {showSpy && (
                    <Line
                      type="monotone"
                      dataKey="spyPct"
                      name="SPY"
                      stroke={COLOR_SPY}
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      activeDot={{ r: 3.5, fill: COLOR_SPY, stroke: '#09090b', strokeWidth: 1.5 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                  {showQqq && (
                    <Line
                      type="monotone"
                      dataKey="qqqPct"
                      name="QQQ"
                      stroke={COLOR_QQQ}
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      activeDot={{ r: 3.5, fill: COLOR_QQQ, stroke: '#09090b', strokeWidth: 1.5 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                  <Line
                    type="monotone"
                    dataKey="portfolioPct"
                    name="Portfolio"
                    stroke={COLOR_PORTFOLIO}
                    strokeWidth={2}
                    dot={showTrades ? renderTradeDot : false}
                    activeDot={{ r: 4, fill: COLOR_PORTFOLIO, stroke: '#09090b', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </>
              ) : (
                <>
                  <Line
                    type="monotone"
                    dataKey="costBasis"
                    name="Cost Basis"
                    stroke={COLOR_COST_BASIS}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    activeDot={{ r: 3.5, fill: '#71717a', stroke: '#09090b', strokeWidth: 1.5 }}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="totalValue"
                    name="Portfolio Value"
                    stroke={COLOR_PORTFOLIO}
                    strokeWidth={2}
                    fill="url(#portfolioValueGrad)"
                    dot={showTrades ? renderTradeDot : false}
                    activeDot={{ r: 4, fill: COLOR_PORTFOLIO, stroke: '#09090b', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
