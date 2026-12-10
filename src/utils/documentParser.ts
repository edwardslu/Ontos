import JSZip from 'jszip';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_EXTRACTED_CHARS = 250_000;

export const ACCEPTED_DOCUMENT_EXTENSIONS =
  '.pdf,.pptx,.docx,.txt,.md,.csv,.json,.rtf';

export interface ParsedDocumentResult {
  fileName: string;
  format: 'PDF' | 'PPTX' | 'DOCX' | 'TEXT';
  unitLabel: string;
  unitCount: number;
  charCount: number;
  text: string;
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Extracts readable paragraph text from WordprocessingML (word/document.xml).
 * Pure string/regex implementation avoids external DTD resolution and runs in both browser and Node tests.
 */
export function extractTextFromDocxXml(xml: string): string[] {
  const paragraphs: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;

  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    const pInner = pMatch[1];
    const parts: string[] = [];
    let tMatch: RegExpExecArray | null;
    tRegex.lastIndex = 0;

    while ((tMatch = tRegex.exec(pInner)) !== null) {
      if (tMatch[1] !== undefined) {
        parts.push(decodeXmlEntities(tMatch[1]));
      } else if (tMatch[0].startsWith('<w:tab')) {
        parts.push('\t');
      } else if (tMatch[0].startsWith('<w:br')) {
        parts.push('\n');
      }
    }

    const line = parts.join('').replace(/[ \t]+/g, ' ').trim();
    if (line.length > 0) {
      paragraphs.push(line);
    }
  }
  return paragraphs;
}

/**
 * Extracts readable lines from DrawingML slide XML (ppt/slides/slideN.xml or notesSlideN.xml).
 */
export function extractTextFromPptxSlideXml(xml: string): string[] {
  const lines: string[] = [];
  const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g;

  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    const pInner = pMatch[1];
    const parts: string[] = [];
    let tMatch: RegExpExecArray | null;
    tRegex.lastIndex = 0;

    while ((tMatch = tRegex.exec(pInner)) !== null) {
      if (tMatch[1] !== undefined) {
        parts.push(decodeXmlEntities(tMatch[1]));
      } else {
        parts.push('\n');
      }
    }

    const line = parts.join('').replace(/[ \t]+/g, ' ').trim();
    if (line.length > 0) {
      lines.push(line);
    }
  }
  return lines;
}

export function stripBasicRtf(raw: string): string {
  return raw
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'[0-9a-fA-F]{2}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractDocxFromBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): Promise<ParsedDocumentResult> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error(`${fileName} does not appear to be a valid .docx archive (missing word/document.xml).`);
  }

  const sections: string[] = [];
  let totalChars = 0;

  const mainXml = await docFile.async('string');
  const mainParas = extractTextFromDocxXml(mainXml);
  for (const para of mainParas) {
    if (totalChars + para.length > MAX_EXTRACTED_CHARS) break;
    sections.push(para);
    totalChars += para.length + 1;
  }

  // Also capture footnotes or endnotes if present and budget remains
  const extraEntries = Object.keys(zip.files)
    .filter((name) => /^word\/(footnotes|endnotes)\.xml$/i.test(name))
    .sort();
  for (const entryName of extraEntries) {
    if (totalChars >= MAX_EXTRACTED_CHARS) break;
    const xml = await zip.file(entryName)!.async('string');
    const extras = extractTextFromDocxXml(xml);
    for (const para of extras) {
      if (totalChars + para.length > MAX_EXTRACTED_CHARS) break;
      sections.push(para);
      totalChars += para.length + 1;
    }
  }

  const text = sections.join('\n\n').trim();
  if (!text) {
    throw new Error(`No readable text found inside ${fileName}.`);
  }

  return {
    fileName,
    format: 'DOCX',
    unitLabel: 'paragraphs',
    unitCount: sections.length,
    charCount: text.length,
    text,
  };
}

export async function extractPptxFromBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): Promise<ParsedDocumentResult> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .map((name) => {
      const m = name.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
      return m ? { name, slideNumber: Number.parseInt(m[1], 10) } : null;
    })
    .filter((x): x is { name: string; slideNumber: number } => x !== null)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  if (slideEntries.length === 0) {
    throw new Error(`${fileName} does not contain readable PowerPoint slides (ppt/slides/slide*.xml).`);
  }

  const blocks: string[] = [];
  let totalChars = 0;

  for (const slide of slideEntries) {
    if (totalChars >= MAX_EXTRACTED_CHARS) break;
    const slideXml = await zip.file(slide.name)!.async('string');
    const slideLines = extractTextFromPptxSlideXml(slideXml);

    // Include matching speaker notes if present
    const notesPath = `ppt/notesSlides/notesSlide${slide.slideNumber}.xml`;
    let notesLines: string[] = [];
    if (zip.file(notesPath)) {
      const notesXml = await zip.file(notesPath)!.async('string');
      notesLines = extractTextFromPptxSlideXml(notesXml).filter(
        (line) => line !== String(slide.slideNumber)
      );
    }

    if (slideLines.length === 0 && notesLines.length === 0) continue;

    let block = `--- Slide ${slide.slideNumber} ---\n${slideLines.join('\n')}`;
    if (notesLines.length > 0) {
      block += `\n[Speaker Notes]\n${notesLines.join('\n')}`;
    }

    const remaining = MAX_EXTRACTED_CHARS - totalChars;
    const clipped = block.slice(0, remaining);
    blocks.push(clipped);
    totalChars += clipped.length + 2;
  }

  const text = blocks.join('\n\n').trim();
  if (!text) {
    throw new Error(`No extractable slide text found inside ${fileName}.`);
  }

  return {
    fileName,
    format: 'PPTX',
    unitLabel: 'slides',
    unitCount: slideEntries.length,
    charCount: text.length,
    text,
  };
}

export async function extractPdfFromBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): Promise<ParsedDocumentResult> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  if (workerModule?.default) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
  }

  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  const pages: string[] = [];
  let totalChars = 0;

  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      if (totalChars >= MAX_EXTRACTED_CHARS) break;
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter((s) => s.length > 0);
      const pageText = strings.join(' ').replace(/\s+/g, ' ').trim();
      if (pageText) {
        const block = `--- Page ${pageNum} ---\n${pageText}`;
        const clipped = block.slice(0, MAX_EXTRACTED_CHARS - totalChars);
        pages.push(clipped);
        totalChars += clipped.length + 2;
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  const text = pages.join('\n\n').trim();
  if (!text) {
    throw new Error(
      `No selectable text found in ${fileName}. Scanned image-only PDFs require OCR before import.`
    );
  }

  return {
    fileName,
    format: 'PDF',
    unitLabel: 'pages',
    unitCount: pdf.numPages,
    charCount: text.length,
    text,
  };
}

export async function extractDocumentFile(file: File): Promise<ParsedDocumentResult> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`${file.name} exceeds the 25 MB per-file upload limit.`);
  }

  const lower = file.name.toLowerCase();

  if (lower.endsWith('.doc') || lower.endsWith('.ppt')) {
    throw new Error(
      `${file.name} uses legacy binary Office format. Re-save as .docx, .pptx, or .pdf to import.`
    );
  }

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    const buf = await file.arrayBuffer();
    return extractPdfFromBuffer(buf, file.name);
  }

  if (
    lower.endsWith('.pptx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    const buf = await file.arrayBuffer();
    return extractPptxFromBuffer(buf, file.name);
  }

  if (
    lower.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const buf = await file.arrayBuffer();
    return extractDocxFromBuffer(buf, file.name);
  }

  if (lower.endsWith('.rtf')) {
    const raw = await file.text();
    const cleaned = stripBasicRtf(raw).slice(0, MAX_EXTRACTED_CHARS);
    return {
      fileName: file.name,
      format: 'TEXT',
      unitLabel: 'lines',
      unitCount: cleaned.split('\n').filter(Boolean).length,
      charCount: cleaned.length,
      text: cleaned,
    };
  }

  if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.json') ||
    file.type.startsWith('text/')
  ) {
    const raw = (await file.text()).slice(0, MAX_EXTRACTED_CHARS).trim();
    if (!raw) {
      throw new Error(`${file.name} is empty.`);
    }
    return {
      fileName: file.name,
      format: 'TEXT',
      unitLabel: 'lines',
      unitCount: raw.split('\n').filter(Boolean).length,
      charCount: raw.length,
      text: raw,
    };
  }

  throw new Error(
    `Unsupported file type for ${file.name}. Supported formats: PDF, PPTX, DOCX, TXT, MD, CSV, RTF, JSON.`
  );
}
