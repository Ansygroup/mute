import assert from 'node:assert/strict';
import test from 'node:test';
import { systemPrompt } from '../src/runtime/prompt.ts';

type Args = Parameters<typeof systemPrompt>;
const workspace = { instructions: 'Workspace instructions (fixed test value).' } as Args[0];

const variants: Array<[string, Args[2], boolean]> = [
  ['chat', undefined, false],
  ['task', { id: 'task-1' } as Args[2], false],
  ['background', undefined, true],
];

test('every prompt variant fixes the status vocabulary to done, not done, blocked', () => {
  for (const [name, task, background] of variants) {
    const prompt = systemPrompt(workspace, undefined, task, background, false);
    assert.ok(
      prompt.includes('one of three words: done, not done, or blocked'),
      `${name} variant misses the status vocabulary`,
    );
    assert.ok(
      prompt.includes('"done" only when nothing remains open and every part is verified'),
      `${name} variant misses the done condition`,
    );
    assert.ok(
      prompt.includes('"blocked" with the exact blocker'),
      `${name} variant misses the blocked condition`,
    );
  }
});
