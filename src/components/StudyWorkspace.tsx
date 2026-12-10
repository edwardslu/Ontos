import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerDownRight,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitMerge,
  GripVertical,
  Layers,
  Loader2,
  Moon,
  MoveRight,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Star,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BackendSettings,
  Flashcard,
  MasteryRating,
  OllamaRuntimeState,
  QuizQuestion,
  SourceCitation,
  StudyDeck,
  StudyFolder,
} from '../types/quizzedlet.ts';
import {
  buildDeckTree,
  getDeckBreadcrumb,
  getDescendantDeckIds,
  getDirectSubdecks,
  getValidParentCandidates,
  type DeckTreeNode,
} from '../utils/deckHierarchy.ts';
import { formatSourceCitation } from '../utils/sourceCitations.ts';
import {
  openSourceCitation,
  type OpenSourceResult,
} from '../utils/sourceStorage.ts';
import {
  applySpacedRepetition,
  calculateDeckMastery,
  scoreLocalFreeResponse,
} from '../utils/studyEngine.ts';
import {
  getQuizTypeLabel,
  getShuffledMatchingChoices,
  scoreFillBlankQuestion,
  scoreMatchingQuestion,
} from '../utils/quizTypes.ts';
import {
  isTauriRuntime,
  resolveDesktopGeminiApiKey,
} from '../utils/tauriBridge.ts';
import { gradeFreeResponseDirect } from '../utils/desktopGemini.ts';
import {
  reconcileShuffledOrder,
  shuffleCardIds,
  type StudySearchResult,
} from '../utils/studyTools.ts';
import { SourcePreviewModal } from './SourcePreviewModal.tsx';
import { StudySearchBar } from './StudySearchBar.tsx';
import { ContextMenu, type ContextMenuItem } from './ContextMenu.tsx';
import { RegenerateQuizModal } from './RegenerateQuizModal.tsx';
import {
  EditDeckModal,
  FlashcardEditorModal,
  MergeConfirmModal,
  QuizEditorModal,
  TransferFlashcardModal,
  type MergePromptState,
  type TransferFlashcardState,
} from './DeckEditModals.tsx';

type StudyTab = 'flashcards' | 'quiz' | 'graph';

type ActiveDragPayload =
  | { kind: 'deck'; deckId: string }
  | { kind: 'subdeck'; deckId: string }
  | { kind: 'flashcard'; deckId: string; cardId: string };

interface StudyWorkspaceProps {
  folders: StudyFolder[];
  decks: StudyDeck[];
  activeDeckId: string;
  settings: BackendSettings;
  ollamaState: OllamaRuntimeState;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUpdateOllamaState: (patch: Partial<OllamaRuntimeState>) => void;
  onSelectDeck: (deckId: string) => void;
  onUpdateDeck: (updated: StudyDeck) => void;
  onDeleteDeck: (deckId: string) => void;
  onCreateFolder: (name: string) => StudyFolder;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveDeck: (
    deckId: string,
    targetFolderId: string | null,
    targetParentDeckId: string | null
  ) => void;
  onPromoteSubdeck: (subdeckId: string, targetFolderId?: string | null) => void;
  onMergeDecks: (sourceDeckId: string, targetDeckId: string, mergedTitle?: string) => void;
  onMergeSubdecks: (
    sourceSubdeckId: string,
    targetSubdeckId: string,
    mergedTitle?: string
  ) => void;
  onTransferFlashcard: (
    sourceDeckId: string,
    cardId: string,
    targetDeckId: string,
    mode: 'copy' | 'move'
  ) => void;
  onOpenNewDeck: (opts?: {
    folderId?: string | null;
    parentDeckId?: string | null;
    appendToDeckId?: string | null;
  }) => void;
  onJumpToBackends: () => void;
}

export function StudyWorkspace({
  folders,
  decks,
  activeDeckId,
  settings,
  ollamaState,
  darkMode,
  onToggleDarkMode,
  onUpdateOllamaState,
  onSelectDeck,
  onUpdateDeck,
  onDeleteDeck,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDeck,
  onPromoteSubdeck,
  onMergeDecks,
  onMergeSubdecks,
  onTransferFlashcard,
  onOpenNewDeck,
  onJumpToBackends,
}: StudyWorkspaceProps) {
  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) ?? decks[0],
    [decks, activeDeckId]
  );

  const [tab, setTab] = useState<StudyTab>('flashcards');
  const [cardIndex, setCardIndex] = useState(0);
  const [isShuffled, setIsShuffled] = useState(false);
  const [shuffledCardIds, setShuffledCardIds] = useState<string[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [frontSourceRevealed, setFrontSourceRevealed] = useState(false);
  const [sourcePreview, setSourcePreview] = useState<OpenSourceResult | null>(null);
  const [openingSourceKey, setOpeningSourceKey] = useState<string | null>(null);
  const [pendingJump, setPendingJump] = useState<StudySearchResult | null>(null);
  const [highlightedQuizId, setHighlightedQuizId] = useState<string | null>(null);

  // Course Folder & Subdeck tree UI state
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [collapsedDecks, setCollapsedDecks] = useState<Record<string, boolean>>({});
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');
  const [movingDeckId, setMovingDeckId] = useState<string | null>(null);
  const [moveFolderDraft, setMoveFolderDraft] = useState<string>('');
  const [moveParentDraft, setMoveParentDraft] = useState<string>('');

  // Editing, Drag-and-Drop, Merge & Context Menu state
  const [editingDeck, setEditingDeck] = useState<StudyDeck | null>(null);
  const [flashcardEditor, setFlashcardEditor] = useState<{
    open: boolean;
    card: Flashcard | null;
  }>({ open: false, card: null });
  const [quizEditor, setQuizEditor] = useState<{
    open: boolean;
    question: QuizQuestion | null;
  }>({ open: false, question: null });
  const [mergePrompt, setMergePrompt] = useState<MergePromptState | null>(null);
  const [transferPrompt, setTransferPrompt] = useState<TransferFlashcardState | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    kind: 'folder' | 'deck' | 'pullout';
    id: string;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    heading: string;
    items: ContextMenuItem[];
  }>({ open: false, x: 0, y: 0, heading: '', items: [] });

  // Quiz state
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [trueFalseChoices, setTrueFalseChoices] = useState<Record<string, boolean>>({});
  const [matchingSelections, setMatchingSelections] = useState<
    Record<string, Record<number, string>>
  >({});
  const [matchingChecked, setMatchingChecked] = useState<
    Record<string, { correctCount: number; totalCount: number; scorePct: number }>
  >({});
  const [fillBlankInputs, setFillBlankInputs] = useState<Record<string, string>>({});
  const [fillBlankChecked, setFillBlankChecked] = useState<
    Record<string, { isCorrect: boolean; matchedAnswer: string | null }>
  >({});
  const [freeResponses, setFreeResponses] = useState<Record<string, string>>({});
  const [gradingQuestionId, setGradingQuestionId] = useState<string | null>(null);
  const [freeGrades, setFreeGrades] = useState<
    Record<string, { scorePct: number; feedback: string; missingPoints: string[]; grader: string }>
  >({});
  const [quizFilter, setQuizFilter] = useState<'all' | 'starred' | 'unanswered' | 'incorrect'>('all');
  const [quizPage, setQuizPage] = useState(0);
  const [regenerateQuizOpen, setRegenerateQuizOpen] = useState(false);
  const QUIZ_PAGE_SIZE = 10;

  // Concept graph state
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);

  // Displayed flashcards (respecting active shuffle order)
  const displayedFlashcards = useMemo(() => {
    if (!activeDeck) return [];
    if (!isShuffled) return activeDeck.flashcards;
    const orderedIds = reconcileShuffledOrder(
      shuffledCardIds,
      activeDeck.flashcards.map((fc) => fc.id)
    );
    const byId = new Map(activeDeck.flashcards.map((fc) => [fc.id, fc]));
    return orderedIds
      .map((id) => byId.get(id))
      .filter((fc): fc is Flashcard => Boolean(fc));
  }, [activeDeck, isShuffled, shuffledCardIds]);

  // Reset per-deck indexes when activeDeck changes (unless executing a search jump)
  useEffect(() => {
    setIsShuffled(false);
    setShuffledCardIds([]);
    if (pendingJump && activeDeck && pendingJump.deckId === activeDeck.id) {
      return;
    }
    setCardIndex(0);
    setFlipped(false);
    setQuizPage(0);
    setQuizFilter('all');
    setSelectedConceptId(activeDeck?.concepts[0]?.id ?? null);
    if (activeDeck && activeDeck.flashcards.length === 0 && activeDeck.quiz.length > 0) {
      setTab('quiz');
    } else if (activeDeck && activeDeck.quiz.length === 0 && activeDeck.flashcards.length > 0) {
      setTab('flashcards');
    }
  }, [activeDeck?.id]);

  // Execute pending cross-deck or in-deck search jump once activeDeck matches
  useEffect(() => {
    if (!pendingJump || !activeDeck || pendingJump.deckId !== activeDeck.id) return;

    if (pendingJump.kind === 'flashcard') {
      setTab('flashcards');
      setIsShuffled(false);
      setShuffledCardIds([]);
      const idx = activeDeck.flashcards.findIndex((fc) => fc.id === pendingJump.itemId);
      setCardIndex(idx >= 0 ? idx : 0);
      setFlipped(false);
    } else if (pendingJump.kind === 'quiz') {
      setTab('quiz');
      setQuizFilter('all');
      const idx = activeDeck.quiz.findIndex((q) => q.id === pendingJump.itemId);
      const targetPage = idx >= 0 ? Math.floor(idx / QUIZ_PAGE_SIZE) : 0;
      setQuizPage(targetPage);
      setHighlightedQuizId(pendingJump.itemId);
      window.setTimeout(() => {
        const el = document.querySelector<HTMLElement>(
          `article[data-quiz-id="${pendingJump.itemId}"]`
        );
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    } else if (pendingJump.kind === 'concept') {
      setTab('graph');
      setSelectedConceptId(pendingJump.itemId);
    }

    setPendingJump(null);
  }, [pendingJump, activeDeck]);

  // Auto-clear search quiz highlight ring after a short pulse
  useEffect(() => {
    if (!highlightedQuizId) return;
    const timer = window.setTimeout(() => setHighlightedQuizId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [highlightedQuizId]);

  // Keyboard shortcuts for flashcard review
  useEffect(() => {
    if (tab !== 'flashcards' || displayedFlashcards.length === 0) return;

    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((prev) => !prev);
      } else if (e.key === 'ArrowRight') {
        setFlipped(false);
        setCardIndex((prev) => (prev + 1) % displayedFlashcards.length);
      } else if (e.key === 'ArrowLeft') {
        setFlipped(false);
        setCardIndex((prev) => (prev - 1 + displayedFlashcards.length) % displayedFlashcards.length);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [tab, displayedFlashcards.length]);

  // Reset per-card spoiler reveal state when navigating to a different card or deck
  useEffect(() => {
    setFrontSourceRevealed(false);
  }, [cardIndex, activeDeck?.id, isShuffled]);

  const handleOpenSource = async (citation: SourceCitation, keyId?: string) => {
    const busyKey = keyId ?? citation.fileId;
    setOpeningSourceKey(busyKey);
    try {
      const result = await openSourceCitation(citation, activeDeck?.sourceFiles ?? []);
      if (result.mode === 'preview') {
        setSourcePreview(result);
      }
    } finally {
      setOpeningSourceKey(null);
    }
  };

  if (!activeDeck) {
    return (
      <section className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold text-slate-950 dark:text-white">
          No study decks yet
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Paste lecture notes or upload a markdown file to synthesize flashcards, quizzes, and concept graphs.
        </p>
        <button
          type="button"
          onClick={() => onOpenNewDeck()}
          className="mt-6 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          Create First Study Deck
        </button>
      </section>
    );
  }

  const mastery = calculateDeckMastery(activeDeck);
  const safeCardIndex = Math.min(cardIndex, Math.max(0, displayedFlashcards.length - 1));
  const currentCard = displayedFlashcards[safeCardIndex];
  const selectedConcept =
    activeDeck.concepts.find((c) => c.id === selectedConceptId) ?? activeDeck.concepts[0] ?? null;

  const handleToggleShuffle = () => {
    if (activeDeck.flashcards.length < 2) return;
    if (isShuffled) {
      // Preserve current card when returning to original deck order
      const origIdx = currentCard
        ? activeDeck.flashcards.findIndex((fc) => fc.id === currentCard.id)
        : 0;
      setIsShuffled(false);
      setShuffledCardIds([]);
      setCardIndex(origIdx >= 0 ? origIdx : 0);
      setFlipped(false);
    } else {
      const nextOrder = shuffleCardIds(activeDeck.flashcards.map((fc) => fc.id));
      setShuffledCardIds(nextOrder);
      setIsShuffled(true);
      setCardIndex(0);
      setFlipped(false);
    }
  };

  const handleReshuffle = () => {
    if (activeDeck.flashcards.length < 2) return;
    const baseIds =
      shuffledCardIds.length > 0
        ? reconcileShuffledOrder(
            shuffledCardIds,
            activeDeck.flashcards.map((fc) => fc.id)
          )
        : activeDeck.flashcards.map((fc) => fc.id);
    setShuffledCardIds(shuffleCardIds(baseIds));
    setIsShuffled(true);
    setCardIndex(0);
    setFlipped(false);
  };

  const handleSelectSearchResult = (result: StudySearchResult) => {
    setPendingJump(result);
    if (result.deckId !== activeDeck.id) {
      onSelectDeck(result.deckId);
    }
  };

  const handleRateCard = (rating: MasteryRating) => {
    if (!currentCard) return;
    const updatedCard = applySpacedRepetition(currentCard, rating);
    const updatedDeck: StudyDeck = {
      ...activeDeck,
      flashcards: activeDeck.flashcards.map((fc) => (fc.id === currentCard.id ? updatedCard : fc)),
    };
    onUpdateDeck(updatedDeck);
    setFlipped(false);
    if (displayedFlashcards.length > 1) {
      setCardIndex((prev) => (prev + 1) % displayedFlashcards.length);
    }
  };

  const handleGradeFreeResponse = async (questionId: string, prompt: string, rubric: string) => {
    const answer = (freeResponses[questionId] ?? '').trim();
    if (answer.length < 3) return;

    setGradingQuestionId(questionId);
    try {
      if (settings.provider === 'cloud') {
        if (isTauriRuntime()) {
          const apiKey = await resolveDesktopGeminiApiKey();
          if (apiKey) {
            try {
              const data = await gradeFreeResponseDirect({
                apiKey,
                prompt,
                rubric,
                answer,
              });
              setFreeGrades((prev) => ({
                ...prev,
                [questionId]: {
                  scorePct: data.scorePct,
                  feedback: data.feedback,
                  missingPoints: data.missingPoints,
                  grader: data.modelUsed,
                },
              }));
              return;
            } catch {
              // Fall through to deterministic offline rubric evaluator
            }
          }
        } else {
          const resp = await fetch('/api/study/grade', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, rubric, answer }),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              scorePct: number;
              feedback: string;
              missingPoints?: string[];
              modelUsed?: string;
            };
            setFreeGrades((prev) => ({
              ...prev,
              [questionId]: {
                scorePct: data.scorePct,
                feedback: data.feedback,
                missingPoints: data.missingPoints ?? [],
                grader: data.modelUsed ?? 'Gemini 4 Hydrogen',
              },
            }));
            return;
          }
        }
      }
      // Deterministic offline rubric overlap evaluation for local mode or offline fallback
      const local = scoreLocalFreeResponse(answer, rubric);
      setFreeGrades((prev) => ({
        ...prev,
        [questionId]: {
          scorePct: local.scorePct,
          feedback:
            local.scorePct >= 70
              ? 'Strong conceptual coverage against the offline rubric.'
              : 'Partial coverage detected. Review the rubric terms below to sharpen precision.',
          missingPoints: local.missingTerms.slice(0, 4),
          grader: 'Local Rubric Evaluator',
        },
      }));
    } finally {
      setGradingQuestionId(null);
    }
  };

  const mcqStats = useMemo(() => {
    let answered = 0;
    let correct = 0;
    for (const q of activeDeck.quiz) {
      if (q.type === 'mcq') {
        if (selectedOptions[q.id] !== undefined) {
          answered += 1;
          if (selectedOptions[q.id] === q.correctIndex) correct += 1;
        }
      } else if (q.type === 'true-false') {
        if (trueFalseChoices[q.id] !== undefined) {
          answered += 1;
          if (trueFalseChoices[q.id] === Boolean(q.correctBoolean)) correct += 1;
        }
      } else if (q.type === 'matching') {
        const res = matchingChecked[q.id];
        if (res) {
          answered += 1;
          if (res.scorePct >= 70) correct += 1;
        }
      } else if (q.type === 'fill-blank') {
        const res = fillBlankChecked[q.id];
        if (res) {
          answered += 1;
          if (res.isCorrect) correct += 1;
        }
      } else if (freeGrades[q.id]) {
        answered += 1;
        if (freeGrades[q.id].scorePct >= 70) correct += 1;
      }
    }
    return { total: activeDeck.quiz.length, answered, correct };
  }, [
    activeDeck.quiz,
    selectedOptions,
    trueFalseChoices,
    matchingChecked,
    fillBlankChecked,
    freeGrades,
  ]);

  const activeRouteLabel =
    settings.provider === 'cloud'
      ? `Cloud · ${settings.workload === 'reasoning' ? settings.cloudReasoningModel : settings.cloudWorkhorseModel}`
      : `Local · ${settings.workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel}`;

  const folderGroups = useMemo(() => buildDeckTree(folders, decks), [folders, decks]);
  const breadcrumb = useMemo(
    () => getDeckBreadcrumb(folders, decks, activeDeck),
    [folders, decks, activeDeck]
  );
  const directSubdecks = useMemo(
    () => getDirectSubdecks(decks, activeDeck.id),
    [decks, activeDeck.id]
  );

  const handleSubmitNewFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    onCreateFolder(newFolderName.trim());
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleOpenMoveDrawer = (deck: StudyDeck) => {
    if (movingDeckId === deck.id) {
      setMovingDeckId(null);
      return;
    }
    setMovingDeckId(deck.id);
    setMoveFolderDraft(deck.folderId ?? '');
    setMoveParentDraft(deck.parentDeckId ?? '');
  };

  const handleApplyMove = (deckId: string) => {
    onMoveDeck(deckId, moveFolderDraft || null, moveParentDraft || null);
    setMovingDeckId(null);
  };

  // --- CRUD Handlers for Deck, Flashcards, and Quiz Questions ---
  const handleSaveDeckEdit = (patch: {
    title: string;
    subject: string;
    sourceSummary: string;
  }) => {
    if (!editingDeck) return;
    onUpdateDeck({
      ...editingDeck,
      ...patch,
      updatedAt: new Date().toISOString().slice(0, 10),
    });
  };

  const handleSaveFlashcard = (draft: {
    front: string;
    back: string;
    conceptId: string;
    source?: SourceCitation;
  }) => {
    const today = new Date().toISOString().slice(0, 10);
    if (flashcardEditor.card) {
      const targetId = flashcardEditor.card.id;
      onUpdateDeck({
        ...activeDeck,
        updatedAt: today,
        flashcards: activeDeck.flashcards.map((fc) =>
          fc.id === targetId
            ? {
                ...fc,
                front: draft.front,
                back: draft.back,
                conceptId: draft.conceptId,
                source: draft.source,
              }
            : fc
        ),
      });
    } else {
      const newCard: Flashcard = {
        id: `${activeDeck.id}-fc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        front: draft.front,
        back: draft.back,
        conceptId: draft.conceptId,
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        source: draft.source,
      };
      const nextCards = [...activeDeck.flashcards, newCard];
      onUpdateDeck({
        ...activeDeck,
        updatedAt: today,
        flashcards: nextCards,
      });
      setCardIndex(nextCards.length - 1);
      setFlipped(false);
    }
  };

  const handleDeleteFlashcard = (cardId: string) => {
    const nextCards = activeDeck.flashcards.filter((fc) => fc.id !== cardId);
    onUpdateDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString().slice(0, 10),
      flashcards: nextCards,
    });
    setFlipped(false);
    setCardIndex((prev) => Math.max(0, Math.min(prev, nextCards.length - 1)));
  };

  const handleSaveQuizQuestion = (draft: Omit<QuizQuestion, 'id'>) => {
    const today = new Date().toISOString().slice(0, 10);
    if (quizEditor.question) {
      const targetId = quizEditor.question.id;
      onUpdateDeck({
        ...activeDeck,
        updatedAt: today,
        quiz: activeDeck.quiz.map((q) =>
          q.id === targetId ? { ...draft, id: targetId } : q
        ),
      });
    } else {
      const newQ: QuizQuestion = {
        ...draft,
        id: `${activeDeck.id}-q-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      onUpdateDeck({
        ...activeDeck,
        updatedAt: today,
        quiz: [...activeDeck.quiz, newQ],
      });
    }
  };

  const handleDeleteQuizQuestion = (questionId: string) => {
    onUpdateDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString().slice(0, 10),
      quiz: activeDeck.quiz.filter((q) => q.id !== questionId),
    });
  };

  const handleToggleStarQuizQuestion = (questionId: string) => {
    onUpdateDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString().slice(0, 10),
      quiz: activeDeck.quiz.map((q) =>
        q.id === questionId ? { ...q, starred: !q.starred } : q
      ),
    });
  };

  const handleQuizRegenerated = (updatedQuiz: QuizQuestion[], modelLabel: string) => {
    onUpdateDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString().slice(0, 10),
      generatedBy: modelLabel || activeDeck.generatedBy,
      quiz: updatedQuiz,
    });
    // Reset attempt state for newly regenerated questions while leaving starred questions clean
    setSelectedOptions({});
    setTrueFalseChoices({});
    setMatchingSelections({});
    setMatchingChecked({});
    setFillBlankInputs({});
    setFillBlankChecked({});
    setFreeResponses({});
    setFreeGrades({});
    setQuizFilter('all');
    setQuizPage(0);
    setTab('quiz');
  };

  // --- Drag-and-Drop Helpers ---
  const parseDragPayload = (e: React.DragEvent): ActiveDragPayload | null => {
    if (activeDrag) return activeDrag;
    try {
      const raw = e.dataTransfer.getData('application/x-quizzedlet-drag');
      if (raw) return JSON.parse(raw) as ActiveDragPayload;
    } catch {
      // Ignore malformed dataTransfer
    }
    return null;
  };

  const startDragPayload = (e: React.DragEvent, payload: ActiveDragPayload) => {
    setActiveDrag(payload);
    e.dataTransfer.effectAllowed = 'copyMove';
    try {
      e.dataTransfer.setData('application/x-quizzedlet-drag', JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', payload.kind === 'flashcard' ? payload.cardId : payload.deckId);
    } catch {
      // Some environments disallow custom MIME types
    }
  };

  const clearDragState = () => {
    setActiveDrag(null);
    setDropTarget(null);
  };

  const canDropOnDeck = (drag: ActiveDragPayload | null, targetDeck: StudyDeck): string | null => {
    if (!drag) return null;
    if (drag.kind === 'flashcard') {
      return drag.deckId !== targetDeck.id ? 'Copy / Move card' : null;
    }
    if (drag.deckId === targetDeck.id) return null;
    const draggedDeck = decks.find((d) => d.id === drag.deckId);
    if (!draggedDeck) return null;
    // Prevent dropping onto a descendant
    const descendants = getDescendantDeckIds(decks, drag.deckId);
    if (descendants.has(targetDeck.id)) return null;

    const draggedIsSubdeck = Boolean(draggedDeck.parentDeckId);
    const targetIsSubdeck = Boolean(targetDeck.parentDeckId);

    if (draggedIsSubdeck && targetIsSubdeck) {
      return 'Merge subdecks';
    }
    if (!draggedIsSubdeck && !targetIsSubdeck) {
      return 'Merge into subdecks';
    }
    if (draggedIsSubdeck && !targetIsSubdeck && draggedDeck.parentDeckId !== targetDeck.id) {
      return 'Move under deck';
    }
    return null;
  };

  const handleDropOnFolder = (e: React.DragEvent, targetFolderId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    const drag = parseDragPayload(e);
    clearDragState();
    if (!drag || drag.kind === 'flashcard') return;

    const draggedDeck = decks.find((d) => d.id === drag.deckId);
    if (!draggedDeck) return;

    if (draggedDeck.parentDeckId) {
      // Pulling a subdeck out onto a folder or Unfiled promotes it into its own standalone deck
      onPromoteSubdeck(draggedDeck.id, targetFolderId);
    } else {
      onMoveDeck(draggedDeck.id, targetFolderId, null);
    }
  };

  const handleDropOnDeck = (e: React.DragEvent, targetDeck: StudyDeck) => {
    e.preventDefault();
    e.stopPropagation();
    const drag = parseDragPayload(e);
    clearDragState();
    if (!drag) return;

    if (drag.kind === 'flashcard') {
      if (drag.deckId !== targetDeck.id) {
        setTransferPrompt({
          sourceDeckId: drag.deckId,
          cardId: drag.cardId,
          targetDeckId: targetDeck.id,
        });
      }
      return;
    }

    if (drag.deckId === targetDeck.id) return;
    const draggedDeck = decks.find((d) => d.id === drag.deckId);
    if (!draggedDeck) return;
    const descendants = getDescendantDeckIds(decks, drag.deckId);
    if (descendants.has(targetDeck.id)) return;

    const draggedIsSubdeck = Boolean(draggedDeck.parentDeckId);
    const targetIsSubdeck = Boolean(targetDeck.parentDeckId);

    if (draggedIsSubdeck && targetIsSubdeck) {
      setMergePrompt({
        mode: 'subdecks-combine',
        sourceDeckId: draggedDeck.id,
        targetDeckId: targetDeck.id,
      });
    } else if (!draggedIsSubdeck && !targetIsSubdeck) {
      setMergePrompt({
        mode: 'decks-into-subdecks',
        sourceDeckId: draggedDeck.id,
        targetDeckId: targetDeck.id,
      });
    } else if (draggedIsSubdeck && !targetIsSubdeck && draggedDeck.parentDeckId !== targetDeck.id) {
      onMoveDeck(draggedDeck.id, targetDeck.folderId ?? null, targetDeck.id);
    }
  };

  // --- Right-Click Context Menu Builders ---
  const openFolderContextMenu = (e: React.MouseEvent, folder: StudyFolder | null) => {
    e.preventDefault();
    e.stopPropagation();
    const items: ContextMenuItem[] = [
      {
        id: 'new-deck',
        label: folder ? `New Deck in "${folder.name}"` : 'New Unfiled Deck',
        icon: <Plus className="h-3.5 w-3.5" />,
        onSelect: () => onOpenNewDeck({ folderId: folder?.id ?? null, parentDeckId: null }),
      },
    ];
    if (folder) {
      items.push(
        {
          id: 'rename-folder',
          label: 'Rename Folder',
          icon: <Pencil className="h-3.5 w-3.5" />,
          onSelect: () => {
            setRenamingFolderId(folder.id);
            setRenameFolderDraft(folder.name);
          },
        },
        {
          id: 'delete-folder',
          label: 'Delete Folder (Keep Decks)',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          dividerBefore: true,
          onSelect: () => onDeleteFolder(folder.id),
        }
      );
    }
    setContextMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      heading: folder ? folder.name : 'Unfiled Decks',
      items,
    });
  };

  const openDeckContextMenu = (e: React.MouseEvent, deck: StudyDeck) => {
    e.preventDefault();
    e.stopPropagation();
    const isSubdeck = Boolean(deck.parentDeckId);
    const otherTopDecks = decks.filter((d) => d.id !== deck.id && !d.parentDeckId);
    const otherSubdecks = decks.filter((d) => d.id !== deck.id && Boolean(d.parentDeckId));

    const items: ContextMenuItem[] = [
      {
        id: 'edit-deck',
        label: isSubdeck ? 'Edit Subdeck…' : 'Edit Deck…',
        icon: <Pencil className="h-3.5 w-3.5" />,
        onSelect: () => setEditingDeck(deck),
      },
      {
        id: 'expand-deck',
        label: 'Add Files & Expand Deck…',
        icon: <FilePlus2 className="h-3.5 w-3.5" />,
        onSelect: () => onOpenNewDeck({ appendToDeckId: deck.id }),
      },
      {
        id: 'regenerate-quiz',
        label: 'Regenerate Quiz…',
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        onSelect: () => {
          onSelectDeck(deck.id);
          setTab('quiz');
          setRegenerateQuizOpen(true);
        },
      },
      {
        id: 'add-subdeck',
        label: 'Add Subdeck…',
        icon: <Plus className="h-3.5 w-3.5" />,
        onSelect: () =>
          onOpenNewDeck({ folderId: deck.folderId ?? null, parentDeckId: deck.id }),
      },
      {
        id: 'move-deck',
        label: 'Move to Folder / Parent…',
        icon: <FolderInput className="h-3.5 w-3.5" />,
        dividerBefore: true,
        onSelect: () => handleOpenMoveDrawer(deck),
      },
    ];

    if (isSubdeck) {
      items.push(
        {
          id: 'promote-subdeck',
          label: 'Pull Out as Standalone Deck',
          icon: <ArrowUpRight className="h-3.5 w-3.5" />,
          onSelect: () => onPromoteSubdeck(deck.id),
        },
        {
          id: 'merge-subdeck',
          label: 'Merge into Another Subdeck…',
          icon: <GitMerge className="h-3.5 w-3.5" />,
          disabled: otherSubdecks.length === 0,
          onSelect: () =>
            setMergePrompt({
              mode: 'subdecks-combine',
              sourceDeckId: deck.id,
              targetDeckId: '',
            }),
        }
      );
    } else {
      items.push({
        id: 'merge-deck',
        label: 'Merge with Another Deck…',
        icon: <GitMerge className="h-3.5 w-3.5" />,
        disabled: otherTopDecks.length === 0,
        onSelect: () =>
          setMergePrompt({
            mode: 'decks-into-subdecks',
            sourceDeckId: deck.id,
            targetDeckId: '',
          }),
      });
    }

    if (decks.length > 1) {
      items.push({
        id: 'delete-deck',
        label: isSubdeck ? 'Delete Subdeck' : 'Delete Deck',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        dividerBefore: true,
        onSelect: () => onDeleteDeck(deck.id),
      });
    }

    setContextMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      heading: deck.title,
      items,
    });
  };

  const openFlashcardContextMenu = (e: React.MouseEvent, card: Flashcard) => {
    e.preventDefault();
    e.stopPropagation();
    const hasOtherDecks = decks.length > 1;
    setContextMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      heading: `Flashcard ${cardIndex + 1} of ${activeDeck.flashcards.length}`,
      items: [
        {
          id: 'edit-card',
          label: 'Edit Flashcard…',
          icon: <Pencil className="h-3.5 w-3.5" />,
          onSelect: () => setFlashcardEditor({ open: true, card }),
        },
        {
          id: 'add-card',
          label: 'Add New Flashcard…',
          icon: <Plus className="h-3.5 w-3.5" />,
          onSelect: () => setFlashcardEditor({ open: true, card: null }),
        },
        {
          id: 'copy-card',
          label: 'Copy to Deck / Subdeck…',
          icon: <Copy className="h-3.5 w-3.5" />,
          dividerBefore: true,
          disabled: !hasOtherDecks,
          onSelect: () =>
            setTransferPrompt({
              sourceDeckId: activeDeck.id,
              cardId: card.id,
              targetDeckId: '',
              preferredMode: 'copy',
            }),
        },
        {
          id: 'move-card',
          label: 'Move to Deck / Subdeck…',
          icon: <MoveRight className="h-3.5 w-3.5" />,
          disabled: !hasOtherDecks,
          onSelect: () =>
            setTransferPrompt({
              sourceDeckId: activeDeck.id,
              cardId: card.id,
              targetDeckId: '',
              preferredMode: 'move',
            }),
        },
        {
          id: 'delete-card',
          label: 'Delete Flashcard',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          dividerBefore: true,
          onSelect: () => handleDeleteFlashcard(card.id),
        },
      ],
    });
  };

  const openQuizContextMenu = (e: React.MouseEvent, question: QuizQuestion, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      heading: `Question ${idx + 1} · ${getQuizTypeLabel(question.type)}`,
      items: [
        {
          id: 'star-quiz',
          label: question.starred
            ? 'Unstar Question (Allow Regeneration)'
            : 'Star / Keep Question on Regenerate',
          icon: (
            <Star
              className={`h-3.5 w-3.5 ${
                question.starred ? 'fill-amber-500 text-amber-500' : ''
              }`}
            />
          ),
          onSelect: () => handleToggleStarQuizQuestion(question.id),
        },
        {
          id: 'edit-quiz',
          label: 'Edit Question…',
          icon: <Pencil className="h-3.5 w-3.5" />,
          onSelect: () => setQuizEditor({ open: true, question }),
        },
        {
          id: 'add-quiz',
          label: 'Add New Question…',
          icon: <Plus className="h-3.5 w-3.5" />,
          onSelect: () => setQuizEditor({ open: true, question: null }),
        },
        {
          id: 'delete-quiz',
          label: 'Delete Question',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          dividerBefore: true,
          onSelect: () => handleDeleteQuizQuestion(question.id),
        },
      ],
    });
  };

  const renderDeckNode = (node: DeckTreeNode) => {
    const { deck, depth, children, subdeckCount } = node;
    const isSelected = deck.id === activeDeck.id;
    const isSubdeck = Boolean(deck.parentDeckId);
    const m = calculateDeckMastery(deck);
    const hasChildren = children.length > 0;
    const isCollapsed = Boolean(collapsedDecks[deck.id]);
    const isMoving = movingDeckId === deck.id;
    const validParents = isMoving
      ? getValidParentCandidates(decks, deck.id)
      : [];
    const dropHint = canDropOnDeck(activeDrag, deck);
    const isDragTarget =
      dropTarget?.kind === 'deck' && dropTarget.id === deck.id && Boolean(dropHint);

    return (
      <li key={deck.id}>
        <div
          draggable
          data-deck-id={deck.id}
          onDragStart={(e) => {
            e.stopPropagation();
            startDragPayload(e, {
              kind: isSubdeck ? 'subdeck' : 'deck',
              deckId: deck.id,
            });
          }}
          onDragEnd={clearDragState}
          onDragOver={(e) => {
            if (!canDropOnDeck(activeDrag, deck)) return;
            e.preventDefault();
            e.stopPropagation();
            if (dropTarget?.kind !== 'deck' || dropTarget.id !== deck.id) {
              setDropTarget({ kind: 'deck', id: deck.id });
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropTarget((prev) =>
                prev?.kind === 'deck' && prev.id === deck.id ? null : prev
              );
            }
          }}
          onDrop={(e) => handleDropOnDeck(e, deck)}
          onContextMenu={(e) => openDeckContextMenu(e, deck)}
          className={`group relative transition-colors ${
            isDragTarget
              ? 'bg-blue-100/90 ring-2 ring-inset ring-blue-600 dark:bg-blue-950/70 dark:ring-blue-400'
              : isSelected
              ? 'bg-blue-50/80 dark:bg-blue-950/35'
              : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
          }`}
          style={{ paddingLeft: `${10 + Math.min(depth, 4) * 16}px` }}
        >
          {isDragTarget && dropHint && (
            <div className="pointer-events-none flex items-center justify-between bg-blue-700 px-2.5 py-0.5 text-[10px] font-semibold text-white">
              <span>{dropHint}</span>
            </div>
          )}

          <div className="flex items-start gap-1 py-2.5 pr-2">
            <span
              title="Drag to move, pull out, or merge"
              className="mt-0.5 inline-flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-slate-300 opacity-60 group-hover:opacity-100 dark:text-slate-600"
            >
              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            </span>

            {hasChildren ? (
              <button
                type="button"
                onClick={() =>
                  setCollapsedDecks((prev) => ({
                    ...prev,
                    [deck.id]: !prev[deck.id],
                  }))
                }
                aria-label={isCollapsed ? `Expand subdecks of ${deck.title}` : `Collapse subdecks of ${deck.title}`}
                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            ) : (
              <span className="mt-0.5 inline-flex h-5 w-4 shrink-0 items-center justify-center text-slate-300 dark:text-slate-700">
                {depth > 0 ? <CornerDownRight className="h-3 w-3" aria-hidden="true" /> : null}
              </span>
            )}

            <button
              type="button"
              onClick={() => onSelectDeck(deck.id)}
              aria-current={isSelected ? 'true' : undefined}
              className="min-w-0 flex-1 text-left"
            >
              <div className="truncate text-sm font-semibold text-slate-950 dark:text-slate-100">
                {deck.title}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">{deck.flashcards.length}c</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{deck.quiz.length}q</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{m.masteryPercent}%</span>
                {subdeckCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-blue-700 dark:text-blue-400">
                      {subdeckCount} subdeck{subdeckCount === 1 ? '' : 's'}
                    </span>
                  </>
                )}
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                title={isSubdeck ? 'Edit subdeck' : 'Edit deck'}
                aria-label={`Edit deck '${deck.title}'`}
                onClick={() => setEditingDeck(deck)}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                title="Add subdeck"
                aria-label={`Add subdeck under '${deck.title}'`}
                onClick={() =>
                  onOpenNewDeck({
                    folderId: deck.folderId ?? null,
                    parentDeckId: deck.id,
                  })
                }
                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Move to folder or parent deck"
                aria-label={`Move deck '${deck.title}'`}
                onClick={() => handleOpenMoveDrawer(deck)}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <FolderInput className="h-3.5 w-3.5" />
              </button>
              {decks.length > 1 && (
                <button
                  type="button"
                  title="Delete deck"
                  onClick={() => onDeleteDeck(deck.id)}
                  aria-label={`Delete deck '${deck.title}'`}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {isMoving && (
            <div className="mb-2.5 mr-3 ml-5 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Course Folder
                </label>
                <select
                  value={moveFolderDraft}
                  onChange={(e) => {
                    setMoveFolderDraft(e.target.value);
                    setMoveParentDraft('');
                  }}
                  aria-label="Move deck to course folder"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Unfiled</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Parent Deck (Optional Subdeck)
                </label>
                <select
                  value={moveParentDraft}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setMoveParentDraft(pid);
                    if (pid) {
                      const parent = decks.find((d) => d.id === pid);
                      if (parent) setMoveFolderDraft(parent.folderId ?? '');
                    }
                  }}
                  aria-label="Set parent deck"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">None (Top-level deck)</option>
                  {validParents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setMovingDeckId(null)}
                  className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyMove(deck.id)}
                  className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 dark:bg-blue-600"
                >
                  Save
                </button>
              </div>
            </div>
          )}
        </div>

        {hasChildren && !isCollapsed && (
          <ul className="border-l border-slate-200/80 dark:border-slate-800/80" style={{ marginLeft: `${20 + Math.min(depth, 4) * 16}px` }}>
            {children.map((child) => renderDeckNode(child))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col lg:flex-row">
      {/* Left Course Folder & Subdeck Library Sidebar */}
      <aside className="w-full shrink-0 border-b border-slate-200 bg-white lg:min-h-[calc(100vh-3.5rem)] lg:w-80 lg:border-r lg:border-b-0 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Courses & Decks ({decks.length})
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCreatingFolder((prev) => !prev)}
              aria-label="Create new course folder"
              title="New Course Folder"
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Folder</span>
            </button>
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {creatingFolder && (
          <form
            onSubmit={handleSubmitNewFolder}
            className="border-b border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60"
          >
            <label
              htmlFor="new-folder-name-input"
              className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
            >
              New Course Folder
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="new-folder-name-input"
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. CMPT 201 — Systems"
                className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                className="rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600"
              >
                Add
              </button>
              <button
                type="button"
                aria-label="Cancel creating folder"
                onClick={() => {
                  setCreatingFolder(false);
                  setNewFolderName('');
                }}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        )}

        {activeDrag?.kind === 'subdeck' && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget({ kind: 'pullout', id: 'standalone' });
            }}
            onDragLeave={() =>
              setDropTarget((prev) => (prev?.kind === 'pullout' ? null : prev))
            }
            onDrop={(e) => {
              e.preventDefault();
              const drag = parseDragPayload(e);
              clearDragState();
              if (drag?.kind === 'subdeck') {
                onPromoteSubdeck(drag.deckId);
              }
            }}
            className={`mx-3 my-2 flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs font-medium transition-colors ${
              dropTarget?.kind === 'pullout'
                ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-200'
                : 'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Drop here to pull out as standalone deck</span>
          </div>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-900">
          {folderGroups.map((group) => {
            const groupKey = group.folder?.id ?? '__unfiled__';
            const isCollapsed = Boolean(collapsedFolders[groupKey]);
            const isRenaming = group.folder && renamingFolderId === group.folder.id;
            const isFolderDropActive =
              dropTarget?.kind === 'folder' &&
              dropTarget.id === groupKey &&
              (activeDrag?.kind === 'deck' || activeDrag?.kind === 'subdeck');

            return (
              <section key={groupKey} aria-label={group.folder ? group.folder.name : 'Unfiled Decks'}>
                <div
                  data-folder-id={groupKey}
                  onContextMenu={(e) => openFolderContextMenu(e, group.folder)}
                  onDragOver={(e) => {
                    if (!activeDrag || activeDrag.kind === 'flashcard') return;
                    e.preventDefault();
                    if (dropTarget?.kind !== 'folder' || dropTarget.id !== groupKey) {
                      setDropTarget({ kind: 'folder', id: groupKey });
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropTarget((prev) =>
                        prev?.kind === 'folder' && prev.id === groupKey ? null : prev
                      );
                    }
                  }}
                  onDrop={(e) => handleDropOnFolder(e, group.folder?.id ?? null)}
                  className={`group flex items-center justify-between gap-1 px-3 py-2 transition-colors ${
                    isFolderDropActive
                      ? 'bg-blue-100/90 ring-2 ring-inset ring-blue-600 dark:bg-blue-950/60 dark:ring-blue-400'
                      : 'bg-slate-50/70 dark:bg-slate-900/40'
                  }`}
                >
                  {isRenaming && group.folder ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        onRenameFolder(group.folder!.id, renameFolderDraft);
                        setRenamingFolderId(null);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renameFolderDraft}
                        onChange={(e) => setRenameFolderDraft(e.target.value)}
                        aria-label="Rename course folder"
                        className="min-w-0 flex-1 rounded border border-blue-500 bg-white px-2 py-0.5 text-xs text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        aria-label="Save folder name"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel rename"
                        onClick={() => setRenamingFolderId(null)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedFolders((prev) => ({
                            ...prev,
                            [groupKey]: !prev[groupKey],
                          }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        )}
                        {group.folder ? (
                          isCollapsed ? (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                          ) : (
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                          )
                        ) : (
                          <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        )}
                        <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {group.folder ? group.folder.name : 'Unfiled Decks'}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                          ({group.totalDecks})
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          title={group.folder ? `New deck in ${group.folder.name}` : 'New unfiled deck'}
                          aria-label={group.folder ? `Add deck to ${group.folder.name}` : 'Add unfiled deck'}
                          onClick={() =>
                            onOpenNewDeck({
                              folderId: group.folder?.id ?? null,
                              parentDeckId: null,
                            })
                          }
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        {group.folder && (
                          <>
                            <button
                              type="button"
                              title="Rename folder"
                              aria-label={`Rename folder '${group.folder.name}'`}
                              onClick={() => {
                                setRenamingFolderId(group.folder!.id);
                                setRenameFolderDraft(group.folder!.name);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title="Delete folder (keeps decks)"
                              aria-label={`Delete folder '${group.folder.name}'`}
                              onClick={() => onDeleteFolder(group.folder!.id)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {!isCollapsed && (
                  group.roots.length > 0 ? (
                    <ul className="divide-y divide-slate-100/70 dark:divide-slate-900/70">
                      {group.roots.map((node) => renderDeckNode(node))}
                    </ul>
                  ) : (
                    <div className="px-8 py-3 text-xs text-slate-400 dark:text-slate-500">
                      No decks yet —{' '}
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewDeck({
                            folderId: group.folder?.id ?? null,
                            parentDeckId: null,
                          })
                        }
                        className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                      >
                        add deck
                      </button>
                    </div>
                  )
                )}
              </section>
            );
          })}
        </div>
      </aside>

      {/* Main Study Viewport */}
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:py-8">
        {/* Global / In-Deck Search for Flashcards, Quizzes, and Key Concepts */}
        <StudySearchBar
          decks={decks}
          activeDeckId={activeDeck.id}
          onSelectResult={handleSelectSearchResult}
        />

        {/* Contextual Header, Breadcrumb & Mode Switcher */}
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
          <div className="min-w-0">
            {(breadcrumb.folder || breadcrumb.ancestors.length > 0) && (
              <nav
                aria-label="Deck hierarchy breadcrumb"
                className="mb-1.5 flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-slate-400"
              >
                {breadcrumb.folder && (
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                    <Folder className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    <span>{breadcrumb.folder.name}</span>
                  </span>
                )}
                {breadcrumb.ancestors.map((ancestor) => (
                  <span key={ancestor.id} className="inline-flex items-center gap-1">
                    <ChevronRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => onSelectDeck(ancestor.id)}
                      className="hover:text-blue-700 hover:underline dark:hover:text-blue-400"
                    >
                      {ancestor.title}
                    </button>
                  </span>
                ))}
                <ChevronRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                <span className="text-slate-900 dark:text-slate-100">{activeDeck.title}</span>
              </nav>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{activeDeck.subject}</span>
              <span aria-hidden="true">·</span>
              <span>Generated by {activeDeck.generatedBy}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onJumpToBackends}
                className="font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                {activeRouteLabel}
              </button>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
              {activeDeck.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
              {activeDeck.sourceSummary}
            </p>

            {/* Universal Deck Editing Toolbar (Shared identically across Web, Windows EXE, and Android APK) */}
            <div
              role="toolbar"
              aria-label="Deck actions"
              className="mt-3 flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => setEditingDeck(activeDeck)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit Deck</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenNewDeck({ appendToDeckId: activeDeck.id })}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs font-medium text-blue-800 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-950/70"
              >
                <FilePlus2 className="h-3 w-3" aria-hidden="true" />
                <span>Add Files &amp; Expand</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenNewDeck({
                    folderId: activeDeck.folderId ?? null,
                    parentDeckId: activeDeck.id,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add Subdeck</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenMoveDrawer(activeDeck)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
              >
                <FolderInput className="h-3 w-3" aria-hidden="true" />
                <span>Move</span>
              </button>
              {(() => {
                const isSub = Boolean(activeDeck.parentDeckId);
                const mergeTarget = isSub
                  ? decks.find((d) => d.id !== activeDeck.id && Boolean(d.parentDeckId))
                  : decks.find((d) => d.id !== activeDeck.id && !d.parentDeckId);
                if (!mergeTarget) return null;
                return (
                  <button
                    type="button"
                    onClick={() =>
                      setMergePrompt({
                        mode: isSub ? 'subdecks-combine' : 'decks-into-subdecks',
                        sourceDeckId: activeDeck.id,
                        targetDeckId: mergeTarget.id,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <GitMerge className="h-3 w-3" aria-hidden="true" />
                    <span>{isSub ? 'Merge Subdeck' : 'Merge Deck'}</span>
                  </button>
                );
              })()}
              {activeDeck.parentDeckId && (
                <button
                  type="button"
                  onClick={() => onPromoteSubdeck(activeDeck.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  <span>Pull Out as Deck</span>
                </button>
              )}
              {decks.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteDeck(activeDeck.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-600 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-800 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Study modes"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-end dark:bg-slate-900"
          >
            {(
              [
                { id: 'flashcards', label: `Flashcards (${activeDeck.flashcards.length})` },
                { id: 'quiz', label: `Quiz (${activeDeck.quiz.length})` },
                { id: 'graph', label: `Concept Graph (${activeDeck.concepts.length})` },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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

        {/* Summary Strip (Unboxed clean metrics) */}
        <div className="grid grid-cols-2 gap-6 border-b border-slate-200 py-4 sm:grid-cols-4 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Deck Mastery</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mastery.masteryPercent}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Mastered Cards</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mastery.masteredCount} / {mastery.totalCards}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Quiz Accuracy</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {mcqStats.answered > 0
                ? `${Math.round((mcqStats.correct / mcqStats.answered) * 100)}%`
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Concept Nodes</div>
            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
              {activeDeck.concepts.length}
            </div>
          </div>
        </div>

        {/* Direct Subdecks Strip (when current deck contains lecture/week/concept subdecks) */}
        {directSubdecks.length > 0 && (
          <div className="border-b border-slate-200 py-3.5 dark:border-slate-800">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Subdecks ({directSubdecks.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  onOpenNewDeck({
                    folderId: activeDeck.folderId ?? null,
                    parentDeckId: activeDeck.id,
                  })
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>New Subdeck</span>
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {directSubdecks.map((sub) => {
                const sm = calculateDeckMastery(sub);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    draggable
                    onDragStart={(e) =>
                      startDragPayload(e, { kind: 'subdeck', deckId: sub.id })
                    }
                    onDragEnd={clearDragState}
                    onContextMenu={(e) => openDeckContextMenu(e, sub)}
                    onClick={() => onSelectDeck(sub.id)}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left transition-colors hover:border-blue-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-600"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {sub.title}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {sub.flashcards.length} cards · {sub.quiz.length} quiz · {sm.masteryPercent}%
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 1: FLASHCARDS */}
        {tab === 'flashcards' && !currentCard && (
          <div className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              {directSubdecks.length > 0
                ? `Organized into ${directSubdecks.length} subdeck${directSubdecks.length === 1 ? '' : 's'}`
                : 'No flashcards in this deck yet'}
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {directSubdecks.length > 0
                ? 'Choose a subdeck below (or from the sidebar) to review its flashcards, quizzes, and concept map.'
                : 'This deck has no direct flashcards. Add a flashcard manually or upload files to generate new cards.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {directSubdecks.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => onSelectDeck(sub.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <span>Open {sub.title}</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFlashcardEditor({ open: true, card: null })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Flashcard</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenNewDeck({ appendToDeckId: activeDeck.id })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Files &amp; Expand</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'flashcards' && currentCard && (
          <div className="mt-6 max-w-3xl">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                Card {safeCardIndex + 1} of {displayedFlashcards.length} · Interval {currentCard.intervalDays}d · Ease {currentCard.easeFactor.toFixed(2)}
                {isShuffled && (
                  <span className="ml-2 font-sans font-semibold text-blue-700 dark:text-blue-400">
                    · Shuffled
                  </span>
                )}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFlashcardEditor({ open: true, card: currentCard })}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span>Edit Card</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlashcardEditor({ open: true, card: null })}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>Add Card</span>
                </button>
                {decks.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setTransferPrompt({
                        sourceDeckId: activeDeck.id,
                        cardId: currentCard.id,
                        targetDeckId: '',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy / Move</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteFlashcard(currentCard.id)}
                  aria-label="Delete current flashcard"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-600 hover:border-red-200 hover:bg-red-50 dark:border-slate-800 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            <div
              draggable
              data-testid="active-flashcard-surface"
              onDragStart={(e) =>
                startDragPayload(e, {
                  kind: 'flashcard',
                  deckId: activeDeck.id,
                  cardId: currentCard.id,
                })
              }
              onDragEnd={clearDragState}
              onContextMenu={(e) => openFlashcardContextMenu(e, currentCard)}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
            >
              <button
                type="button"
                onClick={() => setFlipped((prev) => !prev)}
                aria-label={flipped ? 'Show flashcard question' : 'Reveal flashcard answer'}
                className="flex min-h-[240px] w-full flex-col justify-between p-8 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                    {flipped ? 'Answer' : 'Prompt'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                    <GripVertical className="h-3 w-3" aria-hidden="true" />
                    <span className="hidden sm:inline">Drag to deck or right-click</span>
                  </span>
                </div>
                <p className="my-6 text-lg leading-relaxed font-medium text-slate-950 sm:text-xl dark:text-slate-100">
                  {flipped ? currentCard.back : currentCard.front}
                </p>
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {flipped ? 'Rate recall strength below to schedule next review' : 'Click card or press Space to reveal answer'}
                </span>
              </button>

              {currentCard.source && (() => {
                const source = currentCard.source;
                const citationLabel = formatSourceCitation(source);
                const isOpening = openingSourceKey === `fc-${currentCard.id}`;

                return (
                  <div
                    aria-label="Flashcard source citation"
                    onClick={(e) => e.stopPropagation()}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/75 px-6 py-2.5 text-xs dark:border-slate-800/80 dark:bg-slate-950/50"
                  >
                    {!flipped ? (
                      /* Question (front) face: blurred spoiler pill + inline Show/Hide toggle */
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                          <span>Source</span>
                        </span>

                        {frontSourceRevealed ? (
                          <button
                            type="button"
                            disabled={isOpening}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenSource(source, `fc-${currentCard.id}`);
                            }}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-1 font-mono text-[11px] font-medium text-blue-800 transition-colors hover:bg-blue-100 hover:underline dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80"
                          >
                            <span className="truncate">{citationLabel}</span>
                            {isOpening ? (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                            ) : (
                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          <span
                            data-testid="flashcard-source-spoiler"
                            className="inline-flex max-w-[260px] items-center rounded-md bg-slate-200/90 px-2.5 py-1 font-mono text-[11px] text-slate-600 select-none dark:bg-slate-800 dark:text-slate-300"
                          >
                            <span className="truncate blur-[5px]" aria-hidden="true">
                              {citationLabel}
                            </span>
                            <span className="sr-only">Source citation hidden</span>
                          </span>
                        )}

                        <button
                          type="button"
                          aria-expanded={frontSourceRevealed}
                          aria-label={frontSourceRevealed ? 'Hide source citation' : 'Show source citation'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFrontSourceRevealed((prev) => !prev);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                        >
                          {frontSourceRevealed ? (
                            <>
                              <EyeOff className="h-3 w-3" aria-hidden="true" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              <span>Show source</span>
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      /* Answer (back) face: unmasked and directly clickable */
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Source:
                        </span>
                        <button
                          type="button"
                          disabled={isOpening}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleOpenSource(source, `fc-${currentCard.id}`);
                          }}
                          className="inline-flex max-w-full items-center gap-1.5 font-mono text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-400"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{citationLabel}</span>
                          {isOpening ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                          ) : (
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex(
                      (prev) => (prev - 1 + displayedFlashcards.length) % displayedFlashcards.length
                    );
                  }}
                  aria-label="Previous flashcard"
                  className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlipped((prev) => !prev)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Flip</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setCardIndex((prev) => (prev + 1) % displayedFlashcards.length);
                  }}
                  aria-label="Next flashcard"
                  className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-pressed={isShuffled}
                  disabled={displayedFlashcards.length < 2}
                  onClick={handleToggleShuffle}
                  title={isShuffled ? 'Return flashcards to original order' : 'Shuffle flashcard order'}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-medium transition-colors disabled:opacity-45 ${
                    isShuffled
                      ? 'border-blue-600 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isShuffled ? 'Shuffled' : 'Shuffle'}</span>
                </button>
                {isShuffled && displayedFlashcards.length > 1 && (
                  <button
                    type="button"
                    onClick={handleReshuffle}
                    aria-label="Reshuffle flashcards"
                    title="Generate a new random card order"
                    className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reshuffle</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2" aria-label="Spaced repetition rating">
                {(
                  [
                    { rating: 'again', label: 'Again', tone: 'text-red-700 border-red-200 hover:bg-red-50 dark:text-red-300 dark:border-red-900/60 dark:hover:bg-red-950/40' },
                    { rating: 'hard', label: 'Hard', tone: 'text-amber-700 border-amber-200 hover:bg-amber-50 dark:text-amber-300 dark:border-amber-900/60 dark:hover:bg-amber-950/40' },
                    { rating: 'good', label: 'Good', tone: 'text-emerald-700 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-300 dark:border-emerald-900/60 dark:hover:bg-emerald-950/40' },
                    { rating: 'easy', label: 'Easy', tone: 'text-blue-700 border-blue-200 hover:bg-blue-50 dark:text-blue-300 dark:border-blue-900/60 dark:hover:bg-blue-950/40' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.rating}
                    type="button"
                    onClick={() => handleRateCard(btn.rating)}
                    className={`h-10 rounded-lg border bg-white px-4 text-sm font-medium transition-colors dark:bg-slate-900 ${btn.tone}`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: QUIZ */}
        {tab === 'quiz' && (() => {
          const isQuestionAnswered = (q: QuizQuestion): boolean => {
            if (q.type === 'mcq') return selectedOptions[q.id] !== undefined;
            if (q.type === 'true-false') return trueFalseChoices[q.id] !== undefined;
            if (q.type === 'matching') return Boolean(matchingChecked[q.id]);
            if (q.type === 'fill-blank') return Boolean(fillBlankChecked[q.id]);
            return Boolean(freeGrades[q.id]);
          };

          const isQuestionIncorrect = (q: QuizQuestion): boolean => {
            if (q.type === 'mcq') {
              return selectedOptions[q.id] !== undefined && selectedOptions[q.id] !== q.correctIndex;
            }
            if (q.type === 'true-false') {
              return (
                trueFalseChoices[q.id] !== undefined &&
                trueFalseChoices[q.id] !== Boolean(q.correctBoolean)
              );
            }
            if (q.type === 'matching') {
              return Boolean(matchingChecked[q.id] && matchingChecked[q.id].scorePct < 70);
            }
            if (q.type === 'fill-blank') {
              return Boolean(fillBlankChecked[q.id] && !fillBlankChecked[q.id].isCorrect);
            }
            return Boolean(freeGrades[q.id] && freeGrades[q.id].scorePct < 70);
          };

          const starredCount = activeDeck.quiz.filter((q) => Boolean(q.starred)).length;

          const filteredQuiz = activeDeck.quiz
            .map((q, originalIdx) => ({ q, originalIdx }))
            .filter(({ q }) => {
              if (quizFilter === 'starred') return Boolean(q.starred);
              if (quizFilter === 'unanswered') return !isQuestionAnswered(q);
              if (quizFilter === 'incorrect') return isQuestionIncorrect(q);
              return true;
            });

          const totalPages = Math.max(1, Math.ceil(filteredQuiz.length / QUIZ_PAGE_SIZE));
          const safePage = Math.min(quizPage, totalPages - 1);
          const pageItems = filteredQuiz.slice(
            safePage * QUIZ_PAGE_SIZE,
            safePage * QUIZ_PAGE_SIZE + QUIZ_PAGE_SIZE
          );

          const renderQuizCardHeader = (q: QuizQuestion, idx: number) => (
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>
                  Question {idx + 1} of {activeDeck.quiz.length} · {getQuizTypeLabel(q.type)}
                  {q.type === 'mcq' && q.options ? ` (${q.options.length} choices)` : ''}
                </span>
                {q.starred && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                    <span>Kept on regenerate</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={Boolean(q.starred)}
                  aria-label={
                    q.starred
                      ? `Unstar question ${idx + 1}`
                      : `Star question ${idx + 1} to keep on regenerate`
                  }
                  title={
                    q.starred
                      ? 'Starred — kept during quiz regeneration (click to unstar)'
                      : 'Star / save question to keep during quiz regeneration'
                  }
                  onClick={() => handleToggleStarQuizQuestion(q.id)}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                    q.starred
                      ? 'bg-amber-50 text-amber-600 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-400'
                      : 'text-slate-400 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/40 dark:hover:text-amber-400'
                  }`}
                >
                  <Star
                    className={`h-3.5 w-3.5 ${q.starred ? 'fill-amber-500 text-amber-500' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setQuizEditor({ open: true, question: q })}
                  aria-label={`Edit question ${idx + 1}`}
                  title="Edit question"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteQuizQuestion(q.id)}
                  aria-label={`Delete question ${idx + 1}`}
                  title="Delete question"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );

          const renderQuizSourceFooter = (q: QuizQuestion) =>
            q.source ? (
              <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-100 pt-2 text-xs dark:border-slate-800/80">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Source:
                </span>
                <button
                  type="button"
                  disabled={openingSourceKey === `q-${q.id}`}
                  onClick={() => void handleOpenSource(q.source!, `q-${q.id}`)}
                  className="inline-flex max-w-full items-center gap-1.5 font-mono text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{formatSourceCitation(q.source)}</span>
                  {openingSourceKey === `q-${q.id}` ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                </button>
              </div>
            ) : null;

          if (activeDeck.quiz.length === 0) {
            return (
              <div className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                  {directSubdecks.length > 0
                    ? `Quiz items live in ${directSubdecks.length} subdeck${directSubdecks.length === 1 ? '' : 's'}`
                    : 'No quiz questions in this deck'}
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  {directSubdecks.length > 0
                    ? 'Open any subdeck below or generate a fresh quiz for this deck.'
                    : 'Generate a fresh quiz with your chosen question formats or add a question manually.'}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {directSubdecks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => onSelectDeck(sub.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <span>Quiz: {sub.title}</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setRegenerateQuizOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Generate Quiz</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuizEditor({ open: true, question: null })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Question</span>
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div className="mt-6 max-w-3xl space-y-5">
              {/* Filter, Regenerate, Pagination, Add & Reset Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
                  {(
                    [
                      { id: 'all', label: `All (${activeDeck.quiz.length})` },
                      { id: 'starred', label: `Starred (${starredCount})` },
                      { id: 'unanswered', label: 'Unanswered' },
                      { id: 'incorrect', label: 'Needs Review' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => {
                        setQuizFilter(btn.id);
                        setQuizPage(0);
                      }}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        quizFilter === btn.id
                          ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRegenerateQuizOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Regenerate Quiz</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuizEditor({ open: true, question: null })}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Question</span>
                  </button>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => setQuizPage((p) => Math.max(0, p - 1))}
                        className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:hover:bg-slate-900"
                      >
                        Prev
                      </button>
                      <span>
                        Page {safePage + 1} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages - 1}
                        onClick={() => setQuizPage((p) => Math.min(totalPages - 1, p + 1))}
                        className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:hover:bg-slate-900"
                      >
                        Next
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOptions({});
                      setTrueFalseChoices({});
                      setMatchingSelections({});
                      setMatchingChecked({});
                      setFillBlankInputs({});
                      setFillBlankChecked({});
                      setFreeResponses({});
                      setFreeGrades({});
                      setQuizFilter('all');
                      setQuizPage(0);
                    }}
                    className="px-1.5 text-xs font-medium text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
                  >
                    Reset
                  </button>
                </div>
              </div>

              {pageItems.length === 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  No quiz questions match this filter.
                </div>
              )}

              {pageItems.map(({ q, originalIdx: idx }) => {
                // 1. MULTIPLE CHOICE
                if (q.type === 'mcq' && q.options) {
                  const chosen = selectedOptions[q.id];
                  const answered = chosen !== undefined;
                  const isCorrect = chosen === q.correctIndex;

                  return (
                    <article
                      key={q.id}
                      data-quiz-id={q.id}
                      data-quiz-card-type="mcq"
                      onContextMenu={(e) => openQuizContextMenu(e, q, idx)}
                      className={`rounded-xl border bg-white p-6 transition-shadow dark:bg-slate-900 ${
                        highlightedQuizId === q.id
                          ? 'border-blue-600 ring-2 ring-blue-500/35 dark:border-blue-400'
                          : q.starred
                            ? 'border-amber-300 dark:border-amber-800/80'
                            : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {renderQuizCardHeader(q, idx)}
                      <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                        {q.prompt}
                      </h2>

                      <div className="mt-4 space-y-2">
                        {q.options.map((opt, optIdx) => {
                          const selected = chosen === optIdx;
                          const rightOpt = answered && optIdx === q.correctIndex;
                          const wrongOpt = answered && selected && optIdx !== q.correctIndex;
                          const letter = String.fromCharCode(65 + optIdx);

                          let styleClass =
                            'border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200 dark:hover:border-slate-700';
                          if (rightOpt) {
                            styleClass =
                              'border-emerald-500 bg-emerald-50/80 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                          } else if (wrongOpt) {
                            styleClass =
                              'border-red-500 bg-red-50/80 text-red-950 dark:border-red-600 dark:bg-red-950/40 dark:text-red-200';
                          }

                          return (
                            <button
                              key={optIdx}
                              type="button"
                              onClick={() =>
                                setSelectedOptions((prev) => ({ ...prev, [q.id]: optIdx }))
                              }
                              className={`flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left text-sm transition-colors ${styleClass}`}
                            >
                              <span className="flex items-start gap-2.5">
                                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current/25 font-mono text-[11px] font-semibold opacity-75">
                                  {letter}
                                </span>
                                <span>{opt}</span>
                              </span>
                              {rightOpt && (
                                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                  Correct
                                </span>
                              )}
                              {wrongOpt && (
                                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400">
                                  <XCircle className="h-4 w-4" aria-hidden="true" />
                                  Incorrect
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {answered && (
                        <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {isCorrect ? 'Correct: ' : 'Explanation: '}
                            </span>
                            {q.explanation}
                          </div>
                          {renderQuizSourceFooter(q)}
                        </div>
                      )}
                    </article>
                  );
                }

                // 2. TRUE / FALSE
                if (q.type === 'true-false') {
                  const chosen = trueFalseChoices[q.id];
                  const answered = chosen !== undefined;
                  const expected = Boolean(q.correctBoolean);
                  const isCorrect = answered && chosen === expected;

                  return (
                    <article
                      key={q.id}
                      data-quiz-id={q.id}
                      data-quiz-card-type="true-false"
                      onContextMenu={(e) => openQuizContextMenu(e, q, idx)}
                      className={`rounded-xl border bg-white p-6 transition-shadow dark:bg-slate-900 ${
                        highlightedQuizId === q.id
                          ? 'border-blue-600 ring-2 ring-blue-500/35 dark:border-blue-400'
                          : q.starred
                            ? 'border-amber-300 dark:border-amber-800/80'
                            : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {renderQuizCardHeader(q, idx)}
                      <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                        {q.prompt}
                      </h2>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        {([true, false] as const).map((val) => {
                          const selected = chosen === val;
                          const isRightBtn = answered && val === expected;
                          const isWrongBtn = answered && selected && val !== expected;

                          let styleClass =
                            'border-slate-200 bg-slate-50/50 text-slate-800 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200 dark:hover:border-slate-700';
                          if (isRightBtn) {
                            styleClass =
                              'border-emerald-500 bg-emerald-50/80 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                          } else if (isWrongBtn) {
                            styleClass =
                              'border-red-500 bg-red-50/80 text-red-950 dark:border-red-600 dark:bg-red-950/40 dark:text-red-200';
                          }

                          return (
                            <button
                              key={String(val)}
                              type="button"
                              onClick={() =>
                                setTrueFalseChoices((prev) => ({ ...prev, [q.id]: val }))
                              }
                              className={`flex items-center justify-between rounded-lg border px-4 py-3 text-sm font-semibold transition-colors ${styleClass}`}
                            >
                              <span>{val ? 'True' : 'False'}</span>
                              {isRightBtn && (
                                <CheckCircle2
                                  className="h-4 w-4 text-emerald-700 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                              )}
                              {isWrongBtn && (
                                <XCircle
                                  className="h-4 w-4 text-red-700 dark:text-red-400"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {answered && (
                        <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {isCorrect ? 'Correct: ' : 'Explanation: '}
                            </span>
                            {q.explanation}
                          </div>
                          {renderQuizSourceFooter(q)}
                        </div>
                      )}
                    </article>
                  );
                }

                // 3. MATCHING
                if (q.type === 'matching' && q.matchingPairs && q.matchingPairs.length >= 2) {
                  const pairs = q.matchingPairs;
                  const choices = getShuffledMatchingChoices(q.id, pairs);
                  const currentSelections = matchingSelections[q.id] ?? {};
                  const checked = matchingChecked[q.id];
                  const allSelected = pairs.every(
                    (_, pairIdx) => Boolean((currentSelections[pairIdx] ?? '').trim())
                  );

                  return (
                    <article
                      key={q.id}
                      data-quiz-id={q.id}
                      data-quiz-card-type="matching"
                      onContextMenu={(e) => openQuizContextMenu(e, q, idx)}
                      className={`rounded-xl border bg-white p-6 transition-shadow dark:bg-slate-900 ${
                        highlightedQuizId === q.id
                          ? 'border-blue-600 ring-2 ring-blue-500/35 dark:border-blue-400'
                          : q.starred
                            ? 'border-amber-300 dark:border-amber-800/80'
                            : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {renderQuizCardHeader(q, idx)}
                      <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                        {q.prompt}
                      </h2>

                      <div className="mt-4 space-y-2.5">
                        {pairs.map((pair, pairIdx) => {
                          const chosenMatch = currentSelections[pairIdx] ?? '';
                          const isPairRight =
                            Boolean(checked) &&
                            chosenMatch.trim().toLowerCase() === pair.match.trim().toLowerCase();
                          const isPairWrong = Boolean(checked) && !isPairRight;

                          return (
                            <div
                              key={pairIdx}
                              className={`grid grid-cols-1 items-center gap-2 rounded-lg border p-3 sm:grid-cols-2 ${
                                isPairRight
                                  ? 'border-emerald-400 bg-emerald-50/50 dark:border-emerald-700 dark:bg-emerald-950/30'
                                  : isPairWrong
                                    ? 'border-red-400 bg-red-50/50 dark:border-red-700 dark:bg-red-950/30'
                                    : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40'
                              }`}
                            >
                              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                {pair.prompt}
                              </div>
                              <div>
                                <label
                                  htmlFor={`match-${q.id}-${pairIdx}`}
                                  className="sr-only"
                                >
                                  Match for {pair.prompt}
                                </label>
                                <select
                                  id={`match-${q.id}-${pairIdx}`}
                                  value={chosenMatch}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    setMatchingSelections((prev) => ({
                                      ...prev,
                                      [q.id]: {
                                        ...(prev[q.id] ?? {}),
                                        [pairIdx]: nextVal,
                                      },
                                    }));
                                  }}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                >
                                  <option value="">Select a match…</option>
                                  {choices.map((c, cIdx) => (
                                    <option key={cIdx} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                                {isPairWrong && (
                                  <div className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                    Correct match: {pair.match}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-3">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Match all {pairs.length} pairs, then check your answers.
                        </span>
                        <button
                          type="button"
                          disabled={!allSelected}
                          onClick={() => {
                            const score = scoreMatchingQuestion(pairs, currentSelections);
                            setMatchingChecked((prev) => ({ ...prev, [q.id]: score }));
                          }}
                          className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                        >
                          Check Matches
                        </button>
                      </div>

                      {checked && (
                        <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Matched {checked.correctCount} / {checked.totalCount} (
                            <span className="font-mono tabular-nums">{checked.scorePct}%</span>)
                          </div>
                          <p className="mt-1">{q.explanation}</p>
                          {renderQuizSourceFooter(q)}
                        </div>
                      )}
                    </article>
                  );
                }

                // 4. FILL IN THE BLANK
                if (q.type === 'fill-blank') {
                  const userVal = fillBlankInputs[q.id] ?? '';
                  const checked = fillBlankChecked[q.id];
                  const accepted = q.acceptedAnswers ?? [];

                  return (
                    <article
                      key={q.id}
                      data-quiz-id={q.id}
                      data-quiz-card-type="fill-blank"
                      onContextMenu={(e) => openQuizContextMenu(e, q, idx)}
                      className={`rounded-xl border bg-white p-6 transition-shadow dark:bg-slate-900 ${
                        highlightedQuizId === q.id
                          ? 'border-blue-600 ring-2 ring-blue-500/35 dark:border-blue-400'
                          : q.starred
                            ? 'border-amber-300 dark:border-amber-800/80'
                            : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {renderQuizCardHeader(q, idx)}
                      <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                        {q.prompt}
                      </h2>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!userVal.trim()) return;
                          const result = scoreFillBlankQuestion(userVal, accepted);
                          setFillBlankChecked((prev) => ({ ...prev, [q.id]: result }));
                        }}
                        className="mt-4 flex flex-col gap-2 sm:flex-row"
                      >
                        <label htmlFor={`blank-${q.id}`} className="sr-only">
                          Fill in the blank for question {idx + 1}
                        </label>
                        <input
                          id={`blank-${q.id}`}
                          type="text"
                          value={userVal}
                          onChange={(e) =>
                            setFillBlankInputs((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder="Type the missing term..."
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <button
                          type="submit"
                          disabled={!userVal.trim()}
                          className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                        >
                          Check Answer
                        </button>
                      </form>

                      {checked && (
                        <div className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <div className="flex items-center gap-1.5 font-semibold">
                            {checked.isCorrect ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                Correct!
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
                                <XCircle className="h-4 w-4" aria-hidden="true" />
                                Expected: {accepted.join(' / ')}
                              </span>
                            )}
                          </div>
                          <p className="mt-1">{q.explanation}</p>
                          {renderQuizSourceFooter(q)}
                        </div>
                      )}
                    </article>
                  );
                }

                // 5. SHORT ANSWER & LONG ANSWER (plus legacy free-response)
                const isShort = q.type === 'short-answer';
                const grade = freeGrades[q.id];
                const isGrading = gradingQuestionId === q.id;
                return (
                  <article
                    key={q.id}
                    data-quiz-id={q.id}
                    data-quiz-card-type={isShort ? 'short-answer' : 'long-answer'}
                    onContextMenu={(e) => openQuizContextMenu(e, q, idx)}
                    className={`rounded-xl border bg-white p-6 transition-shadow dark:bg-slate-900 ${
                      highlightedQuizId === q.id
                        ? 'border-blue-600 ring-2 ring-blue-500/35 dark:border-blue-400'
                        : q.starred
                          ? 'border-amber-300 dark:border-amber-800/80'
                          : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {renderQuizCardHeader(q, idx)}
                    <h2 className="mt-1.5 text-base font-semibold text-slate-950 dark:text-white">
                      {q.prompt}
                    </h2>

                    <label htmlFor={`free-${q.id}`} className="sr-only">
                      Your response for question {idx + 1}
                    </label>
                    <textarea
                      id={`free-${q.id}`}
                      rows={isShort ? 2 : 4}
                      value={freeResponses[q.id] ?? ''}
                      onChange={(e) =>
                        setFreeResponses((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      placeholder={
                        isShort
                          ? 'Write a concise 1–2 sentence answer...'
                          : 'Write a thorough explanation covering key mechanisms and reasoning...'
                      }
                      className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />

                    <div className="mt-3 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Graded via {settings.provider === 'cloud' ? 'Gemini 4 Hydrogen' : 'Local Rubric Evaluator'}
                      </span>
                      <button
                        type="button"
                        disabled={isGrading || (freeResponses[q.id] ?? '').trim().length < 3}
                        onClick={() =>
                          handleGradeFreeResponse(q.id, q.prompt, q.rubric ?? q.explanation)
                        }
                        className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        {isGrading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>{isGrading ? 'Grading...' : 'Grade Answer'}</span>
                      </button>
                    </div>

                    {grade && (
                      <div className="mt-4 border-t border-slate-100 pt-4 text-sm dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-950 dark:text-white">
                            Rubric Score: <span className="font-mono tabular-nums">{grade.scorePct}%</span>
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {grade.grader}
                          </span>
                        </div>
                        <p className="mt-1.5 text-slate-600 dark:text-slate-300">{grade.feedback}</p>
                        {grade.missingPoints.length > 0 && (
                          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            Review terms: {grade.missingPoints.join(' · ')}
                          </p>
                        )}
                        {renderQuizSourceFooter(q)}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          );
        })()}

        {/* TAB 3: CONCEPT DEPENDENCY GRAPH */}
        {tab === 'graph' && (
          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                  Prerequisite Concept Map
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Click any node to inspect linked study items
                </span>
              </div>

              <div className="overflow-x-auto">
                <svg
                  viewBox="0 0 540 380"
                  role="img"
                  aria-label={`Concept dependency graph for ${activeDeck.title}`}
                  className="h-[360px] w-full min-w-[460px]"
                >
                  <defs>
                    <marker
                      id="concept-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                  </defs>

                  {activeDeck.edges.map((edge, idx) => {
                    const from = activeDeck.concepts.find((c) => c.id === edge.from);
                    const to = activeDeck.concepts.find((c) => c.id === edge.to);
                    if (!from || !to) return null;
                    const midX = (from.x + to.x) / 2;
                    const midY = (from.y + to.y) / 2;
                    return (
                      <g key={`${edge.from}-${edge.to}-${idx}`}>
                        <line
                          x1={from.x}
                          y1={from.y + 24}
                          x2={to.x}
                          y2={to.y - 26}
                          stroke="#94a3b8"
                          strokeWidth="1.5"
                          markerEnd="url(#concept-arrow)"
                        />
                        <text
                          x={midX}
                          y={midY - 4}
                          textAnchor="middle"
                          className="fill-slate-500 text-[10px] dark:fill-slate-400"
                        >
                          {edge.relation}
                        </text>
                      </g>
                    );
                  })}

                  {activeDeck.concepts.map((node) => {
                    const isSelected = selectedConcept?.id === node.id;
                    return (
                      <g
                        key={node.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect concept ${node.label}`}
                        onClick={() => setSelectedConceptId(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedConceptId(node.id);
                          }
                        }}
                        className="cursor-pointer focus:outline-none"
                      >
                        <rect
                          x={node.x - 95}
                          y={node.y - 24}
                          width={190}
                          height={48}
                          rx={10}
                          className={
                            isSelected
                              ? 'fill-blue-700 stroke-blue-700 dark:fill-blue-600 dark:stroke-blue-500'
                              : 'fill-slate-50 stroke-slate-300 hover:stroke-blue-500 dark:fill-slate-950 dark:stroke-slate-700'
                          }
                          strokeWidth="1.5"
                        />
                        <text
                          x={node.x}
                          y={node.y + 4}
                          textAnchor="middle"
                          className={
                            isSelected
                              ? 'fill-white text-[12px] font-semibold'
                              : 'fill-slate-900 text-[12px] font-medium dark:fill-slate-100'
                          }
                        >
                          {node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-4 dark:border-slate-800 dark:bg-slate-900">
              {selectedConcept ? (
                <>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Tier {selectedConcept.tier + 1} Concept
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-slate-950 dark:text-white">
                    {selectedConcept.label}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {selectedConcept.summary}
                  </p>

                  <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Linked Flashcards
                    </div>
                    <ul className="mt-2 space-y-2">
                      {activeDeck.flashcards
                        .filter((fc) => fc.conceptId === selectedConcept.id)
                        .map((fc) => {
                          const idx = activeDeck.flashcards.findIndex((x) => x.id === fc.id);
                          return (
                            <li key={fc.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setCardIndex(idx);
                                  setFlipped(false);
                                  setTab('flashcards');
                                }}
                                className="w-full rounded-lg border border-slate-200 p-3 text-left text-xs text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-800 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300"
                              >
                                {fc.front}
                              </button>
                            </li>
                          );
                        })}
                      {activeDeck.flashcards.filter((fc) => fc.conceptId === selectedConcept.id)
                        .length === 0 && (
                        <li className="text-xs text-slate-400">
                          No flashcards linked directly to this node yet.
                        </li>
                      )}
                    </ul>
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">Select a node to inspect details.</p>
              )}
            </div>
          </div>
        )}
      </main>

      <SourcePreviewModal
        result={sourcePreview}
        onClose={() => setSourcePreview(null)}
      />

      <EditDeckModal
        deck={editingDeck}
        onClose={() => setEditingDeck(null)}
        onSave={handleSaveDeckEdit}
      />

      <FlashcardEditorModal
        open={flashcardEditor.open}
        card={flashcardEditor.card}
        concepts={activeDeck.concepts}
        onClose={() => setFlashcardEditor({ open: false, card: null })}
        onSave={handleSaveFlashcard}
      />

      <QuizEditorModal
        open={quizEditor.open}
        question={quizEditor.question}
        concepts={activeDeck.concepts}
        onClose={() => setQuizEditor({ open: false, question: null })}
        onSave={handleSaveQuizQuestion}
      />

      <MergeConfirmModal
        state={mergePrompt}
        decks={decks}
        onClose={() => setMergePrompt(null)}
        onConfirm={(mode, sourceId, targetId, mergedTitle) => {
          if (mode === 'decks-into-subdecks') {
            onMergeDecks(sourceId, targetId, mergedTitle);
          } else {
            onMergeSubdecks(sourceId, targetId, mergedTitle);
          }
        }}
      />

      <TransferFlashcardModal
        state={transferPrompt}
        decks={decks}
        onClose={() => setTransferPrompt(null)}
        onTransfer={(sourceDeckId, cardId, targetDeckId, mode) => {
          onTransferFlashcard(sourceDeckId, cardId, targetDeckId, mode);
          if (mode === 'move' && sourceDeckId === activeDeck.id) {
            setFlipped(false);
            setCardIndex((prev) => Math.max(0, Math.min(prev, activeDeck.flashcards.length - 2)));
          }
        }}
      />

      <RegenerateQuizModal
        isOpen={regenerateQuizOpen}
        deck={activeDeck}
        settings={settings}
        ollamaState={ollamaState}
        onUpdateOllamaState={onUpdateOllamaState}
        onClose={() => setRegenerateQuizOpen(false)}
        onQuizRegenerated={handleQuizRegenerated}
      />

      <ContextMenu
        open={contextMenu.open}
        x={contextMenu.x}
        y={contextMenu.y}
        heading={contextMenu.heading}
        items={contextMenu.items}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
