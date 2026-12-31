import type { TurnStatus } from './contracts.ts';

/**
 * One task's folder, declared once.
 *
 * The folder is the contract a task's work is done inside: the same six entries every time, each
 * holding one thing, so a person who opens a task's folder knows its state in under a minute and a
 * check can fail when a folder does not match. Without the declaration a folder is a convention,
 * which is what `docs/src/content/docs/how-it-works/sandbox-and-browser.md` used to say it was.
 *
 * Rows stay the source of truth. `tasks` and `turns` own the goal and the execution state; the
 * files here are a view of them, written by the server at each transition and never by the model.
 */
export const taskWorkspaceLayout = [
  { path: 'task.md', kind: 'file', holds: 'what the task is' },
  { path: 'state.json', kind: 'file', holds: 'where it has got to' },
  { path: 'journal.jsonl', kind: 'file', holds: 'what was tried and what happened' },
  { path: 'inputs/manifest.json', kind: 'file', holds: 'what it was given' },
  { path: 'drafts', kind: 'directory', holds: 'work in progress' },
  { path: 'outputs', kind: 'directory', holds: 'what it produced' },
] as const;

export type TaskWorkspacePath = (typeof taskWorkspaceLayout)[number]['path'];

export const taskWorkspacePaths: readonly TaskWorkspacePath[] = taskWorkspaceLayout.map(
  (entry) => entry.path,
);

/**
 * The verdicts a task's state file may carry, in the order a task moves through them.
 *
 * `planned` is a declared stub: a task whose row exists and whose first turn has not started says
 * so, instead of being an empty folder nobody can tell apart from a broken one. `stale` is the one
 * verdict the server never writes: it is what a reader reports when the file it found disagrees
 * with the rows, or when the process that wrote it is gone.
 */
export const taskVerdicts = [
  'planned',
  'running',
  'waiting',
  'done',
  'failed',
  'interrupted',
  'cancelled',
  'stale',
] as const;

export type TaskVerdict = (typeof taskVerdicts)[number];

/**
 * One file the task was handed, as the manifest lists it.
 *
 * The fields are the ones the message row actually carries: the artifact's id, the name it arrived
 * with, its type, its size in bytes and where the request points at it. `path` is not here because
 * the row has no path to give: an attachment is stored as an artifact with a url, and writing a
 * field named path that holds something else would be the same kind of lie this file exists to stop.
 */
export interface ManifestAttachment {
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  url: string;
}

/** The state file as it is written: one line of JSON, verdict first. */
export interface TaskState {
  verdict: TaskVerdict;
  task: string;
  turn: string | null;
  /** When this line was written, ISO 8601. Every line names its own time. */
  written: string;
  /** The build that wrote it, so a resumed task can tell that the world moved. */
  build: string;
  /** Progress as "2 of 4", or null when the task has no steps. */
  step: string | null;
  /** Why it is waiting, or what stopped it. Null while it runs normally. */
  reason: string | null;
  /** The next planned check, ISO 8601. */
  next: string | null;
}

export interface TaskJournalLine {
  verdict: TaskVerdict;
  at: string;
  build: string;
  turn: string | null;
  step: string | null;
  reason: string | null;
}

/** The turn status the interrupted verdict is read from, as `thread.ts` writes it. */
export const interruptedError = 'Interrupted.';

/**
 * What one turn's status means for the task it belongs to.
 *
 * The turn owns execution and the task row owns whether the task is closed, so both are read here
 * rather than either being restated. A task that has not run a turn is `planned`, which is the stub
 * state: without it the first turn of every task would look like work in progress, or like a broken
 * folder nobody can tell apart from an empty one.
 *
 * The other half of that rule is the one this function used to get wrong. `planned` means the first
 * turn has not started, so it cannot describe a task whose turn has finished: a successful turn
 * does not close a task, so the task sits between turns with nothing running. That is `waiting`, and
 * `turnsRun` is what tells the two queued cases apart, a first turn waiting to start from a later
 * one queued after work that already ran.
 */
export function taskVerdictFor(input: {
  taskState: string;
  turnStatus: TurnStatus | null;
  error: string | null;
  /** How many of this task's turns are not queued, so a first turn can be told from a later one. */
  turnsRun: number;
}): TaskVerdict {
  if (input.taskState === 'done') return 'done';
  if (input.taskState === 'cancelled') return 'cancelled';
  switch (input.turnStatus) {
    case 'running':
      return 'running';
    case 'waiting':
      return 'waiting';
    case 'failed':
      return input.error === interruptedError ? 'interrupted' : 'failed';
    case 'cancelled':
      // The task row owns whether the task is over. A cancelled turn on a task that is still open
      // leaves the task open, so the folder says waiting: the view may never disagree with the rows.
      return 'waiting';
    case 'succeeded':
    /* A give-up finished the turn the same way a success did - it just could not do the thing. The
       task is not over and nothing is running, which is 'waiting' for the same reason. */
    case 'gave_up':
      return 'waiting';
    case 'queued':
    case null:
      return input.turnsRun > 0 ? 'waiting' : 'planned';
  }
}

const stateLineOrder = ['verdict', 'task', 'turn', 'written', 'build', 'step', 'reason', 'next'];

/** The state file's body: one line, so the first thing in the file is the verdict. */
export function taskStateLine(state: TaskState): string {
  const record: Record<string, string> = {};
  for (const key of stateLineOrder) {
    const value = state[key as keyof TaskState];
    if (value === null || value === undefined || value === '') continue;
    record[key] = value;
  }
  return `${JSON.stringify(record)}\n`;
}

export function taskJournalLine(line: TaskJournalLine): string {
  const record: Record<string, string> = {};
  for (const key of stateLineOrder) {
    const value = line[key as keyof TaskJournalLine];
    if (value === null || value === undefined || value === '') continue;
    record[key] = value;
  }
  return `${JSON.stringify(record)}\n`;
}

/** The most a journal keeps. A transition is one line, and a task that has run all night is bounded. */
export const taskJournalMaxLines = 200;

/** The most bytes a state file may hold. A file that grows is a file the request pays for. */
export const taskStateMaxBytes = 900;

/**
 * The ceiling on the file a task's turn reads first.
 *
 * The brief comes from the row and can be as long as the owner's request, so the file is not
 * truncated: a truncated brief is a contract that lies about what the task was. The check reports
 * an overage instead, and the row keeps the whole brief either way.
 */
export const taskBriefMaxLines = 60;
export const taskBriefMaxBytes = 6_000;

/**
 * The most one contract plus its inputs may hold, at about four bytes to a token: roughly the
 * 8,000 tokens the owner's token work is measured against. `task.md`, `state.json` and
 * `inputs/manifest.json` together are everything a cold reader needs before it acts.
 */
export const taskContractMaxBytes = 32_000;

/** The keys a state file may carry. Anything else is content, and content belongs on the shelf. */
export const taskStateKeys = [
  'verdict',
  'task',
  'turn',
  'written',
  'build',
  'step',
  'reason',
  'next',
] as const;

/**
 * What the request carries for one task, in one line.
 *
 * It names the turn it was written from, because the reason can be older than the failure the
 * request carries as current: this line is the folder's view, and a reader has to be able to tell
 * which turn it belongs to. It no longer replaces the `previousFailure` block, which is the turn's
 * own error and wins when the two disagree.
 */
export const taskStateBlockMaxChars = 240;

/** A turn id as a request names it: enough to tell two turns apart, short enough to cost nothing. */
export function shortTurnId(turnId: string): string {
  return turnId.slice(0, 8);
}

export function taskStateBlock(state: TaskState, options: { now: number }): string {
  const written = Date.parse(state.written);
  const age = Number.isFinite(written) ? Math.max(0, options.now - written) : null;
  const parts = [`verdict ${state.verdict}`];
  if (state.turn) parts.push(`turn ${shortTurnId(state.turn)}`);
  if (age !== null) parts.push(age < 60_000 ? 'written just now' : `written ${ago(age)} ago`);
  parts.push(`by build ${state.build}`);
  if (state.step) parts.push(`step ${state.step}`);
  if (state.next) parts.push(`next check ${state.next}`);
  if (state.reason) parts.push(`reason: ${state.reason}`);
  const line = `task state: ${parts.join(', ')}`;
  return line.length <= taskStateBlockMaxChars
    ? line
    : `${line.slice(0, taskStateBlockMaxChars - 1)}…`;
}

function ago(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

/**
 * What a task may not load, derived from the contract rather than carried by a field.
 *
 * A field would be a product change for a rule that costs nothing to state, and a rule that costs
 * nothing is one worth making unconditional. These lines are about loading a whole folder as
 * context, not about reading: [Task sessions](/how-it-works/task-sessions/) already says a task may
 * read another task's output by its path, and this does not take that away.
 */
export const taskNegativeList = [
  "Another task's folder as context. Read one named file from it if this task needs it; do not open the folder.",
  'Anything `inputs/manifest.json` does not list. What this task was given is exactly what is listed there.',
  "The folder's own plumbing, such as `.home`: it is the sandbox home, not the work.",
] as const;

/** Whether a path is one of the inputs this task was given. */
export function isListedInput(path: string, inputs: readonly string[]): boolean {
  const normal = path.replace(/^\.\//, '').trim();
  if (!normal) return false;
  return inputs.some((input) => input.replace(/^\.\//, '').trim() === normal);
}

/** What the task is, for the folder's first file. Short enough to read in a minute. */
export function taskBriefDocument(task: {
  id: string;
  title: string;
  doneWhen: string;
  brief: string;
  steps: readonly string[];
  createdAt: string;
  build: string;
}): string {
  const steps = task.steps.slice(0, 20).map((step, index) => `${index + 1}. ${oneLine(step)}`);
  return [
    `# ${oneLine(task.title)}`,
    '',
    `- task: ${task.id}`,
    `- created: ${task.createdAt}`,
    `- build: ${task.build}`,
    `- done when: ${oneLine(task.doneWhen)}`,
    '',
    '## Brief',
    '',
    task.brief.trim() || task.doneWhen.trim(),
    '',
    '## Steps',
    '',
    ...(steps.length ? steps : ['None planned.']),
    '',
    '## Do not load',
    '',
    ...taskNegativeList.map((line) => `- ${line}`),
    '',
  ].join('\n');
}

/** What the task was given: the owner's message it answers, and the files it was handed. */
export function taskInputsManifest(manifest: {
  task: string;
  written: string;
  build: string;
  messageId: string | null;
  attachments: readonly ManifestAttachment[];
}): string {
  return `${JSON.stringify({
    task: manifest.task,
    written: manifest.written,
    build: manifest.build,
    ownerMessage: manifest.messageId ? { messageId: manifest.messageId } : null,
    attachments: manifest.attachments,
  })}\n`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export interface TaskFolderListing {
  /** Every name directly in the task folder, and whether it is a directory. */
  entries: readonly { name: string; directory: boolean }[];
  /** The text of each declared file, or null when the file is missing. */
  files: Readonly<Record<string, string | null>>;
  /** What is in `outputs/`, which is how done-ness is recomputed rather than believed. */
  outputs?: readonly string[];
  /** The task row's result, the other thing that counts as having produced something. */
  result?: string | null;
}

/**
 * What is wrong with one task's folder, as lines a reader can act on. Empty means it matches.
 *
 * This is the check, and it is the same function the test runs, the lint script runs and the server
 * runs before it lets a task turn treat its folder as valid. A rule nobody can fail is not a rule,
 * so every problem here is something a folder can actually be.
 */
export function taskFolderProblems(listing: TaskFolderListing, taskId: string): string[] {
  const problems: string[] = [];
  const declared = new Map<string, (typeof taskWorkspaceLayout)[number]>(
    taskWorkspaceLayout.map((entry) => [entry.path, entry] as const),
  );
  const present = new Map(listing.entries.map((entry) => [entry.name, entry] as const));

  for (const entry of taskWorkspaceLayout) {
    const [head] = entry.path.split('/');
    const found = present.get(head);
    if (!found) {
      problems.push(`${entry.path} is missing: ${entry.holds}`);
      continue;
    }
    const wantsDirectory = entry.kind === 'directory' || entry.path.includes('/');
    if (wantsDirectory && !found.directory) problems.push(`${head} is a file, not a folder`);
    // The other direction matters as much: a folder where the contract declares a file is what a
    // reader finds when a write went wrong, and "missing" would send them looking for the wrong bug.
    if (!wantsDirectory && found.directory)
      problems.push(`${head} is a folder, and the contract declares a file`);
  }

  for (const entry of listing.entries) {
    // The task container mounts its own home inside the folder, and a dotted name is never part of
    // the contract, so a task's own tools can write there without failing the check.
    if (entry.name.startsWith('.')) continue;
    if (
      !declared.has(entry.name) &&
      ![...declared.keys()].some((path) => path.startsWith(`${entry.name}/`))
    )
      problems.push(`${entry.name} is in the folder and the contract does not declare it`);
  }

  const state = parseState(listing.files['state.json'] ?? null);
  if (!state)
    problems.push('state.json is missing, is not one line of JSON, or carries no verdict');
  else {
    if (state.task !== taskId) problems.push(`state.json names task ${state.task}, not ${taskId}`);
    if (!Number.isFinite(Date.parse(state.written)))
      problems.push('state.json carries no time it was written');
    if (!state.build) problems.push('state.json names no build');
    if (!taskVerdicts.includes(state.verdict))
      problems.push(`state.json carries the unknown verdict ${state.verdict}`);
    if (byteLength(taskStateLine(state)) > taskStateMaxBytes)
      problems.push(`state.json is past ${taskStateMaxBytes} bytes`);
    const carried = safeJson((listing.files['state.json'] ?? '').trim());
    const extra = Object.keys(carried ?? {}).filter(
      (key) => !taskStateKeys.includes(key as (typeof taskStateKeys)[number]),
    );
    if (extra.length)
      problems.push(
        `state.json carries ${extra.join(', ')}, which is content rather than status or a pointer`,
      );
    // Done-ness is recomputed from what exists, never taken from the file: a task that says done
    // with nothing on disk and no result on the row did not finish.
    if (
      state.verdict === 'done' &&
      listing.outputs !== undefined &&
      listing.result !== undefined &&
      !listing.outputs.length &&
      !(listing.result ?? '').trim()
    )
      problems.push('state.json says done and nothing was produced, on disk or on the row');
  }

  const journal = (listing.files['journal.jsonl'] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const last = journal.at(-1);
  if (!last) problems.push('journal.jsonl carries no line: nothing was tried');
  else {
    const parsed = safeJson(last);
    if (!parsed || typeof parsed.verdict !== 'string')
      problems.push('journal.jsonl has no machine-readable verdict on its last line');
    else if (state && parsed.verdict !== state.verdict)
      problems.push(
        `journal.jsonl ends at ${String(parsed.verdict)} and state.json says ${state.verdict}`,
      );
  }

  const brief = listing.files['task.md'] ?? '';
  if (!brief.startsWith('# ')) problems.push('task.md does not start with the task title');
  if (!brief.includes(`- task: ${taskId}`)) problems.push(`task.md does not name task ${taskId}`);
  if (!brief.includes('- done when: ')) problems.push('task.md does not say what done means');
  const briefLines = brief ? brief.replace(/\n$/, '').split('\n').length : 0;
  if (briefLines > taskBriefMaxLines)
    problems.push(`task.md is ${briefLines} lines, past the ${taskBriefMaxLines}-line ceiling`);
  if (byteLength(brief) > taskBriefMaxBytes)
    problems.push(
      `task.md is ${byteLength(brief)} bytes, past the ${taskBriefMaxBytes}-byte ceiling`,
    );
  const contractBytes =
    byteLength(brief) +
    byteLength(listing.files['state.json'] ?? '') +
    byteLength(listing.files['inputs/manifest.json'] ?? '');
  if (contractBytes > taskContractMaxBytes)
    problems.push(
      `the contract and its inputs are ${contractBytes} bytes, past ${taskContractMaxBytes}`,
    );

  const manifest = safeJson(listing.files['inputs/manifest.json'] ?? '');
  if (!manifest) problems.push('inputs/manifest.json is missing or is not JSON');
  else if (manifest.task !== taskId)
    problems.push(`inputs/manifest.json names task ${String(manifest.task)}, not ${taskId}`);

  return problems;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function safeJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The state file as read back, or null when it is not one line of JSON with a verdict. */
export function parseState(text: string | null): TaskState | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes('\n')) return null;
  const value = safeJson(trimmed);
  if (!value) return null;
  const { verdict, task, turn, written, build, step, reason, next } = value;
  if (typeof verdict !== 'string' || !taskVerdicts.includes(verdict as TaskVerdict)) return null;
  if (typeof task !== 'string' || !task) return null;
  if (typeof written !== 'string' || typeof build !== 'string') return null;
  return {
    verdict: verdict as TaskVerdict,
    task,
    turn: typeof turn === 'string' ? turn : null,
    written,
    build,
    step: typeof step === 'string' ? step : null,
    reason: typeof reason === 'string' ? reason : null,
    next: typeof next === 'string' ? next : null,
  };
}

/**
 * Why the file a task read can no longer be trusted, or null when it can.
 *
 * Two ways a state goes stale, and both are the failure the folder exists to make visible: the
 * rows moved since the file was written, or the file says a turn is running and the process that
 * wrote it is gone. Neither is a reason to refuse the work; both are reasons for the agent to read
 * the rows' version before it acts on a world that moved.
 */
export function staleReason(
  state: TaskState,
  input: {
    now: number;
    currentVerdict: TaskVerdict;
    writtenAt: number | null;
    currentBuild?: string;
  },
): string | null {
  if (state.verdict !== input.currentVerdict)
    return `the rows say ${input.currentVerdict} and this file says ${state.verdict}`;
  if (input.currentBuild && state.build !== input.currentBuild)
    return `it was written by build ${state.build} and this is build ${input.currentBuild}`;
  const written = Date.parse(state.written);
  if (!Number.isFinite(written)) return 'the file carries no readable time';
  if (state.verdict === 'running' && input.now - written > 5 * 60_000)
    return 'it says a turn is running and it was written more than five minutes ago, so that turn is gone';
  if (input.writtenAt !== null && written < input.writtenAt - 1_000)
    return 'the rows changed after this file was written';
  return null;
}
