import assert from 'node:assert/strict';
import test from 'node:test';
import { cappedReply, stopsAtCap, turnCallCap } from '../src/providers/pi/turn-calls.ts';

// Measured 2026-12-09: a free-tier turn of eight calls waited 45 seconds before each.
test('the free tier takes two calls and a keyed provider is not limited', () => {
  assert.equal(turnCallCap(true, undefined), 2);
  assert.equal(turnCallCap(true, '5'), 5);
  assert.equal(turnCallCap(true, 'nonsense'), 2);
  assert.equal(turnCallCap(false, undefined), Number.POSITIVE_INFINITY);
});

test('a turn stops at the cap only when it asks for another tool', () => {
  assert.equal(stopsAtCap(1, 2, 'toolUse'), false);
  assert.equal(stopsAtCap(2, 2, 'toolUse'), true);
  assert.equal(stopsAtCap(2, 2, 'stop'), false);
});

test('the closing reply says what ran and what is left', () => {
  const reply = cappedReply(2, ['workspace_read', 'workspace_read', 'bash']);
  assert.match(reply, /workspace_read, bash ran/);
  assert.match(reply, /Still open/);
  assert.equal(/I will read/i.test(reply), false);
});
