import assert from 'node:assert/strict';
import test from 'node:test';
import {
  modelDownloadBytes,
  modelDownloadDeadlineMs,
  modelDownloadPercent,
} from '../src/providers/local-voice/offline-stt.ts';

test('the download reports how far it is, and never past either end', () => {
  assert.equal(modelDownloadPercent(0, 0, 1000), 0);
  assert.equal(modelDownloadPercent(0, 500, 1000), 50);
  assert.equal(modelDownloadPercent(400, 100, 1000), 50);
  assert.equal(modelDownloadPercent(0, 1000, 1000), 100);
  assert.equal(modelDownloadPercent(1000, 0, 1000), 100);
  // A chunk that arrives past the pinned size cannot read as 140%.
  assert.equal(modelDownloadPercent(0, 1400, 1000), 100);
  // A file already on disk counts as done, so a resumed download starts where it left off.
  assert.equal(modelDownloadPercent(900, 0, 1000), 90);
  assert.equal(modelDownloadPercent(0, 0, 0), 0);
});

test('a slow connection finishes the first download inside its deadline', () => {
  // The measured failure this replaced: a five minute deadline on 160 MB is 0.53 MB/s, and a
  // connection under that lost the person's first sentence. Half a megabyte a second is the
  // floor the deadline is chosen for, with room to spare.
  const slowLinkBytesPerSecond = 0.5 * 1024 * 1024;
  const seconds = modelDownloadDeadlineMs / 1000;
  assert.ok(
    modelDownloadBytes < slowLinkBytesPerSecond * seconds,
    `${modelDownloadBytes} bytes do not fit in ${seconds} s at ${slowLinkBytesPerSecond} B/s`,
  );
  // And it stays a deadline: the decode's own timeout is what bounds a slow transcription.
  assert.ok(modelDownloadDeadlineMs >= 10 * 60_000);
});
