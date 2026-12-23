// The voice must not depend on one particular runtime being installed. The
// Native runtime is the fast path; when it is not there, the same model runs on
// WebAssembly that already ships with the model client, and the reply is still
// Spoken instead of failing or falling back to a paid voice.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

// Set before the runtime is chosen, which happens once per process.
process.env.MUTE_ONNX_RUNTIME = 'wasm';

test('the voice speaks on the fallback runtime when the native one is absent', async (t) => {
  const directory = process.env.LOCAL_VOICE_DIR ?? '/tmp/voicemodels';
  if (!existsSync(`${directory}/speech.onnx`)) t.diagnostic('models download on first use');
  const { createLocalVoice } = await import('../src/providers/local-tts/index.ts');
  const { onnxRuntime } = await import('../src/providers/local-tts/runtime.ts');
  assert.equal((await onnxRuntime()).name, 'wasm');
  const voice = createLocalVoice({ directory });
  t.after(() => voice.close());
  const audio = await voice.synthesize('مرحبا');
  assert.equal(audio.bytes.toString('latin1', 0, 4), 'RIFF');
  assert.ok(audio.bytes.length > 44, `the reply carries samples, ${audio.bytes.length} bytes`);
});
