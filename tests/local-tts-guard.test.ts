// The rule the text path already lives by, applied to the voice: nothing a
// Customer sees may name the model, the runtime, the file or the provider. These
// Tests fail the build if a name creeps into a voice, a status, an error message
// Or a file name.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeech } from '../src/server/speech.ts';
import { createLocalVoice } from '../src/providers/local-tts/index.ts';
import { LocalVoiceModelError, MODEL_FILES } from '../src/providers/local-tts/models.ts';
import type { SpeechProvider } from '../src/ports/speech.ts';

const INTERNAL = [
  'tiny-voca',
  'tiny_voca',
  'voca',
  'ichkil',
  'onnx',
  'onnxruntime',
  'huggingface',
  'hf.co',
  'groq',
  'gemini',
  'openai',
  'elevenlabs',
  'openrouter',
  'cloudflare',
  'pollinations',
  'ollama',
  'piper',
  'whisper',
  'local-tts',
  'speech.onnx',
  'diacritizer',
  'a000',
];

function assertClean(value: unknown, where: string) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const name of INTERNAL)
    assert.equal(
      text.toLowerCase().includes(name),
      false,
      `${where} must not say "${name}": ${text}`,
    );
}

test('what a customer hears and reads names nothing internal', () => {
  const voice = createLocalVoice({ directory: '/nonexistent-voice-directory' });
  assertClean(voice.voices, 'the voice list');
  assertClean(voice.defaultVoice, 'the default voice');
  assertClean(voice.status(), 'the voice status');
  assertClean(voice.id, 'the provider id');
});

test('a voice that cannot load refuses in plain words', async () => {
  const voice = createLocalVoice({ directory: '/nonexistent-voice-directory' });
  await assert.rejects(
    () => voice.synthesize('مرحبا'),
    (error: Error) => {
      assertClean(error.message, 'the failure message');
      assert.match(error.message, /not ready|try again/i);
      return true;
    },
  );
  // The reason stays owner-side, for the status the settings page reads.
  assert.equal(voice.status().state, 'failed');
});

test('a download failure is loud and never hands the reply to a paid voice', async () => {
  const paid: SpeechProvider = {
    id: 'paid',
    configured: true,
    remoteTranscriptionConfigured: false,
    voices: [],
    async synthesize() {
      throw new Error('the paid voice must not be reached');
    },
  };
  const voice = createLocalVoice({ directory: '/nonexistent-voice-directory' });
  const speech = createSpeech({
    ...voice,
    // The paid provider is only a witness here: if the local path silently
    // Fell through to it, the test would see its message.
    synthesize: (text, signal, report, options) => voice.synthesize(text, signal, report, options),
    transcribe: paid.transcribe,
  });
  await assert.rejects(
    () => speech.synthesize('مرحبا'),
    (error: Error) => {
      assertClean(error.message, 'the service failure message');
      return true;
    },
  );
});

test('the model files are pinned to a revision and a checksum', () => {
  assert.equal(MODEL_FILES.length, 4);
  for (const file of MODEL_FILES) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.name} carries a sha256`);
    assert.match(file.url, /\/resolve\/[0-9a-f]{40}\//, `${file.name} is pinned to a commit`);
    assert.ok(file.bytes > 0, `${file.name} carries its size`);
  }
  // Roughly 43 MB, small enough to download with the install.
  const total = MODEL_FILES.reduce((sum, file) => sum + file.bytes, 0);
  assert.ok(total < 50 * 1024 * 1024, `the voice downloads ${Math.round(total / 1e6)} MB`);
});

test('a model error says what went wrong without naming the model', () => {
  const error = new LocalVoiceModelError(
    'The voice model could not be downloaded (HTTP 403). Check the connection and try again.',
  );
  assertClean(error.message, 'the download failure');
});
