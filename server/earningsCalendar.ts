import YahooFinance from 'yahoo-finance2';
import type { EarningsCalendarEntry, QuarterlySurprise } from '../src/types.ts';

const VALID_TICKER_RE = /^[A-Z0-9.\-^=/]{1,20}$/;
const HAS_ALNUM_RE = /[A-Z0-9]/;

/**
 * Normalizes and validates a ticker symbol, returning `null` for non-strings or malformed tokens.
 * Kept self-contained inside `server/` because Stage 2 of the Dockerfile only copies `src/types.ts`
 * from `src/` (not `src/lib/`).
 */
export function normalizeValidTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const withoutDollar = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  const upper = withoutDollar.toUpperCase();
  if (!upper || upper === '.' || upper === '..') {
    return null;
  }
  if (!VALID_TICKER_RE.test(upper) || !HAS_ALNUM_RE.test(upper)) {
    return null;
  }
  return upper;
}

export type FetchSummaryFn = (ticker: string) => Promise<unknown>;

export interface FetchEarningsCalendarOptions {
  fetchSummary?: FetchSummaryFn;
  nowMs?: number;
  ttlMs?: number;
  concurrency?: number;
}

interface CacheRecord {
  entry: EarningsCalendarEntry;
  expiresAt: number;
}

interface CalendarCacheState {
  cache: Map<string, CacheRecord>;
  inFlight: Map<string, Promise<EarningsCalendarEntry>>;
}

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_CONCURRENCY = 5;
const MAX_CACHE_ENTRIES = 500;

const cacheStates = new WeakMap<FetchSummaryFn, CalendarCacheState>();

let defaultYahooClient: InstanceType<typeof YahooFinance> | null = null;

function getDefaultYahooClient(): InstanceType<typeof YahooFinance> {
  if (!defaultYahooClient) {
    defaultYahooClient = new YahooFinance();
  }
  return defaultYahooClient;
}

const defaultFetchSummary: FetchSummaryFn = async (ticker: string): Promise<unknown> => {
  return (getDefaultYahooClient() as any).quoteSummary(
    ticker,
    { modules: ['calendarEvents', 'earningsHistory', 'price'] },
    { validateResult: false },
  );
};

function getCacheState(fetchSummary: FetchSummaryFn): CalendarCacheState {
  let state = cacheStates.get(fetchSummary);
  if (!state) {
    state = {
      cache: new Map<string, CacheRecord>(),
      inFlight: new Map<string, Promise<EarningsCalendarEntry>>(),
    };
    cacheStates.set(fetchSummary, state);
  }
  return state;
}

function setCachedEntry(
  cache: Map<string, CacheRecord>,
  ticker: string,
  record: CacheRecord,
): void {
  if (cache.has(ticker)) {
    cache.delete(ticker);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(ticker, record);
}

function normalizeTicker(ticker: string): string {
  return ticker.trim().toUpperCase();
}

function toYahooSymbol(ticker: string): string {
  return ticker.replace(/\//g, '-');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unwrapYahooNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (isRecord(value) && 'raw' in value) {
    const raw = value.raw;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw;
    }
  }
  return null;
}

function parseYahooDateToIso(value: unknown): string | null {
  let candidate = value;
  if (isRecord(candidate) && !(candidate instanceof Date)) {
    if ('raw' in candidate && candidate.raw != null) {
      candidate = candidate.raw;
    } else if ('fmt' in candidate && typeof candidate.fmt === 'string') {
      candidate = candidate.fmt;
    }
  }

  if (candidate instanceof Date) {
    return Number.isFinite(candidate.getTime())
      ? candidate.toISOString().slice(0, 10)
      : null;
  }

  if (typeof candidate === 'number' && Number.isFinite(candidate)) {
    const ms = Math.abs(candidate) < 1e12 ? candidate * 1000 : candidate;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  }

  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T00:00:00Z`);
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === trimmed
        ? trimmed
        : null;
    }
    const d = new Date(trimmed);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  }

  return null;
}

function formatQuarterPeriod(quarterDate: string | null, rawPeriod: unknown): string {
  if (quarterDate) {
    const [yearStr, monthStr] = quarterDate.split('-');
    const month = Number(monthStr);
    if (yearStr && Number.isFinite(month) && month >= 1 && month <= 12) {
      const quarter = Math.ceil(month / 3);
      return `Q${quarter} ${yearStr}`;
    }
  }
  if (typeof rawPeriod === 'string' && rawPeriod.trim()) {
    return rawPeriod.trim();
  }
  return '—';
}

function buildEmptyEntry(ticker: string): EarningsCalendarEntry {
  const normalized = normalizeTicker(ticker);
  return {
    ticker: normalized,
    companyName: normalized,
    earningsDate: null,
    earningsDateEnd: null,
    isEstimate: false,
    epsEstimate: null,
    revenueEstimate: null,
    currency: 'USD',
    recentSurprises: [],
  };
}

/**
 * Normalizes a Yahoo Finance `quoteSummary` response (`calendarEvents`, `earningsHistory`, `price`)
 * into an `EarningsCalendarEntry`, gracefully handling ETFs and missing modules.
 */
export function parseYahooEarningsSummary(ticker: string, raw: unknown): EarningsCalendarEntry {
  const fallback = buildEmptyEntry(ticker);
  if (!isRecord(raw)) {
    return fallback;
  }

  const price = isRecord(raw.price) ? raw.price : null;
  const longName = typeof price?.longName === 'string' ? price.longName.trim() : '';
  const shortName = typeof price?.shortName === 'string' ? price.shortName.trim() : '';
  const companyName = longName || shortName || fallback.ticker;

  const rawCurrency = typeof price?.currency === 'string' ? price.currency.trim().toUpperCase() : '';
  const currency = rawCurrency || 'USD';

  const calendarEvents = isRecord(raw.calendarEvents) ? raw.calendarEvents : null;
  const earningsObj = calendarEvents && isRecord(calendarEvents.earnings)
    ? calendarEvents.earnings
    : null;

  const rawDates = earningsObj?.earningsDate;
  const parsedDates: string[] = Array.isArray(rawDates)
    ? rawDates.map(parseYahooDateToIso).filter((d): d is string => d !== null)
    : (() => {
        const single = parseYahooDateToIso(rawDates);
        return single ? [single] : [];
      })();

  const earningsDate = parsedDates[0] ?? null;
  const earningsDateEnd =
    parsedDates[1] && parsedDates[1] !== earningsDate ? parsedDates[1] : null;
  const isEstimate = Boolean(earningsObj?.isEarningsDateEstimate);
  const epsEstimate = unwrapYahooNumber(earningsObj?.earningsAverage);
  const revenueEstimate = unwrapYahooNumber(earningsObj?.revenueAverage);

  const earningsHistory = isRecord(raw.earningsHistory) ? raw.earningsHistory : null;
  const rawHistory = Array.isArray(earningsHistory?.history) ? earningsHistory.history : [];

  const parsedSurprises: QuarterlySurprise[] = [];
  for (const item of rawHistory) {
    if (!isRecord(item)) continue;
    const quarterDate = parseYahooDateToIso(item.quarter);
    const epsActual = unwrapYahooNumber(item.epsActual);
    const histEpsEstimate = unwrapYahooNumber(item.epsEstimate);
    const rawSurprise = unwrapYahooNumber(item.surprisePercent);
    const roundedSurprise =
      rawSurprise !== null ? Math.round(rawSurprise * 10000) / 100 : null;
    const surprisePercent =
      roundedSurprise !== null && Object.is(roundedSurprise, -0) ? 0 : roundedSurprise;

    if (
      quarterDate === null &&
      epsActual === null &&
      histEpsEstimate === null &&
      surprisePercent === null
    ) {
      continue;
    }

    parsedSurprises.push({
      period: formatQuarterPeriod(quarterDate, item.period),
      quarterDate,
      epsActual,
      epsEstimate: histEpsEstimate,
      surprisePercent,
    });
  }

  parsedSurprises.sort((a, b) => (a.quarterDate ?? '').localeCompare(b.quarterDate ?? ''));
  const recentSurprises = parsedSurprises.slice(-4);

  return {
    ticker: fallback.ticker,
    companyName,
    earningsDate,
    earningsDateEnd,
    isEstimate,
    epsEstimate,
    revenueEstimate,
    currency,
    recentSurprises,
  };
}

/**
 * Fetches earnings calendar entries for a list of tickers with deduplication,
 * concurrency limiting, 6h TTL caching, in-flight coalescing, and per-ticker error isolation.
 */
export async function fetchEarningsCalendar(
  tickers: string[],
  opts?: FetchEarningsCalendarOptions,
): Promise<Record<string, EarningsCalendarEntry>> {
  const fetchSummary = opts?.fetchSummary ?? defaultFetchSummary;
  const nowMs = opts?.nowMs ?? Date.now();
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const concurrency = Math.max(1, Math.floor(opts?.concurrency ?? DEFAULT_CONCURRENCY));

  const uniqueTickers: string[] = [];
  const seen = new Set<string>();
  for (const rawTicker of tickers) {
    const normalized = normalizeValidTicker(rawTicker);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    uniqueTickers.push(normalized);
  }

  if (uniqueTickers.length === 0) {
    return {};
  }

  const state = getCacheState(fetchSummary);
  const results: Record<string, EarningsCalendarEntry> = {};

  let active = 0;
  const waitQueue: Array<() => void> = [];

  const acquire = async (): Promise<void> => {
    if (active < concurrency) {
      active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      waitQueue.push(resolve);
    });
    active += 1;
  };

  const release = (): void => {
    active -= 1;
    const next = waitQueue.shift();
    if (next) next();
  };

  const resolveTicker = async (ticker: string): Promise<EarningsCalendarEntry> => {
    const cached = state.cache.get(ticker);
    if (cached) {
      if (cached.expiresAt > nowMs) {
        return cached.entry;
      }
      state.cache.delete(ticker);
    }

    const existingInFlight = state.inFlight.get(ticker);
    if (existingInFlight) {
      return existingInFlight;
    }

    const task = (async (): Promise<EarningsCalendarEntry> => {
      await acquire();
      try {
        const raw = await fetchSummary(toYahooSymbol(ticker));
        const parsed = parseYahooEarningsSummary(ticker, raw);
        setCachedEntry(state.cache, ticker, {
          entry: parsed,
          expiresAt: nowMs + ttlMs,
        });
        return parsed;
      } catch {
        // Isolate per-ticker errors and skip caching so transient failures recover on retry
        return buildEmptyEntry(ticker);
      } finally {
        release();
      }
    })().finally(() => {
      if (state.inFlight.get(ticker) === task) {
        state.inFlight.delete(ticker);
      }
    });

    state.inFlight.set(ticker, task);
    return task;
  };

  const settled = await Promise.all(
    uniqueTickers.map(async (ticker) => ({
      ticker,
      entry: await resolveTicker(ticker),
    })),
  );

  for (const { ticker, entry } of settled) {
    results[ticker] = entry;
  }

  return results;
}
