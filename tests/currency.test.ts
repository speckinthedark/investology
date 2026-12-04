import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCurrencyValue,
  resolveCurrencyMeta,
  readStoredCurrency,
  writeStoredCurrency,
} from '../src/lib/currency.ts';

test('formats USD, INR (en-IN grouping), and AUD with exact decimals and signed prefixes', () => {
  const fx = { INR: 84, AUD: 1.5 };
  assert.equal(formatCurrencyValue(1234.5, 'USD', fx), '$1,234.50');
  assert.equal(formatCurrencyValue(1234.5, 'INR', fx), '₹1,03,698.00');
  assert.equal(formatCurrencyValue(1000, 'AUD', fx), 'A$1,500.00');
  assert.equal(formatCurrencyValue(-250, 'USD', fx, { signed: true, decimals: 0 }), '−$250');
  assert.equal(formatCurrencyValue(250, 'AUD', fx, { signed: true, decimals: 2 }), '+A$375.00');
});

test('falls back to USD cleanly when target FX rate is null, zero, or non-finite', () => {
  assert.equal(formatCurrencyValue(100, 'INR', { INR: null, AUD: 1.5 }), '$100.00');
  assert.equal(formatCurrencyValue(100, 'AUD', { INR: 84, AUD: 0 }), '$100.00');
  assert.equal(formatCurrencyValue(100, 'INR', { INR: Number.NaN, AUD: 1.5 }), '$100.00');
  const meta = resolveCurrencyMeta('INR', { INR: null, AUD: null });
  assert.equal(meta.effectiveCurrency, 'USD');
  assert.equal(meta.symbol, '$');
  assert.equal(meta.rate, 1);
});

test('formats compact axis values with active currency symbol', () => {
  const fx = { INR: 84, AUD: 1.5 };
  assert.equal(formatCurrencyValue(125000, 'USD', fx, { compact: true }), '$125k');
  assert.equal(formatCurrencyValue(1500000, 'USD', fx, { compact: true }), '$1.5M');
  assert.equal(formatCurrencyValue(100000, 'AUD', fx, { compact: true }), 'A$150k');
});

test('readStoredCurrency and writeStoredCurrency survive throwing storage without crashing', () => {
  const throwingStorage = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
  };
  assert.equal(readStoredCurrency(throwingStorage), 'USD');
  assert.doesNotThrow(() => writeStoredCurrency('INR', throwingStorage));
  assert.equal(readStoredCurrency({ getItem: () => 'AUD' }), 'AUD');
  assert.equal(readStoredCurrency({ getItem: () => 'EUR' }), 'USD');
});

test('guards non-finite amounts to 0 and uses ASCII minus when unsigned', () => {
  const fx = { INR: 84, AUD: 1.5 };
  assert.equal(formatCurrencyValue(Number.NaN, 'USD', fx), '$0.00');
  assert.equal(formatCurrencyValue(Number.POSITIVE_INFINITY, 'INR', fx), '₹0.00');
  assert.equal(formatCurrencyValue(-250, 'USD', fx), '-$250.00');
  assert.equal(formatCurrencyValue(-125000, 'USD', fx, { compact: true }), '-$125k');
});

test('readStoredCurrency and writeStoredCurrency use stockpulse_currency storage key', () => {
  const store = new Map<string, string>();
  const getKeys: string[] = [];
  const setCalls: Array<[string, string]> = [];
  const mockStorage = {
    getItem: (key: string) => {
      getKeys.push(key);
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      setCalls.push([key, value]);
      store.set(key, value);
    },
  };

  writeStoredCurrency('INR', mockStorage);
  assert.deepEqual(setCalls, [['stockpulse_currency', 'INR']]);
  assert.equal(readStoredCurrency(mockStorage), 'INR');
  assert.deepEqual(getKeys, ['stockpulse_currency']);
});
