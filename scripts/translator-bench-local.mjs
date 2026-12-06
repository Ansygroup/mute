#!/usr/bin/env node
/**
 * Measure the offline path of the translator mode: a local translation model and a
 * local voice, sentence by sentence, on the twenty written lines in the sample.
 * No key, no network at run time beyond the model downloads the job does first.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pipeline } from '@huggingface/transformers';

const sample = JSON.parse(
  readFileSync(new URL('./translator-bench.sample.json', import.meta.url), 'utf8'),
);
const voices = {
  en: { model: process.env.PIPER_EN_MODEL, name: 'en' },
  ar: { model: process.env.PIPER_AR_MODEL, name: 'ar' },
};

function speak(text, lang) {
  const voice = voices[lang];
  const started = Date.now();
  const run = spawnSync(
    'python3',
    ['-m', 'piper', '--model', voice.model, '--output_file', `/tmp/out-${lang}.wav`],
    {
      input: text,
      encoding: 'utf8',
    },
  );
  const ms = Date.now() - started;
  if (run.status !== 0) return { ms, error: (run.stderr || '').slice(0, 200) };
  return { ms };
}

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    n: values.length,
    mean: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
    median: at(0.5),
    max: sorted[sorted.length - 1],
  };
}

const ar2en = await pipeline('translation', 'Xenova/opus-mt-ar-en');
const en2ar = await pipeline('translation', 'Xenova/opus-mt-en-ar');
const rows = [];
for (const item of sample) {
  const into = item.from === 'ar' ? 'en' : 'ar';
  const started = Date.now();
  const out = await (item.from === 'ar' ? ar2en : en2ar)(item.text, { max_new_tokens: 200 });
  const translateMs = Date.now() - started;
  const text = String(out?.[0]?.translation_text ?? '').trim();
  const tts = speak(text, into);
  rows.push({
    id: item.id,
    into,
    translateMs,
    ttsMs: tts.ms,
    ttsError: tts.error,
    source: item.text,
    text,
  });
  console.log(
    `${item.id} ${into} translate=${translateMs}ms tts=${tts.ms}ms ${tts.error ? 'TTS_ERROR ' + tts.error : ''}`,
  );
}

console.log('\n== translation ms', JSON.stringify(summary(rows.map((r) => r.translateMs))));
console.log(
  '== tts ms',
  JSON.stringify(summary(rows.filter((r) => !r.ttsError).map((r) => r.ttsMs))),
);
const worst = rows.reduce((a, b) => (a.translateMs + a.ttsMs >= b.translateMs + b.ttsMs ? a : b));
console.log(
  `== worst sentence ${worst.id}: translate ${worst.translateMs}ms + tts ${worst.ttsMs}ms = ${worst.translateMs + worst.ttsMs}ms`,
);
const failed = rows.filter((r) => r.ttsError);
if (failed.length) console.log(`== tts failures: ${failed.map((r) => r.id).join(', ')}`);

console.log('\n== translations');
for (const row of rows) console.log(`${row.id}\t${row.source}\t${row.text}`);
