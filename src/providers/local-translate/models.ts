// The three files the on-device translator needs, pinned by revision and checksum.
//
// The model is Helsinki-NLP/opus-mt-en-ar, converted to ONNX by Xenova at the commit below.
// The quantized files are the ones fetched: 112 MB together instead of 495 MB, and the
// Quantized encoder is the one the 258 ms measurement was taken on.
//
// Nothing here trusts the network: every file is fetched at the revision named below, hashed,
// And compared against the hash recorded here. A mismatch deletes the file and fails loudly,
// Because a quiet fallback to the chain would hide a broken install behind someone's tokens.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureCachedFile, modelDirectories } from '../model-cache.ts';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface ModelFile {
  /** File name inside the cache directory. */
  name: string;
  url: string;
  sha256: string;
  bytes: number;
}

const REVISION = '034a684356c19021a187cda4d7f823298b913921';

const at = (path: string) =>
  `https://huggingface.co/Xenova/opus-mt-en-ar/resolve/${REVISION}/${path}`;

export const MODEL_FILES: ModelFile[] = [
  {
    name: 'encoder.onnx',
    url: at('onnx/encoder_model_quantized.onnx'),
    sha256: '53c354d87ced44b39085fe8a46a25f09ea4578d442dbce9663f3977228f8a04e',
    bytes: 51_773_854,
  },
  {
    name: 'decoder.onnx',
    url: at('onnx/decoder_model_merged_quantized.onnx'),
    sha256: 'c0e553b0c26611780c70417c9b4c1ca7169e9cdb18ba9e649197efb017af9f02',
    bytes: 59_078_120,
  },
  {
    name: 'tokenizer.json',
    url: at('tokenizer.json'),
    sha256: '109bb62e1c598287f5960616c869e15be54785a3c2906903dafe044241d50b61',
    bytes: 6_748_848,
  },
];

export const MODEL_BYTES = MODEL_FILES.reduce((total, file) => total + file.bytes, 0);

export class LocalTranslationModelError extends Error {
  readonly statusCode = 500;
}

/** Rounded to whole megabytes, because the owner reads this in a sentence, not in bytes. */
export const megabytes = (bytes: number): number => Math.round(bytes / 1_000_000);

export function modelDirectory(): string {
  return modelDirectories(process.env.MUTE_LOCAL_TRANSLATE_DIR, ['models', 'local-translate'])
    .directory;
}

/** The pre-rename directory, read only, when the default directory is in use. */
export function legacyModelDirectory(): string | undefined {
  return modelDirectories(process.env.MUTE_LOCAL_TRANSLATE_DIR, ['models', 'local-translate'])
    .legacyDirectory;
}

async function sha256(path: string): Promise<string> {
  const bytes = await readFile(path);
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(file: ModelFile, target: string): Promise<void> {
  const response = await fetch(file.url);
  if (!response.ok || !response.body)
    throw new LocalTranslationModelError(
      `The translation model could not be downloaded (HTTP ${response.status}). It is ${megabytes(file.bytes)} MB and it goes in ${join(target, '..')}: check the connection and try again.`,
    );
  await mkdir(join(target, '..'), { recursive: true });
  const part = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(part));
    const actual = await sha256(part);
    if (actual !== file.sha256)
      throw new LocalTranslationModelError(
        `The translation model download did not match its checksum, so ${file.name} was not installed. It was ${megabytes(file.bytes)} MB from ${file.url}: try again.`,
      );
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

export interface ModelDownloadProgress {
  /** The file being fetched, or the last one fetched. */
  file: string;
  /** Bytes of that file. */
  bytes: number;
  /** Bytes of the whole model, so a first run can say how big it is. */
  total: number;
  /** Files finished so far, and how many there are. */
  done: number;
  files: number;
}

/** Path of every model file, downloading and verifying whatever is missing. */
export async function ensureModels(
  directory = modelDirectory(),
  onProgress?: (progress: ModelDownloadProgress) => void,
  legacyDirectory: string | undefined = directory === modelDirectory()
    ? legacyModelDirectory()
    : undefined,
): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  for (const [index, file] of MODEL_FILES.entries()) {
    const target = join(directory, file.name);
    onProgress?.({
      file: file.name,
      bytes: file.bytes,
      total: MODEL_BYTES,
      done: index,
      files: MODEL_FILES.length,
    });
    // A verified legacy copy is copied across instead of downloaded again; the legacy
    // directory itself is never written to or deleted.
    await ensureCachedFile({
      target,
      legacy: legacyDirectory ? join(legacyDirectory, file.name) : undefined,
      bytes: file.bytes,
      sha256: file.sha256,
      download: (path) => download(file, path),
    });
    paths.set(file.name, target);
    onProgress?.({
      file: file.name,
      bytes: file.bytes,
      total: MODEL_BYTES,
      done: index + 1,
      files: MODEL_FILES.length,
    });
  }
  return paths;
}
