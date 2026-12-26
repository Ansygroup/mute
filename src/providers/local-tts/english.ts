// The English voice: text to 24 kHz mono audio, in process, on the runtime the
// Listening already uses (sherpa-onnx-node), with no key and no second program.
//
// The voice is VITS trained on LJSpeech: one ONNX model, a token table and a
// Pronunciation lexicon, each pinned by revision, size and checksum. The lexicon is
// A conversion of CMUdict, whose BSD-2 terms travel with it in THIRD-PARTY-NOTICES.md:
// That licence says the contents of the dictionary are source code, so the notice has
// To ship with the data rather than with a program that reads it.

import { createRequire } from 'node:module';
import { join } from 'node:path';
import { SpeechProviderError } from '../../ports/speech.ts';
import { resample, toWav } from './engine.ts';
import { ensureFiles, type ModelFile } from './models.ts';

/** The one rate every voice here speaks at, so a reply can be one file. */
const SAMPLE_RATE = 24_000;

const revision = '7ac337c834f318e45a34037cb3371cc3929187ff';
const origin = `https://huggingface.co/csukuangfj/vits-ljs/resolve/${revision}`;

/**
 * The quantized model, not the 114 MB one: it is a third of the download, it reads back
 * word for word through the recogniser on the same machine, and it costs 2.4x the time
 * (0.75-1.2 s a clause against 0.3-0.6 s on one slow core).
 */
export const ENGLISH_FILES: readonly ModelFile[] = [
  {
    name: 'vits-ljs.int8.onnx',
    url: `${origin}/vits-ljs.int8.onnx`,
    sha256: 'b3aa88de0202a040d7d75bac9dbf1a59d81d60c7369046f32241afa7dec65cc1',
    bytes: 37_423_560,
  },
  {
    name: 'tokens.txt',
    url: `${origin}/tokens.txt`,
    sha256: '5fee2c6b238d712287f2ecb08f34a8a8b413bcb7390862ef6fb6fd6f0f8d3a17',
    bytes: 1_084,
  },
  {
    name: 'lexicon.txt',
    url: `${origin}/lexicon.txt`,
    sha256: 'bdccfc6da71c45c48e2e0056fcf0aab760577c5f959f6c1b5eb3e3e916fd5a0e',
    bytes: 3_708_181,
  },
];

/** What a first use of the English voice downloads. */
export const englishModelBytes = ENGLISH_FILES.reduce((total, file) => total + file.bytes, 0);

/** The English files live beside the Arabic ones, never over them. */
export function englishDirectory(root: string): string {
  return join(root, 'en-us');
}

const arabic = /[\u0600-\u06FF\u0750-\u077F]/g;
const latin = /[A-Za-z]/g;

/**
 * Which voice a piece of a reply belongs to. A Latin word inside an Arabic sentence does
 * not make the sentence English: the voice is chosen by the script that carries it, so a
 * sentence with more Arabic letters than Latin ones stays with the Arabic voice, which
 * already says the Latin word by rewriting it.
 */
export function speaksEnglish(text: string): boolean {
  const arabicLetters = (text.match(arabic) ?? []).length;
  const latinLetters = (text.match(latin) ?? []).length;
  return latinLetters > arabicLetters;
}

export interface EnglishVoice {
  sampleRate: number;
  /** One clause or sentence, as a 24 kHz WAV, in the one format every voice here speaks. */
  say(text: string, signal?: AbortSignal): Promise<Buffer>;
  close(): Promise<void>;
}

export async function loadEnglishVoice(options: {
  directory: string;
  onProgress?: (progress: number) => void;
}): Promise<EnglishVoice> {
  const paths = await ensureFiles(ENGLISH_FILES, options.directory, options.onProgress);
  const require = createRequire(import.meta.url);
  let tts: {
    sampleRate: number;
    generate(request: { text: string; sid: number; speed: number }): {
      samples: ArrayLike<number>;
      sampleRate: number;
    };
  };
  try {
    const { OfflineTts } = require('sherpa-onnx-node') as {
      OfflineTts: {
        createAsync(config: unknown): Promise<typeof tts>;
      };
    };
    tts = await OfflineTts.createAsync({
      model: {
        vits: {
          model: paths.get('vits-ljs.int8.onnx'),
          tokens: paths.get('tokens.txt'),
          lexicon: paths.get('lexicon.txt'),
        },
        numThreads: 1,
        provider: 'cpu',
        debug: 0,
      },
      maxNumSentences: 1,
    });
  } catch (error) {
    // A build without the engine is the one failure worth its own sentence: nothing the
    // Person does can fix it, and "try again" would be a lie.
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'MODULE_NOT_FOUND')
      throw new SpeechProviderError('English speech is not included in this build.');
    throw new SpeechProviderError(
      `English speech could not start.${error instanceof Error ? ` ${error.message.split('\n')[0]}` : ''}`,
    );
  }
  return {
    sampleRate: tts.sampleRate,
    async say(text, signal) {
      signal?.throwIfAborted();
      const audio = tts.generate({ text, sid: 0, speed: 1 });
      signal?.throwIfAborted();
      const samples =
        audio.samples instanceof Float32Array ? audio.samples : Float32Array.from(audio.samples);
      return toWav(resample(samples, audio.sampleRate, SAMPLE_RATE), SAMPLE_RATE);
    },
    async close() {
      // The recogniser's handle is released with the process; there is nothing to stop here.
    },
  };
}
