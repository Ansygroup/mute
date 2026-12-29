#!/usr/bin/env node
// Habit tracker: add habits, check them in daily, see streaks. Stored as JSON, offline.
// Usage: habits.mjs add "name" | check "name" | list [--json]
// Data file: --file PATH, or MUTE_HABITS_FILE, or ~/.mute-habits.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const defaultFile = join(homedir(), '.mute-habits.json');
const legacyFile = join(homedir(), '.mute-habits.json');
// Migration: an existing legacy file keeps being used until the new one exists, so no data is orphaned.
let file = process.env.MUTE_HABITS_FILE || (existsSync(defaultFile) || !existsSync(legacyFile) ? defaultFile : legacyFile);
let json = false;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file') file = args[++i];
  else if (args[i] === '--json') json = true;
  else rest.push(args[i]);
}
const [cmd, ...words] = rest;
const today = new Date().toISOString().slice(0, 10);
const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const save = (data) => writeFileSync(file, JSON.stringify(data, null, 2));
const streak = (days) => {
  let n = 0;
  const d = new Date();
  if (!days.includes(d.toISOString().slice(0, 10))) d.setDate(d.getDate() - 1);
  while (days.includes(d.toISOString().slice(0, 10))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
};

if (cmd === 'add') {
  const name = words.join(' ').trim();
  if (!name) {
    console.error('usage: habits.mjs add "name"');
    process.exit(1);
  }
  const data = load();
  if (data[name]) {
    console.error(`habit exists: ${name}`);
    process.exit(1);
  }
  data[name] = [];
  save(data);
  console.log(`added: ${name}`);
} else if (cmd === 'check') {
  const name = words.join(' ').trim();
  const data = load();
  if (!data[name]) {
    console.error(`unknown habit: ${name}`);
    process.exit(1);
  }
  if (!data[name].includes(today)) data[name].push(today);
  save(data);
  console.log(`checked: ${name} (${today})`);
} else if (cmd === 'list') {
  const data = load();
  const rows = Object.entries(data).map(([name, days]) => ({
    name,
    doneToday: days.includes(today),
    streak: streak(days),
    total: days.length,
  }));
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
    process.exit(0);
  }
  if (!rows.length) {
    console.log('no habits yet');
    process.exit(0);
  }
  for (const r of rows)
    console.log(
      `${r.doneToday ? '[x]' : '[ ]'} ${r.name} — streak ${r.streak} day(s), total ${r.total}`,
    );
} else {
  console.error('usage: habits.mjs add|check|list ...');
  process.exit(1);
}
