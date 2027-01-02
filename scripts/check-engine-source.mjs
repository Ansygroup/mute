#!/usr/bin/env node
// Every module a packaged engine imports has to be in the package.
//
// The list in `desktop/scripts/engine-source.mjs` is kept by hand, and it went stale within hours of a
// new import: `desktop/runtime/windows.mjs` began importing `prepare-image-core.mjs`, the module was in
// the repository, and it was not in the package. The packaged app then failed on the first line that
// needed its runtime -
//
//   Local runtime failed. phase=runtime code=ERR_MODULE_NOT_FOUND
//   url=file:///<engine>/desktop/runtime/prepare-image-core.mjs
//
// - and the walk that found it reported a download that never started, because a failure that looks
// like a missing download sends everyone looking in the wrong place.
//
// This reads the graph instead of the list: from every copied module, follow the relative imports it
// makes, and refuse any file that resolves outside the copied set. A bare specifier is a package and
// comes from `node_modules`, so it is not this check's business.
//
// `--root <dir>` reads the lists and the modules from another tree, which is how the gate table proves
// this refuses a missing module rather than asserting that it would.
// `--carried` prints the files the package carries, which is what `check-build-trigger.mjs` compares
// the build workflows' path filters against.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argument = process.argv.indexOf('--root');
const root = resolve(argument === -1 ? join(here, '..') : process.argv[argument + 1]);

/** The imports one file makes, as written, relative ones only. */
function relativeImports(source) {
  const found = [];
  const pattern = /(?:^|[^\w$.])(?:import|export)\s*(?:[^'"]*?\bfrom\s*)?\(?\s*['"](\.[^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) found.push(match[1]);
  return found;
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The copied set, as the paths a module may resolve into. */
function copiedSets(lists) {
  const files = new Set();
  const directories = [];
  for (const path of lists) {
    if (path.endsWith('.mjs')) files.add(path);
    else if (/\.[a-z0-9]+$/i.test(path)) files.add(path);
    else directories.push(`${path.replace(/\/$/, '')}/`);
  }
  return { files, directories };
}

function covered(path, { files, directories }) {
  return files.has(path) || directories.some((directory) => path.startsWith(directory));
}

function importedGraph(entries, sets) {
  const seen = new Set();
  const missing = [];
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!isFile(join(root, file))) continue;
    const source = readFileSync(join(root, file), 'utf8');
    for (const specifier of relativeImports(source)) {
      const target = relative(root, resolve(root, dirname(file), specifier))
        .split(sep)
        .join('/');
      if (covered(target, sets)) {
        if (!seen.has(target)) queue.push(target);
        continue;
      }
      missing.push({ file: target, importedBy: file });
    }
  }
  return { missing, seen };
}

const engineSource = await import(
  pathToFileURL(join(root, 'desktop/scripts/engine-source.mjs')).href
);
const built = new Set(engineSource.engineSourceBuiltPaths ?? []);
let problems = 0;

/*
 * One pass over both platforms' lists together. The question is whether the copied set can resolve
 * every module it reaches, and a module copied for one platform and imported behind a platform guard
 * on another is not a break. Asking the union keeps a guarded import from reporting a problem nobody
 * should act on, which is how a check teaches people to ignore it.
 */
const lists = [
  ...new Set(
    ['darwin', 'win32'].flatMap((platform) => engineSource.engineSourcePathsFor(platform)),
  ),
];
const sets = copiedSets(lists);
const entries = lists.filter((path) => path.endsWith('.mjs'));

for (const entry of entries) {
  if (!isFile(join(root, entry)) && !built.has(entry)) {
    console.error(`engine source: ${entry} is in the list and not in the tree.`);
    problems++;
  }
}

const { missing, seen } = importedGraph(entries, sets);
const reported = new Set();
for (const { file, importedBy } of missing) {
  const key = `${file} <- ${importedBy}`;
  if (reported.has(key)) continue;
  reported.add(key);
  console.error(`engine source: ${importedBy} imports ${file}, which the package does not carry.`);
  console.error(
    `  Add ${file} to desktop/scripts/engine-source.mjs, or import a module that is already copied.`,
  );
  problems++;
}

if (problems) {
  console.error(
    `engine source: ${problems} problem(s). A packaged app that cannot import a module fails at startup,\n` +
      'and the failure looks like a download that never began.',
  );
  process.exit(1);
}
/* `--carried` prints the set instead of the sentence. The build trigger check reads it rather than
 * walking the graph a second time: two walks would be two answers to the same question, and the one
 * that drifted would be the one nobody ran.
 *
 * One write, and no `process.exit`: a write to a pipe is asynchronous, so exiting after the loop
 * dropped the tail of the list whenever this was read by another process - 500 of 546 files, with
 * exit 0, which is a caller passing on a set it never saw. */
if (process.argv.includes('--carried')) {
  process.stdout.write(`${[...seen].sort().join('\n')}\n`);
} else {
  console.log(`engine source: the package carries every module its ${seen.size} files import.`);
}
