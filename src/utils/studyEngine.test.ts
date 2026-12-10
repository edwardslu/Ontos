import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendGeneratedContentToDeck,
  applySpacedRepetition,
  buildExistingCoverageContext,
  calculateDeckMastery,
  mergeGeneratedPayloads,
  normalizeGeneratedDeck,
  parseOllamaPullChunk,
  planGenerationBatches,
  planLocalBatches,
  repairAndParseJson,
  sanitizeGeneratedDeckPayload,
  scoreLocalFreeResponse,
  validateDeckGenerationInput,
  type RawGeneratedDeckPayload,
} from './studyEngine.ts';
import type { Flashcard, StudyDeck } from '../types/quizzedlet.ts';

test('planLocalBatches chunks large quiz counts into 10-15 item batches', () => {
  const batches = planLocalBatches(100, 12);
  assert.equal(batches.length, 9);
  assert.equal(
    batches.reduce((sum, b) => sum + b.count, 0),
    100
  );

  // Clamps out-of-range batch sizes into [10, 15]
  const clampedLow = planLocalBatches(20, 4);
  assert.deepEqual(
    clampedLow.map((b) => b.count),
    [10, 10]
  );

  const clampedHigh = planLocalBatches(30, 50);
  assert.deepEqual(
    clampedHigh.map((b) => b.count),
    [15, 15]
  );
});

test('planGenerationBatches plans 100 quiz questions and merges batches without duplicates', () => {
  const steps = planGenerationBatches(20, 100, 15);
  assert.equal(steps.length, 8);
  assert.equal(steps[0].includeConcepts, true);
  assert.equal(steps[1].includeConcepts, false);
  assert.equal(
    steps.reduce((sum, s) => sum + s.cardCount, 0),
    20
  );
  assert.equal(
    steps.reduce((sum, s) => sum + s.quizCount, 0),
    100
  );

  const merged = mergeGeneratedPayloads([
    {
      subject: 'Networking',
      sourceSummary: 'TCP notes',
      concepts: [{ id: 'c1', label: 'TCP', summary: 'Transport', tier: 0 }],
      edges: [],
      flashcards: [{ front: 'What is cwnd?', back: 'Congestion window', conceptId: 'c1' }],
      quiz: [{ type: 'mcq', prompt: 'Q1?', options: ['A', 'B'], correctIndex: 0, explanation: 'Exp', conceptId: 'c1' }],
    },
    {
      flashcards: [
        { front: 'What is cwnd?', back: 'Duplicate ignored', conceptId: 'c1' },
        { front: 'What is rwnd?', back: 'Receive window', conceptId: 'c1' },
      ],
      quiz: [{ type: 'mcq', prompt: 'Q2?', options: ['C', 'D'], correctIndex: 1, explanation: 'Exp2', conceptId: 'c1' }],
    },
  ]);

  assert.equal(merged.flashcards?.length, 2);
  assert.equal(merged.quiz?.length, 2);
});

test('applySpacedRepetition advances interval on good/easy and resets on again', () => {
  const baseCard: Flashcard = {
    id: 'fc-1',
    front: 'What is Raft?',
    back: 'A consensus algorithm.',
    conceptId: 'c1',
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
  };

  const firstGood = applySpacedRepetition(baseCard, 'good', '2026-12-09T00:00:00Z');
  assert.equal(firstGood.repetitions, 1);
  assert.equal(firstGood.intervalDays, 1);

  const secondGood = applySpacedRepetition(firstGood, 'good', '2026-12-10T00:00:00Z');
  assert.equal(secondGood.repetitions, 2);
  assert.equal(secondGood.intervalDays, 6);

  const failed = applySpacedRepetition(secondGood, 'again', '2026-12-16T00:00:00Z');
  assert.equal(failed.repetitions, 0);
  assert.equal(failed.intervalDays, 1);
});

test('repairAndParseJson recovers fenced JSON with trailing commas from local 4B models', () => {
  const noisy = `Here is your deck:
\`\`\`json
{
  "subject": "Biology",
  "flashcards": [
    {"front": "ATP", "back": "Cellular energy currency",},
  ],
}
\`\`\``;

  const result = repairAndParseJson<{ subject: string; flashcards: Array<{ front: string }> }>(noisy);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.subject, 'Biology');
    assert.equal(result.data.flashcards.length, 1);
  }

  const invalid = repairAndParseJson('totally broken output');
  assert.equal(invalid.ok, false);
});

test('parseOllamaPullChunk extracts download percentage from NDJSON', () => {
  const mid = parseOllamaPullChunk('{"status":"pulling digest","completed":250,"total":1000}');
  assert.deepEqual(mid, { status: 'pulling digest', percent: 25, completed: 250, total: 1000 });

  const done = parseOllamaPullChunk('{"status":"success"}');
  assert.deepEqual(done, { status: 'success', percent: 100 });
});

test('calculateDeckMastery and validateDeckGenerationInput allow up to 100 cards/questions', () => {
  const deck: StudyDeck = {
    id: 'd1',
    title: 'Test',
    subject: 'CS',
    updatedAt: '2026-12-09',
    sourceSummary: 'Summary',
    generatedBy: 'Gemini',
    flashcards: [
      { id: '1', front: 'A', back: 'B', conceptId: 'c1', easeFactor: 2.5, intervalDays: 6, repetitions: 2 },
      { id: '2', front: 'C', back: 'D', conceptId: 'c1', easeFactor: 2.5, intervalDays: 1, repetitions: 1 },
    ],
    quiz: [],
    concepts: [],
    edges: [],
  };

  assert.deepEqual(calculateDeckMastery(deck), {
    masteredCount: 1,
    totalCards: 2,
    masteryPercent: 50,
  });

  const validNotes =
    'Distributed consensus protocols guarantee safety even under network partitions and crash faults.';
  assert.ok(validateDeckGenerationInput('', validNotes, 10, 10) !== null);
  assert.ok(validateDeckGenerationInput('Valid Title', 'too short', 10, 10) !== null);
  assert.ok(validateDeckGenerationInput('Valid Title', validNotes, 0, 0) !== null);
  assert.ok(validateDeckGenerationInput('Valid Title', validNotes, 0, 101) !== null);
  assert.equal(validateDeckGenerationInput('Valid Title', validNotes, 0, 100), null);
  assert.equal(validateDeckGenerationInput('Valid Title', validNotes, 100, 100), null);
});

test('scoreLocalFreeResponse calculates rubric term coverage', () => {
  const res = scoreLocalFreeResponse(
    'Raft elects a leader via majority quorum votes and replicates log entries sequentially.',
    'leader election quorum majority log replication'
  );
  assert.ok(res.scorePct >= 60);
  assert.ok(res.matchedTerms.includes('leader'));
});

test('planGenerationBatches and validateDeckGenerationInput support >100 flashcards when unlocked', () => {
  const validNotes =
    'Comprehensive systems programming lecture notes covering processes, signals, scheduling, virtual memory, and file systems.';

  // Locked by default at 100
  assert.ok(validateDeckGenerationInput('OS Final', validNotes, 140, 20, false) !== null);
  const clamped = planGenerationBatches(140, 0, 20, false);
  assert.equal(clamped.reduce((sum, s) => sum + s.cardCount, 0), 100);

  // Unlocked allows >100 flashcards across clean batches
  assert.equal(validateDeckGenerationInput('OS Final', validNotes, 140, 20, true), null);
  const extended = planGenerationBatches(140, 20, 20, true);
  assert.equal(extended.reduce((sum, s) => sum + s.cardCount, 0), 140);
  assert.equal(extended.reduce((sum, s) => sum + s.quizCount, 0), 20);
  assert.equal(extended.length, 8);
});

test('buildExistingCoverageContext and appendGeneratedContentToDeck expand decks without redundancy or SRS loss', () => {
  const existingDeck: StudyDeck = {
    id: 'd-os',
    title: 'Operating Systems',
    subject: 'CS',
    updatedAt: '2026-12-01',
    sourceSummary: 'Lecture 1',
    generatedBy: 'Gemini',
    sourceFiles: [
      { fileId: 'f1', fileName: 'lec1.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 10 },
    ],
    concepts: [{ id: 'c1', label: 'Processes', summary: 'Fork and exec', tier: 0, x: 110, y: 75 }],
    edges: [],
    flashcards: [
      { id: 'fc-1', front: 'What does fork() do?', back: 'Clones process', conceptId: 'c1', easeFactor: 2.6, intervalDays: 6, repetitions: 2 },
    ],
    quiz: [
      { id: 'q-1', type: 'mcq', prompt: 'Which syscall creates a child process?', options: ['fork', 'open'], correctIndex: 0, explanation: 'fork', conceptId: 'c1' },
    ],
  };

  const coverage = buildExistingCoverageContext(existingDeck);
  assert.equal(coverage.existingCardCount, 1);
  assert.deepEqual(coverage.existingSourceFiles, ['lec1.pdf']);
  assert.ok(coverage.coveredTopics[0].includes('Processes'));

  const { updatedDeck, addedCards, addedQuiz, addedConcepts } = appendGeneratedContentToDeck(
    existingDeck,
    {
      concepts: [
        { id: 'c1', label: 'Processes', summary: 'Duplicate label', tier: 0 },
        { id: 'c2', label: 'Virtual Memory', summary: 'Paging and TLB', tier: 1 },
      ],
      edges: [{ from: 'c1', to: 'c2', relation: 'uses' }],
      flashcards: [
        { front: 'What does fork() do?', back: 'Duplicate ignored', conceptId: 'c1' },
        { front: 'What is a TLB?', back: 'Translation Lookaside Buffer caches page table entries.', conceptId: 'c2' },
      ],
      quiz: [
        { type: 'mcq', prompt: 'Which syscall creates a child process?', options: ['fork', 'exec'], correctIndex: 0, explanation: 'dup', conceptId: 'c1' },
        { type: 'mcq', prompt: 'What happens on a TLB miss?', options: ['Page table walk', 'Reboot'], correctIndex: 0, explanation: 'Walks page table.', conceptId: 'c2' },
      ],
    },
    'Gemini 4 Hydrogen',
    [{ fileId: 'f2', fileName: 'lec2-vm.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 14 }]
  );

  assert.equal(addedCards, 1);
  assert.equal(addedQuiz, 1);
  assert.equal(addedConcepts, 1);
  assert.equal(updatedDeck.flashcards.length, 2);
  // Original SRS progress preserved
  assert.equal(updatedDeck.flashcards[0].repetitions, 2);
  assert.equal(updatedDeck.flashcards[0].intervalDays, 6);
  assert.equal(updatedDeck.quiz.length, 2);
  assert.equal(updatedDeck.concepts.length, 2);
  assert.equal(updatedDeck.sourceFiles?.length, 2);
});

test('sanitizeGeneratedDeckPayload & mergeGeneratedPayloads survive non-array local LLM objects without throwing', () => {
  // Reproduces local Ollama json_object drift where flashcards/quiz/concepts/edges are plain objects
  const malformedBatch1 = {
    subject: 'Systems Programming',
    sourceSummary: 'POSIX IPC and Signals',
    concepts: { id: 'c1', label: 'Signals', summary: 'Async process notifications', tier: 0 },
    edges: {},
    flashcards: {
      front: 'What does sigaction() configure?',
      back: 'Installs a reliable POSIX signal handler.',
      conceptId: 'c1',
    },
    quiz: {
      questions: [
        {
          type: 'true-false',
          prompt: 'SIGKILL can be caught by a user-defined signal handler.',
          correctBoolean: false,
          explanation: 'SIGKILL and SIGSTOP cannot be caught or ignored.',
          conceptId: 'c1',
        },
      ],
    },
  } as unknown as RawGeneratedDeckPayload;

  const malformedBatch2 = {
    flashcards: {
      '1': { front: 'What is a POSIX pipe?', back: 'Unidirectional byte stream between processes.' },
      '2': { front: 'What does waitpid() prevent?', back: 'Zombie processes remaining in the process table.' },
    },
    quiz: {}, // Previously threw: TypeError: object is not iterable (cannot read property Symbol(Symbol.iterator))
    concepts: 42,
    edges: null,
  } as unknown as RawGeneratedDeckPayload;

  const sanitized1 = sanitizeGeneratedDeckPayload(malformedBatch1);
  assert.equal(sanitized1.flashcards?.length, 1);
  assert.equal(sanitized1.quiz?.length, 1);
  assert.equal(sanitized1.concepts?.length, 1);
  assert.equal(sanitized1.edges?.length, 0);

  const sanitized2 = sanitizeGeneratedDeckPayload(malformedBatch2);
  assert.equal(sanitized2.flashcards?.length, 2);
  assert.equal(sanitized2.quiz?.length, 0);

  const merged = mergeGeneratedPayloads([malformedBatch1, malformedBatch2]);
  assert.equal(merged.flashcards?.length, 3);
  assert.equal(merged.quiz?.length, 1);

  const deck = normalizeGeneratedDeck(merged, 'CMPT 201', 'Ollama gemma4:12b (Local)');
  assert.equal(deck.flashcards.length, 3);
  assert.equal(deck.quiz.length, 1);
  assert.equal(deck.concepts[0].label, 'Signals');
});

