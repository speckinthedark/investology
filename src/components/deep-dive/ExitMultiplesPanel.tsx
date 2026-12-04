import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, TrendingUp } from 'lucide-react';
import { DeepDiveFundamentals, ExitMultiplesAssumptions } from '../../types';
import { computeExitMultiples } from '../../lib/valuationMath';
import { cn } from '../../lib/utils';

interface Props {
  fundamentals: DeepDiveFundamentals;
  assumptions: ExitMultiplesAssumptions;
  onChange: (next: ExitMultiplesAssumptions) => void;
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

export default function ExitMultiplesPanel({ fundamentals, assumptions, onChange }: Props) {
  const { currency, anchors } = fundamentals;

  const result = useMemo(
    () => computeExitMultiples(fundamentals, assumptions),
    [fundamentals, assumptions],
  );

  const latestFiscalYear = useMemo(() => {
    const sorted = [...fundamentals.annuals]
      .filter((r) => r.revenue != null && Number.isFinite(r.revenue))
      .sort((a, b) => a.fiscalYear - b.fiscalYear);
    return sorted.at(-1)?.fiscalYear ?? new Date().getUTCFullYear();
  }, [fundamentals.annuals]);

  const targetYear = latestFiscalYear + assumptions.horizonYears;

  const updateField = <K extends keyof ExitMultiplesAssumptions>(
    field: K,
    value: ExitMultiplesAssumptions[K],
  ) => {
    onChange({
      ...assumptions,
      [field]: value,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Horizon Toolbar */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-bold text-zinc-200">
            Exit Multiples &amp; Implied IRR ({assumptions.horizonYears}Y → FY{targetYear}E)
          </span>
        </div>

        <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
          {([5, 10] as const).map((yrs) => (
            <button
              key={yrs}
              type="button"
              onClick={() => updateField('horizonYears', yrs)}
              className={cn(
                'px-3 py-1 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all',
                assumptions.horizonYears === yrs
                  ? 'bg-zinc-700 text-white'
                  : 'text-zinc-500 hover:text-zinc-300',
              )}
            >
              {yrs}Y Horizon
            </button>
          ))}
        </div>
      </div>

      {!result.valid && (
        <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            <strong className="font-bold">Invalid Exit Multiples inputs:</strong>{' '}
            {result.error ?? 'Check growth, margin, and share count assumptions.'}
          </span>
        </div>
      )}

      {/* Side-by-side EV/FCF Exit and P/E Exit Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* EV/FCF Exit Card */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-violet-400">
                EV / FCF Exit
              </div>
              <div className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                At{' '}
                {assumptions.targetEvFcfMultiple.toLocaleString(undefined, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
                x Year-{assumptions.horizonYears} FCF + Net Cash
              </div>
            </div>
            <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold text-violet-300 tabular-nums">
              FY{targetYear}E
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Future Price
              </div>
              <div className="text-2xl sm:text-3xl font-light tracking-tight text-white tabular-nums mt-1">
                {result.valid ? formatPrice(result.evFcf.futureSharePrice, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Total Return
              </div>
              <div
                className={cn(
                  'text-xl sm:text-2xl font-bold tabular-nums mt-1.5',
                  !result.valid || result.evFcf.totalReturnPct == null
                    ? 'text-zinc-500'
                    : result.evFcf.totalReturnPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400',
                )}
              >
                {result.valid ? formatPct(result.evFcf.totalReturnPct, { signed: true }) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Annualized IRR
              </div>
              <div
                className={cn(
                  'text-xl sm:text-2xl font-bold tabular-nums mt-1.5',
                  !result.valid || result.evFcf.annualizedIrrPct == null
                    ? 'text-zinc-500'
                    : result.evFcf.annualizedIrrPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400',
                )}
              >
                {result.valid ? formatPct(result.evFcf.annualizedIrrPct, { signed: true }) : '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-zinc-800/80 text-xs">
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                FY{targetYear}E FCF/Sh
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {result.valid ? formatPrice(result.evFcf.futureMetricPerShare, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Future EV
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {result.valid ? formatCompactMoney(result.evFcf.futureEnterpriseValue, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Future Equity
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {result.valid ? formatCompactMoney(result.evFcf.futureEquityValue, currency) : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* P/E Exit Card */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-sky-400">
                P / E Exit
              </div>
              <div className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                At{' '}
                {assumptions.targetPeMultiple.toLocaleString(undefined, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
                x Year-{assumptions.horizonYears} EPS
              </div>
            </div>
            <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-bold text-sky-300 tabular-nums">
              FY{targetYear}E
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Future Price
              </div>
              <div className="text-2xl sm:text-3xl font-light tracking-tight text-white tabular-nums mt-1">
                {result.valid ? formatPrice(result.pe.futureSharePrice, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Total Return
              </div>
              <div
                className={cn(
                  'text-xl sm:text-2xl font-bold tabular-nums mt-1.5',
                  !result.valid || result.pe.totalReturnPct == null
                    ? 'text-zinc-500'
                    : result.pe.totalReturnPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400',
                )}
              >
                {result.valid ? formatPct(result.pe.totalReturnPct, { signed: true }) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Annualized IRR
              </div>
              <div
                className={cn(
                  'text-xl sm:text-2xl font-bold tabular-nums mt-1.5',
                  !result.valid || result.pe.annualizedIrrPct == null
                    ? 'text-zinc-500'
                    : result.pe.annualizedIrrPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400',
                )}
              >
                {result.valid ? formatPct(result.pe.annualizedIrrPct, { signed: true }) : '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-zinc-800/80 text-xs">
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                FY{targetYear}E EPS
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {result.valid ? formatPrice(result.pe.futureMetricPerShare, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Current Price
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {fundamentals.price > 0 ? formatPrice(fundamentals.price, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Future Equity
              </div>
              <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
                {result.valid ? formatCompactMoney(result.pe.futureEquityValue, currency) : '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Assumptions Controls Grid */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
          <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            Exit Multiple Assumptions
          </span>
          <span className="text-[10px] text-zinc-500">Quote Currency: {currency}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <SliderControl
            label="Revenue Growth Rate"
            hint={
              anchors.revenueCagr5Y != null
                ? `5Y hist ${formatPct(anchors.revenueCagr5Y, { signed: true })}`
                : undefined
            }
            value={assumptions.revenueGrowthPct}
            min={-10}
            max={50}
            step={0.5}
            suffix="%"
            onChange={(val) => updateField('revenueGrowthPct', val)}
          />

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

          <SliderControl
            label="Target Net Margin"
            hint={
              anchors.latestNetMargin != null
                ? `Latest ${formatPct(anchors.latestNetMargin)}`
                : undefined
            }
            value={assumptions.targetNetMarginPct}
            min={-10}
            max={65}
            step={0.5}
            suffix="%"
            onChange={(val) => updateField('targetNetMarginPct', val)}
          />

          <SliderControl
            label="Target EV / FCF Multiple"
            hint="Terminal exit multiple"
            value={assumptions.targetEvFcfMultiple}
            min={4}
            max={60}
            step={0.5}
            suffix="x"
            onChange={(val) => updateField('targetEvFcfMultiple', val)}
          />

          <SliderControl
            label="Target P / E Multiple"
            hint="Terminal exit multiple"
            value={assumptions.targetPeMultiple}
            min={4}
            max={60}
            step={0.5}
            suffix="x"
            onChange={(val) => updateField('targetPeMultiple', val)}
          />
        </div>
      </div>

      {/* Projected Year N Fundamentals Summary */}
      {result.valid && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-3">
            Projected FY{targetYear}E Fundamentals
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Base → FY{targetYear}E Rev
              </div>
              <div className="font-bold text-white tabular-nums mt-1">
                {formatCompactMoney(result.projectedRevenue, currency)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                from {formatCompactMoney(result.baseRevenue, currency)}
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Projected FCF
              </div>
              <div className="font-bold text-zinc-100 tabular-nums mt-1">
                {formatCompactMoney(result.projectedFcf, currency)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                {formatPct(assumptions.targetFcfMarginPct)} margin
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Projected Net Inc.
              </div>
              <div className="font-bold text-zinc-100 tabular-nums mt-1">
                {formatCompactMoney(result.projectedNetIncome, currency)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                {formatPct(assumptions.targetNetMarginPct)} margin
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Projected Shares
              </div>
              <div className="font-bold text-zinc-100 tabular-nums mt-1">
                {formatShares(result.projectedShares)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                {formatPct(assumptions.shareChangePct, { signed: true })}/yr
              </div>
            </div>
            <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3 col-span-2 sm:col-span-1">
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Net Cash Added
              </div>
              <div
                className={cn(
                  'font-bold tabular-nums mt-1',
                  result.netCash >= 0 ? 'text-emerald-400' : 'text-rose-400',
                )}
              >
                {formatCompactMoney(result.netCash, currency)}
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">EV/FCF bridge</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
