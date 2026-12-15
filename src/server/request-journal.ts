import { mkdir, open, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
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
  /** Whether that provider may train on what it receives, as its terms were read. */
  trainingPolicy: 'no' | 'yes' | 'unknown';
  /** Why this provider and model answered: primary, fallback, keyed-retry, or no-provider. */
  reason: string;
  /**
   * "ok" is a whole reply that reached the caller; "streaming" is an upstream that accepted the
   * stream and had its body relayed, with completion not observed here; "unavailable" is no reply.
   */
  outcome: 'ok' | 'streaming' | 'unavailable' | 'empty';
  /** Wall time from the request arriving to the reply landing, or "unknown". */
  durationMs: number | 'unknown';
}

/** The facts a call site holds when the reply lands. Anything left out is recorded as "unknown". */
export interface RoutingFacts {
  difficulty: RequestDifficulty;
  provider?: string;
  model?: string;
  /**
   * Whether the provider may train on what it receives, as its terms were read. Kept beside every
   * routing line so the question "did anything reach a provider that trains" is answered from the
   * record rather than from a provider list that changes under it.
   */
  trainingPolicy?: 'no' | 'yes' | 'unknown';
  reason?: string;
  /**
   * "ok" is a whole reply that reached the caller; "streaming" is an upstream that accepted the
   * stream and had its body relayed, with completion not observed here; "unavailable" is no reply.
   */
  outcome: 'ok' | 'streaming' | 'unavailable' | 'empty';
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
 * Move a journal aside once the day changes.
 *
 * A day of routing lines is the unit the question is asked in, so a file that keeps several days
 * makes every count a filter. The rename carries the day it closed, one file per day, and a
 * rotation that races another write ends with one of them winning: nothing is lost that the day
 * boundary did not already close.
 */
async function rotateDaily(path: string, at: string): Promise<void> {
  const written = at.slice(0, 10);
  const day = await stat(path).then(
    (entry) => entry.mtime.toISOString().slice(0, 10),
    () => written,
  );
  if (day >= written) return;
  await rename(path, `${path}.${day}`);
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

/**
 * Take anything key-shaped out of a value before it is written.
 *
 * A provider error can carry the header it was sent with, and a journal that keeps a key turns a
 * record of routing into a copy of a credential. The patterns are the shapes a key takes in an
 * error message: an authorization header, and one long run of key characters on its own. A model
 * name carries a slash or a dot, so it never matches the second one.
 */
export function redactSecrets(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]');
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
    provider: redactSecrets(facts.provider ?? 'unknown'),
    model: redactSecrets(facts.model ?? 'unknown'),
    trainingPolicy: facts.trainingPolicy ?? 'unknown',
    reason: redactSecrets(facts.reason ?? 'unknown'),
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
    await rotateDaily(path, line.at);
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

/**
 * Where the routing journal is written when the deployment does not name a path.
 *
 * A routing line holds no request text and no user identity, so this journal is on by default: the
 * question it answers, which provider served a real request and whether that provider may train on
 * what it receives, had no answer at all while the only journal was the one that also holds the
 * owner's words. `MUTE_ROUTING_JOURNAL` names another path, or `off` stops it.
 */
export function routingJournalFile(env: NodeJS.ProcessEnv = process.env): string {
  const named = env.MUTE_ROUTING_JOURNAL?.trim();
  if (named === 'off') return '';
  return named || join(homedir(), '.mute', 'routing.jsonl');
}

/** Record one routing line in the routing journal, which is on unless it was turned off. */
export async function journalRoute(
  facts: RoutingFacts,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const path = routingJournalFile(env);
  if (!path) return;
  await recordRouting(facts, path);
}

/** Record what a reply did, when a journal is configured. */
export async function journalRouting(
  facts: RoutingFacts,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const path = journalFile(env);
  if (path) await recordRouting(facts, path);
  await journalRoute(facts, env);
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
