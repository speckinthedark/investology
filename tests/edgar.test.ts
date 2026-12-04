import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEdgarCompanyFacts,
  extractLatestFilingDateFromSubmissions,
  fetchTickerCik,
  fetchLatestFilingDate,
  fetchEdgarFundamentals,
} from '../server/edgar.ts';

function makeFact(overrides: {
  start?: string;
  end: string;
  val: number;
  form: string;
  filed: string;
  fy?: number;
  fp?: string;
}) {
  return {
    accn: '0000000000-00-000000',
    fy: overrides.fy ?? Number(overrides.end.slice(0, 4)),
    fp: overrides.fp ?? (overrides.form.startsWith('10-Q') ? 'Q1' : 'FY'),
    ...overrides,
  };
}

test('parseEdgarCompanyFacts filters annual 330-400d durations, buckets by end date (not entry.fy), prefers latest filed restatement, and merges tag transitions', () => {
  const rawFacts = {
    cik: 320193,
    entityName: 'Example Corp',
    facts: {
      'us-gaap': {
        SalesRevenueNet: {
          units: {
            USD: [
              // Older year using legacy revenue tag
              makeFact({
                start: '2021-01-01',
                end: '2021-12-31',
                val: 80_000_000_000,
                form: '10-K',
                filed: '2022-02-15',
                fy: 2021,
              }),
            ],
          },
        },
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              // 90-day quarterly entry erroneously inside a 10-K -> MUST be ignored for annuals
              makeFact({
                start: '2024-10-01',
                end: '2024-12-31',
                val: 35_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
                fy: 2024,
              }),
              // Comparative 2022 row inside 2024 10-K carrying fy: 2024 -> MUST bucket to 2022!
              makeFact({
                start: '2022-01-01',
                end: '2022-12-31',
                val: 90_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
                fy: 2024,
              }),
              // Original 2023 10-K filing
              makeFact({
                start: '2023-01-01',
                end: '2023-12-31',
                val: 100_000_000_000,
                form: '10-K',
                filed: '2024-02-18',
                fy: 2023,
              }),
              // Restated comparative 2023 row inside 2024 10-K carrying fy: 2024 -> MUST overwrite 2023 (NOT 2024!)
              makeFact({
                start: '2023-01-01',
                end: '2023-12-31',
                val: 102_500_000_000,
                form: '10-K',
                filed: '2025-02-20',
                fy: 2024,
              }),
              // FY2024 row
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 120_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
                fy: 2024,
              }),
            ],
          },
        },
        GrossProfit: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 72_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        OperatingIncomeLoss: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 40_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        NetIncomeLoss: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 30_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
              // Amended 10-K/A with newer filed date -> MUST win
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 31_200_000_000,
                form: '10-K/A',
                filed: '2025-03-10',
              }),
            ],
          },
        },
        EarningsPerShareDiluted: {
          units: {
            'USD/shares': [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 6.24,
                form: '10-K/A',
                filed: '2025-03-10',
              }),
            ],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 45_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        NetCashProvidedByUsedInInvestingActivities: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: -15_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        NetCashProvidedByUsedInFinancingActivities: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: -20_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 10_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        ShareBasedCompensation: {
          units: {
            USD: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 4_500_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        CashAndCashEquivalentsAtCarryingValue: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 18_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        ShortTermInvestments: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 7_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        LongTermDebtNoncurrent: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 12_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        LongTermDebtCurrent: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 3_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        Assets: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 200_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        Liabilities: {
          units: {
            USD: [
              makeFact({
                end: '2024-12-31',
                val: 80_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 5_000_000_000,
                form: '10-K',
                filed: '2025-02-20',
              }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'EXMP');
  assert.ok(parsed);
  assert.equal(parsed.ticker, 'EXMP');
  assert.equal(parsed.source, 'edgar');
  assert.equal(parsed.reportedCurrency, 'USD');
  assert.equal(parsed.latestFilingDate, '2025-03-10');

  assert.deepEqual(
    parsed.annuals.map((a) => a.fiscalYear),
    [2021, 2022, 2023, 2024],
  );

  const fy21 = parsed.annuals[0];
  const fy22 = parsed.annuals[1];
  const fy23 = parsed.annuals[2];
  const fy24 = parsed.annuals[3];

  assert.equal(fy21.revenue, 80_000_000_000);
  assert.equal(fy22.revenue, 90_000_000_000);
  assert.equal(fy23.revenue, 102_500_000_000);
  assert.equal(fy24.revenue, 120_000_000_000);
  assert.equal(fy24.grossProfit, 72_000_000_000);
  assert.equal(fy24.operatingIncome, 40_000_000_000);
  assert.equal(fy24.netIncome, 31_200_000_000);
  assert.equal(fy24.eps, 6.24);
  assert.equal(fy24.operatingCashFlow, 45_000_000_000);
  assert.equal(fy24.investingCashFlow, -15_000_000_000);
  assert.equal(fy24.financingCashFlow, -20_000_000_000);
  assert.equal(fy24.capex, 10_000_000_000);
  assert.equal(fy24.freeCashFlow, 35_000_000_000);
  assert.equal(fy24.stockBasedCompensation, 4_500_000_000);
  assert.equal(fy24.cashAndEquivalents, 25_000_000_000);
  assert.equal(fy24.totalDebt, 15_000_000_000);
  assert.equal(fy24.totalAssets, 200_000_000_000);
  assert.equal(fy24.totalLiabilities, 80_000_000_000);
  assert.equal(fy24.dilutedShares, 5_000_000_000);
});

test('parseEdgarCompanyFacts extracts standalone 70-115d 10-Q quarters and excludes 6M/9M YTD cumulative rows', () => {
  const rawFacts = {
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              // Q1 standalone (90d)
              makeFact({
                start: '2025-01-01',
                end: '2025-03-31',
                val: 10_000_000_000,
                form: '10-Q',
                filed: '2025-05-01',
                fp: 'Q1',
              }),
              // Q2 standalone (91d)
              makeFact({
                start: '2025-04-01',
                end: '2025-06-30',
                val: 11_000_000_000,
                form: '10-Q',
                filed: '2025-08-01',
                fp: 'Q2',
              }),
              // Q2 6M YTD (~181d) -> MUST be excluded!
              makeFact({
                start: '2025-01-01',
                end: '2025-06-30',
                val: 21_000_000_000,
                form: '10-Q',
                filed: '2025-08-01',
                fp: 'Q2',
              }),
              // Q2 amended standalone -> MUST win over original Q2
              makeFact({
                start: '2025-04-01',
                end: '2025-06-30',
                val: 11_250_000_000,
                form: '10-Q/A',
                filed: '2025-08-15',
                fp: 'Q2',
              }),
              // Q3 standalone (92d)
              makeFact({
                start: '2025-07-01',
                end: '2025-09-30',
                val: 12_000_000_000,
                form: '10-Q',
                filed: '2025-11-01',
                fp: 'Q3',
              }),
              // Q3 9M YTD (~273d) -> MUST be excluded!
              makeFact({
                start: '2025-01-01',
                end: '2025-09-30',
                val: 33_250_000_000,
                form: '10-Q',
                filed: '2025-11-01',
                fp: 'Q3',
              }),
            ],
          },
        },
        Assets: {
          units: {
            USD: [
              makeFact({
                end: '2025-09-30',
                val: 95_000_000_000,
                form: '10-Q',
                filed: '2025-11-01',
              }),
            ],
          },
        },
        CashAndCashEquivalentsAtCarryingValue: {
          units: {
            USD: [
              makeFact({
                end: '2025-09-30',
                val: 14_000_000_000,
                form: '10-Q',
                filed: '2025-11-01',
              }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'QCORP');
  assert.ok(parsed);
  assert.equal(parsed.quarterlies.length, 3);
  assert.deepEqual(
    parsed.quarterlies.map((q) => ({ label: q.label, date: q.date, revenue: q.revenue })),
    [
      { label: 'Q1 25', date: '2025-03-31', revenue: 10_000_000_000 },
      { label: 'Q2 25', date: '2025-06-30', revenue: 11_250_000_000 },
      { label: 'Q3 25', date: '2025-09-30', revenue: 12_000_000_000 },
    ],
  );
  assert.equal(parsed.quarterlies[2].totalAssets, 95_000_000_000);
  assert.equal(parsed.quarterlies[2].cashAndEquivalents, 14_000_000_000);
});

test('parseEdgarCompanyFacts preserves 52/53-week quarter-end spillovers (Apr/Jul/Oct/Jan 1-10) without bucket collision', () => {
  const rawFacts = {
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              // AMD FY2023 Q1 ended 2023-04-01 (Apr 1 spillover -> Q1 23)
              makeFact({
                start: '2023-01-01',
                end: '2023-04-01',
                val: 5_353_000_000,
                form: '10-Q',
                filed: '2023-05-03',
                fp: 'Q1',
              }),
              // AMD FY2023 Q2 ended 2023-07-01 (Jul 1 spillover -> Q2 23, must NOT collide with Q3!)
              makeFact({
                start: '2023-04-02',
                end: '2023-07-01',
                val: 5_359_000_000,
                form: '10-Q',
                filed: '2023-08-02',
                fp: 'Q2',
              }),
              // AMD FY2023 Q3 ended 2023-09-30 (-> Q3 23)
              makeFact({
                start: '2023-07-02',
                end: '2023-09-30',
                val: 5_800_000_000,
                form: '10-Q',
                filed: '2023-11-01',
                fp: 'Q3',
              }),
              // Oct 1-10 spillover -> Q3 of that year
              makeFact({
                start: '2024-07-01',
                end: '2024-10-05',
                val: 6_819_000_000,
                form: '10-Q',
                filed: '2024-11-02',
                fp: 'Q3',
              }),
              // Jan 1-10 spillover -> Q4 of prior year
              makeFact({
                start: '2024-10-06',
                end: '2025-01-04',
                val: 7_658_000_000,
                form: '10-Q',
                filed: '2025-02-05',
                fp: 'Q4',
              }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'AMD');
  assert.ok(parsed);
  assert.deepEqual(
    parsed.quarterlies.map((q) => ({ label: q.label, date: q.date, revenue: q.revenue })),
    [
      { label: 'Q1 23', date: '2023-04-01', revenue: 5_353_000_000 },
      { label: 'Q2 23', date: '2023-07-01', revenue: 5_359_000_000 },
      { label: 'Q3 23', date: '2023-09-30', revenue: 5_800_000_000 },
      { label: 'Q3 24', date: '2024-10-05', revenue: 6_819_000_000 },
      { label: 'Q4 24', date: '2025-01-04', revenue: 7_658_000_000 },
    ],
  );
});

test('parseEdgarCompanyFacts supports ifrs-full tags and non-USD EUR units for foreign 20-F ADRs', () => {
  const rawFacts = {
    facts: {
      'ifrs-full': {
        Revenue: {
          units: {
            EUR: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 28_263_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        GrossProfit: {
          units: {
            EUR: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 14_500_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        ProfitLossFromOperatingActivities: {
          units: {
            EUR: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 9_000_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        ProfitLoss: {
          units: {
            EUR: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 7_572_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        DilutedEarningsLossPerShare: {
          units: {
            'EUR/shares': [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 19.24,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        CashFlowsFromUsedInOperatingActivities: {
          units: {
            EUR: [
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: 11_167_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: {
          units: {
            EUR: [
              // IFRS often reports capex as negative cash outflow; capex should be positive magnitude and FCF = OCF - |capex|
              makeFact({
                start: '2024-01-01',
                end: '2024-12-31',
                val: -2_083_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        CashAndCashEquivalents: {
          units: {
            EUR: [
              makeFact({
                end: '2024-12-31',
                val: 12_740_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        Borrowings: {
          units: {
            EUR: [
              makeFact({
                end: '2024-12-31',
                val: 4_600_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        Assets: {
          units: {
            EUR: [
              makeFact({
                end: '2024-12-31',
                val: 48_500_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
        Liabilities: {
          units: {
            EUR: [
              makeFact({
                end: '2024-12-31',
                val: 30_000_000_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
      },
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: {
            shares: [
              makeFact({
                end: '2024-12-31',
                val: 393_500_000,
                form: '20-F',
                filed: '2025-03-05',
              }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'ASML');
  assert.ok(parsed);
  assert.equal(parsed.reportedCurrency, 'EUR');
  assert.equal(parsed.annuals.length, 1);

  const fy24 = parsed.annuals[0];
  assert.equal(fy24.fiscalYear, 2024);
  assert.equal(fy24.revenue, 28_263_000_000);
  assert.equal(fy24.operatingIncome, 9_000_000_000);
  assert.equal(fy24.netIncome, 7_572_000_000);
  assert.equal(fy24.eps, 19.24);
  assert.equal(fy24.operatingCashFlow, 11_167_000_000);
  assert.equal(fy24.capex, 2_083_000_000);
  assert.equal(fy24.freeCashFlow, 11_167_000_000 - 2_083_000_000);
  assert.equal(fy24.cashAndEquivalents, 12_740_000_000);
  assert.equal(fy24.totalDebt, 4_600_000_000);
  assert.equal(fy24.dilutedShares, 393_500_000);
});

test('parseEdgarCompanyFacts caps annuals to latest 15 years and quarterlies to latest 20 quarters ascending', () => {
  const annualFacts = [];
  for (let year = 2008; year <= 2025; year += 1) {
    annualFacts.push(
      makeFact({
        start: `${year}-01-01`,
        end: `${year}-12-31`,
        val: year * 1_000_000,
        form: '10-K',
        filed: `${year + 1}-02-15`,
      }),
    );
  }

  const quarterlyFacts = [];
  for (let year = 2020; year <= 2025; year += 1) {
    const quarters: [string, string][] = [
      [`${year}-01-01`, `${year}-03-31`],
      [`${year}-04-01`, `${year}-06-30`],
      [`${year}-07-01`, `${year}-09-30`],
      [`${year}-10-01`, `${year}-12-31`],
    ];
    for (const [start, end] of quarters) {
      quarterlyFacts.push(
        makeFact({
          start,
          end,
          val: 500_000_000,
          form: '10-Q',
          filed: `${year}-11-01`,
        }),
      );
    }
  }

  const parsed = parseEdgarCompanyFacts(
    {
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [...annualFacts, ...quarterlyFacts],
            },
          },
        },
      },
    },
    'LONG',
  );

  assert.ok(parsed);
  assert.equal(parsed.annuals.length, 15);
  assert.equal(parsed.annuals[0].fiscalYear, 2011);
  assert.equal(parsed.annuals[14].fiscalYear, 2025);

  assert.equal(parsed.quarterlies.length, 20);
  assert.equal(parsed.quarterlies[0].date, '2021-03-31');
  assert.equal(parsed.quarterlies[19].date, '2025-12-31');
});

test('extractLatestFilingDateFromSubmissions returns newest 10-K/10-K/A/20-F/10-Q filingDate and ignores 8-K and Form 4', () => {
  const submissions = {
    filings: {
      recent: {
        form: ['8-K', '4', '10-Q', '10-K/A', '20-F', '10-K'],
        filingDate: [
          '2025-12-01', // 8-K -> ignore
          '2025-11-28', // Form 4 -> ignore
          '2025-10-30', // 10-Q -> newest allowed!
          '2025-03-15',
          '2024-03-01',
          '2025-02-20',
        ],
      },
    },
  };

  assert.equal(extractLatestFilingDateFromSubmissions(submissions), '2025-10-30');
  assert.equal(extractLatestFilingDateFromSubmissions({ filings: { recent: { form: ['8-K'], filingDate: ['2025-12-01'] } } }), null);
  assert.equal(extractLatestFilingDateFromSubmissions(null), null);
});

test('fetchTickerCik normalizes BRK-B / BRK.B, sends custom SEC User-Agent, and caches per fetchImpl', async () => {
  let calls = 0;
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    capturedUrl = String(input);
    capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
    return new Response(
      JSON.stringify({
        '0': { cik_str: 1067983, ticker: 'BRK-B', title: 'BERKSHIRE HATHAWAY INC' },
        '1': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const [cikDot, cikDash, cikSlash] = await Promise.all([
    fetchTickerCik('BRK.B', fakeFetch),
    fetchTickerCik('brk-b', fakeFetch),
    fetchTickerCik('BRK/B', fakeFetch),
  ]);

  assert.equal(cikDot, '0001067983');
  assert.equal(cikDash, '0001067983');
  assert.equal(cikSlash, '0001067983');
  assert.equal(calls, 1, 'concurrent calls should share one in-flight fetch');
  assert.equal(capturedUrl, 'https://www.sec.gov/files/company_tickers.json');
  assert.ok(capturedHeaders['user-agent']?.includes('StockPulseTracker') || Boolean(process.env.SEC_USER_AGENT));
  assert.equal(capturedHeaders['accept-encoding'], 'gzip');

  // Subsequent lookup uses cached map
  const aaplCik = await fetchTickerCik('AAPL', fakeFetch);
  assert.equal(aaplCik, '0000320193');
  assert.equal(calls, 1);

  const missing = await fetchTickerCik('UNKNOWN_XYZ', fakeFetch);
  assert.equal(missing, null);
});

test('fetchLatestFilingDate and fetchEdgarFundamentals fetch SEC endpoints with padded CIK', async () => {
  const urls: string[] = [];

  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('company_tickers.json')) {
      return new Response(
        JSON.stringify({ '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' } }),
        { status: 200 },
      );
    }
    if (url.includes('/submissions/CIK0000320193.json')) {
      return new Response(
        JSON.stringify({
          filings: {
            recent: {
              form: ['8-K', '10-K'],
              filingDate: ['2025-11-15', '2025-11-01'],
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('/companyfacts/CIK0000320193.json')) {
      return new Response(
        JSON.stringify({
          facts: {
            'us-gaap': {
              Revenues: {
                units: {
                  USD: [
                    makeFact({
                      start: '2024-09-29',
                      end: '2025-09-27',
                      val: 410_000_000_000,
                      form: '10-K',
                      filed: '2025-11-01',
                    }),
                  ],
                },
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  const latest = await fetchLatestFilingDate('320193', fakeFetch);
  assert.equal(latest, '2025-11-01');

  const fundamentals = await fetchEdgarFundamentals('aapl', { fetchImpl: fakeFetch });
  assert.ok(fundamentals);
  assert.equal(fundamentals.ticker, 'AAPL');
  assert.equal(fundamentals.cik, '0000320193');
  assert.equal(fundamentals.source, 'edgar');
  assert.equal(fundamentals.latestFilingDate, '2025-11-01');
  assert.equal(fundamentals.annuals.length, 1);
  assert.equal(fundamentals.annuals[0].revenue, 410_000_000_000);
  assert.ok(!Number.isNaN(Date.parse(fundamentals.refreshedAt)));
  assert.ok(urls.includes('https://data.sec.gov/submissions/CIK0000320193.json'));
  assert.ok(urls.includes('https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json'));
});

test('parseEdgarCompanyFacts derives standalone Q2/Q3/Q4 cash flows from 10-Q YTD cumulative facts and 10-K annuals sharing fiscal-year start', () => {
  const rawFacts = {
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              // Standalone Q1/Q2/Q3 + 9M YTD + Annual 10-K
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 20_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 22_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 25_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 67_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 95_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        NetIncomeLoss: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 4_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 4_500, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 5_500, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              // No 9M YTD net income: Q4 should still derive from Annual - (Q1+Q2+Q3)
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 20_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              // Prior-year orphan 6M YTD with no 2023 Q1 3M -> must NOT subtract 2024 Q1 or leak raw 6M
              makeFact({ start: '2023-01-01', end: '2023-06-30', val: 19_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              // FY2024: Q1 (3M), Q2 (6M YTD), Q3 (9M YTD), FY (12M 10-K)
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 10_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-01-01', end: '2024-06-30', val: 22_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 37_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 55_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        NetCashProvidedByUsedInInvestingActivities: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: -3_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-01-01', end: '2024-06-30', val: -7_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: -12_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: -18_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        NetCashProvidedByUsedInFinancingActivities: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: -2_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-01-01', end: '2024-06-30', val: -5_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: -9_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: -14_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 2_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-01-01', end: '2024-06-30', val: 5_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 8_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 12_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        Assets: {
          units: {
            USD: [
              makeFact({ end: '2024-12-31', val: 150_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'YTDCF');
  assert.ok(parsed);
  assert.equal(parsed.quarterlies.length, 4);

  assert.deepEqual(
    parsed.quarterlies.map((q) => ({
      label: q.label,
      date: q.date,
      revenue: q.revenue,
      netIncome: q.netIncome,
      ocf: q.operatingCashFlow,
      icf: q.investingCashFlow,
      fin: q.financingCashFlow,
      fcf: q.freeCashFlow,
    })),
    [
      { label: 'Q1 24', date: '2024-03-31', revenue: 20_000, netIncome: 4_000, ocf: 10_000, icf: -3_000, fin: -2_000, fcf: 8_000 },
      { label: 'Q2 24', date: '2024-06-30', revenue: 22_000, netIncome: 4_500, ocf: 12_000, icf: -4_000, fin: -3_000, fcf: 9_000 },
      { label: 'Q3 24', date: '2024-09-30', revenue: 25_000, netIncome: 5_500, ocf: 15_000, icf: -5_000, fin: -4_000, fcf: 12_000 },
      { label: 'Q4 24', date: '2024-12-31', revenue: 28_000, netIncome: 6_000, ocf: 18_000, icf: -6_000, fin: -5_000, fcf: 14_000 },
    ],
  );
  // Derived Q4 also picks up year-end balance sheet from 10-K
  assert.equal(parsed.quarterlies[3].totalAssets, 150_000);
});

test('fetchEdgarFundamentals normalizes slash tickers like BRK/B to BRK-B', async () => {
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('company_tickers.json')) {
      return new Response(
        JSON.stringify({ '0': { cik_str: 1067983, ticker: 'BRK-B', title: 'BERKSHIRE HATHAWAY INC' } }),
        { status: 200 },
      );
    }
    if (url.includes('/companyfacts/CIK0001067983.json')) {
      return new Response(
        JSON.stringify({
          facts: {
            'us-gaap': {
              Revenues: {
                units: {
                  USD: [
                    makeFact({
                      start: '2024-01-01',
                      end: '2024-12-31',
                      val: 370_000_000_000,
                      form: '10-K',
                      filed: '2025-02-24',
                    }),
                  ],
                },
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  const fundamentals = await fetchEdgarFundamentals('brk/b', { fetchImpl: fakeFetch });
  assert.ok(fundamentals);
  assert.equal(fundamentals.ticker, 'BRK-B');
  assert.equal(fundamentals.cik, '0001067983');
});

test('parseEdgarCompanyFacts derives missing grossProfit from Revenue - CostOfRevenue across annuals and quarters, preserves direct GrossProfit, skips negative costOfRevenue, and sets parserVersion = 2', () => {
  const rawFacts = {
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              // Annuals
              makeFact({ start: '2022-01-01', end: '2022-12-31', val: 100_000, form: '10-K', filed: '2023-02-15' }),
              makeFact({ start: '2023-01-01', end: '2023-12-31', val: 120_000, form: '10-K', filed: '2024-02-15' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 150_000, form: '10-K', filed: '2025-02-15' }),
              makeFact({ start: '2025-01-01', end: '2025-12-31', val: 160_000, form: '10-K', filed: '2026-02-15' }),
              // FY2024 Quarters + 9M YTD
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 30_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 35_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 40_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 105_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
            ],
          },
        },
        CostOfGoodsAndServicesSold: {
          units: {
            USD: [
              // FY2022 uses CostOfGoodsAndServicesSold
              makeFact({ start: '2022-01-01', end: '2022-12-31', val: 40_000, form: '10-K', filed: '2023-02-15' }),
            ],
          },
        },
        CostOfRevenue: {
          units: {
            USD: [
              makeFact({ start: '2023-01-01', end: '2023-12-31', val: 50_000, form: '10-K', filed: '2024-02-15' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 60_000, form: '10-K', filed: '2025-02-15' }),
              // Negative costOfRevenue should NOT be derived
              makeFact({ start: '2025-01-01', end: '2025-12-31', val: -5_000, form: '10-K', filed: '2026-02-15' }),
              // FY2024 Quarters + 9M YTD
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 12_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 14_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 16_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 42_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
            ],
          },
        },
        GrossProfit: {
          units: {
            USD: [
              // Direct GrossProfit for FY2023 and Q2 2024 MUST be preserved verbatim
              makeFact({ start: '2023-01-01', end: '2023-12-31', val: 75_000, form: '10-K', filed: '2024-02-15' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 21_500, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'GOOGL');
  assert.ok(parsed);
  assert.equal(parsed.parserVersion, 2);

  assert.deepEqual(
    parsed.annuals.map((a) => ({ fy: a.fiscalYear, grossProfit: a.grossProfit })),
    [
      { fy: 2022, grossProfit: 60_000 },
      { fy: 2023, grossProfit: 75_000 },
      { fy: 2024, grossProfit: 90_000 },
      { fy: 2025, grossProfit: null },
    ],
  );

  assert.deepEqual(
    parsed.quarterlies.map((q) => ({ label: q.label, grossProfit: q.grossProfit })),
    [
      { label: 'Q1 24', grossProfit: 18_000 },
      { label: 'Q2 24', grossProfit: 21_500 },
      { label: 'Q3 24', grossProfit: 24_000 },
      { label: 'Q4 24', grossProfit: 27_000 },
    ],
  );
});

test('parseEdgarCompanyFacts extracts quarterly operatingIncome (Q1-Q3 + derived Q4), standalone eps, dilutedShares, and YTD-differenced stockBasedCompensation', () => {
  const rawFacts = {
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 20_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 22_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 25_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 67_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 100_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        OperatingIncomeLoss: {
          units: {
            USD: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 8_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 9_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 11_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 28_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 40_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        EarningsPerShareDiluted: {
          units: {
            'USD/shares': [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 1.1, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 1.25, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-07-01', end: '2024-09-30', val: 1.5, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              // 9M YTD & Annual EPS must NOT be differenced into Q4 EPS
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 3.85, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 5.4, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 1_000_000, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-04-01', end: '2024-06-30', val: 990_000, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
            ],
          },
        },
        ShareBasedCompensation: {
          units: {
            USD: [
              // YTD-cumulative on cash flow statements: Q1 3M, Q2 6M, Q3 9M, FY 12M
              makeFact({ start: '2024-01-01', end: '2024-03-31', val: 1_500, form: '10-Q', filed: '2024-05-01', fp: 'Q1' }),
              makeFact({ start: '2024-01-01', end: '2024-06-30', val: 3_300, form: '10-Q', filed: '2024-08-01', fp: 'Q2' }),
              makeFact({ start: '2024-01-01', end: '2024-09-30', val: 5_500, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ start: '2024-01-01', end: '2024-12-31', val: 8_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
      },
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: {
            shares: [
              makeFact({ end: '2024-10-15', val: 980_000, form: '10-Q', filed: '2024-11-01', fp: 'Q3' }),
              makeFact({ end: '2025-01-20', val: 970_000, form: '10-K', filed: '2025-02-20', fp: 'FY' }),
            ],
          },
        },
      },
    },
  };

  const parsed = parseEdgarCompanyFacts(rawFacts, 'QMET');
  assert.ok(parsed);
  assert.equal(parsed.quarterlies.length, 4);

  assert.deepEqual(
    parsed.quarterlies.map((q) => ({
      label: q.label,
      operatingIncome: q.operatingIncome,
      eps: q.eps,
      dilutedShares: q.dilutedShares,
      stockBasedCompensation: q.stockBasedCompensation,
    })),
    [
      { label: 'Q1 24', operatingIncome: 8_000, eps: 1.1, dilutedShares: 1_000_000, stockBasedCompensation: 1_500 },
      { label: 'Q2 24', operatingIncome: 9_000, eps: 1.25, dilutedShares: 990_000, stockBasedCompensation: 1_800 },
      { label: 'Q3 24', operatingIncome: 11_000, eps: 1.5, dilutedShares: 980_000, stockBasedCompensation: 2_200 },
      { label: 'Q4 24', operatingIncome: 12_000, eps: null, dilutedShares: 970_000, stockBasedCompensation: 2_500 },
    ],
  );
});
