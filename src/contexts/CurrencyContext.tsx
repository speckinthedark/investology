import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  formatCurrencyValue,
  readStoredCurrency,
  resolveCurrencyMeta,
  writeStoredCurrency,
  type Currency,
  type FormatMoneyOptions,
  type FxRates,
} from '../lib/currency';

export type CurrencyContextValue = {
  currency: Currency;
  cycleCurrency: () => void;
  fxRates: FxRates;
  rate: number;
  symbol: string;
  formatMoney: (usdAmount: number, opts?: FormatMoneyOptions) => string;
};

const DEFAULT_FX_RATES: FxRates = { INR: null, AUD: null };

const DEFAULT_CURRENCY_CONTEXT: CurrencyContextValue = {
  currency: 'USD',
  cycleCurrency: () => {},
  fxRates: DEFAULT_FX_RATES,
  rate: 1,
  symbol: '$',
  formatMoney: (usdAmount, opts) => formatCurrencyValue(usdAmount, 'USD', DEFAULT_FX_RATES, opts),
};

export const CurrencyContext = createContext<CurrencyContextValue>(DEFAULT_CURRENCY_CONTEXT);

export const useCurrency = () => useContext(CurrencyContext);

export function CurrencyProvider({
  fxRates,
  children,
}: {
  fxRates: FxRates;
  children: ReactNode;
}) {
  const [currency, setCurrency] = useState<Currency>(() => readStoredCurrency());

  const cycleCurrency = useCallback(() => {
    setCurrency((prev) => {
      const next: Currency = prev === 'USD' ? 'INR' : prev === 'INR' ? 'AUD' : 'USD';
      writeStoredCurrency(next);
      return next;
    });
  }, []);

  const value = useMemo<CurrencyContextValue>(() => {
    const meta = resolveCurrencyMeta(currency, fxRates);
    return {
      currency,
      cycleCurrency,
      fxRates,
      rate: meta.rate,
      symbol: meta.symbol,
      formatMoney: (usdAmount: number, opts?: FormatMoneyOptions) =>
        formatCurrencyValue(usdAmount, currency, fxRates, opts),
    };
  }, [currency, cycleCurrency, fxRates]);

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}
