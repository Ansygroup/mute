import { appendFile, mkdir } from 'node:fs/promises';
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

/**
 * Append one request to the journal.
 *
 * A journal that cannot be written must not fail a reply: the owner's answer matters more than the
 * measurement, so a missing directory is created once and any other error is swallowed after being
 * reported on the console.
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
    await appendFile(path, `${JSON.stringify(line)}\n`, 'utf8');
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
