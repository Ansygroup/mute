import { createHash } from 'node:crypto';

/**
 * The content hash of one vendored skill folder.
 *
 * The recipe is the published one from the open skills ecosystem, not ours: `skills-lock.json`
 * version 2 stores a `computedHash` per skill and publishes the exact steps and three test vectors
 * (vercel-labs/skills, "Lock File Content Hash"). Using their format means a hash we write can be
 * checked by their tooling, and a hash they write can be checked by ours.
 *
 * Steps, in their order:
 *  1. every file in the folder, skipping `metadata.json`, `.git`, `__pycache__` and `__pypackages__`;
 *  2. the path is relative to the skill folder, with `/` separators;
 *  3. CRLF becomes LF in text files (a file with no NUL byte), binary files are left alone;
 *  4. files sort by their raw UTF-8 path bytes, not by locale;
 *  5. feed `path`, NUL, the decimal byte length after step 3, NUL, and the content into one SHA-256;
 *  6. lowercase hex.
 *
 * The vectors are in `tests/skill-hash.test.ts`, so a change to this file that breaks the format
 * fails a test rather than quietly changing every stored hash.
 */
export const skippedNames = new Set(['metadata.json', '.git', '__pycache__', '__pypackages__']);

export type SkillFile = { path: string; bytes: Uint8Array };

const textBytes = (bytes: Buffer): Buffer =>
  bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');

export function skillContentHash(files: readonly SkillFile[]): string {
  const kept = files
    .filter((file) => !file.path.split('/').some((part) => skippedNames.has(part)))
    .map((file) => ({ path: file.path, bytes: textBytes(Buffer.from(file.bytes)) }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
  const digest = createHash('sha256');
  for (const file of kept) {
    digest.update(file.path, 'utf8');
    digest.update(Buffer.from([0]));
    digest.update(String(file.bytes.length), 'utf8');
    digest.update(Buffer.from([0]));
    digest.update(file.bytes);
  }
  return digest.digest('hex');
}
