import type { FinancialPeriod, StockDetail } from '../types';

export type FinancialsTab =
  | 'income'
  | 'margins'
  | 'balanceSheet'
  | 'cashFlow'
  | 'perShare';

export type FinancialsPeriod = 'annual' | 'quarterly';

export type MetricUnit = 'currency' | 'percent' | 'eps' | 'shares';

export interface ChartMetricDef {
  key: string;
  label: string;
  color: string;
  unit: MetricUnit;
  negate?: boolean;
  annualField?: keyof StockDetail;
  quarterlyField?: keyof StockDetail;
}

export interface FinancialsChartRow {
  label: string;
  /** Raw signed metric values (e.g. totalLiabilities stays positive; negative cash flows/net cash keep their sign). */
  values: Record<string, number | null>;
  /** Values plotted on the chart (identical to `values`, except `negate: true` metrics are negated for diverging bars). */
  plotValues: Record<string, number | null>;
  /** YoY change computed on the full un-sliced history: YoY % for non-percent metrics, percentage-point (pp) delta for percent metrics. */
  yoy: Record<string, number | null>;
}

export interface CountOption {
  label: string;
  value: number;
}

export const TAB_METRICS: Record<FinancialsTab, ChartMetricDef[]> = {
  income: [
    {
      key: 'revenue',
      label: 'Revenue',
      color: '#7c3aed',
      unit: 'currency',
      annualField: 'annualRevenue',
      quarterlyField: 'quarterlyRevenue',
    },
    {
      key: 'grossProfit',
      label: 'Gross Profit',
      color: '#0ea5e9',
      unit: 'currency',
      annualField: 'annualGrossProfit',
      quarterlyField: 'quarterlyGrossProfit',
    },
    {
      key: 'operatingIncome',
      label: 'Operating Income',
      color: '#f59e0b',
      unit: 'currency',
      annualField: 'annualOperatingIncome',
      quarterlyField: 'quarterlyOperatingIncome',
    },
    {
      key: 'netIncome',
      label: 'Net Income',
      color: '#10b981',
      unit: 'currency',
      annualField: 'annualNetIncome',
      quarterlyField: 'quarterlyNetIncome',
    },
  ],
  margins: [
    {
      key: 'grossMargin',
      label: 'Gross Margin',
      color: '#0ea5e9',
      unit: 'percent',
    },
    {
      key: 'operatingMargin',
      label: 'Operating Margin',
      color: '#f59e0b',
      unit: 'percent',
    },
    {
      key: 'netMargin',
      label: 'Net Margin',
      color: '#10b981',
      unit: 'percent',
    },
    {
      key: 'fcfMargin',
      label: 'FCF Margin',
      color: '#7c3aed',
      unit: 'percent',
    },
  ],
  balanceSheet: [
    {
      key: 'totalAssets',
      label: 'Total Assets',
      color: '#10b981',
      unit: 'currency',
      annualField: 'annualTotalAssets',
      quarterlyField: 'quarterlyTotalAssets',
    },
    {
      key: 'totalLiabilities',
      label: 'Total Liabilities',
      color: '#f87171',
      unit: 'currency',
      negate: true,
      annualField: 'annualTotalLiabilities',
      quarterlyField: 'quarterlyTotalLiabilities',
    },
    {
      key: 'netCash',
      label: 'Net Cash',
      color: '#0ea5e9',
      unit: 'currency',
      annualField: 'annualNetCash',
      quarterlyField: 'quarterlyNetCash',
    },
  ],
  cashFlow: [
    {
      key: 'freeCashFlow',
      label: 'Free Cash Flow',
      color: '#7c3aed',
      unit: 'currency',
      annualField: 'annualFreeCashFlow',
      quarterlyField: 'quarterlyFreeCashFlow',
    },
    {
      key: 'operatingCashFlow',
      label: 'Operating CF',
      color: '#10b981',
      unit: 'currency',
      annualField: 'annualOperatingCashFlow',
      quarterlyField: 'quarterlyOperatingCashFlow',
    },
    {
      key: 'investingCashFlow',
      label: 'Investing CF',
      color: '#f59e0b',
      unit: 'currency',
      annualField: 'annualInvestingCashFlow',
      quarterlyField: 'quarterlyInvestingCashFlow',
    },
    {
      key: 'financingCashFlow',
      label: 'Financing CF',
      color: '#0ea5e9',
      unit: 'currency',
      annualField: 'annualFinancingCashFlow',
      quarterlyField: 'quarterlyFinancingCashFlow',
    },
  ],
  perShare: [
    {
      key: 'dilutedEps',
      label: 'Diluted EPS',
      color: '#10b981',
      unit: 'eps',
      annualField: 'annualEps',
      quarterlyField: 'quarterlyEps',
    },
    {
      key: 'dilutedShares',
      label: 'Diluted Shares',
      color: '#0ea5e9',
      unit: 'shares',
      annualField: 'annualDilutedShares',
      quarterlyField: 'quarterlyDilutedShares',
    },
    {
      key: 'sbcPctRevenue',
      label: 'SBC % of Rev',
      color: '#f59e0b',
      unit: 'percent',
    },
  ],
};

const ANNUAL_PRESETS = [3, 5, 10];
const QUARTERLY_PRESETS = [4, 8, 12];

const CURRENCY_PREFIXES: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CNY: '¥',
  INR: '₹',
  AUD: 'A$',
  CAD: 'C$',
};

export function buildCountOptions(
  maxCount: number,
  period: FinancialsPeriod,
): CountOption[] {
  if (!Number.isFinite(maxCount) || maxCount <= 0) {
    return [];
  }
  const safeMax = Math.floor(maxCount);
  const presets = period === 'annual' ? ANNUAL_PRESETS : QUARTERLY_PRESETS;
  const suffix = period === 'annual' ? 'Y' : 'Q';

  const options: CountOption[] = presets
    .filter((value) => value < safeMax)
    .map((value) => ({ label: `${value}${suffix}`, value }));

  if (presets.includes(safeMax)) {
    options.push({ label: `${safeMax}${suffix}`, value: safeMax });
  } else {
    options.push({ label: `Max (${safeMax}${suffix})`, value: safeMax });
  }

  return options;
}

export function computeYoYDeltaPct(
  values: Array<number | null | undefined>,
  index: number,
  period: FinancialsPeriod,
): number | null {
  const offset = period === 'annual' ? 1 : 4;
  if (index < offset || index >= values.length) {
    return null;
  }
  const curr = values[index];
  const prev = values[index - offset];
  if (
    curr == null ||
    !Number.isFinite(curr) ||
    prev == null ||
    !Number.isFinite(prev) ||
    prev === 0
  ) {
    return null;
  }
  const delta = ((curr - prev) / Math.abs(prev)) * 100;
  return Number.isFinite(delta) ? delta : null;
}

interface ParsedPeriodLabel {
  key: string;
  year: number;
  quarter: number; // 0 for annual, 1..4 for quarterly
  sortValue: number;
}

function expandTwoDigitYear(yy: number): number {
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function parsePeriodLabel(rawLabel: string): ParsedPeriodLabel | null {
  const trimmed = rawLabel.trim();

  // Quarter formats: "Q3 2024", "Q3 24", "Q3 '24", "Q3-2024", "Q3/24"
  const qFirst = /^Q([1-4])[\s\-/'’]*(\d{2}|\d{4})$/i.exec(trimmed);
  if (qFirst) {
    const quarter = Number(qFirst[1]);
    const rawYear = Number(qFirst[2]);
    const year = qFirst[2].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
    return {
      key: `Q${quarter}-${year}`,
      year,
      quarter,
      sortValue: year * 10 + quarter,
    };
  }

  // Year-first quarter format: "2024 Q3"
  const yFirst = /^(\d{4})[\s\-/]+Q([1-4])$/i.exec(trimmed);
  if (yFirst) {
    const year = Number(yFirst[1]);
    const quarter = Number(yFirst[2]);
    return {
      key: `Q${quarter}-${year}`,
      year,
      quarter,
      sortValue: year * 10 + quarter,
    };
  }

  // Annual formats: "FY2024", "FY 2024", "FY24", "2024"
  const fyMatch = /^(?:FY[\s\-/'’]*)?(\d{2}|\d{4})$/i.exec(trimmed);
  if (fyMatch) {
    const rawYear = Number(fyMatch[1]);
    const year = fyMatch[1].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
    return {
      key: `FY-${year}`,
      year,
      quarter: 0,
      sortValue: year * 10,
    };
  }

  return null;
}

function getSeries(
  detail: StockDetail,
  field: keyof StockDetail | undefined,
): FinancialPeriod[] {
  if (!field) return [];
  const candidate = detail[field];
  return Array.isArray(candidate) ? (candidate as FinancialPeriod[]) : [];
}

function indexSeriesByPeriod(
  series: FinancialPeriod[],
): Map<string, { label: string; value: number }> {
  const map = new Map<string, { label: string; value: number }>();
  for (const point of series) {
    if (!point || typeof point.label !== 'string' || !Number.isFinite(point.value)) {
      continue;
    }
    const parsed = parsePeriodLabel(point.label);
    const key = parsed ? parsed.key : point.label.trim();
    map.set(key, { label: point.label, value: point.value });
  }
  return map;
}

interface OrderedPeriodSlot {
  key: string;
  label: string;
  parsed: ParsedPeriodLabel | null;
  order: number;
}

function collectChronologicalPeriods(
  seriesList: FinancialPeriod[][],
): OrderedPeriodSlot[] {
  const byKey = new Map<string, OrderedPeriodSlot>();
  let order = 0;

  for (const series of seriesList) {
    for (const point of series) {
      if (!point || typeof point.label !== 'string' || !Number.isFinite(point.value)) {
        continue;
      }
      const parsed = parsePeriodLabel(point.label);
      const key = parsed ? parsed.key : point.label.trim();
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          label: point.label,
          parsed,
          order: order++,
        });
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.parsed && b.parsed) {
      if (a.parsed.sortValue !== b.parsed.sortValue) {
        return a.parsed.sortValue - b.parsed.sortValue;
      }
    }
    return a.order - b.order;
  });
}

function computePctOfRevenue(
  numerator: number | null | undefined,
  revenue: number | null | undefined,
): number | null {
  if (
    numerator == null ||
    !Number.isFinite(numerator) ||
    revenue == null ||
    !Number.isFinite(revenue) ||
    revenue <= 0
  ) {
    return null;
  }
  const pct = (numerator / revenue) * 100;
  return Number.isFinite(pct) ? pct : null;
}

function computeRowYoYValue(
  slots: OrderedPeriodSlot[],
  seriesValues: Array<number | null>,
  index: number,
  period: FinancialsPeriod,
  unit: MetricUnit,
  slotIndexByKey: Map<string, number>,
): number | null {
  const slot = slots[index];
  const curr = seriesValues[index];
  if (curr == null || !Number.isFinite(curr)) {
    return null;
  }

  let prev: number | null | undefined;
  if (slot.parsed) {
    const prevKey =
      period === 'annual'
        ? `FY-${slot.parsed.year - 1}`
        : `Q${slot.parsed.quarter}-${slot.parsed.year - 1}`;
    const prevIndex = slotIndexByKey.get(prevKey);
    if (prevIndex === undefined) {
      return null;
    }
    prev = seriesValues[prevIndex];
  } else {
    const offset = period === 'annual' ? 1 : 4;
    if (index < offset) return null;
    prev = seriesValues[index - offset];
  }

  if (prev == null || !Number.isFinite(prev)) {
    return null;
  }

  if (unit === 'percent') {
    const pp = curr - prev;
    return Number.isFinite(pp) ? pp : null;
  }

  if (prev === 0) {
    return null;
  }
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  return Number.isFinite(pct) ? pct : null;
}

function buildFullFinancialsChartRows(
  detail: StockDetail,
  tab: FinancialsTab,
  period: FinancialsPeriod,
): FinancialsChartRow[] {
  const isAnnual = period === 'annual';
  const metrics = TAB_METRICS[tab];

  let slots: OrderedPeriodSlot[] = [];
  const rawValuesPerMetric: Record<string, Array<number | null>> = {};

  if (tab === 'margins') {
    const revenue = getSeries(detail, isAnnual ? 'annualRevenue' : 'quarterlyRevenue');
    const grossProfit = getSeries(detail, isAnnual ? 'annualGrossProfit' : 'quarterlyGrossProfit');
    const operatingIncome = getSeries(
      detail,
      isAnnual ? 'annualOperatingIncome' : 'quarterlyOperatingIncome',
    );
    const netIncome = getSeries(detail, isAnnual ? 'annualNetIncome' : 'quarterlyNetIncome');
    const freeCashFlow = getSeries(
      detail,
      isAnnual ? 'annualFreeCashFlow' : 'quarterlyFreeCashFlow',
    );

    slots = collectChronologicalPeriods([
      revenue,
      grossProfit,
      operatingIncome,
      netIncome,
      freeCashFlow,
    ]);

    const revMap = indexSeriesByPeriod(revenue);
    const gpMap = indexSeriesByPeriod(grossProfit);
    const opMap = indexSeriesByPeriod(operatingIncome);
    const niMap = indexSeriesByPeriod(netIncome);
    const fcfMap = indexSeriesByPeriod(freeCashFlow);

    rawValuesPerMetric.grossMargin = slots.map((s) =>
      computePctOfRevenue(gpMap.get(s.key)?.value, revMap.get(s.key)?.value),
    );
    rawValuesPerMetric.operatingMargin = slots.map((s) =>
      computePctOfRevenue(opMap.get(s.key)?.value, revMap.get(s.key)?.value),
    );
    rawValuesPerMetric.netMargin = slots.map((s) =>
      computePctOfRevenue(niMap.get(s.key)?.value, revMap.get(s.key)?.value),
    );
    rawValuesPerMetric.fcfMargin = slots.map((s) =>
      computePctOfRevenue(fcfMap.get(s.key)?.value, revMap.get(s.key)?.value),
    );
  } else if (tab === 'perShare') {
    const eps = getSeries(detail, isAnnual ? 'annualEps' : 'quarterlyEps');
    const shares = getSeries(
      detail,
      isAnnual ? 'annualDilutedShares' : 'quarterlyDilutedShares',
    );
    const sbc = getSeries(
      detail,
      isAnnual ? 'annualStockBasedCompensation' : 'quarterlyStockBasedCompensation',
    );
    const revenue = getSeries(detail, isAnnual ? 'annualRevenue' : 'quarterlyRevenue');

    slots = collectChronologicalPeriods([eps, shares, sbc]);

    const epsMap = indexSeriesByPeriod(eps);
    const sharesMap = indexSeriesByPeriod(shares);
    const sbcMap = indexSeriesByPeriod(sbc);
    const revMap = indexSeriesByPeriod(revenue);

    rawValuesPerMetric.dilutedEps = slots.map((s) => epsMap.get(s.key)?.value ?? null);
    rawValuesPerMetric.dilutedShares = slots.map((s) => sharesMap.get(s.key)?.value ?? null);
    rawValuesPerMetric.sbcPctRevenue = slots.map((s) =>
      computePctOfRevenue(sbcMap.get(s.key)?.value, revMap.get(s.key)?.value),
    );
  } else {
    const seriesByKey = new Map<string, FinancialPeriod[]>();
    const allSeries: FinancialPeriod[][] = [];
    for (const m of metrics) {
      const s = getSeries(detail, isAnnual ? m.annualField : m.quarterlyField);
      seriesByKey.set(m.key, s);
      allSeries.push(s);
    }
    slots = collectChronologicalPeriods(allSeries);

    for (const m of metrics) {
      const map = indexSeriesByPeriod(seriesByKey.get(m.key) ?? []);
      rawValuesPerMetric[m.key] = slots.map((s) => map.get(s.key)?.value ?? null);
    }
  }

  const slotIndexByKey = new Map<string, number>();
  slots.forEach((s, idx) => slotIndexByKey.set(s.key, idx));

  return slots.map((slot, index) => {
    const values: Record<string, number | null> = {};
    const plotValues: Record<string, number | null> = {};
    const yoy: Record<string, number | null> = {};

    for (const m of metrics) {
      const seriesVals = rawValuesPerMetric[m.key] ?? [];
      const val = seriesVals[index] ?? null;
      values[m.key] = val;
      plotValues[m.key] =
        val == null ? null : m.negate ? -Math.abs(val) : val;
      yoy[m.key] = computeRowYoYValue(
        slots,
        seriesVals,
        index,
        period,
        m.unit,
        slotIndexByKey,
      );
    }

    return {
      label: slot.label,
      values,
      plotValues,
      yoy,
    };
  });
}

export function getAvailablePeriodCount(
  detail: StockDetail,
  tab: FinancialsTab,
  period: FinancialsPeriod,
): number {
  return buildFullFinancialsChartRows(detail, tab, period).length;
}

export function buildFinancialsChartRows(
  detail: StockDetail,
  tab: FinancialsTab,
  period: FinancialsPeriod,
  count: number,
): FinancialsChartRow[] {
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  const fullRows = buildFullFinancialsChartRows(detail, tab, period);
  return fullRows.slice(-Math.floor(count));
}

export function getStatementCurrency(detail: StockDetail): string {
  const code = detail.currencyMismatch
    ? detail.reportedCurrency || 'USD'
    : detail.currency || 'USD';
  return code.trim().toUpperCase() || 'USD';
}

export function getCurrencyPrefix(currencyCode: string): string {
  const normalized = (currencyCode || 'USD').trim().toUpperCase();
  if (normalized in CURRENCY_PREFIXES) {
    return CURRENCY_PREFIXES[normalized];
  }
  return `${normalized} `;
}

export function formatMetricValue(
  value: number | null | undefined,
  unit: MetricUnit,
  currencyPrefix: string,
  opts?: { compact?: boolean; unsigned?: boolean },
): string {
  if (value == null || !Number.isFinite(value)) {
    return '—';
  }
  const normalized = Math.abs(value) < 1e-12 ? 0 : value;
  const abs = Math.abs(normalized);
  const sign = !opts?.unsigned && normalized < 0 ? '-' : '';

  if (unit === 'percent') {
    const digits = opts?.compact ? (Number.isInteger(abs) ? 0 : 1) : 1;
    const formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return `${sign}${formatted}%`;
  }

  if (unit === 'eps') {
    const formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${sign}${currencyPrefix}${formatted}`;
  }

  if (unit === 'shares') {
    if (abs >= 1e9) {
      const digits = opts?.compact ? 1 : 2;
      const formatted = (abs / 1e9).toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
      return `${sign}${formatted}B`;
    }
    if (abs >= 1e6) {
      const digits = opts?.compact && abs >= 100e6 ? 0 : 1;
      const formatted = (abs / 1e6).toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
      return `${sign}${formatted}M`;
    }
    if (abs >= 1e3) {
      const formatted = (abs / 1e3).toLocaleString('en-US', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      return `${sign}${formatted}K`;
    }
    const formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
    return `${sign}${formatted}`;
  }

  // unit === 'currency'
  if (abs >= 1e12) {
    const formatted = (abs / 1e12).toLocaleString('en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    return `${sign}${currencyPrefix}${formatted}T`;
  }
  if (abs >= 1e9) {
    const formatted = (abs / 1e9).toLocaleString('en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    return `${sign}${currencyPrefix}${formatted}B`;
  }
  if (abs >= 1e6) {
    const digits = abs >= 100e6 || opts?.compact ? 0 : 1;
    const formatted = (abs / 1e6).toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return `${sign}${currencyPrefix}${formatted}M`;
  }
  if (abs >= 1e3) {
    const formatted = (abs / 1e3).toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
    return `${sign}${currencyPrefix}${formatted}K`;
  }
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return `${sign}${currencyPrefix}${formatted}`;
}

export function formatYoYDelta(
  delta: number | null | undefined,
  unit: MetricUnit,
): string | null {
  if (delta == null || !Number.isFinite(delta)) {
    return null;
  }
  const rounded = Math.round(delta * 10) / 10;
  const safe = Math.abs(rounded) < 1e-12 ? 0 : rounded;
  const sign = safe > 0 ? '+' : safe < 0 ? '-' : '';
  const absStr = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const suffix = unit === 'percent' ? 'pp' : '%';
  return `${sign}${absStr}${suffix}`;
}
