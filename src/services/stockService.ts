import {
  BenchmarkRange,
  BenchmarksResponse,
  DeepDiveFundamentals,
  EarningsCalendarEntry,
  ScreenerQuote,
  StockChartData,
  StockData,
  StockDetail,
  StockInsights,
} from '../types';

function parseValidStockData(data: unknown, ticker: string): StockData {
  if (!data || typeof data !== 'object') {
    throw new Error(`Invalid stock data received for ${ticker}`);
  }
  const record = data as Record<string, unknown>;
  if (record.error) {
    throw new Error(
      typeof record.error === 'string' ? record.error : `Failed to fetch stock data for ${ticker}`,
    );
  }
  if (typeof record.price !== 'number' || !Number.isFinite(record.price)) {
    throw new Error(`Invalid stock price received for ${ticker}`);
  }
  return data as StockData;
}

export async function fetchStockData(ticker: string): Promise<StockData> {
  const encodedTicker = encodeURIComponent(ticker);
  try {
    const res = await fetch(`/api/stock/${encodedTicker}`);
    if (!res.ok) throw new Error(res.statusText || `HTTP ${res.status}`);
    const data = await res.json();
    return parseValidStockData(data, ticker);
  } catch (e) {
    console.warn(`Yahoo Finance failed for ${ticker}, using AI fallback:`, e);
    return fetchStockFromAI(ticker);
  }
}

async function fetchStockFromAI(ticker: string): Promise<StockData> {
  const res = await fetch(`/api/stock-ai/${encodeURIComponent(ticker)}`);
  if (!res.ok) throw new Error(res.statusText || `HTTP ${res.status}`);
  const data = await res.json();
  return parseValidStockData(data, ticker);
}

export async function fetchStockDetail(
  ticker: string,
  opts?: { refresh?: boolean },
): Promise<StockDetail> {
  const refreshQuery = opts?.refresh ? '?refresh=true' : '';
  const res = await fetch(
    `/api/stock/detail/${encodeURIComponent(ticker.toUpperCase())}${refreshQuery}`,
    opts?.refresh ? { cache: 'no-store' } : undefined,
  );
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

export async function fetchFundamentals(
  ticker: string,
  opts?: { refresh?: boolean },
): Promise<DeepDiveFundamentals> {
  const normalized = ticker.trim().toUpperCase();
  const refreshQuery = opts?.refresh ? '?refresh=true' : '';
  const res = await fetch(
    `/api/fundamentals/${encodeURIComponent(normalized)}${refreshQuery}`,
    opts?.refresh ? { cache: 'no-store' } : undefined,
  );
  if (!res.ok) {
    let msg = `Failed to fetch fundamentals for ${normalized}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (typeof data?.error === 'string' && data.error.trim()) {
        msg = data.error;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(msg);
  }
  return res.json() as Promise<DeepDiveFundamentals>;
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

export async function fetchEarningsCalendar(
  tickers: string[],
): Promise<Record<string, EarningsCalendarEntry>> {
  const normalized = Array.from(
    new Set(
      tickers
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0),
    ),
  );
  if (normalized.length === 0) return {};

  const res = await fetch('/api/earnings/calendar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickers: normalized }),
  });
  if (!res.ok) {
    throw new Error('Failed to fetch earnings calendar');
  }
  const data = (await res.json()) as { entries?: Record<string, EarningsCalendarEntry> };
  return data.entries ?? {};
}
