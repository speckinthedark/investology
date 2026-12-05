import { useEffect, useMemo, useRef, useState, type ElementType, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeftRight,
  ArrowUpDown,
  BrainCircuit,
  Camera,
  CornerDownLeft,
  Eye,
  EyeOff,
  LayoutDashboard,
  Link,
  Newspaper,
  RefreshCw,
  Scale,
  Search,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Holding } from '../types';
import { Tab } from './Sidebar';
import TickerLogo from './shared/TickerLogo';
import { useCurrency } from '../contexts/CurrencyContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import {
  buildCommandItems,
  buildCommandSections,
  filterCommandItems,
  type CommandItem,
} from '../lib/commandSearch';
import { cn } from '../lib/utils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  holdings: Holding[];
  hasSnaptradeAccounts: boolean;
  onNavigateTab: (tab: Tab) => void;
  onResearchTicker: (ticker: string) => void;
  onDeepDiveTicker?: (ticker: string) => void;
  onEarningsTicker: (ticker: string) => void;
  onTogglePrivacy: () => void;
  onCycleCurrency: () => void;
  onRefreshPrices: () => void;
  onCaptureSnapshot: () => void;
  onSyncSnaptrade: () => void;
  onEditCash: () => void;
}

const NAV_ICONS: Record<string, ElementType> = {
  overview: LayoutDashboard,
  transactions: ArrowUpDown,
  performance: TrendingUp,
  research: Search,
  'deep-dive': BrainCircuit,
  connections: Link,
  'earnings-prep': Newspaper,
  'portfolio-management': Scale,
};

function getCommandIcon(item: CommandItem, isHidden: boolean): ElementType {
  if (item.kind === 'nav') {
    return NAV_ICONS[item.actionId] ?? Search;
  }
  switch (item.actionId) {
    case 'toggle-privacy':
      return isHidden ? EyeOff : Eye;
    case 'cycle-currency':
      return ArrowLeftRight;
    case 'refresh-prices':
    case 'sync-snaptrade':
      return RefreshCw;
    case 'capture-snapshot':
      return Camera;
    case 'edit-cash':
      return Wallet;
    default:
      return Search;
  }
}

export default function CommandPalette({
  isOpen,
  onClose,
  holdings,
  hasSnaptradeAccounts,
  onNavigateTab,
  onResearchTicker,
  onDeepDiveTicker,
  onEarningsTicker,
  onTogglePrivacy,
  onCycleCurrency,
  onRefreshPrices,
  onCaptureSnapshot,
  onSyncSnaptrade,
  onEditCash,
}: Props) {
  const isHidden = usePrivacy();
  const { currency } = useCurrency();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allItems = useMemo(
    () => buildCommandItems({ holdings, isHidden, currency, hasSnaptradeAccounts }),
    [holdings, isHidden, currency, hasSnaptradeAccounts],
  );

  const filteredItems = useMemo(
    () => filterCommandItems(allItems, query),
    [allItems, query],
  );

  const hasQuery = query.trim().length > 0;

  const sections = useMemo(
    () => buildCommandSections(filteredItems, query),
    [filteredItems, query],
  );

  const orderedItems = useMemo(
    () => (hasQuery ? filteredItems : sections.flatMap((section) => section.items)),
    [hasQuery, filteredItems, sections],
  );

  const safeActiveIndex = orderedItems.length > 0
    ? Math.min(activeIndex, orderedItems.length - 1)
    : 0;

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${safeActiveIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, safeActiveIndex, query]);

  const executeItem = (item: CommandItem) => {
    switch (item.kind) {
      case 'research-ticker':
        onResearchTicker(item.ticker ?? item.actionId);
        break;
      case 'deep-dive-ticker':
        onDeepDiveTicker?.(item.ticker ?? item.actionId);
        break;
      case 'earnings-ticker':
        onEarningsTicker(item.ticker ?? item.actionId);
        break;
      case 'nav':
        onNavigateTab(item.actionId as Tab);
        break;
      case 'action':
        switch (item.actionId) {
          case 'toggle-privacy':
            onTogglePrivacy();
            break;
          case 'cycle-currency':
            onCycleCurrency();
            break;
          case 'refresh-prices':
            onRefreshPrices();
            break;
          case 'capture-snapshot':
            onCaptureSnapshot();
            break;
          case 'sync-snaptrade':
            onSyncSnaptrade();
            break;
          case 'edit-cash':
            onEditCash();
            break;
        }
        break;
    }
    onClose();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (orderedItems.length === 0) return;
      setActiveIndex((prev) => {
        const current = prev >= orderedItems.length ? 0 : prev;
        return (current + 1) % orderedItems.length;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (orderedItems.length === 0) return;
      setActiveIndex((prev) => {
        const current = prev >= orderedItems.length ? 0 : prev;
        return (current - 1 + orderedItems.length) % orderedItems.length;
      });
    } else if (e.key === 'Enter') {
      if (orderedItems.length === 0) return;
      const activeItem = orderedItems[safeActiveIndex];
      if (activeItem) {
        e.preventDefault();
        executeItem(activeItem);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let runningIndex = 0;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-14 sm:pt-[15vh] p-4"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ scale: 0.96, opacity: 0, y: -8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
          >
            {/* Search input */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-zinc-800">
              <Search className="w-4 h-4 text-zinc-500 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search holdings, tabs, actions, or any ticker..."
                aria-label="Search commands"
                className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
              />
              <kbd className="hidden sm:inline-flex px-1.5 py-0.5 text-[10px] font-mono text-zinc-500 bg-zinc-800 border border-zinc-700 rounded shrink-0">
                ESC
              </kbd>
            </div>

            {/* Results list */}
            <div
              ref={listRef}
              role="listbox"
              aria-label="Command results"
              className="max-h-[55vh] sm:max-h-96 overflow-y-auto custom-scrollbar py-2"
            >
              {orderedItems.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-zinc-500">
                  No matching commands for &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                sections.map((section, sectionIdx) => (
                  <div key={section.title} className={sectionIdx > 0 ? 'mt-2' : undefined}>
                    <div className="px-4 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500 select-none">
                      {section.title}
                    </div>
                    <div className="flex flex-col gap-0.5 px-2">
                      {section.items.map((item) => {
                        const itemIndex = runningIndex++;
                        const isActive = itemIndex === safeActiveIndex;
                        const isTickerItem =
                          item.kind === 'research-ticker' ||
                          item.kind === 'deep-dive-ticker' ||
                          item.kind === 'earnings-ticker';
                        const isFallbackLookup =
                          item.kind === 'research-ticker' &&
                          item.subtitle === 'Look up ticker in Research';
                        const Icon = getCommandIcon(item, isHidden);

                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            data-command-index={itemIndex}
                            onClick={() => executeItem(item)}
                            onFocus={() => setActiveIndex(itemIndex)}
                            onMouseMove={() => {
                              if (activeIndex !== itemIndex) {
                                setActiveIndex(itemIndex);
                              }
                            }}
                            className={cn(
                              'w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors',
                              isActive
                                ? 'bg-zinc-800 text-white ring-1 ring-violet-500/30'
                                : 'text-zinc-300 hover:bg-zinc-800/50',
                            )}
                          >
                            {isTickerItem ? (
                              isFallbackLookup ? (
                                <div
                                  className={cn(
                                    'w-7 h-7 rounded-md border flex items-center justify-center shrink-0',
                                    isActive
                                      ? 'bg-violet-500/15 border-violet-500/30 text-violet-300'
                                      : 'bg-zinc-800 border-zinc-700 text-zinc-400',
                                  )}
                                >
                                  <Search className="w-3.5 h-3.5" />
                                </div>
                              ) : (
                                <TickerLogo ticker={item.ticker ?? item.actionId} size="sm" />
                              )
                            ) : (
                              <div
                                className={cn(
                                  'w-7 h-7 rounded-md border flex items-center justify-center shrink-0',
                                  isActive
                                    ? 'bg-violet-500/15 border-violet-500/30 text-violet-300'
                                    : 'bg-zinc-800/80 border-zinc-700/60 text-zinc-400',
                                )}
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </div>
                            )}

                            <div className="flex-1 min-w-0">
                              <div
                                className={cn(
                                  'text-sm font-semibold truncate',
                                  isActive ? 'text-white' : 'text-zinc-200',
                                )}
                              >
                                {item.label}
                              </div>
                              {item.subtitle && (
                                <div
                                  className={cn(
                                    'text-[11px] truncate',
                                    isActive ? 'text-zinc-400' : 'text-zinc-500',
                                  )}
                                >
                                  {item.subtitle}
                                </div>
                              )}
                            </div>

                            {hasQuery && (
                              <span
                                className={cn(
                                  'px-1.5 py-0.5 rounded text-[10px] font-medium border shrink-0',
                                  isActive
                                    ? 'bg-zinc-700/60 border-zinc-600 text-zinc-200'
                                    : 'bg-zinc-800/80 border-zinc-700/60 text-zinc-400',
                                )}
                              >
                                {item.group}
                              </span>
                            )}

                            {isActive && (
                              <CornerDownLeft className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer hints */}
            <div className="border-t border-zinc-800 px-4 py-2.5 bg-zinc-950/60 flex items-center justify-between text-[11px] text-zinc-500 select-none">
              <span>↑↓ Navigate · ↵ Select · ESC Close</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
