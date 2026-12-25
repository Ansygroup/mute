import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveVisibleSteps,
  groupVisibleSteps,
  redactStepLabel,
  visibleStepsSince,
} from '../src/shared/step-view.ts';
import type { Activity } from '../src/shared/contracts.ts';

const activity: Activity = {
  turnId: 'turn-1',
  taskId: 'task-1',
  title: 'Book the trip',
  step: 'Checking flights',
  app: null,
  since: '2026-12-25T18:00:00.000Z',
  doing: 'tool',
  quietSince: '2026-12-25T18:00:03.000Z',
  tool: 'flights',
  model: 'model-a',
  recent: [
    {
      id: 'b',
      summary: 'Read calendar',
      app: 'calendar',
      outcome: 'done',
      at: '2026-12-25T18:00:02.000Z',
    },
    {
      id: 'a',
      summary: 'Searched flights',
      app: null,
      outcome: 'failed: no seats',
      at: '2026-12-25T18:00:01.000Z',
    },
  ],
};

test('live steps keep real order, time, failure, model, and current work', () => {
  const steps = deriveVisibleSteps([activity]);
  assert.deepEqual(
    steps.map((step) => [step.seq, step.id, step.status, step.durationMs]),
    [
      [1, 'a', 'failed', 1000],
      [2, 'b', 'done', 1000],
      [3, 'turn-1:current', 'running', undefined],
    ],
  );
  assert.equal(steps[0]?.failed, true);
  assert.equal(steps[0]?.reason, 'failed: no seats');
  assert.equal(steps[2]?.model, 'model-a');
  assert.deepEqual(visibleStepsSince(steps, 'turn-1', 1).map((step) => step.id), [
    'b',
    'turn-1:current',
  ]);
});

test('settled TrustStep rows replace incomplete live recent rows for that turn', () => {
  const steps = deriveVisibleSteps([activity], {
    'turn-1': [
      { at: '2026-12-25T18:00:01.000Z', kind: 'model', title: 'Planned' },
      {
        at: '2026-12-25T18:00:02.000Z',
        kind: 'tool',
        title: 'Booked',
        detail: 'provider refused',
        failed: true,
      },
    ],
  });
  assert.deepEqual(
    steps.map((step) => [step.kind, step.status, step.reason]),
    [
      ['model', 'done', undefined],
      ['tool', 'failed', 'provider refused'],
    ],
  );
});

test('labels redact secrets and contact details before display', () => {
  const label = redactStepLabel(
    'Sent to person@example.com with token=abc123 https://x.test/?code=999',
  );
  assert.equal(label.includes('person@example.com'), false);
  assert.equal(label.includes('abc123'), false);
  assert.equal(label.includes('999'), false);
});

test('many tasks group and cap without hiding failure counts', () => {
  const steps = deriveVisibleSteps([activity]);
  const groups = groupVisibleSteps([activity], steps, 2);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.hidden, 1);
  assert.equal(groups[0]?.failed, 1);
  assert.equal(groups[0]?.running, 1);
  assert.deepEqual(groups[0]?.steps.map((step) => step.id), ['b', 'turn-1:current']);
});

test('missing source time stays missing instead of becoming a guessed duration', () => {
  const noTime = {
    ...activity,
    recent: [{ id: 'x', summary: 'Read a file', app: null }],
  };
  const steps = deriveVisibleSteps([noTime]);
  assert.equal(steps[0]?.at, undefined);
  assert.equal(steps[0]?.durationMs, undefined);
  assert.equal(steps[0]?.evidence, undefined);
});
