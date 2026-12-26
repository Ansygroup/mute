import assert from 'node:assert/strict';
import test from 'node:test';
import { isResolutionOutcome, resolutionLine } from '../src/shared/approval-resolution.ts';

// What a person can report about an action Mute could not confirm, and what the card says back.
// The renewal predicate itself is not here: it lives in the SQL the store runs, and a copy of it in
// TypeScript proved nothing about what runs. Making that predicate come from this module is the
// follow-up; deleting the copy is why this file is two cases rather than seven.

test('the card says what the owner found, in his act and not Mute’s guess', () => {
  assert.match(
    resolutionLine({ outcome: 'ran', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It ran\./,
  );
  assert.match(
    resolutionLine({ outcome: 'did_not_run', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It did not run\./,
  );
});

test('only the two outcomes a person can report are accepted', () => {
  assert.equal(isResolutionOutcome('ran'), true);
  assert.equal(isResolutionOutcome('did_not_run'), true);
  for (const value of ['completed', '', null, undefined, 1, {}])
    assert.equal(isResolutionOutcome(value), false, String(value));
});
