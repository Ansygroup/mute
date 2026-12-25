import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addStep,
  blockStep,
  completeStep,
  createLedger,
  failStep,
  retryStep,
  skipStep,
  startStep,
  stepsSince,
  summarizeLedger,
} from '../src/server/step-ledger.ts';

const now = 1_700_000_000_000;

function seeded() {
  let ledger = createLedger('run-1', now);
  ledger = addStep(ledger, { id: 'read', title: 'Read the report' }, now + 1);
  ledger = addStep(ledger, { id: 'build', title: 'Build the module' }, now + 2);
  return ledger;
}

test('steps keep insertion order with monotonic seq, input not mutated', () => {
  const ledger = seeded();
  assert.deepEqual(
    ledger.steps.map((s) => [s.seq, s.id, s.status]),
    [
      [1, 'read', 'pending'],
      [2, 'build', 'pending'],
    ],
  );
  const started = startStep(ledger, 'read', now + 3);
  assert.equal(ledger.steps[0].status, 'pending');
  assert.equal(started.steps[0].status, 'running');
});

test('re-adding the same step is idempotent, a conflicting title is refused', () => {
  const ledger = seeded();
  assert.equal(addStep(ledger, { id: 'read', title: 'Read the report' }, now + 3), ledger);
  assert.throws(() => addStep(ledger, { id: 'read', title: 'Something else' }, now + 3));
  assert.throws(() => addStep(ledger, { id: 'x', title: 'X', parentId: 'ghost' }, now + 3));
});

test('done requires evidence and a terminal step cannot change', () => {
  let ledger = startStep(seeded(), 'read', now + 3);
  assert.throws(() => completeStep(ledger, 'read', '  ', now + 4));
  ledger = completeStep(ledger, 'read', 'REPORT.md read, 20 rows', now + 4);
  assert.equal(ledger.steps[0].status, 'done');
  assert.equal(ledger.steps[0].note, 'REPORT.md read, 20 rows');
  assert.throws(() => completeStep(ledger, 'read', 'again', now + 5));
  assert.throws(() => failStep(ledger, 'read', 'rewrite history', now + 5));
  assert.throws(() => startStep(ledger, 'read', now + 5));
});

test('parallel steps run at once; blocked resumes, failed/skipped need a reason', () => {
  let ledger = seeded();
  ledger = startStep(ledger, 'read', now + 3);
  ledger = startStep(ledger, 'build', now + 3);
  assert.deepEqual(summarizeLedger(ledger).running, ['read', 'build']);
  assert.throws(() => blockStep(ledger, 'build', '', now + 4));
  ledger = blockStep(ledger, 'build', 'Waiting on approval card', now + 4);
  assert.equal(ledger.steps[1].endedAt, null);
  ledger = startStep(ledger, 'build', now + 5);
  assert.equal(ledger.steps[1].status, 'running');
  assert.equal(ledger.steps[1].note, null);
  assert.throws(() => skipStep(ledger, 'read', ' ', now + 6));
});

test('retry is a new linked step; the failure stays in history', () => {
  let ledger = startStep(seeded(), 'build', now + 3);
  ledger = failStep(ledger, 'build', 'CI red: type error', now + 4);
  assert.throws(() => retryStep(ledger, 'read', 'read-2', now + 5));
  ledger = retryStep(ledger, 'build', 'build-2', now + 5);
  const [failed, retried] = [ledger.steps[1], ledger.steps[2]];
  assert.equal(failed.status, 'failed');
  assert.equal(retried.status, 'pending');
  assert.equal(retried.retryOf, 'build');
  assert.equal(retried.title, failed.title);
  assert.throws(() => retryStep(ledger, 'build', 'build', now + 6));
});

test('stepsSince returns only newer steps for incremental display', () => {
  const ledger = seeded();
  assert.deepEqual(stepsSince(ledger, 0).map((s) => s.id), ['read', 'build']);
  assert.deepEqual(stepsSince(ledger, 1).map((s) => s.id), ['build']);
  assert.deepEqual(stepsSince(ledger, 2), []);
});

test('summary counts, finished and duration come from the steps alone', () => {
  let ledger = seeded();
  ledger = completeStep(startStep(ledger, 'read', now + 10), 'read', 'read ok', now + 40);
  let summary = summarizeLedger(ledger);
  assert.equal(summary.finished, false);
  assert.equal(summary.hasFailures, false);
  ledger = skipStep(ledger, 'build', 'Not needed after all', now + 50);
  summary = summarizeLedger(ledger);
  assert.deepEqual(summary.counts, {
    pending: 0,
    running: 0,
    done: 1,
    failed: 0,
    blocked: 0,
    skipped: 1,
  });
  assert.equal(summary.finished, true);
  assert.equal(summary.durationMs, 40);
  assert.equal(summarizeLedger(createLedger('empty', now)).durationMs, null);
});

test('invalid input is refused', () => {
  assert.throws(() => createLedger(' ', now));
  const ledger = seeded();
  assert.throws(() => addStep(ledger, { id: '', title: 'X' }, now));
  assert.throws(() => addStep(ledger, { id: 'x', title: ' ' }, now));
  assert.throws(() => addStep(ledger, { id: 'x', title: 'y'.repeat(201) }, now));
  assert.throws(() => startStep(ledger, 'ghost', now));
});
