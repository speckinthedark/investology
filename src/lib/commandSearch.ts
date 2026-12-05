import type { Currency } from './currency';

export type CommandGroup = 'Holdings' | 'Navigation' | 'Actions';

export type CommandItem = {
  id: string;
  group: CommandGroup;
  label: string;
  subtitle?: string;
  ticker?: string;
  keywords: string[];
  kind: 'research-ticker' | 'deep-dive-ticker' | 'earnings-ticker' | 'nav' | 'action';
  actionId: string;
};

export type BuildCommandItemsInput = {
  holdings: { ticker: string }[];
  isHidden: boolean;
  currency: Currency;
  hasSnaptradeAccounts: boolean;
};

const GROUP_ORDER: Record<CommandGroup, number> = {
  Holdings: 0,
  Navigation: 1,
  Actions: 2,
};

export const COMMAND_GROUPS: readonly CommandGroup[] = ['Holdings', 'Navigation', 'Actions'];

export type CommandSection = {
  title: string;
  items: CommandItem[];
};

const NEXT_CURRENCY: Record<Currency, Currency> = {
  USD: 'INR',
  INR: 'AUD',
  AUD: 'USD',
};

const NAV_COMMANDS: Omit<CommandItem, 'group' | 'kind'>[] = [
  {
    id: 'nav:overview',
    label: 'Overview',
    subtitle: 'Portfolio dashboard',
    keywords: ['overview', 'dashboard', 'home', 'holdings'],
    actionId: 'overview',
  },
  {
    id: 'nav:transactions',
    label: 'Transactions',
    subtitle: 'Trade history and ledger',
    keywords: ['transactions', 'trades', 'ledger', 'history'],
    actionId: 'transactions',
  },
  {
    id: 'nav:performance',
    label: 'Performance',
    subtitle: 'Returns and benchmarks',
    keywords: ['performance', 'returns', 'chart', 'twr', 'benchmark'],
    actionId: 'performance',
  },
  {
    id: 'nav:research',
    label: 'Research',
    subtitle: 'AI stock research',
    keywords: ['research', 'stock', 'analysis', 'ai'],
    actionId: 'research',
  },
  {
    id: 'nav:deep-dive',
    label: 'Deep Dive',
    subtitle: 'DCF, Reverse DCF & Exit Multiples',
    keywords: ['deep', 'dive', 'dcf', 'valuation', 'reverse', 'exit', 'multiples', 'irr'],
    actionId: 'deep-dive',
  },
  {
    id: 'nav:connections',
    label: 'Connections',
    subtitle: 'Brokerage sync settings',
    keywords: ['connections', 'snaptrade', 'brokerage', 'sync'],
    actionId: 'connections',
  },
  {
    id: 'nav:earnings-prep',
    label: 'Earnings Prep',
    subtitle: 'Upcoming earnings stories',
    keywords: ['earnings', 'prep', 'stories', 'quarterly'],
    actionId: 'earnings-prep',
  },
  {
    id: 'nav:portfolio-management',
    label: 'Portfolio Management',
    subtitle: 'Anchors, Conviction × Upside Sizing & Rebalance',
    keywords: ['rebalance', 'sizing', 'anchor', 'allocation', 'management', 'portfolio'],
    actionId: 'portfolio-management',
  },
];

const TICKER_QUERY_RE = /^[A-Za-z][A-Za-z0-9.-]{0,9}$/;

/**
 * Builds the canonical list of command palette items for holdings, navigation, and actions.
 */
export function buildCommandItems(input: BuildCommandItemsInput): CommandItem[] {
  const tickers = Array.from(
    new Set(
      input.holdings
        .map((holding) => holding.ticker.trim().toUpperCase())
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const holdingItems: CommandItem[] = [];
  for (const ticker of tickers) {
    holdingItems.push({
      id: `research:${ticker}`,
      group: 'Holdings',
      label: `Research ${ticker}`,
      subtitle: 'Open in Research',
      ticker,
      keywords: [ticker, 'research', 'analysis', 'ai'],
      kind: 'research-ticker',
      actionId: ticker,
    });
    holdingItems.push({
      id: `deep-dive:${ticker}`,
      group: 'Holdings',
      label: `Deep Dive ${ticker}`,
      subtitle: 'Open in Deep Dive',
      ticker,
      keywords: [ticker, 'deep', 'dive', 'dcf', 'valuation'],
      kind: 'deep-dive-ticker',
      actionId: ticker,
    });
    holdingItems.push({
      id: `earnings:${ticker}`,
      group: 'Holdings',
      label: `Earnings Prep ${ticker}`,
      subtitle: 'Open in Earnings Prep',
      ticker,
      keywords: [ticker, 'earnings', 'prep', 'stories'],
      kind: 'earnings-ticker',
      actionId: ticker,
    });
  }

  const navItems: CommandItem[] = NAV_COMMANDS.map((nav) => ({
    ...nav,
    group: 'Navigation',
    kind: 'nav',
  }));

  const actionItems: CommandItem[] = [
    {
      id: 'action:toggle-privacy',
      group: 'Actions',
      label: 'Toggle Privacy Mode',
      subtitle: input.isHidden ? 'Show values' : 'Hide values',
      keywords: ['privacy', 'hide', 'show', 'mask', 'values'],
      kind: 'action',
      actionId: 'toggle-privacy',
    },
    {
      id: 'action:cycle-currency',
      group: 'Actions',
      label: 'Cycle Currency',
      subtitle: `${input.currency} → ${NEXT_CURRENCY[input.currency]}`,
      keywords: ['currency', 'fx', 'usd', 'inr', 'aud'],
      kind: 'action',
      actionId: 'cycle-currency',
    },
    {
      id: 'action:refresh-prices',
      group: 'Actions',
      label: 'Refresh Prices',
      subtitle: 'Fetch latest market quotes',
      keywords: ['refresh', 'prices', 'quotes', 'reload'],
      kind: 'action',
      actionId: 'refresh-prices',
    },
    {
      id: 'action:capture-snapshot',
      group: 'Actions',
      label: 'Capture Snapshot',
      subtitle: "Record today's portfolio value",
      keywords: ['snapshot', 'capture', 'history', 'save'],
      kind: 'action',
      actionId: 'capture-snapshot',
    },
  ];

  if (input.hasSnaptradeAccounts) {
    actionItems.push({
      id: 'action:sync-snaptrade',
      group: 'Actions',
      label: 'Sync SnapTrade',
      subtitle: 'Sync brokerage holdings & cash',
      keywords: ['sync', 'snaptrade', 'brokerage', 'cash', 'import'],
      kind: 'action',
      actionId: 'sync-snaptrade',
    });
  }

  actionItems.push({
    id: 'action:edit-cash',
    group: 'Actions',
    label: 'Edit Cash Balance',
    subtitle: 'Update available cash',
    keywords: ['cash', 'balance', 'edit', 'usd'],
    kind: 'action',
    actionId: 'edit-cash',
  });

  return [...holdingItems, ...navItems, ...actionItems];
}

function scoreCommandItem(item: CommandItem, queryLower: string): number | null {
  const label = item.label.toLowerCase();
  const ticker = item.ticker?.toLowerCase() ?? '';
  const subtitle = item.subtitle?.toLowerCase() ?? '';
  const labelWords = label.split(/\s+/).filter(Boolean);
  const keywords = item.keywords.map((keyword) => keyword.toLowerCase());

  if (ticker === queryLower || label === queryLower) {
    return 0;
  }
  if ((ticker && ticker.startsWith(queryLower)) || (!ticker && label.startsWith(queryLower))) {
    return 1;
  }
  if (label.startsWith(queryLower)) {
    return 2;
  }
  if (labelWords.some((word) => word.startsWith(queryLower))) {
    return 3;
  }
  if (keywords.some((keyword) => keyword.startsWith(queryLower))) {
    return 4;
  }
  if ((ticker && ticker.includes(queryLower)) || label.includes(queryLower)) {
    return 5;
  }
  if (subtitle.includes(queryLower) || keywords.some((keyword) => keyword.includes(queryLower))) {
    return 6;
  }
  return null;
}

/**
 * Returns grouped sections (`Holdings`, `Navigation`, `Actions`) when the query
 * is empty, or a single flat `"Results"` section preserving ranked order when non-empty.
 */
export function buildCommandSections(
  filteredItems: CommandItem[],
  query: string,
): CommandSection[] {
  if (query.trim().length > 0) {
    return filteredItems.length > 0
      ? [{ title: 'Results', items: filteredItems }]
      : [];
  }

  const buckets: Record<CommandGroup, CommandItem[]> = {
    Holdings: [],
    Navigation: [],
    Actions: [],
  };
  for (const item of filteredItems) {
    buckets[item.group].push(item);
  }

  return COMMAND_GROUPS
    .map((group) => ({ title: group, items: buckets[group] }))
    .filter((section) => section.items.length > 0);
}

/**
 * Filters and ranks command palette items for a search query, appending an
 * unheld Research ticker fallback when the query looks like a valid ticker.
 */
export function filterCommandItems(items: CommandItem[], query: string): CommandItem[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [...items].sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]);
  }

  const queryLower = trimmed.toLowerCase();
  const scored: { item: CommandItem; score: number; index: number }[] = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const score = scoreCommandItem(item, queryLower);
    if (score !== null) {
      scored.push({ item, score, index });
    }
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const groupDiff = GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group];
    if (groupDiff !== 0) return groupDiff;
    return a.index - b.index;
  });

  const results = scored.map((entry) => entry.item);

  if (TICKER_QUERY_RE.test(trimmed)) {
    const upper = trimmed.toUpperCase();
    const researchId = `research:${upper}`;
    if (!results.some((item) => item.id === researchId)) {
      results.push({
        id: researchId,
        group: 'Holdings',
        label: `Research ${upper}`,
        subtitle: 'Look up ticker in Research',
        ticker: upper,
        keywords: [upper],
        kind: 'research-ticker',
        actionId: upper,
      });
    }
  }

  return results;
}
