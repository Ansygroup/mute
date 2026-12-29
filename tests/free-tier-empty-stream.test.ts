// A stream that carries reasoning and no answer is a failed call, not a reply.
// Measured 2026-12-15 on main 0e27ac0a: gpt-oss-120b streamed 88 tokens and zero characters in
// 519 ms, the call was recorded status=ok, the free tier's one call was spent, and the owner read
// "I couldn't finish this". 18 of 129 successful calls that day carried no content at all.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { STATUS_PATH, registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import {
  REQUEST_SHAPE_COOLDOWN_MS,
  createRouterState,
  recordOutcome,
  pickRoute as rawPickRoute,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';

const A: FreeProvider = {
  name: 'a-keyless',
  baseUrl: 'http://a',
  model: 'a-1',
  trainingPolicy: 'no',
};
const B: FreeProvider = {
  name: 'b-keyed',
  baseUrl: 'http://b',
  model: 'b-1',
  keyEnv: 'B_KEY',
  trainingPolicy: 'no',
};

const pickRoute = (
  chain: Parameters<typeof rawPickRoute>[0],
  state: Parameters<typeof rawPickRoute>[1],
  now?: number,
) => rawPickRoute(chain, state, now, { ownerContent: false });

const encoder = new TextEncoder();
const line = (delta: Record<string, unknown>) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;

const streamOf = (chunks: string[], headers: Record<string, string> = {}) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } },
  );

function gateway(chain: FreeProvider[], fetchFn: typeof fetch) {
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain,
    fetchFn,
    probe: false,
  });
  return { app, handle };
}

const ask = (app: ReturnType<typeof Fastify>) =>
  app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', stream: true, messages: [{ role: 'user', content: 'hi' }] },
  });

test('a stream of reasoning with no content is a failure, and the next road answers', async () => {
  process.env.B_KEY = 'key-b';
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(String(url));
    if (String(url).startsWith('http://a')) {
      // What the failing turn looked like: tokens, a stop, and not one character of answer.
      return streamOf([
        line({ reasoning_content: 'The user wants the capital of Libya.' }),
        line({ reasoning_content: 'That is Tripoli.' }),
        'data: [DONE]\n\n',
      ]);
    }
    return streamOf([line({ content: 'Tripoli' }), 'data: [DONE]\n\n']);
  }) as unknown as typeof fetch;

  const { app } = gateway([A, B], fetchFn);
  const response = await ask(app);
  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers['content-type']), /text\/event-stream/);
  assert.ok(response.body.includes('Tripoli'), 'the second road answered');
  assert.equal(asked.length, 2, 'the empty stream did not end the request');
  assert.ok(asked[1]!.startsWith('http://b'), 'the second road is the one that answered');
  await app.close();
  delete process.env.B_KEY;
});

test('the empty road is recorded as a failure, with its own reason and a cooldown', async () => {
  process.env.B_KEY = 'key-b';
  const fetchFn = (async (url: string) =>
    String(url).startsWith('http://a')
      ? streamOf([line({ reasoning_content: 'thinking, and nothing else' }), 'data: [DONE]\n\n'])
      : streamOf([line({ content: 'answer' })])) as unknown as typeof fetch;
  const { app } = gateway([A, B], fetchFn);
  await ask(app);
  const status = await app.inject({ method: 'GET', url: STATUS_PATH });
  const body = status.json() as {
    providers: Array<{
      name: string;
      keys: Array<{ lastReason?: string; cooldownUntil?: string }>;
    }>;
  };
  const first = body.providers.find((provider) => provider.name === 'a-keyless');
  assert.equal(
    first?.keys[0]?.lastReason,
    'reasoning-only',
    'the model reasoned and produced no answer, which is not the same as an empty stream',
  );
  assert.ok(first?.keys[0]?.cooldownUntil, 'it cools down instead of being asked again at once');
  await app.close();
  delete process.env.B_KEY;
});

test('when the model on this computer reasons and stops, the sentence names that and not a busy service', async () => {
  const local: FreeProvider = { ...A, local: true };
  const fetchFn = (async () =>
    streamOf([
      line({ reasoning_content: 'thinking, and nothing else' }),
      'data: [DONE]\n\n',
    ])) as unknown as typeof fetch;
  const { app } = gateway([local], fetchFn);
  const response = await ask(app);
  const said = response.json() as { error: { message: string; code: string } };
  assert.equal(said.error.code, 'local-model-no-answer', JSON.stringify(said));
  assert.doesNotMatch(
    said.error.message,
    /Every provider that can answer is busy/i,
    'nothing was busy, and the sentence must not say the service was',
  );
  await app.close();
});

test('a road aborted mid-thought answers with the sentence instead of throwing out of the handler', async () => {
  /*
   * The peek reads the stream before anything is sent to the caller, and that read rejects when the
   * road's own attempt runs out or the person stops the turn. Letting the rejection out of the peek
   * throws out of the handler instead of answering, which is a 500 for a case the sentence exists
   * to describe.
   */
  const local: FreeProvider = { ...A, local: true, attemptTimeoutMs: 80 };
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(line({ reasoning_content: 'thinking about it' })));
        signal?.addEventListener('abort', () =>
          controller.error(new Error('the road was aborted')),
        );
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;

  const { app } = gateway([local], fetchFn);
  const response = await ask(app);
  assert.equal(response.statusCode, 503, 'the handler answered instead of throwing');
  const said = response.json() as { error: { message: string; code: string } };
  assert.equal(said.error.code, 'local-model-no-answer');
  await app.close();
});

test('a road on this computer that keeps writing is not abandoned for being slow', async (t) => {
  /*
   * Measured 2026-12-26 on run 51971840621: the local 4B model's first token arrived at 30,012 ms
   * and the chain failed it over at 8,005 ms. A total ceiling cannot tell a model that is thinking
   * from one that is stalled, so the wait is about silence instead: a road that keeps writing is
   * working however long it takes.
   *
   * The stream here writes reasoning at once and its content only after the clock has passed the
   * old eight-second ceiling, so a total ceiling abandons it and a silence window does not.
   */
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  process.env.B_KEY = 'key-b';
  const startedAt = Date.now();
  const local: FreeProvider = { ...A, local: true };
  const fetchFn = (async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(line({ reasoning_content: 'thinking about it' })));
          const push = () => {
            if (Date.now() - startedAt < 9_000) {
              setTimeout(push, 1_000);
              return;
            }
            controller.enqueue(encoder.encode(line({ content: 'Tripoli' })));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          };
          setTimeout(push, 1_000);
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )) as unknown as typeof fetch;

  const { app } = gateway([local], fetchFn);
  const pending = ask(app);
  for (let tick = 0; tick < 20; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1_000);
  }
  const response = await pending;
  t.mock.timers.reset();
  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('Tripoli'), 'the answer after the old ceiling arrived');
  await app.close();
  delete process.env.B_KEY;
});

test('a road on this computer that goes silent is abandoned', async (t) => {
  /*
   * The other side of the same rule, and the reason a silence window is safe where a long total is
   * not: a road that says nothing for longer than the window is stalled, and the person waits the
   * window rather than a hundred and fifty seconds.
   */
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const local: FreeProvider = { ...A, local: true };
  let pulls = 0;
  const fetchFn = (async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(line({ reasoning_content: 'starting' })));
        },
        pull() {
          pulls++;
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )) as unknown as typeof fetch;

  const { app } = gateway([local], fetchFn);
  const pending = ask(app);
  for (let tick = 0; tick < 60; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1_000);
  }
  const response = await pending;
  t.mock.timers.reset();
  assert.ok(response.statusCode >= 400, 'a silent road is a failed call, not a reply');
  assert.ok(pulls > 0, 'the stream was read before it was given up on');
  await app.close();
});

test('reasoning that is followed by content passes through, and is not called empty', async () => {
  process.env.B_KEY = 'key-b';
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(String(url));
    return streamOf([
      line({ reasoning_content: 'Let me think about the capital of Libya. ' }),
      line({ reasoning_content: 'It is Tripoli.' }),
      line({ content: 'Tripoli' }),
      'data: [DONE]\n\n',
    ]);
  }) as unknown as typeof fetch;
  const { app } = gateway([A, B], fetchFn);
  const response = await ask(app);
  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('Tripoli'), 'the answer that came after the reasoning arrives');
  assert.equal(asked.length, 1, 'a slow thinker is not failed over');
  await app.close();
  delete process.env.B_KEY;
});

test('a stream that answers at once is untouched by the wait', async () => {
  const fetchFn = (async () => streamOf([line({ content: 'hi' })])) as unknown as typeof fetch;
  const { app } = gateway([A], fetchFn);
  const started = Date.now();
  const response = await ask(app);
  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('hi'));
  assert.ok(Date.now() - started < 1_000, 'the peek adds no wait to a stream that has content');
  await app.close();
});

test('a keyless road that refuses its own model name stays out for six hours, not half an hour', () => {
  // Measured 2026-12-15: pollinations answered 400 naming its own upstream model while its
  // /models still listed the alias we sent. There is no key of ours to repair and no alias of
  // Ours to update, so the road is dead behind the alias and must not spend an attempt every
  // Half hour, nor be written off for a day when the refusal is intermittent.
  const state = createRouterState();
  const now = Date.now();
  const keyless = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    keyless,
    { ok: false, status: 400, detail: 'Invalid model or alias: "openai/gpt-6-luna:classic".' },
    now,
  );
  assert.equal(keyless.state.lastReason, 'request-shape');
  assert.ok(
    pickRoute([A], state, now + REQUEST_SHAPE_COOLDOWN_MS + 1),
    'back after the two-minute guard',
  );
  assert.ok(pickRoute([A], state, now + 60 * 60_000), 'one bad request does not close an hour');

  // A keyed road keeps the short window: the alias there may be ours to fix.
  process.env.B_KEY = 'key-b';
  const keyedState = createRouterState();
  const keyed = pickRoute([B], keyedState, now)!;
  recordOutcome(
    keyedState,
    keyed,
    { ok: false, status: 400, detail: 'Invalid model or alias: "b-1".' },
    now,
  );
  assert.ok(
    pickRoute([B], keyedState, now + REQUEST_SHAPE_COOLDOWN_MS + 1),
    'a keyed road gets the same short guard',
  );
  delete process.env.B_KEY;
});

test('a road that answers a probe comes back before its window ends', () => {
  // The cooldown is not a verdict, it is a pause: the gateway probes a cooling road once every six
  // Hours (COLD_PROBE_MS), and an answer clears the window through recordOutcome, so an
  // Intermittent refusal does not keep a working road out for the rest of the day.
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    { ok: false, status: 400, detail: 'Invalid model or alias: "x".' },
    now,
  );
  assert.equal(pickRoute([A], state, now + 60_000), undefined, 'out right after the refusal');
  recordOutcome(state, route, { ok: true, status: 200 }, now + 6 * 60 * 60_000);
  assert.ok(pickRoute([A], state, now + 6 * 60 * 60_000 + 1), 'a probe that answers puts it back');
});
test('a 200 whose answer is unusable fails over instead of ending the request', async () => {
  // It used to answer 502 from the first road, with the second one still untried: the same defect
  // As an empty stream, with the opposite mistake. An answer that only repeats the ask is unusable.
  process.env.B_KEY = 'key-b';
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(String(url));
    const content = String(url).startsWith('http://a') ? 'say hello' : 'Hello there.';
    return new Response(
      JSON.stringify({ created: 1_765_000_000, choices: [{ message: { content } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const { app } = gateway([A, B], fetchFn);
  const response = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', messages: [{ role: 'user', content: 'say hello' }] },
  });
  assert.equal(response.statusCode, 200, 'the request is answered, not ended with a 502');
  assert.match(response.body, /Hello there\./, 'the second road answered');
  assert.equal(asked.length, 2, 'the first road was recognised as failed and the chain moved');
  await app.close();
  delete process.env.B_KEY;
});
