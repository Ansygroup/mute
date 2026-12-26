#!/usr/bin/env node
// Whether every shard of the database suite can account for itself.
//
// A job that runs nothing is not a job that passed. On 2026-12-24 the check for a38def37 reported
// success while shard 3 uploaded no test results at all: the only trace was a warning saying the
// artifact path did not exist, and the rollup counted the job green because a step that echoes and
// exits 0 is a success. The suite that owns tests/browser.test.ts never ran, and nothing said so in
// a place anyone reads.
//
// So this reads the artifacts instead of the conclusions. Every shard must have produced a TAP file,
// and that file must say one of two things in its own words: the tests it ran, or that nothing was
// selected for this shard. Absence is a failure in every mode, because absence is what we could not
// tell apart from success.
//
// Plain JavaScript with no dependencies, because the job that runs it does so with the install in
// place but nothing else to lean on.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** What a shard's TAP file says it did. */
export function readShard(directory) {
  const tap = join(directory, 'test-results.tap');
  if (!existsSync(tap))
    return { shard: null, state: 'missing', tests: 0, planned: undefined, reason: '' };
  const text = readFileSync(tap, 'utf8');
  const count = /^# tests (\d+)$/m.exec(text);
  const skip = /^1\.\.0 # SKIP(?: (.*))?$/m.exec(text);
  // The plan line is how many tests the file list announced. It is read because a count on its own
  // cannot say whether the run finished: a shard that planned forty and reported three looks like a
  // pass to every check that only asks for a number above zero.
  const plan = /^1\.\.(\d+)\s*$/m.exec(text);
  const planned = plan ? Number(plan[1]) : undefined;
  if (skip) return { state: 'nothing', tests: 0, planned, reason: (skip[1] ?? '').trim() };
  if (count) return { state: 'ran', tests: Number(count[1]), planned, reason: '' };
  return { state: 'unreadable', tests: 0, planned, reason: '' };
}

/**
 * The verdict for one run of the suite.
 *
 * `mode` is the selector's answer: `run` means the whole suite was split across the shards, so every
 * shard is expected to run something. `files` means the change reached one to eight test files and
 * only shard 1 has work, so an empty shard is legitimate - but it still has to say so in a file.
 */
export function coverage(artifacts, shards, mode) {
  const problems = [];
  const summary = [];
  for (let shard = 1; shard <= shards; shard += 1) {
    const directory = join(artifacts, `test-results-${shard}`);
    const result = readShard(directory);
    const name = `shard ${shard}`;
    if (result.state === 'missing')
      problems.push(
        `${name} produced no results: ${join(directory, 'test-results.tap')} does not exist`,
      );
    else if (result.state === 'unreadable')
      problems.push(`${name} wrote a TAP file with neither a test count nor a skip line`);
    else if (result.state === 'nothing') {
      if (shard === 1) problems.push(`${name} ran nothing: ${result.reason || 'no reason given'}`);
      else if (mode === 'run')
        problems.push(
          `${name} was expected to run tests and ran none: ${result.reason || 'no reason given'}`,
        );
      else summary.push(`${name}: nothing selected (${result.reason || 'no reason given'})`);
    } else if (result.tests === 0) problems.push(`${name} reported zero tests`);
    else if (result.planned !== undefined && result.tests < result.planned)
      problems.push(
        `${name} planned ${result.planned} tests and reported ${result.tests}: the run stopped early`,
      );
    else
      summary.push(
        result.planned === undefined
          ? `${name}: ${result.tests} tests`
          : `${name}: ${result.tests} of ${result.planned} planned`,
      );
  }
  return { ok: problems.length === 0, problems, summary };
}

function main(argv) {
  const option = (name, fallback) => {
    const index = argv.indexOf(`--${name}`);
    return index === -1 ? fallback : argv[index + 1];
  };
  const artifacts = option('artifacts', 'artifacts');
  const shards = Number(option('shards', '3'));
  const mode = option('mode', 'run');
  if (!Number.isInteger(shards) || shards < 1) {
    process.stderr.write(`--shards must be a positive integer, not ${option('shards', '')}\n`);
    process.exit(2);
  }
  if (mode !== 'run' && mode !== 'files') {
    process.stderr.write(`--mode must be run or files, not ${mode}\n`);
    process.exit(2);
  }
  let directories = [];
  try {
    directories = readdirSync(artifacts);
  } catch {
    directories = [];
  }
  if (directories.length === 0) {
    process.stderr.write(
      `no artifacts were downloaded to ${artifacts}, so no shard can account for itself\n`,
    );
    process.exit(1);
  }
  const result = coverage(artifacts, shards, mode);
  for (const line of result.summary) process.stdout.write(`${line}\n`);
  if (!result.ok) {
    for (const problem of result.problems) process.stdout.write(`::error::${problem}\n`);
    process.stderr.write(`${result.problems.length} shard(s) could not account for themselves\n`);
    process.exit(1);
  }
  process.stdout.write(`all ${shards} shards accounted for themselves\n`);
}

if (process.argv[1]?.endsWith('check-shard-coverage.mjs')) main(process.argv.slice(2));
