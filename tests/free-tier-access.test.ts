import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { createModelService } from '../src/server/models.ts';
import { createPiModelBackend } from '../src/providers/pi/models.ts';

const origin = 'http://127.0.0.1:4310';

function service(ownerId: string, freeTier: () => Promise<boolean>) {
  return createModelService({
    database: new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL }),
    ownerId,
    keyStore: { id: 'free-tier-test', configured: true, getKey: async () => Buffer.alloc(32) },
    backend: createPiModelBackend({
      fetch: async () => assert.fail('The free tier test must not reach the network.'),
    }),
    origin,
    freeTier,
  });
}

test('a chosen free tier is a connection the model service can use, with no key stored', async (t) => {
  const owner = service(`free-tier-on-${randomUUID()}`, async () => true);
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, true);
  assert.equal(owner.current.provider, 'compatible');
  assert.equal(owner.current.name, 'openai-fast');
});

test('with no stored choice there is no free connection and nothing is configured', async (t) => {
  const owner = service(`free-tier-off-${randomUUID()}`, async () => false);
  t.after(() => owner.close());
  await owner.initialize();
  assert.equal(owner.configured, false);
  assert.equal(owner.current.provider, 'unconfigured');
});

// The owner's own connection used to keep the free row out of the list entirely, and an owner
// With a key but no model chosen then had nothing to talk to. The row is offered beside the
// Owner's connection now, and it is the selection only while the owner has chosen nothing.
test('a stored connection stays, and the free tier is the default until the owner chooses', async (t) => {
  const ownerId = `free-tier-stored-${randomUUID()}`;
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const owner = service(ownerId, async () => true);
  t.after(async () => {
    await owner.close();
    await pool.end();
  });
  await owner.initialize();
  const setup = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await setup.query(
    `INSERT INTO model_connections(id,owner_id,provider,method,label,models,managed,status,request_failures)
     VALUES($1,$2,$3,$4,$5,$6,false,'connected','{}')`,
    [
      randomUUID(),
      ownerId,
      'compatible',
      'api_key',
      'My own server',
      JSON.stringify([
        { choice: { id: 'local-model', name: 'local-model', efforts: ['off'] }, spec: {} },
      ]),
    ],
  );
  await setup.end();
  const fresh = service(ownerId, async () => true);
  t.after(() => fresh.close());
  await fresh.initialize();
  const labels = fresh.view().connections.map((row) => row.label ?? row.provider);
  assert.ok(
    labels.includes('My own server'),
    `the owner's own connection is still offered: ${labels}`,
  );
  assert.ok(labels.includes('Free tier'), `the free row is offered beside it: ${labels}`);
  assert.equal(
    fresh.current.name,
    'openai-fast',
    'nothing was chosen, so the free tier is the default instead of nothing',
  );
});

test('the free row says it is keyless, and an owner connection does not', async (t) => {
  const owner = service(`free-tier-keyless-${randomUUID()}`, async () => true);
  t.after(() => owner.close());
  await owner.initialize();
  const free = owner.describe({ connectionId: 'free-tier', modelId: 'openai-fast', effort: 'off' });
  assert.equal(free.keyless, true, 'the free tier carries no key of the owner');
  assert.equal(free.configured, true);
  assert.equal(
    owner.describe({ connectionId: 'no-such-connection', modelId: 'x', effort: 'off' }).keyless,
    false,
    'anything the owner connected himself is not keyless',
  );
});
