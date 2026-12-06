#!/usr/bin/env node
// Scaffold and check spec-driven-development folders: spec, plan, tasks.
// Idea adapted from github/spec-kit (MIT, https://github.com/github/spec-kit,
// 153k+ stars); the templates here are small dependency-free originals.
// Usage:
//   New:   spec-init.mjs new "feature-name" [--dir specs]
//   Check: spec-init.mjs check --dir specs/feature-name [--json]
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];

const TEMPLATES = {
  "spec.md": (name) => `# Spec: ${name}\n\n## Goal\n[one sentence: what the feature does and for whom]\n\n## Story\n[what the user does and gets]\n\n## Acceptance criteria\n- [ ] First criterion\n- [ ] Second criterion\n\n## Out of scope\n[what the feature does not do]\n`,
  "plan.md": () => `# Plan\n\n## Steps\n1. [step]\n2. [step]\n\n## Affected files\n- \n\n## Risks\n- \n`,
  "tasks.md": () => `# Tasks\n\n- [ ] Task 1\n- [ ] Task 2\n- [ ] Test\n`,
};

if (cmd === "new") {
  const name = args[1];
  if (!name) { console.error('usage: new "feature-name" [--dir specs]'); process.exit(1); }
  const dir = join(opts["--dir"] || "specs", name);
  mkdirSync(dir, { recursive: true });
  for (const [file, tpl] of Object.entries(TEMPLATES)) writeFileSync(join(dir, file), tpl(name));
  console.log(`Created spec in ${dir}: spec.md, plan.md, tasks.md`);
} else if (cmd === "check") {
  const dir = opts["--dir"];
  if (!dir || !existsSync(dir)) { console.error('usage: check --dir specs/feature-name'); process.exit(1); }
  const results = [];
  for (const file of Object.keys(TEMPLATES)) results.push({ id: `has-${file}`, ar: `Has ${file}`, pass: existsSync(join(dir, file)) });
  if (existsSync(join(dir, "tasks.md"))) {
    const tasks = readFileSync(join(dir, "tasks.md"), "utf8");
    results.push({ id: "tasks-checkboxes", ar: "Tasks are checkboxes", pass: /- \[ \]/.test(tasks) });
  }
  if (existsSync(join(dir, "spec.md"))) {
    const spec = readFileSync(join(dir, "spec.md"), "utf8");
    results.push({ id: "spec-goal", ar: "Spec has a goal", pass: /## Goal\n\[?[^\]\n]{5,}/.test(spec) });
  }
  const failed = results.filter((r) => !r.pass);
  if (argv.includes("--json")) { console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2)); process.exit(0); }
  if (failed.length === 0) { console.log("Spec passed all checks ✓"); process.exit(0); }
  console.log("Missing:");
  for (const f of failed) console.log(`- ${f.ar}`);
  process.exit(1);
} else {
  console.error("commands: new | check");
  process.exit(1);
}
