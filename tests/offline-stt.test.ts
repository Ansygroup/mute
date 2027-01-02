import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decodeThreads,
  decodeTokensPerSecond,
  modelDownloadBytes,
  modelDownloadDeadlineMs,
  modelDownloadPercent,
  modelFailureMessage,
  modelStorageMessage,
  streamOptions,
  sweepStaleDownloads,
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

test('a disk that cannot hold the model is not reported as a connection problem', () => {
  assert.match(modelStorageMessage('ENOSPC') ?? '', /disk is full/);
  for (const code of ['EACCES', 'EPERM', 'EROFS']) {
    const message = modelStorageMessage(code) ?? '';
    assert.match(message, /cannot be written to/);
    assert.doesNotMatch(message, /connection/, `${code} sends the person to their network`);
  }
  // Everything else keeps the download's own explanation.
  assert.equal(modelStorageMessage('ENOENT'), undefined);
  assert.equal(modelStorageMessage('ETIMEDOUT'), undefined);
  assert.equal(modelStorageMessage(undefined), undefined);
});

test('a staging directory left by a killed download is swept at the next start', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-staging-'));
  await mkdir(join(directory, '.download-a1b2c3'), { recursive: true });
  await mkdir(join(directory, '.download-d4e5f6'), { recursive: true });
  await writeFile(join(directory, 'base-tokens.txt'), 'kept');
  assert.equal(await sweepStaleDownloads(directory), 2);
  assert.deepEqual((await readdir(directory)).sort(), ['base-tokens.txt']);
  // A folder that does not exist yet is not a failure: the model is fetched there later.
  assert.equal(await sweepStaleDownloads(join(directory, 'missing')), 0);
});

test('a damaged model is named as damaged, not as a connection the person got wrong', () => {
  const damaged = modelFailureMessage({ damaged: true });
  assert.match(damaged, /speech model on this machine is damaged/);
  assert.match(damaged, /Connect once and Mute will replace it/);
  assert.match(damaged, /press the voice control again/);
  assert.doesNotMatch(damaged, /Check the connection/, 'the damage is not the person mistake');

  // A first download that never arrived is still a connection, and still says which error.
  const offline = modelFailureMessage({ damaged: false, detail: ' fetch failed' });
  assert.match(offline, /fetch failed/);
  assert.match(offline, /Check the connection/);

  // A disk that cannot hold the replacement is the disk sentence, not the model one.
  assert.match(modelFailureMessage({ code: 'ENOSPC', damaged: true }), /disk is full/);
  assert.equal(
    modelFailureMessage({ code: 'MODULE_NOT_FOUND', damaged: true }),
    'On-device transcription is not included in this build.',
  );
});

test('the decoder uses the machine it is on, without taking every core', () => {
  // One core keeps one: the decoder may not starve the loop that has to hear the next word.
  assert.equal(decodeThreads(1), 1);
  assert.equal(decodeThreads(2), 1);
  assert.equal(decodeThreads(3), 2);
  // A four-core laptop gives three and keeps one for the loop.
  assert.equal(decodeThreads(4), 3);
  // Past four threads CPU inference stops paying, so the cap holds however large the machine.
  assert.equal(decodeThreads(8), 4);
  assert.equal(decodeThreads(64), 4);
  // An override wins over both rules, and is still never zero or fractional.
  assert.equal(decodeThreads(64, 2), 2);
  assert.equal(decodeThreads(1, 6), 6);
  assert.equal(decodeThreads(8, 0), 1);
  assert.equal(decodeThreads(8, 2.7), 2);
  assert.equal(decodeThreads(8, Number.NaN), 4);
});

test('a short turn is not cut off by the decoder token budget', () => {
  // The measured failure: at sherpa's default of six tokens a second, a 0.6 s turn got three
  // tokens and came back "and light up" where the words were "and light up to that", and a
  // 0.9 s turn lost its last word and its full stop. The rate has to leave a short turn enough
  // room for a whole short sentence.
  const shortTurnSeconds = 0.6;
  assert.ok(
    decodeTokensPerSecond * shortTurnSeconds >= 8,
    `${decodeTokensPerSecond * shortTurnSeconds} tokens is not enough for a 0.6 s turn`,
  );
  const options = streamOptions();
  assert.equal(options.max_tokens_per_second, String(decodeTokensPerSecond));
  assert.equal(options.max_context_tokens, '224');
  // A language is set only when one is asked for, and never as "auto".
  assert.equal(options.language, undefined);
  assert.equal(streamOptions('auto').language, undefined);
  assert.equal(streamOptions('AR').language, 'ar');
  assert.equal(streamOptions('ar-EG').language, 'ar');
});

/*
 * Whether the model is on disk, asked the way the voice status asks it: by size, cheaply, and with
 * the third answer kept for a disk that did not say. The files are the pinned three, so a folder
 * holding a file of the right name and the wrong size is not the model.
 */
test('the model on disk is present, missing, or a state the disk did not give', async () => {
  const { transcriptionModelOnDisk, modelOnDiskCacheMs } =
    await import('../src/providers/local-voice/offline-stt.ts');
  const directory = await mkdtemp(join(tmpdir(), 'on-disk-'));
  assert.equal(
    await transcriptionModelOnDisk(directory),
    'missing',
    'an empty folder is not fetched',
  );

  // A file of the wrong size is not the model either: a truncated download must not read as present.
  await writeFile(join(directory, 'base-encoder.int8.onnx'), 'short');
  assert.equal(
    await transcriptionModelOnDisk(directory, Date.now() + modelOnDiskCacheMs + 1),
    'missing',
  );

  // A folder that cannot be read is its own answer, not "missing": nothing was learned about it.
  const unreadable = join(directory, 'base-decoder.int8.onnx');
  await mkdir(unreadable, { recursive: true });
  assert.equal(
    await transcriptionModelOnDisk(directory, Date.now() + 2 * (modelOnDiskCacheMs + 1)),
    'missing',
    'a directory where a file belongs is not the model',
  );

  // The cache is what keeps a one-second poll off the disk, and it is keyed by folder.
  const other = await mkdtemp(join(tmpdir(), 'on-disk-'));
  assert.equal(await transcriptionModelOnDisk(other), 'missing');
});
