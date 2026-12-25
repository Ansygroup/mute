#!/usr/bin/env node
// The old name's second shape: an escape that renders as whitespace in front of it.
//
// `scripts/old-name-ceiling.mjs` counts the word where the source gives it a word boundary. A string
// that opens with an escaped newline gives it none: in a source line reading '\nNod is starting' the
// character before the word is the n of the escape, so the ceiling cannot see the occurrence at all,
// while the person reading the output sees the old name as the first word of a line. That is how the
// first line a self-host install printed kept the old name through the whole rename; it was fixed in
// scripts/start.mjs on 2026-12-23.
//
// This gate counts that shape on its own list, so a rule that widens the ceiling is not folded into a
// number someone has already quoted. The shape is exactly an escape (\n, \t or \r) immediately before
// the word: any other character in front of it either gives the ceiling a boundary to see, or is a
// letter that keeps the word inside another one.
//
// What it cannot see, and what no static scan can: a name assembled at run time from data, such as an
// environment variable, a config file, a release manifest or a database row.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { repositoryRoot, trackedFiles } from './nod-sweep.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const allowlistPath = join(here, 'old-name-escaped-allowlist.json');

/** The shape, as one expression: an escaped whitespace, then the word, ending where a word ends. */
export const escapedSource = String.raw`(?:\\n|\\t|\\r)[Nn][Oo][Dd](?![A-Za-z0-9_])`;

/**
 * This file and its test hold the rule, so their own matches are not uses of the old name. The
 * ceiling's test is here too: its fixture is the other gate's proof, not a use of the name.
 */
export const ruleFiles = [
  'scripts/old-name-escaped.mjs',
  'tests/old-name-escaped.test.ts',
  'tests/nod-sweep.test.ts',
];

const binarySniffBytes = 8000;

/** How many occurrences of the shape one string holds. */
export function escaped(text) {
  return [...text.matchAll(new RegExp(escapedSource, 'g'))].length;
}

/** The allowlist as a map from path to the number of occurrences it may hold, with its reason. */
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

/** Every occurrence in the tree, with its path and line, read the way the counter reads a tree. */
export function scan({ root = repositoryRoot() } = {}) {
  const occurrences = [];
  for (const path of trackedFiles(root)) {
    if (ruleFiles.includes(path)) continue;
    const bytes = readFileSync(join(root, path));
    if (bytes.subarray(0, binarySniffBytes).includes(0)) continue;
    const text = bytes.toString('latin1');
    for (const match of text.matchAll(new RegExp(escapedSource, 'g')))
      occurrences.push({ path, line: text.slice(0, match.index).split('\n').length });
  }
  return { occurrences, count: occurrences.length };
}

/**
 * What the tree holds against what the allowlist permits. `raised` is a file over its number or
 * absent from the list, which fails the run; a listed file that now holds nothing is `stale`, which
 * only gets reported, so a batch of renames lands without a hand edit.
 */
export function compare(measured, allowed) {
  const counts = new Map();
  for (const { path } of measured.occurrences) counts.set(path, (counts.get(path) ?? 0) + 1);
  const raised = [];
  for (const [path, count] of counts) {
    const entry = allowed.get(path);
    if (!entry) raised.push({ path, count, allowed: 0, why: 'not in the allowlist' });
    else if (count > entry.count)
      raised.push({ path, count, allowed: entry.count, why: 'over its number' });
  }
  const stale = [...allowed.keys()].filter((path) => !counts.has(path));
  const permitted = [...allowed.values()].reduce((total, entry) => total + entry.count, 0);
  return { raised, stale, permitted, count: measured.count };
}

/** A throwaway repository holding one occurrence no allowlist can permit. */
function selfCheck() {
  const root = mkdtempSync(join(tmpdir(), 'escaped-self-check-'));
  // Assembled rather than written out, so this file does not hold the shape it counts.
  const sample = `'\\n${['N', 'o', 'd'].join('')} is starting'`;
  writeFileSync(join(root, 'sample.mjs'), `console.log(${sample});\n`);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });

  const measured = scan({ root });
  const refused = compare(measured, new Map()).raised.length === 1;
  const permitted =
    compare(measured, new Map([['sample.mjs', { path: 'sample.mjs', count: 1, reason: 'test' }]]))
      .raised.length === 0;
  writeFileSync(join(root, 'sample.mjs'), "console.log('nothing to see');\n");
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'second'], {
    cwd: root,
  });
  const emptied = scan({ root });
  const tolerated =
    compare(emptied, new Map([['sample.mjs', { path: 'sample.mjs', count: 1, reason: 'test' }]]))
      .stale.length === 1;
  if (!refused || !permitted || !tolerated) {
    console.error('escaped: the gate does not refuse an unlisted occurrence, so it is not a gate.');
    process.exit(1);
  }
  console.log('escaped: the gate refuses an unlisted occurrence and tolerates a fall.');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-check')) return selfCheck();

  const allowed = allowlist();
  if (args.includes('--explain')) {
    const wanted = args[args.indexOf('--explain') + 1];
    const entry = allowed.get(wanted);
    if (!entry) {
      console.error(`escaped: ${wanted} is not in the allowlist.`);
      process.exit(1);
    }
    console.log(`${wanted}: ${entry.count} allowed - ${entry.reason}`);
    return;
  }

  const measured = scan();
  const { raised, stale, permitted, count } = compare(measured, allowed);
  for (const item of raised)
    console.error(
      `escaped: ${item.path} holds ${item.count}, ${item.why} (${item.allowed} allowed).`,
    );
  if (stale.length)
    console.log(
      `escaped: ${stale.length} listed ${stale.length === 1 ? 'file holds' : 'files hold'} nothing now; drop them from the allowlist when convenient.`,
    );
  console.log(
    `escaped: ${count} occurrences, ${permitted} permitted across ${allowed.size} files.`,
  );
  if (raised.length) {
    console.error(
      'escaped: the old name may not grow here either. Rename the occurrence, or add the file to\n' +
        'scripts/old-name-escaped-allowlist.json with the reason it has to stay.',
    );
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith('old-name-escaped.mjs')) main();
