import test from 'node:test';
import assert from 'node:assert/strict';
import type { AnnualFinancials, QuarterlyFinancials, StoredFundamentals } from '../src/types.ts';
import {
  CURRENT_FUNDAMENTALS_PARSER_VERSION,
  computeHistoricalAnchors,
  createProductionFundamentalsDeps,
  filterYahooFtsByCurrency,
  getOrFetchStoredFundamentals,
  hasConsecutiveQuarters,
  normalizeFundamentalsCurrency,
  pickPreferredPeriods,
  pickQuarterlyCashFlowPeriods,
  resolveLatestBalanceSheet,
  runDailyFundamentalsRefresh,
  storedToStockDetailPeriods,
  type FundamentalsCronDeps,
  type FundamentalsStoreDeps,
} from '../server/fundamentals.ts';

function makeAnnual(
  fiscalYear: number,
  overrides: Partial<AnnualFinancials> = {},
): AnnualFinancials {
  return {
    fiscalYear,
    date: `${fiscalYear}-12-31`,
    revenue: 100_000,
    grossProfit: 60_000,
    operatingIncome: 30_000,
    netIncome: 24_000,
    eps: 2.4,
    operatingCashFlow: 35_000,
    investingCashFlow: -10_000,
    financingCashFlow: -15_000,
    capex: 5_000,
    freeCashFlow: 30_000,
    stockBasedCompensation: 5_000,
    cashAndEquivalents: 50_000,
    totalDebt: 20_000,
    totalAssets: 200_000,
    totalLiabilities: 80_000,
    dilutedShares: 10_000,
    ...overrides,
  };
}

function makeQuarterly(
  label: string,
  date: string,
  overrides: Partial<QuarterlyFinancials> = {},
): QuarterlyFinancials {
  return {
    label,
    date,
    revenue: 25_000,
    grossProfit: 15_000,
    netIncome: 6_000,
    totalAssets: 200_000,
    totalLiabilities: 80_000,
    cashAndEquivalents: 50_000,
    totalDebt: 20_000,
    operatingCashFlow: 9_000,
    investingCashFlow: -2_500,
    financingCashFlow: -3_000,
    freeCashFlow: 7_500,
    ...overrides,
  };
}

function makeStored(overrides: Partial<StoredFundamentals> = {}): StoredFundamentals {
  return {
    ticker: 'AAPL',
    source: 'edgar',
    parserVersion: 2,
    cik: '0000320193',
    reportedCurrency: 'USD',
    latestFilingDate: '2025-11-01',
    annuals: [makeAnnual(2022), makeAnnual(2023), makeAnnual(2024)],
    quarterlies: [makeQuarterly('Q1 25', '2025-03-31')],
    refreshedAt: '2025-11-02T00:00:00.000Z',
    ...overrides,
  };
}

test('getOrFetchStoredFundamentals returns cached doc without calling upstream fetchers', async () => {
  const cached = makeStored({ ticker: 'BRK/B' });
  const store = new Map<string, StoredFundamentals>([['BRK-B', cached]]);
  let edgarCalls = 0;
  let fmpCalls = 0;
  let yahooCalls = 0;
  let saveCalls = 0;

  const deps: FundamentalsStoreDeps = {
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      saveCalls += 1;
      store.set(docId, data);
    },
    async fetchEdgar() {
      edgarCalls += 1;
      return null;
    },
    async fetchFmp() {
      fmpCalls += 1;
      return null;
    },
    async fetchYahoo() {
      yahooCalls += 1;
      return null;
    },
  };

  const result = await getOrFetchStoredFundamentals(deps, 'brk/b');
  assert.deepEqual(result, cached);
  assert.equal(edgarCalls, 0);
  assert.equal(fmpCalls, 0);
  assert.equal(yahooCalls, 0);
  assert.equal(saveCalls, 0);
});

test('getOrFetchStoredFundamentals falls through EDGAR -> FMP -> Yahoo on miss and persists to store', async () => {
  const store = new Map<string, StoredFundamentals>();
  const calls: string[] = [];

  const yahooDoc = makeStored({
    ticker: 'SHOP',
    source: 'yahoo',
    cik: null,
    annuals: [makeAnnual(2022), makeAnnual(2023), makeAnnual(2024)],
  });

  const depsYahooFallback: FundamentalsStoreDeps = {
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      store.set(docId, data);
    },
    async fetchEdgar(ticker) {
      calls.push(`edgar:${ticker}`);
      return null;
    },
    async fetchFmp(ticker) {
      calls.push(`fmp:${ticker}`);
      return null;
    },
    async fetchYahoo(ticker) {
      calls.push(`yahoo:${ticker}`);
      return yahooDoc;
    },
  };

  const fromYahoo = await getOrFetchStoredFundamentals(depsYahooFallback, 'shop');
  assert.deepEqual(fromYahoo, yahooDoc);
  assert.deepEqual(calls, ['edgar:SHOP', 'fmp:SHOP', 'yahoo:SHOP']);
  assert.deepEqual(store.get('SHOP'), yahooDoc);

  // When EDGAR returns < 3 usable annual revenue periods, fall through to FMP and skip Yahoo when FMP has >= 3
  const fmpStore = new Map<string, StoredFundamentals>();
  const fmpCallsOrder: string[] = [];
  const sparseEdgar = makeStored({
    ticker: 'ARM',
    source: 'edgar',
    annuals: [makeAnnual(2023), makeAnnual(2024)],
  });
  const fmpDoc = makeStored({
    ticker: 'ARM',
    source: 'fmp',
    cik: null,
    annuals: [makeAnnual(2021), makeAnnual(2022), makeAnnual(2023), makeAnnual(2024)],
  });

  const depsFmpFallback: FundamentalsStoreDeps = {
    async getStored(docId) {
      return fmpStore.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      fmpStore.set(docId, data);
    },
    async fetchEdgar(ticker) {
      fmpCallsOrder.push(`edgar:${ticker}`);
      return sparseEdgar;
    },
    async fetchFmp(ticker) {
      fmpCallsOrder.push(`fmp:${ticker}`);
      return fmpDoc;
    },
    async fetchYahoo(ticker) {
      fmpCallsOrder.push(`yahoo:${ticker}`);
      return null;
    },
  };

  const fromFmp = await getOrFetchStoredFundamentals(depsFmpFallback, 'ARM');
  assert.deepEqual(fromFmp, fmpDoc);
  assert.deepEqual(fmpCallsOrder, ['edgar:ARM', 'fmp:ARM']);
  assert.deepEqual(fmpStore.get('ARM'), fmpDoc);
});

test('getOrFetchStoredFundamentals forceRefresh bypasses cached doc and overwrites store', async () => {
  const stale = makeStored({
    ticker: 'NVDA',
    latestFilingDate: '2024-02-21',
    refreshedAt: '2024-03-01T00:00:00.000Z',
  });
  const fresh = makeStored({
    ticker: 'NVDA',
    latestFilingDate: '2025-02-26',
    refreshedAt: '2025-03-01T00:00:00.000Z',
  });
  const store = new Map<string, StoredFundamentals>([['NVDA', stale]]);
  let edgarCalls = 0;

  const deps: FundamentalsStoreDeps = {
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      store.set(docId, data);
    },
    async fetchEdgar() {
      edgarCalls += 1;
      return fresh;
    },
    async fetchFmp() {
      return null;
    },
    async fetchYahoo() {
      return null;
    },
  };

  const result = await getOrFetchStoredFundamentals(deps, 'NVDA', { forceRefresh: true });
  assert.equal(edgarCalls, 1);
  assert.deepEqual(result, fresh);
  assert.deepEqual(store.get('NVDA'), fresh);
});

test('normalizeFundamentalsCurrency converts TWD statements to USD, aligns ADR dilutedShares, and flags currencyMismatch when FX fails', async () => {
  const tsmStored = makeStored({
    ticker: 'TSM',
    reportedCurrency: 'TWD',
    annuals: [
      makeAnnual(2024, {
        revenue: 2_894_308_000_000,
        grossProfit: 1_624_000_000_000,
        operatingIncome: 1_322_000_000_000,
        netIncome: 1_173_000_000_000,
        eps: 45.25,
        operatingCashFlow: 1_826_000_000_000,
        investingCashFlow: -956_000_000_000,
        financingCashFlow: -360_000_000_000,
        capex: 956_000_000_000,
        freeCashFlow: 870_000_000_000,
        stockBasedCompensation: 3_200_000_000,
        cashAndEquivalents: 2_127_000_000_000,
        totalDebt: 980_000_000_000,
        totalAssets: 6_691_000_000_000,
        totalLiabilities: 2_370_000_000_000,
        dilutedShares: 25_930_000_000, // ordinary shares (5x ADR share count)
      }),
    ],
    quarterlies: [
      makeQuarterly('Q4 24', '2024-12-31', {
        revenue: 868_000_000_000,
        grossProfit: 512_000_000_000,
        netIncome: 374_000_000_000,
        freeCashFlow: 260_000_000_000,
      }),
    ],
  });

  const fxRate = 0.031; // 1 TWD = 0.031 USD
  const fxCalls: Array<[string, string]> = [];
  const marketCap = 1_037_200_000_000;
  const price = 200;

  const converted = await normalizeFundamentalsCurrency(
    tsmStored,
    'USD',
    marketCap,
    price,
    async (from, to) => {
      fxCalls.push([from, to]);
      return fxRate;
    },
  );

  assert.deepEqual(fxCalls, [['TWD', 'USD']]);
  assert.equal(converted.currencyConvertedFrom, 'TWD');
  assert.equal(converted.currencyMismatch, false);
  assert.equal(converted.dilutedShares, marketCap / price);
  assert.ok(Math.abs((converted.annuals[0].revenue ?? 0) - 2_894_308_000_000 * fxRate) < 1);
  assert.ok(Math.abs((converted.annuals[0].eps ?? 0) - 45.25 * fxRate) < 1e-6);
  assert.ok(Math.abs((converted.annuals[0].freeCashFlow ?? 0) - 870_000_000_000 * fxRate) < 1);
  assert.ok(Math.abs((converted.quarterlies[0].revenue ?? 0) - 868_000_000_000 * fxRate) < 1);
  // Row-level non-monetary fields and original stored object remain untouched
  assert.equal(converted.annuals[0].fiscalYear, 2024);
  assert.equal(converted.annuals[0].date, '2024-12-31');
  assert.equal(converted.annuals[0].dilutedShares, 25_930_000_000);
  assert.equal(converted.quarterlies[0].label, 'Q4 24');
  assert.equal(tsmStored.annuals[0].revenue, 2_894_308_000_000);

  // FX failure returns unmodified values with currencyMismatch: true
  const failed = await normalizeFundamentalsCurrency(
    tsmStored,
    'USD',
    marketCap,
    price,
    async () => null,
  );
  assert.equal(failed.currencyMismatch, true);
  assert.equal(failed.currencyConvertedFrom, null);
  assert.equal(failed.annuals[0].revenue, 2_894_308_000_000);
  assert.equal(failed.quarterlies[0].revenue, 868_000_000_000);

  // Same-currency skips FX lookup
  let sameCurrencyFxCalls = 0;
  const usdStored = makeStored({ reportedCurrency: 'USD' });
  const same = await normalizeFundamentalsCurrency(
    usdStored,
    'USD',
    1_000_000,
    100,
    async () => {
      sameCurrencyFxCalls += 1;
      return 1;
    },
  );
  assert.equal(sameCurrencyFxCalls, 0);
  assert.equal(same.currencyConvertedFrom, null);
  assert.equal(same.currencyMismatch, false);
  assert.equal(same.dilutedShares, 10_000);
});

test('computeHistoricalAnchors computes 3Y/5Y/10Y CAGRs, 5Y average margins, share count CAGR, and SBC % revenue', () => {
  // 11 consecutive annuals FY2015..FY2025:
  // Revenue grows +10% YoY, FCF grows +12% YoY, dilutedShares shrinks -2% YoY (buybacks),
  // operating margin = 30%, FCF margin varies slightly, SBC = 4% of revenue in FY2025.
  const annuals: AnnualFinancials[] = [];
  for (let i = 0; i <= 10; i += 1) {
    const fy = 2015 + i;
    const revenue = 1_000 * Math.pow(1.1, i);
    const freeCashFlow = 200 * Math.pow(1.12, i);
    const dilutedShares = 1_000 * Math.pow(0.98, i);
    annuals.push(
      makeAnnual(fy, {
        revenue,
        operatingIncome: revenue * 0.3,
        netIncome: revenue * 0.25,
        freeCashFlow,
        stockBasedCompensation: revenue * 0.04,
        dilutedShares,
      }),
    );
  }

  const anchors = computeHistoricalAnchors(annuals);
  assert.ok(anchors.revenueCagr3Y != null && Math.abs(anchors.revenueCagr3Y - 10) < 0.05);
  assert.ok(anchors.revenueCagr5Y != null && Math.abs(anchors.revenueCagr5Y - 10) < 0.05);
  assert.ok(anchors.revenueCagr10Y != null && Math.abs(anchors.revenueCagr10Y - 10) < 0.05);
  assert.ok(anchors.fcfCagr3Y != null && Math.abs(anchors.fcfCagr3Y - 12) < 0.05);
  assert.ok(anchors.fcfCagr5Y != null && Math.abs(anchors.fcfCagr5Y - 12) < 0.05);
  assert.ok(anchors.fcfCagr10Y != null && Math.abs(anchors.fcfCagr10Y - 12) < 0.05);
  assert.ok(anchors.avgOperatingMargin5Y != null && Math.abs(anchors.avgOperatingMargin5Y - 30) < 0.05);
  assert.ok(anchors.latestOperatingMargin != null && Math.abs(anchors.latestOperatingMargin - 30) < 0.05);
  assert.ok(anchors.latestNetMargin != null && Math.abs(anchors.latestNetMargin - 25) < 0.05);
  assert.ok(anchors.avgFcfMargin5Y != null && anchors.avgFcfMargin5Y > 20);
  assert.ok(anchors.latestFcfMargin != null && anchors.latestFcfMargin > 20);
  // Buybacks -> negative share count CAGR (-2%)
  assert.ok(anchors.shareCountCagr5Y != null && Math.abs(anchors.shareCountCagr5Y - -2) < 0.05);
  assert.ok(anchors.latestSbcPctRevenue != null && Math.abs(anchors.latestSbcPctRevenue - 4) < 0.05);

  // Dilution -> positive share count CAGR (+3%), negative start FCF -> null FCF CAGR, < 5Y -> null 5Y/10Y CAGRs
  const shortDiluted: AnnualFinancials[] = [
    makeAnnual(2022, { revenue: 100, freeCashFlow: -50, dilutedShares: 1_000 }),
    makeAnnual(2023, { revenue: 120, freeCashFlow: 20, dilutedShares: 1_030 }),
    makeAnnual(2024, { revenue: 144, freeCashFlow: 40, dilutedShares: 1_060.9 }),
    makeAnnual(2025, { revenue: 172.8, freeCashFlow: 60, dilutedShares: 1_092.727 }),
  ];
  const shortAnchors = computeHistoricalAnchors(shortDiluted);
  assert.ok(shortAnchors.revenueCagr3Y != null && Math.abs(shortAnchors.revenueCagr3Y - 20) < 0.05);
  assert.equal(shortAnchors.revenueCagr5Y, null);
  assert.equal(shortAnchors.revenueCagr10Y, null);
  assert.equal(shortAnchors.fcfCagr3Y, null); // start FCF <= 0
  assert.equal(shortAnchors.fcfCagr5Y, null);
  assert.equal(shortAnchors.fcfCagr10Y, null);
  assert.ok(shortAnchors.shareCountCagr5Y != null && Math.abs(shortAnchors.shareCountCagr5Y - 3) < 0.05);
});

test('runDailyFundamentalsRefresh pre-warms missing holdings, skips unchanged EDGAR/fresh non-EDGAR, refreshes stale/newer filings, and isolates errors', async () => {
  const now = new Date('2025-12-10T23:00:00.000Z');
  const store = new Map<string, StoredFundamentals>([
    [
      'AAPL',
      makeStored({
        ticker: 'AAPL',
        source: 'edgar',
        cik: '0000320193',
        latestFilingDate: '2025-11-01',
        refreshedAt: '2025-11-02T00:00:00.000Z',
      }),
    ],
    [
      'MSFT',
      makeStored({
        ticker: 'MSFT',
        source: 'edgar',
        cik: '0000789019',
        latestFilingDate: '2025-10-25',
        refreshedAt: '2025-10-26T00:00:00.000Z',
      }),
    ],
    [
      'ASML',
      makeStored({
        ticker: 'ASML',
        source: 'fmp',
        cik: null,
        reportedCurrency: 'EUR',
        refreshedAt: '2025-12-07T00:00:00.000Z', // 3 days old -> skip
      }),
    ],
    [
      'SAP',
      makeStored({
        ticker: 'SAP',
        source: 'yahoo',
        cik: null,
        reportedCurrency: 'EUR',
        refreshedAt: '2025-11-20T00:00:00.000Z', // 20 days old -> refresh
      }),
    ],
    [
      'BROKEN',
      makeStored({
        ticker: 'BROKEN',
        source: 'edgar',
        cik: '0000999999',
        latestFilingDate: '2025-01-01',
        refreshedAt: '2025-01-02T00:00:00.000Z',
      }),
    ],
  ]);

  const edgarDownloads: string[] = [];
  const filingDateChecks: string[] = [];

  const deps: FundamentalsCronDeps = {
    async listUserIds() {
      return ['user-1'];
    },
    async getHoldings() {
      return [
        { ticker: 'AAPL', shares: 10, averagePrice: 180 },
        { ticker: 'NVDA', shares: 5, averagePrice: 120 }, // missing in store -> prewarm
        { ticker: 'CASH', shares: 1, averagePrice: 1 }, // excluded
        { ticker: '   ', shares: 1, averagePrice: 1 }, // excluded
      ];
    },
    async listStoredFundamentals() {
      return Array.from(store.values());
    },
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      store.set(docId, data);
    },
    async fetchTickerCik() {
      return null;
    },
    async fetchLatestFilingDate(cik) {
      filingDateChecks.push(cik);
      if (cik === '0000320193') return '2025-11-01'; // AAPL unchanged
      if (cik === '0000789019') return '2025-12-05'; // MSFT newer filing -> refresh
      if (cik === '0000999999') throw new Error('SEC submissions 503');
      return null;
    },
    async fetchEdgar(ticker) {
      edgarDownloads.push(ticker);
      if (ticker === 'NVDA') {
        return makeStored({ ticker: 'NVDA', source: 'edgar', cik: '0001045810', latestFilingDate: '2025-11-20' });
      }
      if (ticker === 'MSFT') {
        return makeStored({ ticker: 'MSFT', source: 'edgar', cik: '0000789019', latestFilingDate: '2025-12-05' });
      }
      return null;
    },
    async fetchFmp() {
      return null;
    },
    async fetchYahoo(ticker) {
      if (ticker === 'SAP') {
        return makeStored({
          ticker: 'SAP',
          source: 'yahoo',
          cik: null,
          reportedCurrency: 'EUR',
          refreshedAt: now.toISOString(),
        });
      }
      return null;
    },
  };

  const result = await runDailyFundamentalsRefresh(deps, { now, delayMs: 0 });

  assert.equal(result.totalTickers, 6); // AAPL, ASML, BROKEN, MSFT, NVDA, SAP
  assert.equal(result.prewarmed, 1); // NVDA
  assert.equal(result.refreshed, 2); // MSFT (newer EDGAR filing) + SAP (>7d Yahoo)
  assert.equal(result.unchanged, 2); // AAPL (same filing date) + ASML (<7d FMP)
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].ticker, 'BROKEN');
  assert.match(result.errors[0].error, /SEC submissions 503/);

  // AAPL and ASML must not have triggered companyfacts downloads
  assert.equal(edgarDownloads.includes('AAPL'), false);
  assert.equal(edgarDownloads.includes('ASML'), false);
  assert.equal(edgarDownloads.includes('MSFT'), true);
  assert.equal(edgarDownloads.includes('NVDA'), true);
  assert.equal(store.get('NVDA')?.cik, '0001045810');
  assert.equal(store.get('MSFT')?.latestFilingDate, '2025-12-05');
  assert.equal(store.get('SAP')?.refreshedAt, now.toISOString());
});

test('storedToStockDetailPeriods maps annual and quarterly fields including netCash and skips nulls', () => {
  const stored = makeStored({
    annuals: [
      makeAnnual(2023, {
        revenue: 100,
        grossProfit: null,
        cashAndEquivalents: 40,
        totalDebt: 15,
        freeCashFlow: 25,
      }),
      makeAnnual(2024, {
        revenue: 120,
        grossProfit: 70,
        cashAndEquivalents: 60,
        totalDebt: null,
        freeCashFlow: 35,
      }),
    ],
    quarterlies: [
      makeQuarterly('Q1 25', '2025-03-31', {
        revenue: 30,
        cashAndEquivalents: 55,
        totalDebt: 10,
      }),
    ],
  });

  const periods = storedToStockDetailPeriods(stored);
  assert.deepEqual(periods.annualRevenue, [
    { label: 'FY2023', value: 100 },
    { label: 'FY2024', value: 120 },
  ]);
  assert.deepEqual(periods.annualGrossProfit, [{ label: 'FY2024', value: 70 }]);
  assert.deepEqual(periods.annualNetCash, [
    { label: 'FY2023', value: 25 },
    { label: 'FY2024', value: 60 },
  ]);
  assert.deepEqual(periods.quarterlyRevenue, [{ label: 'Q1 25', value: 30 }]);
  assert.deepEqual(periods.quarterlyNetCash, [{ label: 'Q1 25', value: 45 }]);
});

test('runDailyFundamentalsRefresh with force=true refreshes unchanged EDGAR and fresh non-EDGAR docs', async () => {
  const now = new Date('2025-12-10T23:00:00.000Z');
  const store = new Map<string, StoredFundamentals>([
    [
      'AAPL',
      makeStored({
        ticker: 'AAPL',
        source: 'edgar',
        cik: '0000320193',
        latestFilingDate: '2025-11-01',
        refreshedAt: '2025-12-10T00:00:00.000Z',
      }),
    ],
    [
      'ASML',
      makeStored({
        ticker: 'ASML',
        source: 'fmp',
        cik: null,
        reportedCurrency: 'EUR',
        refreshedAt: '2025-12-10T00:00:00.000Z',
      }),
    ],
  ]);

  let filingDateChecks = 0;
  const refreshedTickers: string[] = [];

  const deps: FundamentalsCronDeps = {
    async listUserIds() {
      return [];
    },
    async getHoldings() {
      return [];
    },
    async listStoredFundamentals() {
      return Array.from(store.values());
    },
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      store.set(docId, data);
    },
    async fetchTickerCik() {
      return null;
    },
    async fetchLatestFilingDate() {
      filingDateChecks += 1;
      return '2025-11-01';
    },
    async fetchEdgar(ticker) {
      refreshedTickers.push(ticker);
      return makeStored({ ticker, source: 'edgar', refreshedAt: now.toISOString() });
    },
    async fetchFmp() {
      return null;
    },
    async fetchYahoo() {
      return null;
    },
  };

  const result = await runDailyFundamentalsRefresh(deps, { force: true, now, delayMs: 0 });
  assert.equal(filingDateChecks, 0);
  assert.equal(result.totalTickers, 2);
  assert.equal(result.refreshed, 2);
  assert.equal(result.unchanged, 0);
  assert.deepEqual(refreshedTickers.sort(), ['AAPL', 'ASML']);
});

test('createProductionFundamentalsDeps(null) bounds in-memory fallback store to 150 entries', async () => {
  const deps = createProductionFundamentalsDeps(null);
  for (let i = 0; i < 155; i += 1) {
    const ticker = `T${String(i).padStart(3, '0')}`;
    await deps.saveStored(ticker, makeStored({ ticker }));
  }

  const all = await deps.listStoredFundamentals();
  assert.equal(all.length, 150);
  assert.equal(await deps.getStored('T000'), null);
  assert.equal(await deps.getStored('T004'), null);
  assert.ok(await deps.getStored('T005'));
  assert.ok(await deps.getStored('T154'));
});

test('resolveLatestBalanceSheet reads cash and debt from the same latest balance-sheet row without leaking stale debt', () => {
  // Company paid off debt: older FY2018 had $12B debt, latest FY2025 has $50B cash and null debt tag
  const debtFreeAnnuals: AnnualFinancials[] = [
    makeAnnual(2018, {
      cashAndEquivalents: 8_000_000_000,
      totalDebt: 12_000_000_000,
      totalAssets: 30_000_000_000,
    }),
    makeAnnual(2025, {
      cashAndEquivalents: 50_000_000_000,
      totalDebt: null,
      totalAssets: 120_000_000_000,
    }),
  ];

  const debtFreeBs = resolveLatestBalanceSheet(debtFreeAnnuals, 1_000_000_000);
  assert.deepEqual(debtFreeBs, {
    cashAndEquivalents: 50_000_000_000,
    totalDebt: 0,
    netCash: 50_000_000_000,
    dilutedShares: 1_000_000_000,
  });

  // If the newest row has no balance-sheet data at all, fall back to the latest row with balance-sheet data
  const partialNewestAnnuals: AnnualFinancials[] = [
    makeAnnual(2024, {
      cashAndEquivalents: 40_000_000_000,
      totalDebt: 10_000_000_000,
      totalAssets: 100_000_000_000,
      totalLiabilities: 30_000_000_000,
    }),
    makeAnnual(2025, {
      cashAndEquivalents: null,
      totalDebt: null,
      totalAssets: null,
      totalLiabilities: null,
    }),
  ];

  const fallbackBs = resolveLatestBalanceSheet(partialNewestAnnuals, 500_000_000);
  assert.deepEqual(fallbackBs, {
    cashAndEquivalents: 40_000_000_000,
    totalDebt: 10_000_000_000,
    netCash: 30_000_000_000,
    dilutedShares: 500_000_000,
  });
});

test('normalizeFundamentalsCurrency aligns dilutedShares for USD-reporting multi-share ADRs and post-filing splits while preserving normal US stocks', async () => {
  let fxCalls = 0;
  const neverFx = async () => {
    fxCalls += 1;
    return 1;
  };

  // 1:6 USD-reporting ADR (e.g. BP): 20-F reports 16.2B ordinary shares, ADR marketCap/price implies 2.7B ADR shares (ratio 0.167 < 0.75)
  const bpStored = makeStored({
    ticker: 'BP',
    reportedCurrency: 'USD',
    annuals: [makeAnnual(2024, { dilutedShares: 16_200_000_000 })],
  });
  const bpNorm = await normalizeFundamentalsCurrency(bpStored, 'USD', 81_000_000_000, 30, neverFx);
  assert.equal(bpNorm.dilutedShares, 2_700_000_000);
  assert.equal(bpNorm.currencyMismatch, false);

  // 1:2 USD-reporting ADR (e.g. SHEL): ratio 0.5 < 0.75
  const shelStored = makeStored({
    ticker: 'SHEL',
    reportedCurrency: 'USD',
    annuals: [makeAnnual(2024, { dilutedShares: 6_200_000_000 })],
  });
  const shelNorm = await normalizeFundamentalsCurrency(shelStored, 'USD', 217_000_000_000, 70, neverFx);
  assert.equal(shelNorm.dilutedShares, 3_100_000_000);

  // Post-filing 10-for-1 stock split: 10-K reports 2.45B pre-split shares, live marketCap/price implies 24.5B shares (ratio 10 > 1.35)
  const splitStored = makeStored({
    ticker: 'NVDA',
    reportedCurrency: 'USD',
    annuals: [makeAnnual(2024, { dilutedShares: 2_450_000_000 })],
  });
  const splitNorm = await normalizeFundamentalsCurrency(splitStored, 'USD', 3_185_000_000_000, 130, neverFx);
  assert.equal(splitNorm.dilutedShares, 24_500_000_000);

  // Normal US stock within +-10% of filing dilutedShares preserves filing dilutedShares
  const normalStored = makeStored({
    ticker: 'AAPL',
    reportedCurrency: 'USD',
    annuals: [makeAnnual(2024, { dilutedShares: 15_400_000_000 })],
  });
  const slightlyHigher = await normalizeFundamentalsCurrency(
    normalStored,
    'USD',
    15_400_000_000 * 1.08 * 200,
    200,
    neverFx,
  );
  assert.equal(slightlyHigher.dilutedShares, 15_400_000_000);

  const slightlyLower = await normalizeFundamentalsCurrency(
    normalStored,
    'USD',
    15_400_000_000 * 0.92 * 200,
    200,
    neverFx,
  );
  assert.equal(slightlyLower.dilutedShares, 15_400_000_000);

  // Missing filing dilutedShares falls back to impliedShares
  const missingSharesStored = makeStored({
    ticker: 'NEWCO',
    reportedCurrency: 'USD',
    annuals: [makeAnnual(2024, { dilutedShares: null })],
  });
  const missingNorm = await normalizeFundamentalsCurrency(
    missingSharesStored,
    'USD',
    5_000_000_000,
    50,
    neverFx,
  );
  assert.equal(missingNorm.dilutedShares, 100_000_000);

  assert.equal(fxCalls, 0);
});

test('getOrFetchStoredFundamentals and runDailyFundamentalsRefresh normalize slash tickers (BRK/B -> BRK-B) consistently', async () => {
  const store = new Map<string, StoredFundamentals>();
  const dispatched: string[] = [];

  const deps: FundamentalsStoreDeps = {
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      store.set(docId, data);
    },
    async fetchEdgar(ticker) {
      dispatched.push(`edgar:${ticker}`);
      return null;
    },
    async fetchFmp(ticker) {
      dispatched.push(`fmp:${ticker}`);
      return null;
    },
    async fetchYahoo(ticker) {
      dispatched.push(`yahoo:${ticker}`);
      return makeStored({ ticker, source: 'yahoo', cik: null });
    },
  };

  const fetched = await getOrFetchStoredFundamentals(deps, 'brk/b');
  assert.ok(fetched);
  assert.equal(fetched.ticker, 'BRK-B');
  assert.deepEqual(dispatched, ['edgar:BRK-B', 'fmp:BRK-B', 'yahoo:BRK-B']);
  assert.equal(store.get('BRK-B')?.ticker, 'BRK-B');

  // runDailyFundamentalsRefresh deduplicates stored BRK-B and holding BRK/B into one canonical ticker
  const cronStore = new Map<string, StoredFundamentals>([
    [
      'BRK-B',
      makeStored({
        ticker: 'BRK-B',
        source: 'edgar',
        cik: '0001067983',
        latestFilingDate: '2025-11-01',
        refreshedAt: '2025-11-02T00:00:00.000Z',
      }),
    ],
  ]);
  const checkedCiks: string[] = [];
  const cronDeps: FundamentalsCronDeps = {
    async listUserIds() {
      return ['user-1'];
    },
    async getHoldings() {
      return [{ ticker: 'BRK/B', shares: 10, averagePrice: 400 }];
    },
    async listStoredFundamentals() {
      return Array.from(cronStore.values());
    },
    async getStored(docId) {
      return cronStore.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      cronStore.set(docId, data);
    },
    async fetchEdgar() {
      return null;
    },
    async fetchFmp() {
      return null;
    },
    async fetchYahoo() {
      return null;
    },
    async fetchTickerCik() {
      return '0001067983';
    },
    async fetchLatestFilingDate(cik) {
      checkedCiks.push(cik);
      return '2025-11-01';
    },
  };

  const cronRes = await runDailyFundamentalsRefresh(cronDeps, { delayMs: 0 });
  assert.equal(cronRes.totalTickers, 1);
  assert.equal(cronRes.unchanged, 1);
  assert.equal(cronRes.prewarmed, 0);
  assert.deepEqual(checkedCiks, ['0001067983']);
});

test('pickQuarterlyCashFlowPeriods prefers consecutive Yahoo fallback over sparse Q1-only EDGAR bars', () => {
  const sparseEdgar = [
    { label: 'Q1 22', value: 10 },
    { label: 'Q1 23', value: 12 },
    { label: 'Q1 24', value: 14 },
    { label: 'Q1 25', value: 16 },
  ];
  const consecutiveYahoo = [
    { label: 'Q1 2024', value: 14 },
    { label: 'Q2 2024', value: 15 },
    { label: 'Q3 2024', value: 16 },
    { label: 'Q4 2024', value: 18 },
  ];
  const consecutiveEdgar = [
    { label: 'Q1 24', value: 14 },
    { label: 'Q2 24', value: 15 },
    { label: 'Q3 24', value: 16 },
    { label: 'Q4 24', value: 18 },
  ];

  assert.equal(hasConsecutiveQuarters(sparseEdgar), false);
  assert.equal(hasConsecutiveQuarters(consecutiveYahoo), true);
  assert.equal(hasConsecutiveQuarters(consecutiveEdgar), true);

  assert.deepEqual(pickQuarterlyCashFlowPeriods(sparseEdgar, consecutiveYahoo), consecutiveYahoo);
  assert.deepEqual(pickQuarterlyCashFlowPeriods(consecutiveEdgar, consecutiveYahoo), consecutiveEdgar);
  assert.deepEqual(pickQuarterlyCashFlowPeriods(sparseEdgar, []), sparseEdgar);
  assert.deepEqual(pickQuarterlyCashFlowPeriods([], consecutiveYahoo), consecutiveYahoo);
});

test('getOrFetchStoredFundamentals auto-upgrades v1/unversioned EDGAR cached docs to v2, keeps v2 cached, and falls back to v1 on SEC outage', async () => {
  assert.equal(CURRENT_FUNDAMENTALS_PARSER_VERSION, 2);

  // 1. Unversioned EDGAR cached doc -> triggers re-fetch and persists v2
  const v1Unversioned = makeStored({
    ticker: 'GOOGL',
    source: 'edgar',
    parserVersion: undefined,
    cik: '0001652044',
    annuals: [
      makeAnnual(2022, { grossProfit: null }),
      makeAnnual(2023, { grossProfit: null }),
      makeAnnual(2024, { grossProfit: null }),
    ],
  });
  const v2Upgraded = makeStored({
    ticker: 'GOOGL',
    source: 'edgar',
    parserVersion: 2,
    cik: '0001652044',
    annuals: [
      makeAnnual(2022, { grossProfit: 150_000 }),
      makeAnnual(2023, { grossProfit: 170_000 }),
      makeAnnual(2024, { grossProfit: 200_000 }),
    ],
  });

  const store = new Map<string, StoredFundamentals>([['GOOGL', v1Unversioned]]);
  let edgarCalls = 0;
  let capturedCik: string | null | undefined = null;
  let saveCalls = 0;

  const deps: FundamentalsStoreDeps = {
    async getStored(docId) {
      return store.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      saveCalls += 1;
      store.set(docId, data);
    },
    async fetchEdgar(_ticker, opts) {
      edgarCalls += 1;
      capturedCik = opts?.cik;
      return v2Upgraded;
    },
    async fetchFmp() {
      throw new Error('should not call FMP');
    },
    async fetchYahoo() {
      throw new Error('should not call Yahoo');
    },
  };

  const upgraded = await getOrFetchStoredFundamentals(deps, 'GOOGL');
  assert.equal(edgarCalls, 1);
  assert.equal(capturedCik, '0001652044');
  assert.equal(saveCalls, 1);
  assert.deepEqual(upgraded, v2Upgraded);
  assert.equal(store.get('GOOGL')?.parserVersion, 2);

  // 2. Subsequent call on now-v2 doc returns straight from cache without upstream calls
  const cachedHit = await getOrFetchStoredFundamentals(deps, 'GOOGL');
  assert.equal(edgarCalls, 1);
  assert.equal(saveCalls, 1);
  assert.deepEqual(cachedHit, v2Upgraded);

  // 3. Explicit parserVersion: 1 when SEC has transient outage -> gracefully returns cached v1 without overwriting
  const v1Doc = makeStored({ ticker: 'AMZN', source: 'edgar', parserVersion: 1, cik: '0001018724' });
  const outageStore = new Map<string, StoredFundamentals>([['AMZN', v1Doc]]);
  let outageEdgarCalls = 0;
  let outageYahooCalls = 0;
  let outageSaveCalls = 0;

  const outageDeps: FundamentalsStoreDeps = {
    async getStored(docId) {
      return outageStore.get(docId) ?? null;
    },
    async saveStored(docId, data) {
      outageSaveCalls += 1;
      outageStore.set(docId, data);
    },
    async fetchEdgar() {
      outageEdgarCalls += 1;
      return null;
    },
    async fetchFmp() {
      return null;
    },
    async fetchYahoo() {
      outageYahooCalls += 1;
      return makeStored({ ticker: 'AMZN', source: 'yahoo', cik: null });
    },
  };

  const fallback = await getOrFetchStoredFundamentals(outageDeps, 'AMZN');
  assert.equal(outageEdgarCalls, 1);
  assert.equal(outageYahooCalls, 0);
  assert.equal(outageSaveCalls, 0);
  assert.deepEqual(fallback, v1Doc);
});

test('storedToStockDetailPeriods maps extended annual/quarterly series, normalizeFundamentalsCurrency scales quarterly monetary metrics only, and pickPreferredPeriods handles < 4 period fallback', async () => {
  const stored = makeStored({
    ticker: 'TSM',
    reportedCurrency: 'TWD',
    annuals: [
      makeAnnual(2023, {
        operatingIncome: 1_000,
        eps: 30,
        dilutedShares: 500,
        stockBasedCompensation: 50,
      }),
      makeAnnual(2024, {
        operatingIncome: 1_200,
        eps: 36,
        dilutedShares: 495,
        stockBasedCompensation: null,
      }),
    ],
    quarterlies: [
      makeQuarterly('Q1 24', '2024-03-31', {
        operatingIncome: 280,
        eps: 8.5,
        dilutedShares: 498,
        stockBasedCompensation: 12,
      }),
      makeQuarterly('Q2 24', '2024-06-30', {
        operatingIncome: 310,
        eps: null,
        dilutedShares: 496,
        stockBasedCompensation: 15,
      }),
    ],
  });

  const periods = storedToStockDetailPeriods(stored);
  assert.deepEqual(periods.annualOperatingIncome, [
    { label: 'FY2023', value: 1_000 },
    { label: 'FY2024', value: 1_200 },
  ]);
  assert.deepEqual(periods.annualEps, [
    { label: 'FY2023', value: 30 },
    { label: 'FY2024', value: 36 },
  ]);
  assert.deepEqual(periods.annualDilutedShares, [
    { label: 'FY2023', value: 500 },
    { label: 'FY2024', value: 495 },
  ]);
  assert.deepEqual(periods.annualStockBasedCompensation, [{ label: 'FY2023', value: 50 }]);

  assert.deepEqual(periods.quarterlyOperatingIncome, [
    { label: 'Q1 24', value: 280 },
    { label: 'Q2 24', value: 310 },
  ]);
  assert.deepEqual(periods.quarterlyEps, [{ label: 'Q1 24', value: 8.5 }]);
  assert.deepEqual(periods.quarterlyDilutedShares, [
    { label: 'Q1 24', value: 498 },
    { label: 'Q2 24', value: 496 },
  ]);
  assert.deepEqual(periods.quarterlyStockBasedCompensation, [
    { label: 'Q1 24', value: 12 },
    { label: 'Q2 24', value: 15 },
  ]);

  // FX normalization scales quarterly operatingIncome, eps, stockBasedCompensation — NOT dilutedShares
  const fxRate = 0.03;
  const normalized = await normalizeFundamentalsCurrency(
    stored,
    'USD',
    1_000_000,
    200,
    async () => fxRate,
  );
  assert.ok(Math.abs((normalized.quarterlies[0].operatingIncome ?? 0) - 280 * fxRate) < 1e-6);
  assert.ok(Math.abs((normalized.quarterlies[0].eps ?? 0) - 8.5 * fxRate) < 1e-6);
  assert.ok(Math.abs((normalized.quarterlies[0].stockBasedCompensation ?? 0) - 12 * fxRate) < 1e-6);
  assert.equal(normalized.quarterlies[0].dilutedShares, 498);
  assert.equal(normalized.quarterlies[1].eps, null);

  // pickPreferredPeriods
  const p2 = [
    { label: 'FY2023', value: 10 },
    { label: 'FY2024', value: 12 },
  ];
  const p3 = [
    { label: 'FY2022', value: 8 },
    { label: 'FY2023', value: 10 },
    { label: 'FY2024', value: 12 },
  ];
  const p4 = [
    { label: 'FY2021', value: 6 },
    { label: 'FY2022', value: 8 },
    { label: 'FY2023', value: 10 },
    { label: 'FY2024', value: 12 },
  ];
  const p5 = [
    { label: 'FY2020', value: 5 },
    ...p4,
  ];

  assert.deepEqual(pickPreferredPeriods(undefined, p4), p4);
  assert.deepEqual(pickPreferredPeriods([], p4), p4);
  assert.deepEqual(pickPreferredPeriods(p2, p4), p4); // primary < 4 and fallback has more -> fallback
  assert.deepEqual(pickPreferredPeriods(p3, p3), p3); // primary < 4 but fallback not larger -> primary
  assert.deepEqual(pickPreferredPeriods(p3, p2), p3); // primary larger -> primary
  assert.deepEqual(pickPreferredPeriods(p4, p5), p4); // primary >= 4 -> primary
});

test('filterYahooFtsByCurrency prevents unconverted foreign Yahoo FTS rows from mixing into converted USD payloads and aligns mismatch fallbacks with reportedCurrency', () => {
  const rows = [
    { date: '2023-12-31', currencyCode: 'TWD', totalRevenue: 2_161_736_000_000 },
    { date: '2024-12-31', currencyCode: 'twd', totalRevenue: 2_894_308_000_000 },
    { date: '2024-12-31', currencyCode: 'USD', totalRevenue: 90_000_000_000 },
    { date: '2024-12-31', totalRevenue: 88_000_000_000 }, // missing currencyCode
  ];

  // Converted ADR (reportedCurrency='TWD' !== quoteCurrency='USD', activeStatementCurrency='USD'):
  // requireExplicitCurrency=true filters out raw TWD rows AND missing-currency rows
  const convertedUsdRows = filterYahooFtsByCurrency(rows, 'USD', true);
  assert.deepEqual(convertedUsdRows, [rows[2]]);

  // FX-failed ADR (currencyMismatch=true, activeStatementCurrency=reportedCurrency='TWD'):
  // requireExplicitCurrency=true keeps only explicit TWD rows (case-insensitive) and rejects USD / unlabelled rows
  const mismatchTwdRows = filterYahooFtsByCurrency(rows, 'TWD', true);
  assert.deepEqual(mismatchTwdRows, [rows[0], rows[1]]);

  // Same-currency US stock (reportedCurrency === quoteCurrency === 'USD'):
  // requireExplicitCurrency=false keeps explicit USD rows AND unlabelled rows, while still rejecting foreign TWD rows
  const domesticUsdRows = filterYahooFtsByCurrency(rows, 'USD', false);
  assert.deepEqual(domesticUsdRows, [rows[2], rows[3]]);
});
