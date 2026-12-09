import { useRef, useState } from 'react';
import { AlertCircle, Loader2, Upload, X } from 'lucide-react';
import type { BackendSettings, StudyDeck } from '../types/quizzedlet.ts';
import {
  normalizeGeneratedDeck,
  planLocalBatches,
  repairAndParseJson,
  validateDeckGenerationInput,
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

export function NewDeckModal({ isOpen, settings, onClose, onDeckCreated }: NewDeckModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [provider, setProvider] = useState<'cloud' | 'local'>(settings.provider);
  const [workload, setWorkload] = useState<'workhorse' | 'reasoning'>(settings.workload);
  const [cardCount, setCardCount] = useState(5);
  const [quizCount, setQuizCount] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) {
      setErrorMessage('File exceeds 500 KB text limit. Paste key sections instead.');
      return;
    }
    const text = await file.text();
    setNotes(text.slice(0, 40000));
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    setErrorMessage(null);
  };

  const generateWithLocalOllama = async () => {
    const targetModel =
      workload === 'reasoning' ? settings.localReasoningModel : settings.localWorkhorseModel;
    const batches = planLocalBatches(cardCount + quizCount, settings.localBatchSize);
    setProgressNote(
      `Connecting to ${settings.localEndpoint} (${targetModel}, ${batches.length} local batch${batches.length > 1 ? 'es' : ''})...`
    );

    const prompt = `Return ONLY valid JSON with keys: subject (string), sourceSummary (string), concepts (array of {id, label, summary, tier}), edges (array of {from, to, relation}), flashcards (array of ${cardCount} {front, back, conceptId}), quiz (array of ${quizCount} {type, prompt, options, correctIndex, rubric, explanation, conceptId}).
Title: ${title.trim()}
Notes:
${notes.trim()}`;

    const resp = await fetch(`${settings.localEndpoint.replace(/\/$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: targetModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are Quizzedlet. Output strictly valid flat JSON matching the requested keys.',
          },
          { role: 'user', content: prompt },
        ],
      }),
    });

    if (!resp.ok) {
      throw new Error(`Local Ollama responded with HTTP ${resp.status}. Ensure Ollama is running on ${settings.localEndpoint}.`);
    }

    const payload = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = payload.choices?.[0]?.message?.content ?? '';
    const repaired = repairAndParseJson<Parameters<typeof normalizeGeneratedDeck>[0]>(rawContent);
    if (!repaired.ok) {
      throw new Error(repaired.error);
    }

    return normalizeGeneratedDeck(repaired.data, title, `Ollama ${targetModel} (Local)`);
  };

  const generateWithCloudGemini = async () => {
    setProgressNote(
      `Synthesizing via Gemini 4 Hydrogen (${workload === 'reasoning' ? 'HIGH' : 'LOW'} thinking)...`
    );
    const resp = await fetch('/api/study/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim(),
        notes: notes.trim(),
        workload,
        cardCount,
        quizCount,
      }),
    });

    const data = (await resp.json()) as {
      error?: string;
      modelUsed?: string;
      deck?: Parameters<typeof normalizeGeneratedDeck>[0];
    };

    if (!resp.ok || !data.deck) {
      throw new Error(data.error || `Generation failed (HTTP ${resp.status}).`);
    }

    return normalizeGeneratedDeck(data.deck, title, data.modelUsed || 'Gemini 4 Hydrogen');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validateDeckGenerationInput(title, notes);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    try {
      const deck =
        provider === 'local' ? await generateWithLocalOllama() : await generateWithCloudGemini();
      onDeckCreated(deck);
      setTitle('');
      setNotes('');
      setProgressNote(null);
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to generate deck. Check backend availability and try again.'
      );
      setProgressNote(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-deck-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="new-deck-modal-title"
              className="font-display text-lg font-semibold text-slate-950 dark:text-white"
            >
              Generate Study Deck
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Synthesizes flashcards, quiz items, and a concept dependency graph from your notes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close generate study deck modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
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
                placeholder="e.g. TCP Congestion Control"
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
                Flashcards (3–12)
              </label>
              <input
                id="card-count-input"
                type="number"
                min={3}
                max={12}
                value={cardCount}
                onChange={(e) => setCardCount(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="quiz-count-input"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Quiz Items (2–8)
              </label>
              <input
                id="quiz-count-input"
                type="number"
                min={2}
                max={8}
                value={quizCount}
                onChange={(e) => setQuizCount(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="lecture-notes-input"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Lecture Notes or Source Text
              </label>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setTitle('TCP Congestion Control & BBR');
                    setNotes(SAMPLE_LECTURE_NOTES);
                    setErrorMessage(null);
                  }}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  Load sample notes
                </button>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload .txt/.md</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.csv"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </div>
            </div>
            <textarea
              id="lecture-notes-input"
              rows={6}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Paste lecture transcript, slide outline, or textbook notes (minimum 40 characters)..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <p className="mt-1 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {notes.length.toLocaleString()} / 40,000 chars
            </p>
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
            <div className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{progressNote}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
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
