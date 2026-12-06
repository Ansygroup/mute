/**
 * The two model files and the vocabulary the English into Arabic translator needs, pinned by
 * revision and checksum.
 *
 * Nothing here trusts the network: every file is fetched at the revision named below, hashed,
 * and compared against the hash recorded here. A mismatch deletes the file and fails loudly,
 * because a quiet fallback to a paid model would turn a broken install into someone's bill.
 */

import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface ModelFile {
  /** File name inside the cache directory. */
  name: string;
  url: string;
  sha256: string;
  bytes: number;
}

/** Xenova/opus-mt-en-ar at this commit, Apache-2.0. */
const REVISION = '034a684356c19021a187cda4d7f823298b913921';
const base = (path: string) =>
  `https://huggingface.co/Xenova/opus-mt-en-ar/resolve/${REVISION}/${path}`;

export const MODEL_FILES: ModelFile[] = [
  {
    name: 'encoder.onnx',
    url: base('onnx/encoder_model_quantized.onnx'),
    sha256: '53c354d87ced44b39085fe8a46a25f09ea4578d442dbce9663f3977228f8a04e',
    bytes: 51_773_854,
  },
  {
    name: 'decoder.onnx',
    url: base('onnx/decoder_model_quantized.onnx'),
    sha256: '94e6bdf90866151787d014b7b77be0adb0f036418ee04d235ec01238aa8426b9',
    bytes: 58_707_418,
  },
  {
    name: 'tokenizer.json',
    url: base('tokenizer.json'),
    sha256: '109bb62e1c598287f5960616c869e15be54785a3c2906903dafe044241d50b61',
    bytes: 6_748_848,
  },
];

export const MODEL_BYTES = MODEL_FILES.reduce((total, file) => total + file.bytes, 0);

export class LocalTranslationModelError extends Error {
  readonly statusCode = 500;
}

export function modelDirectory(): string {
  const configured = process.env.NOD_LOCAL_TRANSLATE_DIR?.trim();
  if (configured) return configured;
  return join(homedir(), '.nod', 'models', 'local-translate');
}

async function sha256(path: string): Promise<string> {
  const bytes = await readFile(path);
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(file: ModelFile, target: string): Promise<void> {
  const response = await fetch(file.url);
  if (!response.ok || !response.body)
    throw new LocalTranslationModelError(
      `The translation model could not be downloaded (HTTP ${response.status}). Check the connection and try again.`,
    );
  await mkdir(join(target, '..'), { recursive: true });
  const part = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(part));
    const actual = await sha256(part);
    if (actual !== file.sha256)
      throw new LocalTranslationModelError(
        'The translation model download did not match its checksum, so it was not installed. Try again.',
      );
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

/** Path of every model file, downloading and verifying whatever is missing. */
export async function ensureModels(directory = modelDirectory()): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  for (const file of MODEL_FILES) {
    const target = join(directory, file.name);
    if (existsSync(target)) {
      if ((await stat(target)).size !== file.bytes || (await sha256(target)) !== file.sha256)
        await rm(target, { force: true });
    }
    if (!existsSync(target)) await download(file, target);
    paths.set(file.name, target);
  }
  return paths;
}
