import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The folder this build keeps the owner's data in, and the folder it used before the rename.
 *
 * The desktop names its data folder after the app, and the app used to be called something else. A
 * build that only looked at the new name opens on an empty profile: the threads, the schedules, the
 * keys and the local database are all in the old folder, and nothing on screen would say so - the app
 * would simply look new. That is the one failure this file exists to prevent.
 */

export function dataFolderName(testInstall) {
  return testInstall ? 'mute Setup Test' : 'Mute';
}

export function previousDataFolderName(testInstall) {
  return testInstall ? 'nod Setup Test' : 'nod';
}

/**
 * The profile root this build's predecessor used, which the runtime is told about so its readers
 * can still open files whose rows were written before the rename.
 *
 * The move puts the files under the new name; it does not touch the rows that name them by their
 * old absolute path. Without this the app starts on a healthy-looking profile in which every
 * attachment the owner already had is unavailable, which is a worse failure than a stale folder
 * name because nothing says it happened.
 */
export function previousDataRoot({ appData, testInstall = false }) {
  return join(appData, previousDataFolderName(testInstall), 'profiles', 'local');
}

/**
 * Where `userData` points on this run.
 *
 * The current folder when it exists, the previous one moved into place when only that exists, and the
 * current one otherwise, so a fresh install creates only the new name. A rename and never a copy: the
 * two folders share a parent, so the move costs nothing, and a profile holds a database and a
 * multi-gigabyte model tree that would be expensive to duplicate.
 *
 * When the move fails the old folder is used as it is. An install that keeps its data under the old
 * name is a working install with a stale name on a folder; an install that opens on an empty profile
 * is a person who thinks they lost everything, and the first is the one to prefer. The next release
 * tries the move again, because nothing about a failure is recorded.
 *
 * The filesystem calls are arguments so a test can hold the three outcomes without a real home.
 */
export function adoptDataRoot({
  appData,
  testInstall = false,
  exists = existsSync,
  rename = renameSync,
  makeDirectory = mkdirSync,
}) {
  const current = join(appData, dataFolderName(testInstall));
  if (exists(current)) return current;
  const previous = join(appData, previousDataFolderName(testInstall));
  if (!exists(previous)) return current;
  try {
    makeDirectory(dirname(current), { recursive: true });
    rename(previous, current);
    return current;
  } catch {
    return previous;
  }
}
