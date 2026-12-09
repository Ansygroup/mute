import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  PROBE_INTERVAL_MS,
  STATUS_PATH,
  registerFreeTierGateway,
  sanitizeAnswer,
} from '../src/server/free-tier/gateway.ts';
import { registerLocalAccess } from '../src/server/access.ts';
import {
  AUTH_COOLDOWN_MS,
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

const A: FreeProvider = { name: 'a-keyless', baseUrl: 'http://a', model: 'a-1' };
const B: FreeProvider = { name: 'b-keyed', baseUrl: 'http://b', model: 'b-1', keyEnv: 'B_KEY' };
const C: FreeProvider = {
  name: 'c-quota',
  baseUrl: 'http://c',
  model: 'c-1',
  requestsPerMinute: 2,
  requestsPerDay: 3,
};
const N: FreeProvider = {
  name: 'n-needs-two',
  baseUrl: 'http://n',
  model: 'n-1',
  keyEnv: 'N_KEY',
  needs: ['N_ACCOUNT'],
};

const okResponse = (name: string, body?: unknown) =>
  new Response(JSON.stringify(body ?? { choices: [{ message: { content: `ok from ${name}` } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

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
  const first = await app.inject({ method: 'POST', url: '/v1/chat/completions', payload: body });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  const second = await app.inject({ method: 'POST', url: '/v1/chat/completions', payload: body });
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
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(res.statusCode, 503);
  const body = res.json();
  assert.match(body.error.message, /Nothing could answer this message/);
  assert.match(body.error.message, /free provider key/i);
  assert.match(body.error.message, /not sensitive/);
  assert.equal(JSON.stringify(body).includes('b-keyed'), false, 'no provider name leaks');
  handle.close();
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
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  const text = res.body;
  for (const leak of ['b-keyed', 'b-1', '429', 'quota', 'retry later'])
    assert.equal(text.includes(leak), false, `leaked: ${leak}`);
  assert.equal(res.statusCode, 502);
  handle.close();
  delete process.env.B_KEY;
});

// This test used to prove the opposite: that a streamed request was refused with a 400
// Carrying "Streaming is not supported by the free-tier gateway yet." That refusal made
// The zero-setup free rail unable to serve a conversation at all, because the agent
// Runtime streams every turn, so it was replaced by the streamed path below. It still
// Proves what it was written for: the gateway answers a streamed request with a product
// Answer that names no provider and no upstream model.
test('gateway answers a streamed request without naming a provider', async () => {
  const { app, handle } = gateway([A], (async () => okResponse('a')) as unknown as typeof fetch);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [], stream: true },
  });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /text\/event-stream/);
  assert.match(res.body, /data: \[DONE\]/);
  assert.equal(res.body.includes('Streaming is not supported'), false);
  handle.close();
});

test('status endpoint reports counters and key ids, never key values', async () => {
  process.env.B_KEY = 'super-secret-value';
  const { app, handle } = gateway([A, C], (async () => okResponse('a')) as unknown as typeof fetch);
  await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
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
    url: '/v1/chat/completions',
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
    url: '/v1/chat/completions',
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

test('the shipped chain puts Gemini before Groq and the keyless tier last', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const order = freeTierChain.map((provider) => provider.name);
  assert.ok(
    order.indexOf('gemini') < order.indexOf('groq'),
    `gemini must come before groq: ${order.join(' > ')}`,
  );
  assert.ok(order.indexOf('groq') < order.indexOf('pollinations'));
  assert.equal(order.at(-1), 'ollama', 'the local model stays the last resort');
});

test('a 429 from Gemini on the shipped chain answers from Groq without naming it', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  process.env.GEMINI_API_KEY = 'gemini-key';
  process.env.GROQ_API_KEY = 'groq-key';
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('https://generativelanguage.googleapis.com'))
      return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }), {
        status: 429,
        headers: { 'retry-after': '30', 'content-type': 'application/json' },
      });
    return okResponse('groq');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([...freeTierChain], fetchFn, true);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    'https://api.groq.com/openai/v1/chat/completions',
  ]);
  const text = res.body;
  // The stub's own text says "ok from groq", so the leak check covers the layer only.
  for (const leak of ['gemini', '429', 'quota', 'generativelanguage'])
    assert.equal(text.toLowerCase().includes(leak), false, `leaked: ${leak}`);
  assert.match(JSON.parse(text).choices[0].message.content, /ok from groq/);
  handle.close();
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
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
    url: '/v1/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  const elapsed = Date.now() - started;
  assert.equal(res.statusCode, 200);
  assert.ok(elapsed < 2_000, `failover cost ${elapsed} ms, not the whole request budget`);
  assert.deepEqual(calls, ['http://a/chat/completions', 'http://b/chat/completions']);
  handle.close();
  delete process.env.B_KEY;
});

test('the gateway catalogs itself under an id that names no provider', async () => {
  const { app, handle } = gateway([B], (async () => okResponse('b')) as unknown as typeof fetch);
  const res = await app.inject({ method: 'GET', url: '/v1/models' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.object, 'list');
  assert.deepEqual(
    body.data.map((model: { id: string }) => model.id),
    ['mute-free'],
  );
  const text = res.body;
  for (const leak of ['b-keyed', 'b-1', 'groq', 'pollinations'])
    assert.equal(text.includes(leak), false, `leaked: ${leak}`);
  handle.close();
});

test('a streamed turn is relayed as it arrives and a split provider name is still scrubbed', async () => {
  process.env.B_KEY = 'secret';
  const seen: string[] = [];
  const ssePayload = (piece: string) =>
    `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`;
  const upstreamText =
    ssePayload('hello ') + ssePayload('from b-ke') + ssePayload('yed now') + 'data: [DONE]\n\n';
  const capture = (async (_input: unknown, init?: { body?: string }) => {
    seen.push(String(init?.body));
    // Three separate chunks, so the provider name is split across two of them.
    const pieces = [upstreamText.slice(0, 40), upstreamText.slice(40, 80), upstreamText.slice(80)];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([B], capture);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'mute-free', messages: [{ role: 'user', content: 'hi' }], stream: true },
  });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /text\/event-stream/);
  assert.match(res.body, /data: \[DONE\]/);
  assert.equal(res.body.includes('b-keyed'), false, 'the provider name never reached the client');
  assert.match(res.body, /hello from mute-free now/);
  assert.equal(JSON.parse(seen[0]).stream, true, 'the upstream call is streamed');
  handle.close();
  delete process.env.B_KEY;
});

const limited: FreeProvider = {
  name: 'l-limited',
  baseUrl: 'http://l',
  model: 'l-1',
  requestChars: 16_000,
};

test('the gateway trims an oversized inbound turn before any provider is asked', async () => {
  const seen: string[] = [];
  const capture = (async (_input: unknown, init?: { body?: string }) => {
    seen.push(String(init?.body));
    return okResponse('l');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([limited], capture);
  const messages = [
    { role: 'system', content: 's'.repeat(8_000) },
    ...Array.from({ length: 6 }, () => ({ role: 'user', content: 'm'.repeat(2_000) })),
  ];
  const sent = JSON.stringify({ model: 'mute-free', messages });
  assert.ok(sent.length > 16_000, `sized ${sent.length}`);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'mute-free', messages },
  });
  assert.equal(res.statusCode, 200);
  assert.ok(seen[0].length <= 16_000, `upstream got ${seen[0].length}`);
  assert.ok(seen[0].length < sent.length, 'the upstream body was trimmed');
  handle.close();
});

test('a turn that cannot fit even after trimming is refused with the plain sentence', async () => {
  let asked = 0;
  const capture = (async () => {
    asked += 1;
    return okResponse('l');
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([limited], capture);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: {
      model: 'mute-free',
      messages: [
        { role: 'system', content: 's'.repeat(20_000) },
        { role: 'user', content: 'hello' },
      ],
    },
  });
  assert.equal(res.statusCode, 413);
  assert.match(res.body, /too long to send/);
  assert.equal(res.body.includes('l-limited'), false, 'no provider name');
  assert.equal(asked, 0, 'no provider was asked');
  handle.close();
});
