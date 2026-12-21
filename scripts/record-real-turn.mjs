#!/usr/bin/env node
// The number that says whether Mute works is the time from the owner's send to a painted reply on
// A real provider. The live-turn job measures it on every merge and then threw it away in an
// Artifact nobody opens, so docs/measure.md carried no first-reply number at all. This reads that
// Run's report and appends one row to the table, and it invents nothing: a run with no real reply
// Is recorded as a run with no real reply, with the count beside it.
import { readFileSync, writeFileSync } from 'node:fs';

/** The heading the rows live under, created when the table does not carry it yet. */
export const heading = '## Real turns';

export const header = [
  '| When (UTC) | main | Provider | Model | First reply | Settled | Replies that answered |',
  '|---|---|---|---|---|---|---|',
];

/** The turns a report recorded, in order, or none when it recorded no turn at all. */
export function turnsOf(report) {
  const steps = Array.isArray(report?.steps) ? report.steps : [];
  const entry = steps.find((step) => step?.step === 'turns' && Array.isArray(step.turns));
  return entry ? entry.turns : [];
}

/** One row: the first turn's numbers, and how many of the turns were real answers. */
export function rowFor({ turns, when, sha, provider, model }) {
  const first = turns[0];
  const answered = turns.filter((turn) => turn?.realAnswer === true).length;
  const ms = (value) => (typeof value === 'number' ? `${value} ms` : 'not measured');
  return `| ${when} | ${sha} | ${provider || 'unknown'} | ${model || 'unknown'} | ${ms(first?.firstSeenMs)} | ${ms(first?.settledMs)} | ${answered} of ${turns.length} |`;
}

/** The table with one row appended, and the heading added when the file has never had one. */
export function appendRow(text, row) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    const body = text.endsWith('\n') ? text : `${text}\n`;
    return `${body}\n${heading}\n\nEvery row is one live-turn run against a real provider, measured from the send to the painted reply. A run with no real reply is recorded as one, so the count beside the time cannot be read as a pass.\n\n${header.join('\n')}\n${row}\n`;
  }
  let end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  if (end === -1) end = lines.length;
  let insert = end;
  while (insert > start && lines[insert - 1].trim() === '') insert -= 1;
  if (insert === start + 1) {
    lines.splice(insert, 0, '', ...header);
    insert += header.length + 1;
  }
  lines.splice(insert, 0, row);
  return lines.join('\n');
}

function option(argv, name, fallback) {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
}

function main(argv) {
  const reportPath = option(argv, 'report', 'live-turn-evidence/report.json');
  const tablePath = option(argv, 'table', 'docs/measure.md');
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const turns = turnsOf(report);
  if (!turns.length) {
    process.stderr.write(`no turn in ${reportPath}, so nothing is recorded\n`);
    return 1;
  }
  const row = rowFor({
    turns,
    when: option(
      argv,
      'when',
      new Date()
        .toISOString()
        .replace(/\.\d+Z$/, 'Z')
        .replace(/:\d\dZ$/, 'Z'),
    ),
    sha: option(argv, 'sha', 'unknown'),
    provider: option(argv, 'provider', ''),
    model: option(argv, 'model', ''),
  });
  const table = readFileSync(tablePath, 'utf8');
  if (table.includes(row)) {
    process.stdout.write('this row is already in the table\n');
    return 0;
  }
  writeFileSync(tablePath, appendRow(table, row));
  process.stdout.write(`${row}\n`);
  return 0;
}

if (process.argv[1]?.endsWith('record-real-turn.mjs')) process.exit(main(process.argv.slice(2)));
