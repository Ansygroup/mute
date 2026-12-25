import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { missingDeclarations, moduleImports } from '../scripts/check-module-declarations.mjs';

// Three TS7016s in one night came from the same thing: a TypeScript test importing a repository
// .mjs with nothing beside it. The repository answers that three ways - a `.d.mts`, a
// `@ts-expect-error` on or above the line, or `import('...' as string)` which never resolves the
// module - and silence is the one answer that costs a CI run. The first draft of this comment
// began the third line with the directive itself, which the typecheck read as an unused directive
// and refused with TS2578: a gate whose description satisfies the gate is the same defect as the
// fenced example that satisfied the one it described.

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'module-declarations-'));
  for (const [name, text] of Object.entries(files)) {
    const full = join(root, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

test('an import with no declaration beside it is reported, with the file and the line', () => {
  const root = tree({
    'scripts/thing.mjs': 'export const thing = 1;\n',
    'tests/thing.test.ts':
      "import assert from 'node:assert/strict';\nimport { thing } from '../scripts/thing.mjs';\nassert.ok(thing);\n",
  });
  const missing = missingDeclarations(root);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].file, join('tests', 'thing.test.ts'));
  assert.equal(missing[0].line, 2);
  assert.equal(missing[0].expected, join('scripts', 'thing.d.mts'));
});

test('a declaration beside the module is an answer', () => {
  const root = tree({
    'scripts/thing.mjs': 'export const thing = 1;\n',
    'scripts/thing.d.mts': 'export declare const thing: number;\n',
    'tests/thing.test.ts': "import { thing } from '../scripts/thing.mjs';\nvoid thing;\n",
  });
  assert.deepEqual(missingDeclarations(root), []);
});

test('a @ts-expect-error on the line or above it is an answer', () => {
  const root = tree({
    'scripts/thing.mjs': 'export const thing = 1;\n',
    'tests/above.test.ts':
      "// @ts-expect-error plain .mjs with no declarations\nimport { thing } from '../scripts/thing.mjs';\nvoid thing;\n",
    'tests/same.test.ts':
      "import { thing } from '../scripts/thing.mjs'; // @ts-expect-error untyped on purpose\nvoid thing;\n",
  });
  assert.deepEqual(missingDeclarations(root), []);
});

test('a specifier typed as string is an answer, because the module is never resolved', () => {
  const root = tree({
    'scripts/thing.mjs': 'export const thing = 1;\n',
    'tests/thing.test.ts':
      "const { thing } = (await import('../scripts/thing.mjs' as string)) as { thing: number };\nvoid thing;\n",
  });
  assert.deepEqual(missingDeclarations(root), []);
});

test("a .mjs that is not there is not this check's business", () => {
  const root = tree({
    'tests/thing.test.ts': "import { gone } from '../scripts/gone.mjs';\nvoid gone;\n",
  });
  assert.deepEqual(missingDeclarations(root), []);
});

test('the walk reads both import shapes and ignores node_modules', () => {
  const found = moduleImports(
    "import { a } from './a.mjs';\nconst b = await import('./b.mjs');\nconst c = require('./c.mjs');\n",
  );
  assert.deepEqual(
    found.map((entry) => entry.specifier),
    ['./a.mjs', './b.mjs', './c.mjs'],
  );
  const root = tree({
    'node_modules/pkg/index.ts': "import { x } from './x.mjs';\nvoid x;\n",
    'node_modules/pkg/x.mjs': 'export const x = 1;\n',
  });
  assert.deepEqual(missingDeclarations(root), []);
});

test('a .tsx file is walked, because src/web/components is most of the UI tree', () => {
  const root = tree({
    'scripts/thing.mjs': 'export const thing = 1;\n',
    'src/web/components/probe.tsx':
      "import { thing } from '../../../scripts/thing.mjs';\nexport const Probe = () => thing;\n",
  });
  assert.deepEqual(
    missingDeclarations(root).map((entry) => entry.file),
    ['src/web/components/probe.tsx'],
  );
});

test('a side-effect import names the module too, with no from and no parentheses', () => {
  assert.deepEqual(
    moduleImports("import './thing.mjs';\n").map((entry) => entry.specifier),
    ['./thing.mjs'],
  );
  const root = tree({
    'scripts/thing.mjs': 'globalThis.thing = 1;\n',
    'tests/side-effect.test.ts': "import '../scripts/thing.mjs';\n",
  });
  assert.deepEqual(
    missingDeclarations(root).map((entry) => entry.file),
    ['tests/side-effect.test.ts'],
  );
});
