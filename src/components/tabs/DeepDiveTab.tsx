import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BrainCircuit,
  Calculator,
  ExternalLink,
  FileText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  ExitMultiplesAssumptions,
  FundamentalsSource,
  Holding,
  SavedValuation,
  ScenarioKey,
  StockData,
} from '../../types';
import { fetchFundamentals } from '../../services/stockService';
import { buildDefaultValuation, computeDCF } from '../../lib/valuationMath';
import TickerLogo from '../shared/TickerLogo';
import HistoricalAnchorsStrip from '../deep-dive/HistoricalAnchorsStrip';
import DCFCalculator from '../deep-dive/DCFCalculator';
import ReverseDCFPanel from '../deep-dive/ReverseDCFPanel';
import ExitMultiplesPanel from '../deep-dive/ExitMultiplesPanel';
import { cn } from '../../lib/utils';

interface Props {
  holdings: Holding[];
  stockPrices: Record<string, StockData>;
  valuations: Record<string, SavedValuation>;
  onSaveValuation: (v: Omit<SavedValuation, 'updatedAt'>) => Promise<void>;
  onDeleteValuation: (ticker: string) => Promise<void>;
  initialTicker?: string | null;
  onTickerChange?: (ticker: string | null) => void;
  onResearchTicker: (ticker: string) => void;
}

type LoadStatus = 'idle' | 'loading' | 'success' | 'error';
type CalculatorTab = 'dcf' | 'reverse-dcf' | 'exit-multiples';

const SOURCE_LABELS: Record<FundamentalsSource, string> = {
  edgar: 'EDGAR',
  fmp: 'FMP',
  yahoo: 'Yahoo',
};

const SOURCE_BADGE_STYLES: Record<FundamentalsSource, string> = {
  edgar: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
  fmp: 'bg-sky-500/15 border-sky-500/30 text-sky-300',
  yahoo: 'bg-zinc-800 border-zinc-700 text-zinc-300',
};

function getCurrencyPrefix(currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  if (code === 'JPY') return '¥';
  return `${code} `;
}

function formatPrice(value: number | null | undefined, currency = 'USD'): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${getCurrencyPrefix(currency)}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

function formatSavedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function cloneScenarios(
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>,
): Record<ScenarioKey, DCFScenarioAssumptions> {
  return {
    bear: { ...scenarios.bear },
    base: { ...scenarios.base },
    bull: { ...scenarios.bull },
  };
}

export default function DeepDiveTab({
  holdings,
  stockPrices,
  valuations,
  onSaveValuation,
  onDeleteValuation,
  initialTicker,
  onTickerChange,
  onResearchTicker,
}: Props) {
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState<LoadStatus>(() =>
    initialTicker?.trim() ? 'loading' : 'idle',
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [fundamentals, setFundamentals] = useState<DeepDiveFundamentals | null>(null);
  const [scenarios, setScenarios] = useState<Record<ScenarioKey, DCFScenarioAssumptions> | null>(
    null,
  );
  const [exitMultiples, setExitMultiples] = useState<ExitMultiplesAssumptions | null>(null);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);

  const [activeScenario, setActiveScenario] = useState<ScenarioKey>('base');
  const [activeCalcTab, setActiveCalcTab] = useState<CalculatorTab>('dcf');

  const [isRefreshingFinancials, setIsRefreshingFinancials] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const loadingTickerRef = useRef<string | null>(null);
  const loadedTickerRef = useRef<string | null>(null);
  const hasUserEditedRef = useRef(false);
  const hydratedFromSavedRef = useRef<string | null>(null);
  const valuationsRef = useRef(valuations);
  valuationsRef.current = valuations;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resetToIdle = useCallback(() => {
    requestIdRef.current += 1;
    loadingTickerRef.current = null;
    loadedTickerRef.current = null;
    hasUserEditedRef.current = false;
    hydratedFromSavedRef.current = null;
    setFundamentals(null);
    setScenarios(null);
    setExitMultiples(null);
    setNotes('');
    setShowNotes(false);
    setHasUnsavedChanges(false);
    setIsRefreshingFinancials(false);
    setIsSaving(false);
    setIsDeleting(false);
    setErrorMsg('');
    setStatus('idle');
  }, []);

  const loadTicker = useCallback(async (normalizedTicker: string) => {
    const reqId = ++requestIdRef.current;
    loadingTickerRef.current = normalizedTicker;
    loadedTickerRef.current = null;
    hasUserEditedRef.current = false;
    hydratedFromSavedRef.current = null;

    setStatus('loading');
    setErrorMsg('');
    setFundamentals(null);
    setScenarios(null);
    setExitMultiples(null);
    setNotes('');
    setShowNotes(false);
    setHasUnsavedChanges(false);
    setIsRefreshingFinancials(false);
    setIsSaving(false);
    setIsDeleting(false);
    setActiveScenario('base');

    try {
      const data = await fetchFundamentals(normalizedTicker);
      if (!mountedRef.current || reqId !== requestIdRef.current) return;

      const canonicalTicker = data.ticker.trim().toUpperCase();
      loadingTickerRef.current = null;
      loadedTickerRef.current = canonicalTicker;

      const saved =
        valuationsRef.current[canonicalTicker] ?? valuationsRef.current[normalizedTicker];
      if (saved) {
        setScenarios(cloneScenarios(saved.scenarios));
        setExitMultiples({ ...saved.exitMultiples });
        setNotes(saved.notes ?? '');
        setShowNotes(Boolean(saved.notes?.trim()));
        hydratedFromSavedRef.current = canonicalTicker;
      } else {
        const defaults = buildDefaultValuation(data);
        setScenarios(defaults.scenarios);
        setExitMultiples(defaults.exitMultiples);
        setNotes('');
        setShowNotes(false);
        hydratedFromSavedRef.current = null;
      }

      setFundamentals(data);
      setStatus('success');
    } catch (err) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      loadingTickerRef.current = null;
      loadedTickerRef.current = null;
      setErrorMsg(
        err instanceof Error ? err.message : `Failed to load fundamentals for ${normalizedTicker}`,
      );
      setStatus('error');
    }
  }, []);

  // Hydrate saved model if Firestore snapshot arrives after fundamentals load (e.g. direct URL load)
  useEffect(() => {
    if (status !== 'success' || !fundamentals) return;
    const ticker = fundamentals.ticker.trim().toUpperCase();
    const saved = valuations[ticker];
    if (!saved) return;
    if (hasUserEditedRef.current || hydratedFromSavedRef.current === ticker) return;

    setScenarios(cloneScenarios(saved.scenarios));
    setExitMultiples({ ...saved.exitMultiples });
    setNotes(saved.notes ?? '');
    setShowNotes(Boolean(saved.notes?.trim()));
    hydratedFromSavedRef.current = ticker;
  }, [status, fundamentals, valuations]);

  // Sync with URL initialTicker
  useEffect(() => {
    const normalized = initialTicker?.trim().toUpperCase() || null;
    if (!normalized) {
      resetToIdle();
      return;
    }
    if (normalized === loadedTickerRef.current || normalized === loadingTickerRef.current) {
      return;
    }
    void loadTicker(normalized);
  }, [initialTicker, loadTicker, resetToIdle]);

  const handleSelectTicker = (rawTicker: string) => {
    const normalized = rawTicker.trim().toUpperCase();
    if (!normalized) return;
    setSearchInput('');
    void loadTicker(normalized);
    onTickerChange?.(normalized);
  };

  const handleBackToWorkbench = () => {
    resetToIdle();
    onTickerChange?.(null);
  };

  const handleRefreshFinancials = async () => {
    if (!fundamentals || isRefreshingFinancials) return;
    const targetTicker = fundamentals.ticker.trim().toUpperCase();
    const activeReqId = requestIdRef.current;

    setIsRefreshingFinancials(true);
    try {
      const freshData = await fetchFundamentals(targetTicker, { refresh: true });
      if (
        !mountedRef.current ||
        requestIdRef.current !== activeReqId ||
        loadedTickerRef.current !== targetTicker
      ) {
        return;
      }
      // Preserve current user assumptions & notes — only update fundamentals
      setFundamentals(freshData);
      toast.success(`Refreshed ${targetTicker} financials`);
    } catch (err) {
      if (!mountedRef.current || requestIdRef.current !== activeReqId) return;
      toast.error(
        err instanceof Error ? err.message : `Failed to refresh ${targetTicker} financials`,
      );
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsRefreshingFinancials(false);
      }
    }
  };

  const handleScenarioChange = (scenarioKey: ScenarioKey, next: DCFScenarioAssumptions) => {
    hasUserEditedRef.current = true;
    setHasUnsavedChanges(true);
    setScenarios((prev) => (prev ? { ...prev, [scenarioKey]: next } : prev));
  };

  const handleExitMultiplesChange = (next: ExitMultiplesAssumptions) => {
    hasUserEditedRef.current = true;
    setHasUnsavedChanges(true);
    setExitMultiples(next);
  };

  const handleResetDefaults = () => {
    if (!fundamentals) return;
    const defaults = buildDefaultValuation(fundamentals);
    hasUserEditedRef.current = true;
    setHasUnsavedChanges(true);
    setScenarios(defaults.scenarios);
    setExitMultiples(defaults.exitMultiples);
    toast.info(`Reset ${fundamentals.ticker} assumptions to historical defaults`);
  };

  const handleSaveModel = async () => {
    if (!fundamentals || !scenarios || !exitMultiples || isSaving) return;
    const activeReqId = requestIdRef.current;
    const targetTicker = fundamentals.ticker.trim().toUpperCase();
    const prevHydrated = hydratedFromSavedRef.current;
    const baseResult = computeDCF(fundamentals, scenarios.base);
    const bearResult = computeDCF(fundamentals, scenarios.bear);
    const bullResult = computeDCF(fundamentals, scenarios.bull);
    // Mark hydrated before writing so Firestore's optimistic onSnapshot cannot re-hydrate mid-save
    hydratedFromSavedRef.current = targetTicker;
    setIsSaving(true);
    try {
      await onSaveValuation({
        ticker: fundamentals.ticker,
        scenarios,
        exitMultiples,
        baseFairValue: baseResult.valid ? baseResult.impliedSharePrice : null,
        bearFairValue: bearResult.valid ? bearResult.impliedSharePrice : null,
        bullFairValue: bullResult.valid ? bullResult.impliedSharePrice : null,
        priceAtSave:
          Number.isFinite(fundamentals.price) && fundamentals.price > 0
            ? fundamentals.price
            : null,
        notes: notes.trim() ? notes.trim() : undefined,
      });
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        hasUserEditedRef.current = false;
        hydratedFromSavedRef.current = targetTicker;
        setHasUnsavedChanges(false);
      }
    } catch {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        hydratedFromSavedRef.current = prevHydrated;
      }
      // Toast handled by useValuations
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsSaving(false);
      }
    }
  };

  const handleDeleteSaved = async () => {
    if (!fundamentals || isDeleting) return;
    const activeReqId = requestIdRef.current;
    setIsDeleting(true);
    try {
      await onDeleteValuation(fundamentals.ticker);
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        hydratedFromSavedRef.current = null;
        hasUserEditedRef.current = true;
      }
    } catch {
      // Toast handled by useValuations
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsDeleting(false);
      }
    }
  };

  const savedModelsList = useMemo(
    () =>
      Object.values(valuations).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      ),
    [valuations],
  );

  const holdingTickersSet = useMemo(
    () => new Set(holdings.map((h) => h.ticker.toUpperCase())),
    [holdings],
  );

  const savedForCurrent = fundamentals
    ? valuations[fundamentals.ticker.trim().toUpperCase()]
    : undefined;

  const isPositiveChange = (fundamentals?.changePercent ?? 0) >= 0;

  return (
    <div className="flex flex-col gap-5 max-w-[1400px] mx-auto">
      {/* Top Search Bar + Holdings Quick-Pick Pills */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSelectTicker(searchInput);
            }}
            className="flex items-center gap-2 flex-1"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value.toUpperCase())}
                placeholder="Enter ticker for Deep Dive valuation (e.g., AAPL, NVDA, MSFT, TSM)..."
                aria-label="Search ticker for Deep Dive valuation"
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg pl-10 pr-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={!searchInput.trim() || status === 'loading'}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:pointer-events-none text-xs font-bold uppercase tracking-widest text-white transition-colors shrink-0 flex items-center gap-1.5"
            >
              {status === 'loading' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BrainCircuit className="w-3.5 h-3.5" />
              )}
              <span>Analyze</span>
            </button>
          </form>
        </div>

        {/* Holdings quick-pick pills */}
        {holdings.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mr-1 shrink-0">
              Holdings
            </span>
            {holdings.map((h) => {
              const ticker = h.ticker.toUpperCase();
              const quote = stockPrices[ticker];
              const isSelected = fundamentals?.ticker.toUpperCase() === ticker;
              const pct = quote?.changePercent;
              return (
                <button
                  key={ticker}
                  type="button"
                  onClick={() => handleSelectTicker(ticker)}
                  className={cn(
                    'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold transition-all shrink-0',
                    isSelected
                      ? 'bg-violet-500/15 border-violet-500/40 text-violet-200'
                      : 'bg-zinc-950/70 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white',
                  )}
                >
                  <span>{ticker}</span>
                  {pct != null && Number.isFinite(pct) && (
                    <span
                      className={cn(
                        'text-[10px] font-semibold tabular-nums',
                        pct >= 0 ? 'text-emerald-400' : 'text-rose-400',
                      )}
                    >
                      {formatSignedPct(pct, 1)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Saved Models Strip (compact when loaded, full grid when idle) */}
      {status !== 'idle' && savedModelsList.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500 shrink-0 mr-1">
            <Bookmark className="w-3 h-3 text-violet-400" />
            Saved
          </span>
          {savedModelsList.map((saved) => {
            const ticker = saved.ticker.toUpperCase();
            const isHeld = holdingTickersSet.has(ticker);
            const livePrice = stockPrices[ticker]?.price;
            const hasLive =
              isHeld && livePrice != null && Number.isFinite(livePrice) && livePrice > 0;
            const upside =
              hasLive && saved.baseFairValue != null && Number.isFinite(saved.baseFairValue)
                ? ((saved.baseFairValue - livePrice) / livePrice) * 100
                : null;
            const isSelected = fundamentals?.ticker.toUpperCase() === ticker;
            return (
              <button
                key={ticker}
                type="button"
                onClick={() => handleSelectTicker(ticker)}
                className={cn(
                  'flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs transition-all shrink-0',
                  isSelected
                    ? 'bg-violet-500/15 border-violet-500/40 text-white'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white',
                )}
              >
                <span className="font-bold">{ticker}</span>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {formatPrice(saved.baseFairValue)}
                </span>
                {upside != null && (
                  <span
                    className={cn(
                      'text-[10px] font-bold tabular-nums',
                      upside >= 0 ? 'text-emerald-400' : 'text-rose-400',
                    )}
                  >
                    {formatSignedPct(upside, 0)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* IDLE STATE */}
      {status === 'idle' && (
        <div className="flex flex-col gap-5">
          {/* Saved Models Strip / Grid */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-violet-400" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                  Saved Valuation Models
                </h2>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  ({savedModelsList.length})
                </span>
              </div>
              <span className="text-[11px] text-zinc-500">
                Click any saved model to load assumptions
              </span>
            </div>

            {savedModelsList.length === 0 ? (
              <div className="border border-dashed border-zinc-800 rounded-xl py-10 px-6 text-center flex flex-col items-center gap-2.5">
                <div className="w-11 h-11 rounded-2xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center">
                  <BrainCircuit className="w-5 h-5 text-violet-400" />
                </div>
                <div className="text-sm font-bold text-zinc-200">No saved valuation models yet</div>
                <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
                  Search any ticker above or pick a holding to load 10–15Y SEC EDGAR financials,
                  model Bear / Base / Bull DCF scenarios, test Reverse DCF expectations, and save
                  fair value targets.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {savedModelsList.map((saved) => {
                  const ticker = saved.ticker.toUpperCase();
                  const isHeld = holdingTickersSet.has(ticker);
                  const livePrice = stockPrices[ticker]?.price;
                  const hasLivePrice =
                    isHeld && livePrice != null && Number.isFinite(livePrice) && livePrice > 0;
                  const upsidePct =
                    hasLivePrice &&
                    saved.baseFairValue != null &&
                    Number.isFinite(saved.baseFairValue)
                      ? ((saved.baseFairValue - livePrice) / livePrice) * 100
                      : null;

                  return (
                    <button
                      key={ticker}
                      type="button"
                      onClick={() => handleSelectTicker(ticker)}
                      className="text-left bg-zinc-950/70 hover:bg-zinc-800/50 border border-zinc-800 hover:border-violet-500/40 rounded-xl p-4 transition-all flex flex-col gap-3 group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TickerLogo ticker={ticker} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-bold text-white group-hover:text-violet-300 transition-colors">
                                {ticker}
                              </span>
                              {isHeld && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[9px] font-bold uppercase tracking-widest text-zinc-400">
                                  Held
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              Saved {formatSavedDate(saved.updatedAt)}
                            </div>
                          </div>
                        </div>

                        {upsidePct != null && (
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-xs font-bold tabular-nums border shrink-0',
                              upsidePct >= 0
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-500/30 text-rose-300',
                            )}
                          >
                            {formatSignedPct(upsidePct, 1)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-end justify-between gap-2 pt-2 border-t border-zinc-800/80">
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                            Base Fair Value
                          </div>
                          <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                            {formatPrice(saved.baseFairValue)}
                          </div>
                        </div>
                        <div className="text-right">
                          {hasLivePrice ? (
                            <>
                              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                                Live Price
                              </div>
                              <div className="text-sm font-semibold text-zinc-300 tabular-nums mt-0.5">
                                {formatPrice(livePrice)}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                                {saved.priceAtSave != null ? 'Price at Save' : 'Updated'}
                              </div>
                              <div className="text-xs font-medium text-zinc-400 tabular-nums mt-1">
                                {saved.priceAtSave != null
                                  ? formatPrice(saved.priceAtSave)
                                  : formatSavedDate(saved.updatedAt)}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {saved.notes && (
                        <div className="text-[11px] text-zinc-400 truncate border-t border-zinc-800/60 pt-2">
                          {saved.notes}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Feature overview cards on idle */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                icon: Calculator,
                title: 'Bear / Base / Bull DCF',
                desc: 'Multi-year FCF projections with smooth margin ramps, optional SBC deduction, and a 5×5 WACC × Terminal Sensitivity Matrix.',
                accent: 'text-violet-400 bg-violet-500/10 border-violet-500/20',
              },
              {
                icon: Sparkles,
                title: 'Reverse DCF ("What’s Priced In?")',
                desc: 'Solves for the exact revenue growth rate implied by today’s share price and benchmarks it against 3Y, 5Y, and 10Y actual CAGRs.',
                accent: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
              },
              {
                icon: TrendingUp,
                title: 'Exit Multiples & IRR',
                desc: 'Projects 5Y or 10Y implied share prices, total return %, and annualized CAGR under target EV/FCF and P/E exit multiples.',
                accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-2.5"
                >
                  <div
                    className={cn(
                      'w-8 h-8 rounded-lg border flex items-center justify-center',
                      card.accent,
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="text-sm font-bold text-zinc-100">{card.title}</div>
                  <p className="text-xs text-zinc-500 leading-relaxed">{card.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LOADING STATE */}
      {status === 'loading' && (
        <div className="flex flex-col gap-4 animate-pulse">
          <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
          <div className="h-28 bg-zinc-900 border border-zinc-800 rounded-xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
          </div>
          <div className="h-72 bg-zinc-900 border border-zinc-800 rounded-xl" />
        </div>
      )}

      {/* ERROR STATE */}
      {status === 'error' && (
        <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-rose-200">Unable to load fundamentals</div>
              <div className="text-xs text-rose-300/90 mt-0.5">{errorMsg}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleBackToWorkbench}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-bold text-zinc-200 hover:text-white transition-colors shrink-0"
          >
            Back to Workbench
          </button>
        </div>
      )}

      {/* LOADED WORKBENCH */}
      {status === 'success' && fundamentals && scenarios && exitMultiples && (
        <div className="flex flex-col gap-4">
          {/* Top Breadcrumb + Utility Links */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleBackToWorkbench}
              className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500 hover:text-zinc-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Saved Models
            </button>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleRefreshFinancials}
                disabled={isRefreshingFinancials}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[10px] font-bold uppercase tracking-widest text-zinc-300 hover:text-white transition-colors disabled:opacity-60"
                title="Force-refresh SEC EDGAR / FMP / Yahoo financial statements (preserves your current assumptions)"
              >
                <RefreshCw
                  className={cn('w-3.5 h-3.5', isRefreshingFinancials && 'animate-spin text-violet-400')}
                />
                <span>{isRefreshingFinancials ? 'Refreshing...' : 'Refresh Financials'}</span>
              </button>

              <button
                type="button"
                onClick={() => onResearchTicker(fundamentals.ticker)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[10px] font-bold uppercase tracking-widest text-zinc-300 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                <span>Open in Research</span>
              </button>
            </div>
          </div>

          {/* Company Header Card */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <TickerLogo ticker={fundamentals.ticker} size="md" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-lg font-bold text-white truncate">{fundamentals.name}</h1>
                  <span className="text-xs font-black tracking-wider text-zinc-400">
                    {fundamentals.ticker}
                  </span>
                </div>

                {/* Source, Freshness, ADR Conversion & Sector Badges */}
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest tabular-nums',
                      SOURCE_BADGE_STYLES[fundamentals.source],
                    )}
                  >
                    {SOURCE_LABELS[fundamentals.source]} · {fundamentals.yearsAvailable}Y
                  </span>

                  {fundamentals.latestFilingDate && (
                    <span className="px-2 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-[10px] font-semibold text-zinc-300 tabular-nums">
                      Filed {fundamentals.latestFilingDate}
                    </span>
                  )}

                  {fundamentals.currencyConvertedFrom && (
                    <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold text-violet-300">
                      Converted {fundamentals.currencyConvertedFrom} → {fundamentals.currency}
                    </span>
                  )}

                  {fundamentals.sector && (
                    <span className="px-2 py-0.5 rounded bg-zinc-800 text-[9px] font-bold uppercase tracking-widest text-zinc-400">
                      {fundamentals.sector}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right shrink-0">
              <div className="text-3xl font-light tracking-tighter text-white tabular-nums">
                {fundamentals.price > 0
                  ? formatPrice(fundamentals.price, fundamentals.currency)
                  : '—'}
              </div>
              <div
                className={cn(
                  'text-xs font-bold mt-0.5 tabular-nums',
                  isPositiveChange ? 'text-emerald-400' : 'text-rose-400',
                )}
              >
                {isPositiveChange ? '▲' : '▼'} {formatSignedPct(fundamentals.changePercent, 2)} today
                <span className="ml-1.5 text-[10px] font-semibold text-zinc-500">
                  ({fundamentals.currency})
                </span>
              </div>
            </div>
          </div>

          {/* Currency Mismatch Guard Warning Banner */}
          {fundamentals.currencyMismatch && (
            <div className="bg-amber-950/50 border border-amber-500/50 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-100 leading-relaxed">
                  <strong className="font-bold text-amber-300">
                    Currency Mismatch ({fundamentals.reportedCurrency} filings vs.{' '}
                    {fundamentals.currency} quote):
                  </strong>{' '}
                  Live FX conversion failed for {fundamentals.reportedCurrency} →{' '}
                  {fundamentals.currency}. Financial statements remain in raw{' '}
                  {fundamentals.reportedCurrency}, so per-share DCF, Reverse DCF, and Exit Multiples
                  outputs should not be trusted until FX conversion resolves.
                </div>
              </div>
              <button
                type="button"
                onClick={handleRefreshFinancials}
                disabled={isRefreshingFinancials}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[10px] font-bold uppercase tracking-widest text-amber-200 transition-colors shrink-0"
              >
                Retry FX Refresh
              </button>
            </div>
          )}

          {/* Historical Anchors Strip */}
          <HistoricalAnchorsStrip fundamentals={fundamentals} />

          {/* Calculator Sub-Tabs + Model Persistence Controls */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Sub-tabs */}
              <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5 overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'dcf', label: 'DCF Model', icon: Calculator },
                    { id: 'reverse-dcf', label: 'Reverse DCF', icon: Sparkles },
                    { id: 'exit-multiples', label: 'Exit Multiples', icon: TrendingUp },
                  ] as { id: CalculatorTab; label: string; icon: typeof Calculator }[]
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeCalcTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveCalcTab(tab.id)}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap',
                        active
                          ? 'bg-white text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Save / Notes / Reset / Delete Actions */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowNotes((prev) => !prev)}
                  className={cn(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors',
                    showNotes || notes.trim()
                      ? 'bg-zinc-800 border-zinc-700 text-zinc-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200',
                  )}
                  title="Add valuation thesis notes"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Notes</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Defaults</span>
                </button>

                {savedForCurrent && (
                  <button
                    type="button"
                    onClick={handleDeleteSaved}
                    disabled={isDeleting}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-950/70 border border-rose-800/60 text-xs font-bold text-rose-300 hover:text-rose-200 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isDeleting ? 'Deleting...' : 'Delete Saved'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSaveModel}
                  disabled={isSaving}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-bold text-white transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {isSaving
                      ? 'Saving...'
                      : savedForCurrent && !hasUnsavedChanges
                        ? 'Saved'
                        : 'Save Model'}
                  </span>
                </button>
              </div>
            </div>

            {showNotes && (
              <div className="pt-2 border-t border-zinc-800/80">
                <textarea
                  value={notes}
                  onChange={(e) => {
                    hasUserEditedRef.current = true;
                    setHasUnsavedChanges(true);
                    setNotes(e.target.value);
                  }}
                  rows={2}
                  placeholder="Optional valuation thesis notes (saved alongside your Bear/Base/Bull & Exit Multiples assumptions)..."
                  aria-label="Valuation thesis notes"
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none resize-y"
                />
              </div>
            )}
          </div>

          {/* Active Calculator Panel */}
          {activeCalcTab === 'dcf' && (
            <DCFCalculator
              fundamentals={fundamentals}
              scenarios={scenarios}
              activeScenario={activeScenario}
              onSelectScenario={setActiveScenario}
              onChangeScenario={handleScenarioChange}
            />
          )}

          {activeCalcTab === 'reverse-dcf' && (
            <ReverseDCFPanel
              fundamentals={fundamentals}
              baseAssumptions={scenarios.base}
              onChangeBaseAssumptions={(nextBase) => handleScenarioChange('base', nextBase)}
              onApplyImpliedGrowth={(impliedGrowthPct) => {
                handleScenarioChange('base', {
                  ...scenarios.base,
                  revenueGrowthPct: impliedGrowthPct,
                });
                toast.success(`Applied ${impliedGrowthPct.toFixed(1)}% growth to Base DCF`);
              }}
            />
          )}

          {activeCalcTab === 'exit-multiples' && (
            <ExitMultiplesPanel
              fundamentals={fundamentals}
              assumptions={exitMultiples}
              onChange={handleExitMultiplesChange}
            />
          )}
        </div>
      )}
    </div>
  );
}
