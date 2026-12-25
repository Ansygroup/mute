#!/usr/bin/env node
// The old name's count is a ceiling now, and a ceiling is only a number if its rule is written down.
//
// Two honest counts of the same repository can differ by thousands and both be right about what they
// measured. That is why this file exists: the rule lives here, in one place, and every ceiling and
// report calls this script instead of deriving its own.
//
// The rule, in full:
//
//   1. Scope. Every file git tracks, from `git ls-files` at the repository root. Nothing untracked,
//      nothing ignored, nothing outside the repository.
//   2. Binary skip. A file whose first 8,000 bytes contain a NUL byte is skipped. A match inside an
//      MP4 or a PNG is bytes that happen to decode as letters, not a name anyone reads, and it moves
//      whenever the media is re-encoded. On the tree this was written against the skip is worth 21
//      matches across the demo videos and one landing image.
//   3. Counting. Occurrences, not lines and not files. A line that says the old name twice counts
//      twice, and a file with one match counts one. The count is the length of the occurrence list,
//      so the total and the list can never disagree.
//   4. What counts as the old name:
//        n8n-io/nod          the upstream repository, in links, remotes and references
//        nod.n8n.io          the upstream site
//        io.n8n.nod          the upstream bundle identifier and namespace
//        NOD_[A-Za-z0-9_]+   an action name; these are keyed by stored approvals and a standing
//                            grant, so they are counted apart and never move
//        the word nod        any capitalization, as a whole word
//   5. Categories, which partition the count by construction:
//        required       occurrences in requiredFiles, the six files that must keep the old name
//                       (the upstream changelog and notices, the provenance files, the README)
//        action names   occurrences of an uppercase NOD_ identifier anywhere else
//        movable        everything else: copy, links, paths and identifiers that can change
//
// What this rule does not see, and why it is left alone: a camelCase or lowercase-prefixed
// identifier (nodHome, isNod) has no word boundary after "nod", so it is not counted. A lowercase
// nod_something is counted, but as movable rather than as an action name, because the stored keys
// are uppercase. Widening the pattern raises the number. That is a change to the rule, not a
// cleanup, and it should be made once, deliberately, by whoever owns the ceiling.
//
// Two files are not counted: this one and its test, both listed in ruleFiles. The pattern has to
// contain the old name and the prose has to name what it counts, so a counter that counted itself
// would add its own rule to the total, and every edit to a comment here would move the ceiling.
// Their matches are the rule, not uses of the old name. Do not rename them either: the test pins the
// pattern, and a rename would make the ceiling count nothing while it still passed.
//
// A substring count of the old name gives 11,881 on this tree, because it counts Node.js, which is a
// different product and not a rename. Do not try to reconcile this number with a count taken by a
// different rule: they answer different questions, and treating the gap as a discrepancy is how a
// ceiling gets set from the wrong tree.
//
// Determinism: the same tree always gives the same answer. Files come back from git in a stable
// order, the numbers are counts, and every list this prints is sorted before it is printed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The whole rule, as one expression. Case-insensitive: the old name was written in every case. */
const oldNameSource = String.raw`n8n-io/nod|nod\.n8n\.io|io\.n8n\.nod|\bNOD_[A-Za-z0-9_]+|\b[Nn][Oo][Dd]\b`;

/** An action name on its own, uppercase as written, so the frozen ones are counted apart. */
export const actionNameSource = String.raw`\bNOD_[A-Za-z0-9_]+`;

/** The files that must keep the old name: upstream's changelog and notices, and our provenance. */
/** The files that implement the rule. Their matches are the rule itself, so they are not counted. */
export const ruleFiles = ['scripts/nod-sweep.mjs', 'tests/nod-sweep.test.ts'];

/** The files that must keep the old name: upstream's changelog and notices, and our provenance. */
export const requiredFiles = [
  'README.md',
  'THIRD-PARTY-NOTICES.md',
  'UPSTREAM.md',
  'desktop/CHANGELOG.md',
  'docs/upstream-sync.md',
  'docs/upstream.md',
];

/*
 * The occurrences that are kept on purpose, and are not old-name occurrences at all.
 *
 * `nod-postgres-<identity>` is the Postgres volume name. It is left literally as it was so an
 * existing install finds the database it already has: renaming it would mount a volume that does not
 * exist, docker would create it empty, and Mute would open on a fresh database with no error and no
 * crash. The owner's history is the cost, so the name stays - which means it is not something a
 * rename batch should be measured against, and the ceiling must not be propped up by it.
 *
 * Each literal is masked with the same number of characters before counting, so line and column
 * positions in everything else are unchanged.
 */
export const keptLiterals = ['nod-postgres-'];

const binarySniffBytes = 8000;

/** Every match of `source` in `text`, counted left to right without overlaps. */
export function count(text, source = oldNameSource, flags = 'gi') {
  return [...text.matchAll(new RegExp(source, flags))].length;
}

/** The byte offset where each line starts, so a match offset becomes a line number. */
function lineStarts(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1)
    if (text[index] === '\n') starts.push(index + 1);
  return starts;
}

/** The 1-based line holding `offset`. */
function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** The repository root, so the answer does not depend on which directory the command ran in. */
export function repositoryRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
}

/** Every file git tracks, relative to the root, in git's own stable order. */
export function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
}

/**
 * The count, the occurrences behind it, and the breakdown, for one tree.
 *
 * `depth` controls the directory split: 1 for top-level directories, 2 for one level further in.
 * Every occurrence carries its category, and the categories are what the totals are computed from,
 * so the parts always add up to the whole.
 */
export function measure({ root = repositoryRoot(), depth = 2 } = {}) {
  const occurrences = [];
  const directories = new Map();
  const files = trackedFiles(root);
  if (files.length === 0) throw new Error(`no tracked files under ${root}`);

  const actionAt = new RegExp(actionNameSource, 'y');

  for (const file of files) {
    if (ruleFiles.includes(file)) continue;
    const bytes = readFileSync(join(root, file));
    if (bytes.subarray(0, binarySniffBytes).includes(0)) continue;
    const text = bytes.toString('latin1');
    if (!text.includes('n') && !text.includes('N')) continue;

    const starts = lineStarts(text);
    let found = 0;
    const scrubbed = keptLiterals.reduce(
      (held, literal) => held.split(literal).join('#'.repeat(literal.length)),
      text,
    );
    for (const match of scrubbed.matchAll(new RegExp(oldNameSource, 'gi'))) {
      actionAt.lastIndex = match.index;
      const category = requiredFiles.includes(file)
        ? 'required'
        : actionAt.test(text)
          ? 'action'
          : 'movable';
      occurrences.push({ path: file, line: lineAt(starts, match.index), category });
      found += 1;
    }
    if (found === 0) continue;

    const directory = file.split('/').slice(0, -1).slice(0, depth).join('/') || '.';
    const entry = directories.get(directory) ?? { path: directory, occurrences: 0, files: 0 };
    entry.occurrences += found;
    entry.files += 1;
    directories.set(directory, entry);
  }

  const byDirectory = [...directories.values()].sort(
    (a, b) => b.occurrences - a.occurrences || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  const tally = (category) => occurrences.filter((entry) => entry.category === category).length;

  return {
    count: occurrences.length,
    files: byDirectory.reduce((total, entry) => total + entry.files, 0),
    required: tally('required'),
    actionNames: tally('action'),
    movable: tally('movable'),
    occurrences,
    byDirectory,
  };
}

const usage = `Counts how much of the old name is left, by one rule.

  node scripts/nod-sweep.mjs                    the number and a one-line summary
  node scripts/nod-sweep.mjs --json             {"count": n, "occurrences": [{"path", "line"}]}
  node scripts/nod-sweep.mjs --breakdown        required, action names and movable
  node scripts/nod-sweep.mjs --by-directory     the directory split
  node scripts/nod-sweep.mjs --rule             the rule, as written in this file

Options:
  --depth N   directory split depth, 1 for top level (default 2)

The count is the length of the occurrence list, so the total and the list cannot disagree.`;

function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(name);
  const value = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : Number(args[index + 1]);
  };

  if (flag('--help') || flag('-h')) {
    console.log(usage);
    return;
  }
  if (flag('--rule')) {
    const file = readFileSync(new URL(import.meta.url), 'utf8');
    const start = file.indexOf('// The rule, in full:');
    const end = file.indexOf('// Determinism:');
    console.log(
      file
        .slice(start, end)
        .replace(/^\/\/ ?/gm, '')
        .trimEnd(),
    );
    return;
  }

  const measured = measure({ depth: value('--depth', 2) });

  if (flag('--json')) {
    console.log(
      JSON.stringify({
        count: measured.count,
        occurrences: measured.occurrences.map(({ path, line }) => ({ path, line })),
      }),
    );
    return;
  }

  console.log(String(measured.count));
  if (flag('--breakdown') || flag('--by-directory')) {
    if (flag('--breakdown')) {
      console.log(`  required      ${measured.required}`);
      console.log(`  action names  ${measured.actionNames}`);
      console.log(`  movable       ${measured.movable}`);
    }
    if (flag('--by-directory')) {
      for (const entry of measured.byDirectory) {
        console.log(`  ${String(entry.occurrences).padStart(6)}  ${entry.path}`);
      }
    }
    return;
  }
  console.log(
    `  in ${measured.files} files: required ${measured.required}, action names ${measured.actionNames}, movable ${measured.movable}`,
  );
}

// Imported by the gates beside it, which print their own report; printing this one on import would
// put the counter's numbers in the middle of every report that reads them.
if (process.argv[1]?.endsWith('nod-sweep.mjs')) {
  try {
    main();
  } catch (error) {
    // A counter that fails quietly is worse than no counter: a broken run must never read as zero.
    console.error(`nod-sweep: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
