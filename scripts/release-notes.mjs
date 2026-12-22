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
import { releaseNotes } from '../.github/scripts/prepare-desktop-release.mjs';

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
const previous =
  option('previous') ||
  (() => {
    try {
      return git(['describe', '--tags', '--abbrev=0', '--match', 'mute-v*', `${source}^`]);
    } catch {
      return null;
    }
  })();
const date = option('date') || new Date().toISOString().slice(0, 10);
const notes = releaseNotes(
  resolve(git(['rev-parse', '--show-toplevel'])),
  version,
  previous,
  source,
  date,
  process.argv.includes('--allow-empty'),
);

if (!process.argv.includes('--write')) {
  process.stdout.write(notes);
  process.exit(0);
}

const text = readFileSync(changelog, 'utf8');
if (new RegExp(`^## ${version} - `, 'm').test(text)) {
  console.error(`${changelog} already has an entry for ${version}.`);
  process.exit(1);
}
const first = text.search(/^## /m);
const head = first === -1 ? text.trimEnd() : text.slice(0, first).trimEnd();
const history = first === -1 ? '' : text.slice(first);
writeFileSync(changelog, `${head}\n\n${notes}${history ? `\n${history}` : ''}`);
console.log(`Wrote the ${version} entry to ${changelog}.`);
