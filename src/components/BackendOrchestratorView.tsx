import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Flame,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Server,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import type { BackendSettings, OllamaRuntimeState } from '../types/quizzedlet.ts';
import { MODEL_ROUTING_DEC_2026 } from '../data/dec2026Spec.ts';
import {
  buildSelectableModelOptions,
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
  getStoredDesktopGeminiKey,
  isTauriRuntime,
  setStoredDesktopGeminiKey,
  tauriGetEnvGeminiKey,
  tauriOllamaProxy,
  tauriSetAutoStop,
} from '../utils/tauriBridge.ts';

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
  const tauriMode = isTauriRuntime();
  const [lifecycleLog, setLifecycleLog] = useState<string[]>([
    tauriMode
      ? 'Native Tauri Rust IPC active (silent CREATE_NO_WINDOW spawn + CORS-free Ollama proxy).'
      : 'Ready to auto-detect local Ollama models or route through Cloud Gemini 4.',
  ]);
  const [desktopKeyInput, setDesktopKeyInput] = useState<string>(() =>
    tauriMode ? getStoredDesktopGeminiKey() : ''
  );
  const [desktopKeySaved, setDesktopKeySaved] = useState<boolean>(
    () => tauriMode && Boolean(getStoredDesktopGeminiKey())
  );
  const [hasEnvGeminiKey, setHasEnvGeminiKey] = useState(false);
  const [pullingTag, setPullingTag] = useState<string | null>(null);

  const appendLog = (entry: string) => {
    const stamp = new Date().toLocaleTimeString([], { hour12: false });
    setLifecycleLog((prev) => [`[${stamp}] ${entry}`, ...prev].slice(0, 8));
  };

  useEffect(() => {
    if (!tauriMode) return;
    let active = true;
    void tauriGetEnvGeminiKey().then((envKey) => {
      if (active && envKey) setHasEnvGeminiKey(true);
    });
    return () => {
      active = false;
    };
  }, [tauriMode]);

  // Auto-detect installed local models on Backends mount ONLY in Tauri app mode
  useEffect(() => {
    if (!tauriMode) return;
    let active = true;
    const base = settings.localEndpoint.replace(/\/$/, '');
    void probeOllamaModels(base, {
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
        activeModel: names[0] ?? settings.localWorkhorseModel,
        statusDetail: `Auto-detected local Ollama daemon (${names.length} model${names.length === 1 ? '' : 's'} installed).`,
        lastCheckedAt: new Date().toISOString(),
      });
      appendLog(
        `Auto-detected /api/tags (${names.length} model${names.length === 1 ? '' : 's'}${names.length > 0 ? `: ${names.slice(0, 4).join(', ')}` : ''}).`
      );
      const reasoningCheck = resolveAvailableLocalModel(
        settings.localReasoningModel,
        res.models
      );
      if (reasoningCheck.fellBack) {
        appendLog(
          `Fallback active: "${settings.localReasoningModel}" not installed; Reasoning routes to "${reasoningCheck.resolvedModel}".`
        );
      }
    });
    return () => {
      active = false;
    };
  }, [tauriMode, settings.localEndpoint]);

  const installedDetails = useMemo(() => {
    if (ollamaState.installedModelDetails && ollamaState.installedModelDetails.length > 0) {
      return ollamaState.installedModelDetails;
    }
    return normalizeInstalledModels(ollamaState.installedModels.map((name) => ({ name })));
  }, [ollamaState.installedModelDetails, ollamaState.installedModels]);

  const workhorseOptions = useMemo(
    () => buildSelectableModelOptions(installedDetails, 'workhorse'),
    [installedDetails]
  );
  const reasoningOptions = useMemo(
    () => buildSelectableModelOptions(installedDetails, 'reasoning'),
    [installedDetails]
  );

  const workhorseInstalled = findInstalledModel(installedDetails, settings.localWorkhorseModel);
  const reasoningInstalled = findInstalledModel(installedDetails, settings.localReasoningModel);
  const gemma4Installed = findInstalledModel(installedDetails, 'gemma4:e4b');
  const anyGemmaInstalled = hasAnyGemmaModel(installedDetails);

  const reasoningFallback = resolveAvailableLocalModel(
    settings.localReasoningModel,
    installedDetails
  );
  const workhorseFallback = resolveAvailableLocalModel(
    settings.localWorkhorseModel,
    installedDetails
  );

  const handleSaveDesktopKey = () => {
    setStoredDesktopGeminiKey(desktopKeyInput);
    const saved = Boolean(desktopKeyInput.trim());
    setDesktopKeySaved(saved);
    appendLog(
      saved
        ? 'Saved desktop Gemini API key locally for direct @google/genai calls.'
        : 'Cleared stored desktop Gemini API key.'
    );
  };

  const handleProbeOllama = async () => {
    const base = settings.localEndpoint.replace(/\/$/, '');
    onUpdateOllamaState({
      status: 'probing',
      statusDetail: tauriMode
        ? `Invoking Rust spawn_ollama for ${base} (spawns ollama serve silently if offline)...`
        : `Probing ${base}/api/tags (1.5s timeout)...`,
    });
    appendLog(
      tauriMode ? `IPC invoke("spawn_ollama", { endpoint: "${base}" })` : `GET ${base}/api/tags`
    );

    const res = await probeOllamaModels(base, {
      autoSpawnInTauri: true,
      timeoutMs: 1800,
    });

    if (res.reachable) {
      const names = res.models.map((m) => m.name);
      onUpdateOllamaState({
        status: 'ready',
        managedByApp: res.managedByUs,
        installedModels: names,
        installedModelDetails: res.models,
        activeModel: names[0] ?? settings.localWorkhorseModel,
        statusDetail: res.managedByUs
          ? `Spawned local Ollama silently via CREATE_NO_WINDOW (${names.length} model${names.length === 1 ? '' : 's'} installed).`
          : `Connected to local Ollama daemon (${names.length} model${names.length === 1 ? '' : 's'} installed).`,
        lastCheckedAt: new Date().toISOString(),
      });
      appendLog(
        `Ollama ready (managed_by_us = ${res.managedByUs}, ${names.length} models detected).`
      );
      const reasoningCheck = resolveAvailableLocalModel(
        settings.localReasoningModel,
        res.models
      );
      if (reasoningCheck.fellBack) {
        appendLog(
          `Fallback active: "${settings.localReasoningModel}" not installed; Reasoning will use "${reasoningCheck.resolvedModel}" (zero 404).`
        );
      }
    } else {
      onUpdateOllamaState({
        status: 'unreachable',
        statusDetail:
          res.error ||
          'No Ollama daemon answered at this endpoint from the browser. On the Windows EXE, Tauri spawns ollama.exe silently with CREATE_NO_WINDOW; in browser preview, Cloud Gemini 4 stays active.',
        lastCheckedAt: new Date().toISOString(),
      });
      appendLog(
        res.error
          ? `Probe failed: ${res.error}`
          : 'Connection refused or blocked by browser CORS; desktop EXE handles silent spawn.'
      );
    }
  };

  const handlePullSpecificModel = async (targetModel: string) => {
    const base = settings.localEndpoint.replace(/\/$/, '');
    setPullingTag(targetModel);

    onUpdateOllamaState({
      status: 'pulling',
      pullProgressPct: tauriMode ? 15 : 2,
      pullTransferDetail: undefined,
      statusDetail: tauriMode
        ? `Bootstrapping Ollama & pulling ${targetModel} via Rust IPC...`
        : `Requesting POST ${base}/api/pull for ${targetModel}...`,
    });
    appendLog(
      tauriMode
        ? `IPC invoke("bootstrap_ollama", { targetModel: "${targetModel}" })`
        : `POST ${base}/api/pull { name: "${targetModel}", stream: true }`
    );

    try {
      const refreshed = await pullOllamaModelWithProgress(base, targetModel, (update) => {
        onUpdateOllamaState({
          status: 'pulling',
          pullProgressPct: update.percent,
          pullTransferDetail: update.transferDetail,
          statusDetail: update.status,
        });
      });

      const finalDetails =
        refreshed.models.length > 0
          ? refreshed.models
          : normalizeInstalledModels([...installedDetails, { name: targetModel }]);
      const finalNames = finalDetails.map((m) => m.name);

      onUpdateOllamaState({
        status: 'ready',
        managedByApp: refreshed.managedByUs,
        pullProgressPct: 100,
        pullTransferDetail: undefined,
        activeModel: targetModel,
        installedModels: finalNames,
        installedModelDetails: finalDetails,
        statusDetail: `${targetModel} downloaded and ready.`,
        lastCheckedAt: new Date().toISOString(),
      });

      // Auto-select downloaded model for Workhorse, and align Reasoning if missing
      const patch: Partial<BackendSettings> = {
        localWorkhorseModel: targetModel,
      };
      if (!findInstalledModel(finalDetails, settings.localReasoningModel)) {
        patch.localReasoningModel = targetModel;
      }
      onUpdateSettings(patch);
      appendLog(`Finished pulling ${targetModel} and refreshed /api/tags (${finalNames.length} models).`);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Could not stream ${targetModel} from ${base}. Start Ollama locally or run the Windows EXE for zero-touch downloads.`;
      onUpdateOllamaState({
        status: 'unreachable',
        pullProgressPct: 0,
        pullTransferDetail: undefined,
        statusDetail: msg,
      });
      appendLog(`Pull aborted for ${targetModel}: ${msg}`);
    } finally {
      setPullingTag(null);
    }
  };

  const handlePullTargetModel = () => {
    const targetModel =
      settings.workload === 'reasoning'
        ? settings.localReasoningModel
        : settings.localWorkhorseModel;
    void handlePullSpecificModel(targetModel);
  };

  const handleVramKeepAlive = async (keepAlive: '15m' | 0) => {
    const requested =
      settings.workload === 'reasoning'
        ? settings.localReasoningModel
        : settings.localWorkhorseModel;
    const resolved = resolveAvailableLocalModel(requested, installedDetails);
    const model = resolved.resolvedModel;
    const base = settings.localEndpoint.replace(/\/$/, '');
    const isFlush = keepAlive === 0;

    onUpdateOllamaState({
      status: isFlush ? 'stopped' : 'warming',
      statusDetail: isFlush
        ? `Flushing ${model} from GPU VRAM (keep_alive: 0)...`
        : `Pre-warming ${model} into GPU VRAM (keep_alive: 15m)...`,
    });
    appendLog(
      `${tauriMode ? 'Rust proxy ' : ''}POST ${base}/api/generate { model: "${model}", prompt: "", keep_alive: ${JSON.stringify(keepAlive)} }`
    );

    try {
      if (tauriMode) {
        const proxied = await tauriOllamaProxy({
          endpoint: base,
          path: '/api/generate',
          method: 'POST',
          body: { model, prompt: '', keep_alive: keepAlive },
          timeoutSecs: 120,
        });
        if (!proxied.ok) throw new Error(`HTTP ${proxied.status}`);
      } else {
        const resp = await fetch(`${base}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, prompt: '', keep_alive: keepAlive }),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      }
      onUpdateOllamaState({
        status: isFlush ? 'stopped' : 'ready',
        statusDetail: isFlush
          ? `VRAM freed immediately for ${model}.`
          : `${model} warm in GPU VRAM for 15 minutes.`,
      });
      appendLog(isFlush ? `VRAM flush confirmed for ${model}.` : `VRAM pre-warm active for ${model}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Ollama endpoint ${base} not reachable.`;
      onUpdateOllamaState({
        status: 'unreachable',
        statusDetail: msg,
      });
      appendLog(`VRAM command failed: ${msg}`);
    }
  };

  const isDaemonReady = ollamaState.status === 'ready';

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
          Dual-Backend LLM & Zero-Touch Ollama
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
          Switch seamlessly between Cloud Gemini 4 (official @google/genai SDK) and zero-touch local Ollama (Gemma 4 / Gemma 3), with automatic model detection, smart fallback, and one-click model downloads.
        </p>
      </div>

      {/* Tauri App Mode Only: One-Step Download Banner when Gemma 4 (e4b) is not downloaded yet */}
      {tauriMode && !gemma4Installed && (
        <section
          aria-label="Gemma 4 model download"
          className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-900/60 dark:bg-blue-950/30"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                Gemma 4 (e4b) is not downloaded yet.
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {anyGemmaInstalled
                  ? `You already have ${installedDetails.map((m) => m.name).join(', ')} installed locally. Download Gemma 4 (e4b) anytime for the latest December 2026 default.`
                  : 'Download Gemma 4 (e4b) directly through Ollama for fast offline deck generation, or install Gemma 3 (4B) as a lighter option.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={ollamaState.status === 'pulling'}
                onClick={() => void handlePullSpecificModel('gemma4:e4b')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {pullingTag === 'gemma4:e4b' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Download Gemma 4 (e4b)</span>
              </button>
              <button
                type="button"
                disabled={ollamaState.status === 'pulling'}
                onClick={() => void handlePullSpecificModel('gemma3:4b')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {pullingTag === 'gemma3:4b' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Download Gemma 3 (4B)</span>
              </button>
            </div>
          </div>

          {ollamaState.status === 'pulling' && (
            <div className="mt-3 space-y-1 border-t border-blue-200/80 pt-3 dark:border-blue-900/50">
              <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                <span className="truncate">{ollamaState.statusDetail}</span>
                <span className="shrink-0">
                  {ollamaState.pullTransferDetail ? `${ollamaState.pullTransferDetail} · ` : ''}
                  {ollamaState.pullProgressPct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-slate-800">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${ollamaState.pullProgressPct}%` }}
                />
              </div>
            </div>
          )}
        </section>
      )}

      {/* Primary Routing & Ollama Lifecycle Split */}
      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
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
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {tauriMode ? 'Direct @google/genai' : 'Server-side SDK'}
                    </div>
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
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {tauriMode ? 'Rust IPC · Offline' : 'Offline Gemma 4'}
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {tauriMode && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="desktop-gemini-key-input"
                    className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    <span>Desktop Gemini API Key (Standalone EXE/APK)</span>
                  </label>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {desktopKeySaved
                      ? 'Saved locally'
                      : hasEnvGeminiKey
                      ? 'Using OS GEMINI_API_KEY'
                      : 'Required for Cloud mode'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Used directly with @google/genai inside compiled desktop/mobile builds (stored only on this device). Leave blank if using Local Ollama or OS GEMINI_API_KEY.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    id="desktop-gemini-key-input"
                    type="password"
                    value={desktopKeyInput}
                    onChange={(e) => setDesktopKeyInput(e.target.value)}
                    placeholder="AIza..."
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleSaveDesktopKey}
                    className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    Save Key
                  </button>
                </div>
              </div>
            )}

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

            {/* Local Workhorse & Reasoning Model Selectors with Live Installed Status */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="local-workhorse-select"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Local Workhorse Model
                  </label>
                  {workhorseInstalled ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Installed
                      {workhorseInstalled.sizeLabel ? ` (${workhorseInstalled.sizeLabel})` : ''}
                    </span>
                  ) : isDaemonReady ? (
                    <span className="font-mono text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Not Downloaded
                    </span>
                  ) : null}
                </div>
                <select
                  id="local-workhorse-select"
                  value={settings.localWorkhorseModel}
                  onChange={(e) => onUpdateSettings({ localWorkhorseModel: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {workhorseOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="local-reasoning-select"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Local Reasoning Model
                  </label>
                  {reasoningInstalled ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Installed
                      {reasoningInstalled.sizeLabel ? ` (${reasoningInstalled.sizeLabel})` : ''}
                    </span>
                  ) : isDaemonReady ? (
                    <span className="font-mono text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Not Downloaded
                    </span>
                  ) : null}
                </div>
                <select
                  id="local-reasoning-select"
                  value={settings.localReasoningModel}
                  onChange={(e) => onUpdateSettings({ localReasoningModel: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {reasoningOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Smart Fallback Notice when a configured model isn't downloaded locally */}
            {(reasoningFallback.fellBack || workhorseFallback.fellBack) &&
              installedDetails.length > 0 && (
                <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {reasoningFallback.fellBack
                        ? `Smart fallback active: "${settings.localReasoningModel}" is not downloaded — Complex Reasoning will automatically use installed "${reasoningFallback.resolvedModel}" (prevents HTTP 404).`
                        : `Smart fallback active: "${settings.localWorkhorseModel}" is not downloaded — Workhorse will automatically use installed "${workhorseFallback.resolvedModel}".`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const patch: Partial<BackendSettings> = {};
                      if (reasoningFallback.fellBack) {
                        patch.localReasoningModel = reasoningFallback.resolvedModel;
                      }
                      if (workhorseFallback.fellBack) {
                        patch.localWorkhorseModel = workhorseFallback.resolvedModel;
                      }
                      onUpdateSettings(patch);
                    }}
                    className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950/60"
                  >
                    Use {reasoningFallback.fellBack ? reasoningFallback.resolvedModel : workhorseFallback.resolvedModel}
                  </button>
                </div>
              )}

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
                onClick={() => {
                  const nextKeepRunning = !settings.keepOllamaRunningOnExit;
                  onUpdateSettings({
                    keepOllamaRunningOnExit: nextKeepRunning,
                  });
                  if (tauriMode) {
                    void tauriSetAutoStop(!nextKeepRunning).catch(() => {});
                    appendLog(`Synced Rust auto_stop = ${!nextKeepRunning}`);
                  }
                }}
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
                  Auto-detected local tags, streaming model pull, and explicit VRAM keep_alive management.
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

            {/* Detected Local Models Inventory */}
            {installedDetails.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Detected Local Models ({installedDetails.length})
                </div>
                <ul className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {installedDetails.map((model) => (
                    <li
                      key={model.name}
                      className="flex items-center justify-between py-1.5 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                        <CheckCircle2
                          className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        {model.name}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {model.sizeLabel ?? 'Installed'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {ollamaState.status === 'pulling' && (
              <div>
                <div className="mb-1 flex justify-between font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                  <span className="truncate">
                    {ollamaState.pullTransferDetail
                      ? `Streaming layers (${ollamaState.pullTransferDetail})`
                      : 'Streaming NDJSON download'}
                  </span>
                  <span className="shrink-0">{ollamaState.pullProgressPct}%</span>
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
                onClick={() => void handleProbeOllama()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Probe Local Daemon</span>
              </button>

              <button
                type="button"
                disabled={ollamaState.status === 'pulling'}
                onClick={handlePullTargetModel}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pull Target Model</span>
              </button>

              <button
                type="button"
                onClick={() => void handleVramKeepAlive('15m')}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pre-Warm VRAM (15m)</span>
              </button>

              <button
                type="button"
                onClick={() => void handleVramKeepAlive(0)}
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
