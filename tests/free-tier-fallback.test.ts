import assert from 'node:assert/strict';
import test from 'node:test';
import { pausedLast, silentFallbackModels } from '../src/server/free-tier/fallback.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

test('a silent fallback never targets a provider that trains on prompts', () => {
  const models = silentFallbackModels(freeTierChain);
  const training = freeTierChain.filter((provider) => provider.trainingPolicy === 'yes');
  assert.ok(training.length > 0, 'the chain still carries a training provider to guard against');
  for (const provider of training) {
    assert.equal(models.has(provider.name), false, `${provider.name} must stay out`);
    if (provider.name === 'gemini') {
      assert.equal(models.has('google'), false);
      assert.equal(models.has('google-vertex'), false);
    }
  }
});

test('a silent fallback uses the model its tier documents, not a catalogue default', () => {
  const models = silentFallbackModels([
    {
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'openai/gpt-oss-20b',
      keyEnv: 'GROQ_API_KEY',
      trainingPolicy: 'no',
    },
    {
      name: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      keyEnv: 'GEMINI_API_KEY',
      trainingPolicy: 'yes',
    },
  ]);
  assert.deepEqual([...models.entries()], [['groq', 'openai/gpt-oss-20b']]);
});

test('a candidate the last request failed on is not the first one the next turn tries', () => {
  const cold = { name: 'groq', paused: true };
  const warm = { name: 'nvidia', paused: false };
  const later = { name: 'cloudflare', paused: false };
  const order = pausedLast([cold, warm, later], (item) => item.paused);
  assert.deepEqual(
    order.map((item) => item.name),
    ['nvidia', 'cloudflare', 'groq'],
    'the paused provider stays in the chain, behind the ones that can answer',
  );
});

test('a chain with nothing paused keeps the order the owner and the tier chose', () => {
  const items = [
    { name: 'a', paused: false },
    { name: 'b', paused: false },
  ];
  assert.deepEqual(
    pausedLast(items, (item) => item.paused),
    items,
  );
});

test('a chain where every candidate is paused keeps its order instead of emptying', () => {
  const items = [
    { name: 'a', paused: true },
    { name: 'b', paused: true },
  ];
  assert.deepEqual(
    pausedLast(items, (item) => item.paused).map((item) => item.name),
    ['a', 'b'],
  );
});
