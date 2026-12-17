import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initiativeActionsSchema,
  initiativeActionsTrigger,
  recordVerdictSql,
  startActionSql,
  startActionValues,
} from '../src/server/initiative-actions.ts';

// C1: an action writes what it expects before it runs, and cannot acquire the expectation later.
// The suite has no database, so the guarantee is pinned where it actually lives rather than in a
// Comment: NOT NULL on the column at insert, a trigger that refuses any later change to it, and a
// Start statement that has no path to an expectation of its own. The statements themselves are
// Built by the functions the module calls, so a test that reads them is reading what runs.

test('the expectation travels in the same statement that starts the action', () => {
  const values = startActionValues('owner-1', {
    watcher: 'due-task',
    key: 'task:1',
    action: 'nudge',
    expected: { taskState: 'open' },
    candidateId: 'candidate-1',
  });
  assert.deepEqual(values, [
    'owner-1',
    'candidate-1',
    'due-task',
    'task:1',
    'nudge',
    JSON.stringify({ taskState: 'open' }),
  ]);
  assert.match(startActionSql, /INSERT INTO initiative_actions/);
  assert.match(startActionSql, /expected\)/);
  assert.match(startActionSql, /\$6::jsonb/);
});

test('there is no path to an expectation after the insert', () => {
  assert.doesNotMatch(startActionSql, /ON CONFLICT/);
  assert.doesNotMatch(startActionSql, /UPDATE/);
  assert.match(initiativeActionsSchema, /expected jsonb NOT NULL/);
});

test('the trigger refuses a change to the expectation, whoever writes it', () => {
  assert.match(initiativeActionsTrigger, /BEFORE UPDATE/);
  assert.match(initiativeActionsTrigger, /NEW\.expected IS DISTINCT FROM OLD\.expected/);
  assert.match(initiativeActionsTrigger, /RAISE EXCEPTION/);
});

test('a verdict is a reading of the world, never an edit of what was expected', () => {
  assert.match(recordVerdictSql, /SET verdict=\$2, checked_at=now\(\), evidence=\$3::jsonb/);
  assert.doesNotMatch(recordVerdictSql, /expected\s*=/);
  assert.match(recordVerdictSql, /WHERE id=\$1 AND owner_id=\$4/);
});
