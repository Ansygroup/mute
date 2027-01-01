import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ageOf,
  openTasks,
  pageName,
  partsOf,
  pillFor,
  pointerFromEvent,
  pointerStaleMs,
  pointerVisible,
  sizeFor,
  stepLabel,
  stepShare,
} from '../src/web/design/workspace-desktop-model.ts';
import type { Task } from '../src/shared/contracts.ts';

const at = Date.parse('2027-01-01T00:00:00Z');
const task = (over: Partial<Task>): Task =>
  ({
    id: 'task',
    title: 'A task',
    doneWhen: '',
    now: '',
    result: '',
    status: 'queued',
    question: null,
    waitingFor: [],
    nextCheck: null,
    createdAt: new Date(at - 3600_000).toISOString(),
    updatedAt: new Date(at - 60_000).toISOString(),
    closedAt: null,
    ...over,
  }) as Task;

/* The surface answers the work: the task that wants the person is the first window
   and the largest one, and a finished task is not work in progress. */
test('the task that needs the user is first and its window is the largest', () => {
  const ordered = openTasks([
    task({ id: 'done', status: 'done' }),
    task({ id: 'queued', status: 'queued' }),
    task({ id: 'working', status: 'working' }),
    task({ id: 'needs', status: 'needs_you' }),
    task({ id: 'cancelled', status: 'cancelled' }),
  ]);
  assert.deepEqual(
    ordered.map((entry) => entry.id),
    ['needs', 'working', 'queued'],
  );
  const big = sizeFor('needs_you');
  for (const status of ['working', 'queued', 'scheduled']) {
    const other = sizeFor(status);
    assert.ok(big.w >= other.w, `${status} is not wider than the needs-you window`);
    assert.ok(big.h >= other.h, `${status} is not taller than the needs-you window`);
  }
});

test('a running window carries its step and how far through it is', () => {
  const running = task({ status: 'working', steps: ['one', 'two', 'three', 'four'], stepIndex: 2 });
  assert.equal(stepLabel(running), 'step 3 of 4');
  assert.equal(stepShare(running), 0.75);
  assert.equal(stepLabel(task({ status: 'working' })), 'step 1 of 1');
});

test('a window says how old its state is', () => {
  assert.equal(ageOf(new Date(at - 9 * 60_000).toISOString(), at), '9m');
  assert.equal(ageOf(new Date(at - 3 * 3600_000).toISOString(), at), '3h');
  assert.equal(ageOf(new Date(at - 20_000).toISOString(), at), 'now');
});

test('a page card names the page by its address, not by its number', () => {
  assert.equal(pageName('https://www.airbnb.com/rooms/maadi-garden-flat'), 'Maadi garden flat');
  assert.equal(pageName('https://www.airbnb.com/rooms/2281'), 'Rooms');
  assert.equal(pageName('https://maps.google.com/'), 'maps.google.com');
});

/* The pointer is the session's: it exists only where a session reported acting,
   and a session that goes quiet takes its pointer with it. */
test('the pointer comes from the session events and from nothing else', () => {
  assert.deepEqual(pointerFromEvent({ type: 'pointer', points: [{ x: 0.2, y: 0.4 }] }), {
    x: 0.2,
    y: 0.4,
  });
  assert.deepEqual(pointerFromEvent({ type: 'click', points: [{ x: 0.5, y: 0.5 }] }), {
    x: 0.5,
    y: 0.5,
  });
  assert.deepEqual(pointerFromEvent({ type: 'typing', point: { x: 0.1, y: 0.9 } }), {
    x: 0.1,
    y: 0.9,
  });
  assert.equal(pointerFromEvent({ type: 'navigate' }), null);
  assert.equal(pointerFromEvent({ type: 'alive' }), null);
  assert.equal(pointerFromEvent({ type: 'pointer', points: [] }), null);
  assert.equal(pointerFromEvent({ type: 'pointer', points: [{ x: Number.NaN, y: 1 }] }), null);
});

test('a quiet session shows no pointer', () => {
  assert.equal(pointerVisible(null, at), false);
  assert.equal(pointerVisible(at - 500, at), true);
  assert.equal(pointerVisible(at - pointerStaleMs - 1, at), false);
});

test('a task that split shows its parts, and the last word from each', () => {
  const parts = partsOf([
    { parentRunId: null, summary: 'the task itself', type: 'step' },
    { parentRunId: 'run-a', summary: 'Reading the brief', type: 'step' },
    { parentRunId: 'run-b', summary: 'Opening the clinic page', type: 'step' },
    { parentRunId: 'run-a', summary: 'Wrote both pages', type: 'step' },
    { parentRunId: 'run-b', summary: 'The page did not load', type: 'tool_failed' },
  ]);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { id: 'run-a', line: 'Wrote both pages', state: 'working' });
  assert.deepEqual(parts[1], { id: 'run-b', line: 'The page did not load', state: 'failed' });
});

/* What must not regress, checked rather than remembered. */
test('one thing asked shows one window, two show two, everything shows all', () => {
  const one = openTasks([task({ id: 'a', status: 'working' })]);
  const two = openTasks([
    task({ id: 'a', status: 'working' }),
    task({ id: 'b', status: 'needs_you' }),
  ]);
  const all = openTasks([
    task({ id: 'a', status: 'working' }),
    task({ id: 'b', status: 'needs_you' }),
    task({ id: 'c', status: 'queued' }),
    task({ id: 'd', status: 'scheduled' }),
  ]);
  assert.equal(one.length, 1);
  assert.equal(two.length, 2);
  assert.equal(all.length, 4);
});

test('every state a window can be in has its pill, and every window has an age', () => {
  const statuses = [
    'needs_you',
    'working',
    'queued',
    'waiting',
    'scheduled',
    'failed',
    'done',
    'cancelled',
  ];
  for (const status of statuses) {
    const pill = pillFor(status);
    assert.ok(pill.label.length > 0, `${status} has no pill label`);
    assert.ok(pill.tone.length > 0, `${status} has no pill colour`);
  }
  assert.equal(pillFor('needs_you').tone, 'amber');
  assert.equal(pillFor('working').tone, 'green');
  assert.match(ageOf(new Date(at - 5 * 60_000).toISOString(), at), /^[0-9]+m$|^now$/);
});
