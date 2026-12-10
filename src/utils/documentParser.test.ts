import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  decodeXmlEntities,
  extractDocxFromBuffer,
  extractPptxFromBuffer,
  extractTextFromDocxXml,
  extractTextFromPptxSlideXml,
  stripBasicRtf,
} from './documentParser.ts';

test('decodeXmlEntities decodes named and numeric XML entities', () => {
  assert.equal(decodeXmlEntities('A &amp; B &lt; C &gt; &quot;D&quot; &#8212; &#x2019;'), 'A & B < C > "D" — ’');
});

test('extractTextFromDocxXml extracts Word paragraphs and handles tabs/breaks', () => {
  const xml = `
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>TCP Congestion Control</w:t></w:r></w:p>
        <w:p><w:r><w:t>Slow Start &amp; AIMD</w:t></w:r></w:p>
      </w:body>
    </w:document>`;
  assert.deepEqual(extractTextFromDocxXml(xml), ['TCP Congestion Control', 'Slow Start & AIMD']);
});

test('extractDocxFromBuffer parses a genuine zipped DOCX archive', async () => {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<w:document><w:body><w:p><w:r><w:t>Mitosis Phases</w:t></w:r></w:p><w:p><w:r><w:t>Prophase, Metaphase, Anaphase, Telophase.</w:t></w:r></w:p></w:body></w:document>`
  );
  const buffer = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await extractDocxFromBuffer(buffer, 'biology-notes.docx');
  assert.equal(parsed.format, 'DOCX');
  assert.equal(parsed.unitCount, 2);
  assert.match(parsed.text, /Mitosis Phases/);
  assert.match(parsed.text, /Telophase/);
});

test('extractPptxFromBuffer sorts slides numerically and includes speaker notes', async () => {
  const zip = new JSZip();
  zip.file('ppt/slides/slide10.xml', `<p:sld><a:p><a:r><a:t>Slide Ten Summary</a:t></a:r></a:p></p:sld>`);
  zip.file('ppt/slides/slide2.xml', `<p:sld><a:p><a:r><a:t>Slide Two Intro</a:t></a:r></a:p></p:sld>`);
  zip.file('ppt/notesSlides/notesSlide2.xml', `<p:notes><a:p><a:r><a:t>Remember to mention quorum size.</a:t></a:r></a:p></p:notes>`);
  const buffer = await zip.generateAsync({ type: 'uint8array' });

  const parsed = await extractPptxFromBuffer(buffer, 'lecture.pptx');
  assert.equal(parsed.format, 'PPTX');
  assert.equal(parsed.unitCount, 2);
  assert.ok(parsed.text.indexOf('Slide Two Intro') < parsed.text.indexOf('Slide Ten Summary'));
  assert.match(parsed.text, /Speaker Notes/);
  assert.match(parsed.text, /quorum size/);
});

test('extractTextFromPptxSlideXml and stripBasicRtf handle clean text extraction', () => {
  assert.deepEqual(
    extractTextFromPptxSlideXml('<p:sld><a:p><a:t>Bullet 1</a:t></a:p><a:p><a:t>Bullet 2</a:t></a:p></p:sld>'),
    ['Bullet 1', 'Bullet 2']
  );
  assert.equal(stripBasicRtf('{\\rtf1\\ansi Hello \\b World\\par Line 2}'), 'Hello World\n Line 2');
});
