import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  SHARD_ONE_EXTRA_SHARE,
  assignShards,
  liveTests,
  manifest,
  runtimeTests,
  testFiles,
  voiceTests,
} from '../scripts/test-shard.ts';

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

test('shard 1 is dealt less than the others, because it carries the extra suites', () => {
  const files = Array.from({ length: 60 }, (_, index) => ({
    path: `tests/g-${index}.test.ts`,
    bytes: 1000,
  }));
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const starting = [Math.round((total / 3) * SHARD_ONE_EXTRA_SHARE), 0, 0];
  const groups = assignShards(files, 3, starting);
  const bytes = groups.map((group) =>
    group.reduce((sum, path) => sum + (files.find((file) => file.path === path)?.bytes ?? 0), 0),
  );
  assert.ok(bytes[0] < bytes[1] && bytes[0] < bytes[2], JSON.stringify(bytes));
  const seen = groups.flat();
  assert.equal(new Set(seen).size, files.length);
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

// A browser daemon started three times at once ran out of resources on the first sharded run
// (`os error 11`, EAGAIN). The live tests run in their own job, so they must not be dealt into a
// Shard as well, or they would start a fourth daemon.
test('the live browser tests stay out of the shards and still exist', () => {
  const dealt = testFiles().map((file) => file.path);
  for (const live of liveTests) {
    assert.ok(!dealt.includes(live), `${live} is still dealt into a shard`);
    assert.ok(existsSync(live), `${live} is listed as live but is missing from the tree`);
  }
});
// Trial run for the four-job check layout: this line goes away with the trial pull request.

// Measured, not guessed: a test file that imports tests/native-browser-env.ts starts a real Chrome
// Or Chromium on CI, because that helper fills MUTE_TEST_BROWSER_EXECUTABLE from the installed
// Browser. Those files run in the live job, one at a time. This fails when a new browser test is
// Added without listing it, so the list cannot drift away from the tree.
test('the live list is exactly the tests that turn on a real browser', () => {
  const measured = readdirSync('tests')
    .filter((name) => name.endsWith('.test.ts'))
    // This file names the import it looks for, so it would otherwise measure itself.
    .filter((name) => name !== 'test-shard.test.ts')
    .filter((name) =>
      readFileSync(join('tests', name), 'utf8').includes("'./native-browser-env.ts'"),
    )
    .map((name) => join('tests', name))
    .sort();
  assert.deepEqual([...liveTests].sort(), measured);
});

// The live job also runs the tests that need a real runtime without a browser. They are listed
// Apart so the browser list above stays measured, and they are held to the same rules: they exist,
// And they are not dealt into a shard as well.
test('the runtime tests run in the live job and stay out of the shards', () => {
  const dealt = testFiles().map((file) => file.path);
  for (const runtime of runtimeTests) {
    assert.ok(existsSync(runtime), `${runtime} is listed as a runtime test but is missing`);
    assert.ok(!dealt.includes(runtime), `${runtime} is dealt into a shard as well`);
  }
});

test('the manifest names every file in every shard, with its size', () => {
  const files = [
    { path: 'tests/b.test.ts', bytes: 200 },
    { path: 'tests/a.test.ts', bytes: 200 },
    { path: 'tests/c.test.ts', bytes: 100 },
  ];
  const groups = assignShards(files, 2);
  const lines = manifest(groups, files).split('\n');
  assert.match(lines[0]!, /^shard 1\/2: \d files, \d+ bytes$/);
  const listed = lines.filter((line) => line.startsWith('  '));
  assert.equal(listed.length, files.length, 'one line per file, none twice');
  for (const file of files)
    assert.ok(
      listed.some((line) => line.endsWith(` ${file.path}`) && line.includes(String(file.bytes))),
      `${file.path} is missing from the manifest`,
    );
  assert.equal(
    manifest(groups, files),
    manifest(assignShards([...files].reverse(), 2), files),
    'the same tree prints the same manifest',
  );
});

// The local voice runtime aborted a shard's whole process on 2026-12-12 (`Assertion failed:
// (env_->execution_async_id()) == (0)`), so those files run in their own job. The same two rules
// Hold: they exist, and they are not dealt into a shard as well.
test('the voice tests run in their own job and stay out of the shards', () => {
  const dealt = testFiles().map((file) => file.path);
  assert.ok(voiceTests.length > 0, 'no voice test is listed');
  for (const voice of voiceTests) {
    assert.ok(existsSync(voice), `${voice} is listed as a voice test but is missing`);
    assert.ok(!dealt.includes(voice), `${voice} is dealt into a shard as well`);
    assert.ok(!liveTests.includes(voice), `${voice} is in the live list as well`);
  }
});
