import assert from 'node:assert/strict';
import test from 'node:test';
import { alone, numberedSessions, pointerUnplaced } from '../src/shared/browser-sessions.ts';

test('one session is numbered one, and the grid draws one panel', () => {
  const panels = numberedSessions([{ browserId: 'b1', title: 'Book a table', status: 'running' }]);
  assert.deepEqual(panels, [
    { number: 1, session: { browserId: 'b1', title: 'Book a table', status: 'running' } },
  ]);
  assert.equal(alone(panels), true);
});

test('several sessions keep the order the read gave them, numbered from one', () => {
  const panels = numberedSessions([
    { browserId: 'b1', title: 'Book a table', status: 'running' },
    { browserId: 'b2', title: 'Check the invoice', status: 'waiting' },
  ]);
  assert.deepEqual(
    panels.map((panel) => [panel.number, panel.session.title]),
    [
      [1, 'Book a table'],
      [2, 'Check the invoice'],
    ],
  );
  assert.equal(alone(panels), false);
});

test('a session with no title is said to be untitled rather than given one', () => {
  const [panel] = numberedSessions([{ browserId: 'b1', title: '   ', status: 'running' }]);
  assert.equal(panel?.session.title, 'Untitled work');
});

test('a row without a browser id is not a session, so it draws no panel', () => {
  assert.deepEqual(numberedSessions([{ title: 'ghost' }, null, 'b1', { browserId: '  ' }]), []);
  assert.deepEqual(numberedSessions(undefined), []);
  assert.deepEqual(numberedSessions('nope'), []);
});

test('the unplaced pointer is a sentence, not a position at zero', () => {
  assert.equal(pointerUnplaced, 'No pointer yet.');
  assert.doesNotMatch(pointerUnplaced, /^0/);
});
