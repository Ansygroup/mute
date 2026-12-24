// One download, resumable and checked, for a file measured in gigabytes.
//
// The rules are the ones `desktop/runtime/assets.mjs` already applies to the runtime pack, kept in
// This module rather than imported: that file belongs to the desktop runtime and speaks about a
// Release manifest, a cache root and a pack of parts, and the server build does not carry it. The
// Behaviour is the same where it matters: https only, a Range request that resumes a partial file,
// A length that has to match before the bytes are trusted, and a checksum that deletes what it
// Rejects.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';

export interface DownloadJob {
  url: string;
  bytes: number;
  sha256: string;
  /** File name inside the destination directory. */
  file: string;
}

export class LocalModelDownloadError extends Error {
  readonly statusCode = 500;
}

export const gib = (bytes: number) => Math.ceil((bytes / 1024 ** 3) * 10) / 10;

export async function hashFile(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Free bytes on the filesystem that holds `directory`, or undefined when it cannot be read. */
export async function freeBytes(directory: string): Promise<number | undefined> {
  try {
    const { bavail, bsize } = await statfs(directory, { bigint: true });
    return Number(bavail * bsize);
  } catch {
    return undefined;
  }
}

export interface DownloadOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (received: number, total: number) => void;
  /** Bytes that must stay free besides the file itself. The archive is unpacked next to it. */
  reserveBytes?: number;
  freeSpace?: (directory: string) => Promise<number | undefined>;
}

async function existingBytes(path: string): Promise<number> {
  try {
    const found = await stat(path);
    return found.isFile() ? found.size : 0;
  } catch {
    return 0;
  }
}

/**
 * The file at `directory/job.file`, downloaded if it is missing, resumed if it is partial, and
 * refused if what arrives is not the file that was asked for.
 */
export async function downloadVerified(
  job: DownloadJob,
  directory: string,
  options: DownloadOptions = {},
): Promise<string> {
  const request = options.fetch ?? fetch;
  const target = join(directory, job.file);
  const part = `${target}.part`;
  await mkdir(directory, { recursive: true });

  if ((await existingBytes(target)) === job.bytes) {
    if ((await hashFile(target, options.signal)) === job.sha256) return target;
    // A file of the right length that hashes wrong was damaged after it landed, so it is removed
    // Rather than resumed: appending to it would only preserve the damage.
    await rm(target, { force: true });
  } else if (await existingBytes(target)) {
    await rm(target, { force: true });
  }

  // Https only, except on the machine itself: a mirror on loopback is the one address where plain
  // Http cannot be read by anyone in between, and the checksum is checked either way.
  const address = new URL(job.url);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname);
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && loopback))
    throw new LocalModelDownloadError(
      `Mute only downloads its model over https, and ${address.host} is not.`,
    );

  const free = await (options.freeSpace ?? freeBytes)(directory);
  const needed = job.bytes + (options.reserveBytes ?? 0);
  if (free !== undefined && free < needed)
    throw Object.assign(
      new LocalModelDownloadError(
        `Mute needs ${gib(needed)} GB free to download its model and found ${gib(free)} GB. Free ${gib(needed - free)} GB on this computer, then try again.`,
      ),
      { code: 'LOCAL_MODEL_DISK_SPACE' },
    );

  const start = Math.min(await existingBytes(part), job.bytes);
  let response: Response;
  try {
    response = await request(job.url, {
      signal: options.signal,
      headers: {
        accept: 'application/octet-stream',
        ...(start > 0 ? { range: `bytes=${start}-` } : {}),
      },
    });
  } catch (error) {
    throw new LocalModelDownloadError(
      `Mute could not reach the server that hosts its model${start ? `, with ${gib(start)} GB already downloaded` : ''}. Check the connection, then try again; the download resumes where it stopped.`,
    );
  }

  let resumed = response.status === 206;
  if (start > 0 && !resumed) {
    // The server ignored the range and started again. That answer is still usable, but only from
    // The beginning, so the partial file is dropped instead of being appended to.
    await rm(part, { force: true });
  }
  if (response.status === 416) {
    await response.body?.cancel();
    await rm(part, { force: true });
    return downloadVerified(job, directory, options);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new LocalModelDownloadError(
      `Mute could not download its model (HTTP ${response.status}). Check the connection, then try again.`,
    );
  }

  const file = await open(part, resumed ? 'a' : 'w', 0o600);
  let received = resumed ? start : 0;
  options.onProgress?.(received, job.bytes);
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      options.signal?.throwIfAborted();
      await file.write(chunk);
      received += chunk.length;
      if (received > job.bytes) break;
      options.onProgress?.(received, job.bytes);
    }
  } catch (error) {
    // The partial file stays, so the next attempt continues from here rather than from zero.
    throw new LocalModelDownloadError(
      `Mute's model download stopped at ${gib(received)} of ${gib(job.bytes)} GB. Try again and it resumes from there.`,
    );
  } finally {
    await file.close();
  }

  if (received !== job.bytes) {
    throw new LocalModelDownloadError(
      `Mute's model download ended at ${gib(received)} of ${gib(job.bytes)} GB, so it is not the file Mute asked for. Try again and it resumes.`,
    );
  }
  const digest = await hashFile(part, options.signal);
  if (digest !== job.sha256) {
    await rm(part, { force: true });
    throw new LocalModelDownloadError(
      'The model Mute downloaded did not match its checksum, so it was deleted rather than installed. Try again.',
    );
  }
  await rename(part, target);
  return target;
}
