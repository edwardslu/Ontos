import type { DeckSourceFileRef, SourceCitation } from '../types/quizzedlet.ts';

export interface RawSourceCitationInput {
  fileId?: string;
  fileName?: string;
  pageOrSlideNumber?: number | string;
  sectionLabel?: string;
}

export interface ExtractedPreviewUnit {
  index: number;
  number: number;
  label: string;
  content: string;
  isTarget: boolean;
}

const INLINE_RENDERABLE_EXTENSIONS = new Set([
  'pdf',
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'rtf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'js',
  'ts',
  'tsx',
  'jsx',
  'py',
  'c',
  'cpp',
  'h',
  'rs',
  'java',
  'html',
  'css',
]);

/**
 * Infers the most browser-friendly inline MIME type for a file so PDFs and text/markdown
 * files render directly in a browser tab rather than triggering a file download.
 */
export function resolveInlineMimeType(fileName: string, providedMime?: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf' || providedMime === 'application/pdf') {
    return 'application/pdf';
  }
  if (ext === 'pptx') {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  if (ext === 'docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'rtf', 'js', 'ts', 'tsx', 'py', 'c', 'cpp', 'rs'].includes(ext)) {
    return 'text/plain;charset=utf-8';
  }
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  return providedMime || 'application/octet-stream';
}

/**
 * Returns true when browsers can natively render the file inline in a new tab
 * (PDF, text/code, images) without forcing a duplicate download.
 * Returns false for .pptx / .docx which should use the in-app slide/page preview modal.
 */
export function isBrowserInlineRenderable(fileName: string, mimeType?: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pptx' || ext === 'docx' || ext === 'ppt' || ext === 'doc') {
    return false;
  }
  if (INLINE_RENDERABLE_EXTENSIONS.has(ext)) {
    return true;
  }
  if (mimeType) {
    const clean = mimeType.toLowerCase();
    if (
      clean === 'application/pdf' ||
      clean.startsWith('text/') ||
      clean.startsWith('image/') ||
      clean === 'application/json'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Appends `#page=N` when opening a PDF inline so the browser's built-in PDF viewer
 * jumps directly to the cited page.
 */
export function buildInlineViewerUrl(
  blobUrl: string,
  citation: SourceCitation,
  fileName: string,
  mimeType?: string
): string {
  const isPdf =
    fileName.toLowerCase().endsWith('.pdf') ||
    mimeType?.toLowerCase() === 'application/pdf';
  if (
    isPdf &&
    typeof citation.pageOrSlideNumber === 'number' &&
    Number.isFinite(citation.pageOrSlideNumber) &&
    citation.pageOrSlideNumber >= 1
  ) {
    return `${blobUrl}#page=${Math.floor(citation.pageOrSlideNumber)}`;
  }
  return blobUrl;
}

/**
 * Formats structured source citation metadata into a concise footer label,
 * e.g. "03-Signals-c.pdf · Page 14" or "Lecture04.pptx · Slide 8 · Mutex Locks".
 */
export function formatSourceCitation(citation: SourceCitation): string {
  const parts: string[] = [citation.fileName];
  const lower = citation.fileName.toLowerCase();
  const unit =
    citation.unitType ??
    (lower.endsWith('.pptx') ? 'slide' : lower.endsWith('.pdf') ? 'page' : 'section');

  if (
    typeof citation.pageOrSlideNumber === 'number' &&
    Number.isFinite(citation.pageOrSlideNumber) &&
    citation.pageOrSlideNumber >= 1
  ) {
    const label =
      unit === 'slide' ? 'Slide' : unit === 'page' ? 'Page' : 'Section';
    parts.push(`${label} ${Math.floor(citation.pageOrSlideNumber)}`);
  }

  const section = citation.sectionLabel?.trim();
  if (section) {
    // Avoid duplicating "Page 14" if the model repeated it inside sectionLabel
    const normalized = section.toLowerCase();
    const alreadyHasUnit = parts.some((p) => p.toLowerCase() === normalized);
    if (!alreadyHasUnit) {
      parts.push(section);
    }
  }

  return parts.join(' · ');
}

/**
 * Resolves raw LLM-emitted source metadata against the deck's uploaded source file catalog
 * so every card/quiz item reliably stores a valid `fileId` and `fileName`.
 */
export function resolveItemCitation(
  raw: RawSourceCitationInput | undefined,
  sourceFiles: DeckSourceFileRef[] = []
): SourceCitation | undefined {
  const parsedPage =
    typeof raw?.pageOrSlideNumber === 'number'
      ? Math.floor(raw.pageOrSlideNumber)
      : typeof raw?.pageOrSlideNumber === 'string'
      ? Number.parseInt(raw.pageOrSlideNumber.replace(/[^\d]/g, ''), 10)
      : Number.NaN;
  const validPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : undefined;
  const cleanSection = raw?.sectionLabel?.trim() || undefined;

  if (sourceFiles.length === 0) {
    const rawName = raw?.fileName?.trim();
    if (!rawName) return undefined;
    return {
      fileId: raw?.fileId?.trim() || `ref-${rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      fileName: rawName,
      pageOrSlideNumber: validPage,
      sectionLabel: cleanSection,
      unitType: rawName.toLowerCase().endsWith('.pptx')
        ? 'slide'
        : rawName.toLowerCase().endsWith('.pdf')
        ? 'page'
        : 'section',
    };
  }

  let matched: DeckSourceFileRef | undefined;

  if (raw?.fileId) {
    const targetId = raw.fileId.trim();
    matched = sourceFiles.find((f) => f.fileId === targetId);
  }

  if (!matched && raw?.fileName) {
    const targetName = raw.fileName.trim().toLowerCase();
    const targetBase = targetName.split(/[\\/]/).pop() ?? targetName;
    matched =
      sourceFiles.find((f) => f.fileName.toLowerCase() === targetBase) ??
      sourceFiles.find((f) => (f.relativePath ?? '').toLowerCase() === targetName) ??
      sourceFiles.find(
        (f) =>
          f.fileName.toLowerCase().includes(targetBase) ||
          targetBase.includes(f.fileName.toLowerCase())
      );
  }

  // Fallback to the primary uploaded file if the model omitted the filename
  if (!matched) {
    matched = sourceFiles[0];
  }

  const clampedPage =
    validPage && matched.unitCount > 0 && (matched.format === 'PDF' || matched.format === 'PPTX')
      ? Math.min(validPage, matched.unitCount)
      : validPage;

  const unitType: SourceCitation['unitType'] =
    matched.format === 'PPTX'
      ? 'slide'
      : matched.format === 'PDF'
      ? 'page'
      : 'section';

  return {
    fileId: matched.fileId,
    fileName: matched.fileName,
    pageOrSlideNumber: clampedPage,
    sectionLabel: cleanSection,
    unitType,
  };
}

/**
 * Splits extracted document text (`--- Page N ---`, `--- Slide N ---`, or paragraphs)
 * into navigable preview units and marks the cited slide/page/section as target.
 */
export function extractPreviewUnits(
  extractedText: string,
  citation: SourceCitation
): ExtractedPreviewUnit[] {
  const clean = extractedText.trim();
  if (!clean) return [];

  const markerRegex = /^---\s*(Page|Slide)\s+(\d+)\s*---\s*$/gim;
  const matches = Array.from(clean.matchAll(markerRegex));

  if (matches.length > 0) {
    const units: ExtractedPreviewUnit[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const kind = m[1];
      const num = Number.parseInt(m[2], 10);
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? clean.length) : clean.length;
      const content = clean.slice(start, end).trim();
      const isTarget =
        typeof citation.pageOrSlideNumber === 'number' &&
        citation.pageOrSlideNumber === num;

      units.push({
        index: i,
        number: num,
        label: `${kind} ${num}`,
        content,
        isTarget,
      });
    }

    if (!units.some((u) => u.isTarget) && citation.sectionLabel) {
      const needle = citation.sectionLabel.toLowerCase();
      const found = units.find((u) => u.content.toLowerCase().includes(needle));
      if (found) found.isTarget = true;
    }

    return units;
  }

  // Fallback for DOCX / Markdown / plain text: group paragraphs into readable sections
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunkSize = paragraphs.length > 10 ? 3 : 1;
  const units: ExtractedPreviewUnit[] = [];
  for (let i = 0; i < paragraphs.length; i += chunkSize) {
    const sectionNum = Math.floor(i / chunkSize) + 1;
    const content = paragraphs.slice(i, i + chunkSize).join('\n\n');
    const matchesNumber =
      typeof citation.pageOrSlideNumber === 'number' &&
      citation.pageOrSlideNumber === sectionNum;
    const matchesLabel =
      Boolean(citation.sectionLabel) &&
      content.toLowerCase().includes(citation.sectionLabel!.toLowerCase());

    units.push({
      index: units.length,
      number: sectionNum,
      label: `Section ${sectionNum}`,
      content,
      isTarget: matchesNumber || matchesLabel,
    });
  }

  return units;
}
