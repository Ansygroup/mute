// One first run at a time, even when two windows are open.
//
// A second launch that starts its own 3 GB decompression doubles the disk, the time, and the chance
// that one of them finishes into a half-written image. The lock is a file with a pid and the time it
// was taken; a live holder means wait, a dead one means the work was interrupted and may be taken
// over - but only by a caller that has already cleaned up what the dead run left behind.
import { readFile, rm, writeFile } from 'node:fs/promises';

/** Whether a pid is still running. `EPERM` means it exists and belongs to someone else. */
export function defaultIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function parseLock(text) {
  try {
    const value = JSON.parse(String(text));
    if (!Number.isInteger(value?.pid) || value.pid <= 0) return null;
    return {
      pid: value.pid,
      startedAt: Number.isFinite(value?.startedAt) ? value.startedAt : null,
    };
  } catch {
    return null;
  }
}

/**
 * What a lock file means: `free` when there is none, `held` when its pid is alive, `stale` when the
 * pid is gone. An unreadable lock is `stale` - a file nobody can parse cannot be waited on, and a
 * lock that blocks forever because of its own corruption is worse than one that is taken over.
 */
export function lockVerdict({ holder, isAlive = defaultIsAlive }) {
  if (!holder) return 'stale';
  return isAlive(holder.pid) ? 'held' : 'stale';
}

export function createPrepareLock({
  path,
  read = (file) => readFile(file, 'utf8'),
  write = (file, text) => writeFile(file, text, { mode: 0o600 }),
  remove = (file) => rm(file, { force: true }),
  isAlive = defaultIsAlive,
  pid = process.pid,
  now = () => Date.now(),
} = {}) {
  const readHolder = async () => {
    const text = await read(path).catch((error) => {
      if (error?.code === 'ENOENT') return null;
      return '';
    });
    return text === null ? null : parseLock(text);
  };
  return {
    path,
    read: readHolder,
    async acquire() {
      const holder = await readHolder();
      if (holder && lockVerdict({ holder, isAlive }) === 'held') return { acquired: false, holder };
      const mine = { pid, startedAt: now() };
      await write(path, JSON.stringify(mine));
      return { acquired: true, holder: mine };
    },
    async release() {
      await remove(path);
    },
  };
}
