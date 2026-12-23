import { join } from 'node:path';
import { readWav, silence, concat } from './wav.ts';
import { Whisper } from './stt.ts';
import { matchWake } from './wake.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const whisper = new Whisper({
  encoder: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-encoder.int8.onnx'),
  decoder: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-decoder.int8.onnx'),
  tokens: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-tokens.txt'),
  language: 'en',
});
for (const name of ['wake', 'neg']) {
  const wave = readWav(join(root, 'real', `${name}.wav`));
  const heard = whisper.transcribe(wave.samples).text;
  console.log(JSON.stringify({ clip: name, heard, wake: matchWake(heard) }));
}
