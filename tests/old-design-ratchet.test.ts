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
/* A row rule is written between rows, or on a row whose edge another rule zeroes; a side border on
   a bare class with no sibling, no element and no reset is a box edge, which the scan reports and
   never counts. The fixture writes rows, so each one adds to the ceiling. */
const hairline = (name: string) =>
  `.row + .${name} {\n  border-bottom: 1px solid var(--border);\n}\n`;

await mkdir(root, { recursive: true });

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

const write = async (css: string) => writeFile(join(root, 'a.css'), css);
const exemptFile = join(directory, 'exempt.json');
const ratchet = (...args: string[]) =>
  run(process.execPath, [
    script,
    ...args,
    '--root',
    root,
    '--baseline',
    baseline,
    '--exempt',
    exemptFile,
  ]).then(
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

test('a shape drawn by a pseudo-element is not a rule between rows', async () => {
  // The arrow of a hint is two borders on a rotated ::before. It reads as a hairline and it is not
  // one: counting it asks someone to delete the arrow, so the scan tells the two apart and this is
  // the fixture that shows it does - the arrow is free, the row separator beside it is not.
  await write(
    '.hint::before {\n  border-left: 1px solid var(--border);\n  border-top: 1px solid var(--border);\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'the arrow counted as a surface, so the ceiling is one too high');
  assert.match(first.stdout, /1 old-design surface/);
});

test('a field edge and a palette token are not surfaces', async () => {
  // A search box's underline is the shape of the box; a `--warning:` line is the definition of what
  // amber means, not a use of it. Neither is the previous design, and sweeping either leaves a field
  // with no bottom or a palette that no longer says what its colours are.
  await write(
    '.palette input {\n  border-bottom: 1px solid var(--border);\n}\n' +
      ':root {\n  --warning: #c2410c;\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'a field edge or a token was counted as a surface');
});

test('a region that paints its own background keeps its edge', async () => {
  // A border on something that also paints its own fill is the surface's glass edge, which is the
  // current language; a border on a row with no fill is the previous one. The fixture holds both.
  await write(
    '.diagram {\n  background: var(--surface-subtle);\n  border-bottom: 1px solid var(--border);\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'a painted surface edge counted as a rule between rows');
});

test('a declared shape leaves the count, and its reason is written down', async () => {
  // The track under a tab strip is not the previous design. Declaring it costs nothing; leaving it
  // in the count forever teaches the next person to delete it.
  await write('.rail {\n  border-bottom: 1px solid var(--border);\n}\n' + hairline('row'));
  await writeFile(
    exemptFile,
    JSON.stringify({
      kept: [
        {
          file: join(root, 'a.css'),
          rule: '.rail',
          text: 'border-bottom: 1px solid var(--border);',
          reason: 'the track an active tab sits on',
        },
      ],
    }),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'the declared shape was counted anyway');
});

test('an exemption for a rule that is gone is refused', async () => {
  // A reason for a rule nobody can find is how a list like this rots: the check has to say so
  // rather than carry it.
  await write(hairline('row'));
  await writeFile(
    exemptFile,
    JSON.stringify({
      kept: [
        {
          file: join(root, 'a.css'),
          rule: '.rail',
          text: 'border-bottom: 1px solid var(--border);',
          reason: 'the track an active tab sits on',
        },
      ],
    }),
  );
  const refused = await ratchet();
  assert.equal(refused.code, 1, 'a stale exemption passed');
  assert.match(refused.stderr, /declares a rule that is not there/);
  assert.match(refused.stderr, /the track an active tab sits on/);
});

test('a pill with a fill behind it is a surface, not an outline', async () => {
  // The old pill is drawn by its outline alone. One that paints its own fill and keeps the edge is a
  // filled surface, which is the language - so the fixture holds both, and only the outline counts.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write(
    '.outline-pill {\n  border: 1px solid var(--border);\n  border-radius: 999px;\n  background: transparent;\n}\n' +
      '.filled-pill {\n  border: 1px solid var(--border);\n  border-radius: 999px;\n  background: var(--hover);\n}\n',
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'a filled pill was counted, or the outline pill was not');
});

test('the frame of a window, a tab track and a swapped pane edge are not rows', async () => {
  // Four shapes that read as hairlines and are not rules between rows. If the classifier stops
  // telling them apart, the next sweep deletes a window's foot or the track under a tab strip.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write(
    '.desk-foot {\n  border-top: 1px solid var(--mute-line);\n}\n' +
      '.tabs-underline {\n  border-bottom: 1px solid var(--border);\n}\n' +
      '.places-list {\n  border-inline-start: 0;\n  border-top: 1px solid var(--border);\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'a window foot, a tab track or a pane edge counted as a row separator');
});

const total = async () => {
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  return Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
};

test('a container edge is not a rule between rows', async () => {
  // A grid's top border closes the grid. Reading it as a rule between rows asks someone to delete
  // the edge of a container, which is how a seat map lost its top.
  await write(
    '.seat-grid {\n  display: grid;\n  border-top: 1px solid var(--border);\n}\n' + hairline('row'),
  );
  const first = await ratchet('--raise-baseline');
  assert.equal(first.code, 0);
  assert.equal(await total(), 1, 'the container edge counted, so the ceiling is one too high');
});

test('a sibling rule and a child rule are still rules between rows', async () => {
  await write(
    '.row + .row {\n  border-top: 1px solid var(--border);\n}\n' +
      '.list > * + * {\n  border-top: 1px solid var(--border);\n}\n',
  );
  const first = await ratchet('--raise-baseline');
  assert.equal(first.code, 0);
  assert.equal(await total(), 2, 'a rule between two rows stopped counting');
});

test('a collapsed table cell rule is the table grid, not a row rule', async () => {
  await write(
    '.compare {\n  border-collapse: collapse;\n}\n' +
      '.compare tbody tr > * {\n  border-top: 1px solid var(--border);\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--raise-baseline');
  assert.equal(first.code, 0);
  assert.equal(await total(), 1, 'the table grid counted as a row rule');
});

test('the same cell rule in a table that does not collapse is counted', async () => {
  await write('.compare tbody tr > * {\n  border-top: 1px solid var(--border);\n}\n');
  const first = await ratchet('--raise-baseline');
  assert.equal(first.code, 0);
  assert.equal(await total(), 1, 'a cell border that is not merged stopped being counted');
});

test('a row rule written on the row, with its edge zeroed on the first one, still counts', async () => {
  // The previous design also wrote its rules on the row: the class draws the edge and `:first-child`
  // zeroes it on the one row that must not carry it. Read by shape alone that is a bare class, so it
  // reads as a box edge and the rule is satisfied by an absence.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write(
    '.choice {\n  border-top: 1px solid var(--border);\n}\n' +
      '.choice:first-child {\n  border-top: 0;\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 2, 'the zeroed row rule was not counted');
});

test('a variant that zeroes the edge leaves a row rule behind', async () => {
  // `.wide .option { border-bottom: 0 }` says the option loses its edge in one variant. The rule on
  // `.option` is still a rule between options everywhere else, and the reset names the same class.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write(
    '.option {\n  border-bottom: 1px solid var(--border);\n}\n' +
      '.wide .option {\n  border-bottom: 0;\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 2, 'the variant-zeroed row rule was not counted');
});

test('a pair of elements zeroed on the last one is a row rule', async () => {
  // A definition list's rows are `dt`/`dd` pairs, and the last one has no rule under it. Neither the
  // sibling test nor the bare-element test can see inside `:is()`, so the zeroing rule is the only
  // thing that says these are rows.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write(
    '.fields :is(dt, dd) {\n  border-bottom: 1px solid var(--border);\n}\n' +
      '.fields :is(dt:last-child, dd:last-child) {\n  border-bottom: 0;\n}\n' +
      hairline('row'),
  );
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 2, 'the dt/dd row rule was not counted');
});

test('a class with no sibling, no element and no reset is a box edge', async () => {
  // The other side of the same test: a pane's underside is the current language's glass edge, and
  // nothing in the file says "the next one of these", so it is reported and never counted.
  await rm(baseline, { force: true });
  await writeFile(exemptFile, JSON.stringify({ kept: [] }));
  await write('.pane {\n  border-bottom: 1px solid var(--border);\n}\n' + hairline('row'));
  const first = await ratchet('--write');
  assert.equal(first.code, 0, first.stderr);
  const written = JSON.parse(await readFile(baseline, 'utf8'));
  const total = Object.values<Record<string, number>>(written).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((inner, count) => inner + count, 0),
    0,
  );
  assert.equal(total, 1, 'a box edge was counted as a rule between rows');
});
