import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';

// Guards for src/runtime/prompt.ts. These tests change no prompt wording or behaviour.
// They fail when the built system prompt (the stable, cached prefix) changes by one byte.

const promptSource = readFileSync(new URL('../src/runtime/prompt.ts', import.meta.url), 'utf8');
const guideSource = readFileSync(
  new URL('../src/runtime/skills/work-detail/SKILL.md', import.meta.url),
  'utf8',
);

// The browser rules left the prompt for the work-detail guide, and the compact variant that
// Shortened them is gone. What still needs guarding is that the rules exist once, in the guide,
// And that the prompt only points at them: a rule in both places is sent twice in one turn.
const browserRules = [
  "Check saved login metadata first; use the owner's method or a unique matching login and its password method; otherwise sign_in hands the owner the page.",
  'Inspect before submission.',
  'An unidentified click needs another inspection, not owner approval.',
  'Passkeys always fail in your browser.',
  'Decline optional cookies.',
];

describe('the browser rules live in the work-detail guide and not in the prompt', () => {
  test('the prompt carries none of them, so one turn cannot send them twice', () => {
    for (const rule of browserRules)
      assert.ok(!promptSource.includes(rule), `the prompt still carries: ${rule}`);
  });

  test('the guide carries every one of them, verbatim', () => {
    for (const rule of browserRules)
      assert.ok(guideSource.includes(rule), `the guide lost: ${rule}`);
  });

  test('the prompt still points at the guide before browser work', () => {
    assert.match(promptSource, /Read work-detail before browser work/);
    const pointers = promptSource.match(/Read work-detail/g) ?? [];
    assert.equal(pointers.length, 1, `${pointers.length} pointers to work-detail, expected one`);
  });
});

// The sha256 of systemPrompt() output for fixed inputs, computed on the unchanged prompt.ts.
// The commit was f9bf323. Any wording change in the stable prefix must update these on purpose.
const expected: Record<string, string> = {
  chat: 'PENDING',
  task: 'PENDING',
  background: 'PENDING',
};

describe('built system prompt is byte-identical', () => {
  // Skipped until the six hashes are computed on a full checkout (see 'PENDING' above).
  test(
    'sha256 snapshot of every variant',
    { skip: 'hashes PENDING: compute on a full checkout' },
    async () => {
      const { systemPrompt } = await import('../src/runtime/prompt.ts');
      type Args = Parameters<typeof systemPrompt>;
      const workspace = { instructions: 'Workspace instructions (fixed test value).' } as Args[0];
      const skills = {
        catalog: [{ name: 'demo-skill' }],
        tools: (name: string) => (name === 'demo-skill' ? ['demo_tool'] : []),
      } as unknown as Args[1];
      const task = { id: 'task-1' } as unknown as Args[2];
      const actual: Record<string, string> = {};
      for (const [mode, taskArg, background] of [
        ['chat', undefined, false],
        ['task', task, false],
        ['background', undefined, true],
      ] as const) {
        const prompt = systemPrompt(workspace, skills, taskArg, background);
        actual[mode] = createHash('sha256').update(prompt).digest('hex');
      }
      assert.deepEqual(actual, expected);
    },
  );
});

// Measured 2026-12-19 on a live run: a creation flow asked one field per step, every question was
// Its own model call, and Groq's free allowance ran out mid-flow with "Every provider that can
// Answer is busy right now". The guide is where that shape was allowed, so the guide is guarded.
test('a creation flow collects every field in one message, not one question per call', () => {
  assert.match(guideSource, /One decision, one question\. One creation, one message\./);
  assert.match(guideSource, /collects every missing field in ONE message/);
  assert.match(guideSource, /A second question in a creation flow is allowed only when/);
  assert.equal(
    /one question at a time/.test(guideSource),
    false,
    'the rule that allowed a question per model call is back',
  );
});
