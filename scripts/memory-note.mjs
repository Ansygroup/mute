#!/usr/bin/env node
// Persistent agent memory notes: add, search and forget facts the user stated,
// Stored locally as JSON. Idea adapted from the Apache-2.0 mem0 project
// (https://github.com/mem0ai/mem0, 69k+ stars); the store here is a small
// Dependency-free implementation, not copied code.
// Usage:
//   Add:    memory-note.mjs add "black coffee" [--tags coffee,prefs]
//   Search: memory-note.mjs search "coffee" [--json]
//   Other:  memory-note.mjs list [--json] | memory-note.mjs forget ID
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
let file = process.env.MUTE_DATA_ROOT
  ? `${process.env.MUTE_DATA_ROOT}/memory-notes.json`
  : `${process.env.HOME}/.local/share/mute/memory-notes.json`;
if (opts['--file']) file = opts['--file'];

let db = { notes: [] };
try {
  db = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  // First run: start with an empty store.
}
const save = () => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(db, null, 2));
};

if (cmd === 'add') {
  const text = args[1];
  if (!text) {
    console.error('usage: add "note" [--tags a,b]');
    process.exit(1);
  }
  const tags = opts['--tags']
    ? opts['--tags']
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  const note = {
    id: (db.notes.at(-1)?.id ?? 0) + 1,
    text,
    tags,
    at: new Date().toISOString().slice(0, 10),
  };
  db.notes.push(note);
  save();
  console.log(`Saved note #${note.id}`);
} else if (cmd === 'search') {
  const q = (args[1] || '').toLowerCase();
  if (!q) {
    console.error('usage: search "query" [--json]');
    process.exit(1);
  }
  const hits = db.notes.filter(
    (n) => n.text.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)),
  );
  if (argv.includes('--json')) {
    console.log(JSON.stringify(hits, null, 2));
    process.exit(0);
  }
  if (hits.length === 0) {
    console.log('No matching notes');
    process.exit(0);
  }
  for (const n of hits)
    console.log(`#${n.id} (${n.at}) ${n.text}${n.tags.length ? ` [${n.tags.join(', ')}]` : ''}`);
} else if (cmd === 'list') {
  if (argv.includes('--json')) {
    console.log(JSON.stringify(db.notes, null, 2));
    process.exit(0);
  }
  for (const n of db.notes)
    console.log(`#${n.id} (${n.at}) ${n.text}${n.tags.length ? ` [${n.tags.join(', ')}]` : ''}`);
} else if (cmd === 'forget') {
  const id = Number(args[1]);
  const before = db.notes.length;
  db.notes = db.notes.filter((n) => n.id !== id);
  if (db.notes.length === before) {
    console.error(`No note #${args[1]}`);
    process.exit(1);
  }
  save();
  console.log(`Forgot note #${id}`);
} else {
  console.error('commands: add | search | list | forget');
  process.exit(1);
}
