import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BrainCircuit,
  Calculator,
  ExternalLink,
  FileText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  ExitMultiplesAssumptions,
  ExitMultipleType,
  FundamentalsSource,
  Holding,
  SavedValuation,
  ScenarioKey,
  StockData,
  ValuationModelType,
} from '../../types';
import { fetchFundamentals } from '../../services/stockService';
import {
  buildDefaultValuation,
  computeDCF,
  computeExitMultiples,
  EXIT_MULTIPLE_TYPES,
  getExitMultipleShortLabel,
  getValuationModelLabel,
  toValuationDocId,
} from '../../lib/valuationMath';
import TickerLogo from '../shared/TickerLogo';
import HistoricalAnchorsStrip from '../deep-dive/HistoricalAnchorsStrip';
import DCFCalculator from '../deep-dive/DCFCalculator';
import ReverseDCFPanel from '../deep-dive/ReverseDCFPanel';
import ExitMultiplesPanel from '../deep-dive/ExitMultiplesPanel';
import { cn } from '../../lib/utils';

interface Props {
  holdings: Holding[];
  stockPrices: Record<string, StockData>;
  valuationsList: SavedValuation[];
  valuationsById: Record<string, SavedValuation>;
  onSaveValuation: (v: Omit<SavedValuation, 'updatedAt'>) => Promise<string>;
  onDeleteValuation: (docId: string) => Promise<void>;
  initialTicker?: string | null;
  initialModelId?: string | null;
  onTickerChange?: (ticker: string | null) => void;
  onResearchTicker: (ticker: string) => void;
}

type LoadStatus = 'idle' | 'loading' | 'success' | 'error';
type CalculatorTab = 'dcf' | 'reverse-dcf' | 'exit-multiples';
type SlotKey = 'dcf' | `exit-${ExitMultipleType}`;

const SOURCE_LABELS: Record<FundamentalsSource, string> = {
  edgar: 'EDGAR',
  fmp: 'FMP',
  yahoo: 'Yahoo',
};

const SOURCE_BADGE_STYLES: Record<FundamentalsSource, string> = {
  edgar: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
  fmp: 'bg-sky-500/15 border-sky-500/30 text-sky-300',
  yahoo: 'bg-zinc-800 border-zinc-700 text-zinc-300',
};

function getOwn<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function getExitSlotKey(multipleType: ExitMultipleType): SlotKey {
  return `exit-${multipleType}`;
}

function createEmptyExitNotes(): Record<ExitMultipleType, string> {
  return { 'ev-fcf': '', pe: '', ps: '', pb: '' };
}

function createEmptyExitDirty(): Record<ExitMultipleType, boolean> {
  return { 'ev-fcf': false, pe: false, ps: false, pb: false };
}

function getModelBadgeClass(
  valuation: Pick<SavedValuation, 'modelType' | 'exitMultipleType'>,
): string {
  if (valuation.modelType === 'exit-multiple') {
    switch (valuation.exitMultipleType) {
      case 'pe':
        return 'bg-sky-500/15 border-sky-500/30 text-sky-300';
      case 'ps':
        return 'bg-amber-500/15 border-amber-500/30 text-amber-300';
      case 'pb':
        return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';
      case 'ev-fcf':
      default:
        return 'bg-purple-500/15 border-purple-500/30 text-purple-300';
    }
  }
  return 'bg-violet-500/15 border-violet-500/30 text-violet-300';
}

function getCurrencyPrefix(currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  if (code === 'JPY') return '¥';
  return `${code} `;
}

function formatPrice(value: number | null | undefined, currency = 'USD'): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${getCurrencyPrefix(currency)}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const zeroThreshold = 0.5 * Math.pow(10, -digits);
  const normalized = Math.abs(value) < zeroThreshold ? 0 : value;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

function getSignedTextClass(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'text-zinc-500';
  if (value > 0.05) return 'text-emerald-400';
  if (value < -0.05) return 'text-rose-400';
  return 'text-zinc-300';
}

function getSignedPillClass(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return 'bg-zinc-800/80 border-zinc-700 text-zinc-400';
  }
  if (value > 0.05) return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';
  if (value < -0.05) return 'bg-rose-500/15 border-rose-500/30 text-rose-300';
  return 'bg-zinc-800/80 border-zinc-700 text-zinc-300';
}

function formatSavedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function cloneScenarios(
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>,
): Record<ScenarioKey, DCFScenarioAssumptions> {
  return {
    bear: { ...scenarios.bear },
    base: { ...scenarios.base },
    bull: { ...scenarios.bull },
  };
}

export default function DeepDiveTab({
  holdings,
  stockPrices,
  valuationsList,
  valuationsById,
  onSaveValuation,
  onDeleteValuation,
  initialTicker,
  initialModelId,
  onTickerChange,
  onResearchTicker,
}: Props) {
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState<LoadStatus>(() =>
    initialTicker?.trim() ? 'loading' : 'idle',
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [fundamentals, setFundamentals] = useState<DeepDiveFundamentals | null>(null);

  // Per-slot draft state: DCF
  const [scenarios, setScenarios] = useState<Record<ScenarioKey, DCFScenarioAssumptions> | null>(
    null,
  );
  const [dcfNotes, setDcfNotes] = useState('');
  const [dcfDirty, setDcfDirty] = useState(false);

  // Per-slot draft state: Exit Multiples (4 independent slots)
  const [activeMultipleType, setActiveMultipleType] = useState<ExitMultipleType>('ev-fcf');
  const [exitDrafts, setExitDrafts] = useState<Record<
    ExitMultipleType,
    ExitMultiplesAssumptions
  > | null>(null);
  const [exitNotes, setExitNotes] = useState<Record<ExitMultipleType, string>>(createEmptyExitNotes);
  const [exitDirty, setExitDirty] = useState<Record<ExitMultipleType, boolean>>(createEmptyExitDirty);

  const [showNotes, setShowNotes] = useState(false);
  const [activeScenario, setActiveScenario] = useState<ScenarioKey>('base');
  const [activeCalcTab, setActiveCalcTab] = useState<CalculatorTab>('dcf');

  const [isRefreshingFinancials, setIsRefreshingFinancials] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const loadingTickerRef = useRef<string | null>(null);
  const loadedTickerRef = useRef<string | null>(null);
  const dirtySlotsRef = useRef<Set<SlotKey>>(new Set());
  const hydratedSlotsRef = useRef<Set<SlotKey>>(new Set());
  const slotEditVersionRef = useRef<Partial<Record<SlotKey, number>>>({});
  const lastAppliedInitialModelIdRef = useRef<string | null>(null);

  const valuationsByIdRef = useRef(valuationsById);
  valuationsByIdRef.current = valuationsById;
  const activeCalcTabRef = useRef(activeCalcTab);
  activeCalcTabRef.current = activeCalcTab;
  const activeMultipleTypeRef = useRef(activeMultipleType);
  activeMultipleTypeRef.current = activeMultipleType;
  const dcfNotesRef = useRef(dcfNotes);
  dcfNotesRef.current = dcfNotes;
  const exitNotesRef = useRef(exitNotes);
  exitNotesRef.current = exitNotes;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resolveModelRoute = useCallback(
    (modelId: string): { tab: CalculatorTab; multipleType?: ExitMultipleType } => {
      const saved = getOwn(valuationsByIdRef.current, modelId);
      if (saved) {
        if (saved.modelType === 'exit-multiple') {
          return {
            tab: 'exit-multiples',
            multipleType: saved.exitMultipleType ?? 'ev-fcf',
          };
        }
        return { tab: 'dcf' };
      }

      const normalizedId = modelId.trim().toLowerCase();
      for (const multipleType of EXIT_MULTIPLE_TYPES) {
        if (normalizedId.endsWith(`__exit-${multipleType}`)) {
          return { tab: 'exit-multiples', multipleType };
        }
      }
      return { tab: 'dcf' };
    },
    [],
  );

  const applyModelRoute = useCallback(
    (modelId: string, openNotesIfPresent = false) => {
      const route = resolveModelRoute(modelId);
      setActiveCalcTab(route.tab);
      if (route.tab === 'exit-multiples' && route.multipleType) {
        setActiveMultipleType(route.multipleType);
        if (openNotesIfPresent && exitNotesRef.current[route.multipleType]?.trim()) {
          setShowNotes(true);
        }
      } else if (openNotesIfPresent && dcfNotesRef.current.trim()) {
        setShowNotes(true);
      }
      return route;
    },
    [resolveModelRoute],
  );

  const resetToIdle = useCallback(() => {
    requestIdRef.current += 1;
    loadingTickerRef.current = null;
    loadedTickerRef.current = null;
    dirtySlotsRef.current = new Set();
    hydratedSlotsRef.current = new Set();
    slotEditVersionRef.current = {};
    lastAppliedInitialModelIdRef.current = null;

    setFundamentals(null);
    setScenarios(null);
    setDcfNotes('');
    setDcfDirty(false);
    setExitDrafts(null);
    setExitNotes(createEmptyExitNotes());
    setExitDirty(createEmptyExitDirty());
    setShowNotes(false);
    setIsRefreshingFinancials(false);
    setIsSaving(false);
    setIsDeleting(false);
    setErrorMsg('');
    setStatus('idle');
  }, []);

  const loadTicker = useCallback(
    async (normalizedTicker: string, targetModelId?: string | null) => {
      const reqId = ++requestIdRef.current;
      loadingTickerRef.current = normalizedTicker;
      loadedTickerRef.current = null;
      dirtySlotsRef.current = new Set();
      hydratedSlotsRef.current = new Set();
      slotEditVersionRef.current = {};

      let resolvedRoute: { tab: CalculatorTab; multipleType?: ExitMultipleType } | null = null;
      if (targetModelId?.trim()) {
        resolvedRoute = applyModelRoute(targetModelId.trim(), false);
      }

      setStatus('loading');
      setErrorMsg('');
      setFundamentals(null);
      setScenarios(null);
      setDcfNotes('');
      setDcfDirty(false);
      setExitDrafts(null);
      setExitNotes(createEmptyExitNotes());
      setExitDirty(createEmptyExitDirty());
      setShowNotes(false);
      setIsRefreshingFinancials(false);
      setIsSaving(false);
      setIsDeleting(false);
      setActiveScenario('base');

      try {
        const data = await fetchFundamentals(normalizedTicker);
        if (!mountedRef.current || reqId !== requestIdRef.current) return;

        const canonicalTicker = data.ticker.trim().toUpperCase();
        loadingTickerRef.current = null;
        loadedTickerRef.current = canonicalTicker;

        const defaults = buildDefaultValuation(data);
        const byId = valuationsByIdRef.current;

        // Hydrate DCF slot
        const savedDcf =
          getOwn(byId, toValuationDocId(canonicalTicker, 'dcf')) ??
          getOwn(byId, toValuationDocId(normalizedTicker, 'dcf'));

        let initialScenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
        let initialDcfNotes: string;
        if (savedDcf) {
          initialScenarios = cloneScenarios(savedDcf.scenarios);
          initialDcfNotes = savedDcf.notes ?? '';
          hydratedSlotsRef.current.add('dcf');
        } else {
          initialScenarios = defaults.scenarios;
          initialDcfNotes = '';
        }

        // Hydrate all 4 Exit Multiple slots independently
        const initialExitDrafts = {} as Record<ExitMultipleType, ExitMultiplesAssumptions>;
        const initialExitNotes = createEmptyExitNotes();

        for (const m of EXIT_MULTIPLE_TYPES) {
          const savedExit =
            getOwn(byId, toValuationDocId(canonicalTicker, 'exit-multiple', m)) ??
            getOwn(byId, toValuationDocId(normalizedTicker, 'exit-multiple', m));
          if (savedExit) {
            initialExitDrafts[m] = {
              ...defaults.exitMultiples,
              ...savedExit.exitMultiples,
              multipleType: m,
            };
            initialExitNotes[m] = savedExit.notes ?? '';
            hydratedSlotsRef.current.add(getExitSlotKey(m));
          } else {
            initialExitDrafts[m] = {
              ...defaults.exitMultiples,
              multipleType: m,
            };
            initialExitNotes[m] = '';
          }
        }

        const effectiveTab = resolvedRoute?.tab ?? activeCalcTabRef.current;
        const effectiveMultiple = resolvedRoute?.multipleType ?? activeMultipleTypeRef.current;
        const activeInitialNotes =
          effectiveTab === 'exit-multiples'
            ? initialExitNotes[effectiveMultiple]
            : initialDcfNotes;

        setScenarios(initialScenarios);
        setDcfNotes(initialDcfNotes);
        setDcfDirty(false);
        setExitDrafts(initialExitDrafts);
        setExitNotes(initialExitNotes);
        setExitDirty(createEmptyExitDirty());
        setShowNotes(Boolean(activeInitialNotes.trim()));
        setFundamentals(data);
        setStatus('success');
      } catch (err) {
        if (!mountedRef.current || reqId !== requestIdRef.current) return;
        loadingTickerRef.current = null;
        loadedTickerRef.current = null;
        setErrorMsg(
          err instanceof Error ? err.message : `Failed to load fundamentals for ${normalizedTicker}`,
        );
        setStatus('error');
      }
    },
    [applyModelRoute],
  );

  // Late Firestore snapshot hydration: hydrate only slots not yet hydrated AND not dirty
  useEffect(() => {
    if (status !== 'success' || !fundamentals) return;
    const ticker = fundamentals.ticker.trim().toUpperCase();

    // DCF slot
    if (!dirtySlotsRef.current.has('dcf') && !hydratedSlotsRef.current.has('dcf')) {
      const savedDcf = getOwn(valuationsById, toValuationDocId(ticker, 'dcf'));
      if (savedDcf) {
        const nextDcfNotes = savedDcf.notes ?? '';
        hydratedSlotsRef.current.add('dcf');
        setScenarios(cloneScenarios(savedDcf.scenarios));
        setDcfNotes(nextDcfNotes);
        if (activeCalcTabRef.current !== 'exit-multiples' && nextDcfNotes.trim()) {
          setShowNotes(true);
        }
      }
    }

    // Exit Multiple slots
    let defaultsCache: ReturnType<typeof buildDefaultValuation> | null = null;
    const draftUpdates: Partial<Record<ExitMultipleType, ExitMultiplesAssumptions>> = {};
    const noteUpdates: Partial<Record<ExitMultipleType, string>> = {};
    let hasExitUpdate = false;
    let shouldOpenNotes = false;

    for (const m of EXIT_MULTIPLE_TYPES) {
      const slotKey = getExitSlotKey(m);
      if (dirtySlotsRef.current.has(slotKey) || hydratedSlotsRef.current.has(slotKey)) {
        continue;
      }
      const savedExit = getOwn(valuationsById, toValuationDocId(ticker, 'exit-multiple', m));
      if (!savedExit) continue;

      if (!defaultsCache) {
        defaultsCache = buildDefaultValuation(fundamentals);
      }
      const nextNotes = savedExit.notes ?? '';
      hydratedSlotsRef.current.add(slotKey);
      draftUpdates[m] = {
        ...defaultsCache.exitMultiples,
        ...savedExit.exitMultiples,
        multipleType: m,
      };
      noteUpdates[m] = nextNotes;
      hasExitUpdate = true;
      if (
        activeCalcTabRef.current === 'exit-multiples' &&
        activeMultipleTypeRef.current === m &&
        nextNotes.trim()
      ) {
        shouldOpenNotes = true;
      }
    }

    if (hasExitUpdate) {
      setExitDrafts((prev) => (prev ? { ...prev, ...draftUpdates } : prev));
      setExitNotes((prev) => ({ ...prev, ...noteUpdates }));
      if (shouldOpenNotes) {
        setShowNotes(true);
      }
    }
  }, [status, fundamentals, valuationsById]);

  // Sync with URL initialTicker & initialModelId (including same-ticker model routing)
  useEffect(() => {
    const normalizedTicker = initialTicker?.trim().toUpperCase() || null;
    const normalizedModelId = initialModelId?.trim() || null;

    if (!normalizedTicker) {
      resetToIdle();
      return;
    }

    if (
      normalizedTicker === loadedTickerRef.current ||
      normalizedTicker === loadingTickerRef.current
    ) {
      if (normalizedModelId) {
        if (normalizedModelId !== lastAppliedInitialModelIdRef.current) {
          lastAppliedInitialModelIdRef.current = normalizedModelId;
          applyModelRoute(normalizedModelId, true);
        }
      } else {
        lastAppliedInitialModelIdRef.current = null;
      }
      return;
    }

    lastAppliedInitialModelIdRef.current = normalizedModelId;
    void loadTicker(normalizedTicker, normalizedModelId);
  }, [initialTicker, initialModelId, applyModelRoute, loadTicker, resetToIdle]);

  const handleSelectTicker = (rawTicker: string) => {
    const normalized = rawTicker.trim().toUpperCase();
    if (!normalized) return;
    setSearchInput('');
    if (normalized === loadedTickerRef.current && status === 'success') {
      return;
    }
    void loadTicker(normalized);
    onTickerChange?.(normalized);
  };

  const handleSelectSavedModel = (saved: SavedValuation) => {
    const ticker = saved.ticker.trim().toUpperCase();
    if (!ticker) return;
    const docId =
      saved.id ?? toValuationDocId(ticker, saved.modelType ?? 'dcf', saved.exitMultipleType);
    setSearchInput('');

    if (ticker === loadedTickerRef.current && status === 'success') {
      applyModelRoute(docId, true);
      return;
    }

    void loadTicker(ticker, docId);
    onTickerChange?.(ticker);
  };

  const handleBackToWorkbench = () => {
    resetToIdle();
    onTickerChange?.(null);
  };

  const handleRefreshFinancials = async () => {
    if (!fundamentals || isRefreshingFinancials) return;
    const targetTicker = fundamentals.ticker.trim().toUpperCase();
    const activeReqId = requestIdRef.current;

    setIsRefreshingFinancials(true);
    try {
      const freshData = await fetchFundamentals(targetTicker, { refresh: true });
      if (
        !mountedRef.current ||
        requestIdRef.current !== activeReqId ||
        loadedTickerRef.current !== targetTicker
      ) {
        return;
      }
      // Preserve current user assumptions & notes across all slots — only update fundamentals
      setFundamentals(freshData);
      toast.success(`Refreshed ${targetTicker} financials`);
    } catch (err) {
      if (!mountedRef.current || requestIdRef.current !== activeReqId) return;
      toast.error(
        err instanceof Error ? err.message : `Failed to refresh ${targetTicker} financials`,
      );
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsRefreshingFinancials(false);
      }
    }
  };

  const handleScenarioChange = (scenarioKey: ScenarioKey, next: DCFScenarioAssumptions) => {
    dirtySlotsRef.current.add('dcf');
    slotEditVersionRef.current.dcf = (slotEditVersionRef.current.dcf ?? 0) + 1;
    setDcfDirty(true);
    setScenarios((prev) => (prev ? { ...prev, [scenarioKey]: next } : prev));
  };

  const handleExitMultiplesChange = (next: ExitMultiplesAssumptions) => {
    const multiple = activeMultipleType;
    const slotKey = getExitSlotKey(multiple);
    dirtySlotsRef.current.add(slotKey);
    slotEditVersionRef.current[slotKey] = (slotEditVersionRef.current[slotKey] ?? 0) + 1;
    setExitDirty((prev) => ({ ...prev, [multiple]: true }));
    setExitDrafts((prev) =>
      prev ? { ...prev, [multiple]: { ...next, multipleType: multiple } } : prev,
    );
  };

  const handleNotesChange = (value: string) => {
    if (activeCalcTab === 'exit-multiples') {
      const multiple = activeMultipleType;
      const slotKey = getExitSlotKey(multiple);
      dirtySlotsRef.current.add(slotKey);
      slotEditVersionRef.current[slotKey] = (slotEditVersionRef.current[slotKey] ?? 0) + 1;
      setExitDirty((prev) => ({ ...prev, [multiple]: true }));
      setExitNotes((prev) => ({ ...prev, [multiple]: value }));
    } else {
      dirtySlotsRef.current.add('dcf');
      slotEditVersionRef.current.dcf = (slotEditVersionRef.current.dcf ?? 0) + 1;
      setDcfDirty(true);
      setDcfNotes(value);
    }
  };

  // Active slot derivation
  const isExitTab = activeCalcTab === 'exit-multiples';
  const activeTicker = fundamentals ? fundamentals.ticker.trim().toUpperCase() : '';
  const activeModelType: ValuationModelType = isExitTab ? 'exit-multiple' : 'dcf';
  const activeSlotKey: SlotKey = isExitTab ? getExitSlotKey(activeMultipleType) : 'dcf';
  const activeDocId = activeTicker
    ? toValuationDocId(activeTicker, activeModelType, isExitTab ? activeMultipleType : undefined)
    : '';
  const savedForActiveSlot = activeDocId ? getOwn(valuationsById, activeDocId) : undefined;
  const activeShortLabel = isExitTab ? getExitMultipleShortLabel(activeMultipleType) : 'DCF';
  const activeNotes = isExitTab ? exitNotes[activeMultipleType] : dcfNotes;
  const activeDirty = isExitTab ? exitDirty[activeMultipleType] : dcfDirty;

  const savedMultiplesSet = useMemo(() => {
    const set = new Set<ExitMultipleType>();
    if (!activeTicker) return set;
    for (const m of EXIT_MULTIPLE_TYPES) {
      const docId = toValuationDocId(activeTicker, 'exit-multiple', m);
      if (getOwn(valuationsById, docId)) {
        set.add(m);
      }
    }
    return set;
  }, [activeTicker, valuationsById]);

  const handleResetDefaults = () => {
    if (!fundamentals) return;
    const defaults = buildDefaultValuation(fundamentals);
    if (isExitTab) {
      const multiple = activeMultipleType;
      const slotKey = getExitSlotKey(multiple);
      dirtySlotsRef.current.add(slotKey);
      slotEditVersionRef.current[slotKey] = (slotEditVersionRef.current[slotKey] ?? 0) + 1;
      setExitDirty((prev) => ({ ...prev, [multiple]: true }));
      setExitDrafts((prev) =>
        prev
          ? {
              ...prev,
              [multiple]: { ...defaults.exitMultiples, multipleType: multiple },
            }
          : prev,
      );
      toast.info(
        `Reset ${fundamentals.ticker} ${getExitMultipleShortLabel(multiple)} assumptions to historical defaults`,
      );
    } else {
      dirtySlotsRef.current.add('dcf');
      slotEditVersionRef.current.dcf = (slotEditVersionRef.current.dcf ?? 0) + 1;
      setDcfDirty(true);
      setScenarios(defaults.scenarios);
      toast.info(`Reset ${fundamentals.ticker} DCF assumptions to historical defaults`);
    }
  };

  const handleSaveModel = async () => {
    if (!fundamentals || !scenarios || !exitDrafts || !activeDocId || isSaving || isDeleting) return;

    const activeReqId = requestIdRef.current;
    const targetTicker = fundamentals.ticker.trim().toUpperCase();
    const savingExitTab = isExitTab;
    const savingMultiple = activeMultipleType;
    const slotKey = activeSlotKey;
    const docId = activeDocId;
    const activeExitDraft = exitDrafts[savingMultiple];
    const activeNoteText = savingExitTab ? exitNotes[savingMultiple] : dcfNotes;
    const priceAtSave =
      Number.isFinite(fundamentals.price) && fundamentals.price > 0 ? fundamentals.price : null;

    const wasHydrated = hydratedSlotsRef.current.has(slotKey);
    const versionAtSave = slotEditVersionRef.current[slotKey] ?? 0;

    // Mark active slot hydrated before writing so Firestore's optimistic onSnapshot never re-hydrates mid-save
    hydratedSlotsRef.current.add(slotKey);
    setIsSaving(true);

    try {
      if (savingExitTab) {
        const normalizedExitDraft: ExitMultiplesAssumptions = {
          ...activeExitDraft,
          multipleType: savingMultiple,
        };
        const exitRes = computeExitMultiples(fundamentals, normalizedExitDraft);
        await onSaveValuation({
          id: docId,
          ticker: targetTicker,
          modelType: 'exit-multiple',
          exitMultipleType: savingMultiple,
          scenarios,
          exitMultiples: normalizedExitDraft,
          baseFairValue: exitRes.valid ? exitRes.selected.presentFairValue : null,
          bearFairValue: null,
          bullFairValue: null,
          exitFuturePrice: exitRes.valid ? exitRes.selected.futureSharePrice : null,
          exitIrrPct: exitRes.valid ? exitRes.selected.annualizedIrrPct : null,
          exitHorizonYears: normalizedExitDraft.horizonYears,
          priceAtSave,
          notes: activeNoteText.trim() ? activeNoteText.trim() : undefined,
        });
      } else {
        const baseResult = computeDCF(fundamentals, scenarios.base);
        const bearResult = computeDCF(fundamentals, scenarios.bear);
        const bullResult = computeDCF(fundamentals, scenarios.bull);
        await onSaveValuation({
          id: docId,
          ticker: targetTicker,
          modelType: 'dcf',
          scenarios,
          exitMultiples: activeExitDraft,
          baseFairValue: baseResult.valid ? baseResult.impliedSharePrice : null,
          bearFairValue: bearResult.valid ? bearResult.impliedSharePrice : null,
          bullFairValue: bullResult.valid ? bullResult.impliedSharePrice : null,
          priceAtSave,
          notes: activeNoteText.trim() ? activeNoteText.trim() : undefined,
        });
      }

      if (mountedRef.current && requestIdRef.current === activeReqId) {
        hydratedSlotsRef.current.add(slotKey);
        if ((slotEditVersionRef.current[slotKey] ?? 0) === versionAtSave) {
          dirtySlotsRef.current.delete(slotKey);
          if (savingExitTab) {
            setExitDirty((prev) => ({ ...prev, [savingMultiple]: false }));
          } else {
            setDcfDirty(false);
          }
        }
      }
    } catch {
      if (mountedRef.current && requestIdRef.current === activeReqId && !wasHydrated) {
        hydratedSlotsRef.current.delete(slotKey);
      }
      // Toast handled by useValuations
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsSaving(false);
      }
    }
  };

  const handleDeleteSaved = async () => {
    if (!fundamentals || !activeDocId || isSaving || isDeleting) return;
    const activeReqId = requestIdRef.current;
    const slotKey = activeSlotKey;
    const docId = activeDocId;
    const deletingExitTab = isExitTab;
    const deletingMultiple = activeMultipleType;

    setIsDeleting(true);
    try {
      await onDeleteValuation(docId);
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        hydratedSlotsRef.current.delete(slotKey);
        dirtySlotsRef.current.add(slotKey);
        if (deletingExitTab) {
          setExitDirty((prev) => ({ ...prev, [deletingMultiple]: true }));
        } else {
          setDcfDirty(true);
        }
      }
    } catch {
      // Toast handled by useValuations
    } finally {
      if (mountedRef.current && requestIdRef.current === activeReqId) {
        setIsDeleting(false);
      }
    }
  };

  const holdingTickersSet = useMemo(
    () => new Set(holdings.map((h) => h.ticker.toUpperCase())),
    [holdings],
  );

  const changePercent = fundamentals?.changePercent ?? 0;

  return (
    <div className="flex flex-col gap-5 max-w-[1400px] mx-auto">
      {/* Top Search Bar + Holdings Quick-Pick Pills */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSelectTicker(searchInput);
            }}
            className="flex items-center gap-2 flex-1"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value.toUpperCase())}
                placeholder="Enter ticker for Deep Dive valuation (e.g., AAPL, NVDA, MSFT, TSM)..."
                aria-label="Search ticker for Deep Dive valuation"
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg pl-10 pr-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={!searchInput.trim() || status === 'loading'}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:pointer-events-none text-xs font-bold uppercase tracking-widest text-white transition-colors shrink-0 flex items-center gap-1.5"
            >
              {status === 'loading' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BrainCircuit className="w-3.5 h-3.5" />
              )}
              <span>Analyze</span>
            </button>
          </form>
        </div>

        {/* Holdings quick-pick pills */}
        {holdings.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mr-1 shrink-0">
              Holdings
            </span>
            {holdings.map((h) => {
              const ticker = h.ticker.toUpperCase();
              const quote = getOwn(stockPrices, ticker);
              const isSelected = fundamentals?.ticker.toUpperCase() === ticker;
              const pct = quote?.changePercent;
              return (
                <button
                  key={ticker}
                  type="button"
                  onClick={() => handleSelectTicker(ticker)}
                  className={cn(
                    'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold transition-all shrink-0',
                    isSelected
                      ? 'bg-violet-500/15 border-violet-500/40 text-violet-200'
                      : 'bg-zinc-950/70 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white',
                  )}
                >
                  <span>{ticker}</span>
                  {pct != null && Number.isFinite(pct) && (
                    <span
                      className={cn(
                        'text-[10px] font-semibold tabular-nums',
                        getSignedTextClass(pct),
                      )}
                    >
                      {formatSignedPct(pct, 1)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Saved Models Compact Strip (when loaded/loading/error) */}
      {status !== 'idle' && valuationsList.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500 shrink-0 mr-1">
            <Bookmark className="w-3 h-3 text-violet-400" />
            Saved
          </span>
          {valuationsList.map((saved) => {
            const ticker = saved.ticker.toUpperCase();
            const docId =
              saved.id ?? toValuationDocId(ticker, saved.modelType ?? 'dcf', saved.exitMultipleType);
            const isHeld = holdingTickersSet.has(ticker);
            const livePrice = getOwn(stockPrices, ticker)?.price;
            const hasLive =
              isHeld && livePrice != null && Number.isFinite(livePrice) && livePrice > 0;
            const upside =
              hasLive && saved.baseFairValue != null && Number.isFinite(saved.baseFairValue)
                ? ((saved.baseFairValue - livePrice) / livePrice) * 100
                : null;
            const isSelected = activeDocId !== '' && activeDocId === docId;
            return (
              <button
                key={docId}
                type="button"
                onClick={() => handleSelectSavedModel(saved)}
                className={cn(
                  'flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs transition-all shrink-0',
                  isSelected
                    ? 'bg-violet-500/15 border-violet-500/40 text-white'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white',
                )}
              >
                <span className="font-bold">{ticker}</span>
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase tracking-wider',
                    getModelBadgeClass(saved),
                  )}
                >
                  {getValuationModelLabel(saved)}
                </span>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {formatPrice(saved.baseFairValue)}
                </span>
                {upside != null && (
                  <span
                    className={cn(
                      'text-[10px] font-bold tabular-nums',
                      getSignedTextClass(upside),
                    )}
                  >
                    {formatSignedPct(upside, 0)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* IDLE STATE */}
      {status === 'idle' && (
        <div className="flex flex-col gap-5">
          {/* Saved Models Grid */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-violet-400" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                  Saved Valuation Models
                </h2>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  ({valuationsList.length})
                </span>
              </div>
              <span className="text-[11px] text-zinc-500">
                Click any saved model to load assumptions
              </span>
            </div>

            {valuationsList.length === 0 ? (
              <div className="border border-dashed border-zinc-800 rounded-xl py-10 px-6 text-center flex flex-col items-center gap-2.5">
                <div className="w-11 h-11 rounded-2xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center">
                  <BrainCircuit className="w-5 h-5 text-violet-400" />
                </div>
                <div className="text-sm font-bold text-zinc-200">No saved valuation models yet</div>
                <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
                  Search any ticker above or pick a holding to load 10–15Y SEC EDGAR financials,
                  model Bear / Base / Bull DCF scenarios, test Reverse DCF expectations, or save
                  EV/FCF, P/E, P/S, and P/B exit multiple targets.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {valuationsList.map((saved) => {
                  const ticker = saved.ticker.toUpperCase();
                  const docId =
                    saved.id ??
                    toValuationDocId(ticker, saved.modelType ?? 'dcf', saved.exitMultipleType);
                  const isHeld = holdingTickersSet.has(ticker);
                  const livePrice = getOwn(stockPrices, ticker)?.price;
                  const hasLivePrice =
                    isHeld && livePrice != null && Number.isFinite(livePrice) && livePrice > 0;
                  const upsidePct =
                    hasLivePrice &&
                    saved.baseFairValue != null &&
                    Number.isFinite(saved.baseFairValue)
                      ? ((saved.baseFairValue - livePrice) / livePrice) * 100
                      : null;
                  const isExitModel = saved.modelType === 'exit-multiple';
                  const horizonYears =
                    saved.exitHorizonYears ?? saved.exitMultiples?.horizonYears ?? 5;

                  return (
                    <button
                      key={docId}
                      type="button"
                      onClick={() => handleSelectSavedModel(saved)}
                      className="text-left bg-zinc-950/70 hover:bg-zinc-800/50 border border-zinc-800 hover:border-violet-500/40 rounded-xl p-4 transition-all flex flex-col gap-3 group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TickerLogo ticker={ticker} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-bold text-white group-hover:text-violet-300 transition-colors">
                                {ticker}
                              </span>
                              <span
                                className={cn(
                                  'px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase tracking-wider shrink-0',
                                  getModelBadgeClass(saved),
                                )}
                              >
                                {getValuationModelLabel(saved)}
                              </span>
                              {isHeld && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[9px] font-bold uppercase tracking-widest text-zinc-400">
                                  Held
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              Saved {formatSavedDate(saved.updatedAt)}
                            </div>
                          </div>
                        </div>

                        {upsidePct != null && (
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-xs font-bold tabular-nums border shrink-0',
                              getSignedPillClass(upsidePct),
                            )}
                          >
                            {formatSignedPct(upsidePct, 1)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-end justify-between gap-2 pt-2 border-t border-zinc-800/80">
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                            Fair Value
                          </div>
                          <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                            {formatPrice(saved.baseFairValue)}
                          </div>
                        </div>
                        <div className="text-right">
                          {hasLivePrice ? (
                            <>
                              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                                Live Price
                              </div>
                              <div className="text-sm font-semibold text-zinc-300 tabular-nums mt-0.5">
                                {formatPrice(livePrice)}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
                                {saved.priceAtSave != null ? 'Price at Save' : 'Updated'}
                              </div>
                              <div className="text-xs font-medium text-zinc-400 tabular-nums mt-1">
                                {saved.priceAtSave != null
                                  ? formatPrice(saved.priceAtSave)
                                  : formatSavedDate(saved.updatedAt)}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {isExitModel &&
                        (saved.exitFuturePrice != null || saved.exitIrrPct != null) && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums border-t border-zinc-800/60 pt-2">
                            <span>
                              {horizonYears}Y Target{' '}
                              <span className="font-semibold text-zinc-200">
                                {formatPrice(saved.exitFuturePrice)}
                              </span>
                            </span>
                            {saved.exitIrrPct != null && Number.isFinite(saved.exitIrrPct) && (
                              <span>
                                IRR{' '}
                                <span
                                  className={cn(
                                    'font-semibold',
                                    getSignedTextClass(saved.exitIrrPct),
                                  )}
                                >
                                  {formatSignedPct(saved.exitIrrPct, 1)}
                                </span>
                              </span>
                            )}
                          </div>
                        )}

                      {saved.notes && (
                        <div className="text-[11px] text-zinc-400 truncate border-t border-zinc-800/60 pt-2">
                          {saved.notes}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Feature overview cards on idle */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                icon: Calculator,
                title: 'Bear / Base / Bull DCF',
                desc: 'Multi-year FCF projections with smooth margin ramps, optional SBC deduction, and a 5×5 WACC × Terminal Sensitivity Matrix.',
                accent: 'text-violet-400 bg-violet-500/10 border-violet-500/20',
              },
              {
                icon: Sparkles,
                title: 'Reverse DCF ("What’s Priced In?")',
                desc: 'Solves for the exact revenue growth rate implied by today’s share price and benchmarks it against 3Y, 5Y, and 10Y actual CAGRs.',
                accent: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
              },
              {
                icon: TrendingUp,
                title: 'Exit Multiples & IRR',
                desc: 'Models 5Y or 10Y exit valuations across EV/FCF, P/E, P/S, and P/B with discounted Present Fair Value, margin of safety, and implied annualized IRR.',
                accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-2.5"
                >
                  <div
                    className={cn(
                      'w-8 h-8 rounded-lg border flex items-center justify-center',
                      card.accent,
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="text-sm font-bold text-zinc-100">{card.title}</div>
                  <p className="text-xs text-zinc-500 leading-relaxed">{card.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LOADING STATE */}
      {status === 'loading' && (
        <div className="flex flex-col gap-4 animate-pulse">
          <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
          <div className="h-28 bg-zinc-900 border border-zinc-800 rounded-xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
            <div className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
          </div>
          <div className="h-72 bg-zinc-900 border border-zinc-800 rounded-xl" />
        </div>
      )}

      {/* ERROR STATE */}
      {status === 'error' && (
        <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-rose-200">Unable to load fundamentals</div>
              <div className="text-xs text-rose-300/90 mt-0.5">{errorMsg}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleBackToWorkbench}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-bold text-zinc-200 hover:text-white transition-colors shrink-0"
          >
            Back to Workbench
          </button>
        </div>
      )}

      {/* LOADED WORKBENCH */}
      {status === 'success' && fundamentals && scenarios && exitDrafts && (
        <div className="flex flex-col gap-4">
          {/* Top Breadcrumb + Utility Links */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleBackToWorkbench}
              className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500 hover:text-zinc-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Saved Models
            </button>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleRefreshFinancials}
                disabled={isRefreshingFinancials}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[10px] font-bold uppercase tracking-widest text-zinc-300 hover:text-white transition-colors disabled:opacity-60"
                title="Force-refresh SEC EDGAR / FMP / Yahoo financial statements (preserves your current assumptions)"
              >
                <RefreshCw
                  className={cn(
                    'w-3.5 h-3.5',
                    isRefreshingFinancials && 'animate-spin text-violet-400',
                  )}
                />
                <span>{isRefreshingFinancials ? 'Refreshing...' : 'Refresh Financials'}</span>
              </button>

              <button
                type="button"
                onClick={() => onResearchTicker(fundamentals.ticker)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-[10px] font-bold uppercase tracking-widest text-zinc-300 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                <span>Open in Research</span>
              </button>
            </div>
          </div>

          {/* Company Header Card */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <TickerLogo ticker={fundamentals.ticker} size="md" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-lg font-bold text-white truncate">{fundamentals.name}</h1>
                  <span className="text-xs font-black tracking-wider text-zinc-400">
                    {fundamentals.ticker}
                  </span>
                </div>

                {/* Source, Freshness, ADR Conversion & Sector Badges */}
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-widest tabular-nums',
                      SOURCE_BADGE_STYLES[fundamentals.source],
                    )}
                  >
                    {SOURCE_LABELS[fundamentals.source]} · {fundamentals.yearsAvailable}Y
                  </span>

                  {fundamentals.latestFilingDate && (
                    <span className="px-2 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-[10px] font-semibold text-zinc-300 tabular-nums">
                      Filed {fundamentals.latestFilingDate}
                    </span>
                  )}

                  {fundamentals.currencyConvertedFrom && (
                    <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] font-bold text-violet-300">
                      Converted {fundamentals.currencyConvertedFrom} → {fundamentals.currency}
                    </span>
                  )}

                  {fundamentals.sector && (
                    <span className="px-2 py-0.5 rounded bg-zinc-800 text-[9px] font-bold uppercase tracking-widest text-zinc-400">
                      {fundamentals.sector}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right shrink-0">
              <div className="text-3xl font-light tracking-tighter text-white tabular-nums">
                {fundamentals.price > 0
                  ? formatPrice(fundamentals.price, fundamentals.currency)
                  : '—'}
              </div>
              <div
                className={cn(
                  'text-xs font-bold mt-0.5 tabular-nums',
                  getSignedTextClass(changePercent),
                )}
              >
                {changePercent > 0.05 ? '▲ ' : changePercent < -0.05 ? '▼ ' : ''}
                {formatSignedPct(changePercent, 2)} today
                <span className="ml-1.5 text-[10px] font-semibold text-zinc-500">
                  ({fundamentals.currency})
                </span>
              </div>
            </div>
          </div>

          {/* Currency Mismatch Guard Warning Banner */}
          {fundamentals.currencyMismatch && (
            <div className="bg-amber-950/50 border border-amber-500/50 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-100 leading-relaxed">
                  <strong className="font-bold text-amber-300">
                    Currency Mismatch ({fundamentals.reportedCurrency} filings vs.{' '}
                    {fundamentals.currency} quote):
                  </strong>{' '}
                  Live FX conversion failed for {fundamentals.reportedCurrency} →{' '}
                  {fundamentals.currency}. Financial statements remain in raw{' '}
                  {fundamentals.reportedCurrency}, so per-share DCF, Reverse DCF, and Exit Multiples
                  outputs should not be trusted until FX conversion resolves.
                </div>
              </div>
              <button
                type="button"
                onClick={handleRefreshFinancials}
                disabled={isRefreshingFinancials}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[10px] font-bold uppercase tracking-widest text-amber-200 transition-colors shrink-0"
              >
                Retry FX Refresh
              </button>
            </div>
          )}

          {/* Historical Anchors Strip */}
          <HistoricalAnchorsStrip fundamentals={fundamentals} />

          {/* Calculator Sub-Tabs + Model Persistence Controls */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Sub-tabs */}
              <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5 overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'dcf', label: 'DCF Model', icon: Calculator },
                    { id: 'reverse-dcf', label: 'Reverse DCF', icon: Sparkles },
                    { id: 'exit-multiples', label: 'Exit Multiples', icon: TrendingUp },
                  ] as { id: CalculatorTab; label: string; icon: typeof Calculator }[]
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeCalcTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveCalcTab(tab.id)}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap',
                        active ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Save / Notes / Reset / Delete Actions */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowNotes((prev) => !prev)}
                  className={cn(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors',
                    showNotes || activeNotes.trim()
                      ? 'bg-zinc-800 border-zinc-700 text-zinc-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200',
                  )}
                  title={`Add valuation thesis notes for ${activeShortLabel}`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Notes</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Defaults</span>
                </button>

                {savedForActiveSlot && (
                  <button
                    type="button"
                    onClick={handleDeleteSaved}
                    disabled={isSaving || isDeleting}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-950/70 border border-rose-800/60 text-xs font-bold text-rose-300 hover:text-rose-200 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isDeleting ? 'Deleting...' : `Delete ${activeShortLabel}`}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSaveModel}
                  disabled={isSaving || isDeleting}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-bold text-white transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {isSaving
                      ? 'Saving...'
                      : savedForActiveSlot && !activeDirty
                        ? `Saved ${activeShortLabel}`
                        : `Save ${activeShortLabel} Model`}
                  </span>
                </button>
              </div>
            </div>

            {showNotes && (
              <div className="pt-2 border-t border-zinc-800/80">
                <textarea
                  value={activeNotes}
                  onChange={(e) => handleNotesChange(e.target.value)}
                  rows={2}
                  placeholder={`Optional valuation thesis notes for your ${activeShortLabel} model...`}
                  aria-label="Valuation thesis notes"
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none resize-y"
                />
              </div>
            )}
          </div>

          {/* Active Calculator Panel */}
          {activeCalcTab === 'dcf' && (
            <DCFCalculator
              fundamentals={fundamentals}
              scenarios={scenarios}
              activeScenario={activeScenario}
              onSelectScenario={setActiveScenario}
              onChangeScenario={handleScenarioChange}
            />
          )}

          {activeCalcTab === 'reverse-dcf' && (
            <ReverseDCFPanel
              fundamentals={fundamentals}
              baseAssumptions={scenarios.base}
              onChangeBaseAssumptions={(nextBase) => handleScenarioChange('base', nextBase)}
              onApplyImpliedGrowth={(impliedGrowthPct) => {
                handleScenarioChange('base', {
                  ...scenarios.base,
                  revenueGrowthPct: impliedGrowthPct,
                });
                toast.success(`Applied ${impliedGrowthPct.toFixed(1)}% growth to Base DCF`);
              }}
            />
          )}

          {activeCalcTab === 'exit-multiples' && (
            <ExitMultiplesPanel
              fundamentals={fundamentals}
              assumptions={exitDrafts[activeMultipleType]}
              savedMultiples={savedMultiplesSet}
              onSelectMultiple={setActiveMultipleType}
              onChange={handleExitMultiplesChange}
            />
          )}
        </div>
      )}
    </div>
  );
}
