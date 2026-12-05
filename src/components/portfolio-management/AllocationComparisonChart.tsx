import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import type { PortfolioSizingPlan, PositionSizingRow } from '../../lib/portfolioSizing';
import { cn } from '../../lib/utils';

export interface AllocationComparisonChartProps {
  plan: PortfolioSizingPlan;
}

interface AllocationDatum {
  label: string;
  currentPct: number;
  targetPct: number;
  driftPct: number;
  tag: string;
  wasCapped: boolean;
}

const EPS = 1e-9;

function safeFinite(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function formatPercent(value: number, opts: { signed?: boolean } = {}): string {
  const safe = safeFinite(value);
  const normalized = Math.abs(safe) < 0.05 ? 0 : safe;
  const formatted = Math.abs(normalized).toLocaleString('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  if (normalized < 0) return `\u2212${formatted}%`;
  if (opts.signed && normalized > 0) return `+${formatted}%`;
  return `${formatted}%`;
}

function chartSortGroup(row: PositionSizingRow): number {
  if (row.mode === 'anchor') return 0;
  if (row.mode === 'sell') return 3;
  if (row.action === 'needs-inputs') return 2;
  return 1;
}

function getRowTag(row: PositionSizingRow): string {
  if (row.isCandidate) return 'Candidate';
  if (row.mode === 'anchor') return 'Anchor';
  if (row.mode === 'sell') return 'Sell';
  if (row.action === 'needs-inputs') return 'Needs Inputs';
  return 'Active';
}

export function AllocationComparisonChart({ plan }: AllocationComparisonChartProps) {
  const hasPortfolioData =
    safeFinite(plan.summary.totalPortfolioValue) > 0 &&
    (plan.rows.length > 0 ||
      safeFinite(plan.summary.currentCashDollars) > 0 ||
      safeFinite(plan.summary.projectedCashDollars) > 0);

  const chartData = useMemo<AllocationDatum[]>(() => {
    if (!hasPortfolioData) return [];

    const sortedRows = [...plan.rows].sort((a, b) => {
      const groupDiff = chartSortGroup(a) - chartSortGroup(b);
      if (groupDiff !== 0) return groupDiff;
      if (chartSortGroup(a) === 1) {
        const targetDiff = safeFinite(b.targetWeightPct) - safeFinite(a.targetWeightPct);
        if (Math.abs(targetDiff) > EPS) return targetDiff;
      }
      const currentDiff = safeFinite(b.currentWeightPct) - safeFinite(a.currentWeightPct);
      if (Math.abs(currentDiff) > EPS) return currentDiff;
      return a.ticker.localeCompare(b.ticker);
    });

    const items: AllocationDatum[] = sortedRows.map((row) => {
      const currentPct = safeFinite(row.currentWeightPct);
      const targetPct = safeFinite(row.targetWeightPct);
      return {
        label: row.ticker,
        currentPct,
        targetPct,
        driftPct: targetPct - currentPct,
        tag: getRowTag(row),
        wasCapped: Boolean(row.wasCapped),
      };
    });

    const currentCashPct = safeFinite(plan.summary.currentCashPct);
    const projectedCashPct = safeFinite(plan.summary.projectedCashPct);
    items.push({
      label: 'CASH',
      currentPct: currentCashPct,
      targetPct: projectedCashPct,
      driftPct: projectedCashPct - currentCashPct,
      tag: 'Cash',
      wasCapped: false,
    });

    return items;
  }, [hasPortfolioData, plan.rows, plan.summary.currentCashPct, plan.summary.projectedCashPct]);

  const yMax = useMemo(() => {
    if (chartData.length === 0) return 20;
    let peak = 0;
    for (const item of chartData) {
      if (item.currentPct > peak) peak = item.currentPct;
      if (item.targetPct > peak) peak = item.targetPct;
    }
    if (peak >= 95) return 100;
    return Math.min(100, Math.max(10, Math.ceil(peak / 5) * 5 + 5));
  }, [chartData]);

  const minChartWidth = chartData.length > 10 ? chartData.length * 56 : undefined;

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-violet-400 shrink-0" />
          <div>
            <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-200">
              Current vs. Target Allocation
            </h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Portfolio weight comparison across holdings, candidates, and cash
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 text-[11px] font-medium text-zinc-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-zinc-500 shrink-0" aria-hidden="true" />
            Current %
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-violet-500 shrink-0" aria-hidden="true" />
            Target %
          </span>
        </div>
      </div>

      {!hasPortfolioData ? (
        <div className="min-h-[220px] flex flex-col items-center justify-center text-center px-4 py-8">
          <BarChart3 className="w-7 h-7 text-zinc-700 mb-2" />
          <p className="text-sm font-medium text-zinc-400">No portfolio allocation data yet</p>
          <p className="text-xs text-zinc-500 mt-1 max-w-sm">
            Add holdings or cash to your portfolio to compare current weights against your risk-adjusted target plan.
          </p>
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <div
            className="h-[260px] w-full"
            style={minChartWidth ? { minWidth: `${minChartWidth}px` } : undefined}
          >
            <ResponsiveContainer width="100%" height={260}>
              <BarChart
                data={chartData}
                margin={{ top: 10, right: 12, bottom: 4, left: 0 }}
                barGap={4}
                barCategoryGap="24%"
              >
                <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 6" />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                  tick={{ fontSize: 11, fontWeight: 700, fill: '#a1a1aa' }}
                />
                <YAxis
                  domain={[0, yMax]}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  tick={{ fontSize: 10, fill: '#71717a' }}
                  tickFormatter={(value: number) => {
                    const safe = safeFinite(value);
                    return `${safe.toLocaleString('en-US', {
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 0,
                    })}%`;
                  }}
                />
                <Tooltip
                  cursor={{ fill: '#27272a', fillOpacity: 0.45 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as AllocationDatum;
                    const driftColor =
                      item.driftPct > 0.05
                        ? 'text-emerald-400'
                        : item.driftPct < -0.05
                          ? 'text-rose-400'
                          : 'text-zinc-400';

                    return (
                      <div className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2.5 text-xs shadow-xl min-w-[176px]">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="font-bold text-white tracking-tight">{item.label}</span>
                          <div className="flex items-center gap-1">
                            {item.wasCapped && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-500/35 text-amber-300">
                                Capped
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-zinc-300">
                              {item.tag}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-4">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400">
                              <span className="w-2 h-2 rounded-xs bg-zinc-500" />
                              Current
                            </span>
                            <span className="font-semibold text-zinc-200 tabular-nums">
                              {formatPercent(item.currentPct)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className="inline-flex items-center gap-1.5 text-zinc-400">
                              <span className="w-2 h-2 rounded-xs bg-violet-500" />
                              Target
                            </span>
                            <span className="font-semibold text-white tabular-nums">
                              {formatPercent(item.targetPct)}
                            </span>
                          </div>
                        </div>

                        <div className="border-t border-zinc-800 mt-2 pt-1.5 flex items-center justify-between gap-4">
                          <span className="text-zinc-400">Drift</span>
                          <span className={cn('font-semibold tabular-nums', driftColor)}>
                            {formatPercent(item.driftPct, { signed: true })}
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="currentPct"
                  name="Current %"
                  fill="#71717a"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                />
                <Bar
                  dataKey="targetPct"
                  name="Target %"
                  fill="#8b5cf6"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

export default AllocationComparisonChart;
