export type Currency = 'USD' | 'INR' | 'AUD';

export type FxRates = {
  INR: number | null;
  AUD: number | null;
};

export type FormatMoneyOptions = {
  signed?: boolean;
  decimals?: number;
  compact?: boolean;
};

export type CurrencyMeta = {
  effectiveCurrency: Currency;
  rate: number;
  symbol: string;
  locale: string | undefined;
};

const CURRENCY_STORAGE_KEY = 'investology_currency';

function isValidRate(rate: number | null | undefined): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
}

/**
 * Resolves the effective display currency, FX multiplier, symbol, and locale,
 * falling back to USD whenever the requested target rate is unavailable or invalid.
 */
export function resolveCurrencyMeta(currency: Currency, fxRates: FxRates): CurrencyMeta {
  if (currency === 'INR' && isValidRate(fxRates?.INR)) {
    return { effectiveCurrency: 'INR', rate: fxRates.INR, symbol: '₹', locale: 'en-IN' };
  }
  if (currency === 'AUD' && isValidRate(fxRates?.AUD)) {
    return { effectiveCurrency: 'AUD', rate: fxRates.AUD, symbol: 'A$', locale: 'en-US' };
  }
  return { effectiveCurrency: 'USD', rate: 1, symbol: '$', locale: 'en-US' };
}

function formatCompactMagnitude(abs: number, decimals?: number): string {
  if (abs >= 1_000_000_000) {
    return `${Number((abs / 1_000_000_000).toFixed(decimals ?? 2))}B`;
  }
  if (abs >= 1_000_000) {
    return `${Number((abs / 1_000_000).toFixed(decimals ?? 2))}M`;
  }
  if (abs >= 1_000) {
    const kDecimals = decimals ?? (abs < 100_000 ? 1 : 0);
    return `${Number((abs / 1_000).toFixed(kDecimals))}k`;
  }
  return abs.toFixed(decimals ?? 0);
}

/**
 * Converts a USD amount into the selected display currency and formats it.
 */
export function formatCurrencyValue(
  usdAmount: number,
  currency: Currency,
  fxRates: FxRates,
  opts: FormatMoneyOptions = {},
): string {
  const safeUsd = Number.isFinite(usdAmount) ? usdAmount : 0;
  const { rate, symbol, locale } = resolveCurrencyMeta(currency, fxRates);
  const converted = safeUsd * rate;
  const abs = Math.abs(converted);
  const isNegative = converted < 0;
  const sign = isNegative ? (opts.signed ? '\u2212' : '-') : opts.signed ? '+' : '';

  if (opts.compact) {
    return `${sign}${symbol}${formatCompactMagnitude(abs, opts.decimals)}`;
  }

  const digits = opts.decimals ?? 2;
  const formatted = abs.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

  return `${sign}${symbol}${formatted}`;
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted currency preference, defaulting to `'USD'` on invalid or inaccessible storage.
 */
export function readStoredCurrency(storage?: Pick<Storage, 'getItem'> | null): Currency {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    const raw = target?.getItem(CURRENCY_STORAGE_KEY);
    return raw === 'USD' || raw === 'INR' || raw === 'AUD' ? raw : 'USD';
  } catch {
    return 'USD';
  }
}

/**
 * Persists the active currency preference, ignoring storage access or quota errors.
 */
export function writeStoredCurrency(
  currency: Currency,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    target?.setItem(CURRENCY_STORAGE_KEY, currency);
  } catch {
    // Ignore storage failures (e.g. SecurityError, QuotaExceededError)
  }
}
