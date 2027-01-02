import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopLifecycle } from '../main/lifecycle.mjs';
import { waitForFirstScreen } from '../main/startup-gate.mjs';

function harness() {
  const calls = [];
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({}),
    prepareRuntime: async () => {
      calls.push('computer');
      return { environment: {} };
    },
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {
      calls.push('engine');
    },
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {},
  });
  return { lifecycle, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

test('the private computer waits for the first window when the caller has one to wait for', async () => {
  const { lifecycle, calls } = harness();
  let present;
  const afterPresent = new Promise((resolve) => {
    present = resolve;
  });
  const started = lifecycle.start({ afterPresent });
  await settle();
  assert.deepEqual(calls, ['engine'], 'the service comes up first and the computer does not start');
  present();
  await started;
  await settle();
  assert.deepEqual(calls, ['engine', 'computer']);
});

test('without a window to wait for, the computer is prepared as soon as the service answers', async () => {
  const { lifecycle, calls } = harness();
  await lifecycle.start();
  await settle();
  assert.deepEqual(calls, ['engine', 'computer']);
});

test('a window that presents and is then closed before the install finishes neither cancels nor repeats it', async () => {
  const { lifecycle, calls } = harness();
  let present;
  const afterPresent = new Promise((resolve) => {
    present = resolve;
  });
  const started = lifecycle.start({ afterPresent });
  present('opened');
  await started;
  await settle();
  assert.deepEqual(calls, ['engine', 'computer'], 'the install runs after the gate, not before it');
  /*
   * The window is gone from here on, and nothing the lifecycle holds is tied to it: the gate is a
   * one-shot answer, so a later ask for the first screen is already answered and the computer is not
   * prepared a second time. Closing the last window quitting the app is a separate, unchanged path.
   */
  await lifecycle.warmup({ afterPresent });
  await settle();
  assert.equal(
    calls.filter((call) => call === 'computer').length,
    1,
    'a resolved gate never starts a second computer',
  );
});

test('warmup brings the service up at once and holds the computer until the first screen', async () => {
  // The setup window asks for warmup before the chat window exists; that is the path issue 1608 took.
  const { lifecycle, calls } = harness();
  let present;
  const afterPresent = new Promise((resolve) => {
    present = resolve;
  });
  const warmed = lifecycle.warmup({ afterPresent });
  lifecycle.allowEngine();
  await settle();
  assert.deepEqual(calls, ['engine'], 'the service answers and the computer has not started');
  present();
  await warmed;
  await settle();
  assert.deepEqual(calls, ['engine', 'computer']);
});

test('the computer starts when the person asks, before any chat window exists', async () => {
  /*
   * The bug this test exists for: on a fresh profile the chat window is gated on the welcome
   * handoff, and the handoff begins with the person pressing Get started. So waiting for that window
   * before starting the computer waits on something the gate itself forbids, and the two sides
   * deadlock until the 120 second timer. The clock here is never advanced: if this test can only
   * pass by running the timer forward, it is testing the timer and not the ordering.
   */
  const { lifecycle, calls } = harness();
  let asked;
  const askedForApp = new Promise((resolve) => {
    asked = resolve;
  });
  const neverPresents = new Promise(() => {});
  const started = lifecycle.start({
    afterPresent: waitForFirstScreen({
      chatWindowPresented: neverPresents,
      askedForApp,
      timeoutMs: 60_000,
    }),
  });
  await settle();
  assert.deepEqual(calls, ['engine'], 'the computer waits until the person asks');
  asked();
  await started;
  await settle();
  assert.deepEqual(
    calls,
    ['engine', 'computer'],
    'the ask is a first screen, so the computer starts on it with no window in sight',
  );
});

test('the first screen names which of the four things happened', async () => {
  const windowFirst = await waitForFirstScreen({
    chatWindowPresented: Promise.resolve('opened'),
    askedForApp: new Promise(() => {}),
    timeoutMs: 60_000,
  });
  assert.equal(windowFirst, 'opened', 'a window that presents is still the design');

  let ask;
  const askedForApp = new Promise((resolve) => {
    ask = resolve;
  });
  const askFirst = waitForFirstScreen({
    chatWindowPresented: new Promise(() => {}),
    askedForApp,
    timeoutMs: 60_000,
  });
  ask();
  assert.equal(await askFirst, 'asked', 'the ask answers on its own, without the window');

  /*
   * The timeout is fired here rather than waited for. The gate unrefs that timer, so a case that
   * awaits a real one passes or fails on how fast the machine and the runner are; this asserts the
   * answer and that nothing answered before the timer fired.
   */
  let fireTimeout;
  let armedWith;
  let answered = false;
  const timedOut = waitForFirstScreen({
    chatWindowPresented: new Promise(() => {}),
    askedForApp: new Promise(() => {}),
    timeoutMs: 5,
    armTimeout: (fire, ms) => {
      armedWith = ms;
      fireTimeout = fire;
      return { unref() {} };
    },
  });
  void timedOut.then(() => {
    answered = true;
  });
  await Promise.resolve();
  assert.equal(armedWith, 5, 'the last resort is armed with the bound it was given');
  assert.equal(
    answered,
    false,
    'nothing answers while neither the window nor the ask has happened',
  );
  fireTimeout();
  assert.equal(await timedOut, 'timeout', 'a machine that can show nothing still gets a computer');
});

/*
 * The two calls on the ready path are marked on either side, so startup.log says which of them was
 * running when the main process stopped answering. The order matters as much as the content: a
 * begin mark that is written after its call cannot name a call that never returned.
 */
test('the ready path marks the report and the handover, in order', async () => {
  const steps = [];
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({}),
    prepareRuntime: async () => ({ environment: {}, computerReady: new Promise(() => {}) }),
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {},
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {},
    onStep: (message) => steps.push(message),
  });
  await lifecycle.start();
  await settle();
  assert.deepEqual(
    steps.map((step) => step.replace(/ ms=\d+$/, '')),
    [
      'step=report edge=begin',
      'step=report edge=end',
      'step=onRuntime edge=begin',
      'step=onRuntime edge=end',
    ],
    'each of the two calls is marked before and after, in the order they run',
  );
});

test('a handover that does not return leaves its begin mark and no end mark', async () => {
  const steps = [];
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({}),
    prepareRuntime: async () => ({ environment: {}, computerReady: new Promise(() => {}) }),
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {},
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {
      throw new Error('handover failed');
    },
    onStep: (message) => steps.push(message),
  });
  await lifecycle.start().catch(() => {});
  await settle();
  assert.deepEqual(
    steps.filter((step) => step.startsWith('step=onRuntime')).map((s) => s.replace(/ ms=\d+$/, '')),
    ['step=onRuntime edge=begin'],
    'the call that failed is named by its begin mark, and no end mark claims it finished',
  );
});
