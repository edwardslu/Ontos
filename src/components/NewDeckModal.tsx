import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Scissors,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BackendSettings,
  DeckSourceFileRef,
  OllamaRuntimeState,
  QuizGenerationConfig,
  StudyDeck,
  StudyFolder,
} from '../types/quizzedlet.ts';
import {
  buildQuizTypePromptInstructions,
  DEFAULT_QUIZ_CONFIG,
} from '../utils/quizTypes.ts';
import { QuizTypeSelector } from './QuizTypeSelector.tsx';
import {
  ACCEPTED_DOCUMENT_EXTENSIONS,
  extractDocumentFile,
} from '../utils/documentParser.ts';
import { getValidParentCandidates } from '../utils/deckHierarchy.ts';
import {
  findInstalledModel,
  hasAnyGemmaModel,
  normalizeInstalledModels,
  resolveAvailableLocalModel,
} from '../utils/ollamaModels.ts';
import {
  probeOllamaModels,
  pullOllamaModelWithProgress,
} from '../utils/ollamaClient.ts';
import {
  distributeCountsAcrossSegments,
  extractRootFolderName,
  insertDividerItem,
  isSupportedDocumentFile,
  reorderSourceItems,
  sortFilesNaturally,
  splitIntoSubdeckSegments,
  type SourceFileItem,
  type StudySourceItem,
} from '../utils/sourceQueue.ts';
import { saveSourceFileRecord } from '../utils/sourceStorage.ts';
import { resolveInlineMimeType } from '../utils/sourceCitations.ts';
import {
  appendGeneratedContentToDeck,
  buildExistingCoverageContext,
  computeGenerationDeficit,
  MAX_FLASHCARDS,
  MAX_QUIZ_QUESTIONS,
  MAX_SOURCE_CHARS,
  mergeGeneratedPayloads,
  normalizeGeneratedDeck,
  planGenerationBatches,
  repairAndParseJson,
  sanitizeGeneratedDeckPayload,
  trimPayloadToTargets,
  validateDeckGenerationInput,
  type ExistingDeckCoverage,
  type RawGeneratedDeckPayload,
} from '../utils/studyEngine.ts';
import {
  isTauriRuntime,
  resolveDesktopGeminiApiKey,
  tauriOllamaProxy,
  tauriSpawnOllama,
} from '../utils/tauriBridge.ts';
import { generateDeckBatchDirect } from '../utils/desktopGemini.ts';

interface DroppedFileEntry {
  file: File;
  relativePath?: string;
}

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (file: File) => void, err?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      cb: (entries: WebkitFileSystemEntry[]) => void,
      err?: (err: unknown) => void
    ) => void;
  };
}

async function collectEntriesFromWebkit(
  entry: WebkitFileSystemEntry
): Promise<DroppedFileEntry[]> {
  if (entry.isFile && entry.file) {
    return new Promise<DroppedFileEntry[]>((resolve) => {
      entry.file!(
        (file) =>
          resolve([
            {
              file,
              relativePath: entry.fullPath.replace(/^\/+/, '') || file.name,
            },
          ]),
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const allChildren: WebkitFileSystemEntry[] = [];
    // readEntries may return chunks; keep calling until empty
    while (true) {
      const batch = await new Promise<WebkitFileSystemEntry[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      });
      if (batch.length === 0) break;
      allChildren.push(...batch);
    }

    const nested = await Promise.all(
      allChildren.map((child) => collectEntriesFromWebkit(child))
    );
    return nested.flat();
  }

  return [];
}

interface NewDeckModalProps {
  isOpen: boolean;
  minimized: boolean;
  settings: BackendSettings;
  ollamaState: OllamaRuntimeState;
  folders: StudyFolder[];
  decks: StudyDeck[];
  initialFolderId?: string | null;
  initialParentDeckId?: string | null;
  appendToDeck?: StudyDeck | null;
  onCreateFolder: (name: string) => StudyFolder;
  onUpdateSettings: (patch: Partial<BackendSettings>) => void;
  onUpdateOllamaState: (patch: Partial<OllamaRuntimeState>) => void;
  onMinimize: () => void;
  onRestore: () => void;
  onOpenCreatedDeck: (deckId: string) => void;
  onClose: () => void;
  onDecksCreated: (
    decks: StudyDeck[],
    options?: { autoSelect?: boolean; selectDeckId?: string }
  ) => void;
  onDeckExpanded?: (
    updatedDeck: StudyDeck,
    options?: { autoSelect?: boolean }
  ) => void;
}

const SAMPLE_LECTURE_NOTES = `TCP Congestion Control & Flow Control:
1. Flow control prevents a fast sender from overwhelming a slow receiver using the receiver-advertised window (rwnd).
2. Congestion control prevents senders from overwhelming the network using the congestion window (cwnd). Effective send window = min(rwnd, cwnd).
3. Slow Start begins with cwnd = 1 MSS (or IW10) and doubles cwnd every RTT until reaching ssthresh (slow-start threshold).
4. Congestion Avoidance increases cwnd linearly by ~1 MSS per RTT (Additive Increase).
5. Upon packet loss (3 duplicate ACKs = Fast Retransmit), TCP Reno sets ssthresh = cwnd / 2 and cwnd = ssthresh (Multiplicative Decrease / Fast Recovery). Upon timeout, cwnd resets to 1 MSS.
6. Modern BBR estimates bottleneck bandwidth (BtlBw) and minimum round-trip propagation time (RTprop) rather than relying purely on packet loss.`;

const SIZE_PRESETS = [
  { label: 'Quick (10 / 10)', cards: 10, quiz: 10 },
  { label: 'Lecture (25 / 30)', cards: 25, quiz: 30 },
  { label: 'Midterm (40 / 60)', cards: 40, quiz: 60 },
  { label: '100 Cards (100 / 20)', cards: 100, quiz: 20 },
  { label: '100 Quiz Exam (20 / 100)', cards: 20, quiz: 100 },
  { label: '100 Quiz Only (0 / 100)', cards: 0, quiz: 100 },
];

export function NewDeckModal({
  isOpen,
  minimized,
  settings,
  ollamaState,
  folders,
  decks,
  initialFolderId = null,
  initialParentDeckId = null,
  appendToDeck = null,
  onCreateFolder,
  onUpdateSettings,
  onUpdateOllamaState,
  onMinimize,
  onRestore,
  onOpenCreatedDeck,
  onClose,
  onDecksCreated,
  onDeckExpanded,
}: NewDeckModalProps) {
  const isTauriApp = isTauriRuntime();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [sourceItems, setSourceItems] = useState<StudySourceItem[]>([]);
  const [folderImportNotice, setFolderImportNotice] = useState<string | null>(null);
  const [parsingFiles, setParsingFiles] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [customDividerLabel, setCustomDividerLabel] = useState('');

  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(initialFolderId);
  const [selectedParentDeckId, setSelectedParentDeckId] = useState<string | null>(
    initialParentDeckId
  );
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [provider, setProvider] = useState<'cloud' | 'local'>(settings.provider);
  const [workload, setWorkload] = useState<'workhorse' | 'reasoning'>(settings.workload);
  const [cardCount, setCardCount] = useState(15);
  const [quizCount, setQuizCount] = useState(20);
  const [allowExtendedFlashcards, setAllowExtendedFlashcards] = useState(false);
  const [quizConfig, setQuizConfig] = useState<QuizGenerationConfig>(DEFAULT_QUIZ_CONFIG);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [completedWhileMinimized, setCompletedWhileMinimized] = useState<{
    id: string;
    title: string;
    cardCount: number;
    quizCount: number;
    subdeckCount?: number;
  } | null>(null);

  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullStatus, setPullStatus] = useState<string | null>(null);
  const [pullPct, setPullPct] = useState(0);
  const [pullTransfer, setPullTransfer] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const minimizedRef = useRef(minimized);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    minimizedRef.current = minimized;
  }, [minimized]);

  // Configure directory-picker attributes imperatively to stay strictly TypeScript-clean
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    (el as HTMLInputElement & { webkitdirectory?: boolean; directory?: boolean }).webkitdirectory =
      true;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, [isOpen, minimized]);

  // Sync folder, parent deck, append target, and active provider only when freshly opening the modal
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    if (appendToDeck) {
      setTitle(appendToDeck.title);
      setSelectedFolderId(appendToDeck.folderId ?? null);
      setSelectedParentDeckId(appendToDeck.parentDeckId ?? null);
    } else {
      const parentDeck = initialParentDeckId
        ? decks.find((d) => d.id === initialParentDeckId) ?? null
        : null;
      setSelectedParentDeckId(parentDeck ? parentDeck.id : null);
      setSelectedFolderId(
        parentDeck ? parentDeck.folderId ?? initialFolderId ?? null : initialFolderId ?? null
      );
      setTitle('');
    }
    setCreatingFolder(false);
    setNewFolderName('');
    setProvider(settings.provider);
    setWorkload(settings.workload);
    setErrorMessage(null);
    setCompletedWhileMinimized(null);
  }, [
    isOpen,
    appendToDeck,
    initialFolderId,
    initialParentDeckId,
    settings.provider,
    settings.workload,
    decks,
  ]);

  // Auto-detect installed local Ollama models ONLY in Tauri desktop/mobile mode
  useEffect(() => {
    if (!isTauriApp || !isOpen || provider !== 'local') return;
    let active = true;
    void probeOllamaModels(settings.localEndpoint, {
      autoSpawnInTauri: false,
      timeoutMs: 1500,
    }).then((res) => {
      if (!active || !res.reachable) return;
      const names = res.models.map((m) => m.name);
      onUpdateOllamaState({
        status: 'ready',
        managedByApp: res.managedByUs,
        installedModels: names,
        installedModelDetails: res.models,
        activeModel: names[0] ?? ollamaState.activeModel,
        statusDetail: `Connected to local Ollama daemon (${names.length} model${names.length === 1 ? '' : 's'} installed).`,
        lastCheckedAt: new Date().toISOString(),
      });
    });
    return () => {
      active = false;
    };
  }, [isTauriApp, isOpen, provider, settings.localEndpoint]);

  const installedDetails = useMemo(() => {
    if (ollamaState.installedModelDetails && ollamaState.installedModelDetails.length > 0) {
      return ollamaState.installedModelDetails;
    }
    return normalizeInstalledModels(ollamaState.installedModels.map((name) => ({ name })));
  }, [ollamaState.installedModelDetails, ollamaState.installedModels]);

  const parentCandidates = useMemo(
    () => getValidParentCandidates(decks, null, selectedFolderId),
    [decks, selectedFolderId]
  );

  const fileItems = useMemo(
    () => sourceItems.filter((item): item is SourceFileItem => item.kind === 'file'),
    [sourceItems]
  );

  const hasDividers = useMemo(
    () => sourceItems.some((item) => item.kind === 'divider'),
    [sourceItems]
  );

  const splitSegments = useMemo(
    () => splitIntoSubdeckSegments(sourceItems, notes),
    [sourceItems, notes]
  );

  const hasMultiSubdeckSplit = hasDividers && splitSegments.length >= 2;

  const segmentAllocations = useMemo(
    () =>
      distributeCountsAcrossSegments(
        cardCount,
        quizCount,
        Math.max(1, splitSegments.length)
      ),
    [cardCount, quizCount, splitSegments.length]
  );

  if (!isOpen) return null;

  const requestedLocalModel =
    workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel;
  const localResolution = resolveAvailableLocalModel(requestedLocalModel, installedDetails);
  const gemma4Installed = findInstalledModel(installedDetails, 'gemma4:e4b');
  const anyGemmaInstalled = hasAnyGemmaModel(installedDetails);
  const resolvedInstalledInfo = findInstalledModel(
    installedDetails,
    localResolution.resolvedModel
  );

  const combinedSourceText = (() => {
    const docBlocks = fileItems.map(
      (item) =>
        `=== Source File: ${item.doc.fileName} [fileId: ${item.id}] (${item.doc.format}, ${item.doc.unitCount} ${item.doc.unitLabel}${item.relativePath && item.relativePath !== item.doc.fileName ? `, path: ${item.relativePath}` : ''}) ===\n${item.doc.text}`
    );
    const manual = notes.trim();
    if (manual) docBlocks.push(`=== Additional Notes ===\n${manual}`);
    return docBlocks.join('\n\n').slice(0, MAX_SOURCE_CHARS);
  })();

  const toDeckSourceFileRefs = (items: SourceFileItem[]): DeckSourceFileRef[] =>
    items.map((item) => ({
      fileId: item.id,
      fileName: item.doc.fileName,
      relativePath: item.relativePath,
      format: item.doc.format,
      mimeType: item.mimeType || resolveInlineMimeType(item.doc.fileName),
      unitLabel: item.doc.unitLabel,
      unitCount: item.doc.unitCount,
      savedPath: item.savedPath,
    }));

  const handleQuickCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const created = onCreateFolder(trimmed);
    setSelectedFolderId(created.id);
    setSelectedParentDeckId(null);
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleOneClickPull = async (modelTag: string) => {
    setPullingModel(modelTag);
    setPullPct(5);
    setPullStatus(`Starting download of ${modelTag}...`);
    setPullTransfer(null);
    setErrorMessage(null);

    onUpdateOllamaState({
      status: 'pulling',
      pullProgressPct: 5,
      pullTransferDetail: undefined,
      statusDetail: `Downloading ${modelTag} via Ollama...`,
    });

    try {
      const refreshed = await pullOllamaModelWithProgress(
        settings.localEndpoint,
        modelTag,
        (update) => {
          setPullStatus(update.status);
          setPullPct(update.percent);
          setPullTransfer(update.transferDetail ?? null);
          onUpdateOllamaState({
            status: 'pulling',
            pullProgressPct: update.percent,
            pullTransferDetail: update.transferDetail,
            statusDetail: update.status,
          });
        }
      );

      const finalDetails =
        refreshed.models.length > 0
          ? refreshed.models
          : normalizeInstalledModels([
              ...installedDetails,
              { name: modelTag },
            ]);
      const finalNames = finalDetails.map((m) => m.name);

      onUpdateOllamaState({
        status: 'ready',
        managedByApp: refreshed.managedByUs,
        pullProgressPct: 100,
        pullTransferDetail: undefined,
        installedModels: finalNames,
        installedModelDetails: finalDetails,
        activeModel: modelTag,
        statusDetail: `${modelTag} downloaded and ready for offline generation.`,
        lastCheckedAt: new Date().toISOString(),
      });

      const patch: Partial<BackendSettings> = {
        localWorkhorseModel: modelTag,
      };
      if (!findInstalledModel(finalDetails, settings.localReasoningModel)) {
        patch.localReasoningModel = modelTag;
      }
      onUpdateSettings(patch);
      setPullStatus(`${modelTag} downloaded and selected.`);
      setPullPct(100);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Could not download ${modelTag} from ${settings.localEndpoint}.`;
      setErrorMessage(msg);
      onUpdateOllamaState({
        status: 'unreachable',
        pullProgressPct: 0,
        pullTransferDetail: undefined,
        statusDetail: msg,
      });
    } finally {
      setPullingModel(null);
    }
  };

  const handleProcessFiles = async (
    entries: DroppedFileEntry[],
    options?: { fromFolder?: boolean }
  ) => {
    if (entries.length === 0) return;

    setParsingFiles(true);
    setErrorMessage(null);
    setFolderImportNotice(null);

    const eligible: DroppedFileEntry[] = [];
    let skippedCount = 0;

    for (const entry of entries) {
      if (isSupportedDocumentFile(entry.file.name)) {
        eligible.push(entry);
      } else {
        skippedCount += 1;
      }
    }

    const sortedEligible = sortFilesNaturally(
      eligible.map((entry) => ({
        name: entry.file.name,
        relativePath: entry.relativePath,
        file: entry.file,
      }))
    );

    const parsedItems: SourceFileItem[] = [];
    const errors: string[] = [];

    for (const entry of sortedEligible) {
      try {
        const result = await extractDocumentFile(entry.file);
        const fileId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const stored = await saveSourceFileRecord({
          fileId,
          file: entry.file,
          relativePath: entry.relativePath,
          format: result.format,
          unitLabel: result.unitLabel,
          unitCount: result.unitCount,
          extractedText: result.text,
        });
        parsedItems.push({
          kind: 'file',
          id: fileId,
          doc: result,
          relativePath: entry.relativePath,
          mimeType: stored.mimeType,
          savedPath: stored.savedPath,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to parse ${entry.name}.`);
      }
    }

    const rootFolderName = extractRootFolderName(
      entries.map((e) => e.relativePath || '')
    );

    if (parsedItems.length > 0) {
      setSourceItems((prev) => {
        const existingKeys = new Set(
          prev
            .filter((item): item is SourceFileItem => item.kind === 'file')
            .map((item) => item.relativePath || item.doc.fileName)
        );
        const deduped = parsedItems.filter(
          (item) => !existingKeys.has(item.relativePath || item.doc.fileName)
        );
        return [...prev, ...deduped];
      });

      if (!title.trim()) {
        if (rootFolderName) {
          setTitle(rootFolderName);
        } else {
          setTitle(parsedItems[0].doc.fileName.replace(/\.[^.]+$/, ''));
        }
      }

      if (options?.fromFolder || rootFolderName || skippedCount > 0) {
        const fromLabel = rootFolderName ? ` from "${rootFolderName}"` : '';
        const skippedLabel =
          skippedCount > 0
            ? ` (skipped ${skippedCount} unsupported/hidden file${skippedCount === 1 ? '' : 's'})`
            : '';
        setFolderImportNotice(
          `Imported ${parsedItems.length} eligible file${parsedItems.length === 1 ? '' : 's'}${fromLabel}${skippedLabel}.`
        );
      }
    } else if (skippedCount > 0 && errors.length === 0) {
      setErrorMessage(
        `No eligible study documents were found in the selection (${skippedCount} unsupported file${skippedCount === 1 ? '' : 's'} skipped). Supported formats: PDF, PPTX, DOCX, RTF, TXT, MD, CSV, JSON.`
      );
    }

    if (errors.length > 0) {
      setErrorMessage(errors.join(' '));
    }
    setParsingFiles(false);
  };

  const toDroppedEntries = (fileList: FileList | File[]): DroppedFileEntry[] =>
    Array.from(fileList).map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      return {
        file,
        relativePath: rel && rel.length > 0 ? rel : undefined,
      };
    });

  const handleFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      await handleProcessFiles(toDroppedEntries(event.target.files), {
        fromFolder: false,
      });
      event.target.value = '';
    }
  };

  const handleFolderInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      await handleProcessFiles(toDroppedEntries(event.target.files), {
        fromFolder: true,
      });
      event.target.value = '';
    }
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    // Ignore drops coming from internal row reordering
    if (dragIndex !== null) return;

    const dtItems = event.dataTransfer.items;
    if (dtItems && dtItems.length > 0) {
      const webkitEntries: WebkitFileSystemEntry[] = [];
      let sawDirectory = false;

      for (let i = 0; i < dtItems.length; i++) {
        const item = dtItems[i] as DataTransferItem & {
          webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
        };
        const entry = item.webkitGetAsEntry?.();
        if (entry) {
          if (entry.isDirectory) sawDirectory = true;
          webkitEntries.push(entry);
        }
      }

      if (webkitEntries.length > 0) {
        const collected = (
          await Promise.all(webkitEntries.map((entry) => collectEntriesFromWebkit(entry)))
        ).flat();
        if (collected.length > 0) {
          await handleProcessFiles(collected, { fromFolder: sawDirectory });
          return;
        }
      }
    }

    if (event.dataTransfer.files?.length) {
      await handleProcessFiles(toDroppedEntries(event.dataTransfer.files), {
        fromFolder: false,
      });
    }
  };

  const handleRemoveSourceItem = (itemId: string) => {
    setSourceItems((prev) => prev.filter((item) => item.id !== itemId));
  };

  const handleMoveSourceItem = (fromIndex: number, toIndex: number) => {
    setSourceItems((prev) => reorderSourceItems(prev, fromIndex, toIndex));
  };

  const handleAddDivider = (label: string) => {
    const clean = label.trim() || 'Midterm';
    setSourceItems((prev) => insertDividerItem(prev, clean));
  };

  const handleRenameDivider = (dividerId: string, nextLabel: string) => {
    setSourceItems((prev) =>
      prev.map((item) =>
        item.kind === 'divider' && item.id === dividerId
          ? { ...item, label: nextLabel }
          : item
      )
    );
  };

  const runLocalOllamaBatch = async (
    targetModel: string,
    deckTitle: string,
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal,
    existingCoverage?: ExistingDeckCoverage
  ): Promise<RawGeneratedDeckPayload> => {
    const avoidClause =
      avoidPrompts.length > 0
        ? `\nAvoid repeating or paraphrasing any of these already-covered prompts:\n- ${avoidPrompts.slice(-50).join('\n- ')}`
        : '';

    const coverageClause = existingCoverage
      ? `\nEXPANSION MODE: Existing deck already has ${existingCoverage.existingCardCount} cards & ${existingCoverage.existingQuizCount} quiz items covering: ${existingCoverage.coveredTopics.slice(0, 15).join('; ')}. Generate ONLY fresh, non-redundant questions adding new breadth and deeper insights from the new files.`
      : '';

    const conceptClause = batchStep.includeConcepts
      ? 'concepts (array of 3-5 {id, label, summary, tier}), edges (array of {from, to, relation}),'
      : 'concepts ([]), edges ([]),';

    const quizRules = buildQuizTypePromptInstructions(batchStep.quizCount, quizConfig);
    const prompt = `Return ONLY valid flat JSON with keys: subject (string), sourceSummary (string), ${conceptClause} flashcards (array of EXACTLY ${batchStep.cardCount} unique items: {front, back, conceptId, source: {fileId, fileName, pageOrSlideNumber, sectionLabel}}), quiz (array of EXACTLY ${batchStep.quizCount} unique items: {type, prompt, options, correctIndex, correctBoolean, matchingPairs, acceptedAnswers, rubric, explanation, conceptId, source: {fileId, fileName, pageOrSlideNumber, sectionLabel}}).
CRITICAL COUNT REQUIREMENT: Count carefully and return EXACTLY ${batchStep.cardCount} flashcards and EXACTLY ${batchStep.quizCount} quiz items — never return fewer than requested and never repeat an earlier prompt.
Batch ${batchStep.batchIndex + 1} of ${batchStep.totalBatches} for "${deckTitle}".
Quiz Requirements: ${quizRules}
Whenever "=== Source File: <fileName> [fileId: <id>] ===" or "--- Page N ---" / "--- Slide N ---" markers appear, cite the exact fileId, fileName, and integer pageOrSlideNumber in source.${coverageClause}${avoidClause}

Source Material:
${sourceText.slice(0, 60000)}`;

    const requestBody = {
      model: targetModel,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are Quizzedlet. Output strictly valid flat JSON matching the requested keys with no extra commentary.',
        },
        { role: 'user', content: prompt },
      ],
    };

    const attemptCall = async () => {
      let payload: { choices?: Array<{ message?: { content?: string } }> };

      if (isTauriRuntime()) {
        const proxied = await tauriOllamaProxy({
          endpoint: settings.localEndpoint,
          path: '/v1/chat/completions',
          method: 'POST',
          body: requestBody,
          timeoutSecs: 300,
        });
        if (!proxied.ok) {
          throw new Error(
            `Local Ollama responded with HTTP ${proxied.status}. Ensure model "${targetModel}" is downloaded in Backends.`
          );
        }
        payload = JSON.parse(proxied.body) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
      } else {
        const resp = await fetch(`${settings.localEndpoint.replace(/\/$/, '')}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify(requestBody),
        });

        if (!resp.ok) {
          throw new Error(
            `Local Ollama responded with HTTP ${resp.status}. Ensure Ollama is running on ${settings.localEndpoint} and "${targetModel}" is installed.`
          );
        }

        payload = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
      }

      const rawContent = payload.choices?.[0]?.message?.content ?? '';
      const repaired = repairAndParseJson<RawGeneratedDeckPayload>(rawContent);
      if (!repaired.ok) {
        throw new Error(repaired.error);
      }
      return sanitizeGeneratedDeckPayload(repaired.data);
    };

    try {
      return await attemptCall();
    } catch (firstErr) {
      if (signal.aborted) throw firstErr;
      // Single retry for local 4B model JSON drift per spec
      return await attemptCall();
    }
  };

  const runCloudGeminiBatch = async (
    deckTitle: string,
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal,
    existingCoverage?: ExistingDeckCoverage
  ): Promise<{ payload: RawGeneratedDeckPayload; modelUsed: string }> => {
    if (isTauriRuntime()) {
      const apiKey = await resolveDesktopGeminiApiKey();
      if (!apiKey) {
        throw new Error(
          'No Gemini API key configured for this desktop build. Add your Gemini API key in the Backends tab (or set the GEMINI_API_KEY environment variable), or switch Inference Backend to Local Ollama.'
        );
      }
      const res = await generateDeckBatchDirect({
        apiKey,
        title: deckTitle,
        notes: sourceText,
        workload,
        cardCount: batchStep.cardCount,
        quizCount: batchStep.quizCount,
        includeConcepts: batchStep.includeConcepts,
        batchIndex: batchStep.batchIndex,
        totalBatches: batchStep.totalBatches,
        avoidPrompts: avoidPrompts.slice(-120),
        existingCoverage,
        quizConfig,
      });
      return {
        payload: sanitizeGeneratedDeckPayload(res.deck),
        modelUsed: res.modelUsed,
      };
    }

    const resp = await fetch('/api/study/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        title: deckTitle,
        notes: sourceText,
        workload,
        cardCount: batchStep.cardCount,
        quizCount: batchStep.quizCount,
        includeConcepts: batchStep.includeConcepts,
        batchIndex: batchStep.batchIndex,
        totalBatches: batchStep.totalBatches,
        avoidPrompts: avoidPrompts.slice(-120),
        existingCoverage,
        quizConfig,
      }),
    });

    const data = (await resp.json()) as {
      error?: string;
      modelUsed?: string;
      deck?: RawGeneratedDeckPayload;
    };

    if (!resp.ok || !data.deck) {
      throw new Error(data.error || `Generation failed (HTTP ${resp.status}).`);
    }

    return {
      payload: sanitizeGeneratedDeckPayload(data.deck),
      modelUsed: data.modelUsed || 'Gemini 4 Hydrogen',
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveTitle = appendToDeck ? appendToDeck.title : title;
    const validationError = validateDeckGenerationInput(
      effectiveTitle,
      combinedSourceText,
      cardCount,
      quizCount,
      allowExtendedFlashcards
    );
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    if (hasMultiSubdeckSplit) {
      const tooShort = splitSegments.find((seg) => seg.combinedText.trim().length < 40);
      if (tooShort) {
        setErrorMessage(
          `Subdeck "${tooShort.title}" has fewer than 40 characters of extracted text. Add more files to that section or adjust your divider.`
        );
        return;
      }
    }

    setErrorMessage(null);
    setSubmitting(true);
    setProgressPct(0);

    const controller = new AbortController();
    abortRef.current = controller;

    const batchSize = provider === 'local' ? settings.localBatchSize : 20;
    let activeLocalModel = requestedLocalModel;
    let finalModelLabel =
      provider === 'local'
        ? `Ollama ${activeLocalModel} (Local)`
        : 'Gemini 4 Hydrogen';

    try {
      if (provider === 'local') {
        if (isTauriRuntime()) {
          setProgressNote('Ensuring local Ollama daemon is running silently...');
          await tauriSpawnOllama(settings.localEndpoint);
        }

        // Probe live installed models to automatically avoid HTTP 404 on missing models
        const probe = await probeOllamaModels(settings.localEndpoint, {
          autoSpawnInTauri: false,
          timeoutMs: 2500,
        });
        const liveInstalled = probe.reachable ? probe.models : installedDetails;
        if (probe.reachable) {
          onUpdateOllamaState({
            status: 'ready',
            managedByApp: probe.managedByUs,
            installedModels: probe.models.map((m) => m.name),
            installedModelDetails: probe.models,
            lastCheckedAt: new Date().toISOString(),
          });
          if (probe.models.length === 0) {
            throw new Error(
              'No local Ollama models are downloaded yet. Click "Download Gemma 4 (e4b)" above to install a model first.'
            );
          }
        }

        const resolved = resolveAvailableLocalModel(requestedLocalModel, liveInstalled);
        activeLocalModel = resolved.resolvedModel;
        finalModelLabel = `Ollama ${activeLocalModel} (Local)`;
        if (resolved.fellBack) {
          setProgressNote(
            `Model "${requestedLocalModel}" not downloaded — automatically using installed "${activeLocalModel}"...`
          );
        }
      }

      const existingCoverage = appendToDeck
        ? buildExistingCoverageContext(appendToDeck)
        : undefined;
      const baseAvoidPrompts = existingCoverage
        ? [
            ...existingCoverage.existingFlashcardPrompts,
            ...existingCoverage.existingQuizPrompts,
          ]
        : [];

      if (hasMultiSubdeckSplit) {
        // Multi-subdeck generation based on placed dividers (e.g. Before Midterm / After Midterm)
        const segmentPlans = splitSegments.map((segment, idx) => {
          const alloc = segmentAllocations[idx] ?? { cardCount: 0, quizCount: 0 };
          const segCards =
            alloc.cardCount === 0 && alloc.quizCount === 0 && cardCount > 0
              ? 1
              : alloc.cardCount;
          const segQuiz =
            segCards === 0 && alloc.quizCount === 0 ? 1 : alloc.quizCount;
          const batches = planGenerationBatches(
            segCards,
            segQuiz,
            batchSize,
            allowExtendedFlashcards
          );
          return { segment, batches };
        });

        const totalBatchesAll = Math.max(
          1,
          segmentPlans.reduce((sum, p) => sum + p.batches.length, 0)
        );
        let completedBatchesAll = 0;

        const targetParentId = appendToDeck ? appendToDeck.id : selectedParentDeckId;
        const parentDeckIdToUse =
          targetParentId ??
          `deck-parent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        const createdSubdecks: StudyDeck[] = [];

        for (let segIdx = 0; segIdx < segmentPlans.length; segIdx++) {
          const { segment, batches } = segmentPlans[segIdx];
          const collectedPayloads: RawGeneratedDeckPayload[] = [];
          const seenPrompts: string[] = [...baseAvoidPrompts];
          const subdeckPromptTitle = `${effectiveTitle.trim()} — ${segment.title}`;

          const isFatalBatchError = (err: unknown): boolean => {
            if (controller.signal.aborted) return true;
            const msg = err instanceof Error ? err.message : String(err);
            return /cancel|api key|HTTP 401|HTTP 403|HTTP 404|No local Ollama models/i.test(msg);
          };

          let lastSegBatchError: unknown = null;
          for (const step of batches) {
            if (controller.signal.aborted) {
              throw new Error('Generation cancelled.');
            }

            const pctStart = Math.round((completedBatchesAll / totalBatchesAll) * 100);
            setProgressPct(Math.max(5, pctStart));
            setProgressNote(
              `Subdeck ${segIdx + 1}/${segmentPlans.length} (${segment.title}) · Batch ${step.batchIndex + 1}/${step.totalBatches}: generating ${step.cardCount} card${step.cardCount === 1 ? '' : 's'} & ${step.quizCount} quiz item${step.quizCount === 1 ? '' : 's'}...`
            );

            try {
              let batchPayload: RawGeneratedDeckPayload;
              if (provider === 'local') {
                batchPayload = await runLocalOllamaBatch(
                  activeLocalModel,
                  subdeckPromptTitle,
                  step,
                  segment.combinedText,
                  seenPrompts,
                  controller.signal,
                  existingCoverage
                );
              } else {
                const res = await runCloudGeminiBatch(
                  subdeckPromptTitle,
                  step,
                  segment.combinedText,
                  seenPrompts,
                  controller.signal,
                  existingCoverage
                );
                batchPayload = res.payload;
                finalModelLabel = res.modelUsed;
              }

              const safePayload = sanitizeGeneratedDeckPayload(batchPayload);
              collectedPayloads.push(safePayload);
              for (const fc of Array.isArray(safePayload.flashcards) ? safePayload.flashcards : []) {
                if (fc.front) seenPrompts.push(fc.front);
              }
              for (const q of Array.isArray(safePayload.quiz) ? safePayload.quiz : []) {
                if (q.prompt) seenPrompts.push(q.prompt);
              }
            } catch (batchErr) {
              if (batches.length === 1 || isFatalBatchError(batchErr)) {
                throw batchErr;
              }
              lastSegBatchError = batchErr;
              setProgressNote(
                `Subdeck ${segIdx + 1}/${segmentPlans.length} · Batch ${step.batchIndex + 1} returned malformed output — continuing remaining batches...`
              );
            }

            completedBatchesAll += 1;
            setProgressPct(Math.round((completedBatchesAll / totalBatchesAll) * 100));
          }

          if (collectedPayloads.length === 0 && lastSegBatchError) {
            throw lastSegBatchError;
          }

          const targetSegCards = batches.reduce((sum, b) => sum + b.cardCount, 0);
          const targetSegQuiz = batches.reduce((sum, b) => sum + b.quizCount, 0);

          let mergedSeg = mergeGeneratedPayloads(collectedPayloads);
          for (let topUpRound = 0; topUpRound < 2; topUpRound++) {
            const { missingCards, missingQuiz } = computeGenerationDeficit(
              mergedSeg,
              targetSegCards,
              targetSegQuiz
            );
            if (missingCards === 0 && missingQuiz === 0) break;
            if (controller.signal.aborted) break;

            const topUpBatches = planGenerationBatches(
              missingCards,
              missingQuiz,
              batchSize,
              allowExtendedFlashcards
            );
            for (const topStep of topUpBatches) {
              if (controller.signal.aborted) break;
              setProgressNote(
                `Subdeck ${segIdx + 1}/${segmentPlans.length} (${segment.title}) · Completing exact count (+${topStep.cardCount} card${topStep.cardCount === 1 ? '' : 's'}, +${topStep.quizCount} quiz)...`
              );
              const adjustedStep = { ...topStep, includeConcepts: false };
              try {
                let extraPayload: RawGeneratedDeckPayload;
                if (provider === 'local') {
                  extraPayload = await runLocalOllamaBatch(
                    activeLocalModel,
                    subdeckPromptTitle,
                    adjustedStep,
                    segment.combinedText,
                    seenPrompts,
                    controller.signal,
                    existingCoverage
                  );
                } else {
                  const res = await runCloudGeminiBatch(
                    subdeckPromptTitle,
                    adjustedStep,
                    segment.combinedText,
                    seenPrompts,
                    controller.signal,
                    existingCoverage
                  );
                  extraPayload = res.payload;
                  finalModelLabel = res.modelUsed;
                }
                const safeExtra = sanitizeGeneratedDeckPayload(extraPayload);
                collectedPayloads.push(safeExtra);
                for (const fc of Array.isArray(safeExtra.flashcards) ? safeExtra.flashcards : []) {
                  if (fc.front) seenPrompts.push(fc.front);
                }
                for (const q of Array.isArray(safeExtra.quiz) ? safeExtra.quiz : []) {
                  if (q.prompt) seenPrompts.push(q.prompt);
                }
              } catch {
                break;
              }
            }
            mergedSeg = mergeGeneratedPayloads(collectedPayloads);
          }

          const merged = trimPayloadToTargets(mergedSeg, targetSegCards, targetSegQuiz);
          const segmentSourceRefs = toDeckSourceFileRefs(segment.files);
          const baseSubdeck = normalizeGeneratedDeck(
            merged,
            segment.title,
            finalModelLabel,
            segmentSourceRefs,
            quizConfig.mcqOptionCount
          );
          createdSubdecks.push({
            ...baseSubdeck,
            id: `${baseSubdeck.id}-sub-${segIdx + 1}`,
            folderId: appendToDeck ? (appendToDeck.folderId ?? null) : selectedFolderId,
            parentDeckId: parentDeckIdToUse,
          });
        }

        const createdBatch: StudyDeck[] = [];
        if (!targetParentId) {
          const overviewConcepts = createdSubdecks
            .flatMap((d) => d.concepts)
            .slice(0, 8);
          const allSourceRefs = toDeckSourceFileRefs(fileItems);
          const parentDeck: StudyDeck = {
            id: parentDeckIdToUse,
            title: effectiveTitle.trim(),
            subject: createdSubdecks[0]?.subject || effectiveTitle.trim(),
            updatedAt: new Date().toISOString().slice(0, 10),
            generatedBy: finalModelLabel,
            sourceSummary: `Organized into ${createdSubdecks.length} subdecks: ${createdSubdecks
              .map((d) => d.title)
              .join(', ')}.`,
            folderId: selectedFolderId,
            parentDeckId: null,
            sourceFiles: allSourceRefs.length > 0 ? allSourceRefs : undefined,
            flashcards: [],
            quiz: [],
            concepts: overviewConcepts,
            edges: [],
          };
          createdBatch.push(parentDeck, ...createdSubdecks);
        } else {
          createdBatch.push(...createdSubdecks);
        }

        const selectDeckId = !targetParentId
          ? parentDeckIdToUse
          : createdSubdecks[0].id;
        const totalCardsCreated = createdSubdecks.reduce(
          (sum, d) => sum + d.flashcards.length,
          0
        );
        const totalQuizCreated = createdSubdecks.reduce(
          (sum, d) => sum + d.quiz.length,
          0
        );
        const createdTitle = effectiveTitle.trim();

        const wasMinimized = minimizedRef.current;
        onDecksCreated(createdBatch, {
          autoSelect: !wasMinimized,
          selectDeckId,
        });
        setTitle('');
        setNotes('');
        setSourceItems([]);
        setFolderImportNotice(null);
        setCustomDividerLabel('');
        setProgressNote(null);
        setProgressPct(0);

        if (wasMinimized) {
          setCompletedWhileMinimized({
            id: selectDeckId,
            title: createdTitle,
            cardCount: totalCardsCreated,
            quizCount: totalQuizCreated,
            subdeckCount: createdSubdecks.length,
          });
        } else {
          onClose();
        }
      } else {
        // Single-deck generation or non-redundant expansion of an existing deck
        const batches = planGenerationBatches(
          cardCount,
          quizCount,
          batchSize,
          allowExtendedFlashcards
        );
        const collectedPayloads: RawGeneratedDeckPayload[] = [];
        const seenPrompts: string[] = [...baseAvoidPrompts];

        const isFatalBatchError = (err: unknown): boolean => {
          if (controller.signal.aborted) return true;
          const msg = err instanceof Error ? err.message : String(err);
          return /cancel|api key|HTTP 401|HTTP 403|HTTP 404|No local Ollama models/i.test(msg);
        };

        let lastBatchError: unknown = null;
        for (const step of batches) {
          if (controller.signal.aborted) {
            throw new Error('Generation cancelled.');
          }

          const pctStart = Math.round((step.batchIndex / step.totalBatches) * 100);
          setProgressPct(Math.max(5, pctStart));
          setProgressNote(
            `${appendToDeck ? 'Expanding deck · ' : ''}Batch ${step.batchIndex + 1} of ${step.totalBatches}: generating ${step.cardCount} card${step.cardCount === 1 ? '' : 's'} & ${step.quizCount} quiz item${step.quizCount === 1 ? '' : 's'} via ${provider === 'local' ? `Local Ollama (${activeLocalModel})` : 'Gemini 4'}...`
          );

          try {
            let batchPayload: RawGeneratedDeckPayload;
            if (provider === 'local') {
              batchPayload = await runLocalOllamaBatch(
                activeLocalModel,
                effectiveTitle.trim(),
                step,
                combinedSourceText,
                seenPrompts,
                controller.signal,
                existingCoverage
              );
            } else {
              const res = await runCloudGeminiBatch(
                effectiveTitle.trim(),
                step,
                combinedSourceText,
                seenPrompts,
                controller.signal,
                existingCoverage
              );
              batchPayload = res.payload;
              finalModelLabel = res.modelUsed;
            }

            const safePayload = sanitizeGeneratedDeckPayload(batchPayload);
            collectedPayloads.push(safePayload);
            for (const fc of Array.isArray(safePayload.flashcards) ? safePayload.flashcards : []) {
              if (fc.front) seenPrompts.push(fc.front);
            }
            for (const q of Array.isArray(safePayload.quiz) ? safePayload.quiz : []) {
              if (q.prompt) seenPrompts.push(q.prompt);
            }
          } catch (batchErr) {
            if (batches.length === 1 || isFatalBatchError(batchErr)) {
              throw batchErr;
            }
            lastBatchError = batchErr;
            setProgressNote(
              `Batch ${step.batchIndex + 1} of ${step.totalBatches} returned malformed output — continuing remaining batches...`
            );
          }

          setProgressPct(Math.round(((step.batchIndex + 1) / step.totalBatches) * 100));
        }

        if (collectedPayloads.length === 0 && lastBatchError) {
          throw lastBatchError;
        }

        const targetCardsSingle = batches.reduce((sum, b) => sum + b.cardCount, 0);
        const targetQuizSingle = batches.reduce((sum, b) => sum + b.quizCount, 0);
        let mergedRaw = mergeGeneratedPayloads(collectedPayloads);

        // Top-up pass: if cross-batch deduplication or model under-delivery left a shortfall
        // (e.g. 99 cards instead of 100), automatically request the exact remaining items.
        for (let topUpRound = 0; topUpRound < 2; topUpRound++) {
          const { missingCards, missingQuiz } = computeGenerationDeficit(
            mergedRaw,
            targetCardsSingle,
            targetQuizSingle
          );
          if (missingCards === 0 && missingQuiz === 0) break;
          if (controller.signal.aborted) break;

          const topUpBatches = planGenerationBatches(
            missingCards,
            missingQuiz,
            batchSize,
            allowExtendedFlashcards
          );
          for (const topStep of topUpBatches) {
            if (controller.signal.aborted) break;
            setProgressNote(
              `Completing exact target count (+${topStep.cardCount} card${topStep.cardCount === 1 ? '' : 's'}, +${topStep.quizCount} quiz)...`
            );
            const adjustedStep = { ...topStep, includeConcepts: false };
            try {
              let extraPayload: RawGeneratedDeckPayload;
              if (provider === 'local') {
                extraPayload = await runLocalOllamaBatch(
                  activeLocalModel,
                  effectiveTitle.trim(),
                  adjustedStep,
                  combinedSourceText,
                  seenPrompts,
                  controller.signal,
                  existingCoverage
                );
              } else {
                const res = await runCloudGeminiBatch(
                  effectiveTitle.trim(),
                  adjustedStep,
                  combinedSourceText,
                  seenPrompts,
                  controller.signal,
                  existingCoverage
                );
                extraPayload = res.payload;
                finalModelLabel = res.modelUsed;
              }
              const safeExtra = sanitizeGeneratedDeckPayload(extraPayload);
              collectedPayloads.push(safeExtra);
              for (const fc of Array.isArray(safeExtra.flashcards) ? safeExtra.flashcards : []) {
                if (fc.front) seenPrompts.push(fc.front);
              }
              for (const q of Array.isArray(safeExtra.quiz) ? safeExtra.quiz : []) {
                if (q.prompt) seenPrompts.push(q.prompt);
              }
            } catch {
              break;
            }
          }
          mergedRaw = mergeGeneratedPayloads(collectedPayloads);
        }

        const merged = trimPayloadToTargets(mergedRaw, targetCardsSingle, targetQuizSingle);
        const deckSourceRefs = toDeckSourceFileRefs(fileItems);
        const wasMinimized = minimizedRef.current;

        if (appendToDeck) {
          const { updatedDeck, addedCards, addedQuiz } = appendGeneratedContentToDeck(
            appendToDeck,
            merged,
            finalModelLabel,
            deckSourceRefs,
            quizConfig.mcqOptionCount
          );
          onDeckExpanded?.(updatedDeck, { autoSelect: !wasMinimized });
          setNotes('');
          setSourceItems([]);
          setFolderImportNotice(null);
          setCustomDividerLabel('');
          setProgressNote(null);
          setProgressPct(0);
          if (wasMinimized) {
            setCompletedWhileMinimized({
              id: updatedDeck.id,
              title: `${updatedDeck.title} (+${addedCards} cards, +${addedQuiz} quiz)`,
              cardCount: updatedDeck.flashcards.length,
              quizCount: updatedDeck.quiz.length,
            });
          } else {
            onClose();
          }
        } else {
          const baseDeck = normalizeGeneratedDeck(
            merged,
            effectiveTitle,
            finalModelLabel,
            deckSourceRefs,
            quizConfig.mcqOptionCount
          );
          const deck: StudyDeck = {
            ...baseDeck,
            folderId: selectedFolderId,
            parentDeckId: selectedParentDeckId,
          };
          onDecksCreated([deck], { autoSelect: !wasMinimized, selectDeckId: deck.id });
          setTitle('');
          setNotes('');
          setSourceItems([]);
          setFolderImportNotice(null);
          setCustomDividerLabel('');
          setProgressNote(null);
          setProgressPct(0);
          if (wasMinimized) {
            setCompletedWhileMinimized({
              id: deck.id,
              title: deck.title,
              cardCount: deck.flashcards.length,
              quizCount: deck.quiz.length,
            });
          } else {
            onClose();
          }
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to generate deck. Check backend availability and try again.'
      );
      setProgressNote(null);
      setProgressPct(0);
    } finally {
      abortRef.current = null;
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) {
      abortRef.current?.abort();
    }
    setCompletedWhileMinimized(null);
    onClose();
  };

  const batchSizeForPlan = provider === 'local' ? settings.localBatchSize : 20;
  const plannedBatchesCount = hasMultiSubdeckSplit
    ? segmentAllocations.reduce(
        (sum, alloc) =>
          sum +
          planGenerationBatches(
            Math.max(alloc.cardCount, alloc.quizCount === 0 && cardCount > 0 ? 1 : 0),
            Math.max(alloc.quizCount, alloc.cardCount === 0 && cardCount === 0 ? 1 : 0),
            batchSizeForPlan,
            allowExtendedFlashcards
          ).length,
        0
      )
    : planGenerationBatches(
        cardCount,
        quizCount,
        batchSizeForPlan,
        allowExtendedFlashcards
      ).length;

  // Non-blocking floating minimized dock so the user can keep browsing other decks
  if (minimized) {
    return (
      <aside
        role="region"
        aria-label="Deck generation status"
        className="fixed right-5 bottom-5 z-40 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {submitting ? (
              <Loader2
                className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400"
                aria-hidden="true"
              />
            ) : completedWhileMinimized ? (
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
            ) : errorMessage ? (
              <AlertCircle
                className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                aria-hidden="true"
              />
            ) : (
              <FileText
                className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-950 dark:text-white">
                {completedWhileMinimized
                  ? `Ready: ${completedWhileMinimized.title}`
                  : submitting
                  ? title.trim() || 'Generating Study Deck'
                  : errorMessage
                  ? 'Generation Failed'
                  : title.trim() || 'New Study Deck (Draft)'}
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {completedWhileMinimized
                  ? `${
                      completedWhileMinimized.subdeckCount
                        ? `${completedWhileMinimized.subdeckCount} subdecks · `
                        : ''
                    }${completedWhileMinimized.cardCount} cards · ${completedWhileMinimized.quizCount} quiz items`
                  : submitting
                  ? progressNote || 'Synthesizing study items...'
                  : errorMessage
                  ? errorMessage
                  : 'Minimized — continue browsing decks'}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!completedWhileMinimized && (
              <button
                type="button"
                onClick={onRestore}
                aria-label="Expand generate study deck popup"
                title="Expand popup"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label={submitting ? 'Cancel generation and close' : 'Dismiss generation status'}
              title={submitting ? 'Stop & Close' : 'Dismiss'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {submitting && (
          <div className="mt-3 space-y-1">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>Running in background</span>
              <span>{progressPct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
          </div>
        )}

        {completedWhileMinimized && (
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Stay Here
            </button>
            <button
              type="button"
              onClick={() => onOpenCreatedDeck(completedWhileMinimized.id)}
              className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              Open Deck
            </button>
          </div>
        )}

        {errorMessage && !submitting && (
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={onRestore}
              className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950"
            >
              Review Error
            </button>
          </div>
        )}
      </aside>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-deck-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="new-deck-modal-title"
              className="font-display text-lg font-semibold text-slate-950 dark:text-white"
            >
              {appendToDeck
                ? `Add Files & Expand "${appendToDeck.title}"`
                : selectedParentDeckId
                ? 'Generate Subdeck'
                : 'Generate Study Deck'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {appendToDeck
                ? 'Upload additional files or notes. The model analyzes existing cards & topics to generate non-redundant breadth and depth.'
                : 'Import PDFs, PowerPoint slides (.pptx), Word docs (.docx), or notes — default 100-card guardrail with unlock for unlimited flashcards.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize generate study deck popup"
              title="Minimize popup to browse other decks"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                submitting
                  ? 'border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
              <span>Minimize</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close generate study deck modal"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 overflow-y-auto p-6">
          {appendToDeck && (
            <div
              role="status"
              className="rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-100"
            >
              <div className="font-semibold">
                Non-Redundant Deck Expansion Active
              </div>
              <p className="mt-1 leading-relaxed text-blue-800 dark:text-blue-200">
                Existing deck already covers{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {appendToDeck.concepts.length}
                </span>{' '}
                topic{appendToDeck.concepts.length === 1 ? '' : 's'},{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {appendToDeck.flashcards.length}
                </span>{' '}
                flashcard{appendToDeck.flashcards.length === 1 ? '' : 's'}, and{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {appendToDeck.quiz.length}
                </span>{' '}
                quiz question{appendToDeck.quiz.length === 1 ? '' : 's'}
                {appendToDeck.sourceFiles && appendToDeck.sourceFiles.length > 0
                  ? ` across ${appendToDeck.sourceFiles.length} file${appendToDeck.sourceFiles.length === 1 ? '' : 's'}`
                  : ''}
                . New cards and quiz items will focus strictly on uncovered breadth and deeper synthesis, and existing spaced-repetition progress will stay untouched.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="deck-title-input"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {appendToDeck ? 'Target Deck (Expanding)' : 'Deck Title'}
              </label>
              <input
                id="deck-title-input"
                type="text"
                value={appendToDeck ? appendToDeck.title : title}
                readOnly={Boolean(appendToDeck)}
                onChange={(e) => {
                  if (!appendToDeck) setTitle(e.target.value);
                }}
                placeholder={
                  selectedParentDeckId
                    ? 'e.g. Week 4 — Memory Management & Paging'
                    : 'e.g. Midterm Review — Chapters 1–6'
                }
                className={`w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:text-slate-100 ${
                  appendToDeck
                    ? 'cursor-not-allowed bg-slate-100 dark:bg-slate-900/70'
                    : 'bg-white dark:bg-slate-950'
                }`}
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Inference Backend
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setProvider('cloud')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    provider === 'cloud'
                      ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Cloud Gemini 4
                </button>
                <button
                  type="button"
                  onClick={() => setProvider('local')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    provider === 'local'
                      ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Local Ollama
                </button>
              </div>
            </div>
          </div>

          {/* Course Folder & Optional Parent Deck (Subdeck Placement — hidden in append mode) */}
          {!appendToDeck && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="deck-folder-select"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Course Folder
                  </label>
                  <button
                    type="button"
                    onClick={() => setCreatingFolder((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{creatingFolder ? 'Cancel' : 'New folder'}</span>
                  </button>
                </div>

                {creatingFolder ? (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleQuickCreateFolder();
                        }
                      }}
                      placeholder="e.g. CMPT 201 — Systems"
                      aria-label="New course folder name"
                      className="min-w-0 flex-1 rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleQuickCreateFolder}
                      className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600"
                    >
                      Create
                    </button>
                  </div>
                ) : (
                  <select
                    id="deck-folder-select"
                    value={selectedFolderId ?? ''}
                    onChange={(e) => {
                      const nextFolder = e.target.value || null;
                      setSelectedFolderId(nextFolder);
                      if (selectedParentDeckId) {
                        const parent = decks.find((d) => d.id === selectedParentDeckId);
                        if ((parent?.folderId ?? null) !== nextFolder) {
                          setSelectedParentDeckId(null);
                        }
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">Unfiled (No course folder)</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label
                  htmlFor="deck-parent-select"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Parent Deck (Optional Subdeck)
                </label>
                <select
                  id="deck-parent-select"
                  value={selectedParentDeckId ?? ''}
                  onChange={(e) => {
                    const nextParentId = e.target.value || null;
                    setSelectedParentDeckId(nextParentId);
                    if (nextParentId) {
                      const parent = decks.find((d) => d.id === nextParentId);
                      if (parent) {
                        setSelectedFolderId(parent.folderId ?? null);
                      }
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">None — Top-level deck</option>
                  {parentCandidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Tauri App Mode Only: Local Ollama Gemma 4 Auto-Detect, Smart Fallback, & One-Click Download Banner */}
          {isTauriApp && provider === 'local' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              {!gemma4Installed ? (
                <div className="space-y-2.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Gemma 4 (e4b) is not downloaded yet.
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                        {anyGemmaInstalled && localResolution.fellBack
                          ? `Detected local fallback "${localResolution.resolvedModel}" (ready to use), or download Gemma 4 (e4b) in one click.`
                          : 'Download Gemma 4 (e4b) through Ollama for offline generation, or install Gemma 3 (4B).'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(pullingModel)}
                        onClick={() => void handleOneClickPull('gemma4:e4b')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        {pullingModel === 'gemma4:e4b' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Download Gemma 4 (e4b)</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(pullingModel)}
                        onClick={() => void handleOneClickPull('gemma3:4b')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {pullingModel === 'gemma3:4b' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Download Gemma 3 (4B)</span>
                      </button>
                    </div>
                  </div>

                  {(pullingModel || pullStatus) && (
                    <div className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        <span className="truncate">{pullStatus}</span>
                        <span className="shrink-0 tabular-nums">
                          {pullTransfer ? `${pullTransfer} · ` : ''}
                          {pullPct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full bg-blue-600 transition-all"
                          style={{ width: `${pullPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Local model ready: <span className="font-mono">{localResolution.resolvedModel}</span>
                      {resolvedInstalledInfo?.sizeLabel
                        ? ` (${resolvedInstalledInfo.sizeLabel})`
                        : ''}
                    </span>
                  </span>
                  {localResolution.fellBack && (
                    <span className="text-amber-700 dark:text-amber-400">
                      Auto-fallback from missing {requestedLocalModel} (zero 404)
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Generation counts + quick presets up to 100 */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="workload-select"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Routing Tier
                </label>
                <select
                  id="workload-select"
                  value={workload}
                  onChange={(e) => setWorkload(e.target.value as 'workhorse' | 'reasoning')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="workhorse">Workhorse (Fast)</option>
                  <option value="reasoning">Complex Reasoning</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="card-count-input"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {allowExtendedFlashcards
                    ? 'Flashcards (Unlimited)'
                    : `Flashcards (0–${MAX_FLASHCARDS})`}
                </label>
                <input
                  id="card-count-input"
                  type="number"
                  min={0}
                  max={allowExtendedFlashcards ? undefined : MAX_FLASHCARDS}
                  value={cardCount}
                  onChange={(e) => {
                    const parsed = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0);
                    setCardCount(
                      allowExtendedFlashcards ? parsed : Math.min(MAX_FLASHCARDS, parsed)
                    );
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="quiz-count-input"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Quiz Questions (0–{MAX_QUIZ_QUESTIONS})
                </label>
                <input
                  id="quiz-count-input"
                  type="number"
                  min={0}
                  max={MAX_QUIZ_QUESTIONS}
                  value={quizCount}
                  onChange={(e) =>
                    setQuizCount(
                      Math.min(
                        MAX_QUIZ_QUESTIONS,
                        Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0)
                      )
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {SIZE_PRESETS.map((preset) => {
                  const isActive = cardCount === preset.cards && quizCount === preset.quiz;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setCardCount(preset.cards);
                        setQuizCount(preset.quiz);
                      }}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        isActive
                          ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {allowExtendedFlashcards && (
                  <button
                    type="button"
                    onClick={() => {
                      setCardCount(150);
                      setQuizCount(40);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      cardCount === 150 && quizCount === 40
                        ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'border-amber-200 bg-amber-50/70 text-amber-800 hover:border-amber-300 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300'
                    }`}
                  >
                    Comprehensive (150 / 40)
                  </button>
                )}
              </div>
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {plannedBatchesCount} batch{plannedBatchesCount === 1 ? '' : 'es'} planned
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/50">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  id="unlock-extended-cards-checkbox"
                  type="checkbox"
                  checked={allowExtendedFlashcards}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAllowExtendedFlashcards(next);
                    if (!next && cardCount > MAX_FLASHCARDS) {
                      setCardCount(MAX_FLASHCARDS);
                    }
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>Unlock &gt;100 flashcards per generation (no deck card limit)</span>
              </label>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {allowExtendedFlashcards
                  ? 'Extended mode active — larger runs split into multiple batches.'
                  : 'Default 100-card guardrail helps avoid API usage spikes.'}
              </span>
            </div>

            {quizCount > 0 && (
              <QuizTypeSelector value={quizConfig} onChange={setQuizConfig} />
            )}
          </div>

          {/* Multi-Format Document & Folder Upload Zone + Drag-and-Drop Subdeck Dividers */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Upload Study Documents or Course Folder (PDF, PowerPoint, Word, Markdown, Text)
              </span>
              <button
                type="button"
                onClick={() => {
                  setTitle('TCP Congestion Control & BBR');
                  setNotes(SAMPLE_LECTURE_NOTES);
                  setErrorMessage(null);
                }}
                className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                Load sample notes
              </button>
            </div>

            <div
              onDragOver={(e) => {
                if (dragIndex !== null) return;
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`rounded-lg border border-dashed p-4 transition-colors ${
                dragActive
                  ? 'border-blue-600 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
                  : 'border-slate-300 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-950/50'
              }`}
            >
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    Drop files or a course folder here
                  </span>{' '}
                  — PDF, .pptx, .docx, .md, .txt parsed locally offline. Unsupported files are skipped automatically.
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={parsingFiles}
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {parsingFiles ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Choose Folder</span>
                  </button>
                  <button
                    type="button"
                    disabled={parsingFiles}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {parsingFiles ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{parsingFiles ? 'Extracting...' : 'Choose Files'}</span>
                  </button>
                </div>

                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  onChange={handleFolderInputChange}
                  aria-label="Upload a folder of study documents"
                  className="hidden"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPTED_DOCUMENT_EXTENSIONS}
                  onChange={handleFileInputChange}
                  aria-label="Upload PDF, PowerPoint, Word, or text study documents"
                  className="hidden"
                />
              </div>

              {folderImportNotice && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                  <span>{folderImportNotice}</span>
                  <button
                    type="button"
                    onClick={() => setFolderImportNotice(null)}
                    aria-label="Dismiss import notice"
                    className="text-emerald-700 hover:text-emerald-950 dark:text-emerald-300 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {sourceItems.length > 0 && (
                <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                  {/* Reorder & Divider Controls Toolbar */}
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {fileItems.length} file{fileItems.length === 1 ? '' : 's'} · Drag files or dividers to organize into subdecks
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAddDivider('Midterm')}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-950/70"
                      >
                        <Scissors className="h-3 w-3" aria-hidden="true" />
                        <span>+ Midterm Divider</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddDivider('Quiz 1')}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>Quiz Divider</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={customDividerLabel}
                          onChange={(e) => setCustomDividerLabel(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (customDividerLabel.trim()) {
                                handleAddDivider(customDividerLabel);
                                setCustomDividerLabel('');
                              }
                            }
                          }}
                          placeholder="Custom divider..."
                          aria-label="Custom divider label"
                          className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!customDividerLabel.trim()}
                          onClick={() => {
                            handleAddDivider(customDividerLabel);
                            setCustomDividerLabel('');
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Draggable Ordered List of Files & Dividers */}
                  <ul
                    aria-label="Uploaded files and subdeck dividers"
                    className="max-h-60 space-y-1 overflow-y-auto pr-1"
                  >
                    {sourceItems.map((item, idx) => {
                      const isDragging = dragIndex === idx;
                      const isDropTarget =
                        dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;

                      if (item.kind === 'divider') {
                        return (
                          <li
                            key={item.id}
                            draggable
                            onDragStart={(e) => {
                              setDragIndex(idx);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', item.id);
                            }}
                            onDragOver={(e) => {
                              if (dragIndex === null) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setDragOverIndex(idx);
                            }}
                            onDrop={(e) => {
                              if (dragIndex === null) return;
                              e.preventDefault();
                              e.stopPropagation();
                              handleMoveSourceItem(dragIndex, idx);
                              setDragIndex(null);
                              setDragOverIndex(null);
                            }}
                            onDragEnd={() => {
                              setDragIndex(null);
                              setDragOverIndex(null);
                            }}
                            className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                              isDropTarget
                                ? 'border-t-2 border-t-blue-600 border-blue-300 bg-blue-100/70 dark:border-blue-600 dark:bg-blue-950/60'
                                : 'border-blue-200 bg-blue-50/80 dark:border-blue-900/60 dark:bg-blue-950/35'
                            } ${isDragging ? 'opacity-50' : ''}`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <GripVertical
                                className="h-3.5 w-3.5 shrink-0 cursor-grab text-blue-500"
                                aria-hidden="true"
                              />
                              <Scissors
                                className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400"
                                aria-hidden="true"
                              />
                              <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                                Divider
                              </span>
                              <input
                                type="text"
                                value={item.label}
                                onChange={(e) => handleRenameDivider(item.id, e.target.value)}
                                aria-label="Divider label"
                                className="min-w-0 flex-1 rounded border border-transparent bg-white/80 px-2 py-0.5 text-xs font-semibold text-blue-950 focus:border-blue-500 focus:bg-white focus:outline-none dark:bg-slate-900/70 dark:text-blue-100 dark:focus:bg-slate-900"
                              />
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveSourceItem(idx, idx - 1)}
                                aria-label={`Move ${item.label} divider up`}
                                title="Move up"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-blue-700 hover:bg-blue-100 disabled:opacity-30 dark:text-blue-300 dark:hover:bg-blue-900/50"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === sourceItems.length - 1}
                                onClick={() => handleMoveSourceItem(idx, idx + 1)}
                                aria-label={`Move ${item.label} divider down`}
                                title="Move down"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-blue-700 hover:bg-blue-100 disabled:opacity-30 dark:text-blue-300 dark:hover:bg-blue-900/50"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSourceItem(item.id)}
                                aria-label={`Remove ${item.label} divider`}
                                title="Remove divider"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-blue-700 hover:bg-red-50 hover:text-red-600 dark:text-blue-300 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      }

                      const doc = item.doc;
                      const displayPath =
                        item.relativePath && item.relativePath !== doc.fileName
                          ? item.relativePath
                          : null;

                      return (
                        <li
                          key={item.id}
                          draggable
                          onDragStart={(e) => {
                            setDragIndex(idx);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', item.id);
                          }}
                          onDragOver={(e) => {
                            if (dragIndex === null) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setDragOverIndex(idx);
                          }}
                          onDrop={(e) => {
                            if (dragIndex === null) return;
                            e.preventDefault();
                            e.stopPropagation();
                            handleMoveSourceItem(dragIndex, idx);
                            setDragIndex(null);
                            setDragOverIndex(null);
                          }}
                          onDragEnd={() => {
                            setDragIndex(null);
                            setDragOverIndex(null);
                          }}
                          className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                            isDropTarget
                              ? 'border-t-2 border-t-blue-600 border-blue-200 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20'
                              : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          } ${isDragging ? 'opacity-50' : ''}`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <GripVertical
                              className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-400"
                              aria-hidden="true"
                            />
                            <FileText
                              className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400"
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {doc.fileName}
                              </div>
                              {displayPath && (
                                <div className="truncate font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                  {displayPath}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <span className="hidden font-mono text-[11px] text-slate-500 tabular-nums sm:inline dark:text-slate-400">
                              {doc.format} · {doc.unitCount}{' '}
                              {doc.unitCount === 1
                                ? doc.unitLabel.replace(/s$/, '')
                                : doc.unitLabel}{' '}
                              · {doc.charCount.toLocaleString()} chars
                            </span>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveSourceItem(idx, idx - 1)}
                                aria-label={`Move ${doc.fileName} up`}
                                title="Move up"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === sourceItems.length - 1}
                                onClick={() => handleMoveSourceItem(idx, idx + 1)}
                                aria-label={`Move ${doc.fileName} down`}
                                title="Move down"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSourceItem(item.id)}
                                aria-label={`Remove ${doc.fileName}`}
                                title="Remove file"
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {/* Live Subdeck Split Preview */}
                  {hasMultiSubdeckSplit ? (
                    <div
                      aria-label="Subdeck split preview"
                      className="mt-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-900/60 dark:bg-blue-950/25"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-blue-950 dark:text-blue-200">
                        <span className="inline-flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                          <span>
                            Will generate {splitSegments.length} subdecks
                            {selectedParentDeckId
                              ? ' inside selected parent deck'
                              : ` under "${title.trim() || 'New Deck'}"`}
                          </span>
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {splitSegments.map((seg, idx) => {
                          const alloc = segmentAllocations[idx] ?? {
                            cardCount: 0,
                            quizCount: 0,
                          };
                          return (
                            <div
                              key={seg.id}
                              className="flex items-center justify-between gap-2 rounded-md border border-blue-200/80 bg-white px-2.5 py-1.5 text-xs dark:border-blue-900/50 dark:bg-slate-900"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                  {idx + 1}. {seg.title}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                  {seg.files.length} file{seg.files.length === 1 ? '' : 's'} ·{' '}
                                  {alloc.cardCount} cards · {alloc.quizCount} quiz
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : hasDividers ? (
                    <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                      Place files both above and below a divider to split into separate subdecks automatically.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Optional / Additional Pasted Notes */}
          <div>
            <label
              htmlFor="lecture-notes-input"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Lecture Notes or Supplemental Text
            </label>
            <textarea
              id="lecture-notes-input"
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Paste lecture notes here or upload PDF / PPTX / DOCX files or folders above..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                {fileItems.length > 0
                  ? `${fileItems.length} file${fileItems.length === 1 ? '' : 's'} extracted${
                      hasMultiSubdeckSplit ? ` · split into ${splitSegments.length} subdecks` : ' + notes combined'
                    }`
                  : 'Minimum 40 characters required'}
              </span>
              <span>
                {combinedSourceText.length.toLocaleString()} / {MAX_SOURCE_CHARS.toLocaleString()} chars
              </span>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {progressNote && !errorMessage && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-blue-700 dark:text-blue-400">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>{progressNote}</span>
                </span>
                <span className="font-mono tabular-nums">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div>
              {submitting && (
                <button
                  type="button"
                  onClick={onMinimize}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Minimize & Browse Decks</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {submitting ? 'Stop & Close' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting || parsingFiles || Boolean(pullingModel)}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>
                  {submitting
                    ? appendToDeck
                      ? 'Expanding Deck...'
                      : 'Generating...'
                    : appendToDeck
                    ? hasMultiSubdeckSplit
                      ? `Add ${splitSegments.length} Subdecks`
                      : 'Expand Deck'
                    : hasMultiSubdeckSplit
                    ? `Generate ${splitSegments.length} Subdecks`
                    : selectedParentDeckId
                    ? 'Generate Subdeck'
                    : 'Generate Deck'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
