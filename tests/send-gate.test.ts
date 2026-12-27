import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendGate } from '../src/shared/send-gate.ts';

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
