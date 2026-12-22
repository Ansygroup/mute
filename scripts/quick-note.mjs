#!/usr/bin/env node
// Quick-note capture: append timestamped one-liners to a markdown notes file, list and search them.
// Usage: quick-note.mjs add "text" | list [N] | search TERM [--file FILE] [--json]
// Notes file: --file, or MUTE_NOTES_FILE, or ~/.mute-notes.md
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
let file = process.env.MUTE_NOTES_FILE || join(homedir(), '.mute-notes.md');
let json = false;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file') file = args[++i];
  else if (args[i] === '--json') json = true;
  else rest.push(args[i]);
}
const [cmd, ...words] = rest;
const readNotes = () =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('- ['))
        .map((l) => {
          const m = l.match(/^- \[(.+?)\] (.*)$/);
          return m ? { at: m[1], text: m[2] } : null;
        })
        .filter(Boolean)
    : [];

if (cmd === 'add') {
  const text = words.join(' ').trim();
  if (!text) {
    console.error('usage: quick-note.mjs add "text"');
    process.exit(1);
  }
  appendFileSync(file, `- [${new Date().toISOString()}] ${text}\n`);
  console.log(json ? JSON.stringify({ added: text }) : `noted: ${text}`);
} else if (cmd === 'list') {
  const n = Number(words[0]) || 10;
  const notes = readNotes().slice(-n);
  if (json) console.log(JSON.stringify(notes, null, 2));
  else
    for (const note of notes)
      console.log(`- [${note.at.slice(0, 16).replace('T', ' ')}] ${note.text}`);
} else if (cmd === 'search') {
  const term = words.join(' ').toLowerCase();
  if (!term) {
    console.error('usage: quick-note.mjs search TERM');
    process.exit(1);
  }
  const hits = readNotes().filter((n) => n.text.toLowerCase().includes(term));
  if (json) console.log(JSON.stringify(hits, null, 2));
  else
    for (const hit of hits) console.log(`- [${hit.at.slice(0, 16).replace('T', ' ')}] ${hit.text}`);
} else {
  console.error('usage: quick-note.mjs add|list|search ...');
  process.exit(1);
}
