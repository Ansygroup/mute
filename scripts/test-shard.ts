#!/usr/bin/env node
// Prints the test files one shard of the pull request runs.
//
// The suite is the slowest step of the check job, and it has to run one file at a time because each
// File boots its own server. Splitting the files across three jobs keeps that rule inside each job
// And still cuts the wall time. Files are dealt largest first to the shard that is behind, so the
// Three finish close together, and every file lands in exactly one shard.

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface TestFile {
  path: string;
  bytes: number;
}

/**
 * Shard 1 carries the eval harness, the shell tests and the perf report on top of its share of the
 * database suite, and the deal below only knows about test files. Measured 2026-12-23 on the three
 * successful check runs that finished before 14:30Z: shard 1 ran 417, 380 and 340 seconds against
 * 306 to 359 for the other two, so it is roughly 15% longer than a shard that carries tests only.
 * Shard 1 therefore starts with 15% of a share already counted against it and is dealt less file
 * work to match. The run-to-run spread is wider than the imbalance, so this evens the average and
 * cannot promise that a given run finishes together.
 */
export const SHARD_ONE_EXTRA_SHARE = 0.15;

/** Deals files into `shards` groups, largest first, so the groups end up close in size. */
export function assignShards(
  files: TestFile[],
  shards: number,
  startingBytes: number[] = [],
): string[][] {
  const groups = Array.from({ length: shards }, (_, index) => ({
    bytes: startingBytes[index] ?? 0,
    files: [] as string[],
  }));
  const ordered = [...files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  for (const file of ordered) {
    const smallest = groups.reduce((best, group) => (group.bytes < best.bytes ? group : best));
    smallest.files.push(file.path);
    smallest.bytes += file.bytes;
  }
  return groups.map((group) => group.files.sort());
}

/**
 * Tests that start a browser daemon. Three shards running at once start three of them, and one ran
 * Out of resources (`os error 11`, EAGAIN) on the first sharded run. They run in their own job after
 * The shards finish, so the daemon starts once instead of three times.
 */
export const liveTests = [
  'tests/browser-live.test.ts',
  // Bundles the bridge the way the image does and runs it, so it needs a browser as much as the
  // Live browser tests do, and it starts one daemon per run.
  'tests/browser-local-live.test.ts',
  'tests/browser-sign-in.test.ts',
  'tests/download-delivery.test.ts',
  'tests/downloads.test.ts',
  'tests/integrations.test.ts',
  'tests/url-guards.test.ts',
];

/**
 * Tests that are not browser tests but still need the job that runs one file at a time with a real
 * Runtime: they start a process and read what it did. They run in the live job for the same reason
 * The browser tests do, and they are listed separately so the browser list stays measurable.
 */
/**
 * D2's ordering proof needs a real Postgres and a real pg-boss, and no browser, so it belongs with
 * The runtime tests rather than in the browser list - which is measured from the files that import
 * The browser environment and would count this one as drift.
 */
export const runtimeTests = [
  'tests/workspace-local-live.test.ts',
  'tests/initiative-queue-live.test.ts',
];

/**
 * Tests that load the local voice runtime. onnxruntime aborts the whole process when it is loaded
 * Next to a shard's other work: on 2026-12-12 a shard died with `Assertion failed:
 * (env_->execution_async_id()) == (0)` inside `node::InternalCallbackScope::Close()` right after
 * This file ran its model, and the whole shard went red with one test failed out of 1,247. They get
 * Their own job so a native abort cannot take a shard with it, and they still run on every check.
 */
export const voiceTests = ['tests/local-voice.test.ts'];

/** Every `tests/*.test.ts` file with its size, which is what the dealing is based on. */
export function testFiles(directory = 'tests'): TestFile[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.test.ts'))
    .filter(
      (name) =>
        !liveTests.includes(join(directory, name)) &&
        !runtimeTests.includes(join(directory, name)) &&
        !voiceTests.includes(join(directory, name)),
    )
    .map((name) => {
      const path = join(directory, name);
      return { path, bytes: statSync(path).size };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The files each shard will run, with their sizes, so one log records what ran where. */
export function manifest(groups: string[][], files: TestFile[]): string {
  const sizes = new Map(files.map((file) => [file.path, file.bytes]));
  const lines: string[] = [];
  groups.forEach((group, index) => {
    const bytes = group.reduce((sum, path) => sum + (sizes.get(path) ?? 0), 0);
    lines.push(`shard ${index + 1}/${groups.length}: ${group.length} files, ${bytes} bytes`);
    for (const path of group) lines.push(`  ${String(sizes.get(path) ?? 0).padStart(8)} ${path}`);
  });
  return lines.join('\n');
}

function main(argv: string[]): number {
  if (argv.includes('--live')) {
    process.stdout.write(`${[...liveTests, ...runtimeTests].join(' ')}\n`);
    return 0;
  }
  if (argv.includes('--voice')) {
    process.stdout.write(`${voiceTests.join(' ')}\n`);
    return 0;
  }
  const shard = Number(argv[argv.indexOf('--shard') + 1]);
  const shards = Number(argv[argv.indexOf('--shards') + 1]);
  if (!Number.isInteger(shard) || !Number.isInteger(shards) || shard < 1 || shard > shards) {
    console.error('usage: node scripts/test-shard.mjs --shard <n> --shards <total>');
    return 2;
  }
  const files = testFiles();
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const startingBytes = Array.from({ length: shards }, (_, index) =>
    index === 0 && shards > 1 ? Math.round((total / shards) * SHARD_ONE_EXTRA_SHARE) : 0,
  );
  const groups = assignShards(files, shards, startingBytes);
  // The manifest goes to stderr so the file list on stdout stays clean for the caller.
  if (argv.includes('--manifest')) process.stderr.write(`${manifest(groups, files)}\n`);
  process.stdout.write(`${groups[shard - 1].join(' ')}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv));
}
