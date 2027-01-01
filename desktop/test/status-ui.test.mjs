import assert from 'node:assert/strict';
import test from 'node:test';
import { createStatusUi } from '../main/status-ui.mjs';

/*
 * `update()` set the tray tooltip and asked every window whether it is focused and snapped on every
 * status update, and a runtime step reports many updates in a burst: 2,173 ms in `setToolTip` and
 * 2,237 ms in `isSnapped` inside one block. One refresh per turn of the loop is the fix; these cases
 * hold it to that, and hold a failing refresh to being reported rather than swallowed.
 */

function manualSchedule() {
  const queue = [];
  return { queue, schedule: (run) => queue.push(run) };
}

test('a burst of requests is one refresh, and it sees the newest state', () => {
  const { queue, schedule } = manualSchedule();
  let state = 'first';
  const ui = createStatusUi({ flush: () => assert.equal(state, 'fifth'), schedule });
  for (const value of ['first', 'second', 'third', 'fourth', 'fifth']) {
    state = value;
    ui.request();
  }
  assert.equal(ui.flushes, 0, 'nothing is refreshed until the loop turns');
  queue.shift()();
  assert.equal(ui.flushes, 1, 'five requests, one refresh');
});

test('a request after a refresh schedules another one', () => {
  const { queue, schedule } = manualSchedule();
  const ui = createStatusUi({ flush: () => {}, schedule });
  ui.request();
  queue.shift()();
  ui.request();
  assert.equal(queue.length, 1, 'the next update is not dropped');
  queue.shift()();
  assert.equal(ui.flushes, 2);
});

test('a refresh that throws is reported, not thrown into the loop', () => {
  const { queue, schedule } = manualSchedule();
  const errors = [];
  const ui = createStatusUi({
    flush: () => {
      throw new Error('the tray is gone');
    },
    schedule,
    onError: (error) => errors.push(error.message),
  });
  ui.request();
  assert.doesNotThrow(() => queue.shift()());
  assert.deepEqual(errors, ['the tray is gone'], 'the failure is said out loud');
  ui.request();
  assert.equal(queue.length, 1, 'and the next refresh still happens');
});
