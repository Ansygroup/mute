import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
type RemoveProfile = (
  profile: string,
  options?: { attempts?: number; waitMs?: number; remove?: (target: string) => void },
) => number;

// The driver is a script rather than a typed module, so its shape is named here instead of inferred.
const { removeProfile } = (await import('../scripts/lib/browser-driver.mjs')) as {
  removeProfile: RemoveProfile;
};

// Chrome writes into its profile on the way out, so a removal straight after the kill can find the
// Directory refilled and throw ENOTEMPTY: run 48689699611, job 149662487505 failed exactly there.
// The removal retries a bounded number of times and says how many attempts it took.

test('a profile that cannot be removed on the first try is removed on the next', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-cleanup-'));
  mkdirSync(join(dir, 'Default'));
  writeFileSync(join(dir, 'Default', 'Cookies'), 'x');
  let calls = 0;
  const attempts = removeProfile(dir, {
    remove: (target: string) => {
      calls += 1;
      if (calls < 3) {
        const error = new Error('ENOTEMPTY: directory not empty') as Error & { code?: string };
        error.code = 'ENOTEMPTY';
        throw error;
      }
      rmSync(target, { recursive: true, force: true });
    },
  });
  assert.equal(calls, 3);
  assert.equal(attempts, 3);
  assert.equal(existsSync(dir), false);
});

test('a profile that never goes is left behind after the attempts run out', () => {
  let calls = 0;
  const attempts = removeProfile('/tmp/profile-that-never-goes', {
    attempts: 2,
    waitMs: 1,
    remove: () => {
      calls += 1;
      const error = new Error('ENOTEMPTY: directory not empty') as Error & { code?: string };
      error.code = 'ENOTEMPTY';
      throw error;
    },
  });
  assert.equal(calls, 2);
  assert.equal(attempts, 2);
});
