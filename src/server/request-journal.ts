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
  at: string;
  difficulty: RequestDifficulty;
  score: number;
  chars: number;
  ask: string;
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
    at: now().toISOString(),
    difficulty: classified.difficulty,
    score: classified.score,
    chars: text.length,
    ask: text,
  };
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
