import { useState, useEffect, useRef, useCallback } from 'react';
import { AlertTriangle, ArrowLeft, Bookmark, BrainCircuit, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { FundamentalsSource, Holding, SavedValuation, StockDetail, StockInsights } from '../../types';
import { fetchStockDetail, fetchStockInsights } from '../../services/stockService';
import { getCurrencyPrefix } from '../../lib/financialsChartData';
import { getValuationModelLabel } from '../../lib/valuationMath';
import { cn } from '../../lib/utils';
import StockSearchBar from '../research/StockSearchBar';
import StockHero from '../research/StockHero';
import PortfolioCallout from '../research/PortfolioCallout';
import StockPriceChart from '../research/StockPriceChart';
import StockStatsTable from '../research/StockStatsTable';
import FinancialsChart from '../research/FinancialsChart';
import InsightsStrip from '../research/InsightsStrip';
import BullBearPanel from '../research/BullBearPanel';
import ScreenerView from '../research/ScreenerView';

interface Props {
  holdings: Holding[];
  valuations?: Record<string, SavedValuation>;
  initialTicker?: string | null;
  onTickerChange?: (ticker: string | null) => void;
  onDeepDiveTicker?: (ticker: string, modelId?: string) => void;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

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

export default function ResearchTab({
  holdings,
  valuations,
  initialTicker,
  onTickerChange,
  onDeepDiveTicker,
}: Props) {
  const [detail, setDetail] = useState<StockDetail | null>(null);
  const [insights, setInsights] = useState<StockInsights | null>(null);
  const [status, setStatus] = useState<Status>(() => (initialTicker?.trim() ? 'loading' : 'idle'));
  const [errorMsg, setErrorMsg] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const mountedRef = useRef(true);
  const loadingTickerRef = useRef<string | null>(null);
  const loadedTickerRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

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
    setDetail(null);
    setInsights(null);
    setIsRefreshing(false);
    setStatus('idle');
    setErrorMsg('');
  }, []);

  const runSearch = useCallback(async (normalizedTicker: string) => {
    const reqId = ++requestIdRef.current;
    loadingTickerRef.current = normalizedTicker;
    loadedTickerRef.current = null;
    setStatus('loading');
    setErrorMsg('');
    setIsRefreshing(false);
    setDetail(null);
    setInsights(null);
    try {
      const [detailData, insightsData] = await Promise.allSettled([
        fetchStockDetail(normalizedTicker),
        fetchStockInsights(normalizedTicker),
      ]);

      if (!mountedRef.current || reqId !== requestIdRef.current) return;

      if (detailData.status === 'rejected') {
        throw new Error((detailData.reason as Error)?.message ?? 'Failed to load data. Try again.');
      }

      loadingTickerRef.current = null;
      loadedTickerRef.current = normalizedTicker;
      setDetail(detailData.value);
      if (insightsData.status === 'fulfilled') {
        setInsights(insightsData.value);
      } else {
        console.warn('Insights fetch failed (non-critical):', insightsData.reason);
      }
      setStatus('success');
    } catch (e) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      loadingTickerRef.current = null;
      loadedTickerRef.current = null;
      setErrorMsg(e instanceof Error ? e.message : 'Failed to load data. Try again.');
      setStatus('error');
    }
  }, []);

  const handleSearch = (rawTicker: string) => {
    const normalized = rawTicker.trim().toUpperCase();
    if (!normalized) return;
    void runSearch(normalized);
    onTickerChange?.(normalized);
  };

  useEffect(() => {
    const normalized = initialTicker?.trim().toUpperCase() || null;
    if (!normalized) {
      resetToIdle();
      return;
    }
    if (
      normalized === loadedTickerRef.current ||
      normalized === loadingTickerRef.current
    ) {
      return;
    }
    void runSearch(normalized);
  }, [initialTicker, resetToIdle, runSearch]);

  const handleBack = () => {
    resetToIdle();
    onTickerChange?.(null);
  };

  const handleRefreshFinancials = async () => {
    if (!detail || isRefreshing) return;
    const ticker = detail.ticker;
    const reqId = ++requestIdRef.current;
    setIsRefreshing(true);
    try {
      const refreshed = await fetchStockDetail(ticker, { refresh: true });
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setDetail(refreshed);
      toast.success(`Refreshed ${ticker} financials`);
    } catch (e) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      toast.error(e instanceof Error ? e.message : `Failed to refresh ${ticker} financials`);
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const holding = detail ? holdings.find((h) => h.ticker === detail.ticker) : undefined;
  const normalizedDetailTicker = detail ? detail.ticker.toUpperCase() : '';
  const savedValuation =
    detail && valuations && Object.prototype.hasOwnProperty.call(valuations, normalizedDetailTicker)
      ? valuations[normalizedDetailTicker]
      : undefined;
  const savedModelLabel = savedValuation ? getValuationModelLabel(savedValuation) : null;
  const savedFairValue =
    savedValuation?.baseFairValue != null &&
    Number.isFinite(savedValuation.baseFairValue) &&
    detail &&
    Number.isFinite(detail.price) &&
    detail.price > 0
      ? savedValuation.baseFairValue
      : null;
  const savedUpsidePct =
    savedFairValue !== null && detail
      ? ((savedFairValue - detail.price) / detail.price) * 100
      : null;
  const yearsCount = detail
    ? Math.max(
        detail.annualRevenue.length,
        detail.annualNetIncome.length,
        detail.annualFreeCashFlow.length,
      )
    : 0;

  return (
    <div className="flex flex-col p-6 gap-4 lg:h-full lg:min-h-0">
      <div className="shrink-0">
        <StockSearchBar onSearch={handleSearch} isLoading={status === 'loading'} />
      </div>

      {status === 'idle' && (
        <div className="custom-scrollbar lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:[-webkit-overflow-scrolling:touch]">
          <ScreenerView onSearch={handleSearch} />
        </div>
      )}

      {status === 'error' && (
        <div className="bg-rose-950/40 border border-rose-800/50 rounded-xl px-5 py-4 text-sm text-rose-300">
          {errorMsg}
        </div>
      )}

      {status === 'loading' && (
        <div className="flex flex-col gap-4 animate-pulse">
          <div className="h-20 bg-zinc-800/60 rounded-xl" />
          <div className="h-10 bg-zinc-800/60 rounded-xl" />
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-[1fr_3fr]">
            <div className="h-[400px] bg-zinc-800/60 rounded-xl" />
            <div className="flex flex-col gap-4 h-[400px]">
              <div className="flex-1 bg-zinc-800/60 rounded-xl" />
              <div className="flex-1 bg-zinc-800/60 rounded-xl" />
            </div>
          </div>
        </div>
      )}

      {status === 'success' && detail && (
        <div className="flex flex-col gap-4 lg:flex-1 lg:min-h-0">
          <div className="shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleBack}
                  className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500 hover:text-zinc-300 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Screeners
                </button>

                {detail.fundamentalsSource && (
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest tabular-nums',
                      SOURCE_BADGE_STYLES[detail.fundamentalsSource],
                    )}
                  >
                    {SOURCE_LABELS[detail.fundamentalsSource]}
                    {yearsCount > 0 ? ` · ${yearsCount}Y` : ''}
                    {detail.latestFilingDate ? ` · Filed ${detail.latestFilingDate}` : ''}
                  </span>
                )}

                {detail.currencyConvertedFrom && (
                  <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold text-violet-300">
                    Converted {detail.currencyConvertedFrom} → {detail.currency || 'USD'}
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleRefreshFinancials}
                  disabled={isRefreshing}
                  aria-label="Refresh financials"
                  title="Refresh financials from SEC / market data"
                  className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[10px] font-bold uppercase tracking-widest text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={cn('w-3 h-3', isRefreshing && 'animate-spin text-violet-400')} />
                  <span className="hidden sm:inline">{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onDeepDiveTicker && savedFairValue !== null && savedUpsidePct !== null && (
                  <button
                    type="button"
                    onClick={() => onDeepDiveTicker(detail.ticker, savedValuation?.id)}
                    title={`Open ${detail.ticker}${savedModelLabel ? ` (${savedModelLabel})` : ''} in Deep Dive`}
                    className={cn(
                      'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] font-bold tracking-wide tabular-nums transition-colors cursor-pointer',
                      savedUpsidePct >= 0
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25'
                        : 'bg-rose-500/15 border-rose-500/30 text-rose-300 hover:bg-rose-500/25',
                    )}
                  >
                    <Bookmark className="w-3 h-3" />
                    <span>
                      {savedModelLabel ? `${savedModelLabel} FV` : 'Fair Value'}{' '}
                      {getCurrencyPrefix(detail.currency || 'USD')}
                      {savedFairValue.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      ({savedUpsidePct >= 0 ? '+' : ''}
                      {savedUpsidePct.toLocaleString(undefined, {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}
                      %)
                    </span>
                  </button>
                )}

                {onDeepDiveTicker && (
                  <button
                    type="button"
                    onClick={() => onDeepDiveTicker(detail.ticker)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold uppercase tracking-widest text-violet-300 hover:bg-violet-500/25 hover:text-violet-200 transition-colors"
                  >
                    <BrainCircuit className="w-3.5 h-3.5" />
                    Value in Deep Dive
                  </button>
                )}
              </div>
            </div>
            <StockHero detail={detail} />
            {detail.currencyMismatch && (
              <div className="mt-2 bg-amber-950/50 border border-amber-500/40 rounded-xl px-4 py-2.5 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-100 leading-relaxed">
                  <strong className="font-bold text-amber-300">
                    Currency Mismatch ({detail.reportedCurrency ?? 'Filing'} statements vs.{' '}
                    {detail.currency ?? 'USD'} quote):
                  </strong>{' '}
                  Live FX conversion failed, so raw statements remain in{' '}
                  {detail.reportedCurrency ?? 'filing currency'} while the live quote is in{' '}
                  {detail.currency ?? 'USD'}. Cross-currency ratios such as FCF Yield are omitted.
                </p>
              </div>
            )}
          </div>
          {holding && (
            <div className="shrink-0">
              <PortfolioCallout holding={holding} currentPrice={detail.price} />
            </div>
          )}
          {insights && (
            <div className="shrink-0">
              <InsightsStrip insights={insights} currentPrice={detail.price} />
            </div>
          )}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-hidden">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_3fr] lg:h-full">
              <div className="lg:overflow-y-auto custom-scrollbar [-webkit-overflow-scrolling:touch]">
                <StockStatsTable detail={detail} insights={insights} />
              </div>
              <div className="flex flex-col gap-4 lg:gap-0 lg:h-full lg:overflow-y-auto custom-scrollbar lg:[scroll-snap-type:y_mandatory]">
                <div className="flex flex-col min-h-[500px] lg:min-h-0 lg:h-full lg:shrink-0 lg:[scroll-snap-align:start] lg:[scroll-snap-stop:always]">
                  <StockPriceChart ticker={detail.ticker} />
                </div>
                <div className="flex flex-col min-h-[500px] lg:min-h-0 lg:h-full lg:shrink-0 lg:[scroll-snap-align:start] lg:[scroll-snap-stop:always]">
                  <FinancialsChart detail={detail} />
                </div>
                {insights && (
                  <div className="flex flex-col min-h-[300px] lg:min-h-0 lg:h-full lg:shrink-0 lg:[scroll-snap-align:start] lg:[scroll-snap-stop:always]">
                    <BullBearPanel insights={insights} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
