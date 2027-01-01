import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SETUP_LOAD_RETRY_MS,
  SETUP_LOAD_TIMEOUT_MS,
  loadRetryVerdict,
  loadSetupWithRetry,
  setupLoadAttempts,
  setupLoadBudgetMs,
  setupLoadWorstCaseMs,
} from '../main/setup-load.mjs';

/*
 * The sentence this patch exists for: a load that fails because the main thread was busy must not
 * destroy the window and must not raise "quit Mute and open it again". So the window here is a fake
 * that records its own destruction and its own modal, and the assertion is about those two, not only
 * about the retry count.
 */
function setupWindow() {
  return {
    destroyed: false,
    modals: [],
    destroy() {
      this.destroyed = true;
    },
    showModal(message) {
      this.modals.push(message);
    },
  };
}

const busyThread = () =>
  Object.assign(new Error('ERR_FAILED (-2) loading'), { code: 'ERR_FAILED' });

test('a load that fails while the thread is busy is asked for again, and nothing is destroyed', async () => {
  const window = setupWindow();
  const waits = [];
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      if (loads <= 2) throw busyThread();
    },
    failed: () => {
      window.destroy();
      window.showModal('Mute could not open setup.');
    },
    sleep: async (ms) => waits.push(ms),
    note: () => {},
  });
  assert.equal(result.loaded, true);
  assert.equal(result.attempts, 3);
  assert.deepEqual(waits, [1_000, 3_000]);
  assert.equal(window.destroyed, false, 'the window was destroyed for a failure that was over');
  assert.deepEqual(window.modals, [], 'the person was told to restart for a failure that was over');
});

test('the window is destroyed once, with the last error, only when no attempt is left', async () => {
  const window = setupWindow();
  const failures = [];
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      throw Object.assign(busyThread(), { attempt: loads });
    },
    failed: (error) => {
      failures.push(error);
      window.destroy();
    },
    sleep: async () => {},
  });
  assert.equal(result.loaded, false);
  assert.equal(result.reason, 'exhausted');
  assert.equal(loads, setupLoadAttempts(), 'every attempt was used');
  assert.equal(failures.length, 1, `the failure was raised ${failures.length} times`);
  assert.equal(failures[0].attempt, setupLoadAttempts(), 'the failure carries the last error');
  assert.equal(window.destroyed, true);
});

test('an address that cannot be right is not asked for twice', async () => {
  const window = setupWindow();
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      throw Object.assign(new Error('ERR_UNKNOWN_URL_SCHEME'), { code: 'ERR_UNKNOWN_URL_SCHEME' });
    },
    failed: () => window.destroy(),
    sleep: async () => {
      throw new Error('a permanent failure waited');
    },
  });
  assert.equal(result.reason, 'permanent');
  assert.equal(loads, 1);
  assert.equal(window.destroyed, true);
});

test('the waits cover the measured block and the whole budget stays inside the deadline', () => {
  /*
   * The block that made a fresh install fail was 22,752 ms of file opens on the main thread (walk
   * 53183769092, 22,752 ms busy inside a 23.0 s gap). Waiting less than that would spend every
   * attempt inside the block it is there to survive. The window deadline fails after 120 s of a page
   * asking for nothing, so the worst case - every attempt hanging - has to fit under it, or the
   * deadline gives up on the window before the retry does.
   */
  assert.ok(setupLoadBudgetMs() >= 22_752, `the retries total only ${setupLoadBudgetMs()}ms`);
  assert.ok(
    setupLoadWorstCaseMs() < 120_000,
    `the worst case is ${setupLoadWorstCaseMs()}ms, past the window deadline`,
  );
  for (let index = 1; index < SETUP_LOAD_RETRY_MS.length; index += 1)
    assert.ok(
      SETUP_LOAD_RETRY_MS[index] > SETUP_LOAD_RETRY_MS[index - 1],
      'each wait is longer than the one before it',
    );
  assert.equal(setupLoadAttempts(), 5);
});

/*
 * The review gate's first hazard: `showSettings` reassigns `setupWindowLoaded` on every open and
 * every section change, and the newer navigation aborts the older load with ERR_ABORTED. Retrying
 * that would reload the address the person deliberately left, and an exhausted loop would destroy
 * the window the newer call is filling.
 */
test('a superseded load stops, and nothing is destroyed', async () => {
  const window = setupWindow();
  const waits = [];
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      throw Object.assign(new Error('ERR_ABORTED (-3) loading'), { code: 'ERR_ABORTED' });
    },
    failed: () => {
      window.destroy();
      window.showModal('Mute could not open setup.');
    },
    sleep: async (ms) => waits.push(ms),
  });
  assert.equal(result.reason, 'superseded');
  assert.equal(loads, 1, 'a navigation the person made was asked for again');
  assert.deepEqual(waits, [], 'a superseded load waited to try again');
  assert.equal(window.destroyed, false, 'the newer call lost its window');
  assert.deepEqual(window.modals, []);
});

test('an attempt from a superseded call returns without loading and without failing', async () => {
  const window = setupWindow();
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      throw busyThread();
    },
    failed: () => window.destroy(),
    sleep: async () => {},
    isCurrent: () => false,
  });
  assert.equal(result.reason, 'replaced');
  assert.equal(loads, 0, 'an overtaken loop loaded its stale address');
  assert.equal(window.destroyed, false);
});

/*
 * The review gate's second hazard: `loadURL` has no timeout, so an attempt that never settles holds
 * the loop forever and no retry ever happens. The 22.8 s block case is covered because the failure
 * lands when the thread returns; a hung load is not.
 */
test('a load that never settles is bounded, and the next attempt happens', async () => {
  const window = setupWindow();
  let loads = 0;
  const result = await loadSetupWithRetry({
    load: async () => {
      loads += 1;
      if (loads === 1) return new Promise(() => {});
    },
    failed: () => window.destroy(),
    sleep: async () => {},
    timeoutMs: 5,
  });
  assert.equal(result.loaded, true);
  assert.equal(loads, 2, 'the hung attempt was never abandoned');
  assert.equal(window.destroyed, false);
});

test('the per-attempt timeout is the one the budget was written for', () => {
  assert.equal(SETUP_LOAD_TIMEOUT_MS, 15_000);
  assert.ok(setupLoadWorstCaseMs() < 120_000);
});

test('a verdict names the wait for each attempt and stops at the last', () => {
  assert.deepEqual(loadRetryVerdict({ attempt: 0 }), { retry: true, delayMs: 1_000 });
  assert.deepEqual(loadRetryVerdict({ attempt: 3 }), { retry: true, delayMs: 15_000 });
  assert.deepEqual(loadRetryVerdict({ attempt: 4 }), { retry: false, reason: 'exhausted' });
  assert.deepEqual(loadRetryVerdict({ attempt: 0, code: 'ERR_FILE_NOT_FOUND' }), {
    retry: false,
    reason: 'permanent',
  });
  assert.deepEqual(loadRetryVerdict({ attempt: 0, code: 'ERR_ABORTED' }), {
    retry: false,
    reason: 'superseded',
  });
});
