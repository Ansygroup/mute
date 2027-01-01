import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

/**
 * The old-design ratchet can only come down.
 *
 * It used to write whatever it found, so adding a hairline and running the command that reports
 * hairlines made the new hairline legal: the ceiling could be raised by the tool that exists to
 * hold it. These cases run the script against a fixture so the refusal is proved rather than
 * assumed - a check whose only fixture is the repository cannot show what it refuses.
 */

const run = promisify(execFile);
const script = new URL('../scripts/check-old-design.mjs', import.meta.url).pathname;
const directory = await mkdtemp(join(tmpdir(), 'mute-old-design-'));
const root = join(directory, 'src', 'web');
const baseline = join(directory, 'baseline.json');
/* A divider is a top or bottom edge; a left or right one is a glass edge, which the ratchet
   reports and never counts. The fixture uses dividers so each one adds to the ceiling. */
const hairline = (name: string) => `.${name} {\n  border-bottom: 1px solid var(--border);\n}\n`;

await mkdir(root, { recursive: true });

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

const write = async (css: string) => writeFile(join(root, 'a.css'), css);
const ratchet = (...args: string[]) =>
  run(process.execPath, [script, ...args, '--root', root, '--baseline', baseline]).then(
    (result) => ({ code: 0, ...result }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      code: error.code ?? 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    }),
  );

test('a sweep lowers the ceiling', async () => {
  await write(hairline('first') + hairline('second'));
  assert.equal((await ratchet('--write')).code, 0, 'the first write makes the baseline');
  await write(hairline('first'));
  const swept = await ratchet('--write');
  assert.equal(swept.code, 0);
  assert.match(swept.stdout, /down from 2/);
  assert.equal(Object.values(JSON.parse(await readFile(baseline, 'utf8'))).length, 1);
});

test('a new surface refuses to be written, and names itself', async () => {
  await write(hairline('first'));
  const before = await readFile(baseline, 'utf8');
  await write(hairline('first') + hairline('third'));
  const refused = await ratchet('--write');
  assert.equal(refused.code, 1, 'a write that would raise the ceiling is refused');
  assert.match(refused.stderr, /would raise the ceiling from 1 to 2/);
  assert.match(refused.stderr, /a\.css:5/);
  assert.match(refused.stderr, /border-bottom: 1px solid/);
  assert.match(refused.stderr, /\.third/);
  assert.equal(
    await readFile(baseline, 'utf8'),
    before,
    'the refused run wrote the baseline anyway',
  );
});

test('raising the ceiling is its own, deliberately named action', async () => {
  await write(hairline('first') + hairline('third'));
  const raised = await ratchet('--raise-baseline');
  assert.equal(raised.code, 0);
  assert.match(raised.stdout, /RAISED from 1/);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 2);
});
