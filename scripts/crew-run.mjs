#!/usr/bin/env node
// Run a small agent "crew": break a task into role steps (researcher, writer,
// Reviewer) and chain each role's output into the next. Idea adapted from the
// MIT-licensed crewAI project (https://github.com/crewAIInc/crewAI, 61k+ stars);
// The runner here is a small dependency-free implementation, not copied code.
// Usage:
//   Plan: crew-run.mjs plan "topic" [--crew NAME] [--dir PATH] [--json]
//   Step: crew-run.mjs step --crew NAME --role ROLE --input "text" [--dir PATH] [--json]
// Crews live in <dir>/*.json: { "name": "...", "roles": [{ "role", "goal", "instruction" }] }
// The folder is told, never inferred: --dir, then MUTE_CREWS_DIR, then the image default.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_DIR = '/opt/mute/.agents/crews';
const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
const json = '--json' in opts || argv.includes('--json') ? true : Boolean(opts['--json']);
const dir = opts['--dir'] || process.env.MUTE_CREWS_DIR || DEFAULT_DIR;
const crewName = opts['--crew'] || 'content';

function folderMissing() {
  console.error(
    `crews folder not found: ${dir}\n` +
      `Create one with: mkdir -p ${dir} && cat > ${join(dir, `${crewName}.json`)} <<'JSON'\n` +
      `{"name":"${crewName}","roles":[{"role":"Researcher","goal":"...","instruction":"..."}]}\nJSON\n` +
      `Or point at an existing folder with --dir PATH or MUTE_CREWS_DIR.`,
  );
  process.exit(1);
}

if (!existsSync(dir)) folderMissing();

const crewFile = join(dir, `${crewName}.json`);
if (!existsSync(crewFile)) {
  const available = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''));
  console.error(
    available.length
      ? `crew "${crewName}" not found in ${dir}. Available: ${available.join(', ')}`
      : `crew "${crewName}" not found: ${dir} holds no crew files yet. Add ${crewName}.json with { "name", "roles": [{ "role", "goal", "instruction" }] }.`,
  );
  process.exit(1);
}

let crew;
try {
  crew = JSON.parse(readFileSync(crewFile, 'utf8'));
} catch (error) {
  console.error(
    `${crewFile} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
if (!Array.isArray(crew.roles) || crew.roles.length === 0) {
  console.error(`${crewFile} has no roles`);
  process.exit(1);
}

if (cmd === 'plan') {
  const topic = args[1];
  if (!topic) {
    console.error('usage: plan "topic" [--crew NAME] [--dir PATH]');
    process.exit(1);
  }
  const steps = crew.roles.map((r, i) => ({
    step: i + 1,
    role: r.role,
    goal: r.goal,
    input: i === 0 ? topic : `output of step ${i}`,
  }));
  if (json) {
    console.log(JSON.stringify({ crew: crew.name, topic, steps }, null, 2));
    process.exit(0);
  }
  console.log(`Crew "${crew.name}" on topic: ${topic}`);
  for (const s of steps) console.log(`${s.step}. ${s.role} — ${s.goal} (input: ${s.input})`);
} else if (cmd === 'step') {
  const role = opts['--role'],
    input = opts['--input'] ?? '';
  const r = crew.roles.find((x) => x.role === role);
  if (!r) {
    console.error(
      `role "${role}" not in crew "${crew.name}". Roles: ${crew.roles.map((x) => x.role).join(', ')}`,
    );
    process.exit(1);
  }
  if (json) {
    console.log(JSON.stringify({ crew: crew.name, ...r, input }, null, 2));
    process.exit(0);
  }
  console.log(`Role: ${r.role} — goal: ${r.goal}`);
  console.log(`Instructions: ${r.instruction}`);
  if (input) console.log(`Input:\n${input}`);
} else {
  console.error('commands: plan | step');
  process.exit(1);
}
