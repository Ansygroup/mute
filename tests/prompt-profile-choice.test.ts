import assert from 'node:assert/strict';
import { test } from 'node:test';
import { standardPromptPrefix } from '../src/shared/prompt-profile.ts';
import { usesLitePrompt } from '../src/providers/pi/index.ts';

const standard = `${standardPromptPrefix} Everything else.`;
const task = 'Summarise this document for the owner.';

test('a free-tier attempt answers under the lite prompt', () => {
  assert.equal(
    usesLitePrompt(
      { systemPrompt: standard },
      'http://127.0.0.1:4310/v1/free-tier/chat/completions',
    ),
    true,
  );
});

test('a keyed provider keeps the full prompt', () => {
  assert.equal(usesLitePrompt({ systemPrompt: standard }, 'https://openrouter.ai/api/v1'), false);
  assert.equal(usesLitePrompt({ systemPrompt: standard }, undefined), false);
});

test('a task prompt is never replaced, on the free tier or anywhere else', () => {
  assert.equal(
    usesLitePrompt({ systemPrompt: task }, 'http://127.0.0.1:4310/v1/free-tier/chat/completions'),
    false,
  );
  assert.equal(
    usesLitePrompt({ litePrompt: true, systemPrompt: task }, 'https://openrouter.ai/api/v1'),
    false,
  );
});

test('a caller that marks the attempt lite still gets the lite prompt', () => {
  assert.equal(
    usesLitePrompt({ litePrompt: true, systemPrompt: standard }, 'https://openrouter.ai/api/v1'),
    true,
  );
});
