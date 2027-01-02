#!/usr/bin/env node
/* One local check that cannot pass by accident.
   It names the tree it is checking before it checks anything, and prints a count for every step
   even when that count is zero, so a killed process (empty output, exit 137) can never be read as
   a pass. Here a check that reports nothing counts as a failure, not as a success. */
import { spawnSync } from 'node:child_process';

const run = (command, args) =>
  spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const git = (...args) => (run('git', args).stdout ?? '').trim();

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
const head = git('rev-parse', 'HEAD');
const stat = git('diff', '--stat', 'origin/main');
console.log(`tree: ${branch} at ${head}`);
console.log(`diff against origin/main:\n${stat || '  (none)'}`);

let failed = false;
const step = (name, command, args, pattern) => {
  const result = run(command, args);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const hits = output.match(pattern) ?? [];
  const silent = output.trim() === '';
  console.log(
    `\n== ${name}: exit=${result.status} findings=${hits.length}${silent ? ' output=EMPTY' : ''}`,
  );
  if (result.status !== 0 || silent) {
    failed = true;
    console.log(output.trim().split('\n').slice(-20).join('\n') || '  (no output at all)');
  }
};

step('types', 'node_modules/.bin/bun', ['check', '--no-script'], /error TS\d+/g);
step('lint', 'node_modules/.bin/oxlint', [], /^\s*x eslint\(/gm);
step('format', 'node', ['scripts/check-format.mjs'], /\[warn\]/g);
step('architecture', 'node', ['scripts/check-architecture.mjs'], /(violat|not allowed)/gi);
step('capabilities', 'node', ['scripts/check-capabilities.mjs'], /(missing|failed|error)/gi);
/* A build is the only step that resolves every import. Deleting a stylesheet left an import behind
   in `main.tsx` and every step above stayed green; the build is what caught it, so it belongs in the
   one check a person runs before pushing. */
step('build', 'node_modules/.bin/vite', ['build'], /(error|UNRESOLVED_IMPORT)/gi);
/* The design rules, over every route. A rule in a document is a rule only while someone remembers
   it, and nobody did: the Add a note dialog shipped with a native select and a native date field.
   This is the step that reads the rules instead of the person. */
step('design', 'node', ['scripts/check-design-rules.mjs'], /violations left/g);
/* And nothing dead: a file nothing imports, a class nothing wears, a token nothing reads. The old
   design is deleted rather than carried, and this is what keeps the list from growing back. */
step('dead', 'node', ['scripts/check-dead-design.mjs'], /in the baseline/g);
/* And one of everything: two definitions of a token, a class, a control or a face are a coin flip
   on load order, and the losing half is invisible until someone looks at a frame. */
step('duplication', 'node', ['scripts/check-duplication.mjs'], /in the baseline/g);

console.log(`\nresult: ${failed ? 'FAILED' : 'clean'}`);
process.exit(failed ? 1 : 0);
