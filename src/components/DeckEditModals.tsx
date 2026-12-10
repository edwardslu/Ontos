import { useEffect, useState } from 'react';
import { Copy, GitMerge, MoveRight, Plus, Star, Trash2, X } from 'lucide-react';
import type {
  ConceptNode,
  Flashcard,
  QuizMatchingPair,
  QuizQuestion,
  SelectableQuizType,
  SourceCitation,
  StudyDeck,
} from '../types/quizzedlet.ts';
import { QUIZ_TYPE_OPTIONS } from '../utils/quizTypes.ts';

/* -------------------------------------------------------------------------- */
/* 1. Edit Deck / Subdeck Metadata Modal                                      */
/* -------------------------------------------------------------------------- */

interface EditDeckModalProps {
  deck: StudyDeck | null;
  onClose: () => void;
  onSave: (patch: { title: string; subject: string; sourceSummary: string }) => void;
}

export function EditDeckModal({ deck, onClose, onSave }: EditDeckModalProps) {
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [sourceSummary, setSourceSummary] = useState('');

  useEffect(() => {
    if (!deck) return;
    setTitle(deck.title);
    setSubject(deck.subject);
    setSourceSummary(deck.sourceSummary);
  }, [deck]);

  if (!deck) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSave({
      title: title.trim(),
      subject: subject.trim() || 'General Study',
      sourceSummary: sourceSummary.trim(),
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-deck-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="edit-deck-modal-title"
            className="font-display text-base font-semibold text-slate-950 dark:text-white"
          >
            {deck.parentDeckId ? 'Edit Subdeck' : 'Edit Deck'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit deck modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label
              htmlFor="edit-deck-title"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Title
            </label>
            <input
              id="edit-deck-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="edit-deck-subject"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Subject / Course Tag
            </label>
            <input
              id="edit-deck-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="edit-deck-summary"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Description / Source Summary
            </label>
            <textarea
              id="edit-deck-summary"
              rows={3}
              value={sourceSummary}
              onChange={(e) => setSourceSummary(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!title.trim()}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Add / Edit Flashcard Modal                                              */
/* -------------------------------------------------------------------------- */

interface FlashcardEditorModalProps {
  open: boolean;
  card: Flashcard | null; // null = create new flashcard
  concepts: ConceptNode[];
  onClose: () => void;
  onSave: (draft: {
    front: string;
    back: string;
    conceptId: string;
    source?: SourceCitation;
  }) => void;
}

export function FlashcardEditorModal({
  open,
  card,
  concepts,
  onClose,
  onSave,
}: FlashcardEditorModalProps) {
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [conceptId, setConceptId] = useState('');
  const [sourceFileName, setSourceFileName] = useState('');
  const [sourcePage, setSourcePage] = useState('');
  const [sourceSection, setSourceSection] = useState('');

  useEffect(() => {
    if (!open) return;
    setFront(card?.front ?? '');
    setBack(card?.back ?? '');
    setConceptId(card?.conceptId ?? concepts[0]?.id ?? 'c1');
    setSourceFileName(card?.source?.fileName ?? '');
    setSourcePage(
      card?.source?.pageOrSlideNumber ? String(card.source.pageOrSlideNumber) : ''
    );
    setSourceSection(card?.source?.sectionLabel ?? '');
  }, [open, card, concepts]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !back.trim()) return;

    let nextSource: SourceCitation | undefined = card?.source;
    if (sourceFileName.trim()) {
      const parsedPage = Number.parseInt(sourcePage, 10);
      nextSource = {
        fileId: card?.source?.fileId ?? `manual-${Date.now()}`,
        fileName: sourceFileName.trim(),
        pageOrSlideNumber: Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : undefined,
        sectionLabel: sourceSection.trim() || undefined,
        unitType: card?.source?.unitType,
      };
    } else {
      nextSource = undefined;
    }

    onSave({
      front: front.trim(),
      back: back.trim(),
      conceptId: conceptId || concepts[0]?.id || 'c1',
      source: nextSource,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="flashcard-editor-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="flashcard-editor-title"
            className="font-display text-base font-semibold text-slate-950 dark:text-white"
          >
            {card ? 'Edit Flashcard' : 'Add Flashcard'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flashcard editor"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label
              htmlFor="fc-front-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Front (Question / Prompt)
            </label>
            <textarea
              id="fc-front-input"
              required
              rows={3}
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder="Enter the question or prompt..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="fc-back-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Back (Answer)
            </label>
            <textarea
              id="fc-back-input"
              required
              rows={4}
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="Enter the answer..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {concepts.length > 0 && (
              <div>
                <label
                  htmlFor="fc-concept-select"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Linked Concept
                </label>
                <select
                  id="fc-concept-select"
                  value={conceptId}
                  onChange={(e) => setConceptId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {concepts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="fc-source-file"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Source File (Optional)
              </label>
              <input
                id="fc-source-file"
                type="text"
                value={sourceFileName}
                onChange={(e) => setSourceFileName(e.target.value)}
                placeholder="e.g. 03-Signals.pdf"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {sourceFileName.trim() && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="fc-source-page"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Page / Slide #
                </label>
                <input
                  id="fc-source-page"
                  type="number"
                  min={1}
                  value={sourcePage}
                  onChange={(e) => setSourcePage(e.target.value)}
                  placeholder="14"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="fc-source-section"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Section Label
                </label>
                <input
                  id="fc-source-section"
                  type="text"
                  value={sourceSection}
                  onChange={(e) => setSourceSection(e.target.value)}
                  placeholder="e.g. Signal Handlers"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!front.trim() || !back.trim()}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {card ? 'Save Flashcard' : 'Add Flashcard'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Add / Edit Quiz Question Modal                                          */
/* -------------------------------------------------------------------------- */

interface QuizEditorModalProps {
  open: boolean;
  question: QuizQuestion | null; // null = add new
  concepts: ConceptNode[];
  onClose: () => void;
  onSave: (draft: Omit<QuizQuestion, 'id'>) => void;
}

export function QuizEditorModal({
  open,
  question,
  concepts,
  onClose,
  onSave,
}: QuizEditorModalProps) {
  const [type, setType] = useState<SelectableQuizType>('mcq');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [correctBoolean, setCorrectBoolean] = useState<boolean>(true);
  const [matchingPairs, setMatchingPairs] = useState<QuizMatchingPair[]>([
    { prompt: '', match: '' },
    { prompt: '', match: '' },
    { prompt: '', match: '' },
  ]);
  const [acceptedAnswersText, setAcceptedAnswersText] = useState('');
  const [rubric, setRubric] = useState('');
  const [explanation, setExplanation] = useState('');
  const [conceptId, setConceptId] = useState('');
  const [starred, setStarred] = useState(false);

  useEffect(() => {
    if (!open) return;
    const mappedType: SelectableQuizType =
      question?.type === 'free-response'
        ? 'long-answer'
        : ((question?.type as SelectableQuizType | undefined) ?? 'mcq');
    setType(mappedType);
    setPrompt(question?.prompt ?? '');
    setOptions(
      question?.options && question.options.length >= 2
        ? [...question.options]
        : ['', '', '', '']
    );
    setCorrectIndex(question?.correctIndex ?? 0);
    setCorrectBoolean(question?.correctBoolean ?? true);
    setMatchingPairs(
      question?.matchingPairs && question.matchingPairs.length >= 2
        ? question.matchingPairs.map((p) => ({ ...p }))
        : [
            { prompt: '', match: '' },
            { prompt: '', match: '' },
            { prompt: '', match: '' },
          ]
    );
    setAcceptedAnswersText((question?.acceptedAnswers ?? []).join(', '));
    setRubric(question?.rubric ?? '');
    setExplanation(question?.explanation ?? '');
    setConceptId(question?.conceptId ?? concepts[0]?.id ?? 'c1');
    setStarred(Boolean(question?.starred));
  }, [open, question, concepts]);

  if (!open) return null;

  const cleanedOptions = options.map((o) => o.trim()).filter(Boolean);
  const cleanedPairs = matchingPairs
    .map((p) => ({ prompt: p.prompt.trim(), match: p.match.trim() }))
    .filter((p) => p.prompt.length > 0 && p.match.length > 0);
  const cleanedAccepted = acceptedAnswersText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const canSave =
    prompt.trim().length > 0 &&
    explanation.trim().length > 0 &&
    (type === 'mcq'
      ? cleanedOptions.length >= 2
      : type === 'matching'
        ? cleanedPairs.length >= 2
        : type === 'fill-blank'
          ? cleanedAccepted.length >= 1
          : true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    const base = {
      prompt: prompt.trim(),
      explanation: explanation.trim(),
      conceptId: conceptId || concepts[0]?.id || 'c1',
      source: question?.source,
      starred: starred || undefined,
    };

    if (type === 'mcq') {
      const safeCorrect = Math.min(Math.max(0, correctIndex), cleanedOptions.length - 1);
      onSave({
        ...base,
        type: 'mcq',
        options: cleanedOptions,
        correctIndex: safeCorrect,
      });
    } else if (type === 'true-false') {
      onSave({
        ...base,
        type: 'true-false',
        correctBoolean,
      });
    } else if (type === 'matching') {
      onSave({
        ...base,
        type: 'matching',
        matchingPairs: cleanedPairs,
      });
    } else if (type === 'fill-blank') {
      onSave({
        ...base,
        type: 'fill-blank',
        prompt: base.prompt.includes('____') ? base.prompt : `${base.prompt} (____)`,
        acceptedAnswers: cleanedAccepted,
        rubric: cleanedAccepted.join(', '),
      });
    } else {
      onSave({
        ...base,
        type,
        rubric: rubric.trim() || explanation.trim(),
        acceptedAnswers: cleanedAccepted.length > 0 ? cleanedAccepted : undefined,
      });
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quiz-editor-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="quiz-editor-title"
            className="font-display text-base font-semibold text-slate-950 dark:text-white"
          >
            {question ? 'Edit Quiz Question' : 'Add Quiz Question'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quiz question editor"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto p-5">
          {/* Question Type Radio Toggle Grid */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Question Type
            </span>
            <div
              role="radiogroup"
              aria-label="Editor question type"
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-3"
            >
              {QUIZ_TYPE_OPTIONS.map((opt) => {
                const active = type === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setType(opt.id)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                        active
                          ? 'border-blue-700 bg-blue-700 dark:border-blue-400 dark:bg-blue-500'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                    </span>
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="quiz-prompt-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {type === 'fill-blank'
                ? 'Statement with ____ Blank'
                : type === 'true-false'
                  ? 'True / False Statement'
                  : 'Question Prompt'}
            </label>
            <textarea
              id="quiz-prompt-input"
              required
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                type === 'fill-blank'
                  ? 'e.g. Raft requires a ____ quorum to elect a leader.'
                  : 'Write the quiz question...'
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {type === 'mcq' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Answer Choices ({options.length} options — select the correct one)
                </span>
                {options.length < 6 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add choice</span>
                  </button>
                )}
              </div>
              {options.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="correct-mcq-option"
                    checked={correctIndex === idx}
                    onChange={() => setCorrectIndex(idx)}
                    aria-label={`Mark option ${idx + 1} as correct`}
                    className="h-4 w-4 text-blue-700 focus:ring-blue-600"
                  />
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) =>
                      setOptions((prev) =>
                        prev.map((v, i) => (i === idx ? e.target.value : v))
                      )
                    }
                    placeholder={`Choice ${idx + 1}`}
                    aria-label={`Choice ${idx + 1}`}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOptions((prev) => prev.filter((_, i) => i !== idx));
                        if (correctIndex >= idx && correctIndex > 0) {
                          setCorrectIndex((c) => c - 1);
                        }
                      }}
                      aria-label={`Remove choice ${idx + 1}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {type === 'true-false' && (
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Correct Answer
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCorrectBoolean(true)}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    correctBoolean
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  True
                </button>
                <button
                  type="button"
                  onClick={() => setCorrectBoolean(false)}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    !correctBoolean
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  False
                </button>
              </div>
            </div>
          )}

          {type === 'matching' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Matching Pairs (Term → Definition)
                </span>
                {matchingPairs.length < 6 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMatchingPairs((prev) => [...prev, { prompt: '', match: '' }])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add pair</span>
                  </button>
                )}
              </div>
              {matchingPairs.map((pair, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input
                    type="text"
                    value={pair.prompt}
                    onChange={(e) =>
                      setMatchingPairs((prev) =>
                        prev.map((p, i) =>
                          i === idx ? { ...p, prompt: e.target.value } : p
                        )
                      )
                    }
                    placeholder={`Term ${idx + 1}`}
                    aria-label={`Matching term ${idx + 1}`}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={pair.match}
                    onChange={(e) =>
                      setMatchingPairs((prev) =>
                        prev.map((p, i) =>
                          i === idx ? { ...p, match: e.target.value } : p
                        )
                      )
                    }
                    placeholder={`Matching definition ${idx + 1}`}
                    aria-label={`Matching definition ${idx + 1}`}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  {matchingPairs.length > 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        setMatchingPairs((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove pair ${idx + 1}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {type === 'fill-blank' && (
            <div>
              <label
                htmlFor="quiz-accepted-answers"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Accepted Answers (comma-separated aliases)
              </label>
              <input
                id="quiz-accepted-answers"
                type="text"
                value={acceptedAnswersText}
                onChange={(e) => setAcceptedAnswersText(e.target.value)}
                placeholder="e.g. Follower, follower state"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          {(type === 'short-answer' || type === 'long-answer') && (
            <div>
              <label
                htmlFor="quiz-rubric-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Grading Rubric (Key Concepts Expected)
              </label>
              <textarea
                id="quiz-rubric-input"
                rows={type === 'long-answer' ? 3 : 2}
                value={rubric}
                onChange={(e) => setRubric(e.target.value)}
                placeholder="Key points required for full credit..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="quiz-explanation-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Explanation
            </label>
            <textarea
              id="quiz-explanation-input"
              required
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="Explain why the answer is correct..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={starred}
              onChange={(e) => setStarred(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
            />
            <Star
              className={`h-3.5 w-3.5 ${
                starred ? 'fill-amber-500 text-amber-500' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>Star / Save question (keep during quiz regeneration)</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSave}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {question ? 'Save Question' : 'Add Question'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Merge Decks / Subdecks Confirmation Modal                               */
/* -------------------------------------------------------------------------- */

export interface MergePromptState {
  mode: 'decks-into-subdecks' | 'subdecks-combine';
  sourceDeckId: string;
  targetDeckId: string; // empty string = pick from dropdown
}

interface MergeConfirmModalProps {
  state: MergePromptState | null;
  decks: StudyDeck[];
  onClose: () => void;
  onConfirm: (
    mode: MergePromptState['mode'],
    sourceDeckId: string,
    targetDeckId: string,
    mergedTitle: string
  ) => void;
}

export function MergeConfirmModal({
  state,
  decks,
  onClose,
  onConfirm,
}: MergeConfirmModalProps) {
  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [mergedTitle, setMergedTitle] = useState('');

  const sourceDeck = state ? decks.find((d) => d.id === state.sourceDeckId) ?? null : null;

  const candidateTargets = state
    ? decks.filter((d) => {
        if (d.id === state.sourceDeckId) return false;
        if (state.mode === 'subdecks-combine') {
          return Boolean(d.parentDeckId);
        }
        return !d.parentDeckId;
      })
    : [];

  useEffect(() => {
    if (!state || !sourceDeck) return;
    const initialTargetId =
      state.targetDeckId || candidateTargets[0]?.id || '';
    setSelectedTargetId(initialTargetId);
    const target = decks.find((d) => d.id === initialTargetId);
    if (state.mode === 'decks-into-subdecks') {
      setMergedTitle(
        target ? `${target.title} & ${sourceDeck.title}` : sourceDeck.title
      );
    } else {
      setMergedTitle(target ? target.title : sourceDeck.title);
    }
  }, [state, sourceDeck?.id]);

  if (!state || !sourceDeck) return null;

  const targetDeck = decks.find((d) => d.id === selectedTargetId) ?? null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTargetId) return;
    onConfirm(state.mode, sourceDeck.id, selectedTargetId, mergedTitle.trim());
    onClose();
  };

  const isSubdeckMerge = state.mode === 'subdecks-combine';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="merge-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <h2
              id="merge-confirm-title"
              className="font-display text-base font-semibold text-slate-950 dark:text-white"
            >
              {isSubdeckMerge ? 'Merge Subdecks?' : 'Merge Decks into Subdecks?'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close merge dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {isSubdeckMerge
              ? `Combine all flashcards, quiz questions, concepts, and source citations from "${sourceDeck.title}" into the target subdeck. Duplicate cards are skipped automatically.`
              : `Combine "${sourceDeck.title}" and the target deck into one parent deck where both original decks become subdecks.`}
          </p>

          <div>
            <label
              htmlFor="merge-target-select"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {isSubdeckMerge ? 'Merge into Subdeck' : 'Merge with Deck'}
            </label>
            <select
              id="merge-target-select"
              value={selectedTargetId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedTargetId(nextId);
                const nextTarget = decks.find((d) => d.id === nextId);
                if (nextTarget) {
                  setMergedTitle(
                    isSubdeckMerge
                      ? nextTarget.title
                      : `${nextTarget.title} & ${sourceDeck.title}`
                  );
                }
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {candidateTargets.length === 0 && (
                <option value="">No eligible target available</option>
              )}
              {candidateTargets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.flashcards.length}c · {d.quiz.length}q)
                </option>
              ))}
            </select>
          </div>

          {targetDeck && (
            <div>
              <label
                htmlFor="merge-result-title"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {isSubdeckMerge ? 'Merged Subdeck Title' : 'Merged Parent Deck Title'}
              </label>
              <input
                id="merge-result-title"
                type="text"
                required
                value={mergedTitle}
                onChange={(e) => setMergedTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedTargetId || !mergedTitle.trim()}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {isSubdeckMerge ? 'Merge Subdecks' : 'Merge Decks'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Copy or Move Flashcard Confirmation Modal                               */
/* -------------------------------------------------------------------------- */

export interface TransferFlashcardState {
  sourceDeckId: string;
  cardId: string;
  targetDeckId: string; // empty string if picked from context menu
  preferredMode?: 'copy' | 'move';
}

interface TransferFlashcardModalProps {
  state: TransferFlashcardState | null;
  decks: StudyDeck[];
  onClose: () => void;
  onTransfer: (
    sourceDeckId: string,
    cardId: string,
    targetDeckId: string,
    mode: 'copy' | 'move'
  ) => void;
}

export function TransferFlashcardModal({
  state,
  decks,
  onClose,
  onTransfer,
}: TransferFlashcardModalProps) {
  const [selectedTargetId, setSelectedTargetId] = useState('');

  const sourceDeck = state
    ? decks.find((d) => d.id === state.sourceDeckId) ?? null
    : null;
  const card = sourceDeck?.flashcards.find((fc) => fc.id === state?.cardId) ?? null;
  const otherDecks = state
    ? decks.filter((d) => d.id !== state.sourceDeckId)
    : [];

  useEffect(() => {
    if (!state) return;
    setSelectedTargetId(state.targetDeckId || otherDecks[0]?.id || '');
  }, [state]);

  if (!state || !sourceDeck || !card) return null;

  const targetDeck = decks.find((d) => d.id === selectedTargetId) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-card-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="transfer-card-title"
            className="font-display text-base font-semibold text-slate-950 dark:text-white"
          >
            Copy or Move Flashcard?
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flashcard transfer dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Flashcard
            </div>
            <div className="mt-1 line-clamp-2 font-medium text-slate-900 dark:text-slate-100">
              {card.front}
            </div>
          </div>

          <div>
            <label
              htmlFor="transfer-target-deck"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Destination Deck or Subdeck
            </label>
            <select
              id="transfer-target-deck"
              value={selectedTargetId}
              onChange={(e) => setSelectedTargetId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {otherDecks.length === 0 && (
                <option value="">No other decks available</option>
              )}
              {otherDecks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.parentDeckId ? '↳ ' : ''}
                  {d.title} ({d.flashcards.length} cards)
                </option>
              ))}
            </select>
          </div>

          {targetDeck && (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Choose whether to keep a copy in <span className="font-semibold">{sourceDeck.title}</span> or move it completely into{' '}
              <span className="font-semibold">{targetDeck.title}</span>.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedTargetId}
              onClick={() => {
                onTransfer(sourceDeck.id, card.id, selectedTargetId, 'copy');
                onClose();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium disabled:opacity-50 ${
                state.preferredMode === 'move'
                  ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  : 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
              }`}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Card</span>
            </button>
            <button
              type="button"
              disabled={!selectedTargetId}
              onClick={() => {
                onTransfer(sourceDeck.id, card.id, selectedTargetId, 'move');
                onClose();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium disabled:opacity-50 ${
                state.preferredMode === 'move'
                  ? 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
                  : 'border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-200'
              }`}
            >
              <MoveRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Move Card</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
