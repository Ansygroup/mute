// A document's text is only worth extracting if the request carries it to the model.
// Measured 2026-12-15 on the free tier: the file was attached, the model had no tool to open it,
// And it answered "requires a PDF-reading tool, which isn't available on this tier".

import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceAttachments } from '../src/runtime/prompt.ts';
import { pdfText } from '../src/shared/pdf-text.ts';

test('a document carries its text into the request, and its refusal when there is none', () => {
  const attachments = workspaceAttachments(
    [
      {
        id: 'a',
        path: '/workspace/thread/contract.pdf',
        mimeType: 'application/pdf',
        workspaceFile: '/workspace/thread/contract.pdf',
        documentText: 'MUTE FIXTURE PDF: the reference code is QX-4417.',
      },
      {
        id: 'b',
        path: '/workspace/thread/scan.pdf',
        mimeType: 'application/pdf',
        documentTextError: 'This file has no text I can read.',
      },
      { id: 'c', path: '/workspace/thread/plain.txt', mimeType: 'text/plain' },
    ],
    new Set(),
  );
  assert.equal(attachments[0]?.text, 'MUTE FIXTURE PDF: the reference code is QX-4417.');
  assert.equal(attachments[1]?.textUnavailable, 'This file has no text I can read.');
  assert.equal(attachments[1]?.text, undefined);
  // A file the extraction did not touch says nothing about text at all.
  assert.equal(attachments[2]?.text, undefined);
  assert.equal(attachments[2]?.textUnavailable, undefined);
});

test('the extractor reads a real PDF, so the text above is the shape it produces', async () => {
  const text = 'MUTE FIXTURE PDF: the reference code is QX-4417.';
  const stream = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const extracted = await pdfText(new Uint8Array(Buffer.from(pdf, 'latin1')));
  assert.match(extracted, /QX-4417/);
});

test('the extraction the turn runs reads a real PDF and puts QX-4417 in the request body', async () => {
  const { documentTexts } = await import('../src/runtime/document-text.ts');
  const { workspaceAttachments } = await import('../src/runtime/prompt.ts');
  const text = 'MUTE FIXTURE PDF: the reference code is QX-4417.';
  const stream = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = Buffer.from(pdf, 'latin1');

  // The reader is the only thing a workspace or a container would have supplied; everything after
  // It is the code the turn runs. The stored type is the one that broke it: octet-stream.
  const found = await documentTexts(
    [
      {
        id: 'a',
        path: '/workspace/thread/b77276d2-fixture.pdf',
        mimeType: 'application/octet-stream',
      },
    ],
    async () => bytes,
  );
  const entry = found.get('/workspace/thread/b77276d2-fixture.pdf');
  assert.ok(entry?.text, `no text: ${JSON.stringify(entry)}`);

  const request = workspaceAttachments(
    [
      {
        id: 'a',
        path: '/workspace/thread/b77276d2-fixture.pdf',
        mimeType: 'application/octet-stream',
        documentText: entry!.text,
      },
    ],
    new Set(),
  );
  // The body the model receives, not the reply.
  assert.match(JSON.stringify(request), /QX-4417/);
});

test('a Word file reaches the request body the same way, stored as octet-stream', async () => {
  const { readFileSync } = await import('node:fs');
  const { documentTexts } = await import('../src/runtime/document-text.ts');
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/known.docx', import.meta.url)));
  const found = await documentTexts(
    [{ id: 'w', path: '/workspace/thread/notes', mimeType: 'application/octet-stream' }],
    async () => bytes,
  );
  const entry = found.get('/workspace/thread/notes');
  assert.ok(entry?.text, `no text: ${JSON.stringify(entry)}`);
  // The number only exists inside the Word package, so finding it in the body proves the read.
  assert.match(entry!.text!, /42,777/);

  const request = workspaceAttachments(
    [
      {
        id: 'w',
        path: '/workspace/thread/notes',
        mimeType: 'application/octet-stream',
        documentText: entry!.text,
      },
    ],
    new Set(),
  );
  assert.match(JSON.stringify(request), /42,777/);
});
