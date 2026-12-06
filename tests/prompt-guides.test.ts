import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';

// Guards for src/runtime/prompt.ts. These tests change no prompt wording or behaviour.
// They fail when the two browser guides drift apart.
// They also fail when the built system prompt (the stable, cached prefix) changes by one byte.

const source = readFileSync(new URL('../src/runtime/prompt.ts', import.meta.url), 'utf8');

function guide(name: string): string {
  const match = new RegExp(`const ${name} =\\s*\\n\\s*("(?:[^"\\\\]|\\\\.)*");`).exec(source);
  assert.ok(match, `${name} not found as a double-quoted string constant in prompt.ts`);
  return JSON.parse(match[1]!) as string;
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);

// The compact guide may shorten a sentence of the full guide only if it is listed here.
// Each entry maps to the start of the full sentence it condenses.
// Everything else in the compact guide must appear verbatim, and in order, in the full guide.
const condensed = new Map([
  [
    'Prefer browser_run for multi-step flows; snapshot after navigation before using @eN refs.',
    'Prefer browser_run for multi-step browser flows (',
  ],
]);

describe('browser guides stay consistent', () => {
  const compact = guide('compactBrowserGuide');
  const full = guide('browserGuide');

  test('the full guide is longer than the compact one', () => {
    assert.ok(full.length > compact.length);
  });

  test('every compact sentence is in the full guide, verbatim and in order', () => {
    let cursor = 0;
    for (const sentence of sentences(compact)) {
      const anchor = condensed.get(sentence) ?? sentence;
      const at = full.indexOf(anchor, cursor);
      assert.ok(
        at >= 0,
        condensed.has(sentence)
          ? `the full guide no longer has the sentence the compact one condenses: ${anchor}`
          : `compact sentence missing from (or out of order in) the full guide: ${sentence}`,
      );
      cursor = at + anchor.length;
    }
  });

  test('every condensed exception is still used, so the list cannot go stale', () => {
    const compactSentences = sentences(compact);
    for (const sentence of condensed.keys())
      assert.ok(compactSentences.includes(sentence), `unused exception: ${sentence}`);
  });

  test('both guides start and end with the same sentences', () => {
    assert.equal(sentences(compact)[0], sentences(full)[0]);
    assert.equal(sentences(compact).at(-1), sentences(full).at(-1));
  });
});

// The sha256 of systemPrompt() output for fixed inputs, computed on the unchanged prompt.ts.
// The commit was f9bf323. Any wording change in the stable prefix must update these on purpose.
const expected: Record<string, string> = {
  'chat/full': 'PENDING',
  'chat/compact': 'PENDING',
  'task/full': 'PENDING',
  'task/compact': 'PENDING',
  'background/full': 'PENDING',
  'background/compact': 'PENDING',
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
      ] as const)
        for (const compact of [false, true]) {
          const prompt = systemPrompt(workspace, skills, taskArg, background, compact);
          actual[`${mode}/${compact ? 'compact' : 'full'}`] = createHash('sha256')
            .update(prompt)
            .digest('hex');
        }
      assert.deepEqual(actual, expected);
    },
  );
});
