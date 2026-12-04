import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBenchmarks, fetchStockData } from '../src/services/stockService.ts';

test('fetchBenchmarks deduplicates in-flight calls, expires 5m TTL cache, and supports forceRefresh', async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let currentTime = 1_700_000_000_000;
  let fetchCalls = 0;

  Date.now = () => currentTime;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    const callNum = fetchCalls;
    await Promise.resolve();
    return new Response(
      JSON.stringify({
        range: '1M',
        spy: [{ date: `2026-12-0${callNum}`, close: 600 + callNum }],
        qqq: [{ date: `2026-12-0${callNum}`, close: 500 + callNum }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    // 1. Concurrent calls for the same range deduplicate to a single fetch
    const [a, b] = await Promise.all([fetchBenchmarks('1M'), fetchBenchmarks('1M')]);
    assert.equal(fetchCalls, 1);
    assert.equal(a.spy[0].close, 601);
    assert.equal(b.spy[0].close, 601);

    // 2. Within 5-minute TTL, cached result is returned without fetching
    currentTime += 4 * 60 * 1000;
    const cached = await fetchBenchmarks('1M');
    assert.equal(fetchCalls, 1);
    assert.equal(cached.spy[0].close, 601);

    // 3. forceRefresh bypasses valid cache and updates cache
    const forced = await fetchBenchmarks('1M', { forceRefresh: true });
    assert.equal(fetchCalls, 2);
    assert.equal(forced.spy[0].close, 602);

    // 4. After 5-minute TTL expires, a new fetch occurs automatically
    currentTime += 5 * 60 * 1000 + 1;
    const expired = await fetchBenchmarks('1M');
    assert.equal(fetchCalls, 3);
    assert.equal(expired.spy[0].close, 603);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test('fetchStockData returns Yahoo quote directly when /api/stock/AAPL succeeds', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  const validQuote = {
    ticker: 'AAPL',
    price: 230.5,
    change: 1.75,
    changePercent: 0.76,
    sector: 'Technology',
    history: [{ date: '2026-12-03', price: 228.75 }],
    beta: 1.2,
  };

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    return new Response(JSON.stringify(validQuote), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await fetchStockData('AAPL');
    assert.deepEqual(result, validQuote);
    assert.deepEqual(calledUrls, ['/api/stock/AAPL']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchStockData falls back to /api/stock-ai/AAPL when /api/stock/AAPL returns 500 or { error }', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnCalls: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnCalls.push(args);
  };

  const aiQuote = {
    ticker: 'AAPL',
    price: 229.1,
    change: -0.4,
    changePercent: -0.17,
    sector: 'Technology',
    history: [{ date: '2026-12-03', price: 229.5 }],
    beta: null,
  };

  let mode: 'http-500' | 'json-error' = 'http-500';
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    if (url === '/api/stock/AAPL') {
      if (mode === 'http-500') {
        return new Response('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
      }
      return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/stock-ai/AAPL') {
      return new Response(JSON.stringify(aiQuote), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  try {
    mode = 'http-500';
    const resFrom500 = await fetchStockData('AAPL');
    assert.deepEqual(resFrom500, aiQuote);
    assert.deepEqual(calledUrls, ['/api/stock/AAPL', '/api/stock-ai/AAPL']);

    calledUrls.length = 0;
    mode = 'json-error';
    const resFromErrorPayload = await fetchStockData('AAPL');
    assert.deepEqual(resFromErrorPayload, aiQuote);
    assert.deepEqual(calledUrls, ['/api/stock/AAPL', '/api/stock-ai/AAPL']);
    assert.equal(warnCalls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('fetchStockData rejects with Error when both /api/stock/BAD and /api/stock-ai/BAD fail or return non-finite price', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};

  let scenario: 'both-fail' | 'non-finite-price' | 'ai-error-payload' = 'both-fail';
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);

    if (scenario === 'both-fail') {
      return new Response('Not Found', { status: 404, statusText: 'Not Found' });
    }

    if (scenario === 'non-finite-price') {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          ticker: 'BAD',
          price: Number.NaN,
          change: 0,
          changePercent: 0,
          sector: 'Unknown',
          history: [],
          beta: null,
        }),
      } as Response;
    }

    if (url === '/api/stock/BAD') {
      return new Response(JSON.stringify({ ticker: 'BAD', price: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Unable to fetch quote' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    scenario = 'both-fail';
    await assert.rejects(() => fetchStockData('BAD'), Error);
    assert.deepEqual(calledUrls, ['/api/stock/BAD', '/api/stock-ai/BAD']);

    calledUrls.length = 0;
    scenario = 'non-finite-price';
    await assert.rejects(() => fetchStockData('BAD'), Error);
    assert.deepEqual(calledUrls, ['/api/stock/BAD', '/api/stock-ai/BAD']);

    calledUrls.length = 0;
    scenario = 'ai-error-payload';
    await assert.rejects(() => fetchStockData('BAD'), Error);
    assert.deepEqual(calledUrls, ['/api/stock/BAD', '/api/stock-ai/BAD']);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});
