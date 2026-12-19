// The versioned copy the owner actually runs.
//
// Today `pnpm start` runs the tree on disk, so the running code is the code being edited and nothing
// Stands between a bad edit and the next turn. This module is the replacement: a complete, immutable
// Copy per version under `versions/<sha>/`, a `current` pointer that changes by one atomic rename, and
// A rollback that moves the pointer back instead of rebuilding.
//
// Nothing here builds or measures: a version arrives already built and already measured, with its
// Gates recorded in its manifest. Promotion reads those numbers and refuses without them.
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** How many versions stay on disk, so a rollback is always a pointer move. */
export const KEEP_VERSIONS = 5;

export interface VersionManifest {
  sha: string;
  createdAt: string;
  /** The gate results this version was promoted on. Absent means it was never measured. */
  gates?: {
    build: 'pass' | 'fail';
    tests: 'pass' | 'fail';
    /** A test that used to pass and is now skipped is a failure, not a skip. */
    noSkippedRegression: boolean;
    /** First token and card p95 against the previous version, as percentages. */
    firstTokenDeltaPercent?: number;
    cardP95DeltaPercent?: number;
    routeCommandEquivalence: boolean;
    schemaChange: 'none' | 'additive' | 'breaking';
    newDependency: boolean;
    touchesAuthMoneyOrVault: boolean;
  };
}

export interface VersionEntry {
  sha: string;
  path: string;
  manifest?: VersionManifest;
  current: boolean;
}

const versionsRoot = (root: string) => join(root, 'versions');
const currentPath = (root: string) => join(root, 'current');
const versionPath = (root: string, sha: string) => join(versionsRoot(root), sha);

/** A sha is the only thing a directory name may be: no separators, no dots, no surprises. */
function checkedSha(sha: string): string {
  if (!/^[0-9a-f]{7,40}$/i.test(sha))
    throw new Error(`a version is named by a commit sha, and "${sha}" is not one`);
  return sha.toLowerCase();
}

export async function readCurrent(root: string): Promise<string | undefined> {
  try {
    return (await readFile(currentPath(root), 'utf8')).trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function listVersions(root: string): Promise<VersionEntry[]> {
  const current = await readCurrent(root);
  let names: string[];
  try {
    names = await readdir(versionsRoot(root));
  } catch {
    return [];
  }
  const entries: VersionEntry[] = [];
  for (const sha of names) {
    const path = versionPath(root, sha);
    const info = await stat(path).catch(() => undefined);
    if (!info?.isDirectory()) continue;
    const manifest = await readFile(join(path, 'manifest.json'), 'utf8')
      .then((text) => JSON.parse(text) as VersionManifest)
      .catch(() => undefined);
    entries.push({ sha, path, manifest, current: sha === current });
  }
  return entries.sort((a, b) =>
    (a.manifest?.createdAt ?? '').localeCompare(b.manifest?.createdAt ?? ''),
  );
}

/**
 * Copy a built tree in as a new version. The copy is complete and immutable once written: nothing in
 * This module ever edits a version in place, because the process the owner talks to may be running
 * From it.
 */
export async function prepareVersion(
  root: string,
  options: { sha: string; source: string; manifest?: Partial<VersionManifest> },
): Promise<VersionManifest> {
  const sha = checkedSha(options.sha);
  const target = versionPath(root, sha);
  await rm(target, { recursive: true, force: true });
  await mkdir(versionsRoot(root), { recursive: true });
  await cp(options.source, target, { recursive: true });
  // Timestamps decide which versions are the newest, so two versions prepared inside the same
  // Millisecond must not share one: the order has to be total for pruning to be deterministic.
  const previous = (await listVersions(root)).at(-1)?.manifest?.createdAt;
  const after = previous ? Date.parse(previous) : 0;
  const createdAt = new Date(Math.max(Date.now(), after + 1)).toISOString();
  const manifest: VersionManifest = {
    sha,
    ...options.manifest,
    createdAt,
  };
  await writeFile(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** Every gate the plan names, as one answer: what, if anything, stops this version being promoted. */
export function promotionRefusal(manifest: VersionManifest | undefined): string | undefined {
  if (!manifest) return 'the version has no manifest, so it was never measured';
  const gates = manifest.gates;
  if (!gates) return 'the version carries no gate results';
  if (gates.build !== 'pass') return 'the build did not pass';
  if (gates.tests !== 'pass') return 'the tests did not pass';
  if (!gates.noSkippedRegression) return 'a test that used to pass is now skipped';
  if ((gates.firstTokenDeltaPercent ?? 0) > 5) return 'the first token is worse by more than 5%';
  if ((gates.cardP95DeltaPercent ?? 0) > 5) return 'the card p95 is worse by more than 5%';
  if (!gates.routeCommandEquivalence)
    return 'a capability has a route without a command, or the reverse';
  if (gates.schemaChange === 'breaking')
    return 'the schema change is not additive, so a rollback would lose data';
  return undefined;
}

/**
 * Promote a version by moving the pointer. The write is one `rename` of a fully written file, so
 * There is no moment where `current` is half-written and no moment where the product is half-updated.
 */
export async function promoteVersion(
  root: string,
  sha: string,
): Promise<{ sha: string; previous?: string }> {
  const wanted = checkedSha(sha);
  const path = versionPath(root, wanted);
  const info = await stat(path).catch(() => undefined);
  if (!info?.isDirectory()) throw new Error(`no version ${wanted} to promote`);
  const manifest = await readFile(join(path, 'manifest.json'), 'utf8')
    .then((text) => JSON.parse(text) as VersionManifest)
    .catch(() => undefined);
  const refusal = promotionRefusal(manifest);
  if (refusal) throw new Error(`refusing to promote ${wanted}: ${refusal}`);
  const previous = await readCurrent(root);
  const temporary = `${currentPath(root)}.next`;
  await writeFile(temporary, `${wanted}\n`);
  await rename(temporary, currentPath(root));
  // Pruning is its own maintenance step, not part of a promotion: a promotion is a pointer move and
  // Nothing else, so it cannot be the thing that deletes a version while it is being switched to.
  return { sha: wanted, ...(previous && previous !== wanted ? { previous } : {}) };
}

/**
 * Where the app should actually run from. A pointer that names a version makes that version the app;
 * A pointer that names nothing falls back to the tree, which is what a developer checkout is. A
 * Pointer that names a version whose directory is gone is an error rather than a silent fallback: a
 * Missing version is a broken install, and starting from the tree would hide it.
 */
export async function appRoot(root: string): Promise<{ root: string; version?: string }> {
  const current = await readCurrent(root);
  if (!current) return { root };
  const path = versionPath(root, current);
  const info = await stat(path).catch(() => undefined);
  if (!info?.isDirectory())
    throw new Error(
      `current names version ${current}, and there is no such directory: the install is broken, not empty`,
    );
  return { root: path, version: current };
}

/** Rollback is the pointer going back to the version before this one. Nothing is rebuilt. */
export async function rollbackVersion(root: string): Promise<{ sha: string; from?: string }> {
  const current = await readCurrent(root);
  const versions = await listVersions(root);
  const index = versions.findIndex((entry) => entry.sha === current);
  const previous =
    index > 0 ? versions[index - 1] : versions.filter((e) => e.sha !== current).at(-1);
  if (!previous) throw new Error('there is no earlier version to roll back to');
  const temporary = `${currentPath(root)}.next`;
  await writeFile(temporary, `${previous.sha}\n`);
  await rename(temporary, currentPath(root));
  return { sha: previous.sha, ...(current ? { from: current } : {}) };
}

/** Keep the newest `keep` versions, and never delete the one the pointer is on. */
export async function pruneVersions(root: string, keep = KEEP_VERSIONS): Promise<string[]> {
  const current = await readCurrent(root);
  const versions = await listVersions(root);
  const keepSet = new Set(versions.slice(-keep).map((entry) => entry.sha));
  if (current) keepSet.add(current);
  const removed: string[] = [];
  for (const entry of versions) {
    if (keepSet.has(entry.sha)) continue;
    await rm(entry.path, { recursive: true, force: true });
    removed.push(entry.sha);
  }
  return removed;
}
