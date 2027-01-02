import assert from 'node:assert/strict';
import test from 'node:test';

import { windowLoadPromise } from '../main/settings-window.mjs';

/*
 * `showSettings` assigns `setupWindowLoaded` after it creates the window, so a second call in that
 * gap reaches the "wait for the load" path with nothing assigned. The line it used was
 * `setupWindowLoaded.then(...)`, and the old behaviour is asserted first so this cannot pass against
 * it by accident.
 */
test('the old line throws when the load has not been assigned, and the fix does not', async () => {
  let assigned;
  assert.throws(() => assigned.then(() => {}), /Cannot read properties of undefined/);
  await windowLoadPromise(assigned);
});

test('a real load is still waited for, in order', async () => {
  let release;
  const loaded = new Promise((resolve) => {
    release = resolve;
  });
  const order = [];
  const waited = windowLoadPromise(loaded).then(() => order.push('after'));
  order.push('before');
  release();
  await waited;
  assert.deepEqual(order, ['before', 'after']);
});
