import { spawn } from 'node:child_process';
import { createStepper, describeFailure } from '../main/instrumentation.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { cpus as hostCpus, homedir, totalmem } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { moveDatabase } from './database.mjs';
import { guestConfiguration, guestSwap, protectGuest, protectNetworks } from './guest-config.mjs';
import {
  assetHash,
  findRuntimeAssets,
  openRuntimeAssets,
  removeUnusedRuntimes,
} from './assets.mjs';

export { installRuntimeArchive } from './assets.mjs';

const preparing = new Map();
const shellQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function stageGuestImage(source, target, sha256, signal) {
  signal?.throwIfAborted();
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const hash = createHash('sha256');
    const input = createReadStream(source);
    input.on('data', (chunk) => hash.update(chunk));
    await pipeline(input, createWriteStream(temporary, { flags: 'wx', mode: 0o600, flush: true }), {
      signal,
    });
    if (hash.digest('hex') !== sha256)
      throw new Error('The Mute guest image does not match its manifest.');
    signal?.throwIfAborted();
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch((cleanupError) => {
      error.details = [error.details, cleanupError.stack || cleanupError.message]
        .filter(Boolean)
        .join('\n');
    });
    throw error;
  }
}

export async function guestDiskIsEmpty(path, signal) {
  const before = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!before?.isFile()) return false;
  const zero = Buffer.alloc(1024 * 1024);
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal, highWaterMark: zero.length })) {
    bytes += chunk.length;
    if (!chunk.equals(zero.subarray(0, chunk.length))) return false;
  }
  signal?.throwIfAborted();
  const after = await lstat(path);
  return (
    after.isFile() &&
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs &&
    before.size === after.size &&
    bytes === after.size
  );
}

export async function retainStopExecutable(lima, controlRoot) {
  const hash = await fileHash(lima);
  const target = join(controlRoot, 'limactl-stop');
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await copyFile(lima, temporary);
    if ((await fileHash(temporary)) !== hash)
      throw new Error('The Mute computer stop program changed.');
    await chmod(temporary, 0o700);
    await rename(temporary, target);
    return hash;
  } finally {
    await rm(temporary, { force: true });
  }
}

function commandText(chunks) {
  const bytes = Buffer.concat(chunks);
  return bytes.toString(bytes.includes(0) ? 'utf16le' : 'utf8').replaceAll('\uFEFF', '');
}

export function execute(command, args, { env, signal, timeout = 120_000, input } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });
    const stdout = [];
    const tails = { stdout: { chunks: [], bytes: 0 }, stderr: { chunks: [], bytes: 0 } };
    let stdoutBytes = 0;
    let timedOut = false;
    let spawnError;
    let killTimer;
    const stop = () => {
      child.kill('SIGTERM');
      killTimer ??= setTimeout(() => {
        child.kill('SIGKILL');
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
      }, 5000);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    const keep = (tail, chunk) => {
      tail.chunks.push(chunk);
      tail.bytes += chunk.length;
      while (tail.bytes - tail.chunks[0].length > 128 * 1024) {
        const dropped = tail.chunks.shift().length;
        tail.bytes -= dropped;
        if (dropped % 2) {
          tail.chunks[0] = tail.chunks[0].subarray(1);
          tail.bytes -= 1;
        }
      }
    };
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= 8 * 1024 * 1024) stdout.push(chunk);
      keep(tails.stdout, chunk);
    });
    child.stderr.on('data', (chunk) => keep(tails.stderr, chunk));
    child.on('error', (error) => {
      spawnError = error;
    });
    signal?.addEventListener('abort', stop, { once: true });
    child.stdin.on('error', () => {});
    if (input?.pipe)
      pipeline(input, child.stdin).catch((error) => {
        spawnError = error;
        stop();
      });
    else child.stdin.end(input);
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return reject(new Error('Mute setup was cancelled.'));
      const output = [commandText(tails.stdout.chunks), commandText(tails.stderr.chunks)]
        .map((text) => text.trim())
        .filter(Boolean)
        .join('\n');
      const failure = (message, facts) =>
        Object.assign(new Error(message), facts, {
          details: [spawnError?.stack, output].filter(Boolean).join('\n'),
        });
      if (timedOut)
        return reject(
          failure('Mute runtime setup took too long. Please retry.', { name: 'TimeoutError' }),
        );
      if (spawnError)
        return reject(
          failure(`Mute could not launch its bundled runtime (${spawnError.code || 'unknown'}).`, {
            errno: spawnError.code,
          }),
        );
      if (code !== 0) {
        const detail = output.replace(/\s+/g, ' ');
        return reject(
          failure(
            `Mute runtime command failed (${code})${
              detail ? `: ${detail.length > 300 ? '…' : ''}${detail.slice(-300)}` : '.'
            }`,
            { exitCode: code },
          ),
        );
      }
      if (stdoutBytes > 8 * 1024 * 1024)
        return reject(failure('Mute runtime command produced too much output.'));
      resolveRun(commandText(stdout).trim());
    });
  });
}

export async function availablePort() {
  const server = createServer();
  await new Promise((resolvePort, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePort);
  });
  const port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

export async function waitFor(operation, { signal, attempts = 240, interval = 250 } = {}) {
  let failure;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (error.code === 'MUTE_CONTAINER_STOPPED') throw error;
      failure = error;
    }
    await delay(interval, undefined, { signal });
  }
  throw failure;
}

async function prepare(options, onComputerStart, progress = {}) {
  if (process.platform === 'win32' && process.arch === 'x64') {
    const { prepareWindowsRuntime } = await import('./windows.mjs');
    return prepareWindowsRuntime(options, onComputerStart);
  }
  if (!['darwin', 'linux'].includes(process.platform) || !['arm64', 'x64'].includes(process.arch))
    throw new Error('This Mute build requires a Mac or a 64-bit Linux computer.');
  progress.step = 'check';
  if (process.platform === 'linux')
    await access('/dev/kvm', constants.R_OK | constants.W_OK).catch(() => {
      throw Object.assign(
        new Error(
          'Mute needs hardware virtualization for its private computer. Turn on virtualization in your firmware settings and make sure you can use /dev/kvm.',
        ),
        { code: 'MUTE_KVM_UNAVAILABLE' },
      );
    });
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  const onStatus = options.onStatus || options.onProgress || (() => {});
  const signal = options.signal;
  progress.step = 'assets';
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true, mode: 0o700 });
  const runtimeAssets = await openRuntimeAssets({
    resourcesPath,
    onStatus,
    signal,
    fetch: options.fetch,
    resolveDownloadUrl: options.resolveDownloadUrl,
  });
  let downloading = runtimeAssets.paths.length > 0;
  let waiting;
  const status = (phase, message, stage = 'computer') => {
    if (stage !== 'computer') progress.step = stage;
    const value = { phase, message, stage };
    if (downloading) waiting = value;
    else onStatus(value);
  };
  runtimeAssets.done.then(
    () => {
      downloading = false;
      if (waiting) onStatus(waiting);
    },
    () => {},
  );
  const assets = runtimeAssets.root;
  await Promise.all(
    runtimeAssets.paths.filter((path) => !path.startsWith('images/')).map(runtimeAssets.ready),
  );
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  if (
    manifest.version !== 1 ||
    manifest.platform !== `${process.platform}-${process.arch}` ||
    manifest.guest.file !== 'guest.img' ||
    manifest.dockerGuest.file !== 'docker-guest.tar.gz'
  )
    throw new Error('This Mute computer bundle is incompatible.');
  for (const entry of [manifest.guest, manifest.dockerGuest, ...manifest.images]) {
    if (
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !/^(guest\.img|docker-guest\.tar\.gz|images\/(workspace|browser|postgres)\.tar\.zst)$/.test(
        entry.file,
      )
    )
      throw new Error('The Mute computer manifest is invalid.');
  }
  const identity = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
  const limaHome = join(homedir(), '.nod-desktop', identity);
  await mkdir(limaHome, { recursive: true, mode: 0o700 });
  await chmod(limaHome, 0o700);
  const lima = join(assets, 'lima/bin/limactl');
  const docker = join(assets, 'docker-host/docker/docker');
  const path = [
    join(assets, 'lima/bin'),
    ...(process.platform === 'linux' && process.env.FLATPAK_ID ? ['/app/bin'] : []),
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(delimiter);
  const hostEnvironment = {
    PATH: path,
    HOME: homedir(),
    LIMA_HOME: limaHome,
    LIMA_SSH_PORT_FORWARDER: 'true',
    LANG: 'en_US.UTF-8',
  };
  const configPath = join(controlRoot, 'state.json');
  let saved;
  try {
    saved = JSON.parse(await readFile(configPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT')
      throw new Error('The Mute local computer configuration needs recovery.');
    const orphaned = await access(join(limaHome, 'nod/lima.yaml')).then(
      () => true,
      () => false,
    );
    if (orphaned)
      throw new Error(
        'The Mute local computer configuration is missing for an existing private computer.',
      );
  }
  if (
    saved &&
    (saved.version !== 1 ||
      saved.limaHome !== limaHome ||
      !Number.isInteger(saved.port) ||
      saved.port < 1 ||
      saved.port > 65535 ||
      (saved.initializing !== undefined && typeof saved.initializing !== 'boolean') ||
      !/^[a-f0-9]{64}$/.test(saved.password))
  )
    throw new Error('The Mute local computer configuration needs recovery.');
  saved ??= {
    version: 1,
    limaHome,
    port: await availablePort(),
    password: randomBytes(32).toString('hex'),
  };
  saved.stopExecutableSha256 = await retainStopExecutable(lima, controlRoot);
  const saveState = async () => {
    const temporaryState = `${configPath}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporaryState, JSON.stringify(saved), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    await rename(temporaryState, configPath);
  };
  await saveState();
  const vm = 'nod';
  const dockerSocket = join(limaHome, vm, 'sock/docker.sock');
  const dockerConfig = join(controlRoot, 'docker-config');
  await mkdir(dockerConfig, { recursive: true, mode: 0o700 });
  const dockerEnvironment = {
    ...hostEnvironment,
    DOCKER_HOST: `unix://${dockerSocket}`,
    DOCKER_CONFIG: dockerConfig,
  };
  const runDocker = (args, extra = {}) =>
    execute(docker, args, { env: dockerEnvironment, signal, ...extra });
  const runLima = (args, extra = {}) =>
    execute(lima, args, { env: hostEnvironment, signal, ...extra });
  progress.step = 'check';
  let exists = false;
  try {
    await access(join(limaHome, vm, 'lima.yaml'));
    exists = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (
    exists &&
    process.platform === 'linux' &&
    saved.initializing === undefined &&
    (await guestDiskIsEmpty(join(limaHome, vm, 'disk'), signal))
  ) {
    status('preparing', 'Checking your private computer…');
    if ((await runLima(['list', '--format', '{{.Status}}', vm])).trim() !== 'Stopped') {
      await runLima(['stop', '--tty=false', vm], { timeout: 90_000 });
      if ((await runLima(['list', '--format', '{{.Status}}', vm])).trim() !== 'Stopped')
        throw new Error('Mute could not confirm that its empty private computer stopped.');
    }
    if (await guestDiskIsEmpty(join(limaHome, vm, 'disk'), signal)) {
      saved.initializing = true;
      await saveState();
    }
  }
  if (saved.initializing) {
    progress.step = 'create';
    status('preparing', 'Replacing your unfinished private computer…');
    if (exists) await runLima(['delete', '--force', vm], { timeout: 120_000 });
    else await rm(join(limaHome, vm), { recursive: true, force: true });
    exists = false;
  }
  const lowMemory = totalmem() <= 8 * 1024 ** 3;
  if (!exists) {
    if (!saved.initializing) {
      const entries = await readdir(join(limaHome, vm)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      });
      if (entries.length)
        throw new Error('The Mute private computer has files but no Lima configuration.');
      await rmdir(join(limaHome, vm)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    progress.step = 'create';
    status('preparing', 'Preparing your private computer…');
    saved.initializing = true;
    await saveState();
    const config = guestConfiguration({
      assets,
      imageDigest: manifest.guest.sha256,
      port: saved.port,
      memory: lowMemory
        ? '2560MiB'
        : Math.max(3, Math.min(6, Math.floor(totalmem() / 1024 ** 3 / 2))),
      cpus: Math.max(2, Math.min(4, hostCpus().length)),
    });
    const configFile = join(controlRoot, 'computer.yaml');
    await writeFile(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
    await runLima(['create', '--name', vm, '--tty=false', configFile], { timeout: 300_000 });
  } else {
    const vmConfigPath = join(limaHome, vm, 'lima.yaml');
    let config;
    try {
      config = JSON.parse(await readFile(vmConfigPath, 'utf8'));
    } catch {
      throw new Error('The Mute computer configuration needs recovery.');
    }
    if (
      config.mounts?.length !== 1 ||
      config.mounts[0].mountPoint !== '/opt/mute-assets' ||
      config.mounts[0].writable !== false
    )
      throw new Error('The Mute computer has unexpected folder access.');
    const shrinkMemory = lowMemory && ['3GiB', '4GiB'].includes(config.memory);
    if (config.mounts[0].location !== assets || shrinkMemory) {
      const currentStatus = await runLima(['list', '--format', '{{.Status}}', vm]);
      if (currentStatus.trim() !== 'Stopped') {
        progress.step = 'update';
        status('preparing', 'Stopping your local computer for the update…');
        await runLima(['stop', '--tty=false', vm], { timeout: 90_000 });
        signal?.throwIfAborted();
        await waitFor(
          async () => {
            if (
              (await runLima(['list', '--format', '{{.Status}}', vm], { timeout: 5000 })).trim() !==
              'Stopped'
            )
              throw new Error('Mute could not stop its local computer for the update. Try again.');
          },
          { signal, attempts: 3, interval: 250 },
        );
      }
      signal?.throwIfAborted();
      if (shrinkMemory) config.memory = '2560MiB';
      if (config.mounts[0].location !== assets) {
        config.mounts[0].location = assets;
        config.images = [
          {
            location: join(assets, 'guest.img'),
            arch: process.arch === 'x64' ? 'x86_64' : 'aarch64',
            digest: `sha256:${manifest.guest.sha256}`,
          },
        ];
      }
      const temporary = `${vmConfigPath}.${randomBytes(6).toString('hex')}.tmp`;
      await writeFile(temporary, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
      await rename(temporary, vmConfigPath);
    }
  }
  if (process.platform === 'linux') {
    let hasDisk = false;
    for (const name of ['disk', 'diffdisk']) {
      try {
        await lstat(join(limaHome, vm, name));
        hasDisk = true;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (!hasDisk) {
      if (!saved.initializing) {
        saved.initializing = true;
        await saveState();
      }
      await stageGuestImage(
        join(assets, manifest.guest.file),
        join(limaHome, vm, 'image'),
        manifest.guest.sha256,
        signal,
      );
    }
  }
  progress.step = 'start';
  status('starting', 'Starting your private computer…');
  onComputerStart();
  await runLima(['start', '--tty=false', vm], { timeout: 600_000 });
  try {
    await runLima(['shell', vm, 'sudo', 'bash', '-s'], { input: protectGuest });
  } catch (error) {
    signal?.throwIfAborted();
    throw Object.assign(
      new Error('Mute could not apply its container protection. Keep your app data and retry.'),
      { code: 'MUTE_COMPUTER_PROTECTION_FAILED', details: error.details || error.stack },
    );
  }
  let swap = false;
  if (lowMemory)
    try {
      swap = !(await runLima(['shell', vm, 'sudo', 'bash', '-s'], { input: guestSwap })).includes(
        'zram-missing',
      );
    } catch (error) {
      signal?.throwIfAborted();
      throw Object.assign(
        new Error(
          'Mute could not turn on compressed memory in its private computer. Keep your app data and retry.',
        ),
        { code: 'MUTE_COMPUTER_SWAP_FAILED', details: error.details || error.stack },
      );
    }
  if (saved.initializing !== false) {
    signal?.throwIfAborted();
    saved.initializing = false;
    await saveState();
  }
  if (!options.preserveRuntimeCache) await removeUnmountedRuntimes(assets).catch(() => {});
  await waitFor(() => runDocker(['info', '--format', '{{.ServerVersion}}']), { signal });
  const prepareImage = async (name) => {
    /*
     * The same per-name bracket as `loadImage` in the shared region, on the platform that loads the
     * image through lima. Windows has its own below, in windows.mjs.
     */
    const step = createStepper(options.mark);
    step(`prepareImage.${name}`, 'begin');
    try {
      const item = validImage(manifest.images.find((image) => image.name === name));
      let installed = '';
      try {
        installed = await runDocker(['image', 'inspect', '--format', '{{.Id}}', item.reference]);
      } catch {}
      if (installed === item.id) {
        step(`prepareImage.${name}`, 'cached');
        return;
      }
      await runtimeAssets.ready(item.file);
      if ((await fileHash(join(assets, item.file))) !== item.sha256)
        throw new Error('A Mute computer image is damaged. Reinstall this build.');
      await runLima(
        [
          'shell',
          vm,
          'sudo',
          '/usr/local/bin/docker',
          'load',
          '--input',
          `/opt/mute-assets/${item.file}`,
        ],
        { timeout: 600_000 },
      );
      if (
        (await runDocker(['image', 'inspect', '--format', '{{.Id}}', item.reference])) !== item.id
      )
        throw new Error('The loaded Mute image does not match its manifest.');
      step(`prepareImage.${name}`, 'end');
    } catch (error) {
      step(`prepareImage.${name}`, 'error', describeFailure(error));
      throw error;
    }
  };
  return finishRuntime({
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity,
    saved,
    controlRoot,
    docker,
    path,
    dockerEnvironment,
    runDocker,
    runGuest: (input) => runLima(['shell', vm, 'sudo', 'bash', '-s'], { input }),
    signal,
    status,
    prepareImage,
    database: options.database,
    onMoved: options.onMoved,
    runtimeReady: runtimeAssets.done,
    swap,
  });
}

function validImage(item) {
  if (
    !['workspace', 'browser', 'postgres'].includes(item.name) ||
    !/^sha256:[a-f0-9]{64}$/.test(item.id) ||
    !/^images\/(workspace|browser|postgres)\.tar\.zst$/.test(item.file)
  )
    throw new Error('The Mute computer image is invalid.');
  return item;
}

export async function preloadRuntimeImages({ dataRoot, assets, signal }) {
  const root = resolve(dataRoot);
  const identity = createHash('sha256').update(root).digest('hex').slice(0, 12);
  const env = {
    PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
    HOME: homedir(),
    DOCKER_HOST: `unix://${join(homedir(), '.nod-desktop', identity, 'nod/sock/docker.sock')}`,
    DOCKER_CONFIG: join(root, 'desktop-runtime/docker-config'),
  };
  const runDocker = (args, extra = {}) =>
    execute(join(assets, 'docker-host/docker/docker'), args, { env, signal, ...extra });
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  const loaded = [];
  for (const item of manifest.images.map(validImage)) {
    const installed = await runDocker([
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      item.reference,
    ]).catch(() => '');
    if (installed === item.id) continue;
    if ((await assetHash(join(assets, item.file), signal)) !== item.sha256)
      throw new Error('A Mute computer image is damaged. Reinstall this build.');
    await runDocker(['load', '--input', join(assets, item.file)], { timeout: 600_000 });
    loaded.push(item.name);
  }
  return loaded;
}

async function removeUnmountedRuntimes(assets) {
  const homes = join(homedir(), '.nod-desktop');
  const keep = [];
  for (const name of await readdir(homes)) {
    const config = await readFile(join(homes, name, 'nod/lima.yaml'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (config) keep.push(...JSON.parse(config).mounts.map((mount) => mount.location));
  }
  await removeUnusedRuntimes({ current: assets, keep });
}

export async function removeStaleImages(runDocker, runGuest, manifest) {
  const keep = new Set(manifest.images.map((item) => item.id));
  const images = new Set(
    (await runDocker(['image', 'ls', '--quiet', '--no-trunc'])).split('\n').filter(Boolean),
  );
  const stale = [...images].filter((id) => !keep.has(id));
  for (const id of stale) await runDocker(['image', 'rm', id]).catch(() => {});
  if (stale.length) await runGuest('fstrim / || true\n').catch(() => {});
  return stale;
}

export async function ensureNetwork(runDocker, { name, subnet, bridge }) {
  let inspected = await runDocker(['network', 'inspect', name]).catch(() => undefined);
  if (!inspected) {
    await runDocker([
      'network',
      'create',
      '--driver',
      'bridge',
      '--subnet',
      subnet,
      '--opt',
      `com.docker.network.bridge.name=${bridge}`,
      '--opt',
      'com.docker.network.bridge.enable_icc=false',
      name,
    ]);
    inspected = await runDocker(['network', 'inspect', name]);
  }
  const [network] = JSON.parse(inspected);
  if (
    network?.Driver !== 'bridge' ||
    network.Scope !== 'local' ||
    network.EnableIPv6 !== false ||
    network.Internal !== false ||
    network.IPAM?.Config?.length !== 1 ||
    network.IPAM.Config[0].Subnet !== subnet ||
    network.Options?.['com.docker.network.bridge.name'] !== bridge ||
    network.Options?.['com.docker.network.bridge.enable_icc'] !== 'false'
  )
    throw new Error('The Mute computer network has unexpected isolation settings.');
}

export async function replaceContainer(
  runDocker,
  name,
  imageId,
  args,
  { command = [], reuse, remember = false, ...extra } = {},
) {
  const configuration = createHash('sha256')
    .update(JSON.stringify([imageId, args, command, extra.env]))
    .digest('hex');
  const identity = (value) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          value.Id,
          value.Image,
          value.Config,
          value.HostConfig,
          value.Mounts,
          value.NetworkSettings,
        ]),
      )
      .digest('hex');
  const inspected = await runDocker(['container', 'inspect', name]).catch(() => undefined);
  if (inspected) {
    const [current] = JSON.parse(inspected);
    if (current?.Config?.Labels?.['dev.mute.desktop.experiment'] !== 'true')
      throw new Error('The Mute container identity changed.');
    for (let index = 0; index < args.length; index++) {
      if (args[index] !== '--volume') continue;
      const [volume, destination] = args[++index].split(':');
      if (
        !current.Mounts?.some(
          (mount) =>
            mount.Type === 'volume' && mount.Name === volume && mount.Destination === destination,
        )
      )
        throw new Error('The Mute container storage needs recovery.');
    }
    if (
      reuse?.configuration === configuration &&
      current.State?.Running === true &&
      current.Image === imageId &&
      identity(current) === reuse.identity
    )
      return reuse;
    await runDocker(['stop', '--time', '20', name]);
    await runDocker(['rm', name]);
  }
  await runDocker(
    [
      'run',
      '-d',
      '--name',
      name,
      '--label',
      'dev.mute.desktop.experiment=true',
      ...args,
      imageId,
      ...command,
    ],
    extra,
  );
  if (remember) {
    const [current] = JSON.parse(await runDocker(['container', 'inspect', name]));
    return { configuration, identity: identity(current) };
  }
}

// The three networks the computer runs its containers on. The creation loop and every --network
// argument read them from here, because they did not: the loop created nod-<role>-<id> while all
// three containers asked for mute-<role>-<id>, and a machine that already had the mute- network from
// an older build hid it. The only machine that failed was a clean one, which is the shape of bug
// that reaches a person and never reaches CI.
export function computerNetworks(identity) {
  return {
    control: `mute-control-${identity}`,
    workspace: `mute-workspace-${identity}`,
    browser: `mute-browser-${identity}`,
  };
}

// The workspace container's own budget, and the same numbers the engine gives a task container, so
// a task on the desktop never claims more memory or CPU than the workspace it replaces.
export function workspaceBudget(memoryBytes = totalmem()) {
  const lowMemory = memoryBytes <= 8 * 1024 ** 3;
  return { memory: lowMemory ? '1g' : '2g', cpus: '2' };
}

// The networks a build before the rename created: the same three names under the old prefix. They
// hold the subnets the new networks need, so docker refuses to create mute-<role>-<id> while one of
// these is still around ("Pool overlaps with other one on this address space"). The cleanup runs
// before the creation for that reason. A removal that fails because a container from that build is
// still on the network is ignored: that container goes on the next start, and the network with it.
export function legacyComputerNetworks(identity) {
  const networks = computerNetworks(identity);
  return Object.fromEntries(
    Object.entries(networks).map(([role, name]) => [role, name.replace(/^mute-/, 'nod-')]),
  );
}

export function computerNames(dataRoot) {
  const root = resolve(dataRoot);
  const identity = createHash('sha256')
    .update(process.platform === 'win32' ? root.toLowerCase() : root)
    .digest('hex')
    .slice(0, 12);
  return {
    workspace: `mute-workspace-${identity}`,
    browser: `mute-browser-${identity}`,
    postgres: `nod-postgres-${identity}`,
  };
}

// The volume the saved database lives on, named from the container name rather than rebuilt, so the
// two cannot drift: a mismatch here mounts an empty volume and Mute opens on a fresh database with
// no error.
export function postgresVolumeSource(names) {
  return `${names.postgres}:/var/lib/postgresql/data`;
}

// The postgres container's own arguments, so a test can read the volume source this call actually
// mounts rather than a copy of it.
export function postgresContainerArgs({ names, identity, port, lowMemory }) {
  return [
    '--network',
    computerNetworks(identity).control,
    '--publish',
    `127.0.0.1:${process.platform === 'win32' ? port : 54329}:5432`,
    '--memory',
    lowMemory ? '256m' : '512m',
    '--cpus',
    '1',
    '--env',
    'POSTGRES_USER=nod',
    '--env',
    'POSTGRES_DB=nod',
    '--env',
    'POSTGRES_PASSWORD',
    '--volume',
    postgresVolumeSource(names),
  ];
}

async function moveComputerDatabase({
  database,
  names,
  identity,
  saved,
  dockerEnvironment,
  runDocker,
  image,
  images,
  signal,
  status,
  lowMemory,
}) {
  status('starting', 'Opening your saved data…', 'storage');
  await images.postgres;
  const port = process.platform === 'win32' ? await availablePort() : saved.port;
  await replaceContainer(
    runDocker,
    names.postgres,
    image('postgres'),
    postgresContainerArgs({ names, identity, port, lowMemory }),
    { env: { ...dockerEnvironment, POSTGRES_PASSWORD: saved.password } },
  );
  const source = `postgresql://nod:${saved.password}@127.0.0.1:${port}/nod`;
  try {
    await waitFor(
      () =>
        runDocker([
          'exec',
          names.postgres,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'nod',
          '-d',
          'nod',
        ]),
      { signal },
    );
    const { default: pg } = await import('pg');
    await waitFor(
      async () => {
        const client = new pg.Client({ connectionString: source, connectionTimeoutMillis: 5000 });
        try {
          await client.connect();
        } finally {
          await client.end().catch(() => {});
        }
      },
      { signal, attempts: 30, interval: 1000 },
    );
    status('starting', 'Moving your saved data to this computer…', 'storage');
    await moveDatabase({
      source,
      target: database.url,
      signal,
      space: database.ensureSpace,
      schema: (section) =>
        runDocker(
          [
            'exec',
            names.postgres,
            'pg_dump',
            '--username',
            'nod',
            '--dbname',
            'nod',
            '--no-owner',
            '--no-privileges',
            `--section=${section}`,
          ],
          { timeout: 300_000 },
        ),
    });
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause.code === 'MUTE_DATABASE_STORAGE_FULL') throw cause;
    throw Object.assign(
      new Error(
        'Mute could not move your saved data out of its private computer. Your data is unchanged. Select Try again.',
      ),
      {
        code: 'MUTE_DATABASE_MOVE_FAILED',
        details: [cause.code, cause.stack || cause.message, cause.details]
          .filter(Boolean)
          .join('\n')
          .replaceAll(saved.password, '[redacted]')
          .replaceAll(database.password, '[redacted]'),
      },
    );
  }
  await database.moved();
}

export async function finishRuntime({
  dataRoot,
  resourcesPath,
  assets,
  manifest,
  identity,
  saved,
  controlRoot,
  docker,
  path,
  dockerEnvironment,
  runDocker,
  runGuest,
  signal,
  status: reportStatus,
  prepareImage,
  database,
  onMoved,
  runtimeReady,
  mark,
  memoryBytes = totalmem(),
  swap = false,
}) {
  const lowMemory = memoryBytes <= 8 * 1024 ** 3;
  const budget = workspaceBudget(memoryBytes);
  /*
   * The region this instruments is the one between `Local runtime prepared.` and the browser step,
   * which on the 31 December run held 55.4 seconds of blocks with no line of any kind in it. Every
   * mark below is written before the call it names, so a call that never returns leaves a `begin`
   * with no `end` and names itself.
   */
  const step = createStepper(mark);
  /*
   * The app's own sentence, marked where the callback runs rather than where the line reached the
   * disk: the far edge of the gap has to be timestamped by the callback, or the gap is measured
   * against the instrument's own lag.
   */
  const status = (phase, message, stage) => {
    step('status', 'entry', `stage=${stage ?? 'none'} message=${JSON.stringify(message)}`);
    reportStatus(phase, message, stage);
  };
  /*
   * The heartbeat, and it comes before the marks because it decides what they mean.
   *
   * A call that holds the loop and a loop with nothing to run on look identical in marks that only
   * wrap calls: both leave one long `ms=` on a single edge. The beat separates them. A loop that is
   * free keeps landing its beat on time while an await takes a minute, and the delay is I/O - 2.76 GB
   * of image going through the threadpool in this process, which is fixed by moving the work off the
   * main process. A beat that arrives late by the length of the block says the loop was held, and
   * then the mark with a `begin` and no `end` names the call.
   *
   * `late` is measured against the expected next beat, so a block of 26 seconds reads as a single
   * beat with `late≈26000` and not as a lost interval; `maxLate` in the summary line is the number
   * to read first.
   */
  const beatEvery = 1000;
  let beats = 0;
  let maxLate = 0;
  let expectedBeat = 0;
  let heartbeat;
  const startHeartbeat = () => {
    expectedBeat = Date.now() + beatEvery;
    /*
     * The first beat is written here, not one interval later. A series that begins a second into
     * the region cannot say when the region began, so a reader comparing `maxLate` against the
     * region's length is comparing two windows that do not line up - which is how a 17.1-second
     * block sat inside a series whose worst value was 1,060 ms.
     */
    step('heartbeat', 'beat', 'n=0 late=0');
    heartbeat = setInterval(() => {
      const now = Date.now();
      const late = Math.max(0, now - expectedBeat);
      maxLate = Math.max(maxLate, late);
      expectedBeat = now + beatEvery;
      beats += 1;
      step('heartbeat', 'beat', `n=${beats} late=${late}`);
    }, beatEvery);
    heartbeat.unref?.();
  };
  const stopHeartbeat = () => {
    if (!heartbeat) return;
    clearInterval(heartbeat);
    heartbeat = undefined;
    step('heartbeat', 'summary', `beats=${beats} maxLate=${maxLate}`);
  };
  /*
   * The beats start here, at the top of the region, and not where the containers do.
   *
   * On the 31 December run they started after `onRuntime` had already returned, so `maxLate` came
   * back 1,060 ms for a region that contained a 17.1-second block: the beats began after the thing
   * they were built to measure. Read alone, that number says "no starvation, nothing to fix". A
   * series that starts before the region shows the block as one long gap between two beats, which
   * is the reading that cannot be mistaken for calm.
   */
  startHeartbeat();
  status('starting', 'Preparing secure storage and tools…', 'storage');
  const images = {};
  const loadImage = (name) => {
    /*
     * The per-name mark comes first because this is the only thing in the region that can block the
     * loop rather than wait on it: the awaits around it are docker children, and waiting on a child
     * cannot produce a gap. If a `begin` here has no `end` and the blocks sit inside it, the reader
     * is the image load.
     */
    step(`image.${name}`, 'begin');
    images[name] = Promise.resolve().then(() => prepareImage?.(name));
    images[name].then(
      () => step(`image.${name}`, 'end'),
      (error) => step(`image.${name}`, 'error', describeFailure(error)),
    );
    images[name].catch(() => {});
  };
  const moving = database?.pendingMove === true;
  if (moving) loadImage('postgres');
  const names = computerNames(dataRoot);
  const networks = computerNetworks(identity);
  const legacy = legacyComputerNetworks(identity);
  // A container from a build before the rename still holds an endpoint on a legacy network, and a
  // stopped container keeps its endpoint: quitting stops the containers and leaves them attached.
  // Removing the network first fails, and the create below then fails on the subnet the old network
  // still holds, before the replaceContainer calls that would have removed these containers are
  // reached. So the containers go first. The pre-rename build named its workspace and browser
  // containers after the networks, and kept the postgres container name, so this list is both sets.
  for (const name of new Set([...Object.values(names), legacy.workspace, legacy.browser]))
    await runDocker(['rm', '--force', name]).catch(() => {});
  for (const name of Object.values(legacy))
    await runDocker(['network', 'rm', name]).catch(() => {});
  for (const [role, subnet, bridge] of [
    ['control', '172.31.80.0/24', 'mute-control'],
    ['workspace', '172.31.81.0/24', 'mute-workspace'],
    ['browser', '172.31.82.0/24', 'mute-browser'],
  ]) {
    await ensureNetwork(runDocker, { name: networks[role], subnet, bridge });
  }
  await runGuest(protectNetworks);
  const volumes = {
    browser: `mute-browser-${identity}`,
    workspace: `mute-workspace-${identity}`,
    tools: `nod-tools-${identity}`,
  };
  for (const volume of Object.values(volumes)) await runDocker(['volume', 'create', volume]);
  const image = (name) => manifest.images.find((item) => item.name === name).id;
  if (moving) {
    await moveComputerDatabase({
      database,
      names,
      identity,
      saved,
      dockerEnvironment,
      runDocker,
      image,
      images,
      signal,
      status,
      lowMemory,
    });
    await onMoved?.();
  }
  await runDocker(['rm', '--force', names.postgres]).catch(() => {});
  loadImage('workspace');
  loadImage('browser');
  const wrapperRoot = join(controlRoot, 'bin');
  if (process.platform !== 'win32') {
    await mkdir(wrapperRoot, { recursive: true, mode: 0o700 });
    await writeFile(
      join(wrapperRoot, 'docker'),
      `#!/bin/sh
set -eu
docker=${shellQuote(docker)}
if [ "\${1-}" = exec ]; then
  previous=''
  directory=''
  target=''
  for argument in "$@"; do
    if [ "$previous" = --workdir ]; then directory="$argument"; elif [ -n "$directory" ] && [ -z "$target" ]; then target="$argument"; fi
    previous="$argument"
  done
  if [ "$target" = ${shellQuote(names.workspace)} ]; then
    case "$directory" in
      /workspace/*)
        identity="\${directory#/workspace/}"
        case "$identity" in *[!0-9a-zA-Z_-]*|'') exit 64 ;; esac
        [ "\${#identity}" -le 100 ] || exit 64
        "$docker" exec --user node --workdir /workspace "$target" mkdir -p -- "$directory" >/dev/null
        ;;
    esac
  fi
fi
exec "$docker" "$@"
`,
      { mode: 0o700 },
    );
  }
  const runtime = {
    environment: {
      PATH:
        process.platform === 'win32'
          ? path
          : [wrapperRoot, join(assets, 'docker-host/docker'), path].join(delimiter),
      ...(process.platform === 'win32'
        ? {
            MUTE_WSL_DISTRIBUTION: dockerEnvironment.MUTE_WSL_DISTRIBUTION,
            TEMP: dockerEnvironment.TEMP,
            TMP: dockerEnvironment.TMP,
          }
        : {}),
      DOCKER_HOST: dockerEnvironment.DOCKER_HOST,
      DOCKER_CONFIG: dockerEnvironment.DOCKER_CONFIG,
      DOCKER_CONTEXT: '',
      MUTE_WORKSPACE_MEMORY: budget.memory,
      MUTE_WORKSPACE_CPUS: budget.cpus,
    },
    close: () => stopRuntime({ dataRoot, resourcesPath }),
  };
  signal?.throwIfAborted();
  const startContainers = async () => {
    status('starting', 'Preparing your workspace…', 'workspace');
    step('images.workspace', 'begin');
    await images.workspace;
    step('images.workspace', 'end');
    step('container.workspace', 'begin');
    await replaceContainer(
      runDocker,
      names.workspace,
      image('workspace'),
      [
        '--restart',
        'unless-stopped',
        '--network',
        networks.workspace,
        '--init',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '--pids-limit',
        '1024',
        '--memory',
        budget.memory,
        ...(lowMemory ? ['--memory-swap', '2g'] : []),
        '--cpus',
        budget.cpus,
        '--volume',
        `${volumes.workspace}:/workspace`,
        '--volume',
        `${volumes.tools}:/home/node`,
        '--entrypoint',
        '/usr/bin/sleep',
      ],
      { command: ['infinity'] },
    );
    step('container.workspace', 'end');
    status('starting', 'Preparing your browser…', 'browser');
    step('images.browser', 'begin');
    await images.browser;
    step('images.browser', 'end');
    step('container.browser', 'begin');
    await replaceContainer(runDocker, names.browser, image('browser'), [
      '--restart',
      'unless-stopped',
      '--network',
      networks.browser,
      '--init',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--read-only',
      '--pids-limit',
      '768',
      '--memory',
      lowMemory ? (swap ? '1536m' : '1g') : '2g',
      ...(lowMemory && swap ? ['--memory-swap', '3g'] : []),
      '--cpus',
      '2',
      '--shm-size',
      '256m',
      '--tmpfs',
      `/tmp:size=${lowMemory ? '256m' : '1g'}`,
      '--tmpfs',
      '/home/node:uid=1000,gid=1000,mode=700,size=256m',
      '--volume',
      `${volumes.browser}:/data`,
    ]);
    step('container.browser', 'end');
    step('waitForContainers', 'begin');
    await waitFor(
      async () => {
        for (const [name, label] of [
          [names.workspace, 'workspace'],
          [names.browser, 'local browser'],
        ])
          if ((await runDocker(['inspect', '--format', '{{.State.Running}}', name])) !== 'true')
            throw Object.assign(new Error(`Mute’s ${label} stopped during setup. Try again.`), {
              code: 'MUTE_CONTAINER_STOPPED',
            });
        return runDocker([
          'exec',
          names.browser,
          'node',
          '-e',
          'const s=require("node:net").connect("/data/control.sock");s.on("connect",()=>{s.end();process.exit(0)});s.on("error",(e)=>{console.error("The browser did not answer: "+e.message);process.exit(1)})',
        ]);
      },
      { signal },
    );
    step('waitForContainers', 'end');
  };
  // The two container images are 2.76 GB of the 3.01 GB pack, and chat needs none of them: the
  // database is already running. They arrive behind the window, and until they do the computer
  // answers with a sentence rather than a wait (`computerReady` below, and the pending state in
  // src/server/computer-readiness.ts). A real failure here is still a failure, and the caller
  // reports it as one.
  const computerReady = (async () => {
    try {
      step('startContainers', 'begin');
      await startContainers();
      step('startContainers', 'end');
    } catch (error) {
      step('startContainers', 'error', describeFailure(error));
      if (error.code !== 'MUTE_CONTAINER_STOPPED') throw error;
      status('starting', 'Repairing your private computer…', 'workspace');
      await runDocker(['rm', '--force', names.workspace, names.browser]);
      const damaged = new Set(
        (await runDocker(['image', 'ls', '--quiet', '--no-trunc']))
          .split('\n')
          .filter((id) => id && id !== image('postgres')),
      );
      if (damaged.size) await runDocker(['image', 'rm', '--force', ...damaged]);
      loadImage('workspace');
      loadImage('browser');
      step('startContainers', 'begin');
      await startContainers();
      step('startContainers', 'end');
    }
    step('runtimeReady', 'begin');
    await runtimeReady;
    step('runtimeReady', 'end');
    step('removeStaleImages', 'begin');
    await removeStaleImages(runDocker, runGuest, manifest).catch(() => {});
    step('removeStaleImages', 'end');
    stopHeartbeat();
    status('ready', 'Your private computer is ready.', 'ready');
  })();
  computerReady.catch(() => {});
  return { ...runtime, computerReady };
}

export function prepareRuntime(options) {
  const key = resolve(options.dataRoot || options.root);
  if (!preparing.has(key)) {
    let computerMayBeRunning = false;
    const progress = {};
    preparing.set(
      key,
      prepare(
        options,
        () => {
          computerMayBeRunning = true;
        },
        progress,
      )
        .catch(async (error) => {
          if (error && typeof error === 'object') error.step ??= progress.step;
          if (computerMayBeRunning) {
            try {
              await stopRuntime(options);
            } catch (cleanupError) {
              throw Object.assign(
                new AggregateError(
                  [error, cleanupError],
                  `${error.message} ${cleanupError.message}`,
                  { cause: cleanupError },
                ),
                {
                  code: error.code,
                  step: error.step,
                  details: [
                    error.stack || error.message,
                    error.details,
                    cleanupError.stack || cleanupError.message,
                    cleanupError.details,
                  ]
                    .filter(Boolean)
                    .join('\n'),
                },
              );
            }
          }
          throw error;
        })
        .finally(() => preparing.delete(key)),
    );
  }
  return preparing.get(key);
}

export async function stopRuntime(options) {
  await stopComputer(options);
}

export async function removeProfile(options) {
  const dataRoot = resolve(options.dataRoot || options.root);
  if (process.platform === 'win32') {
    const { removeWindowsComputer } = await import('./windows.mjs');
    await removeWindowsComputer(dataRoot);
    return rm(dataRoot, { recursive: true, force: true });
  }
  await rm(dataRoot, { recursive: true, force: true });
  const homes = join(homedir(), '.nod-desktop');
  const limaHome = join(homes, createHash('sha256').update(dataRoot).digest('hex').slice(0, 12));
  const assets = await findRuntimeAssets({
    resourcesPath: resolve(options.resourcesPath || options.resources),
  });
  const exists = await access(join(limaHome, 'nod/lima.yaml')).then(
    () => true,
    () => false,
  );
  if (assets && exists)
    await execute(join(assets, 'lima/bin/limactl'), ['delete', '--force', 'nod'], {
      env: {
        PATH: [join(assets, 'lima/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
        HOME: homedir(),
        LIMA_HOME: limaHome,
      },
      timeout: 120_000,
    });
  await rm(limaHome, { recursive: true, force: true });
  await rmdir(homes).catch(() => {});
}

async function stopComputer(options) {
  if (process.platform === 'win32') {
    const { stopWindowsRuntime } = await import('./windows.mjs');
    return stopWindowsRuntime(options);
  }
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  const identity = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
  const expected = join(homedir(), '.nod-desktop', identity);
  try {
    const exists = await access(join(expected, 'nod/lima.yaml')).then(
      () => true,
      (error) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    let state;
    try {
      state = JSON.parse(await readFile(join(dataRoot, 'desktop-runtime/state.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' && !exists) return;
      throw error;
    }
    if (state.version !== 1 || state.limaHome !== expected)
      throw new Error('The Mute computer identity changed.');
    if (!exists) return;
    let lima = join(dataRoot, 'desktop-runtime/limactl-stop');
    if (
      !/^[a-f0-9]{64}$/.test(state.stopExecutableSha256) ||
      (await fileHash(lima).catch(() => undefined)) !== state.stopExecutableSha256
    ) {
      const assets = await findRuntimeAssets({ resourcesPath });
      if (!assets) throw new Error('Mute could not find its local computer runtime.');
      lima = join(assets, 'lima/bin/limactl');
    }
    const env = {
      PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
      HOME: homedir(),
      LIMA_HOME: expected,
      LIMA_SSH_PORT_FORWARDER: 'true',
    };
    await execute(lima, ['stop', '--tty=false', 'nod'], { env, timeout: 90_000 }).catch(() => {});
    await waitFor(
      async () => {
        const status = await execute(lima, ['list', '--format', '{{.Status}}', 'nod'], {
          env,
          timeout: 5000,
        });
        if (status !== 'Stopped') throw new Error('The Mute computer is still running.');
      },
      { attempts: 3, interval: 250 },
    );
  } catch (cause) {
    throw Object.assign(
      new Error(
        'Mute could not confirm that its private computer stopped. Try again before quitting.',
        { cause },
      ),
      {
        code: 'MUTE_RUNTIME_STOP_FAILED',
        details: [cause.stack || cause.message, cause.details].filter(Boolean).join('\n'),
      },
    );
  }
}
