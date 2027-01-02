import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {
  PROBE_INTERVAL_MS,
  REQUEST_SIZE_LIMIT,
  STATUS_PATH,
  keyedRetryRoute,
  outboundBody,
  registerFreeTierGateway,
  sanitizeAnswer,
} from '../src/server/free-tier/gateway.ts';
import { registerLocalAccess } from '../src/server/access.ts';
import { REQUEST_OVER_BUDGET } from '../src/shared/request-budget.ts';
import {
  AUTH_COOLDOWN_MS,
  FAILURE_COOLDOWN_MS,
  REQUEST_SHAPE_COOLDOWN_MS,
  RETIRED_MS,
  createRouterState,
  isFailoverStatus,
  isRetiredModel,
  pickRoute as rawPickRoute,
  providerKeys,
  recordOutcome,
  recordTokens,
  retireModel,
  type FreeProvider,
  BILLING_COOLDOWN_MS,
  TIMEOUT_COOLDOWN_MS,
} from '../src/server/free-tier/router.ts';

// These fixtures are keyless test providers standing in for a real provider's quota and
// Cooldown behaviour, not for the owner's content, so they test the full order: a bare
// Call now counts as owner content and would skip them.
const pickRoute = (
  chain: Parameters<typeof rawPickRoute>[0],
  state: Parameters<typeof rawPickRoute>[1],
  now?: number,
) => rawPickRoute(chain, state, now, { ownerContent: false });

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
const C: FreeProvider = {
  name: 'c-quota',
  baseUrl: 'http://c',
  model: 'c-1',
  trainingPolicy: 'no',
  requestsPerMinute: 2,
  requestsPerDay: 3,
};
const N: FreeProvider = {
  name: 'n-needs-two',
  baseUrl: 'http://n',
  model: 'n-1',
  keyEnv: 'N_KEY',
  trainingPolicy: 'no',
  needs: ['N_ACCOUNT'],
};

// A stub answers with a fixed creation time, as every real provider does. Without it the gateway
// Fills `created` from the clock, and the leak checks below read the whole body. Measured on
// Main dd35c7bd: a run whose epoch second was 1796923429 made `created` contain "429" and the
// 429-leak assertion fired. The check stays exactly as strict; only the clock leaves the body.
const okResponse = (name: string, body?: unknown) =>
  new Response(
    JSON.stringify(
      body ?? { created: 1_765_000_000, choices: [{ message: { content: `ok from ${name}` } }] },
    ),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  );

function gateway(chain: FreeProvider[], fetchFn: typeof fetch, allowOptIn = false) {
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain,
    fetchFn,
    probe: false,
    allowOptIn,
  });
  return { app, handle };
}

test('a key variable can hold several keys, and each gets its own id', () => {
  process.env.B_KEY = 'first-key, second-key';
  const keys = providerKeys(B);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0]!.id, keys[1]!.id);
  assert.equal(keys[0]!.id.includes('first'), false, 'the id never carries the key');
  delete process.env.B_KEY;
});

test('a provider stays out until its extra environment variable is set', () => {
  const state = createRouterState();
  process.env.N_KEY = 'secret';
  delete process.env.N_ACCOUNT;
  assert.equal(pickRoute([N], state), undefined, 'account id missing');
  process.env.N_ACCOUNT = 'account';
  assert.equal(pickRoute([N], state)?.provider.name, 'n-needs-two');
  delete process.env.N_KEY;
  delete process.env.N_ACCOUNT;
});

test('one key in cooldown does not take its provider with it', () => {
  process.env.B_KEY = 'bad-key,good-key';
  const state = createRouterState();
  const now = Date.now();
  const first = pickRoute([B], state, now)!;
  recordOutcome(state, first, { ok: false, status: 401 }, now);
  const second = pickRoute([B], state, now + 1_000);
  assert.ok(second, 'the other key still serves');
  assert.notEqual(second!.key.id, first.key.id);
  assert.equal(
    pickRoute([B], state, now + AUTH_COOLDOWN_MS + 1_000)?.key.id,
    first.key.id,
    'the bad key returns after the window',
  );
  delete process.env.B_KEY;
});

test('a 429 is a quota cooldown, not a provider failure', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([C], state, now)!;
  recordOutcome(state, route, { ok: false, status: 429, retryAfterMs: 5_000 }, now);
  assert.equal(route.state.lastReason, 'quota');
  assert.equal(pickRoute([C], state, now + 1_000), undefined, 'cooling down');
  // The minute counter is pinned to the ceiling, so the key returns with the next minute.
  assert.equal(pickRoute([C], state, now + 61_000)?.provider.name, 'c-quota');
});

test('a 402 means the account has no budget: fail over and cool the key for hours', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([C], state, now)!;
  recordOutcome(state, route, { ok: false, status: 402 }, now);
  assert.equal(route.state.lastReason, 'billing');
  assert.ok(isFailoverStatus(402), 'the next provider gets the request');
  assert.equal(pickRoute([C], state, now + 60 * 60_000), undefined, 'still cooling after an hour');
  assert.equal(pickRoute([C], state, now + BILLING_COOLDOWN_MS + 1)?.provider.name, 'c-quota');
});

test('a 402 that names a rate limit cools the key for the wait it asks, not for hours', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([C], state, now)!;
  recordOutcome(
    state,
    route,
    {
      ok: false,
      status: 402,
      detail:
        '{"status":402,"success":false,"error":{"code":"FREE_LIMIT","message":"Free limit reached: 1 reply every 45 seconds per IP. Retry after 40s, or get unlimited replies with a Pollinations API key"}}',
    },
    now,
  );
  assert.equal(route.state.lastReason, 'quota', 'a rate limit is not a billing failure');
  assert.equal(pickRoute([C], state, now + 1_000), undefined, 'cooling for the wait it asked');
  assert.equal(
    pickRoute([C], state, now + 41_000)?.provider.name,
    'c-quota',
    'back after forty seconds, not after six hours',
  );
});

test('a 402 that names missing credit still cools the key for hours', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([C], state, now)!;
  recordOutcome(
    state,
    route,
    {
      ok: false,
      status: 402,
      detail:
        '{"error":{"code":"insufficient_credit","message":"Not enough credits to run this request"}}',
    },
    now,
  );
  assert.equal(route.state.lastReason, 'billing');
  assert.equal(pickRoute([C], state, now + 60 * 60_000), undefined, 'still cooling after an hour');
});

test('quota estimates skip a key at its per-minute ceiling', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([C], state, now)!;
  recordOutcome(state, route, { ok: true, status: 200 }, now);
  recordOutcome(state, route, { ok: true, status: 200 }, now);
  assert.equal(pickRoute([C], state, now), undefined, 'minute ceiling reached');
  assert.equal(pickRoute([C], state, now + 61_000)?.provider.name, 'c-quota');
});

test('token limits are counted from what a request used', () => {
  const withTokens: FreeProvider = {
    name: 'd-tokens',
    baseUrl: 'http://d',
    model: 'd-1',
    tokensPerDay: 100,
    trainingPolicy: 'no',
  };
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([withTokens], state, now)!;
  recordOutcome(state, route, { ok: true, status: 200 }, now);
  recordTokens(state, route, 120, now);
  assert.equal(pickRoute([withTokens], state, now), undefined, 'over the daily token allowance');
  assert.equal(pickRoute([withTokens], state, now + 86_400_001)?.provider.name, 'd-tokens');
});

test('a model the provider no longer serves leaves the chain', () => {
  process.env.B_KEY = 'secret';
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([B], state, now)!;
  recordOutcome(state, route, { ok: false, status: 404, detail: 'model_not_found' }, now);
  assert.equal(route.state.lastReason, 'retired');
  assert.equal(pickRoute([B], state, now + 60_000), undefined, 'out for the retirement window');
  assert.equal(pickRoute([B], state, now + RETIRED_MS + 1)?.provider.name, 'b-keyed');
  delete process.env.B_KEY;
});

test('a chain that is cooling says how long, not to add a key', async () => {
  const fetchFn = (async () =>
    new Response(JSON.stringify({ error: { code: 'rate_limit' } }), {
      status: 429,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  const body = { model: 'anything', messages: [{ role: 'user', content: 'hi' }] };
  const first = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: body,
  });
  assert.equal(first.statusCode, 503);
  assert.match(first.body, /busy right now/);
  assert.match(first.body, /minute/);
  assert.doesNotMatch(first.body, /Add a free provider key/);
  const second = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { ...body, messages: [{ role: 'user', content: 'again' }] },
  });
  assert.equal(second.statusCode, 503);
  assert.match(second.body, /minute/, 'the wait is named while the provider cools');
  assert.doesNotMatch(second.body, /Add a free provider key/);
  handle.close();
});

/*
 * The mixed case: a road refused the size, and the only road that fits is cooling. Measured
 * 2026-12-24 on a keyless build, the request was 4,990 characters, the only keyless road takes 27,
 * and the app said every provider was busy and to try again in five minutes. Nothing was busy and
 * no wait would have made the request smaller, so the sentence has to carry both facts.
 */
const tooLong = { model: 'anything', messages: [{ role: 'user', content: 'x'.repeat(600) }] };
const tinyRoad: FreeProvider = {
  name: 'tiny-road',
  baseUrl: 'http://t',
  model: 't-1',
  trainingPolicy: 'no',
  requestChars: 27,
  carriesTurn: false,
};

test('a request the free roads cannot take, with only a cooling road left, names both causes', async () => {
  const fetchFn = (async () => okResponse('a-keyless')) as unknown as typeof fetch;
  const { app, handle } = gateway([tinyRoad, A], fetchFn);
  const route = pickRoute([A], handle.state, Date.now())!;
  recordOutcome(handle.state, route, { ok: false, status: 500 }, Date.now());
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: tooLong,
  });
  handle.close();
  assert.equal(answer.statusCode, 503);
  assert.match(answer.body, /characters/);
  assert.match(answer.body, /takes 27/, 'the size is named with the ceiling that refused it');
  assert.match(answer.body, /will clear on its own/, 'no wait was named, so none is quoted');
  assert.doesNotMatch(answer.body, /about \d+ minute/, 'an invented window is the defect itself');
});

test('the wait is quoted when the provider named it, and never without the size', async () => {
  const fetchFn = (async () => okResponse('a-keyless')) as unknown as typeof fetch;
  const { app, handle } = gateway([tinyRoad, A], fetchFn);
  const route = pickRoute([A], handle.state, Date.now())!;
  recordOutcome(handle.state, route, { ok: false, status: 429, retryAfterMs: 300_000 }, Date.now());
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: tooLong,
  });
  handle.close();
  assert.equal(answer.statusCode, 503);
  assert.match(answer.body, /characters/);
  assert.match(answer.body, /free again in about 5 minutes/, 'the provider named this window');
});

// The caller sees the same 503 either way, so the log is the only place a cold connection can be
// Told apart from a starving one.
test('the log names a cooling wait instead of blaming the request', async () => {
  const lines: string[] = [];
  const real = console.warn;
  console.warn = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  };
  try {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: { code: 'rate_limit' } }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const { app, handle } = gateway([A], fetchFn);
    const body = { model: 'anything', messages: [{ role: 'user', content: 'hi' }] };
    await app.inject({ method: 'POST', url: '/v1/free-tier/chat/completions', payload: body });
    await app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: { ...body, messages: [{ role: 'user', content: 'again' }] },
    });
    handle.close();
  } finally {
    console.warn = real;
  }
  const cooling = lines.filter((line) => line.includes('no provider can serve'));
  assert.ok(cooling.length > 0, 'the refusal was logged');
  assert.match(
    cooling[cooling.length - 1] ?? '',
    /cooling \d+s more/,
    'the wait is named in the log, not left as a bare refusal',
  );
});

test('a keyless daily cap cools until midnight UTC, not for a minute', () => {
  const state = createRouterState();
  const now = Date.parse('2026-12-14T10:14:00.000Z');
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    {
      ok: false,
      status: 402,
      detail: '{"code":"FREE_LIMIT","message":"Free limit reached: 100 replies a day per IP."}',
    },
    now,
  );
  const until = route.state.cooldownUntil;
  assert.equal(until, Date.parse('2026-12-15T00:00:00.000Z'), 'cooled to the next midnight UTC');
  assert.ok(until - now > 60 * 60_000, 'not a minute');
});

test('the whole request stops at its budget instead of walking every provider', async () => {
  const calls: string[] = [];
  const slow = (async (url: string) => {
    calls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 40));
    return new Response(JSON.stringify({ error: { code: 'server' } }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [A, B, C, A],
    fetchFn: slow,
    probe: false,
    requestBudgetMs: 50,
  });
  process.env.B_KEY = 'secret';
  const started = Date.now();
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  const spent = Date.now() - started;
  assert.equal(answer.statusCode, 503);
  assert.ok(spent < 400, `answered at ${spent}ms instead of walking the chain`);
  assert.ok(calls.length < 4, `tried ${calls.length} of 4 providers`);
  handle.close();
  delete process.env.B_KEY;
});

test('isRetiredModel reads the provider message, not only the status', () => {
  assert.ok(
    isRetiredModel({ ok: false, status: 400, detail: '{"error":{"code":"model_not_found"}}' }),
  );
  assert.ok(isRetiredModel({ ok: false, status: 410, detail: 'This model has been retired' }));
  assert.ok(!isRetiredModel({ ok: false, status: 429, detail: 'rate limit' }));
});

test('isFailoverStatus covers network errors, rejected keys, retired models, 429 and 5xx', () => {
  for (const status of [0, 401, 403, 404, 429, 502])
    assert.ok(isFailoverStatus(status), String(status));
  for (const status of [400, 413]) assert.ok(!isFailoverStatus(status), String(status));
});

test('gateway fails over from a 429 provider to the next one and caches the result', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('http://a'))
      return new Response(JSON.stringify({ error: { type: 'limit' } }), {
        status: 429,
        headers: { 'retry-after': '60', 'content-type': 'application/json' },
      });
    return okResponse('b');
  }) as unknown as typeof fetch;
  process.env.B_KEY = 'secret';
  const { app, handle } = gateway([A, B], fetchFn);
  const body = { model: 'anything', messages: [{ role: 'user', content: 'hi' }] };
  const first = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: body,
  });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  const second = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: body,
  });
  assert.equal(second.statusCode, 200);
  assert.equal(calls.length, 2, 'second identical request served from cache');
  handle.close();
  delete process.env.B_KEY;
});

test('gateway answers one product message when nothing can serve', async () => {
  delete process.env.B_KEY;
  const { app, handle } = gateway([B], (async () => okResponse('b')) as unknown as typeof fetch);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(res.statusCode, 503);
  const body = res.json();
  assert.match(body.error.message, /Nothing could answer this message/);
  assert.match(body.error.message, /Add a free provider key in Settings/);
  assert.match(body.error.message, /mark this conversation as not sensitive/);
  assert.equal(JSON.stringify(body).includes('b-keyed'), false, 'no provider name leaks');
  handle.close();
});

test('a provider that may serve gets an answer, not the refusal sentence', async () => {
  process.env.B_KEY = 'secret';
  const { app, handle } = gateway([B], (async () => okResponse('b')) as unknown as typeof fetch);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(String(res.body).includes('Nothing could answer this message'), false);
  handle.close();
  delete process.env.B_KEY;
});

test('no response that leaves the gateway names a provider, model, status or quota', async () => {
  process.env.B_KEY = 'secret';
  const failing = (async () =>
    new Response(
      JSON.stringify({ error: { message: 'b-keyed: model b-1 over quota, 429, retry later' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;
  const { app, handle } = gateway([B], failing);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  const text = res.body;
  for (const leak of ['b-keyed', 'b-1', '429', 'quota', 'retry later'])
    assert.equal(text.includes(leak), false, `leaked: ${leak}`);
  assert.equal(res.statusCode, 502);
  handle.close();
  delete process.env.B_KEY;
});

test('a stream is served, and it never names the provider', async () => {
  // This used to be a refusal test: the gateway answered 400 because it could not stream.
  // Now a stream request is served, and the thing worth holding is that the provider's own
  // Model name never reaches the caller inside the stream either.
  const fetchFn = (async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"model":"a-1","choices":[{"delta":{"content":"ok"}}]}\n\n',
            ),
          );
          controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [], stream: true },
  });
  assert.equal(res.statusCode, 200);
  assert.ok(!res.body.includes('a-1'));
  assert.ok(res.body.includes('"model":"x"'));
  handle.close();
});

test('a streamed answer reaches the caller chunk by chunk, in order', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
    'data: [DONE]\n\n',
  ];
  const fetchFn = (async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )) as unknown as typeof fetch;
  const { app } = gateway([A], fetchFn);
  const response = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', stream: true, messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers['content-type']), /text\/event-stream/);
  // The assistant text is held back by 64 characters and scanned before it is released.
  // Five characters therefore arrive as one chunk at the end, not as two live ones.
  assert.ok(response.body.includes('"Hello"'), 'the answer arrives whole');
  assert.ok(response.body.indexOf('Hello') < response.body.indexOf('[DONE]'), 'answer before end');
  assert.ok(response.body.trimEnd().endsWith('data: [DONE]'), 'the stream still closes last');
  await app.close();
});

test('status endpoint reports counters and key ids, never key values', async () => {
  process.env.B_KEY = 'super-secret-value';
  const { app, handle } = gateway([A, C], (async () => okResponse('a')) as unknown as typeof fetch);
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  const res = await app.inject({ method: 'GET', url: STATUS_PATH });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  const a = body.providers.find((p: { name: string }) => p.name === 'a-keyless');
  assert.equal(a.keyless, true);
  assert.equal(a.keys[0].usedToday, 1);
  assert.equal(JSON.stringify(body).includes('super-secret-value'), false);
  delete process.env.B_KEY;
  handle.close();
});

test('the answer a customer sees carries no provider or model name', () => {
  const upstream = JSON.stringify({
    id: 'chatcmpl-from-groq',
    object: 'chat.completion',
    model: 'openai/gpt-oss-20b',
    system_fingerprint: 'fp_groq',
    provider: 'Groq',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: {
          role: 'assistant',
          content: 'OK',
          extra_content: { google: { thought_signature: 'abc' } },
        },
      },
    ],
    usage: {
      total_tokens: 7,
      queue_time: 0.05,
      prompt_time: 0.004,
      completion_time: 0.018,
      total_time: 0.022,
      completion_tokens_details: { reasoning_tokens: 14 },
    },
  });
  const clean = sanitizeAnswer(upstream, 'mute');
  for (const name of ['groq', 'openai/', 'gpt-oss', 'google', 'system_fingerprint', 'provider'])
    assert.equal(clean.toLowerCase().includes(name), false, `${name} must not reach a caller`);
  const parsed = JSON.parse(clean);
  assert.equal(parsed.model, 'mute');
  assert.equal(parsed.choices[0].message.content, 'OK');
  assert.equal(parsed.usage.total_tokens, 7);
  assert.deepEqual(
    Object.keys(parsed.usage).sort(),
    ['total_tokens'],
    'usage carries no upstream timings',
  );
});

test('a scheduled probe drops a removed model and the request still answers', async () => {
  process.env.B_KEY = 'secret';
  let gone = false;
  const fetchFn = (async (url: string) => {
    if (gone && url.startsWith('http://b'))
      return new Response(JSON.stringify({ error: { code: 'model_not_found' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    return okResponse(url.startsWith('http://b') ? 'b' : 'a');
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, { ownerContent: false, chain: [B, A], fetchFn });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const before = await app.inject({ method: 'GET', url: STATUS_PATH });
  assert.equal(
    before.json().history.filter((row: { ok: boolean }) => row.ok).length >= 1,
    true,
    'the first probe is recorded',
  );

  // The provider removes the model between probes.
  gone = true;
  await handle.probe();
  const after = await app.inject({ method: 'GET', url: STATUS_PATH });
  const body = after.json();
  const b = body.providers.find((p: { name: string }) => p.name === 'b-keyed');
  assert.ok(b.retiredUntil, 'the removed model is out of the chain');
  const failure = body.history.find(
    (row: { provider: string; ok: boolean }) => row.provider === 'b-keyed' && !row.ok,
  );
  assert.equal(failure.status, 404);
  assert.ok(failure.checkedAt, 'the probe is recorded with its time');
  assert.equal(body.probeIntervalMs, PROBE_INTERVAL_MS);

  const request = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(request.statusCode, 200, 'the customer still gets an answer');
  assert.equal(request.json().choices[0].message.content, 'ok from a');
  assert.equal(JSON.stringify(request.json()).includes('b-keyed'), false, 'no provider name leaks');
  handle.close();
  delete process.env.B_KEY;
});

test('the status payload is refused without the owner access key', async () => {
  const key = 'k'.repeat(43);
  const app = Fastify();
  registerLocalAccess(app, 4331, { key, bearer: true });
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [A],
    fetchFn: (async () => okResponse('a')) as unknown as typeof fetch,
    probe: false,
  });
  const host = { host: 'localhost:4331' };
  const anonymous = await app.inject({ method: 'GET', url: STATUS_PATH, headers: host });
  assert.equal(anonymous.statusCode, 401, 'an anonymous request never sees provider names');
  const wrong = await app.inject({
    method: 'GET',
    url: STATUS_PATH,
    headers: { ...host, authorization: `Bearer ${'z'.repeat(43)}` },
  });
  assert.equal(wrong.statusCode, 401);
  const owner = await app.inject({
    method: 'GET',
    url: STATUS_PATH,
    headers: { ...host, authorization: `Bearer ${key}` },
  });
  assert.equal(owner.statusCode, 200);
  assert.equal(owner.json().providers[0].name, 'a-keyless');
  handle.close();
});

test('the self-check sends no budget to a keyless road, and keeps it for a keyed one', async () => {
  // Measured 2026-12-21: text.pollinations.ai answers 200 to a body without a budget and 400
  // "Invalid model or alias" to the same body with max_tokens 512. The self-check sent max_tokens 1
  // Straight to the road, so the probe itself was refused and the road was cooled as if it had
  // Gone, on every turn. The probe now leaves through the same normalizer as a turn, which is the
  // Only place that decides a road's envelope - so the fixture has to carry the road's own name.
  process.env.P_KEY = 'secret';
  const probe = async (provider: FreeProvider) => {
    const bodies: string[] = [];
    const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
      bodies.push(String(init?.body ?? ''));
      return okResponse('x');
    }) as unknown as typeof fetch;
    const app = Fastify();
    const handle = registerFreeTierGateway(app, {
      ownerContent: false,
      chain: [provider],
      fetchFn,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    handle.close();
    return bodies.find((body) => body.includes('"ping"'));
  };
  const keyless = await probe({
    name: 'pollinations',
    baseUrl: 'http://p',
    model: 'p-1',
    trainingPolicy: 'no',
  });
  const keyed = await probe({
    name: 'pollinations',
    baseUrl: 'http://q',
    model: 'q-1',
    keyEnv: 'P_KEY',
    trainingPolicy: 'no',
  });
  assert.ok(keyless, 'the keyless road was probed');
  assert.ok(keyed, 'the keyed road was probed');
  assert.equal(
    JSON.parse(keyless).max_tokens,
    undefined,
    'the keyless self-check carried a budget the road refuses',
  );
  assert.equal(JSON.parse(keyed).max_tokens, 1, 'the keyed self-check lost its budget');
  delete process.env.P_KEY;
});

test('a keyless body carries none of the fields the road refuses', () => {
  // The keyless road answers 400 "Invalid model or alias" to a body carrying any of these, one at a
  // Time: measured 2026-12-18 for the tool fields and the stream, 2026-12-21 for max_tokens. The
  // Normalizer is the one place that decides the envelope, so one body carrying all eight proves
  // The whole list is stripped rather than the one field a test happened to name.
  const everything = {
    model: 'openai',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ type: 'function', function: { name: 'look' } }],
    tool_choice: 'auto',
    parallel_tool_calls: false,
    stream: true,
    stream_options: { include_usage: true },
    store: false,
    max_tokens: 512,
    max_completion_tokens: 512,
  };
  const out = outboundBody(everything, { name: 'pollinations' }, undefined);
  for (const key of [
    'tools',
    'tool_choice',
    'parallel_tool_calls',
    'stream',
    'stream_options',
    'store',
    'max_tokens',
    'max_completion_tokens',
  ])
    assert.equal(key in out, false, `${key} reached the keyless road`);
  assert.deepEqual(Object.keys(out).sort(), ['messages', 'model']);
});

test('a 400 names the fields the normalizer dropped', async () => {
  // The road refuses with a message about a model name, never about the field it refused, so the
  // Line has to carry the list or the next reader bisects the body by hand.
  const lines: string[] = [];
  const warn = console.warn;
  const info = console.info;
  console.warn = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
  console.info = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
  try {
    const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
      // The startup probe answers, so the road is not cooled before the turn: this test is about
      // The line a refused turn writes, not about the probe.
      if (String(init?.body ?? '').includes('"ping"')) return okResponse('x');
      return new Response(JSON.stringify({ error: { message: 'Invalid model or alias' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const app = Fastify();
    const handle = registerFreeTierGateway(app, {
      ownerContent: false,
      chain: [{ name: 'pollinations', baseUrl: 'http://p', model: 'openai', trainingPolicy: 'no' }],
      fetchFn,
    });
    await app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: {
        model: 'openai',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ type: 'function', function: { name: 'look' } }],
        stream: true,
        max_tokens: 512,
      },
    });
    handle.close();
  } finally {
    console.warn = warn;
    console.info = info;
  }
  const named = lines.find((line) => line.includes('dropped='));
  assert.ok(named, `no line named the dropped fields: ${lines.join(' | ')}`);
  for (const field of ['tools', 'stream', 'max_tokens'])
    assert.ok(named.includes(field), `${field} was dropped but not named: ${named}`);
});

test('a turn that fits the keyless road reaches it, and is not trimmed to its ceiling', async () => {
  // Measured 2026-12-21, 46 seconds apart so the road's own window cannot explain a refusal: a
  // 27-character message answered 200, and 39, 53, 65, 113, 200 and 4,451 characters were each
  // Refused with 400 "Invalid model or alias". A turn's prompt is about 4,500 characters, so the
  // Road is filtered out before the call, and the size the gateway fits an inbound turn to comes
  // From the roads that can carry one.
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const keyless = freeTierChain.filter((provider) => provider.name === 'pollinations');
  assert.equal(keyless.length, 1, 'the shipped keyless record');
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''));
    return okResponse('x');
  }) as unknown as typeof fetch;
  const long = 'a'.repeat(4_485);
  const ask = (app: ReturnType<typeof Fastify>) =>
    app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: { model: 'openai', messages: [{ role: 'user', content: long }] },
    });

  // No key at all: the keyless road is the only one left, and it takes the turn whole. The ceiling
  // is the provider's own 16,000 characters, so a 4,485-character turn is a request it can answer.
  const alone = gateway([...keyless], fetchFn);
  const reply = await ask(alone.app);
  alone.handle.close();
  assert.equal(reply.statusCode, 200, 'a turn that fits the keyless road reaches it');
  assert.equal(sent.length, 1, 'the road was asked once');
  assert.ok(
    sent[0]!.includes(long),
    'the body carried the whole turn rather than a trimmed copy of it',
  );

  // A road that can carry the turn sits beside it: the keyless ceiling trims nothing.
  const keyed: FreeProvider = {
    name: 'keyed',
    baseUrl: 'http://k',
    model: 'm',
    keyEnv: 'K_KEY',
    trainingPolicy: 'no',
  };
  process.env.K_KEY = 'k';
  const together = gateway([keyed, ...keyless], fetchFn);
  const answered = await ask(together.app);
  together.handle.close();
  delete process.env.K_KEY;
  assert.equal(
    answered.statusCode,
    200,
    `the keyless ceiling refused a turn a keyed road could take: ${answered.body}`,
  );
  assert.match(String(sent.at(-1)), /aaaa/, 'the keyed road was handed the prompt');
});

/*
 * The guard the size refusal needs: every way this path can end, driven through the app, names the
 * cause it stands for. The builders have their own tests, and those stay green if someone reorders
 * the branches in the handler; this one does not.
 *
 * Measured 2026-12-25 on a keyless build: the request was 4,990 characters, the only keyless road
 * takes 27, and the answer said every provider was busy. Main then answered "no provider that may
 * see this conversation is available, add a free provider key", which is advice about a key when
 * the cause was the length. Neither sentence is allowed back.
 */
test('every ending of the size path names its own cause and no other', async () => {
  // A fixture road, because the shipped keyless road takes 16,000 characters now and the sentences
  // this guards are the ones a refusal produces. carriesTurn false is load-bearing: without it the
  // inbound fit trims to 30 and the answer is a 413 instead of the sentence.
  const keyless: FreeProvider[] = [
    {
      name: 'tiny-keyless',
      baseUrl: 'http://t',
      model: 't-1',
      trainingPolicy: 'no',
      requestChars: 30,
      carriesTurn: false,
    },
  ];
  const fetchFn = (async () => okResponse('x')) as unknown as typeof fetch;
  const long = 'a'.repeat(4_485);
  const ask = (app: ReturnType<typeof Fastify>, content: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: { model: 'openai', messages: [{ role: 'user', content }] },
    });

  // No key at all: the missing key is the constraint, and the road's ceiling is the second clause
  // So the sentence is not misleading, without telling anyone to shorten a message that cannot be
  // Made to fit.
  const alone = gateway([...keyless], fetchFn);
  const noKey = await ask(alone.app, long);
  const small = await ask(alone.app, 'hi');
  alone.handle.close();
  assert.equal(noKey.statusCode, 503);
  assert.match(noKey.json().error.message, /key/i);
  assert.match(noKey.json().error.message, /30 characters/);
  assert.doesNotMatch(noKey.json().error.message, /busy/i);
  assert.doesNotMatch(noKey.json().error.message, /shorten/i);
  // 62 characters of envelope, 2 of message: the ceiling is about the message, so this is sent.
  assert.equal(small.statusCode, 200, 'a request the keyless road can take is still sent');

  // A key beside it: the long request is not refused at all, it goes to the road that can carry it.
  process.env.K_KEY = 'k';
  const keyed: FreeProvider = {
    name: 'keyed',
    baseUrl: 'http://k',
    model: 'm',
    keyEnv: 'K_KEY',
    trainingPolicy: 'no',
  };
  const together = gateway([keyed, ...keyless], fetchFn);
  const carried = await ask(together.app, long);
  together.handle.close();
  delete process.env.K_KEY;
  assert.equal(carried.statusCode, 200, 'a keyed road that can carry the turn takes it');
});

/*
 * The two sides of the keyless ceiling, stated in the characters the road's number is about.
 *
 * Measured 2026-12-21: a 27-character message answered 200, and 39, 53, 65, 113, 200 and 4,451
 * characters were each refused. So 2 characters must be sent and 39 must not, and neither of those
 * is a statement about the JSON envelope, which is 62 characters before the message starts.
 */
test('the smallest possible request is sent to the keyless road, because the ceiling is the message', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const keyless = freeTierChain.filter((provider) => provider.name === 'pollinations');
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''));
    return okResponse('a-keyless');
  }) as unknown as typeof fetch;
  const alone = gateway([...keyless], fetchFn);
  const reply = await alone.app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'openai', messages: [{ role: 'user', content: 'hi' }] },
  });
  alone.handle.close();
  assert.equal(reply.statusCode, 200, 'the smallest body reaches the road');
  assert.equal(sent.length, 1, 'the road was actually asked');
});

test("a message over a road's own ceiling is refused, and the sentence names that ceiling", async () => {
  // The shipped keyless road now takes 16,000 characters, so the refusal sentence is driven through
  // a road whose ceiling is small enough to reach: 30 characters, and carriesTurn false so the
  // inbound fit does not trim the request to it first and turn the sentence into a 413.
  const keyless: FreeProvider[] = [
    {
      name: 'tiny-keyless',
      baseUrl: 'http://t',
      model: 't-1',
      trainingPolicy: 'no',
      requestChars: 30,
      carriesTurn: false,
    },
  ];
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''));
    return okResponse('a-keyless');
  }) as unknown as typeof fetch;
  const alone = gateway([...keyless], fetchFn);
  const reply = await alone.app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'openai', messages: [{ role: 'user', content: 'a'.repeat(39) }] },
  });
  alone.handle.close();
  assert.equal(reply.statusCode, 503, 'the size is still refused');
  assert.match(reply.json().error.message, /30 characters/, "the ceiling it names is the road's");
  assert.doesNotMatch(reply.json().error.message, /busy/i);
  assert.equal(sent.length, 0, 'nothing was sent to a road that cannot take it');
});

/*
 * A shape the size counter cannot read must not be read as zero. Zero fits every road, so a gate
 * that cannot see would send a request nobody measured to the road that can take the least, and
 * would say afterwards that it fitted. The answer says the reading failed, and nothing is sent.
 */
test('a request the size counter cannot read is refused, not treated as fitting', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const keyless = freeTierChain.filter((provider) => provider.name === 'pollinations');
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''));
    return okResponse('a-keyless');
  }) as unknown as typeof fetch;
  const alone = gateway([...keyless], fetchFn);
  const reply = await alone.app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: {
      model: 'openai',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'hi' },
            { type: 'image_url', image_url: { url: 'https://example.invalid/a.png' } },
          ],
        },
      ],
    },
  });
  alone.handle.close();
  assert.equal(reply.statusCode, 503, 'an unreadable size is not a fit');
  assert.match(reply.json().error.message, /could not be measured/);
  assert.match(reply.json().error.message, /not text/);
  assert.doesNotMatch(reply.json().error.message, /characters/, 'no ceiling it did not exceed');
  assert.equal(sent.length, 0, 'nothing was sent to a road that was never measured');
});

test('the self-check removes a model the provider no longer serves', async () => {
  process.env.B_KEY = 'secret';
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ error: { code: 'model_not_found' } }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, { ownerContent: false, chain: [B], fetchFn });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(calls.length >= 1, 'the self-check ran');
  const res = await app.inject({ method: 'GET', url: STATUS_PATH });
  assert.ok(res.json().providers[0].retiredUntil, 'the model is retired');
  const request = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(request.statusCode, 503, 'a retired model is not tried again');
  handle.close();
  delete process.env.B_KEY;
});

test('every status row states its health and its last latency', async () => {
  process.env.B_KEY = 'secret';
  delete process.env.N_KEY;
  const fetchFn = (async (url: string) => {
    if (url.startsWith('http://b'))
      return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
    return okResponse('a');
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, { ownerContent: false, chain: [A, B, N], fetchFn });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const body = (await app.inject({ method: 'GET', url: STATUS_PATH })).json();
  const row = (name: string) =>
    body.providers.find((provider: { name: string }) => provider.name === name);
  assert.equal(row('a-keyless').health, 'healthy');
  assert.equal(row('b-keyed').health, 'unreachable');
  assert.equal(row('n-needs-two').health, 'unconfigured', 'a missing key is not "in the chain"');
  for (const name of ['a-keyless', 'b-keyed'])
    assert.equal(typeof row(name).lastLatencyMs, 'number', `${name} reports its probe latency`);
  assert.ok(row('a-keyless').lastCheckedAt, 'each probed row carries its check time');
  assert.equal(row('n-needs-two').lastLatencyMs, undefined, 'an unconfigured row has no probe');
  assert.equal(body.counts.healthy, 1);
  assert.equal(body.counts.unreachable, 1);
  assert.equal(body.counts.unconfigured, 1);
  assert.equal(JSON.stringify(body).includes('a-1'), true, 'the owner sees which model is in use');
  handle.close();
  delete process.env.B_KEY;
});

test('the shipped chain keeps the keyless tier last, after the local model', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const order = freeTierChain.map((provider) => provider.name);
  // Groq is a keyed hop again: the stored key answers 200, and it sits behind Gemini so a
  // Gemini quota refusal still answers. The keyless tier stays last.
  assert.ok(order.includes('groq'), `groq left the chain: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('groq') < order.indexOf('pollinations'),
    `a keyed hop must come before the keyless tier: ${order.join(' > ')}`,
  );
  assert.ok(order.includes('gemini'), `gemini left the chain: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('ollama') < order.indexOf('pollinations'),
    `the keyless tier must come after the local model: ${order.join(' > ')}`,
  );
  assert.equal(order.at(-1), 'pollinations', 'the keyless tier is the last resort');
});

test('a 429 from Gemini on the shipped chain answers from the next keyed provider without naming it', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  process.env.GEMINI_API_KEY = 'gemini-key';
  process.env.ZAI_API_KEY = 'zai-key';
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('https://generativelanguage.googleapis.com'))
      return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }), {
        status: 429,
        headers: { 'retry-after': '30', 'content-type': 'application/json' },
      });
    return okResponse('zai');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([...freeTierChain], fetchFn, true);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(res.statusCode, 200);
  // The owner's order puts the keyless flm directly after Gemini, so that is the next hop a 429
  // Reaches. It is named here as flm's own URL, not as another keyed provider.
  assert.deepEqual(calls, [
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    'https://flm.stonech.at/v1/chat/completions',
  ]);
  const text = res.body;
  // The stub's own text says "ok from zai", so the leak check covers the layer only.
  for (const leak of ['gemini', '429', 'quota', 'generativelanguage'])
    assert.equal(text.toLowerCase().includes(leak), false, `leaked: ${leak}`);
});

test('a timed-out attempt keeps the provider out for a minute', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 0, timedOut: true }, now);
  assert.equal(pickRoute([A], state, now + 59_000), undefined, 'still out at 59 s');
  assert.ok(pickRoute([A], state, now + TIMEOUT_COOLDOWN_MS + 1_000), 'back after a minute');
});

test('a provider that hangs costs the attempt ceiling, not the request', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string, init: { signal?: AbortSignal }) => {
    calls.push(url);
    if (url.startsWith('http://a'))
      await new Promise((_, reject) => {
        // A ref'd timer keeps the loop alive: AbortSignal.timeout's own timer is unref'd.
        const hang = setTimeout(() => reject(new Error('never answered')), 5_000);
        init.signal?.addEventListener('abort', () => {
          clearTimeout(hang);
          reject(new Error('aborted'));
        });
      });
    return okResponse('b');
  }) as unknown as typeof fetch;
  process.env.B_KEY = 'secret';
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [A, B],
    fetchFn,
    probe: false,
    cache: false,
    attemptTimeoutMs: 50,
  });
  const started = Date.now();
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  const elapsed = Date.now() - started;
  assert.equal(res.statusCode, 200);
  assert.ok(elapsed < 2_000, `failover cost ${elapsed} ms, not the whole request budget`);
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  handle.close();
  delete process.env.B_KEY;
});

test('the gateway lists the one model a caller may ask for, and names no provider', async () => {
  const { app, handle } = gateway([A], (async () => okResponse('a')) as unknown as typeof fetch);
  const res = await app.inject({ method: 'GET', url: '/v1/free-tier/models' });
  assert.equal(res.statusCode, 200);
  const body = res.json() as { object: string; data: { id: string }[] };
  assert.equal(body.object, 'list');
  assert.deepEqual(
    body.data.map((model) => model.id),
    ['free-tier'],
  );
  assert.ok(!res.body.includes('a-1'));
  handle.close();
});

test('the keyed retry is taken once, only at the keyless landing and only inside the budget', () => {
  process.env.B_KEY = 'a-key';
  try {
    const state = createRouterState();
    const now = Date.now();
    const options = { ownerContent: false };
    const first = rawPickRoute([B], state, now, options)!;
    // A server failure keeps the provider out for its own short window, not a quota one.
    recordOutcome(state, first, { ok: false, status: 500 }, now);
    const afterWindow = now + FAILURE_COOLDOWN_MS + 1;

    assert.equal(
      keyedRetryRoute([B, A], 1, state, [B.name], now + 1_000, now + 1_000, options),
      undefined,
      'a provider still cooling down is not waited for',
    );
    // The reply started a second before the moment being judged, so it is inside the budget.
    const startedAt = afterWindow - 1_000;
    assert.equal(
      keyedRetryRoute([B, A], 1, state, [B.name], startedAt, afterWindow, options),
      undefined,
      'a provider this reply already tried is not retried',
    );
    assert.equal(
      keyedRetryRoute([B, A], 1, state, [], startedAt, afterWindow, options)?.provider.name,
      B.name,
      'the keyed provider is retried once its cooldown has expired',
    );
    assert.equal(
      keyedRetryRoute([B, A], 1, state, [], now, now + 8_000, options),
      undefined,
      'past the budget the reply goes to the keyless tier instead of retrying',
    );
    assert.equal(
      keyedRetryRoute([A], 0, state, [], now, now + 1_000, options),
      undefined,
      'a chain with no keyed provider has nothing to retry',
    );
    assert.equal(
      keyedRetryRoute([A, B], 0, state, [], now, now + 1_000, options),
      undefined,
      'a keyed provider the chain puts below the keyless one is not pulled forward',
    );
  } finally {
    delete process.env.B_KEY;
  }
});

test('the chain counters separate keyed from keyless attempts and count failures', async () => {
  process.env.B_KEY = 'a-key';
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('http://b'))
      return new Response(JSON.stringify({ error: 'quota' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '900' },
      });
    return okResponse('a');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([B, A], fetchFn);
  const owner = await app.inject({
    method: 'GET',
    url: STATUS_PATH,
  });
  const before = owner.json().chain;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ model: 'free', messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, ['http://b/chat/completions', 'http://a/chat/completions']);
  const after = (
    await app.inject({
      method: 'GET',
      url: STATUS_PATH,
    })
  ).json().chain;
  assert.equal(after.attempts - before.attempts, 2, 'both calls are attempts, the failed one too');
  assert.equal(after.failures - before.failures, 1, 'the 429 is counted as a failure');
  assert.equal(after.attemptsByClass.keyed - before.attemptsByClass.keyed, 1);
  assert.equal(after.attemptsByClass.keyless - before.attemptsByClass.keyless, 1);
  // A local reply can finish inside a millisecond, so the mean is a number here and not
  // Necessarily above zero; null would mean the reply was never timed at all.
  assert.equal(typeof after.ttft.e2eMeanMs, 'number', 'the reply the owner saw was timed');
  assert.equal(typeof after.ttft.keylessMeanMs, 'number', 'the keyless attempt was timed');
  assert.equal(after.ttft.keyedMeanMs, null, 'the failed keyed attempt has no time to first token');
  await app.close();
  delete process.env.B_KEY;
});

test('a body over the provider ceiling is trimmed on the way in, not refused', async () => {
  const small: FreeProvider = {
    name: 'small',
    baseUrl: 'http://s',
    model: 's-1',
    trainingPolicy: 'no',
    requestChars: 400,
  };
  let sent = '';
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    sent = String(init?.body ?? '');
    return okResponse('small');
  }) as unknown as typeof fetch;
  const { app } = gateway([small], fetchFn);
  const filler = 'x'.repeat(200);
  const request = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: {
      model: 'free-tier',
      messages: [
        { role: 'user', content: filler },
        { role: 'assistant', content: filler },
        { role: 'user', content: filler },
      ],
    },
  });
  assert.equal(request.statusCode, 200, 'the turn is still answered');
  assert.ok(sent.length <= 400, `the provider saw ${sent.length} characters, not the whole body`);
  assert.ok(
    (JSON.parse(sent).messages as unknown[]).length < 3,
    'the oldest message is the one that went',
  );
});

// A provider ceiling above the gateway's own hard limit used to trim a body into the refusal band:
// Fitted to 16,000 and then refused for being over REQUEST_SIZE_LIMIT.
test('a provider ceiling above the hard limit still trims below the hard limit', async () => {
  const roomy: FreeProvider = {
    name: 'roomy',
    baseUrl: 'http://r',
    model: 'r-1',
    trainingPolicy: 'no',
    requestChars: 16_000,
  };
  let sent = '';
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    sent = String(init?.body ?? '');
    return okResponse('roomy');
  }) as unknown as typeof fetch;
  const { app } = gateway([roomy], fetchFn);
  // A body just over the hard limit but under the provider ceiling: the old target saw nothing to
  // Trim and refused it, and the fixed target drops the oldest message to get under the limit.
  const request = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: {
      model: 'free-tier',
      messages: [
        { role: 'assistant', content: 'x'.repeat(15_200) },
        { role: 'user', content: 'y'.repeat(400) },
      ],
    },
  });
  assert.equal(request.statusCode, 200, 'the turn is answered instead of refused');
  assert.ok(sent.length > 0, 'the provider was asked');
  assert.ok(
    sent.length <= REQUEST_SIZE_LIMIT,
    `the provider saw ${sent.length} characters, over the ${REQUEST_SIZE_LIMIT} hard limit`,
  );
});

test('a body that cannot fit is refused with the plain sentence and never sent', async () => {
  const tiny: FreeProvider = {
    name: 'tiny',
    baseUrl: 'http://t',
    model: 't-1',
    trainingPolicy: 'no',
    requestChars: 120,
  };
  let calls = 0;
  const fetchFn = (async () => {
    calls += 1;
    return okResponse('tiny');
  }) as unknown as typeof fetch;
  const { app } = gateway([tiny], fetchFn);
  const request = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'free-tier', messages: [{ role: 'user', content: 'y'.repeat(400) }] },
  });
  assert.equal(request.statusCode, 413);
  assert.equal(request.json().error.message, REQUEST_OVER_BUDGET);
  assert.equal(calls, 0, 'no provider was asked to take a body that cannot fit');
  assert.equal(JSON.stringify(request.json()).includes('tiny'), false, 'no provider name leaks');
});

// A held-out set has to come from what the app really received, so the journal is written from the
// Route that serves the request, not from a caller that remembers to do it.
test('a configured journal keeps the newest user text of a served request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-gw-'));
  const path = join(dir, 'requests.jsonl');
  process.env.MUTE_REQUEST_JOURNAL = path;
  const { app, handle } = gateway([A], (async () => okResponse('a')) as unknown as typeof fetch);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: {
      model: 'anything',
      messages: [{ role: 'user', content: 'write the brief and send it' }],
    },
  });
  assert.equal(res.statusCode, 200);
  handle.close();
  delete process.env.MUTE_REQUEST_JOURNAL;
  let text = '';
  for (let attempt = 0; attempt < 50 && !text; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      text = await readFile(path, 'utf8');
    } catch {
      // The write is fire-and-forget, so the file may not be there yet.
    }
  }
  assert.ok(text, 'the journal was never written');
  const line = JSON.parse(text.trim().split('\n')[0]!) as { ask: string; difficulty: string };
  assert.equal(line.ask, 'write the brief and send it');
  assert.equal(line.difficulty, 'standard');
});

test('a throttled primary hands the turn over, and a throttled fallback hands it back', async () => {
  // The owner's rule: the failover works in both directions inside one turn. The refusal names a
  // Rate limit (FREE_LIMIT), so it cools the key for the wait it asks rather than the account for
  // Six hours, which is what lets the same gateway be asked again in the other direction.
  const calls: string[] = [];
  const throttle = () =>
    new Response(
      JSON.stringify({
        error: { code: 'FREE_LIMIT', message: 'Free limit reached. Retry after 40s' },
      }),
      { status: 402, headers: { 'content-type': 'application/json' } },
    );
  process.env.B_KEY = 'secret';
  try {
    let keyedDown = true;
    let keylessDown = false;
    const fetchFn = (async (url: string) => {
      calls.push(url);
      if (url.startsWith('http://b')) return keyedDown ? throttle() : okResponse('b');
      if (url.startsWith('http://a')) return keylessDown ? throttle() : okResponse('a');
      return okResponse('?');
    }) as unknown as typeof fetch;
    const { app, handle } = gateway([B, A], fetchFn);
    const body = { model: 'anything', messages: [{ role: 'user', content: 'hi' }] };

    const first = await app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: body,
    });
    assert.equal(
      first.statusCode,
      200,
      `the fallback answered instead of the user seeing 402: ${first.body}`,
    );
    assert.deepEqual(calls.slice(0, 2), ['http://b/chat/completions', 'http://a/chat/completions']);
    assert.match(first.body, /ok from a/, 'the keyless provider is the one that answered');

    // The other direction needs its own router state: the first request cooled both keys for the
    // Wait they asked, which is the gateway working, not a reason to expect them back at once.
    calls.length = 0;
    keyedDown = false;
    keylessDown = true;
    handle.close();
    const reverse = gateway([B, A], fetchFn);
    const second = await reverse.app.inject({
      method: 'POST',
      url: '/v1/free-tier/chat/completions',
      payload: { ...body, messages: [{ role: 'user', content: 'again' }] },
    });
    assert.equal(second.statusCode, 200);
    assert.ok(!second.body.includes('402'), 'the reply never carries the provider status');
    assert.ok(
      calls.includes('http://b/chat/completions'),
      `the keyed provider was asked again: ${calls.join(', ')}`,
    );
    assert.match(second.body, /ok from b/, 'the keyed provider is the one that answered');
    reverse.handle.close();
  } finally {
    delete process.env.B_KEY;
  }
});

test('the real chain ends at pollinations, and a chain that is entirely cooling says how long', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  // Ten rows since gpt-oss-20b was added ahead of 120b on 2026-12-15: the 120b allowance was
  // Down to 8 requests while 20b held 99, and the chain should reach for headroom first. Fourteen
  // Since the local model road joined ahead of the keyless tier on 2026-12-25, which is why the
  // Last row is still pollinations.
  assert.equal(freeTierChain.length, 14, 'the chain the deployment actually walks');
  assert.equal(freeTierChain.at(-1)?.name, 'pollinations', 'the keyless provider is last');
  // With every key unset, only pollinations can serve; when it refuses, the owner hears the wait
  // In minutes instead of being told to add a key.
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return new Response(
      JSON.stringify({
        error: { code: 'FREE_LIMIT', message: 'Free limit reached. Retry after 40s' },
      }),
      { status: 402, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([...freeTierChain], fetchFn);
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(answer.statusCode, 503, `the whole chain is spent: ${answer.body}`);
  assert.match(answer.body, /minute/, 'the wait is named');
  assert.doesNotMatch(answer.body, /Add a free provider key/, 'not a demand for a key');
  assert.ok(calls.length >= 1, 'the keyless provider was tried');
  handle.close();
});

test('a request walks at most two roads and never asks the same provider twice', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    // A 500 is a failover status, so the gateway walks on; it is not a refusal that names a wait.
    return new Response(JSON.stringify({ error: { message: 'busy' } }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  process.env.B_KEY = 'secret';
  const { app, handle } = gateway([A, B, C], fetchFn);
  const refused = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  handle.close();
  delete process.env.B_KEY;
  assert.equal(refused.statusCode, 503);
  // Two roads, each asked once: the third provider is not tried and no provider repeats.
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  assert.match(refused.body, /tried once and none answered: a-keyless, then b-keyed/);
});

test('a provider that refuses its own model name is cooled for two minutes and the request walks on', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('http://a'))
      return new Response(
        JSON.stringify({
          success: false,
          error: { message: 'Invalid model or alias: "openai/gpt-6-luna:classic".' },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    return okResponse('b');
  }) as unknown as typeof fetch;
  process.env.B_KEY = 'secret';
  const { app, handle } = gateway([A, B], fetchFn);
  const first = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(first.statusCode, 200, 'the second road answered instead of the turn ending');
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  handle.close();
  delete process.env.B_KEY;

  // A refused model name is our request shape, not the provider being busy: the road answered 200
  // Seconds earlier, and measured 2026-12-17 the same request without an empty tools array is a
  // 200. It stays out for two minutes, enough to keep a retry loop off the provider and short
  // Enough that a fixed request is not punished for the rest of the day.
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    { ok: false, status: 400, detail: 'Invalid model or alias: "x".' },
    now,
  );
  assert.ok(
    pickRoute([A], state, now + REQUEST_SHAPE_COOLDOWN_MS + 60_000),
    'available again after the short guard',
  );
  assert.ok(
    pickRoute([A], state, now + 60 * 60_000),
    'one bad request does not close the road for an hour',
  );

  // A keyed road gets the same short guard: the refusal is the request, not the key.
  process.env.B_KEY = 'secret';
  const keyedState = createRouterState();
  const keyedRoute = pickRoute([B], keyedState, now)!;
  recordOutcome(
    keyedState,
    keyedRoute,
    { ok: false, status: 400, detail: 'Invalid model or alias: "x".' },
    now,
  );
  assert.equal(
    pickRoute([B], keyedState, now + REQUEST_SHAPE_COOLDOWN_MS - 1_000),
    undefined,
    'still out inside the guard',
  );
  assert.ok(
    pickRoute([B], keyedState, now + REQUEST_SHAPE_COOLDOWN_MS + 1_000),
    'available again after it',
  );
  delete process.env.B_KEY;
});

test('a plain 400 stays the caller\u2019s fault and does not fail over', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ error: { message: 'messages: field required' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  process.env.B_KEY = 'secret';
  const { app, handle } = gateway([A, B], fetchFn);
  const refused = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  handle.close();
  delete process.env.B_KEY;
  assert.equal(refused.statusCode, 502);
  assert.deepEqual(
    calls,
    ['http://a/chat/completions'],
    'a malformed request is not retried elsewhere',
  );
});

test('a named wait is honoured on a server failure, not only on a quota status', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = rawPickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 503, retryAfterMs: 120_000 }, now);
  assert.equal(
    rawPickRoute([A], state, now + 60_000),
    undefined,
    'skipped inside the window the provider named',
  );
  assert.ok(rawPickRoute([A], state, now + 121_000), 'available again after it');
});

test('the named wait does not pre-empt the quota, auth or billing rules', () => {
  // A 429 is still a quota event: it spends the key's minute, so it is out either way.
  const quota = createRouterState();
  const now = Date.now();
  const quotaRoute = rawPickRoute([A], quota, now)!;
  recordOutcome(quota, quotaRoute, { ok: false, status: 429, retryAfterMs: 5_000 }, now);
  assert.equal(rawPickRoute([A], quota, now + 1_000), undefined, 'a quota status still cools');

  // A key that failed auth is not repaired by waiting the time the provider named.
  const auth = createRouterState();
  const authRoute = rawPickRoute([A], auth, now)!;
  recordOutcome(auth, authRoute, { ok: false, status: 401, retryAfterMs: 5_000 }, now);
  assert.equal(
    rawPickRoute([A], auth, now + 60_000),
    undefined,
    'auth keeps its own window, not the five seconds named',
  );
  assert.ok(rawPickRoute([A], auth, now + AUTH_COOLDOWN_MS + 1_000));

  // A 402 that names a wait inside a rate-limit body keeps the existing rule: the named wait.
  const throttled = createRouterState();
  const throttledRoute = rawPickRoute([A], throttled, now)!;
  recordOutcome(
    throttled,
    throttledRoute,
    { ok: false, status: 402, detail: 'FREE_LIMIT reached, retry after 40s' },
    now,
  );
  assert.equal(rawPickRoute([A], throttled, now + 30_000), undefined, 'inside the named wait');
  assert.ok(rawPickRoute([A], throttled, now + 41_000), 'back after it');

  // A 402 whose body says the account has no budget is still billing, not a wait.
  const billing = createRouterState();
  const billingRoute = rawPickRoute([A], billing, now)!;
  recordOutcome(
    billing,
    billingRoute,
    { ok: false, status: 402, detail: 'insufficient_credit, retry after 5s' },
    now,
  );
  assert.equal(rawPickRoute([A], billing, now + 10_000), undefined, 'billing is not a short wait');
});

test('the model sent upstream is the provider’s own, not the client’s alias', async () => {
  // The soak leg on main 1dce32fb sent `openai/gpt-6-luna:classic` - our OpenRouter default - to
  // Pollinations, which answered 400 "Invalid model or alias", cooled the key for 296 s, and left
  // Every following turn inside a cooling window: 69 turns, 0 answers.
  let sent: Record<string, unknown> | undefined;
  const fetchFn = (async (_url: string, init: { body?: string }) => {
    sent = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
    return okResponse('a');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: {
      model: 'openai/gpt-6-luna:classic',
      messages: [{ role: 'user', content: 'what is 2 plus 2' }],
    },
  });
  assert.equal(answer.statusCode, 200);
  assert.equal(sent?.model, 'a-1', 'the provider gets its own model, not the caller’s alias');
  handle.close();
});

test('an empty tools array is not sent upstream, because a provider refuses the whole call for it', async () => {
  // Measured 2026-12-17 against text.pollinations.ai with model `openai-fast`:
  //   No tools key          -> 200, model gpt-6-luna-classic
  //   Tools: []             -> 400 "Invalid model or alias: \"openai/gpt-6-luna:classic\""
  //   Tools: [one function] -> 400, the same body
  // The refusal names a model, so it read as our bad model name for a whole soak leg: 69 turns,
  // 0 answers, and every later turn inside the cooldown the 400 started.
  let sent: Record<string, unknown> | undefined;
  const fetchFn = (async (_url: string, init: { body?: string }) => {
    sent = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
    return okResponse('a');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'openai-fast', tools: [], messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal('tools' in (sent ?? {}), false, 'no empty tools array reaches the provider');
  handle.close();
});

test('a request with tools still sends them', async () => {
  let sent: Record<string, unknown> | undefined;
  const fetchFn = (async (_url: string, init: { body?: string }) => {
    sent = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
    return okResponse('a');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  const tools = [{ type: 'function', function: { name: 'noop', parameters: { type: 'object' } } }];
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'openai-fast', tools, messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.deepEqual(sent?.tools, tools, 'a real tool list is untouched');
  handle.close();
});

test('the keyless pollinations road carries no tools and every other road keeps them', () => {
  const tools = [{ type: 'function', function: { name: 'read_file', parameters: {} } }];
  const body = { model: 'openai-fast', messages: [{ role: 'user', content: 'hi' }], tools };
  const pollinations = { name: 'pollinations' };
  // Measured 2026-12-18: this body with tools is a 400 "Invalid model or alias" in 1194 ms, and the
  // Same body without the field is a 200.
  assert.equal('tools' in outboundBody(body, pollinations, undefined), false);
  assert.deepEqual(outboundBody(body, pollinations, 'a-key'), body, 'a keyed road is unchanged');
  assert.deepEqual(
    outboundBody(body, { name: 'groq' }, undefined),
    body,
    'another provider keeps them',
  );
  // Measured 2026-12-18 on the same endpoint: `tool_choice` without any `tools` is the same 400
  // "Invalid model or alias", so it is dropped with the list rather than left behind. That is the
  // Defect the first-run acceptance run hit after `tools` alone was already removed.
  const choice = {
    model: 'openai-fast',
    messages: [{ role: 'user', content: 'hi' }],
    tools,
    tool_choice: 'auto',
    parallel_tool_calls: false,
  };
  const sentChoice = outboundBody(choice, pollinations, undefined);
  assert.equal('tool_choice' in sentChoice, false, 'tool_choice still reached the keyless road');
  assert.equal(
    'parallel_tool_calls' in sentChoice,
    false,
    'parallel_tool_calls still reached the keyless road',
  );
  assert.deepEqual(
    outboundBody(choice, { name: 'groq' }, undefined),
    choice,
    'another provider keeps the tool fields',
  );
  // Measured 2026-12-18: a body with stream true is the same 400 on the keyless road, whatever the
  // Alias, so the answer is asked for whole and relayed to a streaming caller as one event.
  const streaming = {
    model: 'openai-fast',
    messages: [{ role: 'user', content: 'hi' }],
    stream: true,
    stream_options: { include_usage: true },
  };
  const sentStreaming = outboundBody(streaming, pollinations, undefined);
  assert.equal('stream' in sentStreaming, false, 'stream still reached the keyless road');
  assert.equal(
    'stream_options' in sentStreaming,
    false,
    'stream_options still reached the keyless road',
  );
  assert.deepEqual(
    outboundBody(streaming, { name: 'groq' }, undefined),
    streaming,
    'another provider keeps its stream',
  );
  // Measured 2026-12-21: the budget itself is refused under either name, so a keyless body that
  // Carries one goes out as the same body without it, and the road's own default applies.
  const budget = { model: 'openai-fast', messages: [], max_completion_tokens: 900 };
  assert.deepEqual(
    outboundBody(budget, pollinations, undefined),
    { model: 'openai-fast', messages: [] },
    'the budget still reached the keyless road',
  );
  const both = { model: 'openai-fast', messages: [], max_tokens: 64, max_completion_tokens: 900 };
  assert.deepEqual(
    outboundBody(both, pollinations, undefined),
    { model: 'openai-fast', messages: [] },
    'a budget reached the keyless road under the older name',
  );
  // Measured 2026-12-18: the same conversation with one system message is a 400 on the keyless
  // Road and without it is a 200, so the instruction is folded into the first user message instead
  // Of the role being sent.
  const withSystem = {
    model: 'openai-fast',
    max_tokens: 16,
    messages: [
      { role: 'system', content: 'You are Mute.' },
      { role: 'user', content: 'hi' },
    ],
  };
  const folded = outboundBody(withSystem, pollinations, undefined) as {
    messages: Array<{ role: string; content: string }>;
  };
  assert.equal(
    folded.messages.some((message) => message.role === 'system'),
    false,
    'a system message still reached the keyless road',
  );
  assert.equal(folded.messages.length, 1, 'the system message was not folded into the first one');
  assert.ok(folded.messages[0].content.startsWith('You are Mute.'), 'the instruction was lost');
  assert.ok(folded.messages[0].content.endsWith('hi'), 'the question was lost');
  const plain = { model: 'openai-fast', messages: [] };
  assert.equal(
    outboundBody(plain, pollinations, undefined),
    plain,
    'nothing to drop is left alone',
  );
});

/*
 * The ending the shipped chain actually reaches, and the sentence that stood there.
 *
 * The guard above drives a chain of one, so every road refuses and the early branch answers with the
 * size. The shipped chain is thirteen roads, only one of which publishes a ceiling: the keyed roads
 * never count as refusing the size, so that branch cannot fire, the fitting chain is the keyed roads,
 * none of them has a key, and the walk ends with nothing tried. On main that ending said "no provider
 * that may see this conversation is available ... or mark this conversation as not sensitive", which
 * names a privacy gate this handler never consulted and offers a setting that cannot shorten a
 * request. Measured 2026-12-25: the cause was the length of the only keyless road.
 */
test('a size refusal that leaves no road to try names the length, not the conversation', async () => {
  const keyless: FreeProvider = {
    name: 'tiny-keyless',
    baseUrl: 'http://t',
    model: 't-1',
    trainingPolicy: 'no',
    requestChars: 30,
    carriesTurn: false,
  };
  // A keyed road with no key: it fits the size, so not every road refused, and it is not configured,
  // so nothing is tried. That is the shipped chain's shape in two entries.
  const keyed: FreeProvider = {
    name: 'keyed',
    baseUrl: 'http://k',
    model: 'm',
    keyEnv: 'NOBODY_SET_THIS_KEY',
    trainingPolicy: 'no',
  };
  delete process.env.NOBODY_SET_THIS_KEY;
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init?: { body?: unknown }) => {
    sent.push(String(init?.body ?? ''));
    return okResponse('x');
  }) as unknown as typeof fetch;
  const alone = gateway([keyless, keyed], fetchFn);
  const reply = await alone.app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'openai', messages: [{ role: 'user', content: 'a'.repeat(39) }] },
  });
  alone.handle.close();
  const message = String(reply.json().error.message);
  assert.equal(sent.length, 0, 'no road was asked to take a request that does not fit');
  assert.equal(reply.statusCode, 503, message);
  assert.match(message, /30 characters/, message);
  assert.doesNotMatch(message, /may see this conversation/i, message);
  assert.doesNotMatch(message, /not sensitive/i, message);
  assert.doesNotMatch(message, /busy/i, message);
});

/*
 * A road that refuses the request's token budget is not a missing key and not a privacy gate.
 * Measured on main 2027-01-02: `sizeRefused` reads `requestChars` alone, so a chain whose only road
 * publishes `tokensPerMinute` records no size refusal, leaves `fitting` empty, attempts nothing, and
 * reached the sentence that names a key and a sensitivity setting the handler never consulted.
 */
test('a road that refuses the token budget is named, not a missing key', async () => {
  const tightRoad: FreeProvider = {
    name: 'tight-road',
    baseUrl: 'http://t2',
    model: 't2-1',
    trainingPolicy: 'no',
    tokensPerMinute: 10,
  };
  const fetchFn = (async () => okResponse('tight')) as unknown as typeof fetch;
  const { app, handle } = gateway([tightRoad], fetchFn);
  const answer = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'x'.repeat(600) }] },
  });
  handle.close();
  assert.equal(answer.statusCode, 413);
  assert.doesNotMatch(answer.body, /Add a free provider key/, 'a key is not the constraint here');
  assert.doesNotMatch(answer.body, /not sensitive/, 'no privacy gate was consulted');
  assert.match(answer.body, /per minute/, 'the cause that fired is the one named');
});
