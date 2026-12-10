import type {
  DeckSourceFileRef,
  QuizGenerationConfig,
  QuizMatchingPair,
  QuizQuestion,
  QuizQuestionType,
  SelectableQuizType,
  StudyDeck,
} from '../types/quizzedlet.ts';
import {
  resolveItemCitation,
  type RawSourceCitationInput,
} from './sourceCitations.ts';

export interface QuizTypeOptionMeta {
  id: SelectableQuizType;
  label: string;
  shortLabel: string;
  description: string;
}

export const QUIZ_TYPE_OPTIONS: QuizTypeOptionMeta[] = [
  {
    id: 'mcq',
    label: 'Multiple Choice',
    shortLabel: 'MCQ',
    description: 'Single-best answer with configurable choice count',
  },
  {
    id: 'true-false',
    label: 'True / False',
    shortLabel: 'True/False',
    description: 'Fast conceptual verification statements',
  },
  {
    id: 'short-answer',
    label: 'Short Answer',
    shortLabel: 'Short',
    description: 'Concise 1–2 sentence recall graded on key terms',
  },
  {
    id: 'long-answer',
    label: 'Long Answer',
    shortLabel: 'Long',
    description: 'Deep synthesis & explanation with rubric scoring',
  },
  {
    id: 'matching',
    label: 'Matching',
    shortLabel: 'Matching',
    description: 'Pair related terms, mechanisms, or definitions',
  },
  {
    id: 'fill-blank',
    label: 'Fill in the Blank',
    shortLabel: 'Fill Blank',
    description: 'Complete key terms inside contextual statements',
  },
];

export const MCQ_OPTION_COUNTS = [3, 4, 5, 6] as const;

export const DEFAULT_QUIZ_CONFIG: QuizGenerationConfig = {
  types: ['mcq', 'true-false', 'short-answer'],
  mcqOptionCount: 4,
};

const VALID_SELECTABLE_TYPES = new Set<SelectableQuizType>(
  QUIZ_TYPE_OPTIONS.map((t) => t.id)
);

export function normalizeQuizConfig(
  input?: Partial<QuizGenerationConfig> | null
): QuizGenerationConfig {
  const rawTypes = Array.isArray(input?.types) ? input.types : [];
  const filtered = Array.from(
    new Set(
      rawTypes.filter((t): t is SelectableQuizType =>
        VALID_SELECTABLE_TYPES.has(t as SelectableQuizType)
      )
    )
  );
  const types: SelectableQuizType[] =
    filtered.length > 0 ? filtered : [...DEFAULT_QUIZ_CONFIG.types];

  const rawChoices = Number(input?.mcqOptionCount);
  const mcqOptionCount = Number.isFinite(rawChoices)
    ? Math.min(6, Math.max(3, Math.round(rawChoices)))
    : DEFAULT_QUIZ_CONFIG.mcqOptionCount;

  return { types, mcqOptionCount };
}

/**
 * Toggles a question type in a selection list while ensuring at least one type remains enabled.
 */
export function toggleQuizTypeSelection(
  current: SelectableQuizType[],
  target: SelectableQuizType
): SelectableQuizType[] {
  const exists = current.includes(target);
  if (exists) {
    if (current.length <= 1) return current;
    return current.filter((t) => t !== target);
  }
  return [...current, target];
}

export function getQuizTypeLabel(type: QuizQuestionType): string {
  switch (type) {
    case 'mcq':
      return 'Multiple Choice';
    case 'true-false':
      return 'True / False';
    case 'short-answer':
      return 'Short Answer';
    case 'long-answer':
      return 'Long Answer';
    case 'matching':
      return 'Matching';
    case 'fill-blank':
      return 'Fill in the Blank';
    case 'free-response':
      return 'Long Answer';
    default:
      return 'Quiz Question';
  }
}

/**
 * Builds precise, backend-agnostic instructions for Gemini and Local Ollama so generated
 * quiz questions strictly follow the user's selected question types and MCQ option count.
 */
export function buildQuizTypePromptInstructions(
  quizCount: number,
  rawConfig?: Partial<QuizGenerationConfig> | null
): string {
  if (quizCount <= 0) {
    return 'Return an empty quiz array [].';
  }

  const config = normalizeQuizConfig(rawConfig);
  const typeSpecs: string[] = [];

  for (const t of config.types) {
    switch (t) {
      case 'mcq':
        typeSpecs.push(
          `"mcq" (EXACTLY ${config.mcqOptionCount} distinct, plausible options in "options", integer "correctIndex" in 0..${config.mcqOptionCount - 1}, and concise "explanation")`
        );
        break;
      case 'true-false':
        typeSpecs.push(
          `"true-false" (a clear declarative statement in "prompt", boolean "correctBoolean" true or false, and concise "explanation")`
        );
        break;
      case 'short-answer':
        typeSpecs.push(
          `"short-answer" (concise 1-2 sentence question in "prompt", key-point "rubric", optional short expected answers in "acceptedAnswers", and "explanation")`
        );
        break;
      case 'long-answer':
        typeSpecs.push(
          `"long-answer" (deeper analytical/synthesis question in "prompt", detailed multi-point "rubric", and "explanation")`
        );
        break;
      case 'matching':
        typeSpecs.push(
          `"matching" (instruction in "prompt" like "Match each term to its definition", array "matchingPairs" of 3 to 5 { "prompt": string, "match": string } distinct pairs, and "explanation")`
        );
        break;
      case 'fill-blank':
        typeSpecs.push(
          `"fill-blank" (sentence in "prompt" containing "____" for the missing key term, array "acceptedAnswers" with 1-3 exact valid answers/aliases, and "explanation")`
        );
        break;
    }
  }

  const allowedList = config.types.map((t) => `"${t}"`).join(', ');
  const distributionNote =
    config.types.length > 1
      ? `Distribute the ${quizCount} quiz questions across ONLY these allowed types: ${allowedList}.`
      : `Every single one of the ${quizCount} quiz questions MUST have type ${allowedList}.`;

  return `${distributionNote} Follow these exact schemas per type: ${typeSpecs.join('; ')}.`;
}

export interface RawQuizQuestionInput {
  type?: string;
  prompt?: string;
  options?: string[];
  correctIndex?: number;
  correctOptionIndex?: number;
  correctBoolean?: boolean;
  matchingPairs?: Array<{ prompt?: string; match?: string }>;
  acceptedAnswers?: string[];
  rubric?: string;
  explanation?: string;
  conceptId?: string;
  source?: RawSourceCitationInput;
  starred?: boolean;
}

function canonicalizeQuizType(rawType?: string): QuizQuestionType {
  const cleaned = (rawType ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (cleaned === 'mcq' || cleaned === 'multiple-choice') return 'mcq';
  if (cleaned === 'true-false' || cleaned === 'tf' || cleaned === 'boolean') return 'true-false';
  if (cleaned === 'short-answer' || cleaned === 'short') return 'short-answer';
  if (cleaned === 'long-answer' || cleaned === 'long' || cleaned === 'essay') return 'long-answer';
  if (cleaned === 'matching' || cleaned === 'match') return 'matching';
  if (cleaned === 'fill-blank' || cleaned === 'fill-in-the-blank' || cleaned === 'cloze') {
    return 'fill-blank';
  }
  if (cleaned === 'free-response') return 'long-answer';
  return 'mcq';
}

function coerceStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    const clean = value.trim();
    return clean ? [clean] : [];
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>)
      .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
      .filter(Boolean);
  }
  return [];
}

function coerceMatchingPairs(value: unknown): QuizMatchingPair[] {
  if (Array.isArray(value)) {
    return value
      .map((p) => {
        if (!p || typeof p !== 'object') return { prompt: '', match: '' };
        const rec = p as Record<string, unknown>;
        return {
          prompt: String(rec.prompt ?? rec.term ?? rec.left ?? '').trim(),
          match: String(rec.match ?? rec.definition ?? rec.right ?? '').trim(),
        };
      })
      .filter((p) => p.prompt.length > 0 && p.match.length > 0)
      .slice(0, 6);
  }
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    // Single pair object { prompt, match }
    if ('prompt' in rec && 'match' in rec) {
      const prompt = String(rec.prompt ?? '').trim();
      const match = String(rec.match ?? '').trim();
      return prompt && match ? [{ prompt, match }] : [];
    }
    // Keyed dictionary: either { "Term": "Definition" } or { "1": { prompt, match } }
    const pairs: QuizMatchingPair[] = [];
    for (const [key, val] of Object.entries(rec)) {
      if (typeof val === 'string' && key.trim() && val.trim()) {
        pairs.push({ prompt: key.trim(), match: val.trim() });
      } else if (val && typeof val === 'object') {
        const inner = val as Record<string, unknown>;
        const prompt = String(inner.prompt ?? inner.term ?? inner.left ?? '').trim();
        const match = String(inner.match ?? inner.definition ?? inner.right ?? '').trim();
        if (prompt && match) pairs.push({ prompt, match });
      }
    }
    return pairs.slice(0, 6);
  }
  return [];
}

export function normalizeQuizQuestion(
  q: RawQuizQuestionInput,
  id: string,
  fallbackConceptId: string,
  conceptIdSet: Set<string>,
  sourceFiles: DeckSourceFileRef[] = [],
  preferredMcqOptionCount?: number
): QuizQuestion {
  const safeQ = q && typeof q === 'object' ? q : {};
  const resolvedType = canonicalizeQuizType(safeQ.type);
  const prompt = String(safeQ.prompt ?? '').trim() || 'Review question';
  const explanation = String(safeQ.explanation ?? '').trim() || 'Review the linked study concept.';
  const conceptId =
    safeQ.conceptId && conceptIdSet.has(safeQ.conceptId) ? safeQ.conceptId : fallbackConceptId;
  const source = resolveItemCitation(safeQ.source, sourceFiles);
  const starred = Boolean(safeQ.starred);
  const acceptedList = coerceStringList(safeQ.acceptedAnswers);

  // 1. True / False
  if (resolvedType === 'true-false') {
    let correctBoolean = true;
    if (typeof safeQ.correctBoolean === 'boolean') {
      correctBoolean = safeQ.correctBoolean;
    } else if (typeof safeQ.correctIndex === 'number') {
      correctBoolean = safeQ.correctIndex === 0;
    } else if (acceptedList.length > 0) {
      correctBoolean = acceptedList[0].trim().toLowerCase() !== 'false';
    }
    return {
      id,
      type: 'true-false',
      prompt,
      correctBoolean,
      explanation,
      conceptId,
      source,
      starred: starred || undefined,
    };
  }

  // 2. Matching
  if (resolvedType === 'matching') {
    const validPairs = coerceMatchingPairs(safeQ.matchingPairs);

    if (validPairs.length >= 2) {
      return {
        id,
        type: 'matching',
        prompt,
        matchingPairs: validPairs,
        explanation,
        conceptId,
        source,
        starred: starred || undefined,
      };
    }
    // Fallback cleanly to short-answer if local model omitted pairs
    return {
      id,
      type: 'short-answer',
      prompt,
      rubric: String(safeQ.rubric ?? '').trim() || explanation,
      explanation,
      conceptId,
      source,
      starred: starred || undefined,
    };
  }

  // 3. Fill in the Blank
  if (resolvedType === 'fill-blank') {
    const rubricText = String(safeQ.rubric ?? '').trim();
    const fallbackAccepted =
      acceptedList.length > 0
        ? acceptedList
        : rubricText
          ? [rubricText]
          : ['Review explanation'];

    return {
      id,
      type: 'fill-blank',
      prompt: prompt.includes('____') ? prompt : `${prompt} (Fill in: ____)`,
      acceptedAnswers: fallbackAccepted,
      rubric: rubricText || fallbackAccepted.join(', '),
      explanation,
      conceptId,
      source,
      starred: starred || undefined,
    };
  }

  // 4. Short Answer / Long Answer
  if (resolvedType === 'short-answer' || resolvedType === 'long-answer') {
    return {
      id,
      type: resolvedType,
      prompt,
      rubric: String(safeQ.rubric ?? '').trim() || explanation,
      acceptedAnswers: acceptedList.length > 0 ? acceptedList : undefined,
      explanation,
      conceptId,
      source,
      starred: starred || undefined,
    };
  }

  // 5. Multiple Choice (default when options >= 2)
  const rawOptions = coerceStringList(safeQ.options);

  if (rawOptions.length >= 2) {
    const rawIdx =
      typeof safeQ.correctIndex === 'number'
        ? safeQ.correctIndex
        : typeof safeQ.correctOptionIndex === 'number'
          ? safeQ.correctOptionIndex
          : 0;
    let options = rawOptions;
    let correctIndex = Math.min(Math.max(0, Math.round(rawIdx)), options.length - 1);

    // If model produced extra options beyond requested count, trim distractors while preserving the correct option
    if (
      typeof preferredMcqOptionCount === 'number' &&
      preferredMcqOptionCount >= 3 &&
      preferredMcqOptionCount <= 6 &&
      options.length > preferredMcqOptionCount
    ) {
      const correctText = options[correctIndex];
      const distractors = options.filter((_, idx) => idx !== correctIndex);
      const keptDistractors = distractors.slice(0, preferredMcqOptionCount - 1);
      const insertAt = Math.min(correctIndex, keptDistractors.length);
      options = [
        ...keptDistractors.slice(0, insertAt),
        correctText,
        ...keptDistractors.slice(insertAt),
      ];
      correctIndex = insertAt;
    }

    return {
      id,
      type: 'mcq',
      prompt,
      options,
      correctIndex,
      explanation,
      conceptId,
      source,
      starred: starred || undefined,
    };
  }

  // Fallback to short-answer if MCQ had no options
  return {
    id,
    type: 'short-answer',
    prompt,
    rubric: q.rubric?.trim() || explanation,
    explanation,
    conceptId,
    source,
    starred: starred || undefined,
  };
}

/**
 * Deterministic shuffle for matching right-side answers seeded by question ID so choices
 * remain stable across renders and aren't identically aligned with left-side prompts.
 */
export function getShuffledMatchingChoices(
  questionId: string,
  pairs: QuizMatchingPair[]
): string[] {
  const items = pairs.map((p) => p.match);
  if (items.length <= 1) return items;

  let hash = 2166136261;
  for (let i = 0; i < questionId.length; i++) {
    hash ^= questionId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const j = Math.abs(hash) % (i + 1);
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }

  // Ensure it's not identical to original order when > 1 unique items
  const identical = result.every((val, idx) => val === items[idx]);
  if (identical && result.length >= 2) {
    const first = result.shift()!;
    result.push(first);
  }
  return result;
}

export function scoreMatchingQuestion(
  pairs: QuizMatchingPair[],
  selections: Record<number, string>
): { correctCount: number; totalCount: number; scorePct: number } {
  const totalCount = pairs.length;
  if (totalCount === 0) {
    return { correctCount: 0, totalCount: 0, scorePct: 0 };
  }
  let correctCount = 0;
  for (let i = 0; i < totalCount; i++) {
    const chosen = (selections[i] ?? '').trim().toLowerCase();
    const expected = pairs[i].match.trim().toLowerCase();
    if (chosen && chosen === expected) {
      correctCount += 1;
    }
  }
  return {
    correctCount,
    totalCount,
    scorePct: Math.round((correctCount / totalCount) * 100),
  };
}

export function scoreFillBlankQuestion(
  userAnswer: string,
  acceptedAnswers: string[]
): { isCorrect: boolean; matchedAnswer: string | null } {
  const clean = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
      .replace(/\s+/g, ' ');

  const normalizedUser = clean(userAnswer);
  if (!normalizedUser) {
    return { isCorrect: false, matchedAnswer: null };
  }

  for (const candidate of acceptedAnswers) {
    const normCand = clean(candidate);
    if (normCand && normalizedUser === normCand) {
      return { isCorrect: true, matchedAnswer: candidate };
    }
  }

  return { isCorrect: false, matchedAnswer: null };
}

/**
 * Replaces unstarred quiz questions with freshly regenerated questions while preserving
 * all starred/saved questions untouched and deduplicating prompts.
 */
export function mergeRegeneratedQuiz(
  existingQuiz: QuizQuestion[],
  freshQuiz: QuizQuestion[]
): {
  mergedQuiz: QuizQuestion[];
  keptStarredCount: number;
  addedCount: number;
} {
  const keptStarred = existingQuiz.filter((q) => Boolean(q.starred));
  const seenPrompts = new Set(
    keptStarred.map((q) => q.prompt.trim().toLowerCase())
  );

  const uniqueFresh: QuizQuestion[] = [];
  for (const q of freshQuiz) {
    const key = q.prompt.trim().toLowerCase();
    if (!key || seenPrompts.has(key)) continue;
    seenPrompts.add(key);
    uniqueFresh.push({ ...q, starred: undefined });
  }

  return {
    mergedQuiz: [...keptStarred, ...uniqueFresh],
    keptStarredCount: keptStarred.length,
    addedCount: uniqueFresh.length,
  };
}

/**
 * Builds rich grounded study material from an existing deck (source excerpts, flashcards,
 * concepts, and summary) so users can regenerate quizzes anytime without re-uploading files.
 */
export function buildDeckQuizRegenerationContext(
  deck: StudyDeck,
  focusInstruction?: string
): string {
  const sections: string[] = [];

  sections.push(`Deck Title: ${deck.title}`);
  if (deck.subject) sections.push(`Subject: ${deck.subject}`);
  if (deck.sourceSummary) sections.push(`Summary: ${deck.sourceSummary}`);

  if (focusInstruction?.trim()) {
    sections.push(`User Focus Directive: ${focusInstruction.trim()}`);
  }

  if (deck.concepts.length > 0) {
    sections.push(
      `Key Concepts:\n${deck.concepts
        .map((c) => `- ${c.label}: ${c.summary}`)
        .join('\n')}`
    );
  }

  if (deck.flashcards.length > 0) {
    sections.push(
      `Deck Study Material (Flashcards):\n${deck.flashcards
        .map((fc, idx) => {
          const cite = fc.source
            ? ` [fileId: ${fc.source.fileId}, fileName: ${fc.source.fileName}${
                fc.source.pageOrSlideNumber ? `, page: ${fc.source.pageOrSlideNumber}` : ''
              }]`
            : '';
          return `${idx + 1}. Q: ${fc.front}\n   A: ${fc.back}${cite}`;
        })
        .join('\n')}`
    );
  }

  const excerpts = (deck.sourceFiles ?? [])
    .filter((sf) => sf.fallbackExcerpt && sf.fallbackExcerpt.trim().length > 0)
    .map(
      (sf) =>
        `=== Source File: ${sf.fileName} [fileId: ${sf.fileId}] ===\n${sf.fallbackExcerpt}`
    );

  if (excerpts.length > 0) {
    sections.push(excerpts.join('\n\n'));
  }

  const combined = sections.join('\n\n');
  if (combined.length >= 40) return combined;
  return `${combined}\n\nGenerate comprehensive academic review questions covering the principles, definitions, mechanisms, and applications of ${deck.title}.`;
}
