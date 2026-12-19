import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { providerConfigured } from '../src/server/free-tier/router.ts';

// Cohere is a development road: a trial key, 1,000 calls a month for the whole account, and terms
// That forbid production or commercial use. It is in the chain so it can be measured, and it is off
// Unless the process says it is a development one, so it cannot become a production dependency.

const cohere = () => freeTierChain.find((provider) => provider.name === 'cohere');

test('cohere is in the chain, behind the keyed free providers and before the keyless last resort', () => {
  const order = freeTierChain.map((provider) => provider.name);
  const at = order.indexOf('cohere');
  assert.ok(at > 0, `cohere is not a hop: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('openrouter') < at,
    `openrouter is not before cohere: ${order.join(' > ')}`,
  );
  assert.equal(order.at(-1), 'pollinations', `the chain ends with ${order.at(-1)}`);
});

test('cohere is marked development-only and states that its terms train on input', () => {
  const entry = cohere();
  assert.equal(entry?.devOnly, true, 'cohere is not marked devOnly');
  assert.equal(entry?.trainingPolicy, 'yes');
  assert.equal(entry?.model, 'command-r7b-12-2024');
});

test('a development-only provider is not configured unless the process is a development one', () => {
  const entry = cohere();
  assert.ok(entry);
  const before = process.env.MUTE_DEV_PROVIDERS;
  const beforeKey = process.env.COHERE_API_KEY;
  try {
    process.env.COHERE_API_KEY = 'test-key';
    delete process.env.MUTE_DEV_PROVIDERS;
    assert.equal(providerConfigured(entry), false, 'cohere is configured without the dev flag');
    process.env.MUTE_DEV_PROVIDERS = '1';
    assert.equal(providerConfigured(entry), true, 'cohere is not configured with the dev flag');
  } finally {
    if (before === undefined) delete process.env.MUTE_DEV_PROVIDERS;
    else process.env.MUTE_DEV_PROVIDERS = before;
    if (beforeKey === undefined) delete process.env.COHERE_API_KEY;
    else process.env.COHERE_API_KEY = beforeKey;
  }
});

test('no other provider in the chain is development-only', () => {
  const dev = freeTierChain.filter((provider) => provider.devOnly).map(({ name }) => name);
  assert.deepEqual(dev, ['cohere'], `dev-only providers: ${dev.join(', ')}`);
});
