import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchEarningsCalendar as fetchServerEarningsCalendar,
  normalizeValidTicker,
  parseYahooEarningsSummary,
} from '../server/earningsCalendar.ts';
import { fetchEarningsCalendar as fetchClientEarningsCalendar } from '../src/services/stockService.ts';

test('parseYahooEarningsSummary parses calendarEvents, consensus estimates, and up to 4 sorted quarterly surprises', () => {
  const raw = {
    price: {
      longName: 'Apple Inc.',
      shortName: 'Apple',
      currency: 'usd',
    },
    calendarEvents: {
      earnings: {
        earningsDate: [new Date('2026-04-30T20:00:00Z'), new Date('2026-05-04T20:00:00Z')],
        isEarningsDateEstimate: true,
        earningsAverage: { raw: 1.62, fmt: '1.62' },
        revenueAverage: { raw: 94_500_000_000, fmt: '94.5B' },
      },
    },
    earningsHistory: {
      history: [
        // Deliberately unsorted, with 5 quarters so oldest must be dropped
        {
          quarter: new Date('2025-12-31T00:00:00Z'),
          epsActual: { raw: 2.4 },
          epsEstimate: { raw: 2.35 },
          surprisePercent: { raw: 0.0213 },
          period: '-1q',
        },
        {
          quarter: 1735603200, // epoch seconds: 2024-12-31
          epsActual: 2.18,
          epsEstimate: 2.1,
          surprisePercent: 0.0381,
          period: '-5q',
        },
        {
          quarter: { raw: 1759190400 }, // epoch seconds in { raw }: 2025-09-30
          epsActual: 1.85,
          epsEstimate: 1.77,
          surprisePercent: 0.0452,
          period: '-2q',
        },
        {
          quarter: '2025-03-31',
          epsActual: 1.65,
          epsEstimate: 1.62,
          surprisePercent: 0.0185,
          period: '-4q',
        },
        {
          quarter: 1751241600000, // epoch ms: 2025-06-30
          epsActual: 1.57,
          epsEstimate: 1.45,
          surprisePercent: 0.084,
          period: '-3q',
        },
      ],
    },
  };

  const entry = parseYahooEarningsSummary(' aapl ', raw);

  assert.equal(entry.ticker, 'AAPL');
  assert.equal(entry.companyName, 'Apple Inc.');
  assert.equal(entry.currency, 'USD');
  assert.equal(entry.earningsDate, '2026-04-30');
  assert.equal(entry.earningsDateEnd, '2026-05-04');
  assert.equal(entry.isEstimate, true);
  assert.equal(entry.epsEstimate, 1.62);
  assert.equal(entry.revenueEstimate, 94_500_000_000);

  assert.equal(entry.recentSurprises.length, 4);
  assert.deepEqual(
    entry.recentSurprises.map((s) => s.quarterDate),
    ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'],
  );
  assert.deepEqual(
    entry.recentSurprises.map((s) => s.period),
    ['Q1 2025', 'Q2 2025', 'Q3 2025', 'Q4 2025'],
  );
  assert.equal(entry.recentSurprises[1].surprisePercent, 8.4);
  assert.equal(entry.recentSurprises[3].epsActual, 2.4);
  assert.equal(entry.recentSurprises[3].epsEstimate, 2.35);
  assert.equal(entry.recentSurprises[3].surprisePercent, 2.13);
});

test('parseYahooEarningsSummary gracefully handles ETFs, missing calendarEvents, and fallback period labels', () => {
  const etfEntry = parseYahooEarningsSummary('spy', {
    price: { shortName: 'SPDR S&P 500 ETF Trust', currency: 'USD' },
  });

  assert.deepEqual(etfEntry, {
    ticker: 'SPY',
    companyName: 'SPDR S&P 500 ETF Trust',
    earningsDate: null,
    earningsDateEnd: null,
    isEstimate: false,
    epsEstimate: null,
    revenueEstimate: null,
    currency: 'USD',
    recentSurprises: [],
  });

  const nullEntry = parseYahooEarningsSummary('QQQ', null);
  assert.deepEqual(nullEntry, {
    ticker: 'QQQ',
    companyName: 'QQQ',
    earningsDate: null,
    earningsDateEnd: null,
    isEstimate: false,
    epsEstimate: null,
    revenueEstimate: null,
    currency: 'USD',
    recentSurprises: [],
  });

  const undatedHistory = parseYahooEarningsSummary('TEST', {
    earningsHistory: {
      history: [
        {
          quarter: null,
          period: '-1q',
          epsActual: 1.1,
          epsEstimate: 1.2,
          surprisePercent: -0.0833,
        },
      ],
    },
  });
  assert.equal(undatedHistory.recentSurprises.length, 1);
  assert.equal(undatedHistory.recentSurprises[0].period, '-1q');
  assert.equal(undatedHistory.recentSurprises[0].quarterDate, null);
  assert.equal(undatedHistory.recentSurprises[0].surprisePercent, -8.33);
});

test('fetchEarningsCalendar deduplicates tickers, caps concurrency, caches for TTL, and isolates errors', async () => {
  const calledSymbols: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let failOnce = true;

  const mockFetchSummary = async (symbol: string) => {
    calledSymbols.push(symbol);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    try {
      if (symbol === 'FAIL') {
        throw new Error('Yahoo 500');
      }
      if (symbol === 'FLAKY' && failOnce) {
        failOnce = false;
        throw new Error('Transient error');
      }
      return {
        price: { shortName: `${symbol} Corp`, currency: 'USD' },
        calendarEvents: {
          earnings: {
            earningsDate: ['2026-05-01'],
            isEarningsDateEstimate: false,
            earningsAverage: 2.5,
            revenueAverage: 1_000_000,
          },
        },
        earningsHistory: { history: [] },
      };
    } finally {
      inFlight -= 1;
    }
  };

  const baseTime = 1_700_000_000_000;
  const result = await fetchServerEarningsCalendar(
    ['aapl', 'AAPL', 'brk/b', 'msft', 'nvda', 'goog', 'FAIL', 'FLAKY'],
    {
      fetchSummary: mockFetchSummary,
      nowMs: baseTime,
      ttlMs: 60_000,
      concurrency: 2,
    },
  );

  // Concurrency capped at 2
  assert.ok(maxInFlight <= 2, `expected maxInFlight <= 2, got ${maxInFlight}`);
  // BRK/B converted to BRK-B for Yahoo, AAPL deduplicated -> 7 unique symbols
  assert.equal(calledSymbols.length, 7);
  assert.ok(calledSymbols.includes('BRK-B'));
  // Returned record keyed by normalized requested ticker
  assert.equal(result['BRK/B'].ticker, 'BRK/B');
  assert.equal(result['AAPL'].earningsDate, '2026-05-01');
  // Failed ticker gets graceful empty entry without rejecting batch
  assert.equal(result['FAIL'].ticker, 'FAIL');
  assert.equal(result['FAIL'].earningsDate, null);
  assert.deepEqual(result['FAIL'].recentSurprises, []);
  assert.equal(result['FLAKY'].earningsDate, null);

  // Second call within TTL: cached successes make 0 calls, failed tickers retry & recover
  calledSymbols.length = 0;
  const second = await fetchServerEarningsCalendar(['AAPL', 'BRK/B', 'FLAKY'], {
    fetchSummary: mockFetchSummary,
    nowMs: baseTime + 30_000,
    ttlMs: 60_000,
    concurrency: 2,
  });

  assert.deepEqual(calledSymbols, ['FLAKY']);
  assert.equal(second['AAPL'].earningsDate, '2026-05-01');
  assert.equal(second['FLAKY'].earningsDate, '2026-05-01');

  // After TTL expires, AAPL refetches
  calledSymbols.length = 0;
  await fetchServerEarningsCalendar(['AAPL'], {
    fetchSummary: mockFetchSummary,
    nowMs: baseTime + 60_001,
    ttlMs: 60_000,
    concurrency: 2,
  });
  assert.deepEqual(calledSymbols, ['AAPL']);
});

test('normalizeValidTicker and fetchEarningsCalendar reject invalid tokens and allow valid symbols', async () => {
  assert.equal(normalizeValidTicker('$meta'), 'META');
  assert.equal(normalizeValidTicker(' $NvDa '), 'NVDA');
  assert.equal(normalizeValidTicker('BRK/B'), 'BRK/B');
  assert.equal(normalizeValidTicker('brk.b'), 'BRK.B');
  assert.equal(normalizeValidTicker('^gspc'), '^GSPC');
  assert.equal(normalizeValidTicker('BTC-USD'), 'BTC-USD');
  assert.equal(normalizeValidTicker('EURUSD=X'), 'EURUSD=X');
  assert.equal(normalizeValidTicker('ABCDEFGHIJKLMNOPQRST'), 'ABCDEFGHIJKLMNOPQRST');

  const invalidInputs: unknown[] = [
    '',
    '   ',
    '$',
    '$$META',
    '$ META',
    '.',
    '..',
    '...',
    './.',
    '///',
    '---',
    'AAPL?foo=1',
    'AAPL, MSFT',
    'ABCDEFGHIJKLMNOPQRSTU', // 21 chars
    null,
    undefined,
    42,
    {},
  ];

  for (const invalid of invalidInputs) {
    assert.equal(
      normalizeValidTicker(invalid),
      null,
      `expected normalizeValidTicker(${JSON.stringify(invalid)}) to be null`,
    );
  }

  const calledSymbols: string[] = [];
  const mockFetchSummary = async (symbol: string) => {
    calledSymbols.push(symbol);
    return {
      price: { shortName: `${symbol} Name`, currency: 'USD' },
      calendarEvents: { earnings: { earningsDate: ['2026-05-15'] } },
    };
  };

  const result = await fetchServerEarningsCalendar(
    [
      '..',
      '.',
      '///',
      'AAPL?foo=1',
      'AAPL, MSFT',
      'ABCDEFGHIJKLMNOPQRSTU',
      '$meta',
      'BRK/B',
      'BRK.B',
      '^GSPC',
      'META', // duplicate of $meta after normalization
    ],
    { fetchSummary: mockFetchSummary, nowMs: 1_000 },
  );

  assert.deepEqual(calledSymbols.sort(), ['BRK-B', 'BRK.B', 'META', '^GSPC'].sort());
  assert.deepEqual(Object.keys(result).sort(), ['BRK.B', 'BRK/B', 'META', '^GSPC'].sort());
  assert.equal(result['META'].earningsDate, '2026-05-15');
  assert.equal(result['BRK/B'].ticker, 'BRK/B');
  assert.equal(result['BRK.B'].ticker, 'BRK.B');
  assert.equal(result['^GSPC'].ticker, '^GSPC');
});

test('fetchEarningsCalendar deduplicates concurrent in-flight requests for the same ticker', async () => {
  let calls = 0;
  const mockFetchSummary = async (symbol: string) => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return {
      price: { shortName: symbol, currency: 'USD' },
      calendarEvents: { earnings: { earningsDate: ['2026-05-10'] } },
    };
  };

  const [a, b] = await Promise.all([
    fetchServerEarningsCalendar(['META'], { fetchSummary: mockFetchSummary, nowMs: 1000 }),
    fetchServerEarningsCalendar(['META'], { fetchSummary: mockFetchSummary, nowMs: 1000 }),
  ]);

  assert.equal(calls, 1);
  assert.equal(a['META'].earningsDate, '2026-05-10');
  assert.equal(b['META'].earningsDate, '2026-05-10');
});

test('client fetchEarningsCalendar posts normalized tickers and handles empty input and HTTP errors', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  let lastInit: RequestInit | undefined;
  let lastUrl = '';
  let nextStatus = 200;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls += 1;
    lastUrl = String(input);
    lastInit = init;
    if (nextStatus !== 200) {
      return new Response('Server error', { status: nextStatus });
    }
    return new Response(
      JSON.stringify({
        entries: {
          AAPL: {
            ticker: 'AAPL',
            companyName: 'Apple Inc.',
            earningsDate: '2026-04-30',
            earningsDateEnd: null,
            isEstimate: false,
            epsEstimate: 1.62,
            revenueEstimate: 94_500_000_000,
            currency: 'USD',
            recentSurprises: [],
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const empty = await fetchClientEarningsCalendar(['  ', '']);
    assert.deepEqual(empty, {});
    assert.equal(fetchCalls, 0);

    const res = await fetchClientEarningsCalendar([' aapl ', 'AAPL']);
    assert.equal(fetchCalls, 1);
    assert.equal(lastUrl, '/api/earnings/calendar');
    assert.equal(lastInit?.method, 'POST');
    assert.deepEqual(JSON.parse(String(lastInit?.body)), { tickers: ['AAPL'] });
    assert.equal(res['AAPL'].earningsDate, '2026-04-30');

    nextStatus = 500;
    await assert.rejects(() => fetchClientEarningsCalendar(['MSFT']), Error);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('server and agents files never import from src/ outside src/types (Dockerfile Stage 2 boundary)', () => {
  const root = process.cwd();
  const filesToCheck: string[] = [path.join(root, 'server.ts')];

  for (const dir of ['server', 'agents']) {
    const fullDir = path.join(root, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const entry of fs.readdirSync(fullDir)) {
      if (entry.endsWith('.ts') || entry.endsWith('.js')) {
        filesToCheck.push(path.join(fullDir, entry));
      }
    }
  }

  const srcImportRe = /from\s+['"]([^'"]*\/src\/[^'"]+)['"]/g;
  const violations: string[] = [];

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = srcImportRe.exec(content)) !== null) {
      const specifier = match[1];
      if (!/\/src\/types(\.(ts|js))?$/.test(specifier)) {
        violations.push(`${path.relative(root, filePath)} imports "${specifier}"`);
      }
    }
  }

  assert.deepEqual(violations, []);
});
