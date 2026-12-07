import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { freeTierDefaultModel, freeTierDefaults } from '../src/shared/free-tier.ts';

test('a tier that trains on prompts is never the default model', () => {
  const gemini = freeTierChain.find((provider) => provider.name === 'gemini');
  assert.equal(gemini?.trainsOnPrompts, true, 'gemini still trains on prompts');
  for (const provider of ['google', 'google-vertex', 'gemini'])
    assert.equal(
      freeTierDefaultModel(provider, ['gemini-2.5-flash', 'gemini-4-carbon']),
      undefined,
      `${provider} must stay an explicit choice`,
    );
});

test('the default is the model the free tier documents, when the connection has it', () => {
  assert.equal(
    freeTierDefaultModel('groq', ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b']),
    'openai/gpt-oss-120b',
    'the stronger model wins when the connection offers both',
  );
  assert.equal(
    freeTierDefaultModel('groq', ['openai/gpt-oss-20b']),
    'openai/gpt-oss-20b',
    'the smaller model is the default only when it is all the connection has',
  );
  assert.equal(freeTierDefaultModel('groq', ['qwen/qwen3.8-27b']), undefined);
  assert.equal(freeTierDefaultModel('openai', ['gpt-6.1-sol']), undefined);
});

test('the shared table matches the provider chain it mirrors', () => {
  for (const entry of freeTierDefaults) {
    const provider = freeTierChain.find((item) => item.name === entry.provider);
    assert.ok(provider, `${entry.provider} is still in the chain`);
    assert.equal(provider.model, entry.model, `${entry.provider} model drifted`);
    assert.equal(
      Boolean(provider.trainsOnPrompts),
      entry.trainsOnPrompts,
      `${entry.provider} training flag drifted`,
    );
  }
});
