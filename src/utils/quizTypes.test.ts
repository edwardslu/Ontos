import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeckQuizRegenerationContext,
  buildQuizTypePromptInstructions,
  getShuffledMatchingChoices,
  mergeRegeneratedQuiz,
  normalizeQuizConfig,
  normalizeQuizQuestion,
  scoreFillBlankQuestion,
  scoreMatchingQuestion,
  toggleQuizTypeSelection,
} from './quizTypes';
import type { QuizQuestion, StudyDeck } from '../types/quizzedlet';

test('normalizeQuizConfig clamps MCQ option count to 3..6 and guarantees non-empty types', () => {
  const low = normalizeQuizConfig({ types: [], mcqOptionCount: 1 });
  assert.equal(low.mcqOptionCount, 3);
  assert.ok(low.types.length >= 1);

  const high = normalizeQuizConfig({ types: ['mcq', 'matching'], mcqOptionCount: 9 });
  assert.equal(high.mcqOptionCount, 6);
  assert.deepEqual(high.types, ['mcq', 'matching']);
});

test('toggleQuizTypeSelection toggles types without allowing zero active types', () => {
  let active = toggleQuizTypeSelection(['mcq'], 'matching');
  assert.deepEqual(active, ['mcq', 'matching']);

  active = toggleQuizTypeSelection(active, 'mcq');
  assert.deepEqual(active, ['matching']);

  // Cannot remove the last remaining type
  active = toggleQuizTypeSelection(active, 'matching');
  assert.deepEqual(active, ['matching']);
});

test('buildQuizTypePromptInstructions specifies selected types and exact MCQ answer count', () => {
  const prompt = buildQuizTypePromptInstructions(8, {
    types: ['mcq', 'true-false', 'matching'],
    mcqOptionCount: 5,
  });
  assert.match(prompt, /EXACTLY 5 distinct/);
  assert.match(prompt, /"true-false"/);
  assert.match(prompt, /"matching"/);
  assert.doesNotMatch(prompt, /"long-answer"/);
});

test('normalizeQuizQuestion normalizes all 6 question types and trims excess MCQ distractors', () => {
  const concepts = new Set(['c1', 'c2']);

  const mcq = normalizeQuizQuestion(
    {
      type: 'mcq',
      prompt: 'Pick the 5-choice answer',
      options: ['A', 'B', 'C', 'D', 'E', 'F'],
      correctIndex: 4,
      explanation: 'E is right.',
      conceptId: 'c1',
    },
    'q1',
    'c1',
    concepts,
    [],
    5
  );
  assert.equal(mcq.type, 'mcq');
  assert.equal(mcq.options?.length, 5);
  assert.equal(mcq.options?.[mcq.correctIndex ?? 0], 'E');

  const tf = normalizeQuizQuestion(
    {
      type: 'true-false',
      prompt: 'Raft uses randomized election timeouts.',
      correctBoolean: true,
      explanation: 'Randomization prevents split votes.',
      conceptId: 'c1',
    },
    'q2',
    'c1',
    concepts
  );
  assert.equal(tf.type, 'true-false');
  assert.equal(tf.correctBoolean, true);

  const matching = normalizeQuizQuestion(
    {
      type: 'matching',
      prompt: 'Match each Raft RPC to its role',
      matchingPairs: [
        { prompt: 'RequestVote', match: 'Elects a leader' },
        { prompt: 'AppendEntries', match: 'Replicates log & heartbeats' },
        { prompt: 'InstallSnapshot', match: 'Sends compacted state' },
      ],
      explanation: 'Standard Raft RPCs.',
      conceptId: 'c2',
    },
    'q3',
    'c1',
    concepts
  );
  assert.equal(matching.type, 'matching');
  assert.equal(matching.matchingPairs?.length, 3);

  const fillBlank = normalizeQuizQuestion(
    {
      type: 'fill-blank',
      prompt: 'Raft requires a ____ quorum to commit entries.',
      acceptedAnswers: ['majority', 'strict majority'],
      explanation: 'floor(N/2)+1.',
      conceptId: 'c1',
    },
    'q4',
    'c1',
    concepts
  );
  assert.equal(fillBlank.type, 'fill-blank');
  assert.deepEqual(fillBlank.acceptedAnswers, ['majority', 'strict majority']);
});

test('matching shuffle & scoring and fill-in-the-blank scoring work accurately', () => {
  const pairs = [
    { prompt: 'Complex I', match: 'NADH dehydrogenase' },
    { prompt: 'Complex II', match: 'Succinate dehydrogenase' },
    { prompt: 'Complex IV', match: 'Cytochrome c oxidase' },
  ];
  const shuffled = getShuffledMatchingChoices('q-match-1', pairs);
  assert.equal(shuffled.length, 3);
  assert.deepEqual([...shuffled].sort(), pairs.map((p) => p.match).sort());

  const score = scoreMatchingQuestion(pairs, {
    0: 'NADH dehydrogenase',
    1: 'Cytochrome c oxidase',
    2: 'Cytochrome c oxidase',
  });
  assert.equal(score.correctCount, 2);
  assert.equal(score.scorePct, 67);

  assert.equal(scoreFillBlankQuestion('  Strict Majority! ', ['majority', 'strict majority']).isCorrect, true);
  assert.equal(scoreFillBlankQuestion('minority', ['majority']).isCorrect, false);
});

test('mergeRegeneratedQuiz preserves starred questions and replaces unstarred ones without duplicates', () => {
  const existing: QuizQuestion[] = [
    {
      id: 'q-star',
      type: 'mcq',
      prompt: 'Keep this starred question?',
      options: ['Yes', 'No', 'Maybe'],
      correctIndex: 0,
      explanation: 'Starred stays.',
      conceptId: 'c1',
      starred: true,
    },
    {
      id: 'q-old',
      type: 'true-false',
      prompt: 'Replace this unstarred question.',
      correctBoolean: false,
      explanation: 'Should be replaced.',
      conceptId: 'c1',
    },
  ];

  const fresh: QuizQuestion[] = [
    {
      id: 'q-dup',
      type: 'mcq',
      prompt: 'Keep this starred question?',
      options: ['A', 'B', 'C'],
      correctIndex: 0,
      explanation: 'Duplicate prompt should be skipped.',
      conceptId: 'c1',
    },
    {
      id: 'q-new-1',
      type: 'short-answer',
      prompt: 'Freshly generated short answer question',
      rubric: 'Key concept',
      explanation: 'Fresh explanation',
      conceptId: 'c1',
    },
  ];

  const result = mergeRegeneratedQuiz(existing, fresh);
  assert.equal(result.keptStarredCount, 1);
  assert.equal(result.addedCount, 1);
  assert.equal(result.mergedQuiz.length, 2);
  assert.equal(result.mergedQuiz[0].id, 'q-star');
  assert.equal(result.mergedQuiz[0].starred, true);
  assert.equal(result.mergedQuiz[1].id, 'q-new-1');
});

test('buildDeckQuizRegenerationContext builds grounded study text from flashcards and concepts', () => {
  const deck: StudyDeck = {
    id: 'd1',
    title: 'Raft Consensus',
    subject: 'CS',
    updatedAt: '2026-12-10',
    sourceSummary: 'Consensus fundamentals',
    generatedBy: 'Gemini',
    flashcards: [
      {
        id: 'fc1',
        front: 'What prevents split votes?',
        back: 'Randomized election timeouts.',
        conceptId: 'c1',
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
      },
    ],
    quiz: [],
    concepts: [{ id: 'c1', label: 'Leader Election', summary: 'Majority ballot.', tier: 0, x: 0, y: 0 }],
    edges: [],
  };

  const context = buildDeckQuizRegenerationContext(deck, 'Focus on fault tolerance');
  assert.ok(context.length >= 40);
  assert.match(context, /Randomized election timeouts/);
  assert.match(context, /Focus on fault tolerance/);
});

test('normalizeQuizQuestion safely coerces non-array matchingPairs, acceptedAnswers, and options', () => {
  const concepts = new Set(['c1']);

  const dictMatching = normalizeQuizQuestion(
    {
      type: 'matching',
      prompt: 'Match POSIX syscalls',
      matchingPairs: {
        fork: 'Creates a child process',
        execve: 'Replaces current process image',
      } as unknown as Array<{ prompt?: string; match?: string }>,
      explanation: 'Process lifecycle calls.',
      conceptId: 'c1',
    },
    'q-dict-match',
    'c1',
    concepts
  );
  assert.equal(dictMatching.type, 'matching');
  assert.equal(dictMatching.matchingPairs?.length, 2);

  const stringAccepted = normalizeQuizQuestion(
    {
      type: 'fill-blank',
      prompt: 'A ____ prevents concurrent access to a critical section.',
      acceptedAnswers: 'mutex' as unknown as string[],
      explanation: 'Mutual exclusion lock.',
      conceptId: 'c1',
    },
    'q-str-fill',
    'c1',
    concepts
  );
  assert.equal(stringAccepted.type, 'fill-blank');
  assert.deepEqual(stringAccepted.acceptedAnswers, ['mutex']);

  const dictOptions = normalizeQuizQuestion(
    {
      type: 'mcq',
      prompt: 'Which system call blocks until a child changes state?',
      options: { A: 'waitpid', B: 'pipe', C: 'dup2' } as unknown as string[],
      correctIndex: 0,
      explanation: 'waitpid waits for child state changes.',
      conceptId: 'c1',
    },
    'q-dict-mcq',
    'c1',
    concepts
  );
  assert.equal(dictOptions.type, 'mcq');
  assert.deepEqual(dictOptions.options, ['waitpid', 'pipe', 'dup2']);
});

