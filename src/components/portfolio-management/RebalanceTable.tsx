import { Fragment, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Info,
  X,
} from 'lucide-react';
import type {
  AvailableValuationModel,
  PositionSizingRow,
  SizingAction,
} from '../../lib/portfolioSizing';
import type { PositionMode, ValuationBasis } from '../../types';
import { usePrivacy, HIDDEN } from '../../contexts/PrivacyContext';
import { useCurrency } from '../../contexts/CurrencyContext';
import { formatQuarterLabel, getGradeBadgeClass } from '../../lib/earningsGrade';
import { cn } from '../../lib/utils';
import TickerLogo from '../shared/TickerLogo';

export interface RebalanceTableProps {
  rows: PositionSizingRow[];
  valuationBasis: ValuationBasis;
  useBetaDamping: boolean;
  onChangeMode: (ticker: string, mode: PositionMode) => void;
  onSelectModel: (ticker: string, modelId: string) => void;
  onRemoveCandidate: (ticker: string) => void;
  onDeepDiveTicker: (ticker: string, modelId?: string) => void;
  onEarningsTicker: (ticker: string) => void;
}

const MODE_OPTIONS: { value: PositionMode; label: string; activeClass: string }[] = [
  {
    value: 'anchor',
    label: 'Anchor',
    activeClass: 'bg-amber-500/20 border-amber-500/45 text-amber-300',
  },
  {
    value: 'active',
    label: 'Active',
    activeClass: 'bg-violet-500/20 border-violet-500/45 text-violet-300',
  },
  {
    value: 'sell',
    label: 'Sell',
    activeClass: 'bg-rose-500/20 border-rose-500/45 text-rose-300',
  },
];

const ACTION_META: Record<SizingAction, { label: string; pillClass: string; deltaClass: string }> = {
  buy: {
    label: 'Buy',
    pillClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    deltaClass: 'text-emerald-400',
  },
  trim: {
    label: 'Trim',
    pillClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
    deltaClass: 'text-amber-300',
  },
  sell: {
    label: 'Sell',
    pillClass: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
    deltaClass: 'text-rose-400',
  },
  hold: {
    label: 'Hold',
    pillClass: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
    deltaClass: 'text-zinc-400',
  },
  anchor: {
    label: 'Anchored',
    pillClass: 'bg-zinc-800 border-amber-500/35 text-amber-300',
    deltaClass: 'text-zinc-400',
  },
  'needs-inputs': {
    label: 'Needs Inputs',
    pillClass: 'bg-zinc-900 border-dashed border-zinc-700 text-zinc-400',
    deltaClass: 'text-zinc-500',
  },
};

const BASIS_LABELS: Record<ValuationBasis, string> = {
  base: 'Base',
  bear: 'Bear',
  bull: 'Bull',
};

function formatQuotePrice(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return '—';
  const formatted = value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$${formatted}`;
}

function formatPct(
  value: number | null,
  opts: { signed?: boolean; decimals?: number } = {},
): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const decimals = opts.decimals ?? 1;
  const threshold = Math.pow(10, -decimals) / 2;
  const normalized = Math.abs(value) < threshold ? 0 : value;
  const formatted = Math.abs(normalized).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (normalized < 0) return `\u2212${formatted}%`;
  if (opts.signed && normalized > 0) return `+${formatted}%`;
  return `${formatted}%`;
}

function formatShareCount(shares: number): string {
  if (!Number.isFinite(shares)) return '—';
  const abs = Math.abs(shares);
  const digits = abs > 0 && abs < 1 ? 2 : 1;
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${formatted} sh`;
}

function formatSignedShares(deltaShares: number): string {
  if (!Number.isFinite(deltaShares)) return '—';
  const abs = Math.abs(deltaShares);
  if (abs < 0.005) return '0.0 sh';
  const digits = abs < 1 ? 2 : 1;
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const sign = deltaShares < 0 ? '\u2212' : '+';
  return `${sign}${formatted} sh`;
}

function formatFactor(value: number | null, decimals = 2): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function getModelBadgeClass(
  model: Pick<AvailableValuationModel, 'modelType' | 'exitMultipleType'> | undefined,
): string {
  if (model?.modelType === 'exit-multiple') {
    switch (model.exitMultipleType) {
      case 'pe':
        return 'bg-sky-500/15 border-sky-500/30 text-sky-300';
      case 'ps':
        return 'bg-amber-500/15 border-amber-500/30 text-amber-300';
      case 'pb':
        return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';
      case 'ev-fcf':
      default:
        return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';
    }
  }
  return 'bg-violet-500/15 border-violet-500/30 text-violet-300';
}

export function RebalanceTable({
  rows,
  valuationBasis,
  useBetaDamping,
  onChangeMode,
  onSelectModel,
  onRemoveCandidate,
  onDeepDiveTicker,
  onEarningsTicker,
}: RebalanceTableProps) {
  const isHidden = usePrivacy();
  const { formatMoney } = useCurrency();
  const [expandedTickers, setExpandedTickers] = useState<Record<string, boolean>>({});

  const toggleExpanded = (ticker: string) => {
    setExpandedTickers((prev) => ({ ...prev, [ticker]: !prev[ticker] }));
  };

  const basisLabel = BASIS_LABELS[valuationBasis];

  const renderModeControl = (row: PositionSizingRow) => {
    if (row.isCandidate) {
      return (
        <div
          className="inline-flex items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="inline-flex items-center px-2 py-1 rounded-md text-[11px] font-semibold bg-violet-500/15 border border-violet-500/35 text-violet-300">
            Candidate
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveCandidate(row.ticker);
            }}
            aria-label={`Remove candidate ${row.ticker}`}
            title={`Remove ${row.ticker} from candidates`}
            className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-rose-300 hover:border-rose-500/40 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return (
      <div
        className="inline-flex items-center rounded-lg bg-zinc-950 border border-zinc-800 p-0.5"
        role="group"
        aria-label={`${row.ticker} position mode`}
        onClick={(e) => e.stopPropagation()}
      >
        {MODE_OPTIONS.map((opt) => {
          const isActive = row.mode === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={isActive}
              onClick={(e) => {
                e.stopPropagation();
                if (!isActive) {
                  onChangeMode(row.ticker, opt.value);
                }
              }}
              className={cn(
                'px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer',
                isActive
                  ? opt.activeClass
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  };

  const renderModelSelect = (row: PositionSizingRow) => (
    <select
      aria-label={`Valuation model for ${row.ticker}`}
      value={row.selectedModelId ?? row.availableModels[0]?.id ?? ''}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        onSelectModel(row.ticker, e.target.value);
      }}
      className="bg-zinc-950 border border-zinc-700/80 hover:border-zinc-600 focus:border-violet-500 focus:outline-none text-[10px] font-bold text-zinc-200 rounded px-1.5 py-0.5 tabular-nums cursor-pointer transition-colors max-w-full"
    >
      {row.availableModels.map((model) => (
        <option key={model.id} value={model.id} className="bg-zinc-950 text-zinc-200">
          {model.label}
        </option>
      ))}
    </select>
  );

  const renderValuationCell = (row: PositionSizingRow) => {
    if (row.missingValuation) {
      return (
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeepDiveTicker(row.ticker, row.selectedModelId ?? undefined);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-950 border border-dashed border-zinc-700 text-zinc-300 hover:text-violet-300 hover:border-violet-500/50 hover:bg-violet-500/10 transition-colors cursor-pointer"
          >
            Add Model
            <ArrowRight className="w-3 h-3" />
          </button>
          {row.availableModels.length > 1 && renderModelSelect(row)}
        </div>
      );
    }

    const upsideVal = row.upsidePct ?? 0;
    const upsideColorClass =
      upsideVal > 0.05
        ? 'text-emerald-400'
        : upsideVal < -0.05
          ? 'text-rose-400'
          : 'text-zinc-300';
    return (
      <div className="flex flex-col items-start gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDeepDiveTicker(row.ticker, row.selectedModelId ?? undefined);
          }}
          className="group text-left inline-flex flex-col items-start rounded-md px-1.5 py-0.5 -mx-1.5 hover:bg-zinc-800/70 transition-colors cursor-pointer"
          title={`Open ${row.ticker}${row.selectedModelLabel ? ` (${row.selectedModelLabel})` : ''} in Deep Dive`}
        >
          <div className="flex items-center gap-1.5">
            <span className={cn('text-xs font-bold tabular-nums', upsideColorClass)}>
              {formatPct(row.upsidePct, { signed: true })}
            </span>
            {row.usedBaseFallback && (
              <span
                className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 border border-amber-500/30 text-amber-300"
                title={`No cached ${basisLabel} fair value on saved model; using Base fair value`}
              >
                Base fallback
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-400 group-hover:text-zinc-300 tabular-nums">
              FV {formatQuotePrice(row.fairValue)}
            </span>
            {row.availableModels.length === 1 && row.selectedModelLabel && (
              <span
                className={cn(
                  'px-1.5 py-0.5 rounded border text-[10px] font-bold leading-none whitespace-nowrap',
                  getModelBadgeClass(row.availableModels[0]),
                )}
              >
                {row.selectedModelLabel}
              </span>
            )}
          </div>
        </button>

        {row.availableModels.length > 1 && renderModelSelect(row)}
      </div>
    );
  };

  const renderScorecardCell = (row: PositionSizingRow) => {
    if (row.missingScorecard || !row.scorecard) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEarningsTicker(row.ticker);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-950 border border-dashed border-zinc-700 text-zinc-300 hover:text-violet-300 hover:border-violet-500/50 hover:bg-violet-500/10 transition-colors cursor-pointer"
        >
          Score
          <ArrowRight className="w-3 h-3" />
        </button>
      );
    }

    const showSellHint =
      row.scorecard.verdict === 'sell' && row.mode !== 'sell' && !row.isCandidate;

    return (
      <div className="flex flex-col items-start gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEarningsTicker(row.ticker);
          }}
          className="group inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 -mx-1 hover:bg-zinc-800/70 transition-colors cursor-pointer"
          title={`Open ${row.ticker} in Earnings Prep`}
        >
          <span
            className={cn(
              'px-1.5 py-0.5 rounded border text-xs font-bold tabular-nums',
              getGradeBadgeClass(row.scorecard.overallGrade),
            )}
          >
            {row.scorecard.overallGrade}
          </span>
          <span className="text-[11px] text-zinc-400 group-hover:text-zinc-200 tabular-nums">
            {formatQuarterLabel(row.scorecard.quarter)}
          </span>
        </button>
        {showSellHint && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 border border-rose-500/35 text-rose-300">
            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
            Scorecard: Sell
          </span>
        )}
      </div>
    );
  };

  const renderAllocationCell = (row: PositionSizingRow) => {
    const targetAccent =
      row.mode === 'sell'
        ? 'text-rose-400'
        : row.action === 'buy'
          ? 'text-violet-300'
          : row.action === 'trim'
            ? 'text-amber-300'
            : 'text-white';

    return (
      <div className="flex flex-col items-end gap-1">
        <div className="inline-flex items-center gap-1.5 text-xs tabular-nums">
          <span className="text-zinc-400">{formatPct(row.currentWeightPct)}</span>
          <ArrowRight className="w-3 h-3 text-zinc-600 shrink-0" />
          <span className={cn('font-bold', targetAccent)}>
            {formatPct(row.targetWeightPct)}
          </span>
        </div>
        {row.wasCapped && (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-500/35 text-amber-300">
            Capped
          </span>
        )}
      </div>
    );
  };

  const renderActionCell = (row: PositionSizingRow) => {
    const meta = ACTION_META[row.action];
    const hasTradeDelta =
      row.action === 'buy' || row.action === 'trim' || row.action === 'sell';

    return (
      <div className="flex flex-col items-end gap-1">
        <span
          className={cn(
            'inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold',
            meta.pillClass,
          )}
        >
          {meta.label}
        </span>

        {hasTradeDelta ? (
          <div className="flex flex-col items-end leading-tight tabular-nums">
            <span className={cn('text-xs font-bold', meta.deltaClass)}>
              {isHidden ? HIDDEN : formatMoney(row.deltaDollars, { signed: true })}
            </span>
            <span className="text-[11px] text-zinc-400">
              {isHidden ? HIDDEN : formatSignedShares(row.deltaShares)}
            </span>
          </div>
        ) : row.action === 'hold' ? (
          <span className="text-[11px] text-zinc-500 tabular-nums">
            {row.isCandidate && row.targetWeightPct === 0 ? '0.0% target' : 'Within band'}
          </span>
        ) : (
          <span className="text-[11px] text-zinc-600">—</span>
        )}
      </div>
    );
  };

  const renderBreakdownDrawer = (row: PositionSizingRow) => {
    const hasTradeDelta =
      row.action === 'buy' || row.action === 'trim' || row.action === 'sell';

    const currentMoney = isHidden ? HIDDEN : formatMoney(row.currentDollars);
    const targetMoney = isHidden ? HIDDEN : formatMoney(row.targetDollars);
    const tradeSummary = hasTradeDelta
      ? isHidden
        ? HIDDEN
        : `${formatMoney(row.deltaDollars, { signed: true })} (${formatSignedShares(row.deltaShares)})`
      : '—';

    const zeroScoreReason = (() => {
      if (row.score !== 0) return null;
      const gradeZero = row.qualityMultiplier === 0;
      const valZero = row.valuationMultiplier === 0;
      if (gradeZero && valZero) {
        return `Score is 0.000 because scorecard grade is ${row.scorecard?.overallGrade ?? 'D-/F'} and implied upside (${formatPct(row.upsidePct, { signed: true })}) is at or below \u221220.0%.`;
      }
      if (gradeZero) {
        return `Score is 0.000 because scorecard grade is ${row.scorecard?.overallGrade ?? 'D-/F'} (conviction multiplier 0.00).`;
      }
      if (valZero) {
        return `Score is 0.000 because implied upside (${formatPct(row.upsidePct, { signed: true })}) is at or below \u221220.0% (overvalued cutoff).`;
      }
      return null;
    })();

    return (
      <div className="bg-zinc-950/70 border-t border-zinc-800/80 px-4 py-3.5 space-y-3">
        {/* Transparent formula / status explanation */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
            <Info className="w-3 h-3 text-violet-400 shrink-0" />
            Score Breakdown
          </div>

          {row.mode === 'anchor' ? (
            <p className="text-xs text-zinc-300 tabular-nums">
              Anchored at current value ({currentMoney}, {formatPct(row.currentWeightPct)}) — locked and excluded from rebalancing.
            </p>
          ) : row.mode === 'sell' ? (
            <p className="text-xs text-rose-300 tabular-nums">
              Marked Sell — exits full position ({isHidden ? HIDDEN : formatShareCount(row.shares)}), freeing {currentMoney} into the deployable capital pool.
            </p>
          ) : row.action === 'needs-inputs' ? (
            <p className="text-xs text-zinc-300 tabular-nums">
              Missing{' '}
              {row.missingValuation && row.missingScorecard
                ? 'both a saved Deep Dive valuation model and an Earnings Scorecard'
                : row.missingValuation
                  ? 'a saved Deep Dive valuation model'
                  : 'an Earnings Scorecard'}
              .{' '}
              {row.isCandidate
                ? 'Candidate receives 0.0% target weight until both inputs are available.'
                : `Held untouched at current value (${currentMoney}) until both inputs are available.`}
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-mono text-zinc-200 tabular-nums bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2">
                <span className="text-zinc-400">Conviction</span>
                <span className="text-white font-semibold">
                  ({formatFactor(row.qualityMultiplier, 2)})
                </span>
                <span className="text-zinc-500">×</span>
                <span className="text-zinc-400">Upside</span>
                <span className="text-white font-semibold">
                  ({formatFactor(row.valuationMultiplier, 2)})
                </span>
                {useBetaDamping && (
                  <>
                    <span className="text-zinc-500">÷</span>
                    <span className="text-zinc-400">Beta</span>
                    <span className="text-white font-semibold">
                      ({formatFactor(row.betaDivisor, 2)})
                    </span>
                  </>
                )}
                <span className="text-zinc-500">=</span>
                <span className="text-zinc-400">Score</span>
                <span className="text-violet-300 font-bold">
                  ({formatFactor(row.score, 3)})
                </span>
                <span className="text-zinc-500">→</span>
                <span className="text-white font-bold">
                  Target {formatPct(row.targetWeightPct)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                {row.wasCapped && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 font-medium tabular-nums">
                    Capped at max position limit ({formatPct(row.targetWeightPct)})
                  </span>
                )}
                {zeroScoreReason && (
                  <span className="text-amber-300 tabular-nums">{zeroScoreReason}</span>
                )}
                {useBetaDamping && row.beta === null && (
                  <span>Beta unavailable — defaulted to 1.00×.</span>
                )}
                {useBetaDamping &&
                  row.beta !== null &&
                  Math.abs(row.beta - row.betaDivisor) > 0.005 && (
                    <span className="tabular-nums">
                      Raw beta {formatFactor(row.beta, 2)} clamped to{' '}
                      {formatFactor(row.betaDivisor, 2)}.
                    </span>
                  )}
                {row.usedBaseFallback && (
                  <span>
                    {basisLabel} fair value not cached on model — using Base fair value fallback.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Side-by-side position valuation & trade numbers */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Current Value
            </div>
            <div className="text-xs font-bold text-zinc-200 tabular-nums mt-0.5">
              {currentMoney}
            </div>
            <div className="text-[11px] text-zinc-500 tabular-nums">
              {formatPct(row.currentWeightPct)}
              {!row.isCandidate && ` · ${isHidden ? HIDDEN : formatShareCount(row.shares)}`}
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Target Value
            </div>
            <div className="text-xs font-bold text-white tabular-nums mt-0.5">
              {targetMoney}
            </div>
            <div className="text-[11px] text-zinc-500 tabular-nums">
              {formatPct(row.targetWeightPct)}
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Weight Drift
            </div>
            <div
              className={cn(
                'text-xs font-bold tabular-nums mt-0.5',
                row.driftPct > 0.05
                  ? 'text-emerald-400'
                  : row.driftPct < -0.05
                    ? 'text-rose-400'
                    : 'text-zinc-300',
              )}
            >
              {formatPct(row.driftPct, { signed: true })}
            </div>
            <div className="text-[11px] text-zinc-500 tabular-nums">
              Live {formatQuotePrice(row.livePrice)}
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Suggested Trade
            </div>
            <div
              className={cn(
                'text-xs font-bold tabular-nums mt-0.5',
                ACTION_META[row.action].deltaClass,
              )}
            >
              {tradeSummary}
            </div>
            <div className="text-[11px] text-zinc-500">
              {ACTION_META[row.action].label}
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 bg-zinc-900/90 border border-zinc-800/80 rounded-lg px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Valuation
            </div>
            <div className="text-xs font-bold text-zinc-200 tabular-nums mt-0.5 leading-snug">
              {row.selectedModelLabel
                ? `Model: ${row.selectedModelLabel} · Fair Value ${formatQuotePrice(row.fairValue)}`
                : 'No saved model'}
            </div>
            <div className="text-[11px] text-zinc-500 tabular-nums">
              {row.upsidePct !== null
                ? `Implied ${formatPct(row.upsidePct, { signed: true })}`
                : 'Add model in Deep Dive'}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
      {/* Table Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-200">
            Position Sizing &amp; Rebalance Plan
          </h2>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-800 text-zinc-300 tabular-nums">
            {rows.length.toLocaleString('en-US', {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-400">
            Basis: <strong className="text-zinc-200">{basisLabel} Case</strong>
          </span>
          {useBetaDamping && (
            <span className="px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/35 text-violet-300 font-medium">
              Beta Damping On
            </span>
          )}
          <span className="text-zinc-500 hidden sm:inline">
            Click any row to inspect score formula
          </span>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-zinc-400">No positions in rebalance plan</p>
          <p className="text-xs text-zinc-500 mt-1">
            Add holdings in Overview or add a watchlist candidate above to compute target allocations.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                  <th className="py-2.5 pl-4 pr-3">Position</th>
                  <th className="py-2.5 px-3">Mode</th>
                  <th className="py-2.5 px-3">Valuation ({basisLabel})</th>
                  <th className="py-2.5 px-3">Scorecard</th>
                  <th className="py-2.5 px-3 text-right">Allocation</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Action &amp; Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {rows.map((row) => {
                  const isExpanded = Boolean(expandedTickers[row.ticker]);
                  return (
                    <Fragment key={row.ticker}>
                      <tr
                        onClick={() => toggleExpanded(row.ticker)}
                        className={cn(
                          'transition-colors cursor-pointer',
                          isExpanded ? 'bg-zinc-800/35' : 'hover:bg-zinc-800/25',
                        )}
                      >
                        {/* Ticker */}
                        <td className="py-3 pl-4 pr-3">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${row.ticker} score breakdown`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpanded(row.ticker);
                              }}
                              className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer shrink-0"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </button>
                            <TickerLogo ticker={row.ticker} size="sm" />
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-white tracking-tight leading-tight">
                                {row.ticker}
                              </div>
                              <div className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                                {formatQuotePrice(row.livePrice)}
                                {!row.isCandidate && (
                                  <span className="text-zinc-500">
                                    {' '}
                                    · {isHidden ? HIDDEN : formatShareCount(row.shares)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Mode Switcher */}
                        <td className="py-3 px-3">{renderModeControl(row)}</td>

                        {/* Valuation */}
                        <td className="py-3 px-3">{renderValuationCell(row)}</td>

                        {/* Scorecard */}
                        <td className="py-3 px-3">{renderScorecardCell(row)}</td>

                        {/* Allocation */}
                        <td className="py-3 px-3 text-right">{renderAllocationCell(row)}</td>

                        {/* Action & Delta */}
                        <td className="py-3 pl-3 pr-4 text-right">{renderActionCell(row)}</td>
                      </tr>

                      {isExpanded && (
                        <tr>
                          <td colSpan={6} className="p-0">
                            {renderBreakdownDrawer(row)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile / Tablet Card List */}
          <div className="lg:hidden divide-y divide-zinc-800/80">
            {rows.map((row) => {
              const isExpanded = Boolean(expandedTickers[row.ticker]);
              return (
                <div key={row.ticker} className={cn(isExpanded && 'bg-zinc-800/20')}>
                  <div
                    onClick={() => toggleExpanded(row.ticker)}
                    className="p-4 space-y-3 cursor-pointer"
                  >
                    {/* Top Row: Ticker + Action */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${row.ticker} score breakdown`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpanded(row.ticker);
                          }}
                          className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer shrink-0"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                        <TickerLogo ticker={row.ticker} size="sm" />
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-white tracking-tight">
                            {row.ticker}
                          </div>
                          <div className="text-[11px] text-zinc-400 tabular-nums">
                            {formatQuotePrice(row.livePrice)}
                            {!row.isCandidate && (
                              <span className="text-zinc-500">
                                {' '}
                                · {isHidden ? HIDDEN : formatShareCount(row.shares)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {renderActionCell(row)}
                    </div>

                    {/* Mode & Allocation Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {renderModeControl(row)}
                      {renderAllocationCell(row)}
                    </div>

                    {/* Valuation & Scorecard Row */}
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-800/70">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                          Valuation ({basisLabel})
                        </div>
                        {renderValuationCell(row)}
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                          Scorecard
                        </div>
                        {renderScorecardCell(row)}
                      </div>
                    </div>
                  </div>

                  {isExpanded && renderBreakdownDrawer(row)}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default RebalanceTable;
