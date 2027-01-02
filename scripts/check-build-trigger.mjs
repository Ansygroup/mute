#!/usr/bin/env node
/*
 * Every file the Windows package carries has to be able to start a packaged build.
 *
 * The defect it exists for: #1866 changed `desktop/main/*`, which the packager copies wholesale into
 * the installer, and `windows-build.yml`'s `pull_request` paths did not list it. So the change reached
 * the package and no packaged build ever ran on it - the same shape as the installer check whose own
 * file was outside the filter, and the same shape as the engine list that went stale within hours of a
 * new import. A hand-kept list of directories is a list that stops being true the first time someone
 * adds a directory, and the cost of it being wrong is a release built from something nobody built.
 *
 * GitHub decides a workflow's trigger from a literal list in the YAML, so the list cannot be computed
 * when it is needed. This makes the list prove itself instead: it derives the carried set from the
 * graph `check-engine-source.mjs` walks (which is the answer to "what does the package carry"), adds
 * the directories the packager copies wholesale and the files it names, and refuses when the
 * workflow's filter does not cover one of them.
 *
 * What it does not cover: it says nothing about whether a covered change is *tested* by the build, and
 * it cannot see a file added to a copied directory after this runs - the next pull request runs it
 * again, which is the point. A file the packager starts carrying without this check's two parsers
 * knowing (a new wholesale directory, a new named file) is a refusal, not a silent pass: both parsers
 * fail closed when they cannot find what they read.
 *
 * Usage: node scripts/check-build-trigger.mjs [--root <dir>]
 * Exit 0 when the filter covers every carried file, 1 when it does not, 2 when an input could not be
 * read - which is a refusal, not a pass.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argument = process.argv.indexOf('--root');
const root = resolve(argument === -1 ? join(here, '..') : process.argv[argument + 1]);
const workflow = '.github/workflows/windows-build.yml';

const refuse = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};

const read = (path, what) => {
  try {
    return readFileSync(join(root, path), 'utf8');
  } catch (cause) {
    refuse(`${what} could not be read at ${path} (${cause.message})`, 2);
  }
};

/* The carried set, from the check that already walks the graph. Asking it rather than walking the
 * graph again keeps one answer to "what does the package carry" - two walks would drift, and the one
 * that drifted would be the one nobody ran. */
let carried;
try {
  carried = execFileSync(
    process.execPath,
    [join(here, 'check-engine-source.mjs'), '--carried', '--root', root],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
} catch (cause) {
  refuse(
    `the engine-source graph could not be read, so the carried set is unknown (${
      String(cause.stderr || cause.message)
        .trim()
        .split('\n')[0]
    })`,
    2,
  );
}
if (!carried.length)
  refuse('the engine-source graph named no carried files, so this check would pass on nothing', 2);

/* The directories the packager copies wholesale. `build-windows.mjs` copies `desktop/<name>` for each
 * name in this array, so a file added under one of them is carried whether or not anything imports it.
 * Failing closed here matters: a refactor of that line would otherwise leave this check reading a set
 * that no longer describes the package. */
const packager = read('desktop/scripts/build-windows.mjs', 'the Windows packager');
const wholesale = /for \(const path of \[([^\]]+)\]\)/.exec(packager);
if (!wholesale)
  refuse(
    'desktop/scripts/build-windows.mjs no longer has a `for (const path of [...])` loop, so this check cannot see which directories the package copies wholesale',
    2,
  );
const wholesalePaths = [...wholesale[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]);
if (!wholesalePaths.length)
  refuse(
    'the packager copies no directory wholesale, which is not the shape this check was written for',
    2,
  );

/* The files the packager names one at a time. The icon is the one that is not a module and would
 * otherwise be invisible to the graph. */
const named = [...packager.matchAll(/join\(root, '(desktop\/[^']+)'\)/g)]
  .map((match) => match[1])
  .filter((path) => !path.startsWith('desktop/node_modules/'));
if (!named.length)
  refuse(
    'desktop/scripts/build-windows.mjs names no file under desktop/ for the package, so this check cannot see what it copies by name',
    2,
  );

/* The filter, from the workflow that has to run. */
const yaml = read(workflow, 'the Windows workflow');
const pathsBlock = /^ {2}pull_request:\n((?: {4}.*\n| {6}.*\n|\n)+)/m.exec(yaml);
if (!pathsBlock)
  refuse(`${workflow} has no pull_request block, so nothing here can start a build`, 2);
const filters = [...pathsBlock[1].matchAll(/^\s+- '([^']+)'\s*$/gm)].map((match) => match[1]);
if (!filters.length)
  refuse(
    `${workflow}'s pull_request block lists no paths, so a filter it does not have cannot cover anything`,
    2,
  );

/* GitHub's globs, as far as this filter uses them: `**` crosses directories, `*` and `?` do not. */
const glob = (pattern) => {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const body = escaped.replaceAll('**', '\u0000').replaceAll('*', '[^/]*').replaceAll('?', '[^/]');
  return new RegExp(`^${body.replaceAll('\u0000', '.*')}$`);
};
const matchers = filters.map(glob);
const covered = (path) => matchers.some((matcher) => matcher.test(path));

const files = new Set(carried);
// The directory itself is added, so an empty one is still covered.
for (const directory of wholesalePaths) files.add(`desktop/${directory}/`);
for (const path of named) files.add(path);

const uncovered = [...files].filter((path) => !covered(path));
if (uncovered.length) {
  /* One line per directory, because the fix is per directory: a person reading this has to add a
   * pattern, not thirty. */
  /* Grouped by the first two segments, because that is the granularity of the fix: `src/**`,
   * `desktop/main/**`. A line per subdirectory would be forty lines and the same one edit. */
  const groups = new Map();
  for (const path of uncovered.sort()) {
    const segments = path.replace(/\/$/, '').split('/');
    const key = `${segments.slice(0, 2).join('/')}/`;
    const group = groups.get(key) ?? [];
    group.push(path);
    groups.set(key, group);
  }
  console.error(
    `REFUSED: ${uncovered.length} file(s) the Windows package carries are outside ${workflow}'s pull_request paths, so a change to them reaches the installer with no packaged build:`,
  );
  for (const [directory, members] of [...groups].sort(
    (left, right) => right[1].length - left[1].length,
  )) {
    const files = members.filter((path) => !path.endsWith('/'));
    const example = files[0];
    const count = files.length;
    console.error(
      `  ${directory} - ${count} file(s)${example ? `, e.g. ${example}` : ', the directory itself'}`,
    );
  }
  console.error(
    `\nAdd the directories above to ${workflow}, or the next change like #1866 lands unbuilt.`,
  );
  process.exit(1);
}

console.log(
  `build trigger: ${workflow}'s pull_request paths cover all ${files.size} files the Windows package carries, across ${filters.length} path(s).`,
);
