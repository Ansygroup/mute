import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import Fastify from 'fastify';
import { registerSpeechSettings } from '../src/server/speech-settings.ts';
import { defaultPreferences } from '../src/server/preferences.ts';
import type { SpeechService } from '../src/server/speech.ts';
import type { LocalSpeechControls } from '../src/ports/speech.ts';

/*
 * The engine could not say whether a download had been asked for.
 *
 * `engine.log` records model calls, not requests, so a run where `/api/speech/prepare` was posted
 * and a run where it never was produce the same file - and two diagnoses were built on that absence
 * before anyone noticed. This is the line that answers the question: one per request, with the
 * status the engine gave.
 */
function fixture(inputEnabled: boolean, prepareTranscription = async () => {}) {
  const app = Fastify();
  registerSpeechSettings(app, {
    speech: { transcriptionConfigured: false } as unknown as SpeechService,
    preferences: {
      get: async () => ({ ...defaultPreferences, voiceInputEnabled: inputEnabled }),
    } as unknown as Parameters<typeof registerSpeechSettings>[1]['preferences'],
    local: {
      prepare: async () => {},
      prepareTranscription,
      status: () => ({ state: 'not_downloaded' }),
      transcriptionStatus: () => ({ state: 'not_downloaded' }),
    } as unknown as LocalSpeechControls,
  });
  return app;
}

function capture(t: { after: (fn: () => void) => void }) {
  const all: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => {
    all.push(args.map(String).join(' '));
  };
  t.after(() => {
    console.info = original;
  });
  return () => all.filter((line) => line.startsWith('[voice] prepare'));
}

test('a refused prepare is written down with the status it was refused with', async (t) => {
  const app = fixture(false);
  t.after(() => app.close());
  const lines = capture(t);
  const answer = await app.inject({
    method: 'POST',
    url: '/api/speech/prepare',
    payload: { inputOnly: true },
  });
  assert.equal(answer.statusCode, 403);
  const voice = lines();
  assert.equal(voice.length, 1, `one request wrote ${voice.length} lines`);
  assert.match(voice[0], /^\[voice\] prepare input status=403 ms=\d+ localInput=not_downloaded$/);
  assert.match(answer.json().error, /Voice input is off/);
});

test('a prepare that started is written down as a 200 and says which voices it was for', async (t) => {
  const app = fixture(true);
  t.after(() => app.close());
  const lines = capture(t);
  const input = await app.inject({
    method: 'POST',
    url: '/api/speech/prepare',
    payload: { inputOnly: true },
  });
  assert.equal(input.statusCode, 200);
  const reply = await app.inject({
    method: 'POST',
    url: '/api/speech/prepare',
    payload: {},
  });
  assert.equal(reply.statusCode, 200);
  const voice = lines();
  assert.equal(voice.length, 2, `two requests wrote ${voice.length} lines`);
  assert.match(voice[0], /^\[voice\] prepare input status=200 ms=\d+ localInput=not_downloaded$/);
  assert.match(voice[1], /^\[voice\] prepare reply status=200 ms=\d+ localInput=not_downloaded$/);
});

/*
 * A request that never gets an answer still gets a line.
 *
 * `onResponse` fires when a response is sent, and this handler aborts the download when the reply
 * closes - so a prepare whose client went away mid-download would leave the log silent, which is
 * the absence this whole line exists to stop being mistaken for evidence.
 */
test('a prepare whose client went away is written down as aborted', async (t) => {
  let release = () => {};
  const held = new Promise<void>((accept) => {
    release = accept;
  });
  const app = fixture(true, () => held);
  await app.listen({ port: 0, host: '127.0.0.1' });
  t.after(async () => {
    release();
    await app.close();
  });
  const lines = capture(t);
  const { port } = app.server.address() as { port: number };
  const request = http.request({
    host: '127.0.0.1',
    port,
    path: '/api/speech/prepare',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
  });
  request.on('error', () => {});
  request.write(JSON.stringify({ inputOnly: true }));
  // Long enough for the handler to be in the download, short enough not to slow the suite.
  await new Promise((accept) => setTimeout(accept, 150));
  request.destroy();
  const until = Date.now() + 2_000;
  while (Date.now() < until && lines().length === 0)
    await new Promise((accept) => setTimeout(accept, 25));
  const voice = lines();
  assert.equal(voice.length, 1, `an aborted request wrote ${voice.length} lines`);
  assert.match(voice[0], /^\[voice\] prepare status=aborted ms=\d+$/);
});

/*
 * A body the route cannot read is the caller's mistake and is answered as one.
 *
 * It used to be a 500: the strict parse throws a `ZodError`, and Fastify only maps its own schema
 * failures to 400. A client mistake reported as a server fault is read as an outage by whoever is
 * on the other end of it. The line still fires, which is the other half of this case.
 */
test('a request the handler rejected is written down with the status Fastify sent', async (t) => {
  const app = fixture(true);
  t.after(() => app.close());
  const lines = capture(t);
  const answer = await app.inject({
    method: 'POST',
    url: '/api/speech/prepare',
    payload: { bogus: 1 },
  });
  assert.equal(answer.statusCode, 400);
  const voice = lines();
  assert.equal(voice.length, 1, `a rejected request wrote ${voice.length} lines`);
  assert.match(voice[0], /^\[voice\] prepare reply status=400 ms=\d+ localInput=not_downloaded$/);
});

test('the prepare line says what the recogniser was afterwards, not only the status', async () => {
  /*
   * Run 567's first prepare answered 200 after 17,722 ms and nothing recorded whether the model
   * landed, so "did it download" was unanswerable from the log. The state the response body already
   * carries is now on the line as well.
   */
  const app = Fastify();
  const lines: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => void lines.push(args.join(' '));
  try {
    registerSpeechSettings(app, {
      speech: { transcriptionConfigured: false } as unknown as SpeechService,
      preferences: {
        get: async () => ({ ...defaultPreferences, voiceInputEnabled: true }),
      } as unknown as Parameters<typeof registerSpeechSettings>[1]['preferences'],
      local: {
        prepare: async () => {},
        prepareTranscription: async () => {},
        status: () => ({ state: 'ready' }),
        transcriptionStatus: () => ({ state: 'ready' }),
      } as unknown as LocalSpeechControls,
    });
    await app.ready();
    const answer = await app.inject({
      method: 'POST',
      url: '/api/speech/prepare',
      payload: { inputOnly: true },
    });
    assert.equal(answer.statusCode, 200);
    const line = lines.find((entry) => entry.startsWith('[voice] prepare input status=200'));
    assert.match(String(line), /localInput=ready$/);
  } finally {
    console.info = original;
    await app.close();
  }
});
