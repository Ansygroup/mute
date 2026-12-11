import { mkdir, open, rename, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { requestDifficulty, type RequestDifficulty } from '../shared/request-difficulty.ts';

/**
 * Keep the newest user text of every request that arrives, so a held-out set can be drawn from
 * real traffic instead of written by hand.
 *
 * The difficulty classifier has to be measured against requests it was not tuned on, and the only
 * honest source for those is what the app actually receives. Nothing in the app kept them: the
 * request log prints sizes and stages to the console and the text is gone with the process. This
 * writes one line per request to a file, and only when `MUTE_REQUEST_JOURNAL` names that file, so a
 * deployment that does not ask for a journal keeps nothing.
 *
 * One line is JSON: the time, the class the classifier gave it, the length, and the text. The text
 * is there because the label has to be written against what the owner actually asked; a journal
 * without it can be counted but not labelled.
 */
export interface JournalLine {
  kind: 'request';
  at: string;
  difficulty: RequestDifficulty;
  score: number;
  chars: number;
  ask: string;
}

/**
 * What a reply actually did, written when the reply lands rather than when the request arrives.
 *
 * The request line knows the text and the class; it cannot know which provider served the answer,
 * because that is decided after it is written. Routing is measured from these lines, so every field
 * is written from what the call site holds at that moment and a fact it does not hold is written as
 * "unknown" instead of a default that would read as knowledge.
 */
export interface RoutingLine {
  kind: 'routing';
  at: string;
  difficulty: RequestDifficulty;
  provider: string;
  model: string;
  /** Why this provider and model answered: primary, fallback, keyed-retry, or no-provider. */
  reason: string;
  /**
   * "ok" is a whole reply that reached the caller; "streaming" is an upstream that accepted the
   * stream and had its body relayed, with completion not observed here; "unavailable" is no reply.
   */
  outcome: 'ok' | 'streaming' | 'unavailable';
  /** Wall time from the request arriving to the reply landing, or "unknown". */
  durationMs: number | 'unknown';
}

/** The facts a call site holds when the reply lands. Anything left out is recorded as "unknown". */
export interface RoutingFacts {
  difficulty: RequestDifficulty;
  provider?: string;
  model?: string;
  reason?: string;
  /**
   * "ok" is a whole reply that reached the caller; "streaming" is an upstream that accepted the
   * stream and had its body relayed, with completion not observed here; "unavailable" is no reply.
   */
  outcome: 'ok' | 'streaming' | 'unavailable';
  durationMs?: number;
}

/** The file the journal is written to, or undefined when the deployment did not ask for one. */
export function journalFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = env.MUTE_REQUEST_JOURNAL?.trim();
  return path ? path : undefined;
}

/** The size at which the journal is rotated, so a long-running deployment cannot grow it forever. */
const MAX_JOURNAL_BYTES = 5 * 1024 * 1024;

/**
 * Move the journal aside once it reaches the size cap.
 *
 * One backup and then a fresh file, so a deployment that runs for months keeps at most ten
 * megabytes of requests instead of an unbounded file. The rename replaces any earlier backup, and
 * two requests rotating at the same moment end with one of them winning the rename: nothing is
 * lost that the cap did not already discard.
 */
async function rotateJournal(path: string): Promise<void> {
  const size = await stat(path).then(
    (entry) => entry.size,
    () => 0,
  );
  if (size < MAX_JOURNAL_BYTES) return;
  await rename(path, `${path}.1`);
}

/**
 * Append one request to the journal.
 *
 * A journal that cannot be written must not fail a reply: the owner's answer matters more than the
 * measurement, so a missing directory is created once and any other error is swallowed after being
 * reported on the console.
 *
 * The file holds the owner's own words, so it is created with mode 600 and tightened to 600 when it
 * already exists, and it is rotated at five megabytes.
 */
export async function recordRequest(
  text: string,
  path: string,
  now: () => Date = () => new Date(),
): Promise<void> {
  const classified = requestDifficulty(text);
  const line: JournalLine = {
    kind: 'request',
    at: now().toISOString(),
    difficulty: classified.difficulty,
    score: classified.score,
    chars: text.length,
    ask: text,
  };
  await appendLine(path, line);
}

/** Append one routing line, filling a fact the call site did not hold with "unknown". */
export async function recordRouting(
  facts: RoutingFacts,
  path: string,
  now: () => Date = () => new Date(),
): Promise<void> {
  const line: RoutingLine = {
    kind: 'routing',
    at: now().toISOString(),
    difficulty: facts.difficulty,
    provider: facts.provider ?? 'unknown',
    model: facts.model ?? 'unknown',
    reason: facts.reason ?? 'unknown',
    outcome: facts.outcome,
    durationMs: facts.durationMs ?? 'unknown',
  };
  await appendLine(path, line);
}

/**
 * Writes run one at a time, in the order they were asked for.
 *
 * The request line is written when the request arrives and the routing line when the reply lands,
 * and both are fired without waiting so neither delays the owner's answer. Two appends that open
 * the same file at once can land in either order, which would put a routing line above the request
 * it describes; the queue keeps the file in the order the events happened.
 */
export function createWriteQueue(): <T>(write: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(write: () => Promise<T>): Promise<T> => {
    const run = tail.then(write, write);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

const enqueue = createWriteQueue();

/** Write one line, creating the directory once and never failing the reply that produced it. */
async function appendLine(path: string, line: JournalLine | RoutingLine): Promise<void> {
  await enqueue(() => writeLine(path, line));
}

async function writeLine(path: string, line: JournalLine | RoutingLine): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await rotateJournal(path);
    const handle = await open(path, 'a', 0o600);
    try {
      await handle.chmod(0o600);
      await handle.appendFile(`${JSON.stringify(line)}\n`, 'utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    console.warn(`[journal] could not record a request: ${(error as Error).message}`);
  }
}

/** Record the newest user text of a request body, when a journal is configured. */
export async function journalRequest(
  text: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const path = journalFile(env);
  if (!path || !text) return;
  await recordRequest(text, path);
}

/** Record what a reply did, when a journal is configured. */
export async function journalRouting(
  facts: RoutingFacts,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const path = journalFile(env);
  if (!path) return;
  await recordRouting(facts, path);
}

/**
 * Read one journal line, including the lines written before lines had a kind.
 *
 * The rows a deployment already holds have no `kind` field: they were all request lines. Reading a
 * missing kind as anything but a request would make the older rows unreadable, and the measurement
 * is built on them.
 */
export function parseJournalLine(text: string): JournalLine | RoutingLine | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object') return undefined;
  const line = parsed as Record<string, unknown>;
  if (line.kind === 'routing') return line as unknown as RoutingLine;
  return { ...line, kind: 'request' } as unknown as JournalLine;
}
