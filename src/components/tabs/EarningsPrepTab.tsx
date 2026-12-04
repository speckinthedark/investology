import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type {
  EarningsCalendarEntry,
  EarningsScorecard,
  EarningsStory,
  EarningsThesis,
  Holding,
  SaveScorecardInput,
  SaveStoryInput,
} from '../../types';
import { fetchEarningsCalendar } from '../../services/stockService';
import EarningsCalendarView from '../earnings-prep/EarningsCalendarView';
import TickerStoriesView from '../earnings-prep/TickerStoriesView';

export interface EarningsPrepTabProps {
  holdings: Holding[];
  stories: EarningsStory[];
  theses: Record<string, EarningsThesis>;
  scorecards: EarningsScorecard[];
  onSaveStory: (story: SaveStoryInput) => Promise<void>;
  onDeleteStory: (id: string) => Promise<void>;
  onSaveThesis: (ticker: string, thesis: string) => Promise<void>;
  onSaveScorecard: (input: SaveScorecardInput) => Promise<void>;
  onDeleteScorecard: (id: string) => Promise<void>;
  initialTicker?: string | null;
  onTickerChange?: (ticker: string | null) => void;
  onResearchTicker?: (ticker: string) => void;
  onDeepDiveTicker?: (ticker: string) => void;
}

const CALENDAR_BATCH_LIMIT = 50;

function normalizeTicker(ticker?: string | null): string | null {
  const normalized = ticker?.trim().toUpperCase();
  return normalized ? normalized : null;
}

async function fetchCalendarBatched(
  tickers: string[],
): Promise<Record<string, EarningsCalendarEntry>> {
  const unique = Array.from(
    new Set(tickers.map((t) => normalizeTicker(t)).filter((t): t is string => t !== null)),
  );
  if (unique.length === 0) return {};

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += CALENDAR_BATCH_LIMIT) {
    chunks.push(unique.slice(i, i + CALENDAR_BATCH_LIMIT));
  }

  const results = await Promise.all(chunks.map((chunk) => fetchEarningsCalendar(chunk)));
  const merged: Record<string, EarningsCalendarEntry> = {};
  for (const entries of results) {
    for (const [key, entry] of Object.entries(entries)) {
      const norm = normalizeTicker(entry?.ticker || key);
      if (norm && entry) {
        merged[norm] = { ...entry, ticker: norm };
      }
    }
  }
  return merged;
}

export default function EarningsPrepTab({
  holdings,
  stories,
  theses,
  scorecards,
  onSaveStory,
  onDeleteStory,
  onSaveThesis,
  onSaveScorecard,
  onDeleteScorecard,
  initialTicker,
  onTickerChange,
  onResearchTicker,
  onDeepDiveTicker,
}: EarningsPrepTabProps) {
  const [selectedTicker, setSelectedTicker] = useState<string | null>(() =>
    normalizeTicker(initialTicker),
  );
  const [calendarEntries, setCalendarEntries] = useState<Record<string, EarningsCalendarEntry>>({});
  const [isLoadingCalendar, setIsLoadingCalendar] = useState<boolean>(false);
  const [isLoadingSelectedCalendar, setIsLoadingSelectedCalendar] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const batchRequestIdRef = useRef(0);
  const singleRequestIdRef = useRef(0);
  const calendarEntriesRef = useRef(calendarEntries);
  calendarEntriesRef.current = calendarEntries;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSelectedTicker(normalizeTicker(initialTicker));
  }, [initialTicker]);

  // Stable sorted ticker key across holdings + archived stories/theses/scorecards
  const baseTickersKey = useMemo(() => {
    const set = new Set<string>();
    for (const h of holdings) {
      const norm = normalizeTicker(h.ticker);
      if (norm) set.add(norm);
    }
    for (const s of stories) {
      const norm = normalizeTicker(s.ticker);
      if (norm) set.add(norm);
    }
    for (const [key, thesis] of Object.entries(theses)) {
      if (thesis?.thesis?.trim()) {
        const norm = normalizeTicker(thesis.ticker || key);
        if (norm) set.add(norm);
      }
    }
    for (const sc of scorecards) {
      const norm = normalizeTicker(sc.ticker);
      if (norm) set.add(norm);
    }
    return [...set].sort((a, b) => a.localeCompare(b)).join(',');
  }, [holdings, stories, theses, scorecards]);

  const loadBatchCalendar = useCallback(
    async (tickers: string[], opts?: { forceAll?: boolean; notifyOnError?: boolean }) => {
      const targets = opts?.forceAll
        ? tickers
        : tickers.filter((t) => !calendarEntriesRef.current[t]);

      if (targets.length === 0) {
        return;
      }

      const reqId = ++batchRequestIdRef.current;
      setIsLoadingCalendar(true);
      try {
        const fetched = await fetchCalendarBatched(targets);
        if (!mountedRef.current || reqId !== batchRequestIdRef.current) return;
        if (Object.keys(fetched).length > 0) {
          setCalendarEntries((prev) => ({ ...prev, ...fetched }));
        }
      } catch (err) {
        if (!mountedRef.current || reqId !== batchRequestIdRef.current) return;
        console.warn('Failed to fetch earnings calendar:', err);
        if (opts?.notifyOnError) {
          toast.error('Failed to refresh earnings calendar');
        }
      } finally {
        if (mountedRef.current && reqId === batchRequestIdRef.current) {
          setIsLoadingCalendar(false);
        }
      }
    },
    [],
  );

  // Fetch calendar for portfolio + archived tickers when the stable ticker list changes
  useEffect(() => {
    if (!baseTickersKey) {
      setIsLoadingCalendar(false);
      return;
    }
    const tickers = baseTickersKey.split(',').filter(Boolean);
    void loadBatchCalendar(tickers, { forceAll: false, notifyOnError: false });
  }, [baseTickersKey, loadBatchCalendar]);

  // On-demand fetch for an unheld watchlist ticker opened directly
  useEffect(() => {
    if (!selectedTicker) {
      setIsLoadingSelectedCalendar(false);
      return;
    }
    if (calendarEntriesRef.current[selectedTicker]) {
      setIsLoadingSelectedCalendar(false);
      return;
    }

    const reqId = ++singleRequestIdRef.current;
    setIsLoadingSelectedCalendar(true);

    fetchEarningsCalendar([selectedTicker])
      .then((fetched) => {
        if (!mountedRef.current || reqId !== singleRequestIdRef.current) return;
        const normalized: Record<string, EarningsCalendarEntry> = {};
        for (const [key, entry] of Object.entries(fetched)) {
          const norm = normalizeTicker(entry?.ticker || key);
          if (norm && entry) {
            normalized[norm] = { ...entry, ticker: norm };
          }
        }
        if (Object.keys(normalized).length > 0) {
          setCalendarEntries((prev) => ({ ...prev, ...normalized }));
        }
      })
      .catch((err) => {
        if (!mountedRef.current || reqId !== singleRequestIdRef.current) return;
        console.warn(`Failed to fetch earnings calendar for ${selectedTicker}:`, err);
      })
      .finally(() => {
        if (mountedRef.current && reqId === singleRequestIdRef.current) {
          setIsLoadingSelectedCalendar(false);
        }
      });
  }, [selectedTicker]);

  const handleRefreshCalendar = useCallback(() => {
    const baseTickers = baseTickersKey ? baseTickersKey.split(',').filter(Boolean) : [];
    const targets = selectedTicker
      ? Array.from(new Set([...baseTickers, selectedTicker]))
      : baseTickers;
    if (targets.length === 0) return;
    void loadBatchCalendar(targets, { forceAll: true, notifyOnError: true });
  }, [baseTickersKey, selectedTicker, loadBatchCalendar]);

  const handleSelectTicker = useCallback(
    (ticker: string) => {
      const normalized = normalizeTicker(ticker);
      setSelectedTicker(normalized);
      onTickerChange?.(normalized);
    },
    [onTickerChange],
  );

  const handleBack = useCallback(() => {
    setSelectedTicker(null);
    onTickerChange?.(null);
  }, [onTickerChange]);

  const selectedStories = useMemo(() => {
    if (!selectedTicker) return [];
    return stories.filter((s) => normalizeTicker(s.ticker) === selectedTicker);
  }, [stories, selectedTicker]);

  const selectedScorecards = useMemo(() => {
    if (!selectedTicker) return [];
    return scorecards.filter((sc) => normalizeTicker(sc.ticker) === selectedTicker);
  }, [scorecards, selectedTicker]);

  const selectedThesis = useMemo(() => {
    if (!selectedTicker) return undefined;
    if (theses[selectedTicker]) return theses[selectedTicker];
    for (const [key, value] of Object.entries(theses)) {
      if (normalizeTicker(value?.ticker || key) === selectedTicker) {
        return value;
      }
    }
    return undefined;
  }, [theses, selectedTicker]);

  if (selectedTicker) {
    return (
      <TickerStoriesView
        key={selectedTicker}
        ticker={selectedTicker}
        stories={selectedStories}
        thesis={selectedThesis}
        scorecards={selectedScorecards}
        calendarEntry={calendarEntries[selectedTicker]}
        isLoadingCalendar={isLoadingSelectedCalendar || (isLoadingCalendar && !calendarEntries[selectedTicker])}
        onSaveStory={onSaveStory}
        onDeleteStory={onDeleteStory}
        onSaveThesis={onSaveThesis}
        onSaveScorecard={onSaveScorecard}
        onDeleteScorecard={onDeleteScorecard}
        onBack={handleBack}
        onResearchTicker={onResearchTicker}
        onDeepDiveTicker={onDeepDiveTicker}
      />
    );
  }

  return (
    <EarningsCalendarView
      holdings={holdings}
      stories={stories}
      theses={theses}
      scorecards={scorecards}
      calendarEntries={calendarEntries}
      isLoadingCalendar={isLoadingCalendar}
      onSelectTicker={handleSelectTicker}
      onRefreshCalendar={handleRefreshCalendar}
    />
  );
}
