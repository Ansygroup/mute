import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeech } from '../src/server/speech.ts';
import type { SpeechProvider } from '../src/ports/speech.ts';

// A required member on a type can still be `undefined` at runtime, so the property the prepare
// guard reads is asserted as a boolean on the composed provider rather than trusted from the type.

const provider = (remote: boolean): SpeechProvider => ({
  id: 'synthetic-cloud',
  configured: true,
  transcriptionConfigured: true,
  remoteTranscriptionConfigured: remote,
  synthesize: async () => ({
    bytes: Buffer.alloc(0),
    mimeType: 'audio/wav',
    fileName: 'silence.wav',
  }),
  transcribe: async () => 'heard',
});

test('a cloud provider answers remote transcription as true, not as an absent field', () => {
  const speech = createSpeech(provider(true));
  assert.equal(speech.remoteTranscriptionConfigured, true);
  assert.equal(typeof speech.remoteTranscriptionConfigured, 'boolean');
});

test('an adapter with no remote transcriber answers false, which is a boolean and not undefined', () => {
  const speech = createSpeech(provider(false));
  assert.equal(speech.remoteTranscriptionConfigured, false);
  assert.equal(typeof speech.remoteTranscriptionConfigured, 'boolean');
});
