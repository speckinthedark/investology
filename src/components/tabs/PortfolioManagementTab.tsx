import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Info,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  EarningsScorecard,
  Holding,
  PortfolioManagementConfig,
  PositionMode,
  SavedValuation,
  StockData,
  ValuationBasis,
} from '../../types';
import type { GuardrailsPatch } from '../../hooks/usePortfolioManagement';
import {
  computePortfolioSizingPlan,
  getLatestScorecardByTicker,
} from '../../lib/portfolioSizing';
import { fetchStockData } from '../../services/stockService';
import { usePrivacy, HIDDEN } from '../../contexts/PrivacyContext';
import { useCurrency } from '../../contexts/CurrencyContext';
import { cn } from '../../lib/utils';
import TickerLogo from '../shared/TickerLogo';
import AllocationComparisonChart from '../portfolio-management/AllocationComparisonChart';
import RebalanceTable from '../portfolio-management/RebalanceTable';

export interface PortfolioManagementTabProps {
  holdings: Holding[];
  stockPrices: Record<string, StockData>;
  cashBalance: number;
  valuations: Record<string, SavedValuation>;
  valuationsByTicker: Record<string, SavedValuation[]>;
  scorecards: EarningsScorecard[];
  config: PortfolioManagementConfig;
  onChangeMode: (ticker: string, mode: PositionMode) => Promise<void>;
  onSelectModel: (ticker: string, modelId: string) => Promise<void>;
  onAddCandidate: (ticker: string) => Promise<void>;
  onRemoveCandidate: (ticker: string) => Promise<void>;
  onUpdateGuardrails: (patch: GuardrailsPatch) => Promise<void>;
  onResetConfig: () => Promise<void>;
  onDeepDiveTicker: (ticker: string, modelId?: string) => void;
  onEarningsTicker: (ticker: string) => void;
}

const BASIS_OPTIONS: { value: ValuationBasis; label: string }[] = [
  { value: 'base', label: 'Base' },
  { value: 'bear', label: 'Bear' },
  { value: 'bull', label: 'Bull' },
];

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function formatInt(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function formatPct(
  value: number | null | undefined,
  opts: { signed?: boolean; decimals?: number } = {},
): string {
  if (value == null || !Number.isFinite(value)) return '—';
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

interface GuardrailNumberInputProps {
  id: string;
  label: string;
  prefix?: string;
  suffix: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (next: number) => void;
}

function GuardrailNumberInput({
  id,
  label,
  prefix,
  suffix,
  value,
  min,
  max,
  step,
  onCommit,
}: GuardrailNumberInputProps) {
  const safeVal = Number.isFinite(value) ? value : min;
  const [draft, setDraft] = useState(() => String(safeVal));
  const isFocusedRef = useRef(false);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    setDraft((prev) => (isFocusedRef.current ? prev : String(safeVal)));
  }, [safeVal]);

  const commitDraft = () => {
    const parsed = parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(safeVal));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    const rounded = Math.round(clamped * 10) / 10;
    setDraft(String(rounded));
    if (Math.abs(rounded - safeVal) > 1e-6) {
      onCommit(rounded);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={id}
        className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 whitespace-nowrap"
      >
        {label}
      </label>
      <div className="inline-flex items-center bg-zinc-950 border border-zinc-800 focus-within:border-violet-500 rounded-lg px-2 py-1 gap-1 transition-colors">
        {prefix && (
          <span className="text-[11px] font-semibold text-zinc-500 select-none">
            {prefix}
          </span>
        )}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={draft}
          onFocus={() => {
            isFocusedRef.current = true;
            skipBlurCommitRef.current = false;
          }}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              skipBlurCommitRef.current = true;
              setDraft(String(safeVal));
              e.currentTarget.blur();
            }
          }}
          onBlur={() => {
            isFocusedRef.current = false;
            if (skipBlurCommitRef.current) {
              skipBlurCommitRef.current = false;
              return;
            }
            commitDraft();
          }}
          className="w-12 bg-transparent text-right text-xs font-bold text-white tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span className="text-[11px] font-semibold text-zinc-400 select-none">
          {suffix}
        </span>
      </div>
    </div>
  );
}

interface CandidateOption {
  ticker: string;
  hasValuation: boolean;
  hasScorecard: boolean;
  grade: string | null;
}

export default function PortfolioManagementTab({
  holdings,
  stockPrices,
  cashBalance,
  valuations,
  valuationsByTicker,
  scorecards,
  config,
  onChangeMode,
  onSelectModel,
  onAddCandidate,
  onRemoveCandidate,
  onUpdateGuardrails,
  onResetConfig,
  onDeepDiveTicker,
  onEarningsTicker,
}: PortfolioManagementTabProps) {
  const isHidden = usePrivacy();
  const { formatMoney } = useCurrency();

  const [candidatePrices, setCandidatePrices] = useState<Record<string, StockData>>({});
  const [loadingCandidateTickers, setLoadingCandidateTickers] = useState<string[]>([]);
  const [isCandidateMenuOpen, setIsCandidateMenuOpen] = useState(false);

  const mountedRef = useRef(true);
  const activeUnheldCandidatesRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef<Map<string, number>>(new Map());
  const nextRequestTokenRef = useRef(0);
  const attemptedRef = useRef<Set<string>>(new Set());
  const candidatePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Close candidate popover on outside click or Escape
  useEffect(() => {
    if (!isCandidateMenuOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (
        candidatePopoverRef.current &&
        !candidatePopoverRef.current.contains(e.target as Node)
      ) {
        setIsCandidateMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsCandidateMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCandidateMenuOpen]);

  const heldTickers = useMemo(() => {
    const set = new Set<string>();
    for (const h of holdings) {
      if (h && typeof h.ticker === 'string' && isPositiveFinite(h.shares)) {
        const ticker = h.ticker.trim().toUpperCase();
        if (ticker) set.add(ticker);
      }
    }
    return set;
  }, [holdings]);

  const normalizedStockPrices = useMemo(() => {
    const map: Record<string, StockData> = {};
    for (const [key, value] of Object.entries(stockPrices)) {
      const ticker = key.trim().toUpperCase();
      if (ticker && value) {
        map[ticker] = value;
      }
    }
    return map;
  }, [stockPrices]);

  // On-demand live quotes for unheld watchlist candidates
  useEffect(() => {
    const activeUnheldCandidates = new Set<string>();
    for (const raw of config.candidates) {
      const ticker = raw.trim().toUpperCase();
      if (ticker && !heldTickers.has(ticker)) {
        activeUnheldCandidates.add(ticker);
      }
    }
    activeUnheldCandidatesRef.current = activeUnheldCandidates;

    const syncLoadingTickers = () => {
      const next = Array.from(inFlightRef.current.keys()).filter((ticker) =>
        activeUnheldCandidatesRef.current.has(ticker),
      );
      setLoadingCandidateTickers((prev) =>
        prev.length === next.length && prev.every((item, idx) => item === next[idx]) ? prev : next,
      );
    };

    // Invalidate removed or newly held tickers across attempt tracking, in-flight tokens, and cached quotes
    for (const ticker of attemptedRef.current) {
      if (!activeUnheldCandidates.has(ticker)) {
        attemptedRef.current.delete(ticker);
      }
    }
    for (const ticker of inFlightRef.current.keys()) {
      if (!activeUnheldCandidates.has(ticker)) {
        inFlightRef.current.delete(ticker);
      }
    }
    setCandidatePrices((prev) => {
      let hasStale = false;
      for (const key of Object.keys(prev)) {
        if (!activeUnheldCandidates.has(key)) {
          hasStale = true;
          break;
        }
      }
      if (!hasStale) return prev;
      const next: Record<string, StockData> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (activeUnheldCandidates.has(key)) {
          next[key] = value;
        }
      }
      return next;
    });

    const missing: string[] = [];
    for (const ticker of activeUnheldCandidates) {
      if (inFlightRef.current.has(ticker)) {
        // Keep attempt tracking synced for any active in-flight ticker
        attemptedRef.current.add(ticker);
        continue;
      }
      if (
        !normalizedStockPrices[ticker] &&
        !candidatePrices[ticker] &&
        !attemptedRef.current.has(ticker)
      ) {
        missing.push(ticker);
      }
    }

    if (missing.length === 0) {
      syncLoadingTickers();
      return;
    }

    const launches = missing.map((ticker) => {
      const token = ++nextRequestTokenRef.current;
      inFlightRef.current.set(ticker, token);
      attemptedRef.current.add(ticker);
      return { ticker, token };
    });
    syncLoadingTickers();

    for (const { ticker, token } of launches) {
      fetchStockData(ticker)
        .then((data) => {
          if (
            !mountedRef.current ||
            !activeUnheldCandidatesRef.current.has(ticker) ||
            inFlightRef.current.get(ticker) !== token
          ) {
            return;
          }
          setCandidatePrices((prev) => ({ ...prev, [ticker]: data }));
        })
        .catch((err) => {
          if (
            !mountedRef.current ||
            !activeUnheldCandidatesRef.current.has(ticker) ||
            inFlightRef.current.get(ticker) !== token
          ) {
            return;
          }
          console.warn(`Failed to fetch quote for candidate ${ticker}:`, err);
        })
        .finally(() => {
          if (inFlightRef.current.get(ticker) === token) {
            inFlightRef.current.delete(ticker);
            if (mountedRef.current) {
              syncLoadingTickers();
            }
          }
        });
    }
  }, [config.candidates, heldTickers, normalizedStockPrices, candidatePrices]);

  // Live portfolio stockPrices always take precedence over local candidatePrices
  const effectiveStockPrices = useMemo<Record<string, StockData>>(
    () => ({ ...candidatePrices, ...normalizedStockPrices }),
    [candidatePrices, normalizedStockPrices],
  );

  const plan = useMemo(
    () =>
      computePortfolioSizingPlan({
        holdings,
        stockPrices: effectiveStockPrices,
        cashBalance,
        valuations,
        valuationsByTicker,
        scorecards,
        config,
      }),
    [holdings, effectiveStockPrices, cashBalance, valuations, valuationsByTicker, scorecards, config],
  );

  const availableCandidates = useMemo<CandidateOption[]>(() => {
    const existingCandidates = new Set(
      config.candidates.map((c) => c.trim().toUpperCase()).filter(Boolean),
    );

    const modelsByTicker = new Map<string, SavedValuation[]>();
    const tickerEntries = Object.entries(valuationsByTicker);
    if (tickerEntries.length > 0) {
      for (const [key, list] of tickerEntries) {
        const ticker = key.trim().toUpperCase();
        if (!ticker || !Array.isArray(list)) continue;
        const validModels = list.filter(Boolean);
        if (validModels.length > 0) {
          const existing = modelsByTicker.get(ticker);
          modelsByTicker.set(ticker, existing ? [...existing, ...validModels] : validModels);
        }
      }
    } else {
      for (const [key, val] of Object.entries(valuations)) {
        const ticker = key.trim().toUpperCase();
        if (ticker && val) {
          modelsByTicker.set(ticker, [val]);
        }
      }
    }

    const latestScorecards = getLatestScorecardByTicker(scorecards);

    const tickerUnion = new Set<string>([
      ...modelsByTicker.keys(),
      ...Object.keys(latestScorecards),
    ]);

    const options: CandidateOption[] = [];
    for (const ticker of tickerUnion) {
      if (heldTickers.has(ticker) || existingCandidates.has(ticker)) continue;
      const models = modelsByTicker.get(ticker) ?? [];
      const sc = latestScorecards[ticker];
      const hasValuation = models.some(
        (val) =>
          isPositiveFinite(val.baseFairValue) ||
          isPositiveFinite(val.bearFairValue) ||
          isPositiveFinite(val.bullFairValue),
      );
      const hasScorecard = Boolean(sc);
      if (!hasValuation && !hasScorecard) continue;
      options.push({
        ticker,
        hasValuation,
        hasScorecard,
        grade: sc?.overallGrade ?? null,
      });
    }

    options.sort((a, b) => {
      const aReady = a.hasValuation && a.hasScorecard ? 0 : 1;
      const bReady = b.hasValuation && b.hasScorecard ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      return a.ticker.localeCompare(b.ticker);
    });

    return options;
  }, [valuations, valuationsByTicker, scorecards, heldTickers, config.candidates]);

  // Error-safe wrappers for Firestore mutations (hook shows error toasts)
  const handleChangeMode = useCallback(
    (ticker: string, mode: PositionMode) => {
      void onChangeMode(ticker, mode).catch(() => {});
    },
    [onChangeMode],
  );

  const handleSelectModel = useCallback(
    (ticker: string, modelId: string) => {
      void onSelectModel(ticker, modelId).catch(() => {});
    },
    [onSelectModel],
  );

  const handleAddCandidate = useCallback(
    (ticker: string) => {
      setIsCandidateMenuOpen(false);
      void onAddCandidate(ticker).catch(() => {});
    },
    [onAddCandidate],
  );

  const handleRemoveCandidate = useCallback(
    (ticker: string) => {
      void onRemoveCandidate(ticker).catch(() => {});
    },
    [onRemoveCandidate],
  );

  const handleUpdateGuardrails = useCallback(
    (patch: GuardrailsPatch) => {
      void onUpdateGuardrails(patch).catch(() => {});
    },
    [onUpdateGuardrails],
  );

  const handleResetConfig = useCallback(() => {
    void onResetConfig().catch(() => {});
  }, [onResetConfig]);

  const { summary } = plan;
  const heldCount = heldTickers.size;
  const candidateCount = plan.rows.filter((row) => row.isCandidate).length;
  const valuedTargetCount = plan.rows.filter(
    (row) => row.upsidePct !== null && Number.isFinite(row.upsidePct) && row.targetDollars > 0,
  ).length;

  const isEmptyPortfolio =
    heldCount === 0 && config.candidates.length === 0 && summary.currentCashDollars <= 0;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
            <Scale className="w-4 h-4 text-violet-400" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">
              Portfolio Management
            </h1>
            <p className="text-xs text-zinc-400">
              Risk-adjusted position sizing driven by Deep Dive valuations &amp; Earnings Prep scorecards
            </p>
          </div>
        </div>

        {loadingCandidateTickers.length > 0 && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-violet-400" />
            <span>
              Fetching {loadingCandidateTickers.join(', ')} quote
              {loadingCandidateTickers.length === 1 ? '' : 's'}…
            </span>
          </div>
        )}
      </div>

      {isEmptyPortfolio ? (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-6 py-14 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-2xl bg-zinc-950 border border-zinc-800 flex items-center justify-center mb-4">
            <SlidersHorizontal className="w-5 h-5 text-zinc-500" />
          </div>
          <h2 className="text-base font-bold text-white">No holdings in your portfolio yet</h2>
          <p className="text-xs text-zinc-400 mt-1.5 max-w-md leading-relaxed">
            Add transactions or sync a brokerage account in Overview or Connections to unlock
            conviction-weighted sizing, anchor locks, and rebalancing targets.
          </p>
        </div>
      ) : (
        <>
          {/* KPI Summary Strip (5 compact cards) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* 1. Total Portfolio */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Total Portfolio
              </div>
              <div className="text-xl font-bold text-white tabular-nums mt-1.5 tracking-tight">
                {isHidden ? HIDDEN : formatMoney(summary.totalPortfolioValue)}
              </div>
              <div className="text-[11px] text-zinc-400 tabular-nums mt-1">
                {formatInt(heldCount)} {heldCount === 1 ? 'holding' : 'holdings'}
                {candidateCount > 0 && (
                  <span>
                    {' '}
                    · {formatInt(candidateCount)}{' '}
                    {candidateCount === 1 ? 'candidate' : 'candidates'}
                  </span>
                )}
              </div>
            </div>

            {/* 2. Anchored */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Anchored
              </div>
              <div className="text-xl font-bold text-white tabular-nums mt-1.5 tracking-tight">
                {isHidden ? HIDDEN : formatMoney(summary.anchoredDollars)}
              </div>
              <div
                className={cn(
                  'text-[11px] tabular-nums mt-1 font-medium',
                  summary.anchoredDollars > 0 ? 'text-amber-300' : 'text-zinc-500',
                )}
              >
                {formatPct(summary.anchoredPct)} locked
              </div>
            </div>

            {/* 3. Deployable Pool */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Deployable Pool
              </div>
              <div className="text-xl font-bold text-white tabular-nums mt-1.5 tracking-tight">
                {isHidden ? HIDDEN : formatMoney(summary.deployablePoolDollars)}
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-400 tabular-nums mt-1">
                <span>Cash {isHidden ? HIDDEN : formatMoney(summary.currentCashDollars)}</span>
                <span className="text-zinc-600">·</span>
                <span>
                  Sells +{isHidden ? HIDDEN : formatMoney(summary.sellProceedsDollars)}
                </span>
              </div>
            </div>

            {/* 4. Projected Cash */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Projected Cash
              </div>
              <div className="text-xl font-bold text-white tabular-nums mt-1.5 tracking-tight">
                {isHidden ? HIDDEN : formatMoney(summary.projectedCashDollars)}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums mt-1">
                <span className="text-zinc-400">{formatPct(summary.projectedCashPct)}</span>
                {summary.unallocatedCashDollars > 1 && (
                  <span className="text-amber-300 font-semibold">
                    Unallocated +{isHidden ? HIDDEN : formatMoney(summary.unallocatedCashDollars)}
                  </span>
                )}
              </div>
            </div>

            {/* 5. Target Weighted Upside */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Target Weighted Upside
              </div>
              <div
                className={cn(
                  'text-xl font-bold tabular-nums mt-1.5 tracking-tight',
                  summary.weightedUpsidePct === null
                    ? 'text-zinc-500'
                    : summary.weightedUpsidePct > 0.05
                      ? 'text-emerald-400'
                      : summary.weightedUpsidePct < -0.05
                        ? 'text-rose-400'
                        : 'text-zinc-300',
                )}
              >
                {summary.weightedUpsidePct === null
                  ? '—'
                  : formatPct(summary.weightedUpsidePct, { signed: true })}
              </div>
              <div className="text-[11px] text-zinc-400 tabular-nums mt-1">
                {summary.weightedUpsidePct === null
                  ? 'Needs valuations'
                  : `across ${formatInt(valuedTargetCount)} valued ${
                      valuedTargetCount === 1 ? 'position' : 'positions'
                    }`}
              </div>
            </div>
          </div>

          {/* Guardrails & Controls Bar */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3 sm:gap-4">
              <GuardrailNumberInput
                id="pm-max-position-cap"
                label="Max Position Cap"
                suffix="%"
                value={config.maxPositionPct}
                min={5}
                max={50}
                step={1}
                onCommit={(next) => handleUpdateGuardrails({ maxPositionPct: next })}
              />

              <GuardrailNumberInput
                id="pm-target-cash"
                label="Target Cash Reserve"
                suffix="%"
                value={config.targetCashPct}
                min={0}
                max={50}
                step={1}
                onCommit={(next) => handleUpdateGuardrails({ targetCashPct: next })}
              />

              <GuardrailNumberInput
                id="pm-drift-band"
                label="Drift Band"
                prefix="±"
                suffix="%"
                value={config.driftThresholdPct}
                min={0}
                max={10}
                step={0.5}
                onCommit={(next) => handleUpdateGuardrails({ driftThresholdPct: next })}
              />

              {/* Beta Volatility Damping Toggle */}
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Volatility Risk
                </span>
                <button
                  type="button"
                  aria-pressed={config.useBetaDamping}
                  title="Score ÷ clamp(β, 0.7, 2.0) — scales down higher-beta positions"
                  onClick={() =>
                    handleUpdateGuardrails({ useBetaDamping: !config.useBetaDamping })
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    config.useBetaDamping
                      ? 'bg-violet-500/20 border-violet-500/45 text-violet-200 hover:bg-violet-500/25'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
                  )}
                >
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  Beta Damping: {config.useBetaDamping ? 'On' : 'Off'}
                </button>
              </div>

              {/* Valuation Basis Segmented Toggle */}
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Valuation Basis
                </span>
                <div
                  className="inline-flex items-center rounded-lg bg-zinc-950 border border-zinc-800 p-0.5"
                  role="group"
                  aria-label="Valuation basis"
                >
                  {BASIS_OPTIONS.map((opt) => {
                    const isActive = config.valuationBasis === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          if (!isActive) {
                            handleUpdateGuardrails({ valuationBasis: opt.value });
                          }
                        }}
                        className={cn(
                          'px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors cursor-pointer',
                          isActive
                            ? 'bg-violet-500/20 border-violet-500/45 text-violet-200'
                            : 'border-transparent text-zinc-400 hover:text-zinc-200',
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Actions: + Add Candidate & Reset Defaults */}
            <div className="flex items-center gap-2">
              <div className="relative" ref={candidatePopoverRef}>
                <button
                  type="button"
                  aria-expanded={isCandidateMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setIsCandidateMenuOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/40 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  Add Candidate
                  {availableCandidates.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-violet-500/25 text-[10px] font-bold tabular-nums text-violet-200 leading-none">
                      {formatInt(availableCandidates.length)}
                    </span>
                  )}
                </button>

                {isCandidateMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Add watchlist candidate"
                    className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-72 sm:w-80 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl z-30 overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 border-b border-zinc-800 bg-zinc-950/60">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                        Watchlist Candidates
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Unheld tickers with a saved Deep Dive model or Earnings Scorecard
                      </p>
                    </div>

                    {availableCandidates.length === 0 ? (
                      <div className="px-4 py-6 text-center">
                        <p className="text-xs font-medium text-zinc-400">
                          No eligible unheld tickers available
                        </p>
                        <p className="text-[11px] text-zinc-500 mt-1">
                          Save a Deep Dive valuation or Earnings Prep scorecard for an unheld stock
                          to test it as a candidate.
                        </p>
                      </div>
                    ) : (
                      <div className="max-h-64 overflow-y-auto divide-y divide-zinc-800/80 custom-scrollbar">
                        {availableCandidates.map((cand) => (
                          <button
                            key={cand.ticker}
                            type="button"
                            role="menuitem"
                            onClick={() => handleAddCandidate(cand.ticker)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-zinc-800/70 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <TickerLogo ticker={cand.ticker} size="sm" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white tracking-tight">
                                  {cand.ticker}
                                </div>
                                <div className="flex items-center gap-2 text-[10px] mt-0.5">
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-0.5 font-medium',
                                      cand.hasValuation ? 'text-emerald-400' : 'text-zinc-500',
                                    )}
                                  >
                                    Valuation {cand.hasValuation ? <Check className="w-2.5 h-2.5" /> : '—'}
                                  </span>
                                  <span className="text-zinc-700">·</span>
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-0.5 font-medium',
                                      cand.hasScorecard ? 'text-emerald-400' : 'text-zinc-500',
                                    )}
                                  >
                                    Scorecard{' '}
                                    {cand.hasScorecard ? (
                                      <>
                                        <Check className="w-2.5 h-2.5" />
                                        {cand.grade && (
                                          <span className="text-zinc-400 ml-0.5">
                                            ({cand.grade})
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      '—'
                                    )}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <span className="text-[11px] font-semibold text-violet-300 shrink-0">
                              + Add
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleResetConfig}
                title="Reset modes, candidates, and guardrails to defaults"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                Reset Defaults
              </button>
            </div>
          </div>

          {/* Contextual Banners */}
          {summary.poolConstrained && (
            <div
              role="alert"
              className="bg-amber-500/10 border border-amber-500/35 rounded-xl px-4 py-3 flex items-start gap-3 text-xs text-amber-200"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-bold text-amber-300">Allocatable pool is constrained: </span>
                Anchored holdings, active holdings missing inputs, and your Target Cash Reserve
                exceed 100% of portfolio value. Active positions cannot receive new capital until
                you unlock an anchor, mark a position to sell, or lower Target Cash Reserve.
              </div>
            </div>
          )}

          {summary.needsInputsCount > 0 && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 flex items-start gap-3 text-xs text-zinc-300">
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-semibold text-white tabular-nums">
                  {formatInt(summary.needsInputsCount)} active{' '}
                  {summary.needsInputsCount === 1 ? 'position needs' : 'positions need'}
                </span>{' '}
                a saved Deep Dive Valuation or Earnings Scorecard before sizing — held untouched
                until both inputs are available.
              </div>
            </div>
          )}

          {/* Current vs. Target Allocation Chart */}
          <AllocationComparisonChart plan={plan} />

          {/* Position Sizing & Rebalance Table */}
          <RebalanceTable
            rows={plan.rows}
            valuationBasis={config.valuationBasis}
            useBetaDamping={config.useBetaDamping}
            onChangeMode={handleChangeMode}
            onSelectModel={handleSelectModel}
            onRemoveCandidate={handleRemoveCandidate}
            onDeepDiveTicker={onDeepDiveTicker}
            onEarningsTicker={onEarningsTicker}
          />
        </>
      )}
    </div>
  );
}
