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
