import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Loader2,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  EarningsScorecard,
  EarningsStory,
  EarningsVerdict,
  LetterGrade,
  SaveScorecardInput,
  StoryScoreEntry,
} from '../../types';
import {
  EARNINGS_VERDICTS,
  compareQuarterKeys,
  computeAverageGrade,
  formatQuarterLabel,
  getDefaultQuarterKey,
  getGradeBadgeClass,
  getVerdictMeta,
} from '../../lib/earningsGrade';
import GradeSlider from './GradeSlider';
import ConfirmDialog from '../ConfirmDialog';
import { cn } from '../../lib/utils';

export interface ScorecardPanelProps {
  ticker: string;
  stories: EarningsStory[];
  scorecards: EarningsScorecard[];
  selectedQuarter: string;
  onSelectQuarter: (quarter: string) => void;
  earningsDate?: string | null;
  onSaveScorecard: (input: SaveScorecardInput) => Promise<void>;
  onDeleteScorecard: (id: string) => Promise<void>;
  onSwitchToPrep?: () => void;
}

const DEFAULT_GRADE: LetterGrade = 'B';
const DEFAULT_VERDICT: EarningsVerdict = 'hold';
const QUARTERS = [1, 2, 3, 4] as const;

function stepQuarterBack(quarterKey: string, steps: number): string {
  const match = /^(\d{4})-Q([1-4])$/.exec(quarterKey.trim());
  if (!match) return quarterKey;
  const year = Number(match[1]);
  const q = Number(match[2]);
  const totalIndex = year * 4 + (q - 1) - steps;
  const nextYear = Math.floor(totalIndex / 4);
  const nextQ = ((totalIndex % 4) + 4) % 4 + 1;
  return `${nextYear}-Q${nextQ}`;
}

function formatSavedTimestamp(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function buildStoryScores(
  stories: EarningsStory[],
  saved?: EarningsScorecard,
): StoryScoreEntry[] {
  const savedById = new Map<string, StoryScoreEntry>();
  if (saved) {
    for (const entry of saved.storyScores ?? []) {
      savedById.set(entry.storyId, entry);
    }
  }

  const seenIds = new Set<string>();
  const merged: StoryScoreEntry[] = [];

  for (const story of stories) {
    seenIds.add(story.id);
    const prev = savedById.get(story.id);
    if (prev) {
      merged.push({
        storyId: story.id,
        storyTitle: story.title,
        grade: prev.grade,
        notes: prev.notes ?? '',
      });
    } else {
      merged.push({
        storyId: story.id,
        storyTitle: story.title,
        grade: DEFAULT_GRADE,
        notes: '',
      });
    }
  }

  if (saved) {
    for (const entry of saved.storyScores ?? []) {
      if (!seenIds.has(entry.storyId)) {
        seenIds.add(entry.storyId);
        merged.push({
          storyId: entry.storyId,
          storyTitle: entry.storyTitle,
          grade: entry.grade,
          notes: entry.notes ?? '',
        });
      }
    }
  }

  return merged;
}

export default function ScorecardPanel({
  ticker,
  stories,
  scorecards,
  selectedQuarter,
  onSelectQuarter,
  earningsDate,
  onSaveScorecard,
  onDeleteScorecard,
  onSwitchToPrep,
}: ScorecardPanelProps) {
  const normalizedTicker = ticker.trim().toUpperCase();
  const contextKey = `${normalizedTicker}::${selectedQuarter}`;

  const tickerScorecards = useMemo(
    () =>
      scorecards
        .filter((s) => s.ticker.trim().toUpperCase() === normalizedTicker)
        .sort((a, b) => compareQuarterKeys(a.quarter, b.quarter)),
    [scorecards, normalizedTicker],
  );

  const scorecardsByQuarter = useMemo(() => {
    const map: Record<string, EarningsScorecard> = {};
    for (const sc of tickerScorecards) {
      if (!map[sc.quarter]) {
        map[sc.quarter] = sc;
      }
    }
    return map;
  }, [tickerScorecards]);

  const savedScorecard = scorecardsByQuarter[selectedQuarter];

  const savedStoryIds = useMemo(() => {
    const set = new Set<string>();
    for (const entry of savedScorecard?.storyScores ?? []) {
      set.add(entry.storyId);
    }
    return set;
  }, [savedScorecard]);

  const storiesById = useMemo(() => {
    const map = new Map<string, EarningsStory>();
    for (const story of stories) {
      map.set(story.id, story);
    }
    return map;
  }, [stories]);

  const currentDefaultQuarter = useMemo(() => getDefaultQuarterKey(), []);

  const quarterOptions = useMemo(() => {
    const set = new Set<string>();
    set.add(currentDefaultQuarter);
    for (let i = 1; i <= 3; i++) {
      set.add(stepQuarterBack(currentDefaultQuarter, i));
    }
    for (const sc of tickerScorecards) {
      if (sc.quarter) set.add(sc.quarter);
    }
    if (selectedQuarter) set.add(selectedQuarter);
    return [...set].sort(compareQuarterKeys);
  }, [currentDefaultQuarter, tickerScorecards, selectedQuarter]);

  // Custom quarter picker state
  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const [showCustomQuarter, setShowCustomQuarter] = useState(false);
  const [customYear, setCustomYear] = useState<number>(currentYear);
  const [customQuarterNum, setCustomQuarterNum] = useState<1 | 2 | 3 | 4>(1);

  // Scorecard editor state
  const [storyScores, setStoryScores] = useState<StoryScoreEntry[]>(() =>
    buildStoryScores(stories, savedScorecard),
  );
  const [overallGradeManual, setOverallGradeManual] = useState<boolean>(
    () => savedScorecard?.overallGradeManual ?? false,
  );
  const [manualOverallGrade, setManualOverallGrade] = useState<LetterGrade>(
    () => savedScorecard?.overallGrade ?? DEFAULT_GRADE,
  );
  const [verdict, setVerdict] = useState<EarningsVerdict>(
    () => savedScorecard?.verdict ?? DEFAULT_VERDICT,
  );
  const [summary, setSummary] = useState<string>(() => savedScorecard?.summary ?? '');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Local checklist UI state (reset per contextKey)
  const [expandedChecklists, setExpandedChecklists] = useState<Record<string, boolean>>({});
  const [checkedMetricIds, setCheckedMetricIds] = useState<Record<string, boolean>>({});

  // Refs to prevent Firestore snapshot clobbering active unsaved edits
  const mountedRef = useRef(true);
  const activeKeyRef = useRef(contextKey);
  const hasUserEditedRef = useRef(false);
  const hydratedKeyRef = useRef<string | null>(savedScorecard ? contextKey : null);
  const saveReqIdRef = useRef(0);
  const deleteReqIdRef = useRef(0);
  const storiesRef = useRef(stories);
  storiesRef.current = stories;
  const savedScorecardRef = useRef(savedScorecard);
  savedScorecardRef.current = savedScorecard;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Re-hydrate cleanly whenever ticker or selectedQuarter changes
  useEffect(() => {
    if (activeKeyRef.current === contextKey) return;
    activeKeyRef.current = contextKey;
    hasUserEditedRef.current = false;
    saveReqIdRef.current += 1;
    deleteReqIdRef.current += 1;
    const saved = savedScorecardRef.current;
    hydratedKeyRef.current = saved ? contextKey : null;

    setStoryScores(buildStoryScores(storiesRef.current, saved));
    setOverallGradeManual(saved?.overallGradeManual ?? false);
    setManualOverallGrade(saved?.overallGrade ?? DEFAULT_GRADE);
    setVerdict(saved?.verdict ?? DEFAULT_VERDICT);
    setSummary(saved?.summary ?? '');
    setHasUnsavedChanges(false);
    setIsSaving(false);
    setIsDeleting(false);
    setShowDeleteConfirm(false);
    setExpandedChecklists({});
    setCheckedMetricIds({});
  }, [contextKey]);

  // Late-arriving Firestore snapshot hydration for this (ticker, quarter) without clobbering active edits
  useEffect(() => {
    if (!savedScorecard) return;
    if (activeKeyRef.current !== contextKey) return;
    if (hasUserEditedRef.current || hydratedKeyRef.current === contextKey) return;

    hydratedKeyRef.current = contextKey;
    setStoryScores(buildStoryScores(storiesRef.current, savedScorecard));
    setOverallGradeManual(savedScorecard.overallGradeManual ?? false);
    setManualOverallGrade(savedScorecard.overallGrade ?? DEFAULT_GRADE);
    setVerdict(savedScorecard.verdict ?? DEFAULT_VERDICT);
    setSummary(savedScorecard.summary ?? '');
    setHasUnsavedChanges(false);
  }, [savedScorecard, contextKey]);

  // Merge newly added stories (or late-loaded stories from Firestore) without clobbering user's active grades/notes
  useEffect(() => {
    if (activeKeyRef.current !== contextKey) return;
    setStoryScores((prev) => {
      const prevById = new Map(prev.map((e) => [e.storyId, e]));
      const savedIds = new Set((savedScorecardRef.current?.storyScores ?? []).map((e) => e.storyId));
      const next: StoryScoreEntry[] = [];
      const seen = new Set<string>();

      for (const story of stories) {
        seen.add(story.id);
        const existing = prevById.get(story.id);
        if (existing) {
          next.push(
            existing.storyTitle === story.title
              ? existing
              : { ...existing, storyTitle: story.title },
          );
        } else {
          next.push({
            storyId: story.id,
            storyTitle: story.title,
            grade: DEFAULT_GRADE,
            notes: '',
          });
        }
      }

      // Preserve archived stories that exist in the saved scorecard or have unsaved user notes
      for (const existing of prev) {
        if (!seen.has(existing.storyId) && (savedIds.has(existing.storyId) || existing.notes.trim().length > 0)) {
          seen.add(existing.storyId);
          next.push(existing);
        }
      }

      if (
        next.length === prev.length &&
        next.every(
          (item, i) =>
            item.storyId === prev[i].storyId &&
            item.storyTitle === prev[i].storyTitle &&
            item.grade === prev[i].grade &&
            item.notes === prev[i].notes,
        )
      ) {
        return prev;
      }
      return next;
    });
  }, [stories, contextKey]);

  const autoAverageGrade = useMemo(
    () => computeAverageGrade(storyScores.map((s) => s.grade)),
    [storyScores],
  );

  const effectiveOverallGrade: LetterGrade =
    overallGradeManual || storyScores.length === 0
      ? manualOverallGrade
      : (autoAverageGrade ?? manualOverallGrade);

  const markEdited = () => {
    hasUserEditedRef.current = true;
    setHasUnsavedChanges(true);
  };

  const handleStoryGradeChange = (storyId: string, grade: LetterGrade) => {
    markEdited();
    setStoryScores((prev) =>
      prev.map((entry) => (entry.storyId === storyId ? { ...entry, grade } : entry)),
    );
  };

  const handleStoryNotesChange = (storyId: string, notes: string) => {
    markEdited();
    setStoryScores((prev) =>
      prev.map((entry) => (entry.storyId === storyId ? { ...entry, notes } : entry)),
    );
  };

  const handleToggleManualOverride = () => {
    markEdited();
    const next = !overallGradeManual;
    setOverallGradeManual(next);
    if (next && autoAverageGrade) {
      setManualOverallGrade(autoAverageGrade);
    }
  };

  const handleManualOverallGradeChange = (grade: LetterGrade) => {
    markEdited();
    if (storyScores.length > 0 && !overallGradeManual) {
      setOverallGradeManual(true);
    }
    setManualOverallGrade(grade);
  };

  const handleVerdictChange = (nextVerdict: EarningsVerdict) => {
    markEdited();
    setVerdict(nextVerdict);
  };

  const handleSummaryChange = (nextSummary: string) => {
    markEdited();
    setSummary(nextSummary);
  };

  const handleApplyCustomQuarter = () => {
    const safeYear = Math.max(2000, Math.min(2100, Math.round(customYear)));
    const nextQuarter = `${safeYear}-Q${customQuarterNum}`;
    setShowCustomQuarter(false);
    onSelectQuarter(nextQuarter);
  };

  const handleSave = async () => {
    if (isSaving) return;
    const reqId = ++saveReqIdRef.current;
    const saveKey = contextKey;
    const prevHydrated = hydratedKeyRef.current;
    const defaultEarningsDate =
      selectedQuarter === currentDefaultQuarter ? (earningsDate ?? null) : null;

    // Mark hydrated BEFORE awaiting write so Firestore's optimistic snapshot cannot clobber state mid-save
    hydratedKeyRef.current = saveKey;
    setIsSaving(true);
    try {
      const payload: SaveScorecardInput = {
        ticker: normalizedTicker,
        quarter: selectedQuarter,
        earningsDate: savedScorecard?.earningsDate ?? defaultEarningsDate,
        storyScores: storyScores.map((entry) => ({
          storyId: entry.storyId,
          storyTitle: entry.storyTitle,
          grade: entry.grade,
          notes: entry.notes.trim(),
        })),
        overallGrade: effectiveOverallGrade,
        overallGradeManual: storyScores.length === 0 ? true : overallGradeManual,
        verdict,
        summary: summary.trim(),
      };
      await onSaveScorecard(payload);
      if (
        mountedRef.current &&
        reqId === saveReqIdRef.current &&
        activeKeyRef.current === saveKey
      ) {
        hasUserEditedRef.current = false;
        hydratedKeyRef.current = saveKey;
        setHasUnsavedChanges(false);
      }
    } catch {
      if (
        mountedRef.current &&
        reqId === saveReqIdRef.current &&
        activeKeyRef.current === saveKey
      ) {
        hydratedKeyRef.current = prevHydrated;
      }
      // Error toast handled by useEarningsPrep
    } finally {
      if (mountedRef.current && reqId === saveReqIdRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleDelete = async () => {
    if (!savedScorecard || isDeleting) return;
    const reqId = ++deleteReqIdRef.current;
    const deleteKey = contextKey;
    setIsDeleting(true);
    try {
      await onDeleteScorecard(savedScorecard.id);
      if (
        mountedRef.current &&
        reqId === deleteReqIdRef.current &&
        activeKeyRef.current === deleteKey
      ) {
        hydratedKeyRef.current = null;
        hasUserEditedRef.current = false;
        setStoryScores(buildStoryScores(storiesRef.current, undefined));
        setOverallGradeManual(false);
        setManualOverallGrade(DEFAULT_GRADE);
        setVerdict(DEFAULT_VERDICT);
        setSummary('');
        setHasUnsavedChanges(false);
        setShowDeleteConfirm(false);
      }
    } catch {
      // Error toast handled by useEarningsPrep; keep confirm dialog open for retry/cancel
    } finally {
      if (mountedRef.current && reqId === deleteReqIdRef.current) {
        setIsDeleting(false);
      }
    }
  };

  const yearChoices = useMemo(() => {
    const years: number[] = [];
    for (let y = currentYear + 1; y >= currentYear - 5; y--) {
      years.push(y);
    }
    return years;
  }, [currentYear]);

  return (
    <div className="flex flex-col gap-5">
      {/* Quarter selector bar */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Reporting Quarter
            </div>
            <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
              {formatQuarterLabel(selectedQuarter)}
              {savedScorecard && (
                <span className="ml-2 text-[11px] font-medium text-emerald-400">
                  Saved scorecard
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCustomQuarter((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-700/80 bg-zinc-800/70 hover:bg-zinc-800 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Quarter
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {quarterOptions.map((q) => {
            const isActive = q === selectedQuarter;
            const saved = scorecardsByQuarter[q];
            return (
              <button
                key={q}
                type="button"
                onClick={() => onSelectQuarter(q)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold tabular-nums transition-colors',
                  isActive
                    ? 'bg-zinc-100 border-zinc-100 text-zinc-950'
                    : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
                )}
              >
                <span>{formatQuarterLabel(q)}</span>
                {saved && (
                  <span
                    className={cn(
                      'px-1.5 py-0 rounded text-[10px] font-black border leading-4',
                      isActive
                        ? 'bg-zinc-900/90 border-zinc-800 text-white'
                        : getGradeBadgeClass(saved.overallGrade),
                    )}
                  >
                    {saved.overallGrade}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {showCustomQuarter && (
          <div className="pt-3 border-t border-zinc-800 flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Jump to:
            </span>
            <select
              value={customYear}
              onChange={(e) => setCustomYear(Number(e.target.value))}
              aria-label="Quarter year"
              className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs font-bold text-white tabular-nums focus:outline-none focus:border-zinc-500"
            >
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
              {QUARTERS.map((qNum) => (
                <button
                  key={qNum}
                  type="button"
                  onClick={() => setCustomQuarterNum(qNum)}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-bold tabular-nums transition-colors',
                    customQuarterNum === qNum
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:text-zinc-300',
                  )}
                >
                  Q{qNum}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleApplyCustomQuarter}
              className="px-3 py-1.5 rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold tabular-nums transition-colors"
            >
              Open {formatQuarterLabel(`${customYear}-Q${customQuarterNum}`)}
            </button>
          </div>
        )}
      </div>

      {/* Story Grading Cards */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 tabular-nums">
            Story Grades ({storyScores.length.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })})
          </div>
          {storyScores.length > 0 && autoAverageGrade && (
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <span>Auto average:</span>
              <span
                className={cn(
                  'px-1.5 py-0.5 rounded border text-[11px] font-black tabular-nums',
                  getGradeBadgeClass(autoAverageGrade),
                )}
              >
                {autoAverageGrade}
              </span>
            </div>
          )}
        </div>

        {storyScores.length === 0 ? (
          <div className="bg-zinc-900 border border-dashed border-zinc-800 rounded-xl p-6 text-center flex flex-col items-center gap-3">
            <div className="text-sm font-bold text-zinc-200">
              No stories defined yet for {normalizedTicker}
            </div>
            <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
              Add stories and confirm/reject metrics in Prep to grade each thesis pillar
              individually—or grade the overall quarter directly below.
            </p>
            {onSwitchToPrep && (
              <button
                type="button"
                onClick={onSwitchToPrep}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-bold text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Stories in Prep
              </button>
            )}
          </div>
        ) : (
          storyScores.map((entry) => {
            const liveStory = storiesById.get(entry.storyId);
            const isArchived = !liveStory;
            const isNewSinceSave = Boolean(savedScorecard) && !savedStoryIds.has(entry.storyId);
            const metrics = liveStory?.metrics ?? [];
            const isChecklistOpen = Boolean(expandedChecklists[entry.storyId]);
            const checkedCount = metrics.filter((m) => checkedMetricIds[`${entry.storyId}:${m.id}`]).length;

            return (
              <div
                key={entry.storyId}
                className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-5 flex flex-col gap-4"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-bold text-white">
                      {entry.storyTitle}
                    </h4>
                    {isArchived && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-700 bg-zinc-800/80 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        <Archive className="w-3 h-3" />
                        Archived story
                      </span>
                    )}
                    {isNewSinceSave && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-sky-500/30 bg-sky-500/10 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        <Sparkles className="w-3 h-3" />
                        Added since last save
                      </span>
                    )}
                  </div>
                  {liveStory?.question && (
                    <p className="text-xs text-zinc-400 leading-relaxed">{liveStory.question}</p>
                  )}
                </div>

                {/* Collapsible Metrics Checklist */}
                {metrics.length > 0 && (
                  <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/60 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedChecklists((prev) => ({
                          ...prev,
                          [entry.storyId]: !prev[entry.storyId],
                        }))
                      }
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-zinc-900/60 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-300">
                        <ClipboardCheck className="w-3.5 h-3.5 text-zinc-400" />
                        <span>
                          Metrics Checklist (
                          <span className="tabular-nums">
                            {checkedCount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                            /
                            {metrics.length.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                          </span>
                          )
                        </span>
                      </span>
                      {isChecklistOpen ? (
                        <ChevronUp className="w-4 h-4 text-zinc-500" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-zinc-500" />
                      )}
                    </button>

                    {isChecklistOpen && (
                      <div className="px-3.5 pb-3.5 pt-1 border-t border-zinc-800/80 flex flex-col gap-2">
                        {metrics.map((m) => {
                          const checkKey = `${entry.storyId}:${m.id}`;
                          const isChecked = Boolean(checkedMetricIds[checkKey]);
                          return (
                            <label
                              key={m.id}
                              className={cn(
                                'flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors',
                                isChecked
                                  ? 'bg-emerald-500/5 border-emerald-500/30'
                                  : 'bg-zinc-900/70 border-zinc-800/80 hover:border-zinc-700',
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() =>
                                  setCheckedMetricIds((prev) => ({
                                    ...prev,
                                    [checkKey]: !prev[checkKey],
                                  }))
                                }
                                className="sr-only peer"
                              />
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-400/70',
                                  isChecked
                                    ? 'bg-emerald-500 border-emerald-500 text-zinc-950'
                                    : 'bg-zinc-950 border-zinc-700 text-transparent',
                                )}
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                              <div className="min-w-0 flex-1 text-xs space-y-1">
                                <div
                                  className={cn(
                                    'font-bold transition-colors',
                                    isChecked ? 'text-zinc-400 line-through' : 'text-zinc-200',
                                  )}
                                >
                                  {m.metric}
                                </div>
                                {m.baseline && (
                                  <div className="text-zinc-400">
                                    <span className="text-zinc-500 font-semibold">Baseline:</span>{' '}
                                    {m.baseline}
                                  </div>
                                )}
                                {m.whatToWatch && (
                                  <div className="text-zinc-300">
                                    <span className="text-emerald-400 font-semibold">Confirms:</span>{' '}
                                    {m.whatToWatch}
                                  </div>
                                )}
                                {m.rejectSignal?.trim() && (
                                  <div className="text-zinc-300">
                                    <span className="text-rose-400 font-semibold">Rejects:</span>{' '}
                                    {m.rejectSignal.trim()}
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <GradeSlider
                  value={entry.grade}
                  onChange={(grade) => handleStoryGradeChange(entry.storyId, grade)}
                  label="Story Grade"
                />

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
                    Post-Call Actuals &amp; Notes
                  </label>
                  <textarea
                    value={entry.notes}
                    onChange={(e) => handleStoryNotesChange(entry.storyId, e.target.value)}
                    placeholder="Capture reported numbers, management commentary, and whether this story strengthened or weakened..."
                    rows={2}
                    className="w-full px-3.5 py-2.5 bg-zinc-950 border border-zinc-800 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 transition-colors resize-y"
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Overall Thesis Grade + Post-Earnings Verdict */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3.5">
            <div
              className={cn(
                'w-14 h-14 rounded-xl border-2 flex items-center justify-center text-2xl font-black tracking-tight tabular-nums shrink-0',
                getGradeBadgeClass(effectiveOverallGrade),
              )}
            >
              {effectiveOverallGrade}
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Overall Thesis Grade
              </div>
              <div className="text-sm font-bold text-white mt-0.5 tabular-nums">
                {storyScores.length === 0
                  ? 'Direct quarter grade'
                  : overallGradeManual
                    ? 'Manual override active'
                    : `Auto-averaged from ${storyScores.length.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ${storyScores.length === 1 ? 'story' : 'stories'}`}
              </div>
              <div className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                {formatQuarterLabel(selectedQuarter)} · {normalizedTicker}
              </div>
            </div>
          </div>

          {storyScores.length > 0 && (
            <button
              type="button"
              onClick={handleToggleManualOverride}
              aria-pressed={overallGradeManual}
              className={cn(
                'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors',
                overallGradeManual
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Manual override
              <span
                className={cn(
                  'w-7 h-4 rounded-full p-0.5 transition-colors flex items-center',
                  overallGradeManual ? 'bg-sky-400 justify-end' : 'bg-zinc-700 justify-start',
                )}
              >
                <span className="w-3 h-3 rounded-full bg-zinc-950 block" />
              </span>
            </button>
          )}
        </div>

        {(overallGradeManual || storyScores.length === 0) && (
          <div className="p-4 rounded-xl bg-zinc-950/70 border border-zinc-800/90">
            <GradeSlider
              value={manualOverallGrade}
              onChange={handleManualOverallGradeChange}
              label={storyScores.length === 0 ? 'Overall Thesis Grade' : 'Manual Overall Grade'}
            />
          </div>
        )}

        {/* Verdict selector */}
        <div className="flex flex-col gap-2">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
            Post-Earnings Verdict
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {EARNINGS_VERDICTS.map((v) => {
              const meta = getVerdictMeta(v);
              const isSelected = verdict === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => handleVerdictChange(v)}
                  aria-pressed={isSelected}
                  className={cn(
                    'py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-black tracking-tight transition-all',
                    isSelected
                      ? cn(meta.buttonActiveClass, 'shadow-sm')
                      : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
                  )}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Decision Summary */}
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5">
            Decision Summary / Post-Call Takeaway
          </label>
          <textarea
            value={summary}
            onChange={(e) => handleSummaryChange(e.target.value)}
            placeholder="Summarize the quarter in 2–4 lines: what changed in your conviction, and why this verdict?"
            rows={3}
            className="w-full px-3.5 py-2.5 bg-zinc-950 border border-zinc-800 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 transition-colors resize-y"
          />
        </div>

        {/* Footer Actions */}
        <div className="pt-3 border-t border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-zinc-500">
            {hasUnsavedChanges ? (
              <span className="text-amber-400 font-semibold">Unsaved changes</span>
            ) : savedScorecard ? (
              <span className="tabular-nums">
                Saved {formatSavedTimestamp(savedScorecard.updatedAt)}
              </span>
            ) : (
              <span>Not saved yet</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {savedScorecard && (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                disabled={isSaving || isDeleting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:border-rose-500/40 hover:text-rose-300 text-xs font-bold text-zinc-400 transition-colors disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Scorecard
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void handleSave();
              }}
              disabled={isSaving || isDeleting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs sm:text-sm font-black transition-colors disabled:opacity-40"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Save Scorecard
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {showDeleteConfirm && savedScorecard && (
        <ConfirmDialog
          message={`Delete the ${formatQuarterLabel(savedScorecard.quarter)} scorecard for ${normalizedTicker}? This cannot be undone.`}
          onConfirm={() => {
            void handleDelete();
          }}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}
    </div>
  );
}
