import assert from 'node:assert/strict';
import test from 'node:test';
import { safeFailureReason } from '../src/ports/failure-log.ts';

test('a failure reason is kept short and a secret in it hides the whole line', () => {
  assert.equal(
    safeFailureReason('the command did not stop safely: timeout'),
    'the command did not stop safely: timeout',
  );
  assert.equal(safeFailureReason('  two\nlines  '), 'two lines');
  assert.equal(safeFailureReason('x'.repeat(400))?.length, 200);
  for (const secret of [
    'token=abc',
    'Authorization: Bearer abc',
    'api_key 12345',
    'API-KEY=1',
    'password hunter2',
    'passwd hunter2',
    'client secret abc',
    'deadbeefdeadbeefdeadbeefdeadbeef',
    'sha 0123456789abcdef0123456789abcdef99',
  ])
    assert.equal(safeFailureReason(secret), '[redacted]', secret);
  assert.equal(
    safeFailureReason('the command did not stop safely: token=abc'),
    'the command did not stop safely: [redacted]',
  );
  assert.equal(safeFailureReason(undefined), undefined);
  assert.equal(safeFailureReason('   '), undefined);
  assert.equal(safeFailureReason(7), undefined);
});
