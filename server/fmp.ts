import type {
  AnnualFinancials,
  QuarterlyFinancials,
  StoredFundamentals,
} from '../src/types.ts';

const FMP_STABLE_BASE = 'https://financialmodelingprep.com/stable';
const FMP_FREE_LIMIT = 5;
const FMP_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

interface FmpCacheEntry {
  value: StoredFundamentals;
  expiresAt: number;
}

interface FmpFetchState {
  cache: Map<string, FmpCacheEntry>;
  inFlight: Map<string, Promise<StoredFundamentals | null>>;
}

type FmpRow = Record<string, unknown>;

const fetchStates = new WeakMap<typeof fetch, FmpFetchState>();

function getFetchState(fetchImpl: typeof fetch): FmpFetchState {
  let state = fetchStates.get(fetchImpl);
  if (!state) {
    state = {
      cache: new Map(),
      inFlight: new Map(),
    };
    fetchStates.set(fetchImpl, state);
  }
  return state;
}

function sanitizeForLog(message: string, apiKey: string): string {
  let cleaned = message.replace(/apikey=[^&\s'"]+/gi, 'apikey_redacted');
  if (apiKey) {
    cleaned = cleaned.split(apiKey).join('[REDACTED]');
    const encoded = encodeURIComponent(apiKey);
    if (encoded !== apiKey) {
      cleaned = cleaned.split(encoded).join('[REDACTED]');
    }
  }
  return cleaned;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstFinite(row: FmpRow | undefined, keys: string[]): number | null {
  if (!row) return null;
  for (const key of keys) {
    const num = toFiniteNumber(row[key]);
    if (num != null) return num;
  }
  return null;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function extractFilingDate(row: FmpRow | undefined): string | null {
  if (!row) return null;
  const candidate = row.filingDate ?? row.fillingDate;
  if (typeof candidate !== 'string') return null;
  const datePart = candidate.slice(0, 10);
  return isIsoDate(datePart) ? datePart : null;
}

function formatQuarterLabel(dateStr: string, period: unknown): string {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const yy = String(year).slice(-2);

  if (typeof period === 'string') {
    const match = /^Q([1-4])$/i.exec(period.trim());
    if (match) {
      return `Q${match[1]} ${yy}`;
    }
  }

  const quarter = Math.max(1, Math.min(4, Math.ceil(month / 3)));
  return `Q${quarter} ${yy}`;
}

async function fetchFmpStatement(
  endpoint: 'income-statement' | 'balance-sheet-statement' | 'cash-flow-statement',
  symbol: string,
  period: 'annual' | 'quarter',
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<FmpRow[] | null> {
  const url =
    `${FMP_STABLE_BASE}/${endpoint}` +
    `?symbol=${encodeURIComponent(symbol)}` +
    `&period=${period}` +
    `&limit=${FMP_FREE_LIMIT}` +
    `&apikey=${encodeURIComponent(apiKey)}`;

  try {
    const response = await fetchImpl(url);
    if (!response.ok) {
      console.warn(
        `[FMP] ${endpoint} (${period}) failed for ${symbol} with HTTP ${response.status}`,
      );
      return null;
    }

    const payload = await response.json();
    if (!Array.isArray(payload)) {
      console.warn(`[FMP] ${endpoint} (${period}) returned non-array payload for ${symbol}`);
      return null;
    }

    return payload.filter(
      (item): item is FmpRow => typeof item === 'object' && item !== null && !Array.isArray(item),
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.warn(
      `[FMP] ${endpoint} (${period}) request error for ${symbol}: ${sanitizeForLog(rawMsg, apiKey)}`,
    );
    return null;
  }
}

function indexByDate(rows: FmpRow[] | null): Map<string, FmpRow> {
  const map = new Map<string, FmpRow>();
  if (!rows) return map;
  for (const row of rows) {
    const rawDate = typeof row.date === 'string' ? row.date.slice(0, 10) : '';
    if (!isIsoDate(rawDate)) continue;
    if (!map.has(rawDate)) {
      map.set(rawDate, row);
    }
  }
  return map;
}

function resolveTotalDebt(bs: FmpRow | undefined): number | null {
  const direct = firstFinite(bs, ['totalDebt']);
  if (direct != null) return direct;

  const shortTerm = firstFinite(bs, ['shortTermDebt']);
  const longTerm = firstFinite(bs, ['longTermDebt']);
  if (shortTerm == null && longTerm == null) return null;
  return (shortTerm ?? 0) + (longTerm ?? 0);
}

export async function fetchFmpFundamentals(
  ticker: string,
  apiKey: string | undefined,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<StoredFundamentals | null> {
  const trimmedKey = apiKey?.trim();
  const symbol = ticker.trim().toUpperCase();
  if (!trimmedKey || !symbol) return null;

  const state = getFetchState(fetchImpl);
  const cached = state.cache.get(symbol);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const existing = state.inFlight.get(symbol);
  if (existing) return existing;

  const request = (async (): Promise<StoredFundamentals | null> => {
    try {
      const [annualIncomeRows, annualBalanceRows, annualCashRows] = await Promise.all([
        fetchFmpStatement('income-statement', symbol, 'annual', trimmedKey, fetchImpl),
        fetchFmpStatement('balance-sheet-statement', symbol, 'annual', trimmedKey, fetchImpl),
        fetchFmpStatement('cash-flow-statement', symbol, 'annual', trimmedKey, fetchImpl),
      ]);

      if (!annualIncomeRows && !annualBalanceRows && !annualCashRows) {
        return null;
      }

      const [qIncomeRows, qBalanceRows, qCashRows] = await Promise.all([
        fetchFmpStatement('income-statement', symbol, 'quarter', trimmedKey, fetchImpl),
        fetchFmpStatement('balance-sheet-statement', symbol, 'quarter', trimmedKey, fetchImpl),
        fetchFmpStatement('cash-flow-statement', symbol, 'quarter', trimmedKey, fetchImpl),
      ]);

      const annualIncome = indexByDate(annualIncomeRows);
      const annualBalance = indexByDate(annualBalanceRows);
      const annualCash = indexByDate(annualCashRows);

      const qIncome = indexByDate(qIncomeRows);
      const qBalance = indexByDate(qBalanceRows);
      const qCash = indexByDate(qCashRows);

      let reportedCurrency: string | null = null;
      let latestFilingDate: string | null = null;

      const scanMeta = (rows: FmpRow[] | null) => {
        if (!rows) return;
        for (const row of rows) {
          if (
            reportedCurrency == null &&
            typeof row.reportedCurrency === 'string' &&
            /^[A-Z]{3}$/i.test(row.reportedCurrency.trim())
          ) {
            reportedCurrency = row.reportedCurrency.trim().toUpperCase();
          }
          const filingDate = extractFilingDate(row);
          if (filingDate && (!latestFilingDate || filingDate > latestFilingDate)) {
            latestFilingDate = filingDate;
          }
        }
      };

      scanMeta(annualIncomeRows);
      scanMeta(annualBalanceRows);
      scanMeta(annualCashRows);
      scanMeta(qIncomeRows);
      scanMeta(qBalanceRows);
      scanMeta(qCashRows);

      const annualDates = new Set<string>([
        ...annualIncome.keys(),
        ...annualBalance.keys(),
        ...annualCash.keys(),
      ]);

      const annuals: AnnualFinancials[] = [...annualDates]
        .sort((a, b) => a.localeCompare(b))
        .map((date) => {
          const inc = annualIncome.get(date);
          const bs = annualBalance.get(date);
          const cf = annualCash.get(date);

          const fyNum =
            firstFinite(inc ?? bs ?? cf, ['fiscalYear', 'calendarYear']) ??
            Number(date.slice(0, 4));
          const ocf = firstFinite(cf, ['operatingCashFlow', 'netCashProvidedByOperatingActivities']);
          const rawCapex = firstFinite(cf, ['capitalExpenditure']);
          const capex = rawCapex != null ? Math.abs(rawCapex) : null;
          const directFcf = firstFinite(cf, ['freeCashFlow']);
          const freeCashFlow =
            directFcf ?? (ocf != null && capex != null ? ocf - capex : null);

          return {
            fiscalYear: Math.trunc(fyNum),
            date,
            revenue: firstFinite(inc, ['revenue']),
            grossProfit: firstFinite(inc, ['grossProfit']),
            operatingIncome: firstFinite(inc, ['operatingIncome']),
            netIncome: firstFinite(inc, ['netIncome']),
            eps: firstFinite(inc, ['epsDiluted', 'epsdiluted', 'eps']),
            operatingCashFlow: ocf,
            investingCashFlow: firstFinite(cf, [
              'netCashProvidedByInvestingActivities',
              'netCashUsedForInvestingActivites',
            ]),
            financingCashFlow: firstFinite(cf, [
              'netCashProvidedByFinancingActivities',
              'netCashUsedProvidedByFinancingActivities',
            ]),
            capex,
            freeCashFlow,
            stockBasedCompensation: firstFinite(cf, ['stockBasedCompensation']),
            cashAndEquivalents: firstFinite(bs, [
              'cashAndShortTermInvestments',
              'cashAndCashEquivalents',
            ]),
            totalDebt: resolveTotalDebt(bs),
            totalAssets: firstFinite(bs, ['totalAssets']),
            totalLiabilities: firstFinite(bs, ['totalLiabilities']),
            dilutedShares: firstFinite(inc, [
              'weightedAverageShsOutDil',
              'weightedAverageShsOut',
            ]),
          };
        })
        .sort((a, b) => a.fiscalYear - b.fiscalYear || a.date.localeCompare(b.date));

      const quarterlyDates = new Set<string>([
        ...qIncome.keys(),
        ...qBalance.keys(),
        ...qCash.keys(),
      ]);

      const quarterlies: QuarterlyFinancials[] = [...quarterlyDates]
        .sort((a, b) => a.localeCompare(b))
        .map((date) => {
          const inc = qIncome.get(date);
          const bs = qBalance.get(date);
          const cf = qCash.get(date);

          const ocf = firstFinite(cf, ['operatingCashFlow', 'netCashProvidedByOperatingActivities']);
          const rawCapex = firstFinite(cf, ['capitalExpenditure']);
          const capex = rawCapex != null ? Math.abs(rawCapex) : null;
          const directFcf = firstFinite(cf, ['freeCashFlow']);
          const freeCashFlow =
            directFcf ?? (ocf != null && capex != null ? ocf - capex : null);

          return {
            label: formatQuarterLabel(date, inc?.period ?? bs?.period ?? cf?.period),
            date,
            revenue: firstFinite(inc, ['revenue']),
            grossProfit: firstFinite(inc, ['grossProfit']),
            netIncome: firstFinite(inc, ['netIncome']),
            totalAssets: firstFinite(bs, ['totalAssets']),
            totalLiabilities: firstFinite(bs, ['totalLiabilities']),
            cashAndEquivalents: firstFinite(bs, [
              'cashAndShortTermInvestments',
              'cashAndCashEquivalents',
            ]),
            totalDebt: resolveTotalDebt(bs),
            operatingCashFlow: ocf,
            investingCashFlow: firstFinite(cf, [
              'netCashProvidedByInvestingActivities',
              'netCashUsedForInvestingActivites',
            ]),
            financingCashFlow: firstFinite(cf, [
              'netCashProvidedByFinancingActivities',
              'netCashUsedProvidedByFinancingActivities',
            ]),
            freeCashFlow,
          };
        });

      if (annuals.length === 0 && quarterlies.length === 0) {
        return null;
      }

      const result: StoredFundamentals = {
        ticker: symbol,
        source: 'fmp',
        cik: null,
        reportedCurrency: reportedCurrency ?? 'USD',
        latestFilingDate,
        annuals,
        quarterlies,
        refreshedAt: new Date().toISOString(),
      };

      state.cache.set(symbol, {
        value: result,
        expiresAt: Date.now() + FMP_CACHE_TTL_MS,
      });

      return result;
    } finally {
      state.inFlight.delete(symbol);
    }
  })();

  state.inFlight.set(symbol, request);
  return request;
}
