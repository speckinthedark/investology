import { useState, useMemo } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LabelList,
  CartesianGrid,
  ReferenceLine,
} from 'recharts';
import { BarChart3, Table2 } from 'lucide-react';
import type { StockDetail } from '../../types';
import { cn } from '../../lib/utils';
import {
  TAB_METRICS,
  buildCountOptions,
  buildFinancialsChartRows,
  getAvailablePeriodCount,
  getStatementCurrency,
  getCurrencyPrefix,
  formatMetricValue,
  formatYoYDelta,
  type FinancialsTab,
  type FinancialsPeriod,
  type ChartMetricDef,
  type FinancialsChartRow,
  type MetricUnit,
} from '../../lib/financialsChartData';

interface Props {
  detail: StockDetail;
}

type ViewMode = 'chart' | 'table';

const TAB_ITEMS: Array<{ key: FinancialsTab; label: string }> = [
  { key: 'income', label: 'Income' },
  { key: 'margins', label: 'Margins' },
  { key: 'balanceSheet', label: 'Balance Sheet' },
  { key: 'cashFlow', label: 'Cash Flow' },
  { key: 'perShare', label: 'Per-Share' },
];

interface TooltipPayloadEntry {
  dataKey?: string | number;
  value?: unknown;
  payload?: {
    label?: string;
    __row?: FinancialsChartRow;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<TooltipPayloadEntry>;
  label?: string | number;
  metrics: ChartMetricDef[];
  currencyPrefix: string;
}

function getYoYColorClass(delta: number | null): string {
  if (delta == null || !Number.isFinite(delta)) return 'text-zinc-500';
  const rounded = Math.round(delta * 10) / 10;
  if (rounded > 0) return 'text-emerald-400';
  if (rounded < 0) return 'text-rose-400';
  return 'text-zinc-500';
}

function FinancialsTooltip({
  active,
  payload,
  label,
  metrics,
  currencyPrefix,
}: CustomTooltipProps) {
  if (!active || !payload?.length) return null;

  const row = payload[0]?.payload?.__row;
  const validEntries: { metric: ChartMetricDef; rawValue: number }[] = [];

  for (const entry of payload) {
    const key = String(entry.dataKey ?? '');
    const metric = metrics.find((m) => m.key === key);
    if (!metric) continue;

    const rawValue =
      row != null
        ? row.values[metric.key]
        : typeof entry.value === 'number'
          ? entry.value
          : null;
    if (rawValue == null || !Number.isFinite(rawValue)) continue;

    validEntries.push({ metric, rawValue });
  }

  if (validEntries.length === 0) return null;

  return (
    <div className="bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs shadow-xl min-w-[180px]">
      <div className="font-bold text-white mb-1.5 tabular-nums">{label}</div>
      {validEntries.map(({ metric, rawValue }) => {
        const yoyDelta = row?.yoy[metric.key] ?? null;
        const formattedVal = formatMetricValue(
          rawValue,
          metric.unit,
          currencyPrefix,
        );
        const formattedYoY = formatYoYDelta(yoyDelta, metric.unit);

        return (
          <div
            key={metric.key}
            className="flex items-center justify-between gap-3 mb-1 last:mb-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-2 h-2 rounded-sm flex-shrink-0"
                style={{ backgroundColor: metric.color }}
              />
              <span className="text-zinc-400 truncate">{metric.label}:</span>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0 tabular-nums">
              <span className="text-white font-bold">{formattedVal}</span>
              {formattedYoY && (
                <span
                  className={cn(
                    'text-[10px] font-semibold',
                    getYoYColorClass(yoyDelta),
                  )}
                >
                  {formattedYoY} YoY
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function getDefaultMetricsForTab(tab: FinancialsTab): Set<string> {
  if (tab === 'margins') {
    return new Set(TAB_METRICS.margins.map((m) => m.key));
  }
  return new Set([TAB_METRICS[tab][0].key]);
}

export default function FinancialsChart({ detail }: Props) {
  const [tab, setTab] = useState<FinancialsTab>('income');
  const [period, setPeriod] = useState<FinancialsPeriod>('annual');
  const [viewMode, setViewMode] = useState<ViewMode>('chart');
  const [dataCount, setDataCount] = useState<number>(5);
  const [selectedMetrics, setSelectedMetrics] = useState<Set<string>>(() =>
    getDefaultMetricsForTab('income'),
  );

  const isSingleSelectTab = tab === 'perShare';
  const isLineChartTab = tab === 'margins';

  const switchTab = (newTab: FinancialsTab) => {
    setTab(newTab);
    setSelectedMetrics(getDefaultMetricsForTab(newTab));
  };

  const switchPeriod = (p: FinancialsPeriod) => {
    setPeriod(p);
    setDataCount(p === 'annual' ? 5 : 4);
  };

  const toggleMetric = (key: string) => {
    if (isSingleSelectTab) {
      setSelectedMetrics(new Set([key]));
      return;
    }
    setSelectedMetrics((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size === 1) return prev;
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const statementCurrency = useMemo(() => getStatementCurrency(detail), [detail]);
  const currencyPrefix = useMemo(
    () => getCurrencyPrefix(statementCurrency),
    [statementCurrency],
  );

  const availableCount = useMemo(
    () => getAvailablePeriodCount(detail, tab, period),
    [detail, tab, period],
  );

  const countOptions = useMemo(
    () => buildCountOptions(availableCount, period),
    [availableCount, period],
  );

  const validCount = useMemo(() => {
    if (countOptions.length === 0) return availableCount;
    if (countOptions.some((o) => o.value === dataCount)) return dataCount;
    // Prefer the closest option <= dataCount if available, else the largest available option
    const smaller = countOptions.filter((o) => o.value < dataCount);
    if (smaller.length > 0) return smaller[smaller.length - 1].value;
    return countOptions[countOptions.length - 1].value;
  }, [countOptions, dataCount, availableCount]);

  const metrics = TAB_METRICS[tab];
  const activeMetrics = useMemo(() => {
    const matched = metrics.filter((m) => selectedMetrics.has(m.key));
    if (matched.length === 0) return [metrics[0]];
    return isSingleSelectTab ? [matched[0]] : matched;
  }, [metrics, selectedMetrics, isSingleSelectTab]);

  const rows = useMemo(
    () => buildFinancialsChartRows(detail, tab, period, validCount),
    [detail, tab, period, validCount],
  );

  const rechartsData = useMemo(
    () =>
      rows.map((row) => ({
        label: row.label,
        ...row.plotValues,
        __row: row,
      })),
    [rows],
  );

  const hasChartData = useMemo(
    () =>
      rows.some((row) =>
        activeMetrics.some((m) => row.values[m.key] != null),
      ),
    [rows, activeMetrics],
  );

  const hasTableData = useMemo(
    () =>
      rows.some((row) => metrics.some((m) => row.values[m.key] != null)),
    [rows, metrics],
  );

  const chartUnit: MetricUnit = activeMetrics[0]?.unit ?? 'currency';
  const showBarLabels =
    !isLineChartTab && activeMetrics.length === 1 && rows.length <= 10;
  const yAxisWidth =
    chartUnit === 'currency' || chartUnit === 'eps'
      ? currencyPrefix.length > 2
        ? 72
        : 58
      : 52;

  const formatAxisTick = (val: unknown): string => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '';
    return formatMetricValue(val, chartUnit, currencyPrefix, { compact: true });
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden flex flex-col flex-1 min-h-0">
      {/* Row 1: 5-Tab Switcher + Chart/Table Toggle + Period Toggle + Count Selector */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 gap-2.5 flex-wrap">
        <div className="flex items-center bg-zinc-800 rounded-lg p-0.5 overflow-x-auto max-w-full">
          {TAB_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => switchTab(item.key)}
              className={cn(
                'px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap',
                tab === item.key
                  ? 'bg-white text-zinc-900'
                  : 'text-zinc-500 hover:text-zinc-300',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Chart | Table Segmented Toggle */}
          <div className="flex items-center bg-zinc-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('chart')}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                viewMode === 'chart'
                  ? 'bg-zinc-600 text-white'
                  : 'text-zinc-500 hover:text-zinc-300',
              )}
            >
              <BarChart3 className="w-3 h-3" />
              Chart
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                viewMode === 'table'
                  ? 'bg-zinc-600 text-white'
                  : 'text-zinc-500 hover:text-zinc-300',
              )}
            >
              <Table2 className="w-3 h-3" />
              Table
            </button>
          </div>

          {/* Annual | Quarterly Toggle */}
          <div className="flex items-center bg-zinc-800 rounded-lg p-0.5">
            {(['annual', 'quarterly'] as FinancialsPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => switchPeriod(p)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                  period === p
                    ? 'bg-zinc-600 text-white'
                    : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {p === 'annual' ? 'Annual' : 'Quarterly'}
              </button>
            ))}
          </div>

          {/* Period Count Selector */}
          {countOptions.length > 0 && (
            <div className="flex items-center bg-zinc-800 rounded-lg p-0.5">
              {countOptions.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setDataCount(o.value)}
                  className={cn(
                    'px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all tabular-nums whitespace-nowrap',
                    validCount === o.value
                      ? 'bg-zinc-600 text-white'
                      : 'text-zinc-500 hover:text-zinc-300',
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Metric selectors (Chart mode) or Currency/YoY hint (Table mode) */}
      {viewMode === 'chart' ? (
        <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-2.5 border-b border-zinc-800">
          <div className="flex items-center gap-4 flex-wrap">
            {metrics.map((m) => {
              const active = activeMetrics.some((am) => am.key === m.key);
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => toggleMetric(m.key)}
                  className="flex items-center gap-1.5 select-none"
                >
                  {isSingleSelectTab ? (
                    <div
                      className="w-3.5 h-3.5 rounded-full border flex items-center justify-center flex-shrink-0 transition-all"
                      style={
                        active
                          ? { borderColor: m.color }
                          : { borderColor: '#52525b' }
                      }
                    >
                      {active && (
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: m.color }}
                        />
                      )}
                    </div>
                  ) : (
                    <div
                      className="w-3.5 h-3.5 rounded-sm border flex items-center justify-center flex-shrink-0 transition-all"
                      style={
                        active
                          ? { backgroundColor: m.color, borderColor: m.color }
                          : {
                              backgroundColor: 'transparent',
                              borderColor: '#52525b',
                            }
                      }
                    >
                      {active && (
                        <svg
                          className="w-2.5 h-2.5 text-white"
                          fill="none"
                          viewBox="0 0 10 10"
                        >
                          <path
                            d="M1.5 5l2.5 2.5 4.5-4.5"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </div>
                  )}
                  <span
                    className="text-[10px] font-bold uppercase tracking-widest"
                    style={{ color: active ? m.color : '#52525b' }}
                  >
                    {m.label}
                  </span>
                </button>
              );
            })}
          </div>
          {statementCurrency !== 'USD' &&
            (chartUnit === 'currency' || chartUnit === 'eps') && (
            <span
              className={cn(
                'text-[10px] font-bold uppercase tracking-widest',
                detail.currencyMismatch ? 'text-amber-400' : 'text-zinc-500',
              )}
            >
              {statementCurrency}
            </span>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-800 bg-zinc-950/40 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
          <span>
            {TAB_ITEMS.find((t) => t.key === tab)?.label} ·{' '}
            {period === 'annual' ? 'Annual' : 'Quarterly'}{' '}
            <span className="tabular-nums">({rows.length})</span>
          </span>
          <span
            className={
              detail.currencyMismatch && tab !== 'margins'
                ? 'text-amber-400'
                : 'text-zinc-500'
            }
          >
            {tab === 'margins'
              ? 'Values in % · YoY in pp'
              : `Currency: ${statementCurrency} · YoY Change`}
          </span>
        </div>
      )}

      {/* Body: Chart Mode vs Table Mode */}
      {viewMode === 'chart' ? (
        <div className="flex-1 min-h-0 px-2 pt-3 pb-3">
          {hasChartData ? (
            <ResponsiveContainer width="100%" height="100%">
              {isLineChartTab ? (
                <LineChart
                  data={rechartsData}
                  margin={{ top: 12, right: 16, bottom: 0, left: 4 }}
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="#27272a"
                    strokeDasharray="3 6"
                  />
                  <ReferenceLine y={0} stroke="#3f3f46" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fontWeight: 700, fill: '#71717a' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 9, fill: '#52525b' }}
                    tickFormatter={formatAxisTick}
                    width={yAxisWidth}
                  />
                  <Tooltip
                    content={(tooltipProps) => (
                      <FinancialsTooltip
                        active={tooltipProps.active}
                        payload={
                          tooltipProps.payload as ReadonlyArray<TooltipPayloadEntry> | undefined
                        }
                        label={tooltipProps.label}
                        metrics={activeMetrics}
                        currencyPrefix={currencyPrefix}
                      />
                    )}
                    cursor={{ stroke: '#52525b', strokeDasharray: '3 3' }}
                  />
                  {activeMetrics.map((m) => (
                    <Line
                      key={m.key}
                      type="monotone"
                      dataKey={m.key}
                      stroke={m.color}
                      strokeWidth={2}
                      dot={{ r: 3, fill: m.color, strokeWidth: 0 }}
                      activeDot={{ r: 5, stroke: '#18181b', strokeWidth: 2 }}
                      connectNulls
                    />
                  ))}
                </LineChart>
              ) : (
                <BarChart
                  data={rechartsData}
                  margin={{
                    top: showBarLabels ? 20 : 8,
                    right: 12,
                    bottom: 0,
                    left: 4,
                  }}
                  barGap={2}
                  barCategoryGap="25%"
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="#27272a"
                    strokeDasharray="3 6"
                  />
                  <ReferenceLine y={0} stroke="#3f3f46" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fontWeight: 700, fill: '#71717a' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 9, fill: '#52525b' }}
                    tickFormatter={formatAxisTick}
                    width={yAxisWidth}
                  />
                  <Tooltip
                    content={(tooltipProps) => (
                      <FinancialsTooltip
                        active={tooltipProps.active}
                        payload={
                          tooltipProps.payload as ReadonlyArray<TooltipPayloadEntry> | undefined
                        }
                        label={tooltipProps.label}
                        metrics={activeMetrics}
                        currencyPrefix={currencyPrefix}
                      />
                    )}
                    cursor={{ fill: '#27272a', fillOpacity: 0.5 }}
                  />
                  {activeMetrics.map((m) => (
                    <Bar
                      key={m.key}
                      dataKey={m.key}
                      fill={m.color}
                      fillOpacity={0.85}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={36}
                    >
                      {showBarLabels && (
                        <LabelList
                          dataKey={m.key}
                          position="top"
                          formatter={(val: unknown) =>
                            typeof val === 'number' && Number.isFinite(val)
                              ? formatMetricValue(val, m.unit, currencyPrefix, {
                                  compact: true,
                                  unsigned: Boolean(m.negate),
                                })
                              : ''
                          }
                          style={{
                            fontSize: 9,
                            fontWeight: 700,
                            fill: '#a1a1aa',
                          }}
                        />
                      )}
                    </Bar>
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          ) : (
            <div className="flex items-center justify-center h-full text-zinc-500 text-xs">
              No financial data available for this selection
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
          {hasTableData ? (
            <table className="w-full border-collapse text-right tabular-nums">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/80">
                  <th className="sticky left-0 top-0 z-20 bg-zinc-950 text-left px-4 py-2.5 text-[10px] font-bold uppercase tracking-widest text-zinc-400 border-r border-zinc-800/80 min-w-[148px]">
                    Metric
                  </th>
                  {rows.map((row) => (
                    <th
                      key={row.label}
                      className="sticky top-0 z-10 bg-zinc-950 px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest text-zinc-400 whitespace-nowrap min-w-[92px]"
                    >
                      {row.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {metrics.map((m) => (
                  <tr
                    key={m.key}
                    className="hover:bg-zinc-800/30 transition-colors"
                  >
                    <td className="sticky left-0 z-10 bg-zinc-900 px-4 py-3 text-left border-r border-zinc-800/80 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-sm flex-shrink-0"
                          style={{ backgroundColor: m.color }}
                        />
                        <span className="text-xs font-semibold text-zinc-200">
                          {m.label}
                        </span>
                      </div>
                    </td>
                    {rows.map((row) => {
                      const val = row.values[m.key];
                      const yoy = row.yoy[m.key];
                      const formattedVal = formatMetricValue(
                        val,
                        m.unit,
                        currencyPrefix,
                      );
                      const formattedYoY = formatYoYDelta(yoy, m.unit);

                      return (
                        <td
                          key={row.label}
                          className="px-3 py-2.5 whitespace-nowrap align-top"
                        >
                          <div className="text-xs font-semibold text-zinc-100 tabular-nums">
                            {formattedVal}
                          </div>
                          <div
                            className={cn(
                              'text-[10px] font-medium tabular-nums mt-0.5',
                              formattedYoY
                                ? getYoYColorClass(yoy)
                                : 'text-zinc-600',
                            )}
                          >
                            {formattedYoY ?? '—'}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="flex items-center justify-center h-full text-zinc-500 text-xs">
              No financial data available for this selection
            </div>
          )}
        </div>
      )}
    </div>
  );
}
