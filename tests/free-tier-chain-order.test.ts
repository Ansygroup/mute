// The chain is the order a reply falls through, so a hop that cannot answer and a hop that
// Waits forty-five seconds both cost real time on every reply that reaches them.
// Groq's key answers 401 on this account, and pollinations allows one request at a time
// With a forty-five second gap, so it belongs after the local model, not in the middle.

import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

const names = () => freeTierChain.map((provider) => provider.name);

test('a provider whose key the provider rejects is not a hop in the chain', () => {
  assert.equal(names().includes('groq'), false, `groq is still a hop: ${names().join(' > ')}`);
});

test('the keyless provider is the last resort, after the local one', () => {
  const order = names();
  assert.equal(order.at(-1), 'pollinations', `the chain ends with ${order.at(-1)}`);
  assert.ok(
    order.indexOf('ollama') < order.indexOf('pollinations'),
    `ollama is not before pollinations: ${order.join(' > ')}`,
  );
});
