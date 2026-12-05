import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import {
  AUTH_COOLDOWN_MS,
  createRouterState,
  isFailoverStatus,
  pickProvider,
  recordOutcome,
  setLocalAvailable,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';

const A: FreeProvider = { name: 'a-keyless', baseUrl: 'http://a', model: 'a-1' };
const B: FreeProvider = { name: 'b-keyed', baseUrl: 'http://b', model: 'b-1', keyEnv: 'B_KEY' };
const C: FreeProvider = {
  name: 'c-quota',
  baseUrl: 'http://c',
  model: 'c-1',
  requestsPerMinute: 2,
  requestsPerDay: 3,
};
const L: FreeProvider = { name: 'l-local', baseUrl: 'http://l', model: 'l-1', local: true };
const N: FreeProvider = {
  name: 'n-needs-two',
  baseUrl: 'http://n',
  model: 'n-1',
  keyEnv: 'N_KEY',
  needs: ['N_ACCOUNT'],
};

const okResponse = (name: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content: `ok from ${name}` } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function gateway(chain: FreeProvider[], fetchFn: typeof fetch) {
  const app = Fastify();
  const handle = registerFreeTierGateway(app, { chain, fetchFn });
  return { app, handle };
}

test('pickProvider skips keyed providers without a key and cooled-down ones', () => {
  delete process.env.B_KEY;
  const state = createRouterState();
  assert.equal(pickProvider([B], state), undefined, 'no key, no pick');
  process.env.B_KEY = 'secret';
  assert.equal(pickProvider([B], state)?.name, 'b-keyed');
  recordOutcome(state, B, { ok: false, status: 429, retryAfterMs: 5_000 });
  assert.equal(pickProvider([B], state), undefined, 'cooling down after 429');
  delete process.env.B_KEY;
});

test('a 429 pins the counters so the provider is skipped until the cooldown ends', () => {
  const state = createRouterState();
  const now = Date.now();
  recordOutcome(state, C, { ok: false, status: 429, retryAfterMs: 60_000 }, now);
  assert.equal(pickProvider([C], state, now), undefined);
  assert.equal(pickProvider([C], state, now + 61_000)?.name, 'c-quota');
});

test('quota estimates skip a provider at its per-minute ceiling', () => {
  const state = createRouterState();
  const now = Date.now();
  recordOutcome(state, C, { ok: true, status: 200 }, now);
  recordOutcome(state, C, { ok: true, status: 200 }, now);
  assert.equal(pickProvider([C], state, now), undefined, 'minute ceiling reached');
  assert.equal(pickProvider([C], state, now + 61_000)?.name, 'c-quota');
});

test('local providers are skipped while marked unavailable', () => {
  const state = createRouterState();
  setLocalAvailable(state, L, false);
  assert.equal(pickProvider([L], state), undefined);
  setLocalAvailable(state, L, true);
  assert.equal(pickProvider([L], state)?.name, 'l-local');
});

test('a provider that needs a second env var stays out until it is set', () => {
  const state = createRouterState();
  process.env.N_KEY = 'secret';
  delete process.env.N_ACCOUNT;
  assert.equal(pickProvider([N], state), undefined, 'account id missing');
  process.env.N_ACCOUNT = 'account';
  assert.equal(pickProvider([N], state)?.name, 'n-needs-two');
  delete process.env.N_KEY;
  delete process.env.N_ACCOUNT;
});

test('isFailoverStatus covers network errors, rejected keys, 429 and 5xx', () => {
  assert.ok(isFailoverStatus(0));
  assert.ok(isFailoverStatus(401));
  assert.ok(isFailoverStatus(403));
  assert.ok(isFailoverStatus(429));
  assert.ok(isFailoverStatus(502));
  assert.ok(!isFailoverStatus(400));
  assert.ok(!isFailoverStatus(404));
});

test('a rejected key takes the provider out of the chain for the auth window', () => {
  process.env.B_KEY = 'secret';
  const state = createRouterState();
  const now = Date.now();
  recordOutcome(state, B, { ok: false, status: 401 }, now);
  assert.equal(pickProvider([B], state, now + 60_000), undefined, 'still out one minute later');
  assert.equal(pickProvider([B], state, now + AUTH_COOLDOWN_MS + 1)?.name, 'b-keyed');
  const entry = state.get('b-keyed');
  assert.equal(entry?.lastStatus, 401);
  assert.ok(entry?.authRejectedAt);
  delete process.env.B_KEY;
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

test('gateway turns a caller error into the product message without trying the next provider', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ error: { message: 'bad request' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const { app, handle } = gateway([A], fetchFn);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error.code, 'model_unavailable');
  assert.deepEqual(calls, ['http://a/chat/completions']);
  handle.close();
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
  assert.match(body.error.message, /unavailable right now/);
  assert.equal(JSON.stringify(body).includes('b-keyed'), false, 'no provider name leaks');
  handle.close();
});

test('gateway rejects streaming with a clear error', async () => {
  const { app, handle } = gateway([A], (async () => okResponse('a')) as unknown as typeof fetch);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [], stream: true },
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body, /Streaming is not supported/);
  handle.close();
});

test('status endpoint reports configuration and counters, never key values', async () => {
  const { app, handle } = gateway([A, C], (async () => okResponse('a')) as unknown as typeof fetch);
  await app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    payload: { model: 'x', messages: [] },
  });
  const res = await app.inject({ method: 'GET', url: '/v1/free-tier/status' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  const a = body.providers.find((p: { name: string }) => p.name === 'a-keyless');
  assert.equal(a.keyless, true);
  assert.equal(a.usedToday, 1);
  assert.ok(!JSON.stringify(body).includes('secret'));
  handle.close();
});
