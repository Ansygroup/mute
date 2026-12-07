import assert from 'node:assert/strict';
import test from 'node:test';
import { rememberRefs, resolveMessageRefs } from '../src/server/memory-learning.ts';

const older = '2f1c1f9e-0d1b-4c2a-9c2f-1f1d5c0a7b11';
const newer = '9a7b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
const candidates = [
  { id: older, text: 'My office number is 0223456789.' },
  { id: newer, text: 'Call me after 6.' },
];

test('memory_learn takes no messages, message ids, or the messages themselves', () => {
  assert.deepEqual(rememberRefs({}), []);
  assert.deepEqual(rememberRefs({ messages: [older] }), [older]);
  assert.deepEqual(rememberRefs({ messages: [{ role: 'user', text: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
  assert.deepEqual(rememberRefs({ messages: [{ role: 'user', content: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
});

test('a message id names the message it points at', () => {
  assert.deepEqual(resolveMessageRefs([older], candidates).ids, [older]);
});

test('a repeated message text names the owner message it repeats', () => {
  assert.deepEqual(resolveMessageRefs(['My office number is 0223456789.'], candidates).ids, [
    older,
  ]);
  assert.deepEqual(resolveMessageRefs(['Call me after 6.'], candidates).ids, [newer]);
});

test('a reference that names no message comes back so the call can refuse it', () => {
  const result = resolveMessageRefs(['something the owner never wrote'], candidates);
  assert.deepEqual(result.ids, []);
  assert.deepEqual(result.unmatched, ['something the owner never wrote']);
  assert.deepEqual(resolveMessageRefs(['not-a-uuid', older], candidates).ids, [older]);
});

test('the same message named twice is one message', () => {
  assert.deepEqual(
    resolveMessageRefs([older, 'My office number is 0223456789.', older], candidates).ids,
    [older],
  );
});
