import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowRight,
  Bookmark,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  EarningsCalendarEntry,
  EarningsScorecard,
  EarningsStory,
  EarningsThesis,
  Holding,
  QuarterlySurprise,
} from '../../types';
import {
  buildMonthCalendarCells,
  compareQuarterKeys,
  formatCountdownLabel,
  formatQuarterLabel,
  getDaysUntilIsoDate,
  getGradeBadgeClass,
  getGradeTone,
  getVerdictMeta,
  normalizeValidTicker,
  type CountdownTone,
  type GradeTone,
} from '../../lib/earningsGrade';
import TickerLogo from '../shared/TickerLogo';
import { cn } from '../../lib/utils';

export interface EarningsCalendarViewProps {
  holdings: Holding[];
  stories: EarningsStory[];
  theses: Record<string, EarningsThesis>;
  scorecards: EarningsScorecard[];
  calendarEntries: Record<string, EarningsCalendarEntry>;
  isLoadingCalendar: boolean;
  onSelectTicker: (ticker: string) => void;
  onRefreshCalendar: () => void;
}

type ViewMode = 'timeline' | 'calendar' | 'holdings';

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

const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const COUNTDOWN_TONE_CLASSES: Record<CountdownTone, string> = {
  urgent: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  soon: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  upcoming: 'bg-zinc-800/90 border-zinc-700 text-zinc-200',
  past: 'bg-zinc-900 border-zinc-800 text-zinc-500',
  tbd: 'bg-zinc-900 border-zinc-800 text-zinc-500',
};

const GRADE_DOT_CLASSES: Record<GradeTone, string> = {
  emerald: 'bg-emerald-400',
  sky: 'bg-sky-400',
  amber: 'bg-amber-400',
  rose: 'bg-rose-400',
};

function normalizeTicker(raw: string): string {
  return raw.trim().toUpperCase();
}

function getLocalTodayIso(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoParts(isoDate?: string | null): { year: number; month: number; day: number } | null {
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
  return { year, month, day };
}

function formatIsoDateShort(isoDate?: string | null): string | null {
  const parts = parseIsoParts(isoDate);
  if (!parts) return null;
  return `${SHORT_MONTHS[parts.month - 1]} ${parts.day}, ${parts.year}`;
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
  const label = surprise.period?.trim() || formatIsoDateShort(surprise.quarterDate) || 'Quarter';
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

interface TickerPrepItem {
  ticker: string;
  isHeld: boolean;
  entry?: EarningsCalendarEntry;
  daysUntil: number | null;
  hasThesis: boolean;
  storyCount: number;
  latestScorecard?: EarningsScorecard;
}

function PrepReadinessPill({ hasThesis, storyCount }: { hasThesis: boolean; storyCount: number }) {
  if (!hasThesis && storyCount === 0) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-800 bg-zinc-950 text-[11px] font-medium text-zinc-500 whitespace-nowrap">
        Needs prep
      </span>
    );
  }

  const storyText = `${storyCount.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })} ${storyCount === 1 ? 'story' : 'stories'}`;

  const parts: string[] = [];
  if (hasThesis) parts.push('Thesis ✓');
  if (storyCount > 0) parts.push(storyText);

  const isComplete = hasThesis && storyCount > 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold tabular-nums whitespace-nowrap',
        isComplete
          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          : 'bg-sky-500/10 border-sky-500/30 text-sky-300',
      )}
    >
      {isComplete && <CheckCircle2 className="w-3 h-3 shrink-0" />}
      <span>{parts.join(' · ')}</span>
    </span>
  );
}

function LatestScorecardBadge({ scorecard }: { scorecard: EarningsScorecard }) {
  const verdictMeta = getVerdictMeta(scorecard.verdict);
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950/90 px-1.5 py-0.5 text-[11px] whitespace-nowrap">
      <span className="text-zinc-400 font-medium tabular-nums">
        {formatQuarterLabel(scorecard.quarter)}
      </span>
      <span className="text-zinc-600">·</span>
      <span
        className={cn(
          'px-1.5 py-0 rounded border font-black tabular-nums leading-4',
          getGradeBadgeClass(scorecard.overallGrade),
        )}
      >
        {scorecard.overallGrade}
      </span>
      <span className="text-zinc-600">·</span>
      <span
        className={cn(
          'px-1.5 py-0 rounded border font-semibold leading-4',
          verdictMeta.badgeClass,
        )}
      >
        {verdictMeta.label}
      </span>
    </span>
  );
}

function StreakDots({
  surprises,
  currency,
}: {
  surprises?: QuarterlySurprise[];
  currency?: string;
}) {
  const recent = (surprises ?? []).slice(-4);
  if (recent.length === 0) {
    return <span className="text-xs text-zinc-600 tabular-nums">—</span>;
  }

  return (
    <div className="flex items-center gap-1.5" aria-label="Last 4 quarters beat/miss streak">
      {recent.map((s, idx) => {
        const pct = s.surprisePercent;
        const dotClass =
          pct != null && Number.isFinite(pct)
            ? pct >= 0
              ? 'bg-emerald-400 ring-emerald-400/20'
              : 'bg-rose-400 ring-rose-400/20'
            : 'bg-zinc-600 ring-zinc-600/20';

        return (
          <span
            key={`${s.period}-${s.quarterDate ?? idx}`}
            title={formatSurpriseTooltip(s, currency)}
            className={cn('w-2.5 h-2.5 rounded-full ring-2 shrink-0 cursor-help', dotClass)}
          />
        );
      })}
    </div>
  );
}

function TimelineSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-label="Loading earnings calendar">
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 animate-pulse flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-zinc-800 shrink-0" />
            <div className="flex flex-col gap-2">
              <div className="h-4 w-20 bg-zinc-800 rounded" />
              <div className="h-3 w-36 bg-zinc-800/70 rounded" />
            </div>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="h-6 w-28 bg-zinc-800 rounded-md" />
            <div className="h-6 w-20 bg-zinc-800 rounded-full" />
            <div className="h-6 w-32 bg-zinc-800/80 rounded-md" />
            <div className="h-6 w-24 bg-zinc-800/80 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

function TimelineRow({
  item,
  onSelect,
}: {
  item: TickerPrepItem;
  onSelect: (ticker: string) => void;
}) {
  const { ticker, entry, daysUntil, hasThesis, storyCount, latestScorecard } = item;
  const formattedDate = formatIsoDateShort(entry?.earningsDate);
  const formattedEndDate = formatIsoDateShort(entry?.earningsDateEnd);
  const countdown = formatCountdownLabel(daysUntil);
  const dateTitle =
    formattedDate && formattedEndDate && formattedEndDate !== formattedDate
      ? `Estimated window: ${formattedDate} – ${formattedEndDate}`
      : undefined;

  return (
    <button
      type="button"
      onClick={() => onSelect(ticker)}
      className="w-full text-left bg-zinc-900 hover:bg-zinc-800/60 border border-zinc-800 hover:border-zinc-700 rounded-xl p-4 transition-all group flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
    >
      {/* Identity */}
      <div className="flex items-center gap-3 min-w-0 lg:w-56 shrink-0">
        <TickerLogo ticker={ticker} size="md" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-black tracking-tight text-white group-hover:text-emerald-300 transition-colors">
              {ticker}
            </span>
          </div>
          <div className="text-xs text-zinc-400 truncate">
            {entry?.companyName || 'Company earnings workspace'}
          </div>
        </div>
      </div>

      {/* Date & Countdown */}
      <div className="flex items-center gap-2.5 flex-wrap lg:w-56 shrink-0" title={dateTitle}>
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-zinc-200 tabular-nums">
              {formattedDate ?? 'Date TBD'}
            </span>
            {formattedDate && (
              <span
                className={cn(
                  'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border',
                  entry?.isEstimate
                    ? 'bg-zinc-800/80 border-zinc-700/80 text-zinc-400'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
                )}
              >
                {entry?.isEstimate ? 'Est.' : 'Confirmed'}
              </span>
            )}
          </div>
          {formattedEndDate && formattedDate && formattedEndDate !== formattedDate && (
            <span className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
              Window thru {formattedEndDate}
            </span>
          )}
        </div>

        <span
          className={cn(
            'px-2 py-0.5 rounded-full border text-[11px] font-bold tabular-nums shrink-0',
            COUNTDOWN_TONE_CLASSES[countdown.tone],
          )}
        >
          {countdown.label}
        </span>
      </div>

      {/* Consensus & 4Q Streak */}
      <div className="flex items-center gap-5 flex-wrap lg:flex-1">
        <div className="flex items-center gap-4">
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
              Est. EPS
            </div>
            <div className="text-xs font-bold text-zinc-200 tabular-nums mt-0.5">
              {formatEps(entry?.epsEstimate, entry?.currency)}
            </div>
          </div>
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
              Est. Rev
            </div>
            <div className="text-xs font-bold text-zinc-200 tabular-nums mt-0.5">
              {formatCompactRevenue(entry?.revenueEstimate, entry?.currency)}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-500">
            4Q Streak
          </div>
          <StreakDots surprises={entry?.recentSurprises} currency={entry?.currency} />
        </div>
      </div>

      {/* Readiness, Scorecard & Arrow */}
      <div className="flex items-center justify-between lg:justify-end gap-2 flex-wrap shrink-0 pt-2 border-t border-zinc-800/70 lg:pt-0 lg:border-t-0">
        <div className="flex items-center gap-2 flex-wrap">
          <PrepReadinessPill hasThesis={hasThesis} storyCount={storyCount} />
          {latestScorecard && <LatestScorecardBadge scorecard={latestScorecard} />}
        </div>
        <ChevronRight className="w-4 h-4 text-zinc-600 group-hover:text-zinc-300 group-hover:translate-x-0.5 transition-all shrink-0" />
      </div>
    </button>
  );
}

function HoldingGridCard({
  item,
  dimmed = false,
  onSelect,
}: {
  item: TickerPrepItem;
  dimmed?: boolean;
  onSelect: (ticker: string) => void;
}) {
  const { ticker, entry, daysUntil, hasThesis, storyCount, latestScorecard } = item;
  const formattedDate = formatIsoDateShort(entry?.earningsDate);
  const countdown = formatCountdownLabel(daysUntil);

  return (
    <button
      type="button"
      onClick={() => onSelect(ticker)}
      className={cn(
        'text-left bg-zinc-900 hover:bg-zinc-800/60 border border-zinc-800 hover:border-zinc-700 rounded-xl p-4 transition-all flex flex-col justify-between gap-3 group',
        dimmed && 'opacity-75 hover:opacity-100',
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <TickerLogo ticker={ticker} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-black tracking-tight text-white group-hover:text-emerald-300 transition-colors">
                  {ticker}
                </span>
                {!item.isHeld && (
                  <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[9px] font-bold uppercase tracking-widest text-zinc-400">
                    Watchlist
                  </span>
                )}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {entry?.companyName || 'Earnings workspace'}
              </div>
            </div>
          </div>

          <span
            className={cn(
              'px-2 py-0.5 rounded-full border text-[10px] font-bold tabular-nums shrink-0',
              COUNTDOWN_TONE_CLASSES[countdown.tone],
            )}
          >
            {countdown.label}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold text-zinc-300 tabular-nums truncate">
              {formattedDate ?? 'Date TBD'}
            </span>
            {formattedDate && (
              <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                {entry?.isEstimate ? 'Est.' : 'Conf.'}
              </span>
            )}
          </div>
          {entry &&
            ((entry.epsEstimate != null && Number.isFinite(entry.epsEstimate)) ||
              (entry.revenueEstimate != null && Number.isFinite(entry.revenueEstimate))) && (
              <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                {[
                  entry.epsEstimate != null && Number.isFinite(entry.epsEstimate)
                    ? `EPS ${formatEps(entry.epsEstimate, entry.currency)}`
                    : null,
                  entry.revenueEstimate != null && Number.isFinite(entry.revenueEstimate)
                    ? formatCompactRevenue(entry.revenueEstimate, entry.currency)
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap pt-1">
        <PrepReadinessPill hasThesis={hasThesis} storyCount={storyCount} />
        {latestScorecard && <LatestScorecardBadge scorecard={latestScorecard} />}
      </div>
    </button>
  );
}

export default function EarningsCalendarView({
  holdings,
  stories,
  theses,
  scorecards,
  calendarEntries,
  isLoadingCalendar,
  onSelectTicker,
  onRefreshCalendar,
}: EarningsCalendarViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('timeline');
  const [searchInput, setSearchInput] = useState('');

  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const todayParts = useMemo(() => {
    const parts = parseIsoParts(todayIso);
    if (parts) return parts;
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  }, [todayIso]);

  const calendarByTicker = useMemo(() => {
    const map: Record<string, EarningsCalendarEntry> = {};
    for (const [key, entry] of Object.entries(calendarEntries)) {
      if (!entry) continue;
      const norm = normalizeTicker(entry.ticker || key);
      if (norm) map[norm] = entry;
    }
    return map;
  }, [calendarEntries]);

  const holdingTickers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const h of holdings) {
      const norm = normalizeTicker(h.ticker);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        list.push(norm);
      }
    }
    return list;
  }, [holdings]);

  const holdingTickerSet = useMemo(() => new Set(holdingTickers), [holdingTickers]);

  const storiesByTicker = useMemo(() => {
    const map: Record<string, EarningsStory[]> = {};
    for (const story of stories) {
      const norm = normalizeTicker(story.ticker);
      if (!norm) continue;
      if (!map[norm]) map[norm] = [];
      map[norm].push(story);
    }
    return map;
  }, [stories]);

  const thesesByTicker = useMemo(() => {
    const map: Record<string, EarningsThesis> = {};
    for (const [key, thesis] of Object.entries(theses)) {
      if (!thesis) continue;
      const norm = normalizeTicker(thesis.ticker || key);
      if (norm) map[norm] = thesis;
    }
    return map;
  }, [theses]);

  const latestScorecardByTicker = useMemo(() => {
    const map: Record<string, EarningsScorecard> = {};
    for (const sc of scorecards) {
      const norm = normalizeTicker(sc.ticker);
      if (!norm) continue;
      const existing = map[norm];
      if (!existing) {
        map[norm] = sc;
        continue;
      }
      const cmp = compareQuarterKeys(sc.quarter, existing.quarter);
      if (cmp < 0 || (cmp === 0 && sc.updatedAt.localeCompare(existing.updatedAt) > 0)) {
        map[norm] = sc;
      }
    }
    return map;
  }, [scorecards]);

  const archivedTickers = useMemo(() => {
    const set = new Set<string>();
    for (const ticker of Object.keys(storiesByTicker)) {
      if (!holdingTickerSet.has(ticker)) set.add(ticker);
    }
    for (const [ticker, thesis] of Object.entries(thesesByTicker)) {
      if (!holdingTickerSet.has(ticker) && thesis.thesis.trim().length > 0) {
        set.add(ticker);
      }
    }
    for (const ticker of Object.keys(latestScorecardByTicker)) {
      if (!holdingTickerSet.has(ticker)) set.add(ticker);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [storiesByTicker, thesesByTicker, latestScorecardByTicker, holdingTickerSet]);

  const buildItem = useMemo(() => {
    return (ticker: string, isHeld: boolean): TickerPrepItem => {
      const entry = calendarByTicker[ticker];
      const daysUntil = entry?.earningsDate ? getDaysUntilIsoDate(entry.earningsDate, todayIso) : null;
      return {
        ticker,
        isHeld,
        entry,
        daysUntil,
        hasThesis: Boolean(thesesByTicker[ticker]?.thesis?.trim()),
        storyCount: storiesByTicker[ticker]?.length ?? 0,
        latestScorecard: latestScorecardByTicker[ticker],
      };
    };
  }, [calendarByTicker, todayIso, thesesByTicker, storiesByTicker, latestScorecardByTicker]);

  const holdingItems = useMemo(
    () => holdingTickers.map((t) => buildItem(t, true)),
    [holdingTickers, buildItem],
  );

  const archivedItems = useMemo(
    () => archivedTickers.map((t) => buildItem(t, false)),
    [archivedTickers, buildItem],
  );

  const { upcomingHoldings, pastOrTbdHoldings } = useMemo(() => {
    const upcoming: TickerPrepItem[] = [];
    const rest: TickerPrepItem[] = [];

    for (const item of holdingItems) {
      if (item.daysUntil !== null && item.daysUntil >= 0) {
        upcoming.push(item);
      } else {
        rest.push(item);
      }
    }

    upcoming.sort((a, b) => {
      const diff = (a.daysUntil ?? Infinity) - (b.daysUntil ?? Infinity);
      return diff !== 0 ? diff : a.ticker.localeCompare(b.ticker);
    });

    rest.sort((a, b) => {
      const aHasDate = a.daysUntil !== null;
      const bHasDate = b.daysUntil !== null;
      if (aHasDate && !bHasDate) return -1;
      if (!aHasDate && bHasDate) return 1;
      if (aHasDate && bHasDate) {
        // Most recently reported first (e.g. -2 before -15)
        const diff = (b.daysUntil ?? -Infinity) - (a.daysUntil ?? -Infinity);
        if (diff !== 0) return diff;
      }
      return a.ticker.localeCompare(b.ticker);
    });

    return { upcomingHoldings: upcoming, pastOrTbdHoldings: rest };
  }, [holdingItems]);

  // Soonest upcoming holding earnings date (for default calendar month)
  const soonestUpcomingParts = useMemo(() => {
    const first = upcomingHoldings[0];
    return first?.entry?.earningsDate ? parseIsoParts(first.entry.earningsDate) : null;
  }, [upcomingHoldings]);
  const soonestUpcomingYear = soonestUpcomingParts?.year ?? null;
  const soonestUpcomingMonthIndex = soonestUpcomingParts ? soonestUpcomingParts.month - 1 : null;

  const hasUserNavigatedMonthRef = useRef(false);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; monthIndex: number }>(() => {
    if (soonestUpcomingYear !== null && soonestUpcomingMonthIndex !== null) {
      return { year: soonestUpcomingYear, monthIndex: soonestUpcomingMonthIndex };
    }
    return { year: todayParts.year, monthIndex: todayParts.month - 1 };
  });

  // When calendar data finishes loading initially, snap calendar view to soonest upcoming month
  // unless the user already navigated manually.
  useEffect(() => {
    if (
      hasUserNavigatedMonthRef.current ||
      soonestUpcomingYear === null ||
      soonestUpcomingMonthIndex === null
    ) {
      return;
    }
    setCalendarMonth((prev) =>
      prev.year === soonestUpcomingYear && prev.monthIndex === soonestUpcomingMonthIndex
        ? prev
        : { year: soonestUpcomingYear, monthIndex: soonestUpcomingMonthIndex },
    );
  }, [soonestUpcomingYear, soonestUpcomingMonthIndex]);

  const calendarCells = useMemo(
    () => buildMonthCalendarCells(calendarMonth.year, calendarMonth.monthIndex),
    [calendarMonth.year, calendarMonth.monthIndex],
  );

  // Map all known tickers (holdings + archived + any extra calendar entries) onto YYYY-MM-DD cells
  const calendarItemsByDate = useMemo(() => {
    const map: Record<string, TickerPrepItem[]> = {};
    const seen = new Set<string>();
    const allItems: TickerPrepItem[] = [...holdingItems, ...archivedItems];

    for (const item of allItems) {
      seen.add(item.ticker);
    }
    for (const ticker of Object.keys(calendarByTicker)) {
      if (!seen.has(ticker)) {
        seen.add(ticker);
        allItems.push(buildItem(ticker, holdingTickerSet.has(ticker)));
      }
    }

    for (const item of allItems) {
      const iso = item.entry?.earningsDate?.trim();
      if (!iso || !parseIsoParts(iso)) continue;
      if (!map[iso]) map[iso] = [];
      map[iso].push(item);
    }

    for (const iso of Object.keys(map)) {
      map[iso].sort((a, b) => {
        if (a.isHeld !== b.isHeld) return a.isHeld ? -1 : 1;
        return a.ticker.localeCompare(b.ticker);
      });
    }

    return map;
  }, [holdingItems, archivedItems, calendarByTicker, buildItem, holdingTickerSet]);

  const scheduledInMonthCount = useMemo(() => {
    let count = 0;
    for (const cell of calendarCells) {
      if (!cell.inMonth) continue;
      count += calendarItemsByDate[cell.isoDate]?.length ?? 0;
    }
    return count;
  }, [calendarCells, calendarItemsByDate]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchInput.trim()) return;
    const validTicker = normalizeValidTicker(searchInput);
    if (!validTicker) {
      toast.error('Enter a valid ticker symbol (e.g., META, NVDA, BRK.B)');
      return;
    }
    setSearchInput('');
    onSelectTicker(validTicker);
  };

  const handlePrevMonth = () => {
    hasUserNavigatedMonthRef.current = true;
    setCalendarMonth((prev) =>
      prev.monthIndex === 0
        ? { year: prev.year - 1, monthIndex: 11 }
        : { year: prev.year, monthIndex: prev.monthIndex - 1 },
    );
  };

  const handleNextMonth = () => {
    hasUserNavigatedMonthRef.current = true;
    setCalendarMonth((prev) =>
      prev.monthIndex === 11
        ? { year: prev.year + 1, monthIndex: 0 }
        : { year: prev.year, monthIndex: prev.monthIndex + 1 },
    );
  };

  const handleJumpToday = () => {
    hasUserNavigatedMonthRef.current = true;
    setCalendarMonth({ year: todayParts.year, monthIndex: todayParts.month - 1 });
  };

  const showInitialSkeleton =
    isLoadingCalendar && Object.keys(calendarByTicker).length === 0 && holdingTickers.length > 0;

  return (
    <div className="flex flex-col gap-5 max-w-[1400px] mx-auto">
      {/* Top Bar: Ticker Search + Refresh + Segmented Switcher */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <form onSubmit={handleSubmitSearch} className="flex items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value.toUpperCase())}
              placeholder="Search or prep any ticker (e.g., META, NVDA, MSFT)..."
              aria-label="Search or prep any ticker"
              className="w-full bg-zinc-950 border border-zinc-800 focus:border-emerald-500/70 rounded-lg pl-10 pr-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={!searchInput.trim()}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:pointer-events-none text-xs font-bold uppercase tracking-widest text-white transition-colors shrink-0 flex items-center gap-1.5"
          >
            <span>Prep</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={onRefreshCalendar}
            disabled={isLoadingCalendar}
            aria-label="Refresh earnings calendar"
            title="Refresh upcoming earnings dates and consensus estimates"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white transition-colors disabled:opacity-60"
          >
            <RefreshCw
              className={cn('w-3.5 h-3.5', isLoadingCalendar && 'animate-spin text-emerald-400')}
            />
            <span className="hidden sm:inline">
              {isLoadingCalendar ? 'Syncing...' : 'Refresh'}
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Earnings view mode"
            className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-lg p-1"
          >
            {(
              [
                { id: 'timeline', label: 'Timeline', icon: List },
                { id: 'calendar', label: 'Calendar', icon: CalendarIcon },
                { id: 'holdings', label: 'All Holdings', icon: LayoutGrid },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setViewMode(tab.id)}
                  className={cn(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap',
                    isActive
                      ? 'bg-zinc-800 text-white shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-300',
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* TIMELINE VIEW */}
      {viewMode === 'timeline' && (
        <div className="flex flex-col gap-6">
          {showInitialSkeleton ? (
            <TimelineSkeleton />
          ) : holdingItems.length === 0 && archivedItems.length === 0 ? (
            <div className="bg-zinc-900 border border-dashed border-zinc-800 rounded-xl py-14 px-6 text-center flex flex-col items-center gap-2.5">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                <CalendarIcon className="w-5 h-5 text-emerald-400" />
              </div>
              <div className="text-sm font-bold text-zinc-200">No earnings tracked yet</div>
              <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
                Add holdings to your portfolio or search any ticker above to track upcoming
                earnings dates, write your living thesis, and grade post-earnings results.
              </p>
            </div>
          ) : (
            <>
              {/* Upcoming Earnings Section */}
              {upcomingHoldings.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                        Upcoming Earnings
                      </h2>
                      <span className="text-[11px] font-semibold text-zinc-500 tabular-nums">
                        (
                        {upcomingHoldings.length.toLocaleString(undefined, {
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 0,
                        })}
                        )
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500 hidden sm:inline">
                      Sorted soonest first · Consensus in quote currency
                    </span>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {upcomingHoldings.map((item) => (
                      <TimelineRow key={item.ticker} item={item} onSelect={onSelectTicker} />
                    ))}
                  </div>
                </section>
              )}

              {/* Recently Reported / Date TBD Section */}
              {pastOrTbdHoldings.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarIcon className="w-4 h-4 text-zinc-500" />
                      <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-400">
                        Recently Reported & Date TBD
                      </h2>
                      <span className="text-[11px] font-semibold text-zinc-500 tabular-nums">
                        (
                        {pastOrTbdHoldings.length.toLocaleString(undefined, {
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 0,
                        })}
                        )
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {pastOrTbdHoldings.map((item) => (
                      <TimelineRow key={item.ticker} item={item} onSelect={onSelectTicker} />
                    ))}
                  </div>
                </section>
              )}

              {/* Watchlist / Archived Strip */}
              {archivedItems.length > 0 && (
                <section className="flex flex-col gap-3 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <Bookmark className="w-3.5 h-3.5 text-zinc-500" />
                    <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-400">
                      Watchlist / Archived
                    </h2>
                    <span className="text-[11px] font-semibold text-zinc-500 tabular-nums">
                      (
                      {archivedItems.length.toLocaleString(undefined, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 0,
                      })}
                      )
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {archivedItems.map((item) => {
                      const countdown = formatCountdownLabel(item.daysUntil);
                      const formattedDate = formatIsoDateShort(item.entry?.earningsDate);
                      return (
                        <button
                          key={item.ticker}
                          type="button"
                          onClick={() => onSelectTicker(item.ticker)}
                          className="text-left bg-zinc-900/70 hover:bg-zinc-800/60 border border-zinc-800 hover:border-zinc-700 rounded-xl p-3 transition-all flex items-center justify-between gap-3 group"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <TickerLogo ticker={item.ticker} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-black text-zinc-200 group-hover:text-white transition-colors">
                                  {item.ticker}
                                </span>
                                {formattedDate && (
                                  <span
                                    className={cn(
                                      'px-1.5 py-0 rounded-full border text-[10px] font-bold tabular-nums',
                                      COUNTDOWN_TONE_CLASSES[countdown.tone],
                                    )}
                                  >
                                    {countdown.label}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                <PrepReadinessPill
                                  hasThesis={item.hasThesis}
                                  storyCount={item.storyCount}
                                />
                                {item.latestScorecard && (
                                  <LatestScorecardBadge scorecard={item.latestScorecard} />
                                )}
                              </div>
                            </div>
                          </div>
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* CALENDAR VIEW */}
      {viewMode === 'calendar' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden flex flex-col">
          {/* Month Navigator */}
          <div className="px-4 py-3.5 border-b border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Previous month"
                className="p-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <h2 className="text-sm font-black tracking-tight text-white min-w-[148px] text-center tabular-nums">
                {LONG_MONTHS[calendarMonth.monthIndex]} {calendarMonth.year}
              </h2>

              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="p-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleJumpToday}
                className="ml-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-bold text-zinc-300 hover:text-white transition-colors"
              >
                Today
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs text-zinc-400">
              {isLoadingCalendar && (
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Updating dates...
                </span>
              )}
              <span className="tabular-nums">
                {scheduledInMonthCount.toLocaleString(undefined, {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 0,
                })}{' '}
                scheduled in {SHORT_MONTHS[calendarMonth.monthIndex]}
              </span>
            </div>
          </div>

          {/* 7-Column Grid (horizontal scroll on narrow screens so cells never squish) */}
          <div className="overflow-x-auto">
            <div className="min-w-[600px]">
              {/* Weekday Headers */}
              <div className="grid grid-cols-7 border-b border-zinc-800 bg-zinc-950/60">
                {WEEKDAYS.map((day) => (
                  <div
                    key={day}
                    className="px-2.5 py-2 text-[10px] font-bold uppercase tracking-widest text-zinc-500 text-left"
                  >
                    {day}
                  </div>
                ))}
              </div>

              {/* 42 Day Cells */}
              <div className="grid grid-cols-7">
                {calendarCells.map((cell, idx) => {
                  const isToday = cell.isoDate === todayIso;
                  const dayItems = calendarItemsByDate[cell.isoDate] ?? [];
                  const isLastCol = (idx + 1) % 7 === 0;
                  const isLastRow = idx >= 35;

                  return (
                    <div
                      key={cell.isoDate}
                      className={cn(
                        'min-h-[96px] p-2 flex flex-col gap-1.5 transition-colors',
                        !isLastRow && 'border-b border-zinc-800/80',
                        !isLastCol && 'border-r border-zinc-800/80',
                        !cell.inMonth && 'bg-zinc-950/55',
                        cell.inMonth && 'bg-zinc-900',
                        isToday && 'bg-emerald-500/[0.06] ring-1 ring-inset ring-emerald-500/40',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'text-[11px] font-bold tabular-nums leading-none',
                            isToday
                              ? 'px-1.5 py-0.5 rounded-md bg-emerald-500 text-zinc-950'
                              : cell.inMonth
                                ? 'text-zinc-300'
                                : 'text-zinc-600',
                          )}
                        >
                          {cell.day}
                        </span>
                        {dayItems.length > 0 && (
                          <span className="text-[9px] font-bold text-zinc-500 tabular-nums">
                            {dayItems.length.toLocaleString(undefined, {
                              minimumFractionDigits: 0,
                              maximumFractionDigits: 0,
                            })}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col gap-1">
                        {dayItems.map((item) => {
                          const entry = item.entry;
                          const dotClass = item.latestScorecard
                            ? GRADE_DOT_CLASSES[getGradeTone(item.latestScorecard.overallGrade)]
                            : item.hasThesis && item.storyCount > 0
                              ? 'bg-emerald-400'
                              : item.hasThesis || item.storyCount > 0
                                ? 'bg-sky-400'
                                : 'bg-zinc-600';

                          const tooltipParts: string[] = [
                            entry?.companyName ? `${item.ticker} (${entry.companyName})` : item.ticker,
                          ];
                          if (entry?.epsEstimate != null && Number.isFinite(entry.epsEstimate)) {
                            tooltipParts.push(
                              `Est. EPS ${formatEps(entry.epsEstimate, entry.currency)}`,
                            );
                          }
                          if (
                            entry?.revenueEstimate != null &&
                            Number.isFinite(entry.revenueEstimate)
                          ) {
                            tooltipParts.push(
                              `Est. Rev ${formatCompactRevenue(entry.revenueEstimate, entry.currency)}`,
                            );
                          }
                          if (entry) {
                            tooltipParts.push(entry.isEstimate ? 'Estimated date' : 'Confirmed date');
                          }
                          if (item.latestScorecard) {
                            tooltipParts.push(
                              `Last: ${formatQuarterLabel(item.latestScorecard.quarter)} ${item.latestScorecard.overallGrade}`,
                            );
                          }

                          return (
                            <button
                              key={item.ticker}
                              type="button"
                              onClick={() => onSelectTicker(item.ticker)}
                              title={tooltipParts.join(' · ')}
                              className={cn(
                                'w-full flex items-center justify-between gap-1 px-1.5 py-1 rounded-md border text-left transition-colors',
                                cell.inMonth
                                  ? 'bg-zinc-950/90 hover:bg-zinc-800 border-zinc-800 hover:border-zinc-600 text-zinc-100'
                                  : 'bg-zinc-950/40 hover:bg-zinc-900 border-zinc-800/60 text-zinc-400',
                              )}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', dotClass)} />
                                <span className="text-[11px] font-bold tracking-tight truncate">
                                  {item.ticker}
                                </span>
                              </span>
                              {item.latestScorecard && (
                                <span className="text-[9px] font-black text-zinc-400 tabular-nums shrink-0">
                                  {item.latestScorecard.overallGrade}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Legend */}
          <div className="px-4 py-2.5 bg-zinc-950/50 border-t border-zinc-800 flex items-center gap-4 flex-wrap text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Prepped / A-tier grade
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-400" />
              Partial prep / B-tier grade
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              C-tier grade
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-400" />
              D/F-tier grade
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-zinc-600" />
              Needs prep
            </span>
          </div>
        </div>
      )}

      {/* ALL HOLDINGS VIEW */}
      {viewMode === 'holdings' && (
        <div className="flex flex-col gap-6">
          {holdingItems.length === 0 && archivedItems.length === 0 ? (
            <div className="bg-zinc-900 border border-dashed border-zinc-800 rounded-xl py-14 px-6 text-center flex flex-col items-center gap-2.5">
              <div className="text-sm font-bold text-zinc-200">No holdings yet</div>
              <p className="text-xs text-zinc-500 max-w-sm leading-relaxed">
                Add holdings via Connections or a manual import, or search any ticker above to
                start prepping earnings stories.
              </p>
            </div>
          ) : (
            <>
              {holdingItems.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <LayoutGrid className="w-4 h-4 text-zinc-400" />
                    <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                      Portfolio Holdings
                    </h2>
                    <span className="text-[11px] font-semibold text-zinc-500 tabular-nums">
                      (
                      {holdingItems.length.toLocaleString(undefined, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 0,
                      })}
                      )
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                    {holdingItems.map((item) => (
                      <HoldingGridCard
                        key={item.ticker}
                        item={item}
                        onSelect={onSelectTicker}
                      />
                    ))}
                  </div>
                </section>
              )}

              {archivedItems.length > 0 && (
                <section className="flex flex-col gap-3 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <Bookmark className="w-3.5 h-3.5 text-zinc-500" />
                    <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-400">
                      Watchlist / Archived
                    </h2>
                    <span className="text-[11px] font-semibold text-zinc-500 tabular-nums">
                      (
                      {archivedItems.length.toLocaleString(undefined, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 0,
                      })}
                      )
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                    {archivedItems.map((item) => (
                      <HoldingGridCard
                        key={item.ticker}
                        item={item}
                        dimmed
                        onSelect={onSelectTicker}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
