// A request that forbids tool choice while the model can still see tools is a contradiction the
// Provider punishes by ending the call. Measured 2026-12-15, after a 200 in 138 ms:
// "Tool choice is none, but model called a tool (HTTP 200)".

import assert from 'node:assert/strict';
import test from 'node:test';
import { withoutToolChoiceNone } from '../src/shared/tool-choice.ts';

test('a request that may not use tools says nothing about choosing one', () => {
  const settled = withoutToolChoiceNone({ toolChoice: 'none', maxTokens: 2_048 });
  assert.deepEqual(settled, { maxTokens: 2_048 });
  assert.equal('toolChoice' in (settled ?? {}), false);
});

test('every other choice is left exactly as it was', () => {
  assert.deepEqual(withoutToolChoiceNone({ toolChoice: 'auto' }), { toolChoice: 'auto' });
  assert.deepEqual(withoutToolChoiceNone({ toolChoice: 'required' }), { toolChoice: 'required' });
});

test('a request with no choice at all is untouched, and so is no request', () => {
  const plain = { maxTokens: 512 };
  assert.equal(withoutToolChoiceNone(plain), plain);
  assert.equal(withoutToolChoiceNone(undefined), undefined);
});

test('the dropped field is the only one that goes', () => {
  const settled = withoutToolChoiceNone({
    toolChoice: 'none',
    maxTokens: 2_048,
    sessionId: 'turn-1',
    temperature: 0,
  });
  assert.deepEqual(settled, { maxTokens: 2_048, sessionId: 'turn-1', temperature: 0 });
});
