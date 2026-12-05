import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sessionCeilingCalls,
  sessionCeilingMinutes,
  sessionCeilingReached,
  sessionCeilingText,
} from '../src/shared/session-ceiling.ts';

const ceiling = { maxCalls: 300, maxMinutes: 120, callsUsed: 0, startedAt: 1_000_000 };
const minute = 60_000;

test('a stretch of work under both ceilings is not stopped', () => {
  assert.equal(sessionCeilingReached(ceiling, 0, ceiling.startedAt), undefined);
  assert.equal(sessionCeilingReached(ceiling, 299, ceiling.startedAt + 119 * minute), undefined);
});

test('the calls ceiling stops at the number it names', () => {
  assert.equal(sessionCeilingReached(ceiling, 300, ceiling.startedAt), 'calls');
  assert.equal(sessionCeilingReached(ceiling, 301, ceiling.startedAt), 'calls');
});

test('the minutes ceiling stops at the number it names', () => {
  assert.equal(sessionCeilingReached(ceiling, 10, ceiling.startedAt + 120 * minute), 'minutes');
});

test('calls are reported before minutes when both are reached', () => {
  assert.equal(sessionCeilingReached(ceiling, 300, ceiling.startedAt + 500 * minute), 'calls');
});

test('the message names what was used and keeps replying open', () => {
  const calls = sessionCeilingText(ceiling, 300, ceiling.startedAt, 'calls');
  assert.match(calls, /used 300 of its 300 tool calls/);
  assert.match(calls, /reply with where it stands/);
  const minutes = sessionCeilingText(ceiling, 12, ceiling.startedAt + 130 * minute, 'minutes');
  assert.match(minutes, /working for 130 of its 120 minutes/);
});

test('the shipped ceilings are the approved ones', () => {
  assert.equal(sessionCeilingCalls, 300);
  assert.equal(sessionCeilingMinutes, 120);
});
