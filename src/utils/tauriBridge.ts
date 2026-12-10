import type { TrackedDependencyResult, UpdateScanReport } from '../types/quizzedlet.ts';
import { classifyUpdateSeverity } from './semverCompare.ts';

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: <T = unknown>(callback: (response: T) => void, once?: boolean) => number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export interface SpawnOllamaResult {
  status: string;
  managedByUs: boolean;
  endpoint: string;
  models: string[];
  modelDetails?: Array<{ name: string; size?: number }>;
}

export interface ProxyHttpResponse {
  status: number;
  ok: boolean;
  body: string;
}

export interface RustUpstreamCheckResult {
  id: string;
  name: string;
  category: TrackedDependencyResult['category'];
  ecosystem: 'github' | 'npm' | 'crates';
  currentVersion: string;
  latestVersion: string | null;
  sourceLabel: string;
  sourceUrl: string;
  reachable: boolean;
  publishedAt: string | null;
  releaseNotes: string;
  apiCompatibilityNote: string;
}

const DESKTOP_GEMINI_KEY_STORAGE = 'quizzedlet_desktop_gemini_key_v26';

/**
 * Returns true ONLY inside a compiled Tauri desktop/mobile shell where no Express server exists.
 * Always returns false in standard web browsers / AI Studio web preview.
 */
export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window &&
    typeof window.__TAURI_INTERNALS__?.invoke === 'function'
  );
}

export async function tauriInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (!isTauriRuntime() || !window.__TAURI_INTERNALS__) {
    throw new Error(`Tauri IPC command '${cmd}' called outside Tauri runtime.`);
  }
  return window.__TAURI_INTERNALS__.invoke<T>(cmd, args);
}

export function tauriSpawnOllama(endpointOverride?: string): Promise<SpawnOllamaResult> {
  return tauriInvoke<SpawnOllamaResult>('spawn_ollama', {
    endpointOverride: endpointOverride?.trim() || null,
  });
}

export function tauriBootstrapOllama(
  targetModel: string,
  endpointOverride?: string
): Promise<SpawnOllamaResult> {
  return tauriInvoke<SpawnOllamaResult>('bootstrap_ollama', {
    targetModel,
    endpointOverride: endpointOverride?.trim() || null,
  });
}

/**
 * Subscribes to a Tauri v2 backend event (e.g. "ollama-pull-progress") using
 * native __TAURI_INTERNALS__. Returns an async unlisten function.
 */
export async function tauriListen<T = unknown>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => Promise<void>> {
  if (!isTauriRuntime() || !window.__TAURI_INTERNALS__) {
    return async () => {};
  }
  const internals = window.__TAURI_INTERNALS__;
  if (typeof internals.transformCallback !== 'function') {
    return async () => {};
  }

  try {
    const callbackId = internals.transformCallback<{ payload?: T } | T>((eventObj) => {
      if (eventObj && typeof eventObj === 'object' && 'payload' in eventObj) {
        handler((eventObj as { payload: T }).payload);
      } else {
        handler(eventObj as T);
      }
    }, false);

    const eventId = await internals.invoke<number>('plugin:event|listen', {
      event: eventName,
      target: { kind: 'Any' },
      handler: callbackId,
    });

    return async () => {
      try {
        await internals.invoke('plugin:event|unlisten', {
          event: eventName,
          eventId,
        });
      } catch {
        // Ignore unlisten errors on teardown
      }
    };
  } catch {
    return async () => {};
  }
}

export function tauriOllamaProxy(params: {
  endpoint?: string;
  path: string;
  method: 'GET' | 'POST';
  body?: unknown;
  timeoutSecs?: number;
}): Promise<ProxyHttpResponse> {
  return tauriInvoke<ProxyHttpResponse>('ollama_proxy_request', {
    endpoint: params.endpoint?.trim() || null,
    path: params.path,
    method: params.method,
    body: params.body ?? null,
    timeoutSecs: params.timeoutSecs ?? 300,
  });
}

export function tauriSetAutoStop(autoStop: boolean): Promise<void> {
  return tauriInvoke<void>('set_auto_stop', { autoStop });
}

export function tauriStopOllama(): Promise<string> {
  return tauriInvoke<string>('stop_ollama');
}

export async function tauriGetEnvGeminiKey(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const key = await tauriInvoke<string | null>('get_env_gemini_key');
    return key?.trim() || null;
  } catch {
    return null;
  }
}

export function tauriSaveSourceFile(params: {
  fileId: string;
  fileName: string;
  bytes: number[];
}): Promise<string> {
  return tauriInvoke<string>('save_source_file', {
    fileId: params.fileId,
    fileName: params.fileName,
    bytes: params.bytes,
  });
}

export async function tauriResolveSourceFilePath(fileId: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const resolved = await tauriInvoke<string | null>('resolve_source_file_path', {
      fileId,
    });
    return resolved?.trim() || null;
  } catch {
    return null;
  }
}

export function tauriOpenSourcePath(filePath: string): Promise<void> {
  return tauriInvoke<void>('open_source_file', {
    filePath,
  });
}

export function getStoredDesktopGeminiKey(): string {
  if (!isTauriRuntime()) return '';
  try {
    return window.localStorage.getItem(DESKTOP_GEMINI_KEY_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setStoredDesktopGeminiKey(apiKey: string): void {
  if (!isTauriRuntime()) return;
  try {
    const clean = apiKey.trim();
    if (!clean) {
      window.localStorage.removeItem(DESKTOP_GEMINI_KEY_STORAGE);
    } else {
      window.localStorage.setItem(DESKTOP_GEMINI_KEY_STORAGE, clean);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function resolveDesktopGeminiApiKey(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const stored = getStoredDesktopGeminiKey();
  if (stored) return stored;
  return tauriGetEnvGeminiKey();
}

export async function tauriScanThirdPartyRegistries(): Promise<UpdateScanReport> {
  const rawItems = await tauriInvoke<RustUpstreamCheckResult[]>('scan_third_party_registries');

  const items: TrackedDependencyResult[] = rawItems.map((entry) => {
    const severity =
      entry.reachable && entry.latestVersion
        ? classifyUpdateSeverity(entry.currentVersion, entry.latestVersion)
        : 'unknown';

    let suggestedAction = 'No action required — workspace matches latest stable upstream.';
    if (!entry.reachable) {
      suggestedAction = 'Retry when online or verify outbound TLS firewall rules.';
    } else if (severity === 'patch') {
      suggestedAction = `Safe patch upgrade to ${entry.latestVersion}; update manifest and run unit tests.`;
    } else if (severity === 'minor') {
      suggestedAction = `Review changelog for ${entry.latestVersion} new APIs before bumping manifest.`;
    } else if (severity === 'major') {
      suggestedAction = `Major version ${entry.latestVersion} detected — review breaking changes before migrating.`;
    }

    return {
      id: entry.id,
      name: entry.name,
      category: entry.category,
      ecosystem: entry.ecosystem,
      currentVersion: entry.currentVersion,
      latestVersion: entry.latestVersion,
      severity,
      sourceLabel: entry.sourceLabel,
      sourceUrl: entry.sourceUrl,
      reachable: entry.reachable,
      publishedAt: entry.publishedAt ?? null,
      releaseNotes: entry.releaseNotes,
      apiCompatibilityNote: entry.apiCompatibilityNote,
      suggestedAction,
    };
  });

  const updatesAvailable = items.filter(
    (i) => i.severity === 'patch' || i.severity === 'minor' || i.severity === 'major'
  ).length;
  const majorMigrations = items.filter((i) => i.severity === 'major').length;
  const reachableSources = items.filter((i) => i.reachable).length;

  return {
    scannedAt: new Date().toISOString(),
    standardsEpoch: 'December 2026',
    totalTracked: items.length,
    updatesAvailable,
    majorMigrations,
    reachableSources,
    items,
  };
}
