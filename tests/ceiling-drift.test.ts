import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/*
 * The guard against a ceiling that has stopped protecting. It is a warning and nothing else, so
 * the tests are about when it speaks and when it stays quiet: three rows minimum, silent below
 * that, silent when the rows are near their ceilings, and never a change to the ceiling itself.
 */
const script = fileURLToPath(new URL('../scripts/ceiling-drift.mjs', import.meta.url));
const header =
  '| When (UTC) | main | Mode | Verdict | Turn | Boot to ready | Idle RSS after 5 min | Task peak RAM | Task peak CPU | Errors | Runner |';

const table = (rows: Array<[string, string, number, number, number, number]>) =>
  [
    '# Measured numbers',
    '',
    header,
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ([when, mode, boot, idle, peak, cpu]) =>
        `| ${when} | abc12345 | ${mode} | pass | succeeded | ${boot} ms | ${idle} KB | ${peak} | ${cpu} | none | runner |`,
    ),
  ].join('\n');

const baselines = {
  development: {
    ready_ms_max: 6100,
    idle_rss_kb_max: 1397000,
    peak_rss_kb_max: 1530000,
    peak_cpu_percent_max: 195,
  },
};

const run = (rows: Array<[string, string, number, number, number, number]>) => {
  const directory = mkdtempSync(join(tmpdir(), 'ceiling-drift-'));
  const tablePath = join(directory, 'measure.md');
  const baselinesPath = join(directory, 'baselines.json');
  writeFileSync(tablePath, table(rows));
  writeFileSync(baselinesPath, JSON.stringify(baselines));
  return execFileSync(
    process.execPath,
    [script, '--table', tablePath, '--baselines', baselinesPath],
    { encoding: 'utf8' },
  ).trim();
};

test('three rows far below a ceiling name it, with the rows and a suggested number', () => {
  const out = run([
    ['2026-12-19T10:00Z', 'development', 3000, 480000, 620000, 118],
    ['2026-12-20T10:00Z', 'development', 3000, 481000, 621000, 117],
    ['2026-12-21T10:00Z', 'development', 3000, 482000, 622000, 119],
  ]);
  assert.match(out, /development peak_rss_kb_max is 1530000/);
  assert.match(out, /highest of the last 3 rows is 622000/);
  assert.match(out, /Re-derive it from these rows, about 778000/);
});

test('rows near their ceilings say nothing', () => {
  const out = run([
    ['2026-12-19T10:00Z', 'development', 5000, 1200000, 1400000, 180],
    ['2026-12-20T10:00Z', 'development', 5000, 1210000, 1410000, 181],
    ['2026-12-21T10:00Z', 'development', 5000, 1220000, 1420000, 182],
  ]);
  assert.equal(out, '');
});

test('one row is never enough to call a ceiling stale', () => {
  const out = run([['2026-12-21T10:00Z', 'development', 3000, 480000, 620000, 118]]);
  assert.equal(out, '');
});

test('two rows are still not enough', () => {
  const out = run([
    ['2026-12-20T10:00Z', 'development', 3000, 480000, 620000, 118],
    ['2026-12-21T10:00Z', 'development', 3000, 481000, 621000, 119],
  ]);
  assert.equal(out, '');
});

test('a ceiling the baselines do not carry is not judged', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ceiling-drift-'));
  const tablePath = join(directory, 'measure.md');
  const baselinesPath = join(directory, 'baselines.json');
  writeFileSync(
    tablePath,
    table([
      ['2026-12-19T10:00Z', 'development', 3000, 480000, 620000, 118],
      ['2026-12-20T10:00Z', 'development', 3000, 481000, 621000, 119],
      ['2026-12-21T10:00Z', 'development', 3000, 482000, 622000, 120],
    ]),
  );
  writeFileSync(baselinesPath, JSON.stringify({ development: { peak_rss_kb_max: 1530000 } }));
  const out = execFileSync(
    process.execPath,
    [script, '--table', tablePath, '--baselines', baselinesPath],
    { encoding: 'utf8' },
  ).trim();
  assert.match(out, /peak_rss_kb_max/);
  assert.doesNotMatch(out, /peak_cpu_percent_max/);
  assert.doesNotMatch(out, /idle_rss_kb_max/);
});
