#!/usr/bin/env node
// Run a small agent "crew": break a task into role steps (researcher, writer,
// Reviewer) and chain each role's output into the next. Idea adapted from the
// MIT-licensed crewAI project (https://github.com/crewAIInc/crewAI, 61k+ stars);
// The runner here is a small dependency-free implementation, not copied code.
// Usage:
//   Plan: crew-run.mjs plan "topic" [--crew NAME] [--json]
//   Step: crew-run.mjs step --crew NAME --role ROLE --input "text" [--json]
// Crews live in .agents/crews/*.json: { "name": "...", "roles": [{ "role", "goal", "instruction" }] }
import { readFileSync, readdirSync } from "node:fs";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
const json = "--json" in opts || argv.includes("--json") ? true : Boolean(opts["--json"]);
const D = new URL("..", import.meta.url).pathname;
const crewName = opts["--crew"] || "content";

let crew;
try {
  crew = JSON.parse(readFileSync(`${D}.agents/crews/${crewName}.json`, "utf8"));
} catch {
  console.error(`crew "${crewName}" not found. Available: ${readdirSync(`${D}.agents/crews`).map((f) => f.replace(/\.json$/, "")).join(", ")}`);
  process.exit(1);
}
if (!Array.isArray(crew.roles) || crew.roles.length === 0) { console.error("crew has no roles"); process.exit(1); }

if (cmd === "plan") {
  const topic = args[1];
  if (!topic) { console.error('usage: plan "topic" [--crew NAME]'); process.exit(1); }
  const steps = crew.roles.map((r, i) => ({ step: i + 1, role: r.role, goal: r.goal, input: i === 0 ? topic : `output of step ${i}` }));
  if (json) { console.log(JSON.stringify({ crew: crew.name, topic, steps }, null, 2)); process.exit(0); }
  console.log(`Crew "${crew.name}" on topic: ${topic}`);
  for (const s of steps) console.log(`${s.step}. ${s.role} — ${s.goal} (input: ${s.input})`);
} else if (cmd === "step") {
  const role = opts["--role"], input = opts["--input"] ?? "";
  const r = crew.roles.find((x) => x.role === role);
  if (!r) { console.error(`role "${role}" not in crew "${crew.name}"`); process.exit(1); }
  if (json) { console.log(JSON.stringify({ crew: crew.name, ...r, input }, null, 2)); process.exit(0); }
  console.log(`Role: ${r.role} — goal: ${r.goal}`);
  console.log(`Instructions: ${r.instruction}`);
  if (input) console.log(`Input:\n${input}`);
} else {
  console.error("commands: plan | step");
  process.exit(1);
}
