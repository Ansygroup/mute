import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFreeTierTranslationEngines,
  translationMaxTokens,
  translationPath,
  translationPrompt,
  translationTemperature,
} from '../src/server/translation-engines.ts';
import { createTranslator } from '../src/server/translator.ts';
import { engineFor } from '../src/ports/translator.ts';

interface Captured {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
  signal?: AbortSignal;
}

const reply = (content: string, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      model: 'gemini-2.5-flash',
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 41, completion_tokens: 12 },
      ...extra,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

function recorder(answer: () => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      headers: (init?.headers ?? {}) as Record<string, string>,
      signal: init?.signal ?? undefined,
    });
    return answer();
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

test('one line is one request through the free-tier chain', async () => {
  const { calls, fetchFn } = recorder(() => reply('I will call you at 3:30.'));
  const engines = createFreeTierTranslationEngines({ origin: 'http://127.0.0.1:3000', fetchFn });
  const result = await engines.chat({ text: 'هكلمك الساعة ٣:٣٠', from: 'ar', to: 'en' });

  assert.equal(calls.length, 1, 'a line is one request, not a chain of retries');
  assert.equal(calls[0].url, `http://127.0.0.1:3000${translationPath}`);
  assert.equal(calls[0].body.model, 'free-tier', 'the gateway picks the provider, not the engine');
  assert.equal(calls[0].body.stream, false);
  assert.equal(calls[0].body.temperature, translationTemperature);
  assert.equal(calls[0].body.max_tokens, translationMaxTokens);
  assert.equal(result.text, 'I will call you at 3:30.');
  assert.equal(result.model, 'gemini-2.5-flash');
  assert.equal(result.promptTokens, 41);
  assert.equal(result.completionTokens, 12);
});

test('the access the app requires travels on the self call', async () => {
  const { calls, fetchFn } = recorder(() => reply('Hello.'));
  const engines = createFreeTierTranslationEngines({
    origin: 'http://127.0.0.1:3000',
    fetchFn,
    headers: { cookie: 'nod_access=secret-value' },
  });
  await engines.chat({ text: 'أهلاً', from: 'ar', to: 'en' });
  assert.equal(calls[0].headers.cookie, 'nod_access=secret-value');
  assert.equal(calls[0].headers['content-type'], 'application/json');
});

test('the prompt asks for the translation and forbids anything else', () => {
  const prompt = translationPrompt('ar', 'en');
  assert.match(prompt, /Arabic into English/);
  assert.match(prompt, /no explanation, no preamble, no notes/);
  assert.match(prompt, /put the original term in parentheses/);
  assert.match(prompt, /Never add anything the speaker did not say/);
  assert.doesNotMatch(prompt, /ar into en/, 'the model reads language names, not tags');
});

test('earlier lines travel as context, and only the last four of them', async () => {
  const { calls, fetchFn } = recorder(() => reply('Fine.'));
  const engines = createFreeTierTranslationEngines({ origin: 'http://local', fetchFn });
  await engines.chat({
    text: 'تمام',
    from: 'ar',
    to: 'en',
    context: ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'],
  });
  const messages = calls[0].body.messages as Array<{ role: string; content: string }>;
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /charlie \| delta \| echo \| foxtrot/);
  assert.doesNotMatch(messages[0].content, /alpha/, 'old lines drop out of the prompt');
  assert.deepEqual(messages[1], { role: 'user', content: 'تمام' });
});

test('an empty reply and a refused request both fail instead of speaking nothing', async () => {
  const empty = createFreeTierTranslationEngines({
    origin: 'http://local',
    fetchFn: recorder(() => reply('   ')).fetchFn,
  });
  await assert.rejects(() => empty.chat({ text: 'أهلاً', from: 'ar', to: 'en' }), /came back empty/);

  const refused = createFreeTierTranslationEngines({
    origin: 'http://local',
    fetchFn: recorder(() => new Response('{"error":{}}', { status: 503 })).fetchFn,
  });
  await assert.rejects(() => refused.chat({ text: 'أهلاً', from: 'ar', to: 'en' }), /\(503\)/);
});

test('the signal reaches the request, so a turned session stops a line in flight', async () => {
  const { calls, fetchFn } = recorder(() => reply('Hello.'));
  const engines = createFreeTierTranslationEngines({ origin: 'http://local', fetchFn });
  const controller = new AbortController();
  await engines.local({ text: 'أهلاً', from: 'en', to: 'ar' }, controller.signal);
  assert.equal(calls[0].signal, controller.signal);
});

test('both directions answer today, and the direction still picks the engine', async () => {
  const { calls, fetchFn } = recorder(() => reply('Hello.'));
  const engines = createFreeTierTranslationEngines({ origin: 'http://local', fetchFn });
  const translator = createTranslator(engines);

  const toEnglish = await translator.translate({ text: 'أهلاً', from: 'ar', to: 'en' });
  const toArabic = await translator.translate({ text: 'Hello', from: 'en', to: 'ar' });

  assert.equal(engineFor('ar', 'en'), 'model');
  assert.equal(engineFor('en', 'ar'), 'local');
  assert.equal(toEnglish.engine, 'model');
  assert.equal(toArabic.engine, 'local');
  assert.equal(calls.length, 2);
  // The local direction shares the chain until a local translation model exists.
  assert.match(
    (calls[1].body.messages as Array<{ content: string }>)[0].content,
    /English into Arabic/,
  );
});
