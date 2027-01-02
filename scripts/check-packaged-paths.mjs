#!/usr/bin/env node
/*
 * A module that loads can still die on the file it expects beside it.
 *
 * `check-package-copies.mjs` compares bytes, and the module walker follows imports and fork paths. Neither
 * opens the question this check answers: the app computes paths at runtime - `join(desktopRoot, 'ui',
 * 'index.html')`, `join(engineRoot, 'src/shared/app-pages.json')` - and a missing one of those is not a
 * module-not-found at load, it is a throw on the first line of `main.mjs` or a window that opens blank.
 *
 * It resolves the path literals the packaged code builds from a root it can identify, and requires each
 * one to exist in the installed tree. It says how many it could not resolve rather than counting them as
 * passes: a check that cannot tell is not a check that passed.
 *
 * Usage: node scripts/check-packaged-paths.mjs --application <installed app root> [--root <checkout>]
 * Exit 0 when every resolved path exists, 1 when one is missing, 2 when the tree or a root cannot be read.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const refuse = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};

const application = argument('application');
if (!application) refuse('no --application was given, so there is no installed tree to read', 2);

const resources = [
  join(resolve(application), 'resources'),
  join(resolve(application), 'Contents', 'Resources'),
].find((candidate) => {
  try {
    return statSync(candidate).isDirectory();
  } catch {
    return false;
  }
});
if (!resources) refuse(`the built app has no resources directory under ${resolve(application)}`, 2);

const appRoot = join(resources, 'app');
const engineRoot = join(resources, 'engine');
const exists = (path) => {
  try {
    return statSync(path).isDirectory() ? 'directory' : 'file';
  } catch {
    return null;
  }
};
if (!exists(appRoot)) refuse(`the built app has no app directory at ${appRoot}`, 2);
const enginePresent = Boolean(exists(engineRoot));

const modules = (directory) => {
  const found = [];
  const walk = (from) => {
    let entries;
    try {
      entries = readdirSync(from, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(from, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:mjs|cjs)$/.test(entry.name)) found.push(path);
    }
  };
  walk(directory);
  return found;
};

/* `const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')` - the app tree. */
const APP_ROOT =
  /const\s+([A-Za-z_$][\w$]*)\s*=\s*resolve\(\s*dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)\s*,\s*'\.\.'\s*\)/;
/* `const engineRoot = app.isPackaged ? join(process.resourcesPath, 'engine') : ...` - the engine tree. */
const ENGINE_ROOT =
  /const\s+([A-Za-z_$][\w$]*)\s*=\s*app\.isPackaged\s*\?\s*join\(\s*process\.resourcesPath\s*,\s*'engine'\s*\)/;

/** Every `join(` in the file, with its argument list split at the top level. */
function calls(source) {
  const found = [];
  for (
    let index = source.indexOf('join(');
    index !== -1;
    index = source.indexOf('join(', index + 1)
  ) {
    if (index > 0 && /[\w$.]/.test(source[index - 1])) continue;
    let depth = 0;
    let end = index + 4;
    for (; end < source.length; end += 1) {
      if (source[end] === '(') depth += 1;
      else if (source[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) continue;
    const body = source.slice(index + 5, end);
    const parts = [];
    let current = '';
    let nested = 0;
    let quote = null;
    for (const character of body) {
      if (quote) {
        current += character;
        if (character === quote) quote = null;
        continue;
      }
      if (character === "'" || character === '"') quote = character;
      else if ('([{'.includes(character)) nested += 1;
      else if (')]}'.includes(character)) nested -= 1;
      if (character === ',' && nested === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
      current += character;
    }
    if (current.trim()) parts.push(current.trim());
    found.push({ at: index, parts, line: source.slice(0, index).split('\n').length });
  }
  return found;
}

const literal = (part) => {
  const match = /^'([^']*)'$/.exec(part) ?? /^"([^"]*)"$/.exec(part);
  return match ? match[1] : null;
};

/*
 * One entry per path the packaged code builds that the package is not supposed to carry, with the
 * reason. An entry that stops matching is a failure, so this list cannot rot into a set of names
 * nobody dares remove.
 */
const KNOWN_DEV_ONLY = [
  {
    file: 'app/main/main.mjs',
    segments: ['node_modules', 'agent-desktop', 'bin'],
    reason:
      'the development branch of `agentDesktop`; the packaged branch reads process.resourcesPath',
  },
  {
    file: 'app/main/main.mjs',
    segments: ['dist', 'desktop-ui', 'index.html'],
    reason: 'the development branch of the window URL; the packaged branch is app/ui/index.html',
  },
];

const problems = [];
const unresolved = [];
let checked = 0;
const files = modules(appRoot);
if (!files.length)
  refuse(`the app tree at ${appRoot} holds no modules, so this check would pass on nothing`, 2);

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const roots = new Map();
  const app = APP_ROOT.exec(source);
  if (app) roots.set(app[1], appRoot);
  const engine = ENGINE_ROOT.exec(source);
  if (engine) roots.set(engine[1], engineRoot);
  const where = relative(resources, file).replaceAll(sep, '/');
  for (const call of calls(source)) {
    const [first, ...rest] = call.parts;
    const root = roots.get(first);
    if (!root) {
      unresolved.push(
        `${where}:${call.line} join(${call.parts.join(', ')}) - no root this check can identify`,
      );
      continue;
    }
    const segments = rest.map(literal);
    if (segments.some((segment) => segment === null)) {
      unresolved.push(
        `${where}:${call.line} join(${call.parts.join(', ')}) - a segment is computed`,
      );
      continue;
    }
    const target = join(root, ...segments);
    const kind = exists(target);
    const shown = relative(resources, target).replaceAll(sep, '/');
    if (!kind) {
      const allowed = KNOWN_DEV_ONLY.find(
        (entry) => entry.file === where && entry.segments.join('/') === segments.join('/'),
      );
      if (allowed) {
        allowed.matched = true;
        continue;
      }
      if (root === engineRoot && !enginePresent) {
        unresolved.push(
          `${where}:${call.line} resources/${shown} - the engine tree is not here to check`,
        );
        continue;
      }
      problems.push(
        `${where}:${call.line} needs resources/${shown}, and the installed tree has no such ${segments.at(-1)?.includes('.') ? 'file' : 'path'}`,
      );
      continue;
    }
    checked += 1;
  }
}

for (const problem of problems) console.error(`NO  ${problem}`);
if (problems.length)
  refuse(
    `${problems.length} of ${checked + problems.length} runtime paths the packaged code builds do not exist in the installed tree`,
  );

const stale = KNOWN_DEV_ONLY.filter((entry) => !entry.matched);
if (stale.length)
  refuse(
    `the known-dev-only list names ${stale.map((entry) => `${entry.file} ${entry.segments.join('/')}`).join(', ')}, and this tree no longer builds that path - remove the entry`,
  );

const unresolvedNote = unresolved.length
  ? `, and ${unresolved.length} it could not resolve (listed below)`
  : '';
console.log(
  `packaged paths: all ${checked} runtime paths the packaged code builds exist in the installed tree${KNOWN_DEV_ONLY.length ? ` (${KNOWN_DEV_ONLY.length} known dev-only, named above in the code)` : ''}${unresolvedNote}.`,
);
for (const note of unresolved) console.log(`  cannot tell: ${note}`);
