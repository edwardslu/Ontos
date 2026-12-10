import type { DeckSourceFileRef, SourceCitation } from '../types/quizzedlet.ts';
import {
  buildInlineViewerUrl,
  isBrowserInlineRenderable,
  resolveInlineMimeType,
} from './sourceCitations.ts';
import {
  isTauriRuntime,
  tauriOpenSourcePath,
  tauriResolveSourceFilePath,
  tauriSaveSourceFile,
} from './tauriBridge.ts';

const DB_NAME = 'quizzedlet_source_files_v1';
const DB_VERSION = 1;
const STORE_NAME = 'files';

export interface StoredSourceFileRecord {
  fileId: string;
  fileName: string;
  relativePath?: string;
  format: 'PDF' | 'PPTX' | 'DOCX' | 'TEXT';
  mimeType: string;
  unitLabel: string;
  unitCount: number;
  extractedText: string;
  blob: Blob;
  savedPath?: string;
  savedAt: string;
}

export interface OpenSourceResult {
  mode: 'opened-tab' | 'opened-native' | 'preview';
  citation: SourceCitation;
  record?: StoredSourceFileRecord | null;
  blobUrl?: string;
  inlineUrl?: string;
  fallbackText?: string;
  popupBlocked?: boolean;
  error?: string;
}

function openSourceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'fileId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open source file IndexedDB.'));
  });
}

/**
 * Persists an uploaded source file locally in browser IndexedDB (keyed by fileId),
 * and in Tauri desktop builds also writes a copy to `<app_local_data_dir>/sources/`.
 */
export async function saveSourceFileRecord(params: {
  fileId: string;
  file: File;
  relativePath?: string;
  format: 'PDF' | 'PPTX' | 'DOCX' | 'TEXT';
  unitLabel: string;
  unitCount: number;
  extractedText: string;
}): Promise<{ savedPath?: string; mimeType: string }> {
  const mimeType = resolveInlineMimeType(params.file.name, params.file.type);
  let savedPath: string | undefined;

  if (isTauriRuntime()) {
    try {
      const buffer = await params.file.arrayBuffer();
      const bytes = Array.from(new Uint8Array(buffer));
      savedPath = await tauriSaveSourceFile({
        fileId: params.fileId,
        fileName: params.file.name,
        bytes,
      });
    } catch {
      // Keep IndexedDB fallback intact even if local disk write fails
    }
  }

  try {
    const db = await openSourceDb();
    const record: StoredSourceFileRecord = {
      fileId: params.fileId,
      fileName: params.file.name,
      relativePath: params.relativePath,
      format: params.format,
      mimeType,
      unitLabel: params.unitLabel,
      unitCount: params.unitCount,
      extractedText: params.extractedText,
      blob: params.file,
      savedPath,
      savedAt: new Date().toISOString(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store source file in IndexedDB.'));
    });
    db.close();
  } catch {
    // Graceful degradation if storage quota is full or IndexedDB is disabled
  }

  return { savedPath, mimeType };
}

export async function getSourceFileRecord(
  fileId: string
): Promise<StoredSourceFileRecord | null> {
  try {
    const db = await openSourceDb();
    const record = await new Promise<StoredSourceFileRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(fileId);
      req.onsuccess = () => resolve((req.result as StoredSourceFileRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read source file.'));
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

/**
 * Opens a cited source document:
 * - In Tauri Desktop Mode (`isTauriRuntime()`): opens the saved copy inside
 *   `<app_local_data_dir>/sources/` via native OS viewer (`tauri-plugin-opener`).
 * - In Browser Mode (`!isTauriRuntime()`): retrieves the Blob from IndexedDB;
 *   for PDF / text / image formats opens inline in a new browser tab (`#page=N` for PDFs)
 *   without triggering a duplicate download, or returns an in-app preview modal payload
 *   for `.pptx` / `.docx` or fallback viewing.
 */
export async function openSourceCitation(
  citation: SourceCitation,
  deckSourceFiles: DeckSourceFileRef[] = []
): Promise<OpenSourceResult> {
  const fileRef = deckSourceFiles.find(
    (f) =>
      f.fileId === citation.fileId ||
      f.fileName.toLowerCase() === citation.fileName.toLowerCase()
  );
  const record = await getSourceFileRecord(citation.fileId);

  // Desktop App Mode: launch with native OS viewer via Tauri opener plugin
  if (isTauriRuntime()) {
    let targetPath = record?.savedPath || fileRef?.savedPath;
    if (!targetPath) {
      targetPath = (await tauriResolveSourceFilePath(citation.fileId)) ?? undefined;
    }

    if (targetPath) {
      try {
        await tauriOpenSourcePath(targetPath);
        return {
          mode: 'opened-native',
          citation,
          record,
        };
      } catch (err) {
        return {
          mode: 'preview',
          citation,
          record,
          fallbackText: record?.extractedText || fileRef?.fallbackExcerpt,
          error:
            err instanceof Error
              ? err.message
              : 'Could not launch system viewer; showing extracted source preview instead.',
        };
      }
    }

    return {
      mode: 'preview',
      citation,
      record,
      fallbackText: record?.extractedText || fileRef?.fallbackExcerpt,
    };
  }

  // Standard Browser Mode (!isTauriRuntime())
  if (!record?.blob) {
    return {
      mode: 'preview',
      citation,
      record: null,
      fallbackText: fileRef?.fallbackExcerpt,
    };
  }

  const inlineMime = resolveInlineMimeType(record.fileName, record.mimeType);
  const typedBlob =
    record.blob.type === inlineMime
      ? record.blob
      : new Blob([record.blob], { type: inlineMime });
  const blobUrl = URL.createObjectURL(typedBlob);

  if (isBrowserInlineRenderable(record.fileName, inlineMime)) {
    const inlineUrl = buildInlineViewerUrl(blobUrl, citation, record.fileName, inlineMime);
    let openedWindow: Window | null = null;
    try {
      openedWindow = window.open(inlineUrl, '_blank', 'noopener');
    } catch {
      openedWindow = null;
    }

    if (openedWindow) {
      return {
        mode: 'opened-tab',
        citation,
        record,
        blobUrl,
        inlineUrl,
      };
    }

    // If embedded iframe/browser popup blocker prevented window.open, render inline preview modal cleanly
    return {
      mode: 'preview',
      citation,
      record,
      blobUrl,
      inlineUrl,
      popupBlocked: true,
    };
  }

  // Non-browser-native formats (.pptx, .docx): open in-app extracted-text slide/page preview modal
  return {
    mode: 'preview',
    citation,
    record,
    blobUrl,
  };
}
