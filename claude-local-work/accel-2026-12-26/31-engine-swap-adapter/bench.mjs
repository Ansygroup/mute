// Before/after on real report text as stand-in channel messages.
// Legacy stand-in context = whole source file per message (declared naive
// baseline, not product Muse/Mute). Adapter context = card bytes.
// No DB, model, channel or account is touched; cost is not measured.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createEngineSwap } from './src/engine-adapter.mjs';
import { createKernelClient } from './src/kernel-client.mjs';

const root = new URL('..', import.meta.url).pathname;
const files = [];
for (const d of readdirSync(root)) {
  const p = join(root, d, 'REPORT.md');
  try { if (statSync(p).isFile()) files.push(p); } catch {}
}
const messages = [];
for (const f of files) {
  const body = readFileSync(f, 'utf8');
  const lines = body.split('\n').filter((l) => l.trim().length > 30).slice(0, 40);
  for (const line of lines) messages.push({ text: line.slice(0, 300), fileBytes: Buffer.byteLength(body) });
}
const sample = messages.slice(0, 2000);

async function run(enabled, kernel) {
  let legacyContext = 0;
  const adapter = createEngineSwap({
    enabled, kernel,
    legacySubmit: async (text, sourceId) => {
      legacyContext += sample[Number(sourceId.slice(1))].fileBytes;
      return `turn-${sourceId}`;
    },
  });
  const t0 = performance.now();
  let cardBytes = 0;
  for (let i = 0; i < sample.length; i++) {
    const channel = i % 2 ? 'telegram' : 'whatsapp';
    const turn = await adapter.submit(sample[i].text, `s${i}`, {}, channel, `m${i}`);
    const card = adapter.cardForTurn(turn);
    if (card) cardBytes += Buffer.byteLength(JSON.stringify(card));
  }
  return { ms: performance.now() - t0, legacyContext, cardBytes, stats: adapter.stats };
}

const kernel = createKernelClient(new URL('./kernel-bin', import.meta.url).pathname);
const before = await run(false, kernel);
const after = await run(true, kernel);
kernel.close();
const results = {
  messages: sample.length, files: files.length,
  before: { ms: +before.ms.toFixed(1), contextBytes: before.legacyContext },
  after: { ms: +after.ms.toFixed(1), contextBytes: after.cardBytes, stats: after.stats },
  contextRatio: +(before.legacyContext / Math.max(1, after.cardBytes)).toFixed(1),
  cost: 'not measured (no model_usage)',
};
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
