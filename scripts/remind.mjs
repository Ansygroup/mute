#!/usr/bin/env node
// Reminders: add "text" --at HH:MM or --in Nm/Nh, list what's due or upcoming. Stored as JSON, offline.
// Usage: remind.mjs add "text" (--at HH:MM | --in 30m|2h) | list [--all] [--json]
// Data file: --file PATH or MUTE_REMINDERS_FILE or ~/.mute-reminders.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const defaultFile = join(homedir(), '.mute-reminders.json');
const legacyFile = join(homedir(), '.mute-reminders.json');
// Migration: an existing legacy file keeps being used until the new one exists, so no data is orphaned.
let file = process.env.MUTE_REMINDERS_FILE || (existsSync(defaultFile) || !existsSync(legacyFile) ? defaultFile : legacyFile);
let json = false,
  at = null,
  inMin = null,
  all = false;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file') file = args[++i];
  else if (args[i] === '--json') json = true;
  else if (args[i] === '--all') all = true;
  else if (args[i] === '--at') at = args[++i];
  else if (args[i] === '--in') {
    const m = args[++i].match(/^(\d+)(m|h)$/);
    if (!m) {
      console.error('--in must be like 30m or 2h');
      process.exit(1);
    }
    inMin = Number(m[1]) * (m[2] === 'h' ? 60 : 1);
  } else rest.push(args[i]);
}
const [cmd, ...words] = rest;
const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
const save = (rows) => writeFileSync(file, JSON.stringify(rows, null, 2));

if (cmd === 'add') {
  const text = words.join(' ').trim();
  if (!text || (!at && !inMin)) {
    console.error('usage: remind.mjs add "text" (--at HH:MM | --in 30m)');
    process.exit(1);
  }
  let due = new Date();
  if (inMin) due = new Date(due.getTime() + inMin * 60000);
  else {
    const m = at.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) {
      console.error('--at must be HH:MM');
      process.exit(1);
    }
    due.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (due < new Date()) due.setDate(due.getDate() + 1);
  }
  const rows = load();
  rows.push({ text, due: due.toISOString(), done: false });
  save(rows);
  console.log(`reminder set: "${text}" at ${due.toISOString().slice(0, 16).replace('T', ' ')}`);
} else if (cmd === 'list') {
  const now = new Date();
  const rows = load().filter(
    (r) => all || (!r.done && new Date(r.due) <= new Date(now.getTime() + 24 * 3600000)),
  );
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
    process.exit(0);
  }
  if (!rows.length) {
    console.log('no reminders');
    process.exit(0);
  }
  for (const r of rows) {
    const due = new Date(r.due);
    console.log(
      `${due <= now && !r.done ? 'DUE' : r.done ? 'done' : '   '} ${due.toISOString().slice(0, 16).replace('T', ' ')}  ${r.text}`,
    );
  }
} else {
  console.error('usage: remind.mjs add|list ...');
  process.exit(1);
}
