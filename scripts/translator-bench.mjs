#!/usr/bin/env node
/**
 * Measure the translator mode's provider cost before choosing one.
 *
 * Twenty lines: ten Arabic written here to stand in for the owner's speech, and ten
 * English lines in a client's voice. Nothing recorded, and none of the owner's own words,
 * so the sample can leave the machine. Each line is translated into the other language by
 * every model named on the command line, and the script prints the wall time per line
 * plus a summary. It prints no key and stores none.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const key = process.env.OPENROUTER_API_KEY;
if (!key) {
  console.error('translator-bench: OPENROUTER_API_KEY is not set');
  process.exit(1);
}
const args = process.argv.slice(2);
const only = args.includes('--only-ar') ? 'ar' : '';
const models = args.filter((a) => !a.startsWith('--'));
if (!models.length) {
  console.error('translator-bench: name at least one model');
  process.exit(1);
}
const sample = JSON.parse(
  readFileSync(new URL('./translator-bench.sample.json', import.meta.url), 'utf8'),
);

function instruction(to) {
  return [
    'You translate a live conversation.',
    `Translate the line into ${to}.`,
    'Return only the translation: no notes, no quotes, no explanation.',
    'Keep names, numbers, currency and tone.',
    `If the line is already in ${to}, return it unchanged.`,
  ].join(' ');
}

async function once(model, item) {
  const to = item.from === 'ar' ? 'English' : 'Arabic';
  const started = Date.now();
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      'x-title': 'mute-translator-bench',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 300,
      messages: [
        { role: 'system', content: instruction(to) },
        { role: 'user', content: item.text },
      ],
    }),
  });
  const body = await response.json();
  const ms = Date.now() - started;
  if (!response.ok)
    return {
      id: item.id,
      to,
      ms,
      error: `${response.status} ${body?.error?.message ?? ''}`.slice(0, 200),
    };
  const message = body?.choices?.[0]?.message?.content ?? '';
  return { id: item.id, to, ms, text: String(message).trim() };
}

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    n: values.length,
    mean: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
    min: sorted[0],
    median: at(0.5),
    p90: at(0.9),
    max: sorted[sorted.length - 1],
  };
}

for (const model of models) {
  const rows = [];
  for (const item of sample.filter((row) => !only || row.from === only)) {
    const row = await once(model, item);
    rows.push(row);
    console.log(`${model} ${row.id} ${row.ms}ms ${row.error ? `ERROR ${row.error}` : row.text}`);
  }
  const ok = rows.filter((row) => !row.error);
  console.log(`\n== ${model}: ${ok.length}/${rows.length} answered`);
  if (ok.length) console.log(`ms ${JSON.stringify(summary(ok.map((row) => row.ms)))}`);
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(rows, null, 1));
  const failed = rows.filter((row) => row.error);
  if (failed.length)
    console.log(`failed ${failed.map((row) => `${row.id}:${row.error}`).join(' | ')}`);
}
