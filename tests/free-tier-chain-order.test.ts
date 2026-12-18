// The chain is the order a reply falls through, so a hop that cannot answer and a hop that
// Waits forty-five seconds both cost real time on every reply that reaches them.
// Pollinations allows one request at a time with a forty-five second gap, so it belongs after
// The local model, not in the middle. Groq sits behind Gemini as a second keyed hop.

import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

const names = () => freeTierChain.map((provider) => provider.name);

test('a keyed hop that answers is in the chain, behind the first one, and does not train', () => {
  const order = names();
  assert.ok(order.includes('groq'), `groq is not a hop: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('gemini') < order.indexOf('groq'),
    `gemini is not before groq: ${order.join(' > ')}`,
  );
  const groq = freeTierChain.find((provider) => provider.name === 'groq');
  assert.equal(groq?.trainingPolicy, 'no', 'groq states a training policy that is not yes');
  assert.equal(groq?.model, 'openai/gpt-oss-120b', `groq names ${groq?.model}`);
});

test('the keyless provider is the last resort, after the local one', () => {
  const order = names();
  assert.equal(order.at(-1), 'pollinations', `the chain ends with ${order.at(-1)}`);
  assert.ok(
    order.indexOf('ollama') < order.indexOf('pollinations'),
    `ollama is not before pollinations: ${order.join(' > ')}`,
  );
});

// A provider whose own terms allow training is never a silent hop: the router only reaches one
// After the caller allows it, so it has to sit behind the providers that answer without that
// Question, and ahead of the keyless tier that is the last resort.
test('a provider that may train is behind the answering hops and not the last resort', () => {
  const order = names();
  assert.ok(order.includes('experiential'), `experiential is not a hop: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('experiential') > order.indexOf('gemini'),
    `experiential is not behind gemini: ${order.join(' > ')}`,
  );
  assert.ok(
    order.indexOf('experiential') < order.indexOf('pollinations'),
    `experiential is after the last resort: ${order.join(' > ')}`,
  );
  const experiential = freeTierChain.find((provider) => provider.name === 'experiential');
  assert.equal(
    experiential?.trainingPolicy,
    'yes',
    'experiential states a training policy that its terms do not support',
  );
  assert.equal(
    experiential?.keyEnv,
    'EXPERIENTIAL_API_KEY',
    `experiential reads ${experiential?.keyEnv}`,
  );
});
