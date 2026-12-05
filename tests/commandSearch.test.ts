import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommandItems, buildCommandSections, filterCommandItems } from '../src/lib/commandSearch.ts';

test('buildCommandItems emits sorted holdings (Research + Deep Dive + Earnings), 8 tabs, and conditional SnapTrade sync', () => {
  const withoutSnap = buildCommandItems({
    holdings: [{ ticker: 'NVDA' }, { ticker: 'AAPL' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const holdingIds = withoutSnap.filter((i) => i.group === 'Holdings').map((i) => i.id);
  assert.deepEqual(holdingIds, [
    'research:AAPL',
    'deep-dive:AAPL',
    'earnings:AAPL',
    'research:NVDA',
    'deep-dive:NVDA',
    'earnings:NVDA',
  ]);
  assert.equal(withoutSnap.some((i) => i.id === 'action:sync-snaptrade'), false);
  assert.equal(withoutSnap.find((i) => i.id === 'action:toggle-privacy')?.subtitle, 'Hide values');
  assert.equal(withoutSnap.find((i) => i.id === 'action:cycle-currency')?.subtitle, 'USD → INR');

  const navIds = withoutSnap.filter((i) => i.group === 'Navigation').map((i) => i.actionId);
  assert.deepEqual(navIds, [
    'overview',
    'transactions',
    'performance',
    'research',
    'deep-dive',
    'connections',
    'earnings-prep',
    'portfolio-management',
  ]);
  const portfolioMgmtNav = withoutSnap.find((i) => i.id === 'nav:portfolio-management');
  assert.equal(portfolioMgmtNav?.label, 'Portfolio Management');
  assert.equal(portfolioMgmtNav?.subtitle, 'Anchors, Conviction × Upside Sizing & Rebalance');
  const deepDiveNav = withoutSnap.find((i) => i.id === 'nav:deep-dive');
  assert.equal(deepDiveNav?.label, 'Deep Dive');
  assert.equal(deepDiveNav?.subtitle, 'DCF, Reverse DCF & Exit Multiples');

  const deepDiveTicker = withoutSnap.find((i) => i.id === 'deep-dive:NVDA');
  assert.equal(deepDiveTicker?.kind, 'deep-dive-ticker');
  assert.equal(deepDiveTicker?.label, 'Deep Dive NVDA');
  assert.equal(deepDiveTicker?.ticker, 'NVDA');

  const withSnap = buildCommandItems({
    holdings: [],
    isHidden: true,
    currency: 'INR',
    hasSnaptradeAccounts: true,
  });
  assert.equal(withSnap.some((i) => i.id === 'action:sync-snaptrade'), true);
  assert.equal(withSnap.find((i) => i.id === 'action:toggle-privacy')?.subtitle, 'Show values');
  assert.equal(withSnap.find((i) => i.id === 'action:cycle-currency')?.subtitle, 'INR → AUD');

  const audItems = buildCommandItems({
    holdings: [],
    isHidden: false,
    currency: 'AUD',
    hasSnaptradeAccounts: false,
  });
  assert.equal(audItems.find((i) => i.id === 'action:cycle-currency')?.subtitle, 'AUD → USD');
});

test('buildCommandItems deduplicates and normalizes holding tickers', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: ' nvda ' }, { ticker: 'NVDA' }, { ticker: 'aapl' }, { ticker: ' ' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const holdingIds = items.filter((i) => i.group === 'Holdings').map((i) => i.id);
  assert.deepEqual(holdingIds, [
    'research:AAPL',
    'deep-dive:AAPL',
    'earnings:AAPL',
    'research:NVDA',
    'deep-dive:NVDA',
    'earnings:NVDA',
  ]);
});

test('filterCommandItems ranks prefix matches above mid-string matches', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'AAPL' }, { ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const res = filterCommandItems(items, 'perf');
  assert.equal(res[0]?.id, 'nav:performance');
});

test('filterCommandItems returns canonical group order on empty query and searches keywords/subtitles', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: true,
  });

  assert.deepEqual(
    filterCommandItems(items, '   ').map((i) => i.id),
    items.map((i) => i.id),
  );

  const bySubtitle = filterCommandItems(items, 'Hide values');
  assert.equal(bySubtitle[0]?.id, 'action:toggle-privacy');

  const byKeyword = filterCommandItems(items, 'brokerage');
  assert.equal(byKeyword.some((i) => i.id === 'action:sync-snaptrade'), true);
});

test('filterCommandItems adds arbitrary Research fallback for unheld ticker without duplicating held ticker', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: false,
  });
  const unheld = filterCommandItems(items, 'pltr');
  assert.equal(
    unheld.some(
      (i) =>
        i.id === 'research:PLTR' &&
        i.group === 'Holdings' &&
        i.label === 'Research PLTR' &&
        i.subtitle === 'Look up ticker in Research' &&
        i.ticker === 'PLTR' &&
        i.kind === 'research-ticker' &&
        i.actionId === 'PLTR',
    ),
    true,
  );

  const dotted = filterCommandItems(items, 'brk.b');
  assert.equal(dotted.some((i) => i.id === 'research:BRK.B' && i.label === 'Research BRK.B'), true);

  const held = filterCommandItems(items, 'nvda');
  const nvdaResearch = held.filter((i) => i.id === 'research:NVDA');
  assert.equal(nvdaResearch.length, 1);

  const invalid = filterCommandItems(items, 'hello world!!');
  assert.equal(invalid.some((i) => i.kind === 'research-ticker'), false);

  const tooLong = filterCommandItems(items, 'ABCDEFGHIJK');
  assert.equal(tooLong.some((i) => i.id === 'research:ABCDEFGHIJK'), false);

  const leadingDigit = filterCommandItems(items, '1234');
  assert.equal(leadingDigit.some((i) => i.kind === 'research-ticker'), false);
});

test('filterCommandItems ranks top result #1 across nav, action, and ticker fallback when hasSnaptradeAccounts is true', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'AAPL' }, { ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: true,
  });

  assert.equal(filterCommandItems(items, 'overview')[0]?.id, 'nav:overview');
  assert.equal(filterCommandItems(items, 'perf')[0]?.id, 'nav:performance');
  assert.equal(filterCommandItems(items, 'deep')[0]?.id, 'nav:deep-dive');
  assert.equal(filterCommandItems(items, 'deep dive nvda')[0]?.id, 'deep-dive:NVDA');
  assert.equal(filterCommandItems(items, 'cash')[0]?.id, 'action:edit-cash');
  assert.equal(filterCommandItems(items, 'sync')[0]?.id, 'action:sync-snaptrade');
  assert.equal(filterCommandItems(items, 'rebalance')[0]?.id, 'nav:portfolio-management');
  assert.equal(filterCommandItems(items, 'pltr')[0]?.id, 'research:PLTR');
});

test('buildCommandSections groups empty queries by GROUP_ORDER and keeps non-empty queries flat under Results', () => {
  const items = buildCommandItems({
    holdings: [{ ticker: 'AAPL' }, { ticker: 'NVDA' }],
    isHidden: false,
    currency: 'USD',
    hasSnaptradeAccounts: true,
  });

  const emptySections = buildCommandSections(filterCommandItems(items, '   '), '   ');
  assert.deepEqual(
    emptySections.map((section) => section.title),
    ['Holdings', 'Navigation', 'Actions'],
  );

  for (const [query, expectedFirstId] of [
    ['overview', 'nav:overview'],
    ['perf', 'nav:performance'],
    ['deep', 'nav:deep-dive'],
    ['cash', 'action:edit-cash'],
    ['sync', 'action:sync-snaptrade'],
    ['pltr', 'research:PLTR'],
  ] as const) {
    const filtered = filterCommandItems(items, query);
    const sections = buildCommandSections(filtered, query);
    assert.equal(sections.length, 1);
    assert.equal(sections[0]?.title, 'Results');
    assert.deepEqual(
      sections[0]?.items.map((i) => i.id),
      filtered.map((i) => i.id),
    );
    assert.equal(sections[0]?.items[0]?.id, expectedFirstId);
  }

  assert.deepEqual(buildCommandSections([], 'overview'), []);
});
