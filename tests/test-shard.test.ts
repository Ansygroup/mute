import assert from 'node:assert/strict';
import test from 'node:test';

import { assignShards, testFiles } from '../scripts/test-shard.ts';

// The pull request runs the suite in three jobs, so the split has to be exact: a file in two shards
// Runs twice and a file in none runs nowhere, which is how a red pull request turns green.

test('every file lands in exactly one shard', () => {
  const files = Array.from({ length: 30 }, (_, index) => ({
    path: `tests/file-${index}.test.ts`,
    bytes: 100 + index * 7,
  }));
  const groups = assignShards(files, 3);
  const seen = groups.flat();
  assert.equal(seen.length, files.length);
  assert.deepEqual([...seen].sort(), files.map((file) => file.path).sort());
});

test('the shards end up close in size, not in file count', () => {
  const files = Array.from({ length: 40 }, (_, index) => ({
    path: `tests/f-${index}.test.ts`,
    bytes: 100 + index * 10,
  }));
  const totals = assignShards(files, 3).map((group) =>
    group.reduce((sum, path) => sum + (files.find((file) => file.path === path)?.bytes ?? 0), 0),
  );
  const largest = Math.max(...files.map((file) => file.bytes));
  assert.ok(Math.max(...totals) - Math.min(...totals) <= largest, JSON.stringify(totals));
});

test('the same input always produces the same shards, in a stable order', () => {
  const files = [
    { path: 'tests/b.test.ts', bytes: 200 },
    { path: 'tests/a.test.ts', bytes: 200 },
    { path: 'tests/c.test.ts', bytes: 100 },
  ];
  assert.deepEqual(assignShards(files, 2), assignShards([...files].reverse(), 2));
  for (const group of assignShards(files, 2)) assert.deepEqual(group, [...group].sort());
});

test('the real suite is split with nothing left out and nothing doubled', () => {
  const files = testFiles();
  assert.ok(files.length > 100, `only ${files.length} test files found`);
  const groups = assignShards(files, 3);
  const seen = groups.flat();
  assert.equal(seen.length, files.length);
  assert.equal(new Set(seen).size, files.length);
  for (const group of groups) assert.ok(group.length > 0);
});
