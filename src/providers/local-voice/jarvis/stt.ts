// Whisper, in-process, quantised, on the CPU. One recogniser stays loaded for the
// Life of the app: the model is paid for once at startup, not once per utterance.
//
// The sherpa-onnx-node package is not a dependency of this repository yet, so it is required, not
// Imported, and the requirement sits inside the constructor: a build without it still
// Type-checks and still loads this module, and the failure names the package in plain
// Words instead of failing at import time.
import { createRequire } from 'node:module';

interface RecognizerStream {
  acceptWaveform: (wave: { samples: Float32Array; sampleRate: number }) => void;
}

interface Recognizer {
  createStream: () => RecognizerStream;
  decode: (stream: RecognizerStream) => void;
  getResult: (stream: RecognizerStream) => { text: string };
}

export interface WhisperOptions {
  encoder: string;
  decoder: string;
  tokens: string;
  language?: string;
  numThreads?: number;
}

export class Whisper {
  private readonly recognizer: Recognizer;
  loadMs = 0;
  decodeMs = 0;
  runs = 0;

  constructor(options: WhisperOptions) {
    const started = performance.now();
    this.recognizer = makeRecognizer(options);
    this.loadMs = performance.now() - started;
  }

  transcribe(samples: Float32Array): { text: string; ms: number } {
    const started = performance.now();
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: 16000 });
    this.recognizer.decode(stream);
    const text = this.recognizer.getResult(stream).text.trim();
    const ms = performance.now() - started;
    this.decodeMs += ms;
    this.runs += 1;
    return { text, ms };
  }
}

function makeRecognizer(options: WhisperOptions): Recognizer {
  const OfflineRecognizer = recognizerClass();
  return new OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: options.encoder,
        decoder: options.decoder,
        language: options.language ?? 'ar',
        task: 'transcribe',
      },
      tokens: options.tokens,
      numThreads: options.numThreads ?? 1,
      provider: 'cpu',
      debug: 0,
    },
    decodingMethod: 'greedy_search',
  });
}

function recognizerClass(): new (config: unknown) => Recognizer {
  const require = createRequire(import.meta.url);
  try {
    const loaded = require('sherpa-onnx-node') as { OfflineRecognizer?: unknown };
    if (typeof loaded.OfflineRecognizer !== 'function')
      throw new Error('sherpa-onnx-node is installed but does not export OfflineRecognizer');
    return loaded.OfflineRecognizer as new (config: unknown) => Recognizer;
  } catch {
    throw new Error(
      'The in-process recogniser needs the sherpa-onnx-node package (Apache-2.0). Install it, or set MUTE_WHISPER_CPP_BIN and MUTE_WHISPER_MODEL to keep using whisper.cpp.',
    );
  }
}
