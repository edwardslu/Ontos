import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Wand2,
  WifiOff,
} from 'lucide-react';
import type {
  BackendSettings,
  MigrationPlanResponse,
  TrackedDependencyResult,
  UpdateScanReport,
  UpdateSeverity,
} from '../types/quizzedlet.ts';
import {
  isTauriRuntime,
  resolveDesktopGeminiApiKey,
  tauriScanThirdPartyRegistries,
} from '../utils/tauriBridge.ts';
import { generateMigrationPlanDirect } from '../utils/desktopGemini.ts';

interface SelfUpdaterViewProps {
  settings: BackendSettings;
  report: UpdateScanReport | null;
  onUpdateSettings: (patch: Partial<BackendSettings>) => void;
  onReportUpdated: (report: UpdateScanReport) => void;
}

const SEVERITY_LABEL: Record<UpdateSeverity, { text: string; className: string }> = {
  current: { text: 'Up to date', className: 'text-emerald-700 dark:text-emerald-400' },
  patch: { text: 'Patch update', className: 'text-blue-700 dark:text-blue-400' },
  minor: { text: 'Minor update', className: 'text-amber-700 dark:text-amber-400' },
  major: { text: 'Major migration', className: 'text-red-700 dark:text-red-400' },
  unknown: { text: 'Unreachable', className: 'text-slate-500 dark:text-slate-400' },
};

export function SelfUpdaterView({
  settings,
  report,
  onUpdateSettings,
  onReportUpdated,
}: SelfUpdaterViewProps) {
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'updates' | 'current'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [migrationPlan, setMigrationPlan] = useState<MigrationPlanResponse | null>(null);

  const runScan = async () => {
    setScanning(true);
    setScanError(null);
    try {
      let data: UpdateScanReport;
      if (isTauriRuntime()) {
        data = await tauriScanThirdPartyRegistries();
      } else {
        const resp = await fetch('/api/updates/scan', { method: 'POST' });
        const json = (await resp.json()) as UpdateScanReport & { error?: string };
        if (!resp.ok) {
          throw new Error(json.error || `Scan failed (HTTP ${resp.status}).`);
        }
        data = json;
      }
      onReportUpdated(data);
      if (!selectedId && data.items.length > 0) {
        setSelectedId(data.items[0].id);
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to reach update scanner endpoint.');
    } finally {
      setScanning(false);
    }
  };

  // Run an initial live scan automatically on first visit if no report exists
  useEffect(() => {
    if (!report && !scanning) {
      void runScan();
    } else if (report && !selectedId && report.items.length > 0) {
      setSelectedId(report.items[0].id);
    }
  }, []);

  const filteredItems = useMemo(() => {
    const list = report?.items ?? [];
    return list.filter((item) => {
      if (statusFilter === 'updates' && !['patch', 'minor', 'major'].includes(item.severity)) {
        return false;
      }
      if (statusFilter === 'current' && item.severity !== 'current') {
        return false;
      }
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.ecosystem.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [report, statusFilter, query]);

  const selectedItem: TrackedDependencyResult | null = useMemo(() => {
    if (!report) return null;
    return report.items.find((i) => i.id === selectedId) ?? filteredItems[0] ?? report.items[0] ?? null;
  }, [report, selectedId, filteredItems]);

  const handleGenerateMigrationPlan = async () => {
    if (!report || report.items.length === 0) return;
    setPlanning(true);
    setPlanError(null);
    try {
      if (isTauriRuntime()) {
        const apiKey = await resolveDesktopGeminiApiKey();
        if (!apiKey) {
          throw new Error(
            'Add a Gemini API key in the Backends tab (or set GEMINI_API_KEY in Windows) to generate an AI migration plan in desktop builds.'
          );
        }
        const plan = await generateMigrationPlanDirect(apiKey, report.items);
        setMigrationPlan(plan);
        return;
      }

      const resp = await fetch('/api/updates/migration-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: report.items }),
      });
      const data = (await resp.json()) as MigrationPlanResponse & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Migration analysis failed (HTTP ${resp.status}).`);
      }
      setMigrationPlan(data);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Unable to generate migration plan.');
    } finally {
      setPlanning(false);
    }
  };

  const handleExportManifest = () => {
    if (!report) return;
    const payload = {
      app: 'Quizzedlet',
      scannedAt: report.scannedAt,
      standardsEpoch: report.standardsEpoch,
      dependencies: report.items.map((i) => ({
        id: i.id,
        name: i.name,
        ecosystem: i.ecosystem,
        pinned: i.currentVersion,
        latestUpstream: i.latestVersion,
        severity: i.severity,
        suggestedAction: i.suggestedAction,
      })),
      migrationPlan,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quizzedlet-update-scan-${report.scannedAt.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
            Self-Update & 3rd-Party API Scanner
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
            Queries verified upstream registries (GitHub Releases, npm, crates.io) against workspace manifests to detect Ollama, Tauri v2, Gemini SDK, and runtime updates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportManifest}
            disabled={!report}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Report JSON</span>
          </button>

          <button
            type="button"
            onClick={runScan}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {scanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{scanning ? 'Scanning Registries...' : 'Scan Now'}</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-6 border-b border-slate-200 py-4 sm:grid-cols-4 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Tracked Components</div>
          <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
            {report ? report.totalTracked : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Updates Detected</div>
          <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
            {report ? report.updatesAvailable : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Reachable Registries</div>
          <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-950 dark:text-white">
            {report ? `${report.reachableSources} / ${report.totalTracked}` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Last Verified Scan</div>
          <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">
            {report ? new Date(report.scannedAt).toLocaleTimeString([], { hour12: false }) : 'Pending'}
          </div>
        </div>
      </div>

      {scanError && (
        <div
          role="alert"
          className="mt-5 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{scanError}</span>
        </div>
      )}

      {/* Filter & Auto-Scan Controls */}
      <div className="mt-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="updater-search" className="sr-only">
              Filter dependencies
            </label>
            <input
              id="updater-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter package or runtime..."
              className="w-64 rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'updates', label: 'Updates Available' },
                { id: 'current', label: 'Up to Date' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setStatusFilter(btn.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === btn.id
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
          <span>Background scan every {settings.scanIntervalHours}h</span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoScanUpdates}
            aria-label="Enable scheduled background self-update scans"
            onClick={() => onUpdateSettings({ autoScanUpdates: !settings.autoScanUpdates })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              settings.autoScanUpdates ? 'bg-blue-700 dark:bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                settings.autoScanUpdates ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Main Split: High-Density Dependency Grid + Detail Inspector */}
      <div className="mt-5 grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white xl:col-span-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3">3rd-Party Component</th>
                  <th className="px-4 py-3">Ecosystem</th>
                  <th className="px-4 py-3 text-right">Pinned</th>
                  <th className="px-4 py-3 text-right">Upstream</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {scanning && !report && (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500">
                      <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-blue-600" />
                      Querying GitHub Releases, npm, and crates.io...
                    </td>
                  </tr>
                )}

                {!scanning && filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500">
                      No dependencies match the active filter.
                    </td>
                  </tr>
                )}

                {filteredItems.map((item) => {
                  const sev = SEVERITY_LABEL[item.severity];
                  const isSelected = selectedItem?.id === item.id;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-950 dark:text-slate-100">
                          {item.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.category}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {item.ecosystem}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {item.currentVersion}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-950 dark:text-white">
                        {item.latestVersion ?? '—'}
                      </td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${sev.className}`}>
                          {item.severity === 'current' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                          {!item.reachable && <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />}
                          {['patch', 'minor', 'major'].includes(item.severity) && (
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {item.severity === 'unknown' && item.reachable ? 'Check manually' : sev.text}
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Dependency & API Compatibility Inspector */}
        <aside className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          {selectedItem ? (
            <div className="space-y-4">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedItem.category} · {selectedItem.sourceLabel}
                </div>
                <h2 className="mt-1 font-display text-lg font-semibold text-slate-950 dark:text-white">
                  {selectedItem.name}
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-4 border-y border-slate-200 py-3 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Workspace Pinned</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedItem.currentVersion}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Latest Upstream</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                    {selectedItem.latestVersion ?? 'Unreachable'}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  API & Schema Compatibility
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {selectedItem.apiCompatibilityNote}
                </p>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Upstream Release Summary
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {selectedItem.releaseNotes}
                </p>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Recommended Action
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                  {selectedItem.suggestedAction}
                </p>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
                <a
                  href={selectedItem.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  <span>Open Upstream Registry</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Select a scanned component to inspect API details.</p>
          )}
        </aside>
      </div>

      {/* AI-Assisted Migration Planner */}
      <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Automated Upgrade & API Migration Plan
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Uses Gemini 4 Hydrogen to synthesize breaking-change checks and manifest diffs from your live registry scan.
            </p>
          </div>
          <button
            type="button"
            disabled={planning || !report}
            onClick={handleGenerateMigrationPlan}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
          >
            {planning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{planning ? 'Analyzing APIs...' : 'Generate Migration Plan'}</span>
          </button>
        </div>

        {planError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {planError}
          </div>
        )}

        {migrationPlan && (
          <div className="mt-5 space-y-5 border-t border-slate-200 pt-5 dark:border-slate-800">
            <p className="text-sm text-slate-700 dark:text-slate-300">{migrationPlan.summary}</p>

            {migrationPlan.steps.length > 0 && (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {migrationPlan.steps.map((step, i) => (
                  <div key={i} className="p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-950 dark:text-white">
                        {step.component}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        Priority: {step.priority}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">{step.action}</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Compatibility: {step.breakingChanges}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {migrationPlan.updatedManifestSnippet && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                  Suggested Manifest Patch
                </div>
                <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  {migrationPlan.updatedManifestSnippet}
                </pre>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
