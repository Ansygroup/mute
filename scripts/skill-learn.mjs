#!/usr/bin/env node
// Self-improvement log: record which prompts and approaches scored well on a
// Task, and recall the best ones next time. Idea inspired by Hermes Agent
// Self-evolution (NousResearch/hermes-agent, MIT; ideas only, no code copied).
// Dependency-free JSON store.
// Usage:
//   Save: skill-learn.mjs save --task "كتابة عنوان" --prompt "..." --score 4 [--tags أخبار]
//   Best: skill-learn.mjs best --task "كتابة عنوان" [--json]
//   List: skill-learn.mjs list [--json] [--file F]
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
  ? `${process.env.MUTE_DATA_ROOT}/skill-learn.json`
  : `${process.env.HOME}/.local/share/mute/skill-learn.json`;
if (opts['--file']) file = opts['--file'];

let db = { entries: [] };
try {
  db = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  // First run: start with an empty store.
}
const save = () => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(db, null, 2));
};

if (cmd === 'save') {
  const task = opts['--task'],
    prompt = opts['--prompt'],
    score = Number(opts['--score']);
  if (!task || !prompt || !(score >= 1 && score <= 5)) {
    console.error('usage: save --task "..." --prompt "..." --score 1..5 [--tags a,b]');
    process.exit(1);
  }
  const tags = opts['--tags']
    ? opts['--tags']
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  db.entries.push({ task, prompt, score, tags, at: new Date().toISOString().slice(0, 10) });
  save();
  console.log(`اتسجلت المحاولة (تقييم ${score}/5) لمهمة "${task}"`);
} else if (cmd === 'best') {
  const task = opts['--task'];
  if (!task) {
    console.error('usage: best --task "..." [--json]');
    process.exit(1);
  }
  const rows = db.entries.filter((e) => e.task.includes(task)).sort((a, b) => b.score - a.score);
  if (argv.includes('--json')) {
    console.log(JSON.stringify(rows, null, 2));
    process.exit(0);
  }
  if (rows.length === 0) {
    console.log('مفيش محاولات مسجلة للمهمة دي');
    process.exit(0);
  }
  const top = rows[0];
  console.log(`أفضل محاولة (${top.score}/5، ${top.at}):`);
  console.log(top.prompt);
} else if (cmd === 'list') {
  if (argv.includes('--json')) {
    console.log(JSON.stringify(db.entries, null, 2));
    process.exit(0);
  }
  for (const e of db.entries) console.log(`[${e.score}/5] ${e.task}: ${e.prompt.slice(0, 50)}…`);
} else {
  console.error('commands: save | best | list');
  process.exit(1);
}
