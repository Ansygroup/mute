import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

/**
 * Where an artifact's file may be, given the directories this install keeps artifact files in.
 *
 * The live directory comes first and any root the app used before a rename comes after it. A row
 * written under the old root still names a path under that root, and a reader that only knows the
 * new one refuses every attachment the owner already had while the profile itself looks healthy -
 * the app starts, the thread is there, and each file says it is unavailable.
 *
 * Two shapes are accepted under each directory: the file at <directory>/<id> for version 1, and
 * <directory>/<id>.<n> for a later version. The flat form beside the directory is the shape the
 * first releases wrote, which is why the parent is checked too.
 */
export function ownedArtifactPath(
  id: string,
  value: unknown,
  directories: readonly string[],
): { path: string; version: number } | undefined {
  if (typeof value !== 'string') return undefined;
  for (const directory of directories)
    for (const base of [join(directory, id), join(dirname(directory), id)]) {
      if (value === base) return { path: value, version: 1 };
      if (value.startsWith(base + '.')) {
        const suffix = value.slice(base.length + 1);
        if (/^[1-9][0-9]{0,6}$/.test(suffix)) return { path: value, version: Number(suffix) };
      }
    }
  return undefined;
}

/**
 * The directories an artifact file may live in for one owner: the live root's, then one for each
 * root the app used before a rename. This is the function the artifact service reads, so a test of
 * it is a test of which paths the service accepts rather than of a rule beside it.
 */
export function artifactDirectories(options: {
  localRoot: string;
  ownerId: string;
  previousRoots?: readonly string[];
}): string[] {
  const hash = createHash('sha256').update(options.ownerId).digest('hex');
  return [options.localRoot, ...(options.previousRoots ?? [])].map((root) =>
    join(resolve(root), 'artifacts', hash),
  );
}
