#!/usr/bin/env node
// Does the packaged app carry every file its own code reaches for?
//
// The rule this enforces is the one that cost eight days: `desktop/main/prepare-image.mjs` imports
// `../runtime/prepare-image-core.mjs`, both builders copy only `main` and `preload` from `desktop/`
// into the app tree, and so the packaged child died at its own import with ERR_MODULE_NOT_FOUND,
// exit 1 and nothing said. The app's log could only report "the image process stopped without
// answering (exit 1)", and the private computer never prepared on Windows - in every run, for as
// long as anyone had looked.
//
// The file was not missing from the package. `desktop/runtime/prepare-image-core.mjs` is in
// `engineSourcePaths`, so it ships - at `resources/engine/desktop/runtime/`, while the app's child
// looks in `resources/app/runtime/`. Two trees, one filename, and nothing compared them, which is
// why every inventory said the package was complete. A file that is present and invisible from
// where it is needed is a worse failure than a missing one, because the inventory agrees with you.
//
// An import walk alone would have missed it, because the child is forked by path and never imported:
// `utilityProcess.fork(join(desktopRoot, 'main', 'prepare-image.mjs'))`. So this follows both - every
// relative import from the packaged entry, and every `join(desktopRoot, ...)` reference - and fails
// when one of them lands somewhere the builders do not copy into the app tree.
//
// The copied set is read from the builders themselves rather than typed here, because a list in a
// check is a list that stops being true the first time the build changes shape - which is how the
// same class of defect lands twice.
//
// What it cannot see, and does not pretend to: a module that resolves and then cannot initialise (a
// missing native binding, a data file it expects beside it), and an asset path assembled from pieces
// at runtime. Those are found by running the packaged app, not by reading it.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const desktop = join(root, 'desktop');
const builders = ['desktop/scripts/build-windows.mjs', 'desktop/scripts/build-app.mjs'];
// Written into the app tree by the packager itself, or dev-only, so their absence is not a defect.
const allowed = new Set(['package.json', 'node_modules']);

const copiedFrom = (source) => {
  const into = new Set();
  // Every destination a builder writes into the app tree: join(source, 'X') and join(appSource, 'X').
  for (const [, to] of source.matchAll(/join\(\s*(?:source|appSource)\s*,\s*'([^']+)'\s*\)/g))
    into.add(to);
  // A loop over a literal list copies each entry: `for (const path of ['main', 'preload']) ...
  // join(source, path)`. The destinations are the literals, not the variable.
  for (const [, list] of source.matchAll(/for \(const path of \[([^\]]+)\]\)/g))
    for (const [, name] of list.matchAll(/'([^']+)'/g)) into.add(name);
  return [...into];
};

const copied = [];
for (const builder of builders) {
  const text = readFileSync(join(root, builder), 'utf8');
  copied.push(...copiedFrom(text));
}
if (!copied.includes('main') || !copied.includes('preload')) {
  console.error('No copies were read from the builders, so this check would pass on anything.');
  process.exit(1);
}

const exists = (file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};
const packaged = (file) => relative(desktop, file).split(sep).join('/');
const carried = (file) => {
  const path = packaged(file);
  if (allowed.has(path.split('/')[0])) return true;
  return copied.some((to) => path === to || path.startsWith(`${to}/`));
};

const imports = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;
const byPath =
  /join\(\s*desktopRoot\s*,\s*'([^']+)'(?:\s*,\s*'([^']+)')?(?:\s*,\s*'([^']+)')?\s*\)/g;
const seen = new Set();
const problems = [];

const moduleFile = (base, spec) => {
  const wanted = normalize(join(dirname(base), spec));
  for (const candidate of [wanted, `${wanted}.mjs`, `${wanted}.js`, join(wanted, 'index.mjs')])
    if (exists(candidate)) return candidate;
  return null;
};

function walk(file) {
  if (seen.has(file) || !exists(file)) return;
  seen.add(file);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return; // A binary in the graph is not a module this check can follow.
  }
  const where = relative(root, file).split(sep).join('/');
  for (const [, spec] of text.matchAll(imports)) {
    const found = moduleFile(file, spec);
    if (!found) {
      problems.push(`${where} imports ${spec}, which is not in the repository`);
      continue;
    }
    if (!carried(found))
      problems.push(
        `${where} imports ${spec}, which is ${relative(root, found).split(sep).join('/')} - no builder copies it into the app tree`,
      );
    else walk(found);
  }
  for (const [, first, second, third] of text.matchAll(byPath)) {
    const segments = [first, second, third].filter(Boolean).flatMap((part) => part.split('/'));
    if (allowed.has(segments[0])) continue; // dev-only or written by the packager itself
    const found = join(desktop, ...segments);
    if (!exists(found)) {
      problems.push(`${where} reaches for desktop/${segments.join('/')}, which does not exist`);
      continue;
    }
    if (!carried(found))
      problems.push(
        `${where} reaches for desktop/${segments.join('/')} by path, and no builder copies it into the app tree`,
      );
    else walk(found);
  }
}

walk(join(desktop, 'main', 'main.mjs'));
if (problems.length) {
  console.error('The packaged app does not carry everything its own code reaches for:');
  for (const line of problems) console.error(`  - ${line}`);
  process.exit(1);
}
console.log(
  `The packaged app carries everything it reaches for: ${seen.size} files walked from desktop/main/main.mjs, ${copied.length} copies read from the builders.`,
);
