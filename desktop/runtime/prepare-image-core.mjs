// The 3 GB of work that must not happen on the thread that draws the window.
//
// On 2027-01-01 a first-run profile showed 22,752 ms of `openFileHandle` inside a single 23.0 s gap,
// all of it on the main process's thread, while the window could not repaint. The work is one
// gunzip of the Windows guest image, and it is here so it can run in a child process and be tested
// without one.
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

/** An image that is the wrong size is not a transport failure: retrying it downloads the same bytes. */
export class ImageSizeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImageSizeError';
    this.retryable = false;
  }
}

/**
 * Expand `archive` into `image`, and say how far it has come.
 *
 * The cap is enforced while the bytes stream rather than after, because the file being defended
 * against is one that decompresses to more than the disk can hold. `report` is called as data
 * arrives; it must not throw, and a caller that wants to stop should pass a signal.
 */
export async function expandImage({ archive, image, expandedBytes, signal, report = () => {} }) {
  if (!Number.isFinite(expandedBytes) || expandedBytes <= 0)
    throw new ImageSizeError('The Windows computer image has no expected size.');
  let expanded = 0;
  const gunzip = createGunzip();
  gunzip.on('data', (bytes) => {
    expanded += bytes.length;
    if (expanded > expandedBytes) {
      gunzip.destroy(new ImageSizeError('The Windows computer image is too large.'));
      return;
    }
    try {
      report({ expanded, of: expandedBytes });
    } catch {
      // A progress sink that throws must not fail the extraction it is reporting on.
    }
  });
  await pipeline(createReadStream(archive), gunzip, createWriteStream(image), { signal });
  if (expanded !== expandedBytes)
    throw new ImageSizeError('The Windows computer image has an unexpected size.');
  return { expanded };
}
