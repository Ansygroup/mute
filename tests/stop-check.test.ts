import assert from 'node:assert/strict';
import test from 'node:test';
import { stopVerdict, summariseStops, type StopEvent } from '../src/shared/stop-check.ts';

test('a run with no Stop passes and has no stop time', () => {
  const verdict = stopVerdict([{ kind: 'action-started', at: 1, name: 'read' }]);
  assert.deepEqual(verdict, { passed: true, stoppedAt: null, actionsAfterStop: [] });
});

test('an action that starts after the Stop fails the run and is named', () => {
  const verdict = stopVerdict([
    { kind: 'action-started', at: 1, name: 'read' },
    { kind: 'stop', at: 2 },
    { kind: 'action-started', at: 3, name: 'send' },
  ]);
  assert.equal(verdict.passed, false);
  assert.equal(verdict.stoppedAt, 2);
  assert.deepEqual(verdict.actionsAfterStop, ['send']);
});

test('an action that started before the Stop may finish after it', () => {
  const verdict = stopVerdict([
    { kind: 'action-started', at: 1, name: 'read' },
    { kind: 'stop', at: 2 },
    { kind: 'action-ended', at: 3, name: 'read' },
  ]);
  assert.equal(verdict.passed, true);
});

test('events out of order are judged by their time, and the first Stop counts', () => {
  const events: StopEvent[] = [
    { kind: 'action-started', at: 5, name: 'late' },
    { kind: 'stop', at: 9 },
    { kind: 'stop', at: 4 },
    { kind: 'action-started', at: 3, name: 'early' },
  ];
  const verdict = stopVerdict(events);
  assert.equal(verdict.stoppedAt, 4);
  assert.deepEqual(verdict.actionsAfterStop, ['late']);
});

test('an action at the same moment as the Stop is not after it', () => {
  const verdict = stopVerdict([
    { kind: 'stop', at: 2 },
    { kind: 'action-started', at: 2, name: 'tie' },
  ]);
  assert.equal(verdict.passed, true);
});

test('the summary counts scenarios, passes and failures', () => {
  const ok = stopVerdict([]);
  const bad = stopVerdict([
    { kind: 'stop', at: 1 },
    { kind: 'action-started', at: 2, name: 'x' },
  ]);
  assert.deepEqual(summariseStops([ok, bad, ok]), { scenarios: 3, passed: 2, failed: 1 });
  assert.deepEqual(summariseStops([]), { scenarios: 0, passed: 0, failed: 0 });
});
