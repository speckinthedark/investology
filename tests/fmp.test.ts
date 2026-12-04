import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchFmpFundamentals } from '../server/fmp.ts';

test('fetchFmpFundamentals parses /stable/ annual and quarterly statements (limit=5) sorted ascending with source fmp', async () => {
  const requestedUrls: string[] = [];

  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    const parsedUrl = new URL(url);
    const period = parsedUrl.searchParams.get('period');
    assert.equal(parsedUrl.searchParams.get('limit'), '5');
    assert.equal(parsedUrl.searchParams.get('symbol'), 'NVDA');
    assert.equal(parsedUrl.searchParams.get('apikey'), 'test-key-123');

    if (parsedUrl.pathname === '/stable/income-statement' && period === 'annual') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-01-26',
            fiscalYear: '2025',
            period: 'FY',
            reportedCurrency: 'USD',
            filingDate: '2025-02-26',
            revenue: 130_497_000_000,
            grossProfit: 97_858_000_000,
            operatingIncome: 81_453_000_000,
            netIncome: 72_880_000_000,
            epsDiluted: 2.94,
            weightedAverageShsOutDil: 24_804_000_000,
          },
          {
            date: '2024-01-28',
            fiscalYear: '2024',
            period: 'FY',
            reportedCurrency: 'USD',
            filingDate: '2024-02-21',
            revenue: 60_922_000_000,
            grossProfit: 44_301_000_000,
            operatingIncome: 32_972_000_000,
            netIncome: 29_760_000_000,
            epsDiluted: 1.19,
            weightedAverageShsOutDil: 24_940_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    if (parsedUrl.pathname === '/stable/balance-sheet-statement' && period === 'annual') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-01-26',
            reportedCurrency: 'USD',
            cashAndShortTermInvestments: 43_210_000_000,
            totalDebt: 10_270_000_000,
            totalAssets: 111_601_000_000,
            totalLiabilities: 32_274_000_000,
          },
          {
            date: '2024-01-28',
            reportedCurrency: 'USD',
            cashAndShortTermInvestments: 25_984_000_000,
            totalDebt: 11_056_000_000,
            totalAssets: 65_728_000_000,
            totalLiabilities: 22_750_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    if (parsedUrl.pathname === '/stable/cash-flow-statement' && period === 'annual') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-01-26',
            reportedCurrency: 'USD',
            operatingCashFlow: 64_089_000_000,
            netCashProvidedByInvestingActivities: -20_421_000_000,
            netCashProvidedByFinancingActivities: -42_359_000_000,
            capitalExpenditure: -3_236_000_000,
            freeCashFlow: 60_853_000_000,
            stockBasedCompensation: 4_737_000_000,
          },
          {
            date: '2024-01-28',
            reportedCurrency: 'USD',
            operatingCashFlow: 28_090_000_000,
            netCashProvidedByInvestingActivities: -10_566_000_000,
            netCashProvidedByFinancingActivities: -13_633_000_000,
            capitalExpenditure: -1_069_000_000,
            stockBasedCompensation: 3_549_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    if (parsedUrl.pathname === '/stable/income-statement' && period === 'quarter') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-07-27',
            period: 'Q2',
            reportedCurrency: 'USD',
            filingDate: '2025-08-27',
            revenue: 46_700_000_000,
            grossProfit: 34_000_000_000,
            netIncome: 25_000_000_000,
          },
          {
            date: '2025-04-27',
            period: 'Q1',
            reportedCurrency: 'USD',
            filingDate: '2025-05-28',
            revenue: 44_062_000_000,
            grossProfit: 26_700_000_000,
            netIncome: 18_775_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    if (parsedUrl.pathname === '/stable/balance-sheet-statement' && period === 'quarter') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-07-27',
            cashAndShortTermInvestments: 50_000_000_000,
            totalDebt: 10_000_000_000,
            totalAssets: 120_000_000_000,
            totalLiabilities: 34_000_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    if (parsedUrl.pathname === '/stable/cash-flow-statement' && period === 'quarter') {
      return new Response(
        JSON.stringify([
          {
            date: '2025-07-27',
            operatingCashFlow: 20_000_000_000,
            netCashProvidedByInvestingActivities: -5_000_000_000,
            netCashProvidedByFinancingActivities: -10_000_000_000,
            capitalExpenditure: -1_000_000_000,
          },
        ]),
        { status: 200 },
      );
    }

    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  const result = await fetchFmpFundamentals('nvda', 'test-key-123', fakeFetch);
  assert.ok(result);
  assert.equal(result.ticker, 'NVDA');
  assert.equal(result.source, 'fmp');
  assert.equal(result.reportedCurrency, 'USD');
  assert.equal(result.latestFilingDate, '2025-08-27');

  assert.deepEqual(
    result.annuals.map((a) => a.fiscalYear),
    [2024, 2025],
  );
  assert.equal(result.annuals[0].capex, 1_069_000_000);
  assert.equal(result.annuals[0].freeCashFlow, 28_090_000_000 - 1_069_000_000);
  assert.equal(result.annuals[1].revenue, 130_497_000_000);
  assert.equal(result.annuals[1].freeCashFlow, 60_853_000_000);
  assert.equal(result.annuals[1].cashAndEquivalents, 43_210_000_000);
  assert.equal(result.annuals[1].totalDebt, 10_270_000_000);
  assert.equal(result.annuals[1].dilutedShares, 24_804_000_000);

  assert.equal(result.quarterlies.length, 2);
  assert.equal(result.quarterlies[0].date, '2025-04-27');
  assert.equal(result.quarterlies[1].date, '2025-07-27');
  assert.equal(result.quarterlies[1].freeCashFlow, 19_000_000_000);

  // Cache check: second call with same fakeFetch should not make additional network requests
  const callCountAfterFirst = requestedUrls.length;
  const cached = await fetchFmpFundamentals('NVDA', 'test-key-123', fakeFetch);
  assert.ok(cached);
  assert.equal(requestedUrls.length, callCountAfterFirst);
});

test('fetchFmpFundamentals returns null immediately when apiKey is unset or blank', async () => {
  let called = false;
  const fakeFetch = (async () => {
    called = true;
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  assert.equal(await fetchFmpFundamentals('AAPL', undefined, fakeFetch), null);
  assert.equal(await fetchFmpFundamentals('AAPL', '   ', fakeFetch), null);
  assert.equal(called, false);
});

test('fetchFmpFundamentals returns null on HTTP 402/429/500 or thrown errors and never leaks apiKey or apikey= in console.warn', async () => {
  const secretKey = 'SUPER_SECRET_FMP_TOKEN_987654';
  const warnCalls: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnCalls.push(args.map((a) => String(a)).join(' '));
  };

  try {
    for (const status of [402, 429, 500]) {
      const fakeFetch = (async () =>
        new Response(
          `Error for https://financialmodelingprep.com/stable/income-statement?symbol=AAPL&apikey=${secretKey}`,
          { status },
        )) as typeof fetch;

      const res = await fetchFmpFundamentals('AAPL', secretKey, fakeFetch);
      assert.equal(res, null);
    }

    const throwingFetch = (async () => {
      throw new Error(
        `Network failure fetching https://financialmodelingprep.com/stable/income-statement?symbol=AAPL&period=annual&limit=5&apikey=${secretKey}`,
      );
    }) as typeof fetch;

    const thrownRes = await fetchFmpFundamentals('AAPL', secretKey, throwingFetch);
    assert.equal(thrownRes, null);

    assert.ok(warnCalls.length > 0, 'expected sanitized warnings to be logged on failures');
    for (const msg of warnCalls) {
      assert.equal(msg.includes(secretKey), false, `apiKey leaked in warning: ${msg}`);
      assert.equal(msg.toLowerCase().includes('apikey='), false, `apikey= leaked in warning: ${msg}`);
    }
  } finally {
    console.warn = originalWarn;
  }
});
