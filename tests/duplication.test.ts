import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/*
 * The uniqueness check, pinned.
 *
 * The thing it has to get right is not finding duplicates - it is naming the one that paints and
 * not calling a deliberate pair a duplicate. `feedback-lazy.tsx` is the deferred import of
 * `feedback.tsx`, and `icons.tsx` exports a `Brain` that is an icon while the onboarding step
 * exports one that is a page; both are proxies, and both would be false positives.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts', 'check-duplication.mjs');

const run = (cwd: string, ...args: string[]) =>
  spawnSync('node', [script, ...args], { cwd, encoding: 'utf8' });

function tree() {
  const dir = mkdtempSync(join(tmpdir(), 'mute-duplication-'));
  const write = (path: string, body: string) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  write(
    'src/web/main.tsx',
    "import './first.css';\nimport './second.css';\nimport { Panel } from './panel';\nimport { Panel as Other } from './other';\nvoid Other;\n",
  );
  write('src/web/first.css', ':root {\n  --surface: #101010;\n}\n.panel {\n  padding: 12px;\n}\n');
  write('src/web/second.css', ':root {\n  --surface: #202020;\n}\n.panel {\n  padding: 24px;\n}\n');
  write('src/web/panel.tsx', 'export function Panel() {\n  return null;\n}\n');
  write('src/web/other.tsx', 'export function Panel() {\n  return null;\n}\n');
  write('src/web/panel-lazy.tsx', 'export const Panel = () => null;\n');
  write('public/mute/plush.png', 'png');
  write('public/mute/idle.png', 'png');
  return dir;
}

test('a token, a class, a control and a face defined twice are all found', () => {
  const dir = tree();
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const output = `${result.stdout}${result.stderr}`;
  assert.match(output, /second-token/);
  assert.match(output, /--surface/);
  assert.match(output, /second-class/);
  assert.match(output, /\.panel/);
  assert.match(output, /second-control/);
  assert.match(output, /Panel/);
  assert.match(output, /second-face/);
  assert.match(output, /idle\.png/);
});

test('the report names the definition that paints', () => {
  const dir = tree();
  const output = run(dir, '--report').stdout;
  /* `second.css` loads after `first.css`, so its `.panel` is the one on screen. */
  assert.match(output, /`src\/web\/second\.css` paints/);
  assert.doesNotMatch(output, /`src\/web\/first\.css` paints/);
});

test('a lazy proxy is not a second control', () => {
  const dir = tree();
  const output = run(dir, '--report').stdout;
  const panel = output.split('\n').filter((line) => line.includes('`Panel`'));
  assert.equal(panel.length, 1, output);
  assert.doesNotMatch(panel[0], /panel-lazy/);
});

test('a baseline holds today’s pairs and the gate is green on them', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  const clean = run(dir);
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /pairs left, \d+ in the baseline, 0 resolved/);
});

test('--write refuses to raise its own ceiling', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  /* Two new files that both declare one new token and one new class: a second of each, twice. */
  for (const name of ['third', 'fourth']) {
    writeFileSync(
      join(dir, `src/web/${name}.css`),
      ':root {\n  --ink: #fff;\n}\n.card {\n  margin: 0;\n}\n',
    );
  }
  const raised = run(dir, '--write');
  assert.equal(raised.status, 1);
  assert.match(raised.stderr, /Refusing to write/);
  assert.doesNotMatch(
    readFileSync(join(dir, 'scripts', 'duplication-baseline.json'), 'utf8'),
    /--ink/,
  );
});

test('a responsive override is not a second of the rule it refines', () => {
  const dir = tree();
  writeFileSync(
    join(dir, 'src/web/first.css'),
    ':root {\n  --surface: #101010;\n}\n.panel {\n  padding: 12px;\n}\n',
  );
  writeFileSync(
    join(dir, 'src/web/second.css'),
    '@media (max-width: 600px) {\n  .panel {\n    padding: 4px;\n  }\n}\n@container card (max-width: 560px) {\n  .panel {\n    gap: 6px;\n  }\n}\n',
  );
  const output = run(dir, '--report').stdout;
  assert.match(output, /\| second-token \| 0 \|/, output);
  assert.match(output, /\| second-class \| 0 \|/, output);
});

test('a token on another selector is a palette, not a copy', () => {
  const dir = tree();
  writeFileSync(join(dir, 'src/web/first.css'), ':root {\n  --border: #101010;\n}\n');
  writeFileSync(
    join(dir, 'src/web/second.css'),
    "html[data-surface='room'] {\n  --border: rgba(255, 255, 255, 0.1);\n}\n",
  );
  const output = run(dir, '--report').stdout;
  assert.match(output, /\| second-token \| 0 \|/, output);
});

test('the baseline in the repository matches the tree it was taken from', () => {
  const result = run(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Duplication: \d+ pairs left/);
});
