#!/usr/bin/env node
// Measures the four marks of a turn against a running Mute.
//
//   T_ack     POST accepted, to the receipt in the response. Client clock.
//   T1        received, to the first outbound message. From /api/timings.
//   T2        received, to the first message carrying a file. From /api/timings.
//   T3        received, to the turn finishing. From /api/timings.
//
// T1, T2 and T3 are server marks. Add T_ack to compare them with a person's wait from the moment they pressed send, and say which number you are quoting.
//
// Usage:
// Example: tsx scripts/first-reply-probe.mts --base-url http://127.0.0.1:3000 \
//     --token "$MUTE_SERVER_TOKEN" --class A --runs 3
//
// Nothing here invents a number: a mark that never arrives is reported as null.
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const baseUrl = (flag('base-url', 'http://127.0.0.1:3000') as string).replace(/\/$/, '');
const token = flag('token');
const cookie = flag('cookie');
const runs = Number(flag('runs', '3'));
const probeClass = flag('class', 'A') as string;
const waitMs = Number(flag('wait-ms', '240000'));
const gapMs = Number(flag('gap-ms', '2000'));

if (!token && !cookie) {
  console.error('Pass --token or --cookie: the probe talks to the owner API.');
  process.exit(2);
}

const prompts: Record<string, string[]> = {
  A: [
    'What time is it in Cairo right now?',
    'What is 17 times 23?',
    'How many days until 1 January 2027?',
    'Reply with the single word: ready.',
  ],
  B: [
    'Search the web for the current price of the Raspberry Pi 5 8GB and quote one source.',
    'Find the current EUR to EGP rate and quote one source.',
    'Search the web for today’s date in Cairo and quote one source.',
    'Look up the current version of PostgreSQL and quote one source.',
  ],
  C: [
    'Open example.com, read the first heading, save it to a file called heading.txt, then send me the file.',
    'Open example.com, list every link on the page, save the list to a file, then send me the file.',
    'Search the web for the current price of a Raspberry Pi 5, save the price and its source to a file, then send me the file.',
    'Open example.com, copy its first paragraph into a file, then send me the file.',
  ],
  D: [
    'Research the current state of open-source browser agents and produce a one-page PDF with three sources.',
    'Research the current PostgreSQL release and produce a one-page summary with its source.',
    'Compare two free LLM providers on latency and produce a one-page note with sources.',
    'Research today’s top technology news and produce a one-page brief with sources.',
  ],
};

const list = prompts[probeClass];
if (!list) {
  console.error(`Unknown class ${probeClass}. Use A, B, C or D.`);
  process.exit(2);
}

const headers: Record<string, string> = { 'content-type': 'application/json' };
if (token) headers.authorization = `Bearer ${token}`;
if (cookie) headers.cookie = cookie;

type Mark = {
  ack: number | null;
  firstToken: number | null;
  firstSend: number | null;
  firstOutput: number | null;
  complete: number | null;
};

const ms = (from: string | null, to: string | null) => {
  if (!from || !to) return null;
  const value = Date.parse(to) - Date.parse(from);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

async function timings(since: string) {
  const response = await fetch(
    `${baseUrl}/api/timings?since=${encodeURIComponent(since)}&limit=50`,
    { headers },
  );
  if (!response.ok)
    throw new Error(`timings answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as {
    turns: number;
    rows: Array<{
      received_at: string;
      first_token_at: string | null;
      first_send_at: string | null;
      first_output_at: string | null;
      complete_at: string | null;
    }>;
  };
}

async function runOnce(text: string): Promise<Mark> {
  const since = new Date().toISOString();
  const started = performance.now();
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text }),
  });
  const ack = performance.now() - started;
  if (!response.ok)
    throw new Error(`messages answered ${response.status}: ${await response.text()}`);
  await response.text();
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(1000);
    const result = await timings(since);
    // The newest row since this run started is the turn this run posted.
    const newest = result.rows[0];
    if (newest) {
      if (newest.complete_at)
        return {
          ack,
          firstToken: ms(newest.received_at, newest.first_token_at),
          firstSend: ms(newest.received_at, newest.first_send_at),
          firstOutput: ms(newest.received_at, newest.first_output_at),
          complete: ms(newest.received_at, newest.complete_at),
        };
    }
  }
  return { ack, firstToken: null, firstSend: null, firstOutput: null, complete: null };
}

function p50(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length / 2) - 1]!;
}
function p95(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

const marks: Mark[] = [];
for (let run = 0; run < runs; run += 1) {
  const text = list[run % list.length]!;
  process.stderr.write(`run ${run + 1}/${runs} class ${probeClass}: ${text}\n`);
  marks.push(await runOnce(text));
  await sleep(gapMs);
}

const column = (key: keyof Mark) =>
  marks.map((mark) => mark[key]).filter((value): value is number => value !== null);
const report = {
  baseUrl,
  class: probeClass,
  runs: marks.length,
  marks,
  summary: Object.fromEntries(
    (['ack', 'firstToken', 'firstSend', 'firstOutput', 'complete'] as const).map((key) => [
      key,
      { n: column(key).length, p50: p50(column(key)), p95: p95(column(key)) },
    ]),
  ),
};
console.log(JSON.stringify(report, null, 2));
