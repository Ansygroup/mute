#!/usr/bin/env node
// Expense tracker: log spending with category and note, see totals. Stored as JSONL, offline.
// Usage: expenses.mjs add AMOUNT [CATEGORY] [NOTE...] | list [N] | total [--month YYYY-MM] [--json]
// Currency: --currency EGP (default), or MUTE_CURRENCY. Data file: --file PATH or MUTE_EXPENSES_FILE.
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const defaultFile = join(homedir(), '.mute-expenses.jsonl');
const legacyFile = join(homedir(), '.mute-expenses.jsonl');
// Migration: an existing legacy file keeps being used until the new one exists, so no data is orphaned.
let file = process.env.MUTE_EXPENSES_FILE || (existsSync(defaultFile) || !existsSync(legacyFile) ? defaultFile : legacyFile);
let currency = process.env.MUTE_CURRENCY || 'EGP',
  json = false;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file') file = args[++i];
  else if (args[i] === '--currency') currency = args[++i].toUpperCase();
  else if (args[i] === '--json') json = true;
  else rest.push(args[i]);
}
const [cmd, ...words] = rest;
const readRows = () =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

if (cmd === 'add') {
  const amount = Number(words[0]);
  if (!Number.isFinite(amount) || amount <= 0) {
    console.error('usage: expenses.mjs add AMOUNT [CATEGORY] [NOTE...]');
    process.exit(1);
  }
  const row = {
    at: new Date().toISOString(),
    amount,
    currency,
    category: words[1] || 'general',
    note: words.slice(2).join(' '),
  };
  appendFileSync(file, JSON.stringify(row) + '\n');
  console.log(`added: ${amount} ${currency} (${row.category})`);
} else if (cmd === 'list') {
  const n = Number(words[0]) || 10;
  const rows = readRows().slice(-n);
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
    process.exit(0);
  }
  for (const r of rows)
    console.log(
      `- [${r.at.slice(0, 10)}] ${r.amount} ${r.currency} (${r.category})${r.note ? ' ' + r.note : ''}`,
    );
} else if (cmd === 'total') {
  const month = words[0] === '--month' ? words[1] : null;
  const rows = readRows().filter((r) => !month || r.at.startsWith(month));
  const byCat = {};
  let sum = 0;
  for (const r of rows) {
    sum += r.amount;
    byCat[r.category] = (byCat[r.category] || 0) + r.amount;
  }
  const result = {
    month: month || 'all',
    total: Math.round(sum * 100) / 100,
    currency,
    byCategory: byCat,
  };
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  }
  console.log(`total (${result.month}): ${result.total} ${currency}`);
  for (const [c, v] of Object.entries(byCat)) console.log(`  ${c}: ${Math.round(v * 100) / 100}`);
} else {
  console.error('usage: expenses.mjs add|list|total ...');
  process.exit(1);
}
