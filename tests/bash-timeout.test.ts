import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  bashDefaultTimeout,
  defaultBashTimeoutSeconds,
  longestBashTimeoutSeconds,
} from '../src/providers/pi/bash-timeout.ts';

describe('bash default timeout', () => {
  test('is 10 minutes when nothing is set', () => {
    assert.equal(defaultBashTimeoutSeconds, 600);
    assert.equal(bashDefaultTimeout({}), 600);
    assert.equal(bashDefaultTimeout({ MUTE_BASH_DEFAULT_TIMEOUT_SEC: '  ' }), 600);
  });

  test('reads a whole number of seconds from the environment', () => {
    assert.equal(bashDefaultTimeout({ MUTE_BASH_DEFAULT_TIMEOUT_SEC: '120' }), 120);
    assert.equal(bashDefaultTimeout({ MUTE_BASH_DEFAULT_TIMEOUT_SEC: '3540' }), 3540);
  });

  test('rejects values that are not whole numbers from 1 to the longest run', () => {
    for (const value of ['0', '-5', '1.5', 'abc', String(longestBashTimeoutSeconds + 1)])
      assert.throws(
        () => bashDefaultTimeout({ MUTE_BASH_DEFAULT_TIMEOUT_SEC: value }),
        /MUTE_BASH_DEFAULT_TIMEOUT_SEC must be a whole number from 1 to 3540/,
      );
  });
});
