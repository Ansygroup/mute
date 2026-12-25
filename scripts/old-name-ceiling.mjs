#!/usr/bin/env node
// The old name's count is a ceiling only when something refuses to raise it.
//
// The counter beside this script measures; this decides. Every file that still holds an occurrence is listed in
// the allowlist beside this script, with the number it holds and the reason it holds it. A file that is
// not listed, or one that holds more than its number, fails the build. The number can fall freely: a
// file that drops to zero only makes its entry stale, which the run reports and never fails on, so a
// batch of renames lands without anyone having to hand-edit the list in the same commit.
//
// The reasons are the point. A count with no reason behind it is a number someone raises when they are
// in a hurry; a count with a reason is an argument they have to beat. `node scripts/old-name-ceiling.mjs
// --explain <path>` prints the reason for one file.
//
// A gate is only real when it refuses a case that skipped it, so --self-check builds a throwaway tree
// that holds one unlisted occurrence and fails the run unless this script refuses it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { measure, repositoryRoot } from './nod-sweep.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const allowlistPath = join(here, 'old-name-allowlist.json');

/** The allowlist as a map from path to the number of occurrences it is allowed. */
export function allowlist() {
  const entries = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  const byPath = new Map();
  for (const entry of entries) {
    if (!entry.path || typeof entry.count !== 'number' || !entry.reason)
      throw new Error(
        `the allowlist entry ${JSON.stringify(entry)} needs a path, a count and a reason`,
      );
    byPath.set(entry.path, entry);
  }
  return byPath;
}

/**
 * What the tree holds against what the allowlist permits.
 *
 * `raised` is a file over its number or absent from the list, which fails the run. `stale` is a listed
 * file that now holds nothing, which does not: it is a batch that landed, and the list catches up.
 */
export function compare(measured, allowed) {
  const counts = new Map();
  /*
   * The allowlist is the record of the decision, not code that ships the name. Counting its own text
   * would make a reason that spells the paths it allows cost occurrences, which pushes writers towards
   * vaguer reasons - backwards, because the reason is the part a person reads. So it never counts
   * against itself.
   */
  const self = relative(repositoryRoot(), allowlistPath).split(sep).join('/');
  for (const { path } of measured.occurrences) {
    if (path === self) continue;
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  const raised = [];
  for (const [path, count] of counts) {
    const entry = allowed.get(path);
    if (!entry) raised.push({ path, count, allowed: 0, why: 'not in the allowlist' });
    else if (count > entry.count)
      raised.push({ path, count, allowed: entry.count, why: 'over its number' });
  }
  const stale = [...allowed.keys()].filter((path) => !counts.has(path));
  // A required entry may not fall. The licence, the attribution and the provenance files are listed so
  // that deleting them fails the build rather than tidying the allowlist: a file that drops to zero is
  // stale for copy, and a hole in the licence for anything marked required.
  const dropped = [...allowed.values()]
    .filter((entry) => entry.required && (counts.get(entry.path) ?? 0) < entry.count)
    .map((entry) => ({
      path: entry.path,
      count: counts.get(entry.path) ?? 0,
      allowed: entry.count,
    }));
  const permitted = [...allowed.values()].reduce((total, entry) => total + entry.count, 0);
  return { raised, stale, dropped, permitted, count: measured.count };
}

/** A throwaway repository holding one occurrence that no allowlist can permit. */
function selfCheck() {
  const root = mkdtempSync(join(tmpdir(), 'ceiling-self-check-'));
  // Assembled rather than written out: this file must not itself hold the old name, or the counter
  // would count the gate as one more thing to rename.
  const sample = 'n8n-io/' + ['n', 'o', 'd'].join('');
  writeFileSync(join(root, 'sample.md'), `see ${sample} for the upstream repository\n`);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });

  const measured = measure({ root });
  const listed = new Map([['sample.md', { path: 'sample.md', count: 1, reason: 'test' }]]);
  const refused = compare(measured, new Map()).raised.length === 1;
  const permitted = compare(measured, listed).raised.length === 0;
  // The second case: a required file that falls below its number. Same tree, the occurrence deleted.
  writeFileSync(join(root, 'sample.md'), 'the upstream repository is named elsewhere\n');
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'second'], {
    cwd: root,
  });
  const emptied = measure({ root });
  const tolerated = compare(emptied, listed).dropped.length === 0;
  const held =
    compare(
      emptied,
      new Map([['sample.md', { path: 'sample.md', count: 1, required: true, reason: 'test' }]]),
    ).dropped.length === 1;
  if (!refused || !permitted || !tolerated || !held) {
    console.error(
      'ceiling: the gate does not refuse an unlisted occurrence, or a required file falling below\n' +
        'its number, so it is not a gate.',
    );
    process.exit(1);
  }
  console.log(
    'ceiling: the gate refuses an unlisted occurrence and a required file falling below its number.',
  );
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-check')) return selfCheck();

  const allowed = allowlist();
  if (args.includes('--explain')) {
    const wanted = args[args.indexOf('--explain') + 1];
    const entry = allowed.get(wanted);
    if (!entry) {
      console.error(`ceiling: ${wanted} is not in the allowlist.`);
      process.exit(1);
    }
    console.log(`${wanted}: ${entry.count} allowed - ${entry.reason}`);
    return;
  }

  const measured = measure({ root: repositoryRoot() });
  const { raised, stale, dropped, permitted, count } = compare(measured, allowed);

  for (const item of dropped)
    console.error(
      `ceiling: ${item.path} is required and holds ${item.count} where it must hold ${item.allowed}.`,
    );
  for (const item of raised)
    console.error(
      `ceiling: ${item.path} holds ${item.count}, ${item.why} (${item.allowed} allowed).`,
    );
  if (stale.length)
    console.log(
      `ceiling: ${stale.length} listed ${stale.length === 1 ? 'file holds' : 'files hold'} nothing now; drop them from the allowlist when convenient.`,
    );
  console.log(
    `ceiling: ${count} occurrences, ${permitted} permitted across ${allowed.size} files.`,
  );

  if (raised.length || dropped.length) {
    console.error(
      'ceiling: the old name may not grow. Rename the occurrence, or add the file to\n' +
        'scripts/old-name-allowlist.json with the reason it has to stay.',
    );
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith('old-name-ceiling.mjs')) main();
