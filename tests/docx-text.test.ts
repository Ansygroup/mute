import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { docxText } from '../src/shared/docx-text.ts';

const known = new Uint8Array(readFileSync(new URL('./fixtures/known.docx', import.meta.url)));

test('docx text: the paragraphs come back as plain text, in order', async () => {
  assert.equal(
    (await docxText(known)).trim(),
    'Mute reads Word files: the number is 42,777.\nSecond paragraph stays second.',
  );
});

test('docx text: a file that is not Word is a named refusal, not decoded bytes', async () => {
  await assert.rejects(
    () => docxText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])),
    /not a Word document|cannot read this file as Word/i,
  );
});
