/**
 * The app's own log files under `root`, newest first. Throws when it has no root to read: a reader
 * that answers "no log file" for an undefined directory is the defect this declaration exists
 * beside, because silence and "the app wrote nothing" are different facts.
 */
export function appLogFiles(root?: string, depth?: number): string[];

/** Every line of the app's logs under `root`, capped at `limitBytes`. Throws when `root` is missing. */
export function appLogText(root?: string, options?: { limitBytes?: number }): string;

/** The app's own record for a failure: stderr plus the last `lines` lines of each log under `root`. */
export function appRecord(options?: { stderr?: string; root?: string; lines?: number }): string;
