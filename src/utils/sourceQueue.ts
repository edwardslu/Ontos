import type { ParsedDocumentResult } from './documentParser.ts';
import { MAX_SOURCE_CHARS } from './studyEngine.ts';

export interface SourceFileItem {
  kind: 'file';
  id: string;
  doc: ParsedDocumentResult;
  relativePath?: string;
  mimeType?: string;
  savedPath?: string;
}

export interface SourceDividerItem {
  kind: 'divider';
  id: string;
  label: string;
}

export type StudySourceItem = SourceFileItem | SourceDividerItem;

export interface SubdeckSegment {
  id: string;
  title: string;
  files: SourceFileItem[];
  combinedText: string;
  charCount: number;
}

export const SUPPORTED_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'pptx',
  'docx',
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'rtf',
]);

export const DIVIDER_PRESETS = ['Midterm', 'Quiz 1', 'Quiz 2', 'Final Exam'] as const;

/**
 * Checks whether a file name has an eligible study document extension
 * and is not a hidden OS/temp file (e.g. .DS_Store, ~$lecture.docx).
 */
export function isSupportedDocumentFile(fileName: string): boolean {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? '';
  if (!base) return false;
  if (base.startsWith('.') || base.startsWith('~$')) return false;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return false;
  const ext = base.slice(dotIdx + 1).toLowerCase();
  return SUPPORTED_DOCUMENT_EXTENSIONS.has(ext);
}

/**
 * Extracts the top-level folder name from a webkitRelativePath (e.g. "CMPT 201/Week 1/01.pdf" -> "CMPT 201").
 */
export function extractRootFolderName(relativePaths: string[]): string | null {
  for (const p of relativePaths) {
    const clean = p.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return parts[0];
    }
  }
  return null;
}

/**
 * Natural numeric-aware sort so "01-Tour.pdf", "02-Processes.pdf", "10-Threads.pdf"
 * stay in lecture order after folder import.
 */
export function sortFilesNaturally<T extends { name: string; relativePath?: string }>(
  files: T[]
): T[] {
  return [...files].sort((a, b) => {
    const keyA = a.relativePath || a.name;
    const keyB = b.relativePath || b.name;
    return keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Immutably reorders a file or divider item from `fromIndex` to `toIndex`.
 */
export function reorderSourceItems(
  items: StudySourceItem[],
  fromIndex: number,
  toIndex: number
): StudySourceItem[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

/**
 * Inserts a new divider item (defaulting to the midpoint of current items so
 * files are split cleanly into Before/After groups right away).
 */
export function insertDividerItem(
  items: StudySourceItem[],
  label: string,
  atIndex?: number
): StudySourceItem[] {
  const cleanLabel = label.trim() || 'Midterm';
  const divider: SourceDividerItem = {
    kind: 'divider',
    id: `divider-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: cleanLabel,
  };
  const copy = [...items];
  const targetIdx =
    typeof atIndex === 'number'
      ? Math.max(0, Math.min(copy.length, atIndex))
      : Math.max(1, Math.ceil(copy.length / 2));
  copy.splice(Math.min(targetIdx, copy.length), 0, divider);
  return copy;
}

function buildCombinedSourceFromFiles(
  files: SourceFileItem[],
  supplementalNotes?: string
): string {
  const blocks = files.map(
    (item) =>
      `=== Source File: ${item.doc.fileName} [fileId: ${item.id}] (${item.doc.format}, ${item.doc.unitCount} ${item.doc.unitLabel}${item.relativePath && item.relativePath !== item.doc.fileName ? `, path: ${item.relativePath}` : ''}) ===\n${item.doc.text}`
  );
  const manual = supplementalNotes?.trim();
  if (manual) {
    blocks.push(`=== Additional Notes ===\n${manual}`);
  }
  return blocks.join('\n\n').slice(0, MAX_SOURCE_CHARS);
}

/**
 * Splits an ordered list of files + dividers into named subdeck segments.
 * - No dividers (or dividers that don't partition files into 2+ groups) => single segment or empty.
 * - 1 divider "Midterm" => "Before Midterm" and "After Midterm".
 * - 2+ dividers ("Quiz 1", "Midterm") => "Before Quiz 1", "Quiz 1 to Midterm", "After Midterm".
 */
export function splitIntoSubdeckSegments(
  items: StudySourceItem[],
  supplementalNotes = ''
): SubdeckSegment[] {
  const buckets: Array<{
    prevDividerLabel: string | null;
    nextDividerLabel: string | null;
    files: SourceFileItem[];
  }> = [];

  let currentFiles: SourceFileItem[] = [];
  let prevDivider: string | null = null;

  for (const item of items) {
    if (item.kind === 'divider') {
      const label = item.label.trim() || 'Section';
      if (currentFiles.length > 0) {
        buckets.push({
          prevDividerLabel: prevDivider,
          nextDividerLabel: label,
          files: currentFiles,
        });
        currentFiles = [];
      }
      prevDivider = label;
    } else {
      currentFiles.push(item);
    }
  }

  if (currentFiles.length > 0) {
    buckets.push({
      prevDividerLabel: prevDivider,
      nextDividerLabel: null,
      files: currentFiles,
    });
  }

  if (buckets.length === 0) {
    return [];
  }

  const hasDividers = items.some((i) => i.kind === 'divider');

  return buckets.map((bucket, idx) => {
    let title: string;
    if (!hasDividers) {
      title = 'All Uploaded Files';
    } else if (!bucket.prevDividerLabel && bucket.nextDividerLabel) {
      title = `Before ${bucket.nextDividerLabel}`;
    } else if (bucket.prevDividerLabel && !bucket.nextDividerLabel) {
      title = `After ${bucket.prevDividerLabel}`;
    } else if (bucket.prevDividerLabel && bucket.nextDividerLabel) {
      title = `${bucket.prevDividerLabel} to ${bucket.nextDividerLabel}`;
    } else {
      title = `Part ${idx + 1}`;
    }

    const combinedText = buildCombinedSourceFromFiles(
      bucket.files,
      idx === buckets.length - 1 ? supplementalNotes : ''
    );

    return {
      id: `seg-${idx + 1}`,
      title,
      files: bucket.files,
      combinedText,
      charCount: combinedText.length,
    };
  });
}

/**
 * Distributes total target card & quiz counts across N subdeck segments
 * (ensuring each subdeck receives at least 1 item when total > 0).
 */
export function distributeCountsAcrossSegments(
  totalCards: number,
  totalQuiz: number,
  segmentCount: number
): Array<{ cardCount: number; quizCount: number }> {
  const n = Math.max(1, segmentCount);
  const out: Array<{ cardCount: number; quizCount: number }> = [];

  for (let i = 0; i < n; i++) {
    const baseCards = Math.floor(totalCards / n);
    const extraCard = i < totalCards % n ? 1 : 0;
    const baseQuiz = Math.floor(totalQuiz / n);
    const extraQuiz = i < totalQuiz % n ? 1 : 0;

    out.push({
      cardCount: baseCards + extraCard,
      quizCount: baseQuiz + extraQuiz,
    });
  }

  return out;
}
