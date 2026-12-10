import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, Star, X } from 'lucide-react';
import type {
  BackendProvider,
  BackendSettings,
  OllamaRuntimeState,
  QuizGenerationConfig,
  QuizQuestion,
  StudyDeck,
  WorkloadMode,
} from '../types/quizzedlet.ts';
import {
  computeGenerationDeficit,
  MAX_QUIZ_QUESTIONS,
  mergeGeneratedPayloads,
  planGenerationBatches,
  repairAndParseJson,
  sanitizeGeneratedDeckPayload,
  trimPayloadToTargets,
  type RawGeneratedDeckPayload,
} from '../utils/studyEngine.ts';
import {
  buildDeckQuizRegenerationContext,
  buildQuizTypePromptInstructions,
  DEFAULT_QUIZ_CONFIG,
  mergeRegeneratedQuiz,
  normalizeQuizQuestion,
} from '../utils/quizTypes.ts';
import { probeOllamaModels } from '../utils/ollamaClient.ts';
import { resolveAvailableLocalModel } from '../utils/ollamaModels.ts';
import {
  isTauriRuntime,
  resolveDesktopGeminiApiKey,
  tauriOllamaProxy,
  tauriSpawnOllama,
} from '../utils/tauriBridge.ts';
import { generateDeckBatchDirect } from '../utils/desktopGemini.ts';
import { QuizTypeSelector } from './QuizTypeSelector.tsx';

interface RegenerateQuizModalProps {
  isOpen: boolean;
  deck: StudyDeck | null;
  settings: BackendSettings;
  ollamaState: OllamaRuntimeState;
  onUpdateOllamaState: (patch: Partial<OllamaRuntimeState>) => void;
  onClose: () => void;
  onQuizRegenerated: (updatedQuiz: QuizQuestion[], modelLabel: string) => void;
}

const REGEN_COUNT_PRESETS = [5, 10, 20, 40] as const;

export function RegenerateQuizModal({
  isOpen,
  deck,
  settings,
  ollamaState,
  onUpdateOllamaState,
  onClose,
  onQuizRegenerated,
}: RegenerateQuizModalProps) {
  const [provider, setProvider] = useState<BackendProvider>(settings.provider);
  const [workload, setWorkload] = useState<WorkloadMode>(settings.workload);
  const [newQuestionCount, setNewQuestionCount] = useState<number>(6);
  const [quizConfig, setQuizConfig] = useState<QuizGenerationConfig>(DEFAULT_QUIZ_CONFIG);
  const [focusInstruction, setFocusInstruction] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressNote, setProgressNote] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen || !deck) return;
    setProvider(settings.provider);
    setWorkload(settings.workload);
    const unstarredCount = deck.quiz.filter((q) => !q.starred).length;
    setNewQuestionCount(Math.min(MAX_QUIZ_QUESTIONS, Math.max(4, unstarredCount || 6)));
    setFocusInstruction('');
    setErrorMessage(null);
    setProgressPct(0);
    setProgressNote('');
  }, [isOpen, deck?.id, settings.provider, settings.workload]);

  const starredQuestions = useMemo(
    () => (deck ? deck.quiz.filter((q) => Boolean(q.starred)) : []),
    [deck]
  );
  const unstarredCount = deck ? deck.quiz.length - starredQuestions.length : 0;

  const batchSize = provider === 'local' ? settings.localBatchSize : 20;
  const plannedBatches = useMemo(
    () => planGenerationBatches(0, newQuestionCount, batchSize),
    [newQuestionCount, batchSize]
  );

  if (!isOpen || !deck) return null;

  const handleClose = () => {
    if (submitting && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setSubmitting(false);
    }
    onClose();
  };

  const runLocalOllamaQuizBatch = async (
    targetModel: string,
    deckTitle: string,
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal
  ): Promise<RawGeneratedDeckPayload> => {
    const avoidClause =
      avoidPrompts.length > 0
        ? `\nDo NOT repeat or paraphrase any of these kept/existing questions:\n- ${avoidPrompts.slice(-60).join('\n- ')}`
        : '';

    const quizRules = buildQuizTypePromptInstructions(batchStep.quizCount, quizConfig);
    const prompt = `Return ONLY valid JSON with keys: subject (string), sourceSummary (string), concepts ([]), edges ([]), flashcards ([]), quiz (array of ${batchStep.quizCount} objects with keys: type, prompt, options, correctIndex, correctBoolean, matchingPairs, acceptedAnswers, rubric, explanation, conceptId, source).
Batch ${batchStep.batchIndex + 1} of ${batchStep.totalBatches} regenerating quiz questions for "${deckTitle}".
Quiz Requirements: ${quizRules}${avoidClause}

Source Material:
${sourceText.slice(0, 60000)}`;

    const requestBody = {
      model: targetModel,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are Quizzedlet. Output strictly valid JSON matching the requested quiz schema with no extra commentary.',
        },
        { role: 'user', content: prompt },
      ],
    };

    const attempt = async () => {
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
            `Local Ollama responded with HTTP ${proxied.status}. Ensure "${targetModel}" is installed in Backends.`
          );
        }
        payload = JSON.parse(proxied.body) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
      } else {
        const resp = await fetch(
          `${settings.localEndpoint.replace(/\/$/, '')}/v1/chat/completions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify(requestBody),
          }
        );
        if (!resp.ok) {
          throw new Error(
            `Local Ollama responded with HTTP ${resp.status}. Ensure Ollama is running on ${settings.localEndpoint}.`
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
      return await attempt();
    } catch (err) {
      if (signal.aborted) throw err;
      return await attempt();
    }
  };

  const runCloudQuizBatch = async (
    deckTitle: string,
    batchStep: ReturnType<typeof planGenerationBatches>[number],
    sourceText: string,
    avoidPrompts: string[],
    signal: AbortSignal
  ): Promise<{ payload: RawGeneratedDeckPayload; modelUsed: string }> => {
    if (isTauriRuntime()) {
      const apiKey = await resolveDesktopGeminiApiKey();
      if (!apiKey) {
        throw new Error(
          'No Gemini API key configured for this desktop build. Add your key in Backends or switch to Local Ollama.'
        );
      }
      const res = await generateDeckBatchDirect({
        apiKey,
        title: deckTitle,
        notes: sourceText,
        workload,
        cardCount: 0,
        quizCount: batchStep.quizCount,
        includeConcepts: false,
        batchIndex: batchStep.batchIndex,
        totalBatches: batchStep.totalBatches,
        avoidPrompts: avoidPrompts.slice(-120),
        quizConfig,
      });
      return { payload: sanitizeGeneratedDeckPayload(res.deck), modelUsed: res.modelUsed };
    }

    const resp = await fetch('/api/study/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        title: deckTitle,
        notes: sourceText,
        workload,
        cardCount: 0,
        quizCount: batchStep.quizCount,
        includeConcepts: false,
        batchIndex: batchStep.batchIndex,
        totalBatches: batchStep.totalBatches,
        avoidPrompts: avoidPrompts.slice(-120),
        quizConfig,
      }),
    });

    const data = (await resp.json()) as {
      error?: string;
      modelUsed?: string;
      deck?: RawGeneratedDeckPayload;
    };
    if (!resp.ok || !data.deck) {
      throw new Error(data.error || `Quiz regeneration failed (HTTP ${resp.status}).`);
    }
    return {
      payload: sanitizeGeneratedDeckPayload(data.deck),
      modelUsed: data.modelUsed || 'Gemini 4 Hydrogen',
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newQuestionCount < 1 || newQuestionCount > MAX_QUIZ_QUESTIONS) {
      setErrorMessage(`Request between 1 and ${MAX_QUIZ_QUESTIONS} quiz questions.`);
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    setProgressPct(5);

    const controller = new AbortController();
    abortRef.current = controller;

    const requestedLocalModel =
      workload === 'reasoning'
        ? settings.localReasoningModel
        : settings.localWorkhorseModel;
    let activeLocalModel = requestedLocalModel;
    let finalModelLabel =
      provider === 'local'
        ? `Ollama ${activeLocalModel} (Local)`
        : 'Gemini 4 Hydrogen';

    try {
      if (provider === 'local') {
        if (isTauriRuntime()) {
          setProgressNote('Ensuring local Ollama daemon is running...');
          await tauriSpawnOllama(settings.localEndpoint);
        }
        const probe = await probeOllamaModels(settings.localEndpoint, {
          autoSpawnInTauri: false,
          timeoutMs: 2500,
        });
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
              'No local Ollama models installed yet. Download a model in Backends first.'
            );
          }
          const resolved = resolveAvailableLocalModel(requestedLocalModel, probe.models);
          activeLocalModel = resolved.resolvedModel;
          finalModelLabel = `Ollama ${activeLocalModel} (Local)`;
        }
      }

      const sourceText = buildDeckQuizRegenerationContext(deck, focusInstruction);
      const batches = planGenerationBatches(0, newQuestionCount, batchSize);
      const collectedPayloads: RawGeneratedDeckPayload[] = [];
      // Always pass starred prompts (and prior unstarred prompts so the regenerated set feels fresh)
      const avoidPrompts: string[] = [
        ...starredQuestions.map((q) => q.prompt),
        ...deck.quiz.filter((q) => !q.starred).map((q) => q.prompt),
      ];

      const isFatalBatchError = (err: unknown): boolean => {
        if (controller.signal.aborted) return true;
        const msg = err instanceof Error ? err.message : String(err);
        return /cancel|api key|HTTP 401|HTTP 403|HTTP 404|No local Ollama models/i.test(msg);
      };

      let lastBatchError: unknown = null;
      for (const step of batches) {
        if (controller.signal.aborted) {
          throw new Error('Regeneration cancelled.');
        }
        setProgressPct(
          Math.max(10, Math.round((step.batchIndex / batches.length) * 100))
        );
        setProgressNote(
          `Batch ${step.batchIndex + 1}/${batches.length}: generating ${step.quizCount} fresh question${step.quizCount === 1 ? '' : 's'}...`
        );

        try {
          let batchPayload: RawGeneratedDeckPayload;
          if (provider === 'local') {
            batchPayload = await runLocalOllamaQuizBatch(
              activeLocalModel,
              deck.title,
              step,
              sourceText,
              avoidPrompts,
              controller.signal
            );
          } else {
            const res = await runCloudQuizBatch(
              deck.title,
              step,
              sourceText,
              avoidPrompts,
              controller.signal
            );
            batchPayload = res.payload;
            finalModelLabel = res.modelUsed;
          }

          const safePayload = sanitizeGeneratedDeckPayload(batchPayload);
          collectedPayloads.push(safePayload);
          for (const q of Array.isArray(safePayload.quiz) ? safePayload.quiz : []) {
            if (q.prompt) avoidPrompts.push(q.prompt);
          }
        } catch (batchErr) {
          if (batches.length === 1 || isFatalBatchError(batchErr)) {
            throw batchErr;
          }
          lastBatchError = batchErr;
          setProgressNote(
            `Batch ${step.batchIndex + 1}/${batches.length} returned malformed output — continuing remaining batches...`
          );
        }
        setProgressPct(Math.round(((step.batchIndex + 1) / batches.length) * 100));
      }

      if (collectedPayloads.length === 0 && lastBatchError) {
        throw lastBatchError;
      }

      const targetFreshQuiz = batches.reduce((sum, b) => sum + b.quizCount, 0);
      const starredPromptSet = new Set(
        starredQuestions.map((q) => q.prompt.trim().toLowerCase())
      );

      let mergedRaw = mergeGeneratedPayloads(collectedPayloads);
      for (let topUpRound = 0; topUpRound < 2; topUpRound++) {
        const nonStarredFresh = (mergedRaw.quiz ?? []).filter(
          (q) => !starredPromptSet.has((q.prompt ?? '').trim().toLowerCase())
        );
        const { missingQuiz } = computeGenerationDeficit(
          { quiz: nonStarredFresh },
          0,
          targetFreshQuiz
        );
        if (missingQuiz === 0 || controller.signal.aborted) break;

        const topUpBatches = planGenerationBatches(0, missingQuiz, batchSize);
        for (const topStep of topUpBatches) {
          if (controller.signal.aborted) break;
          setProgressNote(
            `Completing exact question count (+${topStep.quizCount} fresh question${topStep.quizCount === 1 ? '' : 's'})...`
          );
          try {
            let extraPayload: RawGeneratedDeckPayload;
            if (provider === 'local') {
              extraPayload = await runLocalOllamaQuizBatch(
                activeLocalModel,
                deck.title,
                topStep,
                sourceText,
                avoidPrompts,
                controller.signal
              );
            } else {
              const res = await runCloudQuizBatch(
                deck.title,
                topStep,
                sourceText,
                avoidPrompts,
                controller.signal
              );
              extraPayload = res.payload;
              finalModelLabel = res.modelUsed;
            }
            const safeExtra = sanitizeGeneratedDeckPayload(extraPayload);
            collectedPayloads.push(safeExtra);
            for (const q of Array.isArray(safeExtra.quiz) ? safeExtra.quiz : []) {
              if (q.prompt) avoidPrompts.push(q.prompt);
            }
          } catch {
            break;
          }
        }
        mergedRaw = mergeGeneratedPayloads(collectedPayloads);
      }

      const trimmedFresh = trimPayloadToTargets(
        {
          ...mergedRaw,
          quiz: (mergedRaw.quiz ?? []).filter(
            (q) => !starredPromptSet.has((q.prompt ?? '').trim().toLowerCase())
          ),
        },
        0,
        targetFreshQuiz
      );
      const conceptIdSet = new Set(deck.concepts.map((c) => c.id));
      const fallbackConceptId = deck.concepts[0]?.id ?? 'c1';
      const stamp = Date.now();

      const freshQuestions: QuizQuestion[] = (trimmedFresh.quiz ?? []).map((q, idx) =>
        normalizeQuizQuestion(
          q,
          `${deck.id}-q-regen-${stamp}-${idx + 1}`,
          fallbackConceptId,
          conceptIdSet,
          deck.sourceFiles ?? [],
          quizConfig.mcqOptionCount
        )
      );

      if (freshQuestions.length === 0) {
        throw new Error('The model did not return any new quiz questions. Please retry.');
      }

      const { mergedQuiz } = mergeRegeneratedQuiz(deck.quiz, freshQuestions);
      onQuizRegenerated(mergedQuiz, finalModelLabel);
      onClose();
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to regenerate quiz.'
        );
      }
    } finally {
      abortRef.current = null;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="regenerate-quiz-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="regenerate-quiz-title"
              className="font-display text-lg font-semibold text-slate-950 dark:text-white"
            >
              Regenerate Quiz for &ldquo;{deck.title}&rdquo;
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Generate fresh questions from this deck&apos;s cards, concepts, and sources.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close regenerate quiz modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto px-6 py-5">
          {/* Starred Preservation Summary Banner */}
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            <Star
              className="mt-0.5 h-4 w-4 shrink-0 fill-amber-500 text-amber-500"
              aria-hidden="true"
            />
            <div>
              {starredQuestions.length > 0 ? (
                <span>
                  <span className="font-semibold">
                    {starredQuestions.length} starred question
                    {starredQuestions.length === 1 ? '' : 's'} will be kept
                  </span>{' '}
                  unchanged. {unstarredCount} unstarred question
                  {unstarredCount === 1 ? '' : 's'} will be replaced with{' '}
                  <span className="font-semibold">{newQuestionCount}</span> fresh question
                  {newQuestionCount === 1 ? '' : 's'}.
                </span>
              ) : (
                <span>
                  No questions are starred yet — all {deck.quiz.length} existing question
                  {deck.quiz.length === 1 ? '' : 's'} will be replaced. Tip: star any question
                  before regenerating to keep it safe.
                </span>
              )}
            </div>
          </div>

          {/* Count + Backend + Workload */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="regen-quiz-count"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                New Questions (1–{MAX_QUIZ_QUESTIONS})
              </label>
              <input
                id="regen-quiz-count"
                type="number"
                min={1}
                max={MAX_QUIZ_QUESTIONS}
                value={newQuestionCount}
                onChange={(e) =>
                  setNewQuestionCount(
                    Math.min(
                      MAX_QUIZ_QUESTIONS,
                      Math.max(1, Number.parseInt(e.target.value || '1', 10) || 1)
                    )
                  )
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="mt-1.5 flex items-center gap-1">
                {REGEN_COUNT_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setNewQuestionCount(n)}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                      newQuestionCount === n
                        ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Inference Backend
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setProvider('cloud')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    provider === 'cloud'
                      ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Cloud Gemini
                </button>
                <button
                  type="button"
                  onClick={() => setProvider('local')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    provider === 'local'
                      ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Local Ollama
                </button>
              </div>
              {provider === 'local' && ollamaState.installedModels.length > 0 && (
                <div className="mt-1 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Active: {ollamaState.activeModel}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="regen-workload-select"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Routing Tier
              </label>
              <select
                id="regen-workload-select"
                value={workload}
                onChange={(e) => setWorkload(e.target.value as WorkloadMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="workhorse">Workhorse (Fast)</option>
                <option value="reasoning">Complex Reasoning</option>
              </select>
              <div className="mt-1 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                {plannedBatches.length} batch{plannedBatches.length === 1 ? '' : 'es'} planned
              </div>
            </div>
          </div>

          {/* Radio Toggle Question Types + MCQ Choices */}
          <QuizTypeSelector value={quizConfig} onChange={setQuizConfig} />

          {/* Optional Focus Directive */}
          <div>
            <label
              htmlFor="regen-focus-input"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Optional Focus or Difficulty Note
            </label>
            <input
              id="regen-focus-input"
              type="text"
              value={focusInstruction}
              onChange={(e) => setFocusInstruction(e.target.value)}
              placeholder="e.g. Focus on edge cases, failure scenarios, or exam-style calculations..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {submitting && (
            <div className="space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
              <div className="flex items-center justify-between font-medium">
                <span>{progressNote || 'Regenerating quiz...'}</span>
                <span className="font-mono tabular-nums">{progressPct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-blue-100 dark:bg-blue-950">
                <div
                  className="h-full bg-blue-600 transition-all duration-300 dark:bg-blue-400"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {submitting ? 'Stop & Close' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? 'Regenerating...' : 'Regenerate Quiz'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
