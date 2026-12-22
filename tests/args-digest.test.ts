import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argsDigest, canonicalArgs, shortDigest } from '../src/shared/args-digest.ts';

// Two payloads are the same payload only if they hash the same. These are the shapes that could
// Make them disagree without any argument actually changing.

test('key order does not change the digest', () => {
  const a = { to: 'telegram:owner', text: 'ready', amount: '42.00' };
  const b = { amount: '42.00', text: 'ready', to: 'telegram:owner' };
  assert.equal(canonicalArgs(a), canonicalArgs(b));
  assert.equal(argsDigest(a), argsDigest(b));
});

test('nested objects are canonical at every level', () => {
  const a = { card: { number: 'x', expiry: { month: 1, year: 2030 } }, items: [{ b: 2, a: 1 }] };
  const b = { items: [{ a: 1, b: 2 }], card: { expiry: { year: 2030, month: 1 }, number: 'x' } };
  assert.equal(argsDigest(a), argsDigest(b));
});

test('array order is kept: it is part of the payload', () => {
  assert.notEqual(argsDigest({ ids: ['a', 'b'] }), argsDigest({ ids: ['b', 'a'] }));
});

test('an undefined value is dropped, as JSON would drop it', () => {
  assert.equal(argsDigest({ to: 'owner', text: undefined }), argsDigest({ to: 'owner' }));
});

test('a changed value changes the digest', () => {
  assert.notEqual(
    argsDigest({ to: 'owner', text: 'ready' }),
    argsDigest({ to: 'owner', text: 'ready.' }),
  );
  assert.notEqual(argsDigest({ total: '42.00' }), argsDigest({ total: 42 }));
});

test('a short digest is eight characters of the real one', () => {
  const digest = argsDigest({ to: 'owner' });
  assert.equal(digest.length, 64);
  assert.equal(shortDigest(digest), digest.slice(0, 8));
});
