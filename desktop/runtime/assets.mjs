import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { PassThrough, Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { createGunzip } from 'node:zlib';

const pending = new Map();
const hashPattern = /^[a-f0-9]{64}$/;
const maximumBytes = 8 * 1024 ** 3;
const setupMessage = 'Setting up Mute on this computer…';
const criticalFiles = [
  'manifest.json',
  'lima/bin/limactl',
  'docker-host/docker/docker',
  'docker-guest.tar.gz',
];

export async function assetHash(path, signal) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, { signal })) hash.update(bytes);
  return hash.digest('hex');
}

function validPath(value) {
  return (
    typeof value === 'string' &&
    value.length <= 240 &&
    /^[a-zA-Z0-9_./-]+$/.test(value) &&
    !value.startsWith('/') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

export async function runtimeRelease(resourcesPath) {
  let release;
  try {
    release = JSON.parse(await readFile(join(resourcesPath, 'runtime-release.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error('The Mute runtime release information is damaged. Reinstall this app.');
  }
  return validateRuntimeRelease(release);
}

export function validateRuntimeRelease(release) {
  if (
    !release ||
    release.version !== 1 ||
    !['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'].includes(release.platform) ||
    !hashPattern.test(release.id) ||
    !hashPattern.test(release.archive?.sha256) ||
    !Number.isSafeInteger(release.archive.bytes) ||
    release.archive.bytes < 1 ||
    release.archive.bytes > maximumBytes ||
    !Array.isArray(release.files) ||
    release.files.length > 5000 ||
    !release.files.length
  )
    throw new Error('This Mute runtime release is incompatible.');
  const paths = new Set();
  let total = 0;
  for (const file of release.files) {
    if (
      !validPath(file.path) ||
      paths.has(file.path) ||
      !hashPattern.test(file.sha256) ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes < 0 ||
      ![0o644, 0o755].includes(file.mode)
    )
      throw new Error('The Mute runtime file manifest is invalid.');
    paths.add(file.path);
    total += file.bytes;
  }
  if (
    total > maximumBytes ||
    [
      ...criticalFiles,
      `lima/share/lima/lima-guestagent.Linux-${release.platform.endsWith('-x64') ? 'x86_64' : 'aarch64'}.gz`,
    ].some((path) => !paths.has(path))
  )
    throw new Error('The Mute runtime file manifest is incomplete.');
  for (const path of paths)
    if (
      path
        .split('/')
        .slice(0, -1)
        .some((_, index, parts) => paths.has(parts.slice(0, index + 1).join('/')))
    )
      throw new Error('The Mute runtime file manifest has conflicting paths.');
  if (createHash('sha256').update(JSON.stringify(release.files)).digest('hex') !== release.id)
    throw new Error('The Mute runtime content identifier does not match its files.');
  if (release.url) {
    const url = new URL(release.url);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new Error('The Mute runtime download address is invalid.');
  }
  for (const file of release.files) {
    if (file.url === undefined && !file.parts) continue;
    const addresses = file.parts ? file.parts.map((part) => part.url) : [file.url];
    for (const address of addresses) {
      const url = new URL(String(address));
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error('The Mute runtime file address is invalid.');
    }
    if (file.parts) {
      if (
        !Array.isArray(file.parts) ||
        file.parts.some((part) => !Number.isSafeInteger(part.bytes))
      )
        throw new Error('The Mute runtime file parts are invalid.');
      if (file.parts.reduce((total, part) => total + part.bytes, 0) !== file.bytes)
        throw new Error('The Mute runtime file parts do not add up to the file.');
    }
  }
  return release;
}

export function runtimeCacheDirectory(platform = process.platform, environment = process.env) {
  if (platform !== 'linux') return join(homedir(), 'Library/Application Support/mute/runtime');
  const data = environment.XDG_DATA_HOME;
  return join(data && isAbsolute(data) ? data : join(homedir(), '.local/share'), 'mute/runtime');
}

export function legacyRuntimeCacheDirectory(
  platform = process.platform,
  environment = process.env,
) {
  if (platform !== 'linux') return join(homedir(), 'Library/Application Support/nod/runtime');
  const data = environment.XDG_DATA_HOME;
  return join(data && isAbsolute(data) ? data : join(homedir(), '.local/share'), 'nod/runtime');
}

export const defaultRuntimeCache = runtimeCacheDirectory();

/*
 * The runtime cache moved from `nod/runtime` to `mute/runtime`. Nobody re-downloads a runtime they
 * already have: when the old directory is there and the new one is not, it is moved into place. The
 * two are siblings, so this is a rename, not a copy of several gigabytes.
 */
export async function migrateRuntimeCache({
  cacheRoot = defaultRuntimeCache,
  legacy = legacyRuntimeCacheDirectory(),
} = {}) {
  const legacyDirectory = await stat(legacy).then(
    (metadata) => metadata.isDirectory(),
    () => false,
  );
  if (!legacyDirectory) return false;
  const target = await stat(cacheRoot).then(
    () => true,
    () => false,
  );
  if (target) return false;
  await mkdir(dirname(cacheRoot), { recursive: true });
  await rename(legacy, cacheRoot);
  return true;
}

export function runtimeCacheRoot(release, cacheRoot) {
  return join(cacheRoot || defaultRuntimeCache, release.id);
}

export async function removeUnusedRuntimes({
  current,
  keep = [],
  cacheRoot = defaultRuntimeCache,
  olderThan = Date.now() - 24 * 60 * 60 * 1000,
}) {
  if (dirname(current) !== cacheRoot) return [];
  const kept = new Set([current, ...keep]);
  const removed = [];
  for (const name of await readdir(cacheRoot).catch(() => [])) {
    const path = join(cacheRoot, name);
    if (
      kept.has(path) ||
      !/^[a-f0-9]{64}(\.install-[a-f0-9]{12}|\.[a-f0-9]{12}\.download)?$/.test(name)
    )
      continue;
    const metadata = await lstat(path).catch(() => undefined);
    if (!metadata || metadata.mtimeMs > olderThan) continue;
    await rm(path, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

function runtimeDirectories(root, release) {
  const directories = new Set([root]);
  for (const file of release.files) {
    let directory = root;
    for (const part of file.path.split('/').slice(0, -1)) {
      directory = join(directory, part);
      directories.add(directory);
    }
  }
  return directories;
}

async function verifiedCache(release, signal, cacheRoot) {
  const root = runtimeCacheRoot(release, cacheRoot);
  try {
    for (const directory of runtimeDirectories(root, release))
      if (!(await lstat(directory)).isDirectory()) return undefined;
    const marker = JSON.parse(await readFile(join(root, '.ready.json'), 'utf8'));
    if (marker.id !== release.id) return undefined;
    for (const file of release.files) {
      const metadata = await lstat(join(root, file.path));
      if (
        !metadata.isFile() ||
        metadata.size !== file.bytes ||
        (metadata.mode & 0o7777) !== file.mode ||
        (await assetHash(join(root, file.path), signal)) !== file.sha256
      )
        return undefined;
    }
    return root;
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'EACCES')
      throw new Error(
        'Mute cannot read its saved runtime. Check this computer’s storage permissions.',
      );
    return undefined;
  }
}

export async function findRuntimeAssets({ resourcesPath, signal, cacheRoot, release: supplied }) {
  if (!cacheRoot) await migrateRuntimeCache();
  const release = supplied ? validateRuntimeRelease(supplied) : await runtimeRelease(resourcesPath);
  if (release) return verifiedCache(release, signal, cacheRoot);
  for (const root of [
    process.env.MUTE_RUNTIME_ASSETS,
    join(resourcesPath, 'runtime-assets'),
    join(resourcesPath, 'desktop/runtime/assets'),
    join(resourcesPath, '.local/desktop-runtime-assets'),
  ].filter(Boolean)) {
    try {
      await stat(join(root, 'manifest.json'));
      return resolve(root);
    } catch {}
  }
  return undefined;
}

async function verifyFiles(root, release, signal) {
  for (const file of release.files) {
    signal?.throwIfAborted();
    const path = join(root, file.path);
    const metadata = await lstat(path);
    if (
      !metadata.isFile() ||
      metadata.size !== file.bytes ||
      (await assetHash(path, signal)) !== file.sha256
    )
      throw new Error('The Mute runtime pack failed its integrity check. Choose a fresh copy.');
    await chmod(path, file.mode);
  }
}

async function reusableFiles(root, release, signal) {
  const paths = new Set(release.files.map((file) => join(root, file.path)));
  const directories = runtimeDirectories(root, release);
  if (!(await lstat(root).catch(() => undefined))?.isDirectory())
    await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true, mode: 0o700 });
  async function clean(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (directories.has(path) && entry.isDirectory()) await clean(path);
      else if (!paths.has(path) || !entry.isFile())
        await rm(path, { recursive: true, force: true });
    }
  }
  await clean(root);
  for (const directory of directories) await mkdir(directory, { recursive: true, mode: 0o700 });
  const reused = new Set();
  for (const file of release.files) {
    signal?.throwIfAborted();
    const path = join(root, file.path);
    const metadata = await lstat(path).catch(() => undefined);
    if (
      metadata?.isFile() &&
      metadata.size === file.bytes &&
      (metadata.mode & 0o7777) === file.mode &&
      (await assetHash(path, signal)) === file.sha256
    )
      reused.add(file.path);
    else await rm(path, { force: true });
  }
  return reused;
}

async function freeSpace(directory, inspectDisk) {
  const { bavail, bsize } = await inspectDisk(directory, { bigint: true });
  return bavail > 0n ? bavail * bsize : 0n;
}

function installSpace(release, reused = new Set()) {
  return BigInt(
    release.files.reduce((total, file) => total + (reused.has(file.path) ? 0 : file.bytes), 0) +
      512 * 1024 ** 2,
  );
}

async function requireDiskSpace(release, directory, inspectDisk, reused) {
  const available = await freeSpace(directory, inspectDisk);
  const required = installSpace(release, reused);
  if (available < required)
    throw Object.assign(
      new Error(
        `Mute needs ${(Math.ceil((Number(required) / 1024 ** 3) * 10) / 10).toFixed(1)} GiB of free space to install its runtime. Free at least ${(Math.ceil((Number(required - available) / 1024 ** 3) * 100) / 100).toFixed(2)} GiB on this computer, then retry. Your saved conversations and settings are kept.`,
      ),
      { code: 'RUNTIME_DISK_SPACE' },
    );
}

function installationError(error) {
  if (!['ENOSPC', 'EDQUOT'].includes(error.code)) return error;
  return Object.assign(
    new Error(
      'Mute ran out of disk space while installing its runtime. Free space on this computer, then retry. Your saved conversations and settings are kept.',
    ),
    { code: 'RUNTIME_DISK_SPACE' },
  );
}

function install(release, populate, options) {
  const root = runtimeCacheRoot(release, options.cacheRoot);
  if (pending.has(root)) return pending.get(root).done;
  const done = installFiles(release, populate, options);
  pending.set(root, {
    root,
    paths: release.files.map((file) => file.path),
    ready: () => done,
    done,
  });
  done.catch(() => {}).finally(() => pending.delete(root));
  return done;
}

async function installFiles(
  release,
  populate,
  { onStatus = () => {}, signal, cacheRoot, inspectDisk = statfs } = {},
) {
  const existing = await verifiedCache(release, signal, cacheRoot);
  if (existing) return existing;
  const root = runtimeCacheRoot(release, cacheRoot);
  const temporary = `${root}.install-${randomBytes(6).toString('hex')}`;
  try {
    signal?.throwIfAborted();
    await mkdir(dirname(root), { recursive: true, mode: 0o700 });
    const published = await reusableFiles(root, release, signal);
    await requireDiskSpace(release, dirname(root), inspectDisk, published);
    await mkdir(temporary, { mode: 0o700 });
    const missing = {
      ...release,
      files: release.files.filter((file) => !published.has(file.path)),
    };
    await populate(temporary, published);
    onStatus({ phase: 'verifying', message: setupMessage });
    await verifyFiles(temporary, missing, signal);
    for (const file of missing.files) {
      signal?.throwIfAborted();
      await rename(join(temporary, file.path), join(root, file.path));
      published.add(file.path);
    }
    await writeFile(join(root, '.ready.json'), JSON.stringify({ id: release.id }), {
      mode: 0o600,
    });
    signal?.throwIfAborted();
    return root;
  } catch (error) {
    throw installationError(error);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function seedRuntimeCache({
  source,
  resourcesPath,
  onStatus,
  signal,
  cacheRoot,
  inspectDisk,
}) {
  const release = await runtimeRelease(resourcesPath);
  if (!release) throw new Error('This build has no managed runtime release.');
  return install(
    release,
    async (target, reused) => {
      for (const file of release.files) {
        if (reused.has(file.path)) continue;
        signal?.throwIfAborted();
        const origin = join(source, file.path);
        if (!(await lstat(origin)).isFile())
          throw new Error('The runtime source contains an unsupported file.');
        await mkdir(dirname(join(target, file.path)), { recursive: true, mode: 0o700 });
        await copyFile(origin, join(target, file.path), constants.COPYFILE_FICLONE);
      }
    },
    { onStatus, signal, cacheRoot, inspectDisk },
  );
}

function unpackRuntime(
  release,
  source,
  {
    message,
    failure,
    onStatus,
    onBytes = () => {},
    verifySource,
    finish = async () => {},
    signal,
    failed = () => false,
    cacheRoot,
    inspectDisk = statfs,
  },
) {
  const root = runtimeCacheRoot(release, cacheRoot);
  if (pending.has(root)) return pending.get(root);
  const files = new Map(release.files.map((file) => [file.path, Promise.withResolvers()]));
  const temporary = `${root}.install-${randomBytes(6).toString('hex')}`;
  for (const file of files.values()) file.promise.catch(() => {});
  const done = (async () => {
    const existing = await verifiedCache(release, signal, cacheRoot);
    if (existing) return existing;
    /* How many entries have been written, which names each staged file. */
    let writes = 0;
    const writing = new AbortController();
    const writeSignal = signal ? AbortSignal.any([signal, writing.signal]) : writing.signal;
    try {
      signal?.throwIfAborted();
      await verifySource?.();
      await mkdir(dirname(root), { recursive: true, mode: 0o700 });
      const published = await reusableFiles(root, release, signal);
      for (const path of published) files.get(path).resolve();
      await requireDiskSpace(release, dirname(root), inspectDisk, published);
      await mkdir(temporary, { mode: 0o700 });
      onStatus({ phase: 'installing', message, progress: 0 });
      const expected = new Map(release.files.map((file) => [file.path, file]));
      let invalid = false;
      let expanded = 0;
      let received = 0;
      let reported = 0;
      const archive = createHash('sha256');
      const limit = release.files.reduce(
        (size, file) => size + Math.ceil(file.bytes / 512) * 512 + 4096,
        1024 * 1024,
      );
      const counted = new Transform({
        transform(chunk, encoding, callback) {
          received += chunk.length;
          onBytes();
          if (received > release.archive.bytes)
            return callback(new Error('The runtime archive exceeds its expected size.'));
          archive.update(chunk);
          if (Date.now() - reported > 250) {
            reported = Date.now();
            onStatus({ phase: 'installing', message, progress: received / release.archive.bytes });
          }
          callback(null, chunk);
        },
        flush(callback) {
          onStatus({ phase: 'installing', message, progress: received / release.archive.bytes });
          callback();
        },
      });
      const bounded = new Transform({
        transform(chunk, encoding, callback) {
          expanded += chunk.length;
          callback(
            expanded > limit
              ? new Error('The runtime pack exceeds its expected expanded size.')
              : null,
            chunk,
          );
        },
      });
      /*
       * tar 8's Parser is not a stream - it has neither `on` nor `write` - and `pipeline` accepts a
       * stage that is neither readable nor writable and resolves. The archive used to flow through
       * that pipeline with nothing parsing it, so every file stayed missing, `expected` stayed full,
       * and the person was told the download did not complete. `list` is the API that reads a source
       * on tar 8, and it awaits each entry, so the body is written before the next entry is read.
       */
      const { list } = await import('tar');
      const input = await source(published);
      /*
       * The pump owns the source, so a connection that fails after the last byte still rejects:
       * `list` stops reading when the archive ends, and without something holding the source the
       * install would report success on a failed download. The pump is awaited after the parse for
       * exactly that reason; the close `list` performs when it has what it needs is tolerated.
       */
      const decompressed = new PassThrough();
      const pumping = pipeline(input, counted, createGunzip(), bounded, decompressed, { signal });
      pumping.catch(() => {});
      try {
        await list({
          input: decompressed,
          strict: true,
          onReadEntry: async (entry) => {
            const file = expected.get(entry.path);
            expected.delete(entry.path);
            if (!file || entry.type !== 'File' || entry.size !== file.bytes) {
              invalid = true;
              // Nothing to read: tar drains a body nobody asked for.
              return;
            }
            const target = join(root, file.path);
            const reused = published.has(file.path);
            const path = reused ? target : join(temporary, String(writes));
            const hash = createHash('sha256');
            await pipeline(
              Readable.fromWeb(entry.body),
              new Transform({
                transform(chunk, encoding, callback) {
                  hash.update(chunk);
                  callback(null, chunk);
                },
              }),
              reused
                ? new Writable({ write: (chunk, encoding, callback) => callback() })
                : createWriteStream(path, { flags: 'wx', mode: 0o600 }),
              { signal: writeSignal },
            );
            if (hash.digest('hex') !== file.sha256)
              throw new Error(`The runtime file failed its SHA-256 check: ${file.path}.`);
            await chmod(path, file.mode);
            if (!reused) {
              await rename(path, target);
              published.add(file.path);
            }
            files.get(file.path).resolve();
            writes++;
          },
        });
        /*
         * The parse ending is not the download ending: `list` stops at the end of the tar, and a
         * connection that fails after the last byte used to be caught by the pipeline that is no
         * longer there. Waiting for the source to finish keeps that contract - a late failure is a
         * failure, not a successful install - while tolerating the close `list` performs when it
         * has what it needs.
         */
        await pumping.catch((error) => {
          if (error?.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
          /*
           * `list` closes the decompressed stream when the archive ends, and the pipeline tears
           * the source down with it. Destroying a `Readable.from` generator mid-await raises an
           * AbortError from the async iterator, which arrived here as the pipeline's failure and
           * replaced the tolerated premature close - so a finished download was reported as one
           * that "did not complete". Nobody aborted: the signal is checked to be sure.
           */
          if (error?.name !== 'AbortError') throw error;
          // An abort the caller asked for is the caller's answer, not ours to swallow.
          if (signal?.aborted) throw signal.reason ?? error;
          /*
           * A download that failed after the last byte is still a failure, and the teardown above
           * looks the same from here. The download handle knows the difference: it says whether
           * the transfer itself failed or was interrupted.
           */
          if (!failed()) return;
          throw error;
        });
        // The abort can land between the teardown and this line, so the caller's answer is asked
        // for once more rather than assumed settled.
        signal?.throwIfAborted();
        signal?.throwIfAborted();
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (['ENOSPC', 'EDQUOT'].includes(error.code)) throw error;
        throw new Error(failure, { cause: error });
      }
      if (received !== release.archive.bytes || archive.digest('hex') !== release.archive.sha256)
        throw new Error(failure, {
          cause: new Error(
            received !== release.archive.bytes
              ? 'The runtime archive size does not match its release.'
              : 'The runtime archive failed its SHA-256 check.',
          ),
        });
      if (invalid || expected.size) throw new Error('The runtime pack contains unexpected files.');
      await writeFile(join(root, '.ready.json'), JSON.stringify({ id: release.id }), {
        mode: 0o600,
      });
      await finish();
      return root;
    } catch (error) {
      writing.abort(error);
      // Nothing is in flight to settle: every entry's body is awaited inside onReadEntry, and a
      // failure there has already been thrown out of `list`.
      await finish(error);
      throw installationError(error);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  })();
  done.then(
    () => {
      for (const file of files.values()) file.resolve();
    },
    (error) => {
      for (const file of files.values()) file.reject(error);
    },
  );
  const assets = {
    root,
    paths: [...files.keys()],
    ready: (path) => files.get(path).promise,
    done,
  };
  pending.set(root, assets);
  done.catch(() => {}).finally(() => pending.delete(root));
  return assets;
}

export async function installRuntimeArchive({
  archivePath,
  resourcesPath,
  onStatus = () => {},
  signal,
  cacheRoot,
  inspectDisk,
  release: supplied,
}) {
  const release = supplied ? validateRuntimeRelease(supplied) : await runtimeRelease(resourcesPath);
  if (!release) throw new Error('This build has no managed runtime release.');
  const failure = 'This runtime pack does not match your Mute app. Choose the matching pack.';
  const metadata = await lstat(archivePath);
  if (!metadata.isFile() || metadata.size !== release.archive.bytes) throw new Error(failure);
  return unpackRuntime(release, () => createReadStream(archivePath), {
    message: setupMessage,
    failure,
    onStatus,
    signal,
    cacheRoot,
    inspectDisk,
  }).done;
}

export function timeLeft(span = 45_000) {
  const samples = [];
  return (fetched, remaining) => {
    const now = Date.now();
    samples.push([now, fetched]);
    while (samples.length > 1 && now - samples[1][0] >= span) samples.shift();
    const [since, first] = samples[0];
    if (now - since < 5000 || fetched <= first) return undefined;
    return Math.round((remaining * (now - since)) / (fetched - first) / 1000);
  };
}

/**
 * A release asset is capped at 2 GiB and the Windows runtime pack is about 3 GB, so the build
 * splits it. This is the same size `desktop/scripts/build-windows.mjs` splits at, and the two
 * numbers have to move together.
 */
export const RUNTIME_PART_BYTES = 1_600_000_000;

/**
 * The part addresses for a pack that was split, in order. The single-file address is not among
 * them: it is what the download tries first, and a pack under the cap has no parts at all.
 */
export function runtimePartUrls(url, bytes, partSize = RUNTIME_PART_BYTES) {
  const count = Math.ceil(bytes / partSize);
  if (!Number.isSafeInteger(bytes) || bytes < 1 || count <= 1) return [];
  return Array.from({ length: count }, (_, index) => `${url}.part${index + 1}`);
}

/** How many bytes part `index` (one based) holds in a pack of `bytes`. */
function partBytes(bytes, index, count, partSize = RUNTIME_PART_BYTES) {
  return index < count ? partSize : bytes - partSize * (count - 1);
}

/**
 * Download a split pack and join it into one file. Each part resumes on its own, so a connection
 * that drops at 2.9 GB keeps the parts it already has instead of starting again. The caller
 * verifies the joined file against the manifest hash before anything is unpacked.
 */
export async function downloadParts(
  urls,
  path,
  {
    bytes,
    fetch: request = fetch,
    signal,
    save = true,
    onData = () => {},
    onStatus = () => {},
    partSize = RUNTIME_PART_BYTES,
  },
) {
  const joined = await lstat(path).catch(() => undefined);
  if (joined?.isFile() && joined.size === bytes) return createReadStream(path);
  await rm(path, { force: true });
  for (const [index, url] of urls.entries()) {
    signal?.throwIfAborted();
    const partPath = `${path}.${index + 1}`;
    const size = partBytes(bytes, index + 1, urls.length, partSize);
    onStatus({
      phase: 'downloading',
      message: `Downloading Mute part ${index + 1} of ${urls.length}…`,
    });
    try {
      const part = await resumableDownload(url, partPath, {
        bytes: size,
        fetch: request,
        signal,
        save,
        onData,
      });
      let received = 0;
      for await (const chunk of part.stream) received += chunk.length;
      if (received !== size)
        throw new Error(`Part ${index + 1} held ${received} bytes, not the ${size} it should be.`);
    } catch (error) {
      const status = error?.status ? ` HTTP ${error.status}` : '';
      throw Object.assign(
        new Error(
          `Mute could not download part ${index + 1} of ${urls.length}${status} of its ${(bytes / 1e9).toFixed(1)} GB runtime. Check the connection, then try again.`,
        ),
        { status: error?.status, url, part: index + 1, received: error?.received, cause: error },
      );
    }
  }
  const out = createWriteStream(path, { mode: 0o600 });
  try {
    for (let index = 1; index <= urls.length; index += 1) {
      const partPath = `${path}.${index}`;
      await pipeline(createReadStream(partPath), out, { end: false });
      await rm(partPath, { force: true });
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }
  const total = (await lstat(path)).size;
  if (total !== bytes)
    throw new Error(
      `The joined Mute runtime pack is ${total} bytes, not the ${bytes} it should be.`,
    );
  return createReadStream(path);
}

export async function resumableDownload(
  url,
  path,
  { bytes, fetch: request = fetch, signal, save = true, onData = () => {} },
) {
  const metadata = save ? await lstat(path).catch(() => undefined) : undefined;
  const start = metadata?.isFile() && metadata.size < bytes ? metadata.size : 0;
  if (!start) await rm(path, { force: true });
  let interrupted = false;
  async function respond(ranged) {
    let response;
    for (let redirects = 0; redirects <= 3; redirects++) {
      const address = new URL(url);
      if (address.protocol !== 'https:' || address.username || address.password)
        throw new Error('Mute received an unsafe download address.');
      response = await request(url, {
        signal,
        redirect: 'manual',
        headers: {
          accept: 'application/octet-stream',
          ...(ranged ? { range: `bytes=${start}-` } : {}),
        },
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      await response.body?.cancel();
      url = new URL(response.headers.get('location') || '', url).href;
    }
    return response;
  }
  // The first answer is awaited here rather than on the first read of the stream. A 404 or a
  // Refused connection has to be thrown where the caller can still choose another address: while
  // It was thrown from inside the stream, the caller already held a stream and every fallback was
  // Decided against an attempt that had not started.
  let response;
  let resumed = false;
  let received = 0;
  try {
    response = await respond(start > 0);
    resumed =
      response?.status === 206 &&
      response.headers.get('content-range') === `bytes ${start}-${bytes - 1}/${bytes}`;
    if (start && !resumed && [206, 416].includes(response?.status)) {
      await response.body?.cancel();
      response = await respond(false);
    }
    if (!response?.ok || !response.body || (response.status === 206 && !resumed)) {
      await response?.body?.cancel();
      // A first run that fails here has to say what it needed and what to do about it: the
      // Owner saw only "unavailable, try again" while the pack was 3 GB and the connection
      // Was the thing that had to hold.
      throw Object.assign(
        new Error(
          `Mute needs ${(bytes / 1e9).toFixed(1)} GB for its runtime and could not download it${
            response?.status ? ` (HTTP ${response.status})` : ''
          }. Check the connection, then try again.`,
        ),
        { status: response?.status, url },
      );
    }
  } catch (error) {
    Object.assign(error, { url, received });
    throw error;
  }
  async function* network() {
    try {
      let skip = resumed ? 0 : start;
      for await (const chunk of response.body) {
        onData(chunk.length);
        const data = chunk.subarray(Math.min(skip, chunk.length));
        skip -= chunk.length - data.length;
        received += data.length;
        if (data.length) yield data;
      }
    } catch (error) {
      interrupted = true;
      /*
       * The interruption has to travel on the error. When the transfer itself fails, `downloadAsset`
       * throws and no handle ever reaches the caller, so the only thing that can tell a resumable
       * failure from a terminal one is the error - and until this line it did not say.
       */
      Object.assign(error, { url, received, interrupted: () => interrupted });
      throw error;
    }
  }
  async function* whole() {
    let file;
    try {
      if (start) yield* createReadStream(path, { end: start - 1, signal });
      for await (const chunk of network()) {
        if (save) file ??= await open(path, 'a', 0o600);
        await file?.appendFile(chunk);
        yield chunk;
      }
    } finally {
      await file?.close();
    }
  }
  return {
    start,
    stream: Readable.from(whole(), { objectMode: false }),
    interrupted: () => interrupted || Boolean(signal?.aborted),
  };
}

/**
 * Download one published asset from the address the release serves it at: one file, or the parts a
 * pack larger than a release asset is split into. The manifest's byte count decides which shape is
 * expected first, and a 404 from either falls through to the other, because the address that does
 * not exist cannot be the end of the download. Every failure names the size and the shape tried.
 */
export async function downloadAsset(
  { url, bytes },
  path,
  {
    fetch: request,
    signal,
    save = true,
    onData = () => {},
    onStatus = () => {},
    partSize = RUNTIME_PART_BYTES,
  } = {},
) {
  const parts = runtimePartUrls(url, bytes, partSize);
  const fromParts = async () => {
    if (!save)
      throw new Error('There is not enough disk space for the Mute runtime on this computer.');
    const joined = await downloadParts(parts, path, {
      bytes,
      fetch: request,
      signal,
      onData,
      onStatus,
      partSize,
    });
    return { start: 0, stream: joined, interrupted: () => false };
  };
  const fromFile = () => resumableDownload(url, path, { bytes, fetch: request, signal, onData });
  try {
    if (parts.length > 1) {
      try {
        return await fromParts();
      } catch (error) {
        // A release can publish the whole file instead of the parts the size implies. The 404 is
        // Thrown by the awaited attempt, so this fallback is decided before any stream is handed
        // Out and the caller cannot end up reading an address that was never there.
        if (error?.status !== 404) throw error;
      }
    }
    return await fromFile();
  } catch (error) {
    throw Object.assign(error, { total: bytes, parts: parts.length });
  }
}

/**
 * Download one published asset and refuse it unless it arrives whole and hashes to what the
 * manifest says. The address is chosen by `downloadAsset`, so a pack published in parts and a
 * pack published as one file are both downloaded the same way.
 */
export async function downloadVerified(
  { url, bytes, sha256 },
  path,
  {
    signal,
    fetch: request,
    onProgress = () => {},
    stallTimeout = 5 * 60_000,
    partSize = RUNTIME_PART_BYTES,
  } = {},
) {
  signal?.throwIfAborted();
  const saved = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (saved?.isFile() && saved.size === bytes) {
    if ((await assetHash(path, signal)) === sha256) {
      onProgress(1);
      return;
    }
    await rm(path, { force: true });
  }
  const stalled = new AbortController();
  const downloadSignal = AbortSignal.any([...(signal ? [signal] : []), stalled.signal]);
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => stalled.abort(new Error('The Mute download stopped receiving data.')),
      stallTimeout,
    );
    timer.unref?.();
  };
  const hash = createHash('sha256');
  const estimate = timeLeft();
  let received = 0;
  let reported = 0;
  let oversized = false;
  let interrupted = () => false;
  const progress = () => {
    if (Date.now() - reported <= 250) return;
    reported = Date.now();
    onProgress(received / bytes, estimate(received, bytes - received));
  };
  try {
    alive();
    const source = await downloadAsset({ url, bytes }, path, {
      fetch: request,
      signal: downloadSignal,
      partSize,
      onData: (length = 0) => {
        received += length;
        oversized ||= received > bytes;
        alive();
        progress();
      },
    });
    interrupted = source.interrupted;
    const check = new Writable({
      write(chunk, encoding, callback) {
        hash.update(chunk);
        callback(oversized ? new Error('The Mute download is larger than expected.') : null);
      },
    });
    await pipeline(source.stream, check, { signal: downloadSignal });
    if (received !== bytes || hash.digest('hex') !== sha256)
      throw new Error('The Mute download failed its integrity check. Try again.');
    onProgress(1);
  } catch (error) {
    if (!interrupted()) await rm(path, { force: true });
    if (stalled.signal.aborted) throw stalled.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function downloadRuntime(release, options) {
  const {
    onStatus = () => {},
    signal,
    cacheRoot,
    inspectDisk = statfs,
    stallTimeout = 5 * 60_000,
  } = options;
  const root = runtimeCacheRoot(release, cacheRoot);
  if (pending.has(root)) return pending.get(root);
  const stalled = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () =>
        stalled.abort(
          new Error(
            'The Mute runtime download stopped receiving data. Check your connection, then try again.',
          ),
        ),
      stallTimeout,
    );
  };
  const downloadSignal = AbortSignal.any([...(signal ? [signal] : []), stalled.signal]);
  const url = options.downloadUrl || release.url;
  const address = new URL(url);
  if (address.protocol !== 'https:' || address.username || address.password)
    throw new Error('The Mute runtime download address is invalid.');
  const partial = `${root}.${release.archive.sha256.slice(0, 12)}.download`;
  const total = release.archive.bytes;
  const estimate = timeLeft();
  let download;
  const assets = unpackRuntime(
    release,
    async (reused) => {
      alive();
      const saved = (await lstat(partial).catch(() => undefined))?.size ?? 0;
      const save =
        (await freeSpace(dirname(root), inspectDisk)) >=
        installSpace(release, reused) + BigInt(Math.max(0, total - saved));
      // The manifest's size decides the address, and every failure says which shape was tried: a
      // Run on 2026-12-20 failed the first-run download while both parts were published, and the
      // Log could not say whether the single address or the parts had been asked for.
      // The handle, not just the stream: `finish` below has to know whether this failure was an
      // interruption that resume can use or a terminal one whose partial must go, and `onStatus`
      // needs `start` to turn progress into seconds left.
      download = await downloadAsset({ url, bytes: total }, partial, {
        fetch: options.fetch,
        signal: downloadSignal,
        save,
        onData: alive,
        onStatus,
      });
      download.stream.once('end', () => clearTimeout(timer));
      return download.stream;
    },
    {
      message: setupMessage,
      failure: 'The Mute runtime download did not complete. Try again.',
      onStatus: (value) => {
        if (!download || !Number.isFinite(value.progress)) return onStatus(value);
        const received = value.progress * total;
        onStatus({
          ...value,
          secondsLeft: estimate(Math.max(0, received - download.start), total - received),
        });
      },
      onBytes: alive,
      finish: async (error) => {
        // A terminal failure removes what it wrote; an interrupted one keeps it, because the next
        // attempt resumes from those bytes. The fact comes from the handle when there is one and
        // from the error when the transfer failed before a handle existed.
        const interrupted = download ? download.interrupted() : Boolean(error?.interrupted?.());
        if (!error || !interrupted) await rm(partial, { force: true });
      },
      signal: downloadSignal,
      failed: () => download?.interrupted() ?? false,
      cacheRoot,
      inspectDisk,
    },
  );
  assets.done.finally(() => clearTimeout(timer)).catch(() => {});
  return assets;
}

/**
 * Whether the release can be fetched one file at a time. A pack published this way lets a first
 * run ask for what it needs (the host files and the database image, about 0.25 GB) and leave the
 * workspace and browser images to arrive behind the window, without giving up the resume that
 * keeps a dropped connection from starting again.
 */
export function directRuntimeFiles(release) {
  return Boolean(
    release?.files?.length && release.files.every((file) => file.url || file.parts?.length),
  );
}

/**
 * Fetch a release's files one at a time, in the order the caller asks for them, and keep the
 * per-part resume: each file lands in the same place a pack member would, is verified on its own
 * hash, and is never fetched twice.
 */
export function downloadFiles(release, options) {
  const {
    onStatus = () => {},
    signal,
    cacheRoot,
    fetch: request = fetch,
    inspectDisk = statfs,
  } = options;
  const root = runtimeCacheRoot(release, cacheRoot);
  if (pending.has(root)) return pending.get(root);
  const entries = new Map();
  const queue = [];
  let running = false;
  const start = (file, entry) => {
    const target = join(root, file.path);
    const partBytesTotal = file.bytes;
    entry.started = true;
    // The promise the caller holds is the one created with the entry, and the work settles it.
    // Replacing it here left `done` waiting on the placeholder for every file, which is a hang
    // With no error in it: the two files arrived and the whole release never finished.
    const work = (async () => {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const existing = await lstat(target).catch(() => undefined);
      if (
        existing?.isFile() &&
        existing.size === file.bytes &&
        (await assetHash(target, signal)) === file.sha256
      )
        return target;
      const save =
        (await freeSpace(dirname(root), inspectDisk)) >= BigInt(file.bytes) + 64n * 1024n ** 2n;
      const { stream } = file.parts?.length
        ? {
            stream: await downloadParts(
              file.parts.map((part) => part.url),
              target,
              {
                bytes: partBytesTotal,
                fetch: request,
                signal,
                save,
                onData: () => {},
                onStatus,
              },
            ),
          }
        : await resumableDownload(file.url, target, {
            bytes: partBytesTotal,
            fetch: request,
            signal,
            save,
          });
      stream.on?.('error', () => {});
      for await (const chunk of stream) void chunk;
      if ((await assetHash(target, signal)) !== file.sha256)
        throw new Error(`The Mute runtime file failed its SHA-256 check: ${file.path}.`);
      await chmod(target, file.mode);
      return target;
    })();
    work.then(
      () => {
        running = false;
        void drain();
      },
      () => {
        running = false;
        void drain();
      },
    );
    work.then(entry.resolve, entry.reject);
    return entry.promise;
  };
  const drain = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const file = queue.shift();
      const entry = entries.get(file.path);
      if (entry.started) continue;
      onStatus({
        phase: 'downloading',
        message: `Downloading ${file.path.split('/').pop()}…`,
        progress: undefined,
      });
      try {
        await start(file, entry);
      } catch (error) {
        entry.reject(error);
        for (const rest of queue.splice(0)) entries.get(rest.path).reject(error);
        running = false;
        return;
      }
    }
    running = false;
  };
  for (const file of release.files) {
    let resolve;
    let reject;
    const promise = new Promise((accept, deny) => {
      resolve = accept;
      reject = deny;
    });
    promise.catch(() => {});
    entries.set(file.path, { promise, resolve, reject, started: false });
  }
  // The order a first run needs: the host files and the database image first, the workspace and
  // Browser images behind them. A file the caller asks for jumps the queue.
  const images = ['images/postgres.tar.zst', 'images/workspace.tar.zst', 'images/browser.tar.zst'];
  queue.push(
    ...release.files.slice().sort((a, b) => images.indexOf(a.path) - images.indexOf(b.path) || 0),
  );
  const ready = (path) => {
    const entry = entries.get(path);
    if (!entry) throw new Error(`The Mute runtime has no file at ${path}.`);
    if (!entry.started) {
      const file = release.files.find((item) => item.path === path);
      const index = queue.indexOf(file);
      // A file the queue has already taken is not in it any more, and splicing at -1 would
      // Remove the last file instead and leave that one waiting for a promise nothing settles.
      if (index > -1) queue.splice(index, 1);
      start(file, entry);
    }
    return entry.promise;
  };
  const done = Promise.all([...entries.values()].map((entry) => entry.promise)).then(() => root);
  done.catch(() => {});
  const assets = { root, paths: [...entries.keys()], ready, done };
  pending.set(root, assets);
  done.finally(() => pending.delete(root)).catch(() => {});
  void drain();
  return assets;
}

export async function openRuntimeAssets(options) {
  const found = await findRuntimeAssets(options);
  if (found) return { root: found, paths: [], ready: async () => {}, done: Promise.resolve(found) };
  const release = options.release
    ? validateRuntimeRelease(options.release)
    : await runtimeRelease(options.resourcesPath);
  if (release) {
    const root = runtimeCacheRoot(release, options.cacheRoot);
    if (pending.has(root)) return pending.get(root);
    const archivePath = `${root}.${release.archive.sha256.slice(0, 12)}.download`;
    const metadata = await lstat(archivePath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (pending.has(root)) return pending.get(root);
    const cached = await verifiedCache(release, options.signal, options.cacheRoot);
    if (cached)
      return { root: cached, paths: [], ready: async () => {}, done: Promise.resolve(cached) };
    if (pending.has(root)) return pending.get(root);
    if (metadata?.isFile() && metadata.size >= release.archive.bytes) {
      return unpackRuntime(release, () => createReadStream(archivePath), {
        message: setupMessage,
        failure: 'The Mute runtime download did not complete. Try again.',
        onStatus: options.onStatus || (() => {}),
        signal: options.signal,
        cacheRoot: options.cacheRoot,
        inspectDisk: options.inspectDisk,
        verifySource: async () => {
          options.signal?.throwIfAborted();
          options.onStatus?.({ phase: 'verifying', message: setupMessage });
          if (
            metadata.size !== release.archive.bytes ||
            (await assetHash(archivePath, options.signal)) !== release.archive.sha256
          ) {
            await rm(archivePath, { force: true });
            throw new Error(
              'The saved Mute runtime download failed its integrity check. Try again.',
            );
          }
        },
        finish: async (error) => {
          if (!error) await rm(archivePath, { force: true });
        },
      });
    }
  }
  let downloadUrl = options.downloadUrl || release?.url;
  if (release && !downloadUrl && directRuntimeFiles(release))
    return downloadFiles(release, options);
  if (release && !downloadUrl && options.resolveDownloadUrl) {
    options.signal?.throwIfAborted();
    options.onStatus?.({ phase: 'downloading', message: setupMessage });
    downloadUrl = await options.resolveDownloadUrl(release, options.signal);
    options.signal?.throwIfAborted();
  }
  if (release && downloadUrl) return downloadRuntime(release, { ...options, downloadUrl });
  throw Object.assign(
    new Error('Choose the Mute Runtime pack to finish setting up this computer.'),
    {
      code: 'RUNTIME_ARCHIVE_REQUIRED',
    },
  );
}

export async function ensureRuntimeAssets(options) {
  return (await openRuntimeAssets(options)).done;
}

export async function prepareRuntimeUpdate(release, options) {
  validateRuntimeRelease(release);
  const current = await runtimeRelease(options.resourcesPath);
  if (current?.id === release.id) {
    if (!isDeepStrictEqual({ ...current, url: undefined }, { ...release, url: undefined }))
      throw new Error(
        'The update changed the installed runtime descriptor without changing its ID.',
      );
    const found = await verifiedCache(current, options.signal, options.cacheRoot);
    if (!found) throw new Error('The installed runtime could not be verified.');
    return found;
  }
  return ensureRuntimeAssets({ ...options, release });
}
