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

/**
 * Promotes a subdeck out of its parent so it becomes a standalone top-level deck.
 * Optionally assigns it to a specific course folder (or null for Unfiled); otherwise keeps its current folder.
 */
export function promoteSubdeckToTopLevel(
  decks: StudyDeck[],
  subdeckId: string,
  targetFolderId?: string | null
): StudyDeck[] {
  const target = decks.find((d) => d.id === subdeckId);
  if (!target) return decks;

  const resolvedFolderId =
    targetFolderId !== undefined ? targetFolderId : (target.folderId ?? null);

  return moveDeckInHierarchy(decks, subdeckId, resolvedFolderId, null);
}

/**
 * Merges two decks by turning their contents into subdecks under a combined parent deck.
 * - If `targetDeck` is already a container parent (has subdecks and 0 direct cards/quiz),
 *   `sourceDeck` is nested directly beneath `targetDeck` (and `mergedTitle` updates the parent title if supplied).
 * - Otherwise, a new parent container deck is created and BOTH `targetDeck` and `sourceDeck`
 *   become its direct subdecks so all original contents stay cleanly organized.
 */
export function mergeDecksIntoParentWithSubdecks(
  decks: StudyDeck[],
  sourceDeckId: string,
  targetDeckId: string,
  mergedTitle?: string
): { decks: StudyDeck[]; mergedParentId: string } {
  if (sourceDeckId === targetDeckId) {
    return { decks, mergedParentId: targetDeckId };
  }
  const sourceDeck = decks.find((d) => d.id === sourceDeckId);
  const targetDeck = decks.find((d) => d.id === targetDeckId);
  if (!sourceDeck || !targetDeck) {
    return { decks, mergedParentId: targetDeckId };
  }

  // Prevent cycles (cannot merge a deck into its own descendant or vice versa)
  const sourceDescendants = getDescendantDeckIds(decks, sourceDeckId);
  const targetDescendants = getDescendantDeckIds(decks, targetDeckId);
  if (sourceDescendants.has(targetDeckId) || targetDescendants.has(sourceDeckId)) {
    return { decks, mergedParentId: targetDeckId };
  }

  const targetChildren = getDirectSubdecks(decks, targetDeckId);
  const targetIsPureContainer =
    targetChildren.length > 0 &&
    targetDeck.flashcards.length === 0 &&
    targetDeck.quiz.length === 0;

  if (targetIsPureContainer) {
    const updatedTargetTitle = mergedTitle?.trim() || targetDeck.title;
    const withUpdatedTitle = decks.map((d) =>
      d.id === targetDeckId
        ? {
            ...d,
            title: updatedTargetTitle,
            updatedAt: new Date().toISOString().slice(0, 10),
          }
        : d
    );
    return {
      decks: moveDeckInHierarchy(
        withUpdatedTitle,
        sourceDeckId,
        targetDeck.folderId ?? null,
        targetDeckId
      ),
      mergedParentId: targetDeckId,
    };
  }

  const parentFolderId = targetDeck.folderId ?? sourceDeck.folderId ?? null;
  const parentDeckId = targetDeck.parentDeckId ?? null;
  const newParentId = `deck-merged-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const combinedTitle =
    mergedTitle?.trim() || `${targetDeck.title} & ${sourceDeck.title}`;

  const mergedParent: StudyDeck = {
    id: newParentId,
    title: combinedTitle,
    subject:
      targetDeck.subject === sourceDeck.subject
        ? targetDeck.subject
        : `${targetDeck.subject} / ${sourceDeck.subject}`,
    updatedAt: new Date().toISOString().slice(0, 10),
    sourceSummary: `Combined deck containing subdecks: ${targetDeck.title}, ${sourceDeck.title}.`,
    generatedBy: 'Merged Deck',
    folderId: parentFolderId,
    parentDeckId,
    flashcards: [],
    quiz: [],
    concepts: [],
    edges: [],
  };

  let nextDecks = [mergedParent, ...decks];
  nextDecks = moveDeckInHierarchy(nextDecks, targetDeckId, parentFolderId, newParentId);
  nextDecks = moveDeckInHierarchy(nextDecks, sourceDeckId, parentFolderId, newParentId);

  return { decks: nextDecks, mergedParentId: newParentId };
}

/**
 * Merges `sourceSubdeckId` into `targetSubdeckId` into a single combined subdeck.
 * Deduplicates flashcards (by front), quiz questions (by prompt), and sourceFiles (by fileId),
 * remaps colliding concept IDs safely, promotes children of the absorbed subdeck, and removes `sourceSubdeckId`.
 */
export function mergeSubdecks(
  decks: StudyDeck[],
  sourceSubdeckId: string,
  targetSubdeckId: string,
  mergedTitle?: string
): { decks: StudyDeck[]; mergedDeckId: string } {
  if (sourceSubdeckId === targetSubdeckId) {
    return { decks, mergedDeckId: targetSubdeckId };
  }
  const source = decks.find((d) => d.id === sourceSubdeckId);
  const target = decks.find((d) => d.id === targetSubdeckId);
  if (!source || !target) {
    return { decks, mergedDeckId: targetSubdeckId };
  }

  const sourceDescendants = getDescendantDeckIds(decks, sourceSubdeckId);
  if (sourceDescendants.has(targetSubdeckId)) {
    return { decks, mergedDeckId: targetSubdeckId };
  }

  // Merge concepts without ID collisions
  const existingConceptIds = new Set(target.concepts.map((c) => c.id));
  const conceptIdMap = new Map<string, string>();
  const mergedConcepts = [...target.concepts];
  const existingLabels = new Map(
    target.concepts.map((c) => [c.label.trim().toLowerCase(), c.id])
  );

  for (const c of source.concepts) {
    const labelKey = c.label.trim().toLowerCase();
    const existingByLabel = existingLabels.get(labelKey);
    if (existingByLabel) {
      conceptIdMap.set(c.id, existingByLabel);
      continue;
    }
    let nextId = c.id;
    let suffix = 1;
    while (existingConceptIds.has(nextId)) {
      nextId = `${c.id}_m${suffix++}`;
    }
    existingConceptIds.add(nextId);
    existingLabels.set(labelKey, nextId);
    conceptIdMap.set(c.id, nextId);
    const tierCount = mergedConcepts.filter((mc) => mc.tier === c.tier).length;
    mergedConcepts.push({
      ...c,
      id: nextId,
      x: 110 + tierCount * 210,
      y: 75 + c.tier * 115,
    });
  }

  const remapConceptId = (id: string) =>
    conceptIdMap.get(id) ?? (existingConceptIds.has(id) ? id : mergedConcepts[0]?.id ?? id);

  // Merge edges (deduplicated)
  const edgeKeys = new Set(target.edges.map((e) => `${e.from}->${e.to}:${e.relation}`));
  const mergedEdges = [...target.edges];
  for (const e of source.edges) {
    const from = remapConceptId(e.from);
    const to = remapConceptId(e.to);
    const key = `${from}->${to}:${e.relation}`;
    if (from !== to && !edgeKeys.has(key)) {
      edgeKeys.add(key);
      mergedEdges.push({ ...e, from, to });
    }
  }

  // Merge flashcards (deduplicated by front)
  const cardFronts = new Set(target.flashcards.map((fc) => fc.front.trim().toLowerCase()));
  const cardIds = new Set(target.flashcards.map((fc) => fc.id));
  const mergedFlashcards = [...target.flashcards];
  for (const fc of source.flashcards) {
    const key = fc.front.trim().toLowerCase();
    if (key && !cardFronts.has(key)) {
      cardFronts.add(key);
      let nextId = fc.id;
      while (cardIds.has(nextId)) {
        nextId = `${fc.id}-m`;
      }
      cardIds.add(nextId);
      mergedFlashcards.push({
        ...fc,
        id: nextId,
        conceptId: remapConceptId(fc.conceptId),
      });
    }
  }

  // Merge quiz questions (deduplicated by prompt)
  const quizPrompts = new Set(target.quiz.map((q) => q.prompt.trim().toLowerCase()));
  const quizIds = new Set(target.quiz.map((q) => q.id));
  const mergedQuiz = [...target.quiz];
  for (const q of source.quiz) {
    const key = q.prompt.trim().toLowerCase();
    if (key && !quizPrompts.has(key)) {
      quizPrompts.add(key);
      let nextId = q.id;
      while (quizIds.has(nextId)) {
        nextId = `${q.id}-m`;
      }
      quizIds.add(nextId);
      mergedQuiz.push({
        ...q,
        id: nextId,
        conceptId: remapConceptId(q.conceptId),
      });
    }
  }

  // Merge sourceFiles (deduplicated by fileId)
  const fileIds = new Set((target.sourceFiles ?? []).map((f) => f.fileId));
  const mergedSourceFiles = [...(target.sourceFiles ?? [])];
  for (const sf of source.sourceFiles ?? []) {
    if (!fileIds.has(sf.fileId)) {
      fileIds.add(sf.fileId);
      mergedSourceFiles.push(sf);
    }
  }

  const updatedTarget: StudyDeck = {
    ...target,
    title: mergedTitle?.trim() || target.title,
    updatedAt: new Date().toISOString().slice(0, 10),
    sourceSummary:
      target.sourceSummary === source.sourceSummary
        ? target.sourceSummary
        : `${target.sourceSummary} Merged with "${source.title}".`,
    sourceFiles: mergedSourceFiles.length > 0 ? mergedSourceFiles : undefined,
    flashcards: mergedFlashcards,
    quiz: mergedQuiz,
    concepts: mergedConcepts,
    edges: mergedEdges,
  };

  const nextDecks = decks
    .filter((d) => d.id !== sourceSubdeckId)
    .map((d) => {
      if (d.id === targetSubdeckId) return updatedTarget;
      if (d.parentDeckId === sourceSubdeckId) {
        return {
          ...d,
          parentDeckId: targetSubdeckId,
          folderId: target.folderId ?? d.folderId ?? null,
        };
      }
      return d;
    });

  return { decks: nextDecks, mergedDeckId: targetSubdeckId };
}

/**
 * Copies or moves a single flashcard from `sourceDeckId` to `targetDeckId`.
 * Preserves referenced `sourceFiles` metadata so clickable citations continue to work in the destination deck.
 */
export function transferFlashcardBetweenDecks(
  decks: StudyDeck[],
  sourceDeckId: string,
  cardId: string,
  targetDeckId: string,
  mode: 'copy' | 'move'
): StudyDeck[] {
  if (sourceDeckId === targetDeckId) return decks;
  const sourceDeck = decks.find((d) => d.id === sourceDeckId);
  const targetDeck = decks.find((d) => d.id === targetDeckId);
  if (!sourceDeck || !targetDeck) return decks;

  const card = sourceDeck.flashcards.find((fc) => fc.id === cardId);
  if (!card) return decks;

  const targetConceptIds = new Set(targetDeck.concepts.map((c) => c.id));
  const resolvedConceptId = targetConceptIds.has(card.conceptId)
    ? card.conceptId
    : targetDeck.concepts[0]?.id ?? card.conceptId;

  const targetCardIds = new Set(targetDeck.flashcards.map((fc) => fc.id));
  const nextCardId =
    mode === 'copy' || targetCardIds.has(card.id)
      ? `${targetDeck.id}-fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      : card.id;

  const transferredCard = {
    ...card,
    id: nextCardId,
    conceptId: resolvedConceptId,
  };

  // Preserve referenced source file ref in destination deck if needed
  const referencedFile = card.source?.fileId
    ? sourceDeck.sourceFiles?.find((f) => f.fileId === card.source?.fileId)
    : undefined;

  const today = new Date().toISOString().slice(0, 10);

  return decks.map((d) => {
    if (d.id === sourceDeckId && mode === 'move') {
      return {
        ...d,
        updatedAt: today,
        flashcards: d.flashcards.filter((fc) => fc.id !== cardId),
      };
    }
    if (d.id === targetDeckId) {
      const existingFiles = d.sourceFiles ?? [];
      const nextSourceFiles =
        referencedFile && !existingFiles.some((f) => f.fileId === referencedFile.fileId)
          ? [...existingFiles, referencedFile]
          : d.sourceFiles;
      return {
        ...d,
        updatedAt: today,
        sourceFiles: nextSourceFiles,
        flashcards: [...d.flashcards, transferredCard],
      };
    }
    return d;
  });
}
