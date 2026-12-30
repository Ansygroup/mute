import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopLifecycle } from '../main/lifecycle.mjs';
import { waitForFirstScreen } from '../main/startup-gate.mjs';

function harness() {
  const calls = [];
  const steps = [];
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
    onStep: (message) => steps.push(message),
  });
  return { lifecycle, calls, steps };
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

  const timedOut = await waitForFirstScreen({
    chatWindowPresented: new Promise(() => {}),
    askedForApp: new Promise(() => {}),
    timeoutMs: 5,
  });
  assert.equal(timedOut, 'timeout', 'a machine that can show nothing still gets a computer');
});

/*
 * The ready path writes a step line for each change of its sentence, in the same shape as the
 * runtime's own `Local runtime step.` lines, so a blocked-loop line can be read against what the app
 * was doing when it happened. The preparing path had these; the ready path had nothing, and the
 * blocks that matter are there.
 *
 * The wait is on the writer, not on a clock: `step()` awaits `onStep`, so a test that resolves a
 * promise from inside `onStep` knows the line was written. A sleep here would be racing the write,
 * which is how these cases came back cancelled on node 22 while passing on 24.
 */
test('the ready path writes one step line per change of its sentence, in order', async () => {
  const steps = [];
  let written;
  const bothWritten = new Promise((resolve) => (written = resolve));
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({}),
    prepareRuntime: async () => ({ environment: {}, computerReady: Promise.resolve() }),
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {},
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {},
    onStep: (message) => {
      steps.push(message);
      if (steps.length === 2) written();
    },
  });
  await lifecycle.start();
  await bothWritten;
  assert.deepEqual(
    steps,
    ['Mute is ready.', 'Your private computer is ready.'],
    'the ready path names both transitions, in the order they happen',
  );
});

test('a ready path with nothing pending still writes its one line', async () => {
  const steps = [];
  let written;
  const oneWritten = new Promise((resolve) => (written = resolve));
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({}),
    prepareRuntime: async () => ({ environment: {} }),
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {},
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {},
    onStep: (message) => {
      steps.push(message);
      written();
    },
  });
  await lifecycle.start();
  await oneWritten;
  assert.deepEqual(steps, ['Your private computer is ready.']);
});
