import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify from 'fastify';
import {
  registerLiveTranscription,
  type LiveTranscriptionSpeech,
} from '../src/server/live-transcription.ts';
import type { TranslationRequest, TranslationResult } from '../src/ports/translator.ts';
import { TranscriptEventReader, type TranscriptEvent } from '../src/shared/live-transcription.ts';
import type { TranslatorMode } from '../src/server/translator-mode.ts';

const audio = Buffer.from('not really audio').toString('base64');

function speech(text: string): LiveTranscriptionSpeech {
  return {
    transcriptionConfigured: true,
    remoteTranscriptionConfigured: true,
    async transcribe() {
      return text;
    },
  };
}

interface FakeTranslator {
  translator: { translate: (request: TranslationRequest) => Promise<TranslationResult> };
  requests: TranslationRequest[];
}

function translator(answer = 'Hello.'): FakeTranslator {
  const requests: TranslationRequest[] = [];
  return {
    requests,
    translator: {
      async translate(request) {
        requests.push(request);
        return {
          text: answer,
          from: request.from,
          to: request.to,
          engine: 'model',
          model: 'test',
          ms: 1,
        };
      },
    },
  };
}

const mode = (enabled: boolean): TranslatorMode => ({
  enabled,
  ownerLanguage: 'ar',
  clientLanguage: 'en',
});

async function serve(options: {
  translation?: Parameters<typeof registerLiveTranscription>[1]['translation'];
  text?: string;
}) {
  const app = Fastify();
  registerLiveTranscription(app, {
    speech: speech(options.text ?? 'هكلمك الساعة ٣:٣٠'),
    ...(options.translation ? { translation: options.translation } : {}),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}` };
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function start(base: string) {
  const created = await (await post(`${base}/api/transcription/sessions`, {})).json();
  return created.id as string;
}

/** Reads the event stream until `until` is true or the deadline passes. */
async function listen(
  base: string,
  id: string,
  until: (seen: TranscriptEvent[]) => boolean,
  ms = 2_000,
): Promise<TranscriptEvent[]> {
  const controller = new AbortController();
  const stream = await fetch(`${base}/api/transcription/sessions/${id}/events`, {
    signal: controller.signal,
  });
  const reader = stream.body!.getReader();
  const parser = new TranscriptEventReader();
  const decoder = new TextDecoder();
  const seen: TranscriptEvent[] = [];
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline && !until(seen)) {
      const { value, done } = await Promise.race([
        reader.read(),
        delay(deadline - Date.now()).then(() => ({ value: undefined, done: true })),
      ]);
      if (done) break;
      if (value) seen.push(...parser.push(decoder.decode(value, { stream: true })));
    }
  } finally {
    controller.abort();
  }
  return seen;
}

const chunk = (base: string, id: string, startMs = 0) =>
  post(`${base}/api/transcription/sessions/${id}/chunks`, {
    audio,
    mimeType: 'audio/webm',
    startMs,
    endMs: startMs + 4_000,
  });

const translations = (seen: TranscriptEvent[]) =>
  seen.filter((event) => event.type === 'translation');

describe('the live translator inside a transcription session', () => {
  test('with the mode off nothing is translated, and the session is the one it was', async () => {
    const fake = translator();
    const { app, base } = await serve({
      translation: { translator: fake.translator, mode: async () => mode(false), settleMs: 10 },
    });
    try {
      const id = await start(base);
      const seen = listen(base, id, (events) => events.some((e) => e.type === 'line'), 2_000);
      await chunk(base, id);
      await seen;
      await delay(100);
      assert.deepEqual(fake.requests, [], 'a mode that is off makes no translation request');
      assert.equal(translations(await seen).length, 0);
    } finally {
      await app.close();
    }
  });

  test('with the mode on, a settled line is translated the owner way and spoken once', async () => {
    const fake = translator('I will call you at 3:30.');
    const { app, base } = await serve({
      translation: { translator: fake.translator, mode: async () => mode(true), settleMs: 10 },
    });
    try {
      const id = await start(base);
      const seen = listen(base, id, (events) => translations(events).length > 0, 3_000);
      await chunk(base, id);
      const events = await seen;

      assert.equal(fake.requests.length, 1, 'one line is one translation request');
      assert.equal(fake.requests[0].from, 'ar');
      assert.equal(fake.requests[0].to, 'en');
      const spoken = translations(events);
      assert.equal(spoken.length, 1);
      assert.equal(spoken[0].type === 'translation' && spoken[0].text, 'I will call you at 3:30.');
      assert.equal(spoken[0].type === 'translation' && spoken[0].direction, 'client');
      assert.equal(typeof (spoken[0].type === 'translation' && spoken[0].lagMs), 'number');
    } finally {
      await app.close();
    }
  });

  test('turning the session around translates the other way from the next line', async () => {
    const fake = translator('أهلاً.');
    const { app, base } = await serve({
      translation: { translator: fake.translator, mode: async () => mode(true), settleMs: 10 },
    });
    try {
      const id = await start(base);
      const turned = await (
        await post(`${base}/api/transcription/sessions/${id}/turn`, {
          direction: 'owner',
        })
      ).json();
      assert.equal(turned.direction, 'owner');

      const seen = listen(base, id, (events) => translations(events).length > 0, 3_000);
      await chunk(base, id);
      const events = await seen;

      assert.equal(fake.requests[0].from, 'en');
      assert.equal(fake.requests[0].to, 'ar');
      const spoken = translations(events);
      assert.equal(spoken[0].type === 'translation' && spoken[0].direction, 'owner');
    } finally {
      await app.close();
    }
  });

  test('without the mode wired in, the turn route reports no chain and translates nothing', async () => {
    const { app, base } = await serve({});
    try {
      const id = await start(base);
      const turned = await (
        await post(`${base}/api/transcription/sessions/${id}/turn`, {
          direction: 'owner',
        })
      ).json();
      assert.deepEqual(turned, { direction: 'owner', stats: null });

      const seen = listen(base, id, (events) => events.some((e) => e.type === 'line'), 2_000);
      await chunk(base, id);
      assert.equal(translations(await seen).length, 0);
    } finally {
      await app.close();
    }
  });

  test('a stop drops the line that was still waiting to be spoken', async () => {
    const fake = translator();
    const { app, base } = await serve({
      translation: { translator: fake.translator, mode: async () => mode(true), settleMs: 5_000 },
    });
    try {
      const id = await start(base);
      const seen = listen(base, id, () => false, 400);
      await chunk(base, id);
      await post(`${base}/api/transcription/sessions/${id}/stop`, {});
      const events = await seen;
      assert.equal(fake.requests.length, 0, 'the held line never reaches the engine');
      assert.equal(translations(events).length, 0);
      const refused = await chunk(base, id, 4_000);
      assert.equal(refused.status, 409);
    } finally {
      await app.close();
    }
  });
});
