import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { refusedByRule } from '../scripts/commit-and-push.ts';

const script = new URL('../scripts/commit-and-push.ts', import.meta.url).pathname;

function run(command: string, args: string[], cwd: string) {
  return new Promise<number>((resolve) => {
    const child = spawn(command, args, { cwd, stdio: 'ignore' });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function git(args: string[], cwd: string) {
  const code = await run('git', args, cwd);
  assert.equal(code, 0, `git ${args.join(' ')} failed in ${cwd}`);
}

// Two clones, one bare origin, and both push at the same moment. That is the shape of
// The race a workflow hits when two runs write a file to main, and it is the only way to
// Test the fix: a single writer never sees it.
async function race(attempts: number) {
  const root = mkdtempSync(join(tmpdir(), 'mute-push-race-'));
  const origin = join(root, 'origin.git');
  const a = join(root, 'a');
  const b = join(root, 'b');
  await git(['init', '-q', '--bare', '-b', 'main', origin], root);
  await git(['clone', '-q', origin, a], root);
  writeFileSync(join(a, 'seed.md'), 'seed\n');
  await git(['add', '.'], a);
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed'], a);
  await git(['push', '-q', 'origin', 'HEAD:main'], a);
  await git(['clone', '-q', origin, b], root);
  for (const clone of [a, b]) {
    await git(['config', 'user.name', 'runner'], clone);
    await git(['config', 'user.email', 'runner@example.com'], clone);
  }
  // A hook that refuses the first push makes the rejection certain, instead of hoping two
  // Processes collide on a loaded runner. The retry loop is what the test is about.
  const hook = [
    '#!/bin/sh',
    'count=$(cat .git/push-count 2>/dev/null || echo 0)',
    'count=$((count + 1))',
    'echo $count > .git/push-count',
    'if [ "$count" -lt 2 ]; then echo "refused by the test" >&2; exit 1; fi',
    'exit 0',
    '',
  ].join('\n');
  for (const clone of [a, b]) {
    mkdirSync(join(clone, '.git/hooks'), { recursive: true });
    writeFileSync(join(clone, '.git/hooks/pre-push'), hook, { mode: 0o755 });
  }
  mkdirSync(join(a, 'docs'), { recursive: true });
  mkdirSync(join(b, 'docs'), { recursive: true });
  writeFileSync(join(a, 'docs/a.md'), 'a\n');
  writeFileSync(join(b, 'docs/b.md'), 'b\n');

  const codes = await Promise.all(
    [
      { cwd: a, path: 'docs/a.md' },
      { cwd: b, path: 'docs/b.md' },
    ].map((entry) =>
      run(
        process.execPath,
        [
          '--experimental-transform-types',
          script,
          '--message',
          `docs: ${entry.path}`,
          '--attempts',
          String(attempts),
          '--delay-ms',
          '50',
          entry.path,
        ],
        entry.cwd,
      ),
    ),
  );

  const listing = await new Promise<string>((resolve) => {
    const child = spawn('git', ['ls-tree', '--name-only', '-r', 'main'], { cwd: origin });
    let out = '';
    child.stdout.on('data', (chunk) => (out += String(chunk)));
    child.on('close', () => resolve(out));
  });
  rmSync(root, { recursive: true, force: true });
  return { codes, listing };
}

test('two runs pushing at once: without a retry one of them fails', async () => {
  const { codes } = await race(1);
  assert.ok(
    codes.includes(1),
    `both pushes succeeded, so this test is not reproducing the race: ${codes.join(',')}`,
  );
});

test('two runs pushing at once both land with the rebase and retry', async () => {
  const { codes, listing } = await race(5);
  assert.deepEqual(codes, [0, 0], 'a push was still lost after retrying');
  assert.match(listing, /docs\/a\.md/, "the first run's file is missing from main");
  assert.match(listing, /docs\/b\.md/, "the second run's file is missing from main");
});

// One clone, one bare origin, seeded with a commit on main. The two cases below are about what
// The helper refuses, which needs a push that can be counted rather than a race to reproduce.
async function seedRepo() {
  const root = mkdtempSync(join(tmpdir(), 'mute-push-guard-'));
  const origin = join(root, 'origin.git');
  const clone = join(root, 'clone');
  await git(['init', '-q', '--bare', '-b', 'main', origin], root);
  await git(['clone', '-q', origin, clone], root);
  writeFileSync(join(clone, 'seed.md'), 'seed\n');
  await git(['add', '.'], clone);
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed'], clone);
  await git(['push', '-q', 'origin', 'HEAD:main'], clone);
  await git(['config', 'user.name', 'runner'], clone);
  await git(['config', 'user.email', 'runner@example.com'], clone);
  return { root, origin, clone };
}

function tree(origin: string) {
  return new Promise<string>((resolve) => {
    const child = spawn('git', ['ls-tree', '--name-only', '-r', 'main'], { cwd: origin });
    let out = '';
    child.stdout.on('data', (chunk) => (out += String(chunk)));
    child.on('close', () => resolve(out));
  });
}

test('a path the run was not given refuses the commit instead of riding along', async () => {
  const { root, origin, clone } = await seedRepo();
  mkdirSync(join(clone, 'docs'), { recursive: true });
  writeFileSync(join(clone, 'docs/measure.md'), 'a row\n');
  writeFileSync(join(clone, 'stray.md'), 'not ours\n');
  await git(['add', 'stray.md'], clone);
  const code = await run(
    process.execPath,
    ['--experimental-transform-types', script, '--message', 'docs: a row', 'docs/measure.md'],
    clone,
  );
  const listing = await tree(origin);
  rmSync(root, { recursive: true, force: true });
  assert.equal(code, 1, 'a commit carrying a path the run was not given was pushed');
  assert.doesNotMatch(listing, /stray\.md/, 'the stray path reached main');
  assert.doesNotMatch(
    listing,
    /docs\/measure\.md/,
    'the row landed beside a path the run was not given',
  );
});

// A machine may disable git hooks globally (core.hooksPath=/dev/null), and a refusal that comes
// From a hook there would pass this file while never being exercised. The rule refusal is pinned
// Where it is decided instead: a ruleset answer must not be read as a race and retried five times.
test('a refusal by a branch rule is not read as a lost race', () => {
  assert.equal(
    refusedByRule('remote: error: GH013: Repository rule violations found for refs/heads/main.'),
    true,
  );
  assert.equal(refusedByRule('remote: - Required status check "check" is expected.'), true);
  assert.equal(refusedByRule('! [rejected] HEAD -> main (fetch first)'), false);
  assert.equal(refusedByRule('error: failed to push some refs to origin'), false);
});
