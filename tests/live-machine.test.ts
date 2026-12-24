import assert from 'node:assert/strict';
import test from 'node:test';
import { machineIdentity } from '../src/server/machine.ts';
import {
  liveMachineEmpty,
  liveMachineHandoffEmpty,
  liveMachineSaid,
  liveMachineScreenMissing,
  liveMachineStillRunning,
  machineState,
  running,
} from '../src/frame/live-state.ts';

const name = 'mute-browser';

test('the panel names the machine and says what it is doing', () => {
  const working = machineState('running', name, false);
  assert.equal(working.name, name);
  assert.equal(working.note, 'Mute is working here');
  assert.equal(working.stoppable, true);
  assert.equal(working.handoff, false);
  assert.match(liveMachineSaid, /Yours is never taken\./);
});

test('a waiting turn still offers Stop, and says it is waiting for the owner', () => {
  const waiting = machineState('waiting', name, false);
  assert.equal(waiting.note, 'Waiting for you');
  assert.equal(waiting.stoppable, true);
});

test('a finished or cancelled turn offers nothing to press', () => {
  for (const status of ['done', 'cancelled', 'failed', undefined]) {
    const state = machineState(status, name, false);
    assert.equal(state.note, 'Nothing is running now');
    assert.equal(state.stoppable, false);
  }
});

test('the empty case is one sentence, and it promises nothing it cannot show', () => {
  assert.equal(liveMachineEmpty, 'The screen appears when Mute uses it.');
  assert.equal(liveMachineHandoffEmpty, 'You are on it. Mute waits until you give it back.');
});

test('a handoff takes Stop away and says so', () => {
  const handed = machineState('waiting', name, true);
  assert.equal(handed.note, 'You have it');
  assert.equal(handed.stoppable, false);
  assert.equal(handed.handoff, true);
});

test('a thread that did not stop is said to be still running', () => {
  assert.equal(running('running'), true);
  assert.equal(running('waiting'), true);
  assert.equal(running('cancelled'), false);
  assert.match(liveMachineStillRunning, /Nothing was stopped\./);
});

test('the machine is the browser container, or this host by its own name', () => {
  assert.deepEqual(machineIdentity({}), { name: 'mute-browser', kind: 'container' });
  assert.deepEqual(machineIdentity({ BROWSER_CONTAINER: 'mute-browser-work' }), {
    name: 'mute-browser-work',
    kind: 'container',
  });
  const local = machineIdentity({ BROWSER_CONTAINER: 'local' });
  assert.equal(local.kind, 'computer');
  assert.ok(local.name.length > 0);
  assert.notEqual(local.name, 'local');
});

test('a screen that does not come back is said in words, not shown as a broken picture', () => {
  assert.equal(liveMachineScreenMissing, 'The screen is not showing right now.');
  assert.notEqual(liveMachineScreenMissing, liveMachineEmpty);
});
