import assert from 'node:assert/strict';
import test from 'node:test';

test('gate proof: a failing test in desktop/test must turn the gate red', () => {
  assert.equal('red', 'green');
});
