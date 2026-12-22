#!/usr/bin/env node
// Measures a chat turn while background tasks run, on one server.
//
// Answers two questions. First, with four background turns already running, how long the
// Owner waits for their own message to be answered. Second, how many turns fail on the
// Provider's allowance.
//
// Read from the turns table rather than the event stream, because the stream carries one
// Thread at a time: a load test that spans threads reads zero deltas for turns that in fact
// Answered. The latency below is time to the finished reply, which for a one line answer is
// The honest number to compare before and after a change to the model gate.
//
// Usage:
//   MUTE_AUTH_TOKEN=... DATABASE_URL=... node scripts/turn-load.mjs [--base URL]
//     [--tasks 4] [--chat "قل تمام"] [--timeout 120]

import pg from 'pg';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
};
const base = option('base', 'http://127.0.0.1:4747');
const tasks = Number(option('tasks', '4'));
const chat = option('chat', 'قل تمام');
const timeoutMs = Number(option('timeout', '120')) * 1000;
const token = process.env.MUTE_AUTH_TOKEN;
if (!token) {
  console.error('MUTE_AUTH_TOKEN is required.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required: the turns table is where the outcomes are.');
  process.exit(1);
}
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const send = async (label, text) => {
  const at = Date.now();
  const response = await fetch(`${base}/api/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text }),
  });
  const body = await response.text();
  return { label, text, at, status: response.status, body: body.slice(0, 120) };
};

const startedAt = new Date();
// One message asks for the background work: five messages posted at once to one thread are
// Coalesced into a single turn, so the load has to come from tasks, which run in their own
// Threads and hold the model lane the way a real background job does.
const kick = await fetch(`${base}/api/messages`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    text: `start ${tasks} separate tasks, each one a short comparison of a different note taking app saved as a file`,
  }),
});
console.log(`task kick: ${kick.status}`);

const taskDeadline = Date.now() + Math.min(timeoutMs, 30_000);
let started = 0;
while (Date.now() < taskDeadline) {
  const result = await pool.query(
    `SELECT count(*)::int AS count FROM tasks WHERE created_at >= $1`,
    [startedAt],
  );
  started = result.rows[0]?.count ?? 0;
  if (started >= tasks) break;
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
console.log(`background tasks started: ${started} of ${tasks}`);

const chatAt = Date.now();
const chatPost = await fetch(`${base}/api/messages`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ text: chat }),
});
console.log(`chat post: ${chatPost.status}`);
const chatBody = await chatPost.text();
let chatTurn = null;
try {
  chatTurn = JSON.parse(chatBody).turnId ?? null;
} catch {}

let chatRow = null;
let rows = [];
const chatDeadline = Date.now() + timeoutMs;
while (Date.now() < chatDeadline) {
  const result = await pool.query(
    `SELECT id, prompt, status, created_at, started_at, finished_at, left(coalesce(error,''), 120) AS error
     FROM turns WHERE created_at >= $1 ORDER BY created_at`,
    [startedAt],
  );
  rows = result.rows;
  chatRow = rows.find((row) => row.id === chatTurn) ?? null;
  if (chatRow && chatRow.status !== 'running' && chatRow.status !== 'queued') break;
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
const at = (value) => (value ? new Date(value).getTime() : null);
const span = (from, to) => (from && to ? `${to - from} ms` : 'none');
let failures = 0;
let rateLimited = 0;
for (const row of rows) {
  if (row.status === 'failed') {
    failures += 1;
    if (/429|rate_limit/.test(row.error ?? '')) rateLimited += 1;
  }
}
console.log(`turns: ${rows.length}, failed: ${failures}, of those rate limited: ${rateLimited}`);
if (chatRow) {
  // A failure is terminal too, so the status is printed next to the timing: 272 ms to a
  // Refusal is not a fast answer.
  console.log(
    `chat status: ${chatRow.status}${chatRow.error ? ` (${chatRow.error.slice(0, 60)})` : ''}`,
  );
  console.log(`chat queued for: ${span(at(chatRow.created_at), at(chatRow.started_at))}`);
  console.log(`chat answered in: ${span(at(chatRow.started_at), at(chatRow.finished_at))}`);
  console.log(`chat end to end: ${span(at(chatRow.created_at), at(chatRow.finished_at))}`);
} else {
  console.log('chat turn: no row');
}
console.log(`wall clock: ${Date.now() - startedAt.getTime()} ms`);
await pool.end();
process.exit(0);
