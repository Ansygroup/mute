import assert from 'node:assert/strict';
import test from 'node:test';
import type { ApplicationAdapters } from '../src/server/composition.ts';
import { memoryCuratorFor } from '../src/server/composition.ts';

const adapters = (models: unknown) =>
  ({
    model: { provider: 'openai', name: 'scripted', configured: true },
    ...(models ? { models } : {}),
  }) as unknown as ApplicationAdapters;

test('memory curator: follows the model service the caller supplied', () => {
  const curator = memoryCuratorFor(
    adapters({ current: { provider: 'google' }, configured: true, resolveMemory: async () => [] }),
  );
  assert.equal(curator.id, 'google');
  assert.equal(curator.configured, true);
});

test('memory curator: keeps the old behaviour without a model service', () => {
  const curator = memoryCuratorFor(adapters(undefined));
  assert.equal(curator.id, 'openai');
  assert.equal(curator.configured, false);
});
