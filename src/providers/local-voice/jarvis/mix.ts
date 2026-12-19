// Mixed Arabic and Latin, before and after transliteration.
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Tts } from './tts.ts';
import { transliterate } from './transliterate.ts';
import { Whisper } from './stt.ts';
import { readWav, resample } from './wav.ts';

const root =
  process.argv.find((item) => item.startsWith('--root='))?.split('=')[1] ?? process.cwd();
const out = join(root, 'results4');
mkdirSync(out, { recursive: true });

const SENTENCES = [
  'ابعت الPDF على WhatsApp قبل ما أنام.',
  'احجز في عيادة Smile Care بكرة الصبح.',
  'افتح Google واكتب في الSearch عن أسعار التقويم.',
  'الاجتماع على Zoom الساعة عشرة.',
  'حمّل الWord وحوّله Excel.',
  'رن عليّ على iPhone مش على التليفون الأرضي.',
  'عيادة Dental Plus عندها عرض على التنظيف.',
];

const tts = await Tts.create(join(root, 'models/mute-tts'));
await tts.warm();
const whisper = new Whisper({
  encoder: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-encoder.int8.onnx'),
  decoder: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-decoder.int8.onnx'),
  tokens: join(root, 'models/sherpa-onnx-whisper-tiny/tiny-tokens.txt'),
  language: 'ar',
});

function hear(bytes: Buffer, which: 'tiny' | 'base' = 'tiny'): string {
  const recognizer = which === 'tiny' ? whisper : base;
  const file = join(out, 'tmp.wav');
  writeFileSync(file, bytes);
  const wave = readWav(file);
  return recognizer.transcribe(resample(wave.samples, wave.sampleRate, 16000)).text;
}

const base = new Whisper({
  encoder: join(root, 'models/sherpa-onnx-whisper-base/base-encoder.int8.onnx'),
  decoder: join(root, 'models/sherpa-onnx-whisper-base/base-decoder.int8.onnx'),
  tokens: join(root, 'models/sherpa-onnx-whisper-base/base-tokens.txt'),
  language: 'ar',
});

const rows = [];
for (const sentence of SENTENCES) {
  const before = await tts.wav(sentence, { raw: true });
  const rewritten = transliterate(sentence);
  const after = await tts.wav(rewritten);
  rows.push({
    sentence,
    rewritten,
    secondsBefore: Math.round(((before.length - 44) / 2 / 24) * 10) / 10,
    secondsAfter: Math.round(((after.length - 44) / 2 / 24) * 10) / 10,
    heardBefore: hear(before),
    heardAfter: hear(after),
    heardAfterBase: hear(after, 'base'),
  });
}
console.log(JSON.stringify(rows, null, 2));
