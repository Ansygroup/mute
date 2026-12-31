#!/usr/bin/env node
// Commits files a CI job wrote and pushes them without losing a race.
//
// A workflow that writes to the repository does `git commit` then `git push`, and the
// Push fails the whole job the moment another run moved the branch in between: that is
// How measure failed on 3f6d77fe with `error: failed to push some refs`. This commits,
// Then pulls with rebase and retries the push, so two runs writing different files both
// Land instead of one of them going red.
//
// Usage: node --experimental-transform-types scripts/commit-and-push.ts
// --message "docs: record a number" docs/measure.md [--branch main] [--attempts 5]

import { spawnSync } from 'node:child_process';

export interface PushOptions {
  message: string;
  branch?: string;
  attempts?: number;
  delayMs?: number;
  cwd?: string;
}

export interface PushResult {
  pushed: boolean;
  reason?: string;
}

// A push refused by a branch rule is not a race. Retrying it cannot succeed, and five attempts
// Of it read in the log exactly like five attempts at a race that kept losing. The ruleset on
// Main answers with GH013 and names the rule it enforced, so that answer is returned as itself.
export function refusedByRule(stderr: string): boolean {
  return /GH013|protected branch|required status check|repository rule|ruleset|refusing to allow/i.test(
    stderr,
  );
}

// Only the paths this run was given may travel in the commit. The measure and live-turn jobs
// Push to main with a token that bypasses the required checks, so what that token may write is
// Kept to the one file the step names: anything else already staged in the tree refuses the
// Commit instead of riding along with it. A path given as a directory owns what is under it.
export function outsidePaths(stagedPaths: string[], paths: string[]): string[] {
  const owns = (staged: string) =>
    paths.some(
      (path) => staged === path || staged.startsWith(path.endsWith('/') ? path : `${path}/`),
    );
  return stagedPaths.filter((staged) => !owns(staged));
}

function git(args: string[], cwd?: string) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

export function commitAndPush(paths: string[], options: PushOptions): PushResult {
  const cwd = options.cwd;
  const branch = options.branch ?? 'main';
  const attempts = Math.max(1, options.attempts ?? 5);
  const delayMs = Math.max(0, options.delayMs ?? 2000);
  if (paths.length === 0) throw new Error('No path was given to commit.');

  const staged = git(['add', '--', ...paths], cwd);
  if (staged.status !== 0) throw new Error(`git add failed: ${staged.stderr.trim()}`);
  const diff = git(['diff', '--cached', '--quiet'], cwd);
  if (diff.status === 0) return { pushed: false, reason: 'nothing to commit' };
  const stagedPaths = git(['diff', '--cached', '--name-only'], cwd);
  if (stagedPaths.status !== 0) {
    throw new Error(`git diff --cached failed: ${stagedPaths.stderr.trim()}`);
  }
  const stray = outsidePaths(
    stagedPaths.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    paths,
  );
  if (stray.length > 0) {
    throw new Error(`refusing to commit a path it was not given: ${stray.join(', ')}`);
  }

  const commit = git(['commit', '-q', '-m', options.message], cwd);
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr.trim()}`);

  let last = '';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    // Rebase onto whatever landed while this job was working, then try again. A rebase
    // That conflicts is a real problem and is reported, not retried.
    const pull = git(['pull', '--rebase', '--autostash', '-q', 'origin', branch], cwd);
    if (pull.status !== 0) return { pushed: false, reason: `rebase failed: ${pull.stderr.trim()}` };
    const push = git(['push', '-q', 'origin', `HEAD:${branch}`], cwd);
    if (push.status === 0) return { pushed: true };
    last = push.stderr.trim();
    if (refusedByRule(last)) return { pushed: false, reason: `refused by a branch rule: ${last}` };
    if (attempt < attempts) spawnSync('sleep', [String(delayMs / 1000)]);
  }
  return { pushed: false, reason: `push failed after ${attempts} attempts: ${last}` };
}

export function parseArgs(argv: string[]): PushOptions & { paths: string[] } {
  const options: PushOptions & { paths: string[] } = { message: '', paths: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === '--message') options.message = argv[++index] ?? '';
    else if (flag === '--branch') options.branch = argv[++index];
    else if (flag === '--attempts') options.attempts = Number(argv[++index]);
    else if (flag === '--delay-ms') options.delayMs = Number(argv[++index]);
    else options.paths.push(flag);
  }
  return options;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const options = parseArgs(process.argv.slice(2));
  if (!options.message) {
    console.error('commit-and-push: --message is required');
    process.exit(2);
  }
  try {
    const result = commitAndPush(options.paths, options);
    console.log(result.pushed ? 'pushed' : `not pushed: ${result.reason}`);
    process.exit(result.pushed || result.reason === 'nothing to commit' ? 0 : 1);
  } catch (error) {
    console.error(`commit-and-push: ${(error as Error).message}`);
    process.exit(1);
  }
}
