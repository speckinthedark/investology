import { useId } from 'react';
import type { LetterGrade } from '../../types';
import {
  LETTER_GRADES,
  getGradeBadgeClass,
  getGradeTone,
  gradeToIndex,
  indexToGrade,
  type GradeTone,
} from '../../lib/earningsGrade';
import { cn } from '../../lib/utils';

export interface GradeSliderProps {
  value: LetterGrade;
  onChange: (grade: LetterGrade) => void;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
}

const MILESTONES: readonly LetterGrade[] = ['F', 'D', 'C', 'B', 'A+'] as const;

const TONE_STYLES: Record<
  GradeTone,
  {
    fillHex: string;
    thumbClass: string;
    activeTickClass: string;
  }
> = {
  emerald: {
    fillHex: '#10b981',
    thumbClass:
      '[&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:ring-emerald-400/25 [&::-moz-range-thumb]:bg-emerald-400',
    activeTickClass: 'text-emerald-300',
  },
  sky: {
    fillHex: '#38bdf8',
    thumbClass:
      '[&::-webkit-slider-thumb]:bg-sky-400 [&::-webkit-slider-thumb]:ring-sky-400/25 [&::-moz-range-thumb]:bg-sky-400',
    activeTickClass: 'text-sky-300',
  },
  amber: {
    fillHex: '#fbbf24',
    thumbClass:
      '[&::-webkit-slider-thumb]:bg-amber-400 [&::-webkit-slider-thumb]:ring-amber-400/25 [&::-moz-range-thumb]:bg-amber-400',
    activeTickClass: 'text-amber-300',
  },
  rose: {
    fillHex: '#fb7185',
    thumbClass:
      '[&::-webkit-slider-thumb]:bg-rose-400 [&::-webkit-slider-thumb]:ring-rose-400/25 [&::-moz-range-thumb]:bg-rose-400',
    activeTickClass: 'text-rose-300',
  },
};

export default function GradeSlider({
  value,
  onChange,
  disabled = false,
  label,
  compact = false,
}: GradeSliderProps) {
  const sliderId = useId();
  const maxIndex = LETTER_GRADES.length - 1;
  const currentIndex = gradeToIndex(value);
  const fillPercent = maxIndex > 0 ? (currentIndex / maxIndex) * 100 : 0;
  const tone = getGradeTone(value);
  const toneStyle = TONE_STYLES[tone];

  return (
    <div className={cn('flex flex-col', compact ? 'gap-1.5' : 'gap-2.5')}>
      <div className="flex items-center justify-between gap-2">
        {label ? (
          <label
            htmlFor={sliderId}
            className={cn(
              'font-semibold text-zinc-200 truncate',
              compact ? 'text-[11px]' : 'text-xs',
            )}
          >
            {label}
          </label>
        ) : (
          <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
            Grade
          </span>
        )}

        <span
          className={cn(
            'inline-flex items-center justify-center rounded-md border font-black tracking-tight tabular-nums shrink-0 transition-colors',
            compact ? 'min-w-[2.25rem] px-1.5 py-0.5 text-xs' : 'min-w-[2.75rem] px-2.5 py-0.5 text-sm',
            getGradeBadgeClass(value),
          )}
        >
          {value}
        </span>
      </div>

      <div className="relative flex items-center">
        <input
          id={sliderId}
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={currentIndex}
          disabled={disabled}
          aria-label={label ?? 'Letter grade'}
          aria-valuemin={0}
          aria-valuemax={maxIndex}
          aria-valuenow={currentIndex}
          aria-valuetext={value}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) {
              onChange(indexToGrade(parsed));
            }
          }}
          style={{
            background: `linear-gradient(to right, ${toneStyle.fillHex} 0%, ${toneStyle.fillHex} ${fillPercent}%, #27272a ${fillPercent}%, #27272a 100%)`,
          }}
          className={cn(
            'w-full appearance-none rounded-full transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950',
            compact ? 'h-1.5' : 'h-2',
            disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
            '[&::-moz-range-track]:bg-transparent',
            '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-zinc-950 [&::-webkit-slider-thumb]:ring-4 [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:transition-transform',
            compact
              ? '[&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5'
              : '[&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4',
            !disabled && '[&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:hover:scale-110',
            '[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-zinc-950 [&::-moz-range-thumb]:shadow-sm [&::-moz-range-thumb]:transition-transform',
            toneStyle.thumbClass,
          )}
        />
      </div>

      <div className={cn('relative select-none', compact ? 'h-3.5' : 'h-4')}>
        {MILESTONES.map((milestone) => {
          const milestoneIdx = gradeToIndex(milestone);
          const pct = (milestoneIdx / maxIndex) * 100;
          const isExact = value === milestone;
          const isFirst = milestoneIdx === 0;
          const isLast = milestoneIdx === maxIndex;

          return (
            <button
              key={milestone}
              type="button"
              disabled={disabled}
              onClick={() => onChange(milestone)}
              style={
                isFirst
                  ? { left: '0%' }
                  : isLast
                    ? { right: '0%' }
                    : { left: `${pct}%` }
              }
              className={cn(
                'absolute top-0 text-[10px] font-bold tracking-tight tabular-nums transition-colors',
                !isFirst && !isLast && '-translate-x-1/2',
                disabled
                  ? 'cursor-not-allowed text-zinc-600'
                  : 'cursor-pointer hover:text-zinc-200',
                isExact ? toneStyle.activeTickClass : 'text-zinc-500',
              )}
              title={`Set grade to ${milestone}`}
            >
              {milestone}
            </button>
          );
        })}
      </div>
    </div>
  );
}
