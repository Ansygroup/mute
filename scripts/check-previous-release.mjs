#!/usr/bin/env node
/*
 * The version the release entry measures itself against.
 *
 * The defect it exists for: the baseline used to be "the highest tag below this one", and a tag is
 * not a release. 0.10.29 was published and never promoted, so the entry for 0.10.33 described a tree
 * nobody was running. Every release now starts as a prerelease, so the baseline has to be asked of
 * the releases - a promoted one, never a draft, never a prerelease.
 *
 * The second defect, and the reason this is a program and not an `awk` line in a workflow: the read
 * and the answer were the same pipeline. A `gh api` that failed, or a page that came back short,
 * produced an empty list, and an empty list is indistinguishable from "there is no promoted release"
 * in the sentence that followed. So a broken read was reported as a missing release, and a short read
 * silently picked a baseline from the pages that did arrive. Here the read is the caller's to prove,
 * and this program only answers the question it was handed: it refuses (exit 2) when it cannot read
 * what it was given, and says so in words that cannot be mistaken for "there is none".
 *
 * Usage:
 *   node scripts/check-previous-release.mjs --version <x.y.z> --releases <json>
 *     <json> is the API's release list: `[...]`, or `[[...],[...]]` as `gh api --paginate --slurp`
 *     writes it.
 * Exit 0 and print the version with no `mute-v` prefix when one is found;
 * exit 1 when there is genuinely no promoted release below this one;
 * exit 2 when an input could not be read or is not the shape it has to be - a refusal, not a pass.
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const refuse = (message, code = 2) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};

const version = String(flag('version') ?? '');
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  refuse(
    `${version || '(nothing)'} is not a version (X.Y.Z), so there is nothing to compare against`,
  );

const path = flag('releases');
if (!path) refuse('no --releases file was given, so the released versions are unknown');

let parsed;
try {
  parsed = JSON.parse(readFileSync(String(path), 'utf8'));
} catch (cause) {
  refuse(`the release list at ${path} could not be read (${cause.message})`);
}
if (!Array.isArray(parsed))
  refuse(`the release list at ${path} is not an array, so it is not the API's answer`);

/* `gh api --paginate --slurp` gives an array of pages. Flattening here rather than in the workflow
 * keeps the workflow from being the place where the shape is guessed. */
const releases = parsed.flat();
for (const release of releases)
  if (!release || typeof release !== 'object' || typeof release.tag_name !== 'string')
    refuse(
      `the release list at ${path} has an entry that is not a release, so it is not the API's answer`,
    );

const VERSION = /^mute-v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/;
const promoted = [];
for (const release of releases) {
  if (release.draft !== false || release.prerelease !== false) continue;
  const match = VERSION.exec(release.tag_name);
  /* A promoted release whose tag is not a version cannot be ranked against one that is, and guessing
   * where it belongs is how an entry ends up measuring itself against something that is not a release
   * of this product. */
  if (!match)
    refuse(
      `the promoted release ${release.tag_name} is not a version (mute-vX.Y.Z), so it cannot be ranked and the entry's baseline is unknown`,
    );
  promoted.push(match[1]);
}

const rank = (value) => value.split('.').map(Number);
const below = promoted
  .filter((candidate) => {
    const [a, b] = [rank(candidate), rank(version)];
    for (let index = 0; index < 3; index += 1)
      if (a[index] !== b[index]) return a[index] < b[index];
    return false;
  })
  .sort((left, right) => {
    const [a, b] = [rank(left), rank(right)];
    for (let index = 0; index < 3; index += 1)
      if (a[index] !== b[index]) return a[index] - b[index];
    return 0;
  });

if (!below.length)
  refuse(
    `no promoted release below ${version}, so an entry for it would cover the whole history. Promote a release first, or pass --previous with the reason written down`,
    1,
  );
console.log(below.at(-1));
