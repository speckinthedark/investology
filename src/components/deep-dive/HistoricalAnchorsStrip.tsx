import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Table2 } from 'lucide-react';
import { DeepDiveFundamentals } from '../../types';
import { cn } from '../../lib/utils';

interface Props {
  fundamentals: DeepDiveFundamentals;
}

function getCurrencyPrefix(currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  if (code === 'JPY') return '¥';
  return `${code} `;
}

function formatCompactMoney(value: number | null | undefined, currency: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const prefix = getCurrencyPrefix(currency);
  if (abs >= 1e12) {
    return `${sign}${prefix}${(abs / 1e12).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}T`;
  }
  if (abs >= 1e9) {
    return `${sign}${prefix}${(abs / 1e9).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}B`;
  }
  if (abs >= 1e6) {
    return `${sign}${prefix}${(abs / 1e6).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}M`;
  }
  if (abs >= 1e3) {
    return `${sign}${prefix}${(abs / 1e3).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}K`;
  }
  return `${sign}${prefix}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatPct(
  value: number | null | undefined,
  opts?: { signed?: boolean; digits?: number },
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const digits = opts?.digits ?? 1;
  const sign = opts?.signed && value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

function formatShares(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) {
    return `${(value / 1e9).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}B`;
  }
  if (value >= 1e6) {
    return `${(value / 1e6).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}M`;
  }
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function cagrColor(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return 'text-zinc-500';
  if (value > 0) return 'text-emerald-400';
  if (value < 0) return 'text-rose-400';
  return 'text-zinc-300';
}

export default function HistoricalAnchorsStrip({ fundamentals }: Props) {
  const [showTable, setShowTable] = useState(false);
  const { anchors, latestBalanceSheet, annuals, currency, reportedCurrency, currencyMismatch } =
    fundamentals;
  const statementCurrency = currencyMismatch ? reportedCurrency : currency;

  const sortedAnnualsDesc = useMemo(
    () => [...annuals].sort((a, b) => b.fiscalYear - a.fiscalYear),
    [annuals],
  );

  const shareCagr = anchors.shareCountCagr5Y;
  const shareCagrTone =
    shareCagr == null || !Number.isFinite(shareCagr)
      ? 'text-zinc-500'
      : shareCagr < -0.1
        ? 'text-emerald-400'
        : shareCagr > 0.1
          ? 'text-amber-400'
          : 'text-zinc-300';
  const shareCagrSub =
    shareCagr == null || !Number.isFinite(shareCagr)
      ? '5Y Diluted Shares'
      : shareCagr < -0.1
        ? 'Net Buybacks (5Y)'
        : shareCagr > 0.1
          ? 'Net Dilution (5Y)'
          : 'Flat Share Count (5Y)';

  const netCash = latestBalanceSheet.netCash;
  const isNetCashPositive = Number.isFinite(netCash) && netCash >= 0;

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-zinc-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            Historical Anchors
          </span>
          <span className="text-[11px] text-zinc-500 tabular-nums">
            ({sortedAnnualsDesc.length}Y filings)
          </span>
        </div>
        {sortedAnnualsDesc.length > 0 && (
          <button
            type="button"
            onClick={() => setShowTable((prev) => !prev)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800/80 hover:bg-zinc-800 border border-zinc-700/60 text-[10px] font-bold uppercase tracking-widest text-zinc-300 hover:text-white transition-colors shrink-0"
          >
            <Table2 className="w-3.5 h-3.5 text-zinc-400" />
            <span>{showTable ? 'Hide' : 'Show'} {sortedAnnualsDesc.length}Y Table</span>
            {showTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Stat strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-zinc-800/70">
        {/* Revenue CAGRs */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
            Revenue CAGR
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: '3Y', value: anchors.revenueCagr3Y },
              { label: '5Y', value: anchors.revenueCagr5Y },
              { label: '10Y', value: anchors.revenueCagr10Y },
            ].map((item) => (
              <div key={item.label}>
                <div className="text-[9px] font-bold text-zinc-500">{item.label}</div>
                <div className={cn('text-xs font-bold tabular-nums mt-0.5', cagrColor(item.value))}>
                  {formatPct(item.value, { signed: true })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* FCF CAGRs */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
            FCF CAGR
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: '3Y', value: anchors.fcfCagr3Y },
              { label: '5Y', value: anchors.fcfCagr5Y },
              { label: '10Y', value: anchors.fcfCagr10Y },
            ].map((item) => (
              <div key={item.label}>
                <div className="text-[9px] font-bold text-zinc-500">{item.label}</div>
                <div className={cn('text-xs font-bold tabular-nums mt-0.5', cagrColor(item.value))}>
                  {formatPct(item.value, { signed: true })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Operating & FCF Margins */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
            5Y Avg Margins
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-[9px] font-bold text-zinc-500">Operating</div>
              <div className="text-xs font-bold text-zinc-100 tabular-nums mt-0.5">
                {formatPct(anchors.avgOperatingMargin5Y)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums">
                Latest {formatPct(anchors.latestOperatingMargin)}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold text-zinc-500">FCF</div>
              <div className="text-xs font-bold text-zinc-100 tabular-nums mt-0.5">
                {formatPct(anchors.avgFcfMargin5Y)}
              </div>
              <div className="text-[10px] text-zinc-500 tabular-nums">
                Latest {formatPct(anchors.latestFcfMargin)}
              </div>
            </div>
          </div>
        </div>

        {/* Net Cash / Debt */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
            {isNetCashPositive ? 'Net Cash' : 'Net Debt'}
          </div>
          <div
            className={cn(
              'text-sm font-bold tabular-nums',
              isNetCashPositive ? 'text-emerald-400' : 'text-rose-400',
            )}
          >
            {formatCompactMoney(Math.abs(netCash), statementCurrency)}
          </div>
          <div className="text-[10px] text-zinc-500 tabular-nums mt-1 truncate">
            Cash {formatCompactMoney(latestBalanceSheet.cashAndEquivalents, statementCurrency)} · Debt{' '}
            {formatCompactMoney(latestBalanceSheet.totalDebt, statementCurrency)}
          </div>
        </div>

        {/* Share Count CAGR */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
            Share Count CAGR
          </div>
          <div className={cn('text-sm font-bold tabular-nums', shareCagrTone)}>
            {formatPct(shareCagr, { signed: true })}
          </div>
          <div className="text-[10px] text-zinc-500 mt-1 truncate">
            {shareCagrSub}
          </div>
        </div>

        {/* SBC % of Revenue */}
        <div className="p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
            SBC % of Revenue
          </div>
          <div
            className={cn(
              'text-sm font-bold tabular-nums',
              anchors.latestSbcPctRevenue != null && anchors.latestSbcPctRevenue >= 8
                ? 'text-amber-400'
                : 'text-zinc-100',
            )}
          >
            {formatPct(anchors.latestSbcPctRevenue)}
          </div>
          <div className="text-[10px] text-zinc-500 tabular-nums mt-1 truncate">
            Diluted {formatShares(latestBalanceSheet.dilutedShares)}
          </div>
        </div>
      </div>

      {/* Collapsible Annual History Table */}
      {showTable && sortedAnnualsDesc.length > 0 && (
        <div className="border-t border-zinc-800 overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/50 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                <th className="py-2.5 px-4">Fiscal Year</th>
                <th className="py-2.5 px-4 text-right">Revenue</th>
                <th className="py-2.5 px-4 text-right">Operating Inc.</th>
                <th className="py-2.5 px-4 text-right">Free Cash Flow</th>
                <th className="py-2.5 px-4 text-right">FCF Margin</th>
                <th className="py-2.5 px-4 text-right">Diluted Shares</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-xs">
              {sortedAnnualsDesc.map((row) => {
                const fcfMargin =
                  row.freeCashFlow != null &&
                  row.revenue != null &&
                  Number.isFinite(row.freeCashFlow) &&
                  Number.isFinite(row.revenue) &&
                  row.revenue > 0
                    ? (row.freeCashFlow / row.revenue) * 100
                    : null;

                return (
                  <tr key={row.fiscalYear} className="hover:bg-zinc-800/30 transition-colors">
                    <td className="py-2 px-4 font-semibold text-zinc-200 tabular-nums">
                      FY{row.fiscalYear}
                      {row.date && (
                        <span className="ml-2 text-[10px] font-normal text-zinc-500">
                          {row.date}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right font-medium text-zinc-100 tabular-nums">
                      {formatCompactMoney(row.revenue, statementCurrency)}
                    </td>
                    <td
                      className={cn(
                        'py-2 px-4 text-right font-medium tabular-nums',
                        row.operatingIncome != null && row.operatingIncome < 0
                          ? 'text-rose-400'
                          : 'text-zinc-200',
                      )}
                    >
                      {formatCompactMoney(row.operatingIncome, statementCurrency)}
                    </td>
                    <td
                      className={cn(
                        'py-2 px-4 text-right font-medium tabular-nums',
                        row.freeCashFlow != null && row.freeCashFlow < 0
                          ? 'text-rose-400'
                          : 'text-zinc-100',
                      )}
                    >
                      {formatCompactMoney(row.freeCashFlow, statementCurrency)}
                    </td>
                    <td
                      className={cn(
                        'py-2 px-4 text-right font-medium tabular-nums',
                        fcfMargin != null && fcfMargin < 0
                          ? 'text-rose-400'
                          : fcfMargin != null && fcfMargin >= 20
                            ? 'text-emerald-400'
                            : 'text-zinc-300',
                      )}
                    >
                      {formatPct(fcfMargin)}
                    </td>
                    <td className="py-2 px-4 text-right text-zinc-300 tabular-nums">
                      {formatShares(row.dilutedShares)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
