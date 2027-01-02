// What the app said, from every place it says it.
//
// The app writes its startup and shutdown record to `logs/startup.log` in its profile directory
// (desktop/main/main.mjs), and it writes to stderr only when something goes wrong below that record.
// A check that reads stderr alone therefore reports silence for a stage that wrote a full record
// somewhere else - two attributions went wrong on that reading in one night, and one of them called
// a healthy shutdown a hang.
//
// `appRecord` is the one line a failed stage prints. It never says "none" while a log exists: it
// names the file it read and the last lines the app wrote, and it says plainly when there is no log
// and no stderr, which is a different fact from an empty stderr.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/*
 * A reader with no root is not a quiet reader, it is a blind one: readdirSync(undefined) throws, the
 * throw is swallowed by the walk below, and the caller is told the app wrote nothing. That is how a
 * capture run came to report "the app never logged Local runtime prepared." against an app whose own
 * record said ready - the check was reading a path that did not exist and blaming the app for it.
 * A missing root is a fault in the caller, so it is raised where it is made rather than reported as
 * evidence about the app.
 */
/**
 * @param {string} root
 * @returns {string}
 */
function requireRoot(root) {
  if (typeof root !== 'string' || !root.trim())
    throw new Error(
      'appLogFiles/appLogText need the app data directory: a reader with no root reports silence for every app.',
    );
  return root;
}

/*
 * LevelDB keeps its journal as `000003.log` beside the app's own records, and a walk that counts it
 * as one is reporting a number that reads as evidence and is not: the app's log count and its
 * database's journal count are different facts. The app's own files are named, and a bare number is
 * a database journal, so those are skipped rather than counted.
 */
const databaseJournal = /^\d+\.log$/i;

/**
 * Every `.log` the app wrote under its data folder, whatever path it picked for itself.
 *
 * @param {string} root
 * @param {number} [depth]
 * @returns {string[]}
 */
export function appLogFiles(root, depth = 4) {
  requireRoot(root);
  /** @type {string[]} */
  const files = [];
  /**
   * @param {string} dir
   * @param {number} level
   */
  const walk = (dir, level) => {
    if (level > depth) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, level + 1);
      else if (entry.name.endsWith('.log') && !databaseJournal.test(entry.name)) files.push(full);
    }
  };
  walk(root, 0);
  return files;
}

/**
 * Every line the app logged, joined, newest last.
 *
 * @param {string} root
 * @param {{ limitBytes?: number }} [options]
 * @returns {string}
 */
export function appLogText(root, { limitBytes = 4_000_000 } = {}) {
  requireRoot(root);
  let text = '';
  for (const file of appLogFiles(root)) {
    try {
      if (statSync(file).size > limitBytes) continue;
      text += readFileSync(file, 'utf8');
    } catch {
      // A log that vanishes between the listing and the read is not evidence of anything.
    }
  }
  return text;
}

/**
 * The line a stage's evidence carries, built from both channels the app writes to.
 *
 * @param {{ stderr?: string, root?: string, lines?: number }} input
 *   stderr: what the child process wrote, which may be empty on a stage that recorded plenty.
 *   root: the app's data or profile directory, walked for `.log` files.
 * @returns {string} one line, always saying which channel answered
 */
export function appRecord({ stderr = '', root = '', lines = 3 } = {}) {
  const said = String(stderr ?? '').trim();
  const text = root ? appLogText(root) : '';
  const tail = text.trim() ? text.trim().split(/\r?\n/).slice(-lines).join(' | ') : '';
  const parts = [];
  if (said) parts.push(`app stderr: ${said.slice(0, 800)}`);
  if (tail) {
    const file =
      appLogFiles(root)
        .map((entry) => path.basename(entry))
        .join(', ') || 'no log file';
    parts.push(`app record (${file}, last ${lines}): ${tail.slice(0, 1200)}`);
  }
  if (!parts.length)
    return `app record: none - no .log under ${root || 'the app data folder'} and stderr was empty`;
  return parts.join('; ');
}
