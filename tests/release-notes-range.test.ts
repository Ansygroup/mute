import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const module = (await import('../.github/scripts/prepare-desktop-release.mjs')) as {
  previousRelease: (root: string, version: string) => string | null;
  highestTag: (root: string) => string | null;
  releaseNotes: (
    root: string,
    version: string,
    previousTag: string | null,
    source: string,
    date: string,
    allowEmpty?: boolean,
  ) => string;
};
const notes = module.releaseNotes;

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@local',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@local',
    },
  }).trim();
}

// A repository with two commits and one tag on the first, which is the shape every case below needs.
function repository(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'release-notes-'));
  git(root, ['init', '-q', '-b', 'main']);
  mkdirSync(path.join(root, 'desktop'), { recursive: true });
  writeFileSync(path.join(root, 'desktop', 'one.txt'), 'one\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'feat: the first thing']);
  git(root, ['tag', 'mute-v0.9.0']);
  writeFileSync(path.join(root, 'desktop', 'two.txt'), 'two\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'fix: the second thing']);
  return root;
}

// The module prints its range and count to stderr, which is where a person watching the run sees it.
function capture<T>(run: () => T): { value: T; said: string } {
  const written: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    return { value: run(), said: written.join('') };
  } finally {
    process.stderr.write = original;
  }
}

test('a range is read, and the count it holds is printed with it', () => {
  const root = repository();
  const { value, said } = capture(() => notes(root, '0.9.1', 'mute-v0.9.0', 'HEAD', '2026-12-25'));
  assert.match(value, /The second thing/);
  assert.match(
    said,
    /reading mute-v0\.9\.0\.\.HEAD: 1 commit between the tags, 1 of them touching/,
  );
});

// 0.10.28's commit was never merged to main, so a release cut from main has a previous tag that is
// not an ancestor of the source. That is not a failure, and it must not become a reason to pick a
// different tag - it is a sentence in the output.
test('a previous tag that is not an ancestor is said out loud and still used', () => {
  const root = repository();
  // The tag goes on a commit that exists only on its own branch, which is 0.10.28's shape: its
  // commit lives on release/0.10.28 and was never merged to main.
  git(root, ['checkout', '-q', '-b', 'release']);
  writeFileSync(path.join(root, 'desktop', 'release-only.txt'), 'release\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'fix: the release branch change']);
  git(root, ['tag', '-f', 'mute-v0.9.0']);
  git(root, ['checkout', '-q', 'main']);
  writeFileSync(path.join(root, 'desktop', 'main-only.txt'), 'main\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'feat: the main only change']);
  const { value, said } = capture(() => notes(root, '0.9.1', 'mute-v0.9.0', 'main', '2026-12-25'));
  assert.match(value, /The main only change/);
  assert.doesNotMatch(value, /The release branch change/);
  assert.match(said, /mute-v0\.9\.0 is not an ancestor of/);
});

test('a tag that does not resolve refuses, and names it', () => {
  const root = repository();
  assert.throws(
    () => notes(root, '0.9.1', 'mute-v0.9.9', 'HEAD', '2026-12-25'),
    /The previous tag mute-v0\.9\.9 does not resolve in this clone/,
  );
});

// The defect this exists for: a shallow clone answered every question with a smaller number and no
// error, and a confident one-item entry was written from a range of 54 commits.
test('a shallow clone refuses, and names the command that fixes it', () => {
  const source = repository();
  const shallow = mkdtempSync(path.join(tmpdir(), 'release-notes-shallow-'));
  git(shallow, ['clone', '-q', '--depth', '1', `file://${source}`, 'clone']);
  const root = path.join(shallow, 'clone');
  assert.throws(
    () => notes(root, '0.9.1', null, 'HEAD', '2026-12-25'),
    /This clone is shallow[\s\S]*git fetch --unshallow/,
  );
});

test('a range with nothing in it refuses instead of writing an empty entry', () => {
  const root = repository();
  git(root, ['tag', 'mute-v0.9.1']);
  assert.throws(
    () => notes(root, '0.9.1', 'mute-v0.9.1', 'HEAD', '2026-12-25'),
    /holds no desktop commits/,
  );
});

// The CLI is what the release workflow and a person both run, so its tag choice is tested end to
// end: the highest released version below the one being written, not the nearest tag in this
// history.
test('the CLI names the highest released version below the one being written', () => {
  const root = repository();
  git(root, ['tag', 'mute-v0.8.0', 'mute-v0.9.0']);
  const script = path.join(here, '..', 'scripts', 'release-notes.mjs');
  const out = execFileSync(
    process.execPath,
    [script, '--version', '0.9.1', '--date', '2026-12-25'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@local' },
    },
  );
  assert.match(out, /The second thing/);
  assert.doesNotMatch(out, /The first thing/);
});

// The previous release is the highest released version below this one, whether or not its commit was
// ever merged into this branch. 0.10.28's was not, and `git tag --merged` answered 0.10.27 for a
// 0.10.29 release - which is the wrong release to diff against and the wrong one to name.
test('the previous release is the highest version below, merged or not', () => {
  const root = repository();
  git(root, ['tag', 'mute-v0.8.9']);
  git(root, ['checkout', '-q', '-b', 'side']);
  writeFileSync(path.join(root, 'desktop', 'side.txt'), 'side\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'fix: a change on its own branch']);
  git(root, ['tag', 'mute-v0.9.5']);
  git(root, ['checkout', '-q', 'main']);
  assert.equal(module.previousRelease(root, '0.9.6'), 'mute-v0.9.5');
  assert.equal(module.previousRelease(root, '0.9.5'), 'mute-v0.9.0');
  assert.equal(module.previousRelease(root, '0.8.9'), null);
  assert.equal(module.highestTag(root), 'mute-v0.9.5');
});

// A truncated entry that does not say so is confident and incomplete, which is the defect this file
// exists for. The line goes above the list, in the entry's own voice, with the number.
test('an entry that lists the newest 100 says how many it covers', () => {
  const root = repository();
  for (let index = 0; index < 105; index += 1) {
    writeFileSync(path.join(root, 'desktop', `bulk-${index}.txt`), `${index}\n`);
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', `fix: change number ${index}`]);
  }
  const entry = notes(root, '0.9.1', 'mute-v0.9.0', 'HEAD', '2026-12-25');
  assert.match(
    entry,
    /_This release covers 106 commits, and the entry below names the newest 100\._/,
  );
  const disclosure = entry.indexOf('_This release covers');
  assert.ok(disclosure > 0 && disclosure < entry.indexOf('### '), 'the line is above the list');
});
