import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { createAccountStore } from '../src/server/account-store.ts';
import { storedFreeTier } from '../src/server/free-tier-choice.ts';
import {
  createModelService,
  freeTierDefinition,
  freeTierEndpoint,
  freeTierUrl,
} from '../src/server/models.ts';
import { createPiModelBackend } from '../src/providers/pi/models.ts';

const origin = 'http://127.0.0.1:4310';

function service(pool: pg.Pool, ownerId: string, freeTier: () => Promise<boolean>) {
  return createModelService({
    database: pool,
    ownerId,
    keyStore: { id: 'free-tier-wiring', configured: true, getKey: async () => Buffer.alloc(32) },
    backend: createPiModelBackend({
      fetch: async () => assert.fail('The free tier wiring test must not reach the network.'),
    }),
    origin,
    freeTier,
  });
}

test('a stored free-tier choice reaches the model service as a connection', async (t) => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-wiring-on-${randomUUID()}`;
  await store.update(ownerId, { freeTier: true });
  const owner = service(pool, ownerId, storedFreeTier(pool, ownerId));
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, true);
  assert.equal(owner.current.provider, 'compatible');
  assert.equal(owner.current.name, 'openai-fast');
  assert.equal(owner.view().freeTier, true);
});

test('an owner who made no choice gets no free connection from the store', async (t) => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-wiring-none-${randomUUID()}`;
  const owner = service(pool, ownerId, storedFreeTier(pool, ownerId));
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, false);
  assert.equal(owner.current.provider, 'unconfigured');
  assert.equal(owner.view().freeTier, undefined);
});

test('a choice stored after the service started is picked up by a reload', async (t) => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-wiring-reload-${randomUUID()}`;
  const owner = service(pool, ownerId, storedFreeTier(pool, ownerId));
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, false);
  await store.update(ownerId, { freeTier: true });
  assert.equal(owner.configured, false);
  await owner.reload();
  assert.equal(owner.configured, true);
  assert.equal(owner.current.provider, 'compatible');
  await store.update(ownerId, { freeTier: false });
  await owner.reload();
  assert.equal(owner.configured, false);
  assert.equal(owner.view().freeTier, undefined);
});

test('a choice that cannot be read answers no, so no connection is added', async () => {
  const unreadable = {
    query: async () => {
      throw new Error('relation "account_settings" does not exist');
    },
  } as unknown as pg.Pool;
  const read = storedFreeTier(unreadable, 'free-tier-wiring-unreadable');
  assert.equal(await read(), false);
});

test('the free connection carries the api and baseUrl a request needs, not an empty spec', () => {
  const definition = freeTierDefinition();
  assert.equal(definition.choice.id, 'openai-fast');
  assert.deepEqual(Object.keys(definition.spec).length > 0, true);
  assert.equal(definition.spec.api, 'openai-completions');
  assert.equal(definition.spec.baseUrl, freeTierUrl);
  assert.equal(definition.spec.provider, 'compatible');
  assert.deepEqual(definition.spec.input, ['text']);
  assert.equal(typeof definition.spec.contextWindow, 'number');
  assert.equal(typeof definition.spec.maxTokens, 'number');
});

test('the free connection calls our own gateway instead of the provider directly', async (t) => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-gateway-${randomUUID()}`;
  await store.update(ownerId, { freeTier: true });
  const owner = service(pool, ownerId, storedFreeTier(pool, ownerId));
  t.after(() => owner.close());
  await owner.initialize();
  const [primary] = await owner.candidates({
    connectionId: 'free-tier',
    modelId: 'openai-fast',
    effort: 'off',
  });
  assert.equal(primary.definition.spec.baseUrl, freeTierEndpoint(origin));
  assert.equal(primary.definition.spec.baseUrl, `${origin}/v1/free-tier`);
  assert.equal(
    `${primary.definition.spec.baseUrl}/chat/completions`,
    `${origin}/v1/free-tier/chat/completions`,
    'the composer appends the path, so the base must not carry it',
  );
  assert.notEqual(
    primary.definition.spec.baseUrl,
    freeTierUrl,
    'calling the provider directly skipped the gateway: chain, fit, keyed retry and policy gate',
  );
});

test('a definition built without an origin still points at the provider', () => {
  assert.equal(freeTierDefinition().spec.baseUrl, freeTierUrl);
  assert.equal(
    freeTierDefinition('http://127.0.0.1:4310/v1/free-tier/chat/completions').spec.baseUrl,
    'http://127.0.0.1:4310/v1/free-tier/chat/completions',
  );
});

test('a provider key in the environment does not hide the free tier from the owner', async (t) => {
  const { modelEnvironment } = await import('../src/server/composition.ts');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-wiring-key-${randomUUID()}`;
  await store.update(ownerId, { freeTier: true });
  const owner = createModelService({
    database: pool,
    ownerId,
    keyStore: { id: 'free-tier-wiring', configured: true, getKey: async () => Buffer.alloc(32) },
    backend: createPiModelBackend({
      fetch: async () => assert.fail('The free tier wiring test must not reach the network.'),
    }),
    origin,
    freeTier: storedFreeTier(pool, ownerId),
    // The shape a deployment has: the gateway's keys come from the environment, and a key there
    // Also saves a managed connection. Before this test's fix that connection was the only row,
    // So the free row was never built and the owner's first message was refused with a 503.
    bootstrap: modelEnvironment({ OPENROUTER_API_KEY: 'fixture-openrouter-key' }),
  });
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, true, 'the owner has a model to talk to');
  assert.equal(owner.current.name, 'openai-fast', 'the free tier is the default selection');
  const connections = owner.view().connections.map((row) => row.provider);
  assert.ok(
    connections.includes('openrouter'),
    `the keyed connection is still offered: ${connections}`,
  );
  assert.ok(
    connections.includes('compatible'),
    `the free row is offered beside it: ${connections}`,
  );
});

// Measured 2026-12-19 on the live box: a Groq key and nothing else configured gave the turn one
// Candidate, so a mid-turn 429 had nowhere to go and the turn ended on the provider's message.
test('a keyed turn still ends at the keyless tier, so a mid-turn refusal has somewhere to go', async (t) => {
  const { modelEnvironment } = await import('../src/server/composition.ts');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createAccountStore(pool);
  t.after(() => pool.end());
  await store.initialize();
  const ownerId = `free-tier-last-resort-${randomUUID()}`;
  await store.update(ownerId, { freeTier: true });
  const owner = createModelService({
    database: pool,
    ownerId,
    keyStore: {
      id: 'free-tier-last-resort',
      configured: true,
      getKey: async () => Buffer.alloc(32),
    },
    backend: createPiModelBackend({
      fetch: async () => assert.fail('The last-resort test must not reach the network.'),
    }),
    origin,
    freeTier: storedFreeTier(pool, ownerId),
    bootstrap: modelEnvironment({ OPENROUTER_API_KEY: 'fixture-openrouter-key' }),
  });
  t.after(() => owner.close());
  await owner.initialize();
  const keyed = owner.view().connections.find((row) => row.provider === 'openrouter');
  assert.ok(keyed, 'the keyed connection is offered');
  const chain = await owner.candidates({
    connectionId: keyed.id,
    modelId: keyed.models[0]!.choice.id,
    effort: 'off',
  });
  const ids = chain.map((access) => access.connectionId);
  assert.ok(ids.length > 1, `a single candidate cannot fail over: ${ids.join(' > ')}`);
  assert.equal(ids.at(-1), 'free-tier', `the chain ends with ${ids.at(-1)}`);
});
