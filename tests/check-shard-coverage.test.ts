import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { coverage } from '../scripts/check-shard-coverage.mjs';

/** Shard number to the TAP it wrote, or null for a shard that uploaded nothing. */
type Layout = Record<string, string | null>;

/** One shard's artifact directory, as `actions/download-artifact` lays it out. */
function shard(root: string, number: string, tap: string | null): void {
  const directory = join(root, `test-results-${number}`);
  mkdirSync(directory, { recursive: true });
  if (tap !== null) writeFileSync(join(directory, 'test-results.tap'), tap);
}

const ran = (tests: number): string =>
  `TAP version 13\n# tests ${tests}\n# pass ${tests}\n# fail 0\n# skipped 0\n`;
const nothing = (reason: string): string => `TAP version 13\n1..0 # SKIP ${reason}\n`;

function artifacts(layout: Layout): string {
  const root = mkdtempSync(join(tmpdir(), 'shard-coverage-'));
  for (const [number, tap] of Object.entries(layout)) shard(root, number, tap);
  return root;
}

/** The command as the rollup runs it, with the exit status and both streams kept. */
function run(root: string, mode: 'run' | 'files'): { status: number | null; stdout: string } {
  const result = spawnSync(
    process.execPath,
    ['scripts/check-shard-coverage.mjs', '--artifacts', root, '--shards', '3', '--mode', mode],
    { encoding: 'utf8' },
  );
  return { status: result.status, stdout: result.stdout ?? '' };
}

test('three shards that each ran tests account for themselves', () => {
  const root = artifacts({ 1: ran(40), 2: ran(41), 3: ran(39) });
  const result = coverage(root, 3, 'run');
  assert.equal(result.ok, true, result.problems.join('; '));
});

test('a shard that uploaded nothing fails, and it is named', () => {
  // The shape of the a38def37 check: shard 1 uploaded a TAP, shards 2 and 3 uploaded no artifact at
  // all, and the run reported success because every step exited 0.
  const root = artifacts({ 1: ran(8) });
  const result = coverage(root, 3, 'files');
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 2);
  assert.match(result.problems[0], /shard 2 produced no results/);
  assert.match(result.problems[1], /shard 3 produced no results/);
});

test('a shard that says it was given nothing passes only when the change reached few files', () => {
  const root = artifacts({
    1: ran(8),
    2: nothing('the change reaches 8 test files'),
    3: nothing('the change reaches 8 test files'),
  });
  assert.equal(coverage(root, 3, 'files').ok, true);
  const strict = coverage(root, 3, 'run');
  assert.equal(strict.ok, false);
  assert.match(strict.problems[0], /shard 2 was expected to run tests and ran none/);
});

test('a TAP file that says neither how many tests ran nor that none were selected fails', () => {
  const root = artifacts({ 1: ran(3), 2: 'TAP version 13\n', 3: ran(3) });
  const result = coverage(root, 3, 'run');
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /neither a test count nor a skip line/);
});

test('shard 1 running nothing fails in either mode', () => {
  const root = artifacts({
    1: nothing('nothing selected'),
    2: nothing('nothing selected'),
    3: nothing('nothing selected'),
  });
  const result = coverage(root, 3, 'files');
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /shard 1 ran nothing/);
});

test('the command exits non-zero and names the shard when an artifact is absent', () => {
  const root = artifacts({ 1: ran(8) });
  const result = run(root, 'files');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::shard 3 produced no results/);
});

test('the command passes when every shard accounts for itself', () => {
  const root = artifacts({ 1: ran(40), 2: ran(41), 3: ran(39) });
  const result = run(root, 'run');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /all 3 shards accounted for themselves/);
});

/** A shard whose plan and its own count disagree, which is what a run stopping early looks like. */
const shortfall = (planned: number, tests: number): string =>
  `TAP version 13\n1..${planned}\n# tests ${tests}\n# pass ${tests}\n# fail 0\n`;

test('a shard that planned more tests than it reported has stopped early', () => {
  const root = artifacts({ 1: shortfall(40, 3), 2: ran(41), 3: ran(39) });
  const result = coverage(root, 3, 'run');
  assert.equal(result.ok, false);
  assert.match(
    result.problems[0],
    /shard 1 planned 40 tests and reported 3: the run stopped early/,
  );
});

test('a shard whose plan matches its count accounts for itself', () => {
  const root = artifacts({ 1: shortfall(40, 40), 2: ran(41), 3: ran(39) });
  const result = coverage(root, 3, 'run');
  assert.equal(result.ok, true);
  assert.match(result.summary[0], /shard 1: 40 of 40 planned/);
});

test('the command fails on a shortfall and names both numbers', () => {
  const root = artifacts({ 1: shortfall(40, 3), 2: shortfall(41, 41), 3: shortfall(39, 39) });
  const result = run(root, 'run');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::shard 1 planned 40 tests and reported 3/);
});
