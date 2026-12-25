import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deferrablePause } from '../src/runtime/pause-deferral.ts';
import type { Turn } from '../src/runtime/turn.ts';

type Reason = Parameters<Turn['pause']>[0];

/*
 * A new pause reason has to be decided here rather than defaulted into deferral: this map stops
 * typechecking until someone says whether the new reason may be held until the step ends.
 */
const expected: Record<Reason, boolean> = {
  question: true,
  approval: false,
  credentials: false,
  browser: false,
};

test('a question may be held until the step that asked it ends', () => {
  assert.equal(deferrablePause('question'), true);
});

test('an approval, a credential or a browser handoff commits at once', () => {
  for (const [reason, deferrable] of Object.entries(expected) as Array<[Reason, boolean]>)
    assert.equal(
      deferrablePause(reason),
      deferrable,
      `${reason} ${deferrable ? 'may' : 'must not'} be deferred`,
    );
});

// Not behaviour: a regex over the call site. It exists so removing the guard is a red build rather
// than a silent regression, and it is meant to be updated, never deleted, when that line is
// refactored. If it fails after a refactor, the refactor is correct and this assertion is stale.
test('the call site still asks the guard before it defers', async () => {
  const runtime = await readFile(new URL('../src/runtime/index.ts', import.meta.url), 'utf8');
  assert.match(runtime, /if \(options\?\.deferred && deferrablePause\(reason\)\)/);
  assert.doesNotMatch(runtime, /if \(options\?\.deferred\) \{/);
});
