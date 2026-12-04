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
import { AlertTriangle } from 'lucide-react';
import {
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  ScenarioKey,
  TerminalMethod,
} from '../../types';
import {
  computeDCF,
  computeSensitivityMatrix,
} from '../../lib/valuationMath';
import { cn } from '../../lib/utils';

interface Props {
  fundamentals: DeepDiveFundamentals;
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  activeScenario: ScenarioKey;
  onSelectScenario: (scenario: ScenarioKey) => void;
  onChangeScenario: (scenario: ScenarioKey, next: DCFScenarioAssumptions) => void;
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

function formatCompactMoney(value: number | null | undefined, currency: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const prefix = getCurrencyPrefix(currency);
  if (abs >= 1e12) {
    return `${sign}${prefix}${(abs / 1e12).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}T`;
  }
  if (abs >= 1e9) {
    return `${sign}${prefix}${(abs / 1e9).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}B`;
  }
  if (abs >= 1e6) {
    return `${sign}${prefix}${(abs / 1e6).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}M`;
  }
  if (abs >= 1e3) {
    return `${sign}${prefix}${(abs / 1e3).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}K`;
  }
  return `${sign}${prefix}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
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

function formatShares(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) {
    return `${(value / 1e9).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}B`;
  }
  if (value >= 1e6) {
    return `${(value / 1e6).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}M`;
  }
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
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

const SCENARIO_META: Record<
  ScenarioKey,
  { label: string; color: string; pillActive: string; dot: string }
> = {
  bear: {
    label: 'Bear',
    color: '#f43f5e',
    pillActive: 'bg-rose-500/15 border-rose-500/40 text-rose-200',
    dot: 'bg-rose-400',
  },
  base: {
    label: 'Base',
    color: '#8b5cf6',
    pillActive: 'bg-violet-500/15 border-violet-500/40 text-violet-200',
    dot: 'bg-violet-400',
  },
  bull: {
    label: 'Bull',
    color: '#10b981',
    pillActive: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200',
    dot: 'bg-emerald-400',
  },
};

export default function DCFCalculator({
  fundamentals,
  scenarios,
  activeScenario,
  onSelectScenario,
  onChangeScenario,
}: Props) {
  const { currency, anchors } = fundamentals;
  const activeAssumptions = scenarios[activeScenario];

  const scenarioResults = useMemo(
    () => ({
      bear: computeDCF(fundamentals, scenarios.bear),
      base: computeDCF(fundamentals, scenarios.base),
      bull: computeDCF(fundamentals, scenarios.bull),
    }),
    [fundamentals, scenarios],
  );

  const activeResult = scenarioResults[activeScenario];

  const sensitivity = useMemo(
    () => computeSensitivityMatrix(fundamentals, activeAssumptions),
    [fundamentals, activeAssumptions],
  );

  const comparisonData = useMemo(
    () =>
      (['bear', 'base', 'bull'] as ScenarioKey[]).map((key) => {
        const res = scenarioResults[key];
        return {
          key,
          name: SCENARIO_META[key].label,
          fairValue: res.valid ? res.impliedSharePrice : 0,
          valid: res.valid,
          upsidePct: res.upsidePct,
          color: SCENARIO_META[key].color,
        };
      }),
    [scenarioResults],
  );

  const maxChartValue = useMemo(() => {
    const vals = comparisonData.map((d) => d.fairValue);
    if (Number.isFinite(fundamentals.price)) vals.push(fundamentals.price);
    const max = Math.max(...vals, 1);
    return max * 1.18;
  }, [comparisonData, fundamentals.price]);

  const updateField = <K extends keyof DCFScenarioAssumptions>(
    field: K,
    value: DCFScenarioAssumptions[K],
  ) => {
    onChangeScenario(activeScenario, {
      ...activeAssumptions,
      [field]: value,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Scenario & Mode Toolbar */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        {/* Bear / Base / Bull pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(['bear', 'base', 'bull'] as ScenarioKey[]).map((key) => {
            const meta = SCENARIO_META[key];
            const res = scenarioResults[key];
            const isActive = activeScenario === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectScenario(key)}
                className={cn(
                  'flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all',
                  isActive
                    ? meta.pillActive
                    : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
                )}
              >
                <span className={cn('w-2 h-2 rounded-full', meta.dot)} />
                <span>{meta.label}</span>
                <span className="tabular-nums text-[11px] opacity-85">
                  {res.valid ? formatPrice(res.impliedSharePrice, currency) : '—'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right toggles: Horizon, Terminal Method, SBC Adjust */}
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
                  activeAssumptions.horizonYears === yrs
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
                  activeAssumptions.terminalMethod === opt.value
                    ? 'bg-zinc-700 text-white'
                    : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* SBC Adjusted FCF Toggle */}
          <button
            type="button"
            onClick={() => updateField('sbcAdjust', !activeAssumptions.sbcAdjust)}
            className={cn(
              'flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase tracking-widest transition-all',
              activeAssumptions.sbcAdjust
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200',
            )}
            title="Deduct latest Stock-Based Compensation (% of revenue) from projected FCF margin"
          >
            <span
              className={cn(
                'w-2 h-2 rounded-full',
                activeAssumptions.sbcAdjust ? 'bg-amber-400' : 'bg-zinc-600',
              )}
            />
            <span>
              SBC Adjusted FCF
              {anchors.latestSbcPctRevenue != null && Number.isFinite(anchors.latestSbcPctRevenue)
                ? ` (-${formatPct(anchors.latestSbcPctRevenue)})`
                : ''}
            </span>
          </button>
        </div>
      </div>

      {/* Inline validation error banner */}
      {!activeResult.valid && (
        <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            <strong className="font-bold">Invalid DCF assumptions:</strong>{' '}
            {activeResult.error ?? 'Check WACC, terminal growth rate, and base financials.'}
          </span>
        </div>
      )}

      {/* Hero KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
            {SCENARIO_META[activeScenario].label} Fair Value
          </div>
          <div className="text-2xl sm:text-3xl font-light tracking-tight text-white tabular-nums">
            {activeResult.valid ? formatPrice(activeResult.impliedSharePrice, currency) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1 tabular-nums">
            EV {activeResult.valid ? formatCompactMoney(activeResult.enterpriseValue, currency) : '—'}
          </div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
            Current Price
          </div>
          <div className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-200 tabular-nums">
            {fundamentals.price > 0 ? formatPrice(fundamentals.price, currency) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1 tabular-nums">
            Mkt Cap {formatCompactMoney(fundamentals.marketCap, currency)}
          </div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
            Implied Upside
          </div>
          <div
            className={cn(
              'text-2xl sm:text-3xl font-light tracking-tight tabular-nums',
              !activeResult.valid || activeResult.upsidePct == null
                ? 'text-zinc-500'
                : activeResult.upsidePct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400',
            )}
          >
            {activeResult.valid ? formatPct(activeResult.upsidePct, { signed: true }) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {activeResult.valid && activeResult.upsidePct != null
              ? activeResult.upsidePct >= 0
                ? 'Undervalued vs model'
                : 'Overvalued vs model'
              : 'Requires valid quote'}
          </div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
            Margin of Safety
          </div>
          <div
            className={cn(
              'text-2xl sm:text-3xl font-light tracking-tight tabular-nums',
              !activeResult.valid || activeResult.marginOfSafetyPct == null
                ? 'text-zinc-500'
                : activeResult.marginOfSafetyPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400',
            )}
          >
            {activeResult.valid ? formatPct(activeResult.marginOfSafetyPct, { signed: true }) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1 tabular-nums">
            Terminal Share of EV{' '}
            {activeResult.valid ? formatPct(activeResult.terminalShareOfEvPct) : '—'}
          </div>
        </div>
      </div>

      {/* Main 2-column grid: Sliders + Bear/Base/Bull Chart & Valuation Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Assumptions Sliders */}
        <div className="lg:col-span-6 bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              {SCENARIO_META[activeScenario].label} Case Assumptions ({activeAssumptions.horizonYears}Y)
            </span>
            <span className="text-[10px] text-zinc-500">Quote Currency: {currency}</span>
          </div>

          <SliderControl
            label="Revenue Growth Rate"
            hint={
              anchors.revenueCagr5Y != null
                ? `5Y hist ${formatPct(anchors.revenueCagr5Y, { signed: true })}`
                : undefined
            }
            value={activeAssumptions.revenueGrowthPct}
            min={-10}
            max={50}
            step={0.5}
            suffix="%"
            onChange={(val) => updateField('revenueGrowthPct', val)}
          />

          <SliderControl
            label="Target FCF Margin"
            hint={
              anchors.avgFcfMargin5Y != null
                ? `5Y avg ${formatPct(anchors.avgFcfMargin5Y)}`
                : undefined
            }
            value={activeAssumptions.targetFcfMarginPct}
            min={-10}
            max={65}
            step={0.5}
            suffix="%"
            onChange={(val) => updateField('targetFcfMarginPct', val)}
          />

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
            value={activeAssumptions.waccPct}
            min={4}
            max={20}
            step={0.25}
            suffix="%"
            onChange={(val) => updateField('waccPct', val)}
          />

          {activeAssumptions.terminalMethod === 'perpetuity' ? (
            <SliderControl
              label="Terminal Growth Rate (TGR)"
              hint="Must be < WACC"
              value={activeAssumptions.terminalGrowthPct}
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
              value={activeAssumptions.terminalMultiple}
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
            value={activeAssumptions.shareChangePct}
            min={-10}
            max={10}
            step={0.25}
            suffix="%"
            onChange={(val) => updateField('shareChangePct', val)}
          />
        </div>

        {/* Bear / Base / Bull Bar Chart + Equity Bridge */}
        <div className="lg:col-span-6 bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              Bear / Base / Bull vs. Current Price
            </span>
            <span className="text-[11px] text-zinc-400 tabular-nums">
              Current: <strong className="text-white">{formatPrice(fundamentals.price, currency)}</strong>
            </span>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={comparisonData}
                margin={{ top: 22, right: 16, bottom: 4, left: 4 }}
                barCategoryGap="28%"
              >
                <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 6" />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fontWeight: 700, fill: '#a1a1aa' }}
                />
                <YAxis
                  domain={[0, maxChartValue]}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10, fill: '#71717a' }}
                  tickFormatter={(v: number) => formatPrice(v, currency)}
                  width={68}
                />
                <Tooltip
                  cursor={{ fill: '#27272a', fillOpacity: 0.4 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as (typeof comparisonData)[number];
                    return (
                      <div className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs shadow-xl">
                        <div className="font-bold text-white mb-1">{item.name} Case</div>
                        <div className="text-zinc-300 tabular-nums">
                          Fair Value:{' '}
                          <span className="font-bold text-white">
                            {item.valid ? formatPrice(item.fairValue, currency) : 'Invalid'}
                          </span>
                        </div>
                        {item.valid && item.upsidePct != null && (
                          <div
                            className={cn(
                              'tabular-nums font-semibold mt-0.5',
                              item.upsidePct >= 0 ? 'text-emerald-400' : 'text-rose-400',
                            )}
                          >
                            {formatPct(item.upsidePct, { signed: true })} vs current
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                {fundamentals.price > 0 && (
                  <ReferenceLine
                    y={fundamentals.price}
                    stroke="#e4e4e7"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                  />
                )}
                <Bar dataKey="fairValue" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {comparisonData.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={entry.color}
                      fillOpacity={entry.key === activeScenario ? 0.95 : 0.55}
                    />
                  ))}
                  <LabelList
                    dataKey="fairValue"
                    position="top"
                    formatter={(val: unknown) =>
                      typeof val === 'number' && val > 0 ? formatPrice(val, currency) : '—'
                    }
                    style={{ fontSize: 10, fontWeight: 700, fill: '#e4e4e7' }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Compact Valuation Bridge */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-zinc-800/80 text-xs">
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg px-2.5 py-2">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">PV of FCFs</div>
              <div className="font-bold text-zinc-100 tabular-nums mt-0.5">
                {activeResult.valid ? formatCompactMoney(activeResult.pvOfFcfs, currency) : '—'}
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg px-2.5 py-2">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">PV Terminal</div>
              <div className="font-bold text-zinc-100 tabular-nums mt-0.5">
                {activeResult.valid ? formatCompactMoney(activeResult.terminalValuePV, currency) : '—'}
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg px-2.5 py-2">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">Net Cash</div>
              <div
                className={cn(
                  'font-bold tabular-nums mt-0.5',
                  activeResult.netCash >= 0 ? 'text-emerald-400' : 'text-rose-400',
                )}
              >
                {formatCompactMoney(activeResult.netCash, currency)}
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg px-2.5 py-2">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">Equity Value</div>
              <div className="font-bold text-white tabular-nums mt-0.5">
                {activeResult.valid ? formatCompactMoney(activeResult.equityValue, currency) : '—'}
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg px-2.5 py-2 col-span-2 sm:col-span-1">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">Proj. Shares</div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {activeResult.valid ? formatShares(activeResult.terminalShares) : '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 5x5 WACC x Terminal Sensitivity Matrix */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              5×5 Sensitivity Matrix
            </span>
            <span className="ml-2 text-xs text-zinc-500">
              WACC (rows) ×{' '}
              {sensitivity.terminalMethod === 'perpetuity'
                ? 'Terminal Growth Rate (cols)'
                : 'Exit EV/FCF Multiple (cols)'}
            </span>
          </div>
          <div className="flex items-center gap-3 text-[10px] text-zinc-400">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/25 border border-emerald-500/40" />
              Above Current
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/25 border border-rose-500/40" />
              Below Current
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm ring-1 ring-violet-400 bg-violet-500/20" />
              Active Case
            </span>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full border-collapse min-w-[560px]">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/50 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                <th className="py-2.5 px-3 text-left">
                  WACC \ {sensitivity.terminalMethod === 'perpetuity' ? 'TGR' : 'EV/FCF'}
                </th>
                {sensitivity.colValues.map((colVal, colIdx) => (
                  <th
                    key={`${colVal}-${colIdx}`}
                    className={cn(
                      'py-2.5 px-3 text-center tabular-nums',
                      colIdx === sensitivity.baseColIndex ? 'text-violet-300' : 'text-zinc-400',
                    )}
                  >
                    {sensitivity.terminalMethod === 'perpetuity'
                      ? formatPct(colVal, { digits: 2 })
                      : `${colVal.toLocaleString(undefined, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}x`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {sensitivity.rowWaccPcts.map((waccVal, rowIdx) => (
                <tr key={`${waccVal}-${rowIdx}`}>
                  <td
                    className={cn(
                      'py-2.5 px-3 text-xs font-bold tabular-nums bg-zinc-950/40 border-r border-zinc-800/70',
                      rowIdx === sensitivity.baseRowIndex ? 'text-violet-300' : 'text-zinc-400',
                    )}
                  >
                    {formatPct(waccVal, { digits: 2 })}
                  </td>
                  {sensitivity.cells[rowIdx].map((cell, colIdx) => {
                    const isCenter =
                      rowIdx === sensitivity.baseRowIndex && colIdx === sensitivity.baseColIndex;
                    const upside = cell.upsidePct;
                    let cellTone = 'bg-zinc-950/50 text-zinc-600';
                    if (cell.valid) {
                      if (upside != null && upside >= 20) {
                        cellTone = 'bg-emerald-500/20 text-emerald-200';
                      } else if (upside != null && upside > 0) {
                        cellTone = 'bg-emerald-500/10 text-emerald-300';
                      } else if (upside != null && upside <= -20) {
                        cellTone = 'bg-rose-500/20 text-rose-200';
                      } else if (upside != null && upside < 0) {
                        cellTone = 'bg-rose-500/10 text-rose-300';
                      } else {
                        cellTone = 'bg-zinc-900 text-zinc-200';
                      }
                    }

                    return (
                      <td
                        key={`${rowIdx}-${colIdx}`}
                        className={cn(
                          'py-2 px-2.5 text-center border-r last:border-r-0 border-zinc-800/50 transition-colors',
                          cellTone,
                          isCenter && 'ring-2 ring-inset ring-violet-400 font-bold',
                        )}
                      >
                        {cell.valid && cell.impliedSharePrice != null ? (
                          <div className="flex flex-col items-center">
                            <span className="text-xs font-bold tabular-nums">
                              {formatPrice(cell.impliedSharePrice, currency)}
                            </span>
                            {upside != null && (
                              <span className="text-[10px] opacity-80 tabular-nums">
                                {formatPct(upside, { signed: true, digits: 0 })}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-zinc-600">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Year-by-Year PV Cash Flow Projection Table */}
      {activeResult.valid && activeResult.projections.length > 0 && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              Year-by-Year Projected Cash Flows ({activeAssumptions.horizonYears}Y)
            </span>
            <span className="text-[11px] text-zinc-500 tabular-nums">
              Discounted at {formatPct(activeAssumptions.waccPct, { digits: 2 })} WACC
            </span>
          </div>
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[620px]">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/50 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                  <th className="py-2.5 px-4">Year</th>
                  <th className="py-2.5 px-4 text-right">Projected Revenue</th>
                  <th className="py-2.5 px-4 text-right">FCF Margin</th>
                  <th className="py-2.5 px-4 text-right">Projected FCF</th>
                  <th className="py-2.5 px-4 text-right">Discount Factor</th>
                  <th className="py-2.5 px-4 text-right">PV of FCF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-xs">
                {activeResult.projections.map((row) => (
                  <tr key={row.year} className="hover:bg-zinc-800/30 transition-colors">
                    <td className="py-2 px-4 font-semibold text-zinc-200 tabular-nums">
                      FY{row.fiscalYear}E{' '}
                      <span className="text-[10px] font-normal text-zinc-500">(Y{row.year})</span>
                    </td>
                    <td className="py-2 px-4 text-right font-medium text-zinc-100 tabular-nums">
                      {formatCompactMoney(row.revenue, currency)}
                    </td>
                    <td className="py-2 px-4 text-right text-zinc-300 tabular-nums">
                      {formatPct(row.fcfMarginPct)}
                    </td>
                    <td
                      className={cn(
                        'py-2 px-4 text-right font-medium tabular-nums',
                        row.fcf < 0 ? 'text-rose-400' : 'text-zinc-100',
                      )}
                    >
                      {formatCompactMoney(row.fcf, currency)}
                    </td>
                    <td className="py-2 px-4 text-right text-zinc-400 tabular-nums">
                      {row.discountFactor.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                      x
                    </td>
                    <td
                      className={cn(
                        'py-2 px-4 text-right font-bold tabular-nums',
                        row.pvFcf < 0 ? 'text-rose-400' : 'text-violet-300',
                      )}
                    >
                      {formatCompactMoney(row.pvFcf, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-700/80 bg-zinc-950/60 text-xs font-bold">
                  <td className="py-2.5 px-4 text-zinc-300" colSpan={3}>
                    Sum of PV FCFs + PV Terminal Value ({formatCompactMoney(activeResult.terminalValuePV, currency)})
                  </td>
                  <td className="py-2.5 px-4 text-right text-zinc-400 tabular-nums">
                    TV: {formatCompactMoney(activeResult.terminalValue, currency)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-zinc-400">EV</td>
                  <td className="py-2.5 px-4 text-right text-white tabular-nums">
                    {formatCompactMoney(activeResult.enterpriseValue, currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
