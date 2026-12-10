import type { InstalledOllamaModel } from '../types/quizzedlet.ts';
import {
  formatBytesHuman,
  normalizeInstalledModels,
} from './ollamaModels.ts';
import { parseOllamaPullChunk } from './studyEngine.ts';
import {
  isTauriRuntime,
  tauriBootstrapOllama,
  tauriListen,
  tauriOllamaProxy,
  tauriSpawnOllama,
} from './tauriBridge.ts';

export interface OllamaProbeResult {
  reachable: boolean;
  managedByUs: boolean;
  models: InstalledOllamaModel[];
  error?: string;
}

export interface PullProgressUpdate {
  status: string;
  percent: number;
  transferDetail?: string;
}

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return true;
  }
}

async function fetchTagsDirect(
  base: string,
  timeoutMs: number
): Promise<OllamaProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${base}/api/tags`, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      models?: Array<{ name: string; size?: number }>;
    };
    return {
      reachable: true,
      managedByUs: false,
      models: normalizeInstalledModels(data.models ?? []),
    };
  } catch (err) {
    return {
      reachable: false,
      managedByUs: false,
      models: [],
      error:
        err instanceof Error
          ? err.message
          : 'No Ollama daemon answered at this endpoint.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes GET <endpoint>/api/tags via Rust IPC (in Tauri desktop/mobile builds so WebView2
 * CORS / Origin 403 never occurs, with direct fetch fallback for explicit LAN URLs)
 * or direct fetch (in standard browser mode) and returns normalized model names + sizes.
 */
export async function probeOllamaModels(
  endpoint: string,
  options?: { autoSpawnInTauri?: boolean; timeoutMs?: number }
): Promise<OllamaProbeResult> {
  const base = endpoint.replace(/\/$/, '');
  const autoSpawn = options?.autoSpawnInTauri ?? false;
  const timeoutMs = options?.timeoutMs ?? 1500;

  if (isTauriRuntime()) {
    try {
      let managedByUs = false;
      if (autoSpawn) {
        const spawned = await tauriSpawnOllama(base);
        managedByUs = spawned.managedByUs;
        if (spawned.modelDetails && spawned.modelDetails.length > 0) {
          return {
            reachable: true,
            managedByUs,
            models: normalizeInstalledModels(spawned.modelDetails),
          };
        }
        if (spawned.models && spawned.models.length > 0) {
          return {
            reachable: true,
            managedByUs,
            models: normalizeInstalledModels(spawned.models.map((name) => ({ name }))),
          };
        }
      }

      const proxied = await tauriOllamaProxy({
        endpoint: base,
        path: '/api/tags',
        method: 'GET',
        timeoutSecs: 5,
      });

      if (!proxied.ok) {
        // For explicitly configured LAN URLs, fall back to direct fetch if proxy returned non-2xx
        if (!isLoopbackEndpoint(base)) {
          const directLan = await fetchTagsDirect(base, timeoutMs);
          if (directLan.reachable) return directLan;
        }
        return {
          reachable: false,
          managedByUs,
          models: [],
          error: `Ollama returned HTTP ${proxied.status} on /api/tags.`,
        };
      }

      const data = JSON.parse(proxied.body) as {
        models?: Array<{ name: string; size?: number }>;
      };

      return {
        reachable: true,
        managedByUs,
        models: normalizeInstalledModels(data.models ?? []),
      };
    } catch (err) {
      // Allow direct fetch fallback for explicit LAN URLs if Rust proxy errored
      if (!isLoopbackEndpoint(base)) {
        const directLan = await fetchTagsDirect(base, timeoutMs);
        if (directLan.reachable) return directLan;
      }
      return {
        reachable: false,
        managedByUs: false,
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Standard browser / Web Preview fetch
  return fetchTagsDirect(base, timeoutMs);
}

/**
 * Downloads a model via POST <endpoint>/api/pull (using Rust IPC + live "ollama-pull-progress"
 * streaming events in Tauri desktop/mobile builds, or streaming NDJSON fetch in browser),
 * reporting live status/MB/GB/percentage updates and returning refreshed /api/tags upon completion.
 */
export async function pullOllamaModelWithProgress(
  endpoint: string,
  modelName: string,
  onProgress?: (update: PullProgressUpdate) => void
): Promise<OllamaProbeResult> {
  const base = endpoint.replace(/\/$/, '');

  if (isTauriRuntime()) {
    let lastPercent = 5;
    onProgress?.({
      status: `Downloading ${modelName} via native Rust IPC...`,
      percent: lastPercent,
      transferDetail: 'Connecting to Ollama registry...',
    });

    const unlisten = await tauriListen<string>('ollama-pull-progress', (rawChunk) => {
      if (typeof rawChunk !== 'string') return;
      for (const line of rawChunk.split('\n')) {
        const parsed = parseOllamaPullChunk(line);
        if (!parsed) continue;
        const pct = parsed.percent ?? lastPercent;
        lastPercent = pct;
        let transferDetail: string | undefined;
        if (parsed.completed && parsed.total) {
          const c = formatBytesHuman(parsed.completed) ?? `${parsed.completed} B`;
          const t = formatBytesHuman(parsed.total) ?? `${parsed.total} B`;
          transferDetail = `${c} / ${t}`;
        }
        onProgress?.({
          status: `${modelName}: ${parsed.status}`,
          percent: pct,
          transferDetail,
        });
      }
    });

    try {
      const bootstrapped = await tauriBootstrapOllama(modelName, base);

      onProgress?.({
        status: `${modelName} downloaded and ready.`,
        percent: 100,
      });

      const refreshed = await probeOllamaModels(base, { autoSpawnInTauri: false });
      if (refreshed.reachable && refreshed.models.length > 0) {
        return refreshed;
      }

      const fallbackModels =
        bootstrapped.modelDetails && bootstrapped.modelDetails.length > 0
          ? normalizeInstalledModels(bootstrapped.modelDetails)
          : normalizeInstalledModels(bootstrapped.models.map((name) => ({ name })));

      return {
        reachable: true,
        managedByUs: bootstrapped.managedByUs,
        models: fallbackModels,
      };
    } finally {
      await unlisten();
    }
  }

  // Browser streaming NDJSON pull
  const resp = await fetch(`${base}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: modelName, stream: true }),
  });

  if (!resp.ok || !resp.body) {
    throw new Error(`Ollama pull rejected with HTTP ${resp.status}.`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let lastPercent = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const parsed = parseOllamaPullChunk(line);
      if (parsed) {
        const pct = parsed.percent ?? lastPercent;
        lastPercent = pct;
        let transferDetail: string | undefined;
        if (parsed.completed && parsed.total) {
          const c = formatBytesHuman(parsed.completed) ?? `${parsed.completed} B`;
          const t = formatBytesHuman(parsed.total) ?? `${parsed.total} B`;
          transferDetail = `${c} / ${t}`;
        }
        onProgress?.({
          status: `${modelName}: ${parsed.status}`,
          percent: pct,
          transferDetail,
        });
      }
    }
  }

  onProgress?.({
    status: `${modelName} downloaded and ready.`,
    percent: 100,
  });

  return probeOllamaModels(base, { autoSpawnInTauri: false });
}
