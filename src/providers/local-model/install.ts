// The whole road in one place: what is installed, what is running, and what this computer is told
// When it cannot run it.
//
// Nothing here blocks the app. `prepare()` is called after the server is listening and its result is
// A status the settings page and `/api/free-tier/status` can read; a download that takes ten minutes
// Is ten minutes of a keyless install still answering with the keyless tier it has today.

import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { copyLegacyEntries, modelDirectories } from '../model-cache.ts';
import {
  localModelContextTokens,
  localModelId,
  localModelPort,
  type LocalModelControls,
  type LocalModelState,
  type LocalModelStatus,
} from '../../ports/local-model.ts';
import type { LocalModelState as LocalModelReport } from '../../shared/models.ts';
import { downloadVerified, freeBytes, gib, hashFile } from './download.ts';
import { diskHeadroomBytes, machineVerdict } from './hardware.ts';
import { installBytes, localModel, serverBuildFor, type ServerBuild } from './registry.ts';
import { startLocalServer, type LocalServer } from './server.ts';
import { unpackServerArchive } from './unpack.ts';

// The state, the status and the controls are the port the server reads; this module implements it.
export type { LocalModelControls, LocalModelState, LocalModelStatus };

export interface LocalModelOptions {
  directory?: string;
  /** The pre-rename directory to copy an existing install from, read only. */
  legacyDirectory?: string;
  platform?: NodeJS.Platform | string;
  arch?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  readyTimeoutMs?: number;
  totalMemoryBytes?: number;
  freeSpace?: (directory: string) => Promise<number | undefined>;
  /** The switch. Off by default until the measurement in `scripts/local-model-eval.mts` passes. */
  enabled?: boolean;
  /** Where the server's own log goes. */
  logPath?: string;
}

/**
 * The switch, as one environment variable.
 *
 * On by default: this is the road a keyless install answers on, and an install with no key has no
 * other road that can carry a turn. `MUTE_LOCAL_MODEL=0` turns it off, and an install that has a key
 * of its own never starts it (see `composition.ts`), so nobody pays for the download without
 * needing it.
 */
export function localModelEnabled(environment: Record<string, string | undefined> = process.env) {
  const value = environment.MUTE_LOCAL_MODEL?.trim().toLowerCase();
  return !(value === '0' || value === 'off' || value === 'false' || value === 'no');
}

export function localModelDirectory(environment: Record<string, string | undefined> = process.env) {
  return modelDirectories(environment.MUTE_LOCAL_MODEL_DIR, ['local-model']).directory;
}

/** The pre-rename directory, read only, when the default directory is in use. */
export function legacyLocalModelDirectory(
  environment: Record<string, string | undefined> = process.env,
): string | undefined {
  return modelDirectories(environment.MUTE_LOCAL_MODEL_DIR, ['local-model']).legacyDirectory;
}

interface Manifest {
  version: 1;
  installedAt: string;
  files: Record<string, { bytes: number; sha256: string }>;
}

/** Bytes a file or a directory tree holds, for the message that offers the space back. */
async function sizeOf(path: string): Promise<number> {
  const found = await stat(path).catch(() => undefined);
  if (!found) return 0;
  if (!found.isDirectory()) return found.size;
  let total = 0;
  for (const entry of await readdir(path).catch(() => [])) total += await sizeOf(join(path, entry));
  return total;
}

async function readManifest(directory: string): Promise<Manifest | undefined> {
  try {
    const parsed = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')) as Manifest;
    return parsed?.version === 1 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The provider's own states in the words the client reads.
 *
 * `not-installed` is `waiting` rather than an absence: on a first run the install is the state, and
 * a screen that shows nothing while 2.5 GB arrives is the screen this road exists to replace.
 */
export function localModelReport(status: LocalModelStatus): LocalModelReport {
  return {
    phase: reportPhase[status.state],
    ...(status.message ? { message: status.message } : {}),
    model: { ...status.model, contextTokens: localModelContextTokens },
    downloadBytes: status.downloadBytes,
  };
}

/**
 * Every state this module can be in, in the client's words, one line each so a new state cannot be
 * added without deciding what the first screen says about it.
 */
const reportPhase: Record<LocalModelState, LocalModelReport['phase']> = {
  off: 'off',
  'not-installed': 'waiting',
  downloading: 'downloading',
  starting: 'starting',
  ready: 'ready',
  unsupported: 'cannot-run',
  'cannot-run': 'cannot-run',
  failed: 'failed',
};

export function createLocalModel(options: LocalModelOptions = {}): LocalModelControls {
  const directories = modelDirectories(process.env.MUTE_LOCAL_MODEL_DIR, ['local-model']);
  const directory = options.directory ?? directories.directory;
  const legacyDirectory =
    options.legacyDirectory ?? (options.directory ? undefined : directories.legacyDirectory);
  // Written after a legacy install is copied across, and by uninstall: either way the legacy
  // copy must not be migrated again, or an uninstall would quietly resurrect the model.
  const migrationMarker = join(directory, 'legacy-migration.json');
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const build: ServerBuild | undefined = serverBuildFor(platform, arch);
  const logPath = options.logPath ?? join(directory, 'server.log');
  const downloadBytes = installBytes(build);
  const enabled = options.enabled ?? localModelEnabled();

  let state: LocalModelState = enabled ? 'not-installed' : 'off';
  let message: string | undefined = enabled
    ? undefined
    : 'Mute is not using its own model on this computer.';
  let server: LocalServer | undefined;
  let running: Promise<LocalModelStatus> | undefined;

  const status = (): LocalModelStatus => ({
    state,
    ...(message ? { message } : {}),
    ready: state === 'ready' && Boolean(server),
    model: {
      id: localModel.id,
      name: localModel.name,
      license: localModel.license,
      bytes: localModel.bytes,
    },
    downloadBytes,
    directory,
  });

  const fail = (next: LocalModelState, sentence: string): LocalModelStatus => {
    state = next;
    message = sentence;
    return status();
  };

  async function downloadAll(signal?: AbortSignal) {
    if (!build) throw new Error('no build');
    state = 'downloading';
    message = 'Downloading the model Mute runs on this computer.';
    const archive = await downloadVerified(
      {
        url: build.archive.url,
        bytes: build.archive.bytes,
        sha256: build.archive.sha256,
        file: `server-${build.platform}-${build.arch}.${build.archive.format === 'zip' ? 'zip' : 'tar.gz'}`,
      },
      join(directory, 'download'),
      { fetch: options.fetch, signal, reserveBytes: diskHeadroomBytes },
    );
    const modelPath = await downloadVerified(
      {
        url: localModel.url,
        bytes: localModel.bytes,
        sha256: localModel.sha256,
        file: localModel.file,
      },
      join(directory, 'models'),
      {
        fetch: options.fetch,
        signal,
        reserveBytes: diskHeadroomBytes,
        freeSpace: options.freeSpace,
      },
    );
    const binary = await unpackServerArchive(archive, join(directory, 'server'), build);
    await rm(archive, { force: true });
    const manifest: Manifest = {
      version: 1,
      installedAt: new Date().toISOString(),
      files: {
        [build.binary]: { bytes: build.archive.bytes, sha256: build.archive.sha256 },
        [localModel.file]: { bytes: localModel.bytes, sha256: localModel.sha256 },
      },
    };
    await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
    });
    return { binary, modelPath };
  }

  /**
   * The files on disk are checked against the manifest before the server is started.
   *
   * The hash is what catches a model damaged after it landed, and the size is what catches the
   * common case cheaply: hashing 2.3 GB costs seconds, so a file whose length is right and whose
   * hash was recorded at install is re-hashed here rather than trusted, once per start.
   */
  async function verifyInstalled(): Promise<{ binary: string; modelPath: string } | undefined> {
    if (!build) return undefined;
    const binary = join(directory, 'server', build.binary);
    const modelPath = join(directory, 'models', localModel.file);
    if (!existsSync(binary) || !existsSync(modelPath)) return undefined;
    const manifest = await readManifest(directory);
    if (!manifest) return { binary, modelPath };
    const recorded = manifest.files[localModel.file];
    if (recorded && (await stat(modelPath)).size === recorded.bytes) {
      if ((await hashFile(modelPath)) !== recorded.sha256) {
        await rm(modelPath, { force: true });
        return undefined;
      }
    }
    return { binary, modelPath };
  }

  /**
   * Copy an install made before the rename into the current directory, once. Only the server,
   * the model and the manifest move; the download staging area and the old log stay behind,
   * and the legacy directory itself is never written to or deleted. A partial legacy install
   * still helps: a copied model that verifies is not downloaded again even when the server
   * binary has to be fetched, and the manifest check in `verifyInstalled` judges the copy
   * exactly as it judges a download.
   */
  async function migrateLegacy() {
    if (!build || !legacyDirectory || legacyDirectory === directory) return;
    if (existsSync(migrationMarker)) return;
    const hasBinary = existsSync(join(legacyDirectory, 'server', build.binary));
    const hasModel = existsSync(join(legacyDirectory, 'models', localModel.file));
    if (!hasBinary && !hasModel) return;
    state = 'downloading';
    message = 'Moving the model Mute already has on this computer to its new folder.';
    await mkdir(directory, { recursive: true });
    await copyLegacyEntries(legacyDirectory, directory, ['server', 'models', 'manifest.json']);
    await writeFile(
      migrationMarker,
      `${JSON.stringify({ version: 1, migratedAt: new Date().toISOString() }, null, 2)}\n`,
      { mode: 0o600 },
    );
  }

  async function run(): Promise<LocalModelStatus> {
    if (!enabled) return fail('off', 'Mute is not using its own model on this computer.');
    if (!build) {
      const { sentence } = machineVerdict({
        build,
        totalMemoryBytes: options.totalMemoryBytes ?? totalmem(),
        freeDiskBytes: undefined,
        downloadBytes,
      });
      return fail('unsupported', sentence ?? 'Mute cannot run its own model on this computer.');
    }
    const free = await (options.freeSpace ?? freeBytes)(directory);
    const verdict = machineVerdict({
      build,
      totalMemoryBytes: options.totalMemoryBytes ?? totalmem(),
      freeDiskBytes: free,
      downloadBytes,
    });
    if (!verdict.ok)
      return fail(verdict.code === 'platform' ? 'unsupported' : 'cannot-run', verdict.sentence!);

    try {
      let installed = await verifyInstalled();
      if (!installed) {
        await migrateLegacy();
        installed = await verifyInstalled();
      }
      if (!installed) {
        await mkdir(directory, { recursive: true });
        installed = await downloadAll(options.signal);
      }
      state = 'starting';
      message = `Starting ${localModel.name} on this computer.`;
      server = await startLocalServer({
        binary: installed.binary,
        modelPath: installed.modelPath,
        logPath,
        readyTimeoutMs: options.readyTimeoutMs,
        fetch: options.fetch,
        signal: options.signal,
        modelId: localModelId,
        port: localModelPort,
      });
      state = 'ready';
      message = undefined;
      return status();
    } catch (error) {
      return fail('failed', error instanceof Error ? error.message : String(error));
    }
  }

  return {
    enabled,
    status,
    prepare() {
      running ??= run().finally(() => {
        running = undefined;
      });
      return running;
    },
    async uninstall() {
      await server?.stop();
      server = undefined;
      let freedBytes = 0;
      for (const path of [
        join(directory, 'models'),
        join(directory, 'server'),
        join(directory, 'download'),
      ]) {
        freedBytes += await sizeOf(path);
        await rm(path, { recursive: true, force: true });
      }
      await rm(join(directory, 'manifest.json'), { force: true });
      if (legacyDirectory && legacyDirectory !== directory) {
        // The legacy copy is the owner's fallback and is not deleted here, but it must not
        // migrate back in on the next start and undo this uninstall.
        await mkdir(directory, { recursive: true });
        await writeFile(
          migrationMarker,
          `${JSON.stringify({ version: 1, uninstalledAt: new Date().toISOString() }, null, 2)}\n`,
          { mode: 0o600 },
        );
      }
      state = enabled ? 'not-installed' : 'off';
      message = `Mute deleted its own model and freed ${gib(freedBytes)} GB.`;
      return { freedBytes };
    },
    async close() {
      await server?.stop();
      server = undefined;
      if (state === 'ready') state = 'not-installed';
    },
  };
}
