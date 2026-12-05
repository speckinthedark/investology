import { useState, useEffect, useRef, useCallback } from 'react';
import { User } from 'firebase/auth';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, Eye, EyeOff } from 'lucide-react';
import { Toaster, toast } from 'sonner';

import { useAuth } from './hooks/useAuth';
import { usePortfolio } from './hooks/usePortfolio';
import { useEarningsStories } from './hooks/useEarningsStories';
import { useEarningsPrep } from './hooks/useEarningsPrep';
import { useSnapshots } from './hooks/useSnapshots';
import { useValuations } from './hooks/useValuations';
import { usePortfolioManagement } from './hooks/usePortfolioManagement';
import { fetchStockData, fetchSP500YTD, fetchFXRates } from './services/stockService';

import LoginPage from './components/LoginPage';
import ErrorBoundary from './components/ErrorBoundary';
import Sidebar, { Tab } from './components/Sidebar';
import MobileBottomNav from './components/MobileBottomNav';
import AccountMenu from './components/AccountMenu';
import PullToRefresh from './components/PullToRefresh';
import SnaptradeStatusPill from './components/shared/SnaptradeStatusPill';
import ConfirmDialog from './components/ConfirmDialog';
import CashBalanceModal from './components/CashBalanceModal';
import CommandPalette from './components/CommandPalette';
import AssetDetailPanel from './components/AssetDetailPanel';
import ImportGuidePanel from './components/ImportGuidePanel';
import OverviewTab from './components/tabs/OverviewTab';
import TransactionsTab from './components/tabs/TransactionsTab';
import PerformanceTab from './components/tabs/PerformanceTab';
import ResearchTab from './components/tabs/ResearchTab';
import DeepDiveTab from './components/tabs/DeepDiveTab';
import ConnectionsTab from './components/tabs/ConnectionsTab';
import EarningsPrepTab from './components/tabs/EarningsPrepTab';
import PortfolioManagementTab from './components/tabs/PortfolioManagementTab';
import { useSnaptrade } from './hooks/useSnaptrade';

import {
  EarningsStory,
  Holding,
  PortfolioSnapshot,
  SaveStoryInput,
  SnaptradeAccount,
  StockData,
  Transaction,
} from './types';
import { cn } from './lib/utils';
import { PrivacyContext, usePrivacy, HIDDEN } from './contexts/PrivacyContext';
import { CurrencyProvider, useCurrency } from './contexts/CurrencyContext';
import { FxRates } from './lib/currency';
import { parseUrlState, buildUrlSearch } from './lib/urlState';

function getInitialNavState(): { tab: Tab; ticker: string | null; isSnaptradeReturn: boolean } {
  const params = new URLSearchParams(window.location.search);
  if (params.get('snaptrade_auth') === 'success') {
    return { tab: 'connections', ticker: null, isSnaptradeReturn: true };
  }
  const parsed = parseUrlState(window.location.search);
  return { tab: parsed.tab, ticker: parsed.ticker, isSnaptradeReturn: false };
}

function formatUpdatedLabel(updatedAt: Date): string {
  const mins = Math.floor(Math.max(0, Date.now() - updatedAt.getTime()) / 60_000);
  if (mins < 1) return 'Updated Just now';
  if (mins < 60) return `Updated ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Updated ${hours}h ago`;
  return `Updated ${Math.floor(hours / 24)}d ago`;
}

interface KPIHeaderProps {
  activeTab: Tab;
  user: User;
  onLogout: () => void;
  totalPortfolioValue: number;
  cashBalance: number;
  totalPortfolioGain: number;
  totalPortfolioGainPct: number;
  totalDayChange: number;
  totalDayChangePct: number;
  sp500YTD: number | null;
  isLoadingPrices: boolean;
  pricesUpdatedAt: Date | null;
  onToggleHidden: () => void;
  onOpenCashModal: () => void;
  snaptradeAccounts: SnaptradeAccount[];
  snaptradeLastSyncedAt: string | null;
  snaptradeIsSyncing: boolean;
  snaptradeSyncError: boolean;
  onNavigateToConnections: () => void;
}

function KPIHeader({
  activeTab,
  user,
  onLogout,
  totalPortfolioValue,
  cashBalance,
  totalPortfolioGain,
  totalPortfolioGainPct,
  totalDayChange,
  totalDayChangePct,
  sp500YTD,
  isLoadingPrices,
  pricesUpdatedAt,
  onToggleHidden,
  onOpenCashModal,
  snaptradeAccounts,
  snaptradeLastSyncedAt,
  snaptradeIsSyncing,
  snaptradeSyncError,
  onNavigateToConnections,
}: KPIHeaderProps) {
  const isHidden = usePrivacy();
  const { currency, cycleCurrency, formatMoney } = useCurrency();
  const [, setTimeTick] = useState(0);

  useEffect(() => {
    if (!pricesUpdatedAt) return;
    const id = window.setInterval(() => setTimeTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, [pricesUpdatedAt]);

  const updatedLabel = pricesUpdatedAt ? formatUpdatedLabel(pricesUpdatedAt) : null;
  const isHero = activeTab === 'overview' || activeTab === 'performance';

  if (!isHero) {
    return (
      <div className="h-12 bg-zinc-900 border-b border-zinc-800 px-4 sm:px-6 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-hidden">
          {isHidden ? (
            <span className="text-sm sm:text-base font-bold text-white tabular-nums whitespace-nowrap">
              {HIDDEN}
            </span>
          ) : isLoadingPrices ? (
            <div className="h-5 w-24 rounded bg-zinc-800 animate-pulse" aria-label="Loading portfolio value" />
          ) : (
            <span className="text-sm sm:text-base font-bold text-white tabular-nums whitespace-nowrap truncate min-w-0">
              {formatMoney(totalPortfolioValue)}
            </span>
          )}

          {isLoadingPrices ? (
            <div className="h-4 w-20 rounded bg-zinc-800 animate-pulse" aria-label="Loading today change" />
          ) : (
            <span
              className={cn(
                'text-xs font-bold tabular-nums whitespace-nowrap shrink-0',
                totalDayChange >= 0 ? 'text-emerald-400' : 'text-rose-400',
              )}
            >
              <span className="hidden sm:inline">
                {isHidden ? HIDDEN : formatMoney(totalDayChange, { signed: true })}{' '}
              </span>
              ({totalDayChangePct >= 0 ? '+' : ''}{totalDayChangePct.toFixed(2)}%)
            </span>
          )}

          <button
            onClick={cycleCurrency}
            className="px-1.5 py-0.5 rounded text-[9px] font-black tracking-widest text-zinc-500 hover:text-zinc-300 border border-zinc-700/60 hover:border-zinc-500 transition-colors shrink-0"
            title="Toggle currency"
            aria-label={`Display currency: ${currency}. Click to switch.`}
          >
            {currency}
          </button>

          <button
            onClick={onToggleHidden}
            className="p-1 text-zinc-600 hover:text-zinc-400 transition-colors shrink-0"
            title={isHidden ? 'Show values' : 'Hide values'}
            aria-label={isHidden ? 'Show values' : 'Hide values'}
          >
            {isHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {updatedLabel && (
            <span className="hidden sm:inline text-[11px] text-zinc-500 whitespace-nowrap tabular-nums">
              {updatedLabel}
            </span>
          )}
          <SnaptradeStatusPill
            accounts={snaptradeAccounts}
            lastSyncedAt={snaptradeLastSyncedAt}
            isSyncing={snaptradeIsSyncing}
            syncError={snaptradeSyncError}
            onNavigateToConnections={onNavigateToConnections}
          />
          <div className="md:hidden">
            <AccountMenu user={user} onLogout={onLogout} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative bg-zinc-900 border-b border-zinc-800 px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
      <div className="absolute top-3 right-4 sm:right-6 flex items-center gap-2">
        {updatedLabel && (
          <span className="hidden sm:inline text-[11px] text-zinc-500 whitespace-nowrap tabular-nums">
            {updatedLabel}
          </span>
        )}
        <SnaptradeStatusPill
          accounts={snaptradeAccounts}
          lastSyncedAt={snaptradeLastSyncedAt}
          isSyncing={snaptradeIsSyncing}
          syncError={snaptradeSyncError}
          onNavigateToConnections={onNavigateToConnections}
        />
        <div className="md:hidden">
          <AccountMenu user={user} onLogout={onLogout} />
        </div>
      </div>
      <div>
        <div className="text-xs font-bold uppercase tracking-widest text-zinc-500 mb-1 pr-20 sm:pr-44">
          Total Portfolio Value
        </div>
        <div className="flex items-center gap-2 mb-3 sm:mb-4">
          {isHidden ? (
            <div className="text-3xl sm:text-6xl font-light tracking-tighter text-white tabular-nums">
              {HIDDEN}
            </div>
          ) : isLoadingPrices ? (
            <div
              className="h-9 sm:h-[60px] w-48 sm:w-72 rounded-lg bg-zinc-800 animate-pulse"
              aria-label="Loading total portfolio value"
            />
          ) : (
            <div className="text-3xl sm:text-6xl font-light tracking-tighter text-white tabular-nums">
              {formatMoney(totalPortfolioValue)}
            </div>
          )}
          <div className="flex items-center gap-1.5 shrink-0 self-end mb-1 sm:mb-2">
            <button
              onClick={cycleCurrency}
              className="px-1.5 py-0.5 rounded text-[9px] font-black tracking-widest text-zinc-500 hover:text-zinc-300 border border-zinc-700/60 hover:border-zinc-500 transition-colors"
              title="Toggle currency"
              aria-label={`Display currency: ${currency}. Click to switch.`}
            >
              {currency}
            </button>
            <button
              onClick={onToggleHidden}
              className="p-1.5 text-zinc-600 hover:text-zinc-400 transition-colors"
              title={isHidden ? 'Show values' : 'Hide values'}
              aria-label={isHidden ? 'Show values' : 'Hide values'}
            >
              {isHidden ? <EyeOff className="w-4 h-4 sm:w-5 sm:h-5" /> : <Eye className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-4 overflow-x-auto md:overflow-visible md:flex-wrap md:gap-8 [-webkit-overflow-scrolling:touch] no-scrollbar">
          <button
            onClick={onOpenCashModal}
            className="text-left hover:bg-zinc-800/50 rounded-lg transition-colors px-2 py-1 -mx-2 -my-1 shrink-0"
          >
            <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-0.5">Cash</div>
            <div className="text-base font-black text-blue-400 tabular-nums">
              {isHidden ? HIDDEN : formatMoney(cashBalance)}
            </div>
          </button>
          <div className="shrink-0">
            <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-0.5">Total Gain</div>
            {isLoadingPrices ? (
              <div className="h-6 w-36 rounded bg-zinc-800 animate-pulse" aria-label="Loading total gain" />
            ) : (
              <div className={cn('text-base font-black tabular-nums', totalPortfolioGain >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                {isHidden ? HIDDEN : formatMoney(totalPortfolioGain, { signed: true })}
                {' '}({totalPortfolioGainPct >= 0 ? '+' : ''}{totalPortfolioGainPct.toFixed(2)}%)
              </div>
            )}
          </div>
          <div className="shrink-0">
            <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-0.5">Today</div>
            {isLoadingPrices ? (
              <div className="h-6 w-32 rounded bg-zinc-800 animate-pulse" aria-label="Loading today change" />
            ) : (
              <div className={cn('text-base font-black tabular-nums', totalDayChange >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                {isHidden ? HIDDEN : formatMoney(totalDayChange, { signed: true })}
                {' '}({totalDayChangePct >= 0 ? '+' : ''}{totalDayChangePct.toFixed(2)}%)
              </div>
            )}
          </div>
          {sp500YTD !== null && (
            <div className="shrink-0">
              <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-0.5">S&amp;P 500 YTD</div>
              <div className={cn('text-base font-black tabular-nums', sp500YTD >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                {`${sp500YTD >= 0 ? '+' : ''}${sp500YTD.toFixed(2)}%`}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const { user, isReady, login, logout } = useAuth();
  const { holdings, transactions, cashBalance, cashSource, cashSyncedAt, firestoreError, setCashBalance, bulkImportTransactions, deleteTransaction, deleteHolding, clearAllTransactions } = usePortfolio(user);
  const { stories, saveStory, deleteStory } = useEarningsStories(user);
  const snaptrade = useSnaptrade(user);
  const { snapshots, isLoading: isSnapshotsLoading, isCapturing: isCapturingSnapshot, captureSnapshot } = useSnapshots(user);

  const [initialNav] = useState(getInitialNavState);
  const [stockPrices, setStockPrices] = useState<Record<string, StockData>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasLoadedPrices, setHasLoadedPrices] = useState(false);
  const [pricesUpdatedAt, setPricesUpdatedAt] = useState<Date | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>(initialNav.tab);

  const [isHidden, setIsHidden] = useState(false);
  const [routeTicker, setRouteTicker] = useState<string | null>(initialNav.ticker);
  const [sp500YTD, setSP500YTD] = useState<number | null>(null);
  const [fxRates, setFxRates] = useState<FxRates>({ INR: null, AUD: null });
  const [showCashModal, setShowCashModal] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ message: string; onConfirm: () => void } | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [showImportGuide, setShowImportGuide] = useState(false);

  const pendingSnaptradeAuth = useRef(initialNav.isSnaptradeReturn);
  const holdingsRef = useRef(holdings);
  holdingsRef.current = holdings;
  const attemptedTickersRef = useRef<Set<string>>(new Set());
  const refreshSessionRef = useRef(0);
  const inFlightRefreshCountRef = useRef(0);
  const prevUidRef = useRef<string | null>(user?.uid ?? null);

  const navigate = useCallback((nextTab: Tab, nextTicker: string | null = null, replace = false) => {
    const normalizedTicker =
      nextTab === 'research' || nextTab === 'earnings-prep' || nextTab === 'deep-dive'
        ? (nextTicker?.trim().toUpperCase() || null)
        : null;
    setActiveTab(nextTab);
    setRouteTicker(normalizedTicker);

    const targetSearch = buildUrlSearch(nextTab, normalizedTicker);
    if (targetSearch !== window.location.search) {
      const nextUrl = `${window.location.pathname}${targetSearch}`;
      if (replace) {
        history.replaceState(null, '', nextUrl);
      } else {
        history.pushState(null, '', nextUrl);
      }
    }
  }, []);

  const refreshPrices = useCallback(async (tickersToFetch?: string[]) => {
    const isManual = tickersToFetch === undefined;
    const rawTargets = isManual ? holdingsRef.current.map((h) => h.ticker) : tickersToFetch;
    const uniqueTargets = [...new Set(rawTargets)];

    if (isManual) {
      attemptedTickersRef.current.clear();
    }
    uniqueTargets.forEach((t) => attemptedTickersRef.current.add(t));

    if (uniqueTargets.length === 0) return;

    const sessionId = refreshSessionRef.current;
    inFlightRefreshCountRef.current += 1;
    setIsRefreshing(true);

    try {
      const results = await Promise.allSettled(
        uniqueTargets.map((ticker) => fetchStockData(ticker).then((data) => [ticker, data] as const)),
      );
      if (sessionId !== refreshSessionRef.current) return;

      const nextEntries: Record<string, StockData> = {};
      const failedTickers: string[] = [];

      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          const [ticker, data] = res.value;
          nextEntries[ticker] = data;
        } else {
          failedTickers.push(uniqueTargets[idx]);
        }
      });

      if (Object.keys(nextEntries).length > 0) {
        setStockPrices((prev) => ({ ...prev, ...nextEntries }));
        setPricesUpdatedAt(new Date());
      }

      if (failedTickers.length > 0) {
        const preview = failedTickers.slice(0, 3).join(', ');
        const extra = failedTickers.length > 3 ? ` and ${failedTickers.length - 3} more` : '';
        toast.warning(`Failed to refresh: ${preview}${extra}`);
      }
    } finally {
      if (sessionId === refreshSessionRef.current) {
        inFlightRefreshCountRef.current = Math.max(0, inFlightRefreshCountRef.current - 1);
        if (inFlightRefreshCountRef.current === 0) {
          setIsRefreshing(false);
          setHasLoadedPrices(true);
        }
      }
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    void refreshPrices();
  }, [refreshPrices]);

  useEffect(() => {
    const currentUid = user?.uid ?? null;
    if (prevUidRef.current === currentUid) return;
    prevUidRef.current = currentUid;
    refreshSessionRef.current += 1;
    inFlightRefreshCountRef.current = 0;
    attemptedTickersRef.current.clear();
    setStockPrices({});
    setHasLoadedPrices(false);
    setPricesUpdatedAt(null);
    setIsRefreshing(false);
  }, [user?.uid]);

  useEffect(() => {
    const currentTickers = new Set(holdings.map((h) => h.ticker));
    for (const ticker of attemptedTickersRef.current) {
      if (!currentTickers.has(ticker)) {
        attemptedTickersRef.current.delete(ticker);
      }
    }

    if (!user || holdings.length === 0) {
      setHasLoadedPrices(false);
      return;
    }

    const missing = holdings
      .map((h) => h.ticker)
      .filter((t) => !stockPrices[t] && !attemptedTickersRef.current.has(t));

    if (missing.length > 0) {
      void refreshPrices(missing);
    } else if (inFlightRefreshCountRef.current === 0) {
      setHasLoadedPrices(true);
    }
  // Only re-evaluate missing quotes when holdings or user changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdings, user?.uid, refreshPrices]);

  useEffect(() => { fetchSP500YTD().then(setSP500YTD); }, []);
  useEffect(() => { fetchFXRates().then(setFxRates); }, []);

  // Normalize OAuth redirect URL back from SnapTrade portal while preserving pending auth flag
  useEffect(() => {
    if (initialNav.isSnaptradeReturn) {
      const targetUrl = window.location.pathname + buildUrlSearch('connections', null);
      if (window.location.pathname + window.location.search !== targetUrl) {
        history.replaceState(null, '', targetUrl);
      }
    }
  }, [initialNav.isSnaptradeReturn]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseUrlState(window.location.search);
      setActiveTab(parsed.tab);
      setRouteTicker(parsed.ticker);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const syncFromSnaptrade = async ({
    transactions: syncedTxs,
    cashBalance: syncedCash,
    cashSynced,
  }: {
    transactions: Omit<Transaction, 'id'>[];
    cashBalance: number | null;
    cashSynced: boolean;
  }) => {
    await clearAllTransactions();
    await bulkImportTransactions(syncedTxs);
    if (cashSynced && syncedCash !== null) {
      await setCashBalance(syncedCash, 'snaptrade');
    }
  };

  useEffect(() => {
    if (!snaptrade.credentials) return;
    if (pendingSnaptradeAuth.current) {
      pendingSnaptradeAuth.current = false;
      snaptrade.refreshAccounts();
      snaptrade.sync(syncFromSnaptrade);
      return;
    }
    const lastSync = snaptrade.lastSyncedAt ? new Date(snaptrade.lastSyncedAt) : null;
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    if (!lastSync || lastSync < oneHourAgo) {
      snaptrade.sync(syncFromSnaptrade);
    }
  // snaptrade.sync is a new reference every render; adding it would loop
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snaptrade.credentials]);

  const totalValue = holdings.reduce((acc, h) => acc + h.shares * (stockPrices[h.ticker]?.price ?? h.averagePrice), 0);
  const totalPortfolioValue = totalValue + cashBalance;
  const totalCostBasis = holdings.reduce((acc, h) => acc + h.shares * h.averagePrice, 0);
  const totalPortfolioGain = totalValue - totalCostBasis;
  const totalPortfolioGainPct = totalCostBasis > 0 ? (totalPortfolioGain / totalCostBasis) * 100 : 0;
  const totalDayChange = holdings.reduce((acc, h) => acc + h.shares * (stockPrices[h.ticker]?.change ?? 0), 0);
  const totalDayChangePct = totalPortfolioValue - totalDayChange > 0 ? (totalDayChange / (totalPortfolioValue - totalDayChange)) * 100 : 0;
  const isInitialPricesLoading = holdings.length > 0 && !hasLoadedPrices;

  const connectionStatus: 'connected' | 'error' | 'disconnected' = snaptrade.syncError
    ? 'error'
    : snaptrade.accounts.length > 0
    ? 'connected'
    : 'disconnected';

  const handleExport = () => {
    const sorted = [...transactions].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const header = 'date,type,ticker,shares,price';
    const rows = sorted.map((tx) => `${tx.timestamp},${tx.type},${tx.ticker},${tx.shares},${tx.price}`);
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stockpulse-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteTransaction = (id: string, ticker: string) => {
    setConfirmAction({
      message: ticker === 'CASH' ? 'Delete this cash transaction?' : `Delete this ${ticker} transaction?`,
      onConfirm: () => { deleteTransaction(id, ticker); setConfirmAction(null); },
    });
  };

  const handleDeleteHolding = (ticker: string) => {
    setConfirmAction({
      message: `Remove all data for ${ticker}? Individual transactions will not be deleted.`,
      onConfirm: () => { deleteHolding(ticker); setConfirmAction(null); },
    });
  };

  const handleClearAll = () => {
    const count = transactions.length;
    setConfirmAction({
      message: `This will permanently delete all ${count} transactions and reset your portfolio to zero. Are you sure?`,
      onConfirm: () => setConfirmAction({
        message: `Second confirmation: all ${count} transactions will be gone forever. There is no undo.`,
        onConfirm: () => { clearAllTransactions(); setConfirmAction(null); },
      }),
    });
  };

  if (!isReady) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-zinc-950">
        <RefreshCw className="w-7 h-7 animate-spin text-zinc-600" />
      </div>
    );
  }

  if (!user) return <LoginPage onLogin={login} />;

  return (
    <ErrorBoundary>
    <CurrencyProvider fxRates={fxRates}>
    <PrivacyContext.Provider value={isHidden}>
      <AppShell
        user={user}
        onLogout={logout}
        activeTab={activeTab}
        routeTicker={routeTicker}
        onNavigate={navigate}
        holdings={holdings}
        transactions={transactions}
        stockPrices={stockPrices}
        cashBalance={cashBalance}
        cashSource={cashSource}
        cashSyncedAt={cashSyncedAt}
        firestoreError={firestoreError}
        totalValue={totalValue}
        totalPortfolioValue={totalPortfolioValue}
        totalCostBasis={totalCostBasis}
        totalPortfolioGain={totalPortfolioGain}
        totalPortfolioGainPct={totalPortfolioGainPct}
        totalDayChange={totalDayChange}
        totalDayChangePct={totalDayChangePct}
        sp500YTD={sp500YTD}
        isRefreshing={isRefreshing}
        isInitialPricesLoading={isInitialPricesLoading}
        pricesUpdatedAt={pricesUpdatedAt}
        onManualRefresh={handleManualRefresh}
        onTogglePrivacy={() => setIsHidden((h) => !h)}
        stories={stories}
        onSaveStory={saveStory}
        onDeleteStory={deleteStory}
        snaptrade={snaptrade}
        connectionStatus={connectionStatus}
        onSyncSnaptrade={() => (snaptrade.isSyncing ? Promise.resolve() : snaptrade.sync(syncFromSnaptrade))}
        snapshots={snapshots}
        isSnapshotsLoading={isSnapshotsLoading}
        isCapturingSnapshot={isCapturingSnapshot}
        onCaptureSnapshot={captureSnapshot}
        onDeleteTransaction={handleDeleteTransaction}
        onDeleteHolding={handleDeleteHolding}
        onExport={handleExport}
        onClearAll={handleClearAll}
        onSetCashBalance={setCashBalance}
        onBulkImportTransactions={bulkImportTransactions}
        showCashModal={showCashModal}
        onSetShowCashModal={setShowCashModal}
        confirmAction={confirmAction}
        onClearConfirmAction={() => setConfirmAction(null)}
        selectedAsset={selectedAsset}
        onSelectAsset={setSelectedAsset}
        showImportGuide={showImportGuide}
        onSetShowImportGuide={setShowImportGuide}
      />
    </PrivacyContext.Provider>
    </CurrencyProvider>
    </ErrorBoundary>
  );
}

interface AppShellProps {
  user: User;
  onLogout: () => void;
  activeTab: Tab;
  routeTicker: string | null;
  onNavigate: (tab: Tab, ticker?: string | null) => void;
  holdings: Holding[];
  transactions: Transaction[];
  stockPrices: Record<string, StockData>;
  cashBalance: number;
  cashSource: 'snaptrade' | 'manual' | null;
  cashSyncedAt: string | null;
  firestoreError: string | null;
  totalValue: number;
  totalPortfolioValue: number;
  totalCostBasis: number;
  totalPortfolioGain: number;
  totalPortfolioGainPct: number;
  totalDayChange: number;
  totalDayChangePct: number;
  sp500YTD: number | null;
  isRefreshing: boolean;
  isInitialPricesLoading: boolean;
  pricesUpdatedAt: Date | null;
  onManualRefresh: () => void;
  onTogglePrivacy: () => void;
  stories: EarningsStory[];
  onSaveStory: (story: SaveStoryInput) => Promise<void>;
  onDeleteStory: (id: string) => Promise<void>;
  snaptrade: ReturnType<typeof useSnaptrade>;
  connectionStatus: 'connected' | 'error' | 'disconnected';
  onSyncSnaptrade: () => Promise<void>;
  snapshots: PortfolioSnapshot[];
  isSnapshotsLoading: boolean;
  isCapturingSnapshot: boolean;
  onCaptureSnapshot: () => Promise<void>;
  onDeleteTransaction: (id: string, ticker: string) => void;
  onDeleteHolding: (ticker: string) => void;
  onExport: () => void;
  onClearAll: () => void;
  onSetCashBalance: (amount: number, source?: 'snaptrade' | 'manual') => Promise<void>;
  onBulkImportTransactions: (txs: Omit<Transaction, 'id'>[]) => Promise<void>;
  showCashModal: boolean;
  onSetShowCashModal: (open: boolean) => void;
  confirmAction: { message: string; onConfirm: () => void } | null;
  onClearConfirmAction: () => void;
  selectedAsset: string | null;
  onSelectAsset: (ticker: string | null) => void;
  showImportGuide: boolean;
  onSetShowImportGuide: (open: boolean) => void;
}

function AppShell({
  user,
  onLogout,
  activeTab,
  routeTicker,
  onNavigate,
  holdings,
  transactions,
  stockPrices,
  cashBalance,
  cashSource,
  cashSyncedAt,
  firestoreError,
  totalValue,
  totalPortfolioValue,
  totalCostBasis,
  totalPortfolioGain,
  totalPortfolioGainPct,
  totalDayChange,
  totalDayChangePct,
  sp500YTD,
  isRefreshing,
  isInitialPricesLoading,
  pricesUpdatedAt,
  onManualRefresh,
  onTogglePrivacy,
  stories,
  onSaveStory,
  onDeleteStory,
  snaptrade,
  connectionStatus,
  onSyncSnaptrade,
  snapshots,
  isSnapshotsLoading,
  isCapturingSnapshot,
  onCaptureSnapshot,
  onDeleteTransaction,
  onDeleteHolding,
  onExport,
  onClearAll,
  onSetCashBalance,
  onBulkImportTransactions,
  showCashModal,
  onSetShowCashModal,
  confirmAction,
  onClearConfirmAction,
  selectedAsset,
  onSelectAsset,
  showImportGuide,
  onSetShowImportGuide,
}: AppShellProps) {
  const { cycleCurrency } = useCurrency();
  const {
    valuations,
    valuationsList,
    valuationsById,
    valuationsByTicker,
    saveValuation,
    deleteValuation,
  } = useValuations(user);
  const { theses, scorecards, saveThesis, saveScorecard, deleteScorecard } = useEarningsPrep(user);
  const {
    config: portfolioMgmtConfig,
    setPositionMode,
    setSelectedModel,
    addCandidate,
    removeCandidate,
    updateGuardrails,
    resetConfig,
  } = usePortfolioManagement(user);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [deepDiveModelId, setDeepDiveModelId] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab !== 'deep-dive' || routeTicker === null) {
      setDeepDiveModelId(null);
    }
  }, [activeTab, routeTicker]);

  useEffect(() => {
    const handlePopState = () => setDeepDiveModelId(null);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleNavigate = useCallback(
    (tab: Tab, ticker: string | null = null) => {
      setDeepDiveModelId(null);
      onNavigate(tab, ticker);
    },
    [onNavigate],
  );

  const handleNavigateDeepDive = useCallback(
    (ticker: string, modelId?: string) => {
      setDeepDiveModelId(modelId ?? null);
      onNavigate('deep-dive', ticker);
    },
    [onNavigate],
  );

  // Registered inside AppShell so signed-out LoginPage never mounts the listener or palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
      <div className="grid grid-cols-1 md:grid-cols-[64px_1fr] grid-rows-1 h-dvh">
        <Toaster position="top-center" theme="dark" richColors />

        <Sidebar
          activeTab={activeTab}
          onTabChange={(tab) => handleNavigate(tab, null)}
          onLogout={onLogout}
          user={user}
          isRefreshing={isRefreshing}
          onRefresh={onManualRefresh}
          connectionStatus={connectionStatus}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        {/* Main column */}
        <div className="flex flex-col overflow-hidden h-full">
          {firestoreError && (
            <div className="bg-rose-950/80 border-b border-rose-800 px-4 py-3 text-sm text-rose-300 flex items-start gap-2 shrink-0">
              <span className="font-bold shrink-0">Firestore error:</span>
              <span className="font-mono text-xs">{firestoreError}</span>
            </div>
          )}

          {/* Adaptive KPI header */}
          <KPIHeader
            activeTab={activeTab}
            user={user}
            onLogout={onLogout}
            totalPortfolioValue={totalPortfolioValue}
            cashBalance={cashBalance}
            totalPortfolioGain={totalPortfolioGain}
            totalPortfolioGainPct={totalPortfolioGainPct}
            totalDayChange={totalDayChange}
            totalDayChangePct={totalDayChangePct}
            sp500YTD={sp500YTD}
            isLoadingPrices={isInitialPricesLoading}
            pricesUpdatedAt={pricesUpdatedAt}
            onToggleHidden={onTogglePrivacy}
            onOpenCashModal={() => onSetShowCashModal(true)}
            snaptradeAccounts={snaptrade.accounts}
            snaptradeLastSyncedAt={snaptrade.lastSyncedAt}
            snaptradeIsSyncing={snaptrade.isSyncing}
            snaptradeSyncError={snaptrade.syncError}
            onNavigateToConnections={() => handleNavigate('connections', null)}
          />

          {/* Scrollable tab content */}
          <PullToRefresh
            className={cn(
              'flex-1 min-h-0 custom-scrollbar pb-16 md:pb-0 overflow-y-auto',
              activeTab === 'research' && 'lg:overflow-hidden'
            )}
            onRefresh={onManualRefresh}
            isRefreshing={isRefreshing}
            disabled={!['overview', 'transactions', 'performance'].includes(activeTab)}
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
                className={activeTab === 'research' ? 'lg:h-full' : 'p-6'}
              >
                {activeTab === 'overview' && (
                  <OverviewTab
                    holdings={holdings}
                    stockPrices={stockPrices}
                    cashBalance={cashBalance}
                    totalPortfolioValue={totalPortfolioValue}
                    isInitialPricesLoading={isInitialPricesLoading}
                    onDeleteHolding={onDeleteHolding}
                    onSelectAsset={onSelectAsset}
                    onResearchTicker={(ticker) => handleNavigate('research', ticker)}
                    onNavigateToConnections={() => handleNavigate('connections', null)}
                  />
                )}
                {activeTab === 'transactions' && (
                  <TransactionsTab
                    transactions={transactions}
                    onDelete={onDeleteTransaction}
                    onExport={onExport}
                    onClearAll={onClearAll}
                  />
                )}
                {activeTab === 'performance' && (
                  <PerformanceTab
                    holdings={holdings}
                    stockPrices={stockPrices}
                    totalStockValue={totalValue}
                    totalCostBasis={totalCostBasis}
                    snapshots={snapshots}
                    isSnapshotsLoading={isSnapshotsLoading}
                    isCapturingSnapshot={isCapturingSnapshot}
                    onCaptureSnapshot={onCaptureSnapshot}
                    onResearchTicker={(ticker) => handleNavigate('research', ticker)}
                    isInitialPricesLoading={isInitialPricesLoading}
                  />
                )}
                {activeTab === 'deep-dive' && (
                  <DeepDiveTab
                    holdings={holdings}
                    stockPrices={stockPrices}
                    valuationsList={valuationsList}
                    valuationsById={valuationsById}
                    onSaveValuation={saveValuation}
                    onDeleteValuation={deleteValuation}
                    initialTicker={activeTab === 'deep-dive' ? routeTicker : null}
                    initialModelId={activeTab === 'deep-dive' ? deepDiveModelId : null}
                    onTickerChange={(ticker) => handleNavigate('deep-dive', ticker)}
                    onResearchTicker={(ticker) => handleNavigate('research', ticker)}
                  />
                )}
                {activeTab === 'research' && (
                  <ResearchTab
                    holdings={holdings}
                    valuations={valuations}
                    initialTicker={activeTab === 'research' ? routeTicker : null}
                    onTickerChange={(ticker) => handleNavigate('research', ticker)}
                    onDeepDiveTicker={handleNavigateDeepDive}
                  />
                )}
                {activeTab === 'connections' && (
                  <ConnectionsTab
                    credentials={snaptrade.credentials}
                    accounts={snaptrade.accounts}
                    lastSyncedAt={snaptrade.lastSyncedAt}
                    cashSource={cashSource}
                    cashSyncedAt={cashSyncedAt}
                    isSyncing={snaptrade.isSyncing}
                    syncError={snaptrade.syncError}
                    onRegister={snaptrade.register}
                    onGetConnectUrl={snaptrade.getConnectUrl}
                    onSync={onSyncSnaptrade}
                    onDisconnect={snaptrade.disconnect}
                    onClearApiKeys={snaptrade.clearApiKeys}
                    onShowCsvImport={() => onSetShowImportGuide(true)}
                  />
                )}
                {activeTab === 'earnings-prep' && (
                  <EarningsPrepTab
                    holdings={holdings}
                    stories={stories}
                    theses={theses}
                    scorecards={scorecards}
                    onSaveStory={onSaveStory}
                    onDeleteStory={onDeleteStory}
                    onSaveThesis={saveThesis}
                    onSaveScorecard={saveScorecard}
                    onDeleteScorecard={deleteScorecard}
                    initialTicker={activeTab === 'earnings-prep' ? routeTicker : null}
                    onTickerChange={(ticker) => handleNavigate('earnings-prep', ticker)}
                    onResearchTicker={(ticker) => handleNavigate('research', ticker)}
                    onDeepDiveTicker={handleNavigateDeepDive}
                  />
                )}
                {activeTab === 'portfolio-management' && (
                  <PortfolioManagementTab
                    holdings={holdings}
                    stockPrices={stockPrices}
                    cashBalance={cashBalance}
                    valuations={valuations}
                    valuationsByTicker={valuationsByTicker}
                    scorecards={scorecards}
                    config={portfolioMgmtConfig}
                    onChangeMode={setPositionMode}
                    onSelectModel={setSelectedModel}
                    onAddCandidate={addCandidate}
                    onRemoveCandidate={removeCandidate}
                    onUpdateGuardrails={updateGuardrails}
                    onResetConfig={resetConfig}
                    onDeepDiveTicker={handleNavigateDeepDive}
                    onEarningsTicker={(ticker) => handleNavigate('earnings-prep', ticker)}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </PullToRefresh>
        </div>

        <MobileBottomNav
          activeTab={activeTab}
          onTabChange={(tab) => handleNavigate(tab, null)}
          connectionStatus={connectionStatus}
        />

        {confirmAction && (
          <ConfirmDialog
            message={confirmAction.message}
            onConfirm={confirmAction.onConfirm}
            onCancel={onClearConfirmAction}
          />
        )}

        {selectedAsset && (
          <AssetDetailPanel
            ticker={selectedAsset}
            stockData={stockPrices[selectedAsset]}
            transactions={transactions}
            onClose={() => onSelectAsset(null)}
          />
        )}

        {showCashModal && (
          <CashBalanceModal
            currentBalance={cashBalance}
            cashSource={cashSource}
            onSave={async (amount) => { await onSetCashBalance(amount); onSetShowCashModal(false); }}
            onClose={() => onSetShowCashModal(false)}
          />
        )}

        {showImportGuide && (
          <ImportGuidePanel
            onClose={() => onSetShowImportGuide(false)}
            onImportTransactions={async (txs) => { await onBulkImportTransactions(txs); }}
            onSetCash={async (amount) => { await onSetCashBalance(amount); }}
            existingHoldings={holdings}
          />
        )}

        <CommandPalette
          isOpen={isCommandPaletteOpen}
          onClose={() => setIsCommandPaletteOpen(false)}
          holdings={holdings}
          hasSnaptradeAccounts={snaptrade.accounts.length > 0}
          onNavigateTab={(tab) => handleNavigate(tab, null)}
          onResearchTicker={(ticker) => handleNavigate('research', ticker)}
          onDeepDiveTicker={(ticker) => handleNavigateDeepDive(ticker)}
          onEarningsTicker={(ticker) => handleNavigate('earnings-prep', ticker)}
          onTogglePrivacy={onTogglePrivacy}
          onCycleCurrency={cycleCurrency}
          onRefreshPrices={onManualRefresh}
          onCaptureSnapshot={() => { void onCaptureSnapshot(); }}
          onSyncSnaptrade={() => { void onSyncSnaptrade(); }}
          onEditCash={() => onSetShowCashModal(true)}
        />
      </div>
  );
}
