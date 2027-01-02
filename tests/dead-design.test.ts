import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/*
 * The dead-weight check, pinned.
 *
 * Its whole value is in what it refuses to call dead, because the false positives are what would
 * make someone delete a live control: a name built at run time, a class a library renders, a token
 * Tailwind reads out of an `@theme` block. Every one of those has a test below, next to the tests
 * that prove it still fires on the four things that really are dead.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts', 'check-dead-design.mjs');

const run = (cwd: string, ...args: string[]) =>
  spawnSync('node', [script, ...args], { cwd, encoding: 'utf8' });

function tree() {
  const dir = mkdtempSync(join(tmpdir(), 'mute-dead-design-'));
  const write = (path: string, body: string) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  write(
    'index.html',
    '<html><body><div id="root"></div><script type="module" src="/src/host/main.tsx"></script></body></html>',
  );
  write('src/host/main.tsx', "import '../web/main';\nimport './app-shell';\n");
  write('src/web/main.tsx', "import './live.css';\nimport { Live } from './components/live';\n");
  write(
    'src/web/components/live.tsx',
    [
      "import './live.css';",
      'export function Live() {',
      "  const state = 'idle';",
      '  return (',
      '    <div className={`live live-${state}`}>',
      '      <span className="live-label" />',
      '      <div className="epr-emoji-category-label" />',
      '    </div>',
      '  );',
      '}',
    ].join('\n'),
  );
  write(
    'src/web/components/live.css',
    [
      '@theme inline {',
      '  --color-card: var(--surface);',
      '}',
      ':root {',
      '  --surface: #101010;',
      '  --unread-token: #202020;',
      '}',
      '.live {',
      '  background: var(--surface);',
      '}',
      '.live-label {',
      '  color: var(--ink);',
      '}',
      '.live-idle {',
      '  opacity: 1;',
      '}',
      '.epr-emoji-category-label {',
      '  display: none;',
      '}',
      '.orphan-class {',
      '  color: red;',
      '}',
    ].join('\n'),
  );
  write('src/web/components/orphan.tsx', 'export function Orphan() {\n  return null;\n}\n');
  return dir;
}

test('a file nothing imports, a class nothing wears and a token nothing reads are all dead', () => {
  const dir = tree();
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const output = `${result.stdout}${result.stderr}`;
  assert.match(output, /orphan-file/);
  assert.match(output, /orphan\.tsx/);
  assert.match(output, /dead-class/);
  assert.match(output, /orphan-class/);
  assert.match(output, /dead-token/);
  assert.match(output, /--unread-token/);
});

test('what a text scan cannot see is never called dead', () => {
  const dir = tree();
  const output = run(dir, '--report').stdout;
  /* A class built from a template is worn by an element the source does not spell out. */
  assert.doesNotMatch(output, /`live-idle`/);
  /* A library's own class is restyled, not rendered by us. */
  assert.doesNotMatch(output, /`epr-emoji-category-label`/);
  /* A token inside `@theme` is read by Tailwind when it generates a utility: reported as bridge,
     never as dead. */
  assert.match(output, /## bridge-token \(1\)/);
  assert.match(output, /`--color-card`/);
  assert.doesNotMatch(output, /`--color-card` - declared/);
  /* And the class the source does wear, and the token the stylesheet does read, are live. */
  assert.doesNotMatch(output, /`live-label`/);
  assert.doesNotMatch(output, /`--surface`/);
});

test('the bridge is reported and never counted, so it cannot hold the ceiling up', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  const baseline = JSON.parse(
    readFileSync(join(dir, 'scripts', 'dead-design-baseline.json'), 'utf8'),
  ) as Record<string, Record<string, number>>;
  const keys = Object.values(baseline).flatMap((rules) => Object.keys(rules));
  assert.ok(keys.some((key) => key.startsWith('dead-class')));
  assert.ok(!keys.some((key) => key.startsWith('bridge-token')));
});

test('a baseline holds today’s dead weight and the gate is green on it', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  const clean = run(dir);
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /left, \d+ in the baseline, 0 deleted/);
});

test('--write refuses to raise its own ceiling', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  writeFileSync(
    join(dir, 'src/web/components/extra.tsx'),
    'export function Extra() {\n  return null;\n}\n',
  );
  const raised = run(dir, '--write');
  assert.equal(raised.status, 1);
  assert.match(raised.stderr, /Refusing to write/);
  assert.match(raised.stderr, /extra\.tsx/);
  assert.doesNotMatch(
    readFileSync(join(dir, 'scripts', 'dead-design-baseline.json'), 'utf8'),
    /extra/,
  );
});

test('a component a test imports is test-only, not an orphan', () => {
  const dir = tree();
  writeFileSync(
    join(dir, 'src/web/components/tool.tsx'),
    'export function Tool() {\n  return null;\n}\n',
  );
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(
    join(dir, 'tests', 'tool.test.ts'),
    "const { Tool } = await import('./src/web/components/tool.tsx');\nvoid Tool;\n",
  );
  const output = run(dir, '--report').stdout;
  assert.match(output, /test-only-file/);
  assert.match(output, /tool\.tsx/);
});

test('the baseline in the repository matches the tree it was taken from', () => {
  const result = run(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Dead weight: \d+ left/);
});
