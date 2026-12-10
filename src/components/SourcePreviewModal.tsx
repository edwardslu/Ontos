import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  X,
} from 'lucide-react';
import {
  extractPreviewUnits,
  formatSourceCitation,
} from '../utils/sourceCitations.ts';
import type { OpenSourceResult } from '../utils/sourceStorage.ts';

interface SourcePreviewModalProps {
  result: OpenSourceResult | null;
  onClose: () => void;
}

export function SourcePreviewModal({ result, onClose }: SourcePreviewModalProps) {
  const targetUnitRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'text' | 'viewer'>('text');

  const extractedText =
    result?.record?.extractedText || result?.fallbackText || '';

  const units = useMemo(() => {
    if (!result || !extractedText) return [];
    return extractPreviewUnits(extractedText, result.citation);
  }, [result, extractedText]);

  const isPdfInline = Boolean(
    result?.inlineUrl &&
      (result.citation.fileName.toLowerCase().endsWith('.pdf') ||
        result.record?.mimeType === 'application/pdf')
  );

  useEffect(() => {
    if (!result) return;
    setViewMode(result.popupBlocked && isPdfInline ? 'viewer' : 'text');
  }, [result, isPdfInline]);

  useEffect(() => {
    if (!result || viewMode !== 'text') return;
    const timer = window.setTimeout(() => {
      targetUnitRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [result, viewMode]);

  useEffect(() => {
    if (!result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [result, onClose]);

  if (!result) return null;

  const citationLabel = formatSourceCitation(result.citation);
  const formatLabel =
    result.record?.format ??
    (result.citation.fileName.toLowerCase().endsWith('.pptx')
      ? 'PPTX'
      : result.citation.fileName.toLowerCase().endsWith('.docx')
      ? 'DOCX'
      : result.citation.fileName.toLowerCase().endsWith('.pdf')
      ? 'PDF'
      : 'TEXT');

  const handleClose = () => {
    if (result.blobUrl) {
      try {
        URL.revokeObjectURL(result.blobUrl);
      } catch {
        // Ignore revoke errors
      }
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-preview-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="source-preview-modal-title"
                className="truncate font-display text-base font-semibold text-slate-950 dark:text-white"
              >
                {result.citation.fileName}
              </h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                <span>{citationLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{formatLabel}</span>
                {result.record ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Stored locally</span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Extracted excerpt</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close source preview"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Optional view toggle when inline PDF viewer is available */}
        {isPdfInline && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/50">
            <span className="text-slate-600 dark:text-slate-400">
              {result.popupBlocked
                ? 'Popup blocked by browser — viewing inline here instead.'
                : 'Inline source viewer'}
            </span>
            <div className="inline-flex items-center gap-1 rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('viewer')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'viewer'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                PDF Viewer
              </button>
              <button
                type="button"
                onClick={() => setViewMode('text')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'text'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Extracted Text
              </button>
            </div>
          </div>
        )}

        {result.error && (
          <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            {result.error}
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {viewMode === 'viewer' && isPdfInline && result.inlineUrl ? (
            <iframe
              src={result.inlineUrl}
              title={`Preview of ${result.citation.fileName}`}
              className="h-[62vh] w-full rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950"
            />
          ) : units.length > 0 ? (
            <div className="space-y-4">
              {units.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {units.slice(0, 24).map((unit) => (
                    <button
                      key={unit.index}
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(`preview-unit-${unit.index}`);
                        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                        unit.isTarget
                          ? 'border-blue-600 bg-blue-50 font-semibold text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {unit.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {units.map((unit) => (
                  <div
                    key={unit.index}
                    id={`preview-unit-${unit.index}`}
                    ref={unit.isTarget ? targetUnitRef : undefined}
                    className={`rounded-lg border p-4 transition-colors ${
                      unit.isTarget
                        ? 'border-blue-300 bg-blue-50/50 dark:border-blue-800 dark:bg-blue-950/30'
                        : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span
                        className={`font-mono text-xs font-semibold ${
                          unit.isTarget
                            ? 'text-blue-800 dark:text-blue-300'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {unit.label}
                      </span>
                      {unit.isTarget && (
                        <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          <span>Cited passage</span>
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                      {unit.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                Original file is not stored in this browser yet.
              </p>
              <p className="mt-1 text-xs">
                Upload your source files when creating a deck to store them locally in IndexedDB (or your local app data folder on desktop) for instant inline opening.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            {result.inlineUrl && (
              <a
                href={result.inlineUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-950/70"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open in New Tab</span>
              </a>
            )}
            {result.blobUrl && (
              <a
                href={result.blobUrl}
                download={result.citation.fileName}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Original</span>
              </a>
            )}
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
