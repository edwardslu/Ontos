import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInlineViewerUrl,
  extractPreviewUnits,
  formatSourceCitation,
  isBrowserInlineRenderable,
  resolveInlineMimeType,
  resolveItemCitation,
} from './sourceCitations.ts';
import type { DeckSourceFileRef } from '../types/quizzedlet.ts';

test('formatSourceCitation builds clean file + page/slide + section strings', () => {
  assert.equal(
    formatSourceCitation({
      fileId: 'f1',
      fileName: '03-Signals-c.pdf',
      pageOrSlideNumber: 14,
    }),
    '03-Signals-c.pdf · Page 14'
  );

  assert.equal(
    formatSourceCitation({
      fileId: 'f2',
      fileName: 'Week04-Memory.pptx',
      pageOrSlideNumber: 8,
      sectionLabel: 'TLB Misses',
    }),
    'Week04-Memory.pptx · Slide 8 · TLB Misses'
  );

  assert.equal(
    formatSourceCitation({
      fileId: 'f3',
      fileName: '02-Processes.md',
      sectionLabel: 'Fork & Exec',
    }),
    '02-Processes.md · Fork & Exec'
  );
});

test('isBrowserInlineRenderable and buildInlineViewerUrl distinguish PDF/text from PPTX/DOCX', () => {
  assert.equal(isBrowserInlineRenderable('03-Signals-c.pdf', 'application/pdf'), true);
  assert.equal(isBrowserInlineRenderable('notes.md', 'text/markdown'), true);
  assert.equal(isBrowserInlineRenderable('diagram.png', 'image/png'), true);
  assert.equal(isBrowserInlineRenderable('slides.pptx'), false);
  assert.equal(isBrowserInlineRenderable('handout.docx'), false);

  assert.equal(resolveInlineMimeType('notes.md', ''), 'text/plain;charset=utf-8');
  assert.equal(resolveInlineMimeType('lecture.pdf', ''), 'application/pdf');

  assert.equal(
    buildInlineViewerUrl(
      'blob:https://app.local/1234',
      { fileId: 'f1', fileName: '03-Signals-c.pdf', pageOrSlideNumber: 14 },
      '03-Signals-c.pdf',
      'application/pdf'
    ),
    'blob:https://app.local/1234#page=14'
  );

  assert.equal(
    buildInlineViewerUrl(
      'blob:https://app.local/5678',
      { fileId: 'f2', fileName: 'notes.md', pageOrSlideNumber: 2 },
      'notes.md',
      'text/plain;charset=utf-8'
    ),
    'blob:https://app.local/5678'
  );
});

test('resolveItemCitation matches uploaded fileId/fileName and clamps invalid page numbers', () => {
  const files: DeckSourceFileRef[] = [
    {
      fileId: 'file-sig',
      fileName: '03-Signals-c.pdf',
      format: 'PDF',
      mimeType: 'application/pdf',
      unitLabel: 'pages',
      unitCount: 19,
    },
    {
      fileId: 'file-sched',
      fileName: '04-Scheduling.pptx',
      format: 'PPTX',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      unitLabel: 'slides',
      unitCount: 25,
    },
  ];

  const byName = resolveItemCitation(
    { fileName: '04-Scheduling.pptx', pageOrSlideNumber: 12, sectionLabel: 'MLFQ' },
    files
  );
  assert.equal(byName?.fileId, 'file-sched');
  assert.equal(byName?.pageOrSlideNumber, 12);
  assert.equal(byName?.unitType, 'slide');

  const clamped = resolveItemCitation(
    { fileId: 'file-sig', pageOrSlideNumber: 99 },
    files
  );
  assert.equal(clamped?.fileId, 'file-sig');
  assert.equal(clamped?.pageOrSlideNumber, 19);

  // Falls back cleanly to primary source file when model omits source metadata
  const fallback = resolveItemCitation(undefined, files);
  assert.equal(fallback?.fileId, 'file-sig');
  assert.equal(fallback?.fileName, '03-Signals-c.pdf');
});

test('extractPreviewUnits splits Slide/Page markers and highlights target unit', () => {
  const text = `--- Slide 1 ---
Introduction to Scheduling
--- Slide 2 ---
Round Robin and Quantum Selection
--- Slide 3 ---
Multi-Level Feedback Queue`;

  const units = extractPreviewUnits(text, {
    fileId: 'f-pptx',
    fileName: '04-Scheduling.pptx',
    pageOrSlideNumber: 2,
    unitType: 'slide',
  });

  assert.equal(units.length, 3);
  assert.equal(units[0].isTarget, false);
  assert.equal(units[1].label, 'Slide 2');
  assert.equal(units[1].isTarget, true);
  assert.ok(units[1].content.includes('Round Robin'));
});
