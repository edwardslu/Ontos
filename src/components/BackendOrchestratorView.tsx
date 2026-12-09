import { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Flame,
  Loader2,
  Power,
  RefreshCw,
  Server,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import type { BackendSettings, OllamaRuntimeState } from '../types/quizzedlet.ts';
import { MODEL_ROUTING_DEC_2026 } from '../data/dec2026Spec.ts';
import { parseOllamaPullChunk } from '../utils/studyEngine.ts';

interface BackendOrchestratorViewProps {
  settings: BackendSettings;
  ollamaState: OllamaRuntimeState;
  onUpdateSettings: (patch: Partial<BackendSettings>) => void;
  onUpdateOllamaState: (patch: Partial<OllamaRuntimeState>) => void;
}

export function BackendOrchestratorView({
  settings,
  ollamaState,
  onUpdateSettings,
  onUpdateOllamaState,
}: BackendOrchestratorViewProps) {
  const [lifecycleLog, setLifecycleLog] = useState<string[]>([
    'Ready to probe localhost:11434 or route through Cloud Gemini 4.',
  ]);

  const appendLog = (entry: string) => {
    const stamp = new Date().toLocaleTimeString([], { hour12: false });
    setLifecycleLog((prev) => [`[${stamp}] ${entry}`, ...prev].slice(0, 6));
  };

  const handleProbeOllama = async () => {
    const base = settings.localEndpoint.replace(/\/$/, '');
    onUpdateOllamaState({
      status: 'probing',
      statusDetail: `Probing ${base}/api/tags (500ms timeout)...`,
    });
    appendLog(`GET ${base}/api/tags`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const resp = await fetch(`${base}/api/tags`, { signal: controller.signal });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { models?: Array<{ name: string }> };
      const models = (data.models ?? []).map((m) => m.name);
      onUpdateOllamaState({
        status: 'ready',
        managedByApp: false,
        installedModels: models,
        activeModel: models[0] ?? settings.localWorkhorseModel,
        statusDetail: `Connected to local Ollama daemon (${models.length} model${models.length === 1 ? '' : 's'} installed).`,
        lastCheckedAt: new Date().toISOString(),
      });
      appendLog(`Attached to running Ollama instance (managed_by_us = false, ${models.length} models).`);
    } catch {
      onUpdateOllamaState({
        status: 'unreachable',
        statusDetail:
          'No Ollama daemon answered at this endpoint from the browser. On the Windows EXE, Tauri spawns ollama.exe silently with CREATE_NO_WINDOW; in browser preview, Cloud Gemini 4 stays active.',
        lastCheckedAt: new Date().toISOString(),
      });
      appendLog('Connection refused or blocked by browser CORS; desktop EXE handles silent spawn.');
    } finally {
      clearTimeout(timer);
    }
  };

  const handlePullModel = async () => {
    const targetModel =
      settings.workload === 'reasoning'
        ? settings.localReasoningModel
        : settings.localWorkhorseModel;
    const base = settings.localEndpoint.replace(/\/$/, '');

    onUpdateOllamaState({
      status: 'pulling',
      pullProgressPct: 0,
      statusDetail: `Requesting POST ${base}/api/pull for ${targetModel}...`,
    });
    appendLog(`POST ${base}/api/pull { name: "${targetModel}", stream: true }`);

    try {
      const resp = await fetch(`${base}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: targetModel, stream: true }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const parsed = parseOllamaPullChunk(line);
          if (parsed) {
            onUpdateOllamaState({
              pullProgressPct: parsed.percent ?? ollamaState.pullProgressPct,
              statusDetail: `${targetModel}: ${parsed.status}`,
            });
          }
        }
      }

      onUpdateOllamaState({
        status: 'ready',
        pullProgressPct: 100,
        activeModel: targetModel,
        installedModels: Array.from(new Set([...ollamaState.installedModels, targetModel])),
        statusDetail: `${targetModel} pulled and ready.`,
      });
      appendLog(`Finished pulling ${targetModel}.`);
    } catch {
      onUpdateOllamaState({
        status: 'unreachable',
        pullProgressPct: 0,
        statusDetail:
          `Could not stream ${targetModel} from ${base}. Start Ollama locally or run the Windows EXE for zero-touch downloads.`,
      });
      appendLog(`Pull aborted: ${base} unreachable from current host.`);
    }
  };

  const handleVramKeepAlive = async (keepAlive: '15m' | 0) => {
    const model =
      settings.workload === 'reasoning'
        ? settings.localReasoningModel
        : settings.localWorkhorseModel;
    const base = settings.localEndpoint.replace(/\/$/, '');
    const isFlush = keepAlive === 0;

    onUpdateOllamaState({
      status: isFlush ? 'stopped' : 'warming',
      statusDetail: isFlush
        ? `Flushing ${model} from GPU VRAM (keep_alive: 0)...`
        : `Pre-warming ${model} into GPU VRAM (keep_alive: 15m)...`,
    });
    appendLog(`POST ${base}/api/generate { model: "${model}", prompt: "", keep_alive: ${JSON.stringify(keepAlive)} }`);

    try {
      const resp = await fetch(`${base}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: '', keep_alive: keepAlive }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      onUpdateOllamaState({
        status: isFlush ? 'stopped' : 'ready',
        statusDetail: isFlush
          ? `VRAM freed immediately for ${model}.`
          : `${model} warm in GPU VRAM for 15 minutes.`,
      });
      appendLog(isFlush ? `VRAM flush confirmed for ${model}.` : `VRAM pre-warm active for ${model}.`);
    } catch {
      onUpdateOllamaState({
        status: 'unreachable',
        statusDetail: `Ollama endpoint ${base} not reachable from this browser session.`,
      });
      appendLog(`VRAM command skipped: ${base} unreachable.`);
    }
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
          Dual-Backend LLM & Zero-Touch Ollama
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
          Switch seamlessly between Cloud Gemini 4 (official @google/genai server pipeline) and zero-touch local Ollama (Gemma 4), with dedicated Android APK routing.
        </p>
      </div>

      {/* Primary Routing & Ollama Lifecycle Split */}
      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Provider & Routing Preferences */}
        <section className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Active Routing Configuration
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Preferences persist locally and govern all deck generation and rubric grading requests.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Primary Inference Backend
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ provider: 'cloud' })}
                  className={`flex items-center gap-2.5 rounded-lg border px-4 py-3 text-left transition-colors ${
                    settings.provider === 'cloud'
                      ? 'border-blue-600 bg-blue-50/70 text-blue-950 dark:border-blue-500 dark:bg-blue-950/40 dark:text-white'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Server className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-semibold">Cloud Gemini 4</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Server-side SDK</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ provider: 'local' })}
                  className={`flex items-center gap-2.5 rounded-lg border px-4 py-3 text-left transition-colors ${
                    settings.provider === 'local'
                      ? 'border-blue-600 bg-blue-50/70 text-blue-950 dark:border-blue-500 dark:bg-blue-950/40 dark:text-white'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-semibold">Local Ollama</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Offline Gemma 4</div>
                  </div>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="local-endpoint-input"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Ollama Endpoint (Desktop or LAN)
                </label>
                <input
                  id="local-endpoint-input"
                  type="url"
                  value={settings.localEndpoint}
                  onChange={(e) => onUpdateSettings({ localEndpoint: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="local-batch-size"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Local Chunk Size (10–15 items)
                </label>
                <input
                  id="local-batch-size"
                  type="number"
                  min={10}
                  max={15}
                  value={settings.localBatchSize}
                  onChange={(e) =>
                    onUpdateSettings({
                      localBatchSize: Math.min(15, Math.max(10, Number(e.target.value) || 12)),
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="local-workhorse-select"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Local Workhorse Model
                </label>
                <select
                  id="local-workhorse-select"
                  value={settings.localWorkhorseModel}
                  onChange={(e) => onUpdateSettings({ localWorkhorseModel: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="gemma4:e4b">gemma4:e4b (Dec 2026 Default)</option>
                  <option value="gemma4:e2b">gemma4:e2b (Low VRAM / Laptop)</option>
                  <option value="gemma3:4b">gemma3:4b (Legacy Fallback)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="local-reasoning-select"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Local Reasoning Model
                </label>
                <select
                  id="local-reasoning-select"
                  value={settings.localReasoningModel}
                  onChange={(e) => onUpdateSettings({ localReasoningModel: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="gemma4:12b">gemma4:12b (12 GB VRAM)</option>
                  <option value="gemma4:27b">gemma4:27b (24 GB VRAM)</option>
                  <option value="gemma3:12b">gemma3:12b (Legacy Fallback)</option>
                </select>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <label
                htmlFor="android-mode-select"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Android APK Local Mode</span>
              </label>
              <select
                id="android-mode-select"
                value={settings.androidInferenceMode}
                onChange={(e) =>
                  onUpdateSettings({
                    androidInferenceMode: e.target.value as BackendSettings['androidInferenceMode'],
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="lan-ollama">LAN Ollama Bridge (Connect to Desktop GPU on Wi-Fi)</option>
                <option value="litert-gemma4">On-Device LiteRT (Gemma 4 E2B / E4B .task bundle)</option>
                <option value="cloud-fallback">Cloud Gemini 4 Automatic Fallback</option>
              </select>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  Keep Ollama running on exit
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Default Off (auto_stop = true) flushes VRAM and closes app-spawned Ollama on Windows exit.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.keepOllamaRunningOnExit}
                aria-label="Keep Ollama running on exit"
                onClick={() =>
                  onUpdateSettings({
                    keepOllamaRunningOnExit: !settings.keepOllamaRunningOnExit,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  settings.keepOllamaRunningOnExit
                    ? 'bg-blue-700 dark:bg-blue-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.keepOllamaRunningOnExit ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Zero-Touch Ollama Lifecycle Controls */}
        <section className="flex flex-col justify-between space-y-6 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                  Ollama Lifecycle Console
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Health check, streaming model pull, and explicit VRAM keep_alive management.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {ollamaState.status === 'ready' && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Ready
                  </span>
                )}
                {ollamaState.status === 'unreachable' && (
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <WifiOff className="h-4 w-4" aria-hidden="true" />
                    Unreachable
                  </span>
                )}
                {(ollamaState.status === 'probing' ||
                  ollamaState.status === 'pulling' ||
                  ollamaState.status === 'warming') && (
                  <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Working
                  </span>
                )}
                {(ollamaState.status === 'idle' || ollamaState.status === 'stopped') && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {ollamaState.status === 'stopped' ? 'Stopped' : 'Standby'}
                  </span>
                )}
              </div>
            </div>

            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {ollamaState.statusDetail}
            </p>

            {ollamaState.status === 'pulling' && (
              <div>
                <div className="mb-1 flex justify-between font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                  <span>Streaming NDJSON download</span>
                  <span>{ollamaState.pullProgressPct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${ollamaState.pullProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleProbeOllama}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Probe Local Daemon</span>
              </button>

              <button
                type="button"
                onClick={handlePullModel}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pull Target Model</span>
              </button>

              <button
                type="button"
                onClick={() => handleVramKeepAlive('15m')}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pre-Warm VRAM (15m)</span>
              </button>

              <button
                type="button"
                onClick={() => handleVramKeepAlive(0)}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Flush VRAM (keep_alive: 0)</span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              Recent Lifecycle Events
            </div>
            <div className="space-y-1 font-mono text-xs text-slate-600 dark:text-slate-400">
              {lifecycleLog.map((line, i) => (
                <div key={i} className="truncate">
                  {line}
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* December 2026 Model Routing Table */}
      <section className="mt-8 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
            December 2026 Model Routing Matrix
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Updated from Gemma 3 / legacy OpenAI shim to native @google/genai v3.x Gemini 4 + Gemma 4 desktop & Android targets.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-6 py-3">Workload</th>
                <th className="px-6 py-3">Cloud (Gemini API)</th>
                <th className="px-6 py-3">Thinking</th>
                <th className="px-6 py-3">Desktop (Ollama)</th>
                <th className="px-6 py-3">Android APK Path</th>
                <th className="px-6 py-3 text-right">VRAM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {MODEL_ROUTING_DEC_2026.map((row) => (
                <tr key={row.workload} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-6 py-3.5 font-medium text-slate-900 dark:text-slate-100">
                    {row.workload}
                  </td>
                  <td className="px-6 py-3.5 font-mono text-xs text-blue-700 dark:text-blue-400">
                    {row.cloudModel}
                  </td>
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                    {row.thinking}
                  </td>
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                    {row.localDesktop}
                  </td>
                  <td className="px-6 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                    {row.androidLocal}
                  </td>
                  <td className="px-6 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                    {row.vramBudget}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
