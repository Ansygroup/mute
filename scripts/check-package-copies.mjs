#!/usr/bin/env node
/*
 * Every file the packager copies into the installed app is the file in the checkout.
 *
 * The defect it exists for: `windows-build.yml` compared two hand-named files against their packaged
 * copies - `desktop/main/main.mjs` and `desktop/runtime/assets.mjs` - and nothing else. So a file added
 * to `desktop/main` shipped unverified, and a file the engine list started carrying shipped unverified,
 * which is exactly the shape of the failure that cost a night: the preparation child lived in the app
 * tree while the core it imports shipped in the engine tree, and the packaged app died on its first
 * import with exit 1 and no message. Two names on a list are a check that stops being true the moment
 * somebody adds a third.
 *
 * This walks the copy instead of a list: every module in `desktop/main` and `desktop/preload` is
 * compared with its copy under `resources/app`, and every `desktop/...` path the engine list names is
 * compared with its copy under `resources/engine`. It runs on the built app, so a stale copy fails the
 * build in a second rather than a walk failing in seven minutes.
 *
 * Usage: node scripts/check-package-copies.mjs --application <the built app's root> [--root <checkout>]
 * Exit 0 when every copy matches, 1 when one is missing or different, 2 when the app or the engine list
 * could not be read - which is a refusal, not a pass.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};
const root = resolve(argument('root') ?? join(here, '..'));
const application = argument('application');

const refuse = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};

if (!application) refuse('no --application was given, so there is no installed tree to compare', 2);
const resources = join(resolve(application), 'resources');
try {
  if (!statSync(resources).isDirectory()) throw new Error('not a directory');
} catch (cause) {
  refuse(`the built app has no resources directory at ${resources} (${cause.message})`, 2);
}

const sha256 = (path) => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
};

/* The engine list is read the way the build reads it, so a path added there is a path checked here. */
let engineSource;
try {
  engineSource = await import(pathToFileURL(join(root, 'desktop/scripts/engine-source.mjs')).href);
} catch (cause) {
  refuse(`the engine source list could not be read (${cause.message})`, 2);
}
const enginePaths = new Set(
  ['darwin', 'win32'].flatMap((platform) => engineSource.engineSourcePathsFor(platform)),
);
const engineFiles = [...enginePaths].filter((path) => /\.[a-z0-9]+$/i.test(path));
if (!engineFiles.length)
  refuse('the engine list names no files, so this check would pass on nothing', 2);

/* A directory that cannot be read is a refusal, not an empty list. This used to swallow the error and
 * return nothing, so a renamed or missing `desktop/main` quietly dropped every module from the
 * comparison and the check still printed "all N files match" - on a package it had not looked at. A
 * check that passes because it saw nothing is the defect this file exists to catch. */
const modules = (directory) => {
  let names;
  try {
    names = readdirSync(join(root, directory));
  } catch (cause) {
    refuse(
      `the checkout has no ${directory} to compare (${cause.message}), so this check would pass on a package it never looked at`,
      2,
    );
  }
  /*
   * Every file the packager copies, not every file with one extension. The build copies `main` and
   * `preload` wholesale (`build-app.mjs:134`, `build-windows.mjs:66`), so the set to compare is the
   * set on disk - and keying it on `.mjs` made the check refuse a directory that is entirely
   * correct: `desktop/preload` holds `engine.cjs` and `index.cjs` and no `.mjs` at all, so every
   * packaged Windows build exited 2 with "carries no .mjs file" and the tag build and the voice
   * evidence both failed on a check that was looking for the wrong thing. The guard is still the
   * guard - a directory with nothing in it is still a refusal - it is keyed on the files that are
   * actually copied now.
   */
  const found = names.filter((name) => {
    try {
      return statSync(join(root, directory, name)).isFile();
    } catch {
      return false;
    }
  });
  if (!found.length)
    refuse(
      `${directory} carries no files at all, so there is nothing there to compare and this check would pass on nothing`,
      2,
    );
  return found.map((name) => `${directory}/${name}`);
};

/* What the packager copies wholesale into the app, and where the engine list's own files land. */
const pairs = [
  ...modules('desktop/main').map((path) => ({
    path,
    packaged: `app/${path.slice('desktop/'.length)}`,
  })),
  ...modules('desktop/preload').map((path) => ({
    path,
    packaged: `app/${path.slice('desktop/'.length)}`,
  })),
  ...engineFiles
    .filter((path) => path.startsWith('desktop/'))
    .map((path) => ({ path, packaged: `engine/${path}` })),
];
if (!pairs.length)
  refuse('the checkout has no modules to compare, so this is not the tree it was written for', 2);

const problems = [];
for (const { path, packaged } of pairs) {
  const source = sha256(join(root, path));
  if (!source) {
    problems.push(`${path} is named for the package and is not in the checkout`);
    continue;
  }
  const copy = sha256(join(resources, packaged));
  if (!copy) {
    problems.push(
      `resources/${packaged} is missing from the built app, so ${path} was never copied`,
    );
    continue;
  }
  if (copy !== source) problems.push(`resources/${packaged} is not ${path} (the copy is stale)`);
}

if (problems.length) {
  for (const problem of problems) console.error(`NO  ${problem}`);
  refuse(
    `${problems.length} of ${pairs.length} packaged files do not match the checkout, so the app would ship something nobody built`,
  );
}
console.log(
  `package copies: all ${pairs.length} files the packager copies match the checkout (${relative(root, resources) || resources}).`,
);
