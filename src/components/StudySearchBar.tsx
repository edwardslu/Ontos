import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  HelpCircle,
  Network,
  Search,
  X,
} from 'lucide-react';
import type { StudyDeck } from '../types/quizzedlet.ts';
import {
  searchStudyLibrary,
  type SearchScope,
  type SearchTypeFilter,
  type StudySearchResult,
} from '../utils/studyTools.ts';

interface StudySearchBarProps {
  decks: StudyDeck[];
  activeDeckId: string;
  onSelectResult: (result: StudySearchResult) => void;
}

export function StudySearchBar({
  decks,
  activeDeckId,
  onSelectResult,
}: StudySearchBarProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [typeFilter, setTypeFilter] = useState<SearchTypeFilter>('all');
  const [isOpen, setIsOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global Ctrl+K / Cmd+K shortcut to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Close results dropdown on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const searchResponse = useMemo(
    () =>
      searchStudyLibrary(decks, query, {
        scope,
        activeDeckId,
        typeFilter,
        limit: 40,
      }),
    [decks, query, scope, activeDeckId, typeFilter]
  );

  const hasQuery = query.trim().length > 0;

  const renderKindIcon = (kind: StudySearchResult['kind']) => {
    if (kind === 'flashcard') {
      return <BookOpen className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />;
    }
    if (kind === 'quiz') {
      return <HelpCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
    }
    return <Network className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />;
  };

  return (
    <div ref={containerRef} className="relative mb-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[240px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            role="searchbox"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
            placeholder="Search flashcards, quizzes, and key concepts… (Ctrl+K)"
            aria-label="Search flashcards, quizzes, and key concepts"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="absolute top-1/2 right-2.5 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Scope toggle: All Decks vs This Deck */}
        <div
          role="group"
          aria-label="Search scope"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-800 dark:bg-slate-900"
        >
          {(
            [
              { id: 'all', label: 'All Decks' },
              { id: 'current', label: 'This Deck' },
            ] as const
          ).map((item) => {
            const active = scope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setScope(item.id);
                  if (hasQuery) setIsOpen(true);
                }}
                className={`rounded-md px-2.5 py-1.5 font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Dropdown Panel */}
      {isOpen && hasQuery && (
        <div
          role="region"
          aria-label="Search results"
          className="absolute right-0 left-0 z-30 mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {/* Type filter tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Filter search results by type">
              {(
                [
                  { id: 'all', label: `All (${searchResponse.counts.all})` },
                  { id: 'flashcard', label: `Flashcards (${searchResponse.counts.flashcard})` },
                  { id: 'quiz', label: `Quizzes (${searchResponse.counts.quiz})` },
                  { id: 'concept', label: `Key Concepts (${searchResponse.counts.concept})` },
                ] as const
              ).map((filterItem) => {
                const active = typeFilter === filterItem.id;
                return (
                  <button
                    key={filterItem.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTypeFilter(filterItem.id)}
                    className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-blue-700 text-white dark:bg-blue-600'
                        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                    }`}
                  >
                    {filterItem.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              Close
            </button>
          </div>

          {/* Match list */}
          {searchResponse.results.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No flashcards, quiz questions, or key concepts match “{query.trim()}”
              {scope === 'current' ? ' in this deck.' : ' across your library.'}
            </div>
          ) : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {searchResponse.results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectResult(result);
                      setIsOpen(false);
                    }}
                    className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-blue-50/60 dark:hover:bg-blue-950/35"
                  >
                    <span className="mt-0.5 shrink-0">{renderKindIcon(result.kind)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          {result.badgeLabel}
                        </span>
                        {scope === 'all' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate font-medium text-blue-700 dark:text-blue-400">
                              {result.deckTitle}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>Matched in {result.matchedIn}</span>
                      </div>
                      <div className="mt-0.5 line-clamp-1 text-sm font-medium text-slate-950 dark:text-slate-100">
                        {result.title}
                      </div>
                      {result.snippet && (
                        <div className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                          {result.snippet}
                        </div>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
