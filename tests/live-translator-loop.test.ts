import assert from 'node:assert/strict';
import test from 'node:test';

import type { TranslationRequest, TranslationResult, Translator } from '../src/ports/translator.ts';
import { createLiveTranslator } from '../src/server/live-translator.ts';

// The live mode has one hard requirement: the listener hears the line about two seconds behind the
// Speaker. A queue that grows makes the lag grow with it, so a segment that is still waiting when
// The next one arrives is merged into it instead of queued behind it.

function fakeTranslator(options: { delayMs: number; fail?: string }): Translator & {
  requests: TranslationRequest[];
} {
  const requests: TranslationRequest[] = [];
  return {
    requests,
    async translate(request: TranslationRequest): Promise<TranslationResult> {
      requests.push(request);
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (options.fail && request.text.includes(options.fail)) throw new Error('engine failed');
      return {
        text: `[${request.text}]`,
        from: request.from,
        to: request.to,
        engine: 'model',
        model: 'fake',
        ms: options.delayMs,
      };
    },
  };
}

test('a segment that arrives while one is translating is merged into it, not queued behind it', async () => {
  const translator = fakeTranslator({ delayMs: 30 });
  const spoken: string[] = [];
  const live = createLiveTranslator({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    from: 'ar',
    to: 'en',
  });
  live.push('first');
  live.push('second');
  live.push('third');
  await live.idle();
  assert.deepEqual(spoken, ['[first second third]']);
  assert.equal(translator.requests.length, 1);
});

test('a segment that arrives after the previous one was spoken becomes its own line', async () => {
  const translator = fakeTranslator({ delayMs: 5 });
  const spoken: string[] = [];
  const live = createLiveTranslator({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    from: 'ar',
    to: 'en',
  });
  live.push('first');
  await live.idle();
  live.push('second');
  await live.idle();
  assert.deepEqual(spoken, ['[first]', '[second]']);
});

test('the lag the listener hears is reported, so a slow engine is visible', async () => {
  let clock = 0;
  const translator = fakeTranslator({ delayMs: 40 });
  const live = createLiveTranslator({
    translator,
    speak: async () => {},
    from: 'ar',
    to: 'en',
    now: () => clock,
  });
  clock = 1_000;
  live.push('a line');
  await new Promise((resolve) => setTimeout(resolve, 10));
  clock = 1_900;
  await live.idle();
  const stats = live.stats();
  assert.equal(stats.segments, 1);
  assert.equal(stats.merged, 0);
  assert.equal(stats.lastLagMs, 900);
});

test('an engine failure is reported and the loop keeps taking speech', async () => {
  const translator = fakeTranslator({ delayMs: 5, fail: 'boom' });
  const spoken: string[] = [];
  const failures: string[] = [];
  const live = createLiveTranslator({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    from: 'ar',
    to: 'en',
    onError: (error) => failures.push((error as Error).message),
  });
  live.push('boom here');
  await live.idle();
  live.push('a fine line');
  await live.idle();
  assert.deepEqual(failures, ['engine failed']);
  assert.deepEqual(spoken, ['[a fine line]']);
});

test('stop cancels the line in flight and speaks nothing more', async () => {
  const translator = fakeTranslator({ delayMs: 50 });
  const spoken: string[] = [];
  const live = createLiveTranslator({
    translator,
    speak: async (text: string) => {
      spoken.push(text);
    },
    from: 'ar',
    to: 'en',
  });
  live.push('a line');
  await new Promise((resolve) => setTimeout(resolve, 10));
  await live.stop();
  live.push('after stop');
  await live.idle();
  assert.deepEqual(spoken, []);
});

test('the direction is passed through, so arabic speech asks the engine that reads it', async () => {
  const translator = fakeTranslator({ delayMs: 5 });
  const live = createLiveTranslator({
    translator,
    speak: async () => {},
    from: 'ar-EG',
    to: 'en-US',
  });
  live.push('خط واحد');
  await live.idle();
  assert.deepEqual(
    translator.requests.map((request) => [request.from, request.to]),
    [['ar-EG', 'en-US']],
  );
});
