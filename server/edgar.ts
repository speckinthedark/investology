import type {
  AnnualFinancials,
  QuarterlyFinancials,
  StoredFundamentals,
} from '../src/types.ts';

const DEFAULT_SEC_USER_AGENT = 'StockPulseTracker/1.0 (personal-portfolio-app)';
const CIK_MAP_URL = 'https://www.sec.gov/files/company_tickers.json';
const CIK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

const ANNUAL_MIN_DAYS = 330;
const ANNUAL_MAX_DAYS = 400;
const QUARTER_MIN_DAYS = 70;
const QUARTER_MAX_DAYS = 115;
const YTD_6M_MIN_DAYS = 160;
const YTD_6M_MAX_DAYS = 205;
const YTD_9M_MIN_DAYS = 250;
const YTD_9M_MAX_DAYS = 295;

const MAX_ANNUAL_YEARS = 15;
const MAX_QUARTERS = 20;

const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A']);
const QUARTERLY_FORMS = new Set(['10-Q', '10-Q/A']);
const RELEVANT_SUBMISSION_FORMS = new Set([
  '10-K',
  '10-K/A',
  '20-F',
  '20-F/A',
  '10-Q',
  '10-Q/A',
]);

type Taxonomy = 'us-gaap' | 'ifrs-full' | 'dei';

interface TagSpec {
  taxonomy: Taxonomy;
  tag: string;
}

interface RawFactEntry {
  start?: unknown;
  end?: unknown;
  val?: unknown;
  form?: unknown;
  filed?: unknown;
}

interface DurationFact {
  start: string;
  end: string;
  val: number;
  filed: string;
  isAmended: boolean;
}

interface InstantFact {
  end: string;
  endMs: number;
  val: number;
  filed: string;
  isAmended: boolean;
}

interface EdgarFetchState {
  cikMap: Map<string, string> | null;
  cikMapExpiresAt: number;
  cikMapInFlight: Promise<Map<string, string> | null> | null;
  companyFactsInFlight: Map<string, Promise<StoredFundamentals | null>>;
}

const fetchStates = new WeakMap<typeof fetch, EdgarFetchState>();

function getFetchState(fetchImpl: typeof fetch): EdgarFetchState {
  let state = fetchStates.get(fetchImpl);
  if (!state) {
    state = {
      cikMap: null,
      cikMapExpiresAt: 0,
      cikMapInFlight: null,
      companyFactsInFlight: new Map(),
    };
    fetchStates.set(fetchImpl, state);
  }
  return state;
}

function getSecHeaders(): Record<string, string> {
  return {
    'User-Agent': process.env.SEC_USER_AGENT || DEFAULT_SEC_USER_AGENT,
    'Accept-Encoding': 'gzip',
    Accept: 'application/json',
  };
}

function padCik(cik: string | number): string | null {
  const digits = String(cik).replace(/\D/g, '');
  if (!digits) return null;
  return digits.padStart(10, '0');
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseIsoDateMs(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function daysBetween(startStr: string, endStr: string): number | null {
  const startMs = parseIsoDateMs(startStr);
  const endMs = parseIsoDateMs(endStr);
  if (startMs == null || endMs == null) return null;
  return Math.round((endMs - startMs) / MS_PER_DAY);
}

function deriveFiscalYearFromEndDate(endStr: string): number {
  const year = Number(endStr.slice(0, 4));
  const month = Number(endStr.slice(5, 7));
  const day = Number(endStr.slice(8, 10));
  // 52/53-week fiscal years aligned to calendar year occasionally spill into Jan 1-10
  if (month === 1 && day <= 10) {
    return year - 1;
  }
  return year;
}

function deriveQuarterBucket(endStr: string): { key: string; label: string } {
  const year = Number(endStr.slice(0, 4));
  const month = Number(endStr.slice(5, 7));
  const day = Number(endStr.slice(8, 10));

  let effectiveYear = year;
  let quarter: number;
  // 52/53-week fiscal quarters aligned to calendar quarters occasionally spill 1-10 days into Jan/Apr/Jul/Oct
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

  return {
    key: `${effectiveYear}-Q${quarter}`,
    label: `Q${quarter} ${String(effectiveYear).slice(-2)}`,
  };
}

function isNewerFiling(
  candidate: { filed: string; end: string; isAmended: boolean },
  current: { filed: string; end: string; isAmended: boolean },
): boolean {
  if (candidate.filed !== current.filed) {
    return candidate.filed > current.filed;
  }
  if (candidate.isAmended !== current.isAmended) {
    return candidate.isAmended;
  }
  return candidate.end > current.end;
}

function normalizeForm(form: unknown): string {
  return typeof form === 'string' ? form.trim().toUpperCase() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const REVENUE_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'RevenueFromContractWithCustomerExcludingAssessedTax' },
  { taxonomy: 'us-gaap', tag: 'Revenues' },
  { taxonomy: 'us-gaap', tag: 'SalesRevenueNet' },
  { taxonomy: 'us-gaap', tag: 'RevenueFromContractWithCustomerIncludingAssessedTax' },
  { taxonomy: 'us-gaap', tag: 'SalesRevenueGoodsNet' },
  { taxonomy: 'us-gaap', tag: 'SalesRevenueServicesNet' },
  { taxonomy: 'ifrs-full', tag: 'Revenue' },
  { taxonomy: 'ifrs-full', tag: 'RevenueFromContractsWithCustomers' },
];

const GROSS_PROFIT_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'GrossProfit' },
  { taxonomy: 'ifrs-full', tag: 'GrossProfit' },
];

const COST_OF_REVENUE_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'CostOfRevenue' },
  { taxonomy: 'us-gaap', tag: 'CostOfGoodsAndServicesSold' },
  { taxonomy: 'us-gaap', tag: 'CostOfGoodsSold' },
  {
    taxonomy: 'us-gaap',
    tag: 'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization',
  },
  { taxonomy: 'us-gaap', tag: 'CostOfServices' },
  { taxonomy: 'ifrs-full', tag: 'CostOfSales' },
];

const OPERATING_INCOME_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'OperatingIncomeLoss' },
  { taxonomy: 'ifrs-full', tag: 'ProfitLossFromOperatingActivities' },
];

const NET_INCOME_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'NetIncomeLoss' },
  { taxonomy: 'us-gaap', tag: 'ProfitLoss' },
  { taxonomy: 'ifrs-full', tag: 'ProfitLossAttributableToOwnersOfParent' },
  { taxonomy: 'ifrs-full', tag: 'ProfitLoss' },
];

const EPS_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'EarningsPerShareDiluted' },
  { taxonomy: 'ifrs-full', tag: 'DilutedEarningsLossPerShare' },
];

const OPERATING_CF_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInOperatingActivities' },
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations' },
  { taxonomy: 'ifrs-full', tag: 'CashFlowsFromUsedInOperatingActivities' },
];

const INVESTING_CF_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInInvestingActivities' },
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInInvestingActivitiesContinuingOperations' },
  { taxonomy: 'ifrs-full', tag: 'CashFlowsFromUsedInInvestingActivities' },
];

const FINANCING_CF_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInFinancingActivities' },
  { taxonomy: 'us-gaap', tag: 'NetCashProvidedByUsedInFinancingActivitiesContinuingOperations' },
  { taxonomy: 'ifrs-full', tag: 'CashFlowsFromUsedInFinancingActivities' },
];

const CAPEX_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'PaymentsToAcquirePropertyPlantAndEquipment' },
  { taxonomy: 'us-gaap', tag: 'PaymentsToAcquireProductiveAssets' },
  {
    taxonomy: 'ifrs-full',
    tag: 'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
  },
];

const SBC_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'ShareBasedCompensation' },
  { taxonomy: 'us-gaap', tag: 'AllocatedShareBasedCompensationExpense' },
  { taxonomy: 'ifrs-full', tag: 'ExpenseFromSharebasedPaymentTransactionsWithEmployees' },
];

const CASH_PRIMARY_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'CashAndCashEquivalentsAtCarryingValue' },
];

const SHORT_TERM_INVESTMENTS_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'ShortTermInvestments' },
  { taxonomy: 'us-gaap', tag: 'MarketableSecuritiesCurrent' },
  { taxonomy: 'us-gaap', tag: 'AvailableForSaleSecuritiesDebtSecuritiesCurrent' },
];

const CASH_FALLBACK_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'CashCashEquivalentsAndShortTermInvestments' },
  { taxonomy: 'ifrs-full', tag: 'CashAndCashEquivalents' },
];

const NONCURRENT_DEBT_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'LongTermDebtNoncurrent' },
  { taxonomy: 'ifrs-full', tag: 'NoncurrentPortionOfNoncurrentBorrowings' },
  { taxonomy: 'ifrs-full', tag: 'LongtermBorrowings' },
];

const CURRENT_LT_DEBT_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'LongTermDebtCurrent' },
  { taxonomy: 'ifrs-full', tag: 'CurrentPortionOfLongtermBorrowings' },
];

const SHORT_TERM_BORROWINGS_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'ShortTermBorrowings' },
  { taxonomy: 'ifrs-full', tag: 'ShorttermBorrowings' },
];

const DEBT_CURRENT_TAGS: TagSpec[] = [{ taxonomy: 'us-gaap', tag: 'DebtCurrent' }];

const COMBINED_DEBT_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'LongTermDebt' },
  { taxonomy: 'us-gaap', tag: 'DebtAndCapitalLeaseObligations' },
  { taxonomy: 'ifrs-full', tag: 'Borrowings' },
];

const ASSETS_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'Assets' },
  { taxonomy: 'ifrs-full', tag: 'Assets' },
];

const LIABILITIES_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'Liabilities' },
  { taxonomy: 'ifrs-full', tag: 'Liabilities' },
];

const DILUTED_SHARES_DURATION_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'WeightedAverageNumberOfDilutedSharesOutstanding' },
  { taxonomy: 'us-gaap', tag: 'WeightedAverageNumberOfSharesOutstandingBasic' },
  { taxonomy: 'ifrs-full', tag: 'WeightedAverageShares' },
  { taxonomy: 'ifrs-full', tag: 'AdjustedWeightedAverageShares' },
];

const SHARES_INSTANT_BALANCE_TAGS: TagSpec[] = [
  { taxonomy: 'us-gaap', tag: 'CommonStockSharesOutstanding' },
];

const SHARES_INSTANT_DEI_TAGS: TagSpec[] = [
  { taxonomy: 'dei', tag: 'EntityCommonStockSharesOutstanding' },
];

function getTagUnits(
  factsRoot: Record<string, unknown>,
  spec: TagSpec,
): Record<string, RawFactEntry[]> | null {
  const taxonomyObj = factsRoot[spec.taxonomy];
  if (!isRecord(taxonomyObj)) return null;
  const conceptObj = taxonomyObj[spec.tag];
  if (!isRecord(conceptObj)) return null;
  const unitsObj = conceptObj.units;
  if (!isRecord(unitsObj)) return null;

  const result: Record<string, RawFactEntry[]> = {};
  for (const [unitKey, entries] of Object.entries(unitsObj)) {
    if (Array.isArray(entries)) {
      result[unitKey] = entries as RawFactEntry[];
    }
  }
  return result;
}

function detectReportedCurrency(factsRoot: Record<string, unknown>): string {
  const counts = new Map<string, number>();

  const scanTags = (specs: TagSpec[], weight: number) => {
    for (const spec of specs) {
      const units = getTagUnits(factsRoot, spec);
      if (!units) continue;
      for (const [unitKey, entries] of Object.entries(units)) {
        const upper = unitKey.trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(upper)) continue;
        let validCount = 0;
        for (const entry of entries) {
          const form = normalizeForm(entry.form);
          if (!ANNUAL_FORMS.has(form) && !QUARTERLY_FORMS.has(form)) continue;
          if (typeof entry.val !== 'number' || !Number.isFinite(entry.val)) continue;
          validCount += 1;
        }
        if (validCount > 0) {
          counts.set(upper, (counts.get(upper) ?? 0) + validCount * weight);
        }
      }
    }
  };

  scanTags(REVENUE_TAGS, 3);
  scanTags(NET_INCOME_TAGS, 1);
  scanTags(OPERATING_CF_TAGS, 1);
  scanTags(ASSETS_TAGS, 1);

  let bestCurrency = 'USD';
  let bestScore = -1;
  for (const [currency, score] of counts.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestCurrency = currency;
    }
  }

  return bestCurrency;
}

function extractDurationMap<K extends string | number>(
  factsRoot: Record<string, unknown>,
  specs: TagSpec[],
  allowedForms: Set<string>,
  minDays: number,
  maxDays: number,
  unitMatcher: (unitKey: string) => boolean,
  bucketFn: (endDate: string) => K,
  recordFiled: (filed: string) => void,
): Map<K, DurationFact> {
  const merged = new Map<K, DurationFact>();

  for (const spec of specs) {
    const units = getTagUnits(factsRoot, spec);
    if (!units) continue;

    const tagMap = new Map<K, DurationFact>();

    for (const [unitKey, entries] of Object.entries(units)) {
      if (!unitMatcher(unitKey)) continue;

      for (const entry of entries) {
        const form = normalizeForm(entry.form);
        if (!allowedForms.has(form)) continue;
        if (!isIsoDate(entry.start) || !isIsoDate(entry.end)) continue;
        if (typeof entry.val !== 'number' || !Number.isFinite(entry.val)) continue;

        const days = daysBetween(entry.start, entry.end);
        if (days == null || days < minDays || days > maxDays) continue;

        const filed = isIsoDate(entry.filed) ? entry.filed : '';
        if (filed) recordFiled(filed);

        const bucket = bucketFn(entry.end);
        const candidate: DurationFact = {
          start: entry.start,
          end: entry.end,
          val: entry.val,
          filed,
          isAmended: form.endsWith('/A'),
        };

        const existing = tagMap.get(bucket);
        if (!existing || isNewerFiling(candidate, existing)) {
          tagMap.set(bucket, candidate);
        }
      }
    }

    for (const [bucket, fact] of tagMap.entries()) {
      if (!merged.has(bucket)) {
        merged.set(bucket, fact);
      }
    }
  }

  return merged;
}

function findMatchingPriorYtdFact(
  candidates: Iterable<DurationFact>,
  target: DurationFact,
): DurationFact | null {
  let best: DurationFact | null = null;
  for (const candidate of candidates) {
    if (candidate.start !== target.start) continue;
    const diffDays = daysBetween(candidate.end, target.end);
    if (diffDays == null || diffDays < QUARTER_MIN_DAYS || diffDays > QUARTER_MAX_DAYS) {
      continue;
    }
    if (!best || isNewerFiling(candidate, best)) {
      best = candidate;
    }
  }
  return best;
}

function deriveDifferencedQuarterFact(
  cumulative: DurationFact,
  prior: DurationFact,
): DurationFact {
  return {
    start: prior.end,
    end: cumulative.end,
    val: cumulative.val - prior.val,
    filed: cumulative.filed >= prior.filed ? cumulative.filed : prior.filed,
    isAmended: cumulative.isAmended || prior.isAmended,
  };
}

function extractQuarterlyCashFlowMap(
  factsRoot: Record<string, unknown>,
  specs: TagSpec[],
  unitMatcher: (unitKey: string) => boolean,
  annualMap: Map<number, DurationFact>,
  recordFiled: (filed: string) => void,
): Map<string, DurationFact> {
  const quarterKeyFn = (endDate: string) => endDate;
  const q3m = extractDurationMap(
    factsRoot,
    specs,
    QUARTERLY_FORMS,
    QUARTER_MIN_DAYS,
    QUARTER_MAX_DAYS,
    unitMatcher,
    quarterKeyFn,
    recordFiled,
  );
  const q6m = extractDurationMap(
    factsRoot,
    specs,
    QUARTERLY_FORMS,
    YTD_6M_MIN_DAYS,
    YTD_6M_MAX_DAYS,
    unitMatcher,
    quarterKeyFn,
    recordFiled,
  );
  const q9m = extractDurationMap(
    factsRoot,
    specs,
    QUARTERLY_FORMS,
    YTD_9M_MIN_DAYS,
    YTD_9M_MAX_DAYS,
    unitMatcher,
    quarterKeyFn,
    recordFiled,
  );

  const result = new Map<string, DurationFact>(q3m);

  // Derive standalone Q2 from 6M YTD - matching Q1 (same fiscal-year start)
  for (const fact6m of q6m.values()) {
    if (result.has(fact6m.end)) continue;
    const fact3m = findMatchingPriorYtdFact(q3m.values(), fact6m);
    if (fact3m) {
      result.set(fact6m.end, deriveDifferencedQuarterFact(fact6m, fact3m));
    }
  }

  // Derive standalone Q3 from 9M YTD - matching 6M YTD (same fiscal-year start)
  for (const fact9m of q9m.values()) {
    if (result.has(fact9m.end)) continue;
    const fact6m = findMatchingPriorYtdFact(q6m.values(), fact9m);
    if (fact6m) {
      result.set(fact9m.end, deriveDifferencedQuarterFact(fact9m, fact6m));
    }
  }

  // Derive standalone Q4 from Annual (10-K) - matching 9M YTD (same fiscal-year start)
  for (const factAnnual of annualMap.values()) {
    if (result.has(factAnnual.end)) continue;
    const fact9m = findMatchingPriorYtdFact(q9m.values(), factAnnual);
    if (fact9m) {
      result.set(factAnnual.end, deriveDifferencedQuarterFact(factAnnual, fact9m));
    }
  }

  return result;
}

function extractQuarterlyIncomeMap(
  factsRoot: Record<string, unknown>,
  specs: TagSpec[],
  unitMatcher: (unitKey: string) => boolean,
  annualMap: Map<number, DurationFact>,
  recordFiled: (filed: string) => void,
): Map<string, DurationFact> {
  const quarterKeyFn = (endDate: string) => endDate;
  const q3m = extractDurationMap(
    factsRoot,
    specs,
    QUARTERLY_FORMS,
    QUARTER_MIN_DAYS,
    QUARTER_MAX_DAYS,
    unitMatcher,
    quarterKeyFn,
    recordFiled,
  );
  const q9m = extractDurationMap(
    factsRoot,
    specs,
    QUARTERLY_FORMS,
    YTD_9M_MIN_DAYS,
    YTD_9M_MAX_DAYS,
    unitMatcher,
    quarterKeyFn,
    recordFiled,
  );

  const result = new Map<string, DurationFact>(q3m);
  const q3mList = Array.from(q3m.values());

  // Derive standalone Q4 from Annual (10-K) - 9M YTD (or Annual - (Q1 + Q2 + Q3) if 9M YTD is absent)
  for (const factAnnual of annualMap.values()) {
    if (result.has(factAnnual.end)) continue;

    const fact9m = findMatchingPriorYtdFact(q9m.values(), factAnnual);
    if (fact9m) {
      result.set(factAnnual.end, deriveDifferencedQuarterFact(factAnnual, fact9m));
      continue;
    }

    const q1 = q3mList.find((q) => q.start === factAnnual.start);
    if (!q1) continue;
    const q2 = q3mList.find((q) => {
      const gap = daysBetween(q1.end, q.start);
      return gap != null && gap >= 0 && gap <= 3;
    });
    if (!q2) continue;
    const q3 = q3mList.find((q) => {
      const gap = daysBetween(q2.end, q.start);
      const rem = daysBetween(q.end, factAnnual.end);
      return (
        gap != null &&
        gap >= 0 &&
        gap <= 3 &&
        rem != null &&
        rem >= QUARTER_MIN_DAYS &&
        rem <= QUARTER_MAX_DAYS
      );
    });
    if (!q3) continue;

    result.set(factAnnual.end, {
      start: q3.end,
      end: factAnnual.end,
      val: factAnnual.val - (q1.val + q2.val + q3.val),
      filed: factAnnual.filed,
      isAmended: factAnnual.isAmended || q1.isAmended || q2.isAmended || q3.isAmended,
    });
  }

  return result;
}

function extractInstantTagLists(
  factsRoot: Record<string, unknown>,
  specs: TagSpec[],
  allowedForms: Set<string>,
  unitMatcher: (unitKey: string) => boolean,
  recordFiled: (filed: string) => void,
): InstantFact[][] {
  const lists: InstantFact[][] = [];

  for (const spec of specs) {
    const units = getTagUnits(factsRoot, spec);
    if (!units) continue;

    const list: InstantFact[] = [];
    for (const [unitKey, entries] of Object.entries(units)) {
      if (!unitMatcher(unitKey)) continue;

      for (const entry of entries) {
        const form = normalizeForm(entry.form);
        if (!allowedForms.has(form)) continue;
        // Balance sheet instant metrics do not carry a duration start date
        if (entry.start != null && entry.start !== '') continue;
        if (!isIsoDate(entry.end)) continue;
        if (typeof entry.val !== 'number' || !Number.isFinite(entry.val)) continue;

        const endMs = parseIsoDateMs(entry.end);
        if (endMs == null) continue;

        const filed = isIsoDate(entry.filed) ? entry.filed : '';
        if (filed) recordFiled(filed);

        list.push({
          end: entry.end,
          endMs,
          val: entry.val,
          filed,
          isAmended: form.endsWith('/A'),
        });
      }
    }

    if (list.length > 0) {
      lists.push(list);
    }
  }

  return lists;
}

function matchInstantValue(
  tagLists: InstantFact[][],
  targetEndMs: number,
  minOffsetDays = -10,
  maxOffsetDays = 10,
): number | null {
  for (const list of tagLists) {
    let best: { fact: InstantFact; absOffset: number } | null = null;
    for (const fact of list) {
      const offsetDays = Math.round((fact.endMs - targetEndMs) / MS_PER_DAY);
      if (offsetDays < minOffsetDays || offsetDays > maxOffsetDays) continue;

      const absOffset = Math.abs(offsetDays);
      if (!best) {
        best = { fact, absOffset };
        continue;
      }
      if (fact.filed !== best.fact.filed) {
        if (fact.filed > best.fact.filed) {
          best = { fact, absOffset };
        }
        continue;
      }
      if (absOffset !== best.absOffset) {
        if (absOffset < best.absOffset) {
          best = { fact, absOffset };
        }
        continue;
      }
      if (fact.isAmended && !best.fact.isAmended) {
        best = { fact, absOffset };
      }
    }

    if (best) return best.fact.val;
  }

  return null;
}

function resolveCashAtDate(
  targetEndMs: number,
  cashPrimary: InstantFact[][],
  shortTermInv: InstantFact[][],
  cashFallback: InstantFact[][],
): number | null {
  const primary = matchInstantValue(cashPrimary, targetEndMs);
  if (primary != null) {
    const stInv = matchInstantValue(shortTermInv, targetEndMs);
    return primary + (stInv ?? 0);
  }
  return matchInstantValue(cashFallback, targetEndMs);
}

function resolveDebtAtDate(
  targetEndMs: number,
  noncurrentDebt: InstantFact[][],
  currentLtDebt: InstantFact[][],
  shortTermBorrowings: InstantFact[][],
  debtCurrent: InstantFact[][],
  combinedDebt: InstantFact[][],
): number | null {
  const nc = matchInstantValue(noncurrentDebt, targetEndMs);
  const curLt = matchInstantValue(currentLtDebt, targetEndMs);
  const stBorrow = matchInstantValue(shortTermBorrowings, targetEndMs);
  const curDebt = matchInstantValue(debtCurrent, targetEndMs);
  const combined = matchInstantValue(combinedDebt, targetEndMs);

  if (nc != null) {
    if (curLt != null || stBorrow != null) {
      return nc + (curLt ?? 0) + (stBorrow ?? 0);
    }
    return nc + (curDebt ?? 0);
  }
  if (combined != null) {
    return combined;
  }
  if (curLt != null || stBorrow != null) {
    return (curLt ?? 0) + (stBorrow ?? 0);
  }
  return curDebt;
}

function resolveGrossProfit(
  directGrossProfit: number | null,
  revenue: number | null,
  costOfRevenue: number | null,
): number | null {
  if (directGrossProfit != null && Number.isFinite(directGrossProfit)) {
    return directGrossProfit;
  }
  if (
    revenue != null &&
    Number.isFinite(revenue) &&
    costOfRevenue != null &&
    Number.isFinite(costOfRevenue) &&
    costOfRevenue >= 0
  ) {
    return revenue - costOfRevenue;
  }
  return null;
}

export function parseEdgarCompanyFacts(
  rawFacts: unknown,
  ticker: string,
): Omit<StoredFundamentals, 'refreshedAt' | 'cik'> | null {
  if (!isRecord(rawFacts) || !isRecord(rawFacts.facts)) {
    return null;
  }

  const factsRoot = rawFacts.facts;
  const reportedCurrency = detectReportedCurrency(factsRoot);

  const monetaryUnitMatcher = (unitKey: string) =>
    unitKey.trim().toUpperCase() === reportedCurrency;
  const epsUnitMatcher = (unitKey: string) =>
    unitKey.trim().toUpperCase() === `${reportedCurrency}/SHARES`;
  const sharesUnitMatcher = (unitKey: string) =>
    unitKey.trim().toUpperCase() === 'SHARES';

  let latestFilingDate: string | null = null;
  const recordFiled = (filed: string) => {
    if (!latestFilingDate || filed > latestFilingDate) {
      latestFilingDate = filed;
    }
  };

  // --- Annual Duration Metrics ---
  const annualRevenue = extractDurationMap(
    factsRoot,
    REVENUE_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualGrossProfit = extractDurationMap(
    factsRoot,
    GROSS_PROFIT_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualCostOfRevenue = extractDurationMap(
    factsRoot,
    COST_OF_REVENUE_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualOperatingIncome = extractDurationMap(
    factsRoot,
    OPERATING_INCOME_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualNetIncome = extractDurationMap(
    factsRoot,
    NET_INCOME_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualEps = extractDurationMap(
    factsRoot,
    EPS_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    epsUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualOperatingCf = extractDurationMap(
    factsRoot,
    OPERATING_CF_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualInvestingCf = extractDurationMap(
    factsRoot,
    INVESTING_CF_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualFinancingCf = extractDurationMap(
    factsRoot,
    FINANCING_CF_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualCapex = extractDurationMap(
    factsRoot,
    CAPEX_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualSbc = extractDurationMap(
    factsRoot,
    SBC_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    monetaryUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );
  const annualDilutedShares = extractDurationMap(
    factsRoot,
    DILUTED_SHARES_DURATION_TAGS,
    ANNUAL_FORMS,
    ANNUAL_MIN_DAYS,
    ANNUAL_MAX_DAYS,
    sharesUnitMatcher,
    deriveFiscalYearFromEndDate,
    recordFiled,
  );

  // --- Annual Balance-Sheet Instant Metrics ---
  const annualCashPrimary = extractInstantTagLists(
    factsRoot,
    CASH_PRIMARY_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualShortTermInv = extractInstantTagLists(
    factsRoot,
    SHORT_TERM_INVESTMENTS_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualCashFallback = extractInstantTagLists(
    factsRoot,
    CASH_FALLBACK_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualNoncurrentDebt = extractInstantTagLists(
    factsRoot,
    NONCURRENT_DEBT_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualCurrentLtDebt = extractInstantTagLists(
    factsRoot,
    CURRENT_LT_DEBT_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualShortTermBorrowings = extractInstantTagLists(
    factsRoot,
    SHORT_TERM_BORROWINGS_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualDebtCurrent = extractInstantTagLists(
    factsRoot,
    DEBT_CURRENT_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualCombinedDebt = extractInstantTagLists(
    factsRoot,
    COMBINED_DEBT_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualAssets = extractInstantTagLists(
    factsRoot,
    ASSETS_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualLiabilities = extractInstantTagLists(
    factsRoot,
    LIABILITIES_TAGS,
    ANNUAL_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const annualSharesBalance = extractInstantTagLists(
    factsRoot,
    SHARES_INSTANT_BALANCE_TAGS,
    ANNUAL_FORMS,
    sharesUnitMatcher,
    recordFiled,
  );
  const annualSharesDei = extractInstantTagLists(
    factsRoot,
    SHARES_INSTANT_DEI_TAGS,
    ANNUAL_FORMS,
    sharesUnitMatcher,
    recordFiled,
  );

  const fiscalYears = new Set<number>();
  for (const map of [
    annualRevenue,
    annualOperatingIncome,
    annualNetIncome,
    annualOperatingCf,
  ]) {
    for (const fy of map.keys()) {
      fiscalYears.add(fy);
    }
  }

  const annuals: AnnualFinancials[] = [...fiscalYears]
    .sort((a, b) => a - b)
    .slice(-MAX_ANNUAL_YEARS)
    .map((fiscalYear) => {
      const endDate =
        annualRevenue.get(fiscalYear)?.end ??
        annualNetIncome.get(fiscalYear)?.end ??
        annualOperatingIncome.get(fiscalYear)?.end ??
        annualOperatingCf.get(fiscalYear)?.end ??
        `${fiscalYear}-12-31`;
      const endMs = parseIsoDateMs(endDate) ?? Date.UTC(fiscalYear, 11, 31);

      const ocf = annualOperatingCf.get(fiscalYear)?.val ?? null;
      const rawCapex = annualCapex.get(fiscalYear)?.val ?? null;
      const capex = rawCapex != null ? Math.abs(rawCapex) : null;
      const freeCashFlow = ocf != null && capex != null ? ocf - capex : null;

      const dilutedShares =
        annualDilutedShares.get(fiscalYear)?.val ??
        matchInstantValue(annualSharesBalance, endMs, -10, 10) ??
        matchInstantValue(annualSharesDei, endMs, -10, 75);

      const revenue = annualRevenue.get(fiscalYear)?.val ?? null;
      const grossProfit = resolveGrossProfit(
        annualGrossProfit.get(fiscalYear)?.val ?? null,
        revenue,
        annualCostOfRevenue.get(fiscalYear)?.val ?? null,
      );

      return {
        fiscalYear,
        date: endDate,
        revenue,
        grossProfit,
        operatingIncome: annualOperatingIncome.get(fiscalYear)?.val ?? null,
        netIncome: annualNetIncome.get(fiscalYear)?.val ?? null,
        eps: annualEps.get(fiscalYear)?.val ?? null,
        operatingCashFlow: ocf,
        investingCashFlow: annualInvestingCf.get(fiscalYear)?.val ?? null,
        financingCashFlow: annualFinancingCf.get(fiscalYear)?.val ?? null,
        capex,
        freeCashFlow,
        stockBasedCompensation: annualSbc.get(fiscalYear)?.val ?? null,
        cashAndEquivalents: resolveCashAtDate(
          endMs,
          annualCashPrimary,
          annualShortTermInv,
          annualCashFallback,
        ),
        totalDebt: resolveDebtAtDate(
          endMs,
          annualNoncurrentDebt,
          annualCurrentLtDebt,
          annualShortTermBorrowings,
          annualDebtCurrent,
          annualCombinedDebt,
        ),
        totalAssets: matchInstantValue(annualAssets, endMs),
        totalLiabilities: matchInstantValue(annualLiabilities, endMs),
        dilutedShares,
      };
    });

  // --- Standalone Quarterly Duration Metrics (with YTD differencing for cash flows & Q4 derivation) ---
  const qRevenue = extractQuarterlyIncomeMap(
    factsRoot,
    REVENUE_TAGS,
    monetaryUnitMatcher,
    annualRevenue,
    recordFiled,
  );
  const qGrossProfit = extractQuarterlyIncomeMap(
    factsRoot,
    GROSS_PROFIT_TAGS,
    monetaryUnitMatcher,
    annualGrossProfit,
    recordFiled,
  );
  const qCostOfRevenue = extractQuarterlyIncomeMap(
    factsRoot,
    COST_OF_REVENUE_TAGS,
    monetaryUnitMatcher,
    annualCostOfRevenue,
    recordFiled,
  );
  const qOperatingIncome = extractQuarterlyIncomeMap(
    factsRoot,
    OPERATING_INCOME_TAGS,
    monetaryUnitMatcher,
    annualOperatingIncome,
    recordFiled,
  );
  const qNetIncome = extractQuarterlyIncomeMap(
    factsRoot,
    NET_INCOME_TAGS,
    monetaryUnitMatcher,
    annualNetIncome,
    recordFiled,
  );
  const qEps = extractDurationMap(
    factsRoot,
    EPS_TAGS,
    QUARTERLY_FORMS,
    QUARTER_MIN_DAYS,
    QUARTER_MAX_DAYS,
    epsUnitMatcher,
    (endDate: string) => endDate,
    recordFiled,
  );
  const qDilutedSharesDuration = extractDurationMap(
    factsRoot,
    DILUTED_SHARES_DURATION_TAGS,
    QUARTERLY_FORMS,
    QUARTER_MIN_DAYS,
    QUARTER_MAX_DAYS,
    sharesUnitMatcher,
    (endDate: string) => endDate,
    recordFiled,
  );
  const qSbc = extractQuarterlyCashFlowMap(
    factsRoot,
    SBC_TAGS,
    monetaryUnitMatcher,
    annualSbc,
    recordFiled,
  );
  const qOperatingCf = extractQuarterlyCashFlowMap(
    factsRoot,
    OPERATING_CF_TAGS,
    monetaryUnitMatcher,
    annualOperatingCf,
    recordFiled,
  );
  const qInvestingCf = extractQuarterlyCashFlowMap(
    factsRoot,
    INVESTING_CF_TAGS,
    monetaryUnitMatcher,
    annualInvestingCf,
    recordFiled,
  );
  const qFinancingCf = extractQuarterlyCashFlowMap(
    factsRoot,
    FINANCING_CF_TAGS,
    monetaryUnitMatcher,
    annualFinancingCf,
    recordFiled,
  );
  const qCapex = extractQuarterlyCashFlowMap(
    factsRoot,
    CAPEX_TAGS,
    monetaryUnitMatcher,
    annualCapex,
    recordFiled,
  );

  // --- Quarterly Balance-Sheet Instant Metrics (include annual forms so derived Q4 gets year-end BS) ---
  const qCashPrimary = extractInstantTagLists(
    factsRoot,
    CASH_PRIMARY_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qShortTermInv = extractInstantTagLists(
    factsRoot,
    SHORT_TERM_INVESTMENTS_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qCashFallback = extractInstantTagLists(
    factsRoot,
    CASH_FALLBACK_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qNoncurrentDebt = extractInstantTagLists(
    factsRoot,
    NONCURRENT_DEBT_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qCurrentLtDebt = extractInstantTagLists(
    factsRoot,
    CURRENT_LT_DEBT_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qShortTermBorrowings = extractInstantTagLists(
    factsRoot,
    SHORT_TERM_BORROWINGS_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qDebtCurrent = extractInstantTagLists(
    factsRoot,
    DEBT_CURRENT_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qCombinedDebt = extractInstantTagLists(
    factsRoot,
    COMBINED_DEBT_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qAssets = extractInstantTagLists(
    factsRoot,
    ASSETS_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qLiabilities = extractInstantTagLists(
    factsRoot,
    LIABILITIES_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    monetaryUnitMatcher,
    recordFiled,
  );
  const qSharesBalance = extractInstantTagLists(
    factsRoot,
    SHARES_INSTANT_BALANCE_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    sharesUnitMatcher,
    recordFiled,
  );
  const qSharesDei = extractInstantTagLists(
    factsRoot,
    SHARES_INSTANT_DEI_TAGS,
    RELEVANT_SUBMISSION_FORMS,
    sharesUnitMatcher,
    recordFiled,
  );

  const quarterKeys = new Set<string>();
  for (const map of [qRevenue, qGrossProfit, qOperatingIncome, qNetIncome, qOperatingCf]) {
    for (const key of map.keys()) {
      quarterKeys.add(key);
    }
  }

  const quarterlies: QuarterlyFinancials[] = [...quarterKeys]
    .map((key) => {
      const endDate =
        qRevenue.get(key)?.end ??
        qNetIncome.get(key)?.end ??
        qOperatingIncome.get(key)?.end ??
        qGrossProfit.get(key)?.end ??
        qOperatingCf.get(key)?.end ??
        '';
      const endMs = parseIsoDateMs(endDate) ?? 0;
      const { label } = deriveQuarterBucket(endDate);

      const revenue = qRevenue.get(key)?.val ?? null;
      const grossProfit = resolveGrossProfit(
        qGrossProfit.get(key)?.val ?? null,
        revenue,
        qCostOfRevenue.get(key)?.val ?? null,
      );
      const ocf = qOperatingCf.get(key)?.val ?? null;
      const rawCapex = qCapex.get(key)?.val ?? null;
      const capex = rawCapex != null ? Math.abs(rawCapex) : null;
      const freeCashFlow = ocf != null && capex != null ? ocf - capex : null;
      const dilutedShares =
        qDilutedSharesDuration.get(key)?.val ??
        matchInstantValue(qSharesBalance, endMs, -10, 10) ??
        matchInstantValue(qSharesDei, endMs, -10, 75);

      return {
        label,
        date: endDate,
        revenue,
        grossProfit,
        operatingIncome: qOperatingIncome.get(key)?.val ?? null,
        netIncome: qNetIncome.get(key)?.val ?? null,
        eps: qEps.get(key)?.val ?? null,
        dilutedShares,
        stockBasedCompensation: qSbc.get(key)?.val ?? null,
        totalAssets: matchInstantValue(qAssets, endMs),
        totalLiabilities: matchInstantValue(qLiabilities, endMs),
        cashAndEquivalents: resolveCashAtDate(
          endMs,
          qCashPrimary,
          qShortTermInv,
          qCashFallback,
        ),
        totalDebt: resolveDebtAtDate(
          endMs,
          qNoncurrentDebt,
          qCurrentLtDebt,
          qShortTermBorrowings,
          qDebtCurrent,
          qCombinedDebt,
        ),
        operatingCashFlow: ocf,
        investingCashFlow: qInvestingCf.get(key)?.val ?? null,
        financingCashFlow: qFinancingCf.get(key)?.val ?? null,
        freeCashFlow,
      };
    })
    .filter((q) => Boolean(q.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_QUARTERS);

  if (annuals.length === 0 && quarterlies.length === 0) {
    return null;
  }

  return {
    ticker: ticker.trim().toUpperCase(),
    source: 'edgar',
    parserVersion: 2,
    reportedCurrency,
    latestFilingDate,
    annuals,
    quarterlies,
  };
}

export function extractLatestFilingDateFromSubmissions(rawSubmissions: unknown): string | null {
  if (!isRecord(rawSubmissions)) return null;
  const filings = rawSubmissions.filings;
  if (!isRecord(filings)) return null;
  const recent = filings.recent;
  if (!isRecord(recent)) return null;

  const forms = recent.form;
  const filingDates = recent.filingDate;
  if (!Array.isArray(forms) || !Array.isArray(filingDates)) return null;

  const len = Math.min(forms.length, filingDates.length);
  let newest: string | null = null;

  for (let i = 0; i < len; i += 1) {
    const form = normalizeForm(forms[i]);
    if (!RELEVANT_SUBMISSION_FORMS.has(form)) continue;
    const date = filingDates[i];
    if (!isIsoDate(date)) continue;
    if (!newest || date > newest) {
      newest = date;
    }
  }

  return newest;
}

async function loadTickerCikMap(fetchImpl: typeof fetch): Promise<Map<string, string> | null> {
  const state = getFetchState(fetchImpl);
  const now = Date.now();
  if (state.cikMap && now < state.cikMapExpiresAt) {
    return state.cikMap;
  }
  if (state.cikMapInFlight) {
    return state.cikMapInFlight;
  }

  const request = (async (): Promise<Map<string, string> | null> => {
    try {
      const response = await fetchImpl(CIK_MAP_URL, { headers: getSecHeaders() });
      if (!response.ok) return null;
      const json = await response.json();
      if (!isRecord(json)) return null;

      const map = new Map<string, string>();
      for (const entry of Object.values(json)) {
        if (!isRecord(entry)) continue;
        const rawTicker = typeof entry.ticker === 'string' ? entry.ticker.trim().toUpperCase() : '';
        const cik10 =
          typeof entry.cik_str === 'number' || typeof entry.cik_str === 'string'
            ? padCik(entry.cik_str)
            : null;
        if (!rawTicker || !cik10) continue;

        map.set(rawTicker, cik10);
        const dashVariant = rawTicker.replace(/[./]/g, '-');
        const dotVariant = dashVariant.replace(/-/g, '.');
        if (!map.has(dashVariant)) map.set(dashVariant, cik10);
        if (!map.has(dotVariant)) map.set(dotVariant, cik10);
      }

      state.cikMap = map;
      state.cikMapExpiresAt = Date.now() + CIK_CACHE_TTL_MS;
      return map;
    } catch {
      return null;
    } finally {
      state.cikMapInFlight = null;
    }
  })();

  state.cikMapInFlight = request;
  return request;
}

export async function fetchTickerCik(
  ticker: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string | null> {
  const normalized = ticker.trim().toUpperCase();
  if (!normalized) return null;

  const map = await loadTickerCikMap(fetchImpl);
  if (!map) return null;

  const dashVariant = normalized.replace(/[./]/g, '-');
  const dotVariant = dashVariant.replace(/-/g, '.');

  return (
    map.get(normalized) ??
    map.get(dashVariant) ??
    map.get(dotVariant) ??
    null
  );
}

export async function fetchLatestFilingDate(
  cik: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string | null> {
  const cik10 = padCik(cik);
  if (!cik10) return null;

  try {
    const url = `https://data.sec.gov/submissions/CIK${cik10}.json`;
    const response = await fetchImpl(url, { headers: getSecHeaders() });
    if (!response.ok) return null;
    const json = await response.json();
    return extractLatestFilingDateFromSubmissions(json);
  } catch {
    return null;
  }
}

export async function fetchEdgarFundamentals(
  ticker: string,
  opts?: { cik?: string | null; fetchImpl?: typeof fetch },
): Promise<StoredFundamentals | null> {
  const normalizedTicker = ticker.trim().toUpperCase().replace(/\//g, '-');
  if (!normalizedTicker) return null;

  const fetchImpl = opts?.fetchImpl ?? globalThis.fetch;
  const cik10 = opts?.cik
    ? padCik(opts.cik)
    : await fetchTickerCik(normalizedTicker, fetchImpl);
  if (!cik10) return null;

  const state = getFetchState(fetchImpl);
  const inFlightKey = `${normalizedTicker}:${cik10}`;
  const existing = state.companyFactsInFlight.get(inFlightKey);
  if (existing) return existing;

  const request = (async (): Promise<StoredFundamentals | null> => {
    try {
      const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`;
      const response = await fetchImpl(url, { headers: getSecHeaders() });
      if (!response.ok) return null;
      const json = await response.json();
      const parsed = parseEdgarCompanyFacts(json, normalizedTicker);
      if (!parsed) return null;

      return {
        ...parsed,
        cik: cik10,
        refreshedAt: new Date().toISOString(),
      };
    } catch {
      return null;
    } finally {
      state.companyFactsInFlight.delete(inFlightKey);
    }
  })();

  state.companyFactsInFlight.set(inFlightKey, request);
  return request;
}
