import { execFileSync, spawnSync } from 'node:child_process';

const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

// A pull request knows its base and a push knows the commit it replaced.
// A local branch falls back to the merge base with main.
// An unknown base fails instead of checking nothing.
function baseCommit() {
  const named = process.env.FORMAT_BASE?.trim() || process.env.GITHUB_BASE_SHA?.trim();
  if (named) return named;
  const before = process.env.GITHUB_EVENT_BEFORE?.trim();
  if (before && !/^0+$/.test(before)) return before;
  try {
    return git(['merge-base', 'HEAD', 'origin/main']);
  } catch {
    return '';
  }
}

/*
 * The two files a failed patch leaves behind, refused anywhere in the tree.
 *
 * This script used to check only the files it knew about, so a `.rej` that `git add -A` carried into
 * a commit passed here and failed the CI format job twice - which runs prettier over the whole tree
 * and has no parser for one. A `.rej` also means a patch did not apply cleanly somewhere, so saying
 * so loudly is the point: the file is the evidence, not the problem.
 */
const leftovers = git(['ls-files', '-z'])
  .split('\0')
  .filter((path) => /\.(rej|orig)$/.test(path));
if (leftovers.length) {
  console.error('format:check found patch leftovers in the tree:');
  for (const path of leftovers) console.error(`  ${path}`);
  console.error('A .rej or .orig is never meant to be committed, and it means a patch failed.');
  process.exit(1);
}

const base = baseCommit();
if (!base) {
  console.error('format:check needs a base commit: set FORMAT_BASE, or fetch origin/main first.');
  process.exit(1);
}

const changed = git(['diff', '--name-only', '--diff-filter=ACMR', base, 'HEAD'])
  .split('\n')
  .filter(Boolean);

// A new file is not in the diff against the base, so it comes from the working tree.
// Without this, a test added in the same change reaches CI unformatted, after a local run said clean.
const untracked = git(['status', '--porcelain', '-z', '--untracked-files=all'])
  .split('\0')
  .filter((entry) => entry.startsWith('?? '))
  .map((entry) => entry.slice(3));

/*
 * What this change touched, plus the leftovers check above.
 *
 * The CI format job runs prettier over the whole tree and takes minutes; a check that slow is one
 * people stop running. The tree-wide question is the job's to answer, and the leftover refusal is
 * what makes the common way it goes red - a `.rej` carried in by `git add -A` - fail here first.
 */
const files = [...new Set([...changed, ...untracked])];
if (!files.length) {
  console.log(`format:check: no changed files since ${base.slice(0, 12)}.`);
  process.exit(0);
}

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
let failed = false;
for (let index = 0; index < files.length; index += 80) {
  const batch = files.slice(index, index + 80);
  const result = spawnSync(pnpm, ['exec', 'prettier', '--check', '--ignore-unknown', ...batch], {
    stdio: 'inherit',
  });
  if (result.status !== 0) failed = true;
}
if (failed) {
  console.error('format:check failed. Run `pnpm exec prettier --write` on the files above.');
  process.exit(1);
}
console.log(`format:check: ${files.length} changed files are formatted.`);
