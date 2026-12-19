import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierCoreTools, freeTierDeclaredTools } from '../src/shared/tool-declaration.ts';
import {
  cappedReply,
  defaultFreeTierToolTurnCalls,
  stopsAtCap,
  turnCallCap,
} from '../src/providers/pi/turn-calls.ts';

// Measured 2026-12-09: a free-tier turn of eight calls waited 45 seconds before each.
test('the free tier takes three calls and a keyed provider is not limited', () => {
  assert.equal(turnCallCap(true, undefined), 1);
  assert.equal(turnCallCap(true, '5'), 5);
  assert.equal(turnCallCap(true, 'nonsense'), 1);
  assert.equal(turnCallCap(false, undefined), Number.POSITIVE_INFINITY);
});

// Measured 2026-12-19 on the live instance: eight tools, one bash call, then "n=2 cap=1".
test('a free-tier turn that declares tools gets a tool allowance, not one call', () => {
  assert.equal(turnCallCap(true, undefined, true), defaultFreeTierToolTurnCalls);
  assert.ok(defaultFreeTierToolTurnCalls > 2);
  assert.equal(turnCallCap(true, '3', true), 3);
  assert.equal(turnCallCap(true, undefined, false), 1);
  assert.equal(turnCallCap(false, undefined, true), Number.POSITIVE_INFINITY);
});

test('a turn stops at the cap only when it asks for another tool', () => {
  assert.equal(stopsAtCap(2, 3, 'toolUse'), false);
  assert.equal(stopsAtCap(3, 3, 'toolUse'), true);
  assert.equal(stopsAtCap(3, 3, 'stop'), false);
});

test('the closing reply says what ran and what is left', () => {
  const reply = cappedReply(2, ['workspace_read', 'workspace_read', 'bash']);
  assert.match(reply, /workspace_read, bash ran/);
  assert.match(reply, /Still open/);
  assert.equal(/I will read/i.test(reply), false);
});

// Measured 2026-12-09: the first call went to the tool search and the read never happened.
test('a free-tier turn declares the file reader from its first call', () => {
  assert.ok(freeTierCoreTools.has('workspace_read'));
  assert.ok(freeTierDeclaredTools.has('workspace_read'));
});
