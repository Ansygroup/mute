// Unpacking the model server Mute downloads.
//
// The archive is checked against its sha256 before anything here runs, so its contents are the ones
// The release published. What this module still refuses is an entry that would write outside the
// Directory it was given: a name with `..` in it, an absolute path, or a link. Those are the shapes
// That turn a verified download into a write somewhere else on the computer.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createGunzip } from 'node:zlib';
import type { ServerBuild } from './registry.ts';

export class UnpackError extends Error {
  readonly statusCode = 500;
  /** The spawn's own errno, when there was one: the tar fallback tests it for ENOENT. */
  readonly code?: string;

  constructor(message: string, options?: { code?: string }) {
    super(message);
    this.code = options?.code;
  }
}

/** A ceiling on what one archive may expand to, so a bad header cannot fill the disk. */
const maxExpandedBytes = 2 * 1024 ** 3;

function field(header: Buffer, start: number, length: number): string {
  const slice = header.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

function octal(header: Buffer, start: number, length: number): number {
  const text = field(header, start, length).trim();
  if (!text) return 0;
  const value = Number.parseInt(text, 8);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** A name that stays inside `root`, or undefined when it would not. */
function safeRelative(name: string, root: string, destination: string): string | undefined {
  let relative = name.replace(/\\/g, '/').replace(/\/+$/, '');
  if (root) {
    if (relative === root) return resolve(destination);
    if (!relative.startsWith(`${root}/`)) return undefined;
    relative = relative.slice(root.length + 1);
  }
  if (!relative) return resolve(destination);
  if (relative.startsWith('/') || /^[a-zA-Z]:/.test(relative)) return undefined;
  const parts = relative.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) return undefined;
  const absolute = resolve(destination, ...parts);
  return absolute.startsWith(resolve(destination) + sep) || absolute === resolve(destination)
    ? absolute
    : undefined;
}

async function gunzipAll(path: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  const stream = createGunzip();
  const source = (await readFile(path)) as Buffer;
  stream.end(source);
  for await (const chunk of stream) {
    total += (chunk as Buffer).length;
    if (total > maxExpandedBytes)
      throw new UnpackError(
        'The model server archive expands to more than Mute expects, so it was not installed. Try again.',
      );
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * Entries of a tar archive, in order, with the top directory stripped.
 *
 * Only regular files and directories are written. A link or a device node is refused rather than
 * skipped: a skipped entry is one the next reader assumes is absent, and the server would fail
 * later with a message about a missing library instead of about the archive.
 */
async function unpackTar(archivePath: string, destination: string, root: string) {
  const bytes = await gunzipAll(archivePath);
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = field(header, 0, 100);
    const prefix = field(header, 345, 155);
    const full = prefix ? `${prefix}/${name}` : name;
    const size = octal(header, 124, 12);
    const mode = octal(header, 100, 8);
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.length)
      throw new UnpackError(
        'The model server archive ends in the middle of a file, so it was not installed. Try again.',
      );
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'x' || type === 'g') continue;
    if (type === 'L' || type === 'K')
      throw new UnpackError(
        'The model server archive uses long names this install cannot read, so it was not installed.',
      );
    const target = safeRelative(full, root, destination);
    if (target === undefined)
      throw new UnpackError(
        `The model server archive contains a path outside the folder it belongs in (${full}), so it was not installed.`,
      );
    if (type === '5') {
      if (target) await mkdir(target, { recursive: true });
      continue;
    }
    if (type === '2') {
      // The release's own libraries are relative links to their versioned files, so they are
      // Written, and only where the target is a path inside the same folder: a link that points
      // Out of it is a write somewhere else wearing a file's name.
      const link = field(header, 157, 100);
      const inside =
        link &&
        !link.startsWith('/') &&
        !/^[a-zA-Z]:/.test(link) &&
        resolve(dirname(target), link).startsWith(resolve(destination) + sep);
      if (!target || !inside)
        throw new UnpackError(
          `The model server archive contains a link that points outside the folder it belongs in (${full}), so it was not installed.`,
        );
      await mkdir(dirname(target), { recursive: true });
      await rm(target, { force: true });
      await symlink(link, target);
      continue;
    }
    if (type !== '0')
      throw new UnpackError(
        `The model server archive contains an entry this install does not write (${full}), so it was not installed.`,
      );
    if (!target) continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes.subarray(dataStart, dataEnd), { mode: mode & 0o777 || 0o644 });
  }
}

/**
 * What a person reads when the spawn itself failed.
 *
 * The errno used to be the message: `spawn powershell ENOENT` appeared on the page under a reply,
 * which tells the owner about Node's plumbing and nothing about what to do. A spawn that never
 * started and a spawn that started and failed are different failures and both answer in a sentence
 * now; the errno still travels on `code`, because the tar fallback below reads it.
 */
function spawnFailed(command: string, code?: string): string {
  if (code === 'ENOENT')
    return `The model server could not be opened on this computer: the Windows tool Mute uses for it (${basename(
      command,
    )}) was not found. Install Mute again, or add the model from Settings.`;
  return 'The model server could not be opened on this computer. Try again.';
}

/**
 * Windows' own tools, found the way every other call site in the product finds them: from
 * SYSTEMROOT rather than from PATH.
 *
 * These two spawns were the only ones in the product that trusted PATH, and a child environment
 * without System32 on it failed with `spawn tar ENOENT` and then `spawn powershell ENOENT` in the
 * same call. Both of those binaries live in System32, so that is the environment rather than a
 * binary that moved. SYSTEMROOT unset falls back to the bare name, which is today's behaviour
 * rather than a path built out of `undefined`.
 */
function systemTool(relative: string[], bare: string): string {
  const root = process.env.SYSTEMROOT;
  return root ? join(root, ...relative) : bare;
}

const tarCommand = () => systemTool(['System32', 'tar.exe'], 'tar');
const powershellCommand = () =>
  systemTool(['System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'], 'powershell');

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const errors: Buffer[] = [];
    child.stderr?.on('data', (chunk: Buffer) => errors.push(chunk));
    child.once('error', (error: Error & { code?: string }) =>
      reject(new UnpackError(spawnFailed(command, error.code), { code: error.code })),
    );
    child.once('close', (code) => {
      if (code === 0) return resolveRun();
      const detail = Buffer.concat(errors).toString('utf8').trim().split('\n').pop();
      reject(
        new UnpackError(
          `The model server archive could not be opened on this computer${detail ? `: ${detail}` : ''}. Try again.`,
        ),
      );
    });
  });
}

/**
 * Windows ships the server as a zip, and Windows' own `tar` opens it.
 *
 * It is bsdtar: it reads a zip, it refuses an entry whose name would write outside the folder it was
 * given, and it exits non-zero when it refused or failed. PowerShell's Expand-Archive was here first
 * and reported a failure it could not finish as a success, so an install that wrote nothing arrived
 * at the next check as an archive that did not contain the server. `tar` is preferred for that
 * alone. A machine without it still gets Expand-Archive, and the folder check below is the rule in
 * both cases: a write that did not happen is not a success.
 */
async function unpackZip(archivePath: string, destination: string) {
  if (process.platform !== 'win32')
    throw new UnpackError(
      'A Windows model server build cannot be opened on this computer. Install Mute on Windows to use it.',
    );
  await mkdir(destination, { recursive: true });
  const opened = await run(tarCommand(), ['-x', '-f', archivePath, '-C', destination]).then(
    () => true,
    (error: Error & { code?: string }) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  if (!opened) {
    const script = `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`;
    await run(powershellCommand(), ['-NoProfile', '-NonInteractive', '-Command', script]);
  }
  if (!(await readdir(destination)).length)
    throw new UnpackError(
      `The model server archive was opened on this computer and nothing was written to ${destination}, so it was not installed. Try again.`,
    );
}

/** The archive's contents in `destination`, with the server binary made executable. */
export async function unpackServerArchive(
  archivePath: string,
  destination: string,
  build: ServerBuild,
): Promise<string> {
  if (build.archive.format === 'tar.gz') await unpackTar(archivePath, destination, build.root);
  else await unpackZip(archivePath, destination);
  const binary = await requireBinary(destination, build);
  if (process.platform !== 'win32') await chmod(binary, 0o755).catch(() => {});
  return binary;
}

/**
 * The binary the unpacked folder was supposed to contain, or a sentence naming what is there.
 *
 * Windows starts the server by path, and a launcher whose own libraries are missing fails with
 * ENOENT from `spawn`, which reads as "the file is not there" when the file is there and something
 * beside it is not. Both cases are caught here, where the directory can be named, rather than at the
 * spawn, where all the log holds is a path.
 */
export async function requireBinary(destination: string, build: ServerBuild): Promise<string> {
  const entries = await readdir(destination, { recursive: true }).catch(() => [] as string[]);
  const found = entries.length ? entries.slice(0, 6).join(', ') : 'nothing';
  const binary = join(destination, build.binary);
  if (!existsSync(binary))
    throw new UnpackError(
      `Mute unpacked the model server and ${build.binary} is not in ${destination}. The folder holds ${found}. Try again.`,
    );
  if (build.platform === 'win32' && !entries.some((entry) => entry.toLowerCase().endsWith('.dll')))
    throw new UnpackError(
      `The model server unpacked without the libraries it needs, so this computer cannot start it. Mute found ${found} in ${destination}. Try again.`,
    );
  return binary;
}
