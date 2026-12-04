import type { EarningsScorecard, EarningsStory } from '../types';
import { formatQuarterLabel, getVerdictMeta } from './earningsGrade';

export interface CompileTickerMarkdownOptions {
  thesis?: string;
  latestScorecard?: EarningsScorecard | null;
}

/** Compiles a ticker's optional thesis, stories/metrics, and latest scorecard into Markdown. */
export function compileTickerMarkdown(
  ticker: string,
  stories: EarningsStory[],
  opts?: CompileTickerMarkdownOptions,
): string {
  const header = `# ${ticker} — Earnings Prep`;
  const trimmedThesis = opts?.thesis?.trim() ?? '';
  const latestScorecard = opts?.latestScorecard ?? null;

  if (stories.length === 0 && !trimmedThesis && !latestScorecard) {
    return `${header}\n\nNo stories yet.`;
  }

  const blocks: string[] = [header];

  if (trimmedThesis) {
    blocks.push(`## Investment Thesis\n\n${trimmedThesis}`);
  }

  if (stories.length === 0) {
    blocks.push('No stories yet.');
  } else {
    const storySections = stories.map((story) => {
      const metricsBlock =
        story.metrics.length === 0
          ? '_No metrics added yet._'
          : story.metrics
              .map((m) => {
                const lines = [
                  `**${m.metric}**`,
                  `- Baseline: ${m.baseline}`,
                  `- What to watch: ${m.whatToWatch}`,
                ];
                if (m.rejectSignal?.trim()) {
                  lines.push(`- **What rejects:** ${m.rejectSignal.trim()}`);
                }
                lines.push(`- Why: ${m.why}`);
                return lines.join('\n');
              })
              .join('\n\n');

      return [
        `## ${story.title}`,
        `**Question:** ${story.question}`,
        '',
        '### Metrics to Watch',
        '',
        metricsBlock,
      ].join('\n');
    });

    blocks.push(storySections.join('\n\n---\n\n'));
  }

  if (latestScorecard) {
    const quarterLabel = formatQuarterLabel(latestScorecard.quarter);
    const verdictLabel = getVerdictMeta(latestScorecard.verdict).label;
    const scorecardLines: string[] = [
      `## Latest Scorecard (${quarterLabel})`,
      '',
      `- **Overall Grade:** ${latestScorecard.overallGrade}`,
      `- **Verdict:** ${verdictLabel}`,
    ];

    if (latestScorecard.summary.trim()) {
      scorecardLines.push(`- **Summary:** ${latestScorecard.summary.trim()}`);
    }

    if (latestScorecard.storyScores.length > 0) {
      scorecardLines.push('', '### Story Grades', '');
      for (const entry of latestScorecard.storyScores) {
        const noteSuffix = entry.notes.trim() ? ` — ${entry.notes.trim()}` : '';
        scorecardLines.push(`- **${entry.storyTitle}:** ${entry.grade}${noteSuffix}`);
      }
    }

    blocks.push(scorecardLines.join('\n'));
  }

  return blocks.join('\n\n');
}
