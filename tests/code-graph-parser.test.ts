import assert from 'node:assert/strict';
import test from 'node:test';
import {
  codeGraphMaxBytes,
  typescriptCodeGraphParser,
} from '../src/providers/typescript/code-graph-parser.ts';

const parser = typescriptCodeGraphParser();

const moduleText = [
  "import { readFile } from 'node:fs/promises';",
  "import type { Store } from './store.ts';",
  "export { helper } from './helper.ts';",
  "export * from './shared.ts';",
  "const legacy = require('./legacy.cjs');",
  '',
  'export interface Options {',
  '  limit: number;',
  '}',
  'export type Mode = "fast" | "slow";',
  'export enum Level {',
  '  Low,',
  '  High,',
  '}',
  'export const limit = 10;',
  'const local = 5;',
  '',
  'export async function load(path: string) {',
  '  const text = await readFile(path, "utf8");',
  '  return parse(text);',
  '}',
  '',
  'function parse(text: string) {',
  '  return text.trim().split(",");',
  '}',
  '',
  'export const lazy = async () => {',
  "  const module = await import('./heavy.ts');",
  '  return module.run();',
  '};',
  '',
  'export class Service {',
  '  constructor(private store: Store) {',
  '    legacy.boot();',
  '  }',
  '  save(value: string) {',
  '    this.store.put(value);',
  '  }',
  '}',
  '',
  'export { parse as parseText };',
  'notify();',
].join('\n');

test('declarations become symbols with lines and export flags', async () => {
  const file = await parser.parse('src/sample/module.ts', moduleText);
  assert.equal(file.status, 'parsed');
  assert.equal(file.language, 'typescript');
  assert.equal(file.isTestFile, false);
  assert.deepEqual(
    file.symbols.map(({ name, kind, exported }) => [name, kind, exported]),
    [
      ['Options', 'interface', true],
      ['Mode', 'type', true],
      ['Level', 'enum', true],
      ['limit', 'const', true],
      ['load', 'function', true],
      ['parse', 'function', true],
      ['lazy', 'function', true],
      ['Service', 'class', true],
      ['Service.constructor', 'method', false],
      ['Service.save', 'method', false],
    ],
  );
  const load = file.symbols.find((symbol) => symbol.name === 'load');
  assert.deepEqual([load?.lineStart, load?.lineEnd], [18, 21]);
});

test('every import form is recorded with its kind and line', async () => {
  const file = await parser.parse('src/sample/module.ts', moduleText);
  assert.deepEqual(file.imports, [
    {
      specifier: 'node:fs/promises',
      kind: 'static',
      line: 1,
      names: [{ imported: 'readFile', local: 'readFile' }],
    },
    {
      specifier: './store.ts',
      kind: 'static',
      line: 2,
      names: [{ imported: 'Store', local: 'Store' }],
    },
    { specifier: './helper.ts', kind: 'reexport', line: 3 },
    { specifier: './shared.ts', kind: 'reexport', line: 4 },
    { specifier: './legacy.cjs', kind: 'require', line: 5 },
    { specifier: './heavy.ts', kind: 'dynamic', line: 28 },
  ]);
});

test('import declarations record the names they bind', async () => {
  const text = [
    "import Store, { open as openStore, close } from './store.ts';",
    "import * as paths from './paths.ts';",
    "import './side-effect.ts';",
  ].join('\n');
  const file = await parser.parse('src/names.ts', text);
  assert.deepEqual(
    file.imports.map(({ specifier, names }) => [specifier, names]),
    [
      [
        './store.ts',
        [
          { imported: 'default', local: 'Store' },
          { imported: 'open', local: 'openStore' },
          { imported: 'close', local: 'close' },
        ],
      ],
      ['./paths.ts', [{ imported: '*', local: 'paths' }]],
      ['./side-effect.ts', undefined],
    ],
  );
});

test('calls carry their callee and enclosing symbol', async () => {
  const file = await parser.parse('src/sample/module.ts', moduleText);
  assert.deepEqual(
    file.calls.map(({ callee, line, enclosingSymbol }) => [callee, line, enclosingSymbol]),
    [
      ['readFile', 19, 'load'],
      ['parse', 20, 'load'],
      ['text.trim', 24, 'parse'],
      ['module.run', 29, 'lazy'],
      ['legacy.boot', 34, 'Service.constructor'],
      ['this.store.put', 37, 'Service.save'],
      ['notify', 42, null],
    ],
  );
  assert.ok(!file.calls.some((call) => ['require', 'import'].includes(call.callee)));
});

test('test files and test markers are found', async () => {
  const text = [
    "import { describe, it } from 'node:test';",
    "describe('totals', () => {",
    "  it('adds two numbers', () => {",
    '    sum(1, 2);',
    '  });',
    "  it.skip('waits for later', () => {});",
    '});',
    'test(`plain template`, () => {});',
  ].join('\n');
  const file = await parser.parse('tests/totals.test.ts', text);
  assert.equal(file.isTestFile, true);
  assert.deepEqual(file.tests, [
    { name: 'totals', line: 2 },
    { name: 'adds two numbers', line: 3 },
    { name: 'waits for later', line: 6 },
    { name: 'plain template', line: 8 },
  ]);
  assert.equal(file.calls.find((call) => call.callee === 'sum')?.enclosingSymbol, null);
  for (const path of ['src/a.spec.tsx', 'src/__tests__/a.js', 'test/a.mjs'])
    assert.equal((await parser.parse(path, '')).isTestFile, true, path);
  assert.equal((await parser.parse('src/contest.ts', '')).isTestFile, false);
});

test('tsx components parse with their calls', async () => {
  const text = [
    "import { useState } from 'react';",
    'export default function Counter() {',
    '  const [count, setCount] = useState(0);',
    '  return <button onClick={() => setCount(count + 1)}>{count}</button>;',
    '}',
  ].join('\n');
  const file = await parser.parse('src/web/counter.tsx', text);
  assert.equal(file.status, 'parsed');
  assert.equal(file.language, 'tsx');
  assert.deepEqual(
    file.symbols.map(({ name, exported }) => [name, exported]),
    [['Counter', true]],
  );
  assert.deepEqual(
    file.calls.map(({ callee, enclosingSymbol }) => [callee, enclosingSymbol]),
    [
      ['useState', 'Counter'],
      ['setCount', 'Counter'],
    ],
  );
});

test('javascript module formats are parsed', async () => {
  const cjs = await parser.parse(
    'lib/tool.cjs',
    "const path = require('node:path');\nmodule.exports = function join() { return path.join('a'); };",
  );
  assert.equal(cjs.status, 'parsed');
  assert.equal(cjs.language, 'javascript');
  assert.deepEqual(cjs.imports, [{ specifier: 'node:path', kind: 'require', line: 1 }]);
  const jsx = await parser.parse('src/view.jsx', 'export const View = () => <p>hi</p>;');
  assert.equal(jsx.language, 'jsx');
  assert.equal(jsx.symbols[0]?.name, 'View');
  for (const path of ['a.mjs', 'a.mts', 'a.cts', 'a.js'])
    assert.equal((await parser.parse(path, 'export const x = 1;')).status, 'parsed', path);
});

test('syntax errors are failed, other languages are unparsed, big files are too large', async () => {
  const broken = await parser.parse('src/broken.ts', 'export function broken( {\n  return 1;\n');
  assert.equal(broken.status, 'failed');
  assert.deepEqual([broken.symbols, broken.imports, broken.calls], [[], [], []]);
  const python = await parser.parse('tools/script.py', 'import os\nprint(os.name)\n');
  assert.equal(python.status, 'unparsed');
  assert.equal(python.language, 'py');
  assert.deepEqual(python.imports, []);
  assert.equal((await parser.parse('Makefile', 'all:\n')).status, 'unparsed');
  const big = await parser.parse('src/big.ts', 'x'.repeat(codeGraphMaxBytes + 1));
  assert.equal(big.status, 'too_large');
  assert.equal((await parser.parse('src/edge.ts', 'x'.repeat(codeGraphMaxBytes))).status, 'parsed');
});
