import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  lstat,
  mkdtemp,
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
import { basename, isAbsolute, join, resolve } from 'node:path';
import { assetHash, downloadVerified } from './assets.mjs';
import { expandImage } from './prepare-image-core.mjs';
import { createPrepareLock } from './prepare-lock.mjs';
import { computerNames, execute, finishRuntime } from './index.mjs';
import { startupWslCode } from '../../src/shared/startup-feedback-facts.mjs';
import { WINDOWS_INSTALLER_FILE, WINDOWS_RUNTIME_FILE } from '../../src/shared/windows-release.mjs';

const holders = new Map();
/** The WSL distribution the guest is installed under, derived from the data root the desktop
 * passes. Exported because the first-run capture reads the guest's memory by this name: a second
 * definition of it in a script would drift the moment this one changed. */
export const distributionName = (root) =>
  `nod-${createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 12)}`;
const generatedComputerPath = (path, distribution) =>
  typeof path === 'string' &&
  isAbsolute(path) &&
  resolve(path) === path &&
  new RegExp(`^${distribution}-[a-zA-Z0-9]{6}$`).test(basename(path));
export const windowsPublisher = Object.freeze({
  name: 'n8n GmbH',
  profile: '1.3.6.1.4.1.311.97.516399124.569093350.771684794.174905458',
});

export function windowsEnvironment() {
  const environment = Object.fromEntries(
    [
      'SYSTEMROOT',
      'USERPROFILE',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
      'PSModuleAnalysisCachePath',
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
  );
  if (!environment.SYSTEMROOT) throw new Error('Mute could not find the Windows system folder.');
  environment.PATH = join(environment.SYSTEMROOT, 'System32');
  return environment;
}

export async function protectWindowsProfile(root, resourcesPath) {
  await mkdir(root, { recursive: true });
  if ((await lstat(root)).isSymbolicLink()) throw new Error('The Mute profile cannot be a link.');
  const env = { ...windowsEnvironment(), MUTE_PROFILE_PATH: root };
  await execute(
    join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(resourcesPath, 'desktop/runtime/protect-profile.ps1'),
    ],
    { env },
  );
}

async function readComputerState(path, distribution) {
  let saved;
  try {
    saved = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return;
    throw error;
  }
  if (
    saved?.version === 1 &&
    saved.distribution === distribution &&
    (saved.initializing === undefined || typeof saved.initializing === 'boolean') &&
    (saved.computerPath === undefined ||
      (typeof saved.computerPath === 'string' && isAbsolute(saved.computerPath))) &&
    /^[a-f0-9]{64}$/.test(saved.password)
  )
    return saved;
}

const unrepairableWslCodes = new Set([
  'ERROR_FILE_EXISTS',
  'ERROR_ALREADY_EXISTS',
  'E_ILLEGAL_STATE_CHANGE',
  'E_ACCESSDENIED',
  'ERROR_ACCESS_DENIED',
  'ERROR_DISK_FULL',
  'WSL_E_IMPORT_FAILED',
  '0x80072747',
  '0x800705b4',
]);

async function runWsl(wsl, args, options, source = 'host') {
  try {
    return await execute(wsl, args, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    const wslCode = startupWslCode(error.details?.match(/\bWsl\/(?:\w+\/)*(\w+)\b/)?.[1]);
    if (wslCode) error.wslCode = wslCode;
    if (
      unrepairableWslCodes.has(wslCode) ||
      (source === 'guest'
        ? error.exitCode !== 4294967295
        : source === 'host' && !Number.isInteger(error.exitCode))
    )
      throw error;
    throw Object.assign(
      new Error(
        `Mute could not start WSL 2. Select Install WSL, then restart Windows and open Mute. ${error.message}`,
      ),
      {
        code: 'MUTE_WSL_REQUIRED',
        exitCode: error.exitCode,
        ...(wslCode && { wslCode }),
        details: [error.code, error.stack || error.message, error.details]
          .filter(Boolean)
          .join('\n'),
      },
    );
  }
}

async function distributions(wsl, env, signal) {
  const list = async (...scope) =>
    (await runWsl(wsl, ['--list', '--quiet', ...scope], { env, signal }))
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
  const ready = await list();
  return { ready, registered: [...new Set([...ready, ...(await list('--all'))])] };
}

export async function installWsl({ signal } = {}) {
  const env = windowsEnvironment();
  await execute(
    join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath (Join-Path $env:SYSTEMROOT 'System32/wsl.exe') -ArgumentList '--install','--no-distribution','--web-download' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
    ],
    { env, signal, timeout: 1_200_000 },
  );
}

export async function unsignedWindowsFiles(files, { release = false, signal } = {}) {
  const env = {
    ...windowsEnvironment(),
    MUTE_PUBLISHER: windowsPublisher.name,
    MUTE_PUBLISHER_PROFILE: windowsPublisher.profile,
    MUTE_RELEASE: release ? '1' : '0',
  };
  const unsigned = [];
  for (let index = 0; index < files.length; index += 50) {
    const output = await execute(
      join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; foreach ($file in (ConvertFrom-Json $env:MUTE_SIGNED_FILES)) { $signature = Get-AuthenticodeSignature -LiteralPath $file; $certificate = $signature.SignerCertificate; $valid = $signature.Status -eq 'Valid'; $ours = $valid -and $certificate.GetNameInfo('SimpleName', $false) -eq $env:MUTE_PUBLISHER -and @($certificate.EnhancedKeyUsageList.ObjectId) -contains $env:MUTE_PUBLISHER_PROFILE -and ($env:MUTE_RELEASE -ne '1' -or $signature.TimeStamperCertificate); $windows = $valid -and $env:MUTE_RELEASE -eq '1' -and $signature.SignatureType -eq 'Catalog' -and $certificate.Subject -like '*, O=Microsoft Corporation,*'; if (-not ($ours -or $windows)) { \"$file ($($signature.Status), $($signature.SignatureType), $($certificate.Subject))\" } }",
      ],
      {
        env: { ...env, MUTE_SIGNED_FILES: JSON.stringify(files.slice(index, index + 50)) },
        signal,
        timeout: 300_000,
      },
    );
    unsigned.push(...output.split(/\r?\n/).filter(Boolean));
  }
  return unsigned;
}

/**
 * The runtime as parts, joined and verified.
 *
 * A release can carry the runtime as one file or split into parts, and an updater that only knew the
 * one file asked for an address that answers 404 on every split release - measured on mute-v0.10.31,
 * where `mute-Runtime-win32-x64.tar.gz` 404s and `.part1` answers 200. Each part is checked against
 * its own hash and size from the release, and the joined file is then checked against the manifest's
 * bytes and sha256, so the contract the manifest states is still the one that decides. The parts are
 * removed once the joined file is verified; nothing keeps two copies of a 2 GB runtime.
 */
async function downloadParts(file, target, { signal, fetch, stallTimeout, onProgress }) {
  const pieces = [];
  try {
    for (const [index, part] of file.parts.entries()) {
      const path = join(target, `${file.file}.part${index + 1}`);
      await downloadVerified(part, path, { signal, fetch, stallTimeout });
      pieces.push(path);
    }
    const joined = join(target, file.file);
    await rm(joined, { force: true });
    // The parts are appended in order rather than piped as one stream chain: a chain of three
    // streams is not what pipeline takes, and the order is the whole point of a split file.
    const out = await open(joined, 'w');
    try {
      for (const path of pieces)
        for await (const chunk of createReadStream(path)) await out.write(chunk);
    } finally {
      await out.close();
    }
    const { size } = await stat(joined);
    if (size !== file.bytes) throw new Error('The Mute runtime parts do not add up to the file.');
    if ((await assetHash(joined, signal)) !== file.sha256)
      throw new Error('The Mute runtime download does not match its manifest.');
    onProgress(1);
  } catch (error) {
    await rm(join(target, file.file), { force: true });
    throw error;
  } finally {
    for (const path of pieces) await rm(path, { force: true });
  }
}

export async function stageWindowsUpdate(
  candidate,
  {
    directory,
    resourcesPath,
    signal,
    fetch,
    includeRuntime = true,
    onProgress = () => {},
    unsigned = unsignedWindowsFiles,
    stallTimeout,
  },
) {
  if (
    !/^\d+\.\d+\.\d+$/.test(candidate?.version) ||
    !['unsigned', 'artifact-signing'].includes(candidate?.signing) ||
    candidate.installer?.file !== WINDOWS_INSTALLER_FILE ||
    candidate.runtime?.file !== WINDOWS_RUNTIME_FILE ||
    [candidate.installer, candidate.runtime].some(
      (file) =>
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 1 ||
        file.bytes > 8 * 1024 ** 3 ||
        !/^[a-f0-9]{64}$/.test(file.sha256),
    )
  )
    throw new Error('The Mute update is invalid.');
  const target = join(directory, candidate.version);
  await mkdir(target, { recursive: true });
  for (const name of await readdir(directory))
    if (/^\d+\.\d+\.\d+$/.test(name) && name !== candidate.version)
      await rm(join(directory, name), { recursive: true, force: true });
  const files = [candidate.installer];
  if (includeRuntime) {
    const installed = JSON.parse(
      await readFile(join(resourcesPath, 'windows-runtime/manifest.json'), 'utf8').catch(
        () => '{}',
      ),
    );
    if (installed.guest?.sha256 !== candidate.runtime.sha256) files.unshift(candidate.runtime);
  }
  if (files.length === 1) await rm(join(target, candidate.runtime.file), { force: true });
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let done = 0;
  for (const file of files) {
    if (file.parts?.length) {
      await downloadParts(file, target, {
        signal,
        fetch,
        stallTimeout,
        onProgress: (progress) => onProgress((done + progress * file.bytes) / total),
      });
    } else {
      await downloadVerified(file, join(target, file.file), {
        signal,
        fetch,
        stallTimeout,
        onProgress: (progress) => onProgress((done + progress * file.bytes) / total),
      });
    }
    done += file.bytes;
    onProgress(done / total);
  }
  // A build signed by the publisher must carry that signature, and a build that ships unsigned has
  // none to carry. Requiring one regardless rejected every update this project has ever published:
  // the manifest says `signing.mode: unsigned`, staging deleted the verified installer and threw, so
  // the app offered an update it could never install. What is left for an unsigned build is the
  // sha256 and the size in the manifest, checked against the bytes on disk above, from a manifest
  // that arrived over TLS from the release in the pinned repository. That is what integrity rests
  // on, and it is the whole of it: nothing binds these bytes to a publisher.
  if (candidate.signing === 'artifact-signing') {
    if ((await unsigned([join(target, candidate.installer.file)], { signal })).length) {
      await rm(join(target, candidate.installer.file), { force: true });
      throw new Error(`The Mute update is not signed by ${windowsPublisher.name}.`);
    }
  } else if (candidate.signing !== 'unsigned') {
    await rm(join(target, candidate.installer.file), { force: true });
    throw new Error('The Mute update does not say how it is signed.');
  }
  return target;
}

// Two strings for two readers. The owner needs the step and a short reason; the log needs everything,
// because a line like "ip6tables: No chain/target/match by that name" is perfect evidence and useless
// advice. The step's own words go to both, trimmed for the screen and whole in the diagnostic that
// main.mjs writes.
export function failureMessage(step, error) {
  const reason = String(error?.details ?? error?.message ?? '')
    .split('\n')[0]
    .trim();
  const trimmed = reason.length > 160 ? `${reason.slice(0, 157)}…` : reason;
  return `Mute could not finish preparing its computer (step: ${step}).${trimmed ? ` ${trimmed}` : ''}`;
}

export async function prepareWindowsRuntime(options, onComputerStart) {
  const progress = { step: 'wsl' };
  try {
    return await prepareWindows(options, onComputerStart, progress);
  } catch (error) {
    const step = error.step ?? progress.step;
    // The screen was only ever told about progress, so a failure left the last line standing for the
    // whole budget: "Preparing secure storage and tools…" forever, with the reason in a log nobody
    // reads. The failure goes through the same channel now, naming the step that failed.
    options?.onStatus?.({
      phase: 'error',
      stage: step,
      message: failureMessage(step, error),
      failure: { message: String(error?.message ?? ''), details: error?.details },
    });
    throw Object.assign(error, { step });
  }
}

async function prepareWindows(options, onComputerStart, progress) {
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  const signal = options.signal;
  const onStatus = options.onStatus || options.onProgress || (() => {});
  const status = (value) => onStatus({ stage: 'computer', ...value });
  const hostEnvironment = windowsEnvironment();
  const wsl = join(hostEnvironment.SYSTEMROOT, 'System32/wsl.exe');
  const host = (args, extra) => runWsl(wsl, args, { env: hostEnvironment, signal, ...extra });
  await runWsl(wsl, ['--status'], { env: hostEnvironment, signal, timeout: 15_000 }, 'probe');
  progress.step = 'profile';
  await protectWindowsProfile(dataRoot, resourcesPath);
  progress.step = 'assets';
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true });
  const assets = join(resourcesPath, 'windows-runtime');
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  if (
    manifest.version !== 1 ||
    manifest.platform !== 'win32-x64' ||
    !/^[a-f0-9]{64}$/.test(manifest.guest?.sha256) ||
    manifest.guest.file !== 'guest.tar.gz' ||
    !Number.isSafeInteger(manifest.guest.bytes) ||
    manifest.guest.bytes < 1 ||
    manifest.guest.bytes > 8 * 1024 ** 3 ||
    !Number.isSafeInteger(manifest.guest.expandedBytes) ||
    manifest.guest.expandedBytes < manifest.guest.bytes ||
    manifest.guest.expandedBytes > 12 * 1024 ** 3 ||
    !Array.isArray(manifest.images) ||
    manifest.images.length !== 3 ||
    new Set(manifest.images.map((image) => image.name)).size !== 3 ||
    manifest.images.some(
      (image) =>
        !['workspace', 'browser', 'postgres'].includes(image.name) ||
        !/^sha256:[a-f0-9]{64}$/.test(image.id) ||
        !Number.isSafeInteger(image.size) ||
        image.size < 1 ||
        image.size > 24 * 1024 ** 3,
    )
  )
    throw new Error('The Windows runtime is incompatible. Reinstall Mute.');
  if (
    manifest.transport?.file !== 'bin/docker.exe' ||
    !/^[a-f0-9]{64}$/.test(manifest.transport.sha256)
  )
    throw new Error('The Windows transport manifest is invalid.');
  const transportHash = createHash('sha256');
  for await (const bytes of createReadStream(join(assets, manifest.transport.file), { signal }))
    transportHash.update(bytes);
  if (transportHash.digest('hex') !== manifest.transport.sha256)
    throw new Error('The Windows transport failed its integrity check.');
  const distribution = distributionName(dataRoot);
  const configPath = join(controlRoot, 'state.json');
  let saved = await readComputerState(configPath, distribution);
  progress.step = 'wsl';
  const { ready, registered } = await distributions(wsl, hostEnvironment, signal);
  const finished = saved !== undefined && saved.initializing !== true;
  let existing = finished && ready.includes(distribution);
  if (registered.includes(distribution) && !existing)
    await host(['--unregister', distribution], { timeout: 300_000 });
  else if (finished && !existing)
    existing = await execute(
      wsl,
      [
        '--import-in-place',
        distribution,
        join(saved.computerPath ?? join(controlRoot, 'wsl'), 'ext4.vhdx'),
      ],
      { env: hostEnvironment, signal, timeout: 300_000 },
    ).then(
      () => true,
      (error) => {
        signal?.throwIfAborted();
        status({
          phase: 'installing',
          message: `Mute could not reopen its private computer, so it is setting up a new one. The old disk was kept. ${error.message}`,
        });
        return false;
      },
    );
  if (saved?.initializing === true && generatedComputerPath(saved.computerPath, distribution))
    await rm(saved.computerPath, { recursive: true, force: true });
  progress.step = 'assets';
  saved ??= {
    version: 1,
    distribution,
    password: randomBytes(32).toString('hex'),
    guest: manifest.guest.sha256,
  };
  saved.initializing = !existing;
  const computerPath = existing
    ? saved.computerPath
    : options.computerDirectory
      ? resolve(options.computerDirectory)
      : controlRoot;
  const guestArgs = ['--distribution', distribution, '--user', 'root', '--exec'];
  const guest = (command, extra) =>
    runWsl(wsl, [...guestArgs, ...command], { env: hostEnvironment, signal, ...extra }, 'guest');
  const temporaryState = `${configPath}.${randomBytes(6).toString('hex')}.tmp`;
  const save = async () => {
    await writeFile(temporaryState, JSON.stringify(saved), { flag: 'wx' });
    await rename(temporaryState, configPath);
  };
  await save();
  onComputerStart();
  if (!existing || saved.guest !== manifest.guest.sha256) {
    status({ phase: 'installing', message: 'Installing your private computer…' });
    const placed = join(assets, manifest.guest.file);
    const present = await stat(placed).then(
      async (file) =>
        file.size === manifest.guest.bytes &&
        (await assetHash(placed, signal)) === manifest.guest.sha256,
      () => false,
    );
    if (!present) await rm(placed, { force: true });
    const archiveName = `guest-${manifest.guest.sha256.slice(0, 12)}.tar.gz`;
    for (const name of await readdir(controlRoot))
      if (/^guest-[a-f0-9]{12}\.tar\.gz$/.test(name) && name !== archiveName)
        await rm(join(controlRoot, name), { force: true });
    const archive = present ? placed : join(controlRoot, archiveName);
    const partial = present ? 0 : ((await stat(archive).catch(() => undefined))?.size ?? 0);
    const elsewhere = !existing && options.computerDirectory;
    if (elsewhere) await mkdir(computerPath, { recursive: true });
    const free = async (path) => {
      const space = await (options.inspectDisk ?? statfs)(path);
      return {
        bytes: Number(space.bavail) * Number(space.bsize),
        device: space.dev ?? (await stat(path)).dev,
      };
    };
    const computer =
      manifest.guest.expandedBytes +
      manifest.images.reduce((bytes, image) => bytes + image.size, 0);
    const staging =
      manifest.guest.expandedBytes +
      (present ? 0 : Math.max(0, manifest.guest.bytes - partial)) +
      2 * 1024 ** 3;
    const sourceSpace = await free(controlRoot);
    const targetSpace = elsewhere ? await free(computerPath) : sourceSpace;
    const separateDrive = sourceSpace.device !== targetSpace.device;
    if (
      sourceSpace.bytes < staging + (separateDrive ? 0 : computer) ||
      (separateDrive && targetSpace.bytes < computer + 2 * 1024 ** 3)
    )
      throw Object.assign(
        new Error(
          existing
            ? 'Mute needs more free disk space to prepare its private computer. Free space, then select Try again.'
            : 'Mute needs more free disk space to prepare its private computer. Free space, or select Choose folder to keep the private computer on another drive.',
        ),
        existing ? {} : { code: 'MUTE_COMPUTER_STORAGE_FULL' },
      );
    const image = join(controlRoot, 'guest.tar');
    try {
      if (!present) {
        if (!options.resolveDownloadUrl)
          throw new Error(
            `Put ${WINDOWS_RUNTIME_FILE} next to ${WINDOWS_INSTALLER_FILE}, then run the installer again.`,
          );
        const message = 'Downloading your private computer…';
        progress.step = 'download';
        status({ phase: 'downloading', message, progress: 0 });
        await downloadVerified(
          { ...manifest.guest, url: await options.resolveDownloadUrl(manifest, signal) },
          archive,
          {
            signal,
            fetch: options.fetch,
            onProgress: (progress, secondsLeft) =>
              status({ phase: 'downloading', message, progress, secondsLeft }),
          },
        );
        status({ phase: 'installing', message: 'Installing your private computer…' });
      }
      progress.step = 'extract';
      /*
       * The 3 GB gunzip is the work that held the main thread for 22,752 ms on 2027-01-01, inside a
       * 23.0 s gap where the window could not repaint. It runs through `prepareImageFile`, which the
       * desktop passes in as a child process; the default below is the same work in-process, for a
       * host with no `utilityProcess` - a plain Node test, or the Windows check script.
       *
       * And it runs under a lock: two windows preparing the same computer at once doubles the disk,
       * the time, and the chance that one finishes into a half-written image.
       */
      const prepareImageFile =
        options.prepareImageFile ??
        ((job) => expandImage({ ...job, signal: job.signal ?? signal }));
      const lock = createPrepareLock({ path: join(controlRoot, 'prepare.lock') });
      const waiting = 'Mute is already preparing its private computer in another window…';
      let held = await lock.acquire();
      if (!held.acquired) {
        status({ phase: 'installing', message: waiting });
        const deadline = Date.now() + 30 * 60_000;
        while (!held.acquired) {
          if (Date.now() > deadline)
            throw new Error(
              'Mute is still preparing its private computer in another window. Quit that window and try again.',
            );
          await new Promise((accept) => setTimeout(accept, 2_000));
          held = await lock.acquire();
        }
      }
      try {
        await prepareImageFile({
          archive,
          image,
          expandedBytes: manifest.guest.expandedBytes,
          signal,
        });
      } finally {
        await lock.release();
      }
      if (!existing) {
        progress.step = 'import';
        await mkdir(computerPath, { recursive: true });
        saved.initializing = true;
        saved.computerPath = await mkdtemp(join(computerPath, `${distribution}-`));
        if (elsewhere) await protectWindowsProfile(saved.computerPath, resourcesPath);
        await save();
        await host(['--import', distribution, saved.computerPath, image, '--version', '2'], {
          timeout: 1_200_000,
        });
        saved.initializing = false;
      } else {
        progress.step = 'update';
        /*
         * The identity is written by `windows-guest.py` at the top of every `start`, and the script that
         * writes it is the one the tar below installs - so on the first launch after a guest image
         * change the file can legitimately not exist yet. It is absent on a computer whose setup stopped
         * between the import and the first `start` as well, and reading it as "changed" made that
         * computer fail on every launch from then on, with a retry button that could only fail again.
         *
         * An absent file is therefore not a changed computer. `windows-guest.py` refuses a genuinely
         * different identity itself, on the next `start`, from the same constant - so the check stays
         * where the file is written instead of being duplicated here.
         */
        const identity = await guest([
          '/bin/sh',
          '-c',
          'if [ -f /var/lib/mute/identity ]; then /bin/cat /var/lib/mute/identity; fi',
        ]);
        if (identity.trim() && identity.trim() !== distribution.slice(4))
          throw new Error('The Mute computer identity changed.');
        await guest(
          [
            '/bin/tar',
            '-xf',
            '-',
            '-C',
            '/',
            'opt/mute-assets',
            'usr/local/lib/nod/windows-guest.py',
          ],
          { timeout: 900_000, input: createReadStream(image) },
        );
      }
      saved.guest = manifest.guest.sha256;
      await save();
    } finally {
      await rm(image, { force: true });
    }
    await rm(archive, { force: true });
  }
  progress.step = 'start';
  status({ phase: 'starting', message: 'Starting your private computer…' });
  const runGuest = (input) => guest(['/bin/bash', '-s'], { input });
  await guest(['/usr/bin/python3', '/usr/local/lib/nod/windows-guest.py', 'start'], {
    input: JSON.stringify({ identity: distribution.slice(4) }),
    timeout: 900_000,
  });
  if (!holders.has(distribution)) {
    const holder = spawnDistributionHolder(wsl, guestArgs, hostEnvironment);
    holder.on('exit', () => {
      if (holders.get(distribution) === holder) holders.delete(distribution);
    });
    holders.set(distribution, holder);
  }
  const docker = join(assets, 'bin/docker.exe');
  await access(docker);
  const dockerEnvironment = {
    ...hostEnvironment,
    TEMP: join(controlRoot, 'temp'),
    TMP: join(controlRoot, 'temp'),
    MUTE_WSL_DISTRIBUTION: distribution,
    DOCKER_CONFIG: join(controlRoot, 'docker-config'),
    DOCKER_HOST: '',
    DOCKER_CONTEXT: '',
  };
  await mkdir(dockerEnvironment.TEMP, { recursive: true });
  await mkdir(dockerEnvironment.DOCKER_CONFIG, { recursive: true });
  return finishRuntime({
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity: distribution.slice(4),
    saved,
    controlRoot,
    docker,
    path: `${join(assets, 'bin')};${hostEnvironment.PATH}`,
    dockerEnvironment,
    runDocker: (args, extra = {}) =>
      execute(docker, args, { env: dockerEnvironment, signal, ...extra }),
    runGuest,
    signal,
    status: (phase, message, stage) => {
      if (stage) progress.step = stage;
      status({ phase, message, stage });
    },
    prepareImage: async (name) => {
      await guest(['/usr/bin/python3', '/usr/local/lib/nod/windows-guest.py', 'image'], {
        input: JSON.stringify({ identity: distribution.slice(4), name }),
        timeout: 600_000,
      });
    },
    database: options.database,
    onMoved: options.onMoved,
  });
}

export async function stopWindowsRuntime(options) {
  const dataRoot = resolve(options.dataRoot || options.root);
  const distribution = distributionName(dataRoot);
  const env = windowsEnvironment();
  const wsl = join(env.SYSTEMROOT, 'System32/wsl.exe');
  try {
    await stat(join(dataRoot, 'desktop-runtime/state.json'));
    if ((await distributions(wsl, env)).ready.includes(distribution)) {
      await execute(
        wsl,
        [
          '--distribution',
          distribution,
          '--user',
          'root',
          '--exec',
          '/usr/local/bin/docker',
          'stop',
          '--time',
          '20',
          // The names the containers were started under. This list was left on the old prefix and
          // on the distribution suffix, so the graceful stop named containers that never existed
          // and only the WSL terminate ended them.
          ...Object.values(computerNames(dataRoot)),
        ],
        { env, timeout: 90_000 },
      ).catch(() => {});
      await execute(wsl, ['--terminate', distribution], { env, timeout: 90_000 });
    }
    const holder = holders.get(distribution);
    holder?.stdin?.end();
    holder?.kill();
    holders.delete(distribution);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw Object.assign(
      new Error(
        'Mute could not confirm that its private computer stopped. Try again before quitting.',
        { cause: error },
      ),
      { code: 'MUTE_RUNTIME_STOP_FAILED' },
    );
  }
}

export async function removeWindowsComputer(dataRoot) {
  const distribution = distributionName(dataRoot);
  const env = windowsEnvironment();
  const wsl = join(env.SYSTEMROOT, 'System32/wsl.exe');
  const saved = await readComputerState(join(dataRoot, 'desktop-runtime/state.json'), distribution);
  const listed = await distributions(wsl, env);
  if (listed.registered.includes(distribution))
    await execute(wsl, ['--unregister', distribution], { env, timeout: 300_000 });
  if (
    saved?.distribution === distribution &&
    typeof saved.computerPath === 'string' &&
    (basename(saved.computerPath) === distribution ||
      generatedComputerPath(saved.computerPath, distribution))
  )
    await rm(saved.computerPath, { recursive: true, force: true });
}

export function spawnDistributionHolder(wsl, guestArgs, env, spawnFn = spawn) {
  const holder = spawnFn(wsl, [...guestArgs, '/bin/cat'], {
    env,
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true,
  });
  holder.on('error', () => {});
  holder.stdin?.on('error', () => {});
  holder.unref?.();
  return holder;
}
