import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  SPEC_DELTAS,
  UPDATED_DEC_2026_SPEC_MARKDOWN,
} from '../data/dec2026Spec.ts';

export function SpecAuditView() {
  const [viewMode, setViewMode] = useState<'deltas' | 'full'>('deltas');
  const [copied, setCopied] = useState(false);

  const handleCopySpec = async () => {
    await navigator.clipboard.writeText(UPDATED_DEC_2026_SPEC_MARKDOWN);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadSpec = () => {
    const blob = new Blob([UPDATED_DEC_2026_SPEC_MARKDOWN], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'quizzedlet-specification-dec-2026.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Specification Audit · Revised December 9, 2026 · v2.6
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
            December 2026 Standards Upgrade
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
            Audits the attached Quizzedlet dual-backend specification against December 2026 Gemini 4, Gemma 4, Tauri v2 Windows/Android cross-compilation, and self-update standards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode('deltas')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'deltas'
                  ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Audit Diff ({SPEC_DELTAS.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('full')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'full'
                  ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Updated Markdown Spec
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadSpec}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download Spec (.md)</span>
          </button>
        </div>
      </div>

      {viewMode === 'deltas' ? (
        <div className="mt-8 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-6 py-3.5">Specification Area</th>
                  <th className="px-5 py-3.5">Change</th>
                  <th className="px-5 py-3.5">Original Uploaded Spec</th>
                  <th className="px-5 py-3.5">December 2026 Standard</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {SPEC_DELTAS.map((delta) => (
                  <tr key={delta.id} className="align-top">
                    <td className="px-6 py-4">
                      <div className="font-semibold text-slate-950 dark:text-white">
                        {delta.section}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {delta.rationale}
                      </p>
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          delta.status === 'Fixed Bug'
                            ? 'text-red-700 dark:text-red-400'
                            : delta.status === 'Added'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-blue-700 dark:text-blue-400'
                        }`}
                      >
                        {delta.status}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {delta.originalSpec}
                    </td>
                    <td className="px-5 py-4 text-xs leading-relaxed text-slate-900 dark:text-slate-100">
                      {delta.dec2026Standard}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <section className="mt-8 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5 dark:border-slate-800">
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              quizzedlet-specification-dec-2026.md
            </span>
            <button
              type="button"
              onClick={handleCopySpec}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
            </button>
          </div>
          <pre className="max-h-[680px] overflow-auto p-6 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
            {UPDATED_DEC_2026_SPEC_MARKDOWN}
          </pre>
        </section>
      )}
    </main>
  );
}
