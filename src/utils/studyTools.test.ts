import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reconcileShuffledOrder,
  searchStudyLibrary,
  shuffleCardIds,
} from './studyTools.ts';
import {
  computeGenerationDeficit,
  mergeGeneratedPayloads,
  planGenerationBatches,
  trimPayloadToTargets,
  type RawGeneratedDeckPayload,
} from './studyEngine.ts';
import { SEED_DECKS } from '../data/seedDecks.ts';

test('shuffleCardIds returns a permutation with all IDs and guarantees a visible reorder for 2+ cards', () => {
  assert.deepEqual(shuffleCardIds([]), []);
  assert.deepEqual(shuffleCardIds(['a']), ['a']);

  // Even if RNG always picks the identity swap, shuffleCardIds rotates so order visibly changes
  const ids = ['c1', 'c2', 'c3', 'c4'];
  const forcedIdentityRng = () => 0.999999;
  const shuffled = shuffleCardIds(ids, forcedIdentityRng);
  assert.equal(shuffled.length, ids.length);
  assert.deepEqual([...shuffled].sort(), [...ids].sort());
  assert.notDeepEqual(shuffled, ids);
});

test('reconcileShuffledOrder preserves active shuffle, drops deleted cards, and appends new cards', () => {
  const result = reconcileShuffledOrder(['c3', 'c1', 'c2'], ['c1', 'c3', 'c4']);
  assert.deepEqual(result, ['c3', 'c1', 'c4']);
});

test('searchStudyLibrary finds flashcards, quizzes, and key concepts across current and all decks', () => {
  const raftDeckId = SEED_DECKS[0].id;

  // Search across all decks for "ATP" (in BIO 210 deck, not Raft deck)
  const bioInCurrent = searchStudyLibrary(SEED_DECKS, 'ATP', {
    scope: 'current',
    activeDeckId: raftDeckId,
    typeFilter: 'all',
  });
  assert.equal(bioInCurrent.counts.all, 0);

  const bioInAll = searchStudyLibrary(SEED_DECKS, 'ATP', {
    scope: 'all',
    activeDeckId: raftDeckId,
    typeFilter: 'all',
  });
  assert.ok(bioInAll.counts.all >= 1);
  assert.ok(bioInAll.results.some((r) => r.deckId !== raftDeckId));

  // Search Raft deck for "Election" — should match flashcards, quizzes, and key concepts
  const electionRes = searchStudyLibrary(SEED_DECKS, 'Election', {
    scope: 'current',
    activeDeckId: raftDeckId,
    typeFilter: 'all',
  });
  assert.ok(electionRes.counts.flashcard >= 1, 'Expected flashcard matches');
  assert.ok(electionRes.counts.quiz >= 1, 'Expected quiz matches');
  assert.ok(electionRes.counts.concept >= 1, 'Expected key concept matches');

  // Filter by concept only
  const conceptOnly = searchStudyLibrary(SEED_DECKS, 'Election', {
    scope: 'current',
    activeDeckId: raftDeckId,
    typeFilter: 'concept',
  });
  assert.ok(conceptOnly.results.length >= 1);
  assert.ok(conceptOnly.results.every((r) => r.kind === 'concept'));

  // Search matching pairs & fill-in-the-blank content
  const matchPairRes = searchStudyLibrary(SEED_DECKS, 'split votes', {
    scope: 'current',
    activeDeckId: raftDeckId,
    typeFilter: 'quiz',
  });
  assert.ok(matchPairRes.results.some((r) => r.itemId === 'q-raft-3'));
});

test('100-card generation planning, deficit detection, top-up, and trimming always yield exact 100 cards', () => {
  for (const batchSize of [10, 12, 15, 20]) {
    const steps = planGenerationBatches(100, 0, batchSize);
    const plannedTotal = steps.reduce((sum, s) => sum + s.cardCount, 0);
    assert.equal(plannedTotal, 100, `batchSize=${batchSize} must plan exact 100 cards`);
  }

  // Simulate 5 batches of 20 where 1 card was duplicated across batches -> 99 unique cards
  const payloads: RawGeneratedDeckPayload[] = [];
  let counter = 1;
  for (let b = 0; b < 5; b++) {
    const batchCards = [];
    for (let i = 0; i < 20; i++) {
      if (b === 4 && i === 19) {
        // Duplicate of card #1
        batchCards.push({ front: 'Card Prompt 1', back: 'Duplicate', conceptId: 'c1' });
      } else {
        batchCards.push({ front: `Card Prompt ${counter}`, back: `Answer ${counter}`, conceptId: 'c1' });
        counter += 1;
      }
    }
    payloads.push({ flashcards: batchCards, quiz: [] });
  }

  const beforeTopUp = mergeGeneratedPayloads(payloads);
  assert.equal(beforeTopUp.flashcards?.length, 99);

  const deficit = computeGenerationDeficit(beforeTopUp, 100, 0);
  assert.deepEqual(deficit, { missingCards: 1, missingQuiz: 0 });

  // Top-up returns 2 cards (1 over); merge + trim produces exact 100 unique cards
  payloads.push({
    flashcards: [
      { front: 'Card Prompt 100', back: 'Answer 100', conceptId: 'c1' },
      { front: 'Card Prompt 101', back: 'Extra', conceptId: 'c1' },
    ],
    quiz: [],
  });
  const finalMerged = trimPayloadToTargets(mergeGeneratedPayloads(payloads), 100, 0);
  assert.equal(finalMerged.flashcards?.length, 100);
});
