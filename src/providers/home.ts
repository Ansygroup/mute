import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * The two roots a model tree can live under.
 *
 * The runtime writes under `.mute` and used to write under the previous root. A rename cannot be a
 * text edit:
 * an install that already has a tree under the old root and meets a build that only looks at the
 * new one reports itself uninstalled and downloads several gigabytes again over the owner's
 * connection. So the tree is moved into the new root once, when it can be moved, and until then the
 * old root stays readable and is written where it is - never split across two directories.
 */
const ROOT = '.mute';
const PREVIOUS_ROOT = '.nod';

/**
 * Where one of the model trees lives, as a path under the owner's home directory.
 *
 * `segments` is the tree's own path, such as `local-model` or `models/local-translate`. Each tree
 * is resolved on its own: a home with the new root for `local-model` and only the previous root for
 * `models/local-voice` gets the new root for the first and the old one for the second, which is what
 * keeps an existing install whole.
 */
export function muteHome(...segments: string[]): string {
  return resolveMuteHome(homedir(), segments);
}

/**
 * The same decision with the home directory named, so a test can hold it without touching the
 * owner's own home.
 *
 * The new root wins when the tree is already there. The old root wins only when the new one is
 * absent and the old one exists, which is the whole point: that install keeps working, and keeps
 * writing where its files already are rather than splitting a tree across two directories. With
 * neither present the path points at the new root, so that is the only one a fresh install creates.
 *
 * Not a symlink: creating one needs privileges on Windows, and this has to work on a normal
 * account.
 */
export function resolveMuteHome(home: string, segments: string[]): string {
  const current = join(home, ROOT, ...segments);
  if (existsSync(current)) return current;
  const previous = join(home, PREVIOUS_ROOT, ...segments);
  if (existsSync(previous)) return previous;
  return current;
}

/**
 * The trees that live under the root. Each is adopted on its own, because a home can hold one of
 * them in each root: a tree that is already in the new root is not moved, and its neighbour is not
 * dragged along with it.
 */
const trees: readonly (readonly string[])[] = [
  ['local-model'],
  ['models', 'local-voice'],
  ['models', 'local-translate'],
];

/**
 * Moves each tree from the previous root into the current one, once, and only where the tree is not
 * already in the current root.
 *
 * A rename, never a copy: these trees are the multi-gigabyte ones, the two roots share a parent
 * directory, and a copy of one is exactly the download this exists to avoid. When the rename fails -
 * a tree on another filesystem, a file in the way, a read-only home - the tree stays where it is and
 * `resolveMuteHome` keeps reading it there, so a failed move costs a stale directory name and never
 * a re-download.
 *
 * Returns the trees it moved, which is what a test asserts on and a log line can name.
 */
export function adoptPreviousTrees(home: string = homedir()): string[] {
  const adopted: string[] = [];
  for (const segments of trees) {
    const current = join(home, ROOT, ...segments);
    if (existsSync(current)) continue;
    const previous = join(home, PREVIOUS_ROOT, ...segments);
    if (!existsSync(previous)) continue;
    try {
      mkdirSync(dirname(current), { recursive: true });
      renameSync(previous, current);
      adopted.push(current);
    } catch {}
  }
  return adopted;
}
