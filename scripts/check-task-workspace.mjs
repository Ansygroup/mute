#!/usr/bin/env node
// Keep a task's folder shape and the page that describes it in step.
//
// The folder is a contract only if something can fail when it does not hold, and the failure has to
// be in the check every change already runs. This runs in `pnpm lint` beside check-guide-scripts,
// and it is bidirectional in the same way: a declared entry the writer does not write fails, a
// folder entry nothing declares fails, and an entry the page does not name fails too.
//
// It builds the folder with the real writer in a temporary directory, so what it checks is what the
// server does, not a description of it. The unit-level cases are in tests/task-workspace.test.ts.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { taskWorkspaceLayout } from '../src/shared/task-workspace.ts';
import { checkTaskFolder, taskFolderPath, writeTaskFolder } from '../src/server/task-workspace.ts';

const PAGE = 'docs/src/content/docs/how-it-works/task-sessions.md';
const SECTION = "## What a task's folder holds";

const thread = '11111111-2222-3333-4444-555555555555';
const task = '66666666-7777-8888-9999-aaaaaaaaaaaa';
const problems = [];

// 1. The page names exactly what the code declares.
const page = await readFile(PAGE, 'utf8');
const start = page.indexOf(SECTION);
if (start < 0) problems.push(`${PAGE}: no "${SECTION}" section`);
const section = start < 0 ? '' : page.slice(start, page.indexOf('\n## ', start + SECTION.length));
const documented = new Set(
  [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1].replace(/\/$/, '')),
);
const declared = new Set(taskWorkspaceLayout.map((entry) => entry.path.replace(/\/$/, '')));
for (const path of declared)
  if (!documented.has(path))
    problems.push(`${PAGE}: does not describe ${path}, which the folder declares`);
for (const path of documented)
  if (!declared.has(path))
    problems.push(`${PAGE}: describes ${path}, which the folder does not declare`);

// 2. The writer produces every declared entry, and the check passes on what it wrote.
const dataRoot = await mkdtemp(join(tmpdir(), 'mute-task-workspace-'));
const options = { dataRoot, ownerId: 'owner-1' };
try {
  await writeTaskFolder(options, {
    id: task,
    title: 'A task',
    brief: 'What it is for.',
    done_when: 'It is done.',
    steps: ['One'],
    step_index: 0,
    state: 'open',
    next_check: null,
    created_at: new Date('2026-12-24T16:00:00Z'),
    message_id: null,
    updated_at: new Date('2026-12-24T16:00:00Z'),
    turn_id: null,
    thread_id: thread,
    turn_status: 'queued',
    error: null,
    waiting_reason: null,
    turns_run: 0,
    message_attachments: [],
  });
  const written = await checkTaskFolder(options, thread, task);
  if (written.length)
    problems.push(`the folder the writer made does not match: ${written.join('; ')}`);

  // 3. A folder missing its contract fails, which is what makes this a check and not a sentence.
  await unlink(join(taskFolderPath(options, thread, task), 'state.json'));
  const broken = await checkTaskFolder(options, thread, task);
  if (!broken.some((problem) => problem.includes('state.json')))
    problems.push('a folder with no state file passed the check');
  assert.ok(broken.length);
} finally {
  await rm(dataRoot, { recursive: true, force: true });
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`check-task-workspace: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `check-task-workspace: ${declared.size} entries, ${documented.size} described in ${PAGE}, in step`,
);
