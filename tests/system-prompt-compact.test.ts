import assert from 'node:assert/strict';
import test from 'node:test';
import { systemPrompt } from '../src/runtime/prompt.ts';

const prompt = (compact: boolean) =>
  systemPrompt({} as Parameters<typeof systemPrompt>[0], undefined, undefined, false, compact);

test('the compact prompt is never larger than the full one', () => {
  const full = prompt(false);
  const compact = prompt(true);
  // Steps 1 and 2 of the prompt work moved the compact-only variants out of the prompt with the
  // Blocks that carried them, so the two are now the same length. Equal is the pass condition.
  assert.ok(
    compact.length <= full.length,
    `compact is ${compact.length} characters against ${full.length} for the full prompt`,
  );
});
