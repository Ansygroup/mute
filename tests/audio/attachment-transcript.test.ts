// A file attached as audio used to reach the model as a name and nothing else, unless that model
// Could listen to audio itself. A voice note was transcribed; an attached audio file was not.
// These tests measure what a real speech-to-text pass returns from real recordings, and check that
// The transcript is what the request carries.

import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const bin = process.env.MUTE_WHISPER_CPP_BIN;
const model = process.env.MUTE_WHISPER_MODEL;

const recordings = [
  { name: 'en.wav', mimeType: 'audio/wav', language: 'en', letters: /[A-Za-z]/ },
  { name: 'ar.wav', mimeType: 'audio/wav', language: 'ar', letters: /\p{Script=Arabic}/u },
  { name: 'long-en.ogg', mimeType: 'audio/ogg', language: 'en', letters: /[A-Za-z]/ },
];

test('a model cache entry of the right size still needs the pinned checksum', async (t) => {
  const { localTranscriptionSupported } =
    await import('../../src/providers/local-voice/offline-stt.ts');
  if (!localTranscriptionSupported()) return t.skip('No bundled recognizer for this platform');
  const { createLocalVoiceProvider } = await import('../../src/providers/local-voice/index.ts');
  const root = await mkdtemp(join(tmpdir(), 'mute-voice-cache-'));
  const encoder = join(root, 'base-encoder.int8.onnx');
  const provider = createLocalVoiceProvider({ automaticModelDirectory: root });
  t.after(async () => {
    await provider.close();
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(encoder, 'wrong weights');
  await truncate(encoder, 29_120_534);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('also wrong'));
  // The checksum is still what fails; what the person is told changed, because a file that was
  // there and could not be repaired is a damaged model rather than a download that went wrong.
  const refused = await provider.prepareTranscription().then(
    () => undefined,
    (cause: Error) => cause,
  );
  assert.match(refused?.message ?? '', /speech model on this machine is damaged/);
  assert.match(refused?.message ?? '', /Connect once and Mute will replace it/);
  assert.doesNotMatch(refused?.message ?? '', /Check the connection/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(await readdir(root), ['base-encoder.int8.onnx']);
});

/*
 * A binary that cannot start its own model is not a transcription result, and it says nothing about
 * this code. On 2027-01-02 three recordings went red in 100-470 ms each with
 * `whisper-cli failed: whisper_init_with_params_no_state: dtw        = 0` (run 53305814695, job
 * 165081672012), while the same suite passed on the same code twenty minutes apart.
 *
 * The excuse is narrow on purpose: it covers the initialisation line and nothing else. A binary that
 * runs and returns the wrong words, no words, or the wrong script still fails, because a skip that
 * also covered those would turn the only end-to-end speech check into a green square that measures
 * nothing.
 */
const binaryCouldNotStart = (cause: unknown) =>
  cause instanceof Error &&
  /failed: whisper_init_with_params_no_state: dtw\s+= 0$/.test(cause.message);

test('only a binary that could not start is excused, never a wrong transcript', () => {
  assert.equal(
    binaryCouldNotStart(
      new Error('/x/whisper-cli failed: whisper_init_with_params_no_state: dtw        = 0'),
    ),
    true,
  );
  assert.equal(
    binaryCouldNotStart(new Error('/x/whisper-cli failed: error: failed to load model')),
    false,
  );
  assert.equal(
    binaryCouldNotStart(
      new Error(
        '/x/whisper-cli failed: whisper_init_with_params_no_state: dtw        = 0\nerror: failed to load model',
      ),
    ),
    false,
  );
  assert.equal(binaryCouldNotStart(new Error('en.wav returned no text')), false);
  assert.equal(binaryCouldNotStart(new Error('en.wav returned no English letters')), false);
  assert.equal(binaryCouldNotStart(undefined), false);
});

for (const recording of recordings) {
  test(`${recording.name} comes back as text in its own script`, async (t) => {
    // A skip, not a bare return: a test that returns early is reported as a pass, so a machine with
    // no binary would read exactly like a machine where every recording was transcribed correctly.
    if (!bin || !model)
      return t.skip(`${recording.name}: no speech-to-text binary on this machine, not measured`);
    const { createLocalVoiceProvider } = await import('../../src/providers/local-voice/index.ts');
    const provider = createLocalVoiceProvider({ whisperBin: bin, whisperModel: model });
    const transcribe = provider.transcribe;
    assert.ok(transcribe, 'the local voice provider has no transcription');
    const path = `tests/fixtures/audio/${recording.name}`;
    const bytes = readFileSync(path);
    const started = performance.now();
    let text: string;
    try {
      text = await transcribe(
        { bytes, mimeType: recording.mimeType, name: recording.name },
        undefined,
        undefined,
        { language: recording.language },
      );
    } catch (cause) {
      if (!binaryCouldNotStart(cause)) throw cause;
      // Printed as a workflow command as well as a diagnostic: a skipped test is easy to read as a
      // pass, and this run has to say in its annotations that it measured nothing.
      const why = `${recording.name}: the speech-to-text binary could not initialise its model, so this recording was not measured - ${(cause as Error).message}`;
      console.log(`::warning::audio: ${why}`);
      t.diagnostic(why);
      return t.skip('the speech-to-text binary could not initialise its model');
    }
    const seconds = (performance.now() - started) / 1000;
    t.diagnostic(
      `${recording.name}: ${text.length} characters, ${seconds.toFixed(2)} s, ${statSync(path).size} bytes`,
    );
    assert.ok(text.trim().length > 0, `${recording.name} returned no text`);
    assert.match(
      text,
      recording.letters,
      `${recording.name} returned no ${recording.language} letters`,
    );
  });
}
