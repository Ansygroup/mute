// The label decides whether anything can open a file, so it is read from the file.
// Measured 2026-12-15: a PDF stored as application/octet-stream answered "This attachment is
// unavailable" to every reader that tried.

import assert from 'node:assert/strict';
import test from 'node:test';
import { sniffMimeType } from '../src/shared/file-type.ts';

const pdf = Buffer.from('%PDF-1.4\n%\u00e2\u00e3\n');
const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('rest of a zip')]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]);
const mp3 = Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1');

test('the bytes decide, whatever the client claimed', () => {
  assert.equal(sniffMimeType(pdf, 'upload', 'application/octet-stream'), 'application/pdf');
  assert.equal(sniffMimeType(pdf, 'upload', undefined), 'application/pdf');
  assert.equal(sniffMimeType(png, 'x', 'application/octet-stream'), 'image/png');
  assert.equal(sniffMimeType(jpeg, 'x', ''), 'image/jpeg');
  assert.equal(sniffMimeType(mp4, 'clip.mp4', 'application/octet-stream'), 'video/mp4');
  assert.equal(sniffMimeType(mp3, 'note.mp3', ''), 'audio/mpeg');
});

test('a zip is a Word file only when the name says so', () => {
  assert.equal(
    sniffMimeType(docx, 'letter.docx', 'application/octet-stream'),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.equal(sniffMimeType(docx, 'archive.zip', 'application/octet-stream'), 'application/zip');
});

test('a real type from the client is kept when the bytes do not settle it', () => {
  const text = Buffer.from('MUTE FIXTURE: nothing here has magic bytes.\n');
  assert.equal(sniffMimeType(text, 'note.txt', 'text/markdown'), 'text/markdown');
  // A generic claim falls back to the name, and an unknown name stays generic rather than guessed.
  assert.equal(sniffMimeType(text, 'note.txt', 'application/octet-stream'), 'text/plain');
  assert.equal(sniffMimeType(text, 'blob', 'application/octet-stream'), 'application/octet-stream');
  assert.equal(sniffMimeType(text, 'blob', undefined), 'application/octet-stream');
});
