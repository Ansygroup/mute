// A release entry is written from a git range, so the range has to be readable before the entry is
// believed. A shallow clone, a previous tag that does not resolve or is not in this history, and a
// range with no commits all used to produce a short entry that read like a release note. Each one
// now refuses and names which it hit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releaseNotes } from '../../.github/scripts/prepare-desktop-release.mjs';

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function repository() {
  const root = mkdtempSync(join(tmpdir(), 'mute-release-range-'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Release range test');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'tag.gpgsign', 'false');
  return root;
}

function commit(root, message, file = 'src.txt') {
  appendFileSync(join(root, file), `${message}\n`);
  git(root, 'add', file);
  git(root, 'commit', '-q', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

function notes(root, previous) {
  return releaseNotes(root, '0.1.1', previous, 'HEAD', '2026-12-25');
}

test('a shallow clone refuses instead of writing a short entry', () => {
  const origin = repository();
  commit(origin, 'feat: the first change');
  git(origin, 'tag', 'mute-v0.1.0');
  commit(origin, 'fix: the second change');
  commit(origin, 'fix: the third change');
  const clone = join(mkdtempSync(join(tmpdir(), 'mute-release-shallow-')), 'clone');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, clone], {
    encoding: 'utf8',
  });
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository'), 'true');
  assert.throws(() => notes(clone, 'mute-v0.1.0'), /shallow clone/);
});

test('a previous tag that does not resolve refuses and names it', () => {
  const root = repository();
  commit(root, 'feat: the first change');
  assert.throws(() => notes(root, 'mute-v9.9.9'), /mute-v9\.9\.9 does not resolve/);
});

test('a previous tag outside this history refuses rather than describing the wrong commits', () => {
  const root = repository();
  commit(root, 'feat: the first change');
  git(root, 'checkout', '-q', '--orphan', 'elsewhere');
  commit(root, 'feat: a change that is not in main');
  git(root, 'tag', 'mute-v0.1.0');
  git(root, 'checkout', '-q', 'main');
  commit(root, 'fix: the change on main');
  assert.throws(() => notes(root, 'mute-v0.1.0'), /not in this history/);
});

test('a range with no commits refuses instead of an empty entry', () => {
  const root = repository();
  commit(root, 'feat: the first change');
  git(root, 'tag', 'mute-v0.1.0');
  assert.throws(() => notes(root, 'mute-v0.1.0'), /holds no commits/);
});

test('a range longer than the entry can list refuses instead of truncating', () => {
  const root = repository();
  commit(root, 'feat: the first change');
  git(root, 'tag', 'mute-v0.1.0');
  for (let index = 0; index < 102; index += 1)
    git(root, 'commit', '-q', '--allow-empty', '-m', `chore: padding ${index}`);
  assert.throws(() => notes(root, 'mute-v0.1.0'), /more than the 101 this entry lists/);
});

test('a readable range writes the entry from its commits', () => {
  const root = repository();
  commit(root, 'feat: the first change');
  git(root, 'tag', 'mute-v0.1.0');
  commit(root, 'fix: the change after the tag');
  const entry = notes(root, 'mute-v0.1.0');
  assert.match(entry, /0\.1\.1 - 2026-12-25/);
  assert.match(entry, /The change after the tag\./);
  assert.doesNotMatch(entry, /The first change/);
});
