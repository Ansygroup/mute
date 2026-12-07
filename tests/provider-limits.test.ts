import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { providerTokenCeiling } from '../src/shared/provider-limits.ts';

describe('provider token ceilings', () => {
  test('a measured ceiling is returned for the model it was measured on', () => {
    assert.equal(providerTokenCeiling('groq', 'qwen/qwen3.8-27b'), 7_000);
  });

  test('an unlisted model has no ceiling, which is unknown rather than unlimited', () => {
    assert.equal(providerTokenCeiling('groq', 'openai/gpt-oss-120b'), undefined);
    assert.equal(providerTokenCeiling('google', 'gemini-2.5-flash'), undefined);
  });

  test('a provider-wide ceiling applies to every model that provider serves', () => {
    assert.equal(providerTokenCeiling('pollinations', 'openai'), 4_000);
    assert.equal(providerTokenCeiling('pollinations', 'openai-fast'), 4_000);
  });
});
