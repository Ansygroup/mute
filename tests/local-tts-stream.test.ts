// What a player actually sees: the first sound over the HTTP route, not the
// Provider's own timing. A reply that is only playable once the whole clip is
// Made throws away the head start the sentence-by-sentence voice buys.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import Fastify from 'fastify';
import { createLocalVoice } from '../src/providers/local-tts/index.ts';
import { registerSpeechSettings } from '../src/server/speech-settings.ts';
import type { SpeechService } from '../src/server/speech.ts';

const directory = process.env.LOCAL_VOICE_DIR ?? '/tmp/voicemodels';

test('the preview route starts sending audio before the clip is finished', async (t) => {
  if (!existsSync(`${directory}/speech.onnx`)) {
    t.skip('the voice models are not on this machine');
    return;
  }
  const voice = createLocalVoice({ directory });
  const speech = {
    configured: true,
    transcriptionConfigured: false,
    voices: voice.voices,
    defaultVoice: voice.defaultVoice,
    refreshVoices: async () => {},
    synthesize: (text: string, signal?: AbortSignal) => voice.synthesize(text, signal),
    synthesizeStream: (text: string, signal?: AbortSignal) => voice.synthesizeStream(text, signal),
  } as unknown as SpeechService;
  const app = Fastify({ logger: false });
  registerSpeechSettings(app, {
    speech,
    preferences: { get: async () => ({ speechVoice: voice.defaultVoice }) } as never,
    local: voice,
  });
  t.after(() => app.close());
  await app.listen({ port: 0, host: '127.0.0.1' });
  // A player waits for the voice to be ready once per process, not per reply.
  await voice.prepare();
  const address = app.server.address();
  assert.ok(address && typeof address === 'object');
  const started = performance.now();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/speech/preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ voice: voice.defaultVoice, locale: 'ar' }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  const reader = response.body!.getReader();
  const first = await reader.read();
  const firstByteMs = Math.round(performance.now() - started);
  let bytes = first.value?.length ?? 0;
  assert.ok(bytes > 44, 'the first read carries a WAV header and samples');
  assert.equal(Buffer.from(first.value!).toString('latin1', 0, 4), 'RIFF');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value?.length ?? 0;
  }
  const totalMs = Math.round(performance.now() - started);
  // The header and the first sentence are out while the second is still being
  // Synthesized, so the player starts on a clip that is not finished yet.
  assert.ok(
    firstByteMs < totalMs,
    `the first byte (${firstByteMs} ms) should arrive before the end (${totalMs} ms)`,
  );
  assert.ok(bytes > 48000, `a full preview arrived, ${bytes} bytes`);
  console.log(
    `preview route: first audio ${firstByteMs} ms, whole clip ${totalMs} ms, ${bytes} bytes`,
  );
});

test('a spoken reply is made while it plays', async (t) => {
  if (!existsSync(`${directory}/speech.onnx`)) {
    t.skip('the voice models are not on this machine');
    return;
  }
  const voice = createLocalVoice({ directory });
  const speech = {
    configured: true,
    transcriptionConfigured: false,
    voices: voice.voices,
    defaultVoice: voice.defaultVoice,
    refreshVoices: async () => {},
    synthesize: (text: string, signal?: AbortSignal) => voice.synthesize(text, signal),
    synthesizeStream: (text: string, signal?: AbortSignal) => voice.synthesizeStream(text, signal),
  } as unknown as SpeechService;
  const app = Fastify({ logger: false });
  registerSpeechSettings(app, {
    speech,
    preferences: { get: async () => ({ speechVoice: voice.defaultVoice }) } as never,
    local: voice,
    replyText: async (artifactId) =>
      artifactId === 'spoken'
        ? 'تم إرسال التقرير إلى الفريق. وسأجهز لك ملخصًا قصيرًا عن الاجتماع.'
        : null,
  });
  t.after(() => app.close());
  await app.listen({ port: 0, host: '127.0.0.1' });
  await voice.prepare();
  const address = app.server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const missing = await fetch(`${base}/api/speech/reply/unknown`);
  assert.equal(missing.status, 404);
  const started = performance.now();
  const response = await fetch(`${base}/api/speech/reply/spoken`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  const reader = response.body!.getReader();
  const first = await reader.read();
  const firstByteMs = Math.round(performance.now() - started);
  assert.equal(Buffer.from(first.value!).toString('latin1', 0, 4), 'RIFF');
  let bytes = first.value?.length ?? 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value?.length ?? 0;
  }
  const totalMs = Math.round(performance.now() - started);
  assert.ok(firstByteMs < totalMs, `first byte ${firstByteMs} ms of ${totalMs} ms`);
  console.log(
    `reply route: first audio ${firstByteMs} ms, whole reply ${totalMs} ms, ${bytes} bytes`,
  );
});
