import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyDeck, StudyFolder } from '../types/quizzedlet.ts';
import {
  buildDeckTree,
  deleteDeckPromoteChildren,
  deleteFolderKeepDecks,
  getDeckBreadcrumb,
  getValidParentCandidates,
  mergeDecksIntoParentWithSubdecks,
  mergeSubdecks,
  moveDeckInHierarchy,
  promoteSubdeckToTopLevel,
  transferFlashcardBetweenDecks,
} from './deckHierarchy.ts';

function makeDeck(
  id: string,
  title: string,
  folderId: string | null = null,
  parentDeckId: string | null = null,
  cardCount = 2
): StudyDeck {
  return {
    id,
    title,
    subject: 'Course',
    updatedAt: '2026-12-09',
    sourceSummary: 'Summary',
    generatedBy: 'Test',
    folderId,
    parentDeckId,
    flashcards: Array.from({ length: cardCount }, (_, i) => ({
      id: `${id}-fc-${i}`,
      front: `Q${i}`,
      back: `A${i}`,
      conceptId: 'c1',
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
    })),
    quiz: [],
    concepts: [],
    edges: [],
  };
}

const folders: StudyFolder[] = [
  { id: 'f-cmpt201', name: 'CMPT 201 — Systems Programming', createdAt: '2026-12-01' },
  { id: 'f-math', name: 'MATH 232 — Linear Algebra', createdAt: '2026-12-01' },
];

test('buildDeckTree groups decks by course folder and nests subdecks with aggregated counts', () => {
  const decks: StudyDeck[] = [
    makeDeck('d-root', 'Operating Systems', 'f-cmpt201', null, 5),
    makeDeck('d-wk1', 'Week 1: Processes & Fork', 'f-cmpt201', 'd-root', 4),
    makeDeck('d-wk1-exec', 'Concept: execve()', 'f-cmpt201', 'd-wk1', 3),
    makeDeck('d-unfiled', 'Quick Notes', null, null, 2),
  ];

  const groups = buildDeckTree(folders, decks);
  assert.equal(groups.length, 3); // 2 folders + Unfiled

  const cmpt = groups.find((g) => g.folder?.id === 'f-cmpt201');
  assert.ok(cmpt);
  assert.equal(cmpt.totalDecks, 3);
  assert.equal(cmpt.roots.length, 1);
  assert.equal(cmpt.roots[0].subdeckCount, 2);
  assert.equal(cmpt.roots[0].totalCardsWithSubdecks, 12);
  assert.equal(cmpt.roots[0].children[0].deck.id, 'd-wk1');
  assert.equal(cmpt.roots[0].children[0].children[0].deck.id, 'd-wk1-exec');

  const unfiled = groups.find((g) => g.folder === null);
  assert.ok(unfiled);
  assert.equal(unfiled.roots.length, 1);
  assert.equal(unfiled.roots[0].deck.id, 'd-unfiled');
});

test('getDeckBreadcrumb resolves course folder and ancestor chain', () => {
  const decks = [
    makeDeck('d-root', 'Operating Systems', 'f-cmpt201', null),
    makeDeck('d-wk2', 'Week 2: Signals', 'f-cmpt201', 'd-root'),
    makeDeck('d-sig', 'SIGINT vs SIGTERM', 'f-cmpt201', 'd-wk2'),
  ];

  const crumb = getDeckBreadcrumb(folders, decks, decks[2]);
  assert.equal(crumb.folder?.id, 'f-cmpt201');
  assert.deepEqual(
    crumb.ancestors.map((a) => a.id),
    ['d-root', 'd-wk2']
  );
});

test('moveDeckInHierarchy prevents cycles and keeps descendant folders synced', () => {
  const decks = [
    makeDeck('d-root', 'OS', 'f-cmpt201', null),
    makeDeck('d-child', 'Signals', 'f-cmpt201', 'd-root'),
  ];

  // Valid parent candidates for d-root cannot include d-root or d-child
  const candidates = getValidParentCandidates(decks, 'd-root');
  assert.equal(candidates.length, 0);

  // Moving d-root to f-math should also sync d-child's folderId to f-math
  const moved = moveDeckInHierarchy(decks, 'd-root', 'f-math', null);
  assert.equal(moved.find((d) => d.id === 'd-root')?.folderId, 'f-math');
  assert.equal(moved.find((d) => d.id === 'd-child')?.folderId, 'f-math');

  // Attempting to set d-root's parent to its own descendant d-child is rejected safely
  const safe = moveDeckInHierarchy(decks, 'd-root', 'f-cmpt201', 'd-child');
  assert.equal(safe.find((d) => d.id === 'd-root')?.parentDeckId, null);
});

test('deleteFolderKeepDecks and deleteDeckPromoteChildren preserve user decks safely', () => {
  const decks = [
    makeDeck('d-root', 'OS', 'f-cmpt201', null),
    makeDeck('d-child', 'Signals', 'f-cmpt201', 'd-root'),
  ];

  const afterFolderDel = deleteFolderKeepDecks(folders, decks, 'f-cmpt201');
  assert.equal(afterFolderDel.folders.length, 1);
  assert.equal(afterFolderDel.decks.every((d) => d.folderId === null), true);

  const afterDeckDel = deleteDeckPromoteChildren(decks, 'd-root');
  assert.equal(afterDeckDel.length, 1);
  assert.equal(afterDeckDel[0].id, 'd-child');
  assert.equal(afterDeckDel[0].parentDeckId, null);
  assert.equal(afterDeckDel[0].folderId, 'f-cmpt201');
});

test('promoteSubdeckToTopLevel pulls a subdeck out into its own standalone deck', () => {
  const decks = [
    makeDeck('d-root', 'OS', 'f-cmpt201', null, 3),
    makeDeck('d-sub', 'Signals', 'f-cmpt201', 'd-root', 4),
    makeDeck('d-grandchild', 'SIGKILL', 'f-cmpt201', 'd-sub', 2),
  ];

  const promoted = promoteSubdeckToTopLevel(decks, 'd-sub', 'f-math');
  const sub = promoted.find((d) => d.id === 'd-sub');
  const grandchild = promoted.find((d) => d.id === 'd-grandchild');
  assert.equal(sub?.parentDeckId, null);
  assert.equal(sub?.folderId, 'f-math');
  assert.equal(grandchild?.parentDeckId, 'd-sub');
  assert.equal(grandchild?.folderId, 'f-math');
});

test('mergeDecksIntoParentWithSubdecks combines two decks into a parent deck with both as subdecks', () => {
  const decks = [
    makeDeck('d-a', 'Midterm 1', 'f-cmpt201', null, 3),
    makeDeck('d-b', 'Midterm 2', 'f-cmpt201', null, 4),
  ];

  const { decks: merged, mergedParentId } = mergeDecksIntoParentWithSubdecks(
    decks,
    'd-b',
    'd-a',
    'CMPT 201 Combined'
  );

  const parent = merged.find((d) => d.id === mergedParentId);
  assert.ok(parent);
  assert.equal(parent.title, 'CMPT 201 Combined');
  assert.equal(parent.parentDeckId, null);
  assert.equal(parent.folderId, 'f-cmpt201');
  assert.equal(merged.find((d) => d.id === 'd-a')?.parentDeckId, mergedParentId);
  assert.equal(merged.find((d) => d.id === 'd-b')?.parentDeckId, mergedParentId);
});

test('mergeSubdecks combines flashcards, quiz, and sourceFiles without duplicates and removes source subdeck', () => {
  const subA: StudyDeck = {
    ...makeDeck('sub-a', 'Signals Pt 1', 'f-cmpt201', 'd-root', 1),
    flashcards: [
      { id: 'c1', front: 'What is SIGINT?', back: 'Interrupt', conceptId: 'c1', easeFactor: 2.5, intervalDays: 1, repetitions: 1 },
    ],
    sourceFiles: [{ fileId: 'f1', fileName: 'signals.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 5 }],
  };
  const subB: StudyDeck = {
    ...makeDeck('sub-b', 'Signals Pt 2', 'f-cmpt201', 'd-root', 2),
    flashcards: [
      { id: 'c2', front: 'What is SIGINT?', back: 'Duplicate front ignored', conceptId: 'c1', easeFactor: 2.5, intervalDays: 0, repetitions: 0 },
      { id: 'c3', front: 'What is SIGTERM?', back: 'Termination request', conceptId: 'c1', easeFactor: 2.5, intervalDays: 0, repetitions: 0 },
    ],
    sourceFiles: [
      { fileId: 'f1', fileName: 'signals.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 5 },
      { fileId: 'f2', fileName: 'signals2.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 3 },
    ],
  };

  const { decks: merged, mergedDeckId } = mergeSubdecks(
    [makeDeck('d-root', 'OS', 'f-cmpt201', null, 0), subA, subB],
    'sub-b',
    'sub-a',
    'Signals Complete'
  );

  assert.equal(mergedDeckId, 'sub-a');
  assert.equal(merged.some((d) => d.id === 'sub-b'), false);
  const combined = merged.find((d) => d.id === 'sub-a')!;
  assert.equal(combined.title, 'Signals Complete');
  assert.equal(combined.flashcards.length, 2);
  assert.equal(combined.sourceFiles?.length, 2);
});

test('transferFlashcardBetweenDecks copies or moves a flashcard and preserves its source file ref', () => {
  const deckA: StudyDeck = {
    ...makeDeck('d-a', 'Deck A', null, null, 0),
    sourceFiles: [{ fileId: 'f1', fileName: 'lec1.pdf', format: 'PDF', mimeType: 'application/pdf', unitLabel: 'pages', unitCount: 10 }],
    flashcards: [
      {
        id: 'fc-move-1',
        front: 'What is fork()?',
        back: 'Creates a child process.',
        conceptId: 'c1',
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
        source: { fileId: 'f1', fileName: 'lec1.pdf', pageOrSlideNumber: 4 },
      },
    ],
  };
  const deckB = makeDeck('d-b', 'Deck B', null, null, 1);

  const copied = transferFlashcardBetweenDecks([deckA, deckB], 'd-a', 'fc-move-1', 'd-b', 'copy');
  assert.equal(copied.find((d) => d.id === 'd-a')?.flashcards.length, 1);
  assert.equal(copied.find((d) => d.id === 'd-b')?.flashcards.length, 2);
  assert.equal(copied.find((d) => d.id === 'd-b')?.sourceFiles?.some((f) => f.fileId === 'f1'), true);

  const moved = transferFlashcardBetweenDecks([deckA, deckB], 'd-a', 'fc-move-1', 'd-b', 'move');
  assert.equal(moved.find((d) => d.id === 'd-a')?.flashcards.length, 0);
  assert.equal(moved.find((d) => d.id === 'd-b')?.flashcards.length, 2);
});
