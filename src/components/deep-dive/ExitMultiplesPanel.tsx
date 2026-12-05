import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  DeepDiveFundamentals,
  ExitMultiplesAssumptions,
  ExitMultipleType,
} from '../../types';
import {
  computeExitMultiples,
  computeHistoricalBookValueCagr,
  EXIT_MULTIPLE_TYPES,
} from '../../lib/valuationMath';
import { cn } from '../../lib/utils';

interface Props {
  fundamentals: DeepDiveFundamentals;
  assumptions: ExitMultiplesAssumptions;
  savedMultiples: ReadonlySet<ExitMultipleType>;
  onSelectMultiple: (next: ExitMultipleType) => void;
  onChange: (next: ExitMultiplesAssumptions) => void;
}

interface MultipleMeta {
  selectorLabel: string;
  title: string;
  metricCaption: string;
  perShareLabel: string;
  currentMultipleLabel: string;
  accentText: string;
  badgeClass: string;
  activeTabClass: string;
  cardBorderClass: string;
  sliderAccentClass: string;
  focusBorderClass: string;
}

const MULTIPLE_META: Record<ExitMultipleType, MultipleMeta> = {
  'ev-fcf': {
    selectorLabel: 'EV / FCF',
    title: 'EV / FCF Exit Valuation',
    metricCaption: 'FCF',
    perShareLabel: 'FCF/Sh',
    currentMultipleLabel: 'Current EV/FCF',
    accentText: 'text-violet-400',
    badgeClass: 'bg-violet-500/15 border-violet-500/30 text-violet-300',
    activeTabClass: 'bg-violet-500/20 border-violet-500/40 text-violet-200',
    cardBorderClass: 'border-violet-500/25',
    sliderAccentClass: 'accent-violet-500',
    focusBorderClass: 'focus:border-violet-500',
  },
  pe: {
    selectorLabel: 'P / E',
    title: 'P / E Exit Valuation',
    metricCaption: 'EPS',
    perShareLabel: 'EPS',
    currentMultipleLabel: 'Current P/E',
    accentText: 'text-sky-400',
    badgeClass: 'bg-sky-500/15 border-sky-500/30 text-sky-300',
    activeTabClass: 'bg-sky-500/20 border-sky-500/40 text-sky-200',
    cardBorderClass: 'border-sky-500/25',
    sliderAccentClass: 'accent-sky-500',
    focusBorderClass: 'focus:border-sky-500',
  },
  ps: {
    selectorLabel: 'P / S',
    title: 'P / S Exit Valuation',
    metricCaption: 'Revenue',
    perShareLabel: 'Rev/Sh',
    currentMultipleLabel: 'Current P/S',
    accentText: 'text-amber-400',
    badgeClass: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
    activeTabClass: 'bg-amber-500/20 border-amber-500/40 text-amber-200',
    cardBorderClass: 'border-amber-500/25',
    sliderAccentClass: 'accent-amber-500',
    focusBorderClass: 'focus:border-amber-500',
  },
  pb: {
    selectorLabel: 'P / B',
    title: 'P / B Exit Valuation',
    metricCaption: 'Book Value',
    perShareLabel: 'BVPS',
    currentMultipleLabel: 'Current P/B',
    accentText: 'text-emerald-400',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
    activeTabClass: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200',
    cardBorderClass: 'border-emerald-500/25',
    sliderAccentClass: 'accent-emerald-500',
    focusBorderClass: 'focus:border-emerald-500',
  },
};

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
  const zeroThreshold = 0.5 * Math.pow(10, -digits);
  const normalized = Math.abs(value) < zeroThreshold ? 0 : value;
  const sign = opts?.signed && normalized > 0 ? '+' : '';
  return `${sign}${normalized.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

function formatMultiple(
  value: number | null | undefined,
  minDigits = 1,
  maxDigits = 1,
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  })}x`;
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

function getSignedColorClass(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'text-zinc-500';
  if (value > 0.05) return 'text-emerald-400';
  if (value < -0.05) return 'text-rose-400';
  return 'text-zinc-300';
}

interface SliderControlProps {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  sliderAccentClass: string;
  focusBorderClass: string;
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
  sliderAccentClass,
  focusBorderClass,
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
          {hint && <span className="ml-2 text-[10px] text-zinc-500 tabular-nums">{hint}</span>}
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
            className={cn(
              'w-20 bg-zinc-950 border border-zinc-700/80 rounded-md px-2 py-1 text-right text-xs font-bold text-white tabular-nums focus:outline-none',
              focusBorderClass,
            )}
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
        className={cn(
          'w-full cursor-pointer h-1.5 bg-zinc-800 rounded-lg',
          sliderAccentClass,
        )}
      />
    </div>
  );
}

export default function ExitMultiplesPanel({
  fundamentals,
  assumptions,
  savedMultiples,
  onSelectMultiple,
  onChange,
}: Props) {
  const { currency, anchors } = fundamentals;
  const multipleType: ExitMultipleType = assumptions.multipleType ?? 'ev-fcf';
  const meta = MULTIPLE_META[multipleType];

  const result = useMemo(
    () => computeExitMultiples(fundamentals, assumptions),
    [fundamentals, assumptions],
  );

  const { bookValueCagr5Y } = useMemo(
    () => computeHistoricalBookValueCagr(fundamentals.annuals),
    [fundamentals.annuals],
  );

  const latestFiscalYear = useMemo(() => {
    const sorted = [...fundamentals.annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
    if (multipleType === 'pb') {
      const latestBvRow = [...sorted]
        .reverse()
        .find(
          (r) =>
            r.totalAssets != null &&
            Number.isFinite(r.totalAssets) &&
            r.totalLiabilities != null &&
            Number.isFinite(r.totalLiabilities),
        );
      if (latestBvRow) return latestBvRow.fiscalYear;
    }
    const latestRevRow = [...sorted]
      .reverse()
      .find((r) => r.revenue != null && Number.isFinite(r.revenue));
    return latestRevRow?.fiscalYear ?? sorted.at(-1)?.fiscalYear ?? new Date().getUTCFullYear();
  }, [fundamentals.annuals, multipleType]);

  const targetYear = latestFiscalYear + assumptions.horizonYears;

  const discountRatePct = Number.isFinite(assumptions.discountRatePct)
    ? (assumptions.discountRatePct as number)
    : 10;
  const bookValueGrowthPct = Number.isFinite(assumptions.bookValueGrowthPct)
    ? (assumptions.bookValueGrowthPct as number)
    : 8;
  const targetPsMultiple = Number.isFinite(assumptions.targetPsMultiple)
    ? (assumptions.targetPsMultiple as number)
    : 5;
  const targetPbMultiple = Number.isFinite(assumptions.targetPbMultiple)
    ? (assumptions.targetPbMultiple as number)
    : 2;

  const activeTargetMultiple = useMemo(() => {
    switch (multipleType) {
      case 'ev-fcf':
        return assumptions.targetEvFcfMultiple;
      case 'pe':
        return assumptions.targetPeMultiple;
      case 'ps':
        return targetPsMultiple;
      case 'pb':
        return targetPbMultiple;
    }
  }, [
    multipleType,
    assumptions.targetEvFcfMultiple,
    assumptions.targetPeMultiple,
    targetPsMultiple,
    targetPbMultiple,
  ]);

  const discountFactor = Math.pow(1 + result.discountRatePct / 100, assumptions.horizonYears);
  const baseDilutedShares = fundamentals.latestBalanceSheet?.dilutedShares ?? 0;
  const baseRevPerShare =
    baseDilutedShares > 0 && result.baseRevenue > 0
      ? result.baseRevenue / baseDilutedShares
      : null;
  const baseBvps =
    baseDilutedShares > 0 && result.baseBookValue != null && result.baseBookValue > 0
      ? result.baseBookValue / baseDilutedShares
      : null;

  const updateField = <K extends keyof ExitMultiplesAssumptions>(
    field: K,
    value: ExitMultiplesAssumptions[K],
  ) => {
    onChange({
      ...assumptions,
      multipleType,
      [field]: value,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Toolbar: 4-way Multiple Selector + Horizon Toggle */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5 overflow-x-auto max-w-full"
          role="group"
          aria-label="Exit multiple selector"
        >
          {EXIT_MULTIPLE_TYPES.map((type) => {
            const typeMeta = MULTIPLE_META[type];
            const isActive = multipleType === type;
            const isSaved = savedMultiples.has(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectMultiple(type)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-bold transition-all whitespace-nowrap',
                  isActive
                    ? typeMeta.activeTabClass
                    : 'border-transparent text-zinc-400 hover:text-zinc-200',
                )}
              >
                <span>{typeMeta.selectorLabel}</span>
                {isSaved && (
                  <span
                    aria-label="Saved"
                    title="Saved model"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                  />
                )}
              </button>
            );
          })}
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

      {/* Invalid Inputs Banner */}
      {!result.valid && (
        <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            <strong className="font-bold">Invalid Exit Multiple inputs:</strong>{' '}
            {result.error ?? 'Check growth, margin, multiple, and share count assumptions.'}
          </span>
        </div>
      )}

      {/* Single Focused Hero Valuation Card */}
      <div
        className={cn(
          'bg-zinc-900 border rounded-xl p-5 flex flex-col gap-4',
          meta.cardBorderClass,
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800/80 pb-3">
          <div className="min-w-0">
            <div className={cn('text-[10px] font-bold uppercase tracking-widest', meta.accentText)}>
              {meta.title}
            </div>
            <div className="text-xs text-zinc-400 mt-0.5 tabular-nums">
              At{' '}
              {formatMultiple(
                activeTargetMultiple,
                1,
                multipleType === 'pb' ? 2 : 1,
              )}{' '}
              FY{targetYear}E {meta.metricCaption} · Discounted at{' '}
              {formatPct(discountRatePct, { digits: 1 })}/yr
            </div>
          </div>
          <span
            className={cn(
              'px-2.5 py-0.5 rounded border text-[10px] font-bold tabular-nums shrink-0',
              meta.badgeClass,
            )}
          >
            FY{targetYear}E
          </span>
        </div>

        {/* Primary 3-col KPI Row: Present Fair Value Today */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Fair Value Today
            </div>
            <div className="text-3xl sm:text-4xl font-light tracking-tight text-white tabular-nums mt-1">
              {result.valid ? formatPrice(result.selected.presentFairValue, currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Upside Today
            </div>
            <div
              className={cn(
                'text-2xl sm:text-3xl font-bold tabular-nums mt-1',
                result.valid ? getSignedColorClass(result.selected.presentUpsidePct) : 'text-zinc-500',
              )}
            >
              {result.valid
                ? formatPct(result.selected.presentUpsidePct, { signed: true })
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Margin of Safety
            </div>
            <div
              className={cn(
                'text-2xl sm:text-3xl font-bold tabular-nums mt-1',
                result.valid
                  ? getSignedColorClass(result.selected.marginOfSafetyPct)
                  : 'text-zinc-500',
              )}
            >
              {result.valid
                ? formatPct(result.selected.marginOfSafetyPct, { signed: true })
                : '—'}
            </div>
          </div>
        </div>

        {/* Secondary 3-col Row: Future Target Price, Total Return, Annualized IRR */}
        <div className="grid grid-cols-3 gap-3 pt-3.5 border-t border-zinc-800/80">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              FY{targetYear}E Target Price
            </div>
            <div className="text-lg sm:text-xl font-semibold tracking-tight text-zinc-100 tabular-nums mt-1">
              {result.valid ? formatPrice(result.selected.futureSharePrice, currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Total Return
            </div>
            <div
              className={cn(
                'text-lg sm:text-xl font-bold tabular-nums mt-1',
                result.valid
                  ? getSignedColorClass(result.selected.totalReturnPct)
                  : 'text-zinc-500',
              )}
            >
              {result.valid ? formatPct(result.selected.totalReturnPct, { signed: true }) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Annualized IRR
            </div>
            <div
              className={cn(
                'text-lg sm:text-xl font-bold tabular-nums mt-1',
                result.valid
                  ? getSignedColorClass(result.selected.annualizedIrrPct)
                  : 'text-zinc-500',
              )}
            >
              {result.valid
                ? formatPct(result.selected.annualizedIrrPct, { signed: true })
                : '—'}
            </div>
          </div>
        </div>

        {/* Footer 3-col Breakdown tailored to multipleType */}
        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-zinc-800/80 text-xs">
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
              FY{targetYear}E {meta.perShareLabel}
            </div>
            <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
              {result.valid ? formatPrice(result.selected.futureMetricPerShare, currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
              {multipleType === 'ev-fcf' ? 'Future EV' : meta.currentMultipleLabel}
            </div>
            <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
              {multipleType === 'ev-fcf'
                ? result.valid
                  ? formatCompactMoney(result.selected.futureEnterpriseValue, currency)
                  : '—'
                : formatMultiple(result.currentMultiple, 1, 1)}
            </div>
          </div>
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
              Future Equity
            </div>
            <div className="font-bold text-zinc-200 tabular-nums mt-0.5">
              {result.valid ? formatCompactMoney(result.selected.futureEquityValue, currency) : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Multiple-Specific Assumptions Controls Grid */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
          <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            {meta.selectorLabel} Assumptions
          </span>
          <span className="text-[10px] text-zinc-500">Quote Currency: {currency}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          {multipleType !== 'pb' && (
            <SliderControl
              key={`${multipleType}-revenueGrowthPct`}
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
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('revenueGrowthPct', val)}
            />
          )}

          {multipleType === 'pb' && (
            <SliderControl
              key="pb-bookValueGrowthPct"
              label="Book Value Growth Rate"
              hint={
                bookValueCagr5Y != null
                  ? `5Y hist ${formatPct(bookValueCagr5Y, { signed: true })}`
                  : undefined
              }
              value={bookValueGrowthPct}
              min={-10}
              max={40}
              step={0.5}
              suffix="%"
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('bookValueGrowthPct', val)}
            />
          )}

          {multipleType === 'ev-fcf' && (
            <SliderControl
              key="ev-fcf-targetFcfMarginPct"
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
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetFcfMarginPct', val)}
            />
          )}

          {multipleType === 'pe' && (
            <SliderControl
              key="pe-targetNetMarginPct"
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
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetNetMarginPct', val)}
            />
          )}

          <SliderControl
            key={`${multipleType}-shareChangePct`}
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
            sliderAccentClass={meta.sliderAccentClass}
            focusBorderClass={meta.focusBorderClass}
            onChange={(val) => updateField('shareChangePct', val)}
          />

          {multipleType === 'ev-fcf' && (
            <SliderControl
              key="ev-fcf-targetEvFcfMultiple"
              label="Target EV / FCF Multiple"
              hint={
                result.currentMultiple != null
                  ? `Current ${formatMultiple(result.currentMultiple)}`
                  : 'Terminal exit multiple'
              }
              value={assumptions.targetEvFcfMultiple}
              min={4}
              max={60}
              step={0.5}
              suffix="x"
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetEvFcfMultiple', val)}
            />
          )}

          {multipleType === 'pe' && (
            <SliderControl
              key="pe-targetPeMultiple"
              label="Target P / E Multiple"
              hint={
                result.currentMultiple != null
                  ? `Current ${formatMultiple(result.currentMultiple)}`
                  : 'Terminal exit multiple'
              }
              value={assumptions.targetPeMultiple}
              min={4}
              max={60}
              step={0.5}
              suffix="x"
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetPeMultiple', val)}
            />
          )}

          {multipleType === 'ps' && (
            <SliderControl
              key="ps-targetPsMultiple"
              label="Target P / S Multiple"
              hint={
                result.currentMultiple != null
                  ? `Current ${formatMultiple(result.currentMultiple)}`
                  : 'Terminal exit multiple'
              }
              value={targetPsMultiple}
              min={0.5}
              max={40}
              step={0.5}
              suffix="x"
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetPsMultiple', val)}
            />
          )}

          {multipleType === 'pb' && (
            <SliderControl
              key="pb-targetPbMultiple"
              label="Target P / B Multiple"
              hint={
                result.currentMultiple != null
                  ? `Current ${formatMultiple(result.currentMultiple)}`
                  : 'Terminal exit multiple'
              }
              value={targetPbMultiple}
              min={0.25}
              max={20}
              step={0.25}
              suffix="x"
              sliderAccentClass={meta.sliderAccentClass}
              focusBorderClass={meta.focusBorderClass}
              onChange={(val) => updateField('targetPbMultiple', val)}
            />
          )}

          <SliderControl
            key={`${multipleType}-discountRatePct`}
            label="Discount Rate / Target Return"
            hint="Annual hurdle rate"
            value={discountRatePct}
            min={4}
            max={25}
            step={0.5}
            suffix="%"
            sliderAccentClass={meta.sliderAccentClass}
            focusBorderClass={meta.focusBorderClass}
            onChange={(val) => updateField('discountRatePct', val)}
          />
        </div>
      </div>

      {/* Projected FY+N Fundamentals Strip */}
      {result.valid && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-3">
            Projected FY{targetYear}E Fundamentals
          </div>
          <div
            className={cn(
              'grid gap-3 text-xs',
              multipleType === 'ev-fcf'
                ? 'grid-cols-2 sm:grid-cols-5'
                : 'grid-cols-2 sm:grid-cols-4',
            )}
          >
            {multipleType === 'ev-fcf' && (
              <>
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
                    Net Cash Added
                  </div>
                  <div
                    className={cn(
                      'font-bold tabular-nums mt-1',
                      result.netCash > 0
                        ? 'text-emerald-400'
                        : result.netCash < 0
                          ? 'text-rose-400'
                          : 'text-zinc-300',
                    )}
                  >
                    {formatCompactMoney(result.netCash, currency)}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-0.5">EV/FCF bridge</div>
                </div>
              </>
            )}

            {multipleType === 'pe' && (
              <>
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
                    Projected Net Inc.
                  </div>
                  <div className="font-bold text-zinc-100 tabular-nums mt-1">
                    {formatCompactMoney(result.projectedNetIncome, currency)}
                  </div>
                  <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                    {formatPct(assumptions.targetNetMarginPct)} margin
                  </div>
                </div>
              </>
            )}

            {multipleType === 'ps' && (
              <>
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
                    Projected Rev/Sh
                  </div>
                  <div className="font-bold text-zinc-100 tabular-nums mt-1">
                    {formatPrice(result.selected.futureMetricPerShare, currency)}
                  </div>
                  <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                    from {formatPrice(baseRevPerShare, currency)}
                  </div>
                </div>
              </>
            )}

            {multipleType === 'pb' && (
              <>
                <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
                  <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                    Base → FY{targetYear}E Book Value
                  </div>
                  <div className="font-bold text-white tabular-nums mt-1">
                    {formatCompactMoney(result.projectedBookValue, currency)}
                  </div>
                  <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                    from {formatCompactMoney(result.baseBookValue, currency)}
                  </div>
                </div>
                <div className="bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3">
                  <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                    Projected BVPS
                  </div>
                  <div className="font-bold text-zinc-100 tabular-nums mt-1">
                    {formatPrice(result.selected.futureMetricPerShare, currency)}
                  </div>
                  <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                    from {formatPrice(baseBvps, currency)}
                  </div>
                </div>
              </>
            )}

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

            <div
              className={cn(
                'bg-zinc-950/60 border border-zinc-800/70 rounded-lg p-3',
                multipleType === 'ev-fcf' && 'col-span-2 sm:col-span-1',
              )}
            >
              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                Discount Factor
              </div>
              <div className="font-bold text-zinc-100 tabular-nums mt-1">
                {formatMultiple(discountFactor, 2, 2)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                (1 + {formatPct(result.discountRatePct, { digits: 1 })})^{assumptions.horizonYears}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
