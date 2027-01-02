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
import {
  createLocalTranslation,
  localTranslationModel,
} from '../src/providers/local-translate/index.ts';
import { createTokenizer } from '../src/providers/local-translate/tokenizer.ts';
import {
  opusMtEnAr,
  translateLine,
  type MarianSessions,
} from '../src/providers/local-translate/engine.ts';
import { ensureModels } from '../src/providers/local-translate/models.ts';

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

test('with no support check the chain answers, not the specialist', async () => {
  const ran: string[] = [];
  const translator = createTranslator({
    local: async () => {
      ran.push('specialist');
      return { text: 'from the specialist', model: 'specialist' };
    },
    chat: async () => {
      ran.push('chain');
      return { text: 'from the chain', model: 'chain' };
    },
  });

  const result = await translator.translate({ text: 'Hello', from: 'en', to: 'ar' });

  assert.equal(engineFor('en', 'ar'), 'local', 'the direction still prefers the local engine');
  assert.deepEqual(ran, ['chain'], 'nothing said the specialist knows this pair');
  assert.equal(result.engine, 'model');
  assert.equal(result.text, 'from the chain');
});

test('a support check that says yes still takes the specialist', async () => {
  const ran: string[] = [];
  const translator = createTranslator({
    local: async () => {
      ran.push('specialist');
      return { text: 'from the specialist', model: 'specialist' };
    },
    chat: async () => {
      ran.push('chain');
      return { text: 'from the chain', model: 'chain' };
    },
    supportsLocal: () => true,
  });

  const result = await translator.translate({ text: 'Hello', from: 'en', to: 'ar' });

  assert.deepEqual(ran, ['specialist']);
  assert.equal(result.engine, 'local');
});

const unigram = {
  model: {
    type: 'Unigram',
    unk_id: 3,
    vocab: [
      ['<unk>', 0],
      ['\u2581', -1],
      ['\u2581a', -2],
      ['\u2581b', -2],
      ['a', -3],
      ['b', -3],
      ['ab', -4],
    ],
  },
};

test('the tokenizer spells a line with the cheapest pieces and reads it back', () => {
  const tokenizer = createTokenizer(unigram, { endId: 0 });
  const encoded = tokenizer.encode('ab a');
  assert.equal(encoded.at(-1), 0, 'a line ends with the end piece the decoder stops on');
  assert.deepEqual(tokenizer.decode(encoded.slice(0, -1)), 'ab a');
  assert.deepEqual(
    createTokenizer(unigram).encode('zz'),
    [3, 0],
    'an unknown word still reaches the model',
  );
  assert.equal(createTokenizer(unigram).decode([1, 2]), 'a');
});

/** A runtime and two sessions that answer shapes, so the decode loop runs without 112 MB of weights. */
function fakeSessions(seen: Array<Record<string, { dims: readonly number[] }>>) {
  class Tensor {
    readonly type: string;
    readonly data: ArrayLike<number>;
    readonly dims: number[];
    constructor(type: string, data: ArrayLike<number>, dims: number[]) {
      this.type = type;
      this.data = data;
      this.dims = dims;
    }
  }
  const sessions: MarianSessions = {
    runtime: {
      Tensor: Tensor as never,
      InferenceSession: { create: async () => ({ run: async () => ({}) }) },
      name: 'wasm',
      from: 'wasm',
    },
    tokenizer: {
      encode: () => [1, 1, 0],
      decode: (ids) => `line:${ids.join(',')}`,
      unknownId: 3,
      endId: 0,
    },
    encoder: {
      run: async (feeds) => {
        const ids = feeds.input_ids as { dims: number[] };
        return {
          last_hidden_state: new Tensor('float32', new Float32Array(ids.dims[1] * 2), [
            1,
            ids.dims[1],
            2,
          ]),
        } as never;
      },
    },
    decoder: {
      run: async (feeds) => {
        seen.push(feeds as never);
        // The decoder's own cache length is the step, so a second line starts at zero again.
        const step = (feeds['past_key_values.0.decoder.key'] as { dims: number[] }).dims[2];
        const out: Record<string, unknown> = {
          // The first step says one piece, the second says the end piece and stops the line.
          logits: new Tensor(
            'float32',
            Float32Array.from(step === 0 ? [0, 0, 0, 0, 0, 9, 0, 0] : [9, 0, 0, 0, 0, 0, 0, 0]),
            [1, 1, 8],
          ),
        };
        for (let layer = 0; layer < opusMtEnAr.layers; layer += 1) {
          for (const kind of ['key', 'value']) {
            out[`present.${layer}.decoder.${kind}`] = new Tensor('float32', new Float32Array(2), [
              1,
              opusMtEnAr.heads,
              1,
              opusMtEnAr.headDim,
            ]);
            // The cached branch hands the encoder half back wrecked, which the loop must not read.
            out[`present.${layer}.encoder.${kind}`] = new Tensor(
              'float32',
              new Float32Array(2),
              step === 0
                ? [1, opusMtEnAr.heads, 3, opusMtEnAr.headDim]
                : [0, opusMtEnAr.heads, 1, opusMtEnAr.headDim],
            );
          }
        }
        return out as never;
      },
    },
  };
  return sessions;
}

test('the decode loop reads the encoder cache from the first step, not from a later one', async () => {
  const seen: Array<Record<string, { dims: readonly number[] }>> = [];
  const text = await translateLine(fakeSessions(seen), 'hello there');
  assert.equal(seen.length, 2, 'the line stops at the end piece instead of running to the limit');
  assert.equal(text, 'line:5');
  const encoderKey = 'past_key_values.0.encoder.key';
  const encoderShape = [1, opusMtEnAr.heads, 3, opusMtEnAr.headDim];
  assert.deepEqual(
    seen[0][encoderKey].dims,
    encoderShape,
    'the first step starts from the encoder length',
  );
  assert.deepEqual(
    seen[1][encoderKey].dims,
    encoderShape,
    'a later step keeps the first step encoder keys',
  );
  assert.deepEqual(seen[1]['past_key_values.0.decoder.key'].dims, [
    1,
    opusMtEnAr.heads,
    1,
    opusMtEnAr.headDim,
  ]);
});

test('every line of twenty arrives with the network blocked, and no request is made', async () => {
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (() => {
    requests += 1;
    throw new Error('the on-device engine reached the network');
  }) as unknown as typeof fetch;
  try {
    const local = createLocalTranslation({ load: async () => fakeSessions([]) });
    const lines = Array.from({ length: 20 }, (_, index) => `line number ${index + 1}`);
    const done = await Promise.all(lines.map((text) => local.translate({ text })));
    assert.equal(done.length, 20);
    assert.ok(done.every((result) => result.text === 'line:5'));
    assert.ok(done.every((result) => result.model === localTranslationModel));
    assert.equal(requests, 0, 'a local line never reaches the network');
    assert.equal(local.status().state, 'ready');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the on-device model answers only the pair it was trained for', () => {
  const local = createLocalTranslation({ load: async () => fakeSessions([]) });
  assert.equal(local.supports('en', 'ar'), true);
  assert.equal(local.supports('en-US', 'ar-EG'), true);
  assert.equal(local.supports('fr', 'ar'), false, 'a pair it never learned goes to the chain');
  assert.equal(local.supports('en', 'de'), false);
});

test('a pair the local model never learned takes the chain, and the log says which engine answered', async () => {
  const { calls, fetchFn } = recorder(() => reply('Bonjour.'));
  const chain = createFreeTierTranslationEngines({ origin: 'http://local', fetchFn });
  const local = createLocalTranslation({ load: async () => fakeSessions([]) });
  const translator = createTranslator({
    local: (request) => local.translate(request),
    chat: chain.chat,
    supportsLocal: (request) => local.supports(request.from, request.to),
  });

  const english = await translator.translate({ text: 'hello', from: 'en', to: 'ar' });
  const french = await translator.translate({ text: 'bonjour', from: 'fr', to: 'ar' });

  assert.equal(english.engine, 'local');
  assert.equal(english.model, localTranslationModel);
  assert.equal(french.engine, 'model', 'french is not a pair the model knows');
  assert.equal(calls.length, 1);
  assert.match(
    (calls[0].body.messages as Array<{ content: string }>)[0].content,
    /French into Arabic/,
  );
});

test('a model that cannot be fetched says how big it is, where it goes and what failed', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('no', { status: 503 })) as unknown as typeof fetch;
  try {
    await assert.rejects(
      () => ensureModels('/tmp/mute-translate-test'),
      (error: Error) =>
        /HTTP 503/.test(error.message) &&
        /It is \d+ MB/.test(error.message) &&
        error.message.includes('/tmp/mute-translate-test'),
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a value in the line reaches the engine masked and comes back exactly as it was said', async () => {
  const asked: string[] = [];
  const translator = createTranslator({
    local: async (request) => {
      asked.push(request.text);
      return { text: 'الإيجار <P1> في الشهر', model: 'local-test' };
    },
    chat: async () => ({ text: '', model: 'chat-test' }),
    // These cases are about what the specialist engine is asked; it answers any pair here.
    supportsLocal: () => true,
  });

  const result = await translator.translate({
    text: 'The rent is $1,200 a month.',
    from: 'en',
    to: 'ar',
  });

  assert.deepEqual(asked, ['The rent is <P1> a month.']);
  assert.equal(result.text, 'الإيجار $1,200 في الشهر');
  assert.equal(result.valuesDropped, false);
});

test('a value the engine dropped is spoken in the line it was said in, not as a changed number', async () => {
  const translator = createTranslator({
    local: async () => ({ text: 'الإيجار هو في الشهر', model: 'local-test' }),
    chat: async () => ({ text: '', model: 'chat-test' }),
    // These cases are about what the specialist engine is asked; it answers any pair here.
    supportsLocal: () => true,
  });

  const result = await translator.translate({
    text: 'The rent is $1,200 a month.',
    from: 'en',
    to: 'ar',
  });

  assert.equal(result.text, 'The rent is $1,200 a month.');
  assert.equal(result.valuesDropped, true);
});

test('a line with no value is sent to the engine as it was said', async () => {
  const asked: string[] = [];
  const translator = createTranslator({
    local: async (request) => {
      asked.push(request.text);
      return { text: 'صباح الخير', model: 'local-test' };
    },
    chat: async () => ({ text: '', model: 'chat-test' }),
    // These cases are about what the specialist engine is asked; it answers any pair here.
    supportsLocal: () => true,
  });

  const result = await translator.translate({
    text: 'Good morning.',
    from: 'en',
    to: 'ar',
  });

  assert.deepEqual(asked, ['Good morning.']);
  assert.equal(result.text, 'صباح الخير');
  assert.equal(result.valuesDropped, false);
});

test('a time on its own comes back as the time it was said at, not as a date', async () => {
  const asked: string[] = [];
  const translator = createTranslator({
    local: async (request) => {
      asked.push(request.text);
      return { text: 'الاجتماع الساعة <T1>', model: 'local-test' };
    },
    chat: async () => ({ text: '', model: 'chat-test' }),
    // These cases are about what the specialist engine is asked; it answers any pair here.
    supportsLocal: () => true,
  });

  const result = await translator.translate({ text: '09:15', from: 'en', to: 'ar' });

  assert.deepEqual(asked, ['<T1>']);
  assert.equal(result.text, 'الاجتماع الساعة 09:15');
});

test('a number said as words reaches the engine as digits and is put back as the same number', async () => {
  const asked: string[] = [];
  const translator = createTranslator({
    local: async (request) => {
      asked.push(request.text);
      return { text: 'تم بناء المبنى في <N1>', model: 'local-test' };
    },
    chat: async () => ({ text: '', model: 'chat-test' }),
    // These cases are about what the specialist engine is asked; it answers any pair here.
    supportsLocal: () => true,
  });

  const result = await translator.translate({
    text: 'The building was finished in two thousand and nineteen.',
    from: 'en',
    to: 'ar',
  });

  // The number's full stop travels with the value, so the engine sees the marker alone.
  assert.deepEqual(asked, ['The building was finished in <N1>']);
  assert.equal(result.text, 'تم بناء المبنى في 2019.');
  assert.equal(result.valuesDropped, false);
});
