import assert from 'node:assert/strict';
import test from 'node:test';
import { countSkips, shouldRead } from '../src/shared/source-fingerprint.ts';

const hour = 3_600_000;

test('a source that was never read is read', () => {
  assert.deepEqual(shouldRead(undefined, { version: 'a', checkedAt: 0 }, hour), {
    read: true,
    why: 'never-read',
  });
});

test('a changed version is read again', () => {
  assert.deepEqual(
    shouldRead({ version: 'a', checkedAt: 0 }, { version: 'b', checkedAt: 10 }, hour),
    { read: true, why: 'changed' },
  );
});

test('the same version inside the age limit is skipped', () => {
  assert.deepEqual(
    shouldRead({ version: 'a', checkedAt: 0 }, { version: 'a', checkedAt: hour }, hour),
    { read: false },
  );
});

test('the same version with an old stamp is read again', () => {
  assert.deepEqual(
    shouldRead({ version: 'a', checkedAt: 0 }, { version: 'a', checkedAt: hour + 1 }, hour),
    { read: true, why: 'too-old' },
  );
});

test('a bad age limit never skips', () => {
  for (const limit of [Number.NaN, -1])
    assert.equal(
      shouldRead({ version: 'a', checkedAt: 0 }, { version: 'a', checkedAt: 1 }, limit).read,
      true,
    );
});

test('the skip count adds up', () => {
  assert.deepEqual(countSkips([{ read: false }, { read: true, why: 'changed' }, { read: false }]), {
    skipped: 2,
    read: 1,
  });
  assert.deepEqual(countSkips([]), { skipped: 0, read: 0 });
});
