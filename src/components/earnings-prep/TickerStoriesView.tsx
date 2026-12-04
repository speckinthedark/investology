import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calculator,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  FileText,
  History,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toast } from 'sonner';
import type {
  EarningsCalendarEntry,
  EarningsScorecard,
  EarningsStory,
  EarningsThesis,
  QuarterlySurprise,
  SaveScorecardInput,
  SaveStoryInput,
} from '../../types';
import { compileTickerMarkdown } from '../../lib/earningsMarkdown';
import {
  compareQuarterKeys,
  formatCountdownLabel,
  formatQuarterLabel,
  getDaysUntilIsoDate,
  getDefaultQuarterKey,
  getGradeBadgeClass,
  getVerdictMeta,
  type CountdownTone,
} from '../../lib/earningsGrade';
import TickerLogo from '../shared/TickerLogo';
import StoryEditor from './StoryEditor';
import ScorecardPanel from './ScorecardPanel';
import ConfirmDialog from '../ConfirmDialog';
import { cn } from '../../lib/utils';

export interface TickerStoriesViewProps {
  ticker: string;
  stories: EarningsStory[];
  thesis?: EarningsThesis;
  scorecards: EarningsScorecard[];
  calendarEntry?: EarningsCalendarEntry;
  isLoadingCalendar?: boolean;
  onSaveStory: (story: SaveStoryInput) => Promise<void>;
  onDeleteStory: (id: string) => Promise<void>;
  onSaveThesis: (ticker: string, thesis: string) => Promise<void>;
  onSaveScorecard: (input: SaveScorecardInput) => Promise<void>;
  onDeleteScorecard: (id: string) => Promise<void>;
  onBack: () => void;
  onResearchTicker?: (ticker: string) => void;
  onDeepDiveTicker?: (ticker: string) => void;
}

type WorkspaceTab = 'prep' | 'scorecard' | 'history' | 'markdown';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const COUNTDOWN_TONE_CLASSES: Record<CountdownTone, string> = {
  urgent: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  soon: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  upcoming: 'bg-zinc-800/90 border-zinc-700 text-zinc-200',
  past: 'bg-zinc-900 border-zinc-800 text-zinc-500',
  tbd: 'bg-zinc-900 border-zinc-800 text-zinc-500',
};

function getLocalTodayIso(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatIsoDateSafe(isoDate?: string | null): string | null {
  if (!isoDate) return null;
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
}

function formatUpdatedDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getCurrencyPrefix(currency?: string): string {
  const code = (currency || 'USD').trim().toUpperCase();
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  if (code === 'JPY') return '¥';
  return `${code} `;
}

function formatEps(value: number | null | undefined, currency?: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${getCurrencyPrefix(currency)}${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactRevenue(value: number | null | undefined, currency?: string): string {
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

function formatSignedPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function formatSurpriseTooltip(surprise: QuarterlySurprise, currency?: string): string {
  const label = surprise.period?.trim() || formatIsoDateSafe(surprise.quarterDate) || 'Quarter';
  const hasActual = surprise.epsActual != null && Number.isFinite(surprise.epsActual);
  const hasEst = surprise.epsEstimate != null && Number.isFinite(surprise.epsEstimate);
  const hasPct = surprise.surprisePercent != null && Number.isFinite(surprise.surprisePercent);

  const parts: string[] = [];
  if (hasActual && hasEst) {
    parts.push(`${formatEps(surprise.epsActual, currency)} vs ${formatEps(surprise.epsEstimate, currency)}`);
  } else if (hasActual) {
    parts.push(`Actual ${formatEps(surprise.epsActual, currency)}`);
  } else if (hasEst) {
    parts.push(`Est. ${formatEps(surprise.epsEstimate, currency)}`);
  }
  if (hasPct) {
    parts.push(`(${formatSignedPct(surprise.surprisePercent)})`);
  }
  return parts.length > 0 ? `${label}: ${parts.join(' ')}` : `${label}: No surprise data`;
}

export default function TickerStoriesView({
  ticker,
  stories,
  thesis,
  scorecards,
  calendarEntry,
  isLoadingCalendar = false,
  onSaveStory,
  onDeleteStory,
  onSaveThesis,
  onSaveScorecard,
  onDeleteScorecard,
  onBack,
  onResearchTicker,
  onDeepDiveTicker,
}: TickerStoriesViewProps) {
  const normalizedTicker = ticker.trim().toUpperCase();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('prep');
  const [selectedQuarter, setSelectedQuarter] = useState<string>(() => getDefaultQuarterKey());

  // Stories UI state
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingStory, setEditingStory] = useState<EarningsStory | 'new' | null>(null);
  const [confirmDeleteStoryId, setConfirmDeleteStoryId] = useState<string | null>(null);

  // Living Thesis inline editor state (guarded so snapshots never clobber unsaved edits)
  const [isEditingThesis, setIsEditingThesis] = useState(false);
  const [thesisDraft, setThesisDraft] = useState(thesis?.thesis ?? '');
  const [isSavingThesis, setIsSavingThesis] = useState(false);
  const isEditingThesisRef = useRef(false);
  isEditingThesisRef.current = isEditingThesis;

  useEffect(() => {
    if (!isEditingThesisRef.current) {
      setThesisDraft(thesis?.thesis ?? '');
    }
  }, [thesis?.thesis]);

  // Copy Markdown state
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const sortedScorecards = useMemo(
    () =>
      scorecards
        .filter((s) => s.ticker.trim().toUpperCase() === normalizedTicker)
        .sort((a, b) => {
          const cmp = compareQuarterKeys(a.quarter, b.quarter);
          if (cmp !== 0) return cmp;
          return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
        }),
    [scorecards, normalizedTicker],
  );

  const latestScorecard = sortedScorecards[0] ?? null;

  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const formattedEarningsDate = formatIsoDateSafe(calendarEntry?.earningsDate);
  const formattedEarningsEndDate = formatIsoDateSafe(calendarEntry?.earningsDateEnd);
  const daysUntil = calendarEntry?.earningsDate
    ? getDaysUntilIsoDate(calendarEntry.earningsDate, todayIso)
    : null;
  const countdown = formatCountdownLabel(daysUntil);
  const recentSurprises = useMemo(
    () => (calendarEntry?.recentSurprises ?? []).slice(-4),
    [calendarEntry?.recentSurprises],
  );

  const compiledMarkdown = useMemo(
    () =>
      compileTickerMarkdown(normalizedTicker, stories, {
        thesis: thesis?.thesis,
        latestScorecard,
      }),
    [normalizedTicker, stories, thesis?.thesis, latestScorecard],
  );

  const handleStartEditThesis = () => {
    setThesisDraft(thesis?.thesis ?? '');
    setIsEditingThesis(true);
  };

  const handleCancelEditThesis = () => {
    setThesisDraft(thesis?.thesis ?? '');
    setIsEditingThesis(false);
  };

  const handleSaveThesis = async () => {
    if (isSavingThesis) return;
    setIsSavingThesis(true);
    try {
      await onSaveThesis(normalizedTicker, thesisDraft);
      setIsEditingThesis(false);
    } catch {
      // Error toast handled by useEarningsPrep; keep inline editor open with user's draft
    } finally {
      setIsSavingThesis(false);
    }
  };

  const handleOpenHistoryQuarter = (quarter: string) => {
    setSelectedQuarter(quarter);
    setActiveTab('scorecard');
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(compiledMarkdown);
      setCopiedMarkdown(true);
      toast.success('Copied Markdown to clipboard');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMarkdown(false);
      }, 2000);
    } catch {
      toast.error('Unable to copy to clipboard');
    }
  };

  const thesisText = thesis?.thesis?.trim() ?? '';
  const thesisUpdatedLabel = formatUpdatedDate(thesis?.updatedAt);

  return (
    <div className="flex flex-col gap-5 max-w-5xl mx-auto">
      {/* Top Action Bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Earnings Calendar
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          {onResearchTicker && (
            <button
              type="button"
              onClick={() => onResearchTicker(normalizedTicker)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-zinc-400" />
              Open in Research
            </button>
          )}
          {onDeepDiveTicker && (
            <button
              type="button"
              onClick={() => onDeepDiveTicker(normalizedTicker)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
            >
              <Calculator className="w-3.5 h-3.5 text-emerald-400" />
              Value in Deep Dive
            </button>
          )}
        </div>
      </div>

      {/* Company Header + Live Next Earnings & 4Q Surprise Strip */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <TickerLogo ticker={normalizedTicker} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-2xl font-black text-white tracking-tight">
                  {normalizedTicker}
                </h2>
                {latestScorecard && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-zinc-800 bg-zinc-950 text-xs">
                    <span className="text-zinc-400 font-medium tabular-nums">
                      {formatQuarterLabel(latestScorecard.quarter)}
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span
                      className={cn(
                        'px-1.5 py-0 rounded border font-black tabular-nums leading-4',
                        getGradeBadgeClass(latestScorecard.overallGrade),
                      )}
                    >
                      {latestScorecard.overallGrade}
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span
                      className={cn(
                        'px-1.5 py-0 rounded border font-semibold leading-4',
                        getVerdictMeta(latestScorecard.verdict).badgeClass,
                      )}
                    >
                      {getVerdictMeta(latestScorecard.verdict).label}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-sm text-zinc-400 truncate mt-0.5">
                {calendarEntry?.companyName || 'Earnings Prep Workspace'}
              </p>
            </div>
          </div>

          {/* Next Earnings Date + Countdown */}
          {isLoadingCalendar && !calendarEntry ? (
            <div
              className="flex items-center gap-2 animate-pulse"
              aria-label="Loading earnings schedule"
            >
              <div className="h-7 w-28 rounded-md bg-zinc-800" />
              <div className="h-7 w-20 rounded-full bg-zinc-800" />
            </div>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex flex-col sm:items-end">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="text-sm font-bold text-zinc-100 tabular-nums">
                    {formattedEarningsDate ?? 'Date TBD'}
                  </span>
                  {formattedEarningsDate && (
                    <span
                      className={cn(
                        'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border',
                        calendarEntry?.isEstimate
                          ? 'bg-zinc-800/80 border-zinc-700/80 text-zinc-400'
                          : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
                      )}
                    >
                      {calendarEntry?.isEstimate ? 'Est.' : 'Confirmed'}
                    </span>
                  )}
                </div>
                {formattedEarningsDate &&
                  formattedEarningsEndDate &&
                  formattedEarningsEndDate !== formattedEarningsDate && (
                    <span className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                      Window thru {formattedEarningsEndDate}
                    </span>
                  )}
              </div>

              <span
                className={cn(
                  'px-2.5 py-1 rounded-full border text-xs font-bold tabular-nums',
                  COUNTDOWN_TONE_CLASSES[countdown.tone],
                )}
              >
                {countdown.label}
              </span>
            </div>
          )}
        </div>

        {/* Live Consensus + 4Q Surprise Strip */}
        <div className="pt-4 border-t border-zinc-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {isLoadingCalendar && !calendarEntry ? (
            <div className="flex items-center gap-6 animate-pulse">
              <div className="h-8 w-24 rounded bg-zinc-800" />
              <div className="h-8 w-24 rounded bg-zinc-800" />
              <div className="h-8 w-44 rounded bg-zinc-800" />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-6 flex-wrap">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    Consensus Est. EPS
                  </div>
                  <div className="text-base font-black text-white tabular-nums mt-0.5">
                    {formatEps(calendarEntry?.epsEstimate, calendarEntry?.currency)}
                  </div>
                </div>
                <div className="h-7 w-px bg-zinc-800 hidden sm:block" />
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    Consensus Est. Rev
                  </div>
                  <div className="text-base font-black text-white tabular-nums mt-0.5">
                    {formatCompactRevenue(calendarEntry?.revenueEstimate, calendarEntry?.currency)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                  Recent EPS Surprises
                </div>
                {recentSurprises.length === 0 ? (
                  <div className="text-xs text-zinc-600">No recent surprise history</div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {recentSurprises.map((s, idx) => {
                      const pct = s.surprisePercent;
                      const hasPct = pct != null && Number.isFinite(pct);
                      const isBeat = hasPct && pct >= 0;
                      const label =
                        s.period?.trim() || formatIsoDateSafe(s.quarterDate) || `Q${idx + 1}`;
                      return (
                        <span
                          key={`${label}-${s.quarterDate ?? idx}`}
                          title={formatSurpriseTooltip(s, calendarEntry?.currency)}
                          className={cn(
                            'inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-bold tabular-nums cursor-help',
                            !hasPct
                              ? 'bg-zinc-950 border-zinc-800 text-zinc-400'
                              : isBeat
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : 'bg-rose-500/10 border-rose-500/30 text-rose-300',
                          )}
                        >
                          <span className="text-zinc-400 font-semibold">{label}</span>
                          <span>{hasPct ? formatSignedPct(pct) : '—'}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Pinned Living Thesis Card (always visible above sub-tabs) */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-emerald-400" />
            <span className="text-[11px] font-bold uppercase tracking-widest text-zinc-400">
              Living Thesis
            </span>
            {thesisUpdatedLabel && !isEditingThesis && (
              <span className="text-[11px] text-zinc-600 tabular-nums">
                · Updated {thesisUpdatedLabel}
              </span>
            )}
          </div>

          {!isEditingThesis && (
            <button
              type="button"
              onClick={handleStartEditThesis}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 hover:border-zinc-700 text-xs font-bold text-zinc-300 hover:text-white transition-colors"
            >
              {thesisText ? (
                <>
                  <Pencil className="w-3 h-3" />
                  Edit Thesis
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  Add Thesis
                </>
              )}
            </button>
          )}
        </div>

        {isEditingThesis ? (
          <div className="flex flex-col gap-3">
            <textarea
              value={thesisDraft}
              onChange={(e) => setThesisDraft(e.target.value)}
              placeholder={`In 2–3 lines, why do you own or watch ${normalizedTicker}? What durable edge are you underwriting?`}
              rows={3}
              autoFocus
              className="w-full px-3.5 py-2.5 bg-zinc-950 border border-zinc-700 rounded-lg text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60 transition-colors resize-y"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelEditThesis}
                disabled={isSavingThesis}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-zinc-300 transition-colors disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleSaveThesis();
                }}
                disabled={isSavingThesis}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-black transition-colors disabled:opacity-40"
              >
                {isSavingThesis ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    Save Thesis
                  </>
                )}
              </button>
            </div>
          </div>
        ) : thesisText ? (
          <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">{thesisText}</p>
        ) : (
          <button
            type="button"
            onClick={handleStartEditThesis}
            className="text-left text-sm text-zinc-500 hover:text-zinc-300 transition-colors italic"
          >
            Why do you own or watch {normalizedTicker}? Click to write your 2–3 line core
            investment thesis.
          </button>
        )}
      </div>

      {/* 4 Sub-Tabs */}
      <div
        className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-xl p-1 overflow-x-auto no-scrollbar"
        role="tablist"
        aria-label="Earnings prep workspace views"
      >
        {(
          [
            {
              id: 'prep',
              label: 'Prep (Stories & Metrics)',
              icon: ClipboardList,
              count: stories.length,
            },
            {
              id: 'scorecard',
              label: 'Post-Earnings Scorecard',
              icon: Sparkles,
              count: null,
            },
            {
              id: 'history',
              label: 'History',
              icon: History,
              count: sortedScorecards.length,
            },
            {
              id: 'markdown',
              label: 'Markdown',
              icon: FileText,
              count: null,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors shrink-0',
                isActive
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-300',
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.count !== null && tab.count > 0 && (
                <span
                  className={cn(
                    'px-1.5 py-0 rounded-full text-[10px] font-bold tabular-nums',
                    isActive ? 'bg-zinc-700 text-zinc-200' : 'bg-zinc-800/80 text-zinc-400',
                  )}
                >
                  {tab.count.toLocaleString(undefined, {
                    minimumFractionDigits: 0,
                    maximumFractionDigits: 0,
                  })}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Prep (Stories & Metrics) */}
      {activeTab === 'prep' && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setEditingStory('new')}
            className="flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-zinc-700 hover:border-zinc-500 bg-zinc-900/40 hover:bg-zinc-900 text-zinc-400 hover:text-white transition-colors text-sm font-bold"
          >
            <Plus className="w-4 h-4" />
            Add Story
          </button>

          {stories.length === 0 ? (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-8 text-center">
              <div className="text-sm font-bold text-zinc-300 mb-1">
                No stories yet for {normalizedTicker}
              </div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Break your thesis into 2–4 concrete stories and list the metrics that would confirm
                or break each one before the earnings call.
              </p>
            </div>
          ) : (
            stories.map((story) => {
              const isExpanded = expandedId === story.id;
              return (
                <div
                  key={story.id}
                  className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-5 transition-colors hover:border-zinc-700/80"
                >
                  <div
                    className="flex items-start justify-between gap-3 cursor-pointer"
                    onClick={() => setExpandedId(isExpanded ? null : story.id)}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="font-bold text-white text-sm sm:text-base">
                          {story.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[10px] font-bold text-zinc-400 tabular-nums">
                          {story.metrics.length.toLocaleString(undefined, {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 0,
                          })}{' '}
                          {story.metrics.length === 1 ? 'metric' : 'metrics'}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-400 leading-relaxed">{story.question}</div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingStory(story);
                        }}
                        className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                        title="Edit story"
                        aria-label={`Edit ${story.title}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteStoryId(story.id);
                        }}
                        className="p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 transition-colors"
                        title="Delete story"
                        aria-label={`Delete ${story.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <span className="p-1.5 text-zinc-500">
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 pt-4 border-t border-zinc-800 flex flex-col gap-3">
                      {story.metrics.length === 0 ? (
                        <div className="text-xs text-zinc-600">No metrics added yet.</div>
                      ) : (
                        story.metrics.map((m) => (
                          <div
                            key={m.id}
                            className="bg-zinc-950/70 border border-zinc-800/80 rounded-lg p-3.5 flex flex-col gap-2"
                          >
                            <div className="text-sm font-bold text-zinc-100">{m.metric}</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs leading-relaxed">
                              {m.baseline && (
                                <div className="bg-zinc-900/70 rounded-md p-2.5 border border-zinc-800/60">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-0.5">
                                    Baseline
                                  </div>
                                  <div className="text-zinc-300">{m.baseline}</div>
                                </div>
                              )}
                              {m.whatToWatch && (
                                <div className="bg-emerald-500/5 rounded-md p-2.5 border border-emerald-500/20">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 mb-0.5">
                                    What confirms
                                  </div>
                                  <div className="text-zinc-200">{m.whatToWatch}</div>
                                </div>
                              )}
                              {m.rejectSignal?.trim() && (
                                <div className="bg-rose-500/5 rounded-md p-2.5 border border-rose-500/20">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-rose-400 mb-0.5">
                                    What rejects
                                  </div>
                                  <div className="text-zinc-200">{m.rejectSignal.trim()}</div>
                                </div>
                              )}
                              {m.why && (
                                <div className="bg-zinc-900/70 rounded-md p-2.5 border border-zinc-800/60">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-0.5">
                                    Why it matters
                                  </div>
                                  <div className="text-zinc-300">{m.why}</div>
                                </div>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Sub-Tab 2: Post-Earnings Scorecard (kept mounted so unsaved edits survive sub-tab switches) */}
      <div className={activeTab === 'scorecard' ? undefined : 'hidden'}>
        <ScorecardPanel
          ticker={normalizedTicker}
          stories={stories}
          scorecards={sortedScorecards}
          selectedQuarter={selectedQuarter}
          onSelectQuarter={setSelectedQuarter}
          earningsDate={calendarEntry?.earningsDate ?? null}
          onSaveScorecard={onSaveScorecard}
          onDeleteScorecard={onDeleteScorecard}
          onSwitchToPrep={() => setActiveTab('prep')}
        />
      </div>

      {/* Sub-Tab 3: History */}
      {activeTab === 'history' && (
        <div className="flex flex-col gap-3">
          {sortedScorecards.length === 0 ? (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-8 text-center flex flex-col items-center gap-3">
              <History className="w-6 h-6 text-zinc-600" />
              <div className="text-sm font-bold text-zinc-300">
                No quarterly scorecards saved yet for {normalizedTicker}
              </div>
              <p className="text-xs text-zinc-500 max-w-md">
                Grade your first earnings call in the Post-Earnings Scorecard tab to start tracking
                whether your thesis is strengthening or eroding quarter over quarter.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('scorecard')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-black tabular-nums transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Grade {formatQuarterLabel(selectedQuarter)}
              </button>
            </div>
          ) : (
            sortedScorecards.map((sc) => {
              const verdictMeta = getVerdictMeta(sc.verdict);
              const reportDateLabel = formatIsoDateSafe(sc.earningsDate);
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleOpenHistoryQuarter(sc.quarter)}
                  className="w-full text-left bg-zinc-900 hover:bg-zinc-800/60 border border-zinc-800 hover:border-zinc-700 rounded-xl p-4 sm:p-5 transition-all group flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-base font-black text-white tabular-nums group-hover:text-emerald-300 transition-colors">
                        {formatQuarterLabel(sc.quarter)}
                      </span>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md border text-xs font-black tabular-nums',
                          getGradeBadgeClass(sc.overallGrade),
                        )}
                      >
                        {sc.overallGrade}
                      </span>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md border text-xs font-bold',
                          verdictMeta.badgeClass,
                        )}
                      >
                        {verdictMeta.label}
                      </span>
                      {reportDateLabel && (
                        <span className="text-xs text-zinc-500 tabular-nums">
                          · {reportDateLabel}
                        </span>
                      )}
                    </div>

                    <span className="inline-flex items-center gap-1 text-xs font-bold text-zinc-500 group-hover:text-zinc-200 transition-colors">
                      Open in Scorecard
                      <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>

                  {sc.storyScores.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {sc.storyScores.map((entry) => (
                        <span
                          key={entry.storyId}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-950 border border-zinc-800 text-[11px]"
                        >
                          <span className="text-zinc-300 font-medium truncate max-w-[180px]">
                            {entry.storyTitle}
                          </span>
                          <span
                            className={cn(
                              'px-1.5 py-0 rounded border font-black tabular-nums leading-4',
                              getGradeBadgeClass(entry.grade),
                            )}
                          >
                            {entry.grade}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {sc.summary.trim() && (
                    <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                      {sc.summary.trim()}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Sub-Tab 4: Markdown */}
      {activeTab === 'markdown' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800">
            <div>
              <div className="text-xs font-bold text-zinc-200">Compiled Earnings Brief</div>
              <div className="text-[11px] text-zinc-500">
                Includes Living Thesis, Stories &amp; Confirm/Reject Metrics, and Latest Scorecard
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                void handleCopyMarkdown();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-bold text-white transition-colors shrink-0"
            >
              {copiedMarkdown ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Markdown
                </>
              )}
            </button>
          </div>

          <div className="text-sm text-zinc-300 leading-relaxed">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                h1: ({ children }) => (
                  <h1 className="text-2xl font-black text-white mb-4">{children}</h1>
                ),
                h2: ({ children }) => (
                  <h2 className="text-lg font-bold text-white mt-6 mb-2">{children}</h2>
                ),
                h3: ({ children }) => (
                  <h3 className="text-xs font-bold uppercase tracking-widest text-zinc-500 mt-4 mb-2">
                    {children}
                  </h3>
                ),
                p: ({ children }) => <p className="mb-2 last:mb-0 text-zinc-300">{children}</p>,
                strong: ({ children }) => (
                  <strong className="text-white font-semibold">{children}</strong>
                ),
                em: ({ children }) => <em className="text-zinc-500">{children}</em>,
                ul: ({ children }) => (
                  <ul className="list-disc list-inside mb-2 space-y-0.5">{children}</ul>
                ),
                li: ({ children }) => <li className="text-zinc-300">{children}</li>,
                hr: () => <hr className="border-zinc-800 my-6" />,
              }}
            >
              {compiledMarkdown}
            </ReactMarkdown>
          </div>
        </div>
      )}

      {editingStory && (
        <StoryEditor
          ticker={normalizedTicker}
          editingStory={editingStory === 'new' ? undefined : editingStory}
          onSave={async (story) => {
            await onSaveStory(story);
            setEditingStory(null);
          }}
          onClose={() => setEditingStory(null)}
        />
      )}

      {confirmDeleteStoryId && (
        <ConfirmDialog
          message="Delete this story? Past quarterly scorecards that graded it will preserve its archived history."
          onConfirm={() => {
            void (async () => {
              try {
                await onDeleteStory(confirmDeleteStoryId);
                setConfirmDeleteStoryId(null);
              } catch {
                // Error toast handled by useEarningsStories; keep dialog open on error
              }
            })();
          }}
          onCancel={() => setConfirmDeleteStoryId(null)}
        />
      )}
    </div>
  );
}
