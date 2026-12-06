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

test('every prompt variant carries the verified-vs-unverified reporting rule', () => {
  for (const [name, task, background] of variants) {
    const prompt = systemPrompt(workspace, undefined, task, background, false);
    assert.ok(prompt.includes('carries its source'), `${name} variant misses the source rule`);
    assert.ok(prompt.includes('"not verified"'), `${name} variant misses the label`);
    assert.ok(
      prompt.includes('a failed or partial check says what was checked'),
      `${name} variant misses the failed-check rule`,
    );
  }
});

test('the reporting rule requires a source for every number, quote, date or status claim', () => {
  const prompt = systemPrompt(workspace, undefined, undefined, false, false);
  assert.match(prompt, /Every number, quote, date or status claim in a report carries its source/);
});
