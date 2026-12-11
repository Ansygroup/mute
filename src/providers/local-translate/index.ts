// The on-device half of the live translator.
//
// The chain reads Arabic well and the local model reads English well, so the local engine answers
// The direction it was trained for and nothing else: a pair it cannot do is left to the chain
// Rather than answered badly. The model is fetched on first use, verified against its checksum,
// And reported while it downloads, because 112 MB arrives over a minute on a slow line.

import { readFile } from 'node:fs/promises';
import { onnxRuntime } from '../local-tts/runtime.ts';
import { opusMtEnAr, translateLine, type MarianSessions } from './engine.ts';
import {
  MODEL_BYTES,
  ensureModels,
  megabytes,
  modelDirectory,
  type ModelDownloadProgress,
} from './models.ts';
import { createTokenizer } from './tokenizer.ts';

/** What the timing log names as the model that answered. */
export const localTranslationModel = 'opus-mt-en-ar-quantized';

export type LocalTranslationState = 'not_downloaded' | 'downloading' | 'ready' | 'failed';

export interface LocalTranslationStatus {
  state: LocalTranslationState;
  /** Bytes the model takes on disk, so a first run can say how big it is. */
  bytes: number;
  directory: string;
  model: string;
  file?: string;
  done?: number;
  files?: number;
  /** What is missing, in the words the owner needs to fix it. */
  error?: string;
}

export interface LocalTranslation {
  /** Whether this engine was trained for the pair; anything else goes to the chain. */
  supports(from: string, to: string): boolean;
  translate(
    request: { text: string },
    signal?: AbortSignal,
  ): Promise<{
    text: string;
    model: string;
  }>;
  /** Fetches and loads the model, so a session does not spend its first line downloading. */
  warm(): Promise<void>;
  status(): LocalTranslationStatus;
}

export interface LocalTranslationOptions {
  directory?: string;
  onProgress?: (progress: ModelDownloadProgress) => void;
  /** Replaces the real model in tests, so the pipeline runs without 112 MB of weights. */
  load?: () => Promise<MarianSessions>;
}

const base = (tag: string) => tag.trim().toLowerCase().split('-')[0];

export function createLocalTranslation(options: LocalTranslationOptions = {}): LocalTranslation {
  const directory = options.directory ?? modelDirectory();
  const status: LocalTranslationStatus = {
    state: 'not_downloaded',
    bytes: MODEL_BYTES,
    directory,
    model: localTranslationModel,
  };
  let loading: Promise<MarianSessions> | undefined;

  async function load(): Promise<MarianSessions> {
    if (options.load) return options.load();
    const paths = await ensureModels(directory, (progress) => {
      status.state = 'downloading';
      status.file = progress.file;
      status.done = progress.done;
      status.files = progress.files;
      options.onProgress?.(progress);
    });
    const runtime = await onnxRuntime();
    const [encoder, decoder, tokenizerFile] = await Promise.all([
      runtime.InferenceSession.create(paths.get('encoder.onnx') ?? ''),
      runtime.InferenceSession.create(paths.get('decoder.onnx') ?? ''),
      readFile(paths.get('tokenizer.json') ?? '', 'utf8'),
    ]);
    const tokenizer = createTokenizer(JSON.parse(tokenizerFile) as unknown, {
      endId: opusMtEnAr.endId,
    });
    return { runtime, encoder, decoder, tokenizer };
  }

  function sessions(): Promise<MarianSessions> {
    loading ??= load().then(
      (loaded) => {
        status.state = 'ready';
        status.file = undefined;
        status.error = undefined;
        return loaded;
      },
      (error: unknown) => {
        status.state = 'failed';
        status.error = error instanceof Error ? error.message : 'The translation model failed.';
        loading = undefined;
        throw error;
      },
    );
    return loading;
  }

  return {
    supports(from, to) {
      return base(from) === 'en' && base(to) === 'ar';
    },
    async translate(request, signal) {
      if (signal?.aborted) throw new Error('The translation was cancelled.');
      const ready = await sessions();
      if (signal?.aborted) throw new Error('The translation was cancelled.');
      const text = await translateLine(ready, request.text);
      if (!text.trim())
        throw new Error(
          `The on-device translation model (${megabytes(status.bytes)} MB) returned nothing for that line.`,
        );
      return { text, model: localTranslationModel };
    },
    async warm() {
      await sessions();
    },
    status() {
      return { ...status };
    },
  };
}
