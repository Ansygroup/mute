#!/usr/bin/env node
// Print one desktop release's changelog entry: the merged pull requests and commits between the
// Previous mute-v* tag and this source, grouped the way desktop/CHANGELOG.md groups them.
// The release workflow runs it on a tag push, so the notes come from history and not from a
// Hand-written body. Run it by hand to write the same entry into the changelog.
// Usage: node scripts/release-notes.mjs --version 0.10.25 [--source <sha>] [--previous <tag>]
// With --date YYYY-MM-DD, --write and --allow-empty as options.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFullHistory,
  previousRelease,
  releaseNotes,
} from '../.github/scripts/prepare-desktop-release.mjs';

const changelog = 'desktop/CHANGELOG.md';

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const version = option('version');
if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  console.error('Pass --version X.Y.Z.');
  process.exit(1);
}

const source = option('source') || git(['rev-parse', 'HEAD']);

// The shape of the history is checked before anything is read from it: a shallow clone answers every
// question with a smaller number and no error, and that is how a range of 54 commits became a
// confident one-item entry on 2026-12-25.
try {
  assertFullHistory(resolve(git(['rev-parse', '--show-toplevel'])));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

// The previous release is the highest released version below this one, not the nearest tag in this
// tree's history. `git describe` answers the second question and it was wrong in both directions: in
// a shallow clone it found nothing and the entry was written from one commit, and on a release branch
// cut from main it would have named 0.10.27 for a 0.10.29 release, because 0.10.28's commit was never
// merged to main. The rule lives in the module so the generator and the check cannot disagree, and the
// answer is printed so the next person can disagree with it.
//
// The trap, measured on the 0.10.30 cut: "the highest released version below this one" stops meaning
// "what the reader has" the moment anything is published as a pre-release. 0.10.29 was published,
// never promoted, and could not be installed by an updater as anything but a pre-release, so the rule
// picked it and the entry would have described a tree nobody was running - two commits against the
// 401 a reader actually came from. That cut was given `--previous mute-v0.10.28` by hand. Before
// trusting the rule again, ask whether the tag it names was ever latest, not whether its version is
// the highest: those are the same question only while every release is promoted.
const previous =
  option('previous') ??
  (() => {
    const root = resolve(git(['rev-parse', '--show-toplevel']));
    const chosen = previousRelease(root, version);
    if (!chosen) {
      console.error(
        `No released version is below ${version}, so this entry covers the whole history.`,
      );
      return null;
    }
    console.error(
      `release-notes: previous tag ${chosen}, the highest released version below ${version}.`,
    );
    return chosen;
  })();

const date = option('date') || new Date().toISOString().slice(0, 10);
let notes;
try {
  notes = releaseNotes(
    resolve(git(['rev-parse', '--show-toplevel'])),
    version,
    previous,
    source,
    date,
    process.argv.includes('--allow-empty'),
  );
} catch (error) {
  // A refusal is one sentence, not a stack: this is run by a person and by the release workflow, and
  // both read the sentence.
  console.error(error.message);
  process.exit(1);
}

if (!process.argv.includes('--write')) {
  process.stdout.write(notes);
  process.exit(0);
}

const text = readFileSync(changelog, 'utf8');
const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
if (new RegExp(`^## ${escapedVersion} - `, 'm').test(text)) {
  console.error(`${changelog} already has an entry for ${version}.`);
  process.exit(1);
}
const first = text.search(/^## /m);
const head = first === -1 ? text.trimEnd() : text.slice(0, first).trimEnd();
const history = first === -1 ? '' : text.slice(first);
writeFileSync(changelog, `${head}\n\n${notes}${history ? `\n${history}` : ''}`);
console.log(`Wrote the ${version} entry to ${changelog}.`);
