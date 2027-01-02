// What a player actually sees: the first sound over the HTTP route, not the
// Provider's own timing. A reply that is only playable once the whole clip is
// Made throws away the head start the sentence-by-sentence voice buys.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { createLocalVoice } from '../src/providers/local-tts/index.ts';
import { registerSpeechSettings } from '../src/server/speech-settings.ts';
import type { SpeechService } from '../src/server/speech.ts';

const directory = process.env.LOCAL_VOICE_DIR ?? '/tmp/voicemodels';

test('the preview route starts sending audio before the clip is finished', async (t) => {
  // The model downloads and verifies on first use, the same path an install
  // Takes, so this check runs on a fresh machine instead of skipping there.
  const voice = createLocalVoice({ directory });
  const speech = {
    configured: true,
    transcriptionConfigured: false,
    remoteTranscriptionConfigured: false,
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
  const firstByteAt = performance.now() - started;
  const firstByteMs = Math.round(firstByteAt);
  let bytes = first.value?.length ?? 0;
  assert.ok(bytes > 44, 'the first read carries a WAV header and samples');
  assert.equal(Buffer.from(first.value!).toString('latin1', 0, 4), 'RIFF');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value?.length ?? 0;
  }
  const totalAt = performance.now() - started;
  const totalMs = Math.round(totalAt);
  /* The header and the first sentence are out while the second is still being synthesized, so the
     player starts on a clip that is not finished yet. Both instants are compared at full
     resolution, because rounding them to whole milliseconds made a correct stream fail when both
     landed in the same millisecond. */
  assert.ok(
    firstByteAt < totalAt,
    `the first byte (${firstByteAt.toFixed(3)} ms) should arrive before the end (${totalAt.toFixed(3)} ms)`,
  );
  assert.ok(bytes > 48000, `a full preview arrived, ${bytes} bytes`);
  console.log(
    `preview route: first audio ${firstByteMs} ms, whole clip ${totalMs} ms, ${bytes} bytes`,
  );
});

test('a spoken reply is made while it plays', async (t) => {
  const voice = createLocalVoice({ directory });
  const speech = {
    configured: true,
    transcriptionConfigured: false,
    remoteTranscriptionConfigured: false,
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
  const firstByteAt = performance.now() - started;
  const firstByteMs = Math.round(firstByteAt);
  assert.equal(Buffer.from(first.value!).toString('latin1', 0, 4), 'RIFF');
  let bytes = first.value?.length ?? 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value?.length ?? 0;
  }
  const totalAt = performance.now() - started;
  const totalMs = Math.round(totalAt);
  assert.ok(
    firstByteAt < totalAt,
    `first byte ${firstByteAt.toFixed(3)} ms of ${totalAt.toFixed(3)} ms`,
  );
  console.log(
    `reply route: first audio ${firstByteMs} ms, whole reply ${totalMs} ms, ${bytes} bytes`,
  );
});
