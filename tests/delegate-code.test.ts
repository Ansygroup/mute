import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { codingCli } from '../src/providers/coding-cli/relay.ts';
import { runProcess } from '../src/providers/process.ts';
import type { ImplementerSpec } from '../src/providers/coding-cli/implementers.ts';
import { delegateCode, landCode } from '../src/server/coding-delegation.ts';

const fixture = `
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const mode = process.argv[2];
readFileSync(0, 'utf8');

if (mode === 'sleep') await new Promise((resolve) => setTimeout(resolve, 5000));
if (mode !== 'clean') writeFileSync('added.txt', 'hello\\n');
if (mode === 'commit') {
  execFileSync('git', ['add', '-A']);
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'fixture']);
}
process.stdout.write(JSON.stringify({ result: 'did ' + mode }));
`;

const root = mkdtempSync(join(tmpdir(), 'mute-delegate-fixture-'));
const fixturePath = join(root, 'fixture.mjs');
writeFileSync(fixturePath, fixture, 'utf8');

function fake(mode: string): ImplementerSpec {
  return {
    implementer: 'claude',
    label: 'Fixture implementer',
    command: process.execPath,
    args: () => [fixturePath, mode],
    probe: ['--version'],
  };
}

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mute-delegate-repo-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  writeFileSync(join(dir, 'readme.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  return dir;
}

function head(dir: string): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim();
}

function cleanup(dir: string, worktree?: string) {
  if (worktree && existsSync(worktree)) {
    try {
      execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: dir, stdio: 'pipe' });
    } catch {
      // The worktree is removed below either way.
    }
    rmSync(worktree, { recursive: true, force: true });
  }
  rmSync(dir, { recursive: true, force: true });
}

test('the relay reports the files and the diff the implementer touched', async () => {
  const dir = repo();
  try {
    const cli = codingCli({ specs: { claude: fake('write') } });
    const outcome = await cli.run({ implementer: 'claude', brief: 'add a file', cwd: dir, readOnly: false });
    assert.equal(outcome.exitCode, 0);
    assert.equal(outcome.finalMessage, 'did write');
    assert.deepEqual(outcome.touchedFiles, ['added.txt']);
    assert.match(outcome.diff, /\+hello/);
    assert.equal(outcome.commitDetected, false);
    assert.equal(outcome.readOnlyViolation, null);
  } finally {
    cleanup(dir);
  }
});

test('a read-only run that changes a file is a violation', async () => {
  const dir = repo();
  try {
    const cli = codingCli({ specs: { claude: fake('write') } });
    const outcome = await cli.run({ implementer: 'claude', brief: 'look only', cwd: dir, readOnly: true });
    assert.equal(outcome.readOnlyViolation, true);
  } finally {
    cleanup(dir);
  }
});

test('the relay reports a commit the implementer made', async () => {
  const dir = repo();
  try {
    const before = head(dir);
    const cli = codingCli({ specs: { claude: fake('commit') } });
    const outcome = await cli.run({ implementer: 'claude', brief: 'commit it', cwd: dir, readOnly: false });
    assert.equal(outcome.commitDetected, true);
    assert.notEqual(head(dir), before);
  } finally {
    cleanup(dir);
  }
});

test('a run that outlives its limit is marked timed out', async () => {
  const dir = repo();
  try {
    const cli = codingCli({ specs: { claude: fake('sleep') } });
    const outcome = await cli.run({
      implementer: 'claude',
      brief: 'take too long',
      cwd: dir,
      readOnly: false,
      timeoutMs: 400,
    });
    assert.equal(outcome.timedOut, true);
  } finally {
    cleanup(dir);
  }
});

test('delegation runs in its own worktree and leaves the owner branch alone', async () => {
  const dir = repo();
  const before = head(dir);
  let worktree = '';
  try {
    const result = await delegateCode({
      cli: codingCli({ specs: { claude: fake('write') } }),
      run: runProcess,
      repoRoot: dir,
      brief: 'add a file',
      implementer: 'claude',
      gates: ['test -f added.txt'],
    });
    worktree = result.worktree;
    assert.equal(result.passed, true);
    assert.equal(result.kept, true);
    assert.ok(result.worktree, 'the reviewed worktree is kept');
    assert.equal(existsSync(join(result.worktree, 'added.txt')), true);
    assert.equal(head(dir), before, 'the owner branch did not move');
  } finally {
    cleanup(dir, worktree);
  }
});

test('a failed gate fails the review, and land commits on its own branch', async () => {
  const dir = repo();
  const before = head(dir);
  let worktree = '';
  try {
    const cli = codingCli({ specs: { claude: fake('write') } });
    const failed = await delegateCode({
      cli,
      run: runProcess,
      repoRoot: dir,
      brief: 'add a file',
      implementer: 'claude',
      gates: ['test -f missing.txt'],
    });
    worktree = failed.worktree;
    assert.equal(failed.passed, false);
    assert.equal(failed.gates[0].exitCode, 1);

    const landed = await landCode({
      run: runProcess,
      worktree: failed.worktree,
      branch: 'mute/delegate-test',
      message: 'delegate: add a file',
    });
    assert.match(landed.commit, /^[0-9a-f]{40}$/);
    assert.equal(landed.branch, 'mute/delegate-test');
    const message = execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: failed.worktree })
      .toString()
      .trim();
    assert.equal(message, 'delegate: add a file');
    assert.equal(head(dir), before, 'the owner branch still did not move');
    assert.match(readFileSync(join(failed.worktree, 'added.txt'), 'utf8'), /hello/);
  } finally {
    cleanup(dir, worktree);
  }
});
