import assert from 'node:assert/strict';
import test from 'node:test';
import {
  candidateIdentity,
  closureAllowsReport,
  closureSql,
  dismissSql,
  evidenceVersion,
} from '../src/server/initiative-closures.ts';

// C4: a dismissal is stored in the table that already stores dismissals, and the matter reopens only
// When the evidence behind it changed. The reopen rule is proactivity's own, applied to a candidate.

test('the identity names the watcher and the key it is about', () => {
  assert.equal(
    candidateIdentity({ watcher: 'due-task', key: 'task:1' }),
    'initiative:due-task:task:1',
  );
});

test('the evidence version is stable across key order and different across content', () => {
  const a = evidenceVersion({ taskId: '1', nextCheck: '2026-12-17' });
  const b = evidenceVersion({ nextCheck: '2026-12-17', taskId: '1' });
  const c = evidenceVersion({ taskId: '1', nextCheck: '2026-12-18' });
  assert.equal(a, b, 'the same evidence with a different key order produced a different version');
  assert.notEqual(a, c, 'different evidence produced the same version');
  assert.match(a, /^[0-9a-f]{16}$/);
});

test('no dismissal means the candidate is reportable', () => {
  assert.equal(closureAllowsReport(null, 'v1'), true);
});

test('a dismissal of the same evidence keeps it quiet, and changed evidence brings it back', () => {
  const version = evidenceVersion({ taskId: '1' });
  assert.equal(closureAllowsReport({ state: 'dismissed', version }, version), false);
  const changed = evidenceVersion({ taskId: '1', nextCheck: '2026-12-18' });
  assert.equal(closureAllowsReport({ state: 'dismissed', version }, changed), true);
});

test('the dismissal is written to proactive_closures, not to a table of its own', () => {
  assert.match(dismissSql, /INSERT INTO proactive_closures/);
  assert.match(dismissSql, /'dismissed'/);
  assert.match(dismissSql, /ON CONFLICT\(owner_id,identity\) DO UPDATE/);
  assert.match(closureSql, /FROM proactive_closures WHERE owner_id=\$1 AND identity=\$2/);
});
