import assert from 'node:assert/strict';
import test from 'node:test';
import { callSignature, repeatedCalls } from '../src/shared/repeated-calls.ts';

test('the same arguments in a different key order share a signature', () => {
  assert.equal(
    callSignature({ name: 'read', args: { path: 'a', depth: 2 } }),
    callSignature({ name: 'read', args: { depth: 2, path: 'a' } }),
  );
});

test('different arguments or a different tool do not share a signature', () => {
  assert.notEqual(
    callSignature({ name: 'read', args: { path: 'a' } }),
    callSignature({ name: 'read', args: { path: 'b' } }),
  );
  assert.notEqual(
    callSignature({ name: 'read', args: { path: 'a' } }),
    callSignature({ name: 'write', args: { path: 'a' } }),
  );
});

test('a call made twice is reported once', () => {
  const calls = [
    { name: 'search', args: { q: 'x' } },
    { name: 'search', args: { q: 'x' } },
    { name: 'read', args: { path: 'a' } },
  ];
  assert.deepEqual(repeatedCalls(calls), ['search({"q":"x"})']);
});

test('the allowance decides when a call counts as repeated', () => {
  const calls = [
    { name: 'search', args: { q: 'x' } },
    { name: 'search', args: { q: 'x' } },
    { name: 'search', args: { q: 'x' } },
  ];
  assert.deepEqual(repeatedCalls(calls, 2), ['search({"q":"x"})']);
  assert.deepEqual(repeatedCalls(calls, 3), []);
});

test('nested objects and arrays are compared by value', () => {
  const call = { name: 'run', args: { list: [{ b: 1, a: 2 }], flag: true } };
  const reordered = { name: 'run', args: { flag: true, list: [{ a: 2, b: 1 }] } };
  assert.equal(callSignature(call), callSignature(reordered));
  assert.deepEqual(repeatedCalls([call, reordered]), [callSignature(call)]);
});

test('no calls and no repeats report nothing', () => {
  assert.deepEqual(repeatedCalls([]), []);
  assert.deepEqual(
    repeatedCalls([
      { name: 'a', args: 1 },
      { name: 'b', args: 1 },
    ]),
    [],
  );
});
