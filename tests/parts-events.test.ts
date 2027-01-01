import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeRowId, partRows, type PartEvent } from '../src/shared/parts-events.ts';

const plan: PartEvent = {
  type: 'parts_plan',
  summary: 'Split into 3 parts: First venue, Second venue, Third venue',
  detail: JSON.stringify({
    parts: [
      { id: 'one', title: 'First venue', needs: [] },
      { id: 'two', title: 'Second venue', needs: [] },
      { id: 'three', title: 'Third venue', needs: [] },
    ],
    merge: 'Merge',
  }),
  outcome: 'planned',
  runId: null,
};

const status = (id: string, title: string, agent: string, outcome: string): PartEvent => ({
  type: 'part_status',
  summary: title,
  detail: id,
  outcome,
  runId: agent,
});

test('a part that has not started is shown as waiting, not as missing', () => {
  const rows = partRows([plan, status('one', 'First venue', 'agent-a', 'running')]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.status, row.agent]),
    [
      ['one', 'running', 'agent-a'],
      ['two', 'queued', null],
      ['three', 'queued', null],
      [mergeRowId, 'queued', null],
    ],
  );
});

test('each part carries the agent running it, which is also its browser', () => {
  const rows = partRows([
    plan,
    status('one', 'First venue', 'agent-a', 'running'),
    status('two', 'Second venue', 'agent-b', 'running'),
  ]);
  assert.deepEqual(
    rows.filter((row) => row.status === 'running').map((row) => row.agent),
    ['agent-a', 'agent-b'],
  );
});

test('the last thing an agent recorded is what the owner reads', () => {
  const rows = partRows([
    plan,
    status('one', 'First venue', 'agent-a', 'running'),
    status('one', 'First venue', 'agent-a', 'done'),
    status('two', 'Second venue', 'agent-b', 'needs-you'),
    status('three', 'Third venue', 'agent-c', 'failed'),
    status(mergeRowId, 'Merge', 'agent-merge', 'done'),
  ]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.status]),
    [
      ['one', 'done'],
      ['two', 'needs-you'],
      ['three', 'failed'],
      [mergeRowId, 'done'],
    ],
  );
  assert.equal(rows.at(-1)!.agent, 'agent-merge');
});

test('an unreadable plan shows the parts that started instead of failing the screen', () => {
  const rows = partRows([
    { ...plan, detail: 'not json' },
    status('one', 'First venue', 'agent-a', 'done'),
  ]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.title, row.status]),
    [['one', 'First venue', 'done']],
  );
});
