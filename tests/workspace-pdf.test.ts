import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pdfText } from '../src/shared/pdf-text.ts';

/*
 * The reader refused every file with a null byte in its first eight kilobytes.
 * A PDF is exactly that, so an attachment the owner actually sends could not be read.
 * The runtime already ships pdfjs for the web viewer, so the text comes out in process.
 */
const fixture = new URL('../scripts/fixtures/health-results-appointment.pdf', import.meta.url);

test('a PDF yields its text', async () => {
  const text = await pdfText(readFileSync(fixture));
  assert.ok(text.length > 40, `expected text, got ${text.length} characters`);
  assert.match(text, /[A-Za-z]{3,}/);
});

test('a file that is not a PDF is refused, not guessed at', async () => {
  await assert.rejects(() => pdfText(new TextEncoder().encode('not a pdf at all')), /PDF/);
});
