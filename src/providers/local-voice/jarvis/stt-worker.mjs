// The decoder, off the main thread.
//
// Two engines sit behind the same message protocol, chosen by `workerData.engine`:
//
//   'whisper'  (default) Whisper via sherpa-onnx-node, in this thread.
//   'bloodasr' BloodASR's per-language binary, one process per utterance.
//
// BloodASR is the default when a binary is named, because of a measurement rather than
// a preference: on the same 12.03 s Arabic clip whisper tiny returned 17 of 21 words
// wrong - words that are not Arabic at all - and BloodASR returned the sentence. It is
// slower to decode and a third of the memory. docs/senses-contract.md has both columns.
//
// Sherpa-onnx-node is synchronous: a decode blocks whatever thread calls it for
// Hundreds of milliseconds. On the main thread that stalls the audio loop, so the
// VAD hears nothing and barge-in cannot fire. The worker owns one recogniser and
// Answers one request at a time; the loop stays free.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

/// 16 kHz mono 16-bit, which is what every engine here reads.
function wavOf(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function whisperEngine(data) {
  const { OfflineRecognizer } = require('sherpa-onnx-node');
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: data.encoder,
        decoder: data.decoder,
        language: data.language ?? 'ar',
        task: 'transcribe',
      },
      tokens: data.tokens,
      numThreads: data.numThreads ?? 1,
      provider: 'cpu',
      debug: 0,
    },
    decodingMethod: 'greedy_search',
  });
  return (samples) => {
    const stream = recognizer.createStream();
    // Whisper's default cap is six tokens a second, which cuts a fast speaker off.
    stream.setOption('max_tokens_per_second', '20');
    stream.setOption('max_context_tokens', '224');
    stream.acceptWaveform({ samples, sampleRate: 16000 });
    recognizer.decode(stream);
    return recognizer.getResult(stream).text.trim();
  };
}

function bloodasrEngine(data) {
  const directory = mkdtempSync(join(tmpdir(), 'mute-bloodasr-'));
  let runs = 0;
  process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
  return (samples) => {
    const file = join(directory, `utterance-${runs++}.wav`);
    writeFileSync(file, wavOf(samples));
    try {
      return execFileSync(data.binary, [file], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 120_000,
      }).trim();
    } finally {
      rmSync(file, { force: true });
    }
  };
}

const engine =
  workerData.engine === 'bloodasr' && workerData.binary
    ? bloodasrEngine(workerData)
    : whisperEngine(workerData);

parentPort.postMessage({
  ready: true,
  loadMs: workerData.loadMs,
  engine: workerData.engine ?? 'whisper',
});

parentPort.on('message', (request) => {
  const started = performance.now();
  try {
    const text = engine(request.samples);
    parentPort.postMessage({ id: request.id, text, ms: performance.now() - started });
  } catch (error) {
    parentPort.postMessage({
      id: request.id,
      trouble: 'engine',
      detail: String(error?.message ?? error),
    });
  }
});
