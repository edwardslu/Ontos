import { useRef, useState } from 'react';
import {
  AlertCircle,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { BackendSettings, StudyDeck } from '../types/quizzedlet.ts';
import {
  ACCEPTED_DOCUMENT_EXTENSIONS,
  extractDocumentFile,
  type ParsedDocumentResult,
} from '../utils/documentParser.ts';
import {
  MAX_FLASHCARDS,
  MAX_QUIZ_QUESTIONS,
  MAX_SOURCE_CHARS,
  mergeGeneratedPayloads,
  normalizeGeneratedDeck,
  planGenerationBatches,
  repairAndParseJson,
  validateDeckGenerationInput,
  type RawGeneratedDeckPayload,
} from '../utils/studyEngine.ts';

interface NewDeckModalProps {
  isOpen: boolean;
  settings: BackendSettings;
  onClose: () => void;
  onDeckCreated: (deck: StudyDeck) => void;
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
  { label: '100 Quiz Exam (20 / 100)', cards: 20, quiz: 100 },
  { label: '100 Quiz Only (0 / 100)', cards: 0, quiz: 100 },
];

export function NewDeckModal({ isOpen, settings, onClose, onDeckCreated }: NewDeckModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [attachedDocs, setAttachedDocs] = useState<ParsedDocumentResult[]>([]);
  const [parsingFiles, setParsingFiles] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [provider, setProvider] = useState<'cloud' | 'local'>(settings.provider);
  const [workload, setWorkload] = useState<'workhorse' | 'reasoning'>(settings.workload);
  const [cardCount, setCardCount] = useState(15);
  const [quizCount, setQuizCount] = useState(20);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!isOpen) return null;

  const combinedSourceText = (() => {
    const docBlocks = attachedDocs.map(
      (doc) => `=== Source File: ${doc.fileName} (${doc.format}, ${doc.unitCount} ${doc.unitLabel}) ===\n${doc.text}`
    );
    const manual = notes.trim();
    if (manual) docBlocks.push(`=== Additional Notes ===\n${manual}`);
    return docBlocks.join('\n\n').slice(0, MAX_SOURCE_CHARS);
  })();

  const handleProcessFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParsingFiles(true);
    setErrorMessage(null);
    const parsedBatch: ParsedDocumentResult[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const result = await extractDocumentFile(file);
        parsedBatch.push(result);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to parse ${file.name}.`);
      }
    }

    if (parsedBatch.length > 0) {
      setAttachedDocs((prev) => {
        const existingNames = new Set(prev.map((d) => d.fileName));
        const deduped = parsedBatch.filter((d) => !existingNames.has(d.fileName));
        return [...prev, ...deduped];
      });
      if (!title.trim()) {
        setTitle(parsedBatch[0].fileName.replace(/\.[^.]+$/, ''));
      }
    }

    if (errors.length > 0) {
      setErrorMessage(errors.join(' '));
    }
    setParsingFiles(false);
  };

  const handleFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      await handleProcessFiles(event.target.files);
      event.target.value = '';
    }
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files?.length) {
      await handleProcessFiles(event.dataTransfer.files);
    }
  };

  const removeAttachedDoc = (fileName: string) => {
    setAttachedDocs((prev) => prev.filter((d) => d.fileName !== fileName));
  };

  const runLocalOllamaBatch = async (
    targetModel: string,
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal
  ): Promise<RawGeneratedDeckPayload> => {
    const avoidClause =
      avoidPrompts.length > 0
        ? `\nAvoid repeating any of these earlier prompts:\n- ${avoidPrompts.slice(-30).join('\n- ')}`
        : '';

    const conceptClause = batchStep.includeConcepts
      ? 'concepts (array of 3-5 {id, label, summary, tier}), edges (array of {from, to, relation}),'
      : 'concepts ([]), edges ([]),';

    const prompt = `Return ONLY valid flat JSON with keys: subject (string), sourceSummary (string), ${conceptClause} flashcards (array of ${batchStep.cardCount} {front, back, conceptId}), quiz (array of ${batchStep.quizCount} {type, prompt, options, correctIndex, rubric, explanation, conceptId}).
Batch ${batchStep.batchIndex + 1} of ${batchStep.totalBatches} for "${title.trim()}". Use 4 options for mcq items.${avoidClause}

Source Material:
${sourceText.slice(0, 60000)}`;

    const attemptCall = async () => {
      const resp = await fetch(`${settings.localEndpoint.replace(/\/$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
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
        }),
      });

      if (!resp.ok) {
        throw new Error(
          `Local Ollama responded with HTTP ${resp.status}. Ensure Ollama is running on ${settings.localEndpoint}.`
        );
      }

      const payload = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content ?? '';
      const repaired = repairAndParseJson<RawGeneratedDeckPayload>(rawContent);
      if (!repaired.ok) {
        throw new Error(repaired.error);
      }
      return repaired.data;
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
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal
  ): Promise<{ payload: RawGeneratedDeckPayload; modelUsed: string }> => {
    const resp = await fetch('/api/study/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        title: title.trim(),
        notes: sourceText,
        workload,
        cardCount: batchStep.cardCount,
        quizCount: batchStep.quizCount,
        includeConcepts: batchStep.includeConcepts,
        batchIndex: batchStep.batchIndex,
        totalBatches: batchStep.totalBatches,
        avoidPrompts: avoidPrompts.slice(-40),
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
      payload: data.deck,
      modelUsed: data.modelUsed || 'Gemini 4 Hydrogen',
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validateDeckGenerationInput(
      title,
      combinedSourceText,
      cardCount,
      quizCount
    );
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    setProgressPct(0);

    const controller = new AbortController();
    abortRef.current = controller;

    const batchSize = provider === 'local' ? settings.localBatchSize : 20;
    const batches = planGenerationBatches(cardCount, quizCount, batchSize);
    const collectedPayloads: RawGeneratedDeckPayload[] = [];
    const seenPrompts: string[] = [];
    let finalModelLabel =
      provider === 'local'
        ? `Ollama ${workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel} (Local)`
        : 'Gemini 4 Hydrogen';

    try {
      for (const step of batches) {
        if (controller.signal.aborted) {
          throw new Error('Generation cancelled.');
        }

        const pctStart = Math.round((step.batchIndex / step.totalBatches) * 100);
        setProgressPct(Math.max(5, pctStart));
        setProgressNote(
          `Batch ${step.batchIndex + 1} of ${step.totalBatches}: generating ${step.cardCount} card${step.cardCount === 1 ? '' : 's'} & ${step.quizCount} quiz item${step.quizCount === 1 ? '' : 's'} via ${provider === 'local' ? 'Local Ollama' : 'Gemini 4'}...`
        );

        let batchPayload: RawGeneratedDeckPayload;
        if (provider === 'local') {
          const targetModel =
            workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel;
          batchPayload = await runLocalOllamaBatch(
            targetModel,
            step,
            combinedSourceText,
            seenPrompts,
            controller.signal
          );
        } else {
          const res = await runCloudGeminiBatch(
            step,
            combinedSourceText,
            seenPrompts,
            controller.signal
          );
          batchPayload = res.payload;
          finalModelLabel = res.modelUsed;
        }

        collectedPayloads.push(batchPayload);
        for (const fc of batchPayload.flashcards ?? []) {
          if (fc.front) seenPrompts.push(fc.front);
        }
        for (const q of batchPayload.quiz ?? []) {
          if (q.prompt) seenPrompts.push(q.prompt);
        }

        setProgressPct(Math.round(((step.batchIndex + 1) / step.totalBatches) * 100));
      }

      const merged = mergeGeneratedPayloads(collectedPayloads);
      const deck = normalizeGeneratedDeck(merged, title, finalModelLabel);
      onDeckCreated(deck);
      setTitle('');
      setNotes('');
      setAttachedDocs([]);
      setProgressNote(null);
      setProgressPct(0);
      onClose();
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
    onClose();
  };

  const plannedBatchesCount = planGenerationBatches(
    cardCount,
    quizCount,
    provider === 'local' ? settings.localBatchSize : 20
  ).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-deck-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="new-deck-modal-title"
              className="font-display text-lg font-semibold text-slate-950 dark:text-white"
            >
              Generate Study Deck
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Import PDFs, PowerPoint slides (.pptx), Word docs (.docx), or notes — up to 100 flashcards and 100 quiz questions.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close generate study deck modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="deck-title-input"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Deck Title
              </label>
              <input
                id="deck-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Midterm Review — Chapters 1–6"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                  Flashcards (0–{MAX_FLASHCARDS})
                </label>
                <input
                  id="card-count-input"
                  type="number"
                  min={0}
                  max={MAX_FLASHCARDS}
                  value={cardCount}
                  onChange={(e) =>
                    setCardCount(
                      Math.min(MAX_FLASHCARDS, Math.max(0, Number.parseInt(e.target.value || '0', 10)))
                    )
                  }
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
                        Math.max(0, Number.parseInt(e.target.value || '0', 10))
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
              </div>
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {plannedBatchesCount} batch{plannedBatchesCount === 1 ? '' : 'es'} planned
              </span>
            </div>
          </div>

          {/* Multi-Format Document Upload Zone (PDF, PPTX, DOCX, RTF, TXT, MD, CSV) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Upload Study Documents (PDF, PowerPoint, Word, Markdown, Text)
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
              <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    Drop PDF, .pptx, .docx, .md, or .txt files here
                  </span>{' '}
                  — parsed locally offline (up to 25 MB per file).
                </div>
                <button
                  type="button"
                  disabled={parsingFiles}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {parsingFiles ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{parsingFiles ? 'Extracting...' : 'Choose Files'}</span>
                </button>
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

              {attachedDocs.length > 0 && (
                <ul className="mt-3 divide-y divide-slate-200 border-t border-slate-200 pt-2 dark:divide-slate-800 dark:border-slate-800">
                  {attachedDocs.map((doc) => (
                    <li
                      key={doc.fileName}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {doc.fileName}
                        </span>
                        <span className="shrink-0 font-mono text-slate-500 tabular-nums dark:text-slate-400">
                          {doc.format} · {doc.unitCount}{' '}
                          {doc.unitCount === 1 ? doc.unitLabel.replace(/s$/, '') : doc.unitLabel} ·{' '}
                          {doc.charCount.toLocaleString()} chars
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAttachedDoc(doc.fileName)}
                        aria-label={`Remove ${doc.fileName}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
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
              rows={5}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Paste lecture notes here or upload PDF / PPTX / DOCX files above..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                {attachedDocs.length > 0
                  ? `${attachedDocs.length} file${attachedDocs.length === 1 ? '' : 's'} extracted + notes combined`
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

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {submitting ? 'Stop & Close' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting || parsingFiles}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? 'Generating...' : 'Generate Deck'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
