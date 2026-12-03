import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBenchmarks } from '../src/services/stockService.ts';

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
