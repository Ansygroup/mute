import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { createRouterState, pickRoute, type FreeProvider } from '../src/server/free-tier/router.ts';
import {
  freeTierDefaultModel,
  freeTierDefaults,
  freeTierModelsFor,
} from '../src/shared/free-tier.ts';

test('a tier that trains on prompts is never the default model', () => {
  const gemini = freeTierChain.find((provider) => provider.name === 'gemini');
  assert.equal(gemini?.trainingPolicy, 'yes', 'gemini still trains on prompts');
  for (const provider of ['google', 'google-vertex', 'gemini'])
    assert.equal(
      freeTierDefaultModel(provider, ['gemini-2.5-flash', 'gemini-4-carbon']),
      undefined,
      `${provider} must stay an explicit choice`,
    );
});

test('the default is the model the free tier documents, when the connection has it', () => {
  // Groq left the chain on 2026-12-09 and the table entry that documented its two models
  // Left with it. The ordering is still the table's rule, so it is checked on the rule.
  assert.deepEqual(freeTierModelsFor({ model: 'strong', fallback: 'small' }), ['strong', 'small']);
  assert.equal(
    freeTierDefaultModel('openrouter', ['other', 'meta/muse-ember-1.1:free']),
    'meta/muse-ember-1.1:free',
  );
  assert.equal(freeTierDefaultModel('openrouter', ['other']), undefined);
  assert.equal(
    freeTierDefaultModel('gemini', ['gemini-flash-lite-latest']),
    undefined,
    'a tier that trains on prompts is never a default',
  );
  assert.equal(freeTierDefaultModel('openai', ['gpt-6.1-sol']), undefined);
});

test('the shared table matches the provider chain it mirrors', () => {
  for (const entry of freeTierDefaults) {
    const provider = freeTierChain.find((item) => item.name === entry.provider);
    assert.ok(provider, `${entry.provider} is still in the chain`);
    assert.equal(provider.model, entry.model, `${entry.provider} model drifted`);
    assert.equal(
      provider.trainingPolicy === 'yes',
      entry.trainsOnPrompts,
      `${entry.provider} training flag drifted`,
    );
  }
});

test('groq is the first default, because it is the road that answers', () => {
  // It came back into the chain and the table did not follow it: the first default a person met
  // Was a tier that trains on prompts, behind one that answers in about three seconds.
  assert.equal(freeTierDefaults[0]?.provider, 'groq');
  assert.equal(freeTierDefaults[0]?.model, 'openai/gpt-oss-120b');
  assert.equal(freeTierDefaults[0]?.trainsOnPrompts, false);
  assert.equal(freeTierDefaultModel('groq', ['openai/gpt-oss-120b']), 'openai/gpt-oss-120b');
});

// The provider's own terms decide this, so a provider that says nothing has to say that too:
// A missing field would read as "settled" to the next person who opens the file.
test('every provider in the shipped chain states its training policy', () => {
  for (const provider of freeTierChain)
    assert.ok(
      ['no', 'yes', 'unknown'].includes(provider.trainingPolicy),
      `${provider.name} states no training policy`,
    );
  assert.deepEqual(
    freeTierChain
      .filter((provider) => provider.trainingPolicy === 'unknown')
      .map(({ name }) => name),
    ['flm', 'freellmapi', 'pollinations'],
    'the providers whose terms are not recorded yet',
  );
  assert.deepEqual(
    freeTierChain.filter((provider) => provider.trainingPolicy === 'yes').map(({ name }) => name),
    ['gemini', 'nvidia', 'experiential', 'cohere'],
    'the providers that may train on what they receive',
  );
});
