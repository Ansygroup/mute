// One download, retried once, and a failure that names its own cause. It lives in its own module so
// the behaviour can be watched: prepare-windows-runtime.mjs runs a whole build when it is imported, so
// a helper inside it could only be reasoned about, and a patch that fixes a hidden cause and cannot
// demonstrate it is the shape this repository spent a night removing.
import { createWriteStream } from 'node:fs';
import { rename } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { assetHash } from '../runtime/assets.mjs';

const retryMs = 2_000;

export async function download(url, checksum, target, attempt = 1) {
  const pause = () => new Promise((accept) => setTimeout(accept, retryMs));
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    if (attempt === 1) {
      await pause();
      return download(url, checksum, target, 2);
    }
    throw new Error(
      `The Windows runtime download failed: ${url} could not be reached (${error.message}).`,
    );
  }
  if (!response.ok || response.url.startsWith('https:') === false) {
    // A 5xx or a 429 is the server asking for another go; a 404 is an answer, and retrying it only
    // makes the failure slower to read.
    if (attempt === 1 && (response.status >= 500 || response.status === 429)) {
      await pause();
      return download(url, checksum, target, 2);
    }
    const where = response.url.startsWith('https:')
      ? ''
      : ` and redirected to ${response.url}, which is not https`;
    throw new Error(
      `The Windows runtime download failed: ${url} answered ${response.status} ${response.statusText}${where}.`,
    );
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${target}.tmp`));
  if ((await assetHash(`${target}.tmp`)) !== checksum)
    throw new Error(
      `The Windows runtime download failed its integrity check: ${url} does not match its pinned sha256.`,
    );
  await rename(`${target}.tmp`, target);
  return target;
}
