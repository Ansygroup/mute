import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  isListedInput,
  parseState,
  staleReason,
  taskBriefMaxLines,
  taskFolderProblems,
  taskNegativeList,
  taskStateBlock,
  taskStateBlockMaxChars,
  taskVerdicts,
  taskVerdictFor,
  taskWorkspacePaths,
} from '../src/shared/task-workspace.ts';
import {
  buildStamp,
  checkTaskFolder,
  createTaskFolders,
  readTaskFolder,
  taskFolderPath,
  writeTaskFolder,
  type TaskFolderRow,
} from '../src/server/task-workspace.ts';

const thread = '11111111-2222-3333-4444-555555555555';
const task = '66666666-7777-8888-9999-aaaaaaaaaaaa';

const roots: string[] = [];
after(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

async function folder() {
  const dataRoot = await mkdtemp(join(tmpdir(), 'mute-task-folder-'));
  roots.push(dataRoot);
  return { dataRoot, options: { dataRoot, ownerId: 'owner-1' } };
}

function row(overrides: Partial<TaskFolderRow> = {}): TaskFolderRow {
  return {
    id: task,
    title: 'Send the invoice to the accountant',
    brief: 'The invoice for November is in outputs/invoice.pdf.',
    done_when: 'The accountant has the invoice and says so.',
    steps: ['Draft the invoice', 'Send it', 'Confirm it arrived'],
    step_index: 1,
    state: 'open',
    next_check: null,
    created_at: new Date('2026-12-24T16:00:00Z'),
    message_id: '99999999-8888-7777-6666-555555555555',
    updated_at: new Date('2026-12-24T16:05:00Z'),
    turn_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    thread_id: thread,
    turn_status: 'running',
    error: null,
    waiting_reason: null,
    turns_run: 1,
    message_attachments: [],
    ...overrides,
  };
}

function listing(overrides: Record<string, unknown> = {}) {
  return {
    entries: [
      { name: 'task.md', directory: false },
      { name: 'state.json', directory: false },
      { name: 'journal.jsonl', directory: false },
      { name: 'inputs', directory: true },
      { name: 'drafts', directory: true },
      { name: 'outputs', directory: true },
    ],
    files: {
      'task.md': `# A task\n\n- task: ${task}\n- done when: it is done\n`,
      'state.json': `{"verdict":"planned","task":"${task}","written":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
      'journal.jsonl': `{"verdict":"planned","at":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
      'inputs/manifest.json': `{"task":"${task}"}\n`,
    },
    ...overrides,
  };
}

describe('a task folder is a contract', () => {
  it('writes every entry the contract declares, and the check passes on it', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    const entries = (await readdir(dir)).sort();
    assert.deepEqual(entries, [
      'drafts',
      'inputs',
      'journal.jsonl',
      'outputs',
      'state.json',
      'task.md',
    ]);
    for (const path of taskWorkspacePaths) {
      const parts = path.split('/');
      const head = await readdir(join(dir, ...parts.slice(0, -1)), { withFileTypes: true }).catch(
        () => null,
      );
      if (parts.length > 1)
        assert.ok(
          head?.some((entry) => entry.name === parts.at(-1)),
          `${path} was not written`,
        );
    }
    assert.deepEqual(await checkTaskFolder(options, thread, task), []);
  });

  it('lists the files the task was handed, instead of an empty list', async () => {
    /*
     * The manifest is what a cold reader is given, and the Do-not-load list forbids loading
     * anything it does not name. Written with an empty list it told a task that had been handed a
     * file that it was handed nothing and told it not to read it, so these are the owner message's
     * own artifacts, mapped and filtered rather than taken on trust.
     */
    const { options } = await folder();
    await writeTaskFolder(
      options,
      row({
        turn_status: 'succeeded',
        message_attachments: [
          {
            id: 'art-1',
            name: 'invoice.pdf',
            mimeType: 'application/pdf',
            size: 48_213,
            url: '/files/art-1',
          },
          { id: 'art-2', name: 'note.txt', mimeType: 'text/plain', size: 12, url: '/files/art-2' },
          { name: 'kept without an id', mimeType: 'text/plain' },
          { name: 'no type, so not a file the row can describe', size: 4 },
        ],
      }),
    );
    const dir = taskFolderPath(options, thread, task);
    const manifest = JSON.parse(await readFile(join(dir, 'inputs', 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.attachments, [
      {
        id: 'art-1',
        name: 'invoice.pdf',
        mimeType: 'application/pdf',
        bytes: 48_213,
        url: '/files/art-1',
      },
      { id: 'art-2', name: 'note.txt', mimeType: 'text/plain', bytes: 12, url: '/files/art-2' },
      { id: '', name: 'kept without an id', mimeType: 'text/plain', bytes: 0, url: '' },
    ]);
    assert.deepEqual(await checkTaskFolder(options, thread, task), []);
  });

  it('fails when the folder has no state file', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    await rm(join(dir, 'state.json'));
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('state.json')),
      problems.join('\n'),
    );
  });

  it('fails when the folder carries something the contract does not declare', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    await writeFile(join(taskFolderPath(options, thread, task), 'notes.txt'), 'scratch\n');
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('notes.txt')),
      problems.join('\n'),
    );
  });

  it('fails when the state file is not one machine-readable line', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    const state = parseState(await readFile(join(dir, 'state.json'), 'utf8'));
    assert.ok(state);
    await writeFile(join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('state.json')),
      problems.join('\n'),
    );
  });

  it('fails when the journal and the state disagree', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    const journal = await readFile(join(dir, 'journal.jsonl'), 'utf8');
    await writeFile(
      join(dir, 'journal.jsonl'),
      journal.replace('"verdict":"running"', '"verdict":"done"'),
    );
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('journal.jsonl')),
      problems.join('\n'),
    );
  });

  it('fails when the task folder is missing altogether', async () => {
    const { options } = await folder();
    assert.deepEqual(await checkTaskFolder(options, thread, task), [
      'the task folder does not exist',
    ]);
  });

  it('refuses an id that is not a task id, so a folder cannot be addressed elsewhere', async () => {
    const { options } = await folder();
    assert.throws(() => taskFolderPath(options, thread, '../../etc'));
  });

  it('reports a file it cannot read instead of throwing into the turn', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    await chmod(join(dir, 'task.md'), 0o000);
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('task.md')),
      problems.join('\n'),
    );
  });

  it('reports a folder where the contract declares a file', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    await rm(join(dir, 'state.json'));
    await mkdir(join(dir, 'state.json'));
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('state.json is a folder')),
      problems.join('\n'),
    );
  });

  it('reports outputs as a file rather than a folder', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row());
    const dir = taskFolderPath(options, thread, task);
    await rm(join(dir, 'outputs'), { recursive: true });
    await writeFile(join(dir, 'outputs'), 'not a folder\n');
    const problems = await checkTaskFolder(options, thread, task);
    assert.ok(
      problems.some((problem) => problem.includes('outputs is a file')),
      problems.join('\n'),
    );
  });

  it('reports a folder it cannot address instead of throwing into the turn', async () => {
    // The task turn calls the check while an answer is still owed, and a throw there fails the
    // turn: a folder that cannot be read is a problem to report, never a reason to fail the work.
    const { options } = await folder();
    const problems = await checkTaskFolder(options, thread, 'not-a-task-id');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /could not be read/);
  });
});

describe('the state file is a view of the rows', () => {
  it('says a waiting turn waits, with the reason it gave', async () => {
    const { options } = await folder();
    const state = await writeTaskFolder(
      options,
      row({ turn_status: 'waiting', waiting_reason: 'Needs the accountant address' }),
    );
    assert.equal(state.verdict, 'waiting');
    assert.equal(state.reason, 'Needs the accountant address');
    const last = (
      await readFile(join(taskFolderPath(options, thread, task), 'journal.jsonl'), 'utf8')
    )
      .trim()
      .split('\n')
      .at(-1);
    assert.equal(JSON.parse(last!).verdict, 'waiting');
  });

  it('gives an interrupted turn its own verdict, not a plain failure', async () => {
    const { options } = await folder();
    const state = await writeTaskFolder(
      options,
      row({ turn_status: 'failed', error: 'Interrupted.' }),
    );
    assert.equal(state.verdict, 'interrupted');
    const failed = await writeTaskFolder(
      options,
      row({ turn_status: 'failed', error: 'The provider refused the request.' }),
    );
    assert.equal(failed.verdict, 'failed');
  });

  it('treats a task whose first turn has not started as planned, not running', async () => {
    const { options } = await folder();
    const planned = await writeTaskFolder(options, row({ turn_status: 'queued', turns_run: 0 }));
    assert.equal(planned.verdict, 'planned');
    const noTurn = await writeTaskFolder(
      options,
      row({ turn_id: null, turn_status: null, turns_run: 0 }),
    );
    assert.equal(noTurn.verdict, 'planned');
  });

  it('moves the state and keeps one journal line per transition', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row(), Date.parse('2026-12-24T16:00:00Z'));
    await writeTaskFolder(options, row({ step_index: 2 }), Date.parse('2026-12-24T16:05:00Z'));
    const done = await writeTaskFolder(
      options,
      row({ state: 'done', step_index: 3 }),
      Date.parse('2026-12-24T16:09:00Z'),
    );
    assert.equal(done.verdict, 'done');
    assert.equal(done.step, '3 of 3');
    const lines = (
      await readFile(join(taskFolderPath(options, thread, task), 'journal.jsonl'), 'utf8')
    )
      .trim()
      .split('\n');
    assert.equal(lines.length, 3);
    assert.deepEqual(
      lines.map((line) => JSON.parse(line).verdict),
      ['running', 'running', 'done'],
    );
    assert.deepEqual(await checkTaskFolder(options, thread, task), []);
  });

  it('keeps the journal bounded however long a task runs', async () => {
    const { options } = await folder();
    for (let index = 0; index < 240; index++)
      await writeTaskFolder(options, row(), Date.parse('2026-12-24T16:00:00Z') + index * 1000);
    const lines = (
      await readFile(join(taskFolderPath(options, thread, task), 'journal.jsonl'), 'utf8')
    )
      .trim()
      .split('\n');
    assert.ok(lines.length <= 200, `${lines.length} lines`);
    assert.deepEqual(await checkTaskFolder(options, thread, task), []);
  });
});

describe('a resumed task reads where the work got to', () => {
  it('reads the state file back with the time it was written and the build', async () => {
    const { options } = await folder();
    const written = await writeTaskFolder(options, row(), Date.parse('2026-12-24T16:00:00Z'));
    const read = await readTaskFolder(options, {
      threadId: thread,
      taskId: task,
      currentVerdict: 'running',
      updatedAt: new Date('2026-12-24T16:00:00Z'),
      now: Date.parse('2026-12-24T16:01:00Z'),
    });
    assert.equal(read?.state.verdict, 'running');
    assert.equal(read?.state.written, written.written);
    assert.equal(read?.state.build, buildStamp());
    assert.equal(read?.stale, null);
  });

  it('calls a running turn whose process is gone stale instead of trusting it', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row(), Date.parse('2026-12-24T16:00:00Z'));
    const read = await readTaskFolder(options, {
      threadId: thread,
      taskId: task,
      currentVerdict: 'running',
      updatedAt: new Date('2026-12-24T16:00:00Z'),
      now: Date.parse('2026-12-24T16:30:00Z'),
    });
    assert.match(String(read?.stale), /turn is gone/);
  });

  it('calls a file the rows moved past stale', async () => {
    const { options } = await folder();
    await writeTaskFolder(options, row(), Date.parse('2026-12-24T16:00:00Z'));
    const read = await readTaskFolder(options, {
      threadId: thread,
      taskId: task,
      currentVerdict: 'done',
      updatedAt: new Date('2026-12-24T16:20:00Z'),
      now: Date.parse('2026-12-24T16:21:00Z'),
    });
    assert.match(String(read?.stale), /rows say done/);
  });

  it('has no state to read before the first write, which is not an error', async () => {
    const { options } = await folder();
    const read = await readTaskFolder(options, {
      threadId: thread,
      taskId: task,
      currentVerdict: 'planned',
      updatedAt: new Date(),
    });
    assert.equal(read, null);
  });

  it('answers nothing for an id a folder cannot be named by, rather than throwing', async () => {
    const { options } = await folder();
    const read = await readTaskFolder(options, {
      threadId: `test-${thread}`,
      taskId: task,
      currentVerdict: 'running',
      updatedAt: new Date(),
    });
    assert.equal(read, null);
    assert.throws(
      () => taskFolderPath(options, `test-${thread}`, task),
      /addressed by its thread and task ids/,
    );
  });
});

describe('what a task turn costs', () => {
  it('carries the state in one bounded line, whatever the reason is', () => {
    for (const verdict of taskVerdicts) {
      const line = taskStateBlock(
        {
          verdict,
          task,
          turn: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          written: '2026-12-24T16:00:00.000Z',
          build: '0.9.4',
          step: '2 of 3',
          reason: 'x'.repeat(400),
          next: '2026-12-24T18:00:00.000Z',
        },
        { now: Date.parse('2026-12-24T16:05:00Z') },
      );
      assert.ok(line.length <= taskStateBlockMaxChars, `${verdict}: ${line.length}`);
    }
  });

  it('calls a file another build wrote stale, because the code moved under it', () => {
    const reason = staleReason(
      {
        verdict: 'running',
        task,
        turn: null,
        written: '2026-12-24T16:00:00.000Z',
        build: '0.9.3',
        step: null,
        reason: null,
        next: null,
      },
      {
        now: Date.parse('2026-12-24T16:01:00Z'),
        currentVerdict: 'running',
        writtenAt: null,
        currentBuild: '0.9.4',
      },
    );
    assert.match(String(reason), /build 0\.9\.3 and this is build 0\.9\.4/);
  });
});

describe('the verdict a folder shows', () => {
  it('follows the turn, and the task row when the task is closed', () => {
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'running', error: null, turnsRun: 1 }),
      'running',
    );
    assert.equal(
      taskVerdictFor({ taskState: 'done', turnStatus: 'succeeded', error: null, turnsRun: 1 }),
      'done',
    );
    /* A give-up ends the turn without doing the thing: nothing is running and the task is still
       open, which is the same verdict a success leaves - the difference is on the turn, not here. */
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'gave_up', error: null, turnsRun: 1 }),
      'waiting',
    );
    assert.equal(
      taskVerdictFor({
        taskState: 'cancelled',
        turnStatus: 'cancelled',
        error: null,
        turnsRun: 1,
      }),
      'cancelled',
    );
    assert.equal(
      taskVerdictFor({
        taskState: 'open',
        turnStatus: 'failed',
        error: 'Interrupted.',
        turnsRun: 1,
      }),
      'interrupted',
    );
  });

  it('does not call a task that has already run planned', () => {
    /*
     * The case every multi-turn task hits between two turns, and the table never asserted it. A
     * successful turn does not close a task, so the task is open with nothing running: that is
     * `waiting`, and `planned` is reserved for a first turn that has not started, which is why the
     * two queued rows below differ only by turnsRun.
     */
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'succeeded', error: null, turnsRun: 1 }),
      'waiting',
    );
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'queued', error: null, turnsRun: 0 }),
      'planned',
    );
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'queued', error: null, turnsRun: 2 }),
      'waiting',
    );
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: null, error: null, turnsRun: 0 }),
      'planned',
    );
    // A cancelled turn on a task that is still open: the task row says the task is not over, so the
    // folder says waiting. The runner marks a turn cancelled on its own (its abort branch) without
    // touching the task, so this pair is a state the code produces rather than one it avoids.
    assert.equal(
      taskVerdictFor({ taskState: 'open', turnStatus: 'cancelled', error: null, turnsRun: 1 }),
      'waiting',
    );
  });

  it('never lets a stale file be read as a running one', () => {
    const reason = staleReason(
      {
        verdict: 'running',
        task,
        turn: null,
        written: '2026-12-24T16:00:00.000Z',
        build: '0.9.4',
        step: null,
        reason: null,
        next: null,
      },
      {
        now: Date.parse('2026-12-24T17:00:00Z'),
        currentVerdict: 'running',
        writtenAt: null,
      },
    );
    assert.match(String(reason), /turn is gone/);
  });

  it('reports a brief that does not say what done means', () => {
    const problems = taskFolderProblems(
      {
        entries: [
          { name: 'task.md', directory: false },
          { name: 'state.json', directory: false },
          { name: 'journal.jsonl', directory: false },
          { name: 'inputs', directory: true },
          { name: 'drafts', directory: true },
          { name: 'outputs', directory: true },
        ],
        files: {
          'task.md': `# A task\n\n- task: ${task}\n`,
          'state.json': `{"verdict":"planned","task":"${task}","written":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
          'journal.jsonl': `{"verdict":"planned","at":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
          'inputs/manifest.json': `{"task":"${task}"}\n`,
        },
      },
      task,
    );
    assert.ok(
      problems.some((problem) => problem.includes('done')),
      problems.join('\n'),
    );
  });
});

describe('the contract bounds what a turn reads and trusts', () => {
  it('refuses a state file that carries content rather than status and pointers', () => {
    const problems = taskFolderProblems(
      listing({
        files: {
          ...listing().files,
          'state.json': `{"verdict":"running","task":"${task}","written":"2026-12-24T16:00:00.000Z","build":"0.9.4","brief":"the whole brief, which belongs on the row"}\n`,
        },
      }),
      task,
    );
    assert.ok(
      problems.some((problem) => problem.includes('brief')),
      problems.join('\n'),
    );
  });

  it('refuses done with nothing produced, on disk or on the row', () => {
    const done = listing({
      files: {
        ...listing().files,
        'state.json': `{"verdict":"done","task":"${task}","written":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
        'journal.jsonl': `{"verdict":"done","at":"2026-12-24T16:00:00.000Z","build":"0.9.4"}\n`,
      },
      outputs: [],
      result: '',
    });
    assert.ok(
      taskFolderProblems(done, task).some((problem) => problem.includes('nothing was produced')),
    );
    // Either side of the predicate is enough: a file on disk, or a result on the row.
    assert.equal(
      taskFolderProblems({ ...done, outputs: ['report.pdf'] }, task).filter((problem) =>
        problem.includes('nothing was produced'),
      ).length,
      0,
    );
    assert.equal(
      taskFolderProblems({ ...done, result: 'The accountant has it.' }, task).filter((problem) =>
        problem.includes('nothing was produced'),
      ).length,
      0,
    );
  });

  it('reports a brief past its ceiling instead of truncating it', () => {
    const long = listing({
      files: {
        ...listing().files,
        'task.md': `# A task\n\n- task: ${task}\n- done when: it is done\n${'- a line\n'.repeat(taskBriefMaxLines)}`,
      },
    });
    assert.ok(
      taskFolderProblems(long, task).some((problem) => problem.includes('past the 60-line')),
    );
  });

  it('names what a task may not load, and keeps a listed input usable', () => {
    assert.ok(taskNegativeList.some((line) => line.includes('Another task')));
    assert.ok(taskNegativeList.some((line) => line.includes('manifest.json')));
    assert.equal(isListedInput('invoice.pdf', ['invoice.pdf']), true);
    assert.equal(isListedInput('./invoice.pdf', ['invoice.pdf']), true);
    assert.equal(isListedInput('../../../other-task/outputs/x.pdf', ['invoice.pdf']), false);
  });
});

describe('the folders the server keeps', () => {
  it('writes through the transaction client it was given', async () => {
    const { options } = await folder();
    const seen: string[] = [];
    const client = {
      query: async (text: string) => {
        seen.push(text);
        return { rows: [row({ state: 'done', turn_status: 'succeeded' })] };
      },
    };
    const folders = createTaskFolders(options);
    const state = await folders.record(client, task);
    assert.equal(state?.verdict, 'done');
    assert.equal(seen.length, 1);
    assert.deepEqual(await folders.check(thread, task), []);
  });

  it('logs and drops a folder it could not write instead of failing the turn', async () => {
    const { options } = await folder();
    const client = {
      query: async () => {
        throw new Error('the database went away');
      },
    };
    assert.equal(await createTaskFolders(options).record(client, task), undefined);
  });
});
