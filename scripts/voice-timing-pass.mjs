#!/usr/bin/env node
/**
 * One real pass of the live translator path on a runner: English into Arabic with the
 * local translation model, then each Arabic line through the local voice. No key and no
 * network beyond the model downloads. The point of the run is the timing file it leaves
 * behind, so the lines are the sample's own invented sentences and nothing of the owner's.
 */
import { readFileSync } from 'node:fs';
import { pipeline } from '@huggingface/transformers';
import { createTranslator } from '../src/server/translator.ts';
import {
  createVoiceLogFile,
  withSpeechTiming,
  withTranslateTiming,
} from '../src/server/voice-timing.ts';
import { createLocalVoice } from '../src/providers/local-tts/index.ts';

const root = process.env.NOD_DATA_ROOT ?? '/tmp/voice-timing';
const log = createVoiceLogFile(`${root}/logs`);

const model = await pipeline('translation', 'Xenova/opus-mt-en-ar');
const translator = withTranslateTiming(
  createTranslator({
    local: async (request) => {
      const out = await model(request.text, { max_new_tokens: 200 });
      const first = Array.isArray(out) ? out[0] : undefined;
      return {
        text: String(first?.translation_text ?? '').trim(),
        model: 'Xenova/opus-mt-en-ar',
      };
    },
    chat: async () => ({ text: '', model: 'not-used' }),
  }),
  log,
);

const localVoice = createLocalVoice();
const voice = withSpeechTiming(localVoice, log);
let speaking = false;
try {
  await localVoice.prepare();
  speaking = true;
  console.log('voice ready');
} catch (error) {
  console.log(`voice unavailable: ${String(error?.message ?? error)}`);
}

const sample = JSON.parse(
  readFileSync(new URL('./translator-bench.sample.json', import.meta.url), 'utf8'),
);
for (const row of sample.filter((line) => line.from === 'en')) {
  const result = await translator.translate({ text: row.text, from: 'en', to: 'ar' });
  console.log(`${row.id}\t${result.ms}ms\t${row.text}\t${result.text}`);
  if (!speaking) continue;
  try {
    await voice.synthesize(result.text);
  } catch (error) {
    console.log(`${row.id} tts failed: ${String(error?.message ?? error)}`);
  }
}

console.log('== voice-timing.jsonl');
console.log(readFileSync(`${root}/logs/voice-timing.jsonl`, 'utf8'));
