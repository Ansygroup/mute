import assert from 'node:assert/strict';
import test from 'node:test';
import {
  failureFingerprint,
  failureTitle,
  normalisedMessage,
  topFrame,
} from '../src/shared/failure-fingerprint.ts';

test('the same failure with different ids and numbers gets one fingerprint', () => {
  const first = {
    name: 'TypeError',
    message: 'Cannot read properties of undefined (reading "id") for user 4812',
    stack:
      'TypeError: boom\n    at readAccount (/srv/app/src/account.ts:12:9)\n    at main (/srv/app/src/index.ts:4:3)',
  };
  const second = {
    name: 'TypeError',
    message: 'Cannot read properties of undefined (reading "id") for user 99',
    stack:
      'TypeError: boom\n    at readAccount (/srv/app/src/account.ts:88:1)\n    at main (/srv/app/src/index.ts:4:3)',
  };
  assert.equal(failureFingerprint(first), failureFingerprint(second));
});

test('a different failure type, message or first frame gets a different fingerprint', () => {
  const base = {
    name: 'TypeError',
    message: 'value is missing',
    stack: 'at readAccount (/srv/app/src/account.ts:12:9)',
  };
  const fingerprints = new Set([
    failureFingerprint(base),
    failureFingerprint({ ...base, name: 'RangeError' }),
    failureFingerprint({ ...base, message: 'value is gone' }),
    failureFingerprint({ ...base, stack: 'at writeAccount (/srv/app/src/account.ts:12:9)' }),
  ]);
  assert.equal(fingerprints.size, 4);
});

test('the fingerprint is eight hex characters and stable for empty input', () => {
  assert.match(failureFingerprint({}), /^[0-9a-f]{8}$/);
  assert.equal(failureFingerprint({}), failureFingerprint({ name: '' }));
});

test('a message keeps its shape without ids, paths and numbers', () => {
  assert.equal(
    normalisedMessage('Failed for 1234 at /srv/app/x.ts and "quoted" 9f2a1c3d4e5f'),
    'Failed for N at PATH and S ID',
  );
});

test('the top frame drops the location and the arguments', () => {
  assert.equal(
    topFrame(
      'Error: x\n    at run (/srv/app/src/run.ts:12:9)\n    at next (/srv/app/src/a.ts:1:1)',
    ),
    'run',
  );
  assert.equal(topFrame('Error: x'), '');
});

test('a title names the failure type and its message, clipped', () => {
  assert.equal(
    failureTitle({ name: 'TypeError', message: 'x is not a function' }),
    'TypeError: x is not a function',
  );
  assert.equal(failureTitle({}), 'Error');
  assert.equal(failureTitle({ message: 'y'.repeat(300) }).length, 160);
});
