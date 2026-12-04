import { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowLeft, BrainCircuit } from 'lucide-react';
import { Holding, StockDetail, StockInsights } from '../../types';
import { fetchStockDetail, fetchStockInsights } from '../../services/stockService';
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
  initialTicker?: string | null;
  onTickerChange?: (ticker: string | null) => void;
  onDeepDiveTicker?: (ticker: string) => void;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

export default function ResearchTab({
  holdings,
  initialTicker,
  onTickerChange,
  onDeepDiveTicker,
}: Props) {
  const [detail, setDetail] = useState<StockDetail | null>(null);
  const [insights, setInsights] = useState<StockInsights | null>(null);
  const [status, setStatus] = useState<Status>(() => (initialTicker?.trim() ? 'loading' : 'idle'));
  const [errorMsg, setErrorMsg] = useState('');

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
    setStatus('idle');
    setErrorMsg('');
  }, []);

  const runSearch = useCallback(async (normalizedTicker: string) => {
    const reqId = ++requestIdRef.current;
    loadingTickerRef.current = normalizedTicker;
    loadedTickerRef.current = null;
    setStatus('loading');
    setErrorMsg('');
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

  const holding = detail ? holdings.find((h) => h.ticker === detail.ticker) : undefined;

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
            <div className="flex items-center justify-between gap-2 mb-1">
              <button
                onClick={handleBack}
                className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500 hover:text-zinc-300 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Screeners
              </button>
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
            <StockHero detail={detail} />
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
