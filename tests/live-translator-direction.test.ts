import assert from 'node:assert/strict';
import test from 'node:test';

import type { TranslationRequest, TranslationResult, Translator } from '../src/ports/translator.ts';
import { createLiveSession } from '../src/server/live-session.ts';

// The room has two directions and one speaker at a time. When the owner turns the session around,
// The line the client was about to hear must not arrive after the client started talking.

function fakeTranslator(delayMs: number): Translator & { requests: TranslationRequest[] } {
  const requests: TranslationRequest[] = [];
  return {
    requests,
    async translate(request: TranslationRequest): Promise<TranslationResult> {
      requests.push(request);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return {
        text: `${request.from}->${request.to}:${request.text}`,
        from: request.from,
        to: request.to,
        engine: 'model',
        model: 'fake',
        ms: delayMs,
      };
    },
  };
}

test('a line in flight is dropped when the direction turns around', async () => {
  const translator = fakeTranslator(40);
  const spoken: string[] = [];
  const session = createLiveSession({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  session.push('كلام المالك');
  await new Promise((resolve) => setTimeout(resolve, 10));
  await session.turnTo('owner');
  session.push('client words');
  await session.idle();
  assert.deepEqual(spoken, ['en->ar:client words']);
});

test('the owner speaking sends the line to the client language', async () => {
  const translator = fakeTranslator(5);
  const spoken: string[] = [];
  const session = createLiveSession({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    ownerLanguage: 'ar-EG',
    clientLanguage: 'en-US',
  });
  session.push('أهلا');
  await session.idle();
  assert.deepEqual(spoken, ['ar-EG->en-US:أهلا']);
});

test('turning to the direction already active changes nothing and speaks nothing extra', async () => {
  const translator = fakeTranslator(5);
  const spoken: string[] = [];
  const session = createLiveSession({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  session.push('one');
  await session.idle();
  await session.turnTo('client');
  session.push('two');
  await session.idle();
  assert.deepEqual(spoken, ['ar->en:one', 'ar->en:two']);
  assert.equal(session.stats().turns, 0);
});

test('the session reports one lag and one count for the whole conversation', async () => {
  const translator = fakeTranslator(5);
  const session = createLiveSession({
    translator,
    speak: async () => {},
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  session.push('one');
  await session.idle();
  await session.turnTo('owner');
  session.push('two');
  await session.idle();
  const stats = session.stats();
  assert.equal(stats.segments, 2);
  assert.equal(stats.turns, 1);
  assert.ok(stats.lastLagMs >= 0);
});

test('stop ends both directions', async () => {
  const translator = fakeTranslator(30);
  const spoken: string[] = [];
  const session = createLiveSession({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  session.push('a line');
  await session.stop();
  session.push('after stop');
  await session.idle();
  assert.deepEqual(spoken, []);
});
