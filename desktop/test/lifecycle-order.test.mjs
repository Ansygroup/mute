import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopLifecycle } from '../main/lifecycle.mjs';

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
