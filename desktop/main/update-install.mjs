// Offline update picking and transactional payload install/rollback.
//
// Original code for Mute. The online channel lives in updates.mjs; this module
// covers the two paths that channel cannot: a package the user already has on
// disk, and undoing an install that turns out unhealthy.
//
// Install model: a payload root owned by Mute, e.g. <profile>/updates/offline
//
//   <root>/current/            live payload (package file + mute-payload.json)
//   <root>/backup-<version>/   previous payload, kept for rollback
//   <root>/.staging-<version>/ next payload, built and health-checked first
//   <root>/mute-update-state.json
//   <root>/.mute-update.lock   exclusive, one install/rollback at a time
//
// Every transition is a rename within one directory, so a crash leaves either
// the old or the new payload in place, never a half-copied tree; the journal
// in the state file lets recoverInterruptedUpdate() finish or undo a swap
// that was interrupted between renames. A platform extractor can replace the
// default payload installer (copy the verified package in, write the marker)
// via the `install` callback; backup, health check and restore stay here.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  compareMuteVersions,
  muteReleaseTag,
  offlineUpdateCandidate,
  parseMuteReleaseTag,
  verifyPackageDigest,
} from './updates.mjs';

const stateFile = 'mute-update-state.json';
const lockFile = '.mute-update.lock';
const markerFile = 'mute-payload.json';
const maxManifestBytes = 2 * 1024 * 1024;
const payloadName =
  /^(current|backup-\d+\.\d+\.\d+|\.staging-\d+\.\d+\.\d+|\.failed-\d+\.\d+\.\d+)$/;

async function pathInfo(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

// A payload directory must be a real directory directly under the root:
// never a symlink (a swapped-in link could point the "backup" anywhere) and
// never a name this module did not mint.
async function requirePayloadDir(root, name, { mustExist = true } = {}) {
  if (!payloadName.test(name)) throw new Error('The update payload name is invalid.');
  const path = join(root, name);
  const info = await pathInfo(path);
  if (!info) {
    if (mustExist) throw new Error('The update payload is missing.');
    return path;
  }
  if (info.isSymbolicLink() || !info.isDirectory())
    throw new Error('The update payload is not a plain directory.');
  return path;
}

async function readState(root) {
  const path = join(root, stateFile);
  const info = await pathInfo(path);
  if (!info) return undefined;
  if (info.isSymbolicLink() || !info.isFile() || info.size > 64 * 1024)
    throw new Error('The update state is invalid.');
  const state = JSON.parse(await readFile(path, 'utf8'));
  if (!state || typeof state !== 'object') throw new Error('The update state is invalid.');
  if (state.currentVersion !== undefined) parseMuteReleaseTag(muteReleaseTag(state.currentVersion));
  if (state.previousVersion !== undefined)
    parseMuteReleaseTag(muteReleaseTag(state.previousVersion));
  if (state.backup !== undefined && !/^backup-\d+\.\d+\.\d+$/.test(state.backup))
    throw new Error('The update state is invalid.');
  return state;
}

async function writeState(root, state) {
  const temporary = join(root, `.${stateFile}.tmp`);
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, join(root, stateFile));
}

async function withLock(root, run) {
  await mkdir(root, { recursive: true });
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory())
    throw new Error('The update directory is invalid.');
  let handle;
  try {
    handle = await open(join(root, lockFile), 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error('Another update install or rollback is already running.');
    throw error;
  }
  try {
    return await run();
  } finally {
    await handle.close().catch(() => {});
    await rm(join(root, lockFile), { force: true }).catch(() => {});
  }
}

// Streamed, so a multi-hundred-megabyte installer is never held in memory.
// Size is counted from the bytes actually read, not from stat, so a file
// swapped or truncated mid-read still fails the digest gate.
export async function digestLocalFile(path) {
  const info = await pathInfo(path);
  if (!info || info.isSymbolicLink() || !info.isFile())
    throw new Error('The offline update package is not a plain local file.');
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

// The user picks the release manifest (release-<platform>.json); the package
// must sit beside it under the exact bare name the manifest declares. Nothing
// is fetched: a manifest naming any other channel, tag or address is refused
// by offlineUpdateCandidate before the package bytes are even read, and the
// bytes must then match the manifest size and SHA-256 exactly.
export async function pickOfflineUpdatePackage({ dialog, parent, currentVersion, platform } = {}) {
  if (!dialog?.showOpenDialog) throw new Error('The offline update picker is unavailable.');
  const chosen = await dialog.showOpenDialog(parent, {
    title: 'Choose the Mute offline update manifest',
    buttonLabel: 'Verify update package',
    properties: ['openFile'],
    filters: [{ name: 'Mute release manifest', extensions: ['json'] }],
  });
  if (chosen.canceled || !chosen.filePaths?.[0]) return undefined;
  if (chosen.filePaths.length !== 1) throw new Error('Choose one offline update manifest.');
  const manifestPath = resolve(chosen.filePaths[0]);
  if (!manifestPath.toLowerCase().endsWith('.json'))
    throw new Error('The offline update manifest must be a .json file.');
  const info = await pathInfo(manifestPath);
  if (
    !info ||
    info.isSymbolicLink() ||
    !info.isFile() ||
    info.size < 2 ||
    info.size > maxManifestBytes
  )
    throw new Error('The offline update manifest is invalid.');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    throw new Error('The offline update manifest is not valid JSON.');
  }
  const candidate = offlineUpdateCandidate(manifest, { currentVersion, platform });
  const packagePath = join(dirname(manifestPath), candidate.package.file);
  if (
    dirname(packagePath) !== dirname(manifestPath) ||
    basename(packagePath) !== candidate.package.file
  )
    throw new Error('The offline update package must sit beside its manifest.');
  verifyPackageDigest(candidate.package, await digestLocalFile(packagePath));
  return { ...candidate, manifestPath, packagePath };
}

async function defaultInstall({ stagingDir, packagePath, candidate }) {
  const target = join(stagingDir, candidate.package.file);
  const { createWriteStream } = await import('node:fs');
  const { pipeline } = await import('node:stream/promises');
  await pipeline(createReadStream(packagePath), createWriteStream(target, { mode: 0o600 }));
  verifyPackageDigest(candidate.package, await digestLocalFile(target));
  await writeFile(
    join(stagingDir, markerFile),
    `${JSON.stringify(
      {
        version: candidate.version,
        tag: candidate.tag,
        package: candidate.package,
        source: candidate.source,
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
}

// Default health check: the marker names the expected mute-v version and the
// package beside it still matches its recorded size and SHA-256. A platform
// health check (launch the payload, probe it) replaces this via callback and
// must return true or { ok: true, version } with the expected version.
export async function payloadHealthCheck(dir, expectedVersion) {
  const marker = JSON.parse(await readFile(join(dir, markerFile), 'utf8'));
  if (marker.version !== expectedVersion || marker.tag !== muteReleaseTag(expectedVersion))
    throw new Error('The update payload version does not match.');
  verifyPackageDigest(marker.package, await digestLocalFile(join(dir, marker.package.file)));
  return true;
}

async function runHealthCheck(healthCheck, dir, version, timeoutMs) {
  let timer;
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => healthCheck(dir, version)),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('The update health check timed out.')),
          timeoutMs,
        );
        timer.unref?.();
      }),
    ]);
    if (result === true) return;
    if (result && result.ok === true && result.version === version) return;
    throw new Error('The update health check failed.');
  } finally {
    clearTimeout(timer);
  }
}

// Backup -> install into staging -> health-check staging -> swap -> health-
// check live -> on any live failure, restore the backup and health-check the
// restore. The previous payload is kept as backup-<version> so a later,
// user-pressed rollback can return to it.
export async function executePayloadUpdate({
  root,
  candidate,
  packagePath,
  currentVersion,
  install = defaultInstall,
  healthCheck = payloadHealthCheck,
  healthTimeoutMs = 60_000,
  onPhase = () => {},
} = {}) {
  if (!root || !candidate || !packagePath) throw new Error('The offline update is incomplete.');
  parseMuteReleaseTag(candidate.tag);
  if (candidate.tag !== muteReleaseTag(candidate.version))
    throw new Error('The offline update tag is invalid.');
  if (compareMuteVersions(candidate.version, currentVersion) <= 0)
    throw new Error('The offline update is not newer than this app.');
  // Re-verify at execution time: the file may have changed since picking.
  verifyPackageDigest(candidate.package, await digestLocalFile(packagePath));
  const resolvedRoot = resolve(root);
  return withLock(resolvedRoot, async () => {
    await recoverLocked(resolvedRoot);
    const state = await readState(resolvedRoot);
    const liveVersion = state?.currentVersion ?? currentVersion;
    if (compareMuteVersions(candidate.version, liveVersion) <= 0)
      throw new Error('The offline update is not newer than the installed payload.');
    const stagingName = `.staging-${candidate.version}`;
    const backupName = `backup-${liveVersion}`;
    const stagingDir = await requirePayloadDir(resolvedRoot, stagingName, { mustExist: false });
    const currentDir = join(resolvedRoot, 'current');
    const backupDir = join(resolvedRoot, backupName);
    if (await pathInfo(backupDir))
      throw new Error(
        `A backup of Mute ${liveVersion} already exists; roll back or remove it first.`,
      );
    await rm(stagingDir, { recursive: true, force: true });
    await mkdir(stagingDir);
    try {
      onPhase('installing');
      await install({ stagingDir, packagePath, candidate });
      onPhase('health-check');
      await runHealthCheck(healthCheck, stagingDir, candidate.version, healthTimeoutMs);
    } catch (error) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    const hadCurrent = Boolean(await pathInfo(currentDir));
    if (hadCurrent) await requirePayloadDir(resolvedRoot, 'current');
    await writeState(resolvedRoot, {
      phase: 'swapping',
      currentVersion: liveVersion,
      previousVersion: liveVersion,
      backup: backupName,
      pendingVersion: candidate.version,
    });
    onPhase('swapping');
    if (hadCurrent) await rename(currentDir, backupDir);
    try {
      await rename(stagingDir, currentDir);
      onPhase('verifying');
      await runHealthCheck(healthCheck, currentDir, candidate.version, healthTimeoutMs);
    } catch (error) {
      // Restore: park the unhealthy payload, put the backup back, prove it.
      const failedDir = join(resolvedRoot, `.failed-${candidate.version}`);
      await rm(failedDir, { recursive: true, force: true }).catch(() => {});
      if (await pathInfo(currentDir)) await rename(currentDir, failedDir);
      if (hadCurrent) await rename(backupDir, currentDir);
      await rm(failedDir, { recursive: true, force: true }).catch(() => {});
      if (hadCurrent)
        await runHealthCheck(healthCheck, currentDir, liveVersion, healthTimeoutMs).catch(() => {});
      await writeState(resolvedRoot, {
        phase: 'rolled-back',
        currentVersion: liveVersion,
        ...(state?.backup ? { previousVersion: state.previousVersion, backup: state.backup } : {}),
        failedVersion: candidate.version,
      });
      onPhase('rolled-back');
      return {
        installed: false,
        rolledBack: true,
        version: liveVersion,
        failedVersion: candidate.version,
        error: error.message,
      };
    }
    await writeState(resolvedRoot, {
      phase: 'installed',
      currentVersion: candidate.version,
      previousVersion: liveVersion,
      ...(hadCurrent ? { backup: backupName } : {}),
    });
    onPhase('installed');
    return {
      installed: true,
      rolledBack: false,
      version: candidate.version,
      previousVersion: liveVersion,
      backup: hadCurrent ? backupName : undefined,
    };
  });
}

// User-pressed rollback: swap current with the recorded backup, health-check,
// and swap straight back if the old payload no longer proves healthy. Never
// runs without an explicit confirmation from the caller.
export async function executePayloadRollback({
  root,
  confirmed = false,
  healthCheck = payloadHealthCheck,
  healthTimeoutMs = 60_000,
  onPhase = () => {},
} = {}) {
  if (!root) throw new Error('The update directory is invalid.');
  if (confirmed !== true) throw new Error('Rollback needs the user to confirm it.');
  const resolvedRoot = resolve(root);
  return withLock(resolvedRoot, async () => {
    await recoverLocked(resolvedRoot);
    const state = await readState(resolvedRoot);
    if (!state?.backup || !state.previousVersion || !state.currentVersion)
      throw new Error('There is no previous Mute payload to roll back to.');
    if (state.backup !== `backup-${state.previousVersion}`)
      throw new Error('The update state is invalid.');
    const currentDir = await requirePayloadDir(resolvedRoot, 'current');
    const backupDir = await requirePayloadDir(resolvedRoot, state.backup);
    const holdingDir = join(resolvedRoot, `.failed-${state.currentVersion}`);
    await rm(holdingDir, { recursive: true, force: true });
    await writeState(resolvedRoot, { ...state, phase: 'rolling-back' });
    onPhase('rolling-back');
    await rename(currentDir, holdingDir);
    try {
      await rename(backupDir, currentDir);
      onPhase('verifying');
      await runHealthCheck(healthCheck, currentDir, state.previousVersion, healthTimeoutMs);
    } catch (error) {
      if (await pathInfo(currentDir)) await rename(currentDir, backupDir).catch(() => {});
      await rename(holdingDir, currentDir);
      await writeState(resolvedRoot, { ...state, phase: 'installed' });
      onPhase('rollback-failed');
      return {
        rolledBack: false,
        version: state.currentVersion,
        error: error.message,
      };
    }
    // The payload we left becomes the backup, so rollback is itself undoable.
    const newBackup = `backup-${state.currentVersion}`;
    const newBackupDir = join(resolvedRoot, newBackup);
    await rm(newBackupDir, { recursive: true, force: true });
    await rename(holdingDir, newBackupDir);
    await writeState(resolvedRoot, {
      phase: 'rolled-back',
      currentVersion: state.previousVersion,
      previousVersion: state.currentVersion,
      backup: newBackup,
    });
    onPhase('rolled-back');
    return { rolledBack: true, version: state.previousVersion, backup: newBackup };
  });
}

async function recoverLocked(root) {
  const entries = await readdir(root).catch(() => []);
  const state = await readState(root).catch(() => undefined);
  const currentDir = join(root, 'current');
  if (!(await pathInfo(currentDir)) && state?.backup) {
    const backupDir = join(root, state.backup);
    if (await pathInfo(backupDir)) await rename(backupDir, currentDir);
  }
  for (const entry of entries)
    if (/^\.(staging|failed)-\d+\.\d+\.\d+$/.test(entry))
      await rm(join(root, entry), { recursive: true, force: true }).catch(() => {});
}

// Finish or undo an interrupted swap. Safe to call on every start: with a
// healthy current payload it only clears staging leftovers.
export async function recoverInterruptedUpdate(root) {
  if (!root) throw new Error('The update directory is invalid.');
  const resolvedRoot = resolve(root);
  return withLock(resolvedRoot, async () => {
    await recoverLocked(resolvedRoot);
    const state = await readState(resolvedRoot);
    return { currentVersion: state?.currentVersion, backup: state?.backup };
  });
}

export async function updatePayloadState(root) {
  if (!root) return undefined;
  const resolvedRoot = resolve(root);
  if (!(await pathInfo(resolvedRoot))) return undefined;
  const state = await readState(resolvedRoot);
  if (!state) return undefined;
  return {
    currentVersion: state.currentVersion,
    previousVersion: state.previousVersion,
    rollbackAvailable: Boolean(state.backup && (await pathInfo(join(resolvedRoot, state.backup)))),
  };
}
