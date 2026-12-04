import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LETTER_GRADES,
  gradeToIndex,
  indexToGrade,
  computeAverageGrade,
  getGradeTone,
  getGradeBadgeClass,
  getVerdictMeta,
  getDefaultQuarterKey,
  formatQuarterLabel,
  compareQuarterKeys,
  getDaysUntilIsoDate,
  formatCountdownLabel,
  buildMonthCalendarCells,
} from '../src/lib/earningsGrade.ts';
import { compileTickerMarkdown } from '../src/lib/earningsMarkdown.ts';
import type { EarningsScorecard, EarningsStory, LetterGrade } from '../src/types.ts';

test('gradeToIndex and indexToGrade round-trip all 13 grades and clamp out-of-bounds indices', () => {
  assert.equal(LETTER_GRADES.length, 13);
  assert.equal(LETTER_GRADES[0], 'F');
  assert.equal(LETTER_GRADES[12], 'A+');

  LETTER_GRADES.forEach((grade, idx) => {
    assert.equal(gradeToIndex(grade), idx);
    assert.equal(indexToGrade(idx), grade);
  });

  assert.equal(indexToGrade(-5), 'F');
  assert.equal(indexToGrade(99), 'A+');
  assert.equal(indexToGrade(10.6), 'A');
  assert.equal(indexToGrade(Number.NaN), 'F');
});

test('computeAverageGrade handles empty, single, and mixed grade lists', () => {
  assert.equal(computeAverageGrade([]), null);
  assert.equal(computeAverageGrade(['B+']), 'B+');
  // (12 + 9) / 2 = 10.5 -> rounded to 11 ('A')
  assert.equal(computeAverageGrade(['A+', 'B+']), 'A');
  // (10 + 0) / 2 = 5 -> 'C'
  assert.equal(computeAverageGrade(['A-', 'F']), 'C');
  // (11 + 0) / 2 = 5.5 -> rounded to 6 ('C+')
  assert.equal(computeAverageGrade(['A', 'F']), 'C+');
});

test('getGradeTone, getGradeBadgeClass, and getVerdictMeta return consistent theme metadata', () => {
  const expectedTones: Record<LetterGrade, string> = {
    'A+': 'emerald',
    A: 'emerald',
    'A-': 'emerald',
    'B+': 'sky',
    B: 'sky',
    'B-': 'sky',
    'C+': 'amber',
    C: 'amber',
    'C-': 'amber',
    'D+': 'rose',
    D: 'rose',
    'D-': 'rose',
    F: 'rose',
  };

  for (const grade of LETTER_GRADES) {
    const tone = getGradeTone(grade);
    assert.equal(tone, expectedTones[grade]);
    const badge = getGradeBadgeClass(grade);
    assert.ok(badge.includes(tone), `expected badge class "${badge}" to include "${tone}"`);
  }

  assert.equal(getVerdictMeta('buy-more').label, 'Buy More');
  assert.equal(getVerdictMeta('hold').label, 'Hold');
  assert.equal(getVerdictMeta('trim').label, 'Trim');
  assert.equal(getVerdictMeta('sell').label, 'Sell');
  assert.equal(getVerdictMeta('unexpected' as any).verdict, 'hold');
  assert.equal(getVerdictMeta('toString' as any).verdict, 'hold');
  assert.ok(getVerdictMeta('buy-more').badgeClass.includes('emerald'));
  assert.ok(getVerdictMeta('sell').badgeClass.includes('rose'));
});

test('getDefaultQuarterKey, formatQuarterLabel, and compareQuarterKeys format and sort descending', () => {
  assert.equal(getDefaultQuarterKey(new Date(2026, 0, 15)), '2026-Q1');
  assert.equal(getDefaultQuarterKey(new Date(2026, 3, 1)), '2026-Q2');
  assert.equal(getDefaultQuarterKey(new Date(2026, 8, 30)), '2026-Q3');
  assert.equal(getDefaultQuarterKey(new Date(2026, 11, 20)), '2026-Q4');

  assert.equal(formatQuarterLabel('2026-Q1'), 'Q1 2026');
  assert.equal(formatQuarterLabel('2025-Q4'), 'Q4 2025');
  assert.equal(formatQuarterLabel('custom-period'), 'custom-period');

  const sorted = ['2025-Q4', '2026-Q1', '2026-Q2'].sort(compareQuarterKeys);
  assert.deepEqual(sorted, ['2026-Q2', '2026-Q1', '2025-Q4']);
});

test('getDaysUntilIsoDate and formatCountdownLabel handle exact ISO calendar dates and invalid inputs', () => {
  assert.equal(getDaysUntilIsoDate('2026-04-10', '2026-04-10'), 0);
  assert.equal(getDaysUntilIsoDate('2026-04-11', '2026-04-10'), 1);
  assert.equal(getDaysUntilIsoDate('2026-04-15', '2026-04-10'), 5);
  assert.equal(getDaysUntilIsoDate('2026-04-08', '2026-04-10'), -2);
  // Across DST transition boundaries (March/November) must remain exact whole calendar days
  assert.equal(getDaysUntilIsoDate('2026-03-10', '2026-03-07'), 3);
  assert.equal(getDaysUntilIsoDate('2026-11-03', '2026-10-31'), 3);
  // Invalid calendar dates
  assert.equal(getDaysUntilIsoDate('2026-02-31', '2026-02-15'), null);
  assert.equal(getDaysUntilIsoDate('not-a-date', '2026-02-15'), null);
  assert.equal(getDaysUntilIsoDate('2026-02-15', '2026-02-30'), null);

  assert.deepEqual(formatCountdownLabel(0), { label: 'Today', tone: 'urgent' });
  assert.deepEqual(formatCountdownLabel(1), { label: 'Tomorrow', tone: 'urgent' });
  assert.deepEqual(formatCountdownLabel(5), { label: 'In 5d', tone: 'soon' });
  assert.deepEqual(formatCountdownLabel(22), { label: 'In 22d', tone: 'upcoming' });
  assert.deepEqual(formatCountdownLabel(-2), { label: '2d ago', tone: 'past' });
  assert.deepEqual(formatCountdownLabel(null), { label: 'Date TBD', tone: 'tbd' });
});

test('buildMonthCalendarCells(2026, 3) returns 42 Sun-Sat cells for April 2026 without timezone shift', () => {
  const cells = buildMonthCalendarCells(2026, 3);
  assert.equal(cells.length, 42);
  assert.deepEqual(cells[0], { isoDate: '2026-03-29', day: 29, inMonth: false });
  assert.deepEqual(cells[3], { isoDate: '2026-04-01', day: 1, inMonth: true });
  assert.deepEqual(cells[32], { isoDate: '2026-04-30', day: 30, inMonth: true });
  assert.deepEqual(cells[41], { isoDate: '2026-05-09', day: 9, inMonth: false });

  const inMonthCells = cells.filter((c) => c.inMonth);
  assert.equal(inMonthCells.length, 30);
  const uniqueDates = new Set(cells.map((c) => c.isoDate));
  assert.equal(uniqueDates.size, 42);
});

test('compileTickerMarkdown preserves 2-arg backwards compatibility and renders Thesis, rejectSignal, and Scorecard when supplied', () => {
  const baseStory: EarningsStory = {
    id: 'story-1',
    ticker: 'META',
    title: 'AI Ad Monetization',
    question: 'Are Advantage+ tools sustaining higher ad prices?',
    metrics: [
      {
        id: 'm1',
        metric: 'Ad Impressions & Price/Ad',
        baseline: '+6% YoY price/ad',
        whatToWatch: 'Price per ad growth >= +8% YoY',
        why: 'Shows AI targeting ROI for advertisers',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  assert.equal(compileTickerMarkdown('META', []), '# META — Earnings Prep\n\nNo stories yet.');

  const legacyMd = compileTickerMarkdown('META', [baseStory]);
  assert.equal(
    legacyMd,
    [
      '# META — Earnings Prep',
      '',
      '## AI Ad Monetization',
      '**Question:** Are Advantage+ tools sustaining higher ad prices?',
      '',
      '### Metrics to Watch',
      '',
      '**Ad Impressions & Price/Ad**',
      '- Baseline: +6% YoY price/ad',
      '- What to watch: Price per ad growth >= +8% YoY',
      '- Why: Shows AI targeting ROI for advertisers',
    ].join('\n'),
  );

  const enrichedStory: EarningsStory = {
    ...baseStory,
    metrics: [
      {
        ...baseStory.metrics[0],
        rejectSignal: 'Price per ad turns negative with decelerating impressions',
      },
    ],
  };

  const scorecard: EarningsScorecard = {
    id: 'META_2026-Q1',
    ticker: 'META',
    quarter: '2026-Q1',
    earningsDate: '2026-04-29',
    storyScores: [
      {
        storyId: 'story-1',
        storyTitle: 'AI Ad Monetization',
        grade: 'A-',
        notes: 'Ad price +10% YoY on strong Reels conversion.',
      },
    ],
    overallGrade: 'A-',
    overallGradeManual: false,
    verdict: 'buy-more',
    summary: 'Core ad engine accelerating while capex stays disciplined.',
    createdAt: '2026-04-30T00:00:00.000Z',
    updatedAt: '2026-04-30T00:00:00.000Z',
  };

  const fullMd = compileTickerMarkdown('META', [enrichedStory], {
    thesis: 'Dominant social ad compounder inflecting on AI ranking and Reels monetization.',
    latestScorecard: scorecard,
  });

  assert.ok(fullMd.includes('## Investment Thesis'));
  assert.ok(fullMd.includes('Dominant social ad compounder inflecting on AI ranking and Reels monetization.'));
  assert.ok(fullMd.includes('- **What rejects:** Price per ad turns negative with decelerating impressions'));
  assert.ok(fullMd.includes('## Latest Scorecard (Q1 2026)'));
  assert.ok(fullMd.includes('**Overall Grade:** A-'));
  assert.ok(fullMd.includes('**Verdict:** Buy More'));
  assert.ok(fullMd.includes('Core ad engine accelerating while capex stays disciplined.'));
  assert.ok(fullMd.includes('AI Ad Monetization'));
  assert.ok(fullMd.includes('Ad price +10% YoY on strong Reels conversion.'));
});
