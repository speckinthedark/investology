import type { EarningsVerdict, LetterGrade } from '../types';

export const LETTER_GRADES = [
  'F',
  'D-',
  'D',
  'D+',
  'C-',
  'C',
  'C+',
  'B-',
  'B',
  'B+',
  'A-',
  'A',
  'A+',
] as const satisfies readonly LetterGrade[];

export const EARNINGS_VERDICTS: readonly EarningsVerdict[] = [
  'buy-more',
  'hold',
  'trim',
  'sell',
] as const;

export type GradeTone = 'emerald' | 'sky' | 'amber' | 'rose';
export type CountdownTone = 'urgent' | 'soon' | 'upcoming' | 'past' | 'tbd';

export interface VerdictMeta {
  verdict: EarningsVerdict;
  label: string;
  tone: GradeTone;
  badgeClass: string;
  buttonActiveClass: string;
}

export interface CalendarCell {
  isoDate: string;
  day: number;
  inMonth: boolean;
}

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const QUARTER_KEY_RE = /^(\d{4})-Q([1-4])$/;

const GRADE_TONE_BADGE_CLASSES: Record<GradeTone, string> = {
  emerald: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  sky: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  amber: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  rose: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
};

const VERDICT_META_MAP: Record<EarningsVerdict, VerdictMeta> = {
  'buy-more': {
    verdict: 'buy-more',
    label: 'Buy More',
    tone: 'emerald',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    buttonActiveClass: 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200',
  },
  hold: {
    verdict: 'hold',
    label: 'Hold',
    tone: 'sky',
    badgeClass: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
    buttonActiveClass: 'bg-sky-500/20 border-sky-500/60 text-sky-200',
  },
  trim: {
    verdict: 'trim',
    label: 'Trim',
    tone: 'amber',
    badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
    buttonActiveClass: 'bg-amber-500/20 border-amber-500/60 text-amber-200',
  },
  sell: {
    verdict: 'sell',
    label: 'Sell',
    tone: 'rose',
    badgeClass: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
    buttonActiveClass: 'bg-rose-500/20 border-rose-500/60 text-rose-200',
  },
};

/** Maps a LetterGrade to its 0..12 integer slider position. */
export function gradeToIndex(grade: LetterGrade): number {
  const idx = LETTER_GRADES.indexOf(grade);
  return idx === -1 ? 0 : idx;
}

/** Maps a numeric slider index to a clamped LetterGrade ('F' .. 'A+'). */
export function indexToGrade(index: number): LetterGrade {
  if (!Number.isFinite(index)) {
    return LETTER_GRADES[0];
  }
  const clamped = Math.max(0, Math.min(LETTER_GRADES.length - 1, Math.round(index)));
  return LETTER_GRADES[clamped];
}

/** Computes the rounded average LetterGrade across a list of grades, or null when empty. */
export function computeAverageGrade(grades: LetterGrade[]): LetterGrade | null {
  if (grades.length === 0) {
    return null;
  }
  const sum = grades.reduce((acc, g) => acc + gradeToIndex(g), 0);
  return indexToGrade(Math.round(sum / grades.length));
}

/** Returns the semantic color tone for a LetterGrade. */
export function getGradeTone(grade: LetterGrade): GradeTone {
  if (grade.startsWith('A')) return 'emerald';
  if (grade.startsWith('B')) return 'sky';
  if (grade.startsWith('C')) return 'amber';
  return 'rose';
}

/** Returns dark-theme Tailwind badge classes for a LetterGrade. */
export function getGradeBadgeClass(grade: LetterGrade): string {
  return GRADE_TONE_BADGE_CLASSES[getGradeTone(grade)];
}

const VALID_TICKER_RE = /^[A-Z0-9.\-^=/]{1,20}$/;
const HAS_ALNUM_RE = /[A-Z0-9]/;

/**
 * Normalizes and validates a ticker symbol, returning `null` for non-strings or malformed tokens.
 * Trims whitespace, strips a single leading `$`, uppercases, rejects `.`/`..` and non-alphanumeric-only
 * tokens, and enforces `/^[A-Z0-9.\-^=/]{1,20}$/`.
 */
export function normalizeValidTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const withoutDollar = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  const upper = withoutDollar.toUpperCase();
  if (!upper || upper === '.' || upper === '..') {
    return null;
  }
  if (!VALID_TICKER_RE.test(upper) || !HAS_ALNUM_RE.test(upper)) {
    return null;
  }
  return upper;
}

/** Returns display label and dark-theme Tailwind classes for an EarningsVerdict, with a safe runtime fallback. */
export function getVerdictMeta(verdict: EarningsVerdict): VerdictMeta {
  if (Object.prototype.hasOwnProperty.call(VERDICT_META_MAP, verdict)) {
    return VERDICT_META_MAP[verdict];
  }
  return VERDICT_META_MAP.hold;
}

/** Formats a Date into a canonical quarter key such as "2026-Q1". */
export function getDefaultQuarterKey(date: Date = new Date()): string {
  const quarter = Math.floor(date.getMonth() / 3) + 1;
  return `${date.getFullYear()}-Q${quarter}`;
}

/** Formats "2026-Q1" as "Q1 2026", returning the input unchanged if unrecognized. */
export function formatQuarterLabel(quarterKey: string): string {
  const match = QUARTER_KEY_RE.exec(quarterKey.trim());
  if (!match) {
    return quarterKey;
  }
  return `Q${match[2]} ${match[1]}`;
}

/** Comparator sorting quarter keys descending (newer quarter first). */
export function compareQuarterKeys(a: string, b: string): number {
  const ma = QUARTER_KEY_RE.exec(a.trim());
  const mb = QUARTER_KEY_RE.exec(b.trim());
  if (ma && mb) {
    const yearDiff = Number(mb[1]) - Number(ma[1]);
    if (yearDiff !== 0) {
      return yearDiff;
    }
    return Number(mb[2]) - Number(ma[2]);
  }
  return b.localeCompare(a);
}

function parseIsoDateToUtcMs(isoDate: string): number | null {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day);
  const parsed = new Date(utcMs);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Computes exact calendar day delta between two YYYY-MM-DD dates using UTC midnight math. */
export function getDaysUntilIsoDate(isoDate: string, todayIso?: string): number | null {
  if (!isoDate) {
    return null;
  }
  const targetUtcMs = parseIsoDateToUtcMs(isoDate);
  if (targetUtcMs === null) {
    return null;
  }
  const todayUtcMs = parseIsoDateToUtcMs(todayIso ?? getLocalTodayIso());
  if (todayUtcMs === null) {
    return null;
  }
  return Math.round((targetUtcMs - todayUtcMs) / MS_PER_DAY);
}

/** Formats a day countdown delta into a pill label and urgency tone. */
export function formatCountdownLabel(
  daysUntil: number | null,
): { label: string; tone: CountdownTone } {
  if (daysUntil === null || !Number.isFinite(daysUntil)) {
    return { label: 'Date TBD', tone: 'tbd' };
  }
  if (daysUntil < 0) {
    return { label: `${Math.abs(daysUntil)}d ago`, tone: 'past' };
  }
  if (daysUntil === 0) {
    return { label: 'Today', tone: 'urgent' };
  }
  if (daysUntil === 1) {
    return { label: 'Tomorrow', tone: 'urgent' };
  }
  if (daysUntil <= 7) {
    return { label: `In ${daysUntil}d`, tone: 'soon' };
  }
  return { label: `In ${daysUntil}d`, tone: 'upcoming' };
}

/** Builds a 42-cell (6x7 Sun-Sat) month calendar grid using pure UTC calendar math. */
export function buildMonthCalendarCells(year: number, monthIndex: number): CalendarCell[] {
  const firstOfMonthMs = Date.UTC(year, monthIndex, 1);
  const startDayOfWeek = new Date(firstOfMonthMs).getUTCDay();
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(Date.UTC(year, monthIndex, 1 - startDayOfWeek + i));
    const cy = cellDate.getUTCFullYear();
    const cm = cellDate.getUTCMonth();
    const cd = cellDate.getUTCDate();
    const isoDate = `${String(cy).padStart(4, '0')}-${String(cm + 1).padStart(2, '0')}-${String(cd).padStart(2, '0')}`;
    cells.push({
      isoDate,
      day: cd,
      inMonth: cy === year && cm === monthIndex,
    });
  }

  return cells;
}
