import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TAB_METRICS,
  buildCountOptions,
  buildFinancialsChartRows,
  computeYoYDeltaPct,
  getStatementCurrency,
  getCurrencyPrefix,
  formatMetricValue,
  formatYoYDelta,
} from '../src/lib/financialsChartData.ts';
import type { FinancialPeriod, StockDetail } from '../src/types.ts';

function makeStockDetail(overrides: Partial<StockDetail> = {}): StockDetail {
  return {
    ticker: 'TEST',
    companyName: 'Test Corp',
    exchange: 'NASDAQ',
    sector: 'Technology',
    industry: 'Software',
    country: 'US',
    website: 'https://test.example',
    fullTimeEmployees: 1000,
    longBusinessSummary: 'Test business',
    price: 100,
    change: 1,
    changePercent: 1,
    marketCap: 100_000_000_000,
    volume: 1_000_000,
    averageVolume: 1_000_000,
    dayLow: 99,
    dayHigh: 101,
    fiftyTwoWeekHigh: 120,
    fiftyTwoWeekLow: 80,
    fiftyDayAverage: 98,
    twoHundredDayAverage: 95,
    beta: 1.1,
    sharesOutstanding: 1_000_000_000,
    floatShares: 900_000_000,
    shortRatio: 1.2,
    shortPercentOfFloat: 0.02,
    trailingPE: 25,
    forwardPE: 22,
    trailingEps: 4,
    pegRatio: 1.5,
    priceToSalesTrailing12Months: 10,
    priceToBook: 8,
    dividendYield: null,
    totalRevenue: 10_000_000_000,
    revenueGrowth: 0.15,
    ebitda: 4_000_000_000,
    profitMargins: 0.25,
    operatingMargins: 0.3,
    returnOnEquity: 0.25,
    returnOnAssets: 0.15,
    freeCashflow: 2_500_000_000,
    totalDebt: 5_000_000_000,
    debtToEquity: 50,
    currentRatio: 2,
    quickRatio: 1.8,
    currency: 'USD',
    reportedCurrency: 'USD',
    currencyMismatch: false,
    annualRevenue: [],
    annualGrossProfit: [],
    annualOperatingIncome: [],
    annualNetIncome: [],
    annualEps: [],
    annualDilutedShares: [],
    annualStockBasedCompensation: [],
    annualTotalAssets: [],
    annualTotalLiabilities: [],
    annualNetCash: [],
    annualOperatingCashFlow: [],
    annualInvestingCashFlow: [],
    annualFinancingCashFlow: [],
    annualFreeCashFlow: [],
    quarterlyRevenue: [],
    quarterlyGrossProfit: [],
    quarterlyOperatingIncome: [],
    quarterlyNetIncome: [],
    quarterlyEps: [],
    quarterlyDilutedShares: [],
    quarterlyStockBasedCompensation: [],
    quarterlyTotalAssets: [],
    quarterlyTotalLiabilities: [],
    quarterlyNetCash: [],
    quarterlyOperatingCashFlow: [],
    quarterlyInvestingCashFlow: [],
    quarterlyFinancingCashFlow: [],
    quarterlyFreeCashFlow: [],
    ...overrides,
  };
}

test('buildCountOptions returns 3Y, 5Y, 10Y, Max (15Y) for 15 annuals', () => {
  const opts = buildCountOptions(15, 'annual');
  assert.deepEqual(opts, [
    { label: '3Y', value: 3 },
    { label: '5Y', value: 5 },
    { label: '10Y', value: 10 },
    { label: 'Max (15Y)', value: 15 },
  ]);
});

test('buildCountOptions returns 4Q, 8Q, 12Q, Max (20Q) for 20 quarters', () => {
  const opts = buildCountOptions(20, 'quarterly');
  assert.deepEqual(opts, [
    { label: '4Q', value: 4 },
    { label: '8Q', value: 8 },
    { label: '12Q', value: 12 },
    { label: 'Max (20Q)', value: 20 },
  ]);
});

test('buildCountOptions trims unreachable options for short 4Y and exact preset histories', () => {
  const shortAnnual = buildCountOptions(4, 'annual');
  assert.equal(shortAnnual.length, 2);
  assert.deepEqual(shortAnnual[0], { label: '3Y', value: 3 });
  assert.equal(shortAnnual[1].value, 4);
  assert.ok(shortAnnual.every((o) => o.value <= 4));

  const exactAnnual = buildCountOptions(10, 'annual');
  assert.deepEqual(exactAnnual, [
    { label: '3Y', value: 3 },
    { label: '5Y', value: 5 },
    { label: '10Y', value: 10 },
  ]);

  const veryShort = buildCountOptions(2, 'annual');
  assert.equal(veryShort.length, 1);
  assert.equal(veryShort[0].value, 2);

  assert.deepEqual(buildCountOptions(0, 'annual'), []);
});

test('TAB_METRICS defines all 5 tabs with expected keys and units', () => {
  assert.deepEqual(Object.keys(TAB_METRICS), [
    'income',
    'margins',
    'balanceSheet',
    'cashFlow',
    'perShare',
  ]);
  assert.deepEqual(
    TAB_METRICS.income.map((m) => m.key),
    ['revenue', 'grossProfit', 'operatingIncome', 'netIncome'],
  );
  assert.deepEqual(
    TAB_METRICS.margins.map((m) => m.key),
    ['grossMargin', 'operatingMargin', 'netMargin', 'fcfMargin'],
  );
  assert.deepEqual(
    TAB_METRICS.perShare.map((m) => ({ key: m.key, unit: m.unit })),
    [
      { key: 'dilutedEps', unit: 'eps' },
      { key: 'dilutedShares', unit: 'shares' },
      { key: 'sbcPctRevenue', unit: 'percent' },
    ],
  );
});

test('buildFinancialsChartRows for margins computes exact percentages and guards revenue <= 0 or missing', () => {
  const detail = makeStockDetail({
    annualRevenue: [
      { label: 'FY2021', value: 1000 },
      { label: 'FY2022', value: 0 },
      { label: 'FY2023', value: -500 },
      { label: 'FY2024', value: 2000 },
    ],
    annualGrossProfit: [
      { label: 'FY2021', value: 600 },
      { label: 'FY2022', value: 100 },
      { label: 'FY2023', value: 200 },
      { label: 'FY2024', value: 1300 },
      { label: 'FY2025', value: 1400 }, // missing revenue for FY2025
    ],
    annualOperatingIncome: [
      { label: 'FY2021', value: 250 },
      { label: 'FY2024', value: 600 },
    ],
    annualNetIncome: [
      { label: 'FY2021', value: 200 },
      { label: 'FY2024', value: 500 },
    ],
    annualFreeCashFlow: [
      { label: 'FY2021', value: 180 },
      { label: 'FY2024', value: 450 },
    ],
  });

  const rows = buildFinancialsChartRows(detail, 'margins', 'annual', 10);
  assert.deepEqual(
    rows.map((r) => r.label),
    ['FY2021', 'FY2022', 'FY2023', 'FY2024', 'FY2025'],
  );

  // FY2021: 60%, 25%, 20%, 18%
  assert.equal(rows[0].values.grossMargin, 60);
  assert.equal(rows[0].values.operatingMargin, 25);
  assert.equal(rows[0].values.netMargin, 20);
  assert.equal(rows[0].values.fcfMargin, 18);

  // FY2022 (revenue === 0) -> all null, never NaN/Infinity
  assert.equal(rows[1].values.grossMargin, null);
  assert.equal(rows[1].values.operatingMargin, null);
  assert.equal(rows[1].values.netMargin, null);
  assert.equal(rows[1].values.fcfMargin, null);

  // FY2023 (revenue < 0) -> all null
  assert.equal(rows[2].values.grossMargin, null);

  // FY2024: 65%, 30%, 25%, 22.5%
  assert.equal(rows[3].values.grossMargin, 65);
  assert.equal(rows[3].values.operatingMargin, 30);
  assert.equal(rows[3].values.netMargin, 25);
  assert.equal(rows[3].values.fcfMargin, 22.5);

  // FY2025 (missing revenue) -> all null
  assert.equal(rows[4].values.grossMargin, null);
});

test('buildFinancialsChartRows for perShare computes dilutedEps, dilutedShares, and sbcPctRevenue (null when revenue <= 0)', () => {
  const detail = makeStockDetail({
    annualRevenue: [
      { label: 'FY2022', value: 1000 },
      { label: 'FY2023', value: 0 },
      { label: 'FY2024', value: 2000 },
    ],
    annualEps: [
      { label: 'FY2022', value: 3.5 },
      { label: 'FY2023', value: -0.5 },
      { label: 'FY2024', value: 5.25 },
    ],
    annualDilutedShares: [
      { label: 'FY2022', value: 100_000_000 },
      { label: 'FY2023', value: 98_000_000 },
      { label: 'FY2024', value: 95_000_000 },
    ],
    annualStockBasedCompensation: [
      { label: 'FY2022', value: 50 },
      { label: 'FY2023', value: 60 },
      { label: 'FY2024', value: 80 },
    ],
  });

  const rows = buildFinancialsChartRows(detail, 'perShare', 'annual', 5);
  assert.equal(rows.length, 3);

  assert.equal(rows[0].values.dilutedEps, 3.5);
  assert.equal(rows[0].values.dilutedShares, 100_000_000);
  assert.equal(rows[0].values.sbcPctRevenue, 5);

  // FY2023: revenue === 0 -> sbcPctRevenue must be null
  assert.equal(rows[1].values.dilutedEps, -0.5);
  assert.equal(rows[1].values.dilutedShares, 98_000_000);
  assert.equal(rows[1].values.sbcPctRevenue, null);

  // FY2024: 80 / 2000 = 4%
  assert.equal(rows[2].values.dilutedEps, 5.25);
  assert.equal(rows[2].values.dilutedShares, 95_000_000);
  assert.equal(rows[2].values.sbcPctRevenue, 4);
  // YoY for dilutedShares FY2024 vs FY2023: (95 - 98) / 98 * 100
  assert.ok(rows[2].yoy.dilutedShares !== null);
  assert.ok(Math.abs(rows[2].yoy.dilutedShares! - (-3 / 98) * 100) < 1e-9);
});

test('computeYoYDeltaPct computes exact YoY % for annual (i-1) and quarterly (i-4) using Math.abs(prev)', () => {
  // Annual
  const annualVals = [100, 125, -50, 25, 0, 10];
  assert.equal(computeYoYDeltaPct(annualVals, 0, 'annual'), null);
  assert.equal(computeYoYDeltaPct(annualVals, 1, 'annual'), 25);
  // 125 -> -50: (-50 - 125) / 125 * 100 = -140%
  assert.equal(computeYoYDeltaPct(annualVals, 2, 'annual'), -140);
  // -50 -> 25: (25 - (-50)) / |-50| * 100 = +150%
  assert.equal(computeYoYDeltaPct(annualVals, 3, 'annual'), 150);
  // 25 -> 0: -100%
  assert.equal(computeYoYDeltaPct(annualVals, 4, 'annual'), -100);
  // prev === 0 -> null
  assert.equal(computeYoYDeltaPct(annualVals, 5, 'annual'), null);

  // Quarterly (offset 4)
  const qVals = [100, 110, 120, 130, 120, 99, null, 130];
  assert.equal(computeYoYDeltaPct(qVals, 0, 'quarterly'), null);
  assert.equal(computeYoYDeltaPct(qVals, 3, 'quarterly'), null);
  // Q1 Y2 (120) vs Q1 Y1 (100) = +20%
  assert.equal(computeYoYDeltaPct(qVals, 4, 'quarterly'), 20);
  // Q2 Y2 (99) vs Q2 Y1 (110) = -10%
  assert.equal(computeYoYDeltaPct(qVals, 5, 'quarterly'), -10);
  // null current -> null
  assert.equal(computeYoYDeltaPct(qVals, 6, 'quarterly'), null);
  // 130 vs 130 = 0%
  assert.equal(computeYoYDeltaPct(qVals, 7, 'quarterly'), 0);
});

test('buildFinancialsChartRows computes YoY on full series BEFORE slicing to count', () => {
  // 10 years of annual revenue: FY2015 = 100, FY2016 = 110, ..., FY2024 = 190
  const annualRevenue: FinancialPeriod[] = Array.from({ length: 10 }, (_, i) => ({
    label: `FY${2015 + i}`,
    value: 100 + i * 10,
  }));
  const annualGrossProfit: FinancialPeriod[] = Array.from({ length: 10 }, (_, i) => ({
    label: `FY${2015 + i}`,
    value: (100 + i * 10) * (0.5 + i * 0.01), // 50%, 51%, ..., 59%
  }));

  const detail = makeStockDetail({ annualRevenue, annualGrossProfit });

  // Slice to 5Y: FY2020..FY2024
  const incomeRows = buildFinancialsChartRows(detail, 'income', 'annual', 5);
  assert.equal(incomeRows.length, 5);
  assert.equal(incomeRows[0].label, 'FY2020');
  // FY2020 = 150 vs FY2019 = 140 => (10 / 140) * 100 ≈ 7.142857%
  const expectedFirstYoY = ((150 - 140) / 140) * 100;
  assert.ok(incomeRows[0].yoy.revenue !== null, 'oldest visible bar in 5Y slice must have YoY from prior history');
  assert.ok(Math.abs(incomeRows[0].yoy.revenue! - expectedFirstYoY) < 1e-9);

  // Margins slice to 5Y: FY2020 margin (55%) vs FY2019 margin (54%) => +1.0pp
  const marginRows = buildFinancialsChartRows(detail, 'margins', 'annual', 5);
  assert.equal(marginRows.length, 5);
  assert.equal(marginRows[0].label, 'FY2020');
  assert.ok(marginRows[0].yoy.grossMargin !== null);
  assert.ok(Math.abs(marginRows[0].yoy.grossMargin! - 1.0) < 1e-9);
});

test('buildFinancialsChartRows sorts out-of-order periods chronologically and aligns mixed quarterly label formats', () => {
  const detail = makeStockDetail({
    quarterlyRevenue: [
      { label: 'Q2 24', value: 200 },
      { label: 'Q1 24', value: 100 },
    ],
    quarterlyGrossProfit: [
      { label: 'Q1 2024', value: 60 },
      { label: 'Q2 2024', value: 130 },
    ],
  });

  const rows = buildFinancialsChartRows(detail, 'margins', 'quarterly', 4);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].label, 'Q1 24');
  assert.equal(rows[0].values.grossMargin, 60);
  assert.equal(rows[1].label, 'Q2 24');
  assert.equal(rows[1].values.grossMargin, 65);
});

test('balanceSheet negates totalLiabilities in plotValues while preserving positive values and YoY', () => {
  const detail = makeStockDetail({
    annualTotalAssets: [
      { label: 'FY2023', value: 1000 },
      { label: 'FY2024', value: 1200 },
    ],
    annualTotalLiabilities: [
      { label: 'FY2023', value: 400 },
      { label: 'FY2024', value: 500 },
    ],
    annualNetCash: [
      { label: 'FY2023', value: -100 },
      { label: 'FY2024', value: 50 },
    ],
  });

  const rows = buildFinancialsChartRows(detail, 'balanceSheet', 'annual', 5);
  assert.equal(rows[1].values.totalLiabilities, 500);
  assert.equal(rows[1].plotValues.totalLiabilities, -500);
  assert.equal(rows[1].yoy.totalLiabilities, 25);
  assert.equal(rows[0].values.netCash, -100);
  assert.equal(rows[0].plotValues.netCash, -100);
});

test('statement currency and format helpers handle currencyMismatch and all units cleanly', () => {
  const matched = makeStockDetail({ currency: 'USD', reportedCurrency: 'TWD', currencyMismatch: false });
  const mismatched = makeStockDetail({ currency: 'USD', reportedCurrency: 'TWD', currencyMismatch: true });

  assert.equal(getStatementCurrency(matched), 'USD');
  assert.equal(getStatementCurrency(mismatched), 'TWD');
  assert.equal(getCurrencyPrefix('USD'), '$');
  assert.equal(getCurrencyPrefix('EUR'), '€');
  assert.equal(getCurrencyPrefix('GBP'), '£');
  assert.equal(getCurrencyPrefix('JPY'), '¥');
  assert.equal(getCurrencyPrefix('TWD'), 'TWD ');

  assert.equal(formatMetricValue(1_250_000_000, 'currency', '$'), '$1.3B');
  assert.equal(formatMetricValue(-500_000_000, 'currency', '$'), '-$500M');
  assert.equal(formatMetricValue(42.34, 'percent', '$'), '42.3%');
  assert.equal(formatMetricValue(6.145, 'eps', '€'), '€6.15');
  assert.equal(formatMetricValue(15_420_000_000, 'shares', '$'), '15.42B');
  assert.equal(formatMetricValue(Number.NaN, 'currency', '$'), '—');
  assert.equal(formatMetricValue(null, 'percent', '$'), '—');

  assert.equal(formatYoYDelta(14.24, 'currency'), '+14.2%');
  assert.equal(formatYoYDelta(-3.5, 'eps'), '-3.5%');
  assert.equal(formatYoYDelta(1.84, 'percent'), '+1.8pp');
  assert.equal(formatYoYDelta(-0.46, 'percent'), '-0.5pp');
  assert.equal(formatYoYDelta(null, 'currency'), null);
});
