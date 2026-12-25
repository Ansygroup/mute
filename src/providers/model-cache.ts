// Where downloaded model files live, and how an install from before the rename keeps them.
//
// The rule is read-old, write-new. The current directory is checked first; a file that only
// exists in the legacy directory is copied across on first use, after its length and checksum
// pass, so nothing is ever downloaded again just because the folder changed its name. The
// legacy copy is never deleted and never written to: it stays as the owner's fallback until
// they remove it by hand. A directory the owner configured explicitly is their exact choice,
// so it has no legacy sibling and nothing is migrated into or out of it.

import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface ModelDirectories {
  /** Where model files are read from and written to now. */
  directory: string;
  /** The pre-rename directory, read only, when the default directory is in use. */
  legacyDirectory?: string;
}

/**
 * The current and legacy home directories for one model cache, for example
 * `['models', 'local-voice']`. A configured directory wins outright and has no legacy sibling.
 */
export function modelDirectories(
  configured: string | undefined,
  segments: string[],
  home: string = homedir(),
): ModelDirectories {
  const named = configured?.trim();
  if (named) return { directory: named };
  return {
    directory: join(home, '.mute', ...segments),
    legacyDirectory: join(home, '.nod', ...segments),
  };
}

async function validFile(path: string, bytes: number, sha256: string): Promise<boolean> {
  try {
    if ((await stat(path)).size !== bytes) return false;
    const digest = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
    return digest === sha256;
  } catch {
    return false;
  }
}

export interface CachedModelFile {
  /** Where the file belongs now. */
  target: string;
  /** The same file in the legacy directory, when there is one to fall back to. */
  legacy?: string;
  bytes: number;
  sha256: string;
  /** Fetches the file to `target`, verifying it the way the owning module always has. */
  download: (target: string) => Promise<void>;
}

/**
 * One pinned model file at its current path: kept if it already verifies, copied from the
 * legacy directory if only that copy verifies, downloaded only when neither does. An invalid
 * file at the current path is removed so it cannot be mistaken for the model; an invalid
 * legacy file is left exactly as it was and the download replaces it at the new path.
 */
export async function ensureCachedFile(
  file: CachedModelFile,
): Promise<'present' | 'migrated' | 'downloaded'> {
  if (await validFile(file.target, file.bytes, file.sha256)) return 'present';
  if (existsSync(file.target)) await rm(file.target, { force: true });
  if (
    file.legacy &&
    file.legacy !== file.target &&
    (await validFile(file.legacy, file.bytes, file.sha256))
  ) {
    const staging = `${file.target}.migrating-${randomUUID()}`;
    try {
      await mkdir(dirname(file.target), { recursive: true });
      // A reflink where the filesystem offers one, a plain copy where it does not: either way
      // the legacy bytes are untouched and the staging file is verified before it lands.
      await copyFile(file.legacy, staging, constants.COPYFILE_FICLONE);
      if (await validFile(staging, file.bytes, file.sha256)) {
        await rename(staging, file.target);
        return 'migrated';
      }
    } catch {
      // A copy that cannot land (a full disk, a locked file) falls through to the download,
      // whose own error names the problem in the owning module's words.
    } finally {
      await rm(staging, { force: true }).catch(() => {});
    }
  }
  await file.download(file.target);
  return 'downloaded';
}

/**
 * Copy the named entries of a legacy directory into the current one, for a cache whose layout
 * is a small tree rather than single pinned files. Entries that do not exist are skipped, the
 * legacy tree is only read, and links are followed so a copied server keeps its libraries
 * without pointing back into the legacy directory. Returns whether anything was copied.
 */
export async function copyLegacyEntries(
  legacyDirectory: string,
  directory: string,
  entries: string[],
): Promise<boolean> {
  let copied = false;
  for (const entry of entries) {
    const source = join(legacyDirectory, entry);
    if (!existsSync(source)) continue;
    await cp(source, join(directory, entry), {
      recursive: true,
      force: true,
      dereference: true,
    });
    copied = true;
  }
  return copied;
}
