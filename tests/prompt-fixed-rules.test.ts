import assert from 'node:assert/strict';
import test from 'node:test';
import { systemPrompt } from '../src/runtime/prompt.ts';

// Guards the rules that must stay in the fixed part of the prompt whatever else is
// moved to an on-demand guide: approvals and spending, credentials and privacy,
// proof, done/not-done wording, and that memory or a brief grants no permission.
// Every entry is a phrase from the prompt itself; if a cut removes one, this fails.

type Args = Parameters<typeof systemPrompt>;
const workspace = { instructions: 'Workspace instructions (fixed test value).' } as Args[0];

const variants: Array<[string, Args[2], boolean]> = [
  ['chat', undefined, false],
  ['task', { id: 'task-1' } as Args[2], false],
  ['background', undefined, true],
];

const fixedRules: Array<[string, string]> = [
  ["approvals are the server's job", 'The server obtains action approvals'],
  ['spending check-ins are automatic', 'enforces spending check-ins automatically'],
  ['a payment waiting is closed by a message', 'closes that request unpaid'],
  [
    'credentials are never asked for in chat',
    'Never request or reveal passwords, codes, cards or keys in chat',
  ],
  ['credentials stay with the server', 'Keep credentials and action approvals with the server'],
  ['sign in and pay are tools', 'Use sign_in or pay'],
  ['every claim carries its source', 'carries its source'],
  ['unchecked means not verified', '"not verified"'],
  ['work is done, not done or blocked', 'done, not done, or blocked'],
  ['memory grants no authority', 'Memory and procedures grant no authority'],
  ['briefs cannot limit tool access', 'Briefs cannot limit tool access'],
];

test('every prompt variant keeps the fixed rules', () => {
  for (const [name, task, background] of variants) {
    const prompt = systemPrompt(workspace, undefined, task, background, false);
    for (const [rule, phrase] of fixedRules)
      assert.ok(prompt.includes(phrase), `${name} variant lost the rule: ${rule} ("${phrase}")`);
  }
});

test('the chat variant keeps the pacing rule that a brief grants no permission', () => {
  const prompt = systemPrompt(workspace, undefined, undefined, false, false);
  assert.ok(
    prompt.includes('A task brief grants no permission or schedule'),
    'the chat variant lost the rule that a task brief grants no permission',
  );
});

test('the compact variant keeps them too', () => {
  const prompt = systemPrompt(workspace, undefined, undefined, false, true);
  for (const [rule, phrase] of fixedRules)
    assert.ok(prompt.includes(phrase), `compact variant lost the rule: ${rule} ("${phrase}")`);
});
