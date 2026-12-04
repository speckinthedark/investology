import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Sparkles } from 'lucide-react';
import {
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  TerminalMethod,
} from '../../types';
import { computeReverseDCF } from '../../lib/valuationMath';
import { cn } from '../../lib/utils';

interface Props {
  fundamentals: DeepDiveFundamentals;
  baseAssumptions: DCFScenarioAssumptions;
  onApplySettingsToBase?: (next: DCFScenarioAssumptions) => void;
}

function getCurrencyPrefix(currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  if (code === 'JPY') return '¥';
  return `${code} `;
}

function formatPrice(value: number | null | undefined, currency: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${getCurrencyPrefix(currency)}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPct(
  value: number | null | undefined,
  opts?: { signed?: boolean; digits?: number },
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const digits = opts?.digits ?? 1;
  const sign = opts?.signed && value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

function formatPp(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}pp`;
}

interface SliderControlProps {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (next: number) => void;
}

function SliderControl({
  label,
  hint,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: SliderControlProps) {
  const safeVal = Number.isFinite(value) ? value : 0;
  const [draft, setDraft] = useState(String(safeVal));
  const isFocusedRef = useRef(false);

  useEffect(() => {
    setDraft((prev) => {
      if (isFocusedRef.current) {
        const prevParsed = parseFloat(prev);
        if (Number.isFinite(prevParsed) && prevParsed === safeVal) {
          return prev;
        }
      }
      return String(safeVal);
    });
  }, [safeVal]);

  const clampedSliderVal = Math.min(max, Math.max(min, safeVal));

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-xs font-semibold text-zinc-200">{label}</span>
          {hint && <span className="ml-2 text-[10px] text-zinc-500">{hint}</span>}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="number"
            value={draft}
            step={step}
            onFocus={() => {
              isFocusedRef.current = true;
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              const parsed = parseFloat(raw);
              if (Number.isFinite(parsed)) {
                onChange(parsed);
              }
            }}
            onBlur={() => {
              isFocusedRef.current = false;
              setDraft(String(safeVal));
            }}
            aria-label={label}
            className="w-20 bg-zinc-950 border border-zinc-700/80 focus:border-violet-500 rounded-md px-2 py-1 text-right text-xs font-bold text-white tabular-nums focus:outline-none"
          />
          <span className="text-[11px] font-bold text-zinc-400 w-4">{suffix}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clampedSliderVal}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed)) {
            setDraft(String(parsed));
            onChange(parsed);
          }
        }}
        className="w-full accent-violet-500 cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
      />
    </div>
  );
}

export default function ReverseDCFPanel({
  fundamentals,
  baseAssumptions,
  onApplySettingsToBase,
}: Props) {
  const [assumptions, setAssumptions] = useState<DCFScenarioAssumptions>(baseAssumptions);

  useEffect(() => {
    setAssumptions(baseAssumptions);
  }, [fundamentals.ticker, baseAssumptions]);

  const result = useMemo(
    () => computeReverseDCF(fundamentals, assumptions),
    [fundamentals, assumptions],
  );

  const { currency, anchors } = fundamentals;

  const updateField = <K extends keyof DCFScenarioAssumptions>(
    field: K,
    value: DCFScenarioAssumptions[K],
  ) => {
    setAssumptions((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const chartData = useMemo(() => {
    const rows: Array<{ label: string; value: number; color: string }> = [];
    if (result.status === 'solved' && result.impliedRevenueGrowthPct != null) {
      rows.push({
        label: 'Market Implied',
        value: Number(result.impliedRevenueGrowthPct.toFixed(1)),
        color: '#8b5cf6',
      });
    }
    if (result.historicalCagr3Y != null && Number.isFinite(result.historicalCagr3Y)) {
      rows.push({
        label: '3Y Actual',
        value: Number(result.historicalCagr3Y.toFixed(1)),
        color: '#38bdf8',
      });
    }
    if (result.historicalCagr5Y != null && Number.isFinite(result.historicalCagr5Y)) {
      rows.push({
        label: '5Y Actual',
        value: Number(result.historicalCagr5Y.toFixed(1)),
        color: '#10b981',
      });
    }
    if (result.historicalCagr10Y != null && Number.isFinite(result.historicalCagr10Y)) {
      rows.push({
        label: '10Y Actual',
        value: Number(result.historicalCagr10Y.toFixed(1)),
        color: '#6366f1',
      });
    }
    return rows;
  }, [result]);

  const isDifferingFromBase =
    assumptions.horizonYears !== baseAssumptions.horizonYears ||
    assumptions.waccPct !== baseAssumptions.waccPct ||
    assumptions.targetFcfMarginPct !== baseAssumptions.targetFcfMarginPct ||
    assumptions.terminalMethod !== baseAssumptions.terminalMethod ||
    assumptions.terminalGrowthPct !== baseAssumptions.terminalGrowthPct ||
    assumptions.terminalMultiple !== baseAssumptions.terminalMultiple ||
    assumptions.shareChangePct !== baseAssumptions.shareChangePct ||
    assumptions.sbcAdjust !== baseAssumptions.sbcAdjust;

  const spread5Y = result.spreadVs5YCagrPct;

  return (
    <div className="flex flex-col gap-4">
      {/* Top Toolbar */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-400" />
          <span className="text-xs font-bold text-zinc-200">
            What&rsquo;s Priced In at {formatPrice(fundamentals.price, currency)}?
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Horizon */}
          <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
            {([5, 10] as const).map((yrs) => (
              <button
                key={yrs}
                type="button"
                onClick={() => updateField('horizonYears', yrs)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                  assumptions.horizonYears === yrs
                    ? 'bg-zinc-700 text-white'
                    : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {yrs}Y
              </button>
            ))}
          </div>

          {/* Terminal Method */}
          <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
            {(
              [
                { value: 'perpetuity', label: 'Perpetuity' },
                { value: 'multiple', label: 'Exit Multiple' },
              ] as { value: TerminalMethod; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateField('terminalMethod', opt.value)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap',
                  assumptions.terminalMethod === opt.value
                    ? 'bg-zinc-700 text-white'
                    : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* SBC Toggle */}
          <button
            type="button"
            onClick={() => updateField('sbcAdjust', !assumptions.sbcAdjust)}
            className={cn(
              'flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase tracking-widest transition-all',
              assumptions.sbcAdjust
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200',
            )}
          >
            <span
              className={cn(
                'w-2 h-2 rounded-full',
                assumptions.sbcAdjust ? 'bg-amber-400' : 'bg-zinc-600',
              )}
            />
            <span>SBC Adjusted</span>
          </button>

          {onApplySettingsToBase && isDifferingFromBase && (
            <button
              type="button"
              onClick={() =>
                onApplySettingsToBase({
                  ...assumptions,
                  revenueGrowthPct: baseAssumptions.revenueGrowthPct,
                })
              }
              className="px-2.5 py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold uppercase tracking-widest text-violet-300 hover:bg-violet-500/25 transition-colors"
            >
              Sync to Base DCF
            </button>
          )}
        </div>
      </div>

      {/* Hero Readout Card */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
        {result.status === 'invalid' ? (
          <div className="bg-rose-950/40 border border-rose-800/60 rounded-lg px-4 py-3 flex items-center gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong className="font-bold">Cannot solve Reverse DCF:</strong>{' '}
              {result.error ?? 'Check WACC, terminal assumptions, and current price.'}
            </span>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
                Market-Implied Annual Revenue Growth ({assumptions.horizonYears}Y Horizon)
              </div>

              {result.status === 'solved' && result.impliedRevenueGrowthPct != null && (
                <div className="flex items-baseline gap-3 flex-wrap">
                  <span className="text-4xl sm:text-5xl font-light tracking-tight text-white tabular-nums">
                    {formatPct(result.impliedRevenueGrowthPct, { signed: true })}
                  </span>
                  <span className="text-xs text-zinc-400 font-semibold">/ yr revenue CAGR</span>

                  {spread5Y != null && Number.isFinite(spread5Y) && (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold tabular-nums border',
                        spread5Y <= 0
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/30 text-amber-300',
                      )}
                    >
                      {spread5Y <= 0 ? (
                        <ArrowDownRight className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      )}
                      {formatPp(spread5Y)} vs 5Y actual
                    </span>
                  )}
                </div>
              )}

              {result.status === 'below_min' && (
                <div>
                  <div className="text-3xl sm:text-4xl font-light tracking-tight text-emerald-400 tabular-nums">
                    &lt; -30.0% / yr
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5 max-w-xl leading-relaxed">
                    Even assuming a <strong className="text-zinc-200">-30.0%</strong> annual revenue decline,
                    the model implies{' '}
                    <strong className="text-zinc-200 tabular-nums">
                      {formatPrice(result.impliedPriceAtMinGrowth, currency)}
                    </strong>{' '}
                    — still above the current share price of{' '}
                    <strong className="text-zinc-200 tabular-nums">
                      {formatPrice(result.currentPrice, currency)}
                    </strong>
                    .
                  </p>
                </div>
              )}

              {result.status === 'above_max' && (
                <div>
                  <div className="text-3xl sm:text-4xl font-light tracking-tight text-rose-400 tabular-nums">
                    &gt; +80.0% / yr
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5 max-w-xl leading-relaxed">
                    Even at <strong className="text-zinc-200">+80.0%</strong> annual revenue growth, the
                    model implies{' '}
                    <strong className="text-zinc-200 tabular-nums">
                      {formatPrice(result.impliedPriceAtMaxGrowth, currency)}
                    </strong>{' '}
                    — still below today&rsquo;s price of{' '}
                    <strong className="text-zinc-200 tabular-nums">
                      {formatPrice(result.currentPrice, currency)}
                    </strong>
                    .
                  </p>
                </div>
              )}

              {result.status === 'solved' && (
                <p className="text-xs text-zinc-500 mt-2 max-w-2xl">
                  To justify {formatPrice(result.currentPrice, currency)} at{' '}
                  {formatPct(assumptions.waccPct, { digits: 2 })} WACC and{' '}
                  {formatPct(assumptions.targetFcfMarginPct)} target FCF margin, the business must grow
                  revenue at this annual rate for the next {assumptions.horizonYears} years.
                </p>
              )}
            </div>

            {/* Historical CAGR comparison pills */}
            <div className="grid grid-cols-3 gap-2.5 shrink-0">
              {[
                { label: '3Y Actual', value: result.historicalCagr3Y },
                { label: '5Y Actual', value: result.historicalCagr5Y },
                { label: '10Y Actual', value: result.historicalCagr10Y },
              ].map((item) => {
                const spread =
                  result.status === 'solved' &&
                  result.impliedRevenueGrowthPct != null &&
                  item.value != null &&
                  Number.isFinite(item.value)
                    ? result.impliedRevenueGrowthPct - item.value
                    : null;

                return (
                  <div
                    key={item.label}
                    className="bg-zinc-950/70 border border-zinc-800 rounded-xl px-3.5 py-2.5 min-w-[100px]"
                  >
                    <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                      {item.label}
                    </div>
                    <div className="text-base font-bold text-zinc-100 tabular-nums mt-0.5">
                      {formatPct(item.value, { signed: true })}
                    </div>
                    <div
                      className={cn(
                        'text-[10px] font-semibold tabular-nums mt-0.5',
                        spread == null
                          ? 'text-zinc-600'
                          : spread <= 0
                            ? 'text-emerald-400'
                            : 'text-amber-400',
                      )}
                    >
                      {spread != null ? `${formatPp(spread)} implied` : 'N/A'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Two-column body: Controls + Comparison Bar Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              Reverse DCF Assumptions
            </span>
            <span className="text-[10px] text-zinc-500">Solves for Revenue Growth %</span>
          </div>

          <SliderControl
            label="Discount Rate (WACC)"
            hint={
              fundamentals.beta != null && Number.isFinite(fundamentals.beta)
                ? `Beta ${fundamentals.beta.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : undefined
            }
            value={assumptions.waccPct}
            min={4}
            max={20}
            step={0.25}
            suffix="%"
            onChange={(val) => updateField('waccPct', val)}
          />

          <SliderControl
            label="Target FCF Margin"
            hint={
              anchors.avgFcfMargin5Y != null
                ? `5Y avg ${formatPct(anchors.avgFcfMargin5Y)}`
                : undefined
            }
            value={assumptions.targetFcfMarginPct}
            min={-10}
            max={65}
            step={0.5}
            suffix="%"
            onChange={(val) => updateField('targetFcfMarginPct', val)}
          />

          {assumptions.terminalMethod === 'perpetuity' ? (
            <SliderControl
              label="Terminal Growth Rate (TGR)"
              hint="Must be < WACC"
              value={assumptions.terminalGrowthPct}
              min={0}
              max={6}
              step={0.25}
              suffix="%"
              onChange={(val) => updateField('terminalGrowthPct', val)}
            />
          ) : (
            <SliderControl
              label="Terminal EV / FCF Multiple"
              hint="Applied to final-year FCF"
              value={assumptions.terminalMultiple}
              min={4}
              max={45}
              step={0.5}
              suffix="x"
              onChange={(val) => updateField('terminalMultiple', val)}
            />
          )}

          <SliderControl
            label="Annual Share Count Change"
            hint={
              anchors.shareCountCagr5Y != null
                ? `5Y hist ${formatPct(anchors.shareCountCagr5Y, { signed: true })}`
                : '- buybacks / + dilution'
            }
            value={assumptions.shareChangePct}
            min={-10}
            max={10}
            step={0.25}
            suffix="%"
            onChange={(val) => updateField('shareChangePct', val)}
          />
        </div>

        <div className="lg:col-span-6 bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              Implied Growth vs. Historical Revenue CAGRs
            </span>
          </div>

          {chartData.length > 0 ? (
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 24, right: 16, bottom: 4, left: 4 }}
                  barCategoryGap="28%"
                >
                  <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 6" />
                  <ReferenceLine y={0} stroke="#3f3f46" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fontWeight: 700, fill: '#a1a1aa' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: '#71717a' }}
                    tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                    width={46}
                  />
                  <Tooltip
                    cursor={{ fill: '#27272a', fillOpacity: 0.4 }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0].payload as (typeof chartData)[number];
                      return (
                        <div className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs shadow-xl">
                          <div className="font-bold text-white">{item.label}</div>
                          <div className="text-zinc-300 tabular-nums mt-0.5">
                            Revenue CAGR:{' '}
                            <span className="font-bold text-white">
                              {formatPct(item.value, { signed: true })}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={54}>
                    {chartData.map((entry) => (
                      <Cell key={entry.label} fill={entry.color} fillOpacity={0.9} />
                    ))}
                    <LabelList
                      dataKey="value"
                      position="top"
                      formatter={(v: unknown) =>
                        typeof v === 'number' ? formatPct(v, { signed: true }) : ''
                      }
                      style={{ fontSize: 10, fontWeight: 700, fill: '#e4e4e7' }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-zinc-500 min-h-[200px]">
              Adjust assumptions to compare market-implied growth against historical CAGRs.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
