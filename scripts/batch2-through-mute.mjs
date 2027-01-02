#!/usr/bin/env node
// Drives the second batch of the old-name removal through a running Mute, then checks the result
// from the host instead of believing the reply.
//
// The reply is a claim. The clone Mute made under its workspace root is the evidence, and the
// repository's own counter is the measure. This script sends the task, waits for the answer, finds
// that clone, and runs `scripts/nod-sweep.mjs` and `scripts/old-name-ceiling.mjs` against it. The
// two numbers it prints are the deliverable; the reply is kept beside them so the two can be read
// against each other.
//
// Usage:
//   node scripts/batch2-through-mute.mjs                    drive a running Mute and verify
//   node scripts/batch2-through-mute.mjs --measure PATH     print the counts for a tree, no server
//
// Environment:
//   MUTE_BASE            default http://127.0.0.1:4310
//   MUTE_AUTH_TOKEN      the server's access token; required unless --measure is used
//   MUTE_DATA_ROOT       default .local; the workspace root is <data root>/workspaces
//   BATCH2_OUT           default batch2-evidence
//   BATCH2_MINUTES       how long the task may take, default 45
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const base = (process.env.MUTE_BASE ?? 'http://127.0.0.1:4310').replace(/\/$/, '');
const token = process.env.MUTE_AUTH_TOKEN ?? '';
const dataRoot = resolve(process.env.MUTE_DATA_ROOT ?? '.local');
const out = resolve(process.env.BATCH2_OUT ?? 'batch2-evidence');
const limitMs = Number(process.env.BATCH2_MINUTES ?? 45) * 60_000;

// The clone is written by the workspace container, which runs as uid 1000. On a runner this script
// runs as uid 1001, so git refuses the tree as "dubious ownership" unless it is told otherwise, and
// the counter shells out to git. One environment for every child this script starts.
const gitEnv = {
  ...process.env,
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'safe.directory',
  GIT_CONFIG_VALUE_0: '*',
};

const host = resolve(process.cwd());

/**
 * Put the host's own counters into the tree before measuring it.
 *
 * The clone is the model's working copy, so it holds the model's copy of the instrument: measuring
 * with it lets a change to `scripts/nod-sweep.mjs` decide the number that judges the change. The two
 * scripts are copied in from the checkout this driver runs in, every time, so what measures is never
 * what is being measured. The allowlist beside them is not copied - lowering its entries is part of
 * the task, and the ceiling is supposed to read the model's.
 */
function installCounters(root) {
  if (resolve(root) === host) return 'host tree: nothing to copy';
  const to = join(root, 'scripts');
  mkdirSync(to, { recursive: true });
  for (const name of ['nod-sweep.mjs', 'old-name-ceiling.mjs']) {
    const from = join(host, 'scripts', name);
    if (!existsSync(from)) throw new Error(`the host has no scripts/${name} to measure with`);
    copyFileSync(from, join(to, name));
  }
  return 'host counters copied into the tree';
}

/** The number `scripts/nod-sweep.mjs` prints first, run in `root`. */
function count(root) {
  installCounters(root);
  const text = execFileSync(process.execPath, ['scripts/nod-sweep.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: gitEnv,
  });
  const first = Number(text.split('\n')[0].trim());
  if (!Number.isFinite(first)) throw new Error(`nod-sweep printed no number in ${root}: ${text}`);
  return { count: first, summary: text.trim().split('\n').slice(1).join(' ').trim() };
}

/** The ceiling gate's report and whether it accepted this tree. */
function ceiling(root) {
  try {
    installCounters(root);
    const text = execFileSync(process.execPath, ['scripts/old-name-ceiling.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: gitEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, report: text.trim().split('\n').filter(Boolean).pop() ?? '' };
  } catch (error) {
    const stdout = error.stdout?.toString() ?? '';
    const stderr = error.stderr?.toString() ?? '';
    return { ok: false, report: `${stdout}${stderr}`.trim().slice(-2_000) };
  }
}

/** Git's own account of what changed in a tree, or the reason it has none. */
function changed(root) {
  const git = (args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: gitEnv,
      maxBuffer: 16 * 1024 * 1024,
    });
  try {
    const status = git(['status', '--porcelain']).split('\n').filter(Boolean);
    const stat = git(['diff', '--stat']).trim().split('\n').filter(Boolean).pop() ?? '';
    const allowlist = git(['diff', '--numstat', '--', 'scripts/old-name-allowlist.json']).trim();
    return { files: status.length, stat, allowlist };
  } catch (error) {
    return { files: 0, stat: '', allowlist: '', error: String(error).slice(0, 300) };
  }
}

/** Every directory under `root` that holds a `.git`, which is the clone Mute made for the task. */
function findClones(root) {
  const found = [];
  const walk = (directory, depth) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.git') continue;
      const path = join(directory, entry.name);
      if (existsSync(join(path, '.git'))) found.push(path);
      else walk(path, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

const measureOnly = process.argv.indexOf('--measure');
if (measureOnly !== -1) {
  const root = resolve(process.argv[measureOnly + 1] ?? '.');
  const measured = count(root);
  console.log(
    JSON.stringify({
      root,
      count: measured.count,
      summary: measured.summary,
      ceiling: ceiling(root),
    }),
  );
  process.exit(0);
}

if (!token) {
  console.error('batch2: MUTE_AUTH_TOKEN is not set, so the server cannot be driven.');
  process.exit(2);
}

const headers = { authorization: `Bearer ${token}` };

async function json(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...headers, ...init.headers },
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

// The task, as the product is given it. Everything the agent needs is in these words: where the
// repository is, what counts as the old name, which occurrences are in scope, what must not move,
// and the exact lines to answer with. Nothing here needs judgement about the product.
const TASK = `The second batch of removing the old product name from the Mute repository.

Clone https://github.com/Ansygroup/mute into your workspace and do all of this work in that clone. Do not push, do not open a pull request, and do not touch any repository other than this clone.

The old name is whatever the repository's own counter counts. That counter is scripts/nod-sweep.mjs, and its rule is written in the comment at the top of that file. Read the rule first and use it as the definition of the old name. Run it once before you change anything and write the number down.

Scope: only the occurrences the counter counts as movable, in files under tests/ and desktop/test/.

Rules:
- Leave every occurrence in these six files exactly as it is: README.md, THIRD-PARTY-NOTICES.md, UPSTREAM.md, desktop/CHANGELOG.md, docs/upstream-sync.md, docs/upstream.md.
- Leave every NOD_ action name exactly as it is.
- Do not rename scripts/nod-sweep.mjs or tests/nod-sweep.test.ts.
- Change no file outside tests/ and desktop/test/ except scripts/old-name-allowlist.json.
- For every file you change, lower that file's entry in scripts/old-name-allowlist.json by exactly the number of occurrences you removed, so the ceiling keeps no slack. Keep each entry's reason. If an entry reaches zero, remove the entry.
- Do not change the behaviour of any test: only the old name in it.

When you are done, run node scripts/nod-sweep.mjs and node scripts/old-name-ceiling.mjs in the clone, and report on separate lines, exactly:
BEFORE: the number the counter printed before you changed anything
AFTER: the number it prints now
FILES: how many files you changed
CEILING: pass, or the gate's own words if it refused
Then say in one or two sentences what you changed and anything you decided to leave alone.`;

const state = await json('/api/state');
const threadId = state?.threadId;
if (!threadId)
  throw new Error(`/api/state returned no threadId: ${JSON.stringify(state).slice(0, 200)}`);

const before = count(process.cwd());
const beforeCeiling = ceiling(process.cwd());
console.log(`BEFORE: ${before.count}`);
console.log(`before ceiling: ${beforeCeiling.report}`);

const known = new Set(
  ((await json(`/api/messages?threadId=${threadId}`)).messages ?? []).map((one) => one.id),
);
const started = Date.now();
await json('/api/messages', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: TASK, threadId }),
});
console.log(`sent the task on thread ${threadId} at ${new Date(started).toISOString()}`);

let reply = '';
let failure = '';
for (;;) {
  await new Promise((done) => setTimeout(done, 5_000));
  const rows = (await json(`/api/messages?threadId=${threadId}`)).messages ?? [];
  const answers = rows.filter((one) => !known.has(one.id) && one.role === 'assistant');
  reply = answers
    .map((one) => one.text ?? '')
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const empty = answers.filter((one) => !one.text);
  if (empty.length) failure = JSON.stringify(empty[empty.length - 1]).slice(0, 400);
  // The turn is over when the reply carries the last line the task asked for and has stopped
  // growing, or when nothing new has arrived for two minutes. A turn that ends by asking a
  // question is a turn that ended; it is kept in the evidence either way.
  if (reply) {
    const lastAt = Math.max(...answers.map((one) => Date.parse(one.createdAt ?? '') || 0));
    const quiet = Date.now() - lastAt;
    if (/CEILING:/.test(reply) && quiet > 15_000) break;
    if (quiet > 120_000) break;
  }
  if (Date.now() - started > limitMs)
    throw new Error(`no finished reply in ${Math.round(limitMs / 60_000)} minutes ${failure}`);
}

const seconds = Math.round((Date.now() - started) / 1000);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'reply.md'), `${reply}\n`);
writeFileSync(join(out, 'task.md'), `${TASK}\n`);
console.log(`reply after ${seconds}s:\n${reply}`);

const clones = findClones(join(dataRoot, 'workspaces'));
console.log(`clones found under the workspace root: ${clones.length ? clones.join(', ') : 'none'}`);
const clone = clones[0];
const evidence = {
  before: before.count,
  beforeSummary: before.summary,
  beforeCeiling,
  after: null,
  afterSummary: null,
  afterCeiling: null,
  changed: null,
  clone: clone ?? null,
  seconds,
  reply,
  failure,
};
let code = 0;
if (!clone) {
  console.error('batch2: no clone under the workspace root, so the work cannot be checked.');
  code = 3;
} else {
  const after = count(clone);
  const afterCeiling = ceiling(clone);
  const diff = changed(clone);
  Object.assign(evidence, {
    after: after.count,
    afterSummary: after.summary,
    afterCeiling,
    changed: diff,
  });
  console.log(`AFTER: ${after.count}`);
  console.log(`after ceiling: ${afterCeiling.report}`);
  console.log(`files changed: ${diff.files} ${diff.stat}`);
  if (after.count >= before.count) {
    console.error('batch2: the counter did not fall, so the batch did not land.');
    code = 4;
  }
}
writeFileSync(join(out, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`SECONDS: ${seconds}`);
console.log(`VERIFIED: ${code === 0 ? 'yes' : 'no'}`);
process.exit(code);
