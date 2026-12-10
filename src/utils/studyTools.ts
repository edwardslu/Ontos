import type { StudyDeck } from '../types/quizzedlet.ts';
import { getQuizTypeLabel } from './quizTypes.ts';

export type SearchResultKind = 'flashcard' | 'quiz' | 'concept';
export type SearchScope = 'all' | 'current';
export type SearchTypeFilter = 'all' | SearchResultKind;

export interface StudySearchResult {
  id: string;
  kind: SearchResultKind;
  deckId: string;
  deckTitle: string;
  itemId: string;
  itemIndex: number;
  title: string;
  snippet: string;
  badgeLabel: string;
  matchedIn: string;
  score: number;
}

export interface StudySearchResponse {
  results: StudySearchResult[];
  counts: {
    all: number;
    flashcard: number;
    quiz: number;
    concept: number;
  };
}

/**
 * Fisher-Yates shuffle returning a new array of card IDs.
 * When 2+ cards exist and the random shuffle happens to match the input order,
 * rotates by 1 so the user always sees a visibly shuffled deck.
 */
export function shuffleCardIds(
  cardIds: string[],
  rng: () => number = Math.random
): string[] {
  if (cardIds.length <= 1) return [...cardIds];
  const copy = [...cardIds];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  const unchanged = copy.every((id, idx) => id === cardIds[idx]);
  if (unchanged) {
    const first = copy.shift()!;
    copy.push(first);
  }
  return copy;
}

/**
 * Reconciles a previously shuffled list of card IDs with the current deck's cards
 * after edits, additions, or deletions without losing the current shuffled order.
 */
export function reconcileShuffledOrder(
  currentOrder: string[],
  actualCardIds: string[]
): string[] {
  const actualSet = new Set(actualCardIds);
  const kept = currentOrder.filter((id) => actualSet.has(id));
  const keptSet = new Set(kept);
  const added = actualCardIds.filter((id) => !keptSet.has(id));
  return [...kept, ...added];
}

function normalizeQueryTokens(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function buildMatchSnippet(text: string, queryLower: string, maxLen = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;

  const idx = clean.toLowerCase().indexOf(queryLower);
  if (idx === -1) {
    return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
  }

  const start = Math.max(0, idx - 42);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

function scoreTextMatch(
  primaryText: string,
  secondaryText: string,
  queryLower: string,
  tokens: string[]
): { matched: boolean; score: number; matchedInPrimary: boolean } {
  const primaryLower = primaryText.toLowerCase();
  const secondaryLower = secondaryText.toLowerCase();
  const combined = `${primaryLower} ${secondaryLower}`;

  for (const token of tokens) {
    if (!combined.includes(token)) {
      return { matched: false, score: 0, matchedInPrimary: false };
    }
  }

  let score = 10;
  let matchedInPrimary = false;

  if (primaryLower.includes(queryLower)) {
    score += 40;
    matchedInPrimary = true;
    if (primaryLower.startsWith(queryLower)) {
      score += 15;
    }
  } else if (tokens.every((t) => primaryLower.includes(t))) {
    score += 25;
    matchedInPrimary = true;
  }

  if (secondaryLower.includes(queryLower)) {
    score += 15;
  }

  return { matched: true, score, matchedInPrimary };
}

/**
 * Searches across flashcards, quiz questions, and key concepts in either
 * the active deck or the entire library of decks and subdecks.
 */
export function searchStudyLibrary(
  decks: StudyDeck[],
  query: string,
  options: {
    scope: SearchScope;
    activeDeckId: string;
    typeFilter: SearchTypeFilter;
    limit?: number;
  }
): StudySearchResponse {
  const tokens = normalizeQueryTokens(query);
  if (tokens.length === 0) {
    return {
      results: [],
      counts: { all: 0, flashcard: 0, quiz: 0, concept: 0 },
    };
  }

  const queryLower = query.trim().toLowerCase();
  const targetDecks =
    options.scope === 'current'
      ? decks.filter((d) => d.id === options.activeDeckId)
      : decks;

  const allMatches: StudySearchResult[] = [];

  for (const deck of targetDecks) {
    const activeDeckBonus = deck.id === options.activeDeckId ? 5 : 0;

    // 1. Flashcards
    deck.flashcards.forEach((fc, idx) => {
      const sourceText = fc.source
        ? `${fc.source.fileName} ${fc.source.sectionLabel ?? ''}`
        : '';
      const secondary = `${fc.back} ${sourceText}`;
      const evalRes = scoreTextMatch(fc.front, secondary, queryLower, tokens);
      if (evalRes.matched) {
        allMatches.push({
          id: `fc:${deck.id}:${fc.id}`,
          kind: 'flashcard',
          deckId: deck.id,
          deckTitle: deck.title,
          itemId: fc.id,
          itemIndex: idx,
          title: fc.front,
          snippet: buildMatchSnippet(
            evalRes.matchedInPrimary ? fc.back : secondary,
            queryLower
          ),
          badgeLabel: `Flashcard #${idx + 1}`,
          matchedIn: evalRes.matchedInPrimary ? 'Prompt' : 'Answer / Source',
          score: evalRes.score + activeDeckBonus,
        });
      }
    });

    // 2. Quizzes (all 6 question types)
    deck.quiz.forEach((q, idx) => {
      const extraParts: string[] = [];
      if (q.options?.length) extraParts.push(q.options.join(' · '));
      if (q.matchingPairs?.length) {
        extraParts.push(
          q.matchingPairs.map((p) => `${p.prompt} -> ${p.match}`).join(' · ')
        );
      }
      if (q.acceptedAnswers?.length) {
        extraParts.push(q.acceptedAnswers.join(', '));
      }
      if (q.rubric) extraParts.push(q.rubric);
      if (q.explanation) extraParts.push(q.explanation);
      if (q.source) {
        extraParts.push(`${q.source.fileName} ${q.source.sectionLabel ?? ''}`);
      }
      const secondary = extraParts.join(' ');
      const evalRes = scoreTextMatch(q.prompt, secondary, queryLower, tokens);
      if (evalRes.matched) {
        allMatches.push({
          id: `quiz:${deck.id}:${q.id}`,
          kind: 'quiz',
          deckId: deck.id,
          deckTitle: deck.title,
          itemId: q.id,
          itemIndex: idx,
          title: q.prompt,
          snippet: buildMatchSnippet(
            q.explanation || secondary,
            queryLower
          ),
          badgeLabel: `Quiz #${idx + 1} · ${getQuizTypeLabel(q.type)}`,
          matchedIn: evalRes.matchedInPrimary ? 'Question' : 'Choices / Explanation',
          score: evalRes.score + activeDeckBonus,
        });
      }
    });

    // 3. Key Concepts
    deck.concepts.forEach((c, idx) => {
      const evalRes = scoreTextMatch(c.label, c.summary, queryLower, tokens);
      if (evalRes.matched) {
        allMatches.push({
          id: `concept:${deck.id}:${c.id}`,
          kind: 'concept',
          deckId: deck.id,
          deckTitle: deck.title,
          itemId: c.id,
          itemIndex: idx,
          title: c.label,
          snippet: buildMatchSnippet(c.summary, queryLower),
          badgeLabel: `Key Concept · Tier ${c.tier + 1}`,
          matchedIn: evalRes.matchedInPrimary ? 'Concept Name' : 'Summary',
          score: evalRes.score + activeDeckBonus + 3,
        });
      }
    });
  }

  allMatches.sort((a, b) => b.score - a.score || a.itemIndex - b.itemIndex);

  const counts = {
    all: allMatches.length,
    flashcard: allMatches.filter((m) => m.kind === 'flashcard').length,
    quiz: allMatches.filter((m) => m.kind === 'quiz').length,
    concept: allMatches.filter((m) => m.kind === 'concept').length,
  };

  const filtered =
    options.typeFilter === 'all'
      ? allMatches
      : allMatches.filter((m) => m.kind === options.typeFilter);

  const limit = options.limit ?? 50;
  return {
    results: filtered.slice(0, limit),
    counts,
  };
}
