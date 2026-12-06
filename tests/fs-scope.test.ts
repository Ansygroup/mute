import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRead, checkWrite, isInside, resolvePath } from '../src/shared/fs-scope.ts';

test('dots and doubled slashes resolve to one clean path', () => {
  assert.equal(resolvePath('/work//a/./b/../c'), '/work/a/c');
  assert.equal(resolvePath('/work/'), '/work');
  assert.equal(resolvePath('/'), '/');
});

test('a path is inside its work directory and not inside a neighbour with the same prefix', () => {
  assert.equal(isInside('/work/task-1', '/work/task-1/out/file.txt'), true);
  assert.equal(isInside('/work/task-1', '/work/task-1'), true);
  assert.equal(isInside('/work/task-1', '/work/task-10/file.txt'), false);
  assert.equal(isInside('/work/task-1', '/work'), false);
});

test('a relative root is refused', () => {
  assert.throws(() => resolvePath('work/task-1'), /absolute/);
  assert.throws(() => isInside('work', '/work/a'), /absolute/);
});

test('a write inside the work directory is allowed', () => {
  assert.deepEqual(checkWrite('/work/task-1', '/work/task-1/out/report.md'), { allowed: true });
});

test('a write that climbs out with dots or an absolute path is refused with a reason', () => {
  const climbed = checkWrite('/work/task-1', '/work/task-1/../../etc/passwd');
  assert.equal(climbed.allowed, false);
  assert.match(climbed.reason ?? '', /own work directory/);
  assert.equal(checkWrite('/work/task-1', '/etc/passwd').allowed, false);
});

test('a read outside the work directory needs the path to have been granted', () => {
  assert.deepEqual(checkRead('/work/task-1', '/data/input.csv', ['/data/input.csv']), {
    allowed: true,
  });
  assert.deepEqual(checkRead('/work/task-1', '/data/input.csv', ['/data']), { allowed: true });
  const refused = checkRead('/work/task-1', '/data/secret.csv', ['/data/input.csv']);
  assert.equal(refused.allowed, false);
  assert.match(refused.reason ?? '', /not readable/);
});

test('a granted path does not open its neighbours', () => {
  assert.equal(
    checkRead('/work/task-1', '/data/input.csv.bak', ['/data/input.csv']).allowed,
    false,
  );
});
