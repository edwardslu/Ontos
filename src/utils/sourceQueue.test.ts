import test from 'node:test';
import assert from 'node:assert/strict';
import {
  distributeCountsAcrossSegments,
  extractRootFolderName,
  insertDividerItem,
  isSupportedDocumentFile,
  reorderSourceItems,
  sortFilesNaturally,
  splitIntoSubdeckSegments,
  type SourceFileItem,
  type StudySourceItem,
} from './sourceQueue.ts';

function makeFileItem(id: string, fileName: string, text = 'Lecture content here.'): SourceFileItem {
  return {
    kind: 'file',
    id,
    doc: {
      fileName,
      format: 'PDF',
      unitLabel: 'pages',
      unitCount: 5,
      charCount: text.length,
      text,
    },
  };
}

test('isSupportedDocumentFile allows study formats and ignores hidden or unsupported files', () => {
  assert.equal(isSupportedDocumentFile('01-Lecture.pdf'), true);
  assert.equal(isSupportedDocumentFile('slides/Week2.PPTX'), true);
  assert.equal(isSupportedDocumentFile('notes.docx'), true);
  assert.equal(isSupportedDocumentFile('summary.md'), true);
  assert.equal(isSupportedDocumentFile('.DS_Store'), false);
  assert.equal(isSupportedDocumentFile('~$Lecture1.docx'), false);
  assert.equal(isSupportedDocumentFile('diagram.png'), false);
  assert.equal(isSupportedDocumentFile('archive.zip'), false);
});

test('sortFilesNaturally orders numbered lectures chronologically and extractRootFolderName finds course folder', () => {
  const sorted = sortFilesNaturally([
    { name: '10-Threads.pdf', relativePath: 'CMPT 201/10-Threads.pdf' },
    { name: '2-Processes.pdf', relativePath: 'CMPT 201/2-Processes.pdf' },
    { name: '1-Intro.pdf', relativePath: 'CMPT 201/1-Intro.pdf' },
  ]);
  assert.deepEqual(
    sorted.map((f) => f.name),
    ['1-Intro.pdf', '2-Processes.pdf', '10-Threads.pdf']
  );
  assert.equal(
    extractRootFolderName(['CMPT 201/Week 1/1-Intro.pdf', 'CMPT 201/Week 2/2-Processes.pdf']),
    'CMPT 201'
  );
});

test('reorderSourceItems and insertDividerItem split files into Before/After subdecks', () => {
  const initial: StudySourceItem[] = [
    makeFileItem('f1', '01-Intro.pdf', 'Intro to OS and kernel mode.'),
    makeFileItem('f2', '02-Processes.pdf', 'Fork, exec, wait, and signals.'),
    makeFileItem('f3', '03-Threads.pdf', 'Pthreads, mutexes, and condition variables.'),
    makeFileItem('f4', '04-Memory.pdf', 'Virtual memory, paging, and TLB.'),
  ];

  // Default midpoint insertion places Midterm divider after 02-Processes.pdf
  const withDivider = insertDividerItem(initial, 'Midterm');
  assert.equal(withDivider.length, 5);
  assert.equal(withDivider[2].kind, 'divider');

  const segments = splitIntoSubdeckSegments(withDivider);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].title, 'Before Midterm');
  assert.deepEqual(
    segments[0].files.map((f) => f.doc.fileName),
    ['01-Intro.pdf', '02-Processes.pdf']
  );
  assert.equal(segments[1].title, 'After Midterm');
  assert.deepEqual(
    segments[1].files.map((f) => f.doc.fileName),
    ['03-Threads.pdf', '04-Memory.pdf']
  );

  // Drag 03-Threads.pdf (index 3) above the Midterm divider (to index 2)
  const reordered = reorderSourceItems(withDivider, 3, 2);
  const updatedSegments = splitIntoSubdeckSegments(reordered);
  assert.equal(updatedSegments.length, 2);
  assert.deepEqual(
    updatedSegments[0].files.map((f) => f.doc.fileName),
    ['01-Intro.pdf', '02-Processes.pdf', '03-Threads.pdf']
  );
  assert.deepEqual(
    updatedSegments[1].files.map((f) => f.doc.fileName),
    ['04-Memory.pdf']
  );
});

test('multiple dividers produce Before / Between / After subdecks and distribute counts evenly', () => {
  const items: StudySourceItem[] = [
    makeFileItem('f1', 'L1.pdf', 'L1'),
    { kind: 'divider', id: 'd1', label: 'Quiz 1' },
    makeFileItem('f2', 'L2.pdf', 'L2'),
    { kind: 'divider', id: 'd2', label: 'Midterm' },
    makeFileItem('f3', 'L3.pdf', 'L3'),
  ];

  const segments = splitIntoSubdeckSegments(items);
  assert.deepEqual(
    segments.map((s) => s.title),
    ['Before Quiz 1', 'Quiz 1 to Midterm', 'After Midterm']
  );

  const counts = distributeCountsAcrossSegments(20, 30, 3);
  assert.deepEqual(counts, [
    { cardCount: 7, quizCount: 10 },
    { cardCount: 7, quizCount: 10 },
    { cardCount: 6, quizCount: 10 },
  ]);
});
