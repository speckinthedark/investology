import { timingSafeEqual } from 'node:crypto';
import { formatNewYorkDate } from './snapshots.ts';
import type { BenchmarkPoint, BenchmarkRange } from '../src/types.ts';

const BENCHMARK_RANGES: ReadonlySet<string> = new Set([
  '1M',
  '3M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
]);

const BENCHMARK_START_BUFFER_DAYS = 10;

export interface CronAuthResult {
  ok: boolean;
  status: 200 | 401 | 503;
  error?: string;
}

/**
 * Verifies the `Authorization: Bearer <secret>` header against `CRON_SECRET`
 * using constant-time comparison after a length check.
 */
export function verifyCronSecret(
  authHeader: string | undefined,
  expectedSecret: string | undefined,
): CronAuthResult {
  if (!expectedSecret) {
    return { ok: false, status: 503, error: 'CRON_SECRET not configured' };
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  const provided = authHeader.slice('Bearer '.length);
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');

  if (providedBuf.length !== expectedBuf.length) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  return { ok: true, status: 200 };
}

export function isBenchmarkRange(value: string): value is BenchmarkRange {
  return BENCHMARK_RANGES.has(value);
}

/**
 * Returns a `YYYY-MM-DD` start date in America/New_York with a 10-day buffer
 * before the requested benchmark window so an anchor trading day is always present.
 */
export function getBenchmarkRangeStart(
  range: BenchmarkRange,
  now: Date = new Date(),
): string {
  const [year, month, day] = formatNewYorkDate(now).split('-').map(Number);

  let startUtc: Date;
  switch (range) {
    case '1M':
      startUtc = new Date(Date.UTC(year, month - 2, day - BENCHMARK_START_BUFFER_DAYS));
      break;
    case '3M':
      startUtc = new Date(Date.UTC(year, month - 4, day - BENCHMARK_START_BUFFER_DAYS));
      break;
    case '6M':
      startUtc = new Date(Date.UTC(year, month - 7, day - BENCHMARK_START_BUFFER_DAYS));
      break;
    case 'YTD':
      startUtc = new Date(Date.UTC(year, 0, 1 - BENCHMARK_START_BUFFER_DAYS));
      break;
    case '1Y':
      startUtc = new Date(Date.UTC(year - 1, month - 1, day - BENCHMARK_START_BUFFER_DAYS));
      break;
    case '5Y':
      startUtc = new Date(Date.UTC(year - 5, month - 1, day - BENCHMARK_START_BUFFER_DAYS));
      break;
  }

  return startUtc.toISOString().slice(0, 10);
}

export interface RawChartQuote {
  date?: Date | string | number | null;
  close?: number | null;
}

/**
 * Filters null/non-finite closes, normalizes timestamps to NY `YYYY-MM-DD`,
 * deduplicates same-day entries (keeping the latest timestamp), and sorts ascending.
 */
export function normalizeBenchmarkQuotes(quotes: RawChartQuote[]): BenchmarkPoint[] {
  const valid = quotes
    .map((q) => {
      if (typeof q?.close !== 'number' || !Number.isFinite(q.close)) return null;
      const d = q.date instanceof Date ? q.date : q.date != null ? new Date(q.date) : null;
      if (!d || Number.isNaN(d.getTime())) return null;
      return { ts: d.getTime(), date: formatNewYorkDate(d), close: q.close };
    })
    .filter((item): item is { ts: number; date: string; close: number } => item !== null)
    .sort((a, b) => a.ts - b.ts);

  const byDate = new Map<string, number>();
  for (const item of valid) {
    byDate.set(item.date, item.close);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, close]) => ({ date, close }));
}
