import type { Tab } from '../components/Sidebar';

export const VALID_TABS: readonly Tab[] = [
  'overview',
  'transactions',
  'performance',
  'deep-dive',
  'research',
  'connections',
  'earnings-prep',
  'portfolio-management',
] as const;

const TICKER_TABS = new Set<Tab>(['research', 'earnings-prep', 'deep-dive']);

export type UrlState = {
  tab: Tab;
  ticker: string | null;
};

function isValidTab(value: string | null): value is Tab {
  return value !== null && (VALID_TABS as readonly string[]).includes(value);
}

/**
 * Parses URL search parameters into a validated tab and optional ticker.
 */
export function parseUrlState(search: string): UrlState {
  const params = new URLSearchParams(search);
  const rawTab = params.get('tab');
  const tab: Tab = isValidTab(rawTab) ? rawTab : 'overview';

  if (!TICKER_TABS.has(tab)) {
    return { tab, ticker: null };
  }

  const rawTicker = params.get('ticker')?.trim() ?? '';
  return {
    tab,
    ticker: rawTicker ? rawTicker.toUpperCase() : null,
  };
}

/**
 * Serializes active tab and optional ticker into a URL search string.
 */
export function buildUrlSearch(tab: Tab, ticker: string | null): string {
  if (tab === 'overview') {
    return '';
  }

  const params = new URLSearchParams();
  params.set('tab', tab);

  if (TICKER_TABS.has(tab)) {
    const normalized = ticker?.trim().toUpperCase();
    if (normalized) {
      params.set('ticker', normalized);
    }
  }

  return `?${params.toString()}`;
}
