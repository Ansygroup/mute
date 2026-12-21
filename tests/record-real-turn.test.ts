import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/*
 * The first-reply number is the one that says whether Mute works, so the tests are about what the
 * Row says and what it refuses to say: the first turn's own milliseconds, the count of turns that
 * Were real answers beside it, nothing invented when a run recorded no turn, and no duplicate row
 * When the same run is recorded twice.
 */
const script = fileURLToPath(new URL('../scripts/record-real-turn.mjs', import.meta.url));

const report = (turns: Array<Record<string, unknown>>) =>
  JSON.stringify({ steps: [{ step: 'composer' }, { step: 'turns', turns }] });

const real = [
  { turn: 1, firstSeenMs: 3231, settledMs: 3434, text: 'Hello!', realAnswer: true, why: '' },
  { turn: 2, firstSeenMs: 1643, settledMs: 2048, text: 'Done.', realAnswer: true, why: '' },
  { turn: 3, firstSeenMs: 1640, settledMs: 2044, text: 'done', realAnswer: true, why: '' },
];

const run = (turns: Array<Record<string, unknown>>, table?: string) => {
  const directory = mkdtempSync(join(tmpdir(), 'real-turn-'));
  const reportPath = join(directory, 'report.json');
  const tablePath = join(directory, 'measure.md');
  writeFileSync(reportPath, report(turns));
  writeFileSync(tablePath, table ?? '# Measured numbers\n\n| When (UTC) | main |\n|---|---|\n');
  const out = execFileSync(
    process.execPath,
    [
      script,
      '--report',
      reportPath,
      '--table',
      tablePath,
      '--when',
      '2026-12-21T10:18Z',
      '--sha',
      '020ac47d',
      '--provider',
      'google',
      '--model',
      'gemini-3-pro',
    ],
    { encoding: 'utf8' },
  ).trim();
  return { out, table: readFileSync(tablePath, 'utf8'), reportPath, tablePath };
};

test('the first turn time is recorded with the count of real answers beside it', () => {
  const { out } = run(real);
  assert.equal(
    out,
    '| 2026-12-21T10:18Z | 020ac47d | google | gemini-3-pro | 3231 ms | 3434 ms | 3 of 3 |',
  );
});

test('a run whose turns were not answers records the time and says zero answered', () => {
  const { out } = run([
    {
      turn: 1,
      firstSeenMs: 28000,
      settledMs: 28100,
      text: 'busy',
      realAnswer: false,
      why: 'failure text',
    },
    {
      turn: 2,
      firstSeenMs: 28100,
      settledMs: 28200,
      text: 'busy',
      realAnswer: false,
      why: 'failure text',
    },
    {
      turn: 3,
      firstSeenMs: 28200,
      settledMs: 28300,
      text: 'busy',
      realAnswer: false,
      why: 'failure text',
    },
  ]);
  assert.match(out, /\| 28000 ms \| 28100 ms \| 0 of 3 \|$/);
});

test('a report with no turn records nothing and fails loudly', () => {
  const directory = mkdtempSync(join(tmpdir(), 'real-turn-'));
  const reportPath = join(directory, 'report.json');
  const tablePath = join(directory, 'measure.md');
  writeFileSync(reportPath, JSON.stringify({ steps: [{ step: 'composer' }] }));
  writeFileSync(tablePath, '# Measured numbers\n');
  assert.throws(() =>
    execFileSync(process.execPath, [script, '--report', reportPath, '--table', tablePath], {
      encoding: 'utf8',
      stdio: 'pipe',
    }),
  );
  assert.equal(readFileSync(tablePath, 'utf8'), '# Measured numbers\n');
});

test('the table gets its heading and header when it has never had one', () => {
  const { table } = run(real);
  assert.match(table, /^## Real turns$/m);
  assert.match(
    table,
    /^\| When \(UTC\) \| main \| Provider \| Model \| First reply \| Settled \| Replies that answered \|$/m,
  );
  assert.match(
    table,
    /^\| 2026-12-21T10:18Z \| 020ac47d \| google \| gemini-3-pro \| 3231 ms \| 3434 ms \| 3 of 3 \|$/m,
  );
});

test('a row lands under the heading, before the next section, and never twice', () => {
  const first = run(
    real,
    '# Measured numbers\n\n## Real turns\n\n| When (UTC) | main |\n|---|---|\n\n## Something else\n\nA line.\n',
  );
  assert.match(
    first.table,
    /## Real turns\n\n\| When \(UTC\) \| main \|\n\|---\|---\|\n\| 2026-12-21T10:18Z \| 020ac47d \|[\s\S]*\| 3 of 3 \|\n\n## Something else/,
  );
  const again = run(real, first.table);
  assert.equal(again.out, 'this row is already in the table');
  assert.equal(again.table.match(/2026-12-21T10:18Z/g)?.length, 1);
});
