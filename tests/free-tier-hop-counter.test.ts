// A reply that takes minutes is usually a reply that walked several providers, and nothing
// Counted those steps: the status page says what each provider can do, not how often the
// Chain fell through. These counts answer the two questions that make the chain measurable:
// How many replies needed more than one provider, and how often the keyless tier was called.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { STATUS_PATH, registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const first: FreeProvider = {
  name: 'first',
  baseUrl: 'http://first',
  model: 'first-1',
  trainingPolicy: 'no',
};
const second: FreeProvider = {
  name: 'second',
  baseUrl: 'http://second',
  model: 'second-1',
  trainingPolicy: 'no',
};

const ok = (name: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content: `ok from ${name}` } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const quota = () =>
  new Response(JSON.stringify({ error: { code: 429 } }), {
    status: 429,
    headers: { 'retry-after': '30', 'content-type': 'application/json' },
  });

async function status(fetchFn: typeof fetch) {
  const app = Fastify();
  registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [first, second],
    fetchFn,
    probe: false,
  });
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'anything', messages: [{ role: 'user', content: 'hi' }] },
  });
  const res = await app.inject({ method: 'GET', url: STATUS_PATH });
  return JSON.parse(res.body) as {
    chain: {
      requests: number;
      attempts: number;
      multiHop: number;
      byProvider: Record<string, number>;
    };
  };
}

test('a reply that fell through one provider is counted as a reply with two hops', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return url.startsWith('http://first') ? quota() : ok('second');
  }) as unknown as typeof fetch;
  const payload = await status(fetchFn);
  assert.equal(calls.length, 2, 'the chain did fall through once');
  assert.equal(payload.chain.requests, 1);
  assert.equal(payload.chain.attempts, 2);
  assert.equal(payload.chain.multiHop, 1);
  assert.deepEqual(payload.chain.byProvider, { first: 1, second: 1 });
});

test('a reply served by the first provider is one hop', async () => {
  const fetchFn = (async () => ok('first')) as unknown as typeof fetch;
  const payload = await status(fetchFn);
  assert.equal(payload.chain.requests, 1);
  assert.equal(payload.chain.attempts, 1);
  assert.equal(payload.chain.multiHop, 0);
  assert.deepEqual(payload.chain.byProvider, { first: 1 });
});
