import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPressGate, sendGate } from '../src/shared/send-gate.ts';

const base = { llmReady: true, clear: false, welcoming: false, recovering: false };

test('a ready conversation sends', () => {
  assert.equal(sendGate(base), 'send');
});

// The defect this exists for: the account writes a greeting on an empty thread, and a message typed
// during it was refused with "no model provider is set, open Settings > Models" - during a window
// that ends by itself, with the model already answering.
test('the greeting is a wait, not a refusal', () => {
  assert.equal(sendGate({ ...base, welcoming: true }), 'wait');
});

test('a greeting that starts while a restart finishes is still a wait', () => {
  assert.equal(sendGate({ ...base, welcoming: true, recovering: true }), 'wait');
});

test('no model and none coming is refused, whatever else is running', () => {
  assert.equal(sendGate({ ...base, llmReady: false }), 'refuse');
  assert.equal(sendGate({ ...base, llmReady: false, welcoming: true }), 'refuse');
});

test('the command that runs without a model is not held behind a missing one', () => {
  assert.equal(sendGate({ ...base, llmReady: false, clear: true }), 'send');
  assert.equal(sendGate({ ...base, llmReady: false, clear: true, welcoming: true }), 'wait');
});

// A restart marks the thread and returns; it does not replace it. A message typed while it runs
// therefore has somewhere to go, and the booted app showed it landing in the same conversation.
test('a restart is a wait, because the message has somewhere to go afterwards', () => {
  assert.equal(sendGate({ ...base, recovering: true }), 'wait');
});

test('no model and none coming still refuses during a restart', () => {
  assert.equal(sendGate({ ...base, llmReady: false, recovering: true }), 'refuse');
});

test('two presses during a greeting are one send', async () => {
  // The gate allows a wait, and the wait happens before `sending` is set, so nothing but a guard
  // held from the press keeps the second press from sending as well. Both presses start together;
  // one runs, one comes back busy, and the send happens once.
  const once = createPressGate();
  let sends = 0;
  const press = () =>
    once(async () => {
      sends += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'sent';
    }, 'busy');
  const results = (await Promise.all([press(), press()])).sort();
  assert.deepEqual(results, ['busy', 'sent']);
  assert.equal(sends, 1);
});

test('a press after the first one finished sends again', async () => {
  const once = createPressGate();
  let sends = 0;
  const press = () => once(async () => (sends += 1), 0);
  assert.equal(await press(), 1);
  assert.equal(await press(), 2);
});
