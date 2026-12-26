import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logFailure } from '../ports/failure-log.ts';
import type { Artifact, TurnStatus } from '../shared/contracts.ts';
import {
  parseState,
  staleReason,
  taskBriefDocument,
  taskFolderProblems,
  taskInputsManifest,
  taskJournalLine,
  taskJournalMaxLines,
  taskStateLine,
  taskVerdictFor,
  type ManifestAttachment,
  type TaskState,
  type TaskVerdict,
} from '../shared/task-workspace.ts';

/**
 * A task's folder, written from the rows.
 *
 * Every write here is derived from `tasks` and `turns` at the moment a row changes, so the file is
 * a view and never a second truth. The caller passes the transaction's client: the write happens
 * after the row it describes, and a turn that was refused, stopped or fenced out never reached the
 * statement, so it cannot write this file either.
 *
 * A failure to write is logged and dropped. The owner's work does not fail because a folder could
 * not be made; the folder is then out of shape, which the check reports.
 */

export interface TaskFolderOptions {
  dataRoot: string;
  ownerId: string;
}

/**
 * The build a state line names: the version the deployment already reports, which is the desktop
 * app's own version and the revision the self-host bundle stamps into `MUTE_APP_VERSION`. A git
 * commit is not readable from inside the runtime image, so none is invented here.
 */
export function buildStamp(env: NodeJS.ProcessEnv = process.env): string {
  const version = env.MUTE_APP_VERSION?.trim();
  return version ? version.slice(0, 40) : 'unknown';
}

const safeId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function taskFolderPath(options: TaskFolderOptions, threadId: string, taskId: string) {
  if (!safeId.test(threadId) || !safeId.test(taskId))
    throw new Error('A task folder is addressed by its thread and task ids.');
  return join(options.dataRoot, 'workspaces', threadId, 'tasks', taskId);
}

export interface TaskFolderRow {
  id: string;
  title: string;
  brief: string;
  done_when: string;
  steps: string[] | null;
  step_index: number;
  state: string;
  next_check: Date | null;
  created_at: Date;
  message_id: string | null;
  updated_at: Date;
  turn_id: string | null;
  thread_id: string | null;
  turn_status: TurnStatus | null;
  error: string | null;
  waiting_reason: string | null;
  /** How many of the task's turns are not queued, so a first turn can be told from a later one. */
  turns_run: number;
  /** The owner message's attachments, as the row stores them: the files the task was handed. */
  message_attachments: unknown;
}

/**
 * What these functions need from a database handle, so a pool and a transaction client both fit and
 * a test can pass a stand-in.
 */
export type TaskFolderClient = {
  query: (text: string, values: unknown[]) => Promise<{ rows: TaskFolderRow[] }>;
};

const rowSql = `SELECT t.id,t.title,t.brief,t.done_when,t.steps,t.step_index,t.state,t.next_check,
  t.created_at,t.message_id,t.updated_at,
  u.id AS turn_id,u.thread_id,u.status AS turn_status,u.error,u.waiting_reason,
  (SELECT count(*) FROM turns x
    WHERE x.owner_id=t.owner_id AND x.task_id=t.id AND x.status<>'queued')::int AS turns_run,
  m.attachments AS message_attachments
  FROM tasks t
  LEFT JOIN LATERAL (
    SELECT r.id,r.thread_id,r.status,r.error,r.waiting_reason FROM turns r
    WHERE r.owner_id=t.owner_id AND r.task_id=t.id
    ORDER BY r.created_at DESC,r.id DESC LIMIT 1
  ) u ON true
  LEFT JOIN messages m ON m.id=t.message_id AND m.owner_id=t.owner_id
  WHERE t.id=$1 AND t.owner_id=$2`;

function reasonFor(verdict: TaskVerdict, row: TaskFolderRow): string | null {
  if (verdict === 'waiting') return shorten(row.waiting_reason) ?? betweenTurns(row);
  if (verdict === 'failed' || verdict === 'interrupted') return shorten(row.error);
  if (verdict === 'cancelled') return shorten(row.error) ?? null;
  return null;
}

/**
 * Why a task with nothing running is waiting, when it is not waiting on a person.
 *
 * A finished turn leaves the task open, and the line has to say which of the two it is: a turn that
 * ran and finished, or a next turn that is already queued. Without this the verdict says `waiting`
 * and the reason is empty, which reads like a task that is waiting for something nobody named.
 */
function betweenTurns(row: TaskFolderRow): string | null {
  if (row.turn_status === 'succeeded') return 'the last turn finished and the task is still open';
  if (row.turn_status === 'queued' && row.turns_run > 0) return 'the next turn is queued';
  if (row.turn_status === 'cancelled') return 'the turn was cancelled and the task is still open';
  return null;
}

/**
 * The files the task was handed, read off the owner message's own attachments.
 *
 * An artifact the row cannot describe is dropped rather than written as a blank line: a manifest
 * entry with no name is not a record of anything. `size` becomes `bytes` because that is what the
 * manifest calls it, and the url is kept as it stands, since that is where the request points.
 */
function manifestAttachments(value: unknown): ManifestAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const artifact = entry as Partial<Artifact> | null;
    if (!artifact || typeof artifact.name !== 'string' || typeof artifact.mimeType !== 'string')
      return [];
    return [
      {
        id: typeof artifact.id === 'string' ? artifact.id : '',
        name: artifact.name,
        mimeType: artifact.mimeType,
        bytes: typeof artifact.size === 'number' ? artifact.size : 0,
        url: typeof artifact.url === 'string' ? artifact.url : '',
      },
    ];
  });
}

function shorten(text: string | null): string | null {
  const trimmed = text?.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.length <= 200 ? trimmed : `${trimmed.slice(0, 199)}…`;
}

function stepText(index: number, steps: string[] | null): string | null {
  if (!steps?.length) return null;
  return `${Math.min(index + 1, steps.length)} of ${steps.length}`;
}

async function writeAtomic(path: string, body: string) {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, body, { mode: 0o600 });
  await rename(temporary, path);
}

async function writeIfChanged(path: string, body: string) {
  const current = await readFile(path, 'utf8').catch(() => null);
  if (current === body) return;
  await writeAtomic(path, body);
}

/**
 * Writes the whole folder for one task from the rows. Idempotent, so a transition that changes
 * nothing but the time still leaves a consistent folder.
 */
export async function writeTaskFolder(
  options: TaskFolderOptions,
  row: TaskFolderRow,
  now = Date.now(),
): Promise<TaskState> {
  if (!row.thread_id) throw new Error('A task folder needs the thread its first turn ran in.');
  const dir = taskFolderPath(options, row.thread_id, row.id);
  await mkdir(join(dir, 'inputs'), { recursive: true, mode: 0o700 });
  await mkdir(join(dir, 'drafts'), { recursive: true, mode: 0o700 });
  await mkdir(join(dir, 'outputs'), { recursive: true, mode: 0o700 });

  const build = buildStamp();
  const steps = row.steps ?? [];
  const verdict = taskVerdictFor({
    taskState: row.state,
    turnStatus: row.turn_status,
    error: row.error,
    turnsRun: row.turns_run ?? 0,
  });
  const state: TaskState = {
    verdict,
    task: row.id,
    turn: row.turn_id,
    written: new Date(now).toISOString(),
    build,
    step: stepText(row.step_index, steps),
    reason: reasonFor(verdict, row),
    next: row.next_check ? row.next_check.toISOString() : null,
  };

  await writeIfChanged(
    join(dir, 'task.md'),
    taskBriefDocument({
      id: row.id,
      title: row.title,
      doneWhen: row.done_when,
      brief: row.brief,
      steps,
      createdAt: row.created_at.toISOString(),
      build,
    }),
  );
  await writeIfChanged(
    join(dir, 'inputs', 'manifest.json'),
    taskInputsManifest({
      task: row.id,
      written: state.written,
      build,
      messageId: row.message_id,
      attachments: manifestAttachments(row.message_attachments),
    }),
  );

  const journalPath = join(dir, 'journal.jsonl');
  const kept = (await readFile(journalPath, 'utf8').catch(() => ''))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-(taskJournalMaxLines - 1));
  const line = taskJournalLine({
    verdict: state.verdict,
    at: state.written,
    build,
    turn: state.turn,
    step: state.step,
    reason: state.reason,
  });
  if (kept.at(-1) !== line.trim())
    await writeAtomic(journalPath, `${[...kept, line.trim()].join('\n')}\n`);

  await writeAtomic(join(dir, 'state.json'), taskStateLine(state));
  return state;
}

/**
 * Rewrites the folder of one task from its rows, inside the caller's transaction.
 *
 * Called at every transition: a turn claimed, a turn settled, a task's step or goal changed, a task
 * closed. The row has already moved when this runs, which is why a transition that was refused
 * cannot produce a line here.
 */
export async function recordTaskFolder(
  client: TaskFolderClient,
  options: TaskFolderOptions,
  taskId: string,
): Promise<TaskState | undefined> {
  try {
    return await writeTaskFolderForTurn(client, options, taskId);
  } catch (error) {
    logFailure('task_folder_write_failed', error, { taskId });
    return undefined;
  }
}

/**
 * The same write, with the failure left to the caller.
 *
 * A caller inside a transaction needs this one. A statement that fails aborts the transaction, so an
 * error swallowed here would leave every later statement in it failing with 25P02: the turn would
 * never settle and nothing would say why. Wrapped in a savepoint by the caller, the write is dropped
 * and the transaction survives, which is what the paragraph above promises and this function makes
 * possible.
 */
export async function writeTaskFolderForTurn(
  client: TaskFolderClient,
  options: TaskFolderOptions,
  taskId: string,
): Promise<TaskState | undefined> {
  const row = (await client.query(rowSql, [taskId, options.ownerId])).rows[0];
  if (!row) return undefined;
  return await writeTaskFolder(options, row);
}

/** The state file a task's turn reads, with the reason it cannot be trusted when there is one. */
export async function readTaskFolder(
  options: TaskFolderOptions,
  input: {
    threadId: string;
    taskId: string;
    currentVerdict: TaskVerdict;
    updatedAt: Date;
    now?: number;
  },
): Promise<{ state: TaskState; stale: string | null } | null> {
  /*
   * An id that cannot address a folder is a task this caller does not have, not a failure. The
   * reader is called for tasks that may not exist yet, so an id the folder cannot be named by
   * answers the same way: nothing to read. Leaving that to the caller turned a fixture id into an
   * exception in every turn that read a folder.
   */
  if (!safeId.test(input.threadId) || !safeId.test(input.taskId)) return null;
  const path = join(taskFolderPath(options, input.threadId, input.taskId), 'state.json');
  const text = await readFile(path, 'utf8').catch(() => null);
  if (!text) return null;
  const state = parseState(text);
  if (!state) return null;
  return {
    state,
    stale: staleReason(state, {
      now: input.now ?? Date.now(),
      currentVerdict: input.currentVerdict,
      writtenAt: input.updatedAt.getTime(),
      currentBuild: buildStamp(),
    }),
  };
}

/** What is wrong with one task's folder. Empty means it matches the contract. */
export async function checkTaskFolder(
  options: TaskFolderOptions,
  threadId: string,
  taskId: string,
  result?: string | null,
): Promise<string[]> {
  /*
   * This never throws, and that is a rule rather than a habit: the task turn calls it while the
   * answer is still owed, and a throw there reaches the turn's own catch, which fails the turn. A
   * folder that cannot be read is a problem to report, never a reason to fail work that is done.
   */
  try {
    const dir = taskFolderPath(options, threadId, taskId);
    const listing = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
      const code = (error as { code?: string }).code;
      return code === 'ENOENT' ? null : 'unreadable';
    });
    if (listing === null) return ['the task folder does not exist'];
    if (listing === 'unreadable') return ['the task folder is there and cannot be read'];
    const read = async (path: string) => readFile(join(dir, path), 'utf8').catch(() => null);
    return taskFolderProblems(
      {
        entries: listing.map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
        files: {
          'task.md': await read('task.md'),
          'state.json': await read('state.json'),
          'journal.jsonl': await read('journal.jsonl'),
          'inputs/manifest.json': await read('inputs/manifest.json'),
        },
        outputs: await readdir(join(dir, 'outputs')).catch(() => []),
        ...(result === undefined ? {} : { result }),
      },
      taskId,
    );
  } catch (error) {
    return [
      `the task folder could not be read: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }
}

export function createTaskFolders(options: TaskFolderOptions) {
  return {
    path: (threadId: string, taskId: string) => taskFolderPath(options, threadId, taskId),
    record: (client: TaskFolderClient, taskId: string) => recordTaskFolder(client, options, taskId),
    write: (client: TaskFolderClient, taskId: string) =>
      writeTaskFolderForTurn(client, options, taskId),
    read: (input: Parameters<typeof readTaskFolder>[1]): ReturnType<typeof readTaskFolder> =>
      readTaskFolder(options, input),
    check: (threadId: string, taskId: string, result?: string | null) =>
      checkTaskFolder(options, threadId, taskId, result),
  };
}

export type TaskFolders = ReturnType<typeof createTaskFolders>;
