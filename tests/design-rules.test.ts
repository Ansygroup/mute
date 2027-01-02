import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/*
 * The design rules gate, pinned.
 *
 * The point of this check is that a rule in a document is not a rule while nobody reads it, so the
 * tests are about the gate itself: that it fires on each kind of violation, that it refuses to
 * raise its own ceiling, that a route it does not cover stops it, and that the document it points
 * at still names every rule it enforces. A gate whose only fixture is the repository cannot show
 * any of that, so every case below runs against a tree built for it.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts', 'check-design-rules.mjs');

const run = (cwd: string, ...args: string[]) =>
  spawnSync('node', [script, ...args], { cwd, encoding: 'utf8' });

/* The spacing scale lives in the palette now, so every fixture needs one. */
const SPACE = Array.from({ length: 25 }, (_, n) => `  --space-${n}: ${n}px;`).join('\n');

/** A tree with one violation of each kind, and a design layer to judge it against. */
function tree() {
  const dir = mkdtempSync(join(tmpdir(), 'mute-design-rules-'));
  const write = (path: string, body: string) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  /* The scale lives in the palette now, so a fixture needs one or the check refuses to run. */
  write(
    'src/web/theme.css',
    `:root {\n  --ink: #f5f6f8;\n  --ink-quiet: #b6bcc4;\n  --success: #8fe3b0;\n${SPACE}\n}\n`,
  );
  write(
    'src/web/design/room.css',
    ':root {\n  --glass-fill: rgba(13, 15, 18, 0.44);\n}\n.panel {\n  padding: 12px;\n}\n',
  );
  write(
    'src/web/components/dialog.tsx',
    'export function Dialog() {\n  return (\n    <div>\n      <select />\n      <input type="date" />\n      <input type="checkbox" />\n    </div>\n  );\n}\n',
  );
  write(
    'src/web/components/dialog.css',
    '.dialog {\n  background: #123456;\n  padding: 78px;\n  backdrop-filter: blur(3px);\n}\n',
  );
  write('src/web/pages/page.css', '.page-root {\n  position: fixed;\n}\n');
  write(
    'src/web/pages/chat.tsx',
    "import './page.css';\nexport function Chat() {\n  return null;\n}\n",
  );
  write(
    'src/web/main.tsx',
    "import './theme.css';\nimport './design/room.css';\nimport './components/dialog.css';\nimport { Dialog } from './components/dialog';\n",
  );
  write('src/web/app.tsx', "export const routes = ['/'];\n");
  return dir;
}

test('each kind of violation fails the gate, and the checkbox does not', () => {
  const dir = tree();
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const output = `${result.stdout}${result.stderr}`;
  assert.match(output, /native-control/);
  assert.match(output, /dialog\.tsx:4/);
  assert.match(output, /dialog\.tsx:5/);
  /* A checkbox is a native control too, and it is not what he circled: the rule is about the
     controls that draw the browser's own arrow, calendar and date format. */
  assert.doesNotMatch(output, /dialog\.tsx:6/);
  assert.match(output, /colour/);
  assert.match(output, /spacing/);
  assert.match(output, /glass/);
  assert.match(output, /fixed/);
});

test('a baseline holds today’s violations and the gate is green on them', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  const clean = run(dir);
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /6 violations left, 6 in the baseline, 0 swept/);
});

test('--write refuses to raise its own ceiling', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  writeFileSync(join(dir, 'src/web/components/extra.css'), '.extra {\n  padding: 78px;\n}\n');
  const raised = run(dir, '--write');
  assert.equal(raised.status, 1);
  assert.match(raised.stderr, /Refusing to write/);
  assert.match(raised.stderr, /extra\.css/);
  /* The baseline is untouched: a run that would raise it writes nothing at all, so the file it
     would have written is not there. */
  assert.match(run(dir, '--report').stdout, /extra\.css/);
  assert.doesNotMatch(
    readFileSync(join(dir, 'scripts', 'design-rules-baseline.json'), 'utf8'),
    /extra/,
  );
});

test('--raise-baseline raises it on purpose, and the flag is a different word', () => {
  const dir = tree();
  assert.equal(run(dir, '--write').status, 0);
  writeFileSync(join(dir, 'src/web/components/extra.css'), '.extra {\n  padding: 78px;\n}\n');
  const raised = run(dir, '--raise-baseline');
  assert.equal(raised.status, 0, raised.stderr);
  assert.match(raised.stdout, /RAISED from 6/);
});

test('a route the check does not cover stops it before it reports anything', () => {
  const dir = tree();
  writeFileSync(
    join(dir, 'src/web/app.tsx'),
    "export const routes = ['/'];\nconst page = path === '/nowhere' ? null : null;\n",
  );
  const result = run(dir, '--report');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to run/);
  assert.match(result.stderr, /\/nowhere/);
});

test('the report is grouped by route, and the shell is its own group', () => {
  const dir = tree();
  const result = run(dir, '--report');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\| route \|/);
  assert.match(result.stdout, /`shell`/);
});

test('every rule the gate enforces is named in the document beside it', () => {
  const rules = run(root, '--rules').stdout;
  const doc = readFileSync(join(root, 'docs', 'design-rules.md'), 'utf8');
  const ids = [...rules.matchAll(/^\| `([a-z-]+)` \|/gm)].map((match) => match[1]);
  assert.ok(ids.length >= 5, rules);
  for (const id of ids)
    assert.match(doc, new RegExp(`\`${id}\``), `${id} is not in docs/design-rules.md`);
});

test('the baseline in the repository matches the tree it was taken from', () => {
  /* The gate as CI runs it, against the real tree: green means the baseline is current. */
  const result = run(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Design rules: \d+ violations left/);
});

/**
 * A tree with one dialog in it, and the surface and padding given to it. The two rules this proves
 * are the ones the Add a note dialog needed and did not have: a grey *token* is still a token, so
 * no value rule can see the wrong choice of surface, and a missing top padding is an absence, so no
 * value rule can see it either.
 */
function dialogTree({ surface, padding }: { surface: string; padding: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'mute-dialog-'));
  const write = (path: string, body: string) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  write(
    'src/web/theme.css',
    `:root {\n  --ink: #f5f6f8;\n  --glass-fill: rgba(13, 15, 18, 0.44);\n  --surface-overlay: #2c2c2e;\n${SPACE}\n}\n`,
  );
  write('src/web/design/room.css', ':root {\n  --r-glass: 18px;\n}\n');
  write(
    'src/web/components/dialog.css',
    `.dialog-content {\n  background: var(--glass-fill);\n  padding: 24px;\n}\n`,
  );
  write(
    'src/web/components/sheet.tsx',
    'export function Sheet() {\n  return <DialogContent className="sheet">\n    <h2>Add a note</h2>\n  </DialogContent>;\n}\n',
  );
  write(
    'src/web/components/sheet.css',
    `.sheet {\n  background: ${surface};\n  padding: ${padding};\n}\n`,
  );
  write(
    'src/web/main.tsx',
    "import './theme.css';\nimport './design/room.css';\nimport './components/dialog.css';\nimport './components/sheet.css';\n",
  );
  return dir;
}

/*
 * The colour parser strips the `%` before it coerces, and the coercion is the reason why.
 *
 * `Number('50%')` is NaN while `Number.parseFloat('50%')` is 50, so a `Number(...)` on a component
 * that still carried its sign would turn every hsl colour in the tree into a colour nothing else
 * matches - a check that reports a violation nobody can fix, or worse, quietly stops comparing.
 * The two assertions on the language are the trap itself; the fixture is the parser walking round
 * it: an hsl in a page and the same colour as a token have to be one colour to the gate.
 */
test('the colour parser reads a percentage, and the coercion that would not', () => {
  assert.equal(Number('50%'.replace('%', '')), 50);
  assert.ok(Number.isNaN(Number('50%')), 'Number("50%") is NaN, which is why the sign is stripped');

  const dir = tree();
  mkdirSync(join(dir, 'src/web/components'), { recursive: true });
  /* hsl(210, 50%, 50%) is rgb(64, 128, 191); the token declares it, the page spells it the other way. */
  writeFileSync(
    join(dir, 'src/web/theme.css'),
    `:root {\n  --ink: #f5f6f8;\n  --ink-quiet: #b6bcc4;\n  --success: #8fe3b0;\n  --accent: rgb(64, 128, 191);\n${SPACE}\n}\n`,
  );
  writeFileSync(
    join(dir, 'src/web/components/pill.css'),
    '.pill {\n  color: hsl(210, 50%, 50%);\n}\n',
  );
  writeFileSync(
    join(dir, 'src/web/main.tsx'),
    "import './theme.css';\nimport './design/room.css';\nimport './components/pill.css';\n",
  );
  const result = run(dir);
  const output = `${result.stdout}${result.stderr}`;
  assert.doesNotMatch(output, /hsl\(210/, output);
});

test('a dialog painted any other surface fails, token or literal', () => {
  const dir = dialogTree({ surface: 'var(--surface-overlay)', padding: '24px' });
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(`${result.stdout}${result.stderr}`, /dialog-surface/);
  assert.match(`${result.stdout}${result.stderr}`, /--surface-overlay/);
});

test('a dialog with no top padding fails, and the layer’s glass passes', () => {
  const flush = dialogTree({ surface: 'var(--glass-fill)', padding: '0' });
  const result = run(flush);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(`${result.stdout}${result.stderr}`, /dialog-spacing/);

  const right = dialogTree({ surface: 'var(--glass-fill)', padding: '24px' });
  const clean = run(right);
  assert.doesNotMatch(`${clean.stdout}${clean.stderr}`, /dialog-spacing/);
  assert.doesNotMatch(`${clean.stdout}${clean.stderr}`, /dialog-surface/);
});

test('a native control inside the primitive is not counted, and one anywhere else is', () => {
  const dir = tree();
  mkdirSync(join(dir, 'src/web/components'), { recursive: true });
  /* The primitive itself: allowed, because a styled wrapper is a native control underneath. */
  writeFileSync(
    join(dir, 'src/web/components/fields.tsx'),
    'export function Select() {\n  return <select />;\n}\n',
  );
  writeFileSync(
    join(dir, 'src/web/components/screen.tsx'),
    'export function Screen() {\n  return <select />;\n}\n',
  );
  const output = run(dir, '--report').stdout;
  assert.match(output, /screen\.tsx/);
  assert.doesNotMatch(output, /fields\.tsx/);
});

test('a picture of a theme is declared, not converted, and a stale declaration stops the run', () => {
  const dir = tree();
  mkdirSync(join(dir, 'src/web/components'), { recursive: true });
  /* The declared file: a swatch drawing its own light and dark greys. */
  writeFileSync(
    join(dir, 'src/web/components/account-settings.css'),
    '.account-theme-scene i {\n  background: #f1f1f1;\n}\n',
  );
  const output = run(dir, '--report').stdout;
  assert.doesNotMatch(output, /account-settings\.css/);

  /* The same file with no swatch in it: the declaration matches nothing, so the run refuses. */
  writeFileSync(
    join(dir, 'src/web/components/account-settings.css'),
    '.other {\n  color: var(--ink);\n}\n',
  );
  const stale = run(dir, '--report');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /matched nothing/);
});
