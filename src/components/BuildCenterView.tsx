import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Monitor,
  Smartphone,
  Terminal,
} from 'lucide-react';
import type { BuildArtifactFile } from '../types/quizzedlet.ts';
import { isTauriRuntime } from '../utils/tauriBridge.ts';

const EMBEDDED_DESKTOP_ARTIFACTS: BuildArtifactFile[] = [
  {
    id: 'tauri-conf',
    path: 'src-tauri/tauri.conf.json',
    target: 'shared',
    language: 'json',
    description: 'Tauri v2 bundler config for Windows NSIS/MSI (.exe), Android minSdkVersion 24 (.apk), and signed updater.',
    content: '// Active inside this compiled Tauri v2 desktop/mobile binary.\n// Inspect the full file in your source repository at src-tauri/tauri.conf.json.',
  },
  {
    id: 'lib-rs',
    path: 'src-tauri/src/lib.rs',
    target: 'shared',
    language: 'rust',
    description: 'Registers Rust Tauri IPC commands (spawn_ollama, ollama_proxy_request, bootstrap_ollama, scan_third_party_registries).',
    content: '// Running natively in Rust inside this Tauri v2 build.\n// Commands wired: spawn_ollama, bootstrap_ollama, ollama_proxy_request, stop_ollama, set_auto_stop, get_env_gemini_key, scan_third_party_registries.',
  },
  {
    id: 'ollama-rs',
    path: 'src-tauri/src/ollama.rs',
    target: 'windows-exe',
    language: 'rust',
    description: 'Silent ollama serve spawner (CREATE_NO_WINDOW = 0x08000000) and CORS-free reqwest Ollama HTTP proxy.',
    content: '// Running natively in Rust inside this Tauri v2 build.\n// Spawns ollama.exe silently with CREATE_NO_WINDOW and proxies /api/* and /v1/* requests bypassing WebView2 CORS.',
  },
  {
    id: 'build-exe-ps1',
    path: 'scripts/build-exe.ps1',
    target: 'windows-exe',
    language: 'powershell',
    description: 'Windows EXE/MSI build script with Node >=20.19 PATH guard and automatic stale lockfile fallback.',
    content: 'powershell -ExecutionPolicy Bypass -File scripts/build-exe.ps1',
  },
  {
    id: 'build-apk-sh',
    path: 'scripts/build-apk.sh',
    target: 'android-apk',
    language: 'bash',
    description: 'Android universal APK build script targeting minSdk 24 (Android 7.0+).',
    content: 'bash scripts/build-apk.sh',
  },
];

export function BuildCenterView() {
  const [files, setFiles] = useState<BuildArtifactFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [targetFilter, setTargetFilter] = useState<'all' | 'windows-exe' | 'android-apk' | 'ci-cd'>('all');
  const [selectedFileId, setSelectedFileId] = useState<string>('ollama-rs');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (isTauriRuntime()) {
      setFiles(EMBEDDED_DESKTOP_ARTIFACTS);
      setSelectedFileId(EMBEDDED_DESKTOP_ARTIFACTS[0].id);
      setLoading(false);
      return;
    }

    (async () => {
      try {
        const resp = await fetch('/api/build-artifacts');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as { files: BuildArtifactFile[] };
        if (!active) return;
        setFiles(data.files);
        if (data.files.length > 0) {
          setSelectedFileId(data.files[0].id);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load workspace Tauri files.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const visibleFiles = useMemo(() => {
    if (targetFilter === 'all') return files;
    return files.filter((f) => f.target === targetFilter || f.target === 'shared');
  }, [files, targetFilter]);

  const activeFile = useMemo(
    () => visibleFiles.find((f) => f.id === selectedFileId) ?? visibleFiles[0] ?? null,
    [visibleFiles, selectedFileId]
  );

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownloadFile = (file: BuildArtifactFile) => {
    const filename = file.path.split('/').pop() ?? `${file.id}.txt`;
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Tauri v2.x · Rust 1.77+ (Edition 2021) · Mainstream Compatible & Tested on Node 20–26
        </div>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
          Windows EXE & Android APK Build Center
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
          Broadly compatible Tauri v2 packaging manifests, bundled Windows icons, required build.rs script, lockfile-safe build scripts, and GitHub Actions CI/CD workflow—ready for both mainstream LTS machines and newest backend toolchains.
        </p>
      </div>

      {/* Two-Column Target Cards */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Monitor className="h-5 w-5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                Windows Desktop (.exe / .msi)
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              x86_64-pc-windows-msvc
            </span>
          </div>

          <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Produces a lightweight WebView2 NSIS installer with silent zero-touch Ollama spawning (<code className="font-mono text-xs">CREATE_NO_WINDOW</code>), clean <code className="font-mono text-xs">taskkill /F /T</code> exit teardown, bundled PNG-in-ICO resources, and signed Ed25519 self-updates.
          </p>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">powershell -ExecutionPolicy Bypass -File scripts/build-exe.ps1</span>
              <button
                type="button"
                onClick={() =>
                  handleCopy('cmd-exe', 'powershell -ExecutionPolicy Bypass -File scripts/build-exe.ps1')
                }
                aria-label="Copy Windows EXE build command"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                {copiedId === 'cmd-exe' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Windows 10 / 11</span>
            <span aria-hidden="true">·</span>
            <span>Node 20 LTS+ (tested through v26)</span>
            <span aria-hidden="true">·</span>
            <span>Rust 1.77+</span>
            <span aria-hidden="true">·</span>
            <span>MSVC Build Tools</span>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Smartphone className="h-5 w-5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                Android Mobile (.apk)
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              arm64-v8a / minSdk 24
            </span>
          </div>

          <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Compiles the identical React + Rust codebase via <code className="font-mono text-xs">#[tauri::mobile_entry_point]</code> and <code className="font-mono text-xs">reqwest 0.12 rustls-tls</code>. Targets Android 7.0+ (API 24) while routing mobile inference to LAN Ollama, LiteRT Gemma 4, or Cloud Gemini 4.
          </p>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">bash scripts/build-apk.sh</span>
              <button
                type="button"
                onClick={() => handleCopy('cmd-apk', 'bash scripts/build-apk.sh')}
                aria-label="Copy Android APK build command"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                {copiedId === 'cmd-apk' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Android 7.0+ (API 24)</span>
            <span aria-hidden="true">·</span>
            <span>Java 17 / 21+</span>
            <span aria-hidden="true">·</span>
            <span>NDK r25+</span>
            <span aria-hidden="true">·</span>
            <span>Rust Android targets</span>
          </div>
        </section>
      </div>

      {/* Live Workspace File Inspector */}
      <section className="mt-8 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Workspace Tauri v2 Packaging Files
            </h2>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
            {(
              [
                { id: 'all', label: 'All Files' },
                { id: 'windows-exe', label: 'Windows EXE' },
                { id: 'android-apk', label: 'Android APK' },
                { id: 'ci-cd', label: 'GitHub Actions' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setTargetFilter(btn.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  targetFilter === btn.id
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading workspace Tauri v2 manifests...</span>
          </div>
        )}

        {error && (
          <div className="p-6 text-sm text-red-700 dark:text-red-400">{error}</div>
        )}

        {!loading && !error && (
          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="border-b border-slate-200 lg:col-span-4 lg:border-r lg:border-b-0 dark:border-slate-800">
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleFiles.map((file) => {
                  const selected = activeFile?.id === file.id;
                  return (
                    <li key={file.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedFileId(file.id)}
                        className={`flex w-full items-start gap-2.5 px-5 py-3.5 text-left transition-colors ${
                          selected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <FileCode2
                          className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-semibold text-slate-950 dark:text-slate-100">
                            {file.path}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                            {file.description}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="lg:col-span-8">
              {activeFile ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
                    <span className="font-mono text-xs font-medium text-slate-700 dark:text-slate-300">
                      {activeFile.path}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(activeFile.id, activeFile.content)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {copiedId === activeFile.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === activeFile.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(activeFile)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-[540px] overflow-auto bg-slate-50 p-5 font-mono text-xs leading-relaxed text-slate-800 dark:bg-slate-950 dark:text-slate-200">
                    {activeFile.content}
                  </pre>
                </div>
              ) : (
                <div className="p-8 text-sm text-slate-500">Select a file to inspect its contents.</div>
              )}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
