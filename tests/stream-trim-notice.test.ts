import assert from 'node:assert/strict';
import test from 'node:test';
import { initialStreamState, streamReducer } from '../src/web/lib/streams.ts';

test('a trim notice is recorded once for the turn that caused it', () => {
  const state = { ...initialStreamState, threadId: 'thread' };
  const once = streamReducer(state, { type: 'trimmed', turnId: 'turn-1', threadId: 'thread' });
  assert.deepEqual(once.trimmed, ['turn-1']);
  const twice = streamReducer(once, { type: 'trimmed', turnId: 'turn-1', threadId: 'thread' });
  assert.deepEqual(twice.trimmed, ['turn-1']);
});

test('a new conversation starts without a trim notice', () => {
  const state = { ...initialStreamState, threadId: 'thread', trimmed: ['turn-1'] };
  const next = streamReducer(state, { type: 'trimmed', turnId: 'turn-2', threadId: 'other' });
  assert.deepEqual(next.trimmed, ['turn-2']);
});
