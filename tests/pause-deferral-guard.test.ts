import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { defersPause } from '../src/shared/pause-deferral.ts';

// A pause may wait for the end of the batch only when it is a question. An approval or a
// Credentials request that deferred would let the rest of the batch run after the owner was asked:
// The card sits waiting for an answer while actions keep executing behind it. No caller defers an
// Approval today, which is the reason the guard is cheap now and expensive to add after one appears.

test('a deferred question waits for the end of the batch', () => {
  assert.equal(defersPause('question', true), true);
  assert.equal(defersPause('browser', true), true);
});

test('a deferred approval commits now instead of waiting', () => {
  assert.equal(defersPause('approval', true), false);
});

test('a deferred credentials request commits now instead of waiting', () => {
  assert.equal(defersPause('credentials', true), false);
});

test('nothing defers unless the caller asked to defer', () => {
  for (const reason of ['question', 'browser', 'approval', 'credentials'])
    assert.equal(defersPause(reason, false), false);
  assert.equal(defersPause('question', undefined), false);
});

// Not behaviour: a regex over the call site. It exists so removing the guard is a red build rather
// Than a silent regression, and it is meant to be updated, never deleted, when that line is
// Refactored. If it fails after a refactor, the refactor is correct and this assertion is stale.
test('the call site still passes the reason through the guard', async () => {
  const runtime = await readFile(new URL('../src/runtime/index.ts', import.meta.url), 'utf8');
  assert.match(runtime, /if \(defersPause\(reason, options\?\.deferred\)\)/);
  assert.doesNotMatch(runtime, /if \(options\?\.deferred\) \{/);
});
