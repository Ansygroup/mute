// A file attached as audio used to reach the model as a name and nothing else, unless that model
// Could listen to audio itself. A voice note was transcribed; an attached audio file was not.
// These tests measure what a real speech-to-text pass returns from real recordings, and check that
// The transcript is what the request carries.

import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { workspaceAttachments } from '../src/runtime/prompt.ts';

const bin = process.env.NOD_WHISPER_CPP_BIN;
const model = process.env.NOD_WHISPER_MODEL;

const recordings = [
  { name: 'en.wav', mimeType: 'audio/wav', language: 'en', letters: /[A-Za-z]/ },
  { name: 'ar.wav', mimeType: 'audio/wav', language: 'ar', letters: /\p{Script=Arabic}/u },
  { name: 'long-en.ogg', mimeType: 'audio/ogg', language: 'en', letters: /[A-Za-z]/ },
];

for (const recording of recordings) {
  test(`${recording.name} comes back as text in its own script`, async (t) => {
    if (!bin || !model) {
      t.diagnostic(`${recording.name}: no speech-to-text binary on this machine, not measured`);
      return;
    }
    const { createLocalVoiceProvider } = await import('../src/providers/local-voice/index.ts');
    const provider = createLocalVoiceProvider({ whisperBin: bin, whisperModel: model });
    const path = `tests/fixtures/audio/${recording.name}`;
    const bytes = readFileSync(path);
    const started = performance.now();
    const text = await provider.transcribe(
      { bytes, mimeType: recording.mimeType, name: recording.name },
      undefined,
      undefined,
      { language: recording.language },
    );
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

test('a transcript is what the request carries for that attachment', () => {
  const attachments = workspaceAttachments(
    [
      {
        id: 'a',
        path: '/workspace/thread/note.m4a',
        mimeType: 'audio/mp4',
        workspaceFile: '/workspace/thread/note.m4a',
        transcript: 'شغل العميل اتأخر أسبوع.',
      },
      { id: 'b', path: '/workspace/thread/quiet.m4a', mimeType: 'audio/mp4' },
    ],
    new Set(),
  );
  assert.equal(attachments[0]?.transcript, 'شغل العميل اتأخر أسبوع.');
  assert.equal(attachments[1]?.transcript, undefined);
  assert.equal(attachments[0]?.name, 'note.m4a');
});
