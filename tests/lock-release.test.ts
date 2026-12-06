import assert from 'node:assert/strict';
import test from 'node:test';
import { describeError, releaseIfStillOurs, safeCause } from '../src/shared/lock-release.ts';

test('the lock is released when the token is still ours', async () => {
  let released = false;
  const outcome = await releaseIfStillOurs(
    7,
    async () => 7,
    async () => {
      released = true;
    },
  );
  assert.equal(outcome, 'released');
  assert.equal(released, true);
});

test('the lock is left alone when another leader holds it now', async () => {
  let released = false;
  const outcome = await releaseIfStillOurs(
    7,
    async () => 8,
    async () => {
      released = true;
    },
  );
  assert.equal(outcome, 'not-ours');
  assert.equal(released, false);
});

test('a lock that is gone is not ours either', async () => {
  const outcome = await releaseIfStillOurs(
    7,
    async () => undefined,
    async () => {},
  );
  assert.equal(outcome, 'not-ours');
});

test('a cause getter that throws does not throw out of safeCause', () => {
  const error = new Error('outer');
  Object.defineProperty(error, 'cause', {
    get() {
      throw new Error('getter failed');
    },
  });
  assert.equal(safeCause(error), undefined);
  assert.equal(safeCause(null), undefined);
  assert.equal(safeCause(new Error('x', { cause: 'inner' })), 'inner');
});

test('describeError joins the chain and survives a throwing cause', () => {
  const error = new Error('outer', { cause: new TypeError('inner') });
  assert.equal(describeError(error), 'Error: outer <- TypeError: inner');
  const broken = new Error('outer');
  Object.defineProperty(broken, 'cause', {
    get() {
      throw new Error('getter failed');
    },
  });
  assert.equal(describeError(broken), 'Error: outer');
});

test('describeError cuts a cycle and stops after three levels', () => {
  const a = new Error('a');
  const b = new Error('b', { cause: a });
  Object.defineProperty(a, 'cause', { value: b });
  assert.equal(describeError(a), 'Error: a <- Error: b');
  const deep = new Error('1', {
    cause: new Error('2', { cause: new Error('3', { cause: new Error('4') }) }),
  });
  assert.equal(describeError(deep), 'Error: 1 <- Error: 2 <- Error: 3');
});

test('describeError handles values that are not errors', () => {
  assert.equal(describeError('plain'), 'Unknown error');
  assert.equal(describeError(undefined), '');
  assert.equal(describeError({ message: 'm' }), 'm');
});
