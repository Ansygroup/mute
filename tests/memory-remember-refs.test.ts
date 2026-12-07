import assert from 'node:assert/strict';
import test from 'node:test';
import { messageRefIds, rememberRefs } from '../src/server/memory-learning.ts';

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
  assert.deepEqual(messageRefIds([older], candidates), [older]);
});

test('a repeated message text names the owner message it repeats', () => {
  assert.deepEqual(messageRefIds(['My office number is 0223456789.'], candidates), [older]);
  assert.deepEqual(messageRefIds(['Call me after 6.'], candidates), [newer]);
});

test('a reference that names no message is dropped, not fatal', () => {
  assert.deepEqual(messageRefIds(['something the owner never wrote'], candidates), []);
  assert.deepEqual(messageRefIds(['not-a-uuid', older], candidates), [older]);
});

test('the same message named twice is one message', () => {
  assert.deepEqual(messageRefIds([older, 'My office number is 0223456789.', older], candidates), [
    older,
  ]);
});
