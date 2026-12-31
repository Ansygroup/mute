#!/usr/bin/env node
// A TypeScript file that imports one of this repository's .mjs modules needs a declaration beside
// that module, or the typecheck refuses it with TS7016 and takes the build down with it.
//
// That happened three times on 2026-12-25 - tests/release-notes-range.test.ts, tests/browser-
// script-states.test.ts and tests/judge-cancelled-timeouts.test.ts - and each time it cost a CI run
// to find out. The rule was written down after the first and did not stop the next two, so it lives
// here instead: no dependencies, a second to run, and it names the file and the line.
//
// It walks .ts, .tsx and .mts: .tsx first missed this, and src/web/components is most of the UI
// tree, so the check's own gap was where the next untyped import was most likely to land.
//
// The declaration is the .d.mts beside the .mjs, which is the shape scripts/lib/browser-driver.d.mts
// and the others already use: the module stays JavaScript because a workflow runs it under plain
// node, and the declaration is only what the type checker sees.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.cache',
  '.turbo',
]);
const TYPESCRIPT = /\.(ts|tsx|mts)$/;

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue;
      walk(full, files);
    } else if (TYPESCRIPT.test(entry.name) && !/\.d\.(ts|mts)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * The import specifiers in one file that name a repository .mjs module.
 *
 * `silenced` is true when the line carries, or is directly under, a `@ts-expect-error` comment: the
 * other way this repository says "plain .mjs, untyped on purpose". Either a declaration or that
 * comment is an answer; silence is not.
 */
export function moduleImports(text) {
  const found = [];
  const patterns = [
    /(?:from\s*|import\s*\(\s*)['"]([^'"]+\.mjs)['"]/g,
    /require\s*\(\s*['"]([^'"]+\.mjs)['"]\s*\)/g,
    // A side-effect import names the module and nothing else, and it is the form that runs a
    // script for its effect: no `from`, no parentheses, and until now no match here either.
    /^\s*import\s*['"]([^'"]+\.mjs)['"]/gm,
  ];
  const lines = text.split('\n');
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const line = text.slice(0, match.index).split('\n').length;
      const here = lines[line - 1] ?? '';
      const above = lines[line - 2] ?? '';
      // `import('../x.mjs' as string)` types the specifier as a string, so TypeScript never resolves
      // the module and there is nothing to declare. That is the third answer the repository uses,
      // and the cast sits just after the closing quote rather than inside the match.
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
      const untyped = /^\s*as\s+string/.test(after);
      const silenced = untyped || /@ts-expect-error/.test(here) || /@ts-expect-error/.test(above);
      found.push({ specifier: match[1], line, silenced });
    }
  }
  return found;
}

/**
 * Every TypeScript file that imports a repository .mjs with no declaration beside it.
 * `root` is the repository root; a specifier that leaves it is not this check's business.
 */
export function missingDeclarations(root) {
  const missing = [];
  for (const file of walk(root)) {
    const text = readFileSync(file, 'utf8');
    for (const { specifier, line, silenced } of moduleImports(text)) {
      if (!specifier.startsWith('.') || silenced) continue;
      const target = resolve(dirname(file), specifier);
      if (!target.startsWith(root)) continue;
      if (!existsSync(target)) continue;
      const declaration = target.replace(/\.mjs$/, '.d.mts');
      if (existsSync(declaration)) continue;
      missing.push({
        file: relative(root, file),
        line,
        specifier,
        expected: relative(root, declaration),
      });
    }
  }
  return missing;
}

function main() {
  const root = process.cwd();
  const missing = missingDeclarations(root);
  for (const entry of missing) {
    const line = `${entry.file}:${entry.line} imports ${entry.specifier} with no declaration beside it. Add ${entry.expected}.`;
    console.error(line);
    if (process.env.GITHUB_ACTIONS === 'true')
      console.log(`::error file=${entry.file},line=${entry.line}::${line}`);
  }
  if (missing.length > 0) {
    console.error(
      `check-module-declarations: ${missing.length} TypeScript import(s) of a .mjs module with no declaration. The typecheck refuses each one with TS7016.`,
    );
    process.exit(1);
  }
  console.log(
    'check-module-declarations: every TypeScript import of a repository .mjs has a declaration.',
  );
}

if (process.argv[1] && process.argv[1].endsWith('check-module-declarations.mjs')) main();
