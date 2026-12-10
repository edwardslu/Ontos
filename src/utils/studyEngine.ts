import type {
  DeckSourceFileRef,
  Flashcard,
  MasteryRating,
  QuizQuestion,
  StudyDeck,
} from '../types/quizzedlet.ts';
import {
  resolveItemCitation,
  type RawSourceCitationInput,
} from './sourceCitations.ts';
import {
  normalizeQuizQuestion,
  type RawQuizQuestionInput,
} from './quizTypes.ts';

export const DEFAULT_SOFT_FLASHCARD_LIMIT = 100;
export const MAX_FLASHCARDS = DEFAULT_SOFT_FLASHCARD_LIMIT;
export const MAX_QUIZ_QUESTIONS = 100;
export const MAX_SOURCE_CHARS = 250_000;

export interface ExistingDeckCoverage {
  coveredTopics: string[];
  existingFlashcardPrompts: string[];
  existingQuizPrompts: string[];
  existingSourceFiles: string[];
  existingCardCount: number;
  existingQuizCount: number;
}

export interface BatchPlan {
  batchIndex: number;
  count: number;
  startNumber: number;
  endNumber: number;
}

export interface GenerationBatchStep {
  batchIndex: number;
  totalBatches: number;
  cardCount: number;
  quizCount: number;
  includeConcepts: boolean;
}

export interface RawGeneratedDeckPayload {
  subject?: string;
  sourceSummary?: string;
  flashcards?: Array<{
    front: string;
    back: string;
    conceptId?: string;
    source?: RawSourceCitationInput;
  }>;
  quiz?: RawQuizQuestionInput[];
  concepts?: Array<{ id?: string; label: string; summary: string; tier?: number }>;
  edges?: Array<{ from: string; to: string; relation: string }>;
}

/**
 * Splits large quiz/flashcard generations into chunks of 10-15 items
 * for local 4B models (Gemma 4 E4B / Gemma 3 4B) to prevent JSON schema drift.
 */
export function planLocalBatches(totalItems: number, maxBatchSize = 12): BatchPlan[] {
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const clampedBatch = Math.min(15, Math.max(10, Math.floor(maxBatchSize)));
  if (safeTotal === 0) return [];

  const batches: BatchPlan[] = [];
  let cursor = 1;
  let index = 0;

  while (cursor <= safeTotal) {
    const remaining = safeTotal - cursor + 1;
    const count = Math.min(clampedBatch, remaining);
    batches.push({
      batchIndex: index,
      count,
      startNumber: cursor,
      endNumber: cursor + count - 1,
    });
    cursor += count;
    index += 1;
  }

  return batches;
}

/**
 * Plans multi-batch generation steps for up to 100 flashcards (or unlimited when `allowExtendedFlashcards` is enabled)
 * plus up to 100 quiz questions. Keeps every request within a reliable JSON schema size (10-15 locally, 15-20 on cloud).
 */
export function planGenerationBatches(
  totalCards: number,
  totalQuiz: number,
  maxItemsPerBatch = 15,
  allowExtendedFlashcards = false
): GenerationBatchStep[] {
  const safeTotalCards = Math.max(0, Math.floor(totalCards));
  let remainingCards = allowExtendedFlashcards
    ? safeTotalCards
    : Math.min(MAX_FLASHCARDS, safeTotalCards);
  let remainingQuiz = Math.min(MAX_QUIZ_QUESTIONS, Math.max(0, Math.floor(totalQuiz)));
  const batchCap = Math.min(25, Math.max(5, Math.floor(maxItemsPerBatch)));

  if (remainingCards === 0 && remainingQuiz === 0) return [];

  const rawSteps: Array<{ cardCount: number; quizCount: number }> = [];

  while (remainingCards > 0 || remainingQuiz > 0) {
    let cardsThisBatch = 0;
    let quizThisBatch = 0;

    if (remainingCards > 0 && remainingQuiz > 0) {
      // Split budget proportionally across cards and quiz items in each batch
      const totalRem = remainingCards + remainingQuiz;
      const budget = Math.min(batchCap, totalRem);
      cardsThisBatch = Math.min(
        remainingCards,
        Math.max(1, Math.round((remainingCards / totalRem) * budget))
      );
      quizThisBatch = Math.min(remainingQuiz, budget - cardsThisBatch);
      if (quizThisBatch === 0 && remainingQuiz > 0 && cardsThisBatch > 1) {
        cardsThisBatch -= 1;
        quizThisBatch = 1;
      }
    } else if (remainingCards > 0) {
      cardsThisBatch = Math.min(batchCap, remainingCards);
    } else {
      quizThisBatch = Math.min(batchCap, remainingQuiz);
    }

    rawSteps.push({ cardCount: cardsThisBatch, quizCount: quizThisBatch });
    remainingCards -= cardsThisBatch;
    remainingQuiz -= quizThisBatch;
  }

  return rawSteps.map((step, idx) => ({
    batchIndex: idx,
    totalBatches: rawSteps.length,
    cardCount: step.cardCount,
    quizCount: step.quizCount,
    includeConcepts: idx === 0,
  }));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Coerces an untrusted LLM JSON field into an array of plain objects.
 * Local models using `json_object` mode occasionally emit:
 *  - a single item object `{ front, back }` instead of `[{ front, back }]`
 *  - a keyed dictionary `{ "1": {...}, "2": {...} }`
 *  - a nested wrapper `{ items: [...] }` or `{ questions: [...] }`
 *  - an empty object `{}` or primitive instead of `[]`
 */
function coerceToRecordArray(
  value: unknown,
  singleItemKeys: string[],
  nestedWrapperKeys: string[] = ['items', 'list', 'data', 'results']
): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isPlainObject);
  }
  if (!isPlainObject(value)) {
    return [];
  }

  for (const wrapperKey of nestedWrapperKeys) {
    const nested = value[wrapperKey];
    if (Array.isArray(nested)) {
      return nested.filter(isPlainObject);
    }
  }

  const keys = Object.keys(value);
  if (keys.length === 0) {
    return [];
  }

  // If the object itself has the shape of a single item (e.g. { front, back } or { prompt, options })
  if (singleItemKeys.some((k) => k in value)) {
    return [value];
  }

  // Otherwise unwrap keyed maps like { "1": {...}, "2": {...} }
  const objectValues = Object.values(value).filter(isPlainObject);
  if (objectValues.length > 0) {
    return objectValues;
  }

  return [];
}

function coerceOptionalText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return '';
}

/**
 * Sanitizes any parsed LLM batch response so `flashcards`, `quiz`, `concepts`, and `edges`
 * are guaranteed to be valid arrays and individual fields are safe to iterate/trim.
 * Prevents V8 `TypeError: object is not iterable (cannot read property Symbol(Symbol.iterator))`
 * when local Ollama models drift from array syntax under `json_object` mode.
 */
export function sanitizeGeneratedDeckPayload(raw: unknown): RawGeneratedDeckPayload {
  if (!isPlainObject(raw)) {
    return {
      concepts: [],
      edges: [],
      flashcards: [],
      quiz: [],
    };
  }

  const rawFlashcards = coerceToRecordArray(
    raw.flashcards ?? raw.cards,
    ['front', 'question', 'term'],
    ['flashcards', 'cards', 'items', 'list', 'data']
  );

  const flashcards: NonNullable<RawGeneratedDeckPayload['flashcards']> = [];
  for (const item of rawFlashcards) {
    const front = coerceOptionalText(item.front ?? item.question ?? item.term ?? item.prompt);
    const back = coerceOptionalText(item.back ?? item.answer ?? item.definition ?? item.explanation);
    if (!front) continue;
    flashcards.push({
      front,
      back: back || 'Review linked concept notes.',
      conceptId: coerceOptionalText(item.conceptId) || undefined,
      source: isPlainObject(item.source) ? (item.source as RawSourceCitationInput) : undefined,
    });
  }

  const rawQuiz = coerceToRecordArray(
    raw.quiz ?? raw.questions ?? raw.quizQuestions,
    ['prompt', 'question', 'statement'],
    ['quiz', 'questions', 'items', 'list', 'data']
  );

  const quiz: RawQuizQuestionInput[] = [];
  for (const item of rawQuiz) {
    const prompt = coerceOptionalText(item.prompt ?? item.question ?? item.statement);
    if (!prompt) continue;
    quiz.push({
      ...(item as RawQuizQuestionInput),
      prompt,
      explanation: coerceOptionalText(item.explanation) || undefined,
      rubric: coerceOptionalText(item.rubric) || undefined,
      conceptId: coerceOptionalText(item.conceptId) || undefined,
      source: isPlainObject(item.source) ? (item.source as RawSourceCitationInput) : undefined,
    });
  }

  const rawConcepts = coerceToRecordArray(
    raw.concepts,
    ['label', 'name', 'title'],
    ['concepts', 'nodes', 'items', 'list', 'data']
  );
  const concepts: NonNullable<RawGeneratedDeckPayload['concepts']> = [];
  for (const item of rawConcepts) {
    const label = coerceOptionalText(item.label ?? item.name ?? item.title);
    if (!label) continue;
    const rawTier = Number(item.tier);
    concepts.push({
      id: coerceOptionalText(item.id) || undefined,
      label,
      summary: coerceOptionalText(item.summary ?? item.description) || 'Key study concept.',
      tier: Number.isFinite(rawTier) ? rawTier : undefined,
    });
  }

  const rawEdges = coerceToRecordArray(
    raw.edges,
    ['from', 'source'],
    ['edges', 'links', 'items', 'list', 'data']
  );
  const edges: NonNullable<RawGeneratedDeckPayload['edges']> = [];
  for (const item of rawEdges) {
    const from = coerceOptionalText(item.from ?? item.source);
    const to = coerceOptionalText(item.to ?? item.target);
    if (!from || !to) continue;
    edges.push({
      from,
      to,
      relation: coerceOptionalText(item.relation ?? item.label) || 'relates to',
    });
  }

  return {
    subject: coerceOptionalText(raw.subject) || undefined,
    sourceSummary: coerceOptionalText(raw.sourceSummary) || undefined,
    concepts,
    edges,
    flashcards,
    quiz,
  };
}

/**
 * Merges multiple chunked deck generation responses into a single deduplicated payload.
 */
export function mergeGeneratedPayloads(
  payloads: RawGeneratedDeckPayload[]
): RawGeneratedDeckPayload {
  const sanitizedPayloads = (Array.isArray(payloads) ? payloads : []).map((part) =>
    sanitizeGeneratedDeckPayload(part)
  );
  const firstWithMeta = sanitizedPayloads.find(
    (p) => p.subject || p.sourceSummary || (p.concepts && p.concepts.length > 0)
  ) ?? sanitizedPayloads[0] ?? {};
  const seenCardFronts = new Set<string>();
  const seenQuizPrompts = new Set<string>();

  const flashcards: NonNullable<RawGeneratedDeckPayload['flashcards']> = [];
  const quiz: NonNullable<RawGeneratedDeckPayload['quiz']> = [];

  for (const part of sanitizedPayloads) {
    for (const fc of part.flashcards ?? []) {
      const key = coerceOptionalText(fc.front).toLowerCase();
      if (key && !seenCardFronts.has(key)) {
        seenCardFronts.add(key);
        flashcards.push(fc);
      }
    }
    for (const q of part.quiz ?? []) {
      const key = coerceOptionalText(q.prompt).toLowerCase();
      if (key && !seenQuizPrompts.has(key)) {
        seenQuizPrompts.add(key);
        quiz.push(q);
      }
    }
  }

  return {
    subject: firstWithMeta.subject,
    sourceSummary: firstWithMeta.sourceSummary,
    concepts: firstWithMeta.concepts ?? [],
    edges: firstWithMeta.edges ?? [],
    flashcards,
    quiz,
  };
}

/**
 * Computes how many unique flashcards and quiz items are still missing compared
 * to the user's requested target counts (e.g. if a batch returned 19 instead of 20
 * or cross-batch deduplication removed 1 duplicate, leaving 99 instead of 100).
 */
export function computeGenerationDeficit(
  merged: RawGeneratedDeckPayload,
  targetCards: number,
  targetQuiz: number
): { missingCards: number; missingQuiz: number } {
  const haveCards = Array.isArray(merged.flashcards) ? merged.flashcards.length : 0;
  const haveQuiz = Array.isArray(merged.quiz) ? merged.quiz.length : 0;
  return {
    missingCards: Math.max(0, Math.floor(targetCards) - haveCards),
    missingQuiz: Math.max(0, Math.floor(targetQuiz) - haveQuiz),
  };
}

/**
 * Trims over-delivered flashcards or quiz items to the exact requested targets
 * without dropping concepts or metadata.
 */
export function trimPayloadToTargets(
  merged: RawGeneratedDeckPayload,
  targetCards: number,
  targetQuiz: number
): RawGeneratedDeckPayload {
  const maxCards = Math.max(0, Math.floor(targetCards));
  const maxQuiz = Math.max(0, Math.floor(targetQuiz));
  const safe = sanitizeGeneratedDeckPayload(merged);
  return {
    ...safe,
    flashcards: (safe.flashcards ?? []).slice(0, maxCards),
    quiz: (safe.quiz ?? []).slice(0, maxQuiz),
  };
}

/**
 * Applies SM-2 spaced repetition update to a flashcard after user rating.
 */
export function applySpacedRepetition(
  card: Flashcard,
  rating: MasteryRating,
  nowIso: string = new Date().toISOString()
): Flashcard {
  const qualityMap: Record<MasteryRating, number> = {
    again: 1,
    hard: 3,
    good: 4,
    easy: 5,
  };
  const q = qualityMap[rating];

  let repetitions = card.repetitions;
  let intervalDays = card.intervalDays;
  let easeFactor = card.easeFactor;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(intervalDays * easeFactor);
    }
    repetitions += 1;
  }

  if (rating === 'hard') {
    intervalDays = Math.max(1, Math.round(intervalDays * 0.8));
  } else if (rating === 'easy') {
    intervalDays = Math.max(2, Math.round(intervalDays * 1.3));
  }

  easeFactor = Math.max(
    1.3,
    Number((easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2))
  );

  return {
    ...card,
    easeFactor,
    intervalDays,
    repetitions,
    lastReviewedAt: nowIso,
  };
}

/**
 * Calculates deck mastery percentage (0-100) based on reviewed repetitions.
 */
export function calculateDeckMastery(deck: StudyDeck): {
  masteredCount: number;
  totalCards: number;
  masteryPercent: number;
} {
  const totalCards = deck.flashcards.length;
  if (totalCards === 0) {
    return { masteredCount: 0, totalCards: 0, masteryPercent: 0 };
  }
  const masteredCount = deck.flashcards.filter((c) => c.repetitions >= 2).length;
  const masteryPercent = Math.round((masteredCount / totalCards) * 100);
  return { masteredCount, totalCards, masteryPercent };
}

/**
 * Lightweight client-side JSON repair & extraction fallback for local Ollama 4B models
 * that occasionally wrap JSON in markdown fences or leave trailing commas.
 */
export function repairAndParseJson<T>(rawText: string): { ok: true; data: T } | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Model returned an empty response.' };
  }

  // Strip ```json ... ``` fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  // Locate outermost object or array bounds
  const firstObj = candidate.indexOf('{');
  const firstArr = candidate.indexOf('[');
  let start = -1;
  let end = -1;

  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
    end = candidate.lastIndexOf('}');
  } else if (firstArr !== -1) {
    start = firstArr;
    end = candidate.lastIndexOf(']');
  }

  if (start !== -1 && end > start) {
    candidate = candidate.slice(start, end + 1);
  }

  // Attempt direct parse first
  try {
    return { ok: true, data: JSON.parse(candidate) as T };
  } catch {
    // Repair common local-model quirks: trailing commas before } or ], smart quotes
    const repaired = candidate
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/,\s*([}\]])/g, '$1');

    try {
      return { ok: true, data: JSON.parse(repaired) as T };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? `JSON repair failed: ${err.message}` : 'Unable to parse model JSON output.',
      };
    }
  }
}

/**
 * Evaluates a free-response answer locally when offline (keyword overlap fallback
 * for local Ollama or deterministic scoring preview).
 */
export function scoreLocalFreeResponse(
  answer: string,
  rubric: string
): { scorePct: number; matchedTerms: string[]; missingTerms: string[] } {
  const normalize = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);

  const stopWords = new Set([
    'that', 'this', 'with', 'from', 'into', 'when', 'where', 'which', 'their', 'about',
    'have', 'been', 'will', 'should', 'must', 'because', 'while', 'using', 'used', 'between',
  ]);

  const rubricTerms = Array.from(new Set(normalize(rubric).filter((w) => !stopWords.has(w)))).slice(0, 12);
  if (rubricTerms.length === 0) {
    return { scorePct: answer.trim().length > 15 ? 80 : 0, matchedTerms: [], missingTerms: [] };
  }

  const answerWords = new Set(normalize(answer));
  const matchedTerms = rubricTerms.filter((t) => answerWords.has(t));
  const missingTerms = rubricTerms.filter((t) => !answerWords.has(t));
  const scorePct = Math.round((matchedTerms.length / rubricTerms.length) * 100);

  return { scorePct, matchedTerms, missingTerms };
}

/**
 * Parses streamed Ollama /api/pull NDJSON chunks into percentage progress.
 */
export function parseOllamaPullChunk(ndjsonLine: string): {
  status: string;
  percent: number | null;
  completed?: number;
  total?: number;
} | null {
  const clean = ndjsonLine.trim();
  if (!clean) return null;
  try {
    const parsed = JSON.parse(clean) as {
      status?: string;
      completed?: number;
      total?: number;
    };
    const status = parsed.status ?? 'Downloading';
    if (typeof parsed.completed === 'number' && typeof parsed.total === 'number' && parsed.total > 0) {
      const pct = Math.min(100, Math.max(0, Math.round((parsed.completed / parsed.total) * 100)));
      return { status, percent: pct, completed: parsed.completed, total: parsed.total };
    }
    return { status, percent: status.toLowerCase() === 'success' ? 100 : null };
  } catch {
    return null;
  }
}

export function validateDeckGenerationInput(
  title: string,
  notes: string,
  cardCount = 10,
  quizCount = 10,
  allowExtendedFlashcards = false
): string | null {
  if (!title.trim()) {
    return 'Enter a deck title before generating study material.';
  }
  if (title.trim().length > 120) {
    return 'Deck title must be 120 characters or fewer.';
  }
  if (notes.trim().length < 40) {
    return 'Paste at least 40 characters of notes or upload a PDF, PPTX, DOCX, or text document.';
  }
  if (notes.length > MAX_SOURCE_CHARS) {
    return `Source material exceeds the ${MAX_SOURCE_CHARS.toLocaleString()}-character limit. Remove extra pages or split into two decks.`;
  }
  if (
    !Number.isFinite(cardCount) ||
    cardCount < 0 ||
    (!allowExtendedFlashcards && cardCount > MAX_FLASHCARDS)
  ) {
    return `Flashcards must be between 0 and ${MAX_FLASHCARDS} (or enable "Unlock >100 flashcards").`;
  }
  if (!Number.isFinite(quizCount) || quizCount < 0 || quizCount > MAX_QUIZ_QUESTIONS) {
    return `Quiz questions must be between 0 and ${MAX_QUIZ_QUESTIONS}.`;
  }
  if (cardCount + quizCount < 1) {
    return 'Request at least 1 flashcard or quiz question.';
  }
  return null;
}

export function normalizeGeneratedDeck(
  rawInput: RawGeneratedDeckPayload,
  title: string,
  generatedBy: string,
  sourceFiles: DeckSourceFileRef[] = [],
  preferredMcqOptionCount?: number
): StudyDeck {
  const raw = sanitizeGeneratedDeckPayload(rawInput);
  const deckId = `deck-${Date.now()}`;
  const rawConcepts = raw.concepts && raw.concepts.length > 0
    ? raw.concepts
    : [{ id: 'c1', label: title, summary: 'Core concept extracted from your source documents.', tier: 0 }];

  // Lay out concept nodes cleanly across tiers (3 columns max per tier)
  const tierGroups = new Map<number, number>();
  const concepts = rawConcepts.map((c, idx) => {
    const tier = typeof c.tier === 'number' ? Math.max(0, Math.min(3, c.tier)) : Math.floor(idx / 2);
    const col = tierGroups.get(tier) ?? 0;
    tierGroups.set(tier, col + 1);
    return {
      id: c.id || `c${idx + 1}`,
      label: c.label || `Concept ${idx + 1}`,
      summary: c.summary || 'Key study concept.',
      tier,
      x: 110 + col * 210,
      y: 75 + tier * 115,
    };
  });

  const conceptIdSet = new Set(concepts.map((c) => c.id));
  const fallbackConceptId = concepts[0].id;

  const flashcards: Flashcard[] = (raw.flashcards ?? []).map((fc, idx) => ({
    id: `${deckId}-fc-${idx + 1}`,
    front: fc.front,
    back: fc.back,
    conceptId: fc.conceptId && conceptIdSet.has(fc.conceptId) ? fc.conceptId : fallbackConceptId,
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    source: resolveItemCitation(fc.source, sourceFiles),
  }));

  const quiz: QuizQuestion[] = (raw.quiz ?? []).map((q, idx) =>
    normalizeQuizQuestion(
      q,
      `${deckId}-q-${idx + 1}`,
      fallbackConceptId,
      conceptIdSet,
      sourceFiles,
      preferredMcqOptionCount
    )
  );

  const edges = (raw.edges ?? []).filter((e) => conceptIdSet.has(e.from) && conceptIdSet.has(e.to));

  return {
    id: deckId,
    title: title.trim(),
    subject: raw.subject?.trim() || 'General Study',
    updatedAt: new Date().toISOString().slice(0, 10),
    sourceSummary: raw.sourceSummary?.trim() || 'Generated from uploaded documents and study notes.',
    generatedBy,
    sourceFiles: sourceFiles.length > 0 ? sourceFiles : undefined,
    flashcards,
    quiz,
    concepts,
    edges,
  };
}

/**
 * Extracts a compact, token-budgeted summary of topics, flashcards, quiz prompts, and source files
 * already present in an existing deck so the LLM can generate non-redundant breadth & depth
 * when new files are added.
 */
export function buildExistingCoverageContext(deck: StudyDeck): ExistingDeckCoverage {
  const coveredTopics = deck.concepts
    .slice(0, 30)
    .map((c) => `${c.label}${c.summary ? `: ${c.summary.slice(0, 90)}` : ''}`);

  const existingFlashcardPrompts = deck.flashcards
    .map((fc) => fc.front.trim())
    .filter(Boolean)
    .slice(0, 120);

  const existingQuizPrompts = deck.quiz
    .map((q) => q.prompt.trim())
    .filter(Boolean)
    .slice(0, 80);

  const existingSourceFiles = (deck.sourceFiles ?? []).map((f) => f.fileName);

  return {
    coveredTopics,
    existingFlashcardPrompts,
    existingQuizPrompts,
    existingSourceFiles,
    existingCardCount: deck.flashcards.length,
    existingQuizCount: deck.quiz.length,
  };
}

/**
 * Appends newly generated non-redundant flashcards, quiz questions, concepts, edges, and source files
 * onto an existing deck without overwriting prior spaced-repetition progress.
 */
export function appendGeneratedContentToDeck(
  existingDeck: StudyDeck,
  rawInput: RawGeneratedDeckPayload,
  generatedBy: string,
  newSourceFiles: DeckSourceFileRef[] = [],
  preferredMcqOptionCount?: number
): {
  updatedDeck: StudyDeck;
  addedCards: number;
  addedQuiz: number;
  addedConcepts: number;
} {
  const raw = sanitizeGeneratedDeckPayload(rawInput);
  // Merge sourceFiles (deduplicated by fileId)
  const existingFileIds = new Set((existingDeck.sourceFiles ?? []).map((f) => f.fileId));
  const mergedSourceFiles: DeckSourceFileRef[] = [...(existingDeck.sourceFiles ?? [])];
  for (const sf of newSourceFiles) {
    if (!existingFileIds.has(sf.fileId)) {
      existingFileIds.add(sf.fileId);
      mergedSourceFiles.push(sf);
    }
  }

  // Merge concepts without colliding IDs or duplicate labels
  const existingConceptIds = new Set(existingDeck.concepts.map((c) => c.id));
  const existingConceptLabels = new Map(
    existingDeck.concepts.map((c) => [c.label.trim().toLowerCase(), c.id])
  );
  const conceptIdMap = new Map<string, string>();
  const mergedConcepts = [...existingDeck.concepts];
  let addedConcepts = 0;

  for (const [idx, c] of (raw.concepts ?? []).entries()) {
    const rawId = c.id || `c_exp_${idx + 1}`;
    const labelKey = (c.label || '').trim().toLowerCase();
    if (labelKey && existingConceptLabels.has(labelKey)) {
      conceptIdMap.set(rawId, existingConceptLabels.get(labelKey)!);
      continue;
    }
    let nextId = rawId;
    let suffix = 1;
    while (existingConceptIds.has(nextId)) {
      nextId = `${rawId}_e${suffix++}`;
    }
    existingConceptIds.add(nextId);
    if (labelKey) existingConceptLabels.set(labelKey, nextId);
    conceptIdMap.set(rawId, nextId);
    const tier = typeof c.tier === 'number' ? Math.max(0, Math.min(3, c.tier)) : Math.floor(idx / 2);
    const col = mergedConcepts.filter((mc) => mc.tier === tier).length;
    mergedConcepts.push({
      id: nextId,
      label: c.label || `Topic ${mergedConcepts.length + 1}`,
      summary: c.summary || 'Expanded concept from newly added study files.',
      tier,
      x: 110 + col * 210,
      y: 75 + tier * 115,
    });
    addedConcepts += 1;
  }

  const fallbackConceptId = mergedConcepts[0]?.id ?? 'c1';
  const resolveConceptId = (rawId?: string) => {
    if (!rawId) return fallbackConceptId;
    const mapped = conceptIdMap.get(rawId);
    if (mapped && existingConceptIds.has(mapped)) return mapped;
    if (existingConceptIds.has(rawId)) return rawId;
    return fallbackConceptId;
  };

  // Merge edges
  const existingEdgeKeys = new Set(
    existingDeck.edges.map((e) => `${e.from}->${e.to}:${e.relation}`)
  );
  const mergedEdges = [...existingDeck.edges];
  for (const e of raw.edges ?? []) {
    const from = resolveConceptId(e.from);
    const to = resolveConceptId(e.to);
    const key = `${from}->${to}:${e.relation}`;
    if (from !== to && !existingEdgeKeys.has(key)) {
      existingEdgeKeys.add(key);
      mergedEdges.push({ from, to, relation: e.relation });
    }
  }

  // Append deduplicated flashcards
  const stamp = Date.now();
  const seenFronts = new Set(
    existingDeck.flashcards.map((fc) => fc.front.trim().toLowerCase())
  );
  const appendedFlashcards: Flashcard[] = [];
  for (const [idx, fc] of (raw.flashcards ?? []).entries()) {
    const key = fc.front.trim().toLowerCase();
    if (!key || seenFronts.has(key)) continue;
    seenFronts.add(key);
    appendedFlashcards.push({
      id: `${existingDeck.id}-fc-exp-${stamp}-${idx + 1}`,
      front: fc.front.trim(),
      back: fc.back.trim(),
      conceptId: resolveConceptId(fc.conceptId),
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      source: resolveItemCitation(fc.source, mergedSourceFiles),
    });
  }

  // Append deduplicated quiz items
  const seenQuizPrompts = new Set(
    existingDeck.quiz.map((q) => q.prompt.trim().toLowerCase())
  );
  const appendedQuiz: QuizQuestion[] = [];
  for (const [idx, q] of (raw.quiz ?? []).entries()) {
    const key = (q.prompt ?? '').trim().toLowerCase();
    if (!key || seenQuizPrompts.has(key)) continue;
    seenQuizPrompts.add(key);
    appendedQuiz.push(
      normalizeQuizQuestion(
        { ...q, conceptId: resolveConceptId(q.conceptId) },
        `${existingDeck.id}-q-exp-${stamp}-${idx + 1}`,
        fallbackConceptId,
        existingConceptIds,
        mergedSourceFiles,
        preferredMcqOptionCount
      )
    );
  }

  const nextSummary =
    newSourceFiles.length > 0
      ? `${existingDeck.sourceSummary} Expanded with ${newSourceFiles.map((f) => f.fileName).join(', ')}.`
      : raw.sourceSummary?.trim()
        ? `${existingDeck.sourceSummary} ${raw.sourceSummary.trim()}`
        : existingDeck.sourceSummary;

  return {
    updatedDeck: {
      ...existingDeck,
      updatedAt: new Date().toISOString().slice(0, 10),
      sourceSummary: nextSummary,
      generatedBy: generatedBy || existingDeck.generatedBy,
      sourceFiles: mergedSourceFiles.length > 0 ? mergedSourceFiles : undefined,
      flashcards: [...existingDeck.flashcards, ...appendedFlashcards],
      quiz: [...existingDeck.quiz, ...appendedQuiz],
      concepts: mergedConcepts,
      edges: mergedEdges,
    },
    addedCards: appendedFlashcards.length,
    addedQuiz: appendedQuiz.length,
    addedConcepts,
  };
}
