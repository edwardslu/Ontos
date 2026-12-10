import type { StudyDeck, StudyFolder } from '../types/quizzedlet.ts';

export interface DeckTreeNode {
  deck: StudyDeck;
  depth: number;
  children: DeckTreeNode[];
  totalCardsWithSubdecks: number;
  totalQuizWithSubdecks: number;
  subdeckCount: number;
}

export interface FolderTreeGroup {
  folder: StudyFolder | null; // null represents Unfiled decks
  roots: DeckTreeNode[];
  totalDecks: number;
}

/**
 * Returns all descendant deck IDs beneath `deckId` (cycle-safe).
 */
export function getDescendantDeckIds(decks: StudyDeck[], deckId: string): Set<string> {
  const result = new Set<string>();
  const stack = [deckId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const d of decks) {
      if (d.parentDeckId === current && !result.has(d.id) && d.id !== deckId) {
        result.add(d.id);
        stack.push(d.id);
      }
    }
  }

  return result;
}

/**
 * Direct child subdecks of `parentDeckId`.
 */
export function getDirectSubdecks(decks: StudyDeck[], parentDeckId: string): StudyDeck[] {
  return decks.filter((d) => d.parentDeckId === parentDeckId);
}

/**
 * Returns decks that can validly serve as a parent for `deckId`
 * (excludes `deckId` itself and all its descendants to prevent cycles).
 */
export function getValidParentCandidates(
  decks: StudyDeck[],
  deckId?: string | null,
  folderId?: string | null
): StudyDeck[] {
  const forbidden = deckId ? getDescendantDeckIds(decks, deckId) : new Set<string>();
  if (deckId) forbidden.add(deckId);

  return decks.filter((d) => {
    if (forbidden.has(d.id)) return false;
    if (folderId !== undefined) {
      const deckFolder = d.folderId ?? null;
      return deckFolder === (folderId ?? null);
    }
    return true;
  });
}

/**
 * Builds an ordered breadcrumb chain from optional Course Folder through ancestor decks to `deck`.
 */
export function getDeckBreadcrumb(
  folders: StudyFolder[],
  decks: StudyDeck[],
  deck: StudyDeck
): {
  folder: StudyFolder | null;
  ancestors: StudyDeck[];
} {
  const deckMap = new Map(decks.map((d) => [d.id, d]));
  const ancestors: StudyDeck[] = [];
  const visited = new Set<string>([deck.id]);

  let cursor = deck.parentDeckId ? deckMap.get(deck.parentDeckId) : undefined;
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    ancestors.unshift(cursor);
    cursor = cursor.parentDeckId ? deckMap.get(cursor.parentDeckId) : undefined;
  }

  const rootDeck = ancestors[0] ?? deck;
  const folderId = rootDeck.folderId ?? deck.folderId ?? null;
  const folder = folderId ? folders.find((f) => f.id === folderId) ?? null : null;

  return { folder, ancestors };
}

/**
 * Groups decks into course folders + an Unfiled group, with nested subdeck trees under each parent deck.
 */
export function buildDeckTree(
  folders: StudyFolder[],
  decks: StudyDeck[]
): FolderTreeGroup[] {
  const deckMap = new Map(decks.map((d) => [d.id, d]));
  const folderIds = new Set(folders.map((f) => f.id));

  // Build children adjacency map while breaking any invalid/orphan/cyclic parent links
  const childrenByParent = new Map<string, StudyDeck[]>();
  const rootDecks: StudyDeck[] = [];

  for (const deck of decks) {
    const parentId = deck.parentDeckId ?? null;
    if (parentId && parentId !== deck.id && deckMap.has(parentId)) {
      // Guard against cycles
      const descendants = getDescendantDeckIds(decks, deck.id);
      if (!descendants.has(parentId)) {
        const list = childrenByParent.get(parentId) ?? [];
        list.push(deck);
        childrenByParent.set(parentId, list);
        continue;
      }
    }
    rootDecks.push(deck);
  }

  const buildNode = (deck: StudyDeck, depth: number): DeckTreeNode => {
    const kids = (childrenByParent.get(deck.id) ?? []).map((child) =>
      buildNode(child, depth + 1)
    );
    const childCards = kids.reduce((sum, c) => sum + c.totalCardsWithSubdecks, 0);
    const childQuiz = kids.reduce((sum, c) => sum + c.totalQuizWithSubdecks, 0);
    const subdeckCount = kids.reduce((sum, c) => sum + 1 + c.subdeckCount, 0);

    return {
      deck,
      depth,
      children: kids,
      totalCardsWithSubdecks: deck.flashcards.length + childCards,
      totalQuizWithSubdecks: deck.quiz.length + childQuiz,
      subdeckCount,
    };
  };

  const countNodes = (nodes: DeckTreeNode[]): number =>
    nodes.reduce((acc, n) => acc + 1 + countNodes(n.children), 0);

  const groups: FolderTreeGroup[] = folders.map((folder) => {
    const folderRoots = rootDecks
      .filter((d) => d.folderId === folder.id)
      .map((d) => buildNode(d, 0));
    return {
      folder,
      roots: folderRoots,
      totalDecks: countNodes(folderRoots),
    };
  });

  const unfiledRoots = rootDecks
    .filter((d) => !d.folderId || !folderIds.has(d.folderId))
    .map((d) => buildNode(d, 0));

  if (unfiledRoots.length > 0 || groups.length === 0) {
    groups.push({
      folder: null,
      roots: unfiledRoots,
      totalDecks: countNodes(unfiledRoots),
    });
  }

  return groups;
}

/**
 * Deletes a folder while keeping all its decks (moves them to Unfiled).
 */
export function deleteFolderKeepDecks(
  folders: StudyFolder[],
  decks: StudyDeck[],
  folderId: string
): { folders: StudyFolder[]; decks: StudyDeck[] } {
  return {
    folders: folders.filter((f) => f.id !== folderId),
    decks: decks.map((d) => (d.folderId === folderId ? { ...d, folderId: null } : d)),
  };
}

/**
 * Deletes a deck and promotes its direct subdecks up to the deleted deck's parent/folder.
 */
export function deleteDeckPromoteChildren(
  decks: StudyDeck[],
  deckId: string
): StudyDeck[] {
  const target = decks.find((d) => d.id === deckId);
  if (!target) return decks;

  return decks
    .filter((d) => d.id !== deckId)
    .map((d) =>
      d.parentDeckId === deckId
        ? {
            ...d,
            parentDeckId: target.parentDeckId ?? null,
            folderId: target.folderId ?? d.folderId ?? null,
          }
        : d
    );
}

/**
 * Moves a deck (and keeps its descendant subdecks synced to the same course folder).
 */
export function moveDeckInHierarchy(
  decks: StudyDeck[],
  deckId: string,
  targetFolderId: string | null,
  targetParentDeckId: string | null
): StudyDeck[] {
  const descendants = getDescendantDeckIds(decks, deckId);
  const safeParentId =
    targetParentDeckId && targetParentDeckId !== deckId && !descendants.has(targetParentDeckId)
      ? targetParentDeckId
      : null;

  // If placed under a parent deck, inherit the parent deck's folderId so tree stays consistent
  const parentDeck = safeParentId ? decks.find((d) => d.id === safeParentId) : null;
  const resolvedFolderId = parentDeck ? parentDeck.folderId ?? null : targetFolderId;

  return decks.map((d) => {
    if (d.id === deckId) {
      return {
        ...d,
        folderId: resolvedFolderId,
        parentDeckId: safeParentId,
      };
    }
    if (descendants.has(d.id)) {
      return {
        ...d,
        folderId: resolvedFolderId,
      };
    }
    return d;
  });
}
