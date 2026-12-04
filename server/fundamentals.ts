import type { Firestore } from 'firebase-admin/firestore';
import YahooFinance from 'yahoo-finance2';
import {
  fetchEdgarFundamentals,
  fetchLatestFilingDate,
  fetchTickerCik,
} from './edgar.ts';
import { fetchFmpFundamentals } from './fmp.ts';
import { fetchFxRateToUsd } from './snaptrade.ts';
import type {
  AnnualFinancials,
  FinancialPeriod,
  Holding,
  HistoricalAnchors,
  QuarterlyFinancials,
  StoredFundamentals,
} from '../src/types.ts';

export const CURRENT_FUNDAMENTALS_PARSER_VERSION = 2;

const FUNDAMENTALS_COLLECTION = 'fundamentals';
const MAX_IN_MEMORY_ENTRIES = 150;
const NON_EDGAR_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PREFERRED_ANNUAL_REVENUES = 3;
const DEFAULT_CRON_DELAY_MS = 150;
const MAX_ANNUAL_YEARS = 15;
const MAX_QUARTERS = 20;

export interface FundamentalsStoreDeps {
  getStored: (docId: string) => Promise<StoredFundamentals | null>;
  saveStored: (docId: string, data: StoredFundamentals) => Promise<void>;
  fetchEdgar: (
    ticker: string,
    opts?: { cik?: string | null },
  ) => Promise<StoredFundamentals | null>;
  fetchFmp: (ticker: string) => Promise<StoredFundamentals | null>;
  fetchYahoo: (ticker: string) => Promise<StoredFundamentals | null>;
}

export interface FundamentalsCronDeps extends FundamentalsStoreDeps {
  listUserIds: () => Promise<string[]>;
  getHoldings: (uid: string) => Promise<Holding[]>;
  listStoredFundamentals: () => Promise<StoredFundamentals[]>;
  fetchLatestFilingDate: (cik: string) => Promise<string | null>;
  fetchTickerCik: (ticker: string) => Promise<string | null>;
}

export interface ProductionFundamentalsDeps extends FundamentalsCronDeps {
  fetchFxRate: (from: string, to: string) => Promise<number | null>;
}

export interface FundamentalsCronError {
  ticker: string;
  error: string;
}

export interface FundamentalsCronResult {
  totalTickers: number;
  refreshed: number;
  prewarmed: number;
  unchanged: number;
  errors: FundamentalsCronError[];
}

export interface NormalizedFundamentalsResult {
  annuals: AnnualFinancials[];
  quarterlies: QuarterlyFinancials[];
  dilutedShares: number | null;
  currencyConvertedFrom: string | null;
  currencyMismatch: boolean;
}

export interface StockDetailFinancialPeriods {
  annualRevenue: FinancialPeriod[];
  annualGrossProfit: FinancialPeriod[];
  annualOperatingIncome: FinancialPeriod[];
  annualNetIncome: FinancialPeriod[];
  annualEps: FinancialPeriod[];
  annualDilutedShares: FinancialPeriod[];
  annualStockBasedCompensation: FinancialPeriod[];
  annualTotalAssets: FinancialPeriod[];
  annualTotalLiabilities: FinancialPeriod[];
  annualNetCash: FinancialPeriod[];
  annualOperatingCashFlow: FinancialPeriod[];
  annualInvestingCashFlow: FinancialPeriod[];
  annualFinancingCashFlow: FinancialPeriod[];
  annualFreeCashFlow: FinancialPeriod[];
  quarterlyRevenue: FinancialPeriod[];
  quarterlyGrossProfit: FinancialPeriod[];
  quarterlyOperatingIncome: FinancialPeriod[];
  quarterlyNetIncome: FinancialPeriod[];
  quarterlyEps: FinancialPeriod[];
  quarterlyDilutedShares: FinancialPeriod[];
  quarterlyStockBasedCompensation: FinancialPeriod[];
  quarterlyTotalAssets: FinancialPeriod[];
  quarterlyTotalLiabilities: FinancialPeriod[];
  quarterlyNetCash: FinancialPeriod[];
  quarterlyOperatingCashFlow: FinancialPeriod[];
  quarterlyInvestingCashFlow: FinancialPeriod[];
  quarterlyFinancingCashFlow: FinancialPeriod[];
  quarterlyFreeCashFlow: FinancialPeriod[];
}

export function sanitizeFundamentalsDocId(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\//g, '-');
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function computeExactCagr(
  sortedAnnuals: AnnualFinancials[],
  getter: (row: AnnualFinancials) => number | null,
  years: number,
): number | null {
  let endRow: AnnualFinancials | null = null;
  for (let i = sortedAnnuals.length - 1; i >= 0; i -= 1) {
    const val = getter(sortedAnnuals[i]);
    if (isFiniteNumber(val)) {
      endRow = sortedAnnuals[i];
      break;
    }
  }
  if (!endRow) return null;

  const endVal = getter(endRow);
  if (!isFiniteNumber(endVal) || endVal <= 0) return null;

  const targetStartFy = endRow.fiscalYear - years;
  const startRow = sortedAnnuals.find((row) => row.fiscalYear === targetStartFy);
  if (!startRow) return null;

  const startVal = getter(startRow);
  if (!isFiniteNumber(startVal) || startVal <= 0) return null;

  const cagr = (Math.pow(endVal / startVal, 1 / years) - 1) * 100;
  return Number.isFinite(cagr) ? round2(cagr) : null;
}

function computeShareCountCagr5Y(sortedAnnuals: AnnualFinancials[]): number | null {
  const valid = sortedAnnuals.filter((row) => isFiniteNumber(row.dilutedShares));
  if (valid.length < 2) return null;

  const endRow = valid[valid.length - 1];
  const endShares = endRow.dilutedShares;
  if (!isFiniteNumber(endShares) || endShares <= 0) return null;

  let startRow = valid.find((row) => row.fiscalYear === endRow.fiscalYear - 5);
  if (!startRow) {
    startRow = valid.find((row) => {
      const span = endRow.fiscalYear - row.fiscalYear;
      return span >= 2 && span <= 5;
    });
  }
  if (!startRow) return null;

  const startShares = startRow.dilutedShares;
  const span = endRow.fiscalYear - startRow.fiscalYear;
  if (span <= 0 || !isFiniteNumber(startShares) || startShares <= 0) return null;

  const cagr = (Math.pow(endShares / startShares, 1 / span) - 1) * 100;
  return Number.isFinite(cagr) ? round2(cagr) : null;
}

function computeAvgMargin(
  recentAnnuals: AnnualFinancials[],
  numeratorGetter: (row: AnnualFinancials) => number | null,
): number | null {
  const margins: number[] = [];
  for (const row of recentAnnuals) {
    const rev = row.revenue;
    const num = numeratorGetter(row);
    if (isFiniteNumber(rev) && rev > 0 && isFiniteNumber(num)) {
      margins.push((num / rev) * 100);
    }
  }
  if (margins.length === 0) return null;
  const avg = margins.reduce((sum, m) => sum + m, 0) / margins.length;
  return Number.isFinite(avg) ? round2(avg) : null;
}

function computeLatestPctOfRevenue(
  sortedAnnuals: AnnualFinancials[],
  numeratorGetter: (row: AnnualFinancials) => number | null,
): number | null {
  for (let i = sortedAnnuals.length - 1; i >= 0; i -= 1) {
    const row = sortedAnnuals[i];
    const rev = row.revenue;
    const num = numeratorGetter(row);
    if (isFiniteNumber(rev) && rev > 0 && isFiniteNumber(num)) {
      const pct = (num / rev) * 100;
      return Number.isFinite(pct) ? round2(pct) : null;
    }
  }
  return null;
}

export function resolveLatestBalanceSheet(
  annuals: AnnualFinancials[],
  dilutedShares: number,
): {
  cashAndEquivalents: number;
  totalDebt: number;
  netCash: number;
  dilutedShares: number;
} {
  const sorted = [...annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  let latestBsRow: AnnualFinancials | null = null;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const row = sorted[i];
    if (
      isFiniteNumber(row.cashAndEquivalents) ||
      isFiniteNumber(row.totalDebt) ||
      isFiniteNumber(row.totalAssets) ||
      isFiniteNumber(row.totalLiabilities)
    ) {
      latestBsRow = row;
      break;
    }
  }

  const cashAndEquivalents =
    latestBsRow && isFiniteNumber(latestBsRow.cashAndEquivalents)
      ? latestBsRow.cashAndEquivalents
      : 0;
  const totalDebt =
    latestBsRow && isFiniteNumber(latestBsRow.totalDebt) ? latestBsRow.totalDebt : 0;

  return {
    cashAndEquivalents,
    totalDebt,
    netCash: cashAndEquivalents - totalDebt,
    dilutedShares: isFiniteNumber(dilutedShares) && dilutedShares >= 0 ? dilutedShares : 0,
  };
}

export function computeHistoricalAnchors(annuals: AnnualFinancials[]): HistoricalAnchors {
  const sorted = [...annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  const last5 = sorted.slice(-5);

  return {
    revenueCagr3Y: computeExactCagr(sorted, (r) => r.revenue, 3),
    revenueCagr5Y: computeExactCagr(sorted, (r) => r.revenue, 5),
    revenueCagr10Y: computeExactCagr(sorted, (r) => r.revenue, 10),
    fcfCagr3Y: computeExactCagr(sorted, (r) => r.freeCashFlow, 3),
    fcfCagr5Y: computeExactCagr(sorted, (r) => r.freeCashFlow, 5),
    fcfCagr10Y: computeExactCagr(sorted, (r) => r.freeCashFlow, 10),
    avgOperatingMargin5Y: computeAvgMargin(last5, (r) => r.operatingIncome),
    avgFcfMargin5Y: computeAvgMargin(last5, (r) => r.freeCashFlow),
    latestFcfMargin: computeLatestPctOfRevenue(sorted, (r) => r.freeCashFlow),
    latestOperatingMargin: computeLatestPctOfRevenue(sorted, (r) => r.operatingIncome),
    latestNetMargin: computeLatestPctOfRevenue(sorted, (r) => r.netIncome),
    shareCountCagr5Y: computeShareCountCagr5Y(sorted),
    latestSbcPctRevenue: computeLatestPctOfRevenue(sorted, (r) => r.stockBasedCompensation),
  };
}

const SHARE_ALIGNMENT_UPPER_RATIO = 1.35;
const SHARE_ALIGNMENT_LOWER_RATIO = 0.75;

function getLatestFilingDilutedShares(annuals: AnnualFinancials[]): number | null {
  const sorted = [...annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const shares = sorted[i].dilutedShares;
    if (isFiniteNumber(shares) && shares > 0) {
      return shares;
    }
  }
  return null;
}

function scaleValue(value: number | null, rate: number): number | null {
  return isFiniteNumber(value) ? value * rate : value;
}

function scaleOptionalValue(
  value: number | null | undefined,
  rate: number,
): number | null | undefined {
  if (value === undefined) return undefined;
  return scaleValue(value, rate);
}

export async function normalizeFundamentalsCurrency(
  stored: StoredFundamentals,
  quoteCurrency: string,
  marketCap: number | null,
  price: number | null,
  fetchFxRate: (from: string, to: string) => Promise<number | null>,
): Promise<NormalizedFundamentalsResult> {
  const from = (stored.reportedCurrency || 'USD').trim().toUpperCase();
  const to = (quoteCurrency || 'USD').trim().toUpperCase();
  const filingShares = getLatestFilingDilutedShares(stored.annuals);
  const impliedShares =
    isFiniteNumber(marketCap) && isFiniteNumber(price) && marketCap > 0 && price > 0
      ? marketCap / price
      : null;
  const fallbackShares = filingShares ?? impliedShares;

  if (from === to) {
    let alignedShares = filingShares;
    if (impliedShares != null) {
      if (filingShares == null || filingShares <= 0) {
        alignedShares = impliedShares;
      } else {
        const ratio = impliedShares / filingShares;
        if (ratio > SHARE_ALIGNMENT_UPPER_RATIO || ratio < SHARE_ALIGNMENT_LOWER_RATIO) {
          alignedShares = impliedShares;
        }
      }
    }

    return {
      annuals: stored.annuals,
      quarterlies: stored.quarterlies,
      dilutedShares: alignedShares,
      currencyConvertedFrom: null,
      currencyMismatch: false,
    };
  }

  let fxRate: number | null = null;
  try {
    fxRate = await fetchFxRate(from, to);
  } catch {
    fxRate = null;
  }

  if (!isFiniteNumber(fxRate) || fxRate <= 0) {
    return {
      annuals: stored.annuals,
      quarterlies: stored.quarterlies,
      dilutedShares: fallbackShares,
      currencyConvertedFrom: null,
      currencyMismatch: true,
    };
  }

  const rate = fxRate;
  const scaledAnnuals: AnnualFinancials[] = stored.annuals.map((row) => ({
    fiscalYear: row.fiscalYear,
    date: row.date,
    revenue: scaleValue(row.revenue, rate),
    grossProfit: scaleValue(row.grossProfit, rate),
    operatingIncome: scaleValue(row.operatingIncome, rate),
    netIncome: scaleValue(row.netIncome, rate),
    eps: scaleValue(row.eps, rate),
    operatingCashFlow: scaleValue(row.operatingCashFlow, rate),
    investingCashFlow: scaleValue(row.investingCashFlow, rate),
    financingCashFlow: scaleValue(row.financingCashFlow, rate),
    capex: scaleValue(row.capex, rate),
    freeCashFlow: scaleValue(row.freeCashFlow, rate),
    stockBasedCompensation: scaleValue(row.stockBasedCompensation, rate),
    cashAndEquivalents: scaleValue(row.cashAndEquivalents, rate),
    totalDebt: scaleValue(row.totalDebt, rate),
    totalAssets: scaleValue(row.totalAssets, rate),
    totalLiabilities: scaleValue(row.totalLiabilities, rate),
    dilutedShares: row.dilutedShares,
  }));

  const scaledQuarterlies: QuarterlyFinancials[] = stored.quarterlies.map((row) => ({
    label: row.label,
    date: row.date,
    revenue: scaleValue(row.revenue, rate),
    grossProfit: scaleValue(row.grossProfit, rate),
    operatingIncome: scaleOptionalValue(row.operatingIncome, rate),
    netIncome: scaleValue(row.netIncome, rate),
    eps: scaleOptionalValue(row.eps, rate),
    dilutedShares: row.dilutedShares,
    stockBasedCompensation: scaleOptionalValue(row.stockBasedCompensation, rate),
    totalAssets: scaleValue(row.totalAssets, rate),
    totalLiabilities: scaleValue(row.totalLiabilities, rate),
    cashAndEquivalents: scaleValue(row.cashAndEquivalents, rate),
    totalDebt: scaleValue(row.totalDebt, rate),
    operatingCashFlow: scaleValue(row.operatingCashFlow, rate),
    investingCashFlow: scaleValue(row.investingCashFlow, rate),
    financingCashFlow: scaleValue(row.financingCashFlow, rate),
    freeCashFlow: scaleValue(row.freeCashFlow, rate),
  }));

  const adrShares = impliedShares ?? fallbackShares;

  return {
    annuals: scaledAnnuals,
    quarterlies: scaledQuarterlies,
    dilutedShares: adrShares,
    currencyConvertedFrom: from,
    currencyMismatch: false,
  };
}

function countUsableAnnualRevenues(data: StoredFundamentals | null): number {
  if (!data) return 0;
  return data.annuals.filter((row) => isFiniteNumber(row.revenue)).length;
}

function hasUsablePeriods(data: StoredFundamentals | null): data is StoredFundamentals {
  return data !== null && (data.annuals.length > 0 || data.quarterlies.length > 0);
}

async function safeTierFetch(
  fn: () => Promise<StoredFundamentals | null>,
): Promise<StoredFundamentals | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

function withCanonicalTicker(
  doc: StoredFundamentals,
  canonicalTicker: string,
): StoredFundamentals {
  return doc.ticker === canonicalTicker ? doc : { ...doc, ticker: canonicalTicker };
}

export async function getOrFetchStoredFundamentals(
  deps: FundamentalsStoreDeps,
  ticker: string,
  opts?: { forceRefresh?: boolean; cik?: string | null },
): Promise<StoredFundamentals | null> {
  const canonicalTicker = sanitizeFundamentalsDocId(ticker);
  if (!canonicalTicker) return null;

  const docId = canonicalTicker;
  const forceRefresh = Boolean(opts?.forceRefresh);
  let staleCached: StoredFundamentals | null = null;

  if (!forceRefresh) {
    const cached = await deps.getStored(docId);
    if (cached) {
      const needsParserUpgrade =
        cached.source === 'edgar' &&
        (cached.parserVersion ?? 1) < CURRENT_FUNDAMENTALS_PARSER_VERSION;
      if (!needsParserUpgrade) {
        return cached;
      }
      staleCached = cached;
    }
  }

  const effectiveCik = opts?.cik ?? staleCached?.cik ?? undefined;
  const edgar = await safeTierFetch(() =>
    deps.fetchEdgar(canonicalTicker, effectiveCik ? { cik: effectiveCik } : undefined),
  );
  if (
    edgar &&
    (countUsableAnnualRevenues(edgar) >= MIN_PREFERRED_ANNUAL_REVENUES ||
      (staleCached !== null &&
        hasUsablePeriods(edgar) &&
        countUsableAnnualRevenues(edgar) >= countUsableAnnualRevenues(staleCached)))
  ) {
    const normalizedDoc = withCanonicalTicker(edgar, canonicalTicker);
    await deps.saveStored(docId, normalizedDoc);
    return normalizedDoc;
  }

  if (staleCached) {
    return staleCached;
  }

  const fmp = await safeTierFetch(() => deps.fetchFmp(canonicalTicker));
  if (countUsableAnnualRevenues(fmp) >= MIN_PREFERRED_ANNUAL_REVENUES && fmp) {
    const normalizedDoc = withCanonicalTicker(fmp, canonicalTicker);
    await deps.saveStored(docId, normalizedDoc);
    return normalizedDoc;
  }

  const yahoo = await safeTierFetch(() => deps.fetchYahoo(canonicalTicker));

  const candidates = [edgar, fmp, yahoo].filter(hasUsablePeriods);
  if (candidates.length === 0) {
    return null;
  }

  let best = candidates[0];
  let bestCount = countUsableAnnualRevenues(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const count = countUsableAnnualRevenues(candidates[i]);
    if (count > bestCount) {
      best = candidates[i];
      bestCount = count;
    }
  }

  const normalizedBest = withCanonicalTicker(best, canonicalTicker);
  await deps.saveStored(docId, normalizedBest);
  return normalizedBest;
}

function isValidRefreshTicker(ticker: string): boolean {
  const normalized = ticker.trim().toUpperCase();
  return normalized.length > 0 && normalized !== 'CASH';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function runDailyFundamentalsRefresh(
  deps: FundamentalsCronDeps,
  opts?: { force?: boolean; now?: Date; delayMs?: number },
): Promise<FundamentalsCronResult> {
  const force = Boolean(opts?.force);
  const now = opts?.now ?? new Date();
  const delayMs = opts?.delayMs ?? DEFAULT_CRON_DELAY_MS;

  const tickerSet = new Set<string>();
  const storedByDocId = new Map<string, StoredFundamentals>();

  const [userIds, storedDocs] = await Promise.all([
    deps.listUserIds(),
    deps.listStoredFundamentals(),
  ]);

  for (const doc of storedDocs) {
    const ticker = doc.ticker?.trim().toUpperCase();
    if (!ticker || !isValidRefreshTicker(ticker)) continue;
    const docId = sanitizeFundamentalsDocId(ticker);
    storedByDocId.set(docId, doc);
    tickerSet.add(docId);
  }

  for (const uid of userIds) {
    const holdings = await deps.getHoldings(uid);
    for (const holding of holdings) {
      const ticker = holding.ticker?.trim().toUpperCase();
      if (!ticker || !isValidRefreshTicker(ticker)) continue;
      if (!isFiniteNumber(holding.shares) || holding.shares <= 0) continue;
      tickerSet.add(sanitizeFundamentalsDocId(ticker));
    }
  }

  const tickers = Array.from(tickerSet).sort((a, b) => a.localeCompare(b));
  let refreshed = 0;
  let prewarmed = 0;
  let unchanged = 0;
  const errors: FundamentalsCronError[] = [];

  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i];
    if (i > 0 && delayMs > 0) {
      await sleep(delayMs);
    }

    try {
      const docId = sanitizeFundamentalsDocId(ticker);
      const stored = storedByDocId.get(docId) ?? null;

      if (!stored) {
        const fetched = await getOrFetchStoredFundamentals(deps, ticker, { forceRefresh: true });
        if (fetched) {
          prewarmed += 1;
        } else {
          unchanged += 1;
        }
        continue;
      }

      if (force) {
        const fetched = await getOrFetchStoredFundamentals(deps, ticker, {
          forceRefresh: true,
          cik: stored.cik,
        });
        if (fetched) {
          refreshed += 1;
        } else {
          unchanged += 1;
        }
        continue;
      }

      if (stored.source === 'edgar') {
        const cik = stored.cik || (await deps.fetchTickerCik(ticker));
        const newestFilingDate = cik ? await deps.fetchLatestFilingDate(cik) : null;
        if (
          !newestFilingDate ||
          (stored.latestFilingDate && newestFilingDate <= stored.latestFilingDate)
        ) {
          unchanged += 1;
          continue;
        }

        const fetched = await getOrFetchStoredFundamentals(deps, ticker, {
          forceRefresh: true,
          cik,
        });
        if (fetched) {
          refreshed += 1;
        } else {
          unchanged += 1;
        }
        continue;
      }

      const refreshedAtMs = Date.parse(stored.refreshedAt);
      const ageMs = Number.isFinite(refreshedAtMs)
        ? now.getTime() - refreshedAtMs
        : Number.POSITIVE_INFINITY;
      if (ageMs < NON_EDGAR_REFRESH_MS) {
        unchanged += 1;
        continue;
      }

      const fetched = await getOrFetchStoredFundamentals(deps, ticker, { forceRefresh: true });
      if (fetched) {
        refreshed += 1;
      } else {
        unchanged += 1;
      }
    } catch (err) {
      errors.push({
        ticker,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    totalTickers: tickers.length,
    refreshed,
    prewarmed,
    unchanged,
    errors,
  };
}

function mapAnnualPeriods(
  annuals: AnnualFinancials[],
  getter: (row: AnnualFinancials) => number | null,
): FinancialPeriod[] {
  const result: FinancialPeriod[] = [];
  for (const row of annuals) {
    const val = getter(row);
    if (isFiniteNumber(val)) {
      result.push({ label: `FY${row.fiscalYear}`, value: val });
    }
  }
  return result;
}

function mapQuarterlyPeriods(
  quarterlies: QuarterlyFinancials[],
  getter: (row: QuarterlyFinancials) => number | null | undefined,
): FinancialPeriod[] {
  const result: FinancialPeriod[] = [];
  for (const row of quarterlies) {
    const val = getter(row);
    if (isFiniteNumber(val)) {
      result.push({ label: row.label, value: val });
    }
  }
  return result;
}

export function storedToStockDetailPeriods(
  stored: StoredFundamentals,
): StockDetailFinancialPeriods {
  const annuals = [...stored.annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  const quarterlies = [...stored.quarterlies].sort((a, b) => a.date.localeCompare(b.date));

  const netCashValue = (cash: number | null, debt: number | null): number | null => {
    if (!isFiniteNumber(cash)) return null;
    return cash - (isFiniteNumber(debt) ? debt : 0);
  };

  return {
    annualRevenue: mapAnnualPeriods(annuals, (r) => r.revenue),
    annualGrossProfit: mapAnnualPeriods(annuals, (r) => r.grossProfit),
    annualOperatingIncome: mapAnnualPeriods(annuals, (r) => r.operatingIncome),
    annualNetIncome: mapAnnualPeriods(annuals, (r) => r.netIncome),
    annualEps: mapAnnualPeriods(annuals, (r) => r.eps),
    annualDilutedShares: mapAnnualPeriods(annuals, (r) => r.dilutedShares),
    annualStockBasedCompensation: mapAnnualPeriods(annuals, (r) => r.stockBasedCompensation),
    annualTotalAssets: mapAnnualPeriods(annuals, (r) => r.totalAssets),
    annualTotalLiabilities: mapAnnualPeriods(annuals, (r) => r.totalLiabilities),
    annualNetCash: mapAnnualPeriods(annuals, (r) =>
      netCashValue(r.cashAndEquivalents, r.totalDebt),
    ),
    annualOperatingCashFlow: mapAnnualPeriods(annuals, (r) => r.operatingCashFlow),
    annualInvestingCashFlow: mapAnnualPeriods(annuals, (r) => r.investingCashFlow),
    annualFinancingCashFlow: mapAnnualPeriods(annuals, (r) => r.financingCashFlow),
    annualFreeCashFlow: mapAnnualPeriods(annuals, (r) => r.freeCashFlow),

    quarterlyRevenue: mapQuarterlyPeriods(quarterlies, (r) => r.revenue),
    quarterlyGrossProfit: mapQuarterlyPeriods(quarterlies, (r) => r.grossProfit),
    quarterlyOperatingIncome: mapQuarterlyPeriods(quarterlies, (r) => r.operatingIncome),
    quarterlyNetIncome: mapQuarterlyPeriods(quarterlies, (r) => r.netIncome),
    quarterlyEps: mapQuarterlyPeriods(quarterlies, (r) => r.eps),
    quarterlyDilutedShares: mapQuarterlyPeriods(quarterlies, (r) => r.dilutedShares),
    quarterlyStockBasedCompensation: mapQuarterlyPeriods(
      quarterlies,
      (r) => r.stockBasedCompensation,
    ),
    quarterlyTotalAssets: mapQuarterlyPeriods(quarterlies, (r) => r.totalAssets),
    quarterlyTotalLiabilities: mapQuarterlyPeriods(quarterlies, (r) => r.totalLiabilities),
    quarterlyNetCash: mapQuarterlyPeriods(quarterlies, (r) =>
      netCashValue(r.cashAndEquivalents, r.totalDebt),
    ),
    quarterlyOperatingCashFlow: mapQuarterlyPeriods(quarterlies, (r) => r.operatingCashFlow),
    quarterlyInvestingCashFlow: mapQuarterlyPeriods(quarterlies, (r) => r.investingCashFlow),
    quarterlyFinancingCashFlow: mapQuarterlyPeriods(quarterlies, (r) => r.financingCashFlow),
    quarterlyFreeCashFlow: mapQuarterlyPeriods(quarterlies, (r) => r.freeCashFlow),
  };
}

export function pickPreferredPeriods(
  primary: FinancialPeriod[] | undefined,
  fallback: FinancialPeriod[],
): FinancialPeriod[] {
  if (!primary || primary.length === 0) return fallback;
  if (primary.length < 4 && fallback.length > primary.length) {
    return fallback;
  }
  return primary;
}

export function filterYahooFtsByCurrency<T extends { currencyCode?: unknown }>(
  rows: T[],
  targetCurrency: string,
  requireExplicitCurrency = false,
): T[] {
  const target = targetCurrency.trim().toUpperCase();
  if (!target) return rows;

  return rows.filter((row) => {
    const rawCode =
      typeof row?.currencyCode === 'string' ? row.currencyCode.trim().toUpperCase() : '';
    if (!rawCode) {
      return !requireExplicitCurrency;
    }
    return rawCode === target;
  });
}

function parseQuarterIndex(label: string): number | null {
  const match = /^Q([1-4])\s+(\d{2}|\d{4})$/i.exec(label.trim());
  if (!match) return null;
  const quarter = Number(match[1]);
  const rawYear = Number(match[2]);
  const fullYear = match[2].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
  return fullYear * 4 + (quarter - 1);
}

export function hasConsecutiveQuarters(
  periods: FinancialPeriod[],
  minConsecutive = 3,
): boolean {
  if (periods.length < minConsecutive) return false;
  const indices: number[] = [];
  for (const period of periods) {
    const idx = parseQuarterIndex(period.label);
    if (idx != null) {
      indices.push(idx);
    }
  }
  if (indices.length < minConsecutive) return false;

  let run = 1;
  let maxRun = 1;
  for (let i = 1; i < indices.length; i += 1) {
    const diff = indices[i] - indices[i - 1];
    if (diff === 1) {
      run += 1;
      if (run > maxRun) maxRun = run;
    } else if (diff > 1 || diff < 0) {
      run = 1;
    }
  }
  return maxRun >= minConsecutive;
}

export function pickQuarterlyCashFlowPeriods(
  primary: FinancialPeriod[] | undefined,
  fallback: FinancialPeriod[],
): FinancialPeriod[] {
  if (!primary || primary.length === 0) return fallback;
  if (!hasConsecutiveQuarters(primary) && hasConsecutiveQuarters(fallback)) {
    return fallback;
  }
  return primary;
}

function parseYahooFtsDate(raw: unknown): string | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  return null;
}

function deriveFiscalYear(dateStr: string): number {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  if (month === 1 && day <= 10) return year - 1;
  return year;
}

function deriveQuarterLabel(dateStr: string): string {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  let effectiveYear = year;
  let quarter: number;
  if (month === 1 && day <= 10) {
    effectiveYear = year - 1;
    quarter = 4;
  } else if (month === 4 && day <= 10) {
    quarter = 1;
  } else if (month === 7 && day <= 10) {
    quarter = 2;
  } else if (month === 10 && day <= 10) {
    quarter = 3;
  } else {
    quarter = Math.ceil(month / 3);
  }
  return `Q${quarter} ${String(effectiveYear).slice(-2)}`;
}

function firstFiniteFromRow(
  row: Record<string, unknown>,
  keys: string[],
): number | null {
  for (const key of keys) {
    const val = row[key];
    if (isFiniteNumber(val)) return val;
  }
  return null;
}

function buildYahooStoredFundamentals(
  ticker: string,
  annualRows: Record<string, unknown>[],
  quarterlyRows: Record<string, unknown>[],
  fallbackCurrency: string,
): StoredFundamentals | null {
  let detectedCurrency: string | null = null;
  const detectCurrencyFromRows = (rows: Record<string, unknown>[]) => {
    for (const row of rows) {
      if (
        detectedCurrency == null &&
        typeof row.currencyCode === 'string' &&
        /^[A-Z]{3}$/i.test(row.currencyCode.trim())
      ) {
        detectedCurrency = row.currencyCode.trim().toUpperCase();
      }
    }
  };
  detectCurrencyFromRows(annualRows);
  detectCurrencyFromRows(quarterlyRows);

  const annualByFy = new Map<number, AnnualFinancials>();
  for (const row of annualRows) {
    const date = parseYahooFtsDate(row.date);
    if (!date) continue;
    const fiscalYear = deriveFiscalYear(date);

    const ocf = firstFiniteFromRow(row, ['operatingCashFlow']);
    const rawCapex = firstFiniteFromRow(row, ['capitalExpenditure']);
    const capex = rawCapex != null ? Math.abs(rawCapex) : null;
    const directFcf = firstFiniteFromRow(row, ['freeCashFlow']);
    const freeCashFlow = directFcf ?? (ocf != null && capex != null ? ocf - capex : null);

    annualByFy.set(fiscalYear, {
      fiscalYear,
      date,
      revenue: firstFiniteFromRow(row, ['totalRevenue']),
      grossProfit: firstFiniteFromRow(row, ['grossProfit']),
      operatingIncome: firstFiniteFromRow(row, ['operatingIncome']),
      netIncome: firstFiniteFromRow(row, ['netIncome']),
      eps: firstFiniteFromRow(row, ['dilutedEPS', 'basicEPS']),
      operatingCashFlow: ocf,
      investingCashFlow: firstFiniteFromRow(row, ['investingCashFlow']),
      financingCashFlow: firstFiniteFromRow(row, ['financingCashFlow']),
      capex,
      freeCashFlow,
      stockBasedCompensation: firstFiniteFromRow(row, ['stockBasedCompensation']),
      cashAndEquivalents: firstFiniteFromRow(row, [
        'cashCashEquivalentsAndShortTermInvestments',
        'cashAndCashEquivalents',
      ]),
      totalDebt: firstFiniteFromRow(row, ['totalDebt']),
      totalAssets: firstFiniteFromRow(row, ['totalAssets']),
      totalLiabilities: firstFiniteFromRow(row, ['totalLiabilitiesNetMinorityInterest']),
      dilutedShares: firstFiniteFromRow(row, [
        'dilutedAverageShares',
        'basicAverageShares',
        'ordinarySharesNumber',
        'shareIssued',
      ]),
    });
  }

  const quarterlyByDate = new Map<string, QuarterlyFinancials>();
  for (const row of quarterlyRows) {
    const date = parseYahooFtsDate(row.date);
    if (!date) continue;

    const ocf = firstFiniteFromRow(row, ['operatingCashFlow']);
    const rawCapex = firstFiniteFromRow(row, ['capitalExpenditure']);
    const capex = rawCapex != null ? Math.abs(rawCapex) : null;
    const directFcf = firstFiniteFromRow(row, ['freeCashFlow']);
    const freeCashFlow = directFcf ?? (ocf != null && capex != null ? ocf - capex : null);

    quarterlyByDate.set(date, {
      label: deriveQuarterLabel(date),
      date,
      revenue: firstFiniteFromRow(row, ['totalRevenue']),
      grossProfit: firstFiniteFromRow(row, ['grossProfit']),
      operatingIncome: firstFiniteFromRow(row, ['operatingIncome']),
      netIncome: firstFiniteFromRow(row, ['netIncome']),
      eps: firstFiniteFromRow(row, ['dilutedEPS', 'basicEPS']),
      dilutedShares: firstFiniteFromRow(row, [
        'dilutedAverageShares',
        'basicAverageShares',
        'ordinarySharesNumber',
        'shareIssued',
      ]),
      stockBasedCompensation: firstFiniteFromRow(row, ['stockBasedCompensation']),
      totalAssets: firstFiniteFromRow(row, ['totalAssets']),
      totalLiabilities: firstFiniteFromRow(row, ['totalLiabilitiesNetMinorityInterest']),
      cashAndEquivalents: firstFiniteFromRow(row, [
        'cashCashEquivalentsAndShortTermInvestments',
        'cashAndCashEquivalents',
      ]),
      totalDebt: firstFiniteFromRow(row, ['totalDebt']),
      operatingCashFlow: ocf,
      investingCashFlow: firstFiniteFromRow(row, ['investingCashFlow']),
      financingCashFlow: firstFiniteFromRow(row, ['financingCashFlow']),
      freeCashFlow,
    });
  }

  const annuals = Array.from(annualByFy.values())
    .sort((a, b) => a.fiscalYear - b.fiscalYear)
    .slice(-MAX_ANNUAL_YEARS);
  const quarterlies = Array.from(quarterlyByDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_QUARTERS);

  if (annuals.length === 0 && quarterlies.length === 0) {
    return null;
  }

  return {
    ticker: ticker.trim().toUpperCase(),
    source: 'yahoo',
    cik: null,
    reportedCurrency: detectedCurrency ?? (fallbackCurrency || 'USD').trim().toUpperCase(),
    latestFilingDate: null,
    annuals,
    quarterlies,
    refreshedAt: new Date().toISOString(),
  };
}

class BoundedFundamentalsCache {
  private readonly map = new Map<string, StoredFundamentals>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_IN_MEMORY_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  get(key: string): StoredFundamentals | null {
    const existing = this.map.get(key);
    if (!existing) return null;
    this.map.delete(key);
    this.map.set(key, existing);
    return existing;
  }

  set(key: string, value: StoredFundamentals): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  values(): StoredFundamentals[] {
    return Array.from(this.map.values());
  }
}

export function createProductionFundamentalsDeps(
  db: Firestore | null,
  opts?: { strictPersistence?: boolean },
): ProductionFundamentalsDeps {
  const strictPersistence = Boolean(opts?.strictPersistence);
  const yahooFinance = new YahooFinance();
  const memoryCache = new BoundedFundamentalsCache(MAX_IN_MEMORY_ENTRIES);

  const fetchQuotePrice = async (symbol: string): Promise<number | null> => {
    try {
      const quote = await yahooFinance.quote(symbol);
      const rawPrice = quote?.regularMarketPrice;
      return isFiniteNumber(rawPrice) && rawPrice > 0 ? rawPrice : null;
    } catch {
      return null;
    }
  };

  const fetchFxRate = async (from: string, to: string): Promise<number | null> => {
    const src = from.trim().toUpperCase();
    const dst = to.trim().toUpperCase();
    if (!src || !dst) return null;
    if (src === dst) return 1;

    if (dst === 'USD') {
      return fetchFxRateToUsd(src, fetchQuotePrice);
    }

    const direct = await fetchQuotePrice(`${src}${dst}=X`);
    if (isFiniteNumber(direct) && direct > 0) {
      return direct;
    }

    const inverse = await fetchQuotePrice(`${dst}${src}=X`);
    if (isFiniteNumber(inverse) && inverse > 0) {
      return 1 / inverse;
    }

    const [srcToUsd, dstToUsd] = await Promise.all([
      fetchFxRateToUsd(src, fetchQuotePrice),
      fetchFxRateToUsd(dst, fetchQuotePrice),
    ]);
    if (isFiniteNumber(srcToUsd) && isFiniteNumber(dstToUsd) && srcToUsd > 0 && dstToUsd > 0) {
      return srcToUsd / dstToUsd;
    }

    return null;
  };

  return {
    fetchFxRate,

    async getStored(docId) {
      if (!db) {
        return memoryCache.get(docId);
      }
      try {
        const snap = await db.collection(FUNDAMENTALS_COLLECTION).doc(docId).get();
        return snap.exists ? (snap.data() as StoredFundamentals) : null;
      } catch (err) {
        if (strictPersistence) throw err;
        return memoryCache.get(docId);
      }
    },

    async saveStored(docId, data) {
      memoryCache.set(docId, data);
      if (!db) return;
      try {
        await db.collection(FUNDAMENTALS_COLLECTION).doc(docId).set(data);
      } catch (err) {
        if (strictPersistence) throw err;
        // Keep in-memory copy when Firestore credentials are unavailable locally
      }
    },

    async listStoredFundamentals() {
      if (!db) {
        return memoryCache.values();
      }
      const snap = await db.collection(FUNDAMENTALS_COLLECTION).get();
      return snap.docs.map((docSnap) => docSnap.data() as StoredFundamentals);
    },

    async listUserIds() {
      if (!db) return [];
      const refs = await db.collection('users').listDocuments();
      return refs.map((ref) => ref.id);
    },

    async getHoldings(uid) {
      if (!db) return [];
      const snap = await db.collection('users').doc(uid).collection('holdings').get();
      return snap.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          ticker: String(data.ticker ?? docSnap.id).trim().toUpperCase(),
          shares: Number(data.shares ?? 0),
          averagePrice: Number(data.averagePrice ?? 0),
        };
      });
    },

    async fetchEdgar(ticker, opts) {
      return fetchEdgarFundamentals(ticker, opts);
    },

    async fetchFmp(ticker) {
      return fetchFmpFundamentals(ticker, process.env.FMP_API_KEY);
    },

    async fetchYahoo(ticker) {
      const fifteenYearsAgo = new Date(Date.now() - 15 * 365 * 86_400 * 1000)
        .toISOString()
        .slice(0, 10);
      const fourYearsAgo = new Date(Date.now() - 4 * 365 * 86_400 * 1000)
        .toISOString()
        .slice(0, 10);

      const [annualRows, quarterlyRows, quote] = await Promise.all([
        (yahooFinance as any)
          .fundamentalsTimeSeries(ticker, {
            period1: fifteenYearsAgo,
            type: 'annual',
            module: 'all',
          })
          .catch(() => []),
        (yahooFinance as any)
          .fundamentalsTimeSeries(ticker, {
            period1: fourYearsAgo,
            type: 'quarterly',
            module: 'all',
          })
          .catch(() => []),
        yahooFinance.quote(ticker).catch(() => null),
      ]);

      const fallbackCurrency =
        (quote as any)?.financialCurrency ?? (quote as any)?.currency ?? 'USD';

      return buildYahooStoredFundamentals(
        ticker,
        Array.isArray(annualRows) ? annualRows : [],
        Array.isArray(quarterlyRows) ? quarterlyRows : [],
        fallbackCurrency,
      );
    },

    async fetchLatestFilingDate(cik) {
      return fetchLatestFilingDate(cik);
    },

    async fetchTickerCik(ticker) {
      return fetchTickerCik(ticker);
    },
  };
}
