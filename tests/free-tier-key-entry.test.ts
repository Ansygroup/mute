// A key is saved only after it proves it answers.
//
// Measured 2026-12-31 on the keyless road: a provider answered 200 with reasoning and no content.
// A key stored on that evidence would show as working on the page and never answer a question, so
// the entry test is the same one a turn needs - did content come back - and a refusal is reported
// as a refusal rather than saved for later.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import {
  KEYS_PATH,
  STATUS_PATH,
  registerFreeTierGateway,
} from '../src/server/free-tier/gateway.ts';
import { createMemoryStore } from '../src/server/free-tier/state-store.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const provider: FreeProvider = {
  name: 'groq',
  model: 'llama-free',
  baseUrl: 'https://provider.test/openai/v1',
  keyEnv: 'GROQ_API_KEY',
  trainingPolicy: 'no',
};

// One key per test run: the same bytes seal and open, which is what the real store does.
const vaultKey = randomBytes(32);
const keyStore = { id: 'test', configured: true, getKey: async () => vaultKey };

function answer(content: unknown) {
  return new Response(
    JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

async function gateway(fetchFn: typeof fetch) {
  const app = Fastify();
  const store = createMemoryStore();
  registerFreeTierGateway(app, {
    chain: [provider],
    fetchFn,
    probe: false,
    store,
    keyStore,
  });
  await app.ready();
  return { app, store };
}

test('a key that returns content is saved sealed, and the row reads working', async () => {
  delete process.env.GROQ_API_KEY;
  const { app, store } = await gateway(async () => answer('OK'));
  const saved = await app.inject({
    method: 'POST',
    url: KEYS_PATH,
    payload: { provider: 'groq', key: 'gsk-owner-key' },
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().state, 'working');
  const rows = await store.keys();
  assert.equal(rows.length, 1);
  assert.doesNotMatch(rows[0]!.ciphertext, /gsk-owner-key/);
  const status = (await app.inject({ method: 'GET', url: STATUS_PATH })).json();
  assert.equal(status.providers[0].state, 'working');
  await app.close();
});

test('a key that has never been tried reads untested, not rejected', async () => {
  process.env.GROQ_API_KEY = 'gsk-from-environment';
  const { app } = await gateway(async () => answer('OK'));
  const status = (await app.inject({ method: 'GET', url: STATUS_PATH })).json();
  assert.equal(status.providers[0].state, 'untested');
  delete process.env.GROQ_API_KEY;
  await app.close();
});

test('a key whose provider answers with no content is refused, not saved', async () => {
  delete process.env.GROQ_API_KEY;
  const { app, store } = await gateway(async () => answer(null));
  const saved = await app.inject({
    method: 'POST',
    url: KEYS_PATH,
    payload: { provider: 'groq', key: 'gsk-owner-key' },
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().state, 'rejected');
  assert.match(saved.json().reason, /no content/i, 'the refusal says why, not just that it failed');
  assert.equal((await store.keys()).length, 0);
  const status = (await app.inject({ method: 'GET', url: STATUS_PATH })).json();
  assert.equal(status.providers[0].state, 'no key');
  await app.close();
});

test('a stored key can be retested, and a failed retest keeps the key', async () => {
  delete process.env.GROQ_API_KEY;
  let answerWithContent = true;
  const { app, store } = await gateway(async () =>
    answer(answerWithContent ? 'OK' : null),
  );
  await app.inject({
    method: 'POST',
    url: KEYS_PATH,
    payload: { provider: 'groq', key: 'gsk-owner-key' },
  });
  assert.equal((await store.keys()).length, 1);

  // The provider stops returning content. The key is the owner's and stays.
  answerWithContent = false;
  const retest = await app.inject({
    method: 'POST',
    url: `${KEYS_PATH}/test`,
    payload: { provider: 'groq' },
  });
  assert.equal(retest.statusCode, 200);
  assert.equal(retest.json().state, 'rejected');
  assert.match(retest.json().reason, /no content/i);
  assert.equal((await store.keys()).length, 1, 'a failed retest does not delete the key');
  const status = (await app.inject({ method: 'GET', url: STATUS_PATH })).json();
  assert.equal(status.providers[0].state, 'rejected');

  // And it comes back to working when the provider does.
  answerWithContent = true;
  const again = await app.inject({
    method: 'POST',
    url: `${KEYS_PATH}/test`,
    payload: { provider: 'groq' },
  });
  assert.equal(again.json().state, 'working');
  await app.close();
});

test('a retest with no stored key is refused rather than invented', async () => {
  delete process.env.GROQ_API_KEY;
  const { app } = await gateway(async () => answer('OK'));
  const retest = await app.inject({
    method: 'POST',
    url: `${KEYS_PATH}/test`,
    payload: { provider: 'groq' },
  });
  assert.equal(retest.statusCode, 404);
  await app.close();
});
