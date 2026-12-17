import assert from 'node:assert/strict';
import test from 'node:test';

test('gate proof: a failing test in deployment/release must turn the gate red', () => {
  assert.equal('red', 'green');
});
