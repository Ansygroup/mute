import assert from 'node:assert/strict';
import test from 'node:test';
import { systemPrompt } from '../src/runtime/prompt.ts';

const prompt = (compact: boolean) =>
  systemPrompt({} as Parameters<typeof systemPrompt>[0], undefined, undefined, false, compact);

test('the compact prompt is smaller than the full one, never larger', () => {
  const full = prompt(false);
  const compact = prompt(true);
  assert.ok(
    compact.length < full.length,
    `compact is ${compact.length} characters against ${full.length} for the full prompt`,
  );
});
