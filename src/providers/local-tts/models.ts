// The two model files the local Arabic voice needs, pinned by revision and
// Checksum.
//
// Nothing here trusts the network: every file is fetched at the revision named
// Below, hashed, and compared against the hash recorded here. A mismatch deletes
// The file and fails loudly, because a quiet fallback to a paid voice would hide
// A broken install behind someone's bill.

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

// The speech model: oddadmix/tiny-voca-arabic at commit a0123ed, Apache-2.0.
const SPEECH_REVISION = 'a0123ed20dacf837d3fbfe686523bf563f4c5d84';
// The diacritizer: ichkil/ichkil at commit 1edfe05, MIT. The model card publishes
// The same hash in its SHA256SUMS file.
const DIACRITIZER_REVISION = '1edfe053344e3829724602420368de57ea07942c';

export const MODEL_FILES: ModelFile[] = [
  {
    name: 'speech.onnx',
    url: `https://huggingface.co/oddadmix/tiny-voca-arabic/resolve/${SPEECH_REVISION}/onnx/model.onnx`,
    sha256: '1eb04ad05ec96808eac3cb761ddb7fc0e17edb636deb3263ccb13d99f725ab8f',
    bytes: 21_364_044,
  },
  {
    name: 'speech.json',
    url: `https://huggingface.co/oddadmix/tiny-voca-arabic/resolve/${SPEECH_REVISION}/onnx/model.json`,
    sha256: 'c00789356049545702f7e42624b1bdef1b105c22c38832eaec364d4d5ea007cc',
    bytes: 808,
  },
  {
    name: 'diacritizer.onnx',
    url: `https://huggingface.co/ichkil/ichkil/resolve/${DIACRITIZER_REVISION}/model.onnx`,
    sha256: '9779e1aca89cebc77a9b92037b7d700c422cdf6c3774d4883f4652f641f3f705',
    bytes: 22_284_311,
  },
  {
    name: 'diacritizer.json',
    url: `https://huggingface.co/ichkil/ichkil/resolve/${DIACRITIZER_REVISION}/config.json`,
    sha256: '3d2621240e612d86cc483edeb84340f681b626b52eb992435e61b43e2b26731d',
    bytes: 1_849,
  },
];

export const MODEL_BYTES = MODEL_FILES.reduce((total, file) => total + file.bytes, 0);

export class LocalVoiceModelError extends Error {
  readonly statusCode = 500;
}

export function modelDirectory(): string {
  return modelDirectories(process.env.MUTE_LOCAL_VOICE_DIR, ['models', 'local-voice']).directory;
}

/** The pre-rename directory, read only, when the default directory is in use. */
export function legacyModelDirectory(): string | undefined {
  return modelDirectories(process.env.MUTE_LOCAL_VOICE_DIR, ['models', 'local-voice'])
    .legacyDirectory;
}

async function sha256(path: string): Promise<string> {
  const bytes = await readFile(path);
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(file: ModelFile, target: string): Promise<void> {
  const response = await fetch(file.url);
  if (!response.ok || !response.body)
    throw new LocalVoiceModelError(
      `The voice model could not be downloaded (HTTP ${response.status}). Check the connection and try again.`,
    );
  await mkdir(join(target, '..'), { recursive: true });
  const part = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(part));
    const actual = await sha256(part);
    if (actual !== file.sha256)
      throw new LocalVoiceModelError(
        'The voice model download did not match its checksum, so it was not installed. Try again.',
      );
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

/** Path of every model file, downloading and verifying whatever is missing. */
export async function ensureModels(
  directory = modelDirectory(),
  onProgress?: (progress: number) => void,
  legacyDirectory: string | undefined = directory === modelDirectory()
    ? legacyModelDirectory()
    : undefined,
): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  for (const [index, file] of MODEL_FILES.entries()) {
    const target = join(directory, file.name);
    // A verified legacy copy is copied across instead of downloaded again; the legacy
    // directory itself is never written to or deleted.
    await ensureCachedFile({
      target,
      legacy: legacyDirectory ? join(legacyDirectory, file.name) : undefined,
      bytes: file.bytes,
      sha256: file.sha256,
      download: (path) => download(file, path),
    });
    onProgress?.((index + 1) / MODEL_FILES.length);
    paths.set(file.name, target);
  }
  return paths;
}
