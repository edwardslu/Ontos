import { useId } from 'react';
import type {
  QuizGenerationConfig,
  SelectableQuizType,
} from '../types/quizzedlet.ts';
import {
  MCQ_OPTION_COUNTS,
  QUIZ_TYPE_OPTIONS,
  toggleQuizTypeSelection,
} from '../utils/quizTypes.ts';

interface QuizTypeSelectorProps {
  value: QuizGenerationConfig;
  onChange: (next: QuizGenerationConfig) => void;
  compact?: boolean;
}

export function QuizTypeSelector({
  value,
  onChange,
  compact = false,
}: QuizTypeSelectorProps) {
  const mcqLabelId = useId();
  const mcqEnabled = value.types.includes('mcq');
  const allSelected = value.types.length === QUIZ_TYPE_OPTIONS.length;

  const handleToggleType = (typeId: SelectableQuizType) => {
    const nextTypes = toggleQuizTypeSelection(value.types, typeId);
    onChange({ ...value, types: nextTypes });
  };

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Quiz Question Types
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Toggle one or more formats to include in generated quizzes.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() =>
              onChange({
                ...value,
                types: allSelected
                  ? ['mcq']
                  : QUIZ_TYPE_OPTIONS.map((t) => t.id),
              })
            }
            className="font-medium text-blue-700 hover:underline dark:text-blue-400"
          >
            {allSelected ? 'MCQ Only' : 'Select All'}
          </button>
        </div>
      </div>

      {/* Radio-toggle buttons for quiz question formats */}
      <div
        role="group"
        aria-label="Quiz question types"
        className={`grid grid-cols-2 gap-2 ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-3'}`}
      >
        {QUIZ_TYPE_OPTIONS.map((opt) => {
          const active = value.types.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              data-quiz-type={opt.id}
              onClick={() => handleToggleType(opt.id)}
              className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                active
                  ? 'border-blue-600 bg-blue-50/90 text-blue-950 shadow-2xs dark:border-blue-500 dark:bg-blue-950/45 dark:text-blue-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Radio toggle indicator */}
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-700 dark:border-blue-400 dark:bg-blue-500'
                    : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-950'
                }`}
              >
                {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold leading-tight">
                  {opt.label}
                </span>
                {!compact && (
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    {opt.description}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Multiple Choice answer choices count selector (3, 4, 5, 6) */}
      {mcqEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          <span
            id={mcqLabelId}
            className="text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Multiple Choice Answer Choices
          </span>
          <div
            role="radiogroup"
            aria-labelledby={mcqLabelId}
            className="flex flex-wrap items-center gap-1.5"
          >
            {MCQ_OPTION_COUNTS.map((count) => {
              const selected = value.mcqOptionCount === count;
              return (
                <button
                  key={count}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-mcq-choices={count}
                  onClick={() => onChange({ ...value, mcqOptionCount: count })}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    selected
                      ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-blue-700 bg-blue-700 dark:border-blue-400 dark:bg-blue-500'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {selected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </span>
                  <span className="font-mono tabular-nums">{count} options</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
