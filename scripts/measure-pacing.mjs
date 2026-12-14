#!/usr/bin/env node
// Twenty turns in one conversation against a running Mute, with the pace the free tier imposes.
// Every turn is a row: how long it took, whether the answer arrived, and how many times the request
// queue reported waiting for the provider's interval. The point is the distribution, not a sample.
import { appendFileSync, readFileSync } from 'node:fs';

const base = (process.env.BASE ?? 'http://127.0.0.1:4310').replace(/\/$/, '');
const token = process.env.NOD_AUTH_TOKEN ?? '';
const turns = Number(process.env.TURNS ?? '20');
const out = process.env.OUT ?? 'soak/pacing.jsonl';
const serverLog = process.env.SERVER_LOG ?? '';
const headers = { authorization: `Bearer ${token}` };
const j = async (path, init = {}) => {
  const r = await fetch(`${base}${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : undefined;
};
const waits = () => {
  if (!serverLog) return 0;
  try {
    return (readFileSync(serverLog, 'utf8').match(/\[pace\]/g) ?? []).length;
  } catch {
    return 0;
  }
};
await j('/api/account', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ freeTier: true }),
});
const { threadId } = await j('/api/state');
const rows = [];
for (let i = 1; i <= turns; i += 1) {
  const before = new Set(((await j(`/api/messages?threadId=${threadId}`)).messages ?? []).map((m) => m.id));
  const waitsBefore = waits();
  const started = Date.now();
  await j('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: `Turn ${i}: name one thing that is number ${i}.`, threadId }),
  });
  let answer;
  let failure;
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const all = (await j(`/api/messages?threadId=${threadId}`)).messages ?? [];
    answer = all.find((m) => !before.has(m.id) && m.role === 'assistant' && m.text);
    failure = all.find((m) => !before.has(m.id) && m.role === 'assistant' && !m.text);
    if (answer || failure) break;
    if (Date.now() - started > 180_000) break;
  }
  const row = {
    turn: i,
    ms: Date.now() - started,
    ok: Boolean(answer),
    paceWaits: waits() - waitsBefore,
    text: answer?.text?.slice(0, 120) ?? null,
    failure: failure ? JSON.stringify(failure).slice(0, 160) : null,
  };
  rows.push(row);
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  console.log(JSON.stringify(row));
}
const times = rows.filter((r) => r.ok).map((r) => r.ms).sort((a, b) => a - b);
const pick = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))];
const summary = {
  turns,
  answered: times.length,
  failed: rows.length - times.length,
  medianMs: times.length ? pick(0.5) : null,
  p95Ms: times.length ? pick(0.95) : null,
  minMs: times[0] ?? null,
  maxMs: times.at(-1) ?? null,
  paceWaits: rows.reduce((sum, r) => sum + r.paceWaits, 0),
};
console.log(JSON.stringify({ summary }));
