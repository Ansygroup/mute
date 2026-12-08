import assert from 'node:assert/strict';
import test from 'node:test';
import { liteSystemPrompt, systemPrompt } from '../src/runtime/prompt.ts';
import { tierProfileFor } from '../src/shared/tier-profile.ts';

const fullPrompt = () => systemPrompt({} as never);

test('the lite prompt leaves most of a 16,000 character request for the conversation', () => {
  const lite = liteSystemPrompt().length;
  assert.ok(lite < 2_000, `lite prompt is ${lite} characters`);
});

test('the lite prompt is a real cut of the full one, not a rewording', () => {
  const saved = fullPrompt().length - liteSystemPrompt().length;
  assert.ok(saved > 5_000, `saved ${saved} characters`);
});

test('free-tier providers answer under the lite profile and keyed providers keep the full one', () => {
  assert.equal(tierProfileFor('groq', undefined), 'lite');
  assert.equal(tierProfileFor('gemini', undefined), 'lite');
  assert.equal(tierProfileFor('google', undefined), 'lite');
  assert.equal(tierProfileFor('anthropic', undefined), 'full');
  assert.equal(tierProfileFor(undefined, undefined), 'full');
});

test('the measuring switch overrides the provider, both ways', () => {
  assert.equal(tierProfileFor('anthropic', 'lite'), 'lite');
  assert.equal(tierProfileFor('groq', 'full'), 'full');
});
