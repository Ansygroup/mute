import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * The version a release entry measures itself against.
 *
 * Two defects stand behind this file. The first: the baseline was the highest *tag* below this one,
 * and 0.10.29 was tagged, published and never promoted - so 0.10.33's entry described a tree nobody
 * was running. The second is the one that made this a program instead of an `awk` line: the read and
 * the answer were one pipeline, so a failed `gh api` came out as an empty list, and an empty list is
 * the same thing as "there is no promoted release" to the sentence that followed it.
 */
const run = promisify(execFile);
const script = resolve('scripts/check-previous-release.mjs');

const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  ...extra,
});

function list(releases: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'previous-release-'));
  const path = join(dir, 'releases.json');
  writeFileSync(path, JSON.stringify(releases));
  return path;
}

const args = (version: string, path: string) => [script, '--version', version, '--releases', path];

test('the highest promoted release below this one is the baseline', async () => {
  const path = list([
    release('mute-v0.10.32'),
    release('mute-v0.10.30'),
    release('mute-v0.9.1'),
    release('mute-v0.10.34'),
  ]);
  const { stdout } = await run(process.execPath, args('0.10.33', path));
  assert.equal(stdout.trim(), '0.10.32');
});

test('a prerelease is not a baseline, however high its tag', async () => {
  const path = list([
    release('mute-v0.10.32'),
    release('mute-v0.10.32.1', { prerelease: true }),
    release('mute-v0.10.29', { prerelease: true }),
  ]);
  const { stdout } = await run(process.execPath, args('0.10.33', path));
  assert.equal(stdout.trim(), '0.10.32');
});

test('a draft is not a baseline', async () => {
  const path = list([release('mute-v0.10.32'), release('mute-v0.10.31', { draft: true })]);
  const { stdout } = await run(process.execPath, args('0.10.33', path));
  assert.equal(stdout.trim(), '0.10.32');
});

test('a promoted release that is not a version refuses rather than being ranked by guess', async () => {
  const path = list([release('mute-v0.10.32'), release('mute-v0.11.0-rc')]);
  await assert.rejects(
    () => run(process.execPath, args('0.10.33', path)),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /mute-v0\.11\.0-rc is not a version/);
      return true;
    },
  );
});

test('no promoted release below this one is its own refusal, not a read failure', async () => {
  const path = list([release('mute-v0.10.33')]);
  await assert.rejects(
    () => run(process.execPath, args('0.10.33', path)),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /no promoted release below 0\.10\.33/);
      return true;
    },
  );
});

test('a release list that is not JSON refuses, and does not read as "there is none"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'previous-release-'));
  const path = join(dir, 'releases.json');
  writeFileSync(path, 'gh: Not Found (HTTP 404)');
  await assert.rejects(
    () => run(process.execPath, args('0.10.33', path)),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /could not be read/);
      assert.doesNotMatch(error.stderr, /no promoted release below/);
      return true;
    },
  );
});

test('the pages `gh api --paginate --slurp` writes are read as one list', async () => {
  const path = list([[release('mute-v0.10.31')], [release('mute-v0.10.32')]]);
  const { stdout } = await run(process.execPath, args('0.10.33', path));
  assert.equal(stdout.trim(), '0.10.32');
});
