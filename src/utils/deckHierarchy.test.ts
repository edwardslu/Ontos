import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyDeck, StudyFolder } from '../types/quizzedlet.ts';
import {
  buildDeckTree,
  deleteDeckPromoteChildren,
  deleteFolderKeepDecks,
  getDeckBreadcrumb,
  getValidParentCandidates,
  moveDeckInHierarchy,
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
