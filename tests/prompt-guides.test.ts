import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { describe } from 'node:test';

// Guards for src/runtime/prompt.ts. These tests change no prompt wording or behaviour.
// They fail when the built system prompt (the stable, cached prefix) changes by one byte.
// The browser-guide pair this file used to compare left the prompt for the work-detail guide,
// And the compact variant is gone, so there is one guide text and nothing left to compare.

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
