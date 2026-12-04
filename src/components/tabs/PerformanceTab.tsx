import { useMemo, useState, ElementType } from 'react';
import { ResponsiveContainer, AreaChart, Area } from 'recharts';
import { TrendingUp, TrendingDown, Activity, BarChart3 } from 'lucide-react';
import { Holding, PortfolioSnapshot, StockData } from '../../types';
import { cn } from '../../lib/utils';
import { usePrivacy, HIDDEN } from '../../contexts/PrivacyContext';
import { useCurrency } from '../../contexts/CurrencyContext';
import type { FormatMoneyOptions } from '../../lib/currency';
import TickerLogo from '../shared/TickerLogo';
import PortfolioPerformanceChart from '../performance/PortfolioPerformanceChart';

interface Props {
  holdings: Holding[];
  stockPrices: Record<string, StockData>;
  totalStockValue: number;
  totalCostBasis: number;
  snapshots: PortfolioSnapshot[];
  isSnapshotsLoading: boolean;
  isCapturingSnapshot: boolean;
  onCaptureSnapshot: () => Promise<void>;
  onResearchTicker: (ticker: string) => void;
  isInitialPricesLoading?: boolean;
}

type EnrichedHolding = Holding & {
  price: number;
  marketValue: number;
  costBasis: number;
  gainDollar: number;
  gainPct: number;
  weight: number;
  beta: number | null;
  history: { date: string; price: number }[];
};

type SortKey = 'gainPct' | 'gainDollar' | 'marketValue' | 'weight';
type SortDir = 'asc' | 'desc';

export default function PerformanceTab({
  holdings,
  stockPrices,
  totalStockValue,
  totalCostBasis,
  snapshots,
  isSnapshotsLoading,
  isCapturingSnapshot,
  onCaptureSnapshot,
  onResearchTicker,
  isInitialPricesLoading,
}: Props) {
  const isHidden = usePrivacy();
  const { formatMoney } = useCurrency();
  const [sortKey, setSortKey] = useState<SortKey>('gainPct');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const enriched = useMemo<EnrichedHolding[]>(() => holdings.map((h) => {
    const price = stockPrices[h.ticker]?.price ?? h.averagePrice;
    const marketValue = h.shares * price;
    const costBasis = h.shares * h.averagePrice;
    const gainDollar = marketValue - costBasis;
    const gainPct = costBasis > 0 ? (gainDollar / costBasis) * 100 : 0;
    const weight = totalStockValue > 0 ? (marketValue / totalStockValue) * 100 : 0;
    return {
      ...h,
      price,
      marketValue,
      costBasis,
      gainDollar,
      gainPct,
      weight,
      beta: stockPrices[h.ticker]?.beta ?? null,
      history: stockPrices[h.ticker]?.history ?? [],
    };
  }), [holdings, stockPrices, totalStockValue]);

  const simpleReturn = totalCostBasis > 0
    ? ((totalStockValue - totalCostBasis) / totalCostBasis) * 100
    : 0;
  const unrealizedPL = totalStockValue - totalCostBasis;

  const bestPerformer = enriched.length > 0
    ? enriched.reduce((a, b) => (b.gainPct > a.gainPct ? b : a))
    : null;
  const worstPerformer = enriched.length > 0
    ? enriched.reduce((a, b) => (b.gainPct < a.gainPct ? b : a))
    : null;

  const portfolioBeta = useMemo(() => {
    const withBeta = enriched.filter((h) => h.beta != null);
    if (withBeta.length === 0) return null;
    const withBetaValue = withBeta.reduce((s, h) => s + h.marketValue, 0);
    if (withBetaValue === 0) return null;
    return withBeta.reduce((sum, h) => sum + (h.marketValue / withBetaValue) * h.beta!, 0);
  }, [enriched]);

  const maxAbsGainPct = useMemo(
    () => Math.max(...enriched.map((h) => Math.abs(h.gainPct)), 1),
    [enriched],
  );

  const sorted = useMemo(() => [...enriched].sort((a, b) => {
    const mul = sortDir === 'desc' ? -1 : 1;
    return mul * (a[sortKey] - b[sortKey]);
  }), [enriched, sortKey, sortDir]);

  const topContributors = useMemo(() => {
    const byGain = [...enriched].sort((a, b) => b.gainDollar - a.gainDollar);
    const winners = byGain.filter((h) => h.gainDollar > 0).slice(0, 3);
    const losers = [...byGain].filter((h) => h.gainDollar < 0).slice(-2).reverse();
    const maxAbs = Math.max(
      ...winners.map((h) => h.gainDollar),
      ...losers.map((h) => Math.abs(h.gainDollar)),
      1,
    );
    return { winners, losers, maxAbs };
  }, [enriched]);

  const hasMissingInitialPrices = Boolean(
    isInitialPricesLoading && holdings.some((h) => !stockPrices[h.ticker]),
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  return (
    <div className="flex flex-col gap-6">

      <PortfolioPerformanceChart
        snapshots={snapshots}
        isLoading={isSnapshotsLoading}
        isCapturing={isCapturingSnapshot}
        onCaptureSnapshot={onCaptureSnapshot}
      />

      {/* ── Stat cards ── */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <StatCard
          label="Unrealized P/L"
          value={isHidden ? HIDDEN : formatMoney(unrealizedPL, { signed: true })}
          sub={isHidden ? `${HIDDEN} cost basis` : `${formatMoney(totalCostBasis)} cost basis`}
          positive={unrealizedPL >= 0}
          icon={unrealizedPL >= 0 ? TrendingUp : TrendingDown}
          isLoading={!isHidden && hasMissingInitialPrices}
        />
        <StatCard
          label="Total Gain"
          value={`${simpleReturn >= 0 ? '+' : ''}${simpleReturn.toFixed(2)}%`}
          sub="vs cost basis"
          positive={simpleReturn >= 0}
          icon={simpleReturn >= 0 ? TrendingUp : TrendingDown}
          isLoading={hasMissingInitialPrices}
        />
        <StatCard
          label="Best Performer"
          value={bestPerformer ? `${bestPerformer.gainPct >= 0 ? '+' : ''}${bestPerformer.gainPct.toFixed(1)}%` : '—'}
          sub={bestPerformer?.ticker ?? 'No holdings'}
          positive={bestPerformer ? bestPerformer.gainPct >= 0 : null}
          icon={TrendingUp}
          isLoading={hasMissingInitialPrices}
        />
        <StatCard
          label="Worst Performer"
          value={worstPerformer ? `${worstPerformer.gainPct >= 0 ? '+' : ''}${worstPerformer.gainPct.toFixed(1)}%` : '—'}
          sub={worstPerformer?.ticker ?? 'No holdings'}
          positive={worstPerformer ? worstPerformer.gainPct >= 0 : null}
          icon={TrendingDown}
          isLoading={hasMissingInitialPrices}
        />
        <StatCard
          label="Portfolio Beta"
          value={portfolioBeta != null ? portfolioBeta.toFixed(2) : '—'}
          sub={portfolioBeta != null ? 'weighted by mkt value' : 'No beta data'}
          positive={null}
          icon={Activity}
          isLoading={hasMissingInitialPrices}
        />
      </div>

      {/* ── Two-column body ── */}
      <div className="grid grid-cols-1 md:grid-cols-[3fr_2fr] gap-6 items-start">
        {/* Left: holdings table */}
        <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800">
          <h3 className="text-xl font-bold italic text-white mb-6">Holdings Performance</h3>
          {sorted.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 text-zinc-600 h-40">
              <BarChart3 className="w-6 h-6 opacity-30" />
              <p className="text-sm italic">Add holdings to see performance breakdown.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div style={{ minWidth: '600px' }}>
                <div className="grid grid-cols-[1.4fr_1.8fr_1fr_1fr_0.8fr_80px] gap-3 pb-3 border-b border-zinc-800">
                  <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-600">Ticker</div>
                  <HeaderCell label="Gain %" sortKey="gainPct" activeSortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
                  <HeaderCell label="Unrealized P/L" sortKey="gainDollar" activeSortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
                  <HeaderCell label="Mkt Value" sortKey="marketValue" activeSortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
                  <HeaderCell label="Weight" sortKey="weight" activeSortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
                  <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-600">History</div>
                </div>
                {sorted.map((h) => (
                  <HoldingRow
                    key={h.ticker}
                    holding={h}
                    isHidden={isHidden}
                    maxAbsGainPct={maxAbsGainPct}
                    isLoading={Boolean(isInitialPricesLoading && !stockPrices[h.ticker])}
                    formatMoney={formatMoney}
                    onResearchTicker={onResearchTicker}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
        {/* Right: attribution */}
        <div className="flex flex-col gap-6">

          {/* Top Contributors */}
          <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800">
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Top Contributors</div>
            <p className="text-xs text-zinc-600 mb-5">Dollar P/L · top 3 winners & bottom 2 losers</p>
            {hasMissingInitialPrices && topContributors.winners.length === 0 && topContributors.losers.length === 0 ? (
              <div className="flex flex-col gap-2" aria-label="Loading top contributors">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-7 w-full rounded bg-zinc-800/70 animate-pulse" />
                ))}
              </div>
            ) : topContributors.winners.length === 0 && topContributors.losers.length === 0 ? (
              <div className="flex items-center justify-center h-24 text-zinc-600 text-sm italic">No data</div>
            ) : (
              <div className="flex flex-col gap-1">
                {topContributors.winners.map((h) => (
                  <ContributorRow
                    key={h.ticker}
                    holding={h}
                    maxAbs={topContributors.maxAbs}
                    isWinner={true}
                    isHidden={isHidden}
                    formatMoney={formatMoney}
                    onResearchTicker={onResearchTicker}
                  />
                ))}
                {topContributors.losers.length > 0 && (
                  <div className="h-px bg-zinc-800 my-1" />
                )}
                {topContributors.losers.map((h) => (
                  <ContributorRow
                    key={h.ticker}
                    holding={h}
                    maxAbs={topContributors.maxAbs}
                    isWinner={false}
                    isHidden={isHidden}
                    formatMoney={formatMoney}
                    onResearchTicker={onResearchTicker}
                  />
                ))}
              </div>
            )}
          </div>

        </div>
      </div>

    </div>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

function StatCard({
  label, value, sub, positive, icon: Icon, isLoading,
}: {
  label: string;
  value: string;
  sub: string;
  positive: boolean | null;
  icon: ElementType;
  isLoading?: boolean;
}) {
  const color = isLoading || positive === null ? 'text-zinc-500' : positive ? 'text-emerald-400' : 'text-rose-400';
  return (
    <div className="bg-zinc-900 rounded-xl p-6 border border-zinc-800 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">{label}</div>
        <Icon className={cn('w-4 h-4 shrink-0', color)} />
      </div>
      {isLoading ? (
        <div className="h-9 w-28 rounded bg-zinc-800 animate-pulse" aria-label={`Loading ${label}`} />
      ) : (
        <div className={cn('text-3xl font-light tracking-tighter tabular-nums', color)}>{value}</div>
      )}
      {isLoading ? (
        <div className="h-3.5 w-20 rounded bg-zinc-800/70 animate-pulse" />
      ) : (
        <div className="text-[10px] text-zinc-600 leading-snug tabular-nums">{sub}</div>
      )}
    </div>
  );
}

function Sparkline({
  ticker,
  history,
  isLoading,
}: {
  ticker: string;
  history: { date: string; price: number }[];
  isLoading?: boolean;
}) {
  if (history.length < 2) {
    return isLoading ? (
      <div className="h-6 w-full bg-zinc-800 rounded animate-pulse" aria-label={`Loading ${ticker} history`} />
    ) : (
      <span className="text-[10px] text-zinc-600">No data</span>
    );
  }
  const first = history[0].price;
  const last = history[history.length - 1].price;
  const color = last >= first ? '#34d399' : '#f87171';
  const gradId = `spark-${ticker}`;
  return (
    <ResponsiveContainer width="100%" height={24}>
      <AreaChart data={history} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.3} />
            <stop offset="95%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          type="monotone"
          dataKey="price"
          stroke={color}
          strokeWidth={1.5}
          fill={`url(#${gradId})`}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function HoldingRow({
  holding, isHidden, maxAbsGainPct, isLoading, formatMoney, onResearchTicker,
}: {
  holding: EnrichedHolding;
  isHidden: boolean;
  maxAbsGainPct: number;
  isLoading: boolean;
  formatMoney: (usdAmount: number, opts?: FormatMoneyOptions) => string;
  onResearchTicker: (ticker: string) => void;
}) {
  const positive = holding.gainPct >= 0;
  const barWidth = maxAbsGainPct > 0 ? (Math.abs(holding.gainPct) / maxAbsGainPct) * 100 : 0;
  const barColor = positive ? '#34d399' : '#f87171';
  const gainLabel = isHidden ? HIDDEN : formatMoney(holding.gainDollar, { signed: true });
  const valueLabel = isHidden ? HIDDEN : formatMoney(holding.marketValue);

  return (
    <button
      type="button"
      onClick={() => onResearchTicker(holding.ticker)}
      aria-label={`Research ${holding.ticker}`}
      className="w-[calc(100%+1rem)] text-left grid grid-cols-[1.4fr_1.8fr_1fr_1fr_0.8fr_80px] gap-3 py-3 border-b border-zinc-800/50 last:border-0 items-center hover:bg-zinc-800/40 -mx-2 px-2 rounded-lg transition-colors cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500/60"
    >
      <div className="flex items-center gap-2 min-w-0">
        <TickerLogo ticker={holding.ticker} size="sm" />
        <span className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors truncate">{holding.ticker}</span>
      </div>
      {isLoading ? (
        <>
          <div className="flex items-center gap-2">
            <div className="h-4 w-14 rounded bg-zinc-800 animate-pulse flex-shrink-0" />
            <div className="flex-1 h-1.5 bg-zinc-800 rounded-full animate-pulse" />
          </div>
          <div>
            {isHidden ? (
              <span className="text-sm text-zinc-400 tabular-nums">{HIDDEN}</span>
            ) : (
              <div className="h-4 w-20 rounded bg-zinc-800 animate-pulse" />
            )}
          </div>
          <div>
            {isHidden ? (
              <span className="text-sm text-zinc-400 tabular-nums">{HIDDEN}</span>
            ) : (
              <div className="h-4 w-20 rounded bg-zinc-800 animate-pulse" />
            )}
          </div>
          <div className="h-4 w-10 rounded bg-zinc-800 animate-pulse" />
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className={cn('text-sm font-bold w-16 flex-shrink-0 tabular-nums', positive ? 'text-emerald-400' : 'text-rose-400')}>
              {holding.gainPct >= 0 ? '+' : ''}{holding.gainPct.toFixed(2)}%
            </span>
            <div className="flex-1 h-1.5 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${barWidth}%`, backgroundColor: barColor, opacity: 0.75 }}
              />
            </div>
          </div>
          <div className={cn('text-sm tabular-nums', positive ? 'text-emerald-400' : 'text-rose-400')}>{gainLabel}</div>
          <div className="text-sm text-zinc-400 tabular-nums">{valueLabel}</div>
          <div className="text-sm text-zinc-400 tabular-nums">{holding.weight.toFixed(1)}%</div>
        </>
      )}
      <Sparkline ticker={holding.ticker} history={holding.history} isLoading={isLoading} />
    </button>
  );
}

function HeaderCell({
  label, sortKey, activeSortKey, sortDir, onSort,
}: {
  label: string;
  sortKey: SortKey;
  activeSortKey: SortKey;
  sortDir: SortDir;
  onSort: (k: SortKey) => void;
}) {
  const isActive = sortKey === activeSortKey;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest text-zinc-600 hover:text-zinc-400 transition-colors"
    >
      {label}
      <span className={isActive ? 'text-zinc-300' : 'text-zinc-700'}>
        {isActive ? (sortDir === 'desc' ? '↓' : '↑') : '↕'}
      </span>
    </button>
  );
}

function ContributorRow({
  holding, maxAbs, isWinner, isHidden, formatMoney, onResearchTicker,
}: {
  holding: EnrichedHolding;
  maxAbs: number;
  isWinner: boolean;
  isHidden: boolean;
  formatMoney: (usdAmount: number, opts?: FormatMoneyOptions) => string;
  onResearchTicker: (ticker: string) => void;
}) {
  const barPct = (Math.abs(holding.gainDollar) / maxAbs) * 46;
  const color = isWinner ? '#34d399' : '#f87171';
  const label = isHidden
    ? HIDDEN
    : formatMoney(holding.gainDollar, { signed: true, decimals: 0 });

  return (
    <button
      type="button"
      onClick={() => onResearchTicker(holding.ticker)}
      aria-label={`Research ${holding.ticker}`}
      className="w-[calc(100%+1rem)] -mx-2 px-2 rounded-lg hover:bg-zinc-800/40 transition-colors cursor-pointer flex items-center gap-2 h-8 text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60"
    >
      <span className="w-12 truncate text-xs font-bold text-white group-hover:text-blue-400 transition-colors flex-shrink-0">{holding.ticker}</span>
      <div className="flex-1 flex justify-end">
        {!isWinner && (
          <div className="h-3.5 rounded-sm opacity-75" style={{ width: `${barPct}%`, backgroundColor: color }} />
        )}
      </div>
      <div className="w-px h-4 bg-zinc-700 flex-shrink-0" />
      <div className="flex-1">
        {isWinner && (
          <div className="h-3.5 rounded-sm opacity-75" style={{ width: `${barPct}%`, backgroundColor: color }} />
        )}
      </div>
      <span className="w-20 text-right text-xs font-bold tabular-nums flex-shrink-0" style={{ color }}>{label}</span>
    </button>
  );
}
