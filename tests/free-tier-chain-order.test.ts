// The chain is the order a reply falls through, so a hop that cannot answer and a hop that
// Waits forty-five seconds both cost real time on every reply that reaches them.
// Pollinations allows one request at a time with a forty-five second gap, so it belongs after
// The local model, not in the middle. Groq sits behind Gemini as a second keyed hop.

import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { silentFallbackModels } from '../src/server/free-tier/fallback.ts';

const names = () => freeTierChain.map((provider) => provider.name);

test('a keyed hop that answers is in the chain, behind the first one, and does not train', () => {
  const order = names();
  assert.ok(order.includes('groq'), `groq is not a hop: ${order.join(' > ')}`);
  assert.ok(
    order.indexOf('groq') < order.indexOf('gemini'),
    `groq is not before gemini: ${order.join(' > ')}`,
  );
  const groq = freeTierChain.find((provider) => provider.name === 'groq');
  assert.equal(groq?.trainingPolicy, 'no', 'groq states a training policy that is not yes');
  assert.equal(groq?.model, 'openai/gpt-oss-120b', `groq names ${groq?.model}`);
});

test('the keyless hop names an alias the provider answers', () => {
  const pollinations = freeTierChain.find((provider) => provider.name === 'pollinations');
  // Measured 2026-12-21 against text.pollinations.ai/openai with a body carrying no tools and no
  // System message: `openai-fast` answered 400 "Invalid model or alias: openai/gpt-6-luna:classic"
  // And `openai` answered 200 in 0.37s. The provider's own /models still lists openai-fast, so a
  // Name on that list is not proof the alias answers.
  assert.equal(pollinations?.model, 'openai', `pollinations names ${pollinations?.model}`);
});

test('the keyless provider is the last resort, after the local one', () => {
  const order = names();
  assert.equal(order.at(-1), 'pollinations', `the chain ends with ${order.at(-1)}`);
  assert.ok(
    order.indexOf('ollama') < order.indexOf('pollinations'),
    `ollama is not before pollinations: ${order.join(' > ')}`,
  );
});

// Read from the provider's own documentation on 2026-12-19: the free tier's terms (1.7 and 7.4)
// Allow training on and selling de-identified data, so this road can never be a silent fallback.
test('experiential sits behind the keyed roads that answer and ahead of local and keyless', () => {
  const order = names();
  const at = order.indexOf('experiential');
  assert.ok(at > 0, `experiential is not a hop: ${order.join(' > ')}`);
  for (const keyed of ['groq', 'gemini', 'nvidia', 'zai'])
    assert.ok(
      order.indexOf(keyed) < at,
      `${keyed} is not before experiential: ${order.join(' > ')}`,
    );
  assert.ok(
    at < order.indexOf('ollama'),
    `experiential is not before the local model: ${order.join(' > ')}`,
  );
  assert.ok(
    at < order.indexOf('pollinations'),
    `experiential is not before the keyless tier: ${order.join(' > ')}`,
  );
});

test('experiential states that its terms train on input, so it is never a silent fallback', () => {
  const entry = freeTierChain.find((provider) => provider.name === 'experiential');
  assert.equal(entry?.trainingPolicy, 'yes');
  assert.equal(entry?.model, 'gpt-6-luna');
  assert.equal(entry?.keyEnv, 'EXPERIENTIAL_API_KEY');
  assert.equal(entry?.baseUrl, 'https://api.experientiallabs.ai/v1');
  assert.equal(
    silentFallbackModels().has('experiential'),
    false,
    'a training road answered silently',
  );
});
