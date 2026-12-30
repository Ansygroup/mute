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
import { muteHome } from '../home.ts';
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
  /**
   * Whether a model of the owner's own is in use, read while the bytes arrive. A key added after
   * this started makes the download pointless, so the transfer stops instead of finishing for an
   * install that will never answer on this road.
   */
  configured?: () => boolean;
  /** How often `configured` is read while the download runs. */
  configuredCheckMs?: number;
  /**
   * Called when the phase changes kind, and once more when it reaches a terminal state. Never on
   * progress: a download that announced every megabyte would revalidate the app continuously.
   */
  onChange?: (status: LocalModelStatus) => void;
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
  const configured = environment.MUTE_LOCAL_MODEL_DIR?.trim();
  if (configured) return configured;
  return muteHome('local-model');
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
  loading: 'loading',
  ready: 'ready',
  'reasoning-only': 'reasoning-only',
  unsupported: 'cannot-run',
  'cannot-run': 'cannot-run',
  failed: 'failed',
};

/*
 * How long the probe may take. It is the only judgement in the phase machine, and it is one: the
 * weights load before the model list answers, so what the probe measures is one token out of a model
 * that is already up, on a machine that may be paging. 90 s is three quarters of the 120 s the model
 * list itself gets, and short enough that nobody is left on a card with nothing to press. Expiry is
 * `failed`, which is the phase that carries the way in.
 */
const localModelProbeTimeoutMs = 90_000;

/** Said when the road stops after it had started, so the screen never keeps claiming it answers. */
const localModelStopped =
  'Mute’s own model stopped answering. Add a key in Models, or restart Mute to start it again.';

export function createLocalModel(options: LocalModelOptions = {}): LocalModelControls {
  const directory = options.directory ?? localModelDirectory();
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const build: ServerBuild | undefined = serverBuildFor(platform, arch);
  const logPath = options.logPath ?? join(directory, 'server.log');
  const downloadBytes = installBytes(build);
  const enabled = options.enabled ?? localModelEnabled();

  /*
   * The phase is a fact the whole app reads, so it is announced when it changes and not while a
   * download makes progress: a page that revalidated on every megabyte would refetch itself for ten
   * minutes, which is worse than the stale screen this replaces. `announce` is called at each
   * assignment and compares before it speaks, so progress inside one phase never fires it.
   */
  let announced: LocalModelState | undefined;
  const announce = () => {
    if (announced === state) return;
    announced = state;
    options.onChange?.(status());
  };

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
    announce();
    return status();
  };

  /*
   * A key added while this runs leaves the road answering from the provider, so the 2.5 GB would
   * arrive for nothing: the probe is read before the first byte and every check while the transfer
   * runs, and a yes aborts it. Aborting rather than finishing is the whole point - an install that
   * adds a key in onboarding would otherwise keep pulling the model it will never use, on the same
   * connection as the private computer it is also downloading.
   */
  const inUse = () => options.configured?.() === true;
  const unused = () =>
    fail(
      'off',
      'Mute is using the model you set up, so it did not download the one it runs itself.',
    );
  const watchForKey = () => {
    if (!options.configured) return { signal: options.signal, stop: () => {} };
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (inUse()) controller.abort();
    }, options.configuredCheckMs ?? 2_000);
    timer.unref?.();
    return {
      signal: options.signal
        ? AbortSignal.any([options.signal, controller.signal])
        : controller.signal,
      stop: () => clearInterval(timer),
    };
  };

  async function downloadAll(signal?: AbortSignal) {
    if (!build) throw new Error('no build');
    state = 'downloading';
    message = 'Downloading the model Mute runs on this computer.';
    announce();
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
    // The binary's own size and hash, not the archive's: a manifest that files the archive's
    // Numbers under the exe's name looks like a check and checks nothing.
    const manifest: Manifest = {
      version: 1,
      installedAt: new Date().toISOString(),
      files: {
        [build.binary]: { bytes: (await stat(binary)).size, sha256: await hashFile(binary) },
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

  async function run(): Promise<LocalModelStatus> {
    if (!enabled) return fail('off', 'Mute is not using its own model on this computer.');
    if (inUse()) return unused();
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

    const watch = watchForKey();
    try {
      let installed = await verifyInstalled();
      if (!installed) {
        await mkdir(directory, { recursive: true });
        installed = await downloadAll(watch.signal);
      }
      // Checked before the server starts as well as before the bytes: a key that lands while the
      // last file is being written makes the model just as unnecessary as one that was there first.
      if (inUse()) return unused();
      state = 'starting';
      announce();
      message = `Starting ${localModel.name} on this computer.`;
      const started = await startLocalServer({
        binary: installed.binary,
        modelPath: installed.modelPath,
        logPath,
        readyTimeoutMs: options.readyTimeoutMs,
        fetch: options.fetch,
        signal: watch.signal,
        modelId: localModelId,
        port: localModelPort,
      });
      server = started;
      /*
       * The process is up and lists the model. That is not readiness: on 0.10.30 it was taken as
       * readiness, the setup card went away, and the first completion was where the machine said no.
       * So the phase is `loading` until the model answers one token.
       */
      state = 'loading';
      announce();
      message = `Loading ${localModel.name} on this computer.`;
      started.onExit(() => {
        // A restart already in flight is not a failure: the phase it is about to report is the truth,
        // and a screen that flaps failed-then-loading under a person is worse than the wait.
        if (running) return;
        if (state !== 'ready' && state !== 'loading') return;
        fail('failed', localModelStopped);
      });
      const verdict = await started.probe(localModelProbeTimeoutMs);
      if (verdict === 'reasoning-only') {
        /*
         * It ran and said nothing: reasoning with no answer. That is not readiness, and it is not
         * the machine failing either, so it gets its own phase rather than the nearest of those two.
         * A turn held for this road is released with this sentence, and the card offers the key.
         */
        state = 'reasoning-only';
        message =
          'The model on this computer produced reasoning and no answer, so Mute cannot use it. Add a key in Models, or connect a server you run yourself.';
        announce();
        return status();
      }
      state = 'ready';
      announce();
      message = undefined;
      return status();
    } catch (error) {
      // The abort above is not a failure: the install chose a model, which is the better answer
      // than the one this road was fetching, so it is reported as the road standing down.
      if (inUse()) return unused();
      return fail('failed', error instanceof Error ? error.message : String(error));
    } finally {
      watch.stop();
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
      state = enabled ? 'not-installed' : 'off';
      announce();
      message = `Mute deleted its own model and freed ${gib(freedBytes)} GB.`;
      return { freedBytes };
    },
    async close() {
      await server?.stop();
      server = undefined;
      if (state === 'ready' || state === 'loading') {
        state = 'not-installed';
        announce();
      }
    },
  };
}
