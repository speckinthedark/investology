import {
  BenchmarkRange,
  BenchmarksResponse,
  ScreenerQuote,
  StockChartData,
  StockData,
  StockDetail,
  StockInsights,
} from '../types';

export async function fetchStockData(ticker: string): Promise<StockData> {
  try {
    const res = await fetch(`/api/stock/${ticker}`);
    if (!res.ok) throw new Error(res.statusText);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data as StockData;
  } catch (e) {
    console.warn(`Yahoo Finance failed for ${ticker}, using AI fallback:`, e);
    return fetchStockFromAI(ticker);
  }
}

async function fetchStockFromAI(ticker: string): Promise<StockData> {
  try {
    const res = await fetch(`/api/stock-ai/${ticker}`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch {
    return mockStockData(ticker);
  }
}

function mockStockData(ticker: string): StockData {
  const base = 100 + Math.random() * 200;
  const sectors = ['Technology', 'Finance', 'Healthcare', 'Energy', 'Consumer Cyclical'];
  return {
    ticker,
    price: parseFloat(base.toFixed(2)),
    change: parseFloat(((Math.random() - 0.5) * 4).toFixed(2)),
    changePercent: parseFloat(((Math.random() - 0.5) * 3).toFixed(2)),
    sector: sectors[Math.floor(Math.random() * sectors.length)],
    history: Array.from({ length: 7 }, (_, i) => ({
      date: new Date(Date.now() - (6 - i) * 86400000).toISOString().split('T')[0],
      price: parseFloat((base + (Math.random() - 0.5) * 10).toFixed(2)),
    })),
    beta: null,
  };
}

export async function fetchStockDetail(ticker: string): Promise<StockDetail> {
  const res = await fetch(`/api/stock/detail/${encodeURIComponent(ticker.toUpperCase())}`);
  if (res.status === 400) {
    const text = await res.text();
    let msg = 'Ticker not found';
    try { msg = (JSON.parse(text) as { error?: string }).error ?? msg; } catch {}
    throw new Error(msg);
  }
  if (!res.ok) throw new Error('Failed to fetch stock data');
  return res.json();
}

export async function fetchStockInsights(ticker: string): Promise<StockInsights> {
  const res = await fetch(`/api/stock/insights/${encodeURIComponent(ticker.toUpperCase())}`);
  if (!res.ok) throw new Error('Failed to fetch insights');
  return res.json();
}

export async function fetchFXRates(): Promise<{ INR: number | null; AUD: number | null }> {
  try {
    const res = await fetch('/api/market/fx-rates');
    if (!res.ok) return { INR: null, AUD: null };
    return res.json();
  } catch {
    return { INR: null, AUD: null };
  }
}

export async function fetchSP500YTD(): Promise<number | null> {
  try {
    const res = await fetch('/api/market/sp500-ytd');
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.ytdPct === 'number' ? data.ytdPct : null;
  } catch {
    return null;
  }
}

export async function fetchScreener(screenerId: string): Promise<ScreenerQuote[]> {
  const res = await fetch(`/api/screener/${encodeURIComponent(screenerId)}`);
  if (!res.ok) throw new Error('Failed to fetch screener');
  const data = await res.json();
  return data.quotes ?? [];
}

export async function fetchStockChart(ticker: string, range: string, interval: string): Promise<StockChartData> {
  const res = await fetch(
    `/api/stock/chart/${encodeURIComponent(ticker.toUpperCase())}?range=${range}&interval=${interval}`
  );
  if (!res.ok) throw new Error('Failed to fetch chart data');
  return res.json();
}

const BENCHMARKS_CACHE_TTL_MS = 5 * 60 * 1000;

interface BenchmarksCacheEntry {
  data: BenchmarksResponse;
  fetchedAt: number;
}

const benchmarksCache = new Map<BenchmarkRange, BenchmarksCacheEntry>();
const benchmarksInFlight = new Map<BenchmarkRange, Promise<BenchmarksResponse>>();

export async function fetchBenchmarks(
  range: BenchmarkRange,
  options?: { forceRefresh?: boolean },
): Promise<BenchmarksResponse> {
  const forceRefresh = options?.forceRefresh === true;
  if (!forceRefresh) {
    const cached = benchmarksCache.get(range);
    if (cached && Date.now() - cached.fetchedAt < BENCHMARKS_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const inFlight = benchmarksInFlight.get(range);
  if (inFlight) {
    return inFlight;
  }

  const request = (async () => {
    const res = await fetch(
      `/api/market/benchmarks?range=${encodeURIComponent(range)}`,
      forceRefresh ? { cache: 'no-store' } : undefined,
    );
    if (!res.ok) throw new Error('Failed to fetch benchmark data');
    const data = (await res.json()) as BenchmarksResponse;
    benchmarksCache.set(range, { data, fetchedAt: Date.now() });
    return data;
  })().finally(() => {
    if (benchmarksInFlight.get(range) === request) {
      benchmarksInFlight.delete(range);
    }
  });

  benchmarksInFlight.set(range, request);
  return request;
}
