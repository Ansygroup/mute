// Measured 2026-12-16, through the app on the free tier with a 623-byte PDF and a Word file: both
// Replies said the file needs a provider key. The extraction needs none - it is local, and
// tests/document-text-request.test.ts reads a real PDF with it - so the file was lost on the way in.
// The document reader asked the store for an image, the store refused a PDF as "unavailable", and
// The workspace copy it fell back to had been skipped because no workspace was running.
//
// Two of these assert the source because the behaviour they guard is a string: the kind passed to
// One call, and the sentence a model is told to say. The third runs the real function.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { workspaceAttachments } from '../src/runtime/prompt.ts';

const runtime = readFileSync(new URL('../src/runtime/index.ts', import.meta.url), 'utf8');
const prompt = readFileSync(new URL('../src/runtime/prompt.ts', import.meta.url), 'utf8');
const documents = runtime.slice(runtime.indexOf('const documents = (attachments'));

test('a document asks the store for an application type, not for an image', () => {
  const call = documents.slice(0, documents.indexOf('return dependencies.workspace.readArtifact'));
  assert.match(
    call,
    /readAttachment\([\s\S]{0,800}?'application\/'/,
    'the document reader must pass the application kind, or the store refuses a PDF as unavailable',
  );
});

test('the prompt names a key only when a key is what is missing', () => {
  assert.match(prompt, /only when a key is what would have answered it/);
  assert.doesNotMatch(
    prompt,
    /then say once, plainly, that this needs a provider key in Settings/,
    'the old sentence told the model to blame a key for anything it could not do',
  );
});

test('a document that could not be read is carried as its own refusal', () => {
  const attachments = workspaceAttachments(
    [
      {
        id: 'a',
        path: '/workspace/thread/contract.pdf',
        mimeType: 'application/pdf',
        documentTextError: 'This attachment is unavailable.',
      },
    ],
    new Set(),
  );
  assert.equal(attachments[0]?.textUnavailable, 'This attachment is unavailable.');
});

test('the extracted text lands on the field the request builder reads', () => {
  const merge = runtime.slice(
    runtime.indexOf('const found = extracted.get(attachment.path)'),
    runtime.indexOf('const requestContext = compact'),
  );
  assert.match(merge, /documentText: found\.text/, 'the extractor answers with text');
  assert.match(
    merge,
    /documentTextError: found\.error/,
    'and the attachment carries documentTextError, which is the name prompt.ts reads',
  );
});
