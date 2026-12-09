import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySpacedRepetition,
  calculateDeckMastery,
  parseOllamaPullChunk,
  planLocalBatches,
  repairAndParseJson,
  scoreLocalFreeResponse,
  validateDeckGenerationInput,
} from './studyEngine.ts';
import type { Flashcard, StudyDeck } from '../types/quizzedlet.ts';

test('planLocalBatches chunks large quiz counts into 10-15 item batches', () => {
  const batches = planLocalBatches(30, 12);
  assert.equal(batches.length, 3);
  assert.deepEqual(
    batches.map((b) => b.count),
    [12, 12, 6]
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
  assert.deepEqual(mid, { status: 'pulling digest', percent: 25 });

  const done = parseOllamaPullChunk('{"status":"success"}');
  assert.deepEqual(done, { status: 'success', percent: 100 });
});

test('calculateDeckMastery and validateDeckGenerationInput enforce boundaries', () => {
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

  assert.ok(validateDeckGenerationInput('', 'Some long enough notes here...') !== null);
  assert.ok(validateDeckGenerationInput('Valid Title', 'too short') !== null);
  assert.equal(
    validateDeckGenerationInput(
      'Valid Title',
      'Distributed consensus protocols guarantee safety even under network partitions and crash faults.'
    ),
    null
  );
});

test('scoreLocalFreeResponse calculates rubric term coverage', () => {
  const res = scoreLocalFreeResponse(
    'Raft elects a leader via majority quorum votes and replicates log entries sequentially.',
    'leader election quorum majority log replication'
  );
  assert.ok(res.scorePct >= 60);
  assert.ok(res.matchedTerms.includes('leader'));
});
