// The decoder, off the main thread.
//
// Sherpa-onnx-node is synchronous: a decode blocks whatever thread calls it for
// Hundreds of milliseconds. On the main thread that stalls the audio loop, so the
// VAD hears nothing and barge-in cannot fire. The worker owns one recogniser and
// Answers one request at a time; the loop stays free.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { OfflineRecognizer } = require('sherpa-onnx-node');

const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    whisper: {
      encoder: workerData.encoder,
      decoder: workerData.decoder,
      language: workerData.language ?? 'ar',
      task: 'transcribe',
    },
    tokens: workerData.tokens,
    numThreads: workerData.numThreads ?? 1,
    provider: 'cpu',
    debug: 0,
  },
  decodingMethod: 'greedy_search',
});

parentPort.postMessage({ ready: true, loadMs: workerData.loadMs });

parentPort.on('message', (request) => {
  const started = performance.now();
  const stream = recognizer.createStream();
  // Whisper's default cap is six tokens a second, which cuts a fast speaker off.
  stream.setOption('max_tokens_per_second', '20');
  stream.setOption('max_context_tokens', '224');
  stream.acceptWaveform({ samples: request.samples, sampleRate: 16000 });
  recognizer.decode(stream);
  const text = recognizer.getResult(stream).text.trim();
  parentPort.postMessage({ id: request.id, text, ms: performance.now() - started });
});
