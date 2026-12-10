import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Moon,
  RotateCcw,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  BackendSettings,
  MasteryRating,
  StudyDeck,
} from '../types/quizzedlet.ts';
import {
  applySpacedRepetition,
  calculateDeckMastery,
  scoreLocalFreeResponse,
} from '../utils/studyEngine.ts';

type StudyTab = 'flashcards' | 'quiz' | 'graph';

interface StudyWorkspaceProps {
  decks: StudyDeck[];
  activeDeckId: string;
  settings: BackendSettings;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSelectDeck: (deckId: string) => void;
  onUpdateDeck: (updated: StudyDeck) => void;
  onDeleteDeck: (deckId: string) => void;
  onOpenNewDeck: () => void;
  onJumpToBackends: () => void;
}

export function StudyWorkspace({
  decks,
  activeDeckId,
  settings,
  darkMode,
  onToggleDarkMode,
  onSelectDeck,
  onUpdateDeck,
  onDeleteDeck,
  onOpenNewDeck,
  onJumpToBackends,
}: StudyWorkspaceProps) {
  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) ?? decks[0],
    [decks, activeDeckId]
  );

  const [tab, setTab] = useState<StudyTab>('flashcards');
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Quiz state
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [freeResponses, setFreeResponses] = useState<Record<string, string>>({});
  const [gradingQuestionId, setGradingQuestionId] = useState<string | null>(null);
  const [freeGrades, setFreeGrades] = useState<
    Record<string, { scorePct: number; feedback: string; missingPoints: string[]; grader: string }>
  >({});
  const [quizFilter, setQuizFilter] = useState<'all' | 'unanswered' | 'incorrect'>('all');
  const [quizPage, setQuizPage] = useState(0);
  const QUIZ_PAGE_SIZE = 10;

  // Concept graph state
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);

  // Reset per-deck indexes when activeDeck changes
  useEffect(() => {
    setCardIndex(0);
    setFlipped(false);
    setQuizPage(0);
    setQuizFilter('all');
    setSelectedConceptId(activeDeck?.concepts[0]?.id ?? null);
    if (activeDeck && activeDeck.flashcards.length === 0 && activeDeck.quiz.length > 0) {
      setTab('quiz');
    }
  }, [activeDeck?.id]);

  // Keyboard shortcuts for flashcard review
  useEffect(() => {
    if (tab !== 'flashcards' || !activeDeck || activeDeck.flashcards.length === 0) return;

    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((prev) => !prev);
      } else if (e.key === 'ArrowRight') {
        setFlipped(false);
        setCardIndex((prev) => (prev + 1) % activeDeck.flashcards.length);
      } else if (e.key === 'ArrowLeft') {
        setFlipped(false);
        setCardIndex((prev) => (prev - 1 + activeDeck.flashcards.length) % activeDeck.flashcards.length);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [tab, activeDeck]);

  if (!activeDeck) {
    return (
      <section className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold text-slate-950 dark:text-white">
          No study decks yet
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Paste lecture notes or upload a markdown file to synthesize flashcards, quizzes, and concept graphs.
        </p>
        <button
          type="button"
          onClick={onOpenNewDeck}
          className="mt-6 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          Create First Study Deck
        </button>
      </section>
    );
  }

  const mastery = calculateDeckMastery(activeDeck);
  const currentCard = activeDeck.flashcards[Math.min(cardIndex, Math.max(0, activeDeck.flashcards.length - 1))];
  const selectedConcept =
    activeDeck.concepts.find((c) => c.id === selectedConceptId) ?? activeDeck.concepts[0] ?? null;

  const handleRateCard = (rating: MasteryRating) => {
    if (!currentCard) return;
    const updatedCard = applySpacedRepetition(currentCard, rating);
    const updatedDeck: StudyDeck = {
      ...activeDeck,
      flashcards: activeDeck.flashcards.map((fc) => (fc.id === currentCard.id ? updatedCard : fc)),
    };
    onUpdateDeck(updatedDeck);
    setFlipped(false);
    if (activeDeck.flashcards.length > 1) {
      setCardIndex((prev) => (prev + 1) % activeDeck.flashcards.length);
    }
  };

  const handleGradeFreeResponse = async (questionId: string, prompt: string, rubric: string) => {
    const answer = (freeResponses[questionId] ?? '').trim();
    if (answer.length < 3) return;

    setGradingQuestionId(questionId);
    try {
      if (settings.provider === 'cloud') {
        const resp = await fetch('/api/study/grade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, rubric, answer }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            scorePct: number;
            feedback: string;
            missingPoints?: string[];
            modelUsed?: string;
          };
          setFreeGrades((prev) => ({
            ...prev,
            [questionId]: {
              scorePct: data.scorePct,
              feedback: data.feedback,
              missingPoints: data.missingPoints ?? [],
              grader: data.modelUsed ?? 'Gemini 4 Hydrogen',
            },
          }));
          return;
        }
      }
      // Deterministic offline rubric overlap evaluation for local mode or offline fallback
      const local = scoreLocalFreeResponse(answer, rubric);
      setFreeGrades((prev) => ({
        ...prev,
        [questionId]: {
          scorePct: local.scorePct,
          feedback:
            local.scorePct >= 70
              ? 'Strong conceptual coverage against the offline rubric.'
              : 'Partial coverage detected. Review the rubric terms below to sharpen precision.',
          missingPoints: local.missingTerms.slice(0, 4),
          grader: 'Local Rubric Evaluator',
        },
      }));
    } finally {
      setGradingQuestionId(null);
    }
  };

  const mcqStats = useMemo(() => {
    const mcqs = activeDeck.quiz.filter((q) => q.type === 'mcq');
    const answered = mcqs.filter((q) => selectedOptions[q.id] !== undefined);
    const correct = answered.filter((q) => selectedOptions[q.id] === q.correctIndex);
    return { total: mcqs.length, answered: answered.length, correct: correct.length };
  }, [activeDeck.quiz, selectedOptions]);

  const activeRouteLabel =
    settings.provider === 'cloud'
      ? `Cloud · ${settings.workload === 'reasoning' ? settings.cloudReasoningModel : settings.cloudWorkhorseModel}`
      : `Local · ${settings.workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel}`;

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col lg:flex-row">
      {/* Left Deck Sidebar */}
      <aside className="w-full shrink-0 border-b border-slate-200 bg-white lg:min-h-[calc(100vh-3.5rem)] lg:w-72 lg:border-r lg:border-b-0 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Study Decks ({decks.length})
          </span>
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        <ul className="divide-y divide-slate-100 dark:divide-slate-900">
          {decks.map((deck) => {
            const isSelected = deck.id === activeDeck.id;
            const m = calculateDeckMastery(deck);
            return (
              <li key={deck.id} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelectDeck(deck.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`w-full px-5 py-3.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <div className="pr-7 text-sm font-semibold text-slate-950 dark:text-slate-100">
                    {deck.title}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span>{deck.subject}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{deck.flashcards.length} cards</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{m.masteryPercent}%</span>
                  </div>
                </button>
                {decks.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteDeck(deck.id)}
                    aria-label={`Delete deck '${deck.title}'`}
                    className="absolute top-3.5 right-3 inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 opacity-70 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Main Study Viewport */}
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:py-8">
        {/* Contextual Header & Mode Switcher */}
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{activeDeck.subject}</span>
              <span aria-hidden="true">·</span>
              <span>Generated by {activeDeck.generatedBy}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onJumpToBackends}
                className="font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                {activeRouteLabel}
              </button>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
              {activeDeck.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
              {activeDeck.sourceSummary}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Study modes"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-end dark:bg-slate-900"
          >
            {(
              [
                { id: 'flashcards', label: `Flashcards (${activeDeck.flashcards.length})` },
                { id: 'quiz', label: `Quiz (${activeDeck.quiz.length})` },
                { id: 'graph', label: `Concept Graph (${activeDeck.concepts.length})` },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Summary Strip (Unboxed clean metrics) */}
        <div className="grid grid-cols-2 gap-6 border-b border-slate-200 py-4 sm:grid-cols-4 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Deck Mastery</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mastery.masteryPercent}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Mastered Cards</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mastery.masteredCount} / {mastery.totalCards}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Quiz Accuracy</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mcqStats.answered > 0
                ? `${Math.round((mcqStats.correct / mcqStats.answered) * 100)}%`
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Concept Nodes</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {activeDeck.concepts.length}
            </div>
          </div>
        </div>

        {/* TAB 1: FLASHCARDS */}
        {tab === 'flashcards' && currentCard && (
          <div className="mt-6 max-w-3xl">
            <div className="mb-3 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                Card {cardIndex + 1} of {activeDeck.flashcards.length} · Interval {currentCard.intervalDays}d · Ease {currentCard.easeFactor.toFixed(2)}
              </span>
              <span className="hidden sm:inline">Press Space to flip</span>
            </div>

            <button
              type="button"
              onClick={() => setFlipped((prev) => !prev)}
              aria-label={flipped ? 'Show flashcard question' : 'Reveal flashcard answer'}
              className="flex min-h-[260px] w-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-8 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
            >
              <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                {flipped ? 'Answer' : 'Prompt'}
              </span>
              <p className="my-6 text-lg leading-relaxed font-medium text-slate-950 sm:text-xl dark:text-slate-100">
                {flipped ? currentCard.back : currentCard.front}
              </p>
              <span className="text-xs text-slate-400 dark:text-slate-500">
                {flipped ? 'Rate recall strength below to schedule next review' : 'Click card or press Space to reveal answer'}
              </span>
            </button>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex(
                      (prev) => (prev - 1 + activeDeck.flashcards.length) % activeDeck.flashcards.length
                    );
                  }}
                  aria-label="Previous flashcard"
                  className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlipped((prev) => !prev)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Flip</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex((prev) => (prev + 1) % activeDeck.flashcards.length);
                  }}
                  aria-label="Next flashcard"
                  className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2" aria-label="Spaced repetition rating">
                {(
                  [
                    { rating: 'again', label: 'Again', tone: 'text-red-700 border-red-200 hover:bg-red-50 dark:text-red-300 dark:border-red-900/60 dark:hover:bg-red-950/40' },
                    { rating: 'hard', label: 'Hard', tone: 'text-amber-700 border-amber-200 hover:bg-amber-50 dark:text-amber-300 dark:border-amber-900/60 dark:hover:bg-amber-950/40' },
                    { rating: 'good', label: 'Good', tone: 'text-emerald-700 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-300 dark:border-emerald-900/60 dark:hover:bg-emerald-950/40' },
                    { rating: 'easy', label: 'Easy', tone: 'text-blue-700 border-blue-200 hover:bg-blue-50 dark:text-blue-300 dark:border-blue-900/60 dark:hover:bg-blue-950/40' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.rating}
                    type="button"
                    onClick={() => handleRateCard(btn.rating)}
                    className={`h-10 rounded-lg border bg-white px-4 text-sm font-medium transition-colors dark:bg-slate-900 ${btn.tone}`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: QUIZ */}
        {tab === 'quiz' && (() => {
          const filteredQuiz = activeDeck.quiz
            .map((q, originalIdx) => ({ q, originalIdx }))
            .filter(({ q }) => {
              if (quizFilter === 'unanswered') {
                return q.type === 'mcq' ? selectedOptions[q.id] === undefined : !freeGrades[q.id];
              }
              if (quizFilter === 'incorrect') {
                return q.type === 'mcq'
                  ? selectedOptions[q.id] !== undefined && selectedOptions[q.id] !== q.correctIndex
                  : Boolean(freeGrades[q.id] && freeGrades[q.id].scorePct < 70);
              }
              return true;
            });

          const totalPages = Math.max(1, Math.ceil(filteredQuiz.length / QUIZ_PAGE_SIZE));
          const safePage = Math.min(quizPage, totalPages - 1);
          const pageItems = filteredQuiz.slice(
            safePage * QUIZ_PAGE_SIZE,
            safePage * QUIZ_PAGE_SIZE + QUIZ_PAGE_SIZE
          );

          return (
            <div className="mt-6 max-w-3xl space-y-5">
              {/* Filter, Pagination & Reset Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
                  {(
                    [
                      { id: 'all', label: `All (${activeDeck.quiz.length})` },
                      { id: 'unanswered', label: 'Unanswered' },
                      { id: 'incorrect', label: 'Needs Review' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => {
                        setQuizFilter(btn.id);
                        setQuizPage(0);
                      }}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        quizFilter === btn.id
                          ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => setQuizPage((p) => Math.max(0, p - 1))}
                        className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:hover:bg-slate-900"
                      >
                        Prev
                      </button>
                      <span>
                        Page {safePage + 1} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages - 1}
                        onClick={() => setQuizPage((p) => Math.min(totalPages - 1, p + 1))}
                        className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:hover:bg-slate-900"
                      >
                        Next
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOptions({});
                      setFreeResponses({});
                      setFreeGrades({});
                      setQuizFilter('all');
                      setQuizPage(0);
                    }}
                    className="text-xs font-medium text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
                  >
                    Reset Quiz
                  </button>
                </div>
              </div>

              {pageItems.length === 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  No quiz questions match this filter.
                </div>
              )}

              {pageItems.map(({ q, originalIdx: idx }) => {
                if (q.type === 'mcq' && q.options) {
                  const chosen = selectedOptions[q.id];
                  const answered = chosen !== undefined;
                  const isCorrect = chosen === q.correctIndex;

                  return (
                    <article
                      key={q.id}
                      className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Question {idx + 1} of {activeDeck.quiz.length} · Multiple Choice
                      </div>
                      <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                        {q.prompt}
                      </h2>

                      <div className="mt-4 space-y-2">
                        {q.options.map((opt, optIdx) => {
                          const selected = chosen === optIdx;
                          const rightOpt = answered && optIdx === q.correctIndex;
                          const wrongOpt = answered && selected && optIdx !== q.correctIndex;

                          let styleClass =
                            'border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200 dark:hover:border-slate-700';
                          if (rightOpt) {
                            styleClass =
                              'border-emerald-500 bg-emerald-50/80 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                          } else if (wrongOpt) {
                            styleClass =
                              'border-red-500 bg-red-50/80 text-red-950 dark:border-red-600 dark:bg-red-950/40 dark:text-red-200';
                          }

                          return (
                            <button
                              key={optIdx}
                              type="button"
                              onClick={() =>
                                setSelectedOptions((prev) => ({ ...prev, [q.id]: optIdx }))
                              }
                              className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left text-sm transition-colors ${styleClass}`}
                            >
                              <span>{opt}</span>
                              {rightOpt && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                  Correct
                                </span>
                              )}
                              {wrongOpt && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400">
                                  <XCircle className="h-4 w-4" aria-hidden="true" />
                                  Incorrect
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {answered && (
                        <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {isCorrect ? 'Correct: ' : 'Explanation: '}
                          </span>
                          {q.explanation}
                        </div>
                      )}
                    </article>
                  );
                }

                // Free-response item
                const grade = freeGrades[q.id];
                const isGrading = gradingQuestionId === q.id;
                return (
                  <article
                    key={q.id}
                    className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Question {idx + 1} of {activeDeck.quiz.length} · Free-Response Rubric
                    </div>
                    <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                      {q.prompt}
                    </h2>

                    <label htmlFor={`free-${q.id}`} className="sr-only">
                      Your response for question {idx + 1}
                    </label>
                    <textarea
                      id={`free-${q.id}`}
                      rows={3}
                      value={freeResponses[q.id] ?? ''}
                      onChange={(e) =>
                        setFreeResponses((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      placeholder="Write your concise explanation..."
                      className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />

                    <div className="mt-3 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Graded via {settings.provider === 'cloud' ? 'Gemini 4 Hydrogen' : 'Local Rubric Evaluator'}
                      </span>
                      <button
                        type="button"
                        disabled={isGrading || (freeResponses[q.id] ?? '').trim().length < 3}
                        onClick={() =>
                          handleGradeFreeResponse(q.id, q.prompt, q.rubric ?? q.explanation)
                        }
                        className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        {isGrading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>{isGrading ? 'Grading...' : 'Grade Answer'}</span>
                      </button>
                    </div>

                    {grade && (
                      <div className="mt-4 border-t border-slate-100 pt-4 text-sm dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-950 dark:text-white">
                            Rubric Score: <span className="font-mono tabular-nums">{grade.scorePct}%</span>
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {grade.grader}
                          </span>
                        </div>
                        <p className="mt-1.5 text-slate-600 dark:text-slate-300">{grade.feedback}</p>
                        {grade.missingPoints.length > 0 && (
                          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            Review terms: {grade.missingPoints.join(' · ')}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          );
        })()}

        {/* TAB 3: CONCEPT DEPENDENCY GRAPH */}
        {tab === 'graph' && (
          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                  Prerequisite Concept Map
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Click any node to inspect linked study items
                </span>
              </div>

              <div className="overflow-x-auto">
                <svg
                  viewBox="0 0 540 380"
                  role="img"
                  aria-label={`Concept dependency graph for ${activeDeck.title}`}
                  className="h-[360px] w-full min-w-[460px]"
                >
                  <defs>
                    <marker
                      id="concept-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                  </defs>

                  {activeDeck.edges.map((edge, idx) => {
                    const from = activeDeck.concepts.find((c) => c.id === edge.from);
                    const to = activeDeck.concepts.find((c) => c.id === edge.to);
                    if (!from || !to) return null;
                    const midX = (from.x + to.x) / 2;
                    const midY = (from.y + to.y) / 2;
                    return (
                      <g key={`${edge.from}-${edge.to}-${idx}`}>
                        <line
                          x1={from.x}
                          y1={from.y + 24}
                          x2={to.x}
                          y2={to.y - 26}
                          stroke="#94a3b8"
                          strokeWidth="1.5"
                          markerEnd="url(#concept-arrow)"
                        />
                        <text
                          x={midX}
                          y={midY - 4}
                          textAnchor="middle"
                          className="fill-slate-500 text-[10px] dark:fill-slate-400"
                        >
                          {edge.relation}
                        </text>
                      </g>
                    );
                  })}

                  {activeDeck.concepts.map((node) => {
                    const isSelected = selectedConcept?.id === node.id;
                    return (
                      <g
                        key={node.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect concept ${node.label}`}
                        onClick={() => setSelectedConceptId(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedConceptId(node.id);
                          }
                        }}
                        className="cursor-pointer focus:outline-none"
                      >
                        <rect
                          x={node.x - 95}
                          y={node.y - 24}
                          width={190}
                          height={48}
                          rx={10}
                          className={
                            isSelected
                              ? 'fill-blue-700 stroke-blue-700 dark:fill-blue-600 dark:stroke-blue-500'
                              : 'fill-slate-50 stroke-slate-300 hover:stroke-blue-500 dark:fill-slate-950 dark:stroke-slate-700'
                          }
                          strokeWidth="1.5"
                        />
                        <text
                          x={node.x}
                          y={node.y + 4}
                          textAnchor="middle"
                          className={
                            isSelected
                              ? 'fill-white text-[12px] font-semibold'
                              : 'fill-slate-900 text-[12px] font-medium dark:fill-slate-100'
                          }
                        >
                          {node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-4 dark:border-slate-800 dark:bg-slate-900">
              {selectedConcept ? (
                <>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Tier {selectedConcept.tier + 1} Concept
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-slate-950 dark:text-white">
                    {selectedConcept.label}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {selectedConcept.summary}
                  </p>

                  <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Linked Flashcards
                    </div>
                    <ul className="mt-2 space-y-2">
                      {activeDeck.flashcards
                        .filter((fc) => fc.conceptId === selectedConcept.id)
                        .map((fc) => {
                          const idx = activeDeck.flashcards.findIndex((x) => x.id === fc.id);
                          return (
                            <li key={fc.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setCardIndex(idx);
                                  setFlipped(false);
                                  setTab('flashcards');
                                }}
                                className="w-full rounded-lg border border-slate-200 p-3 text-left text-xs text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-800 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300"
                              >
                                {fc.front}
                              </button>
                            </li>
                          );
                        })}
                      {activeDeck.flashcards.filter((fc) => fc.conceptId === selectedConcept.id)
                        .length === 0 && (
                        <li className="text-xs text-slate-400">
                          No flashcards linked directly to this node yet.
                        </li>
                      )}
                    </ul>
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">Select a node to inspect details.</p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
