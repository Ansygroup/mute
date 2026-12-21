#!/usr/bin/env node
// A ceiling that has stopped protecting is a gate that cannot fail.
//
// Every ceiling in .github/measure/baselines.json was derived from measurements, and a ceiling
// stays honest only while the thing it measures stays near it. When the measured value sits far
// below its ceiling for several rows in a row, the row is green because the ceiling is old, not
// because the weight is good. This reads the table and says so, and it changes nothing.
//
// Three rules, and they are the whole design:
//   - three rows minimum, because a conclusion from one row is a guess;
//   - silent below that, and silent when the rows are near their ceilings;
//   - a warning only: no ceiling is ever rewritten here.
import { readFileSync } from 'node:fs';

/** Measured columns, by the ceiling key each one is compared against. */
const columns = [
  { header: 'Boot to ready', ceiling: 'ready_ms_max', unit: 'ms' },
  { header: 'Idle RSS after 5 min', ceiling: 'idle_rss_kb_max', unit: 'KB' },
  { header: 'Task peak RAM', ceiling: 'peak_rss_kb_max', unit: 'KB' },
  { header: 'Task peak CPU', ceiling: 'peak_cpu_percent_max', unit: '%' },
];

/** How far below its ceiling a measurement must sit before the ceiling is called stale. */
export const staleFactor = 2;

const number = (cell) => {
  const match = /-?\d+(?:\.\d+)?/.exec(String(cell ?? ''));
  return match ? Number(match[0]) : undefined;
};

/** The table's rows, oldest first, each with its mode and its measured numbers by ceiling key. */
export function parseRows(markdown) {
  const lines = markdown.split('\n');
  const headerLine = lines.find((line) => line.startsWith('| When'));
  if (!headerLine) return [];
  const headers = headerLine
    .split('|')
    .map((cell) => cell.trim())
    .filter(Boolean);
  const index = new Map(headers.map((header, position) => [header, position]));
  const rows = [];
  for (const line of lines) {
    if (!line.startsWith('| 20')) continue;
    const cells = line
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell, position, all) => !(position === 0 || position === all.length - 1));
    const when = cells[index.get('When (UTC)')];
    const mode = cells[index.get('Mode')];
    if (!when || !mode) continue;
    const measured = {};
    for (const column of columns) {
      const position = index.get(column.header);
      if (position === undefined) continue;
      const value = number(cells[position]);
      if (value !== undefined) measured[column.ceiling] = value;
    }
    rows.push({ when, mode, measured });
  }
  return rows;
}

const round = (value, unit) => (unit === '%' ? Math.ceil(value) : Math.ceil(value / 1000) * 1000);

/** Every ceiling that has stopped protecting, with the rows that say so. */
export function staleCeilings({ rows, baselines, factor = staleFactor, window = 3 }) {
  const found = [];
  for (const [mode, ceilings] of Object.entries(baselines ?? {})) {
    const modeRows = rows.filter((row) => row.mode === mode).slice(-window);
    if (modeRows.length < window) continue;
    for (const column of columns) {
      const ceiling = ceilings[column.ceiling];
      if (typeof ceiling !== 'number' || ceiling <= 0) continue;
      const values = modeRows
        .map((row) => ({ when: row.when, value: row.measured[column.ceiling] }))
        .filter((entry) => typeof entry.value === 'number');
      if (values.length < window) continue;
      const highest = Math.max(...values.map((entry) => entry.value));
      if (ceiling <= highest * factor) continue;
      found.push({
        mode,
        ceiling: column.ceiling,
        unit: column.unit,
        current: ceiling,
        highest,
        rows: values,
        suggested: round(highest * 1.25, column.unit),
      });
    }
  }
  return found;
}

export function warningFor(finding) {
  const rows = finding.rows
    .map((row) => `${row.when} ${row.value}${finding.unit === '%' ? '%' : ''}`)
    .join(', ');
  return (
    `::warning::${finding.mode} ${finding.ceiling} is ${finding.current} and the highest of the ` +
    `last ${finding.rows.length} rows is ${finding.highest} (${rows}); the ceiling has stopped ` +
    `protecting. Re-derive it from these rows, about ${finding.suggested}.`
  );
}

function main(argv) {
  const options = { table: 'docs/measure.md', baselines: '.github/measure/baselines.json' };
  for (let position = 0; position < argv.length; position += 1) {
    if (argv[position] === '--table') options.table = argv[(position += 1)];
    else if (argv[position] === '--baselines') options.baselines = argv[(position += 1)];
    else if (argv[position] === '--json') options.json = true;
  }
  const rows = parseRows(readFileSync(options.table, 'utf8'));
  const baselines = JSON.parse(readFileSync(options.baselines, 'utf8'));
  const findings = staleCeilings({ rows, baselines });
  if (options.json) {
    process.stdout.write(`${JSON.stringify({ findings }, null, 2)}\n`);
    return 0;
  }
  for (const finding of findings) process.stdout.write(`${warningFor(finding)}\n`);
  return 0;
}

if (process.argv[1]?.endsWith('ceiling-drift.mjs')) main(process.argv.slice(2));
